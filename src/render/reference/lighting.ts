import { kelvinToLinearRgb } from '../color';
import { estimateIlluminant, hexOf, luminance, photoKey, srgbToLinear, type Pixels } from './features';
import type { LightEstimate, LightPatch } from './types';

/**
 * Natural light from one interior photo, measured on its pixels:
 *  - colour temperature: the illuminant (shades of grey) → CIE xy → CCT (McCamy)
 *  - exposure: log-average luminance against a mid-grey key
 *  - direction: where the brightest area (a window, a sun patch) sits in the
 *    frame; with no light source in view, the left / right and near / far
 *    falloff of brightness across the floor
 *  - shadow character: p95 / p5 contrast and the share of direct-sun patches
 * It is a heuristic estimate with a confidence; the user can place the light
 * point on the photo by hand, and every value stays editable in the studio.
 */
export function cctOf(rgb: [number, number, number]): { kelvin: number; tint: number } {
  const [r, g, b] = rgb;
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const s = X + Y + Z || 1;
  const x = X / s;
  const y = Y / s;
  const n = (x - 0.332) / (0.1858 - y);
  const kelvin = 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33;
  // distance from the Planckian locus, roughly: green (+) / magenta (−)
  const ref = kelvinToLinearRgb(Math.min(12000, Math.max(1800, kelvin)));
  const gRef = ref[1] / (ref[0] + ref[1] + ref[2]);
  const gObs = g / (r + g + b || 1);
  return { kelvin: Math.round(Math.min(12000, Math.max(1800, kelvin)) / 50) * 50, tint: Math.round(Math.max(-1, Math.min(1, (gObs - gRef) * 12)) * 100) / 100 };
}

export function estimateLight(img: Pixels, photoId: string, hfovDeg = 70): LightEstimate {
  const { data, width: W, height: H } = img;
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) lum[i] = luminance(srgbToLinear(data[4 * i]), srgbToLinear(data[4 * i + 1]), srgbToLinear(data[4 * i + 2]));
  const sorted = Float32Array.from(lum).sort();
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
  const median = pct(0.5);
  const p98 = pct(0.98);
  const key = photoKey(img);
  const illum = estimateIlluminant(img);
  const { kelvin, tint } = cctOf(illum);

  // the brightest area: a window or the sun's patch
  const thr = Math.max(p98, median * 3);
  let sx = 0, sy = 0, sw = 0, bright = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = lum[y * W + x];
      if (v < thr) continue;
      const w = v - thr + 1e-3;
      sx += x * w;
      sy += y * w;
      sw += w;
      bright++;
    }
  const peak = pct(0.995) / Math.max(1e-3, median);
  const visible = bright / (W * H) > 0.003 && peak > 3;
  let cx = 0.5, cy = 0.3;
  if (sw > 0) {
    cx = sx / sw / W;
    cy = sy / sw / H;
  }

  // brightness falloff across the lower half (the floor): left ↔ right, near ↔ far
  let left = 0, right = 0, near = 0, far = 0;
  for (let y = Math.floor(H / 2); y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = Math.min(lum[y * W + x], thr);
      if (x < W / 3) left += v;
      else if (x >= (2 * W) / 3) right += v;
      if (y >= (3 * H) / 4) near += v;
      else far += v;
    }
  const lr = (right - left) / Math.max(1e-6, right + left);
  const nf = (near - far) / Math.max(1e-6, near + far);

  let imageAzimuth: number;
  let elevation: number;
  let confidence: number;
  if (visible) {
    // a light source in view: in front of the camera, to the side it appears
    imageAzimuth = (cx - 0.5) * hfovDeg;
    // pushed outwards when it is near the frame edge (the window continues out of view)
    if (cx < 0.12 || cx > 0.88) imageAzimuth = Math.sign(cx - 0.5) * Math.max(Math.abs(imageAzimuth), hfovDeg / 2 + 15);
    elevation = Math.min(70, Math.max(8, 30 + (0.45 - cy) * 60));
    confidence = Math.min(0.9, 0.45 + Math.min(0.4, Math.log10(peak) * 0.3));
  } else {
    // light from outside the frame: the brighter side, near (behind the camera) or far
    const side = Math.max(-1, Math.min(1, lr * 4));
    const back = nf > 0.05;
    imageAzimuth = back ? Math.sign(side || 1) * (180 - Math.abs(side) * 70) : side * 90;
    elevation = 35;
    confidence = Math.min(0.6, 0.2 + Math.abs(lr) * 2 + Math.abs(nf));
  }

  // shadow character over the lower two thirds
  const lower: number[] = [];
  for (let y = Math.floor(H / 3); y < H; y += 2) for (let x = 0; x < W; x += 2) lower.push(lum[y * W + x]);
  lower.sort((a, b) => a - b);
  const p5 = lower[Math.floor(0.05 * (lower.length - 1))] ?? 0;
  const p95 = lower[Math.floor(0.95 * (lower.length - 1))] ?? 0;
  const contrast = p95 / Math.max(1e-3, p5);
  let patches = 0;
  const floorMedian = lower[Math.floor(lower.length / 2)] ?? median;
  for (let y = Math.floor(H / 2); y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (lum[i] > floorMedian * 2.5 && lum[i] < thr * 1.5) patches++;
    }
  const sunPatches = patches / (W * H);
  const softness = Math.min(1, Math.max(0, 1 - Math.log2(Math.max(1, contrast)) / 7 - sunPatches * 8));

  return {
    photoId,
    imageAzimuth: Math.round(imageAzimuth),
    elevation: Math.round(elevation),
    kelvin,
    tint,
    exposureEV: Math.round(Math.log2(Math.max(1e-4, key) / 0.18) * 100) / 100,
    contrast: Math.round(contrast * 10) / 10,
    sunPatches: Math.round(sunPatches * 1000) / 1000,
    softness: Math.round(softness * 100) / 100,
    lightPoint: [Math.round(cx * 1000) / 1000, Math.round(cy * 1000) / 1000],
    confidence: Math.round(confidence * 100) / 100,
  };
}

