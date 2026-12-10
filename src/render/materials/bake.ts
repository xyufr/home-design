import * as THREE from 'three';
import type { LoadedMaps } from './library';
import type { MaterialParams } from './types';

/**
 * The texture bake, on the visitor's GPU (WebGL 2, its own small canvas).
 *
 * Imported models often pack a whole product into one texture atlas, so a library
 * texture cannot simply be tiled over their UVs. Instead each triangle is
 * drawn at its place in the atlas (UV space) and every texel computes, in the
 * item's own space in metres:
 *   - the library material's detail, projected from three sides (triplanar) at
 *     its real-world size, wood grain along each part's length
 *   - over the original texel: colour × fine light / dark variation, the
 *     original normal map with the detail relief added, roughness remapped into
 *     the material's range; metalness and occlusion kept
 *   - optionally a narrow rounded-edge highlight on sharp edges (bevel)
 * Texels no triangle covers keep the original values. The result is three
 * ordinary textures (colour, normal, occlusion-roughness-metalness) on the
 * original UVs, which every renderer, the path tracer and glTF export read.
 */
export interface BakeSource {
  /** non-indexed bake geometry in item space (materials/geometry.ts) */
  geometry: THREE.BufferGeometry;
  /** surface area, m² */
  area: number;
  material: THREE.MeshStandardMaterial;
  /** the original geometry had no tangents: its normal map was read with derivative tangents (y flipped by GLTFLoader) */
  derivedTangents: boolean;
}

export interface BakeOptions {
  maps: LoadedMaps;
  params: MaterialParams;
  /** 0 – 1 */
  strength: number;
  normalStrength: number;
  roughnessOffset: number;
  /** move the original roughness into the class range (fabric, leather) rather than keep its level */
  pullRoughness: boolean;
  /** wood / veneer / brushed metal: align the texture grain with each part */
  grain: boolean;
  /** the original colour map already has its own pattern (wood grain): relief from it, no extra colour detail */
  originalPattern: number;
  /** metres; 0 = off */
  bevel: number;
  /** output size, pixels per side */
  size: number;
  /** optional per-channel output sizes (defaults to `size`) */
  colorSize?: number;
  normalSize?: number;
  ormSize?: number;
  /** class metalness to blend towards, or null to keep the original */
  metalness: number | null;
}

export interface BakeResult {
  color: ImageBitmap;
  normal: ImageBitmap;
  orm: ImageBitmap;
  size: number;
  ms: number;
}

const COMMON = /* glsl */ `
precision highp float;
uniform sampler2D uOrigColor; uniform bool uHasColor; uniform vec3 uBaseColor;
uniform sampler2D uOrigNormal; uniform bool uHasNormal; uniform vec2 uNormalScale;
uniform sampler2D uOrigRough; uniform bool uHasRough; uniform float uRoughFactor;
uniform sampler2D uOrigMetal; uniform bool uHasMetal; uniform float uMetalFactor;
uniform sampler2D uOrigAo; uniform bool uHasAo;
uniform int uOutput;
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 origColor(vec2 uv) { return (uHasColor ? toLinear(texture(uOrigColor, uv).rgb) : vec3(1.0)) * uBaseColor; }
float origRough(vec2 uv) { return (uHasRough ? texture(uOrigRough, uv).g : 1.0) * uRoughFactor; }
float origMetal(vec2 uv) { return (uHasMetal ? texture(uOrigMetal, uv).b : 1.0) * uMetalFactor; }
float origAo(vec2 uv) { return uHasAo ? texture(uOrigAo, uv).r : 1.0; }
`;

const BAKE_VERT = /* glsl */ `
in vec3 position; in vec3 normal; in vec4 tangent; in vec2 uv;
in vec4 aDetail; in vec3 aBary; in vec3 aAlt; in vec3 aEdge0; in vec3 aEdge1; in vec3 aEdge2;
out vec3 vPos; out vec3 vN; out vec4 vT; out vec2 vUv; out vec4 vDetail; out vec3 vBary; out vec3 vAlt; out vec3 vE0; out vec3 vE1; out vec3 vE2;
void main() {
  vPos = position; vN = normal; vT = tangent; vUv = uv; vDetail = aDetail; vBary = aBary; vAlt = aAlt; vE0 = aEdge0; vE1 = aEdge1; vE2 = aEdge2;
  // texel (u, v) of a glTF texture (not flipped: v down) at its place on the canvas
  gl_Position = vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
}`;

