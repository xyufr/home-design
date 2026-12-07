import type { RegionFeatures } from './types';

/**
 * Colour and texture of a photo region, measured in the browser (plain
 * typed-array code: no service, no model). Inputs are RGBA pixels at the
 * analysis size (≤ 1024 px) and a mask of the same size (non-zero = inside).
 *
 *  - colour: a trimmed mean in linear RGB (highlights and deep shadow left
 *    out), divided by the photo's illuminant (white balance) and scaled by its
 *    exposure, so a white sofa in a warm, dim photo still reads as white
 *  - palette: 3-means in CIE Lab
 *  - texture: fine / coarse luminance contrast, and the structure tensor's
 *    coherence (how much the gradients share one direction: wood grain, planks)
 *  - gloss: the share of near-white, unsaturated highlight pixels that sit
 *    in small spots; a large bright patch (a white surface in the sun) is a
 *    light surface, not a reflection
 */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

const LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
export const srgbToLinear = (byte: number) => LUT[byte];
export const linearToSrgb = (v: number) => {
  v = Math.min(1, Math.max(0, v));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
};
export const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function hexOf(rgbLinear: [number, number, number]): string {
  return '#' + rgbLinear.map((c) => Math.round(linearToSrgb(c) * 255).toString(16).padStart(2, '0')).join('');
}

export function linearOfHex(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [srgbToLinear((n >> 16) & 255), srgbToLinear((n >> 8) & 255), srgbToLinear(n & 255)];
}

/** linear sRGB → CIE L*a*b* (D65) */
export function labOf([r, g, b]: [number, number, number]): [number, number, number] {
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** HSV of a linear colour (hue in degrees), measured on its sRGB values */
export function hsvOf([r, g, b]: [number, number, number]) {
  const R = linearToSrgb(r), G = linearToSrgb(g), B = linearToSrgb(b);
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

function percentile(sorted: Float32Array, p: number) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
}

/**
 * The photo's illuminant: "shades of grey" (Minkowski p = 6) over pixels that
 * are neither clipped nor very dark. Returned as linear RGB with luminance 1.
 */
export function estimateIlluminant(img: Pixels): [number, number, number] {
  const { data } = img;
  const p = 6;
  let r = 0, g = 0, b = 0, n = 0;
  const step = Math.max(1, Math.floor(data.length / 4 / 60000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    const R = data[i], G = data[i + 1], B = data[i + 2];
    if (R > 250 || G > 250 || B > 250) continue;
    const lr = LUT[R], lg = LUT[G], lb = LUT[B];
    if (luminance(lr, lg, lb) < 0.01) continue;
    r += lr ** p;
    g += lg ** p;
    b += lb ** p;
    n++;
  }
  if (!n) return [1, 1, 1];
  const out: [number, number, number] = [(r / n) ** (1 / p), (g / n) ** (1 / p), (b / n) ** (1 / p)];
  const l = luminance(...out) || 1;
  return [out[0] / l, out[1] / l, out[2] / l];
}

/** log-average luminance of the photo (its "key") */
export function photoKey(img: Pixels): number {
  const { data } = img;
  let s = 0, n = 0;
  const step = Math.max(1, Math.floor(data.length / 4 / 60000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    s += Math.log(1e-4 + luminance(LUT[data[i]], LUT[data[i + 1]], LUT[data[i + 2]]));
    n++;
  }
  return n ? Math.exp(s / n) : 0.18;
}

/** bounding box of a mask: [x0, y0, x1, y1] (inclusive), or null when empty */
export function maskBox(mask: Uint8Array, width: number, height: number): [number, number, number, number] | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

/** box blur of a luminance image, radius r (separable, edge-clamped) */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += src[row + Math.min(w - 1, Math.max(0, x + d))];
      tmp[row + x] = s * k;
    }
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += tmp[Math.min(h - 1, Math.max(0, y + d)) * w + x];
      out[y * w + x] = s * k;
    }
  return out;
}

