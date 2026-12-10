import { migrateLegacyFurniture } from '../lib/appliances';
import { create } from 'zustand';
import { nanoid } from 'nanoid';
import {
  SCENE_VERSION,
  type BackgroundImage,
  type FurnitureItem,
  type Opening,
  type RoomMeta,
  type Scene,
  type SceneSettings,
  type Selection,
  type Vec2,
  type Wall,
} from '../types/scene';
import { inLockedRoom, isFurnitureLocked, isIndoors, lockedRoomAt, sceneRooms } from '../lib/rooms';
import { clampOpeningOffset, computeAllCollisions, dot, findCollisions, pushOutOfWalls, snapEdgesToWalls, snapToWall, snapValue, updateFurnitureCollisions, wallDir, wallLength } from '../lib/geometry';
import { t } from '../i18n';

export type Tool = 'select' | 'wall' | 'door' | 'window' | 'calibrate' | 'pan';
export type ViewMode = 'top' | 'iso' | 'perspective' | 'walk' | 'tour';

/** views standing inside the home at eye height (first-person walk, guided tour) */
export const isInsideView = (m: ViewMode) => m === 'walk' || m === 'tour';
export type Layout = '2d' | '3d' | 'split';

export const defaultSettings: SceneSettings = {
  wallHeight: 2.5,
  defaultWallThickness: 0.15,
  gridSize: 0.05,
  snapToGrid: true,
  snapToWalls: true,
  preventCollisions: false,
  ignoreCollisions: false,
  keepInsideWalls: true,
};

export function createEmptyScene(name = t('project.untitled')): Scene {
  const now = Date.now();
  return {
    version: SCENE_VERSION,
    id: nanoid(10),
    name,
    createdAt: now,
    updatedAt: now,
    settings: { ...defaultSettings },
    background: null,
    walls: [],
    openings: [],
    furniture: [],
  };
}

const HISTORY_LIMIT = 100;

/** one item of a multi-selection (box-select in the 2D plan) */
export interface PickRef {
  kind: 'furniture' | 'opening' | 'wall';
  id: string;
}

interface SceneState {
  scene: Scene;
  selection: Selection;
  /** several items selected at once (Shift+drag in the 2D plan); `selection` is then null */
  picked: PickRef[];
  tool: Tool;
  viewMode: ViewMode;
  layout: Layout;
  /** ids currently in collision (furniture + walls) */
  collisions: Record<string, string[]>;
  past: Scene[];
  future: Scene[];
  dirty: boolean;

  // meta
  setTool: (t: Tool) => void;
  setViewMode: (m: ViewMode) => void;
  setLayout: (l: Layout) => void;
  select: (s: Selection) => void;
  /** select several items at once: one becomes the ordinary selection, none clears it */
  pick: (items: PickRef[]) => void;
  loadScene: (s: Scene) => void;
  markSaved: () => void;

  // history
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;

