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

/** four corners of the wall's thick rectangle (plan space), optionally lengthened past a / b */
export function wallPolygon(w: Wall, extA = 0, extB = 0): Vec2[] {
  const d = wallDir(w);
  const n = mul(perp(d), w.thickness / 2);
  const a = sub(w.a, mul(d, extA));
  const b = add(w.b, mul(d, extB));
  return [add(a, n), add(b, n), sub(b, n), sub(a, n)];
}

/**
 * How far each wall end should reach past its endpoint so joints close:
 * an end that meets another wall (its end or its body) runs on by half that
 * wall's thickness, filling the square notch an L corner would otherwise leave.
 * Free ends stay as they are.
 */
export function wallEndExtensions(walls: Wall[]): Map<string, { a: number; b: number }> {
  const out = new Map<string, { a: number; b: number }>();
  const reach = (w: Wall, p: Vec2) => {
    let ext = 0;
    for (const o of walls) {
      if (o === w || wallLength(o) < 1e-6) continue;
      if (projectOnSegment(p, o.a, o.b).distance <= o.thickness / 2 + 1e-3) ext = Math.max(ext, o.thickness / 2);
    }
    return ext;
  };
  for (const w of walls) {
    if (wallLength(w) < 1e-6) continue;
    out.set(w.id, { a: reach(w, w.a), b: reach(w, w.b) });
  }
  return out;
}

/** corners of a furniture footprint, clockwise */
export function furnitureCorners(f: Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>): Vec2[] {
  const hw = f.dims.width / 2;
  const hd = f.dims.depth / 2;
  const c = Math.cos(f.rotation);
  const s = Math.sin(f.rotation);
  const hwc = hw * c;
  const hws = hw * s;
  const hdc = hd * c;
  const hds = hd * s;
  const px = f.position.x;
  const py = f.position.y;
  return [
    { x: px - hwc + hds, y: py - hws - hdc },
    { x: px + hwc + hds, y: py + hws - hdc },
    { x: px + hwc - hds, y: py + hws + hdc },
    { x: px - hwc - hds, y: py - hws + hdc },
  ];
}

/** Separating Axis Theorem for two convex polygons. Touching does not count. */
export function polygonsOverlap(a: Vec2[], b: Vec2[], epsilon = 1e-3): boolean {
  for (let pIdx = 0; pIdx < 2; pIdx++) {
    const poly = pIdx === 0 ? a : b;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % n];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const l = Math.hypot(ex, ey) || 1;
      const ax = -ey / l;
      const ay = ex / l;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (let j = 0; j < a.length; j++) {
        const d = a[j].x * ax + a[j].y * ay;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (let j = 0; j < b.length; j++) {
        const d = b[j].x * ax + b[j].y * ay;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      if (maxA - epsilon <= minB || maxB - epsilon <= minA) return false;
    }
  }
  return true;
}

interface PolyBox {
  poly: Vec2[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function toPolyBox(poly: Vec2[]): PolyBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { poly, minX, minY, maxX, maxY };
}

function boxesOverlap(a: PolyBox, b: PolyBox, eps = 1e-3): boolean {
  return a.maxX - eps > b.minX && b.maxX - eps > a.minX && a.maxY - eps > b.minY && b.maxY - eps > a.minY;
}

/**
 * a rug or mat flat on the floor, or a drop-in sink flat on the worktop: other
 * furniture may stand on it (a sofa on a rug, a tap or soap pump on a sink deck)
 */
const FLAT = 0.03;
const liesFlat = (f: FurnitureItem) => f.dims.height <= FLAT;

function verticalOverlap(a: FurnitureItem, b: FurnitureItem) {
  if (liesFlat(a) !== liesFlat(b)) return false;
  return a.elevation < b.elevation + b.dims.height && b.elevation < a.elevation + a.dims.height;
}

interface WallBox {
  id: string;
  box: PolyBox;
}

const wallBoxCache = new WeakMap<Wall[], WallBox[]>();
const furnitureBoxCache = new WeakMap<FurnitureItem, PolyBox>();

function getFurnitureBox(f: FurnitureItem): PolyBox {
  let cached = furnitureBoxCache.get(f);
  if (!cached) {
    cached = toPolyBox(furnitureCorners(f));
    furnitureBoxCache.set(f, cached);
  }
  return cached;
}

function getWallBoxes(walls: Wall[]): WallBox[] {
  let cached = wallBoxCache.get(walls);
  if (!cached) {
    cached = [];
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (wallLength(w) >= 1e-6) cached.push({ id: w.id, box: toPolyBox(wallPolygon(w)) });
    }
    wallBoxCache.set(walls, cached);
  }
  return cached;
}

