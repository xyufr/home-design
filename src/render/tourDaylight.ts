import * as THREE from 'three';
import { loadKtx2Texture } from '../lib/ktx2';
import { textureCache } from '../lib/resourceCache';
import { applianceDef } from '../lib/appliances';
import { roomIndexAt, sceneRooms } from '../lib/rooms';
import { openingCentre, wallDir } from '../lib/geometry';
import { floorMask, wallOutward } from '../lib/floorMask';
import { wallSegments } from '../components/wallSegments';
import type { Scene } from '../types/scene';

type Plan = Pick<Scene, 'walls' | 'openings' | 'furniture' | 'settings'>;

/** Group the exterior apertures by orientation. Face the sun towards the largest
 * glazed facade with a slight cross-light so mullions have a readable shadow. */
export function daylightWindows({ walls, openings }: Pick<Plan, 'walls' | 'openings'>) {
  const mask = floorMask(walls);
  if (!mask || mask.fallback) return [];
  return walls.flatMap((w) => {
    const n = wallOutward(mask, w);
    if (!n) return [];
    return openings
      .filter((o) => o.wallId === w.id && o.type === 'window')
      .map((o) => {
        const p = openingCentre(o, w);
        return { x: p.x, z: p.y, n, area: o.width * o.height, y: o.sill + o.height / 2 };
      });
  });
}

export function sunVector(windows: ReturnType<typeof daylightWindows>) {
  const sides = new Map<number, number>();
  let best = 0,
    x = 0,
    z = -1;
  for (const { n, area } of windows) {
    const side = Math.round((Math.atan2(n.y, n.x) * 8) / Math.PI) & 15;
    const weight = (sides.get(side) ?? 0) + area;
    sides.set(side, weight);
    if (weight > best) {
      best = weight;
      x = n.x;
      z = n.y;
    }
  }
  return new THREE.Vector3(x + z * 0.43, 0.64, z - x * 0.43).normalize();
}

/** Low frequency indirect light only. Test lines to actual apertures at
 * mid-height against walls, doorways and tall cabinets. Direct light uses
 * the full geometry shadow map, including the ceiling and curtains. */
export function bakeDaylight(plan: Plan) {
  const mask = floorMask(plan.walls);
  const windows = daylightWindows(plan);
  const width = mask ? mask.cols * mask.res : 1,
    depth = mask ? mask.rows * mask.res : 1;
  const cols = Math.min(160, Math.ceil(width / 0.1)),
    rows = Math.min(160, Math.ceil(depth / 0.1));
  const rect = new THREE.Vector4(mask?.x ?? 0, mask?.y ?? 0, width, depth);
  const blocks = plan.walls.flatMap((w) => {
    const dir = wallDir(w);
    const holes = plan.openings.filter((o) => o.wallId === w.id && !o.closed);
    return wallSegments(w, holes, w.height ?? plan.settings.wallHeight)
      .filter((s) => s.bottom < 1.45 && s.top > 1.15)
      .map((s) => ({
        x: w.a.x + dir.x * s.from,
        z: w.a.y + dir.y * s.from,
        dx: dir.x * (s.to - s.from),
        dz: dir.y * (s.to - s.from),
        transmission: 0,
      }));
  });
  for (const f of plan.furniture) {
    if (f.elevation > 1.3 || f.elevation + f.dims.height < 1.3 || f.dims.depth < 0.2) continue;
    const dx = Math.cos(f.rotation) * f.dims.width,
      dz = Math.sin(f.rotation) * f.dims.width;
    blocks.push({ x: f.position.x - dx / 2, z: f.position.y - dz / 2, dx, dz, transmission: 0.5 });
  }
  const rooms = sceneRooms({ walls: plan.walls, rooms: [] });
  const wetRooms = new Set<number>();
  if (rooms)
    for (const f of plan.furniture) {
      const kind = applianceDef(f.catalogId)?.kind;
      if (kind === 'bathtub' || kind === 'shower') {
        const room = roomIndexAt(rooms, f.position);
        if (room >= 0) wetRooms.add(room);
      }
    }
  const tileMask = new Uint8Array(cols * rows);
  const pixels = new Uint8Array(cols * rows * 4);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = rect.x + ((i + 0.5) * width) / cols,
        z = rect.y + ((j + 0.5) * depth) / rows;
      let energy = 0,
        vx = 0,
        vz = 0,
        height = 0;
      for (const win of windows) {
        const dx = win.x - x,
          dz = win.z - z;
        const front = dx * win.n.x + dz * win.n.y;
        const r2 = dx * dx + dz * dz;
        if (front < -0.02 || r2 > 100) continue;
        const distance = Math.sqrt(r2 + 0.36);
        let light = (win.area * (0.32 + (0.68 * front) / distance)) / (1.25 + r2);
        for (const b of blocks) {
          const det = dx * b.dz - dz * b.dx;
          if (Math.abs(det) < 1e-6) continue;
          const t = ((b.x - x) * b.dz - (b.z - z) * b.dx) / det;
          if (t <= 0.001 || t >= 0.999) continue;
          const u = ((b.x - x) * dz - (b.z - z) * dx) / det;
          if (u >= 0 && u <= 1) light *= b.transmission;
          if (!light) break;
        }
        energy += light;
        vx += (dx / distance) * light;
        vz += (dz / distance) * light;
        height += win.y * light;
      }
      const k = (j * cols + i) * 4;
      if (rooms && wetRooms.size && wetRooms.has(roomIndexAt(rooms, { x, y: z }))) tileMask[k / 4] = 255;
      const inv = 1 / Math.max(0.001, energy);
      pixels[k] = Math.round(255 * (1 - Math.exp(-1.6 * energy)));
      pixels[k + 1] = Math.round(127.5 * (1 + vx * inv));
      pixels[k + 2] = Math.round(127.5 * (1 + vz * inv));
      pixels[k + 3] = Math.min(255, Math.round(height * inv * 64));
    }
  const texture = new THREE.DataTexture(pixels, cols, rows);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const tiles = new THREE.DataTexture(tileMask, cols, rows, THREE.RedFormat);
  tiles.needsUpdate = true;
  return { texture, rect, tiles };
}

