import type { FurnitureItem, Scene, Vec2 } from '../../types/scene';
import { furnitureCorners, polygonsOverlap, sceneBounds, wallPolygon } from '../../lib/geometry';
import { inLockedRoom, roomIndexAt, sceneRooms } from '../../lib/rooms';
import type { BindingTarget, RegionLabel } from './types';
import { suggestTargets } from './targets';

/**
 * Where a piece added from a reference photo goes: bar stools along the
 * front of a counter, chairs at a table, shelves / cabinets / sofas / beds
 * with their back to a wall, anything else in a free spot of the room the
 * photo shows. Never inside a wall, another piece (rugs excepted)
 * or a locked room.
 */
export interface PlaceRequest {
  /** what the photo shows: decides the anchor (counter for stools, table for chairs) */
  kind: 'barStool' | 'chair' | 'rug' | 'wall' | 'other';
  piece: Omit<FurnitureItem, 'id' | 'position' | 'rotation'>;
  count: number;
}

type Footprint = Pick<FurnitureItem, 'position' | 'rotation' | 'dims' | 'type' | 'elevation'>;

const verticalOverlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - 0.02 && b0 < a1 - 0.02;

const isBar = (f: FurnitureItem) => /bar counter|barcounter|island|吧台|岛台/i.test(`${f.type} ${f.name} ${f.catalogId}`);
const isRug = (f: { type: string }) => /\brug\b|carpet|地毯/i.test(f.type);
const v = (x: number, y: number): Vec2 => ({ x, y });

/** the room most of the given scene items stand in (the room the photo shows), or the largest */
export function photoRoom(scene: Scene, targets: BindingTarget[]): number | null {
  const map = sceneRooms(scene);
  if (!map || !map.rooms.length) return null;
  const votes = new Map<number, number>();
  for (const t of targets) {
    if (t.kind !== 'furniture') continue;
    const f = scene.furniture.find((x) => x.id === t.id);
    const r = f ? roomIndexAt(map, f.position) : -1;
    if (r >= 0) votes.set(r, (votes.get(r) ?? 0) + 1);
  }
  let best = map.rooms[0].index;
  let n = 0;
  for (const [r, c] of votes) if (c > n) [best, n] = [r, c];
  return best;
}

/**
 * The room a photo shows, from what is in it: each recognised region type
 * votes once for every room holding an item it fits (six dining chairs in
 * another room are still one vote), the photo's hand-made bindings count
 * twice. null when nothing in the photo points at a room.
 */
export function roomOfPhoto(
  scene: Scene,
  segments: { region: RegionLabel | null; label: string }[],
  pinned: BindingTarget[] = [],
): number | null {
  const map = sceneRooms(scene);
  if (!map || map.rooms.length < 2) return null;
  const roomOf = (id: string) => {
    const f = scene.furniture.find((x) => x.id === id);
    return f ? roomIndexAt(map, f.position) : -1;
  };
  const votes = new Map<number, number>();
  const seen = new Set<string>();
  for (const s of segments) {
    if (!s.region || s.region === 'floor' || s.region === 'wall') continue;
    for (const t of suggestTargets(s.region, scene.furniture, s.label)) {
      if (t.kind !== 'furniture') continue;
      const r = roomOf(t.id);
      const key = `${s.region}:${s.label}:${r}`;
      if (r < 0 || seen.has(key)) continue;
      seen.add(key);
      votes.set(r, (votes.get(r) ?? 0) + 1);
    }
  }
  for (const t of pinned) {
    if (t.kind !== 'furniture') continue;
    const r = roomOf(t.id);
    if (r >= 0) votes.set(r, (votes.get(r) ?? 0) + 2);
  }
  let best: number | null = null;
  let n = 0;
  for (const [r, c] of votes) if (c > n) [best, n] = [r, c];
  return best;
}

/** the scene items standing in the given room (all of them when the room is unknown) */
export function itemsInRoom(scene: Scene, room: number | null): FurnitureItem[] {
  const map = room === null ? null : sceneRooms(scene);
  if (!map) return scene.furniture;
  return scene.furniture.filter((f) => roomIndexAt(map, f.position) === room);
}

