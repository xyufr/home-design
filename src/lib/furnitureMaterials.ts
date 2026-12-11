import * as THREE from 'three';
import { cacheDb } from './db';
import { materialCache, textureCache } from './resourceCache';

/**
 * Shared, lazy-loaded PBR materials and textures for upgraded house furniture.
 *
 * Design goals:
 *  - Immediate synchronous render via procedural woven/wood CanvasTextures so
 *    first-frame rendering is instant (and works cleanly in headless/test runs).
 *  - Asynchronous upgrade from the bundled CC0 PolyHaven maps in
 *    `public/materials/<id>/{color,normal,roughness}.jpg` (cached in IndexedDB).
 *    Decoded maps are painted directly into the existing CanvasTextures in place,
 *    so zero material swaps or WebGL shader recompiles occur.
 *  - Albedo maps for tintable fabrics are luminance-normalized to neutral white
 *    (~0.95 mean) while preserving real fiber weave contrast, so any user-chosen
 *    colour swatch tints accurately without blue-shift or darkening.
 *  - Roughness maps are remapped into realistic matte fabric ranges (0.84–0.97)
 *    to eliminate plastic/glossy sheen.
 */

export type FabricPreset = 'linen' | 'melange' | 'wool' | 'boucle';
export type WoodPreset = 'oak' | 'walnut' | 'ash';

interface WoodConfig {
  libraryId: string;
  tileMeters: number;
  grainContrast: number;
  roughRange: [number, number];
  normalScale: number;
}

const WOOD_CONFIG: Record<WoodPreset, WoodConfig> = {
  oak: {
    libraryId: 'wood_oak',
    tileMeters: 0.9,
    grainContrast: 0.55,
    roughRange: [0.42, 0.64],
    normalScale: 0.48,
  },
  walnut: {
    libraryId: 'wood_walnut',
    tileMeters: 0.85,
    grainContrast: 0.58,
    roughRange: [0.36, 0.56],
    normalScale: 0.46,
  },
  ash: {
    libraryId: 'wood_ash',
    tileMeters: 0.95,
    grainContrast: 0.46,
    roughRange: [0.44, 0.64],
    normalScale: 0.42,
  },
};

interface FabricConfig {
  libraryId: string;
  /** real-world tile size in metres (for reference / UVs) */
  tileMeters: number;
  /** contrast strength of neutral weave luminance variation (0–1) */
  weaveContrast: number;
  /** target roughness range [min, max] */
  roughRange: [number, number];
  /** tangent-space normal map scale */
  normalScale: number;
  /** procedural fallback weave frequency */
  fallbackPitch: number;
}

const FABRIC_CONFIG: Record<FabricPreset, FabricConfig> = {
  linen: {
    libraryId: 'fabric_linen',
    tileMeters: 0.26,
    weaveContrast: 0.42,
    roughRange: [0.84, 0.96],
    normalScale: 0.72,
    fallbackPitch: 4,
  },
  melange: {
    libraryId: 'fabric_melange',
    tileMeters: 0.28,
    weaveContrast: 0.48,
    roughRange: [0.85, 0.97],
    normalScale: 0.68,
    fallbackPitch: 5,
  },
  wool: {
    libraryId: 'fabric_wool',
    tileMeters: 0.27,
    weaveContrast: 0.44,
    roughRange: [0.86, 0.98],
    normalScale: 0.78,
    fallbackPitch: 4,
  },
  boucle: {
    libraryId: 'fabric_boucle',
    tileMeters: 0.3,
    weaveContrast: 0.5,
    roughRange: [0.88, 0.99],
    normalScale: 0.92,
    fallbackPitch: 6,
  },
};

export interface PbrMapSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const ALBEDO_SIZE = 512;
const NORMAL_SIZE = 512;
const ROUGH_SIZE = 256;
const WOOD_SIZE = 256;

type Listener = () => void;
const listeners = new Set<Listener>();

