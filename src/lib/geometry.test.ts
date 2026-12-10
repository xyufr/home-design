import { describe, expect, it } from 'vitest';
import { wallEndExtensions, wallJoint, wallEndAtJointAngle, snapWallPoint, findCollisions, computeAllCollisions, updateFurnitureCollisions, furnitureCorners, polygonsOverlap, pushOutOfWalls, snapEdgesToWalls, snapToWall } from './geometry';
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
  it('lets a tap stand on a worktop sink but not on a cooktop', () => {
    const on = (id: string, height: number, elevation: number): FurnitureItem => ({ ...item(0, 0, 0, id), dims: { width: 0.6, depth: 0.45, height }, elevation });
    const sink = on('sink', 0.03, 0.9);
    const tap = on('tap', 0.4, 0.9);
    const hob = on('hob', 0.05, 0.9);
    expect(findCollisions(tap, [sink], [])).toEqual([]);
    expect(findCollisions(tap, [hob], [])).toEqual(['hob']);
    expect(findCollisions(on('sink2', 0.03, 0.9), [sink], [])).toEqual(['sink']);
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

describe('wall joints', () => {
  const top: Wall = { id: 'top', a: { x: 0, y: 0 }, b: { x: 9, y: 0 }, thickness: 0.2 };
  const bottom: Wall = { id: 'bot', a: { x: 0, y: 2.3 }, b: { x: 9, y: 2.3 }, thickness: 0.2 };
  const opts = { endpointRadius: 0.1, grid: null, angle: true };

  it('measures a T joint against the wall it leans on', () => {
    const cross: Wall = { id: 'x', a: { x: 4, y: 0 }, b: { x: 4.2, y: 2.3 }, thickness: 0.15 };
    const j = wallJoint(cross, [top, bottom, cross])!;
    expect(j.end).toBe('a');
    expect(Math.abs((j.angle * 180) / Math.PI)).toBeCloseTo(85.03, 1);
  });

  it('snaps a dragged end square to the wall at its other end, off the plan axes too', () => {
    // nearly vertical: snaps to exactly 90° from the top wall
    const q = snapWallPoint({ x: 4.15, y: 2.3 }, [top, bottom], { x: 4, y: 0 }, { ...opts, excludeId: 'x' });
    expect(q.x).toBeCloseTo(4);
    expect(q.y).toBeCloseTo(Math.hypot(0.15, 2.3));
    // a wall at 30° gets a perpendicular at 120°
    const tilted: Wall = { id: 't', a: { x: 0, y: 0 }, b: { x: Math.cos(Math.PI / 6) * 3, y: Math.sin(Math.PI / 6) * 3 }, thickness: 0.2 };
    const r = snapWallPoint({ x: -1.05, y: 1.8 }, [tilted], { x: 0, y: 0 }, opts);
    expect((Math.atan2(r.y, r.x) * 180) / Math.PI).toBeCloseTo(120, 5);
  });

  it('leaves the angle free with snapping off, and skips the dragged corner as a target', () => {
    const p = { x: 4.15, y: 2.3 };
    expect(snapWallPoint(p, [top], { x: 4, y: 0 }, { ...opts, angle: false })).toEqual(p);
    const corner: Wall = { id: 'c', a: { x: 9, y: 0 }, b: { x: 9, y: 2.3 }, thickness: 0.2 };
    const q = snapWallPoint({ x: 9.02, y: 0.03 }, [top, corner], null, { ...opts, excludeId: 'c', skipPoint: { x: 9, y: 0 } });
    expect(q).toEqual({ x: 9.02, y: 0.03 });
  });

  it('turns a wall to a typed angle about its joint, keeping length and side', () => {
    const cross: Wall = { id: 'x', a: { x: 4, y: 0 }, b: { x: 4.2, y: 2.3 }, thickness: 0.15 };
    const j = wallJoint(cross, [top, cross])!;
    const b = wallEndAtJointAngle(cross, j, 90);
    expect(b.x).toBeCloseTo(4);
    expect(b.y).toBeCloseTo(Math.hypot(0.2, 2.3));
    const b60 = wallEndAtJointAngle(cross, j, 60);
    expect(wallJoint({ ...cross, b: b60 }, [top, cross])!.angle * (180 / Math.PI)).toBeCloseTo((j.angle < 0 ? -1 : 1) * 60);
  });

  it('finds no joint for a free-standing wall', () => {
    expect(wallJoint({ id: 'f', a: { x: 20, y: 20 }, b: { x: 21, y: 20 }, thickness: 0.1 }, [top])).toBeNull();
  });
});

describe('updateFurnitureCollisions', () => {
  const sortMap = (m: Record<string, string[]>) =>
    Object.fromEntries(
      Object.entries(m)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, [...v].sort()]),
    );

  it('matches computeAllCollisions across enter/leave/wall/elevation transitions and preserves ref when unchanged', () => {
    const walls: Wall[] = [{ id: 'w1', a: { x: 0, y: 0 }, b: { x: 6, y: 0 }, thickness: 0.2 }];
    let list: FurnitureItem[] = [
      item(1, 2, 0, 'a'),
      item(3, 2, 0, 'b'),
      item(3.5, 2, 0, 'c'), // overlaps b initially
    ];
    let col = computeAllCollisions(list, walls);
    expect(sortMap(col)).toEqual({ b: ['c'], c: ['b'] });

    // Move a without changing collisions -> returns exact same reference
    const aStillClear = { ...list[0], position: { x: 1.2, y: 2 } };
    list = [aStillClear, list[1], list[2]];
    const colUnchanged = updateFurnitureCollisions(col, aStillClear, list, walls);
    expect(colUnchanged).toBe(col);

    // Move a into b and wall simultaneously
    const aOverlapB = { ...list[0], position: { x: 2.6, y: 2 } };
    list = [aOverlapB, list[1], list[2]];
    col = updateFurnitureCollisions(col, aOverlapB, list, walls);
    expect(sortMap(col)).toEqual(sortMap(computeAllCollisions(list, walls)));

    // Move a into wall only (leaving b)
    const aWall = { ...list[0], position: { x: 1, y: 0.15 } };
    list = [aWall, list[1], list[2]];
    col = updateFurnitureCollisions(col, aWall, list, walls);
    expect(sortMap(col)).toEqual(sortMap(computeAllCollisions(list, walls)));

    // Raise b above c so they stop colliding vertically
    const bHigh = { ...list[1], elevation: 1.5 };
    list = [list[0], bHigh, list[2]];
    col = updateFurnitureCollisions(col, bHigh, list, walls);
    expect(sortMap(col)).toEqual(sortMap(computeAllCollisions(list, walls)));
  });
});
