import type { Pixels } from './features';
import { emptyMask, type Mask } from './regions';
import { t } from '../../i18n';

/**
 * OpenCV.js (Apache-2.0), loaded on first use from the official docs build,
 * for GrabCut: the user draws a box (or a rough mask) around a sofa or a
 * cabinet and GrabCut separates it from the background by colour statistics.
 * About 9 MB, cached by the browser afterwards. The magic wand and the
 * hand tools work without it.
 */
export const OPENCV_URL = 'https://docs.opencv.org/4.10.0/opencv.js';

type CV = Record<string, unknown> & {
  Mat: new (...a: unknown[]) => CvMat;
  Rect: new (x: number, y: number, w: number, h: number) => unknown;
  matFromImageData(img: ImageData): CvMat;
  cvtColor(a: CvMat, b: CvMat, code: number): void;
  grabCut(img: CvMat, mask: CvMat, rect: unknown, bgd: CvMat, fgd: CvMat, iter: number, mode: number): void;
  COLOR_RGBA2RGB: number;
  GC_INIT_WITH_RECT: number;
  GC_INIT_WITH_MASK: number;
  CV_8UC1: number;
};
interface CvMat {
  data: Uint8Array;
  delete(): void;
}

let loading: Promise<CV> | null = null;

export function loadOpenCv(): Promise<CV> {
  if (!loading) {
    loading = new Promise<CV>((resolve, reject) => {
      const w = window as unknown as { cv?: CV & { onRuntimeInitialized?: () => void; then?: unknown } };
      if (w.cv?.Mat) return resolve(w.cv);
      const s = document.createElement('script');
      s.src = OPENCV_URL;
      s.async = true;
      const timer = setTimeout(() => reject(new Error(t('ref.err.opencvTimeout'))), 90_000);
      s.onload = () => {
        const cv = w.cv as unknown as (CV & { onRuntimeInitialized?: () => void }) | Promise<CV>;
        const done = (c: CV) => {
          clearTimeout(timer);
          w.cv = c as never;
          resolve(c);
        };
        if (cv instanceof Promise || typeof (cv as { then?: unknown }).then === 'function') (cv as Promise<CV>).then(done, reject);
        else if ((cv as CV).Mat) done(cv as CV);
        else (cv as CV & { onRuntimeInitialized?: () => void }).onRuntimeInitialized = () => done(cv as CV);
      };
      s.onerror = () => {
        clearTimeout(timer);
        reject(new Error(t('ref.err.opencvDownload')));
      };
      document.head.appendChild(s);
    });
    loading.catch(() => (loading = null));
  }
  return loading;
}

/**
 * GrabCut inside `box` (pixels). With `hint`, its pixels are taken as sure
 * foreground on top of the box initialisation.
 */
export async function grabCut(img: Pixels, box: [number, number, number, number], hint?: Mask, iterations = 4): Promise<Mask> {
  const cv = await loadOpenCv();
  const rgba = cv.matFromImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height));
  const rgb = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const mask = new cv.Mat();
  const bgd = new cv.Mat();
  const fgd = new cv.Mat();
  const [x0, y0, x1, y1] = box;
  const rect = new cv.Rect(Math.max(0, x0), Math.max(0, y0), Math.max(2, x1 - x0), Math.max(2, y1 - y0));
  try {
    cv.grabCut(rgb, mask, rect, bgd, fgd, iterations, cv.GC_INIT_WITH_RECT);
    if (hint) {
      // 1 = sure foreground
      for (let i = 0; i < hint.data.length; i++) if (hint.data[i]) mask.data[i] = 1;
      cv.grabCut(rgb, mask, rect, bgd, fgd, 2, cv.GC_INIT_WITH_MASK);
    }
    const out = emptyMask(img.width, img.height);
    // 1 = foreground, 3 = probably foreground
    for (let i = 0; i < out.data.length; i++) out.data[i] = mask.data[i] === 1 || mask.data[i] === 3 ? 255 : 0;
    return out;
  } finally {
    rgba.delete();
    rgb.delete();
    mask.delete();
    bgd.delete();
    fgd.delete();
  }
}
