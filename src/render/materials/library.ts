import { assetsDb, cacheDb, kv } from '../../lib/db';
import type { Library, LibraryMaterial } from './types';
import { pick, t } from '../../i18n';

/**
 * The material library: public/materials/library.json plus its CC0 textures,
 * served as static files by the site (scripts/fetch-materials.mjs). Textures
 * are fetched only when a scene needs them, kept in IndexedDB afterwards, and
 * decoded once per session. A user can replace any material's maps with their
 * own files (stored in IndexedDB), e.g. when the deployment has no room for
 * the bundled textures.
 */
export const LIBRARY_URL = '/materials/library.json';
export const MAPS = ['color', 'normal', 'roughness'] as const;
export type MapKind = (typeof MAPS)[number];

export interface LoadedMaps {
  material: LibraryMaterial;
  color: ImageBitmap;
  normal: ImageBitmap;
  roughness: ImageBitmap;
  /** mean linear luminance of the colour map, and of the roughness map with its spread */
  colorMean: number;
  roughMean: number;
  roughStd: number;
  /** grain direction measured from the pixels */
  grain: 'h' | 'v';
  /** pixels per side as loaded */
  size: number;
  /** where the maps came from */
  from: 'site' | 'cache' | 'local';
}

let library: Promise<Library> | null = null;

/** library.json gives each name in Chinese (`label`), English (`labelEn`) and French (`labelFr`): `label` then follows the UI language */
function localiseLabel(entry: { label: string; labelEn?: string; labelFr?: string }) {
  const zh = entry.label;
  const en = entry.labelEn ?? zh;
  const fr = entry.labelFr ?? en;
  Object.defineProperty(entry, 'label', { get: () => pick(en, zh, fr), enumerable: true, configurable: true });
}

export function loadLibrary(): Promise<Library> {
  if (!library) {
    library = fetch(LIBRARY_URL)
      .then((r) => {
        if (!r.ok) throw new Error(t('engine.libraryFailed', { status: r.status }));
        return r.json() as Promise<Library>;
      })
      .then((lib) => {
        for (const entry of [...lib.materials, ...lib.hdri]) localiseLabel(entry);
        return lib;
      })
      .catch((e) => {
        library = null;
        throw e;
      });
  }
  return library;
}

export async function libraryMaterial(id: string): Promise<LibraryMaterial | undefined> {
  return (await loadLibrary()).materials.find((m) => m.id === id);
}

const localKey = (id: string, map: MapKind) => `material:${id}:${map}`;

/** user maps for a library material, stored in IndexedDB */
export async function importLocalMaps(id: string, files: Partial<Record<MapKind, File>>) {
  for (const k of MAPS) {
    const f = files[k];
    if (f) await assetsDb.put(localKey(id, k), f, f.name);
  }
  const list = new Set((await kv.get<string[]>('material-local')) ?? []);
  list.add(id);
  await kv.set('material-local', [...list]);
  evictDecoded(id);
}

export async function clearLocalMaps(id: string) {
  const list = new Set((await kv.get<string[]>('material-local')) ?? []);
  list.delete(id);
  await kv.set('material-local', [...list]);
  evictDecoded(id);
}

function evictDecoded(id?: string) {
  for (const [key, p] of [...decoded.entries()]) {
    if (id && !key.startsWith(`${id}@`)) continue;
    decoded.delete(key);
    void p.then((m) => {
      m.color.close?.();
      m.normal.close?.();
      m.roughness.close?.();
    }).catch(() => undefined);
  }
}

export async function localMaterialIds(): Promise<string[]> {
  return (await kv.get<string[]>('material-local')) ?? [];
}

async function bytes(url: string): Promise<{ blob: Blob; from: 'site' | 'cache' }> {
  const hit = await cacheDb.get(url).catch(() => undefined);
  if (hit && hit.data instanceof ArrayBuffer) return { blob: new Blob([hit.data]), from: 'cache' };
  const res = await fetch(url);
  if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) throw new Error(pick(`Material texture missing: ${url} (run npm run fetch:materials, or import local textures in Render Studio)`, `材质贴图缺失：${url}（运行 npm run fetch:materials，或在 Render Studio 中导入本地贴图）`, `Texture de matériau manquante : ${url} (lancez npm run fetch:materials, ou importez des textures locales dans le Render Studio)`));
  const buf = await res.arrayBuffer();
  cacheDb.put(url, buf).catch(() => undefined);
  return { blob: new Blob([buf]), from: 'site' };
}

