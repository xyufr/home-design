import type { Scene, Vec2 } from '../types/scene';
import type { PickRef } from '../store/sceneStore';
import { add, mul, wallAngle, wallDir } from './geometry';

/** the corners of a rectangle of size w × h centred on c, turned by rot (radians) */
export function boxCorners(c: Vec2, w: number, h: number, rot: number): Vec2[] {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos }));
}

/** whether the segment p–q crosses the box [x0, x1] × [y0, y1] (Liang–Barsky clipping) */
function segmentInBox(p: Vec2, q: Vec2, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = q.x - p.x, dy = q.y - p.y;
  let t0 = 0, t1 = 1;
  for (const [pp, qq] of [
    [-dx, p.x - x0],
    [dx, x1 - p.x],
    [-dy, p.y - y0],
    [dy, y1 - p.y],
  ]) {
    if (pp === 0) {
      if (qq < 0) return false;
    } else {
      const r = qq / pp;
      if (pp < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Furniture, doors and windows the box from a to b touches (by their
 * bounding boxes), and walls it crosses (by their centre line).
 */
export function itemsInBox(scene: Pick<Scene, 'furniture' | 'openings' | 'walls'>, a: Vec2, b: Vec2): PickRef[] {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const touches = (pts: Vec2[]) => {
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    return Math.max(...xs) >= x0 && Math.min(...xs) <= x1 && Math.max(...ys) >= y0 && Math.min(...ys) <= y1;
  };
  const out: PickRef[] = [];
  for (const f of scene.furniture) if (touches(boxCorners(f.position, f.dims.width, f.dims.depth, f.rotation))) out.push({ kind: 'furniture', id: f.id });
  for (const o of scene.openings) {
    const w = scene.walls.find((x) => x.id === o.wallId);
    if (!w) continue;
    const c = add(w.a, mul(wallDir(w), o.offset));
    if (touches(boxCorners(c, o.width, w.thickness, wallAngle(w)))) out.push({ kind: 'opening', id: o.id });
  }
  for (const w of scene.walls) if (segmentInBox(w.a, w.b, x0, y0, x1, y1)) out.push({ kind: 'wall', id: w.id });
  return out;
}