const BAKE_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uDColor; uniform sampler2D uDNormal; uniform sampler2D uDRough;
uniform vec2 uTile; uniform float uLod; uniform float uColorMean; uniform float uRoughMean; uniform float uRoughStd;
uniform bool uGrain; uniform bool uGrainV;
uniform float uStrength; uniform float uColorDetail; uniform float uDetailNormal; uniform vec2 uRoughRange; uniform float uRoughOffset; uniform bool uPullRough;
uniform float uMetalness; uniform float uBevel; uniform float uPattern; uniform vec2 uTexel;
in vec3 vPos; in vec3 vN; in vec4 vT; in vec2 vUv; in vec4 vDetail; in vec3 vBary; in vec3 vAlt; in vec3 vE0; in vec3 vE1; in vec3 vE2;
out vec4 outColor;

float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// one projection: face axis w, in-plane axes (a, b); returns the object space whiteout normal, and detail scalars
void project(int w, int a, int b, vec3 N, inout vec3 nSum, inout float cSum, inout float rSum, float weight) {
  if (weight < 1e-3) return;
  int ua = a; int va = b;
  int g = int(vDetail.x + 0.5);
  bool swapped = false;
  if (uGrain && va == g) { ua = b; va = a; swapped = true; }
  if (uGrain && uGrainV) { int t = ua; ua = va; va = t; swapped = !swapped; }
  float s = N[w] < 0.0 ? -1.0 : 1.0;
  vec2 uv = vec2(vPos[ua] * s, vPos[va]) / uTile + vDetail.zw;
  vec3 tn = textureLod(uDNormal, uv, uLod).xyz * 2.0 - 1.0;
  tn.xy *= uDetailNormal;
  tn.x *= s;
  // the texture's x / y follow (ua, va); written back to object axes
  vec3 o = vec3(0.0);
  o[ua] = tn.x + N[ua];
  o[va] = tn.y + N[va];
  o[w] = abs(tn.z) * N[w];
  nSum += o * weight;
  cSum += lum(toLinear(textureLod(uDColor, uv, uLod).rgb)) * weight;
  rSum += textureLod(uDRough, uv, uLod).g * weight;
}

vec3 bevel(vec3 n, vec3 e, float d) {
  if (dot(e, e) < 0.5 || uBevel <= 0.0) return n;
  return normalize(n + e * (1.0 - smoothstep(0.0, uBevel, d)));
}

