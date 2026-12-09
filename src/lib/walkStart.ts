import type { FurnitureItem, Opening, Vec2, Wall } from '../types/scene';
import { add, mul, perp, sceneBounds, wallDir } from './geometry';
import { furnitureBlockers, resolveWalkPosition, walkBlockers, type Blocker } from './walkCollision';
import { t } from '../i18n';

export interface WalkStart {
  position: Vec2;
  /** unit vector the walker looks along (plan space) */
  facing: Vec2;
  /** the door entered through; undefined when starting at the centre */
  doorId?: string;
}

/** walker footprint radius (metres): shoulder half-width, so narrow (~55 cm) doors still let you through */
export const WALK_RADIUS = 0.2;

/** `entry` value meaning "start at the plan centre" */
export const WALK_ENTRY_CENTRE = 'centre';

/** saved `walkEntry` meaning "enter by the first door" (unset means the plan centre) */
export const WALK_ENTRY_AUTO = 'auto';

/** Maps the saved `walkEntry` setting to walkStart's `entry`: unset → centre, "auto" → first door. */
export function walkEntryOf(setting?: string): string | undefined {
  if (setting === WALK_ENTRY_AUTO) return undefined;
  return setting ?? WALK_ENTRY_CENTRE;
}

/** Display name of a door, numbered in the order doors were added. */
export function doorLabel(door: Opening, index: number) {
  return t('walk.doorLabel', { n: index + 1, w: Math.round(door.width * 100) });
}

/** a view this open straight ahead is kept; otherwise turn to look down the longest clear line */
const ENOUGH_VIEW = 1.5;

/** how far a straight line from `p` along `dir` runs before hitting a wall or furniture (up to 10 m) */
function clearance(p: Vec2, dir: Vec2, blockers: Blocker[]): number {
  const step = 0.05;
  for (let t = step; t <= 10; t += step) {
    const q = add(p, mul(dir, t));
    const r = resolveWalkPosition(q, 0.01, blockers, 1);
    if (Math.abs(r.x - q.x) + Math.abs(r.y - q.y) > 1e-6) return t;
  }
  return 10;
}

/**
 * Look into the room through the door — unless it opens onto a wall close
 * ahead (a hall or a narrow passage); then turn, by up to 90°, to face the
 * most open direction.
 */
function openestView(p: Vec2, inward: Vec2, blockers: Blocker[]): Vec2 {
  if (clearance(p, inward, blockers) >= ENOUGH_VIEW) return inward;
  let best = inward;
  let bestLen = -1;
  for (const deg of [0, -45, 45, -90, 90]) {
    const a = (deg * Math.PI) / 180;
    const dir = { x: inward.x * Math.cos(a) - inward.y * Math.sin(a), y: inward.x * Math.sin(a) + inward.y * Math.cos(a) };
    const len = clearance(p, dir, blockers);
    if (len > bestLen + 0.1) (best = dir), (bestLen = len);
  }
  return best;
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
    const position = resolveWalkPosition(p, radius, blockers, 6);
    return { position, facing: openestView(position, dir, blockers), doorId: o.id };
  }
  return { position: resolveWalkPosition(centre, radius, blockers, 6), facing: { x: 0, y: -1 } };
}