/** 3-means in Lab, deterministic (seeded at luminance percentiles) */
function palette(samples: [number, number, number][]): { rgb: [number, number, number]; share: number }[] {
  if (!samples.length) return [];
  const labs = samples.map(labOf);
  const order = labs.map((l, i) => [l[0], i] as const).sort((a, b) => a[0] - b[0]);
  const k = Math.min(3, samples.length);
  const centres = Array.from({ length: k }, (_, j) => [...labs[order[Math.floor(((j + 0.5) / k) * (order.length - 1))][1]]] as number[]);
  const assign = new Int32Array(labs.length);
  for (let it = 0; it < 8; it++) {
    for (let i = 0; i < labs.length; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < k; j++) {
        const d = (labs[i][0] - centres[j][0]) ** 2 + (labs[i][1] - centres[j][1]) ** 2 + (labs[i][2] - centres[j][2]) ** 2;
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      assign[i] = best;
    }
    for (let j = 0; j < k; j++) {
      const c = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < labs.length; i++) if (assign[i] === j) {
        c[0] += labs[i][0]; c[1] += labs[i][1]; c[2] += labs[i][2]; n++;
      }
      if (n) centres[j] = c.map((v) => v / n);
    }
  }
  const out: { rgb: [number, number, number]; share: number }[] = [];
  for (let j = 0; j < k; j++) {
    const rgb: [number, number, number] = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < samples.length; i++) if (assign[i] === j) {
      rgb[0] += samples[i][0]; rgb[1] += samples[i][1]; rgb[2] += samples[i][2]; n++;
    }
    if (n) out.push({ rgb: [rgb[0] / n, rgb[1] / n, rgb[2] / n], share: n / samples.length });
  }
  return out.sort((a, b) => b.share - a.share);
}

export interface FeatureContext {
  /** the photo's illuminant (estimateIlluminant) */
  illuminant: [number, number, number];
  /** the photo's key (photoKey) */
  key: number;
}

/** average reflectance assumed for a furnished room: the photo's key is exposed to it */
const ROOM_ALBEDO = 0.3;