void main() {
  vec3 N = normalize(vN);
  vec3 T = normalize(vT.xyz);
  vec3 B = cross(N, T) * vT.w;
  float mask = vDetail.y;
  float metal = origMetal(vUv);
  // metal texels of a non-metal material keep their own look
  float amount = uStrength * mask * (uMetalness >= 0.0 ? 1.0 : 1.0 - smoothstep(0.3, 0.7, metal));

  vec3 w3 = pow(abs(N), vec3(4.0));
  w3 /= max(1e-5, w3.x + w3.y + w3.z);
  vec3 nSum = vec3(0.0); float cSum = 0.0; float rSum = 0.0;
  project(0, 2, 1, N, nSum, cSum, rSum, w3.x);
  project(1, 0, 2, N, nSum, cSum, rSum, w3.y);
  project(2, 0, 1, N, nSum, cSum, rSum, w3.z);
  vec3 Nd = normalize(nSum);

  vec3 base = origColor(vUv);
  if (uOutput == 0) {
    float ratio = cSum / uColorMean;
    vec3 col = base * mix(1.0, clamp(ratio, 0.3, 2.0), uColorDetail * amount);
    outColor = vec4(toSrgb(col), 1.0);
    return;
  }
  if (uOutput == 1) {
    mat3 tbn = mat3(T, B, N);
    vec3 N0 = N;
    if (uHasNormal) {
      vec3 n0 = texture(uOrigNormal, vUv).xyz * 2.0 - 1.0;
      n0.xy *= uNormalScale;
      N0 = normalize(tbn * n0);
    }
    if (uPattern > 0.0 && uHasColor) {
      // relief from the original colour: darker grain lines sit lower
      float hx = lum(origColor(vUv + vec2(uTexel.x, 0.0))) - lum(origColor(vUv - vec2(uTexel.x, 0.0)));
      float hy = lum(origColor(vUv + vec2(0.0, uTexel.y))) - lum(origColor(vUv - vec2(0.0, uTexel.y)));
      float k = uPattern * uStrength * mask * 2.0 / max(0.05, lum(base));
      N0 = normalize(N0 - (T * hx + B * hy) * k);
    }
    vec3 Nf = normalize(N0 + (Nd - N) * amount);
    Nf = bevel(Nf, vE0, vBary.x * vAlt.x);
    Nf = bevel(Nf, vE1, vBary.y * vAlt.y);
    Nf = bevel(Nf, vE2, vBary.z * vAlt.z);
    vec3 nt = normalize(inverse(tbn) * Nf);
    outColor = vec4(nt * 0.5 + 0.5, 1.0);
    return;
  }
  float rn = clamp(0.5 + (rSum - uRoughMean) / (4.0 * uRoughStd), 0.0, 1.0);
  // keep the original's roughness level, pulled into the class range, and add
  // the library variation around it: the finish stays what the model says
  float o0 = origRough(vUv);
  // fabric and leather are pulled out of a plastic gloss; every other class keeps
  // its gloss (a glossy top stays glossy), with variation in proportion to it
  float level = uPullRough ? clamp(o0, uRoughRange.x, uRoughRange.y) : o0;
  float spread = (uRoughRange.y - uRoughRange.x) * (uPullRough ? 1.0 : min(1.0, level / max(0.05, 0.5 * (uRoughRange.x + uRoughRange.y))));
  float rough = clamp(level + (rn - 0.5) * spread + uRoughOffset, 0.02, 1.0);
  float r = mix(o0, rough, amount);
  float m = uMetalness >= 0.0 ? mix(metal, uMetalness, uStrength * mask) : metal;
  outColor = vec4(origAo(vUv), r, m, 1.0);
}`;

const QUAD_VERT = /* glsl */ `
in vec3 position; in vec2 uv; out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** the original material's values (texels no triangle covers) */
const FALLBACK_FRAG = /* glsl */ `
${COMMON}
in vec2 vUv; out vec4 outColor;
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  if (uOutput == 0) outColor = vec4(toSrgb(origColor(uv)), 1.0);
  else if (uOutput == 1) outColor = uHasNormal ? vec4(texture(uOrigNormal, uv).xyz, 1.0) : vec4(0.5, 0.5, 1.0, 1.0);
  else outColor = vec4(origAo(uv), origRough(uv), origMetal(uv), 1.0);
}`;

/** grows the baked islands by one texel into empty texels (alpha 0), so filtering at island edges finds baked values */
const DILATE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrc; uniform vec2 uTexel;
in vec2 vUv; out vec4 outColor;
void main() {
  vec4 c = texture(uSrc, vUv);
  if (c.a > 0.5) { outColor = c; return; }
  vec4 sum = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec4 s = texture(uSrc, vUv + vec2(x, y) * uTexel);
    if (s.a > 0.5) sum += vec4(s.rgb, 1.0);
  }
  outColor = sum.a > 0.0 ? vec4(sum.rgb / sum.a, 1.0) : vec4(0.0);
}`;

const COPY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrc;
in vec2 vUv; out vec4 outColor;
void main() { vec4 c = texture(uSrc, vUv); if (c.a < 0.5) discard; outColor = vec4(c.rgb, 1.0); }`;

