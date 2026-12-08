import { describe, expect, it } from 'vitest';
import { wallEndExtensions, findCollisions, furnitureCorners, polygonsOverlap, pushOutOfWalls, snapEdgesToWalls, snapToWall } from './geometry';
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
  it('snaps the nearest side of an item flush to a wall, keeping its orientation', () => {
    // rotated 90°: the 1 m wide side faces the wall, so its half-extent across the wall is 0.5
    const s = snapEdgesToWalls(item(2, 0.68, Math.PI / 2), [wall])!;
    expect(s.position.y).toBeCloseTo(0.1 + 0.5);
    expect(s.position.x).toBeCloseTo(2);
    expect(s.rotation).toBeCloseTo(Math.PI / 2);
    // slightly off-square items are squared up
    const tilted = snapEdgesToWalls(item(2, 0.4, 0.05), [wall])!;
    expect(tilted.rotation).toBeCloseTo(0);
    expect(tilted.position.y).toBeCloseTo(0.35);
    // too far, or past the wall's end: no snap
    expect(snapEdgesToWalls(item(2, 0.8), [wall])).toBeNull();
    expect(snapEdgesToWalls(item(5, 0.4), [wall])).toBeNull();
  });
  it('snaps into a corner against two walls', () => {
    const side: Wall = { id: 's', a: { x: 0, y: 0 }, b: { x: 0, y: 4 }, thickness: 0.2 };
    const s = snapEdgesToWalls(item(0.7, 0.4), [wall, side])!;
    expect(s.position.x).toBeCloseTo(0.6);
    expect(s.position.y).toBeCloseTo(0.35);
    expect(s.wallIds.sort()).toEqual(['s', 'w']);
  });
  it('pushes an item out of a wall it cuts into', () => {
    // wall face at y = 0.1; item 0.5 deep centred at y = 0.2 cuts in by 0.15
    const p = pushOutOfWalls(item(2, 0.2), [wall])!;
    expect(p.y).toBeCloseTo(0.35, 2);
    expect(p.x).toBeCloseTo(2);
    // coming from inside the room, even a deep overlap goes back inside
    const back = pushOutOfWalls(item(2, -0.05), [wall], { x: 2, y: 1 })!;
    expect(back.y).toBeCloseTo(0.35, 2);
    expect(pushOutOfWalls(item(2, 1), [wall])).toEqual({ x: 2, y: 1 });
  });
  it('gives up when an item cannot fit between two walls', () => {
    const other: Wall = { id: 'o', a: { x: 0, y: 0.4 }, b: { x: 4, y: 0.4 }, thickness: 0.2 };
    // 0.1 m gap between the faces, item 0.5 deep
    expect(pushOutOfWalls(item(2, 0.2), [wall, other])).toBeNull();
  });
  it('splits walls around openings', () => {
    const segs = wallSegments(wall, [{ id: 'o', wallId: 'w', type: 'window', offset: 2, width: 1, height: 1, sill: 1 }], 2.5);
    expect(segs).toHaveLength(4);
    expect(segs[0]).toMatchObject({ from: -0.1, to: 1.5 });
  });
});

describe('wallEndExtensions', () => {
  const W = (id: string, ax: number, ay: number, bx: number, by: number, thickness = 0.2) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness });
  it('runs joined ends on by half the other wall, leaves free ends', () => {
    const ext = wallEndExtensions([W('h', 0, 0, 4, 0), W('v', 0, 0, 0, 3, 0.1), W('t', 2, 0, 2, 2)]);
    expect(ext.get('h')).toEqual({ a: 0.05, b: 0 });
    expect(ext.get('v')).toEqual({ a: 0.1, b: 0 });
    // a T: the stem meets the body of h
    expect(ext.get('t')).toEqual({ a: 0.1, b: 0 });
  });
});
