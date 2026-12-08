import { describe, expect, it } from 'vitest';
import { pruneClutter } from './wallCleanup';
import type { Opening, Wall } from '../types/scene';

const W = (id: string, ax: number, ay: number, bx: number, by: number, thickness = 0.1): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness });
const room = [W('n', 0, 0, 5, 0), W('e', 5, 0, 5, 4), W('s', 5, 4, 0, 4), W('w', 0, 4, 0, 0), W('mid', 2.5, 0, 2.5, 4)];
const door: Opening = { id: 'd', wallId: 'mid', type: 'door', offset: 1, width: 0.9, height: 2.1, sill: 0 };

describe('pruneClutter', () => {
  it('keeps the building and its openings', () => {
    const r = pruneClutter(room, [door]);
    expect(r.walls.map((w) => w.id).sort()).toEqual(['e', 'mid', 'n', 's', 'w']);
    expect(r.openings).toEqual([door]);
    expect(r.removed).toBe(0);
  });

  it('drops loose pieces, furniture outlines and stubs, with their openings', () => {
    const clutter = [
      W('table1', 1, 1, 2, 1), W('table2', 2, 1, 2, 2), W('table3', 2, 2, 1, 2), W('table4', 1, 2, 1, 1), // an outline floating in a room
      W('debris', -3, 1, -2, 1), // outside the building
      W('stub', 3, 0, 3, 0.4), // sticks out of a wall
      W('stub2', 3, 0.4, 3.3, 0.4), // …and continues it
      W('tiny', 4, 4, 4.1, 4),
    ];
    const r = pruneClutter([...room, ...clutter], [door, { ...door, id: 'x', wallId: 'debris' }]);
    expect(r.walls.map((w) => w.id).sort()).toEqual(['e', 'mid', 'n', 's', 'w']);
    expect(r.openings.map((o) => o.id)).toEqual(['d']);
    expect(r.removed).toBe(clutter.length);
  });

  it('keeps a long wall with a free end (a wall stopping in a room)', () => {
    const r = pruneClutter([...room, W('fin', 3.5, 0, 3.5, 2)], []);
    expect(r.walls.some((w) => w.id === 'fin')).toBe(true);
  });
});
