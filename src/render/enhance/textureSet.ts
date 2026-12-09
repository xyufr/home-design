import * as THREE from 'three';
import { nanoid } from 'nanoid';
import { assetsDb } from '../../lib/db';
import { AI_MAPS, type AiMapKind, type AiObject, type AiTextureRef, type MaterialAdjust, type ResolvedBinding } from '../reference/types';
import { blobToRgb, buildPbr, encode, photoRegion, warpQuad, type PbrSet, type Rgb } from './texture';
import { linearOfHex } from '../reference/features';

/**
 * AI Enhance texture sets: made once (from the photo, optionally refined by
 * Nano Banana 3), stored in IndexedDB as `aitex:<id>:<map>` with the project's
 * other reference assets, and loaded as three.js textures when the render needs
 * them. Moving the camera or furniture, changing light or reopening the project
 * reads these files again; it never calls the AI.
 */

export const TEXTURE_SIZES = [1024, 2048] as const;
export type TextureSize = (typeof TEXTURE_SIZES)[number];

const key = (id: string, map: AiMapKind) => `aitex:${id}:${map}`;

/** the sample patch's corners, or the middle half of the box when the model gave none */
export function sampleQuad(o: AiObject): [number, number][] {
  if (o.sample) return o.sample;
  const [x0, y0, x1, y1] = o.box;
  const mx = (x1 - x0) * 0.25;
  const my = (y1 - y0) * 0.25;
  return [
    [x0 + mx, y0 + my],
    [x1 - mx, y0 + my],
    [x1 - mx, y1 - my],
    [x0 + mx, y1 - my],
  ];
}

/** the perspective-corrected patch of the photo at size × size, and how many photo pixels its side had */
export async function cutPatch(photo: Blob, o: AiObject, size: number): Promise<{ patch: Rgb; sourcePx: number }> {
  const region = await photoRegion(photo, sampleQuad(o));
  return { patch: warpQuad(region, region.quad, size), sourcePx: Math.round(region.scale) };
}

async function save(set: PbrSet, tile: [number, number], refined: boolean): Promise<AiTextureRef> {
  const id = nanoid(10);
  const w = set.color.width;
  const h = set.color.height;
  const toRgb = (v: Float32Array) => v;
  const blobs: Record<AiMapKind, Blob> = {
    color: await encode(set.color.data, w, h, 'srgb'),
    normal: await encode(toRgb(set.normal), w, h, 'rgb'),
    roughness: await encode(set.roughness, w, h, 'gray'),
    ao: await encode(set.ao, w, h, 'gray'),
    height: await encode(set.height, w, h, 'gray'),
  };
  for (const k of AI_MAPS) await assetsDb.put(key(id, k), blobs[k], `${k}.${blobs[k].type === 'image/png' ? 'png' : 'webp'}`);
  return { id, size: w, tile, grain: set.grain, mean: set.mean, refined, madeAt: Date.now() };
}

/**
 * Browser-only extraction: perspective correction, light removal, the
 * measured albedo, seamless, derived maps. `albedo` null keeps the patch's own colour.
 */
export async function extractTexture(photo: Blob, o: AiObject, albedo: [number, number, number] | null, size: TextureSize): Promise<{ ref: AiTextureRef; sourcePx: number }> {
  const { patch, sourcePx } = await cutPatch(photo, o, size);
  const set = buildPbr(patch, albedo ?? linearOfHex(o.material.color), o.material.cls, o.material.pattern);
  return { ref: { ...(await save(set, o.sampleSize, false)), sourcePx }, sourcePx };
}

/** a Nano Banana 3 texture image (already flat and seamless as asked) → a stored set */
export async function textureFromImage(img: Blob, o: AiObject, albedo: [number, number, number] | null, size: TextureSize): Promise<AiTextureRef> {
  const rgb = await blobToRgb(img, size);
  const set = buildPbr(rgb, albedo, o.material.cls, o.material.pattern, true);
  return save(set, o.sampleSize, true);
}

