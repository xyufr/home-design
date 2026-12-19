import * as THREE from 'three';
import { mergeAndDispose } from './sharedGeometries';
import {
  contactShadowMaterial,
  fabricTileMeters,
  sofaAccentMaterial,
  sofaFabricMaterial,
  sofaOakMaterial,
  sofaPipingMaterial,
  sofaPlinthMaterial,
  type FabricPreset,
} from './furnitureMaterials';
import { NO_EXPORT } from './exportGlb';
import type { Dimensions } from '../types/scene';

/**
 * High-craft procedural 3D sofa geometry builders (pure Three.js, zero React).
 *
 * Shared identically by:
 *  - `src/components/FurnitureModels.tsx` (live 3D editor & Render Studio)
 *  - `src/lib/thumbnailRenderer.ts` (standalone 512×512 WebP studio thumbnails)
 *
 * Local coordinate convention (matches all house furniture):
 *  - Origin (0, 0, 0) at bottom centre of the footprint (y = 0 is the floor)
 *  - Width along X (−w/2 … +w/2), Depth along Z (−d/2 back … +d/2 front)
 *  - Front faces +Z
 */

export interface ContactShadowRect {
  x: number;
  z: number;
  w: number;
  d: number;
  opacity: number;
}

export interface SofaMeshBundle {
  /** All main upholstered parts (frame, armrests, seat & back cushions) merged into 1 draw call */
  fabric: THREE.BufferGeometry;
  /** Piping / welt cord seams along cushion & armrest edges merged into 1 draw call */
  piping: THREE.BufferGeometry;
  /** Decorative throw / lumbar pillows merged into 1 draw call (null if none) */
  accent: THREE.BufferGeometry | null;
  /** Solid tapered oak legs or recessed plinth base merged into 1 draw call */
  base: THREE.BufferGeometry;
  baseKind: 'oak' | 'plinth';
  /** Soft ground contact shadow decals beneath the piece */
  shadows: ContactShadowRect[];
}

export type UpgradedSofaId = 'sofa-3' | 'sofa-2' | 'corner-sofa' | 'armchair';

export function fabricPresetForSofa(kind: 'sofa' | 'cornerSofa' | 'armchair', seats = 3): FabricPreset {
  if (kind === 'armchair') return 'boucle';
  if (kind === 'cornerSofa') return 'wool';
  return seats <= 2 ? 'melange' : 'linen';
}

/* ────────────────────── geometry helpers ────────────────────── */

/**
 * Averages vertex normals across coincident positions so BoxGeometry-derived
 * cushions shade smoothly around every rounded edge and corner with zero seam crease.
 */
export function smoothNormalsAcrossSeams(geo: THREE.BufferGeometry) {
  geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const accum = new Map<string, [number, number, number]>();
  const keyOf = (i: number) =>
    `${Math.round(pos.getX(i) * 20000)}|${Math.round(pos.getY(i) * 20000)}|${Math.round(pos.getZ(i) * 20000)}`;

  for (let i = 0; i < pos.count; i++) {
    const k = keyOf(i);
    let a = accum.get(k);
    if (!a) {
      a = [0, 0, 0];
      accum.set(k, a);
    }
    a[0] += norm.getX(i);
    a[1] += norm.getY(i);
    a[2] += norm.getZ(i);
  }
  for (const a of accum.values()) {
    const len = Math.hypot(a[0], a[1], a[2]) || 1;
    a[0] /= len;
    a[1] /= len;
    a[2] /= len;
  }
  for (let i = 0; i < pos.count; i++) {
    const a = accum.get(keyOf(i))!;
    norm.setXYZ(i, a[0], a[1], a[2]);
  }
  norm.needsUpdate = true;
}

/**
 * Projects UVs in real-world metres based on each vertex's dominant normal axis
 * so fabric weave never stretches when a piece is resized.
 */
