import { nanoid } from 'nanoid';
import { assetsDb, kv } from '../../lib/db';
import type { Pixels } from './features';
import type { Cutaway } from '../views';
import type { Mask } from './regions';
import { maskToPng, pngToMask } from './regions';
import type { ReferencePhoto } from './types';
import { t } from '../../i18n';

/**
 * IndexedDB storage of the Photo Reference Studio (no upload anywhere):
 *  - assets `refphoto:<id>`      the photo as uploaded
 *  - assets `refmask:<id>`       region masks (PNG at the analysis size)
 *  - assets `refsource:<scene>`  the Source Render, kv `refsource:<scene>` its camera and object legend
 *  - assets `refseg:<photo>:<model>` AI segmentation label map, kv the same key for its segments
 * Masks and photos are kept when a binding or photo is removed, so undo can bring them back.
 */
export const ANALYSIS_SIZE = 1024;

export async function addPhoto(file: File): Promise<ReferencePhoto> {
  const bmp = await createImageBitmap(file);
  const photo: ReferencePhoto = { id: nanoid(10), name: file.name, width: bmp.width, height: bmp.height, addedAt: Date.now() };
  bmp.close();
  await assetsDb.put(`refphoto:${photo.id}`, file, file.name);
  return photo;
}

export async function photoBlob(id: string): Promise<Blob | undefined> {
  return (await assetsDb.get(`refphoto:${id}`))?.blob;
}

/** analysis size of a photo: longest side ≤ ANALYSIS_SIZE */
export function analysisSize(p: { width: number; height: number }, max = ANALYSIS_SIZE) {
  const k = Math.min(1, max / Math.max(p.width, p.height));
  return { width: Math.max(1, Math.round(p.width * k)), height: Math.max(1, Math.round(p.height * k)), scale: k };
}

const pixelCache = new Map<string, Promise<Pixels>>();

/** the photo's pixels at the analysis size (decoded once per session) */
export function photoPixels(p: ReferencePhoto): Promise<Pixels> {
  let hit = pixelCache.get(p.id);
  if (!hit) {
    hit = (async () => {
      const blob = await photoBlob(p.id);
      if (!blob) throw new Error(t('ref.err.photoMissing', { name: p.name }));
      const { width, height } = analysisSize(p);
      const bmp = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      const c = new OffscreenCanvas(width, height);
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      return { data: ctx.getImageData(0, 0, width, height).data, width, height };
    })();
    pixelCache.set(p.id, hit);
    hit.catch(() => pixelCache.delete(p.id));
  }
  return hit;
}

export async function saveMask(m: Mask): Promise<string> {
  const key = `refmask:${nanoid(10)}`;
  await assetsDb.put(key, await maskToPng(m), 'mask.png');
  return key;
}

export async function loadMask(key: string, width: number, height: number): Promise<Mask | null> {
  const rec = await assetsDb.get(key);
  return rec ? pngToMask(rec.blob, width, height) : null;
}

/** Source Render: the studio's picture of the scene as it is, with its camera and object-id legend */
export interface SourceRenderMeta {
  width: number;
  height: number;
  /** studio camera: world matrix, vertical fov, horizontal viewing azimuth (sun convention) */
  camera: { matrix: number[]; fov: number; azimuth: number };
  /** walls lowered or hidden when this Source Render was captured */
  cutaway?: { ids: string[]; mode: Cutaway };
  takenAt: number;
  legend: IdLegendEntry[];
}

export interface IdLegendEntry {
  /** sRGB 0–255 colour in object_id.png */
  color: [number, number, number];
  kind: 'furniture' | 'wall' | 'floor' | 'ceiling' | 'opening' | 'other';
  id: string;
  name: string;
}

export async function saveSource(sceneId: string, png: Blob, idPng: Blob, meta: SourceRenderMeta) {
  await assetsDb.put(`refsource:${sceneId}`, png, 'source_render.png');
  await assetsDb.put(`refsource-id:${sceneId}`, idPng, 'object_id.png');
  await kv.set(`refsource:${sceneId}`, meta);
}

export async function loadSource(sceneId: string): Promise<{ png: Blob; id: Blob | undefined; meta: SourceRenderMeta } | null> {
  const [png, id, meta] = await Promise.all([assetsDb.get(`refsource:${sceneId}`), assetsDb.get(`refsource-id:${sceneId}`), kv.get<SourceRenderMeta>(`refsource:${sceneId}`)]);
  return png && meta ? { png: png.blob, id: id?.blob, meta } : null;
}

export interface StoredSegment {
  label: string;
  /** our region label, when the model's class maps to one */
  region: string | null;
  score: number;
  /** value of this segment in the label map */
  index: number;
  area: number;
}

export async function saveSegmentation(photoId: string, model: string, labelMap: Uint8Array, width: number, height: number, segments: StoredSegment[]) {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  for (let i = 0; i < labelMap.length; i++) {
    img.data[4 * i] = labelMap[i];
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const key = `refseg:${photoId}:${model}`;
  await assetsDb.put(key, await c.convertToBlob({ type: 'image/png' }), 'segments.png');
  await kv.set(key, { width, height, segments });
}

export async function loadSegmentation(photoId: string, model: string): Promise<{ labelMap: Uint8Array; width: number; height: number; segments: StoredSegment[] } | null> {
  const key = `refseg:${photoId}:${model}`;
  const [rec, meta] = await Promise.all([assetsDb.get(key), kv.get<{ width: number; height: number; segments: StoredSegment[] }>(key)]);
  if (!rec || !meta) return null;
  const bmp = await createImageBitmap(rec.blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(meta.width, meta.height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, meta.width, meta.height).data;
  const labelMap = new Uint8Array(meta.width * meta.height);
  for (let i = 0; i < labelMap.length; i++) labelMap[i] = px[4 * i];
  return { labelMap, ...meta };
}

/** blob → ImageData-like pixels at a given size */
export async function blobPixels(blob: Blob, width?: number, height?: number): Promise<Pixels> {
  const bmp = await createImageBitmap(blob, width && height ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' } : undefined);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const out = { data: ctx.getImageData(0, 0, bmp.width, bmp.height).data, width: bmp.width, height: bmp.height };
  bmp.close();
  return out;
}