export function placePieces(scene: Scene, requests: PlaceRequest[], room: number | null): Omit<FurnitureItem, 'id'>[] {
  const map = sceneRooms(scene);
  const realWalls = scene.walls.filter((w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) > 1e-6);
  const walls = realWalls.map((w) => wallPolygon(w));
  const placed: Footprint[] = [];
  const out: Omit<FurnitureItem, 'id'>[] = [];

  const free = (f: Footprint) => {
    const corners = furnitureCorners(f);
    if (map && room !== null && [...corners, f.position].some((p) => roomIndexAt(map, p) !== room)) return false;
    if (inLockedRoom(scene, f.position)) return false;
    if (walls.some((w) => polygonsOverlap(corners, w))) return false;
    // a rug lies under furniture; wall-mounted items above low furniture only collide if vertical spans overlap
    const others = [...scene.furniture, ...placed].filter((o) => (isRug(f) ? isRug(o) : !isRug(o)));
    const f0 = f.elevation ?? 0;
    const f1 = f0 + f.dims.height;
    return !others.some((o) => {
      const o0 = o.elevation ?? 0;
      const o1 = o0 + o.dims.height;
      return verticalOverlap(f0, f1, o0, o1) && polygonsOverlap(corners, furnitureCorners(o));
    });
  };

  /** seats along the front (or back) of a counter or table, facing it */
  const atAnchor = (req: PlaceRequest, label: RegionLabel, cls: string): Footprint[] => {
    const anchors = suggestTargets(label, scene.furniture, cls)
      .map((t) => (t.kind === 'furniture' ? scene.furniture.find((f) => f.id === t.id) : undefined))
      .filter((f): f is FurnitureItem => !!f)
      // a bar counter or an island before a worktop along the wall
      .sort((a, b) => Number(inRoom(b)) - Number(inRoom(a)) || Number(isBar(b)) - Number(isBar(a)) || b.dims.width - a.dims.width);
    const { width: w, depth: d } = req.piece.dims;
    for (const a of anchors) {
      const along = v(Math.cos(a.rotation), Math.sin(a.rotation));
      const front = v(-Math.sin(a.rotation), Math.cos(a.rotation));
      const n = Math.max(1, Math.min(req.count, Math.floor(a.dims.width / (w + 0.08))));
      let best: Footprint[] = [];
      for (const side of [1, -1]) {
        const dist = a.dims.depth / 2 + d / 2 + 0.08;
        const seats: Footprint[] = [];
        for (let i = 0; i < n; i++) {
          const off = a.dims.width * ((i + 0.5) / n - 0.5);
          const f: Footprint = {
            position: v(a.position.x + along.x * off + front.x * side * dist, a.position.y + along.y * off + front.y * side * dist),
            // the seat's front (+local y) faces the counter
            rotation: a.rotation + (side > 0 ? Math.PI : 0),
            dims: req.piece.dims,
            type: req.piece.type,
            elevation: req.piece.elevation ?? 0,
          };
          if (free(f)) seats.push(f);
        }
        if (seats.length > best.length) best = seats;
      }
      if (best.length) return best;
    }
    return [];
  };
  const inRoom = (f: FurnitureItem) => !map || room === null || roomIndexAt(map, f.position) === room;

  /** the free spot nearest the room's middle */
  const spot = (req: PlaceRequest): Footprint | null => {
    const c = centre();
    for (let r = 0; r <= 6; r += 0.2) {
      const steps = r ? Math.ceil((2 * Math.PI * r) / 0.2) : 1;
      for (let k = 0; k < steps; k++) {
        const t = (2 * Math.PI * k) / steps;
        for (const rotation of [0, Math.PI / 2]) {
          const f: Footprint = { position: v(c.x + r * Math.cos(t), c.y + r * Math.sin(t)), rotation, dims: req.piece.dims, type: req.piece.type, elevation: req.piece.elevation ?? 0 };
          if (free(f)) return f;
        }
      }
    }
    return null;
  };

  /** back to a wall of the room, the spot nearest the room's middle first */
  const byWall = (req: PlaceRequest): Footprint | null => {
    const c = centre();
    const { width: w, depth: d, height: h } = req.piece.dims;
    const elev = req.piece.elevation ?? 0;
    const options: { f: Footprint; dist: number }[] = [];
    for (const wall of realWalls) {
      const L = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      if (L < w) continue;
      const wallH = wall.height ?? scene.settings.wallHeight;
      if (elev + h > wallH + 0.02) continue;
      const dir = v((wall.b.x - wall.a.x) / L, (wall.b.y - wall.a.y) / L);
      const wallOpenings = scene.openings.filter((o) => o.wallId === wall.id);
      for (const side of [1, -1]) {
        const n = v(-dir.y * side, dir.x * side);
        const gap = wall.thickness / 2 + d / 2 + 0.01;
        for (let t = w / 2; t <= L - w / 2 + 1e-6; t += 0.1) {
          // avoid placing wall-mounted decor or cabinets across doors / windows
          const hitsOpening = wallOpenings.some(
            (o) =>
              Math.abs(t - o.offset) < o.width / 2 + w / 2 + 0.02 &&
              verticalOverlap(elev, elev + h, o.sill, o.sill + o.height),
          );
          if (hitsOpening) continue;
          const f: Footprint = {
            position: v(wall.a.x + dir.x * t + n.x * gap, wall.a.y + dir.y * t + n.y * gap),
            // front (+local y) away from the wall
            rotation: Math.atan2(-n.x, n.y),
            dims: req.piece.dims,
            type: req.piece.type,
            elevation: elev,
          };
          options.push({ f, dist: Math.hypot(f.position.x - c.x, f.position.y - c.y) });
        }
      }
    }
    options.sort((a, b) => a.dist - b.dist);
    return options.find((o) => free(o.f))?.f ?? null;
  };
  const centre = () => {
    const b = sceneBounds(scene.walls, scene.furniture);
    const mid = v((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2);
    return map && room !== null ? map.rooms.find((r) => r.index === room)?.centre ?? mid : mid;
  };

  for (const req of requests) {
    let spots: Footprint[] = [];
    if (req.kind === 'barStool') spots = atAnchor(req, 'countertop', 'counter');
    else if (req.kind === 'chair') spots = atAnchor(req, 'table', 'table');
    for (const f of spots.slice(0, req.count)) placed.push(f);
    for (let i = spots.length; i < req.count; i++) {
      const f = (req.kind === 'wall' ? byWall(req) : null) ?? ((req.piece.elevation ?? 0) > 0.2 ? null : spot(req));
      if (!f) break;
      placed.push(f);
      spots.push(f);
    }
    for (const f of spots.slice(0, req.count)) out.push({ ...req.piece, position: f.position, rotation: f.rotation, elevation: req.piece.elevation ?? 0 });
  }
  return out;
}
