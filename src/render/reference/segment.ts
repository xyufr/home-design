import type { MaterialClass } from '../materials/types';
import type { Pixels } from './features';
import type { RegionLabel } from './types';
import { t } from '../../i18n';

/**
 * Main-thread side of the browser AI (segment.worker.ts): furniture and
 * surface segmentation of a photo, and CLIP material recognition of a region.
 */
export interface SegModel {
  id: string;
  label: string;
  licence: string;
  /** what the model was trained on */
  data: string;
  /** largest side fed to the model */
  inputSize: number;
}

export const SEG_MODELS: SegModel[] = [
  { id: 'Xenova/detr-resnet-50-panoptic', get label() { return t('ref.seg.detr'); }, licence: 'Apache-2.0', get data() { return t('ref.seg.detrData'); }, inputSize: 800 },
  { id: 'Xenova/segformer-b0-finetuned-ade-512-512', get label() { return t('ref.seg.segformer'); }, get licence() { return t('ref.seg.segformerLicence'); }, get data() { return t('ref.seg.segformerData'); }, inputSize: 512 },
];

export interface Segment {
  label: string;
  region: RegionLabel | null;
  score: number;
  /** 0/1 per pixel at the photo's analysis size */
  mask: Uint8Array;
  area: number;
}

/** the model's class name → our region label (COCO panoptic and ADE20K names) */
/**
 * COCO panoptic "merged" stuff classes the DETR model config leaves unnamed
 * (it reports them as LABEL_<id>): the walls alone are often a third of a photo.
 */
const COCO_MERGED: Record<number, string> = {
  184: 'tree-merged', 185: 'fence-merged', 186: 'ceiling-merged', 187: 'sky-other-merged', 188: 'cabinet-merged',
  189: 'table-merged', 190: 'floor-other-merged', 191: 'pavement-merged', 192: 'mountain-merged', 193: 'grass-merged',
  194: 'dirt-merged', 195: 'paper-merged', 196: 'food-other-merged', 197: 'building-other-merged', 198: 'rock-merged',
  199: 'wall-other-merged', 200: 'rug-merged',
};

/** the class name, with unnamed COCO panoptic ids filled in */
export function className(label: string): string {
  const m = /^LABEL_(\d+)$/.exec(label);
  return (m && COCO_MERGED[Number(m[1])]) || label;
}

export function regionOfLabel(label: string): RegionLabel | null {
  const l = label.toLowerCase();
  if (/^(ceiling|sky|person|potted plant|plant|flower|tree|light|lamp|chandelier|sconce|book\b|bottle|cup|vase|clock|painting|picture|poster|curtain|blind|towel|food|paper|banner|cardboard|net\b|stairs|stairway|railing|door)/.test(l) || /blind|curtain/.test(l)) return null;
  if (/couch|sofa|armchair/.test(l)) return 'sofa';
  if (/countertop|counter|kitchen island/.test(l)) return 'countertop';
  if (/^floor|floor-|^parquet|flooring/.test(l)) return 'floor';
  if (/^wall|wall-/.test(l)) return 'wall';
  if (/cabinet|wardrobe|chest of drawers|buffet|sideboard|cupboard|drawer/.test(l)) return 'cabinet';
  if (/window|windowpane|glass|mirror/.test(l)) return 'glass';
  if (/rug|carpet|mat$/.test(l)) return 'rug';
  if (/table|desk/.test(l)) return 'table';
  if (/chair|stool|bench|seat|ottoman/.test(l)) return 'chair';
  if (/^bed|cradle/.test(l)) return 'bed';
  if (/shelf|bookcase|refrigerator|oven|stove|dishwasher|microwave|hood|sink|television|^tv|cushion|pillow/.test(l)) return 'furniture';
  return null;
}

let worker: Worker | null = null;
let seq = 0;
/** set once WebGPU has failed: later workers run every model on WASM */
let wasmOnly = false;
type Waiter = { resolve: (v: unknown) => void; reject: (e: Error & { gpuLost?: boolean }) => void; onProgress?: (p: Progress) => void };
const waiting = new Map<number, Waiter>();

