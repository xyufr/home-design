import type { FloorplanRecognizer, RecognitionResult } from '../types';
import { detectWalls } from './detectWalls';
import { t } from '../../../i18n';

/** Longest side processed; larger plans are downscaled first (speed). */
const MAX_WORK_SIZE = 2000;

async function loadGray(image: Blob | string, maxSize: number) {
  const url = typeof image === 'string' ? image : URL.createObjectURL(image);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff'; // transparent PNGs → white paper
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    const dark = darkBackground(rgba, w, h);
    if (dark) {
      // a 3D-scan / app plan: white wall lines on a dark backdrop, photo-textured
      // floors. Only near-white, unsaturated pixels are wall "ink".
      for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
        const mn = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
        const mx = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
        gray[j] = mn >= 215 && mx - mn <= 30 ? 0 : 255;
      }
    } else {
      for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
    }
    return { gray, w, h, scale, dark };
  } finally {
    if (typeof image !== 'string') URL.revokeObjectURL(url);
  }
}

/** Is the plan drawn on a dark backdrop? (mean brightness of a 3 % frame along the edges) */
export function darkBackground(rgba: Uint8ClampedArray, w: number, h: number): boolean {
  const m = Math.max(1, Math.round(Math.min(w, h) * 0.03));
  let sum = 0, n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y >= m && y < h - m && x >= m && x < w - m) continue;
      const i = (y * w + x) * 4;
      sum += (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
      n++;
    }
  }
  return n > 0 && sum / n < 80;
}

/**
 * Local, dependency-free recognizer for horizontal / vertical walls.
 * Requires a calibrated scale (metersPerPixel) to size its filters.
 */
export const localRecognizer: FloorplanRecognizer = {
  id: 'local',
  get label() {
    return t('recog.local');
  },
  available: () => true,
  async recognize(input): Promise<RecognitionResult> {
    if (!input.metersPerPixel) throw new Error(t('recog.needCalibration'));
    const { gray, w, h, scale, dark } = await loadGray(input.image, MAX_WORK_SIZE);
    // yield once so the UI can paint a "working" state before the CPU work
    await new Promise((r) => setTimeout(r, 0));
    // scan plans draw walls as thin lines: a gentler stroke filter keeps them
    const res = detectWalls(gray, w, h, { metersPerPixel: input.metersPerPixel / scale, ...(dark ? { openRadius: 0.014, minThickness: 0.03 } : {}) });
    const k = 1 / scale; // back to source-image pixels
    return {
      ...res,
      walls: res.walls.map((wl) => ({ ...wl, a: { x: wl.a.x * k, y: wl.a.y * k }, b: { x: wl.b.x * k, y: wl.b.y * k }, thickness: wl.thickness && wl.thickness * k })),
      openings: res.openings.map((o) => ({ ...o, offset: o.offset * k, width: o.width * k })),
    };
  },
};
