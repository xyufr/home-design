import type { FurnitureItem, Opening, Scene, TourPoint, Vec2, Wall } from '../types/scene';
import { furnitureBlockers, walkBlockers, type Blocker } from './walkCollision';
import { isIndoors, roomIndexAt, sceneRooms } from './rooms';
import { walkEntryOf, walkStart } from './walkStart';
import { itemName } from './appliances';
import { sceneBounds } from './geometry';

/**
 * The guided tour: a route that starts at the walk entrance and visits every
 * room, found on a grid of the floor that the guide (and the camera following
 * it) can pass through without touching walls or furniture.
 */

/** grid cell size, metres */
const RES = 0.1;
/** how far the guide keeps from walls and furniture */
const GUIDE_RADIUS = 0.22;
/** paths prefer to keep this far from obstacles where there is room */
const COMFORT = 0.6;
/** rooms smaller than this (closets, shafts) are walked past, not toured */
const MIN_TOUR_AREA = 3;
/** at most this many pieces are introduced per room */
const MAX_ITEMS = 4;

export interface TourStop {
  /** where the guide stops, plan metres */
  point: Vec2;
  /** distance along the route at which the stop is reached */
  s: number;
  /** room index in sceneRooms, -1 for the open-plan fallback */
  roomIndex: number;
  name: string;
  /** m² */
  area: number;
  /** the largest pieces in the room, biggest first, to introduce one by one */
  pieces: TourPiece[];
}

/** a piece of furniture the guide introduces at a stop */
export interface TourPiece {
  id: string;
  name: string;
  /** the catalogue's (English) product type, '' for none */
  type: string;
  /** cm */
  width: number;
  depth: number;
  point: Vec2;
  /** m, top of the piece */
  height: number;
  /** pieces like it (same name and type) in the room */
  count: number;
  /** the name is the user's own label or already a full name (built-ins), so the type adds nothing */
  ownName: boolean;
}

export interface TourPlan {
  /** the route as a smoothed polyline from the entrance through every stop, and back to the entrance */
  points: Vec2[];
  /** cumulative distance at each point */
  dist: number[];
  /** whole route, the walk back to the entrance included */
  length: number;
  /** distance at the last stop, where the walk back to the entrance begins */
  tourEnd: number;
  stops: TourStop[];
  /**
   * The stops and pass-through points in route order, as the 2D plan edits
   * them: `index` is the entry's place in the saved route (settings.tourStops),
   * or in the automatic stop list when there is none. Unreachable entries are
   * missing.
   */
  waypoints: { point: Vec2; s: number; via: boolean; index: number }[];
  /** the route as the user would edit it: the saved one, or the automatic stops */
  editable: TourPoint[];
  /**
   * whether a camera at eye height can see straight from a to b: indoors, and
   * clear of walls and of furniture tall enough to block the view
   */
  viewFree: (a: Vec2, b: Vec2) => boolean;
}

interface Grid {
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  /** distance to the nearest obstacle per cell, 0 = blocked */
  clear: Float32Array;
}

function blockerDistance(p: Vec2, b: Blocker): number {
  const rx = p.x - b.a.x;
  const ry = p.y - b.a.y;
  const u = rx * b.dir.x + ry * b.dir.y;
  const v = rx * b.normal.x + ry * b.normal.y;
  const du = u - Math.max(b.from, Math.min(b.to, u));
  const dv = v - Math.max(-b.halfThickness, Math.min(b.halfThickness, v));
  return Math.hypot(du, dv);
}

function buildGrid(walls: Wall[], openings: Opening[], furniture: FurnitureItem[], wallHeight: number): Grid {
  const blockers = [...walkBlockers(walls, openings, wallHeight), ...furnitureBlockers(furniture)];
  const b = sceneBounds(walls, furniture);
  const x0 = b.min.x - 0.5;
  const y0 = b.min.y - 0.5;
  const cols = Math.max(1, Math.ceil((b.max.x - b.min.x + 1) / RES));
  const rows = Math.max(1, Math.ceil((b.max.y - b.min.y + 1) / RES));
  const clear = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = { x: x0 + (c + 0.5) * RES, y: y0 + (r + 0.5) * RES };
      if (!isIndoors(walls, p)) continue;
      let d = COMFORT;
      for (const bl of blockers) {
        d = Math.min(d, blockerDistance(p, bl));
        if (d < GUIDE_RADIUS) break;
      }
      clear[r * cols + c] = d < GUIDE_RADIUS ? 0 : d;
    }
  }
  return { x0, y0, cols, rows, clear };
}