export class Baker {
  private renderer: THREE.WebGLRenderer;
  private canvas = document.createElement('canvas');
  private bakeMat: THREE.RawShaderMaterial;
  private fallbackMat: THREE.RawShaderMaterial;
  private dilateMat: THREE.RawShaderMaterial;
  private copyMat: THREE.RawShaderMaterial;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private camera = new THREE.Camera();
  private detail = new Map<string, { color: THREE.Texture; normal: THREE.Texture; rough: THREE.Texture }>();
  readonly maxSize: number;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = false;
    this.maxSize = this.renderer.capabilities.maxTextureSize;
    const common = { glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: {} };
    this.bakeMat = new THREE.RawShaderMaterial({ ...common, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, uniforms: this.uniforms() });
    this.fallbackMat = new THREE.RawShaderMaterial({ ...common, vertexShader: QUAD_VERT, fragmentShader: FALLBACK_FRAG, uniforms: this.bakeMat.uniforms });
    this.dilateMat = new THREE.RawShaderMaterial({ ...common, vertexShader: QUAD_VERT, fragmentShader: DILATE_FRAG, uniforms: { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } } });
    this.copyMat = new THREE.RawShaderMaterial({ ...common, vertexShader: QUAD_VERT, fragmentShader: COPY_FRAG, uniforms: { uSrc: { value: null } } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.fallbackMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  private uniforms(): Record<string, THREE.IUniform> {
    const u = (value: unknown) => ({ value });
    return {
      uOrigColor: u(null), uHasColor: u(false), uBaseColor: u(new THREE.Color(1, 1, 1)),
      uOrigNormal: u(null), uHasNormal: u(false), uNormalScale: u(new THREE.Vector2(1, 1)),
      uOrigRough: u(null), uHasRough: u(false), uRoughFactor: u(1),
      uOrigMetal: u(null), uHasMetal: u(false), uMetalFactor: u(0),
      uOrigAo: u(null), uHasAo: u(false),
      uOutput: u(0),
      uDColor: u(null), uDNormal: u(null), uDRough: u(null),
      uTile: u(new THREE.Vector2(1, 1)), uLod: u(0), uColorMean: u(0.5), uRoughMean: u(0.5), uRoughStd: u(0.1),
      uGrain: u(false), uGrainV: u(false),
      uStrength: u(1), uColorDetail: u(0), uDetailNormal: u(1), uRoughRange: u(new THREE.Vector2(0.5, 0.5)), uRoughOffset: u(0), uPullRough: u(true),
      uMetalness: u(-1), uBevel: u(0), uPattern: u(0), uTexel: u(new THREE.Vector2()),
    };
  }

  /** WebGL copies of a library material's maps, mipmapped and repeating */
  private detailTextures(maps: LoadedMaps) {
    const key = `${maps.material.id}@${maps.size}`;
    let d = this.detail.get(key);
    if (!d) {
      const t = (img: ImageBitmap) => {
        const tex = new THREE.Texture(img);
        tex.flipY = false;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;
        return tex;
      };
      d = { color: t(maps.color), normal: t(maps.normal), rough: t(maps.roughness) };
      this.detail.set(key, d);
    }
    return d;
  }

  /** a WebGL texture reading the same image as an original map (raw values, no colour conversion) */
  private original(tex: THREE.Texture | null, temp: THREE.Texture[]): THREE.Texture | null {
    if (!tex?.image) return null;
    const t = new THREE.Texture(tex.image);
    t.flipY = false;
    t.wrapS = tex.wrapS;
    t.wrapT = tex.wrapT;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    temp.push(t);
    return t;
  }

  isLost(): boolean {
    try {
      return this.renderer.getContext().isContextLost();
    } catch {
      return true;
    }
  }

  async bake(src: BakeSource, o: BakeOptions): Promise<BakeResult> {
    if (this.isLost()) throw new Error('WebGL bake context lost');
    const t0 = performance.now();
    const size = Math.min(o.size, this.maxSize);
    const temp: THREE.Texture[] = [];
    const m = src.material;
    const u = this.bakeMat.uniforms;
    const set = (k: string, v: unknown) => (u[k].value = v);
    const color = this.original(m.map, temp);
    const normal = this.original(m.normalMap, temp);
    const rough = this.original(m.roughnessMap, temp);
    const metal = m.metalnessMap === m.roughnessMap ? rough : this.original(m.metalnessMap, temp);
    const ao = m.aoMap === m.roughnessMap ? rough : m.aoMap === m.metalnessMap ? metal : this.original(m.aoMap, temp);
    set('uOrigColor', color); set('uHasColor', !!color); (u.uBaseColor.value as THREE.Color).copy(m.color);
    set('uOrigNormal', normal); set('uHasNormal', !!normal);
    // GLTFLoader flips the normal map's y for derivative tangents; the bake uses real tangents
    (u.uNormalScale.value as THREE.Vector2).set(m.normalScale.x, src.derivedTangents ? Math.abs(m.normalScale.y) : m.normalScale.y);
    set('uOrigRough', rough); set('uHasRough', !!rough); set('uRoughFactor', m.roughness);
    set('uOrigMetal', metal); set('uHasMetal', !!metal); set('uMetalFactor', m.metalness);
    set('uOrigAo', ao); set('uHasAo', !!ao);

    const d = this.detailTextures(o.maps);
    const lib = o.maps.material;
    set('uDColor', d.color); set('uDNormal', d.normal); set('uDRough', d.rough);
    (u.uTile.value as THREE.Vector2).set(lib.size?.[0] ?? 1, lib.size?.[1] ?? 1);
    // filter the detail to the texel size: one output texel covers this many metres
    const texelMetres = Math.sqrt(src.area / 0.55) / size;
    const detailTexel = (lib.size?.[0] ?? 1) / o.maps.size;
    set('uLod', Math.max(0, Math.log2(texelMetres / detailTexel)));
    set('uColorMean', o.maps.colorMean); set('uRoughMean', o.maps.roughMean); set('uRoughStd', o.maps.roughStd);
    set('uGrain', o.grain); set('uGrainV', o.maps.grain === 'v');
    set('uStrength', o.strength);
    set('uColorDetail', (o.params.colorDetail ?? 0) * (1 - o.originalPattern));
    set('uDetailNormal', (o.params.normalScale ?? 0.5) * o.normalStrength);
    (u.uRoughRange.value as THREE.Vector2).set(o.params.roughness[0], o.params.roughness[1]);
    set('uRoughOffset', o.roughnessOffset);
    set('uPullRough', o.pullRoughness);
    set('uMetalness', o.metalness ?? -1);
    // the bevel is at least a texel and a half wide, or it would not show
    set('uBevel', o.bevel > 0 ? Math.max(o.bevel, texelMetres * 1.5) : 0);
    set('uPattern', o.originalPattern * 0.35 * o.normalStrength);
    const cw = (color?.image as { width?: number } | undefined)?.width ?? size;
    const ch = (color?.image as { height?: number } | undefined)?.height ?? size;
    (u.uTexel.value as THREE.Vector2).set(1 / cw, 1 / ch);

    const mesh = new THREE.Mesh(src.geometry, this.bakeMat);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const passSizes = [
      Math.min(o.colorSize ?? size, this.maxSize),
      Math.min(o.normalSize ?? size, this.maxSize),
      Math.min(o.ormSize ?? size, this.maxSize),
    ];
    const rtBySize = new Map<number, [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]>();
    const getRtPair = (sz: number) => {
      let pair = rtBySize.get(sz);
      if (!pair) {
        pair = [
          new THREE.WebGLRenderTarget(sz, sz, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
          new THREE.WebGLRenderTarget(sz, sz, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
        ];
        rtBySize.set(sz, pair);
      }
      return pair;
    };
    const out: ImageBitmap[] = [];
    try {
      for (let output = 0; output < 3; output++) {
        const passSize = passSizes[output];
        const rt = getRtPair(passSize);
        this.renderer.setSize(passSize, passSize, false);
        set('uOutput', output);
        // 1. triangles into a cleared target (alpha 0 = not covered)
        this.renderer.setRenderTarget(rt[0]);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear();
        this.renderer.render(scene, this.camera);
        // 2. grow the islands by two texels
        let src2 = 0;
        for (let i = 0; i < 2; i++) {
          this.dilateMat.uniforms.uSrc.value = rt[src2].texture;
          (this.dilateMat.uniforms.uTexel.value as THREE.Vector2).set(1 / passSize, 1 / passSize);
          this.quad.material = this.dilateMat;
          this.renderer.setRenderTarget(rt[1 - src2]);
          this.renderer.render(this.quadScene, this.camera);
          src2 = 1 - src2;
        }
        // 3. canvas: the original everywhere, then the baked texels on top
        this.renderer.setRenderTarget(null);
        this.quad.material = this.fallbackMat;
        this.renderer.render(this.quadScene, this.camera);
        this.copyMat.uniforms.uSrc.value = rt[src2].texture;
        this.quad.material = this.copyMat;
        this.renderer.render(this.quadScene, this.camera);
        if (this.isLost()) throw new Error('WebGL bake context lost');
        // the canvas' top row is v = 0, as glTF textures (flipY false) expect
        out.push(await createImageBitmap(this.canvas));
      }
    } finally {
      for (const pair of rtBySize.values()) {
        pair[0].dispose();
        pair[1].dispose();
      }
      for (const t of temp) t.dispose();
      scene.remove(mesh);
    }
    return { color: out[0], normal: out[1], orm: out[2], size: passSizes[0], ms: performance.now() - t0 };
  }

  dispose() {
    for (const d of this.detail.values()) {
      d.color.dispose();
      d.normal.dispose();
      d.rough.dispose();
    }
    this.detail.clear();
    this.bakeMat.dispose();
    this.fallbackMat.dispose();
    this.dilateMat.dispose();
    this.copyMat.dispose();
    this.quad.geometry.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
