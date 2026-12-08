import type { Opening, Wall } from '../types/scene';
import { projectOnSegment, wallLength } from './geometry';

/** wall pieces shorter than this are never kept (m) */
const MIN_WALL = 0.15;
/** a piece with a free end shorter than this is a stub: furniture edge, scan debris (m) */
const MAX_STUB = 0.6;
/** a separate group of walls is kept only if it is at least this share of the main structure's length */
const KEEP_GROUP = 0.3;

/**
 * What a recognised plan should be: the building's walls with their doors
 * and windows, nothing else. Drops
 *  - pieces not connected to the main wall structure (furniture outlines,
 *    debris around a 3D-scan plan),
 *  - short stubs sticking out with a free end, repeatedly, so chains of them go,
 *  - very short pieces,
 * and every door / window on a dropped wall.
 */
export function pruneClutter(walls: Wall[], openings: Opening[]): { walls: Wall[]; openings: Opening[]; removed: number } {
  let kept = walls.filter((w) => wallLength(w) >= MIN_WALL);

  const touches = (w: Wall, end: 'a' | 'b', o: Wall) =>
    projectOnSegment(w[end], o.a, o.b).distance <= Math.max(w.thickness, o.thickness) / 2 + 0.08;
  const joined = (w: Wall, o: Wall) => touches(w, 'a', o) || touches(w, 'b', o) || touches(o, 'a', w) || touches(o, 'b', w);

  // 1. connected groups; keep the main structure (and any comparably large group)
  const parent = kept.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) if (joined(kept[i], kept[j])) parent[find(i)] = find(j);
  }
  const groupLen = new Map<number, number>();
  kept.forEach((w, i) => groupLen.set(find(i), (groupLen.get(find(i)) ?? 0) + wallLength(w)));
  const main = Math.max(0, ...groupLen.values());
  kept = kept.filter((_, i) => (groupLen.get(find(i)) ?? 0) >= main * KEEP_GROUP);

  // 2. peel short stubs with a free end until none are left
  for (let changed = true; changed; ) {
    changed = false;
    const next = kept.filter((w) => {
      if (wallLength(w) >= MAX_STUB) return true;
      const others = kept.filter((o) => o !== w);
      const freeA = !others.some((o) => touches(w, 'a', o));
      const freeB = !others.some((o) => touches(w, 'b', o));
      return !(freeA || freeB);
    });
    if (next.length !== kept.length) {
      kept = next;
      changed = true;
    }
  }

  const ids = new Set(kept.map((w) => w.id));
  return { walls: kept, openings: openings.filter((o) => ids.has(o.wallId)), removed: walls.length - kept.length };
}