/** ids of everything the candidate collides with (other furniture + walls) */
export function findCollisions(
  candidate: FurnitureItem,
  furniture: FurnitureItem[],
  walls: Wall[],
): string[] {
  const cBox = getFurnitureBox(candidate);
  const hits: string[] = [];
  for (let i = 0; i < furniture.length; i++) {
    const other = furniture[i];
    if (other.id === candidate.id) continue;
    if (!verticalOverlap(candidate, other)) continue;
    const oBox = getFurnitureBox(other);
    if (boxesOverlap(cBox, oBox) && polygonsOverlap(cBox.poly, oBox.poly)) hits.push(other.id);
  }
  const wallBoxes = getWallBoxes(walls);
  for (let k = 0; k < wallBoxes.length; k++) {
    const wb = wallBoxes[k];
    if (boxesOverlap(cBox, wb.box) && polygonsOverlap(cBox.poly, wb.box.poly)) hits.push(wb.id);
  }
  return hits;
}

/**
 * Incrementally updates a collision map when only a single furniture item
 * (`moved`) changed position, rotation, elevation, or dims: O(N + W) instead of
 * O(N² + N·W). Returns `prev` by reference when collisions are unchanged.
 */
export function updateFurnitureCollisions(
  prev: Record<string, string[]>,
  moved: FurnitureItem,
  furniture: FurnitureItem[],
  walls: Wall[],
): Record<string, string[]> {
  const id = moved.id;
  const oldHits = prev[id];
  const newHits = findCollisions(moved, furniture, walls);

  // Fast path: exact same hit list as before → entire collision map is unchanged
  if (
    (!oldHits && newHits.length === 0) ||
    (oldHits && oldHits.length === newHits.length && oldHits.every((h, i) => h === newHits[i]))
  ) {
    return prev;
  }

  const furnitureIds = new Set<string>();
  for (let i = 0; i < furniture.length; i++) furnitureIds.add(furniture[i].id);

  const next: Record<string, string[]> = { ...prev };
  if (newHits.length > 0) next[id] = newHits;
  else delete next[id];

  const newSet = new Set(newHits);
  if (oldHits) {
    for (let i = 0; i < oldHits.length; i++) {
      const otherId = oldHits[i];
      if (!newSet.has(otherId) && furnitureIds.has(otherId)) {
        const cur = next[otherId];
        if (cur) {
          const filtered = cur.filter((x) => x !== id);
          if (filtered.length > 0) next[otherId] = filtered;
          else delete next[otherId];
        }
      }
    }
  }
  const oldSet = oldHits ? new Set(oldHits) : null;
  for (let i = 0; i < newHits.length; i++) {
    const otherId = newHits[i];
    if ((!oldSet || !oldSet.has(otherId)) && furnitureIds.has(otherId)) {
      const cur = next[otherId];
      next[otherId] = cur ? (cur.includes(id) ? cur : [...cur, id]) : [id];
    }
  }
  return next;
}

/**
 * Compute all furniture collisions in one pass: precomputes each polygon and
 * AABB once, uses AABB broadphase, and tests each furniture pair only once.
 */