  // scene edits (call checkpoint() before a drag; discrete actions checkpoint themselves)
  updateSettings: (p: Partial<SceneSettings>) => void;
  /** Render Studio settings, saved with the project (no undo step) */
  setRenderSettings: (studio: Record<string, unknown>) => void;
  /** Photo Reference Studio state, saved with the project (its own undo history lives in the studio) */
  setReferenceSettings: (reference: Record<string, unknown>) => void;
  rename: (name: string) => void;
  setBackground: (b: BackgroundImage | null) => void;
  updateBackground: (p: Partial<BackgroundImage>) => void;
  addWall: (a: Vec2, b: Vec2) => string;
  updateWall: (id: string, p: Partial<Wall>, opts?: { history?: boolean }) => void;
  moveWallEndpoint: (id: string, end: 'a' | 'b', p: Vec2) => void;
  addOpening: (o: Omit<Opening, 'id'>) => string;
  /** replace all walls and openings at once (one undo step), e.g. from recognition */
  setStructure: (walls: Wall[], openings: Opening[]) => void;
  updateOpening: (id: string, p: Partial<Opening>, opts?: { history?: boolean }) => void;
  /** the new piece's id, or '' when it would land in a locked room (a message says so) */
  addFurniture: (f: Omit<FurnitureItem, 'id'>) => string;
  /** several items in one undo step; returns their ids */
  addFurnitureBatch: (list: Omit<FurnitureItem, 'id'>[]) => string[];
  updateFurniture: (id: string, p: Partial<FurnitureItem>, opts?: { history?: boolean; ignoreLock?: boolean }) => void;
  /** drag with grid/wall snapping and collision rules applied */
  dragFurniture: (id: string, pos: Vec2) => void;
  rotateFurniture: (id: string, delta: number) => void;
  /** name / lock a room (by its index in sceneRooms); creates its settings entry on first use */
  updateRoom: (index: number, p: Partial<Pick<RoomMeta, 'name' | 'locked'>>) => void;
  /** put the rooms (by index) in this order in the 已添加 list; one undo step */
  reorderRooms: (indices: number[]) => void;
  duplicateSelection: () => void;
  deleteSelection: () => void;
  /** move the selection by (dx, dy) metres: furniture and walls move (a wall's joined corners follow), a door or window slides along its wall */
  nudgeSelection: (dx: number, dy: number, history?: boolean) => void;
  /**
   * Move every picked item by (dx, dy) metres from where it stood in `base`
   * (default: now): furniture moves freely, a door or window slides along its
   * wall. Dragging passes the scene from the start of the drag, so the items
   * never drift.
   */
  movePicked: (dx: number, dy: number, opts?: { history?: boolean; base?: Scene }) => void;
}

function touch(scene: Scene): Scene {
  return { ...scene, updatedAt: Date.now() };
}

function sameCollisions(a: Record<string, string[]>, b: Record<string, string[]>): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    const va = a[k];
    const vb = b[k];
    if (!vb || va.length !== vb.length) return false;
    for (let j = 0; j < va.length; j++) if (va[j] !== vb[j]) return false;
  }
  return true;
}

const NO_COLLISIONS: Record<string, string[]> = {};

function computeCollisions(scene: Scene, prevCollisions?: Record<string, string[]>): Record<string, string[]> {
  // 忽略碰撞: report none, so no red outline, warning or list tag anywhere
  if (scene.settings.ignoreCollisions) return NO_COLLISIONS;
  const next = computeAllCollisions(scene.furniture, scene.walls);
  // keep the same object reference when unchanged so subscribers don't re-render
  if (prevCollisions && sameCollisions(prevCollisions, next)) return prevCollisions;
  return next;
}

