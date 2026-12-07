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
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114) / 1000;
    return { gray, w, h, scale };
  } finally {
    if (typeof image !== 'string') URL.revokeObjectURL(url);
  }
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
    const { gray, w, h, scale } = await loadGray(input.image, MAX_WORK_SIZE);
    // yield once so the UI can paint a "working" state before the CPU work
    await new Promise((r) => setTimeout(r, 0));
    const res = detectWalls(gray, w, h, { metersPerPixel: input.metersPerPixel / scale });
    const k = 1 / scale; // back to source-image pixels
    return {
      ...res,
      walls: res.walls.map((wl) => ({ ...wl, a: { x: wl.a.x * k, y: wl.a.y * k }, b: { x: wl.b.x * k, y: wl.b.y * k }, thickness: wl.thickness && wl.thickness * k })),
      openings: res.openings.map((o) => ({ ...o, offset: o.offset * k, width: o.width * k })),
    };
  },
};
