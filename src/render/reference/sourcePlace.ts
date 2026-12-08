import * as THREE from 'three';
import type { Dimensions, Scene, Vec2 } from '../../types/scene';
import { snapFurniture } from '../../store/sceneStore';
import type { Cutaway } from '../views';

/** Lowered wall scale factor matching `applyCutaway` in `src/render/views.ts`. */
const LOWERED_SCALE = 0.12;

export interface SourceCameraInfo {
  matrix: number[];
  fov: number;
  width: number;
  height: number;
  cutaway?: { ids: string[]; mode: Cutaway };
}

export interface SourcePlaceResult {
  position: Vec2;
  rotation: number;
  elevation: number;
  surface: 'wall' | 'floor';
}

/**
 * Intersects a click on the Source Render image with the 3D room's walls and
 * floor using the exact camera pose recorded when the Source Render was taken.
 * Wall-mounted items snap flush onto the clicked wall face at the clicked height;
 * floor items land on the clicked floor point (or wall base) and snap to nearby walls.
 */
export function placeFromSourceClick(
  scene: Pick<Scene, 'walls' | 'settings'>,
  camera: SourceCameraInfo,
  click: { x: number; y: number },
  dims: Dimensions,
  opts: { wallMount: boolean; defaultElevation: number },
): SourcePlaceResult | null {
  if (camera.width <= 0 || camera.height <= 0 || camera.matrix.length !== 16) return null;

  const cam = new THREE.PerspectiveCamera(camera.fov, camera.width / camera.height, 0.05, 300);
  cam.matrixAutoUpdate = false;
  cam.matrix.fromArray(camera.matrix);
  cam.matrixWorld.fromArray(camera.matrix);
  cam.matrixWorldInverse.copy(cam.matrixWorld).invert();

  const ndc = new THREE.Vector2((click.x / camera.width) * 2 - 1, -(click.y / camera.height) * 2 + 1);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, cam);
  const { origin: O, direction: D } = raycaster.ray;

  const cutMode = camera.cutaway?.mode ?? 'none';
  const cutIds = new Set(camera.cutaway?.ids ?? []);

  let bestWall: {
    s: number;
    position: Vec2;
    rotation: number;
    hitY: number;
    baseH: number;
  } | null = null;

  for (const wall of scene.walls) {
    const dxRaw = wall.b.x - wall.a.x;
    const dzRaw = wall.b.y - wall.a.y;
    const L = Math.hypot(dxRaw, dzRaw);
    if (L < 1e-4) continue;
    const isCut = cutMode !== 'none' && cutIds.has(wall.id);
    if (isCut && cutMode === 'hide') continue;

    const baseH = wall.height ?? scene.settings.wallHeight;
    const visibleH = isCut && cutMode === 'lower' ? baseH * LOWERED_SCALE : baseH;
    const dx = dxRaw / L;
    const dz = dzRaw / L;
    const halfT = wall.thickness / 2;

    for (const side of [1, -1] as const) {
      const nx = -dz * side;
      const nz = dx * side;
      const denom = D.x * nx + D.z * nz;
      if (denom >= -1e-6) continue; // backface or parallel

      const p0x = wall.a.x + nx * halfT;
      const p0z = wall.a.y + nz * halfT;
      const s = ((p0x - O.x) * nx + (p0z - O.z) * nz) / denom;
      if (s <= 0.05) continue;
      if (bestWall && s >= bestWall.s) continue;

      const hx = O.x + s * D.x;
      const hy = O.y + s * D.y;
      const hz = O.z + s * D.z;
      if (hy < -0.02 || hy > visibleH + 0.02) continue;

      const along = (hx - wall.a.x) * dx + (hz - wall.a.y) * dz;
      if (along < -halfT || along > L + halfT) continue;

      const t = L >= dims.width ? Math.max(dims.width / 2, Math.min(L - dims.width / 2, along)) : L / 2;
      const gap = halfT + dims.depth / 2 + 0.005;
      bestWall = {
        s,
        position: { x: wall.a.x + dx * t + nx * gap, y: wall.a.y + dz * t + nz * gap },
        rotation: Math.atan2(-nx, nz),
        hitY: hy,
        baseH,
      };
    }
  }

  let floorHit: { s: number; x: number; z: number } | null = null;
  if (D.y < -1e-6) {
    const s = -O.y / D.y;
    if (s > 0.05 && s < 200) {
      floorHit = { s, x: O.x + s * D.x, z: O.z + s * D.z };
    }
  }

  if (opts.wallMount) {
    if (bestWall) {
      const maxElev = Math.max(0, bestWall.baseH - dims.height);
      const elevation = Math.max(0, Math.min(maxElev, bestWall.hitY - dims.height / 2));
      return { position: bestWall.position, rotation: bestWall.rotation, elevation, surface: 'wall' };
    }
    if (floorHit) {
      const snapped = snapFurniture({ position: { x: floorHit.x, y: floorHit.z }, rotation: 0, dims }, scene, { orient: true });
      return { position: snapped.position, rotation: snapped.rotation, elevation: opts.defaultElevation, surface: 'floor' };
    }
    return null;
  }

  if (floorHit && (!bestWall || floorHit.s <= bestWall.s)) {
    const snapped = snapFurniture({ position: { x: floorHit.x, y: floorHit.z }, rotation: 0, dims }, scene, { orient: true });
    return { position: snapped.position, rotation: snapped.rotation, elevation: opts.defaultElevation, surface: 'floor' };
  }
  if (bestWall) {
    return { position: bestWall.position, rotation: bestWall.rotation, elevation: opts.defaultElevation, surface: 'wall' };
  }
  return null;
}