/** Subscribe to notifications when lazy-loaded CC0 furniture maps finish uploading. */
export function onFurnitureTexturesLoaded(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notifyLoaded() {
  for (const cb of listeners) {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  }
}

const hasCanvas2D = typeof document !== 'undefined';

function makeCanvas(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function configureTexture(tex: THREE.CanvasTexture, srgb: boolean): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic fast hash in [0, 1] for procedural fallback fabric weave. */
function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Paints a crisp procedural woven cloth placeholder into the 3 canvases synchronously. */
function paintProceduralFabric(
  albedoCanvas: HTMLCanvasElement,
  normalCanvas: HTMLCanvasElement,
  roughCanvas: HTMLCanvasElement,
  cfg: FabricConfig,
) {
  const ctxA = albedoCanvas.getContext('2d');
  const ctxN = normalCanvas.getContext('2d');
  const ctxR = roughCanvas.getContext('2d');
  if (!ctxA || !ctxN || !ctxR) return;

  const size = albedoCanvas.width;
  const imgA = ctxA.createImageData(size, size);
  const imgN = ctxN.createImageData(size, size);
  const pitch = cfg.fallbackPitch;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const wx = Math.sin((x / pitch) * Math.PI * 2);
      const wy = Math.sin((y / pitch) * Math.PI * 2);
      const cell = ((Math.floor(x / pitch) + Math.floor(y / pitch)) & 1) === 0;
      const weave = cell ? wx * 0.55 + wy * 0.2 : wy * 0.55 + wx * 0.2;
      const slub = (hash2(Math.floor(x / 2), Math.floor(y / 2)) - 0.5) * 0.14;
      const lum = Math.max(0.76, Math.min(1.0, 0.94 + weave * 0.055 + slub));
      const v = Math.round(lum * 255);
      imgA.data[i] = v;
      imgA.data[i + 1] = v;
      imgA.data[i + 2] = v;
      imgA.data[i + 3] = 255;

      const nx = Math.cos((x / pitch) * Math.PI * 2) * (cell ? 0.35 : 0.15);
      const ny = Math.cos((y / pitch) * Math.PI * 2) * (cell ? 0.15 : 0.35);
      imgN.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      imgN.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      imgN.data[i + 2] = 242;
      imgN.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxN.putImageData(imgN, 0, 0);

  const rSize = roughCanvas.width;
  const imgR = ctxR.createImageData(rSize, rSize);
  const [rMin, rMax] = cfg.roughRange;
  const rMid = (rMin + rMax) * 0.5;
  const rSpan = (rMax - rMin) * 0.5;
  for (let y = 0; y < rSize; y++) {
    for (let x = 0; x < rSize; x++) {
      const i = (y * rSize + x) * 4;
      const n = (hash2(x, y) - 0.5) * 2;
      const rv = Math.round(Math.max(0, Math.min(1, rMid + n * rSpan)) * 255);
      imgR.data[i] = rv;
      imgR.data[i + 1] = rv;
      imgR.data[i + 2] = rv;
      imgR.data[i + 3] = 255;
    }
  }
  ctxR.putImageData(imgR, 0, 0);
}

/** Paints a warm procedural oak grain placeholder synchronously. */
function paintProceduralOak(
  albedoCanvas: HTMLCanvasElement,
  normalCanvas: HTMLCanvasElement,
  roughCanvas: HTMLCanvasElement,
) {
  const ctxA = albedoCanvas.getContext('2d');
  const ctxN = normalCanvas.getContext('2d');
  const ctxR = roughCanvas.getContext('2d');
  if (!ctxA || !ctxN || !ctxR) return;

  const size = albedoCanvas.width;
  const imgA = ctxA.createImageData(size, size);
  const imgN = ctxN.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const u = x / size;
      const v = y / size;
      const grain = Math.sin((u * 26 + Math.sin(v * 6) * 0.35) * Math.PI * 2) * 0.5 + 0.5;
      const fine = hash2(x, Math.floor(y / 6)) * 0.14;
      const t = grain * 0.16 + fine;
      imgA.data[i] = Math.round((0.96 - t * 0.22) * 255);
      imgA.data[i + 1] = Math.round((0.92 - t * 0.25) * 255);
      imgA.data[i + 2] = Math.round((0.86 - t * 0.28) * 255);
      imgA.data[i + 3] = 255;

      imgN.data[i] = Math.round((0.5 + (grain - 0.5) * 0.16) * 255);
      imgN.data[i + 1] = 128;
      imgN.data[i + 2] = 250;
      imgN.data[i + 3] = 255;

      const rv = Math.round((0.46 + t * 0.22) * 255);
      imgR.data[i] = rv;
      imgR.data[i + 1] = rv;
      imgR.data[i + 2] = rv;
      imgR.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxN.putImageData(imgN, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
}

async function fetchImageBlob(url: string): Promise<Blob | null> {
  if (typeof fetch === 'undefined') return null;
  try {
    const cached = await cacheDb.get(url).catch(() => undefined);
    if (cached && cached.data instanceof ArrayBuffer) {
      return new Blob([cached.data]);
    }
    const res = await fetch(url);
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
    const buf = await res.arrayBuffer();
    cacheDb.put(url, buf).catch(() => undefined);
    return new Blob([buf]);
  } catch {
    return null;
  }
}

async function decodeBitmap(blob: Blob, size: number): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap === 'undefined') return null;
  try {
    const full = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (full.width === size && full.height === size) return full;
    const resized = await createImageBitmap(full, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: 'high',
    });
    full.close();
    return resized;
  } catch {
    return null;
  }
}