/** the light point placed by hand: direction from where it is in the frame */
export function withLightPoint(est: LightEstimate, point: [number, number], hfovDeg = 70): LightEstimate {
  const [cx, cy] = point;
  let imageAzimuth = (cx - 0.5) * hfovDeg;
  if (cx < 0.08 || cx > 0.92) imageAzimuth = Math.sign(cx - 0.5) * (hfovDeg / 2 + 20);
  return { ...est, lightPoint: point, imageAzimuth: Math.round(imageAzimuth), elevation: Math.round(Math.min(70, Math.max(8, 30 + (0.45 - cy) * 60))), manual: true, confidence: Math.max(est.confidence, 0.8) };
}

/** a window of the plan: its centre and the azimuth (degrees, studio convention) pointing outdoors */
export interface WindowDir {
  azimuth: number;
}

const wrap = (a: number) => ((a % 360) + 360) % 360;
const diff = (a: number, b: number) => {
  const d = Math.abs(wrap(a) - wrap(b));
  return d > 180 ? 360 - d : d;
};

/**
 * Studio settings from the estimate. `cameraAzimuth` is the studio camera's
 * horizontal viewing direction (same angle convention as the sun), so
 * "light on the right of the photo" becomes "sun to the right of the view".
 * When the plan has a window close to that direction, the sun is turned to
 * shine through it.
 */
export function lightPatch(est: LightEstimate, cameraAzimuth: number, windows: WindowDir[], current: LightPatch, neutralHdri: string | null = 'overcast'): LightPatch {
  let azimuth = wrap(cameraAzimuth + est.imageAzimuth);
  const near = windows.map((w) => ({ w, d: diff(w.azimuth, azimuth) })).sort((a, b) => a.d - b.d)[0];
  if (near && near.d < 75) {
    // keep a little of the photo's angle, but come in through the window
    const t = 0.3;
    let delta = wrap(azimuth - near.w.azimuth);
    if (delta > 180) delta -= 360;
    azimuth = wrap(near.w.azimuth + delta * t);
  }
  const hard = 1 - est.softness;
  const sunK = Math.min(7500, Math.max(2800, est.kelvin));
  // the photo's residual cast: white balance mirrored around 6500 K (in mired), half of it
  const mired = 1e6 / 6500 + 0.5 * (1e6 / 6500 - 1e6 / est.kelvin);
  const wb = Math.round(Math.min(10000, Math.max(2500, 1e6 / Math.max(60, mired))) / 50) * 50;
  const ev = Math.max(-2, Math.min(2, est.exposureEV));
  return {
    sun: est.sunPatches > 0.002 || hard > 0.35 || current.sun,
    sunAzimuth: Math.round(azimuth),
    sunElevation: Math.round(Math.min(80, Math.max(5, est.elevation))),
    sunIntensity: Math.round((1.2 + hard * 2.8) * 100) / 100,
    sunSoftness: Math.round((0.5 + est.softness * 6) * 100) / 100,
    sunColor: hexOf(kelvinToLinearRgb(sunK)),
    envIntensity: Math.round((0.8 + est.softness * 0.6) * 100) / 100,
    whiteBalance: wb,
    tint: Math.max(-0.5, Math.min(0.5, -est.tint * 0.5)),
    exposureComp: Math.round(ev * 0.6 * 10) / 10,
    exposure: Math.round(Math.min(2.5, Math.max(0.3, current.exposure * 2 ** (ev * 0.6))) * 100) / 100,
    // indoor photos are lit by white daylight from the window, not by the deep blue of an open sky
    environment: neutralHdri ?? current.environment,
    lighting: current.lighting === 'custom' ? 'day' : current.lighting,
  };
}

export const LIGHT_KEYS: (keyof LightPatch)[] = ['sun', 'sunAzimuth', 'sunElevation', 'sunIntensity', 'sunSoftness', 'sunColor', 'envIntensity', 'whiteBalance', 'tint', 'exposureComp', 'exposure', 'environment', 'lighting'];

export function pickLight(s: Record<string, unknown>): LightPatch {
  const out = {} as Record<string, unknown>;
  for (const k of LIGHT_KEYS) out[k] = s[k];
  return out as unknown as LightPatch;
}