// vViewPosition includes instancing, skinning and object transforms. Work in
// linear irradiance before Three's BRDF, material AO, tone and display transform.
const bounce = `
  vec3 worldN = normal * mat3(viewMatrix);
  vec3 worldP = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec2 lightUV = (worldP.xz + worldN.xz * 0.07 - planRect.xy) / planRect.zw;
  vec4 field = texture2D(windowLight, lightUV);
  vec3 skyDir = normalize(vec3(field.g * 2.0 - 1.0, 0.42 + (field.a * 4.0 - worldP.y) * 0.45, field.b * 2.0 - 1.0));
  float facing = max(0.0, dot(worldN, skyDir));
  vec3 sky = vec3(0.93, 0.97, 1.0) * (0.78 + 1.9 * facing);
  vec3 groundBounce = vec3(1.0, 0.78, 0.56) * (0.53 - worldN.y * 0.36);
  float falloff = 1.0 - 0.24 * min(1.0, abs(worldP.y - field.a * 4.0));
  irradiance += field.r * falloff * (sky + groundBounce);
  #include <lights_fragment_end>
`;

// r187 reuses compiled programs when returning to the same mode. Keep
// Uniform objects stable across edits so cached programs see the new bake.
const fields = new WeakMap<
  THREE.Material,
  {
    light: THREE.Uniform<THREE.Texture | null>;
    rect: THREE.Uniform<THREE.Vector4>;
    tiles: THREE.Uniform<THREE.Texture | null>;
  }
>();

export function loadPaint(scene: THREE.Scene, renderer: THREE.WebGLRenderer, invalidate: () => void) {
  let cancelled = false;
  const walls: THREE.MeshStandardMaterial[] = [];
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material.name === 'wall-paint') walls.push(o.material);
  });
  const old = walls.map((m) => m.normalMap);
  const texture = loadKtx2Texture('/tour/paint-normal.ktx2', renderer, { repeat: true, anisotropy: 4 });
  void texture.then((t) => {
    if (!t || cancelled) return;
    t.repeat.setScalar(1 / 0.85);
    for (const mat of walls) mat.normalMap = t;
    invalidate();
  });
  return () => {
    cancelled = true;
    walls.forEach((m, i) => {
      m.normalMap = old[i];
    });
    void texture.then((t) => {
      const key = t && textureCache.keyOf(t);
      if (key) textureCache.release(key);
    });
  };
}

