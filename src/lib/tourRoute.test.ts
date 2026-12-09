import { describe, expect, it } from 'vitest';
import { doorLeafBlockers, pickSight, planTour, pointAt, tourSights } from './tourRoute';
import { demoScene } from './demoScene';
import type { Opening, Wall } from '../types/scene';
import { walkBlockers } from './walkCollision';

const w = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.1 });

/** two 4 × 4 m rooms side by side, a door between them and one in from outside */
function twoRooms() {
  const walls = [w('n', 0, 0, 8, 0), w('e', 8, 0, 8, 4), w('s', 8, 4, 0, 4), w('wst', 0, 4, 0, 0), w('mid', 4, 0, 4, 4)];
  const openings: Opening[] = [
    { id: 'front', wallId: 's', type: 'door', offset: 6, width: 0.9, height: 2.1, sill: 0 }, // x = 2, left room
    { id: 'inner', wallId: 'mid', type: 'door', offset: 2, width: 0.9, height: 2.1, sill: 0 },
  ];
  const s = demoScene();
  return { ...s, walls, openings, furniture: [], rooms: [], settings: { ...s.settings, walkEntry: 'front' } };
}

describe('tour route', () => {
  it('visits every room, entering through the chosen door', () => {
    const plan = planTour(twoRooms())!;
    expect(plan.stops).toHaveLength(2);
    // starts by the front door (x = 2), first stop is the room it opens into
    expect(plan.points[0].x).toBeCloseTo(2, 0);
    expect(plan.stops[0].point.x).toBeLessThan(4);
    expect(plan.stops[1].point.x).toBeGreaterThan(4);
    expect(plan.stops[1].s).toBeGreaterThan(plan.stops[0].s);
    expect(plan.length).toBeCloseTo(plan.stops[1].s);
  });

  it('keeps the route off the walls', () => {
    const scene = twoRooms();
    const plan = planTour(scene)!;
    const blockers = walkBlockers(scene.walls, scene.openings, 2.5);
    for (let s = 0; s <= plan.length; s += 0.05) {
      const { p } = pointAt(plan, s);
      for (const b of blockers) {
        const rx = p.x - b.a.x, ry = p.y - b.a.y;
        const u = rx * b.dir.x + ry * b.dir.y, v = rx * b.normal.x + ry * b.normal.y;
        const d = Math.hypot(u - Math.max(b.from, Math.min(b.to, u)), v - Math.max(-b.halfThickness, Math.min(b.halfThickness, v)));
        expect(d).toBeGreaterThan(0.15);
      }
    }
  });

  it('follows a custom route in its order', () => {
    const scene = twoRooms();
    const right = { x: 6, y: 2 }, left = { x: 2, y: 2 };
    const plan = planTour({ ...scene, settings: { ...scene.settings, tourStops: [right, left, right] } })!;
    expect(plan.stops.map((s) => s.point.x > 4)).toEqual([true, false, true]);
    expect(plan.stops[0].roomIndex).toBeGreaterThanOrEqual(0);
  });

  it('leaves out rooms it cannot reach', () => {
    const scene = twoRooms();
    const plan = planTour({ ...scene, openings: scene.openings.filter((o) => o.id !== 'inner') })!;
    expect(plan.stops).toHaveLength(1);
  });

  it('has nothing to tour without walls', () => {
    expect(planTour({ ...twoRooms(), walls: [] })).toBeNull();
  });

  it('stands open door leaves beside the doorway, on the swing side', () => {
    const door: Opening = { id: 'd', wallId: 'n', type: 'door', offset: 2, width: 0.9, height: 2.1, sill: 0, swing: 1 };
    const [leaf] = doorLeafBlockers([w('n', 0, 0, 4, 0)], [door]);
    expect(leaf.a.x).toBeCloseTo(2 - 0.42);
    expect(leaf.a.y).toBeCloseTo(0.05);
    expect(leaf.dir.y).toBeCloseTo(Math.sin((75 * Math.PI) / 180));
    expect(doorLeafBlockers([w('n', 0, 0, 4, 0)], [{ ...door, swing: -1 }])[0].dir.y).toBeLessThan(0);
    expect(doorLeafBlockers([w('n', 0, 0, 4, 0)], [{ ...door, style: 'french' }])).toHaveLength(2);
  });

  it('looks at big furniture nearby, in front or to the side', () => {
    const piece = (id: string, x: number, y: number, w: number, d: number, h: number) => ({
      id, catalogId: id, name: id, type: '', source: 'placeholder' as const, dims: { width: w, depth: d, height: h }, position: { x, y }, rotation: 0, elevation: 0,
    });
    const sights = tourSights([piece('sofa', 1, 1.5, 2, 0.9, 0.8), piece('cup', 0.5, 0.3, 0.1, 0.1, 0.1), piece('behind', -1, 0, 2, 1, 1)]);
    expect(sights.map((s) => s.id)).toEqual(['sofa', 'behind']);
    // walking along +x from the origin: the sofa ahead-left is seen, the piece behind is not
    expect(pickSight(sights, { x: 0, y: 0 }, { x: 1, y: 0 })?.id).toBe('sofa');
    expect(pickSight(sights, { x: 0, y: 0 }, { x: 1, y: 0 }, () => false)).toBeNull();
    expect(pickSight(sights, { x: 5, y: 0 }, { x: 1, y: 0 })).toBeNull();
  });

  it('walks along the route', () => {
    const plan = { points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }], dist: [0, 2, 4] };
    expect(pointAt(plan, 1)).toEqual({ p: { x: 1, y: 0 }, dir: { x: 1, y: 0 } });
    expect(pointAt(plan, 3).p).toEqual({ x: 2, y: 1 });
    expect(pointAt(plan, 3).dir).toEqual({ x: 0, y: 1 });
    expect(pointAt(plan, 9).p).toEqual({ x: 2, y: 2 });
  });
});