export const useScene = create<SceneState>((set, get) => {
  /** apply a scene mutation, optionally pushing an undo checkpoint */
  const commit = (fn: (s: Scene) => Scene, history = true, movedFurniture?: FurnitureItem) => {
    const prev = get().scene;
    const next = touch(fn(prev));
    const geomChanged =
      next.furniture !== prev.furniture || next.walls !== prev.walls || !!next.settings.ignoreCollisions !== !!prev.settings.ignoreCollisions;
    set((st) => ({
      scene: next,
      dirty: true,
      collisions: !geomChanged
        ? st.collisions
        : next.settings.ignoreCollisions
          ? NO_COLLISIONS
          : movedFurniture && next.walls === prev.walls && !prev.settings.ignoreCollisions
            ? updateFurnitureCollisions(st.collisions, movedFurniture, next.furniture, next.walls)
            : computeCollisions(next, st.collisions),
      ...(history ? { past: [...st.past, prev].slice(-HISTORY_LIMIT), future: [] } : {}),
    }));
  };

  /** 锁定墙体 is on: structure edits are refused */
  const wallsLocked = () => !!get().scene.settings.lockWalls;
  const isStructure = (sel: Selection) => sel?.kind === 'wall' || sel?.kind === 'opening';

  return {
    scene: createEmptyScene(),
    selection: null,
    picked: [],
    tool: 'select',
    viewMode: 'perspective',
    layout: 'split',
    collisions: {},
    past: [],
    future: [],
    dirty: false,

    setTool: (tool) => set({ tool }),
    setViewMode: (viewMode) => set({ viewMode }),
    setLayout: (layout) => set({ layout }),
    select: (selection) => {
      if (selection?.kind === 'furniture') {
        const scene = get().scene;
        const f = scene.furniture.find((x) => x.id === selection.id);
        if (f && isFurnitureLocked(scene, f)) return;
      }
      if (isStructure(selection) && wallsLocked()) return;
      set({ selection, picked: [] });
    },
    pick: (items) => {
      const { scene } = get();
      const ok = items.filter((p) =>
        p.kind === 'furniture'
          ? scene.furniture.some((f) => f.id === p.id && !isFurnitureLocked(scene, f))
          : !wallsLocked() && (p.kind === 'wall' ? scene.walls.some((w) => w.id === p.id) : scene.openings.some((o) => o.id === p.id)),
      );
      if (ok.length === 1) set({ selection: ok[0], picked: [] });
      else set({ selection: null, picked: ok });
    },
    loadScene: (loaded) => {
      const scene = { ...loaded, furniture: loaded.furniture.map(migrateLegacyFurniture) };
      set({
        scene: { ...scene, settings: { ...defaultSettings, ...scene.settings } },
        selection: null,
        picked: [],
        past: [],
        future: [],
        dirty: false,
        collisions: computeCollisions({ ...scene, settings: { ...defaultSettings, ...scene.settings } }),
      });
    },
    markSaved: () => set({ dirty: false }),

    checkpoint: () => set((st) => ({ past: [...st.past, st.scene].slice(-HISTORY_LIMIT), future: [] })),
    undo: () => {
      const { past, scene, future } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      set({ scene: prev, past: past.slice(0, -1), future: [scene, ...future], dirty: true, collisions: computeCollisions(prev) });
    },
    redo: () => {
      const { past, scene, future } = get();
      if (!future.length) return;
      const next = future[0];
      set({ scene: next, past: [...past, scene], future: future.slice(1), dirty: true, collisions: computeCollisions(next) });
    },

    updateSettings: (p) => {
      commit((s) => ({ ...s, settings: { ...s.settings, ...p } }));
      if (p.lockWalls && isStructure(get().selection)) set({ selection: null });
    },
    setRenderSettings: (studio) => commit((s) => ({ ...s, render: { ...s.render, studio } }), false),
    setReferenceSettings: (reference) => commit((s) => ({ ...s, render: { ...s.render, reference } }), false),
    rename: (name) => commit((s) => ({ ...s, name })),
    setBackground: (background) => commit((s) => ({ ...s, background })),
    updateBackground: (p) =>
      commit((s) => (s.background ? { ...s, background: { ...s.background, ...p } } : s)),

    addWall: (a, b) => {
      if (wallsLocked()) return '';
      const id = nanoid(8);
      commit((s) => ({ ...s, walls: [...s.walls, { id, a, b, thickness: s.settings.defaultWallThickness }] }));
      return id;
    },
    updateWall: (id, p, opts) =>
      wallsLocked()
        ? undefined
        : commit(
        (s) => ({
          ...s,
          walls: s.walls.map((w) => (w.id === id ? { ...w, ...p } : w)),
          openings: s.openings.map((o) => {
            if (o.wallId !== id) return o;
            const w = { ...s.walls.find((x) => x.id === id)!, ...p };
            return { ...o, offset: clampOpeningOffset(o, o.offset, w) };
          }),
        }),
        opts?.history ?? true,
      ),
    moveWallEndpoint: (id, end, p) =>
      wallsLocked()
        ? undefined
        : commit((s) => {
        const w = s.walls.find((x) => x.id === id);
        if (!w) return s;
        const old = w[end];
        // move every endpoint that shares the old position (connected corners)
        const same = (q: Vec2) => Math.abs(q.x - old.x) < 1e-6 && Math.abs(q.y - old.y) < 1e-6;
        const walls = s.walls.map((x) => ({ ...x, a: same(x.a) ? { ...p } : x.a, b: same(x.b) ? { ...p } : x.b }));
        const openings = s.openings.map((o) => {
          const ow = walls.find((x) => x.id === o.wallId);
          return ow ? { ...o, offset: clampOpeningOffset(o, o.offset, ow) } : o;
        });
        return { ...s, walls, openings };
      }, false),

    setStructure: (walls, openings) => {
      if (wallsLocked()) return;
      commit((s) => ({
        ...s,
        walls,
        openings,
        // a walk entry pointing at a removed door falls back to the default
        settings: openings.some((o) => o.id === s.settings.walkEntry) ? s.settings : { ...s.settings, walkEntry: s.settings.walkEntry === 'auto' ? 'auto' : undefined },
      }));
      set({ selection: null });
    },
    addOpening: (o) => {
      if (wallsLocked()) return '';
      const id = nanoid(8);
      commit((s) => ({ ...s, openings: [...s.openings, { ...o, id }] }));
      return id;
    },
    updateOpening: (id, p, opts) =>
      wallsLocked()
        ? undefined
        : commit(
        (s) => ({
          ...s,
          openings: s.openings.map((o) => {
            if (o.id !== id) return o;
            const next = { ...o, ...p };
            const w = s.walls.find((x) => x.id === next.wallId);
            return w ? { ...next, width: Math.min(next.width, wallLength(w)), offset: clampOpeningOffset(next, next.offset, w) } : next;
          }),
        }),
        opts?.history ?? true,
      ),

    addFurniture: (f) => {
      // a locked room takes no new furniture
      const locked = lockedRoomAt(get().scene, f.position);
      if (locked) {
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('irp:toast', { detail: t('room.lockedNoAdd', { name: locked.name }) }));
        return '';
      }
      const id = nanoid(8);
      commit((s) => ({ ...s, furniture: [...s.furniture, { ...f, id }] }));
      get().select({ kind: 'furniture', id });
      return id;
    },
    addFurnitureBatch: (list) => {
      if (!list.length) return [];
      const items = list.map((f) => ({ ...f, id: nanoid(8) }));
      commit((s) => ({ ...s, furniture: [...s.furniture, ...items] }));
      return items.map((f) => f.id);
    },
    updateFurniture: (id, p, opts) => {
      // a locked room keeps its furniture in place, and takes no new furniture
      const { scene } = get();
      const f = scene.furniture.find((x) => x.id === id);
      if (!f) return;
      // a locked piece takes no change at all (not even from the studios), only being unlocked
      if (f.locked && p.locked !== false) return;
      // unlocked is stored as no flag at all
      if (p.locked === false) p = { ...p, locked: undefined };
      if (p.locked) {
        const { selection, picked } = get();
        if (selection?.kind === 'furniture' && selection.id === id) set({ selection: null });
        if (picked.some((x) => x.id === id)) set({ picked: picked.filter((x) => x.id !== id) });
      }
      let patch = p;
      if (!opts?.ignoreLock && (p.position || p.rotation != null)) {
        const moving = (p.position && (p.position.x !== f.position.x || p.position.y !== f.position.y)) || (p.rotation != null && p.rotation !== f.rotation);
        if (moving && (inLockedRoom(scene, f.position) || (p.position && inLockedRoom(scene, p.position)))) {
          const { position: _p, rotation: _r, ...rest } = p;
          void _p;
          void _r;
          patch = rest;
          if (!Object.keys(patch).length) return;
        }
      }
      let next: FurnitureItem = { ...f, ...patch };
      if (patch.position || patch.rotation != null || patch.dims) {
        // typed-in positions, angles and sizes are kept clear of the walls too
        // (when that is impossible the edit still applies, shown as a collision)
        next = fitInsideWalls(next, scene, f.position) ?? next;
      }
      commit((s) => ({ ...s, furniture: s.furniture.map((x) => (x.id === id ? next : x)) }), opts?.history ?? true, next);
    },

    dragFurniture: (id, pos) => {
      const { scene } = get();
      const f = scene.furniture.find((x) => x.id === id);
      if (!f) return;
      if (isFurnitureLocked(scene, f)) return;
      const next = fitInsideWalls(snapFurniture({ ...f, position: pos }, scene), scene, f.position);
      if (!next || inLockedRoom(scene, next.position)) return;
      // Skip no-op commits (e.g. snapped to the same 5 cm grid cell or stopped against a wall)
      if (
        Math.abs(next.position.x - f.position.x) < 1e-6 &&
        Math.abs(next.position.y - f.position.y) < 1e-6 &&
        Math.abs(next.rotation - f.rotation) < 1e-6
      ) return;
      if (scene.settings.preventCollisions && !scene.settings.ignoreCollisions && findCollisions(next, scene.furniture, scene.walls).length) return;
      commit((s) => ({ ...s, furniture: s.furniture.map((x) => (x.id === id ? next : x)) }), false, next);
    },
    rotateFurniture: (id, delta) => {
      const f = get().scene.furniture.find((x) => x.id === id);
      if (!f || isFurnitureLocked(get().scene, f)) return;
      // turning next to a wall nudges the item clear of it, or is refused
      const next = fitInsideWalls({ ...f, rotation: normaliseAngle(f.rotation + delta) }, get().scene, f.position);
      if (!next) return;
      commit((s) => ({ ...s, furniture: s.furniture.map((x) => (x.id === id ? next : x)) }), true, next);
    },
    reorderRooms: (indices) => {
      const map = sceneRooms(get().scene);
      if (!map) return;
      commit((s) => {
        const rooms = [...(s.rooms ?? [])];
        indices.forEach((index, order) => {
          const room = map.rooms[index];
          if (!room) return;
          const at = room.meta ? rooms.findIndex((m) => m.id === room.meta!.id) : -1;
          if (at >= 0) rooms[at] = { ...rooms[at], order };
          else rooms.push({ id: nanoid(8), anchor: room.centre, order });
        });
        return { ...s, rooms };
      });
    },
    updateRoom: (index, p) => {
      const map = sceneRooms(get().scene);
      const room = map?.rooms[index];
      if (!room) return;
      commit((s) => {
        const rooms = s.rooms ?? [];
        if (room.meta) return { ...s, rooms: rooms.map((m) => (m.id === room.meta!.id ? { ...m, ...p } : m)) };
        return { ...s, rooms: [...rooms, { id: nanoid(8), anchor: room.centre, ...p }] };
      });
      if (p.locked) {
        const st = get();
        if (st.selection?.kind === 'furniture') {
          const f = st.scene.furniture.find((x) => x.id === st.selection!.id);
          if (f && isFurnitureLocked(st.scene, f)) set({ selection: null });
        }
      }
    },

    duplicateSelection: () => {
      const { selection, scene } = get();
      if (selection?.kind !== 'furniture') return;
      const f = scene.furniture.find((x) => x.id === selection.id);
      if (!f) return;
      const { id: _omit, ...rest } = f;
      void _omit;
      const pos = duplicatePosition(f, scene, { respectLock: true });
      get().addFurniture({
        ...rest,
        dims: { ...rest.dims },
        materials: rest.materials ? { ...rest.materials } : undefined,
        position: pos,
      });
    },
    movePicked: (dx, dy, opts) => {
      const { picked } = get();
      if (!picked.length) return;
      const base = opts?.base ?? get().scene;
      const ids = new Set(picked.map((p) => p.id));
      const structure = !wallsLocked();
      // picked walls move whole; a corner they share with another wall drags that wall's end along
      const ends = structure ? base.walls.filter((w) => ids.has(w.id)).flatMap((w) => [w.a, w.b]) : [];
      const moves = (q: Vec2) => ends.some((e) => Math.abs(q.x - e.x) < 1e-6 && Math.abs(q.y - e.y) < 1e-6);
      const shift = (q: Vec2) => (moves(q) ? { x: q.x + dx, y: q.y + dy } : q);
      commit((s) => {
        const walls = ends.length
          ? s.walls.map((w) => {
              const b = base.walls.find((x) => x.id === w.id);
              return b ? { ...w, a: shift(b.a), b: shift(b.b) } : w;
            })
          : s.walls;
        const openings = structure
          ? s.openings.map((o) => {
              const w = walls.find((x) => x.id === o.wallId);
              if (!w) return o;
              const b = base.openings.find((x) => x.id === o.id);
              // a picked door slides along its wall, unless that wall moves too (it carries the door)
              if (b && ids.has(o.id) && !ids.has(o.wallId)) return { ...o, offset: clampOpeningOffset(o, b.offset + dot({ x: dx, y: dy }, wallDir(w)), w) };
              // a stretched or shrunk wall keeps its doors on it
              return ends.length ? { ...o, offset: clampOpeningOffset(o, b ? b.offset : o.offset, w) } : o;
            })
          : s.openings;
        return {
          ...s,
          walls,
          openings,
          furniture: s.furniture.map((f) => {
            const b = ids.has(f.id) && !f.locked ? base.furniture.find((x) => x.id === f.id) : undefined;
            return b ? { ...f, position: { x: b.position.x + dx, y: b.position.y + dy } } : f;
          }),
        };
      }, opts?.history ?? true);
    },
    nudgeSelection: (dx, dy, history = true) => {
      const { selection, scene, picked } = get();
      if (picked.length) return get().movePicked(dx, dy, { history });
      if (!selection) return;
      if (selection.kind === 'furniture') {
        const f = scene.furniture.find((x) => x.id === selection.id);
        if (f) get().updateFurniture(f.id, { position: { x: f.position.x + dx, y: f.position.y + dy } }, { history });
        return;
      }
      if (wallsLocked()) return;
      if (selection.kind === 'opening') {
        const o = scene.openings.find((x) => x.id === selection.id);
        const w = o && scene.walls.find((x) => x.id === o.wallId);
        if (o && w) get().updateOpening(o.id, { offset: o.offset + dot({ x: dx, y: dy }, wallDir(w)) }, { history });
        return;
      }
      const w = scene.walls.find((x) => x.id === selection.id);
      if (!w) return;
      const ends = [w.a, w.b];
      const moves = (q: { x: number; y: number }) => ends.some((e) => Math.abs(q.x - e.x) < 1e-6 && Math.abs(q.y - e.y) < 1e-6);
      const shift = (q: { x: number; y: number }) => (moves(q) ? { x: q.x + dx, y: q.y + dy } : q);
      commit((s) => {
        const walls = s.walls.map((x) => ({ ...x, a: shift(x.a), b: shift(x.b) }));
        const openings = s.openings.map((o) => {
          const ow = walls.find((x) => x.id === o.wallId);
          return ow ? { ...o, offset: clampOpeningOffset(o, o.offset, ow) } : o;
        });
        return { ...s, walls, openings };
      }, history);
    },
    deleteSelection: () => {
      const { selection, picked } = get();
      if (picked.length) {
        const gone = new Set(picked.map((p) => p.id));
        // a wall takes its doors and windows with it
        commit((s) => ({
          ...s,
          furniture: s.furniture.filter((f) => f.locked || !gone.has(f.id)),
          walls: s.walls.filter((w) => !gone.has(w.id)),
          openings: s.openings.filter((o) => !gone.has(o.id) && !gone.has(o.wallId)),
        }));
        set({ picked: [] });
        return;
      }
      if (!selection || (isStructure(selection) && wallsLocked())) return;
      commit((s) => {
        if (selection.kind === 'furniture') return { ...s, furniture: s.furniture.filter((f) => f.locked || f.id !== selection.id) };
        if (selection.kind === 'opening') return { ...s, openings: s.openings.filter((o) => o.id !== selection.id) };
        return {
          ...s,
          walls: s.walls.filter((w) => w.id !== selection.id),
          openings: s.openings.filter((o) => o.wallId !== selection.id),
        };
      });
      set({ selection: null });
    },
  };
});