/** Scope the shader extension to this viewer. No persistent changes to shared
 * swatches, exported materials, studio clones or the project format. */
export function attachDaylight(scene: THREE.Scene, bake: ReturnType<typeof bakeDaylight>) {
  const undo = new Map<THREE.Material, () => void>();
  function patch(mat: THREE.Material) {
    if (!(mat instanceof THREE.MeshStandardMaterial) || undo.has(mat)) return;
    const uniforms = fields.get(mat) ?? {
      light: new THREE.Uniform<THREE.Texture | null>(null),
      rect: new THREE.Uniform(new THREE.Vector4()),
      tiles: new THREE.Uniform<THREE.Texture | null>(null),
    };
    uniforms.light.value = bake.texture;
    uniforms.rect.value.copy(bake.rect);
    uniforms.tiles.value = bake.tiles;
    fields.set(mat, uniforms);
    const original = mat.onBeforeCompile,
      key = mat.customProgramCacheKey;
    const prior = key.call(mat);
    const wall = mat.name === 'wall-paint';
    const glass = mat.name === 'glass';
    const drape = mat.name.startsWith('curtain_');
    mat.customProgramCacheKey = () =>
      prior + '|tour-daylight|' + (wall ? 'wall' : glass ? 'glass' : drape ? 'linen' : '');
    mat.onBeforeCompile = function (shader, renderer) {
      original.call(this, shader, renderer);
      shader.uniforms.windowLight = uniforms.light;
      shader.uniforms.planRect = uniforms.rect;
      shader.fragmentShader =
        'uniform sampler2D windowLight; uniform vec4 planRect;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_end>', bounce);
      if (wall) {
        shader.uniforms.tiles = uniforms.tiles;
        shader.fragmentShader =
          'uniform sampler2D tiles;\n' +
          shader.fragmentShader.replace(
            '#include <normal_fragment_begin>',
            `
          #include <normal_fragment_begin>
          vec3 wallP = cameraPosition - vViewPosition * mat3(viewMatrix);
          vec3 wallN = normal * mat3(viewMatrix);
          vec2 uvPlan = (wallP.xz + wallN.xz * 0.16 - planRect.xy) / planRect.zw;
          vec2 metres = vec2(dot(wallP.xz, vec2(wallN.z, -wallN.x)), wallP.y);
          vec2 tile = metres / vec2(0.6, 0.3);
          vec2 line = abs(fract(tile + 0.5) - 0.5) * vec2(0.6, 0.3);
          float seam = min(line.x, line.y);
          float grout = 1.0 - smoothstep(0.0007, 0.0016 + fwidth(seam), seam);
          float mottling = sin(metres.x * 17.0 + sin(metres.y * 5.0)) * sin(metres.y * 14.0 + metres.x * 3.0);
          diffuseColor.rgb *= 1.0 + 0.008 * mottling;
          if (texture2D(tiles, uvPlan).r > 0.5 && abs(wallN.y) < 0.1) {
            roughnessFactor = 0.34 + 0.44 * grout;
            diffuseColor.rgb *= vec3(0.95, 0.92, 0.87) * (1.0 - 0.22 * grout);
          }`,
          );
      }
      if (glass)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        float edge = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 5.0);
        diffuseColor.a *= mix(0.32, 1.0, edge);
        #include <opaque_fragment>`,
        );
      if (drape)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
        outgoingLight += diffuseColor.rgb * vec3(0.52,0.42,0.28) * field.r
          * (0.25 + 0.75 * abs(dot(worldN, skyDir)));
        #include <opaque_fragment>`,
        );
    };
    mat.needsUpdate = true;
    undo.set(mat, () => {
      uniforms.light.value = uniforms.tiles.value = null;
      mat.onBeforeCompile = original;
      mat.customProgramCacheKey = key;
      mat.needsUpdate = true;
    });
  }
  const contacts: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material.name === 'contact_shadow' && o.visible) {
      contacts.push(o);
      o.visible = false;
    }
    if (Array.isArray(o.material)) o.material.forEach(patch);
    else patch(o.material);
  });
  return () => {
    contacts.forEach((o) => {
      o.visible = true;
    });
    undo.forEach((restore) => restore());
    bake.texture.dispose();
    bake.tiles.dispose();
  };
}
