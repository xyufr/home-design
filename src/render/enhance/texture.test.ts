import { describe, expect, it } from 'vitest';
import { blur1, buildPbr, delight, makeSeamless, matchMean, meanOf, normalMap, squareToQuad, warpQuad, type Rgb } from './texture';

const solid = (w: number, h: number, f: (x: number, y: number) => [number, number, number]): Rgb => {
  const data = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), 3 * (y * w + x));
  return { data, width: w, height: h };
};

describe('AI Enhance texture pipeline', () => {
  it('homography maps the unit square onto the quad', () => {
    const q: [number, number][] = [[10, 20], [90, 15], [100, 80], [5, 95]];
    const H = squareToQuad(q);
    const at = (u: number, v: number) => {
      const w = H[6] * u + H[7] * v + H[8];
      return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
    };
    for (const [u, v, i] of [[0, 0, 0], [1, 0, 1], [1, 1, 2], [0, 1, 3]] as const) {
      const [x, y] = at(u, v);
      expect(x).toBeCloseTo(q[i][0], 6);
      expect(y).toBeCloseTo(q[i][1], 6);
    }
  });

  it('warps a perspective quad to a square (a floor seen at a slant becomes a top view)', () => {
    // left half black, right half white in the source; the quad straddles the middle
    const W = 100;
    const src = { data: new Uint8ClampedArray(W * W * 4), width: W, height: W };
    for (let i = 0; i < W * W; i++) src.data.fill((i % W) >= 50 ? 255 : 0, 4 * i, 4 * i + 3);
    const out = warpQuad(src, [[30, 40], [70, 40], [90, 90], [10, 90]], 16);
    // the left column samples x 30…10 (black), the right one 70…90 (white)
    expect(out.data[0]).toBeLessThan(0.01);
    expect(out.data[3 * 15]).toBeGreaterThan(0.99);
    expect(out.data[3 * (15 * 16)]).toBeLessThan(0.01);
  });

  it('removes a lighting gradient and keeps the detail', () => {
    // a stripe pattern under light falling off from left to right
    const img = solid(64, 64, (x) => {
      const albedo = x % 4 < 2 ? 0.5 : 0.3;
      const light = 1.4 - (x / 63) * 1.0;
      return [albedo * light, albedo * light, albedo * light];
    });
    const flat = delight(img, 0.3);
    const left = (flat.data[3 * (32 * 64 + 4)] + flat.data[3 * (32 * 64 + 6)]) / 2;
    const right = (flat.data[3 * (32 * 64 + 56)] + flat.data[3 * (32 * 64 + 58)]) / 2;
    expect(Math.abs(left - right) / left).toBeLessThan(0.25);
    // stripes survive
    expect(flat.data[3 * (32 * 64 + 32)]).toBeGreaterThan(flat.data[3 * (32 * 64 + 34)] * 1.3);
  });

  it('matches the measured albedo and makes opposite edges continue', () => {
    const img = solid(32, 32, (x, y) => [x / 31, y / 31, 0.5]);
    const m = matchMean(img, [0.2, 0.3, 0.4]);
    const mean = meanOf(m);
    expect(mean[0]).toBeCloseTo(0.2, 2);
    expect(mean[2]).toBeCloseTo(0.4, 2);
    const s = makeSeamless(img);
    // left and right columns, top and bottom rows: neighbours when tiled
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 32; i++) {
      dx += Math.abs(s.data[3 * (i * 32)] - s.data[3 * (i * 32 + 31)]);
      dy += Math.abs(s.data[3 * i + 1] - s.data[3 * (31 * 32 + i) + 1]);
    }
    expect(dx / 32).toBeLessThan(0.08);
    expect(dy / 32).toBeLessThan(0.08);
  });

  it('wrapping blur and normal map tile, and a flat height gives a flat normal', () => {
    const v = new Float32Array(16 * 16).fill(0.5);
    v[0] = 1;
    const b = blur1(v, 16, 16, 2, true);
    expect(b[15]).toBeCloseTo(b[1], 6);
    const n = normalMap(new Float32Array(64).fill(0.5), 8, 8);
    expect(n[2]).toBeCloseTo(1, 6);
    expect(n[0]).toBeCloseTo(0.5, 6);
  });

  it('builds a full PBR set with roughness around 0.5 and AO ≤ 1', () => {
    const img = solid(64, 64, (x, y) => {
      const g = (Math.sin(x * 0.8) * 0.5 + 0.5) * 0.3 + 0.2 + y * 0.002;
      return [g, g * 0.8, g * 0.6];
    });
    const set = buildPbr(img, [0.3, 0.22, 0.15], 'wood', 'wood_grain');
    let r = 0;
    for (const v of set.roughness) r += v;
    expect(r / set.roughness.length).toBeGreaterThan(0.4);
    expect(r / set.roughness.length).toBeLessThan(0.6);
    expect(Math.max(...set.ao)).toBeLessThanOrEqual(1);
    expect(set.grain).toBe('v');
    expect(set.mean[0]).toBeGreaterThan(set.mean[2]);
  });
});
