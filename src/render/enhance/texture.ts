/**
 * AI Enhance, step 2: a PBR texture set from a patch of a real photo, all in
 * the browser (no server, no GPU service):
 *
 *  1. perspective correction: the four corners the vision model gave are
 *     mapped to a square with a homography (bilinear sampling of the full-size
 *     photo), so a floor seen at a slant becomes a top view;
 *  2. light removal: the low-frequency shading (shadows, light fall-off) is
 *     divided out and specular highlights are compressed;
 *  3. colour: each channel is scaled so the mean is the surface's measured,
 *     white-balanced albedo;
 *  4. seamless: the patch is blended with a copy offset by half its size, so
 *     opposite edges match and it repeats without visible seams;
 *  5. maps: height from the fine luminance detail, normal from the height
 *     (Sobel, wrapping), roughness varying around 0.5 (the material's factor
 *     sets the level), ambient occlusion from the height's cavities.
 *
 * Pixel work is on Float32 linear RGB (3 values per pixel) so it can be tested
 * without a canvas; canvas glue is at the end.
 */

export interface Rgb {
  data: Float32Array;
  width: number;
  height: number;
}

const toLin = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const toSrgb = (v: number) => {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(c * 255);
};
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** 3 × 3 homography (row-major) mapping the unit square to the quad (TL, TR, BR, BL) */
export function squareToQuad(q: [number, number][]): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  let g = 0;
  let h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

/**
 * The quad of `src` (pixel corners TL, TR, BR, BL) resampled to an out × out
 * square, linear RGB. Pixels outside the image are clamped to its edge.
 */
export function warpQuad(src: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }, quad: [number, number][], outW: number, outH = outW): Rgb {
  const H = squareToQuad(quad);
  const out = new Float32Array(outW * outH * 3);
  const { data, width: W, height: Hh } = src;
  for (let j = 0; j < outH; j++) {
    const v = (j + 0.5) / outH;
    for (let i = 0; i < outW; i++) {
      const u = (i + 0.5) / outW;
      const w = H[6] * u + H[7] * v + H[8];
      const x = Math.min(W - 1, Math.max(0, (H[0] * u + H[1] * v + H[2]) / w - 0.5));
      const y = Math.min(Hh - 1, Math.max(0, (H[3] * u + H[4] * v + H[5]) / w - 0.5));
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const fx = x - xi;
      const fy = y - yi;
      const xj = Math.min(W - 1, xi + 1);
      const yj = Math.min(Hh - 1, yi + 1);
      const o = 3 * (j * outW + i);
      for (let c = 0; c < 3; c++) {
        const a = toLin[data[4 * (yi * W + xi) + c]];
        const b = toLin[data[4 * (yi * W + xj) + c]];
        const d = toLin[data[4 * (yj * W + xi) + c]];
        const e = toLin[data[4 * (yj * W + xj) + c]];
        out[o + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
      }
    }
  }
  return { data: out, width: outW, height: outH };
}

/** separable box blur of one channel; `wrap` treats the image as a tile */
export function blur1(src: Float32Array, w: number, h: number, r: number, wrap: boolean): Float32Array {
  r = Math.max(1, Math.round(r));
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const at = (i: number, n: number) => (wrap ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i)));
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[y * w + at(k, w)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / n;
      s += src[y * w + at(x + r + 1, w)] - src[y * w + at(x - r, w)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[at(k, h) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      s += tmp[at(y + r + 1, h) * w + x] - tmp[at(y - r, h) * w + x];
    }
  }
  return out;
}

/** three box passes ≈ a gaussian */
export function gauss(src: Float32Array, w: number, h: number, r: number, wrap: boolean) {
  return blur1(blur1(blur1(src, w, h, r, wrap), w, h, r, wrap), w, h, r, wrap);
}

export function luminanceOf(img: Rgb): Float32Array {
  const n = img.width * img.height;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = lum(img.data[3 * i], img.data[3 * i + 1], img.data[3 * i + 2]);
  return L;
}

function percentile(values: Float32Array, p: number) {
  const s = Float32Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

/**
 * Removes the photo's lighting: shading broader than `radius` (a share of the
 * side) is divided out, highlights above the 96th percentile are pulled back
 * (reflections, sheen), very dark specks (deep shadow in folds) are lifted.
 */
export function delight(img: Rgb, radius = 0.18, wrap = false): Rgb {
  const { width: w, height: h } = img;
  const L = luminanceOf(img);
  const shade = gauss(L, w, h, Math.max(2, (radius * Math.min(w, h)) / 3), wrap);
  let mean = 0;
  for (let i = 0; i < L.length; i++) mean += L[i];
  mean /= L.length;
  const out = new Float32Array(img.data.length);
  const flatL = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) {
    const k = mean / Math.max(1e-4, shade[i]);
    for (let c = 0; c < 3; c++) out[3 * i + c] = img.data[3 * i + c] * k;
    flatL[i] = L[i] * k;
  }
  const hi = percentile(flatL, 0.96);
  const lo = percentile(flatL, 0.02);
  for (let i = 0; i < flatL.length; i++) {
    const l = flatL[i];
    let k = 1;
    // soft knee above the 96th percentile: highlights become the material's own brighter tones
    if (l > hi) k = (hi + (l - hi) * 0.15) / l;
    else if (l < lo * 0.6 && l > 0) k = (lo * 0.6) / l;
    if (k !== 1) for (let c = 0; c < 3; c++) out[3 * i + c] *= k;
  }
  return { data: out, width: w, height: h };
}

