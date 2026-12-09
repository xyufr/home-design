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

/** furniture, doors and windows the box from a to b touches (by their bounding boxes) */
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
  return out;
}

