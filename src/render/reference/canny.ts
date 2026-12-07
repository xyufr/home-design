/**
 * Canny edge detector for the ControlNet Canny map: Gaussian blur (σ ≈ 1.4),
 * Sobel gradients, non-maximum suppression, double threshold and hysteresis.
 * Plain typed arrays, so it runs anywhere (no OpenCV.js download needed for it).
 * Thresholds default to the 70th / 90th percentile of the gradient magnitude.
 */
export function canny(gray: Float32Array, w: number, h: number, opts: { low?: number; high?: number } = {}): Uint8Array {
  // 5×5 Gaussian, σ 1.4, separable
  const k = [2, 4, 5, 4, 2].map((v) => v / 17);
  const tmp = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -2; d <= 2; d++) s += k[d + 2] * gray[y * w + Math.min(w - 1, Math.max(0, x + d))];
      tmp[y * w + x] = s;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -2; d <= 2; d++) s += k[d + 2] * tmp[Math.min(h - 1, Math.max(0, y + d)) * w + x];
      g[y * w + x] = s;
    }
  const mag = new Float32Array(w * h);
  const dir = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
      const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      mag[i] = Math.hypot(gx, gy);
      let a = (Math.atan2(gy, gx) * 180) / Math.PI;
      if (a < 0) a += 180;
      dir[i] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
    }
  // non-maximum suppression along the gradient
  const nms = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m === 0) continue;
      let a: number, b: number;
      switch (dir[i]) {
        case 0: a = mag[i - 1]; b = mag[i + 1]; break;
        case 1: a = mag[i - w - 1]; b = mag[i + w + 1]; break;
        case 2: a = mag[i - w]; b = mag[i + w]; break;
        default: a = mag[i - w + 1]; b = mag[i + w - 1];
      }
      if (m >= a && m >= b) nms[i] = m;
    }
  let { low, high } = opts;
  if (low === undefined || high === undefined) {
    const vals: number[] = [];
    for (let i = 0; i < nms.length; i += 3) if (nms[i] > 0) vals.push(nms[i]);
    vals.sort((a, b) => a - b);
    const p = (q: number) => vals[Math.floor(q * (vals.length - 1))] ?? 0;
    high ??= Math.max(1e-4, p(0.9));
    low ??= Math.max(1e-5, p(0.7));
  }
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let i = 0; i < nms.length; i++) if (nms[i] >= high && !out[i]) {
    out[i] = 255;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w;
      const y = (j - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (!out[q] && nms[q] >= low) {
            out[q] = 255;
            stack.push(q);
          }
        }
    }
  }
  return out;
}

/** perceptual grey (sRGB values, 0–1) of RGBA pixels */
export function grayOf(data: Uint8ClampedArray | Uint8Array, w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = (0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2]) / 255;
  return g;
}