/** an AI model is running in the worker now */
export const aiRunning = () => waiting.size > 0;

export interface Progress {
  status: string;
  file: string;
  progress: number | null;
  device?: string;
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { name?: string }).name === 'AbortError';
}

function abortError(): Error {
  const err = new Error('Cancelled');
  err.name = 'AbortError';
  return err;
}

/** Cancels any running in-browser AI inference/download and resets the worker. */
export function cancelAi() {
  if (waiting.size) {
    const err = abortError();
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
  }
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./segment.worker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({ type: 'config', wasmOnly });
    worker.onmessage = (e) => {
      const m = e.data as { type: string; id: number; message?: string; gpuLost?: boolean } & Progress;
      const w = waiting.get(m.id);
      if (!w) return;
      if (m.type === 'progress') w.onProgress?.(m);
      else if (m.type === 'error') {
        waiting.delete(m.id);
        w.reject(Object.assign(new Error(m.message), { gpuLost: !!m.gpuLost }));
      } else {
        waiting.delete(m.id);
        w.resolve(m);
      }
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(e.message || t('ref.err.aiModule')));
      waiting.clear();
      worker = null;
    };
  }
  return worker;
}

function send<T>(msg: Record<string, unknown>, transfer: Transferable[], onProgress?: (p: Progress) => void): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    getWorker().postMessage({ ...msg, id }, transfer);
  });
}

/**
 * A request to the AI worker. If its WebGPU device is lost, the worker's ONNX
 * Runtime cannot run anything again, so it is replaced by a fresh worker that
 * only uses WASM, and the request is sent again.
 */