/** scales each channel so the image's mean is `target` (linear RGB) */
export function matchMean(img: Rgb, target: [number, number, number]): Rgb {
  const n = img.width * img.height;
  const m = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) m[c] += img.data[3 * i + c];
  const out = new Float32Array(img.data.length);
  for (let c = 0; c < 3; c++) {
    const k = Math.min(20, Math.max(0.05, target[c] / Math.max(1e-5, m[c] / n)));
    for (let i = 0; i < n; i++) out[3 * i + c] = Math.min(1, img.data[3 * i + c] * k);
  }
  return { data: out, width: img.width, height: img.height };
}

export function meanOf(img: Rgb): [number, number, number] {
  const n = img.width * img.height;
  const m: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) m[c] += img.data[3 * i + c];
  return [m[0] / n, m[1] / n, m[2] / n];
}

/**
 * Tileable: blends the image with itself offset by half (whose seams sit in
 * the middle) using a weight that is 1 in the centre and 0 at the border, so
 * the result's opposite edges continue each other. `border`: share of the side
 * over which the blend happens.
 */
export function makeSeamless(img: Rgb, border = 0.22): Rgb {
  const { width: w, height: h, data } = img;
  const out = new Float32Array(data.length);
  const bw = Math.max(1, border * w);
  const bh = Math.max(1, border * h);
  const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  for (let y = 0; y < h; y++) {
    const wy = smooth(Math.min(y + 0.5, h - y - 0.5) / bh);
    const sy = (y + (h >> 1)) % h;
    for (let x = 0; x < w; x++) {
      const wx = smooth(Math.min(x + 0.5, w - x - 0.5) / bw);
      const k = wx * wy;
      const sx = (x + (w >> 1)) % w;
      const o = 3 * (y * w + x);
      const s = 3 * (sy * w + sx);
      for (let c = 0; c < 3; c++) out[o + c] = data[o + c] * k + data[s + c] * (1 - k);
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Height 0–1 (0.5 = mean) from the fine luminance detail: dark grooves (wood
 * pores, weave gaps, grout) are low. `detail`: share of the side kept as detail.
 */
export function heightMap(img: Rgb, detail = 0.06): Float32Array {
  const { width: w, height: h } = img;
  const L = luminanceOf(img);
  const base = gauss(L, w, h, Math.max(1, (detail * w) / 3), true);
  const hp = new Float32Array(L.length);
  let s2 = 0;
  for (let i = 0; i < L.length; i++) {
    hp[i] = (L[i] - base[i]) / Math.max(0.02, base[i]);
    s2 += hp[i] * hp[i];
  }
  const sd = Math.sqrt(s2 / L.length) || 1;
  const smoothed = gauss(hp, w, h, 1, true);
  const out = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) out[i] = Math.min(1, Math.max(0, 0.5 + (smoothed[i] / sd) * 0.17));
  return out;
}

/** tangent-space normal map (RGB 0–1, OpenGL convention: +Y up) from a height map; `strength` in texel units */
export function normalMap(height: Float32Array, w: number, h: number, strength = 2.5): Float32Array {
  const out = new Float32Array(w * h * 3);
  const at = (x: number, y: number) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const dy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      // image rows go down: +v (up) is -dy
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const o = 3 * (y * w + x);
      out[o] = nx * 0.5 + 0.5;
      out[o + 1] = ny * 0.5 + 0.5;
      out[o + 2] = nz * 0.5 + 0.5;
    }
  return out;
}

/**
 * Roughness variation around 0.5 (the material's roughness factor sets the
 * level, so the slider needs no new map): grooves rougher, raised and shiny
 * spots smoother. `amount` 0–1: how much the surface varies.
 */
export function roughnessMap(height: Float32Array, amount = 0.5): Float32Array {
  const out = new Float32Array(height.length);
  for (let i = 0; i < height.length; i++) out[i] = Math.min(0.95, Math.max(0.05, 0.5 - (height[i] - 0.5) * amount * 1.2));
  return out;
}

/** ambient occlusion 0–1 from the height's cavities (lower than their surroundings) */
export function aoMap(height: Float32Array, w: number, h: number, radius = 4): Float32Array {
  const around = gauss(height, w, h, radius, true);
  const out = new Float32Array(height.length);
  for (let i = 0; i < height.length; i++) out[i] = Math.min(1, Math.max(0.45, 1 - Math.max(0, around[i] - height[i]) * 2.2));
  return out;
}

/** grain direction: lines along u make brightness change mostly along v */
export function grainOf(img: Rgb): 'h' | 'v' {
  const { width: w, height: h } = img;
  const L = luminanceOf(img);
  let dx = 0;
  let dy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = L[y * w + x];
      dx += Math.abs(v - L[y * w + ((x + 1) % w)]);
      dy += Math.abs(v - L[((y + 1) % h) * w + x]);
    }
  return dx > dy * 1.4 ? 'v' : 'h';
}

