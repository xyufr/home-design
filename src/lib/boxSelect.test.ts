import { describe, expect, it } from 'vitest';
import { itemsInBox } from './boxSelect';
import type { FurnitureItem, Opening, Wall } from '../types/scene';

const item = (id: string, x: number, y: number, rotation = 0): FurnitureItem => ({
  id,
  catalogId: 't',
  name: id,
  type: 'Box',
  dims: { width: 2, depth: 0.5, height: 1 },
  position: { x, y },
  rotation,
  elevation: 0,
  source: 'custom',
});
const wall: Wall = { id: 'w', a: { x: 0, y: 10 }, b: { x: 10, y: 10 }, thickness: 0.1 };
const door: Opening = { id: 'd', wallId: 'w', type: 'door', offset: 5, width: 0.9, height: 2.1, sill: 0 };

describe('box select', () => {
  const scene = { furniture: [item('a', 1, 1), item('b', 5, 1), item('c', 1, 5, Math.PI / 2)], openings: [door], walls: [wall] };

  it('picks what the box touches, not only what it fully holds', () => {
    // reaches x = 4.2: catches the edge of b (which spans x 4..6), not c below
    expect(itemsInBox(scene, { x: 0, y: 0 }, { x: 4.2, y: 2 }).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('works whichever way the box is dragged', () => {
    expect(itemsInBox(scene, { x: 4.2, y: 2 }, { x: 0, y: 0 }).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('allows for rotation', () => {
    // c is 2 m long turned upright: it spans y 4..6 at x 0.75..1.25
    expect(itemsInBox(scene, { x: 0.5, y: 3.9 }, { x: 0.8, y: 4.1 }).map((p) => p.id)).toEqual(['c']);
    expect(itemsInBox(scene, { x: 1.4, y: 3.9 }, { x: 2.5, y: 4.1 })).toEqual([]);
  });

  it('includes doors and windows, and the walls the box crosses', () => {
    expect(itemsInBox(scene, { x: 4.8, y: 9.8 }, { x: 5.2, y: 10.2 })).toEqual([
      { kind: 'opening', id: 'd' },
      { kind: 'wall', id: 'w' },
    ]);
  });

  it('catches a diagonal wall only where the box really crosses it', () => {
    const diag: Wall = { id: 'g', a: { x: 20, y: 0 }, b: { x: 30, y: 10 }, thickness: 0.1 };
    const s = { furniture: [], openings: [], walls: [diag] };
    expect(itemsInBox(s, { x: 24, y: 4.5 }, { x: 25, y: 5.5 })).toEqual([{ kind: 'wall', id: 'g' }]);
    // inside the wall's bounding box but off the line
    expect(itemsInBox(s, { x: 21, y: 7 }, { x: 22, y: 8 })).toEqual([]);
  });
});