const cellOf = (g: Grid, p: Vec2) => {
  const c = Math.floor((p.x - g.x0) / RES);
  const r = Math.floor((p.y - g.y0) / RES);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
};
const centreOf = (g: Grid, i: number): Vec2 => ({ x: g.x0 + ((i % g.cols) + 0.5) * RES, y: g.y0 + (Math.floor(i / g.cols) + 0.5) * RES });

/** the free cell nearest a point (searching outwards up to 1.5 m), -1 if none */
/** the reachable cell (finite cost) nearest p, within maxDist metres; -1 if none */
function nearestReachable(g: Grid, cost: Float64Array, p: Vec2, maxDist: number): number {
  let best = -1;
  let bd = maxDist * maxDist;
  for (let i = 0; i < cost.length; i++) {
    if (cost[i] === Infinity) continue;
    const q = centreOf(g, i);
    const d = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

function nearestFree(g: Grid, p: Vec2): number {
  const i = cellOf(g, p);
  const c0 = Math.floor((p.x - g.x0) / RES);
  const r0 = Math.floor((p.y - g.y0) / RES);
  if (i >= 0 && g.clear[i] > 0) return i;
  for (let k = 1; k <= 15; k++) {
    let best = -1;
    let bd = Infinity;
    for (let dr = -k; dr <= k; dr++) {
      for (let dc = -k; dc <= k; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== k) continue;
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= g.rows || c >= g.cols) continue;
        const j = r * g.cols + c;
        if (g.clear[j] > 0 && dr * dr + dc * dc < bd) {
          bd = dr * dr + dc * dc;
          best = j;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Dijkstra from one cell: cost per cell and the cell each was reached from */
function search(g: Grid, from: number) {
  const n = g.cols * g.rows;
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  // binary min-heap on cost, kept as parallel arrays
  const hc: number[] = [];
  const hi: number[] = [];
  const swap = (x: number, y: number) => {
    [hc[x], hc[y]] = [hc[y], hc[x]];
    [hi[x], hi[y]] = [hi[y], hi[x]];
  };
  const push = (c: number, i: number) => {
    hc.push(c);
    hi.push(i);
    let k = hc.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (hc[p] <= hc[k]) break;
      swap(p, k);
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [hc[0], hi[0]];
    const lc = hc.pop()!;
    const li = hi.pop()!;
    if (hc.length) {
      hc[0] = lc;
      hi[0] = li;
      let k = 0;
      for (;;) {
        const l = k * 2 + 1, r = l + 1;
        let m = k;
        if (l < hc.length && hc[l] < hc[m]) m = l;
        if (r < hc.length && hc[r] < hc[m]) m = r;
        if (m === k) break;
        swap(m, k);
        k = m;
      }
    }
    return top;
  };
  cost[from] = 0;
  push(0, from);
  const { cols, rows, clear } = g;
  while (hc.length) {
    const [c, i] = pop();
    if (c > cost[i]) continue;
    const r = (i / cols) | 0;
    const col = i - r * cols;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr, cc = col + dc;
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const j = rr * cols + cc;
        if (!clear[j]) continue;
        // no squeezing diagonally between two blocked cells
        if (dr && dc && (!clear[r * cols + cc] || !clear[rr * cols + col])) continue;
        // near obstacles walking costs more, so routes keep to the middle of the floor
        const step = (dr && dc ? Math.SQRT2 : 1) * (1 + 3 * (COMFORT - clear[j]) / COMFORT);
        const nc = c + step;
        if (nc < cost[j]) {
          cost[j] = nc;
          prev[j] = i;
          push(nc, j);
        }
      }
    }
  }
  return { cost, prev };
}

/** whether the straight line a→b stays on free cells */
function lineFree(g: Grid, a: Vec2, b: Vec2): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(d / (RES / 2)));
  for (let k = 0; k <= n; k++) {
    const i = cellOf(g, { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    if (i < 0 || !g.clear[i]) return false;
  }
  return true;
}

/** cut corners: keep only the points the guide cannot see past */
function simplify(g: Grid, pts: Vec2[]): Vec2[] {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !lineFree(g, pts[i], pts[j])) j--;
    out.push(pts[j]);
    i = j;
  }
  return out;
}

/** Chaikin corner rounding; the ends stay put, and a rounded corner that would cross an obstacle stays sharp */
function smooth(g: Grid, pts: Vec2[], passes = 3): Vec2[] {
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    if (cur.length < 3) return cur;
    const out = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i], b = cur[i + 1];
      const q = { x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 };
      const r = { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 };
      if (i > 0) out.push(lineFree(g, out[out.length - 1], q) ? q : a);
      if (i < cur.length - 2) out.push(r);
    }
    out.push(cur[cur.length - 1]);
    cur = out;
  }
  return cur;
}

