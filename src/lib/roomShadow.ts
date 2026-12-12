import type { RoomMap } from './rooms';

/** A square sun-shadow frustum in plan metres: centre and half-width. */
export interface ShadowFit {
  cx: number;
  cz: number;
  half: number;
}

/**
 * Margin past the room box. Anything outside the shadow frustum renders
 * unshadowed, so keep a strip of the neighbouring rooms seen through a
 * doorway covered.
 */
export const ROOM_SHADOW_PAD = 1.5;

const boxes = new WeakMap<RoomMap, Map<number, { minX: number; minY: number; maxX: number; maxY: number } | null>>();

function roomBox(map: RoomMap, index: number) {
  let perMap = boxes.get(map);
  if (!perMap) boxes.set(map, (perMap = new Map()));
  if (perMap.has(index)) return perMap.get(index)!;
  const { mask, labels } = map;
  let c0 = Infinity, r0 = Infinity, c1 = -Infinity, r1 = -Infinity;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== index) continue;
    const r = (i / mask.cols) | 0;
    const c = i - r * mask.cols;
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
  }
  const box = c1 < 0
    ? null
    : {
        minX: mask.x + c0 * mask.res,
        minY: mask.y + r0 * mask.res,
        maxX: mask.x + (c1 + 1) * mask.res,
        maxY: mask.y + (r1 + 1) * mask.res,
      };
  perMap.set(index, box);
  return box;
}

/**
 * Shadow frustum covering one room. The half-width is half the room box's
 * 3D diagonal, so the box fits whatever the sun direction, plus a margin.
 * Null when the room is unknown.
 */
export function roomShadowFit(map: RoomMap, index: number, wallHeight: number, pad = ROOM_SHADOW_PAD): ShadowFit | null {
  if (index < 0) return null;
  const box = roomBox(map, index);
  if (!box) return null;
  const w = box.maxX - box.minX;
  const d = box.maxY - box.minY;
  return {
    cx: (box.minX + box.maxX) / 2,
    cz: (box.minY + box.maxY) / 2,
    half: Math.hypot(w, d, wallHeight) / 2 + pad,
  };
}
