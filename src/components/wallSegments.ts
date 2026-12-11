import type { Opening, Wall } from '../types/scene';
import { wallLength } from '../lib/geometry';

/** Width of each door jamb and its head casing, in metres. */
export const OPENING_CASING = 0.06;

interface Segment {
  from: number;
  to: number;
  bottom: number;
  top: number;
}

/** Split a wall into solid boxes around its openings (wall-local metres). */
export function wallSegments(wall: Wall, openings: Opening[], height: number): Segment[] {
  const L = wallLength(wall);
  const ext = wall.thickness / 2; // extend into corners so joints close
  const sorted = [...openings].sort((a, b) => a.offset - b.offset);
  const segs: Segment[] = [];
  let cursor = -ext;
  for (const o of sorted) {
    const s = o.offset - o.width / 2;
    const e = o.offset + o.width / 2;
    if (s > cursor) segs.push({ from: cursor, to: s, bottom: 0, top: height });
    if (o.sill > 0) segs.push({ from: s, to: e, bottom: 0, top: Math.min(o.sill, height) });
    if (o.sill + o.height < height) segs.push({ from: s, to: e, bottom: o.sill + o.height, top: height });
    cursor = Math.max(cursor, e);
  }
  if (cursor < L + ext) segs.push({ from: cursor, to: L + ext, bottom: 0, top: height });
  return segs.filter((s) => s.to - s.from > 1e-4 && s.top - s.bottom > 1e-4);
}