/**
 * Converts a raw fabric color bitmap into a neutral luminance-normalized weave
 * detail map centered near white (~0.95) so any material.color tints cleanly.
 */
function paintNormalizedFabricAlbedo(canvas: HTMLCanvasElement, bitmap: ImageBitmap, contrast: number) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const n = canvas.width;
  ctx.drawImage(bitmap, 0, 0, n, n);
  const img = ctx.getImageData(0, 0, n, n);
  const d = img.data;
  const count = n * n;
  const lum = new Float32Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const l = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
    lum[i] = l;
    sum += l;
  }
  const mean = Math.max(0.05, sum / count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    // ratio relative to mean luminance, scaled by contrast and centered around 0.95
    const delta = (lum[i] / mean - 1.0) * contrast;
    const v = Math.max(0.62, Math.min(1.0, 0.95 + delta));
    const byte = Math.round(v * 255);
    d[o] = byte;
    d[o + 1] = byte;
    d[o + 2] = byte;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** Remaps a raw roughness bitmap into [minR, maxR] so cloth stays authentically matte. */
function paintRemappedRoughness(canvas: HTMLCanvasElement, bitmap: ImageBitmap, range: [number, number]) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const n = canvas.width;
  ctx.drawImage(bitmap, 0, 0, n, n);
  const img = ctx.getImageData(0, 0, n, n);
  const d = img.data;
  const count = n * n;
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < count; i++) {
    const r = d[i * 4 + 1] / 255;
    sum += r;
    sum2 += r * r;
  }
  const mean = sum / count;
  const std = Math.max(0.03, Math.sqrt(Math.max(0, sum2 / count - mean * mean)));
  const [lo, hi] = range;
  const targetMid = (lo + hi) * 0.5;
  const targetHalf = (hi - lo) * 0.5;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const r = d[o + 1] / 255;
    const z = Math.max(-2, Math.min(2, (r - mean) / (std * 2)));
    const mapped = Math.max(lo, Math.min(hi, targetMid + z * targetHalf));
    const byte = Math.round(mapped * 255);
    d[o] = byte;
    d[o + 1] = byte;
    d[o + 2] = byte;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

const loadPromises = new Map<string, Promise<void>>();
const fabricSets = new Map<FabricPreset, PbrMapSet>();
const woodSets = new Map<WoodPreset, PbrMapSet>();
let stoneSet: PbrMapSet | null = null;

function createFallbackMaps(size: number, roughSize: number): {
  aCanvas: HTMLCanvasElement;
  nCanvas: HTMLCanvasElement;
  rCanvas: HTMLCanvasElement;
  set: PbrMapSet;
} {
  const aCanvas = makeCanvas(size);
  const nCanvas = makeCanvas(size);
  const rCanvas = makeCanvas(roughSize);
  const set: PbrMapSet = {
    map: configureTexture(new THREE.CanvasTexture(aCanvas), true),
    normalMap: configureTexture(new THREE.CanvasTexture(nCanvas), false),
    roughnessMap: configureTexture(new THREE.CanvasTexture(rCanvas), false),
  };
  return { aCanvas, nCanvas, rCanvas, set };
}

