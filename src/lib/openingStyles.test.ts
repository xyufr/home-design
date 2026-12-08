import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../types/scene';
import { freeOffset, nearestWallHit, openingFromStyle, openingStyle, restyle, wallOpenings } from './openingStyles';

const wall: Wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.15 };
const short: Wall = { id: 's', a: { x: 0, y: 2 }, b: { x: 1, y: 2 }, thickness: 0.15 };

describe('openingStyles', () => {
  it('places a style on a wall, kept inside the wall', () => {
    const o = openingFromStyle('french', wall, 0.1)!;
    expect(o).toMatchObject({ wallId: 'w', type: 'door', style: 'french', width: 1.4, sill: 0, swing: 1 });
    expect(o.offset).toBeCloseTo(0.7); // pushed in so the whole door fits
    const win = openingFromStyle('sash', wall, 2)!;
    expect(win).toMatchObject({ type: 'window', sill: 0.9, offset: 2 });
    expect(win.swing).toBeUndefined();
  });

  it('shrinks an opening wider than its wall', () => {
    expect(openingFromStyle('sliding', short, 0.5)!.width).toBeCloseTo(1);
  });

  it('falls back to the default style for old / mismatched data', () => {
    expect(openingStyle({ type: 'door' })).toBe('single');
    expect(openingStyle({ type: 'window' })).toBe('casement2');
    expect(openingStyle({ type: 'window', style: 'french' })).toBe('casement2');
  });

  it('restyles keeping tuned sizes within the same kind', () => {
    const o: Opening = { id: 'o', wallId: 'w', type: 'door', style: 'single', offset: 2, width: 0.8, height: 2.0, sill: 0, swing: -1 };
    expect(restyle(o, 'glazed')).toMatchObject({ style: 'glazed', width: 0.8, height: 2.0, swing: -1 });
    expect(restyle(o, 'double')).toMatchObject({ style: 'double', width: 1.4 });
    expect(restyle(o, 'sash')).toMatchObject({ type: 'window', style: 'sash', sill: 0.9, height: 1.3, swing: undefined });
  });

  it('finds the nearest wall and the distance along it', () => {
    const hit = nearestWallHit({ x: 3, y: 0.3 }, [wall, short], 0.5)!;
    expect(hit.wall.id).toBe('w');
    expect(hit.along).toBeCloseTo(3);
    expect(nearestWallHit({ x: 3, y: 1 }, [wall, short], 0.5)).toBeNull();
  });
});

describe('freeOffset', () => {
  const others = [{ offset: 2, width: 1 }]; // occupies 1.5..2.5 (+5 cm clearance)
  it('keeps a free spot as is', () => {
    expect(freeOffset(0.8, 0.6, wall, others)).toBeCloseTo(0.6);
  });
  it('slides off an occupied stretch to the nearest side', () => {
    expect(freeOffset(0.8, 2.1, wall, others)).toBeCloseTo(2.55 + 0.4);
    expect(freeOffset(0.8, 1.9, wall, others)).toBeCloseTo(1.45 - 0.4);
  });
  it('gives up when no stretch is wide enough', () => {
    expect(freeOffset(1.6, 2, wall, others)).toBeNull();
  });
  it('narrows a new opening into a gap too small for its own width', () => {
    // free: 0..1.45 and 2.55..4; a 1.8 m sliding door aimed at 1.2 shrinks into the first gap
    const o = openingFromStyle('sliding', wall, 1.2, others)!;
    expect(o.width).toBeCloseTo(1.45);
    expect(o.offset).toBeCloseTo(0.725);
  });
  it('fits a door between two T-joints closer than a door width', () => {
    // a long wall with partitions meeting it 1.1 m apart: 0.9 m door gets the ~0.85 m between them
    const long: Wall = { id: 'L', a: { x: 0, y: 0 }, b: { x: 0, y: 6 }, thickness: 0.15 };
    const p1: Wall = { id: 'p1', a: { x: 0, y: 2 }, b: { x: 3, y: 2 }, thickness: 0.15 };
    const p2: Wall = { id: 'p2', a: { x: 0, y: 3.1 }, b: { x: 2, y: 3.1 }, thickness: 0.15 };
    const busy = wallOpenings({ walls: [long, p1, p2], openings: [] }, 'L');
    const d = openingFromStyle('single', long, 2.5, busy)!;
    expect(d.width).toBeCloseTo(3.1 - 2 - 0.15 - 0.1);
    expect(d.offset).toBeCloseTo(2.55);
  });
  it('still gives up below the narrowest useful opening', () => {
    const tight = [{ offset: 1, width: 1.6 }, { offset: 3, width: 1.6 }]; // leaves 1.85..2.15 free (0.3 m)
    expect(openingFromStyle('single', wall, 2, tight)).toBeNull();
    expect(openingFromStyle('sash', wall, 2, tight)!.width).toBeCloseTo(0.3);
  });
});

describe('wallOpenings', () => {
  it('counts T-joints of other walls as occupied', () => {
    const partition: Wall = { id: 'p', a: { x: 2, y: 0 }, b: { x: 2, y: 3 }, thickness: 0.1 };
    const corner: Wall = { id: 'c', a: { x: 0, y: 0 }, b: { x: 0, y: 3 }, thickness: 0.15 };
    const busy = wallOpenings({ walls: [wall, partition, corner], openings: [] }, 'w');
    expect(busy).toEqual([{ offset: 2, width: 0.1 }]);
    // a 1.4 m door aimed at the joint slides clear of it
    const c = freeOffset(1.4, 2.2, wall, busy)!;
    expect(c - 0.7).toBeCloseTo(2.1); // partition face 2.05 + 5 cm clearance
  });
});