export function applyWorldUVs(geo: THREE.BufferGeometry, tileMeters: number, offsetU = 0, offsetV = 0) {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const inv = 1 / Math.max(0.05, tileMeters);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    let u: number;
    let v: number;
    if (ay >= ax && ay >= az) {
      u = x * inv + offsetU;
      v = z * inv + offsetV;
    } else if (az >= ax) {
      u = x * inv + offsetU;
      v = y * inv + offsetV;
    } else {
      u = z * inv + offsetU;
      v = y * inv + offsetV;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
}

export function setVertexAO(geo: THREE.BufferGeometry, fn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number) {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const ao = Math.max(0.58, Math.min(1.06, fn(pos.getX(i), pos.getY(i), pos.getZ(i), norm.getX(i), norm.getY(i), norm.getZ(i))));
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export function transformGeo(
  geo: THREE.BufferGeometry,
  pos: [number, number, number],
  rot?: [number, number, number],
): THREE.BufferGeometry {
  if (rot) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    geo.applyMatrix4(m);
  }
  geo.translate(pos[0], pos[1], pos[2]);
  return geo;
}

/* ────────────────────── sculpted cushion & upholstery parts ────────────────────── */

export interface CushionOptions {
  w: number;
  h: number;
  d: number;
  /** corner/edge rounding radius (m) */
  r?: number;
  /** upward pillow crown on top face (m) */
  topCrown?: number;
  /** subtle bottom crown (m) */
  bottomCrown?: number;
  /** subtle outward belly on front/sides (m) */
  sideBulge?: number;
  /** waterfall drop at front top lip (m) */
  frontDrop?: number;
  /** narrows top thickness for realistic back pillows (0–0.45) */
  topTaper?: number;
  /** extra lower-third lumbar fullness on +z face (m) */
  lumbarBulge?: number;
  /** gentle horizontal arch wrapping backward along X (m) */
  curveBack?: number;
  /** subtle perimeter seam pinch (m) */
  seamPinch?: number;
  /** organic micro-wrinkle amplitude near corners/seams (m) */
  wrinkleAmp?: number;
  /** optional vertical stitch channels (normalized x positions in [-1, 1]) */
  channels?: number[];
  /** optional button-tuft dimple locations [u, v] in [-1, 1] on +z face */
  tufts?: [number, number][];
  /** Hanging edge drop on loose bedding, in metres. */
  drape?: number;
  /** grid resolution */
  seg?: [number, number, number];
  /** UV tile size & deterministic seed offset */
  tile?: number;
  seed?: number;
  /** AO darkening controls (0 = none, 0.25 = deep crease) */
  aoBottom?: number;
  aoBack?: number;
  aoLeft?: number;
  aoRight?: number;
  aoTopBoost?: number;
  /** overall brightness multiplier (e.g. 0.94 for lower frame apron) */
  tone?: number;
}

/**
 * Builds an organic upholstered cushion / padded block with rounded superellipsoid
 * bevels, plump pillow crown, waterfall front edge, subtle seam pinch, micro-creases,
 * real-world UVs, and baked crevice ambient occlusion.
 */
export function createSculptedCushion(opts: CushionOptions): THREE.BoxGeometry {
  const {
    w,
    h,
    d,
    r = 0.04,
    topCrown = 0.018,
    bottomCrown = 0.004,
    sideBulge = 0.008,
    frontDrop = 0.012,
    topTaper = 0,
    lumbarBulge = 0,
    curveBack = 0,
    seamPinch = 0.003,
    wrinkleAmp = 0.0022,
    drape = 0,
    channels,
    tufts,
    seg = [12, 5, 10],
    tile = 0.26,
    seed = 0,
    aoBottom = 0.14,
    aoBack = 0.08,
    aoLeft = 0.08,
    aoRight = 0.08,
    aoTopBoost = 0.03,
    tone = 1.0,
  } = opts;

  const hw = Math.max(0.01, w / 2);
  const hh = Math.max(0.01, h / 2);
  const hd = Math.max(0.01, d / 2);
  const rad = Math.max(0.003, Math.min(r, hw * 0.65, hh * 0.65, hd * 0.65));

  const geo = new THREE.BoxGeometry(w, h, d, seg[0], seg[1], seg[2]);
  const pos = geo.getAttribute('position');

  const ix = Math.max(0.0001, hw - rad);
  const iy = Math.max(0.0001, hh - rad);
  const iz = Math.max(0.0001, hd - rad);

  // Concentrate samples at the rolled edge. Shared vertices on adjacent
  // faces get the same warp, so existing cushion seams stay watertight.
  const roll = (v: number, half: number) => v * (1 + 0.32 * (1 - (v / half) ** 2));
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x = roll(x, hw);
    y = roll(y, hh);
    z = roll(z, hd);
    const nx = x / hw; // [-1, 1]
    const ny = y / hh; // [-1, 1]
    const nz = z / hd; // [-1, 1]

    // 1. Project onto rounded-box (Minkowski sum of inner box + sphere of radius `rad`)
    const cx = Math.max(-ix, Math.min(ix, x));
    const cy = Math.max(-iy, Math.min(iy, y));
    const cz = Math.max(-iz, Math.min(iz, z));
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 1e-6) {
      const s = rad / dist;
      x = cx + dx * s;
      y = cy + dy * s;
      z = cz + dz * s;
    }

    // 2. Plump pillow crown on top and subtle roundness on bottom
    const domeXZ = Math.cos(nx * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5);
    const domeXY = Math.cos(nx * Math.PI * 0.5) * Math.cos(ny * Math.PI * 0.5);
    const domeYZ = Math.cos(ny * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5);

    if (ny > 0) {
      y += topCrown * domeXZ * Math.pow(Math.max(0, ny), 0.7);
    } else {
      y -= bottomCrown * domeXZ * Math.pow(Math.max(0, -ny), 0.7);
    }

    // 3. Soft side / front belly bulge
    z += Math.sign(nz) * sideBulge * domeXY * Math.abs(nz);
    x += Math.sign(nx) * sideBulge * 0.65 * domeYZ * Math.abs(nx);

    // 4. Waterfall front-top edge for comfortable knee support
    if (frontDrop > 0 && nz > 0.35 && ny > 0) {
      const f = (nz - 0.35) / 0.65;
      y -= frontDrop * f * f * ny;
    }

    // 5. Back pillow top taper & lower-third lumbar fullness
    if (topTaper > 0) {
      const up = (ny + 1) * 0.5; // 0 at bottom, 1 at top
      const taper = 1 - topTaper * up * up;
      z *= taper;
    }
    if (lumbarBulge > 0 && nz > 0) {
      const lumBand = Math.exp(-Math.pow((ny + 0.25) / 0.55, 2));
      z += lumbarBulge * lumBand * Math.cos(nx * Math.PI * 0.48) * nz;
    }
    if (curveBack !== 0) {
      z -= curveBack * (nx * nx);
    }

    // 6. Subtle pinched perimeter seam + organic fabric tension wrinkles near corners
    const edgeBand = Math.exp(-Math.pow((Math.abs(ny) - 0.78) / 0.16, 2));
    const perim = Math.max(Math.abs(nx), Math.abs(nz));
    if (seamPinch > 0 && perim > 0.72) {
      const pf = (perim - 0.72) / 0.28;
      x -= Math.sign(nx) * seamPinch * edgeBand * pf * Math.abs(nx);
      z -= Math.sign(nz) * seamPinch * edgeBand * pf * Math.abs(nz);
    }
    if (wrinkleAmp > 0) {
      const cornerFactor = Math.pow(Math.min(1, Math.hypot(nx, nz) * 0.75), 2);
      const w1 = Math.sin(nx * 11.5 + nz * 7.3 + seed * 3.1) * Math.cos(ny * 5.2 + seed);
      const w2 = Math.sin(nx * 19.0 - nz * 13.7 + seed * 5.7) * 0.45;
      const crease = (w1 + w2) * wrinkleAmp * (0.35 + 0.65 * cornerFactor);
      y += crease * (0.4 + 0.6 * Math.abs(ny));
      z += crease * 0.7 * Math.abs(nz);
    }

    // Bias-cut fabric gathers near the corners and relaxes at the centre.
    if (wrinkleAmp > 0) {
      const tension = Math.pow(Math.abs(nx), 3) * Math.sin(14 * ny + 4 * nx + seed);
      z += wrinkleAmp * 1.65 * tension * nz;
      y += wrinkleAmp * 1.4 * Math.sin(13 * nx + seed + nz * 3) * nz ** 4 * ny;
    }
    if (drape) {
      const fall = nx ** 8;
      const folds = Math.sin(12 * nx + 2.4 * nz + seed) + 0.45 * Math.sin(20 * nx - 3 * nz);
      y += drape * (0.24 * folds * (0.35 + nx * nx) - fall);
      x += drape * 0.11 * Math.sin(nz * 11 + seed) * fall;
    }

    // 7. Optional vertical channel stitching grooves
    if (channels && channels.length > 0 && nz > 0) {
      for (const ch of channels) {
        const g = Math.exp(-Math.pow((nx - ch) / 0.085, 2));
        z -= 0.011 * g * Math.cos(ny * Math.PI * 0.45) * nz;
      }
    }

    // 8. Optional button-tuft dimples on front (+z) face
    if (tufts && tufts.length > 0 && nz > 0.2) {
      for (const [tu, tv] of tufts) {
        const d2 = (nx - tu) * (nx - tu) * 2.2 + (ny - tv) * (ny - tv) * 2.2;
        const dimple = Math.exp(-d2 / 0.032);
        z -= 0.022 * dimple * nz;
      }
    }

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;

  smoothNormalsAcrossSeams(geo);
  applyWorldUVs(geo, tile, (seed * 0.37) % 1, (seed * 0.53) % 1);

  // Baked vertex AO for crevice depth & realistic upholstery volume
  setVertexAO(geo, (x, y, z, _nx, ny, nz) => {
    const ux = Math.max(-1, Math.min(1, x / hw));
    const uy = Math.max(-1, Math.min(1, y / hh));
    const uz = Math.max(-1, Math.min(1, z / hd));
    let ao = tone;
    if (seamPinch > 0) {
      const seam = (Math.abs(uy) - 0.78) / 0.115;
      ao -= 0.12 * Math.exp(-seam * seam) * Math.max(Math.abs(ux), Math.abs(uz)) ** 5;
    }
    // Darker underside & lower edge
    if (uy < 0) ao -= aoBottom * Math.pow(Math.max(0, -uy), 1.3);
    // Subtle top crown highlight
    if (ny > 0.35) ao += aoTopBoost * ny * Math.cos(ux * Math.PI * 0.45) * Math.cos(uz * Math.PI * 0.45);
    // Crevice darkening along back and left/right cushion gaps
    if (uz < -0.35) ao -= aoBack * Math.pow(Math.max(0, (-uz - 0.35) / 0.65), 1.4);
    if (ux < -0.45) ao -= aoLeft * Math.pow(Math.max(0, (-ux - 0.45) / 0.55), 1.5);
    if (ux > 0.45) ao -= aoRight * Math.pow(Math.max(0, (ux - 0.45) / 0.55), 1.5);
    // Subtle darkening inside tuft dimples or stitched channels
    if (channels && nz > 0.2) {
      for (const ch of channels) {
        ao -= 0.09 * Math.exp(-Math.pow((ux - ch) / 0.075, 2));
      }
    }
    if (tufts && nz > 0.2) {
      for (const [tu, tv] of tufts) {
        const d2 = (ux - tu) * (ux - tu) * 2.2 + (uy - tv) * (uy - tv) * 2.2;
        ao -= 0.16 * Math.exp(-d2 / 0.028);
      }
    }
    return ao;
  });

  return geo;
}

