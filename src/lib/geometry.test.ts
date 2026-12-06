import { describe, expect, it } from 'vitest';
import { findCollisions, furnitureCorners, polygonsOverlap, snapToWall } from './geometry';
import { wallSegments } from '../components/wallSegments';
import type { FurnitureItem, Wall } from '../types/scene';

const item = (x: number, y: number, rotation = 0, id = 'f'): FurnitureItem => ({
  id, catalogId: id, name: id, type: '', dims: { width: 1, depth: 0.5, height: 1 },
  position: { x, y }, rotation, elevation: 0, source: 'placeholder',
});
const wall: Wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.2 };

describe('geometry', () => {
  it('computes rotated corners', () => {
    const c = furnitureCorners(item(0, 0, Math.PI / 2));
    expect(c[0].x).toBeCloseTo(0.25);
    expect(c[0].y).toBeCloseTo(-0.5);
  });
  it('detects overlap but not touching', () => {
    expect(polygonsOverlap(furnitureCorners(item(0, 0)), furnitureCorners(item(0.9, 0)))).toBe(true);
    expect(polygonsOverlap(furnitureCorners(item(0, 0)), furnitureCorners(item(1, 0)))).toBe(false);
  });
  it('finds wall collisions', () => {
    expect(findCollisions(item(2, 0.2), [], [wall])).toEqual(['w']);
    expect(findCollisions(item(2, 0.36), [], [wall])).toEqual([]);
  });
  it('snaps the back of an item against a wall, facing the room', () => {
    const s = snapToWall(item(2, 0.45), [wall])!;
    expect(s.position.y).toBeCloseTo(0.1 + 0.25);
    expect(s.rotation).toBeCloseTo(0); // front (+y) points away from the wall
    const below = snapToWall(item(2, -0.45), [wall])!;
    expect(below.position.y).toBeCloseTo(-0.35);
    expect(Math.abs(below.rotation)).toBeCloseTo(Math.PI);
  });
  it('splits walls around openings', () => {
    const segs = wallSegments(wall, [{ id: 'o', wallId: 'w', type: 'window', offset: 2, width: 1, height: 1, sill: 1 }], 2.5);
    expect(segs).toHaveLength(4);
    expect(segs[0]).toMatchObject({ from: -0.1, to: 1.5 });
  });
});
