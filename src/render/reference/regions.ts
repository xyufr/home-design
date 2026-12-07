import { labOf, srgbToLinear, type Pixels } from './features';

/**
 * Region masks for the photo: one byte per pixel at the analysis size
 * (non-zero = inside). Rectangles, polygons and brush strokes are rasterised
 * here; the magic wand grows a region from a click by colour (Lab distance).
 */
export interface Mask {
  data: Uint8Array;
  width: number;
  height: number;
}

export const emptyMask = (width: number, height: number): Mask => ({ data: new Uint8Array(width * height), width, height });

export function fillRect(m: Mask, x0: number, y0: number, x1: number, y1: number, value = 255) {
  const ax = Math.max(0, Math.floor(Math.min(x0, x1)));
  const bx = Math.min(m.width - 1, Math.ceil(Math.max(x0, x1)));
  const ay = Math.max(0, Math.floor(Math.min(y0, y1)));
  const by = Math.min(m.height - 1, Math.ceil(Math.max(y0, y1)));
  for (let y = ay; y <= by; y++) m.data.fill(value, y * m.width + ax, y * m.width + bx + 1);
}

/** even-odd scanline fill of a polygon (points in mask pixels) */
export function fillPolygon(m: Mask, pts: [number, number][], value = 255) {
  if (pts.length < 3) return;
  const ys = pts.map((p) => p[1]);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(m.height - 1, Math.ceil(Math.max(...ys)));
  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5));
      const b = Math.min(m.width - 1, Math.floor(xs[k + 1] - 0.5));
      if (b >= a) m.data.fill(value, y * m.width + a, y * m.width + b + 1);
    }
  }
}

export function fillCircle(m: Mask, cx: number, cy: number, r: number, value = 255) {
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(m.height - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    const a = Math.max(0, Math.ceil(cx - half - 0.5));
    const b = Math.min(m.width - 1, Math.floor(cx + half - 0.5));
    if (b >= a) m.data.fill(value, y * m.width + a, y * m.width + b + 1);
  }
}

/** a brush stroke: circles along the segment */
export function strokeLine(m: Mask, ax: number, ay: number, bx: number, by: number, r: number, value = 255) {
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, r / 2)));
  for (let i = 0; i <= steps; i++) fillCircle(m, ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps, r, value);
}

/**
 * Magic wand: 4-connected growth from (sx, sy) over pixels within `tolerance`
 * (ΔE in Lab) of the seed's average colour (3×3).
 */
export function magicWand(img: Pixels, sx: number, sy: number, tolerance = 14): Mask {
  const { width: w, height: h, data } = img;
  const m = emptyMask(w, h);
  const lab = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const l = labOf([srgbToLinear(data[4 * i]), srgbToLinear(data[4 * i + 1]), srgbToLinear(data[4 * i + 2])]);
    lab[3 * i] = l[0];
    lab[3 * i + 1] = l[1];
    lab[3 * i + 2] = l[2];
  }
  const seed = [0, 0, 0];
  let n = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const x = Math.min(w - 1, Math.max(0, Math.round(sx) + dx));
      const y = Math.min(h - 1, Math.max(0, Math.round(sy) + dy));
      const i = y * w + x;
      seed[0] += lab[3 * i]; seed[1] += lab[3 * i + 1]; seed[2] += lab[3 * i + 2]; n++;
    }
  seed[0] /= n; seed[1] /= n; seed[2] /= n;
  const t2 = tolerance * tolerance;
  const start = Math.min(h - 1, Math.max(0, Math.round(sy))) * w + Math.min(w - 1, Math.max(0, Math.round(sx)));
  const stack = [start];
  m.data[start] = 255;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const j of next) {
      if (j < 0 || m.data[j]) continue;
      // lightness counts half: shading on one surface should not split it
      const d = 0.25 * (lab[3 * j] - seed[0]) ** 2 + (lab[3 * j + 1] - seed[1]) ** 2 + (lab[3 * j + 2] - seed[2]) ** 2;
      if (d > t2) continue;
      m.data[j] = 255;
      stack.push(j);
    }
  }
  return close(m, 2);
}

/** morphological closing (dilate, then erode) with a square of radius r: fills pinholes */
export function close(m: Mask, r: number): Mask {
  return erode(dilate(m, r), r);
}

function dilate(m: Mask, r: number): Mask {
  return morph(m, r, true);
}

function erode(m: Mask, r: number): Mask {
  return morph(m, r, false);
}

function morph(m: Mask, r: number, grow: boolean): Mask {
  const { width: w, height: h } = m;
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const pick = (a: boolean) => (grow ? a : !a);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let hit = !grow;
      for (let d = -r; d <= r && hit !== grow; d++) {
        const xx = Math.min(w - 1, Math.max(0, x + d));
        if (pick(m.data[y * w + xx] > 0)) hit = grow;
      }
      tmp[y * w + x] = hit ? 255 : 0;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let hit = !grow;
      for (let d = -r; d <= r && hit !== grow; d++) {
        const yy = Math.min(h - 1, Math.max(0, y + d));
        if (pick(tmp[yy * w + x] > 0)) hit = grow;
      }
      out[y * w + x] = hit ? 255 : 0;
    }
  return { data: out, width: w, height: h };
}

export function maskArea(m: Mask) {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) if (m.data[i]) n++;
  return n;
}

/** union (b into a) */
export function addMask(a: Mask, b: Mask) {
  for (let i = 0; i < a.data.length; i++) if (b.data[i]) a.data[i] = 255;
}

/** mask → PNG (white = inside), for IndexedDB */
export async function maskToPng(m: Mask): Promise<Blob> {
  const c = new OffscreenCanvas(m.width, m.height);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(m.width, m.height);
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i] ? 255 : 0;
    img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = v;
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

export async function pngToMask(blob: Blob, width: number, height: number): Promise<Mask> {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const px = ctx.getImageData(0, 0, width, height).data;
  const m = emptyMask(width, height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = px[4 * i] > 127 ? 255 : 0;
  return m;
}

/** draws a mask as a translucent colour over a 2D context (same size) */
export function paintMask(ctx: CanvasRenderingContext2D, m: Mask, hex: string, alpha = 0.45, outline = true) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const img = ctx.createImageData(m.width, m.height);
  const a = Math.round(alpha * 255);
  const { width: w, height: h, data } = m;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!data[i]) continue;
      const edge = outline && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !data[i - 1] || !data[i + 1] || !data[i - w] || !data[i + w]);
      img.data[4 * i] = edge ? 255 : r;
      img.data[4 * i + 1] = edge ? 255 : g;
      img.data[4 * i + 2] = edge ? 255 : b;
      img.data[4 * i + 3] = edge ? 255 : a;
    }
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.putImageData(img, 0, 0);
  ctx.drawImage(c, 0, 0);
}

/** darken everything outside the mask, to single one region out */
export function dimOutside(ctx: CanvasRenderingContext2D, m: Mask, alpha = 0.6) {
  const img = ctx.createImageData(m.width, m.height);
  const a = Math.round(alpha * 255);
  for (let i = 0; i < m.data.length; i++) if (!m.data[i]) img.data[4 * i + 3] = a;
  const c = new OffscreenCanvas(m.width, m.height);
  c.getContext('2d')!.putImageData(img, 0, 0);
  ctx.drawImage(c, 0, 0);
}