/**
 * Generates a lightweight closed tubular piping / welt cord around a rounded rectangle
 * in the XZ plane (horizontal cushion seam) or XY plane (vertical front armrest seam).
 */
export function createPipingLoop(opts: {
  w: number;
  d: number;
  cornerR: number;
  tubeR?: number;
  plane?: 'xz' | 'xy' | 'zy';
  archY?: number;
  curveOut?: number;
  tile?: number;
}): THREE.BufferGeometry {
  const { w, d, cornerR, tubeR = 0.0055, plane = 'xz', archY = 0, curveOut = 0, tile = 0.26 } = opts;
  const hw = Math.max(0.01, w / 2);
  const hd = Math.max(0.01, d / 2);
  const cr = Math.max(0.004, Math.min(cornerR, hw * 0.7, hd * 0.7));

  // Build rounded rectangle 2D path (4 corners × 4 arc steps = 20 loop points)
  const pts2: [number, number][] = [];
  const corners: [number, number, number][] = [
    [hw - cr, hd - cr, 0],
    [-(hw - cr), hd - cr, Math.PI * 0.5],
    [-(hw - cr), -(hd - cr), Math.PI],
    [hw - cr, -(hd - cr), Math.PI * 1.5],
  ];
  const arcSeg = 4;
  for (const [cx, cz, a0] of corners) {
    for (let s = 0; s <= arcSeg; s++) {
      const a = a0 + (s / arcSeg) * (Math.PI * 0.5);
      pts2.push([cx + Math.cos(a) * cr, cz + Math.sin(a) * cr]);
    }
  }

  const points = pts2.map(([a, b]) => {
    const arch = archY * (1 - (a / hw) ** 2) * (1 - (b / hd) ** 2);
    const curve = curveOut * (a / hw) * (a / hw);
    if (plane === 'xz') return new THREE.Vector3(a, arch, b);
    if (plane === 'xy') return new THREE.Vector3(a, b, arch + curve);
    return new THREE.Vector3(arch + curve, b, a);
  });
  const up = plane === 'xz' ? new THREE.Vector3(0, 1, 0) : plane === 'xy' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  return sweepPiping(points, up, tubeR, tile, 4);
}

/** Trace the upholstered top after the waterfall lip, rounding and wrinkles
 * have been applied. The four corners turn within the outermost grid cell. */
export function createSeatPiping(seat: THREE.BoxGeometry, tile: number): THREE.BufferGeometry {
  const { widthSegments: cols, depthSegments: rows } = seat.parameters;
  const start = seat.index!.getX(seat.groups[2].start); // BoxGeometry +Y grid
  const position = seat.getAttribute('position');
  const points: THREE.Vector3[] = [];
  const vertex = (x: number, z: number) =>
    new THREE.Vector3().fromBufferAttribute(position, start + z * (cols + 1) + x);

  // Follow the same triangle diagonal as the fabric, including at the two
  // corners where a quadratic turn crosses both triangles of the cell.
  function turn(x: number, z: number, dx: number, dz: number) {
    const p = vertex(x, z), a = vertex(x + dx, z), b = vertex(x, z + dz);
    const opposite = vertex(x + dx, z + dz);
    for (let step = 1; step < 6; step++) {
      const t = dx === dz ? step / 6 : 1 - step / 6;
      const u = t * t, v = (1 - t) ** 2;
      if (dx === dz) points.push(p.clone().multiplyScalar(1 - u - v).addScaledVector(a, u).addScaledVector(b, v));
      else points.push(p.clone().multiplyScalar(1 - Math.max(u, v))
        .addScaledVector(u > v ? a : b, Math.abs(u - v)).addScaledVector(opposite, Math.min(u, v)));
    }
  }
  turn(0, 0, 1, 1);
  for (let x = 1; x < cols; x++) points.push(vertex(x, 0));
  turn(cols, 0, -1, 1);
  for (let z = 1; z < rows; z++) points.push(vertex(cols, z));
  turn(cols, rows, -1, -1);
  for (let x = cols - 1; x > 0; x--) points.push(vertex(x, rows));
  turn(0, rows, 1, -1);
  for (let z = rows - 1; z > 0; z--) points.push(vertex(0, z));
  return sweepPiping(points, new THREE.Vector3(0, 1, 0), 0.0018, tile, 6);
}

