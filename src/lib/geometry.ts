import type { FurnitureItem, Opening, Vec2, Wall } from '../types/scene';

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => v(a.x + b.x, a.y + b.y);
export const sub = (a: Vec2, b: Vec2): Vec2 => v(a.x - b.x, a.y - b.y);
export const mul = (a: Vec2, s: number): Vec2 => v(a.x * s, a.y * s);
export const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
export const len = (a: Vec2) => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2) => len(sub(a, b));
export const norm = (a: Vec2): Vec2 => {
  const l = len(a) || 1;
  return v(a.x / l, a.y / l);
};
/** left-hand perpendicular in a y-down plan */
export const perp = (a: Vec2): Vec2 => v(-a.y, a.x);

export const wallLength = (w: Wall) => dist(w.a, w.b);
export const wallDir = (w: Wall) => norm(sub(w.b, w.a));
export const wallAngle = (w: Wall) => Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x);

/** closest point on segment ab to p, with parameter t in [0,1] */
export function projectOnSegment(p: Vec2, a: Vec2, b: Vec2) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab) || 1e-12;
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  const point = add(a, mul(ab, t));
  return { t, point, distance: dist(p, point) };
}

/** four corners of the wall's thick rectangle (plan space) */
export function wallPolygon(w: Wall): Vec2[] {
  const d = wallDir(w);
  const n = mul(perp(d), w.thickness / 2);
  return [add(w.a, n), add(w.b, n), sub(w.b, n), sub(w.a, n)];
}

/** corners of a furniture footprint, clockwise */
export function furnitureCorners(f: Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>): Vec2[] {
  const hw = f.dims.width / 2;
  const hd = f.dims.depth / 2;
  const c = Math.cos(f.rotation);
  const s = Math.sin(f.rotation);
  return [v(-hw, -hd), v(hw, -hd), v(hw, hd), v(-hw, hd)].map((p) =>
    v(f.position.x + p.x * c - p.y * s, f.position.y + p.x * s + p.y * c),
  );
}

/** Separating Axis Theorem for two convex polygons. Touching does not count. */
export function polygonsOverlap(a: Vec2[], b: Vec2[], epsilon = 1e-3): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const axis = norm(perp(sub(p2, p1)));
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of a) {
        const d = dot(p, axis);
        minA = Math.min(minA, d);
        maxA = Math.max(maxA, d);
      }
      for (const p of b) {
        const d = dot(p, axis);
        minB = Math.min(minB, d);
        maxB = Math.max(maxB, d);
      }
      if (maxA - epsilon <= minB || maxB - epsilon <= minA) return false;
    }
  }
  return true;
}

function verticalOverlap(a: FurnitureItem, b: FurnitureItem) {
  return a.elevation < b.elevation + b.dims.height && b.elevation < a.elevation + a.dims.height;
}

/** ids of everything the candidate collides with (other furniture + walls) */
export function findCollisions(
  candidate: FurnitureItem,
  furniture: FurnitureItem[],
  walls: Wall[],
): string[] {
  const poly = furnitureCorners(candidate);
  const hits: string[] = [];
  for (const other of furniture) {
    if (other.id === candidate.id) continue;
    if (!verticalOverlap(candidate, other)) continue;
    if (polygonsOverlap(poly, furnitureCorners(other))) hits.push(other.id);
  }
  for (const w of walls) {
    if (wallLength(w) < 1e-6) continue;
    if (polygonsOverlap(poly, wallPolygon(w))) hits.push(w.id);
  }
  return hits;
}

export interface WallSnap {
  position: Vec2;
  rotation: number;
  wallId: string;
}

/**
 * Snap a furniture item's back against the nearest wall face when within
 * `threshold` metres. Returns null when no wall is close enough.
 */
export function snapToWall(f: Pick<FurnitureItem, 'position' | 'dims'>, walls: Wall[], threshold = 0.25): WallSnap | null {
  let best: WallSnap | null = null;
  let bestGap = Infinity;
  for (const w of walls) {
    const L = wallLength(w);
    if (L < 1e-6) continue;
    const { point, t } = projectOnSegment(f.position, w.a, w.b);
    if (t <= 0 || t >= 1) continue;
    const toItem = sub(f.position, point);
    const side = dot(toItem, perp(wallDir(w))) >= 0 ? 1 : -1;
    const n = mul(perp(wallDir(w)), side); // normal pointing toward the item
    // rotation so the item's front (+local y) points along n
    const rotation = Math.atan2(-n.x, n.y);
    const centreDist = w.thickness / 2 + f.dims.depth / 2;
    const gap = Math.abs(dot(toItem, n) - centreDist);
    if (gap < threshold && gap < bestGap) {
      bestGap = gap;
      // keep the item inside the wall's extent along its direction
      const d = wallDir(w);
      const along = Math.max(f.dims.width / 2, Math.min(L - f.dims.width / 2, t * L));
      best = {
        position: add(add(w.a, mul(d, L < f.dims.width ? L / 2 : along)), mul(n, centreDist)),
        rotation,
        wallId: w.id,
      };
    }
  }
  return best;
}

export function snapValue(value: number, step: number) {
  return Math.round(value / step) * step;
}

/** Snap a point to existing wall endpoints, then to 15° increments from `from`. */
export function snapWallPoint(p: Vec2, walls: Wall[], from: Vec2 | null, opts: { endpointRadius: number; grid: number | null; angle: boolean }): Vec2 {
  for (const w of walls) {
    for (const q of [w.a, w.b]) if (dist(p, q) < opts.endpointRadius) return { ...q };
  }
  let out = p;
  if (from && opts.angle) {
    const d = sub(p, from);
    const L = len(d);
    const step = Math.PI / 12;
    const ang = Math.round(Math.atan2(d.y, d.x) / step) * step;
    const snapped = add(from, v(Math.cos(ang) * L, Math.sin(ang) * L));
    if (dist(snapped, p) < Math.max(0.15, L * 0.05)) out = snapped;
  }
  if (opts.grid) out = v(snapValue(out.x, opts.grid), snapValue(out.y, opts.grid));
  return out;
}

/** clamp an opening so it stays inside its wall */
export function clampOpeningOffset(o: Pick<Opening, 'width'>, offset: number, wall: Wall) {
  const L = wallLength(wall);
  return Math.max(o.width / 2, Math.min(L - o.width / 2, offset));
}

export function openingCentre(o: Opening, w: Wall): Vec2 {
  return add(w.a, mul(wallDir(w), o.offset));
}

export function sceneBounds(walls: Wall[], furniture: FurnitureItem[]) {
  const pts: Vec2[] = [...walls.flatMap((w) => [w.a, w.b]), ...furniture.flatMap(furnitureCorners)];
  if (!pts.length) return { min: v(-3, -3), max: v(3, 3) };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { min: v(Math.min(...xs), Math.min(...ys)), max: v(Math.max(...xs), Math.max(...ys)) };
}