/** the patch as a JPEG (sent to Nano Banana 3 as the texture's source) */
export async function patchJpeg(patch: Rgb): Promise<Blob> {
  const c = new OffscreenCanvas(patch.width, patch.height);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(patch.width, patch.height);
  const s = (v: number) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.min(1, v), 1 / 2.4) - 0.055) * 255);
  for (let i = 0; i < patch.width * patch.height; i++) {
    for (let k = 0; k < 3; k++) img.data[4 * i + k] = s(patch.data[3 * i + k]);
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
}

export async function textureMapBlob(id: string, map: AiMapKind): Promise<Blob | undefined> {
  return (await assetsDb.get(key(id, map)))?.blob;
}

/** deletes a set's files (a texture no binding uses any more) */
export async function removeTexture(id: string) {
  for (const k of AI_MAPS) await assetsDb.remove(key(id, k)).catch(() => undefined);
  evict(id);
}

/** the prompt that asks Nano Banana 3 for a clean texture of the patch */
export function texturePrompt(o: AiObject): string {
  const m = o.material;
  return [
    `Image 1 is a perspective-corrected patch of a real ${o.name} (${m.cls}${m.pattern !== 'other' ? `, ${m.pattern.replace('_', ' ')}` : ''}) cut from a room photo${m.description ? `: ${m.description}` : ''}.`,
    'Create a square, seamless, tileable PBR base colour (albedo) texture of exactly this material, seen straight on (orthographic, no perspective).',
    'Keep the same colour, pattern, grain direction and pattern scale as Image 1. Remove every shadow, light gradient, reflection, highlight and sheen: flat, even, neutral white light. Fill any occluded or missing areas with the same material. No objects, edges, seams, borders, text or vignetting.',
    'The left edge must continue the right edge and the top edge the bottom edge.',
  ].join(' ');
}

// ------------------------------------------------------------------ three.js

interface LoadedSet {
  color: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
  ao: THREE.Texture;
}

const loaded = new Map<string, Promise<LoadedSet>>();

async function texture(id: string, map: AiMapKind, srgb: boolean, maxSize: number): Promise<THREE.Texture> {
  const blob = await textureMapBlob(id, map);
  if (!blob) throw new Error(`AI texture missing: ${id}/${map}`);
  const probe = await createImageBitmap(blob);
  const size = Math.min(probe.width, maxSize);
  probe.close();
  // flipped while decoding: an ImageBitmap ignores texture.flipY, and box UVs run with v up
  const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  t.name = `ai:${id}:${map}`;
  t.userData.aiTexture = id;
  t.needsUpdate = true;
  return t;
}

/** the set's textures at most `maxSize` per side, decoded once and shared by every material using it */
export function loadTextureSet(ref: AiTextureRef, maxSize: number): Promise<LoadedSet> {
  const k = `${ref.id}@${Math.min(ref.size, maxSize)}`;
  let p = loaded.get(k);
  if (!p) {
    p = (async () => {
      const [color, normal, roughness, ao] = await Promise.all([texture(ref.id, 'color', true, maxSize), texture(ref.id, 'normal', false, maxSize), texture(ref.id, 'roughness', false, maxSize), texture(ref.id, 'ao', false, maxSize)]);
      return { color, normal, roughness, ao };
    })();
    loaded.set(k, p);
    p.catch(() => loaded.delete(k));
  }
  return p;
}

function evict(id: string) {
  for (const [k, p] of [...loaded]) {
    if (!k.startsWith(`${id}@`)) continue;
    loaded.delete(k);
    void p.then((s) => Object.values(s).forEach((t: THREE.Texture) => t.dispose())).catch(() => undefined);
  }
}

/** frees decoded sets no binding uses (GPU memory); their files stay for undo */
export function pruneLoaded(used: Set<string>) {
  for (const k of [...loaded.keys()]) {
    const id = k.slice(0, k.indexOf('@'));
    if (!used.has(id)) evict(id);
  }
}

