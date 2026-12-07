import { describe, expect, it } from 'vitest';
import { whiteBalanceGain } from './color';
import { ceilingTriangles, overFloor } from './ceiling';
import type { FloorMask } from '../lib/floorMask';

describe('white balance', () => {
  it('6500 K is neutral', () => {
    for (const g of whiteBalanceGain(6500)) expect(g).toBeCloseTo(1, 5);
  });
  it('a warm setting cools the image and a cool one warms it', () => {
    const warmLamp = whiteBalanceGain(3200);
    expect(warmLamp[2]).toBeGreaterThan(warmLamp[0]);
    const shade = whiteBalanceGain(9000);
    expect(shade[0]).toBeGreaterThan(shade[2]);
  });
  it('keeps luminance', () => {
    const g = whiteBalanceGain(4000, 0.3);
    expect(0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2]).toBeCloseTo(1, 5);
  });
});

describe('ceiling', () => {
  // 4 × 3 cells of 0.5 m; an L shape: row 0 full, rows 1–2 only the first two cells
  const mask = { x: 1, y: 2, res: 0.5, cols: 4, rows: 3, inside: new Uint8Array([1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0]) } as unknown as FloorMask;
  it('one quad per run, at the given height, facing down', () => {
    const { position, normal } = ceilingTriangles(mask, 2.6);
    expect(position.length).toBe(3 * 18);
    for (let i = 1; i < position.length; i += 3) expect(position[i]).toBeCloseTo(2.6, 5);
    expect(Array.from(normal.slice(0, 3))).toEqual([0, -1, 0]);
    // the first run spans the whole first row: x 1 → 3, z 2 → 2.5
    Array.from(position.slice(0, 9)).forEach((v, i) => expect(v).toBeCloseTo([1, 2.6, 2, 3, 2.6, 2, 3, 2.6, 2.5][i], 5));
    // the triangle's winding gives a downward face
    const [ax, , az, bx, , bz, cx, , cz] = position;
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    expect(ny).toBeLessThan(0);
  });
  it('knows which points are over the floor', () => {
    expect(overFloor(mask, 1.2, 2.2)).toBe(true);
    expect(overFloor(mask, 2.8, 3.2)).toBe(false);
    expect(overFloor(mask, 0, 0)).toBe(false);
  });
});
