import * as THREE from 'three';
import { isIndoors, roomIndexAt, type RoomMap } from '../lib/rooms';
import type { Vec2, Wall } from '../types/scene';
import { t } from '../i18n';

/**
 * Camera presets for Render Studio, and the studio's own wall cutaway:
 *   current  the 3D view's camera as it is
 *   iso      the whole home from a high diagonal
 *   room     one room, from above its front walls
 *   walk     standing in one room at eye height, looking across it
 */
export type ViewKind = 'current' | 'iso' | 'room' | 'walk';

export const VIEW_LABEL: Record<ViewKind, string> = {
  get current() {
    return t('studio.viewKind.current');
  },
  get iso() {
    return t('studio.viewKind.iso');
  },
  get room() {
    return t('studio.viewKind.room');
  },
  get walk() {
    return t('studio.viewKind.walk');
  },
};

export interface ViewCamera {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

export const EYE_HEIGHT = 1.6;

interface Box2 {
  min: Vec2;
  max: Vec2;
}

/** plan bounds of a detected room, from its floor cells */
export function roomBounds(map: RoomMap, index: number): Box2 | null {
  const { mask, labels } = map;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let r = 0; r < mask.rows; r++) {
    for (let c = 0; c < mask.cols; c++) {
      if (labels[r * mask.cols + c] !== index) continue;
      const x = mask.x + (c + 0.5) * mask.res;
      const y = mask.y + (r + 0.5) * mask.res;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  return minX <= maxX ? { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } } : null;
}

function wallsBounds(walls: Wall[]): Box2 {
  if (!walls.length) return { min: { x: -3, y: -3 }, max: { x: 3, y: 3 } };
  const xs = walls.flatMap((w) => [w.a.x, w.b.x]);
  const ys = walls.flatMap((w) => [w.a.y, w.b.y]);
  return { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** camera on a high diagonal that fits a box of the given plan bounds and height in a 16:9 frame */
function overview(b: Box2, height: number, fov: number, elevationDeg: number, azimuthDeg = 45): ViewCamera {
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.y + b.max.y) / 2;
  const target = new THREE.Vector3(cx, height * 0.3, cz);
  const radius = Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, height) / 2;
  const dist = (radius * 1.05) / Math.sin(THREE.MathUtils.degToRad(fov) / 2);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  return { position: target.clone().addScaledVector(dir, dist), target, fov };
}

/** the whole home, at the isometric angle (35.3° down, 45° round) */
export function isoView(walls: Wall[], wallHeight: number): ViewCamera {
  return overview(wallsBounds(walls), wallHeight, 30, 35.26);
}

/** one room from above, looking down into it */
export function roomView(map: RoomMap, index: number, wallHeight: number): ViewCamera | null {
  const b = roomBounds(map, index);
  return b ? overview(b, wallHeight, 40, 50) : null;
}

/**
 * Standing in a room: in the corner with the longest view across the room,
 * at eye height, looking towards the far side.
 */
export function walkView(map: RoomMap, index: number): ViewCamera | null {
  const b = roomBounds(map, index);
  if (!b) return null;
  const c = map.rooms[index].centre;
  const corners = [b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }];
  let best: { at: Vec2; look: Vec2; reach: number } | null = null;
  for (const k of corners) {
    // walk from the centre towards the corner while still in this room, keeping 35 cm off the walls
    const dist = Math.hypot(k.x - c.x, k.y - c.y);
    if (dist < 0.1) continue;
    const u = { x: (k.x - c.x) / dist, y: (k.y - c.y) / dist };
    const inRoom = (s: number) => roomIndexAt(map, { x: c.x + u.x * s, y: c.y + u.y * s }) === index;
    let s = 0;
    while (s + 0.1 <= dist && inRoom(s + 0.1) && inRoom(s + 0.1 + 0.35)) s += 0.1;
    const at = { x: c.x + u.x * s, y: c.y + u.y * s };
    const look = { x: 2 * c.x - at.x, y: 2 * c.y - at.y };
    const reach = Math.hypot(look.x - at.x, look.y - at.y);
    if (!best || reach > best.reach) best = { at, look, reach };
  }
  if (!best) return null;
  return {
    position: new THREE.Vector3(best.at.x, EYE_HEIGHT, best.at.y),
    // level architectural horizon (~1.32 m) and ~25 mm wide-angle lens (52° vertical FOV)
    // to show floor, furniture and ceiling cleanly without fisheye edge distortion
    target: new THREE.Vector3(best.look.x, 1.32, best.look.y),
    fov: 52,
  };
}

/** walls between the camera and what it looks at, with the side of each wall that faces out */
export function frontWallIds(walls: Wall[], camera: THREE.Vector3, target: THREE.Vector3): Set<string> {
  const front = new Set<string>();
  for (const w of walls) {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const n = { x: -(w.b.y - w.a.y) / len, y: (w.b.x - w.a.x) / len };
    const off = w.thickness / 2 + 0.15;
    const plus = isIndoors(walls, { x: mid.x + n.x * off, y: mid.y + n.y * off });
    const minus = isIndoors(walls, { x: mid.x - n.x * off, y: mid.y - n.y * off });
    // outside walls face out of the home; inside walls face away from the target
    let out = n;
    if (plus && !minus) out = { x: -n.x, y: -n.y };
    else if (plus === minus && (mid.x - target.x) * n.x + (mid.y - target.z) * n.y < 0) out = { x: -n.x, y: -n.y };
    const toCam = { x: camera.x - mid.x, y: camera.z - mid.y };
    const toTarget = { x: target.x - mid.x, y: target.z - mid.y };
    const camSide = toCam.x * out.x + toCam.y * out.y;
    const targetSide = toTarget.x * out.x + toTarget.y * out.y;
    if (camSide > 0.2 && targetSide < 0.2) front.add(w.id);
  }
  return front;
}

export type Cutaway = 'lower' | 'hide' | 'none';
const LOWERED = 0.12;
const AWAY = -1000;

/**
 * Lowers or hides the walls in `front` in the studio copy of the room. Done
 * with transforms only (scale, or moved far below the ground), so the path
 * tracer just refits its transforms instead of rebuilding the scene.
 */
export function applyCutaway(root: THREE.Object3D, front: Set<string>, mode: Cutaway) {
  root.traverse((o) => {
    const id = o.userData.wallId as string | undefined;
    if (!id) return;
    o.userData.baseY ??= o.position.y;
    const openings = o.children[1];
    if (openings) openings.userData.baseY ??= openings.position.y;
    const cut = mode !== 'none' && front.has(id);
    o.scale.y = cut && mode === 'lower' ? LOWERED : 1;
    o.position.y = cut && mode === 'hide' ? AWAY : o.userData.baseY;
    if (openings) openings.position.y = cut ? AWAY : openings.userData.baseY;
  });
  root.updateMatrixWorld(true);
}
