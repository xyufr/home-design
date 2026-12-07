/**
 * White balance for the path traced image: per-channel gains applied to the
 * linear radiance before tone mapping.
 */

/** sRGB colour of a black body at `kelvin` (Tanner Helland's fit), linear 0..1 */
export function kelvinToLinearRgb(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const lin = (v: number) => {
    const c = Math.min(255, Math.max(0, v)) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [lin(r), lin(g), lin(b)];
}

const luminance = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * Gains that make light of colour temperature `kelvin` look neutral, as a
 * camera's white balance setting does: 6500 K changes nothing, lower values
 * cool the image (for warm lamps), higher values warm it. `tint` (−1…1)
 * shifts green ↔ magenta. The gains keep luminance unchanged.
 */
export function whiteBalanceGain(kelvin: number, tint = 0): [number, number, number] {
  const ref = kelvinToLinearRgb(6500);
  const src = kelvinToLinearRgb(kelvin);
  const g: [number, number, number] = [ref[0] / Math.max(src[0], 1e-4), ref[1] / Math.max(src[1], 1e-4), ref[2] / Math.max(src[2], 1e-4)];
  g[1] *= 1 - tint * 0.25;
  const l = luminance(g);
  return [g[0] / l, g[1] / l, g[2] / l];
}