/** `f` with the scene's wall snapping (back against a nearby wall) or grid snapping applied */
export function snapFurniture<T extends Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>>(f: T, scene: Pick<Scene, 'walls' | 'settings'>, opts?: { orient?: boolean }): T {
  const st = scene.settings;
  if (st.snapToWalls) {
    // a new item dropped from the library turns its back to a nearby wall;
    // an item being moved keeps its orientation and any side snaps flush
    const back = opts?.orient ? snapToWall(f, scene.walls) : null;
    const placed = back ? { ...f, position: back.position, rotation: back.rotation } : f;
    const edge = snapEdgesToWalls(placed, scene.walls);
    if (edge) return { ...placed, position: edge.position, rotation: edge.rotation };
    if (back) return placed;
  }
  if (st.snapToGrid) return { ...f, position: { x: snapValue(f.position.x, st.gridSize), y: snapValue(f.position.y, st.gridSize) } };
  return f;
}

/**
 * With "keep inside walls" on: move `f` clear of any wall it cuts into
 * (back towards `from`, where it was), and refuse to take it outdoors from
 * indoors. Returns null when it can't be placed there.
 */
export function fitInsideWalls<T extends Pick<FurnitureItem, 'position' | 'rotation' | 'dims'>>(f: T, scene: Pick<Scene, 'walls' | 'settings'>, from?: Vec2): T | null {
  if (scene.settings.keepInsideWalls === false || !scene.walls.length) return f;
  const pos = pushOutOfWalls(f, scene.walls, from);
  if (!pos) return null;
  if (from && isIndoors(scene.walls, from) && !isIndoors(scene.walls, pos)) return null;
  return pos === f.position ? f : { ...f, position: pos };
}

