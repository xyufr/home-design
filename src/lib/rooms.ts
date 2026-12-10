import type { FurnitureItem, RoomMeta, Scene, Vec2, Wall } from '../types/scene';
import { floorMask, maskAt, type FloorMask } from './floorMask';
import { currentLang, t, type Lang } from '../i18n';

/**
 * Rooms are the separate floor areas the walls enclose: connected cells of
 * the floor mask that no wall covers (doorways count as wall, so a door does
 * not join two rooms). Tiny pockets, e.g. at wall joins, are ignored.
 */
export interface Room {
  /** index in detection order (largest first) */
  index: number;
  /** m² */
  area: number;
  /** a cell centre inside the room, near its middle */
  centre: Vec2;
  /** user settings, if any (matched by anchor) */
  meta?: RoomMeta;
  /** display name: meta.name or 房间 N */
  name: string;
  locked: boolean;
}

export interface RoomMap {
  mask: FloorMask;
  /** room index per cell, -1 = none */
  labels: Int32Array;
  rooms: Room[];
}

const MIN_AREA = 0.6;
const cache = new WeakMap<Wall[], Omit<RoomMap, 'rooms'> & { rooms: Omit<Room, 'meta' | 'name' | 'locked'>[] }>();

function detect(walls: Wall[]) {
  const hit = cache.get(walls);
  if (hit) return hit;
  const mask = floorMask(walls);
  const empty = { mask: mask!, labels: new Int32Array(0), rooms: [] };
  if (!mask || mask.fallback) {
    if (mask) cache.set(walls, empty);
    return mask ? empty : null;
  }
  const { cols, rows, inside, wall, res } = mask;
  const total = cols * rows;
  const comp = new Int32Array(total).fill(-1);
  const found: { cells: number[] }[] = [];
  const stack = new Int32Array(total);
  for (let s = 0; s < total; s++) {
    if (!inside[s] || wall[s] || comp[s] !== -1) continue;
    const id = found.length;
    const cells: number[] = [];
    comp[s] = id;
    let top = 0;
    stack[top++] = s;
    while (top > 0) {
      const i = stack[--top];
      cells.push(i);
      const r = (i / cols) | 0;
      const c = i - r * cols;
      const visit = (j: number) => {
        if (inside[j] && !wall[j] && comp[j] === -1) {
          comp[j] = id;
          stack[top++] = j;
        }
      };
      if (c > 0) visit(i - 1);
      if (c < cols - 1) visit(i + 1);
      if (r > 0) visit(i - cols);
      if (r < rows - 1) visit(i + cols);
    }
    found.push({ cells });
  }
  const keep = found
    .map((f, id) => ({ id, cells: f.cells, area: f.cells.length * res * res }))
    .filter((f) => f.area >= MIN_AREA)
    .sort((a, b) => b.area - a.area);
  const labels = new Int32Array(cols * rows).fill(-1);
  const rooms = keep.map((f, index) => {
    let sx = 0, sy = 0;
    for (const i of f.cells) {
      labels[i] = index;
      sx += i % cols;
      sy += Math.floor(i / cols);
    }
    // the cell nearest the centroid that is in the room (an L-shaped room's
    // centroid may lie outside it)
    const mc = sx / f.cells.length;
    const mr = sy / f.cells.length;
    let best = f.cells[0];
    let bd = Infinity;
    for (const i of f.cells) {
      const dd = (i % cols - mc) ** 2 + (Math.floor(i / cols) - mr) ** 2;
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    }
    const centre = { x: mask.x + ((best % cols) + 0.5) * res, y: mask.y + (Math.floor(best / cols) + 0.5) * res };
    return { index, area: f.area, centre };
  });
  const out = { mask, labels, rooms };
  cache.set(walls, out);
  return out;
}

/** room index at a plan point, -1 outside every room */
export function roomIndexAt(map: Pick<RoomMap, 'mask' | 'labels'>, p: Vec2): number {
  const { mask, labels } = map;
  if (!labels.length) return -1;
  const c = Math.floor((p.x - mask.x) / mask.res);
  const r = Math.floor((p.y - mask.y) / mask.res);
  // on a wall cell (an item pushed against a wall): look a couple of cells around
  for (let k = 0; k <= 2; k++) {
    for (let dr = -k; dr <= k; dr++) {
      for (let dc = -k; dc <= k; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== k) continue;
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= mask.rows || cc >= mask.cols) continue;
        const v = labels[rr * mask.cols + cc];
        if (v >= 0) return v;
      }
    }
  }
  return -1;
}

const sceneRoomsCache = new WeakMap<Wall[], { meta: RoomMeta[] | undefined; lang: Lang; map: RoomMap | null }>();

/** the scene's rooms with the user's names and locks attached */
export function sceneRooms(scene: Pick<Scene, 'walls' | 'rooms'>): RoomMap | null {
  const cached = sceneRoomsCache.get(scene.walls);
  const lang = currentLang();
  if (cached && cached.meta === scene.rooms && cached.lang === lang) return cached.map;
  const d = detect(scene.walls);
  if (!d) {
    sceneRoomsCache.set(scene.walls, { meta: scene.rooms, lang, map: null });
    return null;
  }
  const used = new Set<string>();
  const rooms: Room[] = d.rooms.map((r) => {
    const meta = (scene.rooms ?? []).find((m) => !used.has(m.id) && roomIndexAt(d, m.anchor) === r.index);
    if (meta) used.add(meta.id);
    return { ...r, meta, name: meta?.name?.trim() || t('room.default', { n: r.index + 1 }), locked: !!meta?.locked };
  });
  const map: RoomMap = { mask: d.mask, labels: d.labels, rooms };
  sceneRoomsCache.set(scene.walls, { meta: scene.rooms, lang, map });
  return map;
}

/** whether a plan point lies in a locked room */
export function inLockedRoom(scene: Pick<Scene, 'walls' | 'rooms'>, p: Vec2): boolean {
  if (!scene.rooms?.some((m) => m.locked)) return false;
  const map = sceneRooms(scene);
  if (!map) return false;
  const i = roomIndexAt(map, p);
  return i >= 0 && map.rooms[i].locked;
}

/** the locked room a plan point lies in, or null */
export function lockedRoomAt(scene: Pick<Scene, 'walls' | 'rooms'>, p: Vec2): Room | null {
  if (!scene.rooms?.some((m) => m.locked)) return null;
  const map = sceneRooms(scene);
  if (!map) return null;
  const i = roomIndexAt(map, p);
  return i >= 0 && map.rooms[i].locked ? map.rooms[i] : null;
}

/** a piece of furniture that may not change: locked itself, or it stands in a locked room */
export function isFurnitureLocked(scene: Pick<Scene, 'walls' | 'rooms'>, f: Pick<FurnitureItem, 'position' | 'locked'>): boolean {
  return !!f.locked || inLockedRoom(scene, f.position);
}

/** whether a plan point is indoors (inside the outline the walls close); true when nothing is closed */
export function isIndoors(walls: Wall[], p: Vec2): boolean {
  const d = detect(walls);
  if (!d || d.mask.fallback) return true;
  return maskAt(d.mask, p.x, p.y);
}