async function call<T>(msg: Record<string, unknown>, transfer: Transferable[], onProgress?: (p: Progress) => void, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw abortError();
  const onAbort = () => cancelAi();
  signal?.addEventListener('abort', onAbort, { once: true });
  // the transferred pixels leave this thread: keep a copy for a second try
  const again = wasmOnly ? null : structuredClone(msg);
  try {
    return await send<T>(msg, transfer, onProgress);
  } catch (e) {
    if (signal?.aborted || isAbortError(e)) throw abortError();
    if (!(e as { gpuLost?: boolean }).gpuLost || !again) throw e;
    wasmOnly = true;
    worker?.terminate();
    worker = null;
    for (const w of waiting.values()) w.reject(new Error(t('ref.err.gpuLost')));
    waiting.clear();
    onProgress?.({ status: 'fallback', file: '', progress: null });
    if (signal?.aborted) throw abortError();
    return await send<T>(again, [], onProgress);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

/** scales pixels so the longest side is at most `max` */
function resized(img: Pixels, max: number): Pixels {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  if (k === 1) return { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
  const w = Math.round(img.width * k);
  const h = Math.round(img.height * k);
  const src = new OffscreenCanvas(img.width, img.height);
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h };
}

/**
 * Resizes a model mask (0/1 or 0..255) to the analysis size with bilinear
 * interpolation and a single 3×3 majority pass to remove staircase speckles.
 */
export function upscaleMask(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): { mask: Uint8Array; area: number } {
  const mask = new Uint8Array(dw * dh);
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return { mask, area: 0 };
  let maxVal = 0;
  for (let i = 0; i < src.length; i++) if (src[i] > maxVal) maxVal = src[i];
  if (maxVal === 0) return { mask, area: 0 };
  const threshold = maxVal > 1 ? 127.5 : 0.5;
  let area = 0;
  if (sw === dw && sh === dh) {
    for (let i = 0; i < mask.length; i++) {
      if (src[i] >= threshold) {
        mask[i] = 1;
        area++;
      }
    }
  } else {
    const sxScale = sw / dw;
    const syScale = sh / dh;
    for (let y = 0; y < dh; y++) {
      const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * syScale - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wy = fy - y0;
      const wy0 = 1 - wy;
      const row0 = y0 * sw;
      const row1 = y1 * sw;
      const dstRow = y * dw;
      for (let x = 0; x < dw; x++) {
        const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sxScale - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const wx = fx - x0;
        const v0 = src[row0 + x0] * (1 - wx) + src[row0 + x1] * wx;
        const v1 = src[row1 + x0] * (1 - wx) + src[row1 + x1] * wx;
        if (v0 * wy0 + v1 * wy >= threshold) {
          mask[dstRow + x] = 1;
          area++;
        }
      }
    }
  }
  if (area < 64 || dw < 3 || dh < 3) return { mask, area };
  // Corner-preserving 3×3 clean pass: removes 1-px spikes/notches & pinholes while keeping 90° corners intact
  const smooth = new Uint8Array(mask);
  let smoothArea = area;
  for (let y = 1; y < dh - 1; y++) {
    const row = y * dw;
    for (let x = 1; x < dw - 1; x++) {
      const i = row + x;
      const cur = mask[i];
      const sum =
        mask[i - dw - 1] + mask[i - dw] + mask[i - dw + 1] +
        mask[i - 1] + cur + mask[i + 1] +
        mask[i + dw - 1] + mask[i + dw] + mask[i + dw + 1];
      const next = cur ? (sum <= 3 ? 0 : 1) : (sum >= 6 ? 1 : 0);
      if (next !== cur) {
        smooth[i] = next;
        smoothArea += next ? 1 : -1;
      }
    }
  }
  return { mask: smooth, area: smoothArea };
}

/** Puts usable interior regions first (largest first), then unmapped background regions. */
export function sortSegments<S extends { region: RegionLabel | null; area: number }>(segments: S[]): S[] {
  return [...segments].sort((a, b) => Number(b.region !== null) - Number(a.region !== null) || b.area - a.area);
}

/** segments a photo; masks come back at the photo's analysis size */
export async function segmentPhoto(img: Pixels, model: SegModel, onProgress?: (p: Progress) => void, signal?: AbortSignal): Promise<{ segments: Segment[]; device: string; ms: number }> {
  const input = resized(img, model.inputSize);
  const res = await call<{ segments: { label: string; score: number; width: number; height: number; mask: Uint8Array }[]; device: string; ms: number }>(
    { type: 'segment', model: model.id, pixels: input },
    [input.data.buffer],
    onProgress,
    signal,
  );
  const totalPixels = img.width * img.height;
  const segments: Segment[] = [];
  for (const s of res.segments) {
    if (s.score < 0.35) continue;
    const label = className(s.label);
    const region = regionOfLabel(label);
    const { mask, area } = upscaleMask(s.mask, s.width, s.height, img.width, img.height);
    const minShare = region ? 0.0015 : 0.0025;
    if (area < totalPixels * minShare) continue;
    segments.push({ label, region, score: s.score, mask, area });
  }
  return { segments: sortSegments(segments), device: res.device, ms: res.ms };
}

const CLIP_LABELS: Record<MaterialClass, string> = {
  fabric: 'woven fabric upholstery',
  leather: 'leather upholstery',
  wood: 'natural solid wood',
  veneer: 'wood veneer furniture panel',
  painted: 'smooth painted surface',
  plastic: 'plastic surface',
  metal: 'powder coated metal',
  steel: 'brushed stainless steel',
  glass: 'transparent glass',
  stone: 'polished stone or marble',
  ceramic: 'glazed ceramic tile',
};

/** CLIP zero-shot: probability per material class for the region's crop */
export async function recogniseMaterial(img: Pixels, mask: Uint8Array, box: [number, number, number, number], onProgress?: (p: Progress) => void, signal?: AbortSignal): Promise<Partial<Record<MaterialClass, number>>> {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const crop = new Uint8ClampedArray(w * h * 4);
  // pixels outside the region become the region's mean colour, so CLIP sees the material only
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * img.width + x0 + x;
      if (!mask[i]) continue;
      r += img.data[4 * i]; g += img.data[4 * i + 1]; b += img.data[4 * i + 2]; n++;
    }
  const mean = [r / Math.max(1, n), g / Math.max(1, n), b / Math.max(1, n)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * img.width + x0 + x;
      const o = 4 * (y * w + x);
      const inside = mask[i];
      crop[o] = inside ? img.data[4 * i] : mean[0];
      crop[o + 1] = inside ? img.data[4 * i + 1] : mean[1];
      crop[o + 2] = inside ? img.data[4 * i + 2] : mean[2];
      crop[o + 3] = 255;
    }
  const input = resized({ data: crop, width: w, height: h }, 336);
  const classes = Object.keys(CLIP_LABELS) as MaterialClass[];
  const res = await call<{ scores: { label: string; score: number }[] }>({ type: 'classify', pixels: input, labels: classes.map((c) => CLIP_LABELS[c]) }, [input.data.buffer], onProgress, signal);
  const out: Partial<Record<MaterialClass, number>> = {};
  for (const s of res.scores) {
    const cls = classes.find((c) => CLIP_LABELS[c] === s.label);
    if (cls) out[cls] = s.score;
  }
  return out;
}

const CHAIR_KINDS = ['a tall bar stool', 'a dining chair', 'an office chair', 'an armchair'];

/**
 * CLIP zero-shot on a chair with its surroundings (a counter behind a bar
 * stool helps): true when it looks most like a bar stool.
 */
export async function looksLikeBarStool(img: Pixels, mask: Uint8Array, onProgress?: (p: Progress) => void, signal?: AbortSignal): Promise<boolean> {
  const b = bbox(mask, img.width);
  if (!b) return false;
  const pad = Math.round(0.2 * Math.max(b.x1 - b.x0, b.y1 - b.y0));
  const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad);
  const x1 = Math.min(img.width - 1, b.x1 + pad), y1 = Math.min(img.height - 1, b.y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const crop = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) crop.set(img.data.subarray(4 * ((y0 + y) * img.width + x0), 4 * ((y0 + y) * img.width + x1 + 1)), 4 * y * w);
  const input = resized({ data: crop, width: w, height: h }, 336);
  const res = await call<{ scores: { label: string; score: number }[] }>({ type: 'classify', pixels: input, labels: CHAIR_KINDS, template: 'a photo of {}' }, [input.data.buffer], onProgress, signal);
  const best = [...res.scores].sort((a, b) => b.score - a.score)[0];
  return best?.label === CHAIR_KINDS[0];
}