/**
 * Picks a clean non-overlapping position for a duplicated furniture item.
 * Slides side-by-side along the item's local width axis first (so wall-mounted
 * mirrors, frames, shelves, and wall-aligned cabinets stay flush on the same
 * wall instead of punching through it), falling back to front/back offsets
 * while keeping the copy inside walls.
 */
export function duplicatePosition(
  f: FurnitureItem,
  scene: Pick<Scene, 'walls' | 'furniture' | 'rooms' | 'settings'>,
  opts?: { respectLock?: boolean },
): Vec2 {
  const c = Math.cos(f.rotation);
  const s = Math.sin(f.rotation);
  // local +X (width / parallel to wall) and local +Y (front / into room)
  const right = { x: c, y: s };
  const front = { x: -s, y: c };
  const sideStep = Math.max(0.25, f.dims.width + 0.08);
  const depthStep = Math.max(0.25, f.dims.depth + 0.08);
  const minSep = Math.min(0.12, sideStep * 0.35);

  const candidates: Vec2[] = [
    { x: f.position.x + right.x * sideStep, y: f.position.y + right.y * sideStep },
    { x: f.position.x - right.x * sideStep, y: f.position.y - right.y * sideStep },
    { x: f.position.x + front.x * depthStep, y: f.position.y + front.y * depthStep },
    { x: f.position.x - front.x * depthStep, y: f.position.y - front.y * depthStep },
    { x: f.position.x + 0.25, y: f.position.y + 0.25 },
  ];

  const valid: FurnitureItem[] = [];
  for (const cand of candidates) {
    const fitted = fitInsideWalls({ ...f, position: cand }, scene, f.position);
    if (!fitted) continue;
    if (opts?.respectLock && inLockedRoom(scene, fitted.position)) continue;
    const moved = Math.hypot(fitted.position.x - f.position.x, fitted.position.y - f.position.y);
    if (moved < minSep) continue;
    // Prefer a spot with zero collisions against walls and other items (including the original)
    const probe: FurnitureItem = { ...fitted, id: '__dup_probe__' };
    if (findCollisions(probe, scene.furniture, scene.walls).length === 0) {
      return fitted.position;
    }
    valid.push(fitted);
  }
  if (valid.length > 0) return valid[0].position;
  return candidates[0];
}

export function normaliseAngle(a: number) {
  const t = Math.PI * 2;
  return ((a % t) + t) % t;
}

export const selectedFurniture = (st: SceneState) =>
  st.selection?.kind === 'furniture' ? st.scene.furniture.find((f) => f.id === st.selection!.id) ?? null : null;