function sweepPiping(points: THREE.Vector3[], up: THREE.Vector3, tubeR: number, tile: number, radial: number) {
  const N = points.length;
  const positions = new Float32Array(N * radial * 3);
  const normals = new Float32Array(N * radial * 3);
  const uvs = new Float32Array(N * radial * 2);
  const colors = new Float32Array(N * radial * 3);
  const indices: number[] = [];

  const tangent = new THREE.Vector3();
  const binorm = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let arcLen = 0;
  for (let i = 0; i < N; i++) {
    const pPrev = points[(i + N - 1) % N];
    const pCur = points[i];
    const pNext = points[(i + 1) % N];
    if (i > 0) arcLen += pCur.distanceTo(pPrev);
    tangent.subVectors(pNext, pPrev);
    if (tangent.lengthSq() < 1e-12) tangent.set(1, 0, 0);
    else tangent.normalize();
    binorm.crossVectors(tangent, up);
    if (binorm.lengthSq() < 1e-12) binorm.set(0, 0, 1);
    else binorm.normalize();
    normal.crossVectors(binorm, tangent).normalize();

    for (let j = 0; j < radial; j++) {
      const theta = (j / radial) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const nx = binorm.x * cos + normal.x * sin;
      const ny = binorm.y * cos + normal.y * sin;
      const nz = binorm.z * cos + normal.z * sin;
      const vi = i * radial + j;
      positions[vi * 3] = pCur.x + nx * tubeR;
      positions[vi * 3 + 1] = pCur.y + ny * tubeR;
      positions[vi * 3 + 2] = pCur.z + nz * tubeR;
      normals[vi * 3] = nx;
      normals[vi * 3 + 1] = ny;
      normals[vi * 3 + 2] = nz;
      uvs[vi * 2] = arcLen / tile;
      uvs[vi * 2 + 1] = (j / radial) * 0.15;
      const ao = 0.88 + 0.08 * Math.max(0, ny);
      colors[vi * 3] = ao;
      colors[vi * 3 + 1] = ao;
      colors[vi * 3 + 2] = ao;
    }

    const iNext = (i + 1) % N;
    for (let j = 0; j < radial; j++) {
      const jNext = (j + 1) % radial;
      const a = i * radial + j;
      const b = iNext * radial + j;
      const c = iNext * radial + jNext;
      const dIdx = i * radial + jNext;
      indices.push(a, b, c, a, c, dIdx);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a gently flared, soft-topped Scandinavian armrest.
 * `side` is -1 for left arm, +1 for right arm (flares slightly outward on outer face).
 */
function createSculptedArmrest(opts: {
  w: number;
  h: number;
  d: number;
  side: -1 | 1;
  flare?: number;
  r?: number;
  tile?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const { w, h, d, side, flare = 0.018, r = 0.036, tile = 0.26, seed = 0 } = opts;
  const geo = createSculptedCushion({
    w,
    h,
    d,
    r,
    topCrown: 0.014,
    bottomCrown: 0.002,
    sideBulge: 0.005,
    frontDrop: 0.006,
    seamPinch: 0.002,
    wrinkleAmp: 0.001,
    seg: [6, 6, 10],
    tile,
    seed,
    aoBottom: 0.18,
    aoBack: 0.06,
    // Inner face where seat/back cushions press against the arm gets soft shadow
    aoLeft: side === 1 ? 0.14 : 0.03,
    aoRight: side === -1 ? 0.14 : 0.03,
    aoTopBoost: 0.03,
    tone: 0.985,
  });

  // Gentle outward flare toward top & sleek taper toward bottom
  if (flare !== 0) {
    const pos = geo.getAttribute('position');
    const hh = h / 2;
    const hw = w / 2;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const up = Math.max(0, Math.min(1, (y + hh) / Math.max(0.01, h))); // 0 bottom .. 1 top
      const outer = (x * side) / Math.max(0.01, hw); // -1 inner .. +1 outer
      // Slight outward curve on the outer face, and subtle cushion-hugging bevel inside
      const dx = side * flare * Math.pow(up, 1.35) * (0.35 + 0.65 * Math.max(0, outer));
      pos.setX(i, x + dx);
    }
    pos.needsUpdate = true;
    smoothNormalsAcrossSeams(geo);
  }
  return geo;
}

/**
 * Builds a plump, pinched-corner designer throw pillow (square or lumbar).
 */
export function createThrowPillow(opts: {
  w: number;
  h: number;
  d: number;
  tile?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const { w, h, d, tile = 0.26, seed = 7 } = opts;
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const geo = new THREE.BoxGeometry(w, h, d, 20, 18, 5);
  const pos = geo.getAttribute('position');

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / hw;
    const ny = y / hh;
    const nz = z / hd;

    // Pillow thickness tapers sharply toward the stitched edge seam
    const edgeFalloff = Math.cos(nx * Math.PI * 0.48) * Math.cos(ny * Math.PI * 0.48);
    const seamZ = 0.1 + 1.12 * Math.pow(Math.max(0, edgeFalloff), 0.51);
    z *= seamZ;

    // Softly puff center & slightly pinch/ear corners like a real down-filled throw cushion
    const corner = Math.abs(nx) * Math.abs(ny);
    const ear = 1 + 0.045 * Math.pow(corner, 2.2);
    x *= ear;
    y *= ear;
    // Slight soft gravity slouch at top center ("karate chop" subtle dip)
    if (ny > 0.5) {
      y -= 0.016 * Math.cos(nx * Math.PI * 0.5) * Math.pow(Math.max(0, (ny - 0.5) / 0.5), 1.4);
    }
    // Organic fabric ripples radiating from corners
    const ripple = Math.sin(nx * 9.5 + ny * 8.1 + seed) * 0.0028 * (0.4 + 0.6 * corner);
    const tuck = Math.exp(-((nx * nx) / 0.045)) * Math.max(0, ny) ** 3;
    const gather = Math.sin(17 * nx + 3 * ny + seed) * ny ** 4;
    const pleat = Math.sin(25 * ny + seed + nx * 8) * nx ** 6 * (1 - ny * ny);
    z += 0.008 * pleat * nz + ripple * nz + (0.007 * gather - hd * 0.24 * tuck) * nz;
    y -= 0.012 * tuck;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  smoothNormalsAcrossSeams(geo);
  applyWorldUVs(geo, tile, 0.21 + seed * 0.13, 0.17 + seed * 0.19);
  setVertexAO(geo, (x, y, _z, _nx, ny) => {
    const uy = Math.max(-1, Math.min(1, y / hh));
    const ux = Math.max(-1, Math.min(1, x / hw));
    let ao = 0.99;
    if (uy < -0.2) ao -= 0.16 * Math.pow(Math.max(0, (-uy - 0.2) / 0.8), 1.4);
    if (ny > 0.2) ao += 0.03 * ny * (1 - 0.5 * Math.abs(ux));
    return ao;
  });
  return geo;
}

/** Turned, splayed solid tapered wooden leg with top contact shadow AO. */
export function createTaperedLeg(opts: {
  x: number;
  z: number;
  h: number;
  rTop: number;
  rBottom: number;
  splayX?: number;
  splayZ?: number;
}): THREE.BufferGeometry {
  const { x, z, h, rTop, rBottom, splayX = 0, splayZ = 0 } = opts;
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, 12, 3, false);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  // Scale UVs along vertical wood grain
  for (let i = 0; i < pos.count; i++) {
    // Turn the shoulder below the apron and ease the foot at the floor.
    const t = pos.getY(i) / h + 0.5;
    const f = t < 0.05 ? 0.93 : t > 0.6 && t < 0.9 ? 1.055 : 1;
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i), pos.getZ(i) * f);
    uv.setXY(i, uv.getX(i) * 0.35, (pos.getY(i) / 0.45) + 0.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  setVertexAO(geo, (_vx, vy) => {
    const t = Math.max(0, Math.min(1, (vy + h / 2) / Math.max(0.01, h))); // 0 bottom .. 1 top
    // Darken upper joint under the sofa frame and tiny bottom floor contact
    if (t > 0.65) return 0.96 - 0.24 * Math.pow(Math.max(0, (t - 0.65) / 0.35), 1.4);
    if (t < 0.12) return 0.86 + 0.1 * (t / 0.12);
    return 0.97;
  });
  // Slight outward splay angle (radians)
  if (splayX !== 0 || splayZ !== 0) {
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(splayZ, 0, -splayX)));
  }
  geo.translate(x, h / 2, z);
  return geo;
}

/** Simple matte recessed plinth block with subtle bevel & vertex AO. */
export function createPlinthBlock(w: number, h: number, d: number, x: number, z: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, 2, 1, 2);
  setVertexAO(geo, (_vx, vy) => (vy > 0 ? 0.72 : 0.84));
  geo.translate(x, h / 2, z);
  return geo;
}

/* ────────────────────── 1 & 2. 3-Seat & 2-Seat Modern Scandinavian Sofa ────────────────────── */