/** the name a chair gets once the photo shows it at a counter */
export const BAR_STOOL_CLASS = 'bar stool';

const bbox = (mask: Uint8Array, width: number) => {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = (i - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
};

/**
 * The models have one "chair" class. A chair standing at a counter in the
 * photo (mostly in front of it, its top near the worktop) is a bar stool:
 * it is bound to the scene's bar stools only, and suggested as one.
 */
export function markBarStools<S extends { label: string; region: RegionLabel | null; mask: Uint8Array }>(segs: S[], width: number): S[] {
  const counters = segs.filter((s) => s.region === 'countertop').map((s) => bbox(s.mask, width)).filter((b) => b !== null);
  if (!counters.length) return segs;
  return segs.map((s) => {
    if (s.region !== 'chair' || s.label === BAR_STOOL_CLASS) return s;
    const b = bbox(s.mask, width);
    if (!b) return s;
    const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
    const atCounter = counters.some((c) => {
      const overlap = Math.min(b.x1, c.x1) - Math.max(b.x0, c.x0) + 1;
      return overlap >= 0.5 * w && b.y0 < c.y1 && b.y1 > c.y0 && b.y0 <= c.y0 + 0.35 * h;
    });
    return atCounter ? { ...s, label: BAR_STOOL_CLASS } : s;
  });
}
