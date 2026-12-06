import type { FurnitureItem, Opening, Vec2, Wall } from '../types/scene';
import { add, mul, perp, sceneBounds, wallDir } from './geometry';
import { furnitureBlockers, resolveWalkPosition, walkBlockers } from './walkCollision';

export interface WalkStart {
  position: Vec2;
  /** unit vector the walker looks along (plan space) */
  facing: Vec2;
  /** the door entered through; undefined when starting at the centre */
  doorId?: string;
}

/** walker footprint radius (metres) */
export const WALK_RADIUS = 0.25;

/** `entry` value meaning "start at the plan centre" */
export const WALK_ENTRY_CENTRE = 'centre';

/** Display name of a door, numbered in the order doors were added. */
export function doorLabel(door: Opening, index: number) {
  return `门 ${index + 1} · 宽 ${Math.round(door.width * 100)} cm`;
}

/** how far inside the doorway the walker starts, beyond the wall face */
const STEP_IN = 0.6;

/** Even-odd ray cast against wall centre lines: is `p` enclosed by walls? */
export function isEnclosed(p: Vec2, walls: Wall[]): boolean {
  let crossings = 0;
  for (const w of walls) {
    const { a, b } = w;
    if (a.y > p.y === b.y > p.y) continue;
    const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
    if (x > p.x) crossings++;
  }
  return crossings % 2 === 1;
}

/**
 * Where first-person walking begins: just inside the chosen door (or the
 * first door), looking into the room. Falls back to the plan centre (looking
 * "north") when there is no door or `entry` is "centre". The result is pushed clear of walls and furniture.
 */
export function walkStart(
  walls: Wall[],
  openings: Opening[],
  furniture: FurnitureItem[],
  wallHeight: number,
  radius: number,
  /** opening id of the door to enter by, "centre", or undefined for the first door */
  entry?: string,
): WalkStart {
  const blockers = [...walkBlockers(walls, openings, wallHeight), ...furnitureBlockers(furniture)];
  const b = sceneBounds(walls, furniture);
  const centre = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };

  const doors = openings.filter((o) => o.type === 'door');
  // a chosen door first; a stale id (door deleted) falls back to the first door
  const chosen = doors.find((o) => o.id === entry);
  const candidates = entry === WALK_ENTRY_CENTRE ? [] : chosen ? [chosen, ...doors.filter((o) => o !== chosen)] : doors;

  for (const o of candidates) {
    const w = walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const doorCentre = add(w.a, mul(wallDir(w), o.offset));
    const n = perp(wallDir(w));
    const dist = w.thickness / 2 + STEP_IN;
    const sides = [n, mul(n, -1)].map((dir) => {
      const p = add(doorCentre, mul(dir, dist));
      return { dir, p, inside: isEnclosed(p, walls), toCentre: Math.hypot(p.x - centre.x, p.y - centre.y) };
    });
    // prefer the enclosed side; otherwise the side nearer the plan centre
    sides.sort((s1, s2) => Number(s2.inside) - Number(s1.inside) || s1.toCentre - s2.toCentre);
    const { dir, p } = sides[0];
    return { position: resolveWalkPosition(p, radius, blockers, 6), facing: dir, doorId: o.id };
  }
  return { position: resolveWalkPosition(centre, radius, blockers, 6), facing: { x: 0, y: -1 } };
}