export function buildSofaBundle(w: number, d: number, h: number, seats: number): SofaMeshBundle {
  const preset = fabricPresetForSofa('sofa', seats);
  const tile = fabricTileMeters(preset);

  const legH = Math.min(0.135, Math.max(0.085, h * 0.145));
  const armW = Math.min(0.165, Math.max(0.095, w * (seats >= 3 ? 0.075 : 0.092)));
  const baseH = Math.min(0.155, Math.max(0.11, h * 0.185));
  const backFrameT = Math.min(0.16, Math.max(0.1, d * 0.175));
  const cushionH = Math.min(0.16, Math.max(0.115, h * 0.195));
  const seatTop = legH + baseH + cushionH;
  const armTop = Math.min(h - 0.14, Math.max(seatTop + 0.12, legH + baseH + 0.31));
  const backFrameTop = Math.min(h - 0.08, seatTop + (h - seatTop) * 0.76);

  const innerW = Math.max(0.4, w - 2 * armW);
  const gap = 0.012; // visible realistic gap between cushions
  const sw = (innerW - gap * (seats + 1)) / seats;
  const seatD = Math.max(0.42, d - backFrameT - 0.02);
  const seatZ = d / 2 - seatD / 2 - 0.008;
  const backH = Math.max(0.24, h - seatTop + 0.015);
  const backD = Math.min(0.185, Math.max(0.12, d * 0.2));
  const backZ = -d / 2 + backFrameT + backD * 0.42;

  const fabricParts: THREE.BufferGeometry[] = [];
  const pipingParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];
  const baseParts: THREE.BufferGeometry[] = [];

  // 1. Slim upholstered base rail / platform
  const deckGeo = createSculptedCushion({
    w: innerW + 0.02,
    h: baseH,
    d: d - 0.025,
    r: 0.022,
    topCrown: 0.002,
    bottomCrown: 0.003,
    sideBulge: 0.003,
    frontDrop: 0,
    seamPinch: 0.002,
    wrinkleAmp: 0.0008,
    seg: [8, 3, 6],
    tile,
    seed: 1,
    aoBottom: 0.24,
    aoBack: 0.08,
    aoLeft: 0.06,
    aoRight: 0.06,
    aoTopBoost: -0.06, // shadowed under seat cushions
    tone: 0.94,
  });
  fabricParts.push(transformGeo(deckGeo, [0, legH + baseH / 2, -0.004]));

  // Subtle piping along the front base rail bottom seam
  const baseFrontPipe = createPipingLoop({
    w: innerW + 0.01,
    d: d - 0.032,
    cornerR: 0.022,
    tubeR: 0.0045,
    plane: 'xz',
    tile,
  });
  pipingParts.push(transformGeo(baseFrontPipe, [0, legH + 0.018, -0.004]));

  // 2. Sculpted outer back shell (clean tailored rear so sofa looks great floating in a room!)
  const backShellH = Math.max(0.22, backFrameTop - legH - baseH * 0.35);
  const backShellGeo = createSculptedCushion({
    w: innerW + armW * 0.6,
    h: backShellH,
    d: backFrameT,
    r: 0.034,
    topCrown: 0.008,
    bottomCrown: 0.002,
    sideBulge: 0.004,
    frontDrop: 0,
    topTaper: 0.16,
    wrinkleAmp: 0.0008,
    seg: [10, 5, 4],
    tile,
    seed: 2,
    aoBottom: 0.18,
    aoBack: 0.04,
    aoLeft: 0.06,
    aoRight: 0.06,
    tone: 0.955,
  });
  fabricParts.push(transformGeo(backShellGeo, [0, legH + baseH * 0.35 + backShellH / 2, -d / 2 + backFrameT / 2 + 0.005], [-0.04, 0, 0]));

  // 3. Sculpted gently flared Scandinavian armrests + front seam piping
  const armH = Math.max(0.2, armTop - legH);
  const armD = d - 0.012;
  for (const side of [-1, 1] as const) {
    const ax = side * (w / 2 - armW / 2 - 0.008);
    const ay = legH + armH / 2;
    const armGeo = createSculptedArmrest({
      w: armW,
      h: armH,
      d: armD,
      side,
      flare: Math.min(0.016, armW * 0.11),
      r: Math.min(0.042, armW * 0.32),
      tile,
      seed: side < 0 ? 3 : 4,
    });
    fabricParts.push(transformGeo(armGeo, [ax, ay, -0.004]));

    // Front face welt piping nestled cleanly on the rounded armrest front bolster
    const armPipe = createPipingLoop({
      w: armW * 0.74,
      d: armH * 0.84,
      cornerR: Math.min(0.032, armW * 0.26),
      tubeR: 0.0042,
      plane: 'xy',
      tile,
    });
    pipingParts.push(transformGeo(armPipe, [ax + side * 0.003, ay + 0.004, armD / 2 - 0.012]));
  }

  // 4. Plump individual seat cushions & contoured reclined back cushions with real gaps & piping
  for (let i = 0; i < seats; i++) {
    const cx = -innerW / 2 + gap * (i + 1) + sw * (i + 0.5);

    // Seat cushion
    const seatGeo = createSculptedCushion({
      w: sw,
      h: cushionH,
      d: seatD,
      r: 0.036,
      topCrown: 0.022,
      bottomCrown: 0.005,
      sideBulge: 0.008,
      frontDrop: 0.014,
      seamPinch: 0.0012,
      wrinkleAmp: 0.0007,
      seg: [12, 8, 10],
      tile,
      seed: 10 + i * 7,
      aoBottom: 0.2,
      aoBack: 0.18,
      aoLeft: 0.13,
      aoRight: 0.13,
      aoTopBoost: 0.04,
    });
    fabricParts.push(transformGeo(seatGeo, [cx, legH + baseH + cushionH / 2 - 0.006, seatZ]));
    pipingParts.push(createSeatPiping(seatGeo, tile));

    // Contoured reclined back cushion (tapered toward top, plush lumbar, subtle vertical stitch dimple)
    const bcW = sw - 0.008;
    const backGeo = createSculptedCushion({
      w: bcW,
      h: backH,
      d: backD,
      r: 0.052,
      topCrown: 0.012,
      bottomCrown: 0.008,
      sideBulge: 0.014,
      frontDrop: 0,
      topTaper: 0.28,
      lumbarBulge: 0.024,
      curveBack: 0.01,
      seamPinch: 0.004,
      wrinkleAmp: 0.0032,
      tufts: bcW > 0.52 ? [[-0.28, 0.06], [0.28, 0.06]] : [[0, 0.06]],
      seg: [12, 8, 5],
      tile,
      seed: 30 + i * 11,
      aoBottom: 0.22,
      aoBack: 0.1,
      aoLeft: 0.11,
      aoRight: 0.11,
      aoTopBoost: 0.035,
    });
    fabricParts.push(transformGeo(backGeo, [cx, seatTop + backH * 0.45, backZ], [-0.15, 0, 0]));

    // Perimeter piping along the silhouette seam of each back cushion
    const backPipe = createPipingLoop({
      w: bcW - 0.004,
      d: backH - 0.006,
      cornerR: 0.05,
      tubeR: 0.0046,
      plane: 'xy',
      curveOut: -0.01,
      tile,
    });
    pipingParts.push(transformGeo(backPipe, [cx, seatTop + backH * 0.45, backZ + 0.008], [-0.15, 0, 0]));
  }

  // 5. Designer throw pillows resting naturally at the seat/arm corners (2 on 3-seat, 1 on 2-seat)
  const pillowSides = seats >= 3 ? ([-1, 1] as const) : ([1] as const);
  const pSize = Math.min(0.41, Math.max(0.32, innerW * 0.23));
  for (const side of pillowSides) {
    const px = side * (innerW / 2 - pSize * 0.44);
    const py = seatTop + pSize * 0.44;
    const pz = backZ + backD * 0.78 + 0.03;
    const pillow = createThrowPillow({ w: pSize, h: pSize * 0.94, d: 0.135, tile, seed: side < 0 ? 51 : 67 });
    accentParts.push(transformGeo(pillow, [px, py, pz], [-0.18, -side * 0.48, side * 0.07]));
  }

  // 6. Four splayed solid tapered oak legs (+ center support leg for very wide 3+ seaters)
  const insetX = Math.min(0.11, w * 0.075);
  const insetZ = Math.min(0.1, d * 0.12);
  const lx = w / 2 - insetX;
  const lz = d / 2 - insetZ;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      baseParts.push(
        createTaperedLeg({
          x: sx * lx,
          z: sz * lz,
          h: legH + 0.012,
          rTop: 0.023,
          rBottom: 0.014,
          splayX: sx * 0.085,
          splayZ: sz * 0.065,
        }),
      );
    }
  }
  if (w >= 2.0) {
    baseParts.push(
      createTaperedLeg({
        x: 0,
        z: -0.02,
        h: legH + 0.01,
        rTop: 0.018,
        rBottom: 0.013,
      }),
    );
  }

  return {
    fabric: mergeAndDispose(fabricParts),
    piping: mergeAndDispose(pipingParts),
    accent: accentParts.length ? mergeAndDispose(accentParts) : null,
    base: mergeAndDispose(baseParts),
    baseKind: 'oak',
    shadows: [{ x: 0, z: 0, w: w + 0.26, d: d + 0.24, opacity: 0.56 }],
  };
}

