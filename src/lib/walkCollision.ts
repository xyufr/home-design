import type { FurnitureItem, Opening, Vec2, Wall } from '../types/scene';
import { wallSegments } from '../components/wallSegments';
import { dot, perp, sub, wallDir } from './geometry';

/** Vertical extent of the walker's body that walls can block (metres). */
const BODY_BOTTOM = 0.3; // low sills / thresholds below this can be stepped over
const BODY_TOP = 1.75;

export interface Blocker {
  a: Vec2;
  dir: Vec2;
  normal: Vec2;
  from: number;
  to: number;
  halfThickness: number;
}

/**
 * Solid wall pieces that block a walking person. Door openings leave a gap
 * (the lintel is above head height); the part of a wall under a window sill
 * still blocks. A closed door blocks like the wall around it.
 */
export function walkBlockers(walls: Wall[], openings: Opening[], defaultHeight: number): Blocker[] {
  const out: Blocker[] = [];
  for (const w of walls) {
    const dir = wallDir(w);
    const segs = wallSegments(w, openings.filter((o) => o.wallId === w.id && !(o.type === 'door' && o.closed)), w.height ?? defaultHeight);
    for (const s of segs) {
      if (s.bottom >= BODY_TOP || s.top <= BODY_BOTTOM) continue;
      out.push({ a: w.a, dir, normal: perp(dir), from: s.from, to: s.to, halfThickness: w.thickness / 2 });
    }
  }
  return out;
}

/**
 * Furniture footprints as blockers (oriented rectangles). Items entirely
 * below BODY_BOTTOM (rugs, low trays) or above BODY_TOP (wall shelves,
 * pendant lamps) are ignored.
 */
export function furnitureBlockers(items: FurnitureItem[]): Blocker[] {
  const out: Blocker[] = [];
  for (const f of items) {
    if (f.elevation >= BODY_TOP || f.elevation + f.dims.height <= BODY_BOTTOM) continue;
    const dir = { x: Math.cos(f.rotation), y: Math.sin(f.rotation) };
    out.push({
      a: f.position,
      dir,
      normal: perp(dir),
      from: -f.dims.width / 2,
      to: f.dims.width / 2,
      halfThickness: f.dims.depth / 2,
    });
  }
  return out;
}

/**
 * Push a circle (player footprint) out of every blocker. Iterating a few
 * times resolves corners; pushing only along the penetration direction makes
 * the player slide along walls instead of stopping dead.
 */
export function resolveWalkPosition(p: Vec2, radius: number, blockers: Blocker[], iterations = 3): Vec2 {
  let pos = { ...p };
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (const b of blockers) {
      const rel = sub(pos, b.a);
      const u = dot(rel, b.dir);
      const v = dot(rel, b.normal);
      const cu = Math.max(b.from, Math.min(b.to, u));
      const cv = Math.max(-b.halfThickness, Math.min(b.halfThickness, v));
      const du = u - cu;
      const dv = v - cv;
      const d = Math.hypot(du, dv);
      let pu = 0;
      let pv = 0;
      if (d > 1e-9) {
        if (d >= radius) continue;
        const k = (radius - d) / d;
        pu = du * k;
        pv = dv * k;
      } else {
        // centre is inside the wall: leave through the nearest face
        const exits = [
          { pu: b.from - radius - u, pv: 0 },
          { pu: b.to + radius - u, pv: 0 },
          { pu: 0, pv: -b.halfThickness - radius - v },
          { pu: 0, pv: b.halfThickness + radius - v },
        ];
        const best = exits.reduce((m, e) => (Math.abs(e.pu) + Math.abs(e.pv) < Math.abs(m.pu) + Math.abs(m.pv) ? e : m));
        pu = best.pu;
        pv = best.pv;
      }
      pos = {
        x: pos.x + b.dir.x * pu + b.normal.x * pv,
        y: pos.y + b.dir.y * pu + b.normal.y * pv,
      };
      moved = true;
    }
    if (!moved) break;
  }
  return pos;
}
