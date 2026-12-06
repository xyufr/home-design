import { describe, expect, it } from 'vitest';
import type { Wall } from '../types/scene';
import { floorMask, maskAt, wallOutward } from './floorMask';

const wall = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.15 });

describe('floorMask', () => {
  it('covers an L-shaped room but not the notch outside it', () => {
    // L: 6 × 4 with the top-right 3 × 2 cut away
    const walls = [
      wall('1', 0, 0, 3, 0), wall('2', 3, 0, 3, 2), wall('3', 3, 2, 6, 2), wall('4', 6, 2, 6, 4),
      wall('5', 6, 4, 0, 4), wall('6', 0, 4, 0, 0),
    ];
    const m = floorMask(walls)!;
    expect(m.fallback).toBe(false);
    expect(maskAt(m, 1, 1)).toBe(true);
    expect(maskAt(m, 5, 3)).toBe(true);
    expect(maskAt(m, 5, 1)).toBe(false); // the notch
    expect(maskAt(m, -1, 1)).toBe(false);
  });

  it('falls back to the bounding box when nothing is enclosed', () => {
    const m = floorMask([wall('1', 0, 0, 4, 0), wall('2', 4, 0, 4, 3)])!;
    expect(m.fallback).toBe(true);
    expect(maskAt(m, 2, 1.5)).toBe(true);
  });

  it('returns null without walls', () => {
    expect(floorMask([])).toBeNull();
  });
});

describe('wallOutward', () => {
  // 6 × 4 room split by a partition at x = 3
  const walls = [
    wall('top', 0, 0, 6, 0), wall('right', 6, 0, 6, 4), wall('bottom', 6, 4, 0, 4), wall('left', 0, 4, 0, 0),
    wall('part', 3, 0, 3, 4),
  ];
  const m = floorMask(walls)!;
  it('points outdoors for outline walls', () => {
    expect(wallOutward(m, walls[0])).toEqual({ x: expect.closeTo(0), y: -1 });
    expect(wallOutward(m, walls[1])).toEqual({ x: 1, y: expect.closeTo(0) });
    expect(wallOutward(m, walls[2])).toEqual({ x: expect.closeTo(0), y: 1 });
  });
  it('is null for interior partitions', () => {
    expect(wallOutward(m, walls[4])).toBeNull();
  });
});
