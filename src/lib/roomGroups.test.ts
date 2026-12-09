import { describe, expect, it } from 'vitest';
import { furnitureByRoom } from './roomGroups';
import type { Wall } from '../types/scene';

const w = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({
  id,
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
  thickness: 0.1,
});

// Three enclosed rooms of different areas (left 4x4, middle 3x4, right 2x4)
const walls: Wall[] = [
  w('n', 0, 0, 9, 0),
  w('e', 9, 0, 9, 4),
  w('s', 9, 4, 0, 4),
  w('w', 0, 4, 0, 0),
  w('m1', 4, 0, 4, 4),
  w('m2', 7, 0, 7, 4),
];

describe('furnitureByRoom', () => {
  it('sorts rooms alphabetically (with natural numeric ordering) and keeps outside last', () => {
    const groups = furnitureByRoom({
      walls,
      rooms: [
        { id: 'r1', anchor: { x: 2, y: 2 }, name: 'V2: 客厅' },
        { id: 'r2', anchor: { x: 5.5, y: 2 }, name: 'V0: 客厅' },
        { id: 'r3', anchor: { x: 8, y: 2 }, name: 'V1: 客厅' },
      ],
      furniture: [
        {
          id: 'out1',
          catalogId: 'c',
          name: 'Chair',
          type: 'Chair',
          dims: { width: 0.5, depth: 0.5, height: 0.8 },
          position: { x: 15, y: 2 },
          rotation: 0,
          elevation: 0,
          source: 'placeholder',
        },
      ],
    });

    expect(groups.map((g) => g.label)).toEqual(['V0: 客厅', 'V1: 客厅', 'V2: 客厅', 'Outside rooms']);
  });

  it('puts rooms with a dragged-in order first, in that order, then the rest by name', () => {
    const groups = furnitureByRoom({
      walls,
      rooms: [
        { id: 'r1', anchor: { x: 2, y: 2 }, name: 'A', order: 1 },
        { id: 'r2', anchor: { x: 5.5, y: 2 }, name: 'B' },
        { id: 'r3', anchor: { x: 8, y: 2 }, name: 'C', order: 0 },
      ],
      furniture: [],
    });
    expect(groups.map((g) => g.label)).toEqual(['C', 'A', 'B']);
  });
});