function getFabricMaps(preset: FabricPreset): PbrMapSet | null {
  if (!hasCanvas2D) return null;
  const hit = fabricSets.get(preset);
  if (hit) return hit;

  const cfg = FABRIC_CONFIG[preset];
  const { aCanvas, nCanvas, rCanvas, set } = createFallbackMaps(ALBEDO_SIZE, ROUGH_SIZE);
  paintProceduralFabric(aCanvas, nCanvas, rCanvas, cfg);
  set.map.needsUpdate = true;
  set.normalMap.needsUpdate = true;
  set.roughnessMap.needsUpdate = true;

  // Register in shared textureCache so PerfMonitor / cache stats track them
  textureCache.peekOrCreate(`furn-tex|${preset}|map`, () => set.map);
  textureCache.peekOrCreate(`furn-tex|${preset}|normal`, () => set.normalMap);
  textureCache.peekOrCreate(`furn-tex|${preset}|rough`, () => set.roughnessMap);
  fabricSets.set(preset, set);

  const p = (async () => {
    const base = `/materials/${cfg.libraryId}`;
    const [bColor, bNormal, bRough] = await Promise.all([
      fetchImageBlob(`${base}/color.jpg`),
      fetchImageBlob(`${base}/normal.jpg`),
      fetchImageBlob(`${base}/roughness.jpg`),
    ]);
    let changed = false;
    if (bColor) {
      const bmp = await decodeBitmap(bColor, ALBEDO_SIZE);
      if (bmp) {
        paintNormalizedFabricAlbedo(aCanvas, bmp, cfg.weaveContrast);
        bmp.close();
        set.map.needsUpdate = true;
        changed = true;
      }
    }
    if (bNormal) {
      const bmp = await decodeBitmap(bNormal, NORMAL_SIZE);
      if (bmp) {
        const ctx = nCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bmp, 0, 0, NORMAL_SIZE, NORMAL_SIZE);
          set.normalMap.needsUpdate = true;
          changed = true;
        }
        bmp.close();
      }
    }
    if (bRough) {
      const bmp = await decodeBitmap(bRough, ROUGH_SIZE);
      if (bmp) {
        paintRemappedRoughness(rCanvas, bmp, cfg.roughRange);
        bmp.close();
        set.roughnessMap.needsUpdate = true;
        changed = true;
      }
    }
    if (changed) notifyLoaded();
  })();
  loadPromises.set(preset, p);
  return set;
}

function getWoodMaps(preset: WoodPreset): PbrMapSet | null {
  if (!hasCanvas2D) return null;
  const hit = woodSets.get(preset);
  if (hit) return hit;

  const cfg = WOOD_CONFIG[preset];
  const { aCanvas, nCanvas, rCanvas, set } = createFallbackMaps(WOOD_SIZE, WOOD_SIZE);
  paintProceduralOak(aCanvas, nCanvas, rCanvas);
  set.map.needsUpdate = true;
  set.normalMap.needsUpdate = true;
  set.roughnessMap.needsUpdate = true;

  textureCache.peekOrCreate(`furn-tex|wood-${preset}|map`, () => set.map);
  textureCache.peekOrCreate(`furn-tex|wood-${preset}|normal`, () => set.normalMap);
  textureCache.peekOrCreate(`furn-tex|wood-${preset}|rough`, () => set.roughnessMap);
  woodSets.set(preset, set);

  const p = (async () => {
    const base = `/materials/${cfg.libraryId}`;
    const [bColor, bNormal, bRough] = await Promise.all([
      fetchImageBlob(`${base}/color.jpg`),
      fetchImageBlob(`${base}/normal.jpg`),
      fetchImageBlob(`${base}/roughness.jpg`),
    ]);
    let changed = false;
    if (bColor) {
      const bmp = await decodeBitmap(bColor, WOOD_SIZE);
      if (bmp) {
        paintNormalizedFabricAlbedo(aCanvas, bmp, cfg.grainContrast);
        bmp.close();
        set.map.needsUpdate = true;
        changed = true;
      }
    }
    if (bNormal) {
      const bmp = await decodeBitmap(bNormal, WOOD_SIZE);
      if (bmp) {
        const ctx = nCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bmp, 0, 0, WOOD_SIZE, WOOD_SIZE);
          set.normalMap.needsUpdate = true;
          changed = true;
        }
        bmp.close();
      }
    }
    if (bRough) {
      const bmp = await decodeBitmap(bRough, WOOD_SIZE);
      if (bmp) {
        paintRemappedRoughness(rCanvas, bmp, cfg.roughRange);
        bmp.close();
        set.roughnessMap.needsUpdate = true;
        changed = true;
      }
    }
    if (changed) notifyLoaded();
  })();
  loadPromises.set(`wood-${preset}`, p);
  return set;
}