/* ────────────────────── 3. L-Shaped Corner Sofa-Bed (Left / Right Chaise) ────────────────────── */

export function buildCornerSofaBundle(w: number, d: number, h: number, chaise: 'left' | 'right' = 'right'): SofaMeshBundle {
  const preset = fabricPresetForSofa('cornerSofa');
  const tile = fabricTileMeters(preset);
  // Mirror coordinates natively when chaise === 'left' so winding/normals stay 100% outward-positive
  const m = chaise === 'left' ? -1 : 1;

  const plinthH = 0.034;
  const armW = Math.min(0.19, Math.max(0.11, w * 0.082));
  const mainD = Math.min(d * 0.72, Math.max(0.76, Math.min(d, 0.94)));
  const chaiseW = Math.min(0.92, Math.max(0.62, w * 0.38));
  const backFrameT = Math.min(0.18, Math.max(0.11, mainD * 0.19));
  const baseTop = Math.min(0.35, Math.max(0.24, h * 0.39));
  const cushionH = Math.min(0.135, Math.max(0.1, h * 0.155));
  const seatTop = baseTop + cushionH;
  const chaiseTop = seatTop - 0.008;
  const lidH = Math.min(0.115, Math.max(0.08, cushionH * 0.88));
  const armTop = Math.max(seatTop + 0.1, Math.min(h - 0.16, 0.65));
  const backFrameTop = h - 0.11;
  const backH = Math.max(0.25, h - seatTop + 0.02);

  // Unmirrored coordinates (chaise on +X side); multiplied by `m` when placing
  const mainL = -w / 2 + armW;
  const mainR = w / 2 - chaiseW;
  const mainW = Math.max(0.5, mainR - mainL);
  const mainMidX = (mainL + mainR) / 2;
  const seats = Math.max(1, Math.round(mainW / 0.72));
  const gap = 0.012;
  const sw = (mainW - gap * (seats + 1)) / seats;

  const chaiseX = (mainR + w / 2) / 2;
  const mainSeatD = Math.max(0.42, mainD - backFrameT - 0.016);
  const mainZ = -d / 2 + backFrameT + mainSeatD / 2 + 0.008;
  const backD = Math.min(0.2, Math.max(0.13, mainD * 0.21));
  const backZ = -d / 2 + backFrameT + backD * 0.44;
  const chaiseBackW = Math.max(0.25, chaiseW - armW);
  const chaiseArmD = Math.max(0.45, mainD - 0.04);

  const fabricParts: THREE.BufferGeometry[] = [];
  const pipingParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];
  const baseParts: THREE.BufferGeometry[] = [];

  // 1. Recessed matte plinths (main run + chaise run)
  baseParts.push(createPlinthBlock(w - 0.09, plinthH, mainD - 0.09, 0, -d / 2 + mainD / 2));
  baseParts.push(createPlinthBlock(chaiseW - 0.09, plinthH, d - 0.09, m * chaiseX, 0));

  // 2. Upholstered outer back frame
  const backFrameH = Math.max(0.28, backFrameTop - plinthH);
  const backFrameGeo = createSculptedCushion({
    w: w - 2 * armW + 0.06,
    h: backFrameH,
    d: backFrameT,
    r: 0.028,
    topCrown: 0.007,
    sideBulge: 0.003,
    topTaper: 0.12,
    wrinkleAmp: 0.0008,
    seg: [12, 5, 4],
    tile,
    seed: 2,
    aoBottom: 0.24,
    aoBack: 0.04,
    tone: 0.94,
  });
  fabricParts.push(transformGeo(backFrameGeo, [0, plinthH + backFrameH / 2, -d / 2 + backFrameT / 2]));

  // 3. Outer (main-side) sculpted track armrest + front piping
  const outerArmH = Math.max(0.26, armTop - plinthH);
  const outerArmX = m * (-w / 2 + armW / 2);
  const outerArmGeo = createSculptedArmrest({
    w: armW,
    h: outerArmH,
    d: mainD,
    side: (-m) as -1 | 1,
    flare: 0.012,
    r: 0.03,
    tile,
    seed: 3,
  });
  fabricParts.push(transformGeo(outerArmGeo, [outerArmX, plinthH + outerArmH / 2, -d / 2 + mainD / 2]));
  pipingParts.push(
    transformGeo(
      createPipingLoop({ w: armW * 0.76, d: outerArmH * 0.86, cornerR: 0.024, tubeR: 0.0042, plane: 'xy', tile }),
      [outerArmX - m * 0.002, plinthH + outerArmH / 2 + 0.004, -d / 2 + mainD - 0.01],
    ),
  );

  // 4. Main-run pull-out sofa-bed base box (with subtle horizontal seam reveal)
  const mainBaseH = Math.max(0.12, baseTop - plinthH - 0.006);
  const mainBaseGeo = createSculptedCushion({
    w: mainW - 0.008,
    h: mainBaseH,
    d: mainSeatD,
    r: 0.018,
    topCrown: 0.002,
    sideBulge: 0.003,
    wrinkleAmp: 0.0008,
    seg: [8, 3, 6],
    tile,
    seed: 4,
    aoBottom: 0.24,
    aoTopBoost: -0.08,
    tone: 0.93,
  });
  fabricParts.push(transformGeo(mainBaseGeo, [m * mainMidX, plinthH + mainBaseH / 2, mainZ]));

  // 5. Storage chaise lower chest + plump lift-top chaise cushion lid with subtle stitched quilting channels
  const chestH = Math.max(0.12, chaiseTop - lidH - plinthH);
  const chestGeo = createSculptedCushion({
    w: chaiseW - 0.016,
    h: chestH,
    d: d - 0.02,
    r: 0.018,
    topCrown: 0.002,
    sideBulge: 0.003,
    wrinkleAmp: 0.0008,
    seg: [8, 3, 10],
    tile,
    seed: 5,
    aoBottom: 0.24,
    aoTopBoost: -0.1,
    tone: 0.925,
  });
  fabricParts.push(transformGeo(chestGeo, [m * chaiseX, plinthH + chestH / 2, 0]));

  // Plump chaise top cushion (with subtle waterfall front lip & piping perimeter)
  const chaiseLidGeo = createSculptedCushion({
    w: chaiseW - 0.006,
    h: lidH,
    d: d - 0.008,
    r: 0.042,
    topCrown: 0.029,
    bottomCrown: 0.004,
    sideBulge: 0.008,
    frontDrop: 0.014,
    seamPinch: 0.0012,
    wrinkleAmp: 0.0007,
    seg: [18, 10, 26],
    tile,
    seed: 6,
    aoBottom: 0.2,
    aoBack: 0.14,
    aoLeft: m > 0 ? 0.12 : 0.04,
    aoRight: m > 0 ? 0.04 : 0.12,
    aoTopBoost: 0.04,
  });
  fabricParts.push(transformGeo(chaiseLidGeo, [m * chaiseX, chaiseTop - lidH / 2, 0]));
  pipingParts.push(createSeatPiping(chaiseLidGeo, tile));

  // 6. Chaise-side sculpted armrest (sits cleanly on the rear portion of the chaise)
  const chaiseArmH = Math.max(0.14, armTop - chaiseTop + 0.02);
  const chaiseArmX = m * (w / 2 - armW / 2);
  const chaiseArmGeo = createSculptedArmrest({
    w: armW,
    h: chaiseArmH,
    d: chaiseArmD,
    side: m as -1 | 1,
    flare: 0.01,
    r: 0.028,
    tile,
    seed: 7,
  });
  fabricParts.push(transformGeo(chaiseArmGeo, [chaiseArmX, chaiseTop - 0.015 + chaiseArmH / 2, -d / 2 + chaiseArmD / 2]));
  pipingParts.push(
    transformGeo(
      createPipingLoop({ w: armW * 0.76, d: chaiseArmH * 0.82, cornerR: 0.022, tubeR: 0.004, plane: 'xy', tile }),
      [chaiseArmX + m * 0.002, chaiseTop - 0.012 + chaiseArmH / 2, -d / 2 + chaiseArmD - 0.009],
    ),
  );

  // 7. Main-run plush seat cushions & back cushions with gaps & piping
  for (let i = 0; i < seats; i++) {
    const ux = mainL + gap * (i + 1) + sw * (i + 0.5);
    const cx = m * ux;

    const seatGeo = createSculptedCushion({
      w: sw,
      h: cushionH,
      d: mainSeatD,
      r: 0.043,
      topCrown: 0.027,
      bottomCrown: 0.004,
      sideBulge: 0.008,
      frontDrop: 0.013,
      seamPinch: 0.0012,
      wrinkleAmp: 0.0007,
      seg: [18, 10, 16],
      tile,
      seed: 20 + i * 7,
      aoBottom: 0.2,
      aoBack: 0.18,
      aoLeft: 0.12,
      aoRight: 0.12,
      aoTopBoost: 0.04,
    });
    fabricParts.push(transformGeo(seatGeo, [cx, baseTop + cushionH / 2 - 0.004, mainZ]));
    pipingParts.push(createSeatPiping(seatGeo, tile));

    const bcW = sw - 0.008;
    const backGeo = createSculptedCushion({
      w: bcW,
      h: backH,
      d: backD,
      r: 0.054,
      topCrown: 0.012,
      sideBulge: 0.015,
      topTaper: 0.3,
      lumbarBulge: 0.026,
      curveBack: 0.01,
      seamPinch: 0.004,
      wrinkleAmp: 0.0032,
      tufts: bcW > 0.52 ? [[-0.26, 0.05], [0.26, 0.05]] : [[0, 0.05]],
      seg: [20, 14, 6],
      tile,
      seed: 40 + i * 9,
      aoBottom: 0.22,
      aoBack: 0.1,
      aoLeft: 0.11,
      aoRight: 0.11,
      aoTopBoost: 0.035,
    });
    fabricParts.push(transformGeo(backGeo, [cx, seatTop + backH * 0.45, backZ], [-0.14, 0, 0]));
    pipingParts.push(
      transformGeo(
        createPipingLoop({ w: bcW - 0.004, d: backH - 0.006, cornerR: 0.052, tubeR: 0.0044, plane: 'xy', curveOut: -0.01, tile }),
        [cx, seatTop + backH * 0.45, backZ + 0.008],
        [-0.14, 0, 0],
      ),
    );
  }

  // 8. Chaise back cushion
  if (chaiseBackW > 0.22) {
    const cbx = m * (mainR + chaiseBackW / 2);
    const cbh = Math.max(0.24, h - chaiseTop + 0.015);
    const cbw = chaiseBackW - 0.016;
    const chaiseBackGeo = createSculptedCushion({
      w: cbw,
      h: cbh,
      d: backD,
      r: 0.054,
      topCrown: 0.012,
      sideBulge: 0.015,
      topTaper: 0.3,
      lumbarBulge: 0.026,
      curveBack: 0.01,
      seamPinch: 0.004,
      wrinkleAmp: 0.0032,
      tufts: cbw > 0.5 ? [[-0.25, 0.05], [0.25, 0.05]] : [[0, 0.05]],
      seg: [20, 14, 6],
      tile,
      seed: 71,
      aoBottom: 0.22,
      aoBack: 0.1,
      aoLeft: 0.11,
      aoRight: 0.11,
      aoTopBoost: 0.035,
    });
    fabricParts.push(transformGeo(chaiseBackGeo, [cbx, chaiseTop + cbh * 0.45, backZ], [-0.14, 0, 0]));
    pipingParts.push(
      transformGeo(
        createPipingLoop({ w: cbw - 0.004, d: cbh - 0.006, cornerR: 0.052, tubeR: 0.0044, plane: 'xy', curveOut: -0.01, tile }),
        [cbx, chaiseTop + cbh * 0.45, backZ + 0.008],
        [-0.14, 0, 0],
      ),
    );
  }

  // 9. Two cozy designer throw pillows resting naturally on the seat corners
  const pSize = Math.min(0.4, Math.max(0.3, chaiseBackW * 0.54));
  const cornerPillow = createThrowPillow({ w: pSize, h: pSize * 0.94, d: 0.135, tile, seed: 83 });
  accentParts.push(
    transformGeo(
      cornerPillow,
      [m * (w / 2 - armW - pSize * 0.44), chaiseTop + pSize * 0.43, backZ + backD * 0.8 + 0.03],
      [-0.18, -m * 0.48, m * 0.07],
    ),
  );
  const armPillow = createThrowPillow({ w: pSize * 0.92, h: pSize * 0.88, d: 0.125, tile, seed: 97 });
  accentParts.push(
    transformGeo(
      armPillow,
      [m * (mainL + pSize * 0.44), seatTop + pSize * 0.41, backZ + backD * 0.78 + 0.03],
      [-0.18, m * 0.44, -m * 0.06],
    ),
  );

  // Two overlapping L-shaped contact shadow rectangles
  return {
    fabric: mergeAndDispose(fabricParts),
    piping: mergeAndDispose(pipingParts),
    accent: mergeAndDispose(accentParts),
    base: mergeAndDispose(baseParts),
    baseKind: 'plinth',
    shadows: [
      { x: 0, z: -d / 2 + mainD / 2, w: w + 0.2, d: mainD + 0.2, opacity: 0.48 },
      { x: m * chaiseX, z: 0.04, w: chaiseW + 0.2, d: d + 0.18, opacity: 0.45 },
    ],
  };
}

