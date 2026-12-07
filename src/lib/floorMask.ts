import type { Vec2, Wall } from '../types/scene';

export interface FloorMask {
  /** plan position of the mask's top-left corner, metres */
  x: number;
  y: number;
  /** metres per cell */
  res: number;
  cols: number;
  rows: number;
  /** 1 = floor (inside the walls, including under them), row-major */
  inside: Uint8Array;
  /** true when the walls enclose nothing and the whole bounding box is used */
  fallback: boolean;
  /** 1 = covered by a wall (openings ignored), row-major */
  wall: Uint8Array;
}

const MAX_CELLS = 900;
const DEFAULT_RES = 0.05;
const maskCache = new WeakMap<Wall[], FloorMask | null>();

/**
 * Which part of the plan is "indoors": rasterise the walls (openings ignored,
 * so doorways don't leak), flood-fill the outside from the border, and keep
 * everything the flood can't reach. Works for any wall layout, L-shapes and
 * several rooms included.
 */
export function floorMask(walls: Wall[], preferredRes = DEFAULT_RES): FloorMask | null {
  if (!walls.length) return null;
  if (preferredRes === DEFAULT_RES && maskCache.has(walls)) return maskCache.get(walls)!;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const w of walls) {
    const t = w.thickness / 2;
    minX = Math.min(minX, w.a.x - t, w.b.x - t);
    minY = Math.min(minY, w.a.y - t, w.b.y - t);
    maxX = Math.max(maxX, w.a.x + t, w.b.x + t);
    maxY = Math.max(maxY, w.a.y + t, w.b.y + t);
  }
  const res = Math.max(preferredRes, (maxX - minX) / MAX_CELLS, (maxY - minY) / MAX_CELLS);
  // one free cell of margin all round so the flood can start everywhere
  const x = minX - res;
  const y = minY - res;
  const cols = Math.ceil((maxX - minX) / res) + 2;
  const rows = Math.ceil((maxY - minY) / res) + 2;
  const total = cols * rows;
  const wall = new Uint8Array(total);
  for (const w of walls) {
    const ax = w.a.x, ay = w.a.y, bx = w.b.x, by = w.b.y;
    const abx = bx - ax, aby = by - ay;
    const l2 = abx * abx + aby * aby || 1e-12;
    const invL2 = 1 / l2;
    const reach = w.thickness / 2 + res * 0.75;
    const reachSq = reach * reach;
    const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - x) / res));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach - x) / res));
    const r0 = Math.max(0, Math.floor((Math.min(ay, by) - reach - y) / res));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by) + reach - y) / res));
    for (let r = r0; r <= r1; r++) {
      const py = y + (r + 0.5) * res;
      const pay = py - ay;
      const rowOff = r * cols;
      for (let c = c0; c <= c1; c++) {
        const px = x + (c + 0.5) * res;
        const pax = px - ax;
        let t = (pax * abx + pay * aby) * invL2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = pax - abx * t;
        const dy = pay - aby * t;
        if (dx * dx + dy * dy <= reachSq) wall[rowOff + c] = 1;
      }
    }
  }
  // flood the outside (4-connected) from every border cell using a typed stack
  const outside = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;
  const push = (i: number) => {
    if (!outside[i] && !wall[i]) {
      outside[i] = 1;
      stack[top++] = i;
    }
  };
  for (let c = 0; c < cols; c++) {
    push(c);
    push((rows - 1) * cols + c);
  }
  for (let r = 0; r < rows; r++) {
    push(r * cols);
    push(r * cols + cols - 1);
  }
  while (top > 0) {
    const i = stack[--top];
    const r = (i / cols) | 0;
    const c = i - r * cols;
    if (c > 0) push(i - 1);
    if (c < cols - 1) push(i + 1);
    if (r > 0) push(i - cols);
    if (r < rows - 1) push(i + cols);
  }
  const inside = new Uint8Array(total);
  let enclosed = 0;
  for (let i = 0; i < total; i++) {
    if (!outside[i]) {
      inside[i] = 1;
      if (!wall[i]) enclosed++;
    }
  }
  // nothing enclosed (open sketch): floor the whole bounding box instead
  const fallback = enclosed === 0;
  if (fallback) {
    inside.fill(0);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) inside[r * cols + c] = 1;
  }
  const out: FloorMask = { x, y, res, cols, rows, inside, fallback, wall };
  if (preferredRes === DEFAULT_RES) maskCache.set(walls, out);
  return out;
}

export function maskAt(m: FloorMask, px: number, py: number) {
  const c = Math.floor((px - m.x) / m.res);
  const r = Math.floor((py - m.y) / m.res);
  return c >= 0 && r >= 0 && c < m.cols && r < m.rows ? m.inside[r * m.cols + c] === 1 : false;
}

/**
 * For a wall on the outline of the building: the unit normal (plan space)
 * pointing outdoors. null for interior walls (indoors on both sides).
 * Samples a few points just beyond each face along the wall.
 */
export function wallOutward(m: FloorMask, w: Wall): Vec2 | null {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6 || m.fallback) return null;
  const n = { x: -dy / len, y: dx / len };
  const off = w.thickness / 2 + m.res * 2;
  let outPlus = 0;
  let outMinus = 0;
  for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    const p = { x: w.a.x + dx * t, y: w.a.y + dy * t };
    if (!maskAt(m, p.x + n.x * off, p.y + n.y * off)) outPlus++;
    if (!maskAt(m, p.x - n.x * off, p.y - n.y * off)) outMinus++;
  }
  if (outPlus === 0 && outMinus === 0) return null;
  return outPlus >= outMinus ? n : { x: -n.x, y: -n.y };
}