/** Paints a crisp procedural honed granite / quartz countertop placeholder synchronously. */
function paintProceduralStone(
  albedoCanvas: HTMLCanvasElement,
  normalCanvas: HTMLCanvasElement,
  roughCanvas: HTMLCanvasElement,
) {
  const ctxA = albedoCanvas.getContext('2d');
  const ctxN = normalCanvas.getContext('2d');
  const ctxR = roughCanvas.getContext('2d');
  if (!ctxA || !ctxN || !ctxR) return;

  const size = albedoCanvas.width;
  const imgA = ctxA.createImageData(size, size);
  const imgN = ctxN.createImageData(size, size);
  const imgR = ctxR.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const fine = hash2(x, y) - 0.5;
      const fleck = hash2(Math.floor(x / 3), Math.floor(y / 3)) - 0.5;
      const vein = Math.sin((x * 0.04 + y * 0.025 + Math.sin(y * 0.05) * 2.4)) * 0.5 + 0.5;
      const lum = Math.max(0.76, Math.min(1.0, 0.93 + fine * 0.06 + fleck * 0.09 + (vein - 0.5) * 0.05));
      const v = Math.round(lum * 255);
      imgA.data[i] = v;
      imgA.data[i + 1] = v;
      imgA.data[i + 2] = v;
      imgA.data[i + 3] = 255;

      imgN.data[i] = Math.round((0.5 + fleck * 0.14) * 255);
      imgN.data[i + 1] = Math.round((0.5 + fine * 0.14) * 255);
      imgN.data[i + 2] = 252;
      imgN.data[i + 3] = 255;

      const rv = Math.round((0.24 + (0.5 - fleck) * 0.12) * 255);
      imgR.data[i] = rv;
      imgR.data[i + 1] = rv;
      imgR.data[i + 2] = rv;
      imgR.data[i + 3] = 255;
    }
  }
  ctxA.putImageData(imgA, 0, 0);
  ctxN.putImageData(imgN, 0, 0);
  ctxR.putImageData(imgR, 0, 0);
}

function getStoneMaps(): PbrMapSet | null {
  if (!hasCanvas2D) return null;
  if (stoneSet) return stoneSet;

  const { aCanvas, nCanvas, rCanvas, set } = createFallbackMaps(WOOD_SIZE, WOOD_SIZE);
  paintProceduralStone(aCanvas, nCanvas, rCanvas);
  set.map.needsUpdate = true;
  set.normalMap.needsUpdate = true;
  set.roughnessMap.needsUpdate = true;

  textureCache.peekOrCreate('furn-tex|stone-granite|map', () => set.map);
  textureCache.peekOrCreate('furn-tex|stone-granite|normal', () => set.normalMap);
  textureCache.peekOrCreate('furn-tex|stone-granite|rough', () => set.roughnessMap);
  stoneSet = set;

  const p = (async () => {
    const base = '/materials/stone_granite';
    const [bColor, bNormal, bRough] = await Promise.all([
      fetchImageBlob(`${base}/color.jpg`),
      fetchImageBlob(`${base}/normal.jpg`),
      fetchImageBlob(`${base}/roughness.jpg`),
    ]);
    let changed = false;
    if (bColor) {
      const bmp = await decodeBitmap(bColor, WOOD_SIZE);
      if (bmp) {
        paintNormalizedFabricAlbedo(aCanvas, bmp, 0.34);
        bmp.close();
        set.map.needsUpdate = true;
        changed = true;
      }
    }
    if (bNormal) {
      const bmp = await decodeBitmap(bNormal, WOOD_SIZE);
      if (bmp) {
        const ctx = nCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bmp, 0, 0, WOOD_SIZE, WOOD_SIZE);
          set.normalMap.needsUpdate = true;
          changed = true;
        }
        bmp.close();
      }
    }
    if (bRough) {
      const bmp = await decodeBitmap(bRough, WOOD_SIZE);
      if (bmp) {
        paintRemappedRoughness(rCanvas, bmp, [0.16, 0.34]);
        bmp.close();
        set.roughnessMap.needsUpdate = true;
        changed = true;
      }
    }
    if (changed) notifyLoaded();
  })();
  loadPromises.set('stone-granite', p);
  return set;
}

/** Ensures all requested PBR texture sets have finished decoding from public/materials/. */
export async function preloadFurnitureMaterials(
  presets: readonly FabricPreset[] = ['linen', 'melange', 'wool', 'boucle'],
  woods: readonly WoodPreset[] = ['oak', 'walnut', 'ash'],
): Promise<void> {
  for (const p of presets) getFabricMaps(p);
  for (const w of woods) getWoodMaps(w);
  getStoneMaps();
  await Promise.all([...loadPromises.values()]);
}

