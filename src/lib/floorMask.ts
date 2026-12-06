import type { Wall } from '../types/scene';
import { projectOnSegment } from './geometry';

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
}

const MAX_CELLS = 900;

/**
 * Which part of the plan is "indoors": rasterise the walls (openings ignored,
 * so doorways don't leak), flood-fill the outside from the border, and keep
 * everything the flood can't reach. Works for any wall layout, L-shapes and
 * several rooms included.
 */
export function floorMask(walls: Wall[], preferredRes = 0.05): FloorMask | null {
  if (!walls.length) return null;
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
  const wall = new Uint8Array(cols * rows);
  for (const w of walls) {
    const reach = w.thickness / 2 + res * 0.75;
    const c0 = Math.max(0, Math.floor((Math.min(w.a.x, w.b.x) - reach - x) / res));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(w.a.x, w.b.x) + reach - x) / res));
    const r0 = Math.max(0, Math.floor((Math.min(w.a.y, w.b.y) - reach - y) / res));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(w.a.y, w.b.y) + reach - y) / res));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const p = { x: x + (c + 0.5) * res, y: y + (r + 0.5) * res };
        if (projectOnSegment(p, w.a, w.b).distance <= reach) wall[r * cols + c] = 1;
      }
    }
  }
  // flood the outside (4-connected) from every border cell
  const outside = new Uint8Array(cols * rows);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!outside[i] && !wall[i]) {
      outside[i] = 1;
      stack.push(i);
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
  while (stack.length) {
    const i = stack.pop()!;
    const r = Math.floor(i / cols);
    const c = i - r * cols;
    if (c > 0) push(i - 1);
    if (c < cols - 1) push(i + 1);
    if (r > 0) push(i - cols);
    if (r < rows - 1) push(i + cols);
  }
  const inside = new Uint8Array(cols * rows);
  let enclosed = 0;
  for (let i = 0; i < inside.length; i++) {
    inside[i] = outside[i] ? 0 : 1;
    if (inside[i] && !wall[i]) enclosed++;
  }
  // nothing enclosed (open sketch): floor the whole bounding box instead
  const fallback = enclosed === 0;
  if (fallback) {
    inside.fill(0);
    for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) inside[r * cols + c] = 1;
  }
  return { x, y, res, cols, rows, inside, fallback };
}

export function maskAt(m: FloorMask, px: number, py: number) {
  const c = Math.floor((px - m.x) / m.res);
  const r = Math.floor((py - m.y) / m.res);
  return c >= 0 && r >= 0 && c < m.cols && r < m.rows ? m.inside[r * m.cols + c] === 1 : false;
}