/* ────────────────────── 4. Modern Scandinavian Armchair ────────────────────── */

export function buildArmchairBundle(w: number, d: number, h: number): SofaMeshBundle {
  const preset = fabricPresetForSofa('armchair');
  const tile = fabricTileMeters(preset);

  const legH = Math.min(0.165, Math.max(0.105, h * 0.18));
  const armW = Math.min(0.125, Math.max(0.08, w * 0.145));
  const baseH = Math.min(0.13, Math.max(0.095, h * 0.15));
  const backT = Math.min(0.145, Math.max(0.095, d * 0.17));
  const cushionH = Math.min(0.155, Math.max(0.115, h * 0.18));
  const seatTop = legH + baseH + cushionH;
  const armTop = Math.min(h - 0.18, Math.max(seatTop + 0.12, legH + baseH + 0.29));
  const innerW = Math.max(0.36, w - 2 * armW);
  const seatD = Math.max(0.4, d - backT - 0.03);
  const seatZ = d / 2 - seatD / 2 - 0.01;
  const backH = Math.max(0.32, h - legH - baseH * 0.55);

  const fabricParts: THREE.BufferGeometry[] = [];
  const pipingParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];
  const baseParts: THREE.BufferGeometry[] = [];

  // 1. Tailored seat deck base
  const deckGeo = createSculptedCushion({
    w: innerW + armW * 0.5,
    h: baseH,
    d: d - 0.04,
    r: 0.024,
    topCrown: 0.002,
    sideBulge: 0.004,
    wrinkleAmp: 0.0008,
    seg: [8, 3, 8],
    tile,
    seed: 1,
    aoBottom: 0.24,
    aoTopBoost: -0.06,
    tone: 0.94,
  });
  fabricParts.push(transformGeo(deckGeo, [0, legH + baseH / 2, -0.006]));

  // 2. Gracefully flared enveloping lounge armrests
  const armH = Math.max(0.2, armTop - legH);
  const armD = d - 0.03;
  for (const side of [-1, 1] as const) {
    const ax = side * (w / 2 - armW / 2 - 0.01);
    const ay = legH + armH / 2;
    const armGeo = createSculptedArmrest({
      w: armW,
      h: armH,
      d: armD,
      side,
      flare: Math.min(0.016, armW * 0.14),
      r: Math.min(0.042, armW * 0.38),
      tile,
      seed: side < 0 ? 3 : 4,
    });
    fabricParts.push(transformGeo(armGeo, [ax, ay, -0.006]));

    pipingParts.push(
      transformGeo(
        createPipingLoop({ w: armW * 0.7, d: armH * 0.82, cornerR: 0.03, tubeR: 0.0038, plane: 'xy', tile }),
        [ax + side * 0.003, ay + 0.004, armD / 2 - 0.012],
      ),
    );
  }

  // 3. Sculpted curved enveloping backrest with subtle vertical channel stitching
  const backGeo = createSculptedCushion({
    w: w - 0.02,
    h: backH,
    d: backT,
    r: 0.056,
    topCrown: 0.024,
    sideBulge: 0.014,
    topTaper: 0.2,
    lumbarBulge: 0.022,
    curveBack: -0.048, // curves forward at sides to embrace the sitter!
    seamPinch: 0.003,
    wrinkleAmp: 0.0022,
    channels: [-0.36, 0, 0.36],
    seg: [14, 10, 5],
    tile,
    seed: 12,
    aoBottom: 0.22,
    aoBack: 0.06,
    aoLeft: 0.05,
    aoRight: 0.05,
    aoTopBoost: 0.04,
  });
  fabricParts.push(transformGeo(backGeo, [0, legH + baseH * 0.55 + backH * 0.48, -d / 2 + backT * 0.56], [-0.13, 0, 0]));

  // Subtle base-rail welt seam on the armchair deck
  pipingParts.push(
    transformGeo(
      createPipingLoop({ w: innerW + armW * 0.4, d: d - 0.046, cornerR: 0.024, tubeR: 0.0042, plane: 'xz', tile }),
      [0, legH + 0.016, -0.006],
    ),
  );

  // 4. Deep plush single seat cushion with waterfall front & top piping
  const seatGeo = createSculptedCushion({
    w: innerW - 0.014,
    h: cushionH,
    d: seatD,
    r: 0.04,
    topCrown: 0.024,
    bottomCrown: 0.006,
    sideBulge: 0.009,
    frontDrop: 0.016,
    seamPinch: 0.0012,
    wrinkleAmp: 0.0007,
    seg: [12, 8, 10],
    tile,
    seed: 23,
    aoBottom: 0.2,
    aoBack: 0.18,
    aoLeft: 0.13,
    aoRight: 0.13,
    aoTopBoost: 0.045,
  });
  fabricParts.push(transformGeo(seatGeo, [0, legH + baseH + cushionH / 2 - 0.006, seatZ]));
  pipingParts.push(createSeatPiping(seatGeo, tile));

  // 5. Cozy rectangular lumbar pillow tucked against the backrest
  const lumbarW = Math.min(0.46, innerW * 0.78);
  const lumbarH = Math.min(0.26, Math.max(0.18, (h - seatTop) * 0.56));
  const lumbar = createThrowPillow({ w: lumbarW, h: lumbarH, d: 0.115, tile, seed: 41 });
  accentParts.push(transformGeo(lumbar, [0, seatTop + lumbarH * 0.48, -d / 2 + backT + 0.09], [-0.22, 0, 0]));

  // 6. Four tall gracefully splayed solid oak tapered legs
  const lx = w / 2 - Math.min(0.1, w * 0.13);
  const lz = d / 2 - Math.min(0.1, d * 0.13);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      baseParts.push(
        createTaperedLeg({
          x: sx * lx,
          z: sz * lz,
          h: legH + 0.012,
          rTop: 0.022,
          rBottom: 0.013,
          splayX: sx * 0.11,
          splayZ: sz * 0.095,
        }),
      );
    }
  }

  return {
    fabric: mergeAndDispose(fabricParts),
    piping: mergeAndDispose(pipingParts),
    accent: mergeAndDispose(accentParts),
    base: mergeAndDispose(baseParts),
    baseKind: 'oak',
    shadows: [{ x: 0, z: 0, w: w + 0.24, d: d + 0.24, opacity: 0.54 }],
  };
}

