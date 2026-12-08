import { nanoid } from 'nanoid';
import type { Opening, RoomMeta, Scene, Vec2, Wall } from '../types/scene';
import { createEmptyScene } from '../store/sceneStore';
import { t } from '../i18n';

export interface NewProjectSpec {
  name: string;
  /** number of rooms, 1–12 */
  rooms: number;
  /** each room, metres */
  width: number;
  depth: number;
}

export const MAX_ROOMS = 12;

/** columns for n rooms: a single row up to 3, then two or more rows */
export function gridColumns(n: number): number {
  if (n <= 3) return n;
  return Math.ceil(n / Math.ceil(n / 3));
}

interface Edge { a: Vec2; b: Vec2; cells: number[] }

const key = (a: Vec2, b: Vec2) => `${a.x},${a.y}|${b.x},${b.y}`;

/**
 * A new project with `rooms` rooms of width × depth laid out in a grid.
 * Neighbouring rooms share one wall with a door in it; each room gets a
 * window on an outside wall and the first room an entrance door.
 */
export function buildNewProject(spec: NewProjectSpec): Scene {
  const n = Math.max(1, Math.min(MAX_ROOMS, Math.round(spec.rooms)));
  const W = Math.max(1, spec.width);
  const D = Math.max(1, spec.depth);
  const s = createEmptyScene(spec.name.trim() || t('project.untitled'));
  const thickness = s.settings.defaultWallThickness;
  const cols = gridColumns(n);

  // unit edges of every cell, shared edges merged (canonical direction: left→right, top→bottom)
  const edges = new Map<string, Edge>();
  const mm = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 });
  const addEdge = (a0: Vec2, b0: Vec2, cell: number) => {
    const a = mm(a0), b = mm(b0);
    const k = key(a, b);
    const e = edges.get(k);
    if (e) e.cells.push(cell);
    else edges.set(k, { a, b, cells: [cell] });
  };
  const cells: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const { x, y } = mm({ x: (i % cols) * W, y: Math.floor(i / cols) * D });
    cells.push({ x, y });
    addEdge({ x, y }, { x: x + W, y }, i);
    addEdge({ x, y: y + D }, { x: x + W, y: y + D }, i);
    addEdge({ x, y }, { x, y: y + D }, i);
    addEdge({ x: x + W, y }, { x: x + W, y: y + D }, i);
  }

  // merge collinear, touching edges into long walls
  const horizontal = [...edges.values()].filter((e) => e.a.y === e.b.y).sort((p, q) => p.a.y - q.a.y || p.a.x - q.a.x);
  const vertical = [...edges.values()].filter((e) => e.a.x === e.b.x).sort((p, q) => p.a.x - q.a.x || p.a.y - q.a.y);
  const walls: Wall[] = [];
  const wallOf = new Map<Edge, Wall>();
  for (const list of [horizontal, vertical]) {
    let cur: Wall | null = null;
    for (const e of list) {
      // same orientation and end meets start: collinear
      if (cur && cur.b.x === e.a.x && cur.b.y === e.a.y) {
        cur.b = { ...e.b };
      } else {
        cur = { id: nanoid(8), a: { ...e.a }, b: { ...e.b }, thickness };
        walls.push(cur);
      }
      wallOf.set(e, cur);
    }
  }

  const openings: Opening[] = [];
  const along = (w: Wall, p: Vec2) => Math.hypot(p.x - w.a.x, p.y - w.a.y);
  const mid = (e: Edge): Vec2 => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  const addOpening = (e: Edge, type: 'door' | 'window', at?: Vec2) => {
    const w = wallOf.get(e)!;
    const door = type === 'door';
    openings.push({
      id: nanoid(8), wallId: w.id, type, offset: along(w, at ?? mid(e)),
      width: door ? 0.9 : Math.min(1.6, (e.a.x === e.b.x ? D : W) - 0.8),
      height: door ? 2.1 : 1.3, sill: door ? 0 : 0.9, ...(door ? { swing: 1 as const } : {}),
    });
  };

  const all = [...edges.values()];
  // a door in every shared wall, off-centre so furniture can sit in the middle
  for (const e of all) {
    if (e.cells.length !== 2) continue;
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    const t0 = Math.min(0.5, 0.9 / len);
    addOpening(e, 'door', { x: e.a.x + (e.b.x - e.a.x) * t0, y: e.a.y + (e.b.y - e.a.y) * t0 });
  }
  // each room: a window on an outside wall (top first, then sides, then bottom)
  const outside = (i: number) => all.filter((e) => e.cells.length === 1 && e.cells[0] === i);
  let entrance = false;
  for (let i = 0; i < n; i++) {
    const c = cells[i];
    const out = outside(i);
    const top = out.find((e) => e.a.y === c.y && e.b.y === c.y);
    const bottom = out.find((e) => e.a.y === e.b.y && e.a.y !== c.y);
    const side = out.find((e) => e.a.x === e.b.x);
    const win = top ?? side ?? bottom;
    if (win) addOpening(win, 'window');
    // entrance: the first room's bottom (or any free) outside wall
    if (!entrance) {
      const entry = [bottom, side, top].find((e) => e && e !== win);
      if (entry) {
        const len = Math.hypot(entry.b.x - entry.a.x, entry.b.y - entry.a.y);
        const t0 = Math.min(0.5, 0.9 / len);
        addOpening(entry, 'door', { x: entry.a.x + (entry.b.x - entry.a.x) * t0, y: entry.a.y + (entry.b.y - entry.a.y) * t0 });
        entrance = true;
      }
    }
  }

  const rooms: RoomMeta[] = cells.map((c, i) => ({
    id: nanoid(8),
    anchor: { x: c.x + W / 2, y: c.y + D / 2 },
    name: n === 1 ? undefined : t('newProject.roomName', { n: i + 1 }),
  }));

  s.walls = walls;
  s.openings = openings;
  s.rooms = rooms;
  return s;
}