/** how strong the surface's relief should be, from its class and pattern */
export function reliefFor(cls: string, pattern: string): { normal: number; rough: number } {
  if (cls === 'glass' || cls === 'metal' || cls === 'steel') return { normal: 0.8, rough: 0.2 };
  if (cls === 'fabric') return { normal: pattern === 'knit' ? 4 : 3, rough: 0.35 };
  if (cls === 'leather') return { normal: 2.5, rough: 0.5 };
  if (cls === 'wood' || cls === 'veneer') return { normal: pattern === 'planks' ? 3 : 2, rough: 0.6 };
  if (cls === 'stone' || cls === 'ceramic') return { normal: pattern === 'tiles' ? 3 : 1.5, rough: 0.5 };
  if (cls === 'painted') return { normal: pattern === 'plain' ? 0.8 : 1.5, rough: 0.3 };
  return { normal: 1.5, rough: 0.4 };
}

export interface PbrSet {
  color: Rgb;
  height: Float32Array;
  normal: Float32Array;
  roughness: Float32Array;
  ao: Float32Array;
  grain: 'h' | 'v';
  mean: [number, number, number];
}

/**
 * From a perspective-corrected patch to the full set. `albedo`: the surface's
 * measured, white-balanced mean colour (null keeps the patch's own mean).
 * `fromAi`: the patch is already flat and evenly lit (Nano Banana 3): lighter
 * light removal and a narrower seam blend.
 */
export function buildPbr(patch: Rgb, albedo: [number, number, number] | null, cls: string, pattern: string, fromAi = false): PbrSet {
  let img = delight(patch, fromAi ? 0.35 : 0.18);
  if (albedo) img = matchMean(img, albedo);
  img = makeSeamless(img, fromAi ? 0.12 : 0.22);
  const relief = reliefFor(cls, pattern);
  const height = heightMap(img, pattern === 'planks' || pattern === 'tiles' ? 0.12 : 0.06);
  const n = normalMap(height, img.width, img.height, relief.normal);
  return { color: img, height, normal: n, roughness: roughnessMap(height, relief.rough), ao: aoMap(height, img.width, img.height, Math.max(2, img.width / 256)), grain: grainOf(img), mean: meanOf(img) };
}

// ------------------------------------------------------------------ canvas glue

/** encodes linear RGB (srgb: as colour) or 1/3-channel data (0–1) to an image blob */
export async function encode(values: Float32Array, w: number, h: number, kind: 'srgb' | 'rgb' | 'gray'): Promise<Blob> {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const n = w * h;
  for (let i = 0; i < n; i++) {
    const o = 4 * i;
    if (kind === 'gray') {
      const v = Math.round(Math.min(1, Math.max(0, values[i])) * 255);
      img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
    } else
      for (let k = 0; k < 3; k++) {
        const v = values[3 * i + k];
        img.data[o + k] = kind === 'srgb' ? toSrgb(v) : Math.round(Math.min(1, Math.max(0, v)) * 255);
      }
    img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // WebP keeps IndexedDB small; PNG where the browser cannot encode WebP. Normal maps stay lossless.
  if (kind === 'rgb') return c.convertToBlob({ type: 'image/png' });
  const webp = await c.convertToBlob({ type: 'image/webp', quality: 0.92 });
  return webp.type === 'image/webp' ? webp : c.convertToBlob({ type: 'image/png' });
}

/** decoded RGBA of a photo region (full resolution), with the region's offset */
export async function photoRegion(blob: Blob, quad: [number, number][]): Promise<{ data: Uint8ClampedArray; width: number; height: number; quad: [number, number][]; scale: number }> {
  const bmp = await createImageBitmap(blob);
  const W = bmp.width;
  const H = bmp.height;
  const xs = quad.map((p) => p[0] * W);
  const ys = quad.map((p) => p[1] * H);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
  const x1 = Math.min(W, Math.ceil(Math.max(...xs)) + 2);
  const y1 = Math.min(H, Math.ceil(Math.max(...ys)) + 2);
  const c = new OffscreenCanvas(Math.max(1, x1 - x0), Math.max(1, y1 - y0));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, -x0, -y0);
  bmp.close();
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  // the patch's edge length in photo pixels: how much real detail there is
  const side = Math.max(Math.hypot(xs[1] - xs[0], ys[1] - ys[0]), Math.hypot(xs[3] - xs[0], ys[3] - ys[0]));
  return { data, width: c.width, height: c.height, quad: quad.map(([x, y]) => [x * W - x0, y * H - y0]), scale: side };
}

/** an image blob → linear RGB at size × size */
export async function blobToRgb(blob: Blob, size: number): Promise<Rgb> {
  const bmp = await createImageBitmap(blob, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, size, size).data;
  const out = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 3; k++) out[3 * i + k] = toLin[px[4 * i + k]];
  return { data: out, width: size, height: size };
}