/** Shared PBR fabric MeshPhysicalMaterial with realistic textile grazing sheen (cached by colour + preset). */
export function sofaFabricMaterial(color: string, preset: FabricPreset = 'linen'): THREE.MeshPhysicalMaterial {
  const key = `furn-fabric|${preset}|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const cfg = FABRIC_CONFIG[preset];
    const maps = getFabricMaps(preset);
    const sheenCol = new THREE.Color(color).lerp(new THREE.Color('#fff9f0'), 0.45);
    const mat = new THREE.MeshPhysicalMaterial({
      name: `sofa_fabric_${preset}`,
      color,
      roughness: maps ? 1.0 : 0.92,
      metalness: 0.0,
      sheen: 0.72,
      sheenRoughness: 0.62,
      sheenColor: sheenCol,
      envMapIntensity: 0.78,
      vertexColors: true,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(cfg.normalScale, cfg.normalScale),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
    return mat;
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR piping / welt seam material (subtle tone-on-tone deeper shade). */
export function sofaPipingMaterial(color: string, preset: FabricPreset = 'linen'): THREE.MeshPhysicalMaterial {
  const c = new THREE.Color(color).multiplyScalar(0.87);
  const hex = `#${c.getHexString()}`;
  const key = `furn-piping|${preset}|${hex}`;
  return materialCache.peekOrCreate(key, () => {
    const maps = getFabricMaps(preset);
    return new THREE.MeshPhysicalMaterial({
      name: `sofa_piping_${preset}`,
      color: hex,
      roughness: maps ? 1.0 : 0.94,
      metalness: 0.0,
      sheen: 0.55,
      sheenRoughness: 0.68,
      envMapIntensity: 0.72,
      vertexColors: true,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(0.45, 0.45),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR accent throw-pillow material (harmonious lighter woven shade). */
export function sofaAccentMaterial(color: string, preset: FabricPreset = 'linen'): THREE.MeshPhysicalMaterial {
  const base = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  // Harmonious designer contrast: warm off-white for medium/dark colours, soft taupe for very light colours
  const accent = new THREE.Color();
  if (hsl.l > 0.72) {
    accent.copy(base).multiplyScalar(0.84);
  } else {
    accent.copy(base).lerp(new THREE.Color('#f4efe6'), 0.42);
  }
  const hex = `#${accent.getHexString()}`;
  const key = `furn-accent|${preset}|${hex}`;
  return materialCache.peekOrCreate(key, () => {
    const maps = getFabricMaps(preset);
    const cfg = FABRIC_CONFIG[preset];
    return new THREE.MeshPhysicalMaterial({
      name: `sofa_accent_${preset}`,
      color: hex,
      roughness: maps ? 1.0 : 0.92,
      metalness: 0.0,
      sheen: 0.75,
      sheenRoughness: 0.58,
      sheenColor: new THREE.Color(hex).lerp(new THREE.Color('#fffaf2'), 0.5),
      envMapIntensity: 0.8,
      vertexColors: true,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(cfg.normalScale * 0.9, cfg.normalScale * 0.9),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR solid wood material (oak, walnut, ash) with satin oiled-wood clearcoat & lazy-loaded grain maps. */
export function furnitureWoodMaterial(color: string, preset: WoodPreset = 'oak'): THREE.MeshPhysicalMaterial {
  const key = `furn-wood|${preset}|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const cfg = WOOD_CONFIG[preset];
    const maps = getWoodMaps(preset);
    return new THREE.MeshPhysicalMaterial({
      name: `furniture_wood_${preset}`,
      color,
      roughness: maps ? 1.0 : 0.5,
      metalness: 0.0,
      clearcoat: 0.14,
      clearcoatRoughness: 0.36,
      envMapIntensity: 0.95,
      vertexColors: true,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(cfg.normalScale, cfg.normalScale),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR solid oak wood material for sofa & armchair legs. */
export function sofaOakMaterial(color = '#b58654'): THREE.MeshPhysicalMaterial {
  return furnitureWoodMaterial(color, 'oak');
}

/** Shared PBR matte/eggshell lacquer material for painted furniture & cabinetry. */
export function furniturePaintedMaterial(color: string, roughness = 0.44): THREE.MeshPhysicalMaterial {
  const r = Math.round(roughness * 100);
  const key = `furn-painted|${color.toLowerCase()}|${r}`;
  return materialCache.peekOrCreate(key, () =>
    new THREE.MeshPhysicalMaterial({
      name: 'furniture_painted_matte',
      color,
      roughness,
      metalness: 0.02,
      clearcoat: 0.16,
      clearcoatRoughness: 0.3,
      envMapIntensity: 0.9,
      vertexColors: true,
    }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR metal material for legs, frames, rails, and cabinet hardware. */
export function furnitureMetalMaterial(
  color: string,
  finish: 'powder' | 'brushed' | 'brass' = 'powder',
): THREE.MeshPhysicalMaterial {
  const key = `furn-metal|${finish}|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const roughness = finish === 'powder' ? 0.4 : finish === 'brass' ? 0.24 : 0.26;
    const metalness = finish === 'powder' ? 0.25 : finish === 'brass' ? 0.88 : 0.84;
    return new THREE.MeshPhysicalMaterial({
      name: `furniture_metal_${finish}`,
      color,
      roughness,
      metalness,
      clearcoat: finish === 'powder' ? 0.2 : 0.1,
      clearcoatRoughness: 0.28,
      envMapIntensity: finish === 'powder' ? 0.95 : 1.35,
      vertexColors: true,
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR glazed ceramic material for basins, tubs, toilets & vases. */
export function furnitureCeramicMaterial(color = '#f6f5f2'): THREE.MeshPhysicalMaterial {
  const key = `furn-ceramic|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () =>
    new THREE.MeshPhysicalMaterial({
      name: 'furniture_ceramic',
      color,
      roughness: 0.14,
      metalness: 0.02,
      clearcoat: 0.65,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.2,
      vertexColors: true,
    }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Shared honed stone / quartz countertop PBR material for kitchen base cabinets & bar counters. */
export function countertopStoneMaterial(color = '#2b2d30'): THREE.MeshPhysicalMaterial {
  const key = `furn-countertop|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const maps = getStoneMaps();
    return new THREE.MeshPhysicalMaterial({
      name: 'kitchen_countertop_stone',
      color,
      roughness: maps ? 1.0 : 0.26,
      metalness: 0.02,
      clearcoat: 0.36,
      clearcoatRoughness: 0.14,
      reflectivity: 0.82,
      envMapIntensity: 1.25,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(0.28, 0.28),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared PBR wood material for appliance / cabinetry meshes without vertex-color AO attributes. */
export function cabinetWoodMaterial(color: string, preset: WoodPreset = 'oak'): THREE.MeshPhysicalMaterial {
  const key = `cab-wood|${preset}|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const cfg = WOOD_CONFIG[preset];
    const maps = getWoodMaps(preset);
    return new THREE.MeshPhysicalMaterial({
      name: `cabinet_wood_${preset}`,
      color,
      roughness: maps ? 1.0 : 0.48,
      metalness: 0.0,
      clearcoat: 0.18,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.95,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(cfg.normalScale * 0.85, cfg.normalScale * 0.85),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/**
 * Shared architectural window curtain PBR material (woven linen drapes or
 * backlit translucent sheer voile) with fabric grazing sheen & warm daylight transmission.
 */
export function curtainFabricMaterial(color = '#f0ebe2', sheer = false): THREE.MeshPhysicalMaterial {
  const key = `arch-curtain|${sheer ? 'sheer' : 'drape'}|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const maps = getFabricMaps('linen');
    return new THREE.MeshPhysicalMaterial({
      name: sheer ? 'curtain_sheer_voile' : 'curtain_linen_drape',
      color,
      roughness: maps ? 1.0 : 0.92,
      metalness: 0.0,
      side: THREE.DoubleSide,
      vertexColors: true,
      sheen: sheer ? 0.65 : 0.88,
      sheenRoughness: sheer ? 0.65 : 0.54,
      sheenColor: new THREE.Color('#fffaf0'),
      // Warm backlit daylight transmission / subsurface glow through linen & voile
      emissive: new THREE.Color(sheer ? '#fff8eb' : '#fff0d8'),
      emissiveIntensity: sheer ? 0.28 : 0.07,
      envMapIntensity: 0.72,
      transparent: sheer,
      opacity: sheer ? 0.28 : 1.0,
      depthWrite: !sheer,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(sheer ? 0.32 : 0.68, sheer ? 0.32 : 0.68),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared warm glowing lampshade fabric material. */
export function furnitureLampShadeMaterial(color: string): THREE.MeshPhysicalMaterial {
  const key = `furn-shade|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () => {
    const maps = getFabricMaps('linen');
    return new THREE.MeshPhysicalMaterial({
      name: 'furniture_lamp_shade',
      color,
      roughness: maps ? 1.0 : 0.9,
      metalness: 0,
      sheen: 0.6,
      sheenRoughness: 0.65,
      side: THREE.DoubleSide,
      emissive: '#ffd59c',
      emissiveIntensity: 0.42,
      vertexColors: true,
      ...(maps
        ? {
            map: maps.map,
            normalMap: maps.normalMap,
            normalScale: new THREE.Vector2(0.45, 0.45),
            roughnessMap: maps.roughnessMap,
          }
        : {}),
    });
  }) as THREE.MeshPhysicalMaterial;
}

/** Shared reflective mirror glass material. */
export function furnitureMirrorMaterial(): THREE.MeshPhysicalMaterial {
  return materialCache.peekOrCreate('furn-mirror-glass', () =>
    new THREE.MeshPhysicalMaterial({
      name: 'furniture_mirror_glass',
      color: '#e6edf2',
      roughness: 0.04,
      metalness: 0.94,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.65,
      vertexColors: true,
    }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Real-world wood UV tile size in metres. */
export function woodTileMeters(preset: WoodPreset): number {
  return WOOD_CONFIG[preset].tileMeters;
}

let plasterNormalTex: THREE.CanvasTexture | null = null;

/** Subtle shared matte plaster micro-normal map for walls (1 tiny 256×256 texture shared by all walls). */
export function wallPlasterNormalMap(): THREE.CanvasTexture | null {
  if (!hasCanvas2D) return null;
  if (plasterNormalTex) return plasterNormalTex;
  const N = 256;
  const c = makeCanvas(N);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const n1 = hash2(x, y) - 0.5;
      const n2 = hash2(Math.floor(x / 3), Math.floor(y / 3)) - 0.5;
      const nx = (n1 * 0.22 + n2 * 0.32) * 0.45;
      const ny = (hash2(x + 17, y + 31) - 0.5) * 0.25 + n2 * 0.22;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i + 2] = 250;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  plasterNormalTex = configureTexture(new THREE.CanvasTexture(c), false);
  plasterNormalTex.repeat.set(1.5, 1.5);
  textureCache.peekOrCreate('furn-tex|wall-plaster-normal', () => plasterNormalTex!);
  return plasterNormalTex;
}

/** Shared recessed dark matte plinth material for sofa-beds. */
export function sofaPlinthMaterial(color = '#2b2a29'): THREE.MeshStandardMaterial {
  const key = `furn-plinth|${color.toLowerCase()}`;
  return materialCache.peekOrCreate(key, () =>
    new THREE.MeshStandardMaterial({
      name: 'sofa_plinth',
      color,
      roughness: 0.86,
      metalness: 0.05,
      vertexColors: true,
    }),
  ) as THREE.MeshStandardMaterial;
}

let shadowTex: THREE.CanvasTexture | null = null;

function getContactShadowTexture(): THREE.CanvasTexture | null {
  if (!hasCanvas2D) return null;
  if (shadowTex) return shadowTex;
  const N = 128;
  const c = makeCanvas(N);
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  // Soft multi-layered rounded-rectangle contact AO shadow (stronger core grounding, smooth outer penumbra)
  ctx.clearRect(0, 0, N, N);
  const layers: { pad: number; rad: number; blur: number; alpha: number }[] = [
    { pad: 17, rad: 24, blur: 18, alpha: 0.25 },
    { pad: 24, rad: 18, blur: 10, alpha: 0.34 },
    { pad: 31, rad: 14, blur: 4, alpha: 0.38 },
  ];
  for (const l of layers) {
    ctx.save();
    ctx.filter = `blur(${l.blur}px)`;
    ctx.fillStyle = `rgba(18, 14, 10, ${l.alpha})`;
    ctx.beginPath();
    ctx.roundRect(l.pad, l.pad, N - l.pad * 2, N - l.pad * 2, l.rad);
    ctx.fill();
    ctx.restore();
  }

  shadowTex = new THREE.CanvasTexture(c);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  shadowTex.needsUpdate = true;
  textureCache.peekOrCreate('furn-tex|contact-shadow', () => shadowTex!);
  return shadowTex;
}

/** Shared soft floor contact shadow material (excluded from GLB export). */
export function contactShadowMaterial(opacity = 0.65): THREE.MeshBasicMaterial {
  const qOp = Math.round(opacity * 100);
  const key = `furn-contact-shadow|${qOp}`;
  return materialCache.peekOrCreate(key, () => {
    const map = getContactShadowTexture();
    return new THREE.MeshBasicMaterial({
      name: 'contact_shadow',
      ...(map ? { map } : {}),
      color: map ? '#ffffff' : '#181512',
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }) as THREE.MeshBasicMaterial;
}

/** Real-world fabric UV tile size in metres for a preset. */
export function fabricTileMeters(preset: FabricPreset): number {
  return FABRIC_CONFIG[preset].tileMeters;
}
