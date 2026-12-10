import { describe, expect, it } from 'vitest';
import { furnitureBlockers, resolveWalkPosition, walkBlockers } from './walkCollision';
import type { FurnitureItem, Opening, Wall } from '../types/scene';

const sofa = (over: Partial<FurnitureItem> = {}): FurnitureItem => ({
  id: 's', catalogId: 's', name: 's', type: '', source: 'placeholder',
  dims: { width: 2, depth: 0.9, height: 0.8 }, position: { x: 0, y: 0 }, rotation: 0, elevation: 0, ...over,
});

const wall: Wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.2 };
const door: Opening = { id: 'd', wallId: 'w', type: 'door', offset: 2, width: 0.9, height: 2.1, sill: 0 };
const win: Opening = { id: 'n', wallId: 'w', type: 'window', offset: 2, width: 1.2, height: 1.2, sill: 0.9 };
const R = 0.25;

describe('walk collision', () => {
  it('keeps the walker a radius away from the wall face', () => {
    const b = walkBlockers([wall], [], 2.5);
    const p = resolveWalkPosition({ x: 1, y: 0.2 }, R, b);
    expect(p.x).toBeCloseTo(1);
    expect(p.y).toBeCloseTo(0.1 + R);
  });
  it('slides along the wall (tangential motion kept)', () => {
    const b = walkBlockers([wall], [], 2.5);
    const p = resolveWalkPosition({ x: 3, y: -0.3 }, R, b);
    expect(p.x).toBeCloseTo(3);
    expect(p.y).toBeCloseTo(-0.35);
  });
  it('lets the walker through a door but not a window', () => {
    const throughDoor = resolveWalkPosition({ x: 2, y: 0 }, R, walkBlockers([wall], [door], 2.5));
    expect(throughDoor).toEqual({ x: 2, y: 0 });
    const atWindow = resolveWalkPosition({ x: 2, y: 0.05 }, R, walkBlockers([wall], [win], 2.5));
    expect(atWindow.y).toBeCloseTo(0.35);
  });
  it('a closed door blocks like the wall', () => {
    const atClosedDoor = resolveWalkPosition({ x: 2, y: 0.05 }, R, walkBlockers([wall], [{ ...door, closed: true }], 2.5));
    expect(atClosedDoor.y).toBeCloseTo(0.35);
  });
  it('blocks at the wall end (corner)', () => {
    const p = resolveWalkPosition({ x: 4.2, y: 0 }, R, walkBlockers([wall], [], 2.5));
    expect(p.x).toBeCloseTo(4.1 + R);
  });

  it('blocks furniture footprints, respecting rotation', () => {
    const p = resolveWalkPosition({ x: 0, y: 0.5 }, R, furnitureBlockers([sofa()]));
    expect(p.y).toBeCloseTo(0.45 + R);
    // rotated 90°: depth now runs along x, so the walker is pushed to 0.45 + R
    const q = resolveWalkPosition({ x: 0.6, y: 0 }, R, furnitureBlockers([sofa({ rotation: Math.PI / 2 })]));
    expect(q.x).toBeCloseTo(0.7);
    const atEnd = resolveWalkPosition({ x: 0, y: 1.2 }, R, furnitureBlockers([sofa({ rotation: Math.PI / 2 })]));
    expect(atEnd.y).toBeCloseTo(1.25);
  });
  it('ignores rugs and items mounted above head height', () => {
    const rug = sofa({ dims: { width: 2, depth: 2, height: 0.01 } });
    const shelf = sofa({ elevation: 1.9 });
    expect(furnitureBlockers([rug, shelf])).toHaveLength(0);
  });
});
