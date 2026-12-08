import * as THREE from 'three';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { cacheDb } from './db';
import { textureCache } from './resourceCache';
import { setModelKtx2Loader } from './models';

/**
 * Shared KTX2 (Basis Universal) loader & GPU texture memory estimator.
 *
 * - Uses the locally bundled `/basis/` transcoder (copied from three.js on
 *   `postinstall`, zero CDN / zero paid services).
 * - Supports both `WebGLRenderer` (Editor 3D) and `WebGPURenderer` (Render Studio).
 * - Integrates with IndexedDB (`cacheDb`) and ref-counted `textureCache`.
 * - Reads optional `/materials/ktx2-manifest.json` once so missing `.ktx2`
 *   assets fall back cleanly to `.jpg` without 404 console noise.
 */

export type AnyRenderer = THREE.WebGLRenderer | { isWebGPURenderer?: boolean; hasFeature?: (f: string) => boolean };

interface Ktx2Manifest {
  version: number;
  files: Record<string, string[]>;
}

const loaderByRenderer = new WeakMap<object, KTX2Loader>();
let manifestPromise: Promise<Ktx2Manifest | null> | null = null;
let cachedManifest: Ktx2Manifest | null = null;

/** Initializes a shared KTX2Loader for the given WebGL/WebGPU renderer and wires GLTFLoader. */
export function initKtx2Support(renderer: AnyRenderer): KTX2Loader | null {
  if (typeof window === 'undefined' || !renderer) return null;
  const existing = loaderByRenderer.get(renderer as object);
  if (existing) return existing;
  try {
    const loader = new KTX2Loader();
    loader.setTranscoderPath('/basis/');
    loader.detectSupport(renderer as THREE.WebGLRenderer);
    loaderByRenderer.set(renderer as object, loader);
    // Also enable KHR_texture_basisu decoding in GLTFLoader
    setModelKtx2Loader(loader);
    return loader;
  } catch (e) {
    console.warn('[ktx2] transcoder init skipped:', (e as Error).message);
    return null;
  }
}

export function getKtx2Loader(renderer: AnyRenderer | null | undefined): KTX2Loader | null {
  if (!renderer) return null;
  return loaderByRenderer.get(renderer as object) ?? initKtx2Support(renderer);
}

/** Loads optional `/materials/ktx2-manifest.json` once per session. */
export function loadKtx2Manifest(): Promise<Ktx2Manifest | null> {
  if (manifestPromise) return manifestPromise;
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  manifestPromise = fetch('/materials/ktx2-manifest.json')
    .then(async (res) => {
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (!ct.includes('json')) return null;
      const data = (await res.json()) as Ktx2Manifest;
      if (!data || typeof data.files !== 'object') return null;
      cachedManifest = data;
      return data;
    })
    .catch(() => null);
  return manifestPromise;
}

/** Checks synchronously (or via manifest promise) whether a material map has a pre-encoded `.ktx2` file. */
export async function hasKtx2MaterialMap(materialId: string, mapKind: 'color' | 'normal' | 'roughness'): Promise<boolean> {
  const m = cachedManifest ?? (await loadKtx2Manifest());
  return Boolean(m?.files?.[materialId]?.includes(mapKind));
}

/**
 * Loads a `.ktx2` compressed texture (cached in IndexedDB + ref-counted `textureCache`).
 * Returns `null` if the renderer has no KTX2 support or the fetch/parse fails.
 */
export async function loadKtx2Texture(
  url: string,
  renderer: AnyRenderer,
  opts: { srgb?: boolean; repeat?: boolean; anisotropy?: number } = {},
): Promise<THREE.CompressedTexture | null> {
  const loader = getKtx2Loader(renderer);
  if (!loader) return null;
  const cacheKey = `ktx2|${url}|${opts.srgb ? 1 : 0}|${opts.repeat ? 1 : 0}`;
  const hit = textureCache.get(cacheKey);
  if (hit) {
    textureCache.retain(cacheKey);
    return hit as THREE.CompressedTexture;
  }
  try {
    let buf: ArrayBuffer | undefined;
    const cached = await cacheDb.get(url).catch(() => undefined);
    if (cached && cached.data instanceof ArrayBuffer) {
      buf = cached.data;
    } else {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (ct.includes('text/html')) return null;
      buf = await res.arrayBuffer();
      cacheDb.put(url, buf).catch(() => undefined);
    }
    const tex = await new Promise<THREE.CompressedTexture>((resolve, reject) => {
      loader.parse(buf!, resolve, reject);
    });
    tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (opts.repeat) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
    }
    if (opts.anisotropy) tex.anisotropy = opts.anisotropy;
    tex.needsUpdate = true;
    return textureCache.acquire(cacheKey, () => tex) as THREE.CompressedTexture;
  } catch {
    return null;
  }
}

/**
 * Accurate GPU memory byte estimate for any Three.js texture:
 *  - CompressedTexture (KTX2/BC7/ASTC/ETC2/S3TC): exact sum of encoded mipmap bytes
 *  - Uncompressed Texture / DataTexture / CanvasTexture: width × height × bpp × mip factor
 */
export function estimateTextureBytes(t: THREE.Texture): number {
  const ct = t as THREE.CompressedTexture;
  if (ct.isCompressedTexture && Array.isArray(ct.mipmaps) && ct.mipmaps.length > 0) {
    let bytes = 0;
    for (const mip of ct.mipmaps) {
      const data = (mip as { data?: ArrayBufferView }).data;
      if (data?.byteLength) bytes += data.byteLength;
    }
    if (bytes > 0) return bytes;
  }
  const img = t.image as { width?: number; height?: number; data?: ArrayBufferView } | null;
  if (img?.width && img.height) {
    const channels = t.format === THREE.RedFormat ? 1 : t.format === THREE.RGFormat ? 2 : 4;
    const bytesPerChan =
      t.type === THREE.FloatType ? 4 : t.type === THREE.HalfFloatType ? 2 : 1;
    const bpp = channels * bytesPerChan;
    return img.width * img.height * bpp * (t.generateMipmaps ? 4 / 3 : 1);
  }
  if (img?.data?.byteLength) return img.data.byteLength;
  return 0;
}