export function computeAllCollisions(furniture: FurnitureItem[], walls: Wall[]): Record<string, string[]> {
  const n = furniture.length;
  if (n === 0) return {};
  const fBoxes: PolyBox[] = new Array(n);
  for (let i = 0; i < n; i++) fBoxes[i] = getFurnitureBox(furniture[i]);
  const wallBoxes = getWallBoxes(walls);
  const out: Record<string, string[]> = {};
  const addHit = (id: string, hit: string) => {
    let arr = out[id];
    if (!arr) out[id] = arr = [];
    arr.push(hit);
  };
  for (let i = 0; i < n; i++) {
    const fi = furniture[i];
    const bi = fBoxes[i];
    for (let j = i + 1; j < n; j++) {
      const fj = furniture[j];
      if (!verticalOverlap(fi, fj)) continue;
      const bj = fBoxes[j];
      if (boxesOverlap(bi, bj) && polygonsOverlap(bi.poly, bj.poly)) {
        addHit(fi.id, fj.id);
        addHit(fj.id, fi.id);
      }
    }
    for (let k = 0; k < wallBoxes.length; k++) {
      const wb = wallBoxes[k];
      if (boxesOverlap(bi, wb.box) && polygonsOverlap(bi.poly, wb.box.poly)) {
        addHit(fi.id, wb.id);
      }
    }
  }
  return out;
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

/**
 * Snap whichever side of a furniture footprint is closest to a wall flush
 * against that wall's face, keeping the item's orientation (a near-parallel
 * item is squared up to the wall). After the first wall, a second wall roughly
 * perpendicular to it is tried too, so items settle into corners.
 * Returns null when no wall face is within `threshold` metres.
 */
export function snapEdgesToWalls(
  f: Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>,
  walls: Wall[],
  threshold = 0.2,
  maxAngle = (8 * Math.PI) / 180,
): { position: Vec2; rotation: number; wallIds: string[] } | null {
  let position = f.position;
  let rotation = f.rotation;
  const used: { id: string; n: Vec2 }[] = [];
  for (let pass = 0; pass < 2; pass++) {
    let best: { shift: Vec2; rotation: number; id: string; n: Vec2; gap: number } | null = null;
    for (const w of walls) {
      const L = wallLength(w);
      if (L < 1e-6) continue;
      const d = wallDir(w);
      const wn = perp(d);
      if (used.some((u) => Math.abs(dot(u.n, wn)) > 0.5)) continue; // only a perpendicular second wall
      // angle between the item's axes and the wall, folded into [-45°, 45°]
      const wa = Math.atan2(d.y, d.x);
      const q = Math.PI / 2;
      let diff = (((rotation - wa) % q) + q) % q;
      if (diff > q / 2) diff -= q;
      if (Math.abs(diff) > maxAngle) continue;
      const rot = rotation - diff; // squared up to the wall
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const ux = v(c, s);
      const uy = v(-s, c);
      const hw = f.dims.width / 2;
      const hd = f.dims.depth / 2;
      const extN = Math.abs(hw * dot(ux, wn)) + Math.abs(hd * dot(uy, wn)); // half-extent across the wall
      const extD = Math.abs(hw * dot(ux, d)) + Math.abs(hd * dot(uy, d)); // half-extent along it
      const rel = sub(position, w.a);
      const along = dot(rel, d);
      // the item must sit alongside the wall, not past its ends
      if (along + extD <= -w.thickness / 2 + 1e-3 || along - extD >= L + w.thickness / 2 - 1e-3) continue;
      const across = dot(rel, wn);
      const side = across >= 0 ? 1 : -1;
      const target = side * (w.thickness / 2 + extN);
      const gap = Math.abs(across - target);
      if (gap < threshold && (!best || gap < best.gap)) {
        best = { shift: mul(wn, target - across), rotation: rot, id: w.id, n: wn, gap };
      }
    }
    if (!best) break;
    position = add(position, best.shift);
    rotation = best.rotation;
    used.push({ id: best.id, n: best.n });
  }
  return used.length ? { position, rotation, wallIds: used.map((u) => u.id) } : null;
}

/**
 * Smallest move that separates convex polygon `a` from `b` (Separating Axis
 * Theorem), or null when they don't overlap. The vector moves `a`.
 */
export function separation(a: Vec2[], b: Vec2[], epsilon = 1e-3, from?: Vec2): Vec2 | null {
  let bestAx = 0, bestAy = 0, bestDepth = Infinity;
  let found = false;
  for (let pIdx = 0; pIdx < 2; pIdx++) {
    const poly = pIdx === 0 ? a : b;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % n];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const l = Math.hypot(ex, ey) || 1;
      const ax = -ey / l;
      const ay = ex / l;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (let j = 0; j < a.length; j++) {
        const d = a[j].x * ax + a[j].y * ay;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (let j = 0; j < b.length; j++) {
        const d = b[j].x * ax + b[j].y * ay;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const depth = Math.min(maxA - minB, maxB - minA);
      if (depth <= epsilon) return null; // a gap on this axis: no overlap
      if (depth < bestDepth) {
        bestAx = ax;
        bestAy = ay;
        bestDepth = depth;
        found = true;
      }
    }
  }
  if (!found) return null;
  let cbX = 0, cbY = 0;
  for (let i = 0; i < b.length; i++) { cbX += b[i].x; cbY += b[i].y; }
  cbX /= b.length; cbY /= b.length;
  let refX: number, refY: number;
  if (from) {
    refX = from.x;
    refY = from.y;
  } else {
    let caX = 0, caY = 0;
    for (let i = 0; i < a.length; i++) { caX += a[i].x; caY += a[i].y; }
    refX = caX / a.length;
    refY = caY / a.length;
  }
  // push a away from b's centre along the shallowest axis, or back towards
  // `from` (where a came from) so a drag can't be shoved through to the far side
  const sign = (refX - cbX) * bestAx + (refY - cbY) * bestAy >= 0 ? 1 : -1;
  let depth = bestDepth;
  if (from) {
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (let j = 0; j < a.length; j++) {
      const d = a[j].x * bestAx + a[j].y * bestAy;
      if (d < minA) minA = d;
      if (d > maxA) maxA = d;
    }
    for (let j = 0; j < b.length; j++) {
      const d = b[j].x * bestAx + b[j].y * bestAy;
      if (d < minB) minB = d;
      if (d > maxB) maxB = d;
    }
    depth = sign > 0 ? maxB - minA : maxA - minB;
  }
  const scale = sign * (depth + 1e-4);
  return { x: bestAx * scale, y: bestAy * scale };
}

/**
 * Move a furniture footprint out of any wall it cuts into, by the smallest
 * amounts. Returns the corrected position, or null if it can't be freed
 * (e.g. wedged in a gap narrower than the item).
 */
export function pushOutOfWalls(f: Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>, walls: Wall[], from?: Vec2): Vec2 | null {
  const wallBoxes = getWallBoxes(walls);
  if (!wallBoxes.length) return f.position;
  let position = f.position;
  for (let iter = 0; iter < 6; iter++) {
    const pBox = toPolyBox(furnitureCorners({ ...f, position }));
    let moved = false;
    for (let i = 0; i < wallBoxes.length; i++) {
      const wb = wallBoxes[i].box;
      if (!boxesOverlap(pBox, wb)) continue;
      const mtv = separation(pBox.poly, wb.poly, 1e-3, from);
      if (!mtv) continue;
      position = add(position, mtv);
      moved = true;
      break; // re-evaluate against all walls from the new spot
    }
    if (!moved) return position;
  }
  const pBox = toPolyBox(furnitureCorners({ ...f, position }));
  return wallBoxes.some((wb) => boxesOverlap(pBox, wb.box) && polygonsOverlap(pBox.poly, wb.box.poly)) ? null : position;
}

export function snapValue(value: number, step: number) {
  return Math.round(value / step) * step;
}

/**
 * Directions a wall leaning on point `at` should be measured against: a wall
 * ending there points away from it, a wall passing through it (a T joint)
 * gives its own line. `excludeId` leaves out the wall being drawn or dragged.
 */
export function wallRefDirections(at: Vec2, walls: Wall[], excludeId?: string): Vec2[] {
  const out: Vec2[] = [];
  for (const o of walls) {
    if (o.id === excludeId || wallLength(o) < 1e-6) continue;
    if (dist(at, o.a) < 1e-3) out.push(wallDir(o));
    else if (dist(at, o.b) < 1e-3) out.push(mul(wallDir(o), -1));
    else if (projectOnSegment(at, o.a, o.b).distance <= o.thickness / 2 + 1e-3) out.push(wallDir(o));
  }
  return out;
}

/** a wall's joint with a neighbour (end a first): where, the neighbour's direction there, and the signed angle from it to the wall (radians, y-down) */
export interface WallJoint {
  end: 'a' | 'b';
  at: Vec2;
  ref: Vec2;
  angle: number;
}

export function wallJoint(wall: Wall, walls: Wall[]): WallJoint | null {
  if (wallLength(wall) < 1e-6) return null;
  for (const end of ['a', 'b'] as const) {
    const at = wall[end];
    const refs = wallRefDirections(at, walls, wall.id);
    if (!refs.length) continue;
    const u = end === 'a' ? wallDir(wall) : mul(wallDir(wall), -1);
    // of the neighbour's two senses, measure from the one giving the smaller angle
    let best: WallJoint | null = null;
    for (const r of refs) {
      for (const ref of [r, mul(r, -1)]) {
        const angle = Math.atan2(ref.x * u.y - ref.y * u.x, dot(ref, u));
        if (!best || Math.abs(angle) < Math.abs(best.angle)) best = { end, at, ref, angle };
      }
    }
    return best;
  }
  return null;
}

/** where a wall's far end goes so it meets its joint at `deg` degrees (keeping its length and turning side) */
export function wallEndAtJointAngle(wall: Wall, joint: WallJoint, deg: number): Vec2 {
  const L = wallLength(wall);
  const a = Math.atan2(joint.ref.y, joint.ref.x) + (joint.angle < 0 ? -1 : 1) * ((deg * Math.PI) / 180);
  return add(joint.at, v(Math.cos(a) * L, Math.sin(a) * L));
}

/**
 * Snap a point for a wall end: to existing wall endpoints, then (from the
 * wall's other end `from`) square or straight to the walls it joins there,
 * otherwise to 15° increments of the plan axes.
 */
export function snapWallPoint(
  p: Vec2,
  walls: Wall[],
  from: Vec2 | null,
  opts: { endpointRadius: number; grid: number | null; angle: boolean; excludeId?: string; skipPoint?: Vec2 },
): Vec2 {
  for (const w of walls) {
    if (w.id === opts.excludeId) continue;
    for (const q of [w.a, w.b]) {
      // the corner being dragged (joined walls' ends move with it) is not a target
      if (opts.skipPoint && dist(q, opts.skipPoint) < 1e-6) continue;
      if (dist(p, q) < opts.endpointRadius) return { ...q };
    }
  }
  let out = p;
  if (from && opts.angle) {
    const d = sub(p, from);
    const L = len(d);
    if (L > 1e-6) {
      const pa = Math.atan2(d.y, d.x);
      for (const r of wallRefDirections(from, walls, opts.excludeId)) {
        const ra = Math.atan2(r.y, r.x);
        const ang = ra + Math.round((pa - ra) / (Math.PI / 2)) * (Math.PI / 2);
        const q = add(from, v(Math.cos(ang) * L, Math.sin(ang) * L));
        // a square (or straight) joint wins, even off the grid
        if (dist(q, p) < Math.max(0.2, L * 0.1)) return q;
      }
      const step = Math.PI / 12;
      const ang = Math.round(pa / step) * step;
      const snapped = add(from, v(Math.cos(ang) * L, Math.sin(ang) * L));
      if (dist(snapped, p) < Math.max(0.15, L * 0.05)) out = snapped;
    }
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
  if (!walls.length && !furniture.length) return { min: v(-3, -3), max: v(3, 3) };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (w.a.x < minX) minX = w.a.x;
    if (w.a.x > maxX) maxX = w.a.x;
    if (w.b.x < minX) minX = w.b.x;
    if (w.b.x > maxX) maxX = w.b.x;
    if (w.a.y < minY) minY = w.a.y;
    if (w.a.y > maxY) maxY = w.a.y;
    if (w.b.y < minY) minY = w.b.y;
    if (w.b.y > maxY) maxY = w.b.y;
  }
  for (let i = 0; i < furniture.length; i++) {
    const f = furniture[i];
    const hw = f.dims.width / 2;
    const hd = f.dims.depth / 2;
    const c = Math.abs(Math.cos(f.rotation));
    const s = Math.abs(Math.sin(f.rotation));
    const rx = hw * c + hd * s;
    const ry = hw * s + hd * c;
    if (f.position.x - rx < minX) minX = f.position.x - rx;
    if (f.position.x + rx > maxX) maxX = f.position.x + rx;
    if (f.position.y - ry < minY) minY = f.position.y - ry;
    if (f.position.y + ry > maxY) maxY = f.position.y + ry;
  }
  return { min: v(minX, minY), max: v(maxX, maxY) };
}
