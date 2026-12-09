import type { FurnitureItem, Vec2, Wall } from '../types/scene';

/** how far a wall-hung item stands off the wall in 3D, metres */
export const DECOR_GAP = 0.012;

/**
 * Where to draw a thin item hung on a wall (picture frame, clock, mirror,
 * wall TV) so it does not touch the wall: flush against it, the two surfaces
 * fight for the same depth and flicker. Returns the shift (plan metres) that
 * leaves DECOR_GAP between its back and the wall, or null for anything not
 * hung on a wall. The saved position is unchanged; only the drawing moves.
 */
export function wallStandoff(item: Pick<FurnitureItem, 'position' | 'rotation' | 'dims' | 'elevation'>, walls: Wall[]): Vec2 | null {
  // hung on a wall: off the floor and thin
  if (item.elevation < 0.3 || item.dims.depth > 0.2) return null;
  // the item's front points along n (+local y in the plan)
  const n = { x: -Math.sin(item.rotation), y: Math.cos(item.rotation) };
  const back = { x: item.position.x - (n.x * item.dims.depth) / 2, y: item.position.y - (n.y * item.dims.depth) / 2 };
  let best: number | null = null;
  for (const w of walls) {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len, uy = dy / len;
    // the wall must run along the item's back
    if (Math.abs(ux * n.x + uy * n.y) > 0.15) continue;
    const t = (back.x - w.a.x) * ux + (back.y - w.a.y) * uy;
    if (t < -0.05 || t > len + 0.05) continue;
    // distance from the wall's face to the item's back (negative: sunk into the wall)
    const side = (back.x - w.a.x) * -uy + (back.y - w.a.y) * ux;
    const towards = -uy * n.x + ux * n.y > 0 ? 1 : -1; // which side of the wall the item faces out to
    const gap = side * towards - w.thickness / 2;
    if (gap > -0.05 && gap < DECOR_GAP && (best === null || Math.abs(gap) < Math.abs(best))) best = gap;
  }
  if (best === null) return null;
  const shift = DECOR_GAP - best;
  return { x: n.x * shift, y: n.y * shift };
}