/**
 * Builds a complete ready-to-render Three.js Group for any of the 4 upgraded sofas.
 * Used directly by the standalone FurnitureThumbnailRenderer so thumbnails are
 * rendered from the exact same 3D geometry and PBR materials as the live editor.
 */
export function buildSofaSceneGroup(opts: {
  kind: 'sofa' | 'cornerSofa' | 'armchair';
  dims: Dimensions;
  color: string;
  chaise?: 'left' | 'right';
  includeContactShadow?: boolean;
}): { group: THREE.Group; dispose: () => void } {
  const { kind, dims, color, chaise = 'right', includeContactShadow = true } = opts;
  const { width: w, depth: d, height: h } = dims;
  const seats = w >= 1.9 ? 3 : w >= 1.2 ? 2 : 1;
  const preset = fabricPresetForSofa(kind, seats);

  const bundle =
    kind === 'sofa'
      ? buildSofaBundle(w, d, h, seats)
      : kind === 'cornerSofa'
        ? buildCornerSofaBundle(w, d, h, chaise)
        : buildArmchairBundle(w, d, h);

  const group = new THREE.Group();
  const shadowGeos: THREE.BufferGeometry[] = [];

  const fabricMesh = new THREE.Mesh(bundle.fabric, sofaFabricMaterial(color, preset));
  fabricMesh.castShadow = true;
  fabricMesh.receiveShadow = true;
  group.add(fabricMesh);

  const pipingMesh = new THREE.Mesh(bundle.piping, sofaPipingMaterial(color, preset));
  pipingMesh.castShadow = true;
  pipingMesh.receiveShadow = true;
  group.add(pipingMesh);

  if (bundle.accent) {
    const accentMesh = new THREE.Mesh(bundle.accent, sofaAccentMaterial(color, preset));
    accentMesh.castShadow = true;
    accentMesh.receiveShadow = true;
    group.add(accentMesh);
  }

  const baseMesh = new THREE.Mesh(
    bundle.base,
    bundle.baseKind === 'oak' ? sofaOakMaterial() : sofaPlinthMaterial(),
  );
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  if (includeContactShadow) {
    for (const s of bundle.shadows) {
      const sg = new THREE.PlaneGeometry(s.w, s.d);
      shadowGeos.push(sg);
      const sm = new THREE.Mesh(sg, contactShadowMaterial(s.opacity));
      sm.rotation.x = -Math.PI / 2;
      sm.position.set(s.x, 0.004, s.z);
      sm.userData = { ...NO_EXPORT };
      sm.raycast = () => null;
      group.add(sm);
    }
  }

  const dispose = () => {
    bundle.fabric.dispose();
    bundle.piping.dispose();
    bundle.accent?.dispose();
    bundle.base.dispose();
    for (const g of shadowGeos) g.dispose();
  };

  return { group, dispose };
}