const weight = (f: FurnitureItem) => f.dims.width * f.dims.depth * Math.max(0.3, Math.min(1.2, f.elevation + f.dims.height));

function roomPieces(scene: Pick<Scene, 'furniture'>, map: NonNullable<ReturnType<typeof sceneRooms>>, index: number): TourPiece[] {
  const out: TourPiece[] = [];
  const inRoom = scene.furniture
    .filter((f) => roomIndexAt(map, f.position) === index && f.elevation + f.dims.height > 0.15)
    // substantial pieces first: footprint weighted by height, so a big rug ranks below a sofa
    .sort((a, b) => weight(b) - weight(a));
  for (const f of inRoom) {
    const name = itemName(f).trim();
    if (!name) continue;
    const type = f.source === 'appliance' ? '' : (f.type ?? '').trim();
    const same = out.find((p) => p.name === name && p.type === type);
    if (same) {
      same.count++;
      continue;
    }
    if (out.length >= MAX_ITEMS) continue;
    out.push({
      id: f.id,
      name,
      type,
      width: Math.round(f.dims.width * 100),
      depth: Math.round(f.dims.depth * 100),
      point: f.position,
      height: f.elevation + f.dims.height,
      count: 1,
      ownName: !!f.label?.trim() || f.source === 'appliance',
    });
  }
  return out;
}

/**
 * Plans the tour for a scene: from the walk entrance, the nearest unvisited
 * room each time — or the user's own stops (settings.tourStops), in their
 * order. Stops the guide cannot reach are left out. Null when there is
 * nothing to tour (no walls, or no free floor).
 */