export type NudgeDir = 'left' | 'right' | 'up' | 'down';

/**
 * Computes the next position / elevation when nudging a furniture item from
 * the 3D preview camera's perspective:
 * - Wall-mounted items slide left/right along their wall (visually matching the
 *   camera's horizontal axis) and move up/down in elevation.
 * - Floor items slide on the horizontal XZ plane aligned with the camera.
 */
export function nudgeFurniture(
  item: { position: Vec2; rotation: number; elevation: number; dims: Dimensions },
  dir: NudgeDir,
  stepMeters: number,
  opts: { wallMount: boolean; wallHeight: number; cameraMatrix?: number[] },
): { position: Vec2; elevation: number } {
  let rx = 1;
  let rz = 0;
  let fx = 0;
  let fz = -1;
  const m = opts.cameraMatrix;
  if (m && m.length === 16) {
    const rLen = Math.hypot(m[0], m[2]);
    if (rLen > 1e-4) {
      rx = m[0] / rLen;
      rz = m[2] / rLen;
    }
    const fLen = Math.hypot(-m[8], -m[10]);
    if (fLen > 1e-4) {
      fx = -m[8] / fLen;
      fz = -m[10] / fLen;
    } else {
      fx = rz;
      fz = -rx;
    }
  }

  if (opts.wallMount) {
    if (dir === 'up' || dir === 'down') {
      const maxElev = Math.max(0, opts.wallHeight - item.dims.height);
      const delta = dir === 'up' ? stepMeters : -stepMeters;
      return {
        position: { ...item.position },
        elevation: Math.max(0, Math.min(maxElev, item.elevation + delta)),
      };
    }
    let tx = Math.cos(item.rotation);
    let tz = Math.sin(item.rotation);
    if (tx * rx + tz * rz < 0) {
      tx = -tx;
      tz = -tz;
    }
    const sign = dir === 'right' ? 1 : -1;
    return {
      position: { x: item.position.x + tx * stepMeters * sign, y: item.position.y + tz * stepMeters * sign },
      elevation: item.elevation,
    };
  }

  const dx = dir === 'left' ? -rx : dir === 'right' ? rx : dir === 'up' ? fx : -fx;
  const dz = dir === 'left' ? -rz : dir === 'right' ? rz : dir === 'up' ? fz : -fz;
  return {
    position: { x: item.position.x + dx * stepMeters, y: item.position.y + dz * stepMeters },
    elevation: item.elevation,
  };
}