/** sizes the textures are decoded at, per device tier */
export const TIER_TEXTURE: Record<string, number> = { low: 1024, medium: 2048, high: 2048 };

/** effective tile size in metres (the adjust slider scales it) */
export function tileOf(t: AiTextureRef, a?: MaterialAdjust): [number, number] {
  const k = Math.min(4, Math.max(0.25, a?.tileScale ?? 1));
  return [Math.max(0.02, t.tile[0] * k), Math.max(0.02, t.tile[1] * k)];
}

/**
 * The slot's material with the photo's texture set: a MeshPhysicalMaterial
 * copy of `base` (side, transparency, emissive kept) whose colour, normal,
 * roughness and AO maps are the extracted ones. Roughness and metalness factors
 * come from the analysis (or the sliders); glass becomes transmissive.
 * `repeat`: texture repeats over the mesh's UVs (1 for box-projected UVs in tile units).
 */
export function textureMaterial(base: THREE.Material, r: ResolvedBinding, set: LoadedSet | null, aiRoughness: number, repeat: [number, number] = [1, 1]): THREE.MeshPhysicalMaterial {
  const std = base as THREE.MeshStandardMaterial;
  const out = new THREE.MeshPhysicalMaterial();
  if (std.isMeshStandardMaterial) THREE.MeshStandardMaterial.prototype.copy.call(out, std);
  out.name = `${base.name || 'material'} · AI`;
  out.userData = { ...base.userData, reference: true, aiTexture: r.texture?.id };
  const a = r.adjust ?? {};
  const tint = a.tint ? new THREE.Color(a.tint) : new THREE.Color(1, 1, 1);
  const roughness = a.roughness ?? aiRoughness;
  const metal = a.metalness ?? (r.look.metalness ?? 0);
  if (set) {
    const wrap = (t: THREE.Texture) => {
      if (repeat[0] === 1 && repeat[1] === 1) return t;
      const c = t.clone();
      c.repeat.set(repeat[0], repeat[1]);
      c.needsUpdate = true;
      return c;
    };
    out.map = wrap(set.color);
    out.color.copy(tint);
    out.normalMap = wrap(set.normal);
    const ns = Math.min(2, Math.max(0, a.normalStrength ?? 1));
    out.normalScale.set(ns, ns);
    out.roughnessMap = wrap(set.roughness);
    // the map varies around 0.5: the factor puts its mean on the target
    out.roughness = Math.min(2, Math.max(0.04, roughness * 2));
    out.aoMap = wrap(set.ao);
    out.aoMapIntensity = 1;
    out.metalnessMap = null;
  } else {
    out.color.copy(tint);
    if (r.look.color) out.color.multiply(new THREE.Color(r.look.color[0], r.look.color[1], r.look.color[2]));
    out.roughness = roughness;
  }
  out.metalness = Math.min(1, Math.max(0, metal));
  if (r.look.sheen !== undefined && !set?.color) out.sheen = r.look.sheen;
  if (r.cls === 'fabric') {
    out.sheen = Math.max(out.sheen, 0.4);
    out.sheenRoughness = 0.55;
    out.sheenColor.setRGB(0.9, 0.9, 0.88).multiply(tint);
  }
  const opacity = Math.min(1, Math.max(0.02, a.opacity ?? 1));
  if (r.cls === 'glass') {
    // frosted or clear glass: transmission, the opacity slider tints it towards milky
    out.transmission = 1;
    out.ior = 1.5;
    out.thickness = 0.006;
    out.roughness = Math.min(1, roughness);
    out.roughnessMap = null;
    out.map = null;
    out.aoMap = null;
    out.transparent = true;
    out.opacity = Math.max(0.15, opacity);
    out.depthWrite = false;
  } else if (opacity < 0.98) {
    out.transparent = true;
    out.opacity = opacity;
  }
  out.needsUpdate = true;
  return out;
}

/** true when a binding replaces its slot's maps (an extracted texture, or a glass / hand-set material) */
export function replacesMaterial(r: ResolvedBinding) {
  return !!r.texture || r.cls === 'glass';
}