export function planTour(scene: Pick<Scene, 'walls' | 'openings' | 'furniture' | 'rooms' | 'settings'>): TourPlan | null {
  const { walls, openings, furniture, settings } = scene;
  if (!walls.length) return null;
  const g = buildGrid(walls, openings, furniture, settings.wallHeight);
  const start = walkStart(walls, openings, furniture, settings.wallHeight, GUIDE_RADIUS, walkEntryOf(settings.walkEntry)).position;
  const startCell = nearestFree(g, start);
  if (startCell < 0) return null;

  const map = sceneRooms(scene);
  const targets: { cell: number; roomIndex: number; name: string; area: number; pieces: TourPiece[]; via: boolean; index: number }[] = [];
  const custom = settings.tourStops?.length ? settings.tourStops : null;
  if (custom) {
    custom.forEach((pt, index) => {
      const cell = nearestFree(g, pt);
      if (cell < 0) return;
      const via = !!pt.via;
      const room = map ? map.rooms[roomIndexAt(map, pt)] : undefined;
      if (room && map && !via) targets.push({ cell, roomIndex: room.index, name: room.name, area: room.area, pieces: roomPieces(scene, map, room.index), via, index });
      else targets.push({ cell, roomIndex: -1, name: '', area: 0, pieces: [], via, index });
    });
  } else if (map?.rooms.length) {
    for (const room of map.rooms) {
      if (room.area < MIN_TOUR_AREA) continue;
      const cell = nearestFree(g, room.centre);
      if (cell >= 0) targets.push({ cell, roomIndex: room.index, name: room.name, area: room.area, pieces: roomPieces(scene, map, room.index), via: false, index: 0 });
    }
  }
  if (!targets.length) {
    // open plan: one stop in the middle
    const b = sceneBounds(walls, furniture);
    const cell = nearestFree(g, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
    if (cell >= 0) targets.push({ cell, roomIndex: -1, name: '', area: 0, pieces: [], via: false, index: 0 });
  }

  const points: Vec2[] = [centreOf(g, startCell)];
  const stops: Omit<TourStop, 's'>[] = [];
  const stopAt: number[] = [];
  const marks: { at: number; via: boolean; index: number }[] = [];
  let here = startCell;
  const left = [...targets];
  while (left.length) {
    const { cost, prev } = search(g, here);
    let bi = -1;
    if (custom) {
      // the user's order; a point dropped where the guide cannot get (on a
      // wall, behind furniture) moves to the nearest place it can reach
      while (left.length && cost[left[0].cell] === Infinity) {
        const near = nearestReachable(g, cost, centreOf(g, left[0].cell), 1.5);
        if (near >= 0) left[0].cell = near;
        else left.shift();
      }
      if (left.length) bi = 0;
    } else {
      for (let k = 0; k < left.length; k++) if (cost[left[k].cell] < Infinity && (bi < 0 || cost[left[k].cell] < cost[left[bi].cell])) bi = k;
    }
    if (bi < 0) break; // the rest are unreachable
    const t = left.splice(bi, 1)[0];
    const cells: number[] = [];
    for (let i = t.cell; i !== -1 && i !== here; i = prev[i]) cells.push(i);
    const leg = [points[points.length - 1], ...cells.reverse().map((i) => centreOf(g, i))];
    const smoothLeg = smooth(g, simplify(g, leg));
    points.push(...smoothLeg.slice(1));
    // automatic stops are numbered in the order visited
    marks.push({ at: points.length - 1, via: t.via, index: custom ? t.index : stops.length });
    if (!t.via) {
      stopAt.push(points.length - 1);
      stops.push({ point: points[points.length - 1], roomIndex: t.roomIndex, name: t.name, area: t.area, pieces: t.pieces });
    }
    here = t.cell;
  }
  if (!stops.length) return null;
  const tourEndAt = points.length - 1;

  // after the last stop, walk back to where the tour began
  if (here !== startCell) {
    const { cost, prev } = search(g, here);
    if (cost[startCell] < Infinity) {
      const cells: number[] = [];
      for (let i = startCell; i !== -1 && i !== here; i = prev[i]) cells.push(i);
      const leg = [points[points.length - 1], ...cells.reverse().map((i) => centreOf(g, i))];
      points.push(...smooth(g, simplify(g, leg)).slice(1));
    }
  }

  const dist = [0];
  for (let i = 1; i < points.length; i++) dist.push(dist[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  return {
    points,
    dist,
    length: dist[dist.length - 1],
    tourEnd: dist[tourEndAt],
    stops: stops.map((s, k) => ({ ...s, s: dist[stopAt[k]] })),
    waypoints: marks.map((m) => ({ point: points[m.at], s: dist[m.at], via: m.via, index: m.index })),
    editable: custom ? custom.map((p) => ({ ...p })) : stops.map((s) => ({ x: s.point.x, y: s.point.y })),
    viewFree: viewChecker(walls, openings, furniture, settings.wallHeight),
  };
}

/** furniture taller than this blocks the following camera's view */
const VIEW_BLOCK_HEIGHT = 1.3;
const CAMERA_RADIUS = 0.15;

function viewChecker(walls: Wall[], openings: Opening[], furniture: FurnitureItem[], wallHeight: number) {
  const blockers = [
    ...walkBlockers(walls, openings, wallHeight),
    ...furnitureBlockers(furniture.filter((f) => f.elevation + f.dims.height > VIEW_BLOCK_HEIGHT && f.elevation < VIEW_BLOCK_HEIGHT)),
  ];
  return (a: Vec2, b: Vec2) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(d / 0.1));
    for (let k = 1; k <= n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      if (!isIndoors(walls, p)) return false;
      for (const bl of blockers) if (blockerDistance(p, bl) < CAMERA_RADIUS) return false;
    }
    return true;
  };
}

/** point and unit heading at distance `s` along the route */
export function pointAt(plan: Pick<TourPlan, 'points' | 'dist'>, s: number): { p: Vec2; dir: Vec2 } {
  const { points, dist } = plan;
  if (points.length === 1) return { p: points[0], dir: { x: 0, y: 1 } };
  const x = Math.max(0, Math.min(dist[dist.length - 1], s));
  let lo = 0, hi = dist.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (dist[mid] <= x) lo = mid;
    else hi = mid;
  }
  // skip zero-length segments so the heading is defined
  let a = lo, b = hi;
  while (b < points.length - 1 && dist[b] - dist[a] < 1e-6) b++;
  while (a > 0 && dist[b] - dist[a] < 1e-6) a--;
  const seg = dist[b] - dist[a] || 1;
  const k = (x - dist[a]) / seg;
  const pa = points[a], pb = points[b];
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const l = Math.hypot(dx, dy) || 1;
  return { p: { x: pa.x + dx * k, y: pa.y + dy * k }, dir: { x: dx / l, y: dy / l } };
}