/** decoded maps per material and size, for this session */
const decoded = new Map<string, Promise<LoadedMaps>>();

/**
 * Loads a material's three maps, scaled to at most `maxSize` pixels per side.
 * Local imports take precedence over the site's files.
 */
export function loadMaps(m: LibraryMaterial, maxSize: number): Promise<LoadedMaps> {
  const key = `${m.id}@${maxSize}`;
  let p = decoded.get(key);
  if (!p) {
    p = (async () => {
      const local = new Set(await localMaterialIds()).has(m.id);
      const loaded = await Promise.all(
        MAPS.map(async (k) => {
          const rec = local ? await assetsDb.get(localKey(m.id, k)) : undefined;
          if (rec) return { blob: rec.blob, from: 'local' as const };
          return bytes(`/materials/${m.id}/${k}.jpg`);
        }),
      );
      let from: LoadedMaps['from'] = 'site';
      for (const r of loaded) {
        if (r.from === 'local') from = 'local';
        else if (from !== 'local') from = r.from;
      }
      const bitmaps = await Promise.all(loaded.map((r) => decode(r.blob, maxSize)));
      const [color, normal, roughness] = bitmaps;
      const stats = measure(color, roughness);
      return { material: m, color, normal, roughness, ...stats, grain: stats.grain ?? m.grain ?? 'h', size: color.width, from };
    })();
    decoded.set(key, p);
    p.catch(() => decoded.delete(key));
  }
  return p;
}

async function decode(blob: Blob, maxSize: number): Promise<ImageBitmap> {
  const full = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  if (Math.max(full.width, full.height) <= maxSize) return full;
  const k = maxSize / Math.max(full.width, full.height);
  const small = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' });
  full.close();
  return small;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/**
 * Statistics the bake needs: mean colour luminance (the colour detail is laid
 * over the original as a ratio to it), roughness mean and spread (remapped into
 * the material's roughness range), and the grain direction: grain lines along
 * u make the brightness change mostly along v.
 */
function measure(color: ImageBitmap, rough: ImageBitmap): { colorMean: number; roughMean: number; roughStd: number; grain: 'h' | 'v' | null } {
  const N = 128;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(color, 0, 0, N, N);
  const px = ctx.getImageData(0, 0, N, N).data;
  const lum = new Float32Array(N * N);
  let sum = 0;
  for (let i = 0; i < N * N; i++) {
    lum[i] = 0.2126 * toLinear(px[4 * i] / 255) + 0.7152 * toLinear(px[4 * i + 1] / 255) + 0.0722 * toLinear(px[4 * i + 2] / 255);
    sum += lum[i];
  }
  let dx = 0;
  let dy = 0;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const v = lum[y * N + x];
      dx += Math.abs(v - lum[y * N + ((x + 1) % N)]);
      dy += Math.abs(v - lum[((y + 1) % N) * N + x]);
    }
  ctx.drawImage(rough, 0, 0, N, N);
  const rp = ctx.getImageData(0, 0, N, N).data;
  let rs = 0;
  let rs2 = 0;
  for (let i = 0; i < N * N; i++) {
    const r = rp[4 * i + 1] / 255;
    rs += r;
    rs2 += r * r;
  }
  const roughMean = rs / (N * N);
  const roughStd = Math.sqrt(Math.max(0, rs2 / (N * N) - roughMean * roughMean));
  // a clear direction only: at least 1.4× more change across than along
  const grain = dy > dx * 1.4 ? 'h' : dx > dy * 1.4 ? 'v' : null;
  return { colorMean: Math.max(1e-3, sum / (N * N)), roughMean, roughStd: Math.max(0.02, roughStd), grain };
}
