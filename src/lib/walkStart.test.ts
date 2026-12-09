import { describe, expect, it } from 'vitest';
import { isEnclosed, walkEntryOf, walkStart, WALK_ENTRY_CENTRE } from './walkStart';
import { createEmptyScene } from '../store/sceneStore';

describe('walk start', () => {
  // 5 × 4 m room, door on the bottom wall (y = 4) at x = 4
  const s = createEmptyScene('room');
  const P = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }];
  s.walls = P.map((a, i) => ({ id: `w${i}`, a, b: P[(i + 1) % 4], thickness: 0.15 }));
  s.openings = [
    { id: 'o1', wallId: 'w0', type: 'window', offset: 2.5, width: 1.6, height: 1.3, sill: 0.9 },
    { id: 'o2', wallId: 'w2', type: 'door', offset: 1.0, width: 0.9, height: 2.1, sill: 0, swing: 1 },
  ];

  it('detects points inside the room', () => {
    expect(isEnclosed({ x: 2.5, y: 2 }, s.walls)).toBe(true);
    expect(isEnclosed({ x: 2.5, y: 5 }, s.walls)).toBe(false);
  });

  it('starts just inside the door, looking into the room', () => {
    const { position, facing } = walkStart(s.walls, s.openings, [], 2.5, 0.25);
    expect(position.x).toBeCloseTo(4);
    expect(position.y).toBeCloseTo(4 - 0.075 - 0.6);
    expect(facing.y).toBeCloseTo(-1);
  });

  it('picks the inside even when the wall runs the other way', () => {
    const walls = s.walls.map((w) => (w.id === 'w2' ? { ...w, a: w.b, b: w.a } : w));
    const openings = s.openings.map((o) => (o.id === 'o2' ? { ...o, offset: 4 } : o)); // same spot, measured from the other end
    const { position, facing } = walkStart(walls, openings, [], 2.5, 0.25);
    expect(position.x).toBeCloseTo(4);
    expect(position.y).toBeLessThan(4);
    expect(facing.y).toBeCloseTo(-1);
  });

  it('is pushed clear of furniture placed in the doorway', () => {
    const chair = { id: 'c', catalogId: 'c', name: 'c', type: '', source: 'placeholder' as const, dims: { width: 0.5, depth: 0.5, height: 0.9 }, position: { x: 4, y: 3.3 }, rotation: 0, elevation: 0 };
    const { position } = walkStart(s.walls, s.openings, [chair], 2.5, 0.25);
    const dx = Math.max(0, Math.abs(position.x - 4) - 0.25);
    const dy = Math.max(0, Math.abs(position.y - 3.3) - 0.25);
    expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(0.249);
  });

  it('starts at the room centre unless a door or "auto" is saved', () => {
    expect(walkEntryOf(undefined)).toBe(WALK_ENTRY_CENTRE);
    expect(walkEntryOf('auto')).toBeUndefined();
    expect(walkEntryOf('d1')).toBe('d1');
  });

  it('falls back to the centre without a door', () => {
    const { position } = walkStart(s.walls, [], [], 2.5, 0.25);
    expect(position).toEqual({ x: 2.5, y: 2 });
  });

  it('uses the chosen door, the centre, or falls back when the choice is stale', () => {
    // second door on the left wall (w3: (0,4) → (0,0)), 1.5 m from its start
    const openings = [...s.openings, { id: 'd2', wallId: 'w3', type: 'door' as const, offset: 1.5, width: 0.8, height: 2.1, sill: 0 }];
    const viaD2 = walkStart(s.walls, openings, [], 2.5, 0.25, 'd2');
    expect(viaD2.position.x).toBeCloseTo(0.075 + 0.6);
    expect(viaD2.position.y).toBeCloseTo(2.5);
    expect(viaD2.facing.x).toBeCloseTo(1);
    expect(viaD2.doorId).toBe('d2');
    expect(walkStart(s.walls, openings, [], 2.5, 0.25, WALK_ENTRY_CENTRE).doorId).toBeUndefined();
    expect(walkStart(s.walls, openings, [], 2.5, 0.25, WALK_ENTRY_CENTRE).position).toEqual({ x: 2.5, y: 2 });
    expect(walkStart(s.walls, openings, [], 2.5, 0.25, 'deleted').position.x).toBeCloseTo(4);
  });

  it('turns down the passage when the door opens onto a wall close ahead', () => {
    // door into a 1 m deep, 6 m long corridor running east
    const w = (id: string, ax: number, ay: number, bx: number, by: number) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.1 });
    const walls = [w('s', 0, 1, 6, 1), w('n', 0, 0, 6, 0), w('a', 0, 0, 0, 1), w('b', 6, 0, 6, 1)];
    const door = { id: 'd', wallId: 's', type: 'door' as const, offset: 0.5, width: 0.6, height: 2.1, sill: 0 };
    const { facing } = walkStart(walls, [door], [], 2.5, 0.2);
    expect(facing.x).toBeCloseTo(1);
    expect(facing.y).toBeCloseTo(0);
  });
});
