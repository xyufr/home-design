import { describe, expect, it } from 'vitest';
import { buildNewProject, gridColumns } from './newProject';
import { sceneRooms } from './rooms';

describe('buildNewProject', () => {
  it('one room: four walls, a door and a window', () => {
    const s = buildNewProject({ name: 'A', rooms: 1, width: 4, depth: 3 });
    expect(s.walls).toHaveLength(4);
    expect(s.openings.filter((o) => o.type === 'door')).toHaveLength(1);
    expect(s.openings.filter((o) => o.type === 'window')).toHaveLength(1);
    expect(sceneRooms(s)?.rooms.length).toBe(1);
  });

  it.each([2, 3, 4, 5, 6, 7])('%i rooms are detected as separate rooms, with doors between them', (n) => {
    const s = buildNewProject({ name: 'B', rooms: n, width: 3.3, depth: 2.9 });
    expect(sceneRooms(s)?.rooms.length).toBe(n);
    expect(s.rooms).toHaveLength(n);
    expect(s.openings.filter((o) => o.type === 'window')).toHaveLength(n);
    for (const o of s.openings) {
      const w = s.walls.find((x) => x.id === o.wallId)!;
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      expect(o.offset - o.width / 2).toBeGreaterThanOrEqual(0);
      expect(o.offset + o.width / 2).toBeLessThanOrEqual(len + 1e-9);
    }
  });

  it('lays out a row up to three, then rows of up to three', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 9].map(gridColumns)).toEqual([1, 2, 3, 2, 3, 3, 3, 3]);
  });
});
