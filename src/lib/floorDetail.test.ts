import { describe, expect, it } from 'vitest';
import { heightToNormal, heightToRoughness, seamHeight } from './floorMaterials';

/** a grey square with one dark vertical line at x = 4 */
function seam(size: number) {
  const d = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = x === 4 ? 40 : 200;
      d.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  return d;
}

describe('floor detail maps', () => {
  it('flat height gives a flat normal', () => {
    const flat = new Uint8ClampedArray(8 * 8 * 4).fill(128);
    const n = heightToNormal(flat, 8, 2);
    expect([n[0], n[1], n[2]]).toEqual([128, 128, 255]);
  });

  it('a dark seam becomes a groove: normals tilt toward it on both sides', () => {
    const n = heightToNormal(seam(8), 8, 2);
    const nx = (x: number) => n[(2 * 8 + x) * 4] / 255 - 0.5;
    // left of the seam the surface slopes down to the right → normal tilts +x; right of it, −x
    expect(nx(3)).toBeGreaterThan(0.1);
    expect(nx(5)).toBeLessThan(-0.1);
    expect(Math.abs(nx(0))).toBeLessThan(0.01);
  });

  it('wraps at the edges like the repeating texture', () => {
    const n = heightToNormal(seam(8), 8, 2);
    // the seam is not at the edge, so the first and last columns are flat
    expect(Math.abs(n[(2 * 8 + 7) * 4] - 128)).toBeLessThanOrEqual(1);
  });

  it('roughness centres on the finish and is rougher in seams', () => {
    const r = heightToRoughness(seam(8), 8, 0.6);
    const at = (x: number) => r[(2 * 8 + x) * 4 + 1] / 255;
    expect(at(4)).toBeGreaterThan(at(0));
    expect(at(0)).toBeGreaterThan(0.5);
    expect(at(0)).toBeLessThan(0.62);
  });

  it('only features much darker than average become grooves', () => {
    const size = 8;
    const d = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const x = i % size;
      // x = 2: faint grain line (a little darker); x = 5: a seam (much darker)
      const v = x === 2 ? 185 : x === 5 ? 60 : 200;
      d.set([v, v, v, 255], i * 4);
    }
    const h = seamHeight(d, size);
    expect(h[2 * 4]).toBe(255);
    expect(h[5 * 4]).toBeLessThan(200);
    expect(h[0]).toBe(255);
  });
});