export function extractFeatures(img: Pixels, mask: Uint8Array, ctx: FeatureContext): RegionFeatures | null {
  const { data, width: W, height: H } = img;
  const box = maskBox(mask, W, H);
  if (!box) return null;
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const lum = new Float32Array(w * h);
  const inside = new Uint8Array(w * h);
  const lums: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * W + x0 + x;
      const l = luminance(LUT[data[4 * i]], LUT[data[4 * i + 1]], LUT[data[4 * i + 2]]);
      lum[y * w + x] = l;
      if (mask[i]) {
        inside[y * w + x] = 1;
        lums.push(l);
      }
    }
  if (lums.length < 16) return null;
  const sorted = Float32Array.from(lums).sort();
  const lo = percentile(sorted, 0.05);
  const hi = percentile(sorted, 0.97);
  const median = percentile(sorted, 0.5);
  const top = percentile(sorted, 0.995);

  // colour: trimmed mean; highlights: near-white, unsaturated, well above the median
  let r = 0, g = 0, b = 0, n = 0;
  const bright = new Uint8Array(w * h);
  const samples: [number, number, number][] = [];
  const sampleStep = Math.max(1, Math.floor(lums.length / 3000));
  let seen = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside[y * w + x]) continue;
      const i = (y0 + y) * W + x0 + x;
      const R = LUT[data[4 * i]], G = LUT[data[4 * i + 1]], B = LUT[data[4 * i + 2]];
      const l = lum[y * w + x];
      const mx = Math.max(R, G, B);
      const sat = mx > 0 ? (mx - Math.min(R, G, B)) / mx : 0;
      if (l > Math.max(0.6 * top, 2.2 * median) && sat < 0.18) bright[y * w + x] = 1;
      if (l < lo || l > hi) continue;
      r += R; g += G; b += B; n++;
      if (seen++ % sampleStep === 0) samples.push([R, G, B]);
    }
  if (!n) return null;
  const observed: [number, number, number] = [r / n, g / n, b / n];
  // white balance, then expose the photo's key to an average room albedo
  const gain = ROOM_ALBEDO / Math.max(0.01, ctx.key);
  const wb = (c: number, k: number) => c / Math.max(0.2, ctx.illuminant[k]);
  let albedo: [number, number, number] = [wb(observed[0], 0) * gain, wb(observed[1], 1) * gain, wb(observed[2], 2) * gain];
  const al = luminance(...albedo);
  // keep albedo physically plausible: 2 % – 90 %
  const clampL = Math.min(0.9, Math.max(0.02, al));
  albedo = albedo.map((c) => Math.min(1, (c * clampL) / Math.max(1e-4, al))) as [number, number, number];

  // texture: contrast at two scales, over the region only
  const b1 = boxBlur(lum, w, h, 1);
  const b4 = boxBlur(lum, w, h, 4);
  let f2 = 0, c2 = 0, m = 0, cnt = 0;
  let jxx = 0, jyy = 0, jxy = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      if (!inside[k]) continue;
      const v = lum[k];
      if (v < lo || v > hi) continue;
      f2 += (v - b1[k]) ** 2;
      c2 += (b1[k] - b4[k]) ** 2;
      m += v;
      cnt++;
      // Sobel on the lightly blurred image
      const gx = b1[k - w + 1] + 2 * b1[k + 1] + b1[k + w + 1] - b1[k - w - 1] - 2 * b1[k - 1] - b1[k + w - 1];
      const gy = b1[k + w - 1] + 2 * b1[k + w] + b1[k + w + 1] - b1[k - w - 1] - 2 * b1[k - w] - b1[k - w + 1];
      jxx += gx * gx;
      jyy += gy * gy;
      jxy += gx * gy;
    }
  const mean = cnt ? m / cnt : median;
  const fineContrast = cnt ? Math.sqrt(f2 / cnt) / Math.max(0.01, mean) : 0;
  const coarseContrast = cnt ? Math.sqrt(c2 / cnt) / Math.max(0.01, mean) : 0;
  const trace = jxx + jyy;
  const directionality = trace > 1e-9 ? Math.sqrt((jxx - jyy) ** 2 + 4 * jxy * jxy) / trace : 0;
  // gradient direction; grain lines run across it
  const gradAngle = 0.5 * Math.atan2(2 * jxy, jxx - jyy);
  let orientation = ((gradAngle * 180) / Math.PI + 90) % 180;
  if (orientation < 0) orientation += 180;

  const hl = specularShare(bright, w, h, lums.length);
  const hsv = hsvOf(albedo);
  const gloss = Math.min(1, hl * 14);
  const roughness = Math.min(0.95, Math.max(0.05, 0.88 - 0.72 * gloss - (coarseContrast > 0.35 ? 0 : 0.04)));
  // metal: unsaturated, glossy, strong light / dark contrast
  const metalness = Math.min(1, Math.max(0, gloss * (1 - hsv.s) * (coarseContrast > 0.2 ? 1.2 : 0.6) - 0.25));
  const pal = palette(samples).map((p) => ({ hex: hexOf(p.rgb), share: Math.round(p.share * 100) / 100 }));

  return {
    pixels: n,
    albedo,
    observedHex: hexOf(observed),
    albedoHex: hexOf(albedo),
    palette: pal,
    lab: labOf(albedo).map((v) => Math.round(v * 10) / 10) as [number, number, number],
    fineContrast: round(fineContrast),
    coarseContrast: round(coarseContrast),
    directionality: round(directionality),
    orientation: Math.round(orientation),
    highlights: round(hl, 4),
    roughness: round(roughness),
    metalness: round(metalness),
    saturation: round(hsv.s),
  };
}

const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Share of the region's pixels that are specular spots: bright pixels in
 * small connected spots. A spot larger than 1 % of the region (at least 64 px)
 * is a bright surface, e.g. a white counter in the sun, and does not count.
 */
export function specularShare(bright: Uint8Array, w: number, h: number, area: number): number {
  const maxSpot = Math.max(64, 0.01 * area);
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  let spots = 0;
  for (let s = 0; s < w * h; s++) {
    if (!bright[s] || seen[s]) continue;
    seen[s] = 1;
    stack.push(s);
    let size = 0;
    while (stack.length) {
      const k = stack.pop()!;
      size++;
      const x = k % w;
      if (x > 0 && bright[k - 1] && !seen[k - 1]) { seen[k - 1] = 1; stack.push(k - 1); }
      if (x < w - 1 && bright[k + 1] && !seen[k + 1]) { seen[k + 1] = 1; stack.push(k + 1); }
      if (k >= w && bright[k - w] && !seen[k - w]) { seen[k - w] = 1; stack.push(k - w); }
      if (k < w * (h - 1) && bright[k + w] && !seen[k + w]) { seen[k + w] = 1; stack.push(k + w); }
    }
    if (size <= maxSpot) spots += size;
  }
  return area ? spots / area : 0;
}