/** a piece of furniture worth a glance on the way past */
export interface Sight {
  id: string;
  name: string;
  point: Vec2;
  /** metres, top of the piece */
  height: number;
  /** footprint, m² */
  area: number;
}

/** pieces big enough to notice (not rugs, cups or small décor) */
export function tourSights(furniture: FurnitureItem[]): Sight[] {
  const out: Sight[] = [];
  for (const f of furniture) {
    const area = f.dims.width * f.dims.depth;
    if (area < 0.2 && f.dims.height < 0.9) continue;
    if (f.elevation + f.dims.height < 0.15) continue;
    const name = itemName(f).trim();
    if (!name) continue;
    out.push({ id: f.id, name, point: f.position, height: f.elevation + f.dims.height, area });
  }
  return out;
}

/** how far the guide looks for furniture, metres */
const SIGHT_RANGE = 2.6;

/**
 * The piece the guide would look at from `p` while walking along `dir`: near,
 * big, and to the front or side (never straight behind). Null when nothing
 * is in view.
 */
export function pickSight(sights: Sight[], p: Vec2, dir: Vec2, canSee?: (a: Vec2, b: Vec2) => boolean): Sight | null {
  let best: Sight | null = null;
  let bestScore = 0;
  for (const s of sights) {
    const dx = s.point.x - p.x, dy = s.point.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > SIGHT_RANGE || d < 0.25) continue;
    const front = (dx * dir.x + dy * dir.y) / d;
    if (front < -0.2) continue;
    const score = (Math.sqrt(Math.max(s.area, 0.1)) + 0.3 * Math.min(s.height, 2)) * (1 + 0.5 * front) / d;
    if (score <= bestScore) continue;
    if (canSee && !canSee(p, s.point)) continue;
    best = s;
    bestScore = score;
  }
  return best;
}

/** the point of the route nearest `p`, and how far along the route it lies */
export function nearestOnRoute(plan: Pick<TourPlan, 'points' | 'dist'>, p: Vec2): { point: Vec2; s: number; d: number } {
  const { points, dist } = plan;
  let best = { point: points[0], s: 0, d: Math.hypot(p.x - points[0].x, p.y - points[0].y) };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const k = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const q = { x: a.x + dx * k, y: a.y + dy * k };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < best.d) best = { point: q, s: dist[i - 1] + k * Math.sqrt(l2), d };
  }
  return best;
}

/**
 * The user's route with a pass-through point added where the route at `s`
 * was dragged to `to`: it goes before the first stop or point after `s`.
 */
export function bendRoute(plan: Pick<TourPlan, 'waypoints' | 'editable'>, s: number, to: Vec2): TourPoint[] {
  const next = plan.waypoints.find((w) => w.s > s + 1e-6);
  const at = next ? next.index : plan.editable.length;
  const out = plan.editable.map((p) => ({ ...p }));
  out.splice(at, 0, { x: to.x, y: to.y, via: true });
  return out;
}

/** the user's route with entry `index` moved to `to` (it stays a stop or a pass-through point) */
export function moveRoutePoint(plan: Pick<TourPlan, 'editable'>, index: number, to: Vec2): TourPoint[] {
  return plan.editable.map((p, i) => (i === index ? { ...p, x: to.x, y: to.y } : { ...p }));
}
