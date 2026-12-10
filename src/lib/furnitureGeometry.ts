import * as THREE from 'three';
import { mergeAndDispose } from './sharedGeometries';
import { glassMaterial } from './sharedMaterials';
import {
  fabricTileMeters,
  furnitureCeramicMaterial,
  furnitureLampShadeMaterial,
  furnitureMetalMaterial,
  furnitureMirrorMaterial,
  furniturePaintedMaterial,
  furnitureWoodMaterial,
  sofaAccentMaterial,
  sofaFabricMaterial,
  sofaPipingMaterial,
  sofaPlinthMaterial,
  woodTileMeters,
  type FabricPreset,
  type WoodPreset,
} from './furnitureMaterials';
import {
  applyWorldUVs,
  createPipingLoop,
  createPlinthBlock,
  createSculptedCushion,
  createTaperedLeg,
  createThrowPillow,
  setVertexAO,
  transformGeo,
  type ContactShadowRect,
} from './sofaGeometry';
import type { FurnitureKind } from './appliances';
import type { Dimensions } from '../types/scene';

/**
 * Shared high-craft procedural 3D PBR geometry builders for all house furniture
 * kinds beyond the 4 sofas (ottoman, beds, tables, desks, chairs, storage,
 * lighting, mirrors, and rugs).
 *
 * Every piece merges same-material sub-parts into 2–5 shared BufferGeometries
 * with real-world metre UVs, smooth beveled/sculpted contours, and baked
 * crevice vertex AO so live editing stays lightweight while achieving
 * IKEA / Homestyler visual fidelity.
 */

export type MaterialRole =
  | { kind: 'mainWood'; preset: WoodPreset; shade?: number }
  | { kind: 'mainPainted'; roughness?: number; shade?: number }
  | { kind: 'mainFabric'; preset: FabricPreset; shade?: number }
  | { kind: 'mainPiping'; preset: FabricPreset }
  | { kind: 'mainAccent'; preset: FabricPreset }
  | { kind: 'mainMetal'; finish: 'powder' | 'brushed' | 'brass'; shade?: number }
  | { kind: 'mainShade' }
  | { kind: 'fixedWood'; color: string; preset: WoodPreset }
  | { kind: 'fixedFabric'; color: string; preset: FabricPreset }
  | { kind: 'fixedPainted'; color: string; roughness?: number }
  | { kind: 'fixedMetal'; color: string; finish: 'powder' | 'brushed' | 'brass' }
  | { kind: 'fixedCeramic'; color: string }
  | { kind: 'plinth'; color?: string }
  | { kind: 'mirror' }
  | { kind: 'glass'; color?: string; opacity?: number };

export interface FurnitureLayer {
  slot: string;
  geometry: THREE.BufferGeometry;
  role: MaterialRole;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface FurnitureMeshBundle {
  layers: FurnitureLayer[];
  shadows: ContactShadowRect[];
}

function shadeHex(color: string, f: number): string {
  if (Math.abs(f - 1) < 1e-3) return color;
  const c = new THREE.Color(color);
  if (f > 1) c.lerp(new THREE.Color('#ffffff'), Math.min(1, f - 1));
  else c.multiplyScalar(Math.max(0, f));
  return `#${c.getHexString()}`;
}

/** Resolves a layer's MaterialRole against the item's live colour via shared materialCache. */
export function resolveFurnitureMaterial(role: MaterialRole, mainColor: string): THREE.Material {
  switch (role.kind) {
    case 'mainWood':
      return furnitureWoodMaterial(shadeHex(mainColor, role.shade ?? 1), role.preset);
    case 'mainPainted':
      return furniturePaintedMaterial(shadeHex(mainColor, role.shade ?? 1), role.roughness ?? 0.48);
    case 'mainFabric':
      return sofaFabricMaterial(shadeHex(mainColor, role.shade ?? 1), role.preset);
    case 'mainPiping':
      return sofaPipingMaterial(mainColor, role.preset);
    case 'mainAccent':
      return sofaAccentMaterial(mainColor, role.preset);
    case 'mainMetal':
      return furnitureMetalMaterial(shadeHex(mainColor, role.shade ?? 1), role.finish);
    case 'mainShade':
      return furnitureLampShadeMaterial(mainColor);
    case 'fixedWood':
      return furnitureWoodMaterial(role.color, role.preset);
    case 'fixedFabric':
      return sofaFabricMaterial(role.color, role.preset);
    case 'fixedPainted':
      return furniturePaintedMaterial(role.color, role.roughness ?? 0.48);
    case 'fixedMetal':
      return furnitureMetalMaterial(role.color, role.finish);
    case 'fixedCeramic':
      return furnitureCeramicMaterial(role.color);
    case 'plinth':
      return sofaPlinthMaterial(role.color ?? '#2b2a29');
    case 'mirror':
      return furnitureMirrorMaterial();
    case 'glass':
      return glassMaterial(role.color ?? '#d5e4ee', role.opacity ?? 0.24);
  }
}

/** Chooses whether a finish colour reads better as wood grain or matte painted lacquer. */
function isPaintedChalk(color: string): boolean {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return hsl.l > 0.84 && hsl.s < 0.16;
}

function woodPresetForHex(color: string, fallback: WoodPreset = 'oak'): WoodPreset {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l < 0.42) return 'walnut';
  if (hsl.l > 0.68) return 'ash';
  return fallback;
}

/* ────────────────────── woodworking & industrial primitives ────────────────────── */

/** Softly beveled slab / plank / drawer front / tabletop with smooth bevel normals and vertex AO. */
function createBeveledSlab(opts: {
  w: number;
  h: number;
  d: number;
  bevel?: number;
  tile?: number;
  seed?: number;
  tone?: number;
  aoBottom?: number;
  aoBack?: number;
  aoSides?: number;
  seg?: [number, number, number];
}): THREE.BufferGeometry {
  const {
    w,
    h,
    d,
    bevel = 0.006,
    tile = 0.85,
    seed = 0,
    tone = 1.0,
    aoBottom = 0.14,
    aoBack = 0.05,
    aoSides = 0.04,
    seg = [4, 2, 4],
  } = opts;
  return createSculptedCushion({
    w,
    h,
    d,
    r: Math.max(0.002, Math.min(bevel, w * 0.35, h * 0.38, d * 0.35)),
    topCrown: 0,
    bottomCrown: 0,
    sideBulge: 0,
    frontDrop: 0,
    seamPinch: 0,
    wrinkleAmp: 0,
    seg,
    tile,
    seed,
    tone,
    aoBottom,
    aoBack,
    aoLeft: aoSides,
    aoRight: aoSides,
    aoTopBoost: 0.02,
  });
}

/** Smooth beveled round disc / tabletop / stool seat / pedestal base / round rug. */
function createBeveledDisc(opts: {
  rx: number;
  rz?: number;
  h: number;
  bevel?: number;
  seg?: number;
  tile?: number;
  tone?: number;
  aoBottom?: number;
  dishDepth?: number;
}): THREE.BufferGeometry {
  const {
    rx,
    rz = rx,
    h,
    bevel = Math.min(0.008, h * 0.32),
    seg = 36,
    tile = 0.85,
    tone = 1.0,
    aoBottom = 0.16,
    dishDepth = 0,
  } = opts;
  const hh = h / 2;
  const b = Math.max(0.001, Math.min(bevel, hh * 0.45, Math.min(rx, rz) * 0.25));
  const rInner = Math.max(0.005, 1 - b / Math.max(0.01, Math.min(rx, rz)));

  // Profile in normalized radius (0..1) and local y (-hh..+hh)
  const profile: [number, number][] = [
    [0.0, -hh],
    [rInner, -hh],
    [0.985, -hh + b * 0.35],
    [1.0, -hh + b],
    [1.0, hh - b],
    [0.985, hh - b * 0.35],
    [rInner, hh],
    [0.0, hh - dishDepth],
  ];
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, seg);
  geo.scale(rx, 1, rz);
  geo.computeVertexNormals();
  applyWorldUVs(geo, tile);
  setVertexAO(geo, (x, y, z, _nx, ny) => {
    const uy = Math.max(-1, Math.min(1, y / Math.max(0.001, hh)));
    const rad = Math.hypot(x / Math.max(0.01, rx), z / Math.max(0.01, rz));
    let ao = tone;
    if (uy < 0) ao -= aoBottom * Math.pow(Math.max(0, -uy), 1.2);
    if (ny > 0.3) ao += 0.025 * (1 - 0.35 * Math.min(1, rad));
    return ao;
  });
  return geo;
}

/** Cylindrical bar / tube from point `a` to `b` with consistent attributes (position/normal/uv/color). */
function createTubeBar(
  a: [number, number, number],
  b: [number, number, number],
  r: number,
  seg = 10,
  tone = 0.96,
): THREE.BufferGeometry {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.max(0.002, Math.hypot(dx, dy, dz));
  const geo = new THREE.CylinderGeometry(r, r, len, seg, 1, false);
  setVertexAO(geo, (_x, y) => {
    const t = Math.max(0, Math.min(1, (y + len / 2) / len));
    return tone - 0.08 * Math.pow(Math.abs(t - 0.5) * 2, 2);
  });
  const dir = new THREE.Vector3(dx, dy, dz).normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  geo.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(quat));
  geo.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return geo;
}

/** Sphere primitive with vertex AO for caster wheels, knobs, etc. */
function createKnobSphere(r: number, pos: [number, number, number], sx = 1, sy = 1, sz = 1, seg = 10): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.7)));
  geo.scale(sx, sy, sz);
  setVertexAO(geo, (_x, y) => 0.92 + 0.06 * Math.max(-1, Math.min(1, y / Math.max(0.001, r * sy))));
  geo.translate(pos[0], pos[1], pos[2]);
  return geo;
}

/** Curved wooden / upholstered backrest panel (curves forward along edges). */
function createCurvedBackPanel(opts: {
  w: number;
  h: number;
  t: number;
  curve: number;
  tile?: number;
  tone?: number;
}): THREE.BufferGeometry {
  const { w, h, t, curve, tile = 0.8, tone = 1.0 } = opts;
  return createSculptedCushion({
    w,
    h,
    d: t,
    r: Math.min(0.012, t * 0.45),
    topCrown: 0.006,
    bottomCrown: 0.003,
    sideBulge: 0.002,
    frontDrop: 0,
    curveBack: -curve,
    seamPinch: 0,
    wrinkleAmp: 0,
    seg: [12, 4, 2],
    tile,
    tone,
    aoBottom: 0.14,
    aoBack: 0.06,
    aoLeft: 0.03,
    aoRight: 0.03,
  });
}

/* ────────────────────── 1. OTTOMAN ────────────────────── */

function buildOttoman(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const legH = Math.min(0.11, Math.max(0.06, h * 0.24));
  const baseH = Math.min(0.1, (h - legH) * 0.34);
  const cushH = Math.max(0.12, h - legH - baseH);

  const fabricParts: THREE.BufferGeometry[] = [];
  const pipingParts: THREE.BufferGeometry[] = [];
  const legParts: THREE.BufferGeometry[] = [];

  // Upholstered plinth apron
  fabricParts.push(
    transformGeo(
      createSculptedCushion({
        w: w - 0.015,
        h: baseH,
        d: d - 0.015,
        r: 0.02,
        topCrown: 0.002,
        sideBulge: 0.004,
        wrinkleAmp: 0.0008,
        seg: [8, 3, 8],
        tile,
        aoBottom: 0.24,
        tone: 0.94,
      }),
      [0, legH + baseH / 2, 0],
    ),
  );

  // Plump tufted top cushion
  fabricParts.push(
    transformGeo(
      createSculptedCushion({
        w,
        h: cushH,
        d,
        r: 0.044,
        topCrown: 0.024,
        bottomCrown: 0.004,
        sideBulge: 0.009,
        frontDrop: 0.008,
        seamPinch: 0.0035,
        wrinkleAmp: 0.002,
        seg: [12, 5, 12],
        tile,
        seed: 5,
        aoBottom: 0.18,
        aoTopBoost: 0.045,
      }),
      [0, legH + baseH + cushH / 2 - 0.004, 0],
    ),
  );

  // Top & bottom piping loops
  pipingParts.push(
    transformGeo(
      createPipingLoop({ w: w - 0.018, d: d - 0.018, cornerR: 0.04, tubeR: 0.0048, plane: 'xz', archY: 0.01, tile }),
      [0, h - 0.022, 0],
    ),
    transformGeo(
      createPipingLoop({ w: w - 0.02, d: d - 0.02, cornerR: 0.022, tubeR: 0.0042, plane: 'xz', tile }),
      [0, legH + baseH - 0.004, 0],
    ),
  );

  // 4 splayed solid oak legs
  const lx = w / 2 - Math.min(0.08, w * 0.14);
  const lz = d / 2 - Math.min(0.08, d * 0.14);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      legParts.push(
        createTaperedLeg({
          x: sx * lx,
          z: sz * lz,
          h: legH + 0.01,
          rTop: 0.02,
          rBottom: 0.013,
          splayX: sx * 0.09,
          splayZ: sz * 0.09,
        }),
      );
    }
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabricParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'piping', geometry: mergeAndDispose(pipingParts), role: { kind: 'mainPiping', preset: 'linen' } },
      { slot: 'legs', geometry: mergeAndDispose(legParts), role: { kind: 'fixedWood', color: '#b58654', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.52 }],
  };
}

/* ────────────────────── 2. BEDS (DOUBLE / SINGLE / HIGH / DAYBED) ────────────────────── */

function buildBed(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const woodPreset = woodPresetForHex(color, 'oak');
  const frameTile = woodTileMeters(woodPreset);
  const fabricTile = fabricTileMeters('linen');

  const legH = 0.13;
  const hbT = 0.065;
  const railH = 0.18;
  const frameTop = legH + railH;
  const mattH = 0.21;
  const mw = w - 0.08;
  const ml = d - hbT - 0.06;
  const mz = -d / 2 + hbT + 0.015 + ml / 2;
  const mattTop = frameTop - 0.045 + mattH;
  const duvetL = ml * 0.72;
  const headH = Math.max(mattTop + 0.2, h);

  const frameParts: THREE.BufferGeometry[] = [];
  const mattParts: THREE.BufferGeometry[] = [];
  const duvetParts: THREE.BufferGeometry[] = [];
  const pillowParts: THREE.BufferGeometry[] = [];

  // Tapered solid corner legs
  const lx = w / 2 - 0.065;
  const zBack = -d / 2 + hbT / 2 + 0.01;
  const zFront = d / 2 - 0.065;
  for (const sx of [-1, 1]) {
    frameParts.push(
      createTaperedLeg({ x: sx * lx, z: zBack, h: legH + 0.02, rTop: 0.026, rBottom: 0.018, splayX: sx * 0.04 }),
      createTaperedLeg({ x: sx * lx, z: zFront, h: legH + 0.02, rTop: 0.026, rBottom: 0.018, splayX: sx * 0.04, splayZ: 0.04 }),
    );
  }

  // Beveled side rails & foot rail
  const sideT = 0.036;
  const railLen = d - hbT;
  const railZ = hbT / 2;
  for (const sx of [-1, 1]) {
    frameParts.push(
      transformGeo(
        createBeveledSlab({ w: sideT, h: railH, d: railLen, bevel: 0.008, tile: frameTile, aoBottom: 0.22 }),
        [sx * (w / 2 - sideT / 2), legH + railH / 2, railZ],
      ),
    );
  }
  frameParts.push(
    transformGeo(
      createBeveledSlab({ w: w - 2 * sideT + 0.01, h: railH, d: sideT, bevel: 0.008, tile: frameTile, aoBottom: 0.22 }),
      [0, legH + railH / 2, d / 2 - sideT / 2],
    ),
  );

  // Sculpted slightly-slanted headboard with subtle horizontal panel groove
  const hbH = headH - legH * 0.65;
  frameParts.push(
    transformGeo(
      createBeveledSlab({ w, h: hbH, d: hbT, bevel: 0.016, tile: frameTile, aoBottom: 0.2, seg: [8, 4, 2] }),
      [0, legH * 0.65 + hbH / 2, -d / 2 + hbT / 2],
      [-0.04, 0, 0],
    ),
  );

  // Quilted plush mattress
  mattParts.push(
    transformGeo(
      createSculptedCushion({
        w: mw,
        h: mattH,
        d: ml,
        r: 0.045,
        topCrown: 0.014,
        sideBulge: 0.006,
        seamPinch: 0.003,
        wrinkleAmp: 0.0014,
        seg: [10, 4, 12],
        tile: fabricTile,
        aoBottom: 0.22,
        tone: 0.99,
      }),
      [0, mattTop - mattH / 2, mz],
    ),
  );

  // Plush draped duvet + folded top cuff + soft throw runner at the foot
  const duvetZ = mz + ml / 2 - duvetL / 2 + 0.025;
  duvetParts.push(
    transformGeo(
      createSculptedCushion({
        w: mw + 0.06,
        h: mattH * 0.62,
        d: duvetL,
        r: 0.055,
        topCrown: 0.026,
        sideBulge: 0.016,
        frontDrop: 0.024,
        wrinkleAmp: 0.0042,
        seg: [12, 4, 12],
        tile: fabricTile,
        seed: 11,
        aoBottom: 0.22,
        aoTopBoost: 0.04,
      }),
      [0, mattTop - mattH * 0.14, duvetZ],
    ),
    // Folded duvet top cuff
    transformGeo(
      createSculptedCushion({
        w: mw + 0.065,
        h: 0.055,
        d: duvetL * 0.22,
        r: 0.024,
        topCrown: 0.014,
        wrinkleAmp: 0.003,
        seg: [10, 3, 5],
        tile: fabricTile,
        seed: 23,
        aoBottom: 0.16,
        tone: 0.95,
      }),
      [0, mattTop + 0.045, mz + ml / 2 - duvetL + duvetL * 0.12 + 0.015],
    ),
  );

  // Foot throw blanket (subtle deeper warm tone)
  const throwParts = [
    transformGeo(
      createSculptedCushion({
        w: mw + 0.075,
        h: 0.045,
        d: Math.min(0.48, ml * 0.25),
        r: 0.02,
        topCrown: 0.012,
        sideBulge: 0.01,
        wrinkleAmp: 0.0035,
        seg: [10, 3, 6],
        tile: fabricTile,
        seed: 37,
        aoBottom: 0.2,
      }),
      [0, mattTop + 0.036, mz + ml / 2 - Math.min(0.32, ml * 0.16)],
    ),
  ];

  // Plump sleeping pillows (2 for double, 1 for single) + front accent cushion
  const pillows = w > 1.2 ? 2 : 1;
  const pw = Math.min(0.64, (mw - 0.1) / pillows - 0.04);
  for (let i = 0; i < pillows; i++) {
    const px = pillows === 1 ? 0 : (i === 0 ? -1 : 1) * (pw / 2 + 0.035);
    pillowParts.push(
      transformGeo(
        createThrowPillow({ w: pw, h: 0.42, d: 0.145, tile: fabricTile, seed: 40 + i * 13 }),
        [px, mattTop + 0.13, -d / 2 + hbT + 0.2],
        [-0.58, 0, 0],
      ),
    );
  }

  return {
    layers: [
      {
        slot: 'frame',
        geometry: mergeAndDispose(frameParts),
        role: painted ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset: woodPreset },
      },
      { slot: 'mattress', geometry: mergeAndDispose(mattParts), role: { kind: 'fixedFabric', color: '#f4f2ec', preset: 'linen' } },
      { slot: 'duvet', geometry: mergeAndDispose(duvetParts), role: { kind: 'fixedFabric', color: '#e6dfd3', preset: 'linen' } },
      { slot: 'throw', geometry: mergeAndDispose(throwParts), role: { kind: 'fixedFabric', color: '#b7a994', preset: 'wool' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'fixedFabric', color: '#fbfaf7', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.28, d: d + 0.28, opacity: 0.56 }],
  };
}

function buildBedHigh(w: number, d: number, h: number): FurnitureMeshBundle {
  const frameTile = woodTileMeters('oak');
  const fabricTile = fabricTileMeters('linen');
  const head = 0.036;
  const board = 0.026;
  const railTop = Math.min(0.37, h * 0.4);
  const ledgeT = 0.022;
  const ledgeW = 0.052;
  const matT = Math.min(0.2, railTop * 0.55);
  const matBottom = railTop + 0.04 - matT;
  const innerW = w - 2 * board - 0.02;
  const innerD = d - head - board - 0.02;
  const z0 = -d / 2 + head;
  const panelH = railTop - ledgeT;
  const frameParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h, d: head, bevel: 0.008, tile: frameTile, aoBottom: 0.2 }), [0, h / 2, -d / 2 + head / 2]),
    transformGeo(createBeveledSlab({ w, h: panelH, d: board, bevel: 0.006, tile: frameTile, aoBottom: 0.22 }), [0, panelH / 2, d / 2 - board / 2]),
    transformGeo(createBeveledSlab({ w, h: ledgeT, d: ledgeW, bevel: 0.005, tile: frameTile, tone: 1.04 }), [0, railTop - ledgeT / 2, d / 2 - ledgeW / 2]),
  ];
  for (const sx of [-1, 1]) {
    frameParts.push(
      transformGeo(createBeveledSlab({ w: board, h: panelH, d: d - head, bevel: 0.006, tile: frameTile, aoBottom: 0.22 }), [sx * (w / 2 - board / 2), panelH / 2, head / 2]),
      transformGeo(createBeveledSlab({ w: ledgeW, h: ledgeT, d: d - head, bevel: 0.005, tile: frameTile, tone: 1.04 }), [sx * (w / 2 - ledgeW / 2), railTop - ledgeT / 2, head / 2]),
    );
  }
  const mattGeo = transformGeo(
    createSculptedCushion({ w: innerW, h: matT, d: innerD, r: 0.048, topCrown: 0.016, wrinkleAmp: 0.002, seg: [10, 4, 12], tile: fabricTile }),
    [0, matBottom + matT / 2, z0 + 0.01 + innerD / 2],
  );
  const pillows = innerW > 1.2 ? 2 : 1;
  const pw = Math.min(0.64, (innerW - 0.08) / pillows - 0.04);
  const pillowParts = Array.from({ length: pillows }, (_, i) =>
    transformGeo(
      createThrowPillow({ w: pw, h: 0.38, d: 0.13, tile: fabricTile, seed: 10 + i * 7 }),
      [(i - (pillows - 1) / 2) * (pw + 0.06), matBottom + matT + 0.11, z0 + 0.18],
      [-0.55, 0, 0],
    ),
  );
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainWood', preset: 'oak' } },
      { slot: 'mattress', geometry: mattGeo, role: { kind: 'fixedFabric', color: '#9a9687', preset: 'linen' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'fixedFabric', color: '#ebe4d6', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.24, d: d + 0.24, opacity: 0.54 }],
  };
}

function buildDaybed(w: number, d: number, h: number): FurnitureMeshBundle {
  const fabricTile = fabricTileMeters('linen');
  const side = 0.048;
  const back = 0.032;
  const cap = 0.026;
  const base = Math.min(0.31, h * 0.37);
  const inner = w - 2 * side;
  const front = d / 2 - 0.012;
  const drawers = Math.max(1, Math.round((inner - 0.1) / 0.65));
  const gap = 0.012;
  const dw = (inner - 0.04 - gap * (drawers - 1)) / drawers;
  const dh = base - 0.065;
  const matBottom = base + 0.015;
  const matT = Math.min(0.15, h * 0.18);
  const matD = d - back - 0.035;

  const frameParts: THREE.BufferGeometry[] = [];
  const knobParts: THREE.BufferGeometry[] = [];
  const mattParts: THREE.BufferGeometry[] = [];
  const pillowParts: THREE.BufferGeometry[] = [];

  for (const sx of [-1, 1]) {
    frameParts.push(
      transformGeo(createBeveledSlab({ w: side, h: h - cap, d, bevel: 0.008, aoBottom: 0.22 }), [sx * (w / 2 - side / 2), (h - cap) / 2, 0]),
      transformGeo(createBeveledSlab({ w: 0.068, h: cap, d: d + 0.02, bevel: 0.007, tone: 1.03 }), [sx * (w / 2 - 0.03), h - cap / 2, 0.005]),
    );
  }
  frameParts.push(
    transformGeo(createBeveledSlab({ w: inner, h: h - cap - base, d: back, bevel: 0.008 }), [0, (h - cap + base) / 2, -d / 2 + back / 2]),
    transformGeo(createBeveledSlab({ w: inner, h: base - 0.015, d: d - 0.032, bevel: 0.006, aoBottom: 0.24, tone: 0.96 }), [0, 0.015 + (base - 0.015) / 2, -0.014]),
    transformGeo(createBeveledSlab({ w: w + 0.014, h: cap, d: 0.068, bevel: 0.007, tone: 1.03 }), [0, h - cap / 2, -d / 2 + 0.028]),
  );
  // Subtle beadboard panel slats along inner back
  const gy0 = matBottom + matT + 0.02;
  const gy1 = h - cap - 0.025;
  if (gy1 > gy0 + 0.05) {
    const slats = Math.min(18, Math.max(6, Math.floor(inner / 0.11)));
    const slatW = inner / slats;
    for (let i = 0; i < slats; i++) {
      frameParts.push(
        transformGeo(
          createBeveledSlab({ w: slatW - 0.005, h: gy1 - gy0, d: 0.008, bevel: 0.002, tone: 0.97 }),
          [-inner / 2 + slatW * (i + 0.5), (gy0 + gy1) / 2, -d / 2 + back + 0.003],
        ),
      );
    }
  }
  // Drawers & round knobs
  for (let i = 0; i < drawers; i++) {
    const x = -inner / 2 + 0.02 + dw / 2 + i * (dw + gap);
    frameParts.push(
      transformGeo(createBeveledSlab({ w: dw, h: dh, d: 0.022, bevel: 0.005, tone: 1.02 }), [x, 0.04 + dh / 2, front]),
    );
    knobParts.push(createKnobSphere(0.013, [x, 0.04 + dh * 0.6, front + 0.018], 1, 1, 0.85));
  }

  // Plush daybed mattress
  mattParts.push(
    transformGeo(
      createSculptedCushion({
        w: inner - 0.016,
        h: matT,
        d: matD,
        r: 0.042,
        topCrown: 0.018,
        frontDrop: 0.01,
        wrinkleAmp: 0.0022,
        seg: [12, 4, 8],
        tile: fabricTile,
        aoBottom: 0.2,
      }),
      [0, matBottom + matT / 2, -d / 2 + back + matD / 2 + 0.008],
    ),
  );

  // Two cozy back pillows leaning against the beadboard back
  const pCount = inner > 1.3 ? 3 : 2;
  const pW = Math.min(0.56, (inner - 0.16) / pCount - 0.04);
  for (let i = 0; i < pCount; i++) {
    const px = (i - (pCount - 1) / 2) * (pW + 0.04);
    pillowParts.push(
      transformGeo(
        createThrowPillow({ w: pW, h: 0.38, d: 0.135, tile: fabricTile, seed: 20 + i * 9 }),
        [px, matBottom + matT + 0.16, -d / 2 + back + 0.11],
        [-0.22, 0, 0],
      ),
    );
  }

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainPainted', roughness: 0.45 } },
      { slot: 'knobs', geometry: mergeAndDispose(knobParts), role: { kind: 'fixedMetal', color: '#2b2d30', finish: 'powder' } },
      { slot: 'mattress', geometry: mergeAndDispose(mattParts), role: { kind: 'fixedFabric', color: '#9aa498', preset: 'linen' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'fixedFabric', color: '#d7ddd9', preset: 'melange' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.54 }],
  };
}

/* ────────────────────── 3. TABLES & DESKS ────────────────────── */

function buildDiningTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const topT = 0.032;
  const apronH = 0.068;
  const legH = h - topT;
  const x = w / 2 - Math.min(0.095, w * 0.08);
  const z = d / 2 - Math.min(0.085, d * 0.11);

  const parts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.009, tile, aoBottom: 0.16, seg: [6, 2, 6] }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: 2 * x - 0.02, h: apronH, d: 0.022, bevel: 0.003, tile, tone: 0.93 }), [0, h - topT - apronH / 2, z - 0.025]),
    transformGeo(createBeveledSlab({ w: 2 * x - 0.02, h: apronH, d: 0.022, bevel: 0.003, tile, tone: 0.93 }), [0, h - topT - apronH / 2, -(z - 0.025)]),
    transformGeo(createBeveledSlab({ w: 0.022, h: apronH, d: 2 * z - 0.05, bevel: 0.003, tile, tone: 0.93 }), [x - 0.02, h - topT - apronH / 2, 0]),
    transformGeo(createBeveledSlab({ w: 0.022, h: apronH, d: 2 * z - 0.05, bevel: 0.003, tile, tone: 0.93 }), [-(x - 0.02), h - topT - apronH / 2, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        createTaperedLeg({ x: sx * x, z: sz * z, h: legH, rTop: 0.028, rBottom: 0.018, splayX: sx * 0.045, splayZ: sz * 0.04 }),
      );
    }
  }
  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.34 }],
  };
}

function buildRoundTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const topT = 0.028;
  const baseH = 0.032;
  const baseR = Math.min(w, d) * 0.25;
  const colH = Math.max(0.2, h - topT - baseH);

  const topGeo = transformGeo(
    createBeveledDisc({ rx: w / 2, rz: d / 2, h: topT, bevel: 0.01, seg: 44, tile: 0.85, aoBottom: 0.18 }),
    [0, h - topT / 2, 0],
  );
  // Gently flared architectural trumpet/pedestal column
  const colPts = [
    new THREE.Vector2(baseR, 0),
    new THREE.Vector2(baseR * 0.95, baseH * 0.65),
    new THREE.Vector2(0.068, baseH * 1.4),
    new THREE.Vector2(0.048, colH * 0.55),
    new THREE.Vector2(0.062, colH + baseH),
  ];
  const colGeo = new THREE.LatheGeometry(colPts, 32);
  colGeo.computeVertexNormals();
  applyWorldUVs(colGeo, 0.85);
  setVertexAO(colGeo, (_x, y) => {
    const t = Math.max(0, Math.min(1, y / Math.max(0.01, h - topT)));
    return t > 0.82 ? 0.95 - 0.18 * ((t - 0.82) / 0.18) : 0.95;
  });

  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'oak');
  return {
    layers: [
      { slot: 'top', geometry: topGeo, role: painted ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'base', geometry: colGeo, role: painted ? { kind: 'mainPainted', roughness: 0.44, shade: 0.94 } : { kind: 'mainWood', preset, shade: 0.92 } },
    ],
    shadows: [{ x: 0, z: 0, w: w * 0.85, d: d * 0.85, opacity: 0.36 }],
  };
}

function buildCoffeeTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const topT = 0.026;
  const shelfT = 0.018;
  const shelfY = Math.max(0.11, h * 0.32);
  const x = w / 2 - Math.min(0.085, w * 0.09);
  const z = d / 2 - Math.min(0.075, d * 0.13);

  const parts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.011, tile, aoBottom: 0.16, seg: [6, 2, 6] }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: 2 * x + 0.02, h: shelfT, d: 2 * z + 0.02, bevel: 0.006, tile, tone: 0.93, aoBottom: 0.22 }), [0, shelfY, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(
        createTaperedLeg({ x: sx * x, z: sz * z, h: h - topT, rTop: 0.022, rBottom: 0.013, splayX: sx * 0.08, splayZ: sz * 0.07 }),
      );
    }
  }
  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.2, opacity: 0.46 }],
  };
}

function buildSideTable(w: number, d: number, h: number): FurnitureMeshBundle {
  const rx = w / 2;
  const rz = d / 2;
  const baseR = Math.min(w, d) * 0.33;
  const parts: THREE.BufferGeometry[] = [
    // Tray-lipped circular tabletop (dish top with clean rim)
    transformGeo(createBeveledDisc({ rx, rz, h: 0.024, bevel: 0.005, seg: 36, dishDepth: 0.008 }), [0, h - 0.012, 0]),
    // Slim central steel stem
    createTubeBar([0, 0.014, 0], [0, h - 0.02, 0], 0.013, 14, 0.94),
    // Weighted domed base disc
    transformGeo(createBeveledDisc({ rx: baseR, rz: baseR, h: 0.018, bevel: 0.006, seg: 32, aoBottom: 0.24 }), [0, 0.009, 0]),
  ];
  return {
    layers: [{ slot: 'metal', geometry: mergeAndDispose(parts), role: { kind: 'mainMetal', finish: 'powder' } }],
    shadows: [{ x: 0, z: 0, w: w * 0.9, d: d * 0.9, opacity: 0.42 }],
  };
}

function buildDesk(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const topT = 0.028;
  const pw = Math.min(0.42, w * 0.32);
  const ph = h - topT;
  const legH = 0.06;
  const px = w / 2 - pw / 2 - 0.015;
  const dh = (ph - legH - 0.03) / 3;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.008, tile, aoBottom: 0.16 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: pw, h: ph - legH, d: d - 0.045, bevel: 0.006, tile, aoBottom: 0.2, tone: 0.96 }), [px, legH + (ph - legH) / 2, -0.012]),
    transformGeo(createBeveledSlab({ w: w - pw - 0.1, h: 0.26, d: 0.018, bevel: 0.004, tile, tone: 0.93 }), [(-w / 2 + px - pw / 2) / 2, h - topT - 0.16, -d / 2 + 0.06]),
  ];
  // Open-side tapered wood legs + pedestal glides
  for (const sz of [-1, 1]) {
    bodyParts.push(
      createTaperedLeg({ x: -w / 2 + 0.065, z: sz * (d / 2 - 0.065), h: ph, rTop: 0.024, rBottom: 0.016, splayX: -0.04, splayZ: sz * 0.03 }),
      createTaperedLeg({ x: px - pw / 2 + 0.04, z: sz * (d / 2 - 0.07), h: legH + 0.01, rTop: 0.016, rBottom: 0.013 }),
      createTaperedLeg({ x: px + pw / 2 - 0.04, z: sz * (d / 2 - 0.07), h: legH + 0.01, rTop: 0.016, rBottom: 0.013 }),
    );
  }

  const frontParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  const fz = d / 2 - 0.025;
  for (let i = 0; i < 3; i++) {
    const y = legH + 0.015 + dh * (i + 0.5);
    frontParts.push(transformGeo(createBeveledSlab({ w: pw - 0.018, h: dh - 0.009, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [px, y, fz]));
    handleParts.push(createTubeBar([px - pw * 0.18, y + dh * 0.2, fz + 0.019], [px + pw * 0.18, y + dh * 0.2, fz + 0.019], 0.0055, 8));
  }

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.03 } : { kind: 'mainWood', preset, shade: 1.04 } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#b7b3aa', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.36 }],
  };
}

function buildTrestleDesk(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const topT = 0.026;
  const under = h - topT;
  const x = w / 2 - Math.min(0.14, w * 0.12);
  const topZ = d / 2 - Math.min(0.14, d * 0.22);
  const frontFoot = d / 2 - 0.05;
  const backFoot = -d / 2 + 0.06;

  const topGeo = transformGeo(
    createBeveledSlab({ w, h: topT, d, bevel: 0.007, tile: 0.85, aoBottom: 0.16 }),
    [0, h - topT / 2, 0],
  );
  const frameParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const lx = sx * x;
    frameParts.push(
      createTubeBar([lx, 0.01, frontFoot], [lx, under - 0.015, topZ], 0.019, 10),
      createTubeBar([lx, 0.01, backFoot], [lx, under - 0.015, topZ - 0.06], 0.019, 10),
      createTubeBar([lx, under * 0.3, frontFoot * 0.72 + topZ * 0.28], [lx, under * 0.3, backFoot * 0.7 + (topZ - 0.06) * 0.3], 0.012, 8),
      transformGeo(createBeveledSlab({ w: 0.044, h: 0.036, d: 0.22, bevel: 0.005 }), [lx, under - 0.018, topZ - 0.035]),
    );
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'top', geometry: topGeo, role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'ash') } },
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'fixedMetal', color: '#efeee9', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.32 }],
  };
}

function buildStandingDesk(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const topT = 0.026;
  const under = h - topT;
  const cx = w / 2 - Math.min(0.16, w * 0.13);
  const cz = -Math.min(0.04, d * 0.07);
  const footH = 0.026;
  const footL = Math.min(d - 0.02, 0.68);
  const stage = Math.min(0.22, under * 0.34);
  const beamH = 0.034;

  const topGeo = transformGeo(
    createBeveledSlab({ w, h: topT, d, bevel: 0.007, tile: 0.85, aoBottom: 0.16 }),
    [0, h - topT / 2, 0],
  );
  const frameParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: 2 * cx, h: beamH, d: 0.048, bevel: 0.005 }), [0, under - beamH / 2, cz]),
    transformGeo(createBeveledSlab({ w: 0.085, h: 0.02, d: 0.046, bevel: 0.004 }), [-w / 2 + Math.min(0.16, w * 0.13) + 0.08, under - 0.01, d / 2 - 0.04]),
  ];
  for (const sx of [-1, 1]) {
    const x = sx * cx;
    frameParts.push(
      transformGeo(createBeveledSlab({ w: 0.068, h: footH, d: footL, bevel: 0.007, aoBottom: 0.24 }), [x, footH / 2, 0]),
      transformGeo(createBeveledSlab({ w: 0.076, h: stage, d: 0.056, bevel: 0.008 }), [x, footH + stage / 2, cz]),
      transformGeo(createBeveledSlab({ w: 0.06, h: Math.max(0.1, under - beamH - footH - stage), d: 0.044, bevel: 0.007 }), [x, (footH + stage + under - beamH) / 2, cz]),
      transformGeo(createBeveledSlab({ w: 0.046, h: beamH, d: d - 0.1, bevel: 0.005 }), [x, under - beamH / 2, 0]),
    );
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'top', geometry: topGeo, role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'ash') } },
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'fixedMetal', color: '#ecebe6', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.34 }],
  };
}

/* ────────────────────── 4. CHAIRS, STOOLS & BENCH ────────────────────── */

function buildDiningChair(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const seatY = Math.min(0.46, h * 0.53);
  const seatT = 0.032;
  const x = w / 2 - 0.036;
  const zf = d / 2 - 0.042;
  const zb = -d / 2 + 0.042;
  const backH = h - seatY;

  const parts: THREE.BufferGeometry[] = [
    // Gently rounded contoured wooden seat
    transformGeo(
      createSculptedCushion({
        w,
        h: seatT,
        d: d - 0.03,
        r: 0.014,
        topCrown: 0.004,
        frontDrop: 0.006,
        wrinkleAmp: 0,
        seg: [8, 2, 8],
        tile,
        aoBottom: 0.18,
      }),
      [0, seatY - seatT / 2, 0.01],
    ),
    // Front tapered oak legs
    createTaperedLeg({ x: -x, z: zf, h: seatY - seatT * 0.6, rTop: 0.018, rBottom: 0.012, splayX: -0.05, splayZ: 0.05 }),
    createTaperedLeg({ x: x, z: zf, h: seatY - seatT * 0.6, rTop: 0.018, rBottom: 0.012, splayX: 0.05, splayZ: 0.05 }),
    // Continuous raked back legs running up into backrest posts
    createTubeBar([-x, 0.005, zb - 0.015], [-x, h - 0.025, zb - 0.045], 0.016, 10),
    createTubeBar([x, 0.005, zb - 0.015], [x, h - 0.025, zb - 0.045], 0.016, 10),
    // Side & front stretchers
    createTubeBar([-x, 0.16, zf], [x, 0.16, zf], 0.0095, 8),
    createTubeBar([-x, 0.16, zb - 0.01], [-x, 0.16, zf], 0.0095, 8),
    createTubeBar([x, 0.16, zb - 0.01], [x, 0.16, zf], 0.0095, 8),
    // Curved Scandinavian top crest rail + 3 vertical spindles
    transformGeo(
      createCurvedBackPanel({ w: w - 0.01, h: Math.min(0.11, backH * 0.3), t: 0.022, curve: 0.032, tile }),
      [0, h - Math.min(0.065, backH * 0.18), zb - 0.034],
      [-0.08, 0, 0],
    ),
  ];
  for (const frac of [-0.32, 0, 0.32]) {
    parts.push(createTubeBar([frac * (w - 0.08), seatY, zb - 0.015], [frac * (w - 0.08), h - 0.06, zb - 0.042], 0.0085, 8));
  }

  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.38 }],
  };
}

function buildOfficeChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('melange');
  const r = Math.min(w, d) / 2 - 0.03;
  const seatY = Math.min(0.48, h * 0.46);
  const seatT = 0.075;
  const backH = Math.max(0.35, h - seatY - 0.08);

  const frameParts: THREE.BufferGeometry[] = [];
  const steelParts: THREE.BufferGeometry[] = [
    createTubeBar([0, 0.065, 0], [0, seatY - seatT, 0], 0.024, 14, 0.96),
  ];
  // 5-star caster base + twin-wheel casters
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2;
    const ex = Math.cos(ang) * r;
    const ez = Math.sin(ang) * r;
    frameParts.push(
      createTubeBar([0, 0.08, 0], [ex, 0.052, ez], 0.016, 8),
      createKnobSphere(0.024, [ex, 0.024, ez], 0.75, 1, 1, 10),
    );
  }
  // Curved spine + armrests
  frameParts.push(
    createTubeBar([0, seatY - seatT * 0.6, -0.02], [0, seatY - seatT * 0.6, -d * 0.32], 0.02, 8),
    createTubeBar([0, seatY - seatT * 0.6, -d * 0.32], [0, seatY + backH * 0.45, -d * 0.38], 0.02, 8),
  );
  for (const sx of [-1, 1]) {
    const ax = sx * (w * 0.42);
    frameParts.push(
      createTubeBar([ax, seatY - 0.02, -0.02], [ax, seatY + 0.19, -0.02], 0.014, 8),
      transformGeo(createBeveledSlab({ w: 0.056, h: 0.024, d: d * 0.44, bevel: 0.008 }), [ax, seatY + 0.2, 0.01]),
    );
  }

  // Ergonomic waterfall upholstered seat & contoured lumbar mesh backrest
  const fabricParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({
        w: w * 0.82,
        h: seatT,
        d: d * 0.78,
        r: 0.032,
        topCrown: 0.012,
        frontDrop: 0.016,
        wrinkleAmp: 0.001,
        seg: [10, 4, 10],
        tile,
        aoBottom: 0.2,
      }),
      [0, seatY - seatT / 2, 0.02],
    ),
    transformGeo(
      createSculptedCushion({
        w: w * 0.74,
        h: backH,
        d: 0.055,
        r: 0.026,
        topCrown: 0.01,
        lumbarBulge: 0.022,
        curveBack: -0.042,
        wrinkleAmp: 0.001,
        seg: [10, 8, 3],
        tile,
        aoBottom: 0.18,
        tone: 1.06,
      }),
      [0, seatY + 0.08 + backH / 2, -d * 0.36],
      [-0.1, 0, 0],
    ),
  ];

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabricParts), role: { kind: 'mainFabric', preset: 'melange' } },
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'fixedMetal', color: '#27292d', finish: 'powder' } },
      { slot: 'steel', geometry: mergeAndDispose(steelParts), role: { kind: 'fixedMetal', color: '#aeb3b8', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.42 }],
  };
}

function buildBarStool(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const r = Math.min(w, d) / 2;
  const seatT = 0.034;
  const legR = r * 0.72;
  const fy = h * 0.32;

  const seatGeo = transformGeo(
    createBeveledDisc({ rx: r * 0.88, rz: r * 0.88, h: seatT, bevel: 0.011, seg: 32, tile: 0.8, dishDepth: 0.006 }),
    [0, h - seatT / 2, 0],
  );
  const legParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    legParts.push(createTubeBar([ca * legR * 1.05, 0.005, sa * legR * 1.05], [ca * legR * 0.65, h - seatT, sa * legR * 0.65], 0.011, 8));
  }
  // Circular footrest ring (12-segment closed polygon ring)
  const ringR = legR * 0.91;
  const ringSeg = 16;
  for (let i = 0; i < ringSeg; i++) {
    const a0 = (i / ringSeg) * Math.PI * 2;
    const a1 = ((i + 1) / ringSeg) * Math.PI * 2;
    legParts.push(createTubeBar([Math.cos(a0) * ringR, fy, Math.sin(a0) * ringR], [Math.cos(a1) * ringR, fy, Math.sin(a1) * ringR], 0.0085, 6));
  }
  return {
    layers: [
      { slot: 'seat', geometry: seatGeo, role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'oak') } },
      { slot: 'frame', geometry: mergeAndDispose(legParts), role: { kind: 'fixedMetal', color: '#282a2e', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.36 }],
  };
}

function buildBarChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const seatY = Math.min(h - 0.2, h * 0.67);
  const t = 0.016;
  const fx = w / 2 - 0.036;
  const front = d / 2 - 0.025;
  const back = -d / 2 + 0.025;
  const seatD = Math.min(0.38, d * 0.74);
  const seatZ = 0.03;
  const seatFront = seatZ + seatD / 2;
  const topY = h - 0.07;
  const topZ = -d / 2 + 0.06;
  const along = (y: number) => front + (y / topY) * (topZ - front);
  const footY = Math.min(0.24, seatY * 0.36);
  const backH = Math.min(0.22, h - seatY - 0.08);
  const backY = h - backH / 2 - 0.01;

  const frameParts: THREE.BufferGeometry[] = [
    createTubeBar([-fx, footY, along(footY)], [fx, footY, along(footY)], 0.01, 8),
    createTubeBar([-fx, seatY - t - 0.01, seatFront - 0.03], [fx, seatY - t - 0.01, seatFront - 0.03], 0.008, 8),
    createTubeBar([-fx, backY, along(backY)], [fx, backY, along(backY)], 0.008, 8),
  ];
  for (const sx of [-1, 1]) {
    frameParts.push(
      createTubeBar([sx * fx, 0.01, front], [sx * fx, topY, topZ], 0.011, 10),
      createTubeBar([sx * fx, 0.01, back], [sx * fx, seatY - t, seatFront - 0.03], 0.011, 10),
      createTubeBar([sx * fx, seatY - t - 0.01, seatFront - 0.03], [sx * fx, seatY - t - 0.01, along(seatY - t - 0.01)], 0.008, 8),
    );
  }
  const seatParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: w - 0.01, h: t, d: seatD, r: 0.008, topCrown: 0.003, frontDrop: 0.018, wrinkleAmp: 0, seg: [8, 2, 8] }),
      [0, seatY - t / 2, seatZ],
    ),
    transformGeo(
      createCurvedBackPanel({ w: w - 0.015, h: backH, t, curve: 0.048 }),
      [0, backY, topZ - 0.015],
      [-0.14, 0, 0],
    ),
  ];
  return {
    layers: [
      { slot: 'shell', geometry: mergeAndDispose(seatParts), role: { kind: 'mainPainted', roughness: 0.44 } },
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'fixedMetal', color: '#c4c7ca', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.34 }],
  };
}

function buildBench(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.036;
  const x = w / 2 - 0.085;
  const z = d / 2 - 0.06;
  const parts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.01, tile, aoBottom: 0.18 }), [0, h - topT / 2, 0]),
    createTubeBar([-x, 0.13, 0], [x, 0.13, 0], 0.012, 8),
  ];
  for (const sx of [-1, 1]) {
    parts.push(createTubeBar([sx * x, 0.13, -z], [sx * x, 0.13, z], 0.012, 8));
    for (const sz of [-1, 1]) {
      parts.push(createTaperedLeg({ x: sx * x, z: sz * z, h: h - topT, rTop: 0.022, rBottom: 0.014, splayX: sx * 0.07, splayZ: sz * 0.07 }));
    }
  }
  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.42 }],
  };
}

/* ────────────────────── 5. STORAGE & CABINETS ────────────────────── */

function buildWardrobe(w: number, d: number, h: number, doors: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const base = 0.08;
  const gap = 0.006;
  const dw = (w - 0.02) / doors;
  const fz = d / 2 - 0.012;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: h - base, d: d - 0.024, bevel: 0.006, tile, aoBottom: 0.22, tone: 0.96 }), [0, base + (h - base) / 2, -0.012]),
  ];
  const frontParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + 0.01 + dw * (i + 0.5);
    frontParts.push(
      transformGeo(createBeveledSlab({ w: dw - gap, h: h - base - 0.016, d: 0.022, bevel: 0.005, tile, tone: 1.02 }), [x, base + (h - base) / 2, fz]),
    );
    const side = doors === 1 ? 1 : i % 2 === 0 ? 1 : -1;
    const hx = x + side * (dw / 2 - 0.048);
    const hy = base + (h - base) * 0.48;
    handleParts.push(
      createTubeBar([hx, hy - 0.16, fz + 0.026], [hx, hy + 0.16, fz + 0.026], 0.0065, 8),
      createTubeBar([hx, hy - 0.13, fz + 0.01], [hx, hy - 0.13, fz + 0.026], 0.0045, 6),
      createTubeBar([hx, hy + 0.13, fz + 0.01], [hx, hy + 0.13, fz + 0.026], 0.0045, 6),
    );
  }
  const plinthGeo = createPlinthBlock(w - 0.05, base, d - 0.06, 0, -0.02);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.02 } : { kind: 'mainWood', preset, shade: 1.03 } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#b9b4aa', finish: 'brushed' } },
      { slot: 'plinth', geometry: plinthGeo, role: { kind: 'plinth', color: '#3a3836' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.48 }],
  };
}

function buildOpenWardrobe(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const t = 0.02;
  const tw = Math.min(0.62, w * 0.27);
  const mid = w - 2 * tw;
  const drawerTop = Math.min(0.34, h * 0.18);

  const frameParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: t, d, bevel: 0.004, tile }), [0, h - t / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 0.006, h: h - 0.006, d: 0.008, bevel: 0.001, tile, tone: 1.05 }), [0, h / 2, -d / 2 + 0.004]),
  ];
  for (const x of [-w / 2 + t / 2, -w / 2 + tw - t / 2, w / 2 - tw + t / 2, w / 2 - t / 2]) {
    frameParts.push(transformGeo(createBeveledSlab({ w: t, h, d, bevel: 0.004, tile, aoBottom: 0.2 }), [x, h / 2, 0]));
  }
  const drawerParts: THREE.BufferGeometry[] = [];
  const railParts: THREE.BufferGeometry[] = [
    createTubeBar([-mid / 2, h - 0.13, 0], [mid / 2, h - 0.13, 0], 0.013, 12),
    createTubeBar([-mid / 2, h * 0.46, 0], [mid / 2, h * 0.46, 0], 0.013, 12),
  ];
  for (const sx of [-1, 1]) {
    const cx = sx * (w / 2 - tw / 2);
    const iw = tw - 2 * t;
    frameParts.push(
      transformGeo(createBeveledSlab({ w: iw, h: t, d: d - 0.01, bevel: 0.003, tile }), [cx, 0.06, 0]),
      transformGeo(createBeveledSlab({ w: iw, h: 0.06, d: t, bevel: 0.003, tile, aoBottom: 0.22 }), [cx, 0.03, d / 2 - 0.03]),
    );
    for (let i = 0; i < 4; i++) {
      const y = drawerTop + ((h - t - drawerTop) / 4) * i;
      frameParts.push(transformGeo(createBeveledSlab({ w: iw, h: t, d: d - 0.012, bevel: 0.003, tile }), [cx, y + t / 2, 0]));
    }
    drawerParts.push(
      transformGeo(createBeveledSlab({ w: iw - 0.008, h: drawerTop - 0.08, d: 0.02, bevel: 0.004 }), [cx, (0.07 + drawerTop) / 2, d / 2 - 0.012]),
    );
    railParts.push(createTubeBar([cx - iw * 0.18, (0.07 + drawerTop) / 2 + 0.03, d / 2 + 0.006], [cx + iw * 0.18, (0.07 + drawerTop) / 2 + 0.03, d / 2 + 0.006], 0.005, 8));
  }
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.48 } : { kind: 'mainWood', preset } },
      { slot: 'drawers', geometry: mergeAndDispose(drawerParts), role: { kind: 'fixedPainted', color: '#f3f2ee', roughness: 0.44 } },
      { slot: 'rails', geometry: mergeAndDispose(railParts), role: { kind: 'fixedMetal', color: '#cfd2d6', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.18, opacity: 0.46 }],
  };
}

function buildDrawers(w: number, d: number, h: number, base: number, cols: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const topT = 0.024;
  const rows = Math.max(1, Math.min(6, Math.round((h - base) / 0.19)));
  const dh = (h - base - topT - 0.012) / rows;
  const cw = (w - 0.02) / cols;
  const fz = d / 2 - 0.01;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w + 0.014, h: topT, d: d + 0.01, bevel: 0.007, tile, tone: 0.96 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: h - base - topT, d: d - 0.022, bevel: 0.006, tile, aoBottom: 0.22 }), [0, base + (h - base - topT) / 2, -0.01]),
  ];
  const lx = w / 2 - Math.min(0.065, w * 0.14);
  const lz = d / 2 - Math.min(0.06, d * 0.14);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bodyParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: base + 0.01, rTop: 0.02, rBottom: 0.013, splayX: sx * 0.07, splayZ: sz * 0.06 }));
    }
  }

  const frontParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + 0.01 + cw * (c + 0.5);
      const y = base + 0.006 + dh * (r + 0.5);
      frontParts.push(transformGeo(createBeveledSlab({ w: cw - 0.008, h: dh - 0.008, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [x, y, fz]));
      const hw = Math.min(0.08, cw * 0.18);
      handleParts.push(createTubeBar([x - hw, y + dh * 0.18, fz + 0.018], [x + hw, y + dh * 0.18, fz + 0.018], 0.0055, 8));
    }
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.03 } : { kind: 'mainWood', preset, shade: 1.04 } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#b7b2a8', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.2, opacity: 0.46 }],
  };
}

function buildSideboard(w: number, d: number, h: number, doors: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const base = 0.16;
  const topT = 0.026;
  const dw = (w - 0.03) / doors;
  const fz = d / 2 - 0.01;
  const innerH = h - topT - base;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w + 0.022, h: topT, d: d + 0.012, bevel: 0.008, tile, tone: 0.94 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: innerH, d: d - 0.022, bevel: 0.006, tile, aoBottom: 0.22 }), [0, base + innerH / 2, -0.01]),
  ];
  const lx = w / 2 - 0.085;
  const lz = d / 2 - 0.065;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bodyParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: base + 0.01, rTop: 0.022, rBottom: 0.013, splayX: sx * 0.08, splayZ: sz * 0.06 }));
    }
  }
  const frontParts: THREE.BufferGeometry[] = [];
  const knobParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + 0.015 + dw * (i + 0.5);
    frontParts.push(transformGeo(createBeveledSlab({ w: dw - 0.008, h: innerH - 0.02, d: 0.018, bevel: 0.004, tile, tone: 1.04 }), [x, base + innerH / 2, fz]));
    // Fluted vertical reeds on each door
    for (let g = 1; g < 6; g++) {
      frontParts.push(
        transformGeo(createBeveledSlab({ w: 0.008, h: innerH - 0.05, d: 0.007, bevel: 0.002, tile, tone: 0.96 }), [x - dw / 2 + (dw / 6) * g, base + innerH / 2, fz + 0.01]),
      );
    }
    const side = i % 2 === 0 ? 1 : -1;
    const kx = x + side * (dw / 2 - 0.042);
    const ky = base + innerH * 0.62;
    knobParts.push(createTubeBar([kx, ky - 0.032, fz + 0.022], [kx, ky + 0.032, fz + 0.022], 0.006, 8));
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.04 } : { kind: 'mainWood', preset, shade: 1.05 } },
      { slot: 'knobs', geometry: mergeAndDispose(knobParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.2, opacity: 0.48 }],
  };
}

function buildTvBench(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const base = 0.11;
  const topT = 0.025;
  const sw = w / 3;
  const fz = d / 2 - 0.01;
  const inner = h - base - topT;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w + 0.012, h: topT, d: d + 0.008, bevel: 0.007, tile, tone: 0.95 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: inner, d: d - 0.022, bevel: 0.006, tile, aoBottom: 0.22 }), [0, base + inner / 2, -0.01]),
    transformGeo(createBeveledSlab({ w: sw - 0.028, h: 0.018, d: d - 0.05, bevel: 0.003, tile }), [0, base + inner / 2, 0.004]),
  ];
  const lx = w / 2 - 0.085;
  const lz = d / 2 - 0.06;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bodyParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: base + 0.01, rTop: 0.02, rBottom: 0.013, splayX: sx * 0.08, splayZ: sz * 0.06 }));
    }
  }
  const nicheGeo = transformGeo(createBeveledSlab({ w: sw - 0.028, h: inner - 0.028, d: 0.022, bevel: 0.002, tone: 0.72 }), [0, base + inner / 2, fz - 0.005]);
  const frontParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const x = sx * sw;
    for (let r = 0; r < 2; r++) {
      const y = base + (inner * (r + 0.5)) / 2;
      frontParts.push(transformGeo(createBeveledSlab({ w: sw - 0.014, h: inner / 2 - 0.01, d: 0.018, bevel: 0.004, tile, tone: 1.04 }), [x, y, fz]));
      handleParts.push(createTubeBar([x - sw * 0.14, y, fz + 0.018], [x + sw * 0.14, y, fz + 0.018], 0.005, 8));
    }
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.04 } : { kind: 'mainWood', preset, shade: 1.05 } },
      { slot: 'niche', geometry: nicheGeo, role: { kind: 'plinth', color: '#463f38' } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#2b2d30', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.2, opacity: 0.48 }],
  };
}

const BOOK_PALETTE = ['#8f4338', '#355070', '#c8a454', '#4a6b52', '#ded8cb', '#685978'];

function buildBookcase(w: number, d: number, h: number, shelves: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const t = 0.022;
  const plinth = 0.065;
  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: t, h, d, bevel: 0.004, tile, aoBottom: 0.2 }), [-w / 2 + t / 2, h / 2, 0]),
    transformGeo(createBeveledSlab({ w: t, h, d, bevel: 0.004, tile, aoBottom: 0.2 }), [w / 2 - t / 2, h / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * t, h: t, d, bevel: 0.004, tile }), [0, h - t / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * t, h: plinth, d: d - 0.02, bevel: 0.004, tile, aoBottom: 0.24 }), [0, plinth / 2, 0.008]),
    transformGeo(createBeveledSlab({ w: w - 2 * t, h, d: 0.01, bevel: 0.001, tile, tone: 0.92 }), [0, h / 2, -d / 2 + 0.005]),
  ];
  const bays = shelves + 1;
  const bay = (h - plinth - t) / bays;
  for (let i = 1; i < bays; i++) {
    bodyParts.push(transformGeo(createBeveledSlab({ w: w - 2 * t, h: t, d: d - 0.012, bevel: 0.003, tile }), [0, plinth + bay * i, 0.004]));
  }

  // Merge all books into 1 single vertex-colored BufferGeometry (1 draw call instead of 6!)
  const bookGeos: THREE.BufferGeometry[] = [];
  const inner = w - 2 * t - 0.024;
  for (let b = 0; b < bays; b++) {
    if (b % 2 === 1 && b !== bays - 1) continue;
    const y0 = plinth + bay * b + (b ? t / 2 : 0);
    let x = -inner / 2;
    const end = inner * (b % 4 === 0 ? 0.65 : 0.94) - inner / 2;
    let n = b * 7;
    while (x < end) {
      const bw = 0.022 + ((n * 37) % 11) * 0.003;
      const bh = Math.min(bay - t - 0.022, 0.19 + ((n * 53) % 7) * 0.012);
      const bd = Math.min(d - 0.05, 0.19);
      const col = new THREE.Color(BOOK_PALETTE[n % BOOK_PALETTE.length]);
      const g = createBeveledSlab({ w: bw, h: bh, d: bd, bevel: 0.0025, seg: [2, 1, 2], aoBottom: 0.18 });
      const ca = g.getAttribute('color');
      for (let vi = 0; vi < ca.count; vi++) {
        const ao = ca.getX(vi);
        ca.setXYZ(vi, col.r * ao, col.g * ao, col.b * ao);
      }
      ca.needsUpdate = true;
      bookGeos.push(transformGeo(g, [x + bw / 2, y0 + bh / 2, 0.005]));
      x += bw + 0.003;
      n++;
    }
  }
  const layers: FurnitureLayer[] = [
    { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.48 } : { kind: 'mainWood', preset } },
  ];
  if (bookGeos.length) {
    layers.push({ slot: 'books', geometry: mergeAndDispose(bookGeos), role: { kind: 'fixedPainted', color: '#ffffff', roughness: 0.78 } });
  }
  return {
    layers,
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.44 }],
  };
}

/* ────────────────────── 6. FLOOR LAMP, FLOOR MIRROR & RUGS ────────────────────── */

function buildFloorLamp(w: number, d: number, h: number): FurnitureMeshBundle {
  const rb = Math.min(w, d) / 2;
  const rt = rb * 0.78;
  const sh = Math.min(0.35, h * 0.22);
  const shadeY = h - sh / 2;

  const metalParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: rb * 0.7, rz: rb * 0.7, h: 0.024, bevel: 0.008, seg: 32, aoBottom: 0.24 }), [0, 0.012, 0]),
    createTubeBar([0, 0.02, 0], [0, h - sh * 0.55, 0], 0.011, 12),
    // Subtle brass socket collar
    createTubeBar([0, h - sh * 0.55, 0], [0, h - sh * 0.42, 0], 0.018, 12),
  ];
  const shadeGeo = new THREE.CylinderGeometry(rt, rb, sh, 36, 2, true);
  setVertexAO(shadeGeo, (_x, y) => {
    const t = Math.max(0, Math.min(1, (y + sh / 2) / Math.max(0.01, sh)));
    return 0.94 + 0.08 * Math.sin(t * Math.PI);
  });
  shadeGeo.translate(0, shadeY, 0);

  return {
    layers: [
      { slot: 'stand', geometry: mergeAndDispose(metalParts), role: { kind: 'fixedMetal', color: '#27292d', finish: 'powder' } },
      { slot: 'shade', geometry: shadeGeo, role: { kind: 'mainShade' }, receiveShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: rb * 2.1, d: rb * 2.1, opacity: 0.42 }],
  };
}

function buildFloorMirror(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const lean = Math.atan2(Math.max(0.03, d - 0.06), h);
  const len = h / Math.cos(lean);
  const f = 0.044;
  const t = 0.032;

  const frameLocal: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: f, h: len, d: t, bevel: 0.007, tile }), [-w / 2 + f / 2, len / 2, 0]),
    transformGeo(createBeveledSlab({ w: f, h: len, d: t, bevel: 0.007, tile }), [w / 2 - f / 2, len / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * f + 0.006, h: f, d: t, bevel: 0.007, tile }), [0, len - f / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * f + 0.006, h: f, d: t, bevel: 0.007, tile }), [0, f / 2, 0]),
  ];
  const frameGeo = transformGeo(mergeAndDispose(frameLocal), [0, 0, d / 2 - t / 2], [-lean, 0, 0]);
  const standGeo = createTubeBar([0, h * 0.56, d / 2 - h * 0.56 * Math.tan(lean) - 0.02], [0, 0.01, -d / 2 + 0.03], 0.014, 10);
  const glassGeo = transformGeo(
    createBeveledSlab({ w: w - 2 * f, h: len - 2 * f, d: 0.008, bevel: 0.001, seg: [2, 2, 1], aoBottom: 0.06 }),
    [0, 0, d / 2 - t / 2],
  );
  // Translate glass center to len/2 before tilting
  glassGeo.translate(0, len / 2, -(d / 2 - t / 2));
  transformGeo(glassGeo, [0, 0, d / 2 - t / 2], [-lean, 0, 0]);

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose([frameGeo, standGeo]), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'glass', geometry: glassGeo, role: { kind: 'mirror' }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.36 }],
  };
}

function buildRug(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('wool');
  const t = Math.max(0.014, h);
  const rugGeo = transformGeo(
    createSculptedCushion({
      w,
      h: t,
      d,
      r: Math.min(0.01, t * 0.48),
      topCrown: 0.002,
      bottomCrown: 0,
      sideBulge: 0.002,
      frontDrop: 0,
      seamPinch: 0.001,
      wrinkleAmp: 0.0006,
      seg: [10, 2, 12],
      tile,
      aoBottom: 0.28,
      aoTopBoost: 0.02,
    }),
    [0, t / 2, 0],
  );
  const borderGeo = transformGeo(
    createBeveledSlab({ w: w * 0.86, h: 0.003, d: d * 0.88, bevel: 0.001, tile, tone: 1.05, aoBottom: 0.04 }),
    [0, t + 0.001, 0],
  );
  return {
    layers: [
      { slot: 'rug', geometry: rugGeo, role: { kind: 'mainFabric', preset: 'wool' }, castShadow: false },
      { slot: 'inset', geometry: borderGeo, role: { kind: 'mainFabric', preset: 'linen', shade: 1.08 }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.08, d: d + 0.08, opacity: 0.22 }],
  };
}

function buildRoundRug(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('wool');
  const t = Math.max(0.014, h);
  const outerGeo = transformGeo(
    createBeveledDisc({ rx: w / 2, rz: d / 2, h: t, bevel: Math.min(0.007, t * 0.48), seg: 48, tile, aoBottom: 0.28 }),
    [0, t / 2, 0],
  );
  const innerGeo = transformGeo(
    createBeveledDisc({ rx: w * 0.42, rz: d * 0.42, h: 0.003, bevel: 0.001, seg: 40, tile, tone: 1.04 }),
    [0, t + 0.001, 0],
  );
  return {
    layers: [
      { slot: 'rug', geometry: outerGeo, role: { kind: 'mainFabric', preset: 'wool' }, castShadow: false },
      { slot: 'inset', geometry: innerGeo, role: { kind: 'mainFabric', preset: 'linen', shade: 1.08 }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.08, d: d + 0.08, opacity: 0.22 }],
  };
}

/* ────────────────────── 7. NEW COMMON FURNITURE (14 PIECES) ────────────────────── */

function buildLoungeChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const fabricTile = fabricTileMeters('boucle');
  const woodTile = woodTileMeters('oak');
  const armW = 0.044;
  const ax = w / 2 - armW / 2 - 0.01;
  const seatH = Math.min(0.41, h * 0.5);
  const innerW = w - 2 * armW - 0.03;

  // Sculpted mid-century angled oak frame (A-frame side legs + sloped armrests + rails)
  const woodParts: THREE.BufferGeometry[] = [
    createTubeBar([-ax, seatH - 0.08, d * 0.34], [ax, seatH - 0.08, d * 0.34], 0.016, 10),
    createTubeBar([-ax, seatH - 0.14, -d * 0.26], [ax, seatH - 0.14, -d * 0.26], 0.016, 10),
  ];
  for (const sx of [-1, 1]) {
    const x = sx * ax;
    woodParts.push(
      // Front leg angling slightly forward
      createTubeBar([x, 0.008, d * 0.38], [x, seatH + 0.18, d * 0.28], 0.02, 10),
      // Back leg raked back
      createTubeBar([x, 0.008, -d * 0.38], [x, seatH + 0.14, -d * 0.24], 0.02, 10),
      // Gently sloped flat oak armrest paddle
      transformGeo(
        createBeveledSlab({ w: armW, h: 0.028, d: d * 0.66, bevel: 0.009, tile: woodTile }),
        [x, seatH + 0.16, 0.02],
        [0.08, 0, 0],
      ),
      // Side seat rail
      createTubeBar([x, seatH - 0.08, d * 0.34], [x, seatH - 0.15, -d * 0.26], 0.018, 10),
    );
  }

  // Plump tilted bouclé seat & back cushions + piping
  const seatD = d * 0.62;
  const cushH = 0.135;
  const backH = Math.max(0.36, h - seatH + 0.05);
  const fabricParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({
        w: innerW,
        h: cushH,
        d: seatD,
        r: 0.04,
        topCrown: 0.022,
        frontDrop: 0.014,
        seamPinch: 0.003,
        wrinkleAmp: 0.0022,
        seg: [11, 5, 10],
        tile: fabricTile,
        aoBottom: 0.2,
      }),
      [0, seatH - 0.02, 0.06],
      [-0.1, 0, 0],
    ),
    transformGeo(
      createSculptedCushion({
        w: innerW,
        h: backH,
        d: 0.14,
        r: 0.044,
        topCrown: 0.012,
        topTaper: 0.2,
        lumbarBulge: 0.022,
        seamPinch: 0.003,
        wrinkleAmp: 0.0024,
        tufts: [[-0.25, 0.08], [0.25, 0.08]],
        seg: [11, 8, 5],
        tile: fabricTile,
        seed: 9,
        aoBottom: 0.22,
      }),
      [0, seatH + backH * 0.44 - 0.02, -d * 0.24],
      [-0.26, 0, 0],
    ),
  ];

  const pipingParts: THREE.BufferGeometry[] = [
    transformGeo(
      createPipingLoop({ w: innerW - 0.014, d: seatD - 0.014, cornerR: 0.036, tubeR: 0.0045, plane: 'xz', archY: 0.01, tile: fabricTile }),
      [0, seatH + cushH * 0.34, 0.06],
      [-0.1, 0, 0],
    ),
    transformGeo(
      createPipingLoop({ w: innerW - 0.008, d: backH - 0.01, cornerR: 0.042, tubeR: 0.0042, plane: 'xy', tile: fabricTile }),
      [0, seatH + backH * 0.44 - 0.02, -d * 0.24],
      [-0.26, 0, 0],
    ),
  ];

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabricParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'piping', geometry: mergeAndDispose(pipingParts), role: { kind: 'mainPiping', preset: 'boucle' } },
      { slot: 'frame', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#b58654', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.48 }],
  };
}

function buildUpholsteredBed(w: number, d: number, h: number): FurnitureMeshBundle {
  const fabricTile = fabricTileMeters('linen');
  const legH = 0.09;
  const hbT = 0.13;
  const railH = 0.24;
  const mattH = 0.22;
  const mw = w - 0.12;
  const ml = d - hbT - 0.08;
  const mz = -d / 2 + hbT + 0.02 + ml / 2;
  const mattTop = legH + railH - 0.05 + mattH;
  const duvetL = ml * 0.72;
  const headH = Math.max(mattTop + 0.34, h);

  const frameParts: THREE.BufferGeometry[] = [
    // Plush vertical channel-tufted fabric headboard
    transformGeo(
      createSculptedCushion({
        w,
        h: headH - legH * 0.5,
        d: hbT,
        r: 0.045,
        topCrown: 0.016,
        sideBulge: 0.01,
        channels: [-0.6, -0.3, 0, 0.3, 0.6],
        wrinkleAmp: 0.0014,
        seg: [16, 6, 4],
        tile: fabricTile,
        aoBottom: 0.2,
      }),
      [0, legH * 0.5 + (headH - legH * 0.5) / 2, -d / 2 + hbT / 2],
    ),
    // Padded upholstered base surround
    transformGeo(
      createSculptedCushion({
        w,
        h: railH,
        d: d - hbT + 0.02,
        r: 0.028,
        topCrown: 0.002,
        sideBulge: 0.006,
        wrinkleAmp: 0.001,
        seg: [10, 3, 12],
        tile: fabricTile,
        aoBottom: 0.24,
        tone: 0.95,
      }),
      [0, legH + railH / 2, hbT / 2],
    ),
  ];

  const legParts: THREE.BufferGeometry[] = [];
  const lx = w / 2 - 0.09;
  for (const sx of [-1, 1]) {
    legParts.push(
      createTaperedLeg({ x: sx * lx, z: -d / 2 + 0.09, h: legH + 0.01, rTop: 0.024, rBottom: 0.016 }),
      createTaperedLeg({ x: sx * lx, z: d / 2 - 0.09, h: legH + 0.01, rTop: 0.024, rBottom: 0.016 }),
    );
  }

  const mattGeo = transformGeo(
    createSculptedCushion({ w: mw, h: mattH, d: ml, r: 0.048, topCrown: 0.016, wrinkleAmp: 0.0016, seg: [10, 4, 12], tile: fabricTile }),
    [0, mattTop - mattH / 2, mz],
  );
  const duvetParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({
        w: mw + 0.07,
        h: mattH * 0.64,
        d: duvetL,
        r: 0.056,
        topCrown: 0.028,
        sideBulge: 0.016,
        frontDrop: 0.025,
        wrinkleAmp: 0.0044,
        seg: [12, 4, 12],
        tile: fabricTile,
        seed: 7,
        aoBottom: 0.22,
      }),
      [0, mattTop - mattH * 0.14, mz + ml / 2 - duvetL / 2 + 0.025],
    ),
    transformGeo(
      createSculptedCushion({
        w: mw + 0.075,
        h: 0.056,
        d: duvetL * 0.21,
        r: 0.024,
        topCrown: 0.014,
        wrinkleAmp: 0.003,
        seg: [10, 3, 5],
        tile: fabricTile,
        seed: 19,
        tone: 0.96,
      }),
      [0, mattTop + 0.048, mz + ml / 2 - duvetL + duvetL * 0.11 + 0.015],
    ),
  ];

  const throwGeo = transformGeo(
    createSculptedCushion({
      w: mw + 0.085,
      h: 0.048,
      d: Math.min(0.5, ml * 0.25),
      r: 0.022,
      topCrown: 0.012,
      wrinkleAmp: 0.0036,
      seg: [10, 3, 6],
      tile: fabricTile,
      seed: 31,
    }),
    [0, mattTop + 0.038, mz + ml / 2 - Math.min(0.32, ml * 0.16)],
  );

  const pw = Math.min(0.68, (mw - 0.14) / 2);
  const pillowParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    pillowParts.push(
      transformGeo(createThrowPillow({ w: pw, h: 0.44, d: 0.15, tile: fabricTile, seed: sx < 0 ? 41 : 53 }), [sx * (pw / 2 + 0.04), mattTop + 0.14, -d / 2 + hbT + 0.22], [-0.55, 0, 0]),
    );
  }
  const accentParts: THREE.BufferGeometry[] = [
    transformGeo(createThrowPillow({ w: 0.46, h: 0.32, d: 0.13, tile: fabricTile, seed: 61 }), [0, mattTop + 0.11, -d / 2 + hbT + 0.38], [-0.42, 0, 0]),
  ];

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'legs', geometry: mergeAndDispose(legParts), role: { kind: 'fixedWood', color: '#7a5a40', preset: 'walnut' } },
      { slot: 'mattress', geometry: mattGeo, role: { kind: 'fixedFabric', color: '#f5f3ee', preset: 'linen' } },
      { slot: 'duvet', geometry: mergeAndDispose(duvetParts), role: { kind: 'fixedFabric', color: '#ece7dd', preset: 'linen' } },
      { slot: 'throw', geometry: throwGeo, role: { kind: 'mainAccent', preset: 'wool' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'fixedFabric', color: '#fbfaf7', preset: 'linen' } },
      { slot: 'accent', geometry: mergeAndDispose(accentParts), role: { kind: 'mainAccent', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.28, d: d + 0.28, opacity: 0.56 }],
  };
}

function buildBunkBed(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const fabricTile = fabricTileMeters('linen');
  const post = 0.056;
  const lowY = 0.26;
  const highY = Math.max(1.18, h - 0.52);
  const mattH = 0.16;
  const mw = w - 2 * post - 0.02;
  const ml = d - 2 * post - 0.02;

  const frameParts: THREE.BufferGeometry[] = [];
  // 4 full-height corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      frameParts.push(
        transformGeo(createBeveledSlab({ w: post, h, d: post, bevel: 0.008, tile, aoBottom: 0.22 }), [sx * (w / 2 - post / 2), h / 2, sz * (d / 2 - post / 2)]),
      );
    }
  }
  // Side & end rails for lower and upper bunks
  for (const y of [lowY, highY]) {
    for (const sx of [-1, 1]) {
      frameParts.push(transformGeo(createBeveledSlab({ w: 0.028, h: 0.13, d: ml + 0.02, bevel: 0.005, tile }), [sx * (w / 2 - post / 2), y, 0]));
    }
    for (const sz of [-1, 1]) {
      frameParts.push(transformGeo(createBeveledSlab({ w: mw + 0.02, h: 0.13, d: 0.028, bevel: 0.005, tile }), [0, y, sz * (d / 2 - post / 2)]));
    }
  }
  // Head & foot horizontal slats + upper safety guardrails
  for (const sz of [-1, 1]) {
    for (const ry of [lowY + 0.22, lowY + 0.38, highY + 0.24, highY + 0.38]) {
      frameParts.push(transformGeo(createBeveledSlab({ w: mw + 0.02, h: 0.045, d: 0.022, bevel: 0.004, tile }), [0, ry, sz * (d / 2 - post / 2)]));
    }
  }
  // Full back guardrail + partial front guardrail (leaves ladder opening near +z)
  for (const ry of [highY + 0.22, highY + 0.36]) {
    frameParts.push(
      transformGeo(createBeveledSlab({ w: 0.024, h: 0.052, d: ml + 0.02, bevel: 0.004, tile }), [-(w / 2 - post / 2), ry, 0]),
      transformGeo(createBeveledSlab({ w: 0.024, h: 0.052, d: ml * 0.72, bevel: 0.004, tile }), [w / 2 - post / 2, ry, -ml * 0.14]),
    );
  }
  // Front-right ladder rails & 5 rungs
  const ladX = w / 2 + 0.016;
  const ladZ0 = d / 2 - post - 0.08;
  const ladZ1 = ladZ0 - 0.38;
  const ladTop = highY + 0.28;
  frameParts.push(
    createTubeBar([ladX, 0.01, ladZ0], [ladX - 0.03, ladTop, ladZ0], 0.016, 10),
    createTubeBar([ladX, 0.01, ladZ1], [ladX - 0.03, ladTop, ladZ1], 0.016, 10),
  );
  for (let i = 1; i <= 5; i++) {
    const f = i / 6;
    const y = f * ladTop;
    const x = ladX - 0.03 * f;
    frameParts.push(createTubeBar([x, y, ladZ1], [x, y, ladZ0], 0.012, 8));
  }

  // Upper & lower mattresses, blankets & pillows
  const mattParts: THREE.BufferGeometry[] = [];
  const blanketParts: THREE.BufferGeometry[] = [];
  const pillowParts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 2; k++) {
    const y = (k === 0 ? lowY : highY) + 0.03;
    mattParts.push(
      transformGeo(createSculptedCushion({ w: mw, h: mattH, d: ml, r: 0.038, topCrown: 0.012, seg: [8, 3, 12], tile: fabricTile }), [0, y + mattH / 2, 0]),
    );
    blanketParts.push(
      transformGeo(
        createSculptedCushion({ w: mw + 0.02, h: 0.075, d: ml * 0.68, r: 0.032, topCrown: 0.016, wrinkleAmp: 0.003, seg: [8, 3, 10], tile: fabricTile, seed: 10 + k * 7 }),
        [0, y + mattH - 0.01, ml * 0.15],
      ),
    );
    pillowParts.push(
      transformGeo(createThrowPillow({ w: mw * 0.72, h: 0.34, d: 0.115, tile: fabricTile, seed: 20 + k * 9 }), [0, y + mattH + 0.09, -ml / 2 + 0.22], [-0.52, 0, 0]),
    );
  }

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'mattress', geometry: mergeAndDispose(mattParts), role: { kind: 'fixedFabric', color: '#f3f1ec', preset: 'linen' } },
      { slot: 'blanket', geometry: mergeAndDispose(blanketParts), role: { kind: 'fixedFabric', color: '#cad3d8', preset: 'melange' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'fixedFabric', color: '#fbfaf7', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.24, d: d + 0.24, opacity: 0.5 }],
  };
}

function buildDressingTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const deskH = Math.min(0.76, h * 0.57);
  const topT = 0.024;
  const apronH = 0.13;
  const legH = deskH - topT - apronH;
  const mirrorR = Math.min(0.28, (h - deskH) * 0.46, w * 0.32);
  const mirrorY = deskH + mirrorR + 0.04;
  const mirrorZ = -d / 2 + 0.065;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.008, tile, aoBottom: 0.16 }), [0, deskH - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 0.03, h: apronH, d: d - 0.04, bevel: 0.005, tile, aoBottom: 0.2, tone: 0.96 }), [0, legH + apronH / 2, -0.01]),
    // Mirror cradle stand posts
    createTubeBar([-mirrorR * 0.55, deskH, mirrorZ], [-mirrorR * 0.55, mirrorY - mirrorR * 0.45, mirrorZ], 0.014, 10),
    createTubeBar([mirrorR * 0.55, deskH, mirrorZ], [mirrorR * 0.55, mirrorY - mirrorR * 0.45, mirrorZ], 0.014, 10),
    // Round wooden mirror outer rim
    transformGeo(createBeveledDisc({ rx: mirrorR + 0.024, rz: mirrorR + 0.024, h: 0.026, bevel: 0.008, seg: 40, tile }), [0, mirrorY, mirrorZ], [Math.PI / 2, 0, 0]),
  ];
  const lx = w / 2 - 0.075;
  const lz = d / 2 - 0.065;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bodyParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: legH + 0.03, rTop: 0.022, rBottom: 0.013, splayX: sx * 0.08, splayZ: sz * 0.06 }));
    }
  }

  // Two chamfered drawer fronts + brushed brass knobs
  const dw = (w - 0.06) / 2;
  const frontParts: THREE.BufferGeometry[] = [];
  const knobParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const cx = sx * (dw / 2 + 0.004);
    frontParts.push(transformGeo(createBeveledSlab({ w: dw - 0.006, h: apronH - 0.016, d: 0.018, bevel: 0.004, tile, tone: 1.04 }), [cx, legH + apronH / 2, d / 2 - 0.018]));
    knobParts.push(createKnobSphere(0.012, [cx, legH + apronH / 2, d / 2 + 0.004], 1, 1, 0.85));
  }

  const mirrorGlass = transformGeo(
    createBeveledDisc({ rx: mirrorR, rz: mirrorR, h: 0.008, bevel: 0.001, seg: 40, aoBottom: 0.04 }),
    [0, mirrorY, mirrorZ + 0.012],
    [Math.PI / 2, 0, 0],
  );

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.03 } : { kind: 'mainWood', preset, shade: 1.04 } },
      { slot: 'knobs', geometry: mergeAndDispose(knobParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'mirror', geometry: mirrorGlass, role: { kind: 'mirror' }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.38 }],
  };
}

function buildOvalTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.032;
  const colH = h - topT - 0.025;
  const px = w * 0.27;
  const colR = Math.min(0.14, d * 0.15);

  const parts: THREE.BufferGeometry[] = [
    // Sculpted beveled elliptical tabletop
    transformGeo(createBeveledDisc({ rx: w / 2, rz: d / 2, h: topT, bevel: 0.011, seg: 52, tile, aoBottom: 0.18 }), [0, h - topT / 2, 0]),
    // Connecting under-top beam
    transformGeo(createBeveledSlab({ w: px * 2, h: 0.045, d: colR * 1.1, bevel: 0.006, tile, tone: 0.92 }), [0, h - topT - 0.024, 0]),
  ];
  // Twin fluted architectural pedestal columns + rounded base shoes
  for (const sx of [-1, 1]) {
    const cx = sx * px;
    parts.push(
      transformGeo(createBeveledDisc({ rx: colR * 1.18, rz: colR * 1.75, h: 0.028, bevel: 0.007, seg: 32, tile, aoBottom: 0.24, tone: 0.94 }), [cx, 0.014, 0]),
      transformGeo(createBeveledDisc({ rx: colR * 0.88, rz: colR * 1.38, h: colH, bevel: 0.008, seg: 28, tile, tone: 0.96 }), [cx, 0.025 + colH / 2, 0]),
    );
    // Decorative vertical flutes around each pillar
    const reeds = 12;
    for (let i = 0; i < reeds; i++) {
      const a = (i / reeds) * Math.PI * 2;
      const rx = cx + Math.cos(a) * colR * 0.88;
      const rz = Math.sin(a) * colR * 1.38;
      parts.push(createTubeBar([rx, 0.03, rz], [rx, h - topT - 0.01, rz], 0.011, 6, 0.95));
    }
  }
  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w * 0.94, d: d * 0.94, opacity: 0.38 }],
  };
}

function buildNestingTables(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const mainPreset = woodPresetForHex(color, 'walnut');
  const mainTile = woodTileMeters(mainPreset);
  const subTile = woodTileMeters('oak');

  const r1 = Math.min(w * 0.36, d * 0.45);
  const h1 = h;
  const c1x = -w / 2 + r1 + 0.02;
  const c1z = -d / 2 + r1 + 0.02;

  const r2 = r1 * 0.76;
  const h2 = h * 0.81;
  const c2x = w / 2 - r2 - 0.02;
  const c2z = d / 2 - r2 - 0.02;

  const makeTable = (cx: number, cz: number, rad: number, ht: number, tile: number) => {
    const t = 0.024;
    const arr: THREE.BufferGeometry[] = [
      transformGeo(createBeveledDisc({ rx: rad, rz: rad, h: t, bevel: 0.009, seg: 36, tile, aoBottom: 0.16 }), [cx, ht - t / 2, cz]),
    ];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      const lr = rad * 0.66;
      arr.push(createTaperedLeg({ x: cx + Math.cos(a) * lr, z: cz + Math.sin(a) * lr, h: ht - t, rTop: 0.018, rBottom: 0.011, splayX: Math.cos(a) * 0.1, splayZ: Math.sin(a) * 0.1 }));
    }
    return mergeAndDispose(arr);
  };

  return {
    layers: [
      { slot: 'large', geometry: makeTable(c1x, c1z, r1, h1, mainTile), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset: mainPreset } },
      { slot: 'small', geometry: makeTable(c2x, c2z, r2, h2, subTile), role: { kind: 'fixedWood', color: '#c8a376', preset: 'oak' } },
    ],
    shadows: [
      { x: c1x, z: c1z, w: r1 * 2.35, d: r1 * 2.35, opacity: 0.44 },
      { x: c2x, z: c2z, w: r2 * 2.35, d: r2 * 2.35, opacity: 0.4 },
    ],
  };
}

function buildConsoleTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.028;
  const shelfY = 0.18;
  const x = w / 2 - 0.032;
  const z = d / 2 - 0.028;

  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.008, tile, aoBottom: 0.16 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 0.08, h: 0.02, d: d - 0.07, bevel: 0.005, tile, tone: 0.94, aoBottom: 0.22 }), [0, shelfY, 0]),
  ];
  const frameParts: THREE.BufferGeometry[] = [
    createTubeBar([-x, h - topT - 0.012, -z], [x, h - topT - 0.012, -z], 0.011, 8),
    createTubeBar([-x, h - topT - 0.012, z], [x, h - topT - 0.012, z], 0.011, 8),
    createTubeBar([-x, shelfY - 0.01, -z], [x, shelfY - 0.01, -z], 0.01, 8),
    createTubeBar([-x, shelfY - 0.01, z], [x, shelfY - 0.01, z], 0.01, 8),
  ];
  for (const sx of [-1, 1]) {
    frameParts.push(
      createTubeBar([sx * x, 0.008, -z], [sx * x, h - topT, -z], 0.012, 8),
      createTubeBar([sx * x, 0.008, z], [sx * x, h - topT, z], 0.012, 8),
      createTubeBar([sx * x, shelfY - 0.01, -z], [sx * x, shelfY - 0.01, z], 0.01, 8),
      createTubeBar([sx * x, h - topT - 0.012, -z], [sx * x, h - topT - 0.012, z], 0.011, 8),
    );
  }
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'fixedMetal', color: '#27292d', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.18, opacity: 0.36 }],
  };
}

function buildCornerDesk(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.028;
  const mainD = Math.min(d * 0.56, 0.64);
  const retW = Math.min(w * 0.42, 0.56);
  const retD = d - mainD;
  const under = h - topT;
  const pedH = under - 0.05;
  const pedW = retW - 0.05;
  const pedD = Math.min(0.46, retD - 0.04);
  const pedX = w / 2 - retW / 2;
  const pedZ = d / 2 - pedD / 2 - 0.02;

  const woodParts: THREE.BufferGeometry[] = [
    // Main desktop span along -z
    transformGeo(createBeveledSlab({ w, h: topT, d: mainD, bevel: 0.007, tile, aoBottom: 0.16 }), [0, h - topT / 2, -d / 2 + mainD / 2]),
    // Side return wing along +x
    transformGeo(createBeveledSlab({ w: retW, h: topT, d: retD + 0.02, bevel: 0.007, tile, aoBottom: 0.16 }), [w / 2 - retW / 2, h - topT / 2, d / 2 - retD / 2 - 0.01]),
    // Drawer pedestal under the return
    transformGeo(createBeveledSlab({ w: pedW, h: pedH, d: pedD, bevel: 0.005, tile, aoBottom: 0.2, tone: 0.96 }), [pedX, 0.05 + pedH / 2, pedZ]),
  ];

  const frontParts: THREE.BufferGeometry[] = [];
  const metalParts: THREE.BufferGeometry[] = [];
  const dh = (pedH - 0.03) / 3;
  for (let i = 0; i < 3; i++) {
    const y = 0.065 + dh * (i + 0.5);
    frontParts.push(transformGeo(createBeveledSlab({ w: 0.018, h: dh - 0.009, d: pedD - 0.02, bevel: 0.004, tile, tone: 1.04 }), [pedX - pedW / 2 - 0.006, y, pedZ]));
    metalParts.push(createTubeBar([pedX - pedW / 2 - 0.022, y + dh * 0.18, pedZ - pedD * 0.18], [pedX - pedW / 2 - 0.022, y + dh * 0.18, pedZ + pedD * 0.18], 0.005, 8));
  }
  // Matte black steel legs on left end & back corner
  const lx = -w / 2 + 0.045;
  const rx = w / 2 - 0.045;
  const bz = -d / 2 + 0.045;
  const fz = -d / 2 + mainD - 0.045;
  metalParts.push(
    createTubeBar([lx, 0.008, bz], [lx, under, bz], 0.018, 10),
    createTubeBar([lx, 0.008, fz], [lx, under, fz], 0.018, 10),
    createTubeBar([lx, 0.16, bz], [lx, 0.16, fz], 0.012, 8),
    createTubeBar([rx, 0.008, bz], [rx, under, bz], 0.018, 10),
    createTubeBar([lx, under - 0.02, bz], [rx, under - 0.02, bz], 0.016, 8),
  );

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.03 } : { kind: 'mainWood', preset, shade: 1.04 } },
      { slot: 'metal', geometry: mergeAndDispose(metalParts), role: { kind: 'fixedMetal', color: '#27292d', finish: 'powder' } },
    ],
    shadows: [
      { x: 0, z: -d / 2 + mainD / 2, w: w + 0.16, d: mainD + 0.16, opacity: 0.34 },
      { x: w / 2 - retW / 2, z: d / 2 - retD / 2, w: retW + 0.16, d: retD + 0.16, opacity: 0.34 },
    ],
  };
}

function buildShoeCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const oakTile = woodTileMeters('oak');
  const legH = 0.11;
  const topT = 0.022;
  const bodyH = h - legH - topT;
  const tiers = 3;
  const th = (bodyH - 0.024) / tiers;
  const fz = d / 2 - 0.01;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: bodyH, d: d - 0.02, bevel: 0.005, aoBottom: 0.2 }), [0, legH + bodyH / 2, -0.01]),
  ];
  const frontParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < tiers; i++) {
    const y = legH + 0.012 + th * (i + 0.5);
    frontParts.push(transformGeo(createBeveledSlab({ w: w - 0.02, h: th - 0.01, d: 0.018, bevel: 0.004, tone: 1.02 }), [0, y, fz]));
    handleParts.push(createTubeBar([-Math.min(0.11, w * 0.16), y + th * 0.3, fz + 0.018], [Math.min(0.11, w * 0.16), y + th * 0.3, fz + 0.018], 0.0055, 8));
  }
  const oakParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w + 0.014, h: topT, d: d + 0.012, bevel: 0.006, tile: oakTile }), [0, h - topT / 2, 0]),
  ];
  const lx = w / 2 - 0.065;
  const lz = d / 2 - 0.045;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      oakParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: legH + 0.01, rTop: 0.018, rBottom: 0.012, splayX: sx * 0.07, splayZ: sz * 0.05 }));
    }
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'ash') } },
      { slot: 'fronts', geometry: mergeAndDispose(frontParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.03 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'ash'), shade: 1.04 } },
      { slot: 'oak', geometry: mergeAndDispose(oakParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#c4a76d', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.44 }],
  };
}

function buildKitchenIsland(w: number, d: number, h: number): FurnitureMeshBundle {
  const oakTile = woodTileMeters('oak');
  const topT = 0.042;
  const under = h - topT;
  const bodyW = w - 0.08;
  const bodyD = d - 0.14; // overhanging breakfast lip on the back/front
  const drawerH = 0.18;
  const drawerY = under - drawerH / 2 - 0.015;
  const post = 0.052;

  // Thick overhanging butcher-block oak countertop + lower slatted open shelves
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.009, tile: oakTile, aoBottom: 0.16 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: bodyW - 0.06, h: 0.022, d: bodyD - 0.06, bevel: 0.004, tile: oakTile, aoBottom: 0.2 }), [0, 0.16, 0]),
    transformGeo(createBeveledSlab({ w: bodyW - 0.06, h: 0.022, d: bodyD - 0.06, bevel: 0.004, tile: oakTile, aoBottom: 0.2 }), [0, 0.44, 0]),
  ];

  // Painted cabinet frame (4 corner posts, side aprons, upper drawer box & 2 drawer fronts)
  const cabParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: bodyW - 0.02, h: drawerH + 0.03, d: bodyD - 0.02, bevel: 0.004, tone: 0.96 }), [0, drawerY, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      cabParts.push(transformGeo(createBeveledSlab({ w: post, h: under, d: post, bevel: 0.006, aoBottom: 0.22 }), [sx * (bodyW / 2 - post / 2), under / 2, sz * (bodyD / 2 - post / 2)]));
    }
    cabParts.push(
      transformGeo(createBeveledSlab({ w: 0.022, h: under - 0.14, d: bodyD - 2 * post, bevel: 0.004 }), [sx * (bodyW / 2 - post / 2), 0.14 + (under - 0.14) / 2, 0]),
    );
  }
  const dw = (bodyW - 2 * post - 0.02) / 2;
  const metalParts: THREE.BufferGeometry[] = [
    // Side towel rail on +x side
    createTubeBar([bodyW / 2 + 0.045, drawerY, -bodyD * 0.3], [bodyW / 2 + 0.045, drawerY, bodyD * 0.3], 0.009, 10),
    createTubeBar([bodyW / 2, drawerY, -bodyD * 0.26], [bodyW / 2 + 0.045, drawerY, -bodyD * 0.26], 0.007, 8),
    createTubeBar([bodyW / 2, drawerY, bodyD * 0.26], [bodyW / 2 + 0.045, drawerY, bodyD * 0.26], 0.007, 8),
  ];
  for (const sx of [-1, 1]) {
    const dx = sx * (dw / 2 + 0.006);
    cabParts.push(transformGeo(createBeveledSlab({ w: dw - 0.008, h: drawerH - 0.01, d: 0.02, bevel: 0.004, tone: 1.03 }), [dx, drawerY, bodyD / 2 + 0.002]));
    metalParts.push(createTubeBar([dx - 0.075, drawerY, bodyD / 2 + 0.024], [dx + 0.075, drawerY, bodyD / 2 + 0.024], 0.006, 8));
  }

  return {
    layers: [
      { slot: 'top', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
      { slot: 'cabinet', geometry: mergeAndDispose(cabParts), role: { kind: 'mainPainted', roughness: 0.46 } },
      { slot: 'hardware', geometry: mergeAndDispose(metalParts), role: { kind: 'fixedMetal', color: '#c2a76e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.2, opacity: 0.48 }],
  };
}

function buildDisplayCabinet(w: number, d: number, h: number, shelves: number): FurnitureMeshBundle {
  const legH = 0.16;
  const f = 0.028; // sleek steel frame rail width
  const bodyH = h - legH;
  const frameParts: THREE.BufferGeometry[] = [
    // Top & bottom chassis decks
    transformGeo(createBeveledSlab({ w, h: f, d, bevel: 0.005 }), [0, h - f / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: f, d, bevel: 0.005, aoBottom: 0.22 }), [0, legH + f / 2, 0]),
    // Back panel
    transformGeo(createBeveledSlab({ w: w - f, h: bodyH - f, d: 0.012, bevel: 0.002, tone: 0.9 }), [0, legH + bodyH / 2, -d / 2 + 0.006]),
    // Center front door meeting stile
    transformGeo(createBeveledSlab({ w: 0.024, h: bodyH - f, d: 0.024, bevel: 0.003 }), [0, legH + bodyH / 2, d / 2 - 0.012]),
  ];
  // 4 full-height steel corner legs/uprights
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      frameParts.push(transformGeo(createBeveledSlab({ w: f, h, d: f, bevel: 0.005, aoBottom: 0.22 }), [sx * (w / 2 - f / 2), h / 2, sz * (d / 2 - f / 2)]));
    }
  }

  // Interior glass shelves + front & side glass panes
  const glassParts: THREE.BufferGeometry[] = [
    // Front double-door glass
    transformGeo(new THREE.BoxGeometry(w - 2 * f, bodyH - 2 * f, 0.008), [0, legH + bodyH / 2, d / 2 - 0.012]),
    // Side glass panels
    transformGeo(new THREE.BoxGeometry(0.008, bodyH - 2 * f, d - 2 * f), [-w / 2 + f / 2, legH + bodyH / 2, 0]),
    transformGeo(new THREE.BoxGeometry(0.008, bodyH - 2 * f, d - 2 * f), [w / 2 - f / 2, legH + bodyH / 2, 0]),
  ];
  const bays = shelves + 1;
  const bayH = (bodyH - 2 * f) / bays;
  const decorParts: THREE.BufferGeometry[] = [];
  for (let i = 1; i < bays; i++) {
    const sy = legH + f + bayH * i;
    glassParts.push(transformGeo(new THREE.BoxGeometry(w - 2 * f - 0.01, 0.01, d - 2 * f - 0.02), [0, sy, 0]));
    // Minimalist glazed ceramic vases / bowls on shelves for homestyler richness
    const vx = (i % 2 === 0 ? -1 : 1) * (w * 0.2);
    const vasePts = [
      new THREE.Vector2(0.032, 0),
      new THREE.Vector2(0.056, 0.055),
      new THREE.Vector2(0.044, 0.11),
      new THREE.Vector2(0.026, 0.145),
      new THREE.Vector2(0.032, 0.165),
    ];
    const vase = new THREE.LatheGeometry(vasePts, 18);
    vase.computeVertexNormals();
    setVertexAO(vase, (_x, y) => 0.94 + 0.04 * (y / 0.165));
    vase.translate(vx, sy + 0.006, 0);
    decorParts.push(vase);
  }
  for (const g of glassParts) {
    if (!g.getAttribute('color')) setVertexAO(g, () => 1);
  }

  const handleParts: THREE.BufferGeometry[] = [
    createTubeBar([-0.034, legH + bodyH * 0.44, d / 2 + 0.014], [-0.034, legH + bodyH * 0.56, d / 2 + 0.014], 0.0055, 8),
    createTubeBar([0.034, legH + bodyH * 0.44, d / 2 + 0.014], [0.034, legH + bodyH * 0.56, d / 2 + 0.014], 0.0055, 8),
  ];

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'glass', geometry: mergeAndDispose(glassParts), role: { kind: 'glass', color: '#cfe0eb', opacity: 0.26 }, castShadow: false },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      ...(decorParts.length ? [{ slot: 'decor', geometry: mergeAndDispose(decorParts), role: { kind: 'fixedCeramic', color: '#ede9df' } as MaterialRole }] : []),
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.46 }],
  };
}

function buildArcLamp(w: number, d: number, h: number): FurnitureMeshBundle {
  const baseR = Math.min(0.16, d * 0.44);
  const baseH = 0.26;
  const baseX = -w / 2 + baseR + 0.02;
  const shadeR = Math.min(0.18, d * 0.5);
  const shadeH = 0.24;
  const shadeX = w / 2 - shadeR - 0.02;
  const shadeY = h - shadeH * 1.45;

  // Heavy turned marble cylinder counterweight base
  const baseGeo = transformGeo(
    createBeveledDisc({ rx: baseR, rz: baseR, h: baseH, bevel: 0.012, seg: 32, aoBottom: 0.22 }),
    [baseX, baseH / 2, 0],
  );

  // Sweeping quadratic Bezier curved metal arc stem
  const p0 = new THREE.Vector3(baseX, baseH, 0);
  const p1 = new THREE.Vector3(baseX + (shadeX - baseX) * 0.18, h * 1.07, 0);
  const p2 = new THREE.Vector3(shadeX, shadeY + shadeH * 0.6, 0);
  const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
  const stemParts: THREE.BufferGeometry[] = [];
  const segs = 18;
  for (let i = 0; i < segs; i++) {
    const a = curve.getPoint(i / segs);
    const b = curve.getPoint((i + 1) / segs);
    stemParts.push(createTubeBar([a.x, a.y, a.z], [b.x, b.y, b.z], 0.011, 10));
  }
  stemParts.push(createTubeBar([shadeX, shadeY + shadeH * 0.6, 0], [shadeX, shadeY + shadeH * 0.18, 0], 0.016, 10));

  const shadeGeo = new THREE.CylinderGeometry(shadeR * 0.72, shadeR, shadeH, 32, 2, true);
  setVertexAO(shadeGeo, (_x, y) => 0.94 + 0.08 * Math.sin(Math.max(0, Math.min(1, (y + shadeH / 2) / shadeH)) * Math.PI));
  shadeGeo.translate(shadeX, shadeY, 0);

  return {
    layers: [
      { slot: 'base', geometry: baseGeo, role: { kind: 'fixedCeramic', color: '#e5e2db' } },
      { slot: 'stem', geometry: mergeAndDispose(stemParts), role: { kind: 'fixedMetal', color: '#26282c', finish: 'powder' } },
      { slot: 'shade', geometry: shadeGeo, role: { kind: 'mainShade' }, receiveShadow: false },
    ],
    shadows: [{ x: baseX, z: 0, w: baseR * 2.5, d: baseR * 2.5, opacity: 0.45 }],
  };
}

function buildTableLamp(w: number, d: number, h: number): FurnitureMeshBundle {
  const rShade = Math.min(w, d) / 2;
  const shadeH = h * 0.46;
  const baseH = h * 0.56;
  const rBase = rShade * 0.62;

  // Sculpted ceramic amphora base
  const pts = [
    new THREE.Vector2(rBase * 0.62, 0),
    new THREE.Vector2(rBase * 0.96, baseH * 0.25),
    new THREE.Vector2(rBase, baseH * 0.5),
    new THREE.Vector2(rBase * 0.78, baseH * 0.78),
    new THREE.Vector2(rBase * 0.34, baseH),
  ];
  const baseGeo = new THREE.LatheGeometry(pts, 28);
  baseGeo.computeVertexNormals();
  applyWorldUVs(baseGeo, 0.4);
  setVertexAO(baseGeo, (_x, y) => 0.9 + 0.08 * Math.max(0, Math.min(1, y / Math.max(0.01, baseH))));

  const neckGeo = createTubeBar([0, baseH - 0.01, 0], [0, baseH + 0.06, 0], 0.014, 12);

  const shadeGeo = new THREE.CylinderGeometry(rShade * 0.82, rShade, shadeH, 32, 2, true);
  setVertexAO(shadeGeo, (_x, y) => 0.94 + 0.08 * Math.sin(Math.max(0, Math.min(1, (y + shadeH / 2) / shadeH)) * Math.PI));
  shadeGeo.translate(0, h - shadeH / 2, 0);

  return {
    layers: [
      { slot: 'base', geometry: baseGeo, role: { kind: 'fixedCeramic', color: '#d7cfc2' } },
      { slot: 'neck', geometry: neckGeo, role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'shade', geometry: shadeGeo, role: { kind: 'mainShade' }, receiveShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: rBase * 2.4, d: rBase * 2.4, opacity: 0.38 }],
  };
}

function buildCoatRack(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const footR = Math.min(w, d) / 2 - 0.02;
  const trayR = Math.min(0.15, footR * 0.7);
  const trayY = h * 0.44;

  const parts: THREE.BufferGeometry[] = [
    // Central turned solid oak column
    createTubeBar([0, 0.28, 0], [0, h - 0.04, 0], 0.022, 14),
    createKnobSphere(0.024, [0, h - 0.04, 0], 1, 1, 1, 12),
    // Circular mid-height catch-all wooden tray
    transformGeo(createBeveledDisc({ rx: trayR, rz: trayR, h: 0.02, bevel: 0.006, seg: 28, tile, dishDepth: 0.005 }), [0, trayY, 0]),
  ];
  // 3 tripod splayed legs
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.3;
    parts.push(createTubeBar([Math.cos(a) * footR, 0.01, Math.sin(a) * footR], [0, 0.38, 0], 0.018, 10));
  }
  // 6 spiraled angled coat pegs near top
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const py = h - 0.14 - (i % 2) * 0.13;
    const ex = Math.cos(a) * 0.16;
    const ez = Math.sin(a) * 0.16;
    parts.push(
      createTubeBar([0, py, 0], [ex, py + 0.08, ez], 0.011, 8),
      createKnobSphere(0.014, [ex, py + 0.08, ez], 1, 1, 1, 8),
    );
  }
  return {
    layers: [
      {
        slot: 'wood',
        geometry: mergeAndDispose(parts),
        role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.46 } : { kind: 'mainWood', preset },
      },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.38 }],
  };
}

function buildBeanbag(w: number, d: number, h: number): FurnitureMeshBundle {
  const rx = w * 0.48;
  const rz = d * 0.48;
  const pts: THREE.Vector2[] = [];
  const segH = 22;
  for (let i = 0; i <= segH; i++) {
    const t = i / segH;
    const y = t * h;
    // Plump pear profile: wide grounded base tapering softly to a pinched crown
    const baseCurve = Math.sin(Math.pow(Math.max(0, t), 0.72) * Math.PI);
    const bulge = 1.08 - 0.58 * Math.pow(Math.max(0, t), 1.25);
    const r = Math.max(0.004, rx * Math.pow(Math.max(0, baseCurve), 0.55) * bulge);
    pts.push(new THREE.Vector2(r, y));
  }
  const body = new THREE.LatheGeometry(pts, 36);
  const pos = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i) * (rz / Math.max(0.01, rx));
    const ny = y / Math.max(0.01, h);
    const ang = Math.atan2(x, z);
    // Subtle organic fabric folds + cozy slumped seat scoop toward +Z
    const fold = 1 + Math.sin(ang * 5 + ny * 3.1) * 0.022 * Math.sin(ny * Math.PI);
    x *= fold;
    z *= fold;
    // Lean peak slightly backward (-Z) and scoop front middle (+Z) into a comfy seat hollow
    z -= Math.pow(Math.max(0, ny), 1.4) * d * 0.12;
    if (z > 0 && ny > 0.2 && ny < 0.8) {
      const scoop = Math.sin(((ny - 0.2) / 0.6) * Math.PI) * Math.min(1, z / Math.max(0.05, rz));
      y -= scoop * h * 0.085;
      z -= scoop * d * 0.05;
    }
    pos.setXYZ(i, x, Math.max(0.002, y), z);
  }
  body.computeVertexNormals();
  applyWorldUVs(body, fabricTileMeters('boucle'));
  setVertexAO(body, (_x, y) => 0.78 + 0.24 * Math.min(1, y / Math.max(0.05, h)));

  // Top stitched handle loop + seam accent
  const tab = transformGeo(
    createSculptedCushion({ w: 0.09, h: 0.032, d: 0.042, r: 0.012, topCrown: 0.004, tile: 0.4 }),
    [0, h * 0.96, -d * 0.11],
    [-0.25, 0, 0],
  );
  return {
    layers: [
      { slot: 'body', geometry: body, role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'tab', geometry: tab, role: { kind: 'mainPiping', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w * 1.06, d: d * 1.06, opacity: 0.5 }],
  };
}

function buildChaiseLounge(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const oakTile = woodTileMeters('oak');
  const legH = 0.16;
  const baseH = 0.1;
  const seatH = 0.15;
  const seatY = legH + baseH + seatH / 2;
  const seatLen = w * 0.86;
  const backLen = Math.min(0.56, w * 0.34);

  // Upholstered lower plinth + plush full-length seat cushion + curved reclined backrest on -X end
  const fabParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: seatLen, h: baseH, d: d - 0.04, bevel: 0.016, tile, tone: 0.94, aoBottom: 0.24 }), [w * 0.04, legH + baseH / 2, 0]),
    transformGeo(
      createSculptedCushion({
        w: seatLen - 0.02,
        h: seatH,
        d: d - 0.02,
        r: 0.048,
        topCrown: 0.022,
        sideBulge: 0.014,
        wrinkleAmp: 0.0028,
        tile,
        seg: [14, 5, 10],
      }),
      [w * 0.04, seatY, 0],
    ),
    // Gently reclined backrest at -X end
    transformGeo(
      createSculptedCushion({
        w: 0.15,
        h: h - legH - baseH * 0.6,
        d: d - 0.04,
        r: 0.052,
        topCrown: 0.018,
        sideBulge: 0.012,
        tile,
        seg: [6, 10, 10],
      }),
      [-w / 2 + backLen * 0.45, legH + (h - legH) * 0.52, 0],
      [0, 0, 0.42],
    ),
  ];

  // Cylindrical neck bolster pillow + accent throw pillow
  const bolster = new THREE.CylinderGeometry(0.082, 0.082, d * 0.78, 22);
  bolster.rotateX(Math.PI / 2);
  applyWorldUVs(bolster, tile);
  setVertexAO(bolster, (_x, _y, _z, _nx, ny) => 0.92 + 0.1 * ny);
  const accentParts: THREE.BufferGeometry[] = [
    transformGeo(bolster, [-w / 2 + backLen * 0.72, seatY + seatH * 0.82, 0]),
    transformGeo(createThrowPillow({ w: 0.38, h: 0.36, d: 0.12, tile, seed: 11 }), [-w / 2 + backLen * 0.9, seatY + seatH * 0.92, -d * 0.14], [0.1, 0.65, -0.35]),
  ];

  // 4 splayed solid oak tapered legs + wooden base rails
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: seatLen - 0.08, h: 0.028, d: d - 0.12, bevel: 0.005, tile: oakTile, aoBottom: 0.25 }), [w * 0.04, legH + 0.008, 0]),
  ];
  const lx0 = -w / 2 + 0.18;
  const lx1 = w / 2 - 0.14;
  const lz = d / 2 - 0.11;
  for (const x of [lx0, lx1]) {
    const sx = x < 0 ? -1 : 1;
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x, z: sz * lz, h: legH + 0.015, rTop: 0.022, rBottom: 0.013, splayX: sx * 0.09, splayZ: sz * 0.08 }));
    }
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'accent', geometry: mergeAndDispose(accentParts), role: { kind: 'mainAccent', preset: 'linen' } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.46 }],
  };
}

function buildBenchUpholstered(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const woodTile = woodTileMeters('walnut');
  const seatH = 0.12;
  const frameH = h - seatH;
  const channels = 4;
  const cw = (w - 0.02) / channels;

  // Channel-tufted plush seat cushions (4 sculpted lobes side-by-side)
  const fabParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < channels; i++) {
    const cx = -w / 2 + 0.01 + cw * (i + 0.5);
    fabParts.push(
      transformGeo(
        createSculptedCushion({
          w: cw - 0.006,
          h: seatH,
          d: d - 0.01,
          r: 0.036,
          topCrown: 0.018,
          sideBulge: 0.01,
          tile,
          seed: i * 17,
          seg: [6, 4, 8],
        }),
        [cx, h - seatH / 2, 0],
      ),
    );
  }
  const piping = transformGeo(createPipingLoop({ w: w - 0.02, d: d - 0.02, cornerR: 0.034, tubeR: 0.0075 }), [0, frameH + 0.014, 0]);

  // Walnut base rails, 4 splayed tapered legs & lower slatted shoe rack
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w - 0.06, h: 0.034, d: d - 0.06, bevel: 0.006, tile: woodTile, aoBottom: 0.2 }), [0, frameH - 0.014, 0]),
  ];
  const lx = w / 2 - 0.1;
  const lz = d / 2 - 0.06;
  const rackY = 0.11;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: frameH, rTop: 0.02, rBottom: 0.013, splayX: sx * 0.06, splayZ: sz * 0.05 }));
    }
    woodParts.push(createTubeBar([sx * lx, rackY, -lz], [sx * lx, rackY, lz], 0.01, 10));
  }
  const slatCount = 3;
  for (let i = 0; i < slatCount; i++) {
    const sz = -lz * 0.65 + (i / (slatCount - 1)) * (lz * 1.3);
    woodParts.push(transformGeo(createBeveledSlab({ w: lx * 2 + 0.01, h: 0.014, d: 0.032, bevel: 0.003, tile: woodTile, aoBottom: 0.18 }), [0, rackY + 0.008, sz]));
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'piping', geometry: piping, role: { kind: 'mainPiping', preset: 'linen' } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#7a5a40', preset: 'walnut' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.44 }],
  };
}

function buildCrib(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const fabTile = fabricTileMeters('linen');
  const postR = 0.022;
  const deckY = Math.min(0.32, h * 0.35);
  const railTopY = h - 0.022;
  const railBotY = deckY - 0.03;
  const px = w / 2 - postR - 0.005;
  const pz = d / 2 - postR - 0.005;

  const woodParts: THREE.BufferGeometry[] = [];
  // 4 rounded vertical corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTubeBar([sx * px, 0, sz * pz], [sx * px, h, sz * pz], postR, 14));
      const cap = new THREE.SphereGeometry(postR, 12, 8);
      applyWorldUVs(cap, tile);
      setVertexAO(cap, () => 1.0);
      woodParts.push(transformGeo(cap, [sx * px, h, sz * pz]));
    }
  }
  // Top & bottom horizontal perimeter rails
  for (const ry of [railBotY, railTopY]) {
    for (const sz of [-1, 1]) {
      woodParts.push(transformGeo(createBeveledSlab({ w: w - 0.02, h: 0.036, d: 0.028, bevel: 0.008, tile }), [0, ry, sz * pz]));
    }
    for (const sx of [-1, 1]) {
      woodParts.push(transformGeo(createBeveledSlab({ w: 0.028, h: 0.036, d: d - 0.02, bevel: 0.008, tile }), [sx * px, ry, 0]));
    }
  }
  // Vertical safety spindles along front/back & left/right sides
  const longBars = Math.max(8, Math.round((w - 0.12) / 0.085));
  for (let i = 1; i < longBars; i++) {
    const x = -px + (i / longBars) * (2 * px);
    for (const sz of [-1, 1]) {
      woodParts.push(createTubeBar([x, railBotY, sz * pz], [x, railTopY, sz * pz], 0.0085, 8));
    }
  }
  const shortBars = Math.max(4, Math.round((d - 0.1) / 0.085));
  for (let i = 1; i < shortBars; i++) {
    const z = -pz + (i / shortBars) * (2 * pz);
    for (const sx of [-1, 1]) {
      woodParts.push(createTubeBar([sx * px, railBotY, z], [sx * px, railTopY, z], 0.0085, 8));
    }
  }
  // Mattress base support deck
  woodParts.push(transformGeo(createBeveledSlab({ w: w - 0.07, h: 0.02, d: d - 0.07, bevel: 0.004, tile, aoBottom: 0.25 }), [0, deckY - 0.01, 0]));

  // Snug cream baby mattress
  const mattH = 0.11;
  const matt = transformGeo(
    createSculptedCushion({ w: w - 0.08, h: mattH, d: d - 0.08, r: 0.028, topCrown: 0.01, tile: fabTile, seg: [10, 4, 8] }),
    [0, deckY + mattH / 2, 0],
  );
  // Soft pastel baby blanket folded across half + tiny cloud pillow
  const beddingParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: (w - 0.1) * 0.56, h: 0.032, d: d - 0.1, r: 0.014, topCrown: 0.008, tile: fabTile, seg: [8, 3, 6] }),
      [w * 0.18, deckY + mattH + 0.012, 0],
    ),
    transformGeo(
      createSculptedCushion({ w: 0.26, h: 0.065, d: 0.36, r: 0.024, topCrown: 0.014, tile: fabTile, seg: [6, 3, 6] }),
      [-w * 0.3, deckY + mattH + 0.028, 0],
    ),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'mattress', geometry: matt, role: { kind: 'fixedFabric', color: '#f6f3ec', preset: 'linen' } },
      { slot: 'bedding', geometry: mergeAndDispose(beddingParts), role: { kind: 'fixedFabric', color: '#d7e1dc', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.4 }],
  };
}

function buildBistroTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const rx = w / 2;
  const rz = d / 2;
  const topT = 0.024;
  const baseR = Math.min(rx, rz) * 0.64;

  // Beveled circular marble/chalk café tabletop
  const topGeo = transformGeo(createBeveledDisc({ rx, rz, h: topT, bevel: 0.007, seg: 48 }), [0, h - topT / 2, 0]);

  // Turned cast-metal pedestal base + central column
  const basePts = [
    new THREE.Vector2(0.003, 0),
    new THREE.Vector2(baseR, 0),
    new THREE.Vector2(baseR, 0.016),
    new THREE.Vector2(baseR * 0.72, 0.042),
    new THREE.Vector2(0.048, 0.07),
    new THREE.Vector2(0.026, 0.09),
    new THREE.Vector2(0.026, h - topT - 0.045),
    new THREE.Vector2(0.11, h - topT - 0.025),
    new THREE.Vector2(0.11, h - topT),
    new THREE.Vector2(0.003, h - topT),
  ];
  const baseGeo = new THREE.LatheGeometry(basePts, 36);
  applyWorldUVs(baseGeo, 0.5);
  setVertexAO(baseGeo, (_x, y) => 0.8 + 0.2 * Math.min(1, y / Math.max(0.1, h)));

  // Subtle brushed brass accent collar under top & above base
  const collarTop = new THREE.CylinderGeometry(0.032, 0.032, 0.042, 24);
  setVertexAO(collarTop, () => 0.98);
  const collarBot = new THREE.CylinderGeometry(0.035, 0.046, 0.026, 24);
  setVertexAO(collarBot, () => 0.94);
  const brassParts: THREE.BufferGeometry[] = [
    transformGeo(collarTop, [0, h - topT - 0.055, 0]),
    transformGeo(collarBot, [0, 0.075, 0]),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'top', geometry: topGeo, role: painted ? { kind: 'mainPainted', roughness: 0.26 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'oak') } },
      { slot: 'base', geometry: baseGeo, role: { kind: 'fixedMetal', color: '#2b2d31', finish: 'powder' } },
      { slot: 'collar', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.42 }],
  };
}

function buildDiningChairUpholstered(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const oakTile = woodTileMeters('oak');
  const seatY = Math.min(0.46, h * 0.58);
  const seatH = 0.072;
  const seatW = w * 0.88;
  const seatD = d * 0.84;

  // Plush rounded seat cushion
  const fabParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: seatW, h: seatH, d: seatD, r: 0.026, topCrown: 0.012, tile, seg: [8, 4, 8] }),
      [0, seatY, 0.02],
    ),
  ];

  // Sculpted wrap-around curved backrest (9 angled upholstered segments forming a smooth C-arc)
  const backH = Math.max(0.22, h - seatY - 0.11);
  const backY = h - backH / 2 - 0.015;
  const arcSegs = 9;
  const arcSpan = Math.PI * 0.92;
  const arcRx = w * 0.44;
  const arcRz = d * 0.4;
  const segW = (arcSpan * arcRx) / arcSegs + 0.028;
  for (let i = 0; i < arcSegs; i++) {
    const f = i / (arcSegs - 1); // 0..1 from left arm to right arm
    const a = -arcSpan / 2 + f * arcSpan; // 0 = dead back (-Z)
    const cx = Math.sin(a) * arcRx;
    const cz = -Math.cos(a) * arcRz + 0.02;
    const endTaper = 0.72 + 0.28 * Math.sin(f * Math.PI);
    fabParts.push(
      transformGeo(
        createSculptedCushion({
          w: segW,
          h: backH * endTaper,
          d: 0.056,
          r: 0.022,
          topCrown: 0.006,
          tile,
          seg: [4, 4, 3],
        }),
        [cx, backY - (backH * (1 - endTaper)) * 0.35, cz],
        [0, -a, 0],
      ),
    );
  }

  // Solid oak under-seat cross rails + 4 splayed tapered legs + 2 backrest support struts
  const legTopY = seatY - seatH * 0.35;
  const lx = seatW * 0.4;
  const lz = seatD * 0.38;
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: seatW * 0.84, h: 0.032, d: 0.045, bevel: 0.005, tile: oakTile }), [0, legTopY - 0.012, 0.02]),
    transformGeo(createBeveledSlab({ w: 0.045, h: 0.032, d: seatD * 0.8, bevel: 0.005, tile: oakTile }), [0, legTopY - 0.012, 0.02]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz + 0.02, h: legTopY, rTop: 0.018, rBottom: 0.011, splayX: sx * 0.09, splayZ: sz * 0.09 }));
    }
    // Backrest support struts connecting seat to curved backrest
    woodParts.push(createTubeBar([sx * lx * 0.75, legTopY, -lz + 0.04], [sx * arcRx * 0.55, backY - backH * 0.25, -arcRz * 0.85 + 0.02], 0.013, 10));
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.4 }],
  };
}

function buildStoolRound(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const r = Math.min(w, d) / 2;
  const seatT = 0.026;
  const underY = h - seatT;

  const ring = new THREE.CylinderGeometry(r * 0.62, r * 0.62, 0.018, 28);
  applyWorldUVs(ring, tile);
  setVertexAO(ring, () => 0.86);
  const parts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: r, rz: r, h: seatT, bevel: 0.008, seg: 36, tile }), [0, h - seatT / 2, 0]),
    // Subtle circular support ring beneath the seat
    transformGeo(ring, [0, underY - 0.009, 0]),
  ];

  // 4 iconic Scandinavian bentwood legs curving out cleanly from under the seat
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const rTop = r * 0.45;
    const rKnee = r * 0.78;
    const rFoot = r * 0.96;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(dx * rTop, underY - 0.01, dz * rTop),
      new THREE.Vector3(dx * rKnee, underY - 0.03, dz * rKnee),
      new THREE.Vector3(dx * (rKnee + 0.03), underY * 0.76, dz * (rKnee + 0.03)),
      new THREE.Vector3(dx * rFoot, 0.005, dz * rFoot),
    ]);
    const leg = new THREE.TubeGeometry(curve, 18, 0.015, 10, false);
    applyWorldUVs(leg, tile);
    setVertexAO(leg, (_x, y) => 0.78 + 0.2 * Math.min(1, y / Math.max(0.1, h)));
    parts.push(leg);
  }

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(parts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.38 }],
  };
}

function buildBookcaseCube(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const fabTile = fabricTileMeters('linen');
  const outer = 0.036; // iconic chunky KALLAX outer frame
  const inner = 0.018;
  const cols = 2;
  const rows = 4;
  const iw = (w - outer * 2 - inner * (cols - 1)) / cols;
  const ih = (h - outer * 2 - inner * (rows - 1)) / rows;

  const frameParts: THREE.BufferGeometry[] = [
    // Outer top, bottom, left, right chunky boards
    transformGeo(createBeveledSlab({ w, h: outer, d, bevel: 0.005, tile }), [0, h - outer / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: outer, d, bevel: 0.005, tile, aoBottom: 0.25 }), [0, outer / 2, 0]),
    transformGeo(createBeveledSlab({ w: outer, h: h - outer * 2, d, bevel: 0.005, tile }), [-w / 2 + outer / 2, h / 2, 0]),
    transformGeo(createBeveledSlab({ w: outer, h: h - outer * 2, d, bevel: 0.005, tile }), [w / 2 - outer / 2, h / 2, 0]),
    // Center vertical divider
    transformGeo(createBeveledSlab({ w: inner, h: h - outer * 2, d: d - 0.006, bevel: 0.003, tile }), [0, h / 2, 0]),
  ];
  // 3 horizontal shelf dividers
  for (let r = 1; r < rows; r++) {
    const sy = outer + r * ih + (r - 0.5) * inner;
    frameParts.push(transformGeo(createBeveledSlab({ w: w - outer * 2, h: inner, d: d - 0.006, bevel: 0.003, tile }), [0, sy, 0]));
  }

  // 2 woven storage baskets tucked into the bottom row cubes
  const basketParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  const bw = iw - 0.022;
  const bh = ih - 0.022;
  const bd = d - 0.024;
  for (let c = 0; c < cols; c++) {
    const cx = -w / 2 + outer + iw / 2 + c * (iw + inner);
    const cy = outer + bh / 2 + 0.004;
    basketParts.push(transformGeo(createBeveledSlab({ w: bw, h: bh, d: bd, bevel: 0.012, tile: fabTile, aoBottom: 0.22 }), [cx, cy, 0.004]));
    handleParts.push(createTubeBar([cx - 0.042, cy + bh * 0.22, bd / 2 + 0.014], [cx + 0.042, cy + bh * 0.22, bd / 2 + 0.014], 0.006, 8));
  }

  // Decorative upright book cluster in row 2, left cube
  const bookX = -w / 2 + outer + 0.05;
  const bookY = outer + ih + inner;
  const bookParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: 0.032, h: ih * 0.76, d: d * 0.62, bevel: 0.004, tone: 0.92 }), [bookX, bookY + ih * 0.38, 0.02]),
    transformGeo(createBeveledSlab({ w: 0.028, h: ih * 0.68, d: d * 0.58, bevel: 0.004, tone: 1.05 }), [bookX + 0.034, bookY + ih * 0.34, 0.02]),
    transformGeo(createBeveledSlab({ w: 0.036, h: ih * 0.8, d: d * 0.64, bevel: 0.004, tone: 0.84 }), [bookX + 0.072, bookY + ih * 0.4, 0.02], [0, 0, -0.14]),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'baskets', geometry: mergeAndDispose(basketParts), role: { kind: 'fixedFabric', color: '#cfc4b2', preset: 'boucle' } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#c4a76d', finish: 'brass' } },
      { slot: 'books', geometry: mergeAndDispose(bookParts), role: { kind: 'fixedPainted', color: '#6b7e78', roughness: 0.65 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.46 }],
  };
}

function buildRollingCart(w: number, d: number, h: number): FurnitureMeshBundle {
  const wheelH = 0.055;
  const trayH = 0.072;
  const wallT = 0.012;
  const frameX = w / 2 - 0.016;
  const frameZ = d * 0.24;

  const metalParts: THREE.BufferGeometry[] = [];
  // 2 arched tubular side handles (left & right U-frames)
  for (const sx of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * frameX, wheelH, -frameZ),
      new THREE.Vector3(sx * frameX, h - 0.07, -frameZ),
      new THREE.Vector3(sx * frameX, h, 0),
      new THREE.Vector3(sx * frameX, h - 0.07, frameZ),
      new THREE.Vector3(sx * frameX, wheelH, frameZ),
    ]);
    const arch = new THREE.TubeGeometry(curve, 24, 0.01, 10, false);
    applyWorldUVs(arch, 0.5);
    setVertexAO(arch, (_x, y) => 0.82 + 0.18 * Math.min(1, y / Math.max(0.1, h)));
    metalParts.push(arch);
    // Lower horizontal crossbar connecting caster stems
    metalParts.push(createTubeBar([sx * frameX, wheelH + 0.015, -frameZ], [sx * frameX, wheelH + 0.015, frameZ], 0.009, 8));
  }

  // 3 hollowed rimmed basket trays (bottom + 4 raised walls each)
  const trayYs = [wheelH + 0.08, wheelH + (h - wheelH) * 0.44, h - 0.14];
  const tw = w - 0.04;
  const td = d - 0.02;
  for (const ty of trayYs) {
    // Tray bottom
    metalParts.push(transformGeo(createBeveledSlab({ w: tw, h: 0.01, d: td, bevel: 0.003, tone: 0.95 }), [0, ty, 0]));
    // 4 raised tray walls
    for (const sz of [-1, 1]) {
      metalParts.push(transformGeo(createBeveledSlab({ w: tw, h: trayH, d: wallT, bevel: 0.004, tone: 1.02 }), [0, ty + trayH / 2, sz * (td / 2 - wallT / 2)]));
    }
    for (const sx of [-1, 1]) {
      metalParts.push(transformGeo(createBeveledSlab({ w: wallT, h: trayH, d: td - wallT * 2, bevel: 0.004, tone: 1.0 }), [sx * (tw / 2 - wallT / 2), ty + trayH / 2, 0]));
    }
  }

  // 4 swivel caster wheels
  const wheelParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wx = sx * frameX;
      const wz = sz * frameZ;
      wheelParts.push(createTubeBar([wx, 0.026, wz], [wx, wheelH + 0.01, wz], 0.008, 8));
      const wheel = new THREE.CylinderGeometry(0.022, 0.022, 0.018, 16);
      wheel.rotateZ(Math.PI / 2);
      setVertexAO(wheel, () => 0.88);
      wheelParts.push(transformGeo(wheel, [wx, 0.022, wz]));
    }
  }

  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(metalParts), role: { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'wheels', geometry: mergeAndDispose(wheelParts), role: { kind: 'plinth', color: '#242629' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.4 }],
  };
}

function buildWineCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const legH = 0.16;
  const counterY = Math.min(0.84, h * 0.58);
  const lowerH = counterY - legH;
  const upperH = h - counterY;
  const board = 0.024;

  // Main carcass + open coffee/bar alcove + upper shelf + bottle cubby dividers
  const bodyParts: THREE.BufferGeometry[] = [
    // Lower cabinet box
    transformGeo(createBeveledSlab({ w, h: lowerH, d: d - 0.02, bevel: 0.006, tile, aoBottom: 0.2 }), [0, legH + lowerH / 2, -0.01]),
    // Thick serving counter ledge
    transformGeo(createBeveledSlab({ w: w + 0.014, h: 0.028, d: d + 0.012, bevel: 0.006, tile, tone: 1.04 }), [0, counterY, 0]),
    // Upper cabinet top, sides & recessed back panel
    transformGeo(createBeveledSlab({ w, h: board, d: d * 0.88, bevel: 0.005, tile }), [0, h - board / 2, -d * 0.06]),
    transformGeo(createBeveledSlab({ w: board, h: upperH, d: d * 0.88, bevel: 0.005, tile }), [-w / 2 + board / 2, counterY + upperH / 2, -d * 0.06]),
    transformGeo(createBeveledSlab({ w: board, h: upperH, d: d * 0.88, bevel: 0.005, tile }), [w / 2 - board / 2, counterY + upperH / 2, -d * 0.06]),
    transformGeo(createBeveledSlab({ w: w - board, h: upperH, d: 0.016, bevel: 0.002, tile, tone: 0.86 }), [0, counterY + upperH / 2, -d / 2 + 0.01]),
    // Upper horizontal gallery shelf
    transformGeo(createBeveledSlab({ w: w - board * 2, h: 0.018, d: d * 0.82, bevel: 0.004, tile }), [0, counterY + upperH * 0.58, -d * 0.06]),
    // Vertical divider creating bottle-rack bay on the right
    transformGeo(createBeveledSlab({ w: 0.018, h: upperH * 0.42, d: d * 0.8, bevel: 0.003, tile }), [w * 0.14, counterY + upperH * 0.79, -d * 0.06]),
  ];

  // Wine rack X-cross inside top-right bay
  const rackCx = w * 0.31;
  const rackCy = counterY + upperH * 0.79;
  const rackW = w * 0.3;
  const rackH = upperH * 0.38;
  const diagLen = Math.hypot(rackW, rackH) * 0.92;
  const diagAng = Math.atan2(rackH, rackW);
  bodyParts.push(
    transformGeo(createBeveledSlab({ w: diagLen, h: 0.014, d: d * 0.74, bevel: 0.002, tile }), [rackCx, rackCy, -d * 0.06], [0, 0, diagAng]),
    transformGeo(createBeveledSlab({ w: diagLen, h: 0.014, d: d * 0.74, bevel: 0.002, tile }), [rackCx, rackCy, -d * 0.06], [0, 0, -diagAng]),
  );

  // 4 splayed tapered legs
  const lx = w / 2 - 0.075;
  const lz = d / 2 - 0.06;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bodyParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: legH + 0.01, rTop: 0.02, rBottom: 0.013, splayX: sx * 0.07, splayZ: sz * 0.06 }));
    }
  }

  // Lower 2 fluted cabinet doors + vertical reed slats
  const doorParts: THREE.BufferGeometry[] = [];
  const dw = (w - 0.024) / 2;
  const dh = lowerH - 0.036;
  const fz = d / 2 - 0.01;
  for (const sx of [-1, 1]) {
    const cx = sx * (dw / 2 + 0.004);
    const cy = legH + lowerH / 2 - 0.006;
    doorParts.push(transformGeo(createBeveledSlab({ w: dw - 0.006, h: dh, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [cx, cy, fz]));
    const reeds = 6;
    for (let r = 0; r < reeds; r++) {
      const rx = cx - (dw * 0.4) + (r / (reeds - 1)) * (dw * 0.8);
      doorParts.push(transformGeo(createBeveledSlab({ w: 0.014, h: dh - 0.03, d: 0.008, bevel: 0.003, tile, tone: 1.06 }), [rx, cy, fz + 0.01]));
    }
  }

  // Brass vertical door pulls + subtle hanging stemware rail under top shelf
  const brassParts: THREE.BufferGeometry[] = [
    createTubeBar([-0.032, legH + lowerH * 0.62, fz + 0.022], [-0.032, legH + lowerH * 0.82, fz + 0.022], 0.0055, 8),
    createTubeBar([0.032, legH + lowerH * 0.62, fz + 0.022], [0.032, legH + lowerH * 0.82, fz + 0.022], 0.0055, 8),
    createTubeBar([-w * 0.36, counterY + upperH * 0.54, -0.02], [-w * 0.04, counterY + upperH * 0.54, -0.02], 0.005, 8),
  ];

  // Subtle decorative wine bottle silhouette on the counter ledge
  const bottlePts = [
    new THREE.Vector2(0.003, 0),
    new THREE.Vector2(0.036, 0),
    new THREE.Vector2(0.036, 0.17),
    new THREE.Vector2(0.014, 0.22),
    new THREE.Vector2(0.014, 0.28),
    new THREE.Vector2(0.016, 0.29),
    new THREE.Vector2(0.003, 0.29),
  ];
  const bottleGeo = new THREE.LatheGeometry(bottlePts, 16);
  applyWorldUVs(bottleGeo, 0.3);
  setVertexAO(bottleGeo, () => 0.96);
  const bottle = transformGeo(bottleGeo, [-w * 0.28, counterY + 0.014, -0.02]);

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.45 } : { kind: 'mainWood', preset } },
      { slot: 'doors', geometry: mergeAndDispose(doorParts), role: painted ? { kind: 'mainPainted', roughness: 0.42, shade: 1.04 } : { kind: 'mainWood', preset, shade: 1.04 } },
      { slot: 'hardware', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'bottle', geometry: bottle, role: { kind: 'fixedCeramic', color: '#2b4a3c' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.48 }],
  };
}

function buildPendantLamp(w: number, d: number, h: number): FurnitureMeshBundle {
  const shadeR = Math.min(w, d) / 2;
  const shadeH = Math.min(0.28, h * 0.34, shadeR * 1.25);
  const canopyR = Math.min(0.068, shadeR * 0.36);

  // Turned bell/dome pendant shade (with thickness via inner + outer Lathe profile)
  const domePts: THREE.Vector2[] = [];
  const steps = 16;
  // Outer curve from bottom rim up to neck
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = rim, 1 = neck
    const ang = t * (Math.PI * 0.48);
    const r = Math.max(0.028, shadeR * Math.cos(ang));
    const y = Math.sin(ang) * shadeH;
    domePts.push(new THREE.Vector2(r, y));
  }
  // Inner curve back down to rolled lip
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const ang = t * (Math.PI * 0.48);
    const r = Math.max(0.022, shadeR * Math.cos(ang) - 0.008);
    const y = Math.max(0.004, Math.sin(ang) * shadeH - 0.006);
    domePts.push(new THREE.Vector2(r, y));
  }
  const shadeGeo = new THREE.LatheGeometry(domePts, 36);
  applyWorldUVs(shadeGeo, 0.5);
  setVertexAO(shadeGeo, (_x, y) => 0.88 + 0.12 * Math.min(1, y / Math.max(0.05, shadeH)));

  // Ceiling canopy rose + slender drop cord
  const canopy = new THREE.CylinderGeometry(canopyR, canopyR * 0.85, 0.028, 24);
  setVertexAO(canopy, () => 0.95);
  const cordParts: THREE.BufferGeometry[] = [
    transformGeo(canopy, [0, h - 0.014, 0]),
    createTubeBar([0, shadeH + 0.04, 0], [0, h - 0.02, 0], 0.0055, 8),
  ];

  // Brushed brass neck collar above dome
  const brassGeo = transformGeo(new THREE.CylinderGeometry(0.024, 0.036, 0.055, 22), [0, shadeH + 0.02, 0]);
  applyWorldUVs(brassGeo, 0.4);
  setVertexAO(brassGeo, () => 0.96);

  // Warm glowing frosted glass diffuser globe tucked inside dome
  const bulbGeo = transformGeo(new THREE.SphereGeometry(Math.min(0.068, shadeR * 0.34), 20, 14), [0, shadeH * 0.28, 0]);
  applyWorldUVs(bulbGeo, 0.4);
  setVertexAO(bulbGeo, () => 1.0);

  return {
    layers: [
      { slot: 'shade', geometry: shadeGeo, role: { kind: 'mainPainted', roughness: 0.38 } },
      { slot: 'cord', geometry: mergeAndDispose(cordParts), role: { kind: 'fixedMetal', color: '#27292d', finish: 'powder' } },
      { slot: 'brass', geometry: brassGeo, role: { kind: 'fixedMetal', color: '#d0b068', finish: 'brass' } },
      { slot: 'bulb', geometry: bulbGeo, role: { kind: 'mainShade' }, castShadow: false },
    ],
    shadows: [],
  };
}

function buildUprightPiano(w: number, d: number, h: number): FurnitureMeshBundle {
  const caseD = d * 0.58;
  const keybedY = Math.min(0.73, h * 0.62);
  const keybedD = d * 0.42;
  const caseZ = -d / 2 + caseD / 2;
  const kbZ = caseZ + caseD / 2 + keybedD / 2 - 0.04;

  // Satin-black upright piano body, top lid, fallboard, keybed, front console legs & music desk
  const caseParts: THREE.BufferGeometry[] = [
    // Main tall cabinet body
    transformGeo(createBeveledSlab({ w: w - 0.02, h: h - 0.03, d: caseD, bevel: 0.008, aoBottom: 0.24 }), [0, (h - 0.03) / 2, caseZ]),
    // Slightly overhanging top lid
    transformGeo(createBeveledSlab({ w: w + 0.012, h: 0.032, d: caseD + 0.03, bevel: 0.007, tone: 1.05 }), [0, h - 0.016, caseZ + 0.008]),
    // Keybed shelf protruding forward
    transformGeo(createBeveledSlab({ w: w - 0.01, h: 0.072, d: keybedD + 0.04, bevel: 0.007, aoBottom: 0.22 }), [0, keybedY - 0.036, kbZ]),
    // Side cheek blocks framing the keyboard
    transformGeo(createBeveledSlab({ w: 0.048, h: 0.12, d: keybedD, bevel: 0.006 }), [-w / 2 + 0.028, keybedY + 0.045, kbZ]),
    transformGeo(createBeveledSlab({ w: 0.048, h: 0.12, d: keybedD, bevel: 0.006 }), [w / 2 - 0.028, keybedY + 0.045, kbZ]),
    // Angled music rest ledge
    transformGeo(createBeveledSlab({ w: w * 0.62, h: 0.018, d: 0.055, bevel: 0.004 }), [0, keybedY + 0.21, caseZ + caseD / 2 + 0.025]),
    // Base toe blocks extending forward under front legs
    transformGeo(createBeveledSlab({ w: 0.07, h: 0.055, d: keybedD + 0.02, bevel: 0.006, aoBottom: 0.25 }), [-w / 2 + 0.055, 0.028, kbZ - 0.01]),
    transformGeo(createBeveledSlab({ w: 0.07, h: 0.055, d: keybedD + 0.02, bevel: 0.006, aoBottom: 0.25 }), [w / 2 - 0.055, 0.028, kbZ - 0.01]),
  ];
  // 2 front console support legs under keybed
  for (const sx of [-1, 1]) {
    caseParts.push(createTaperedLeg({ x: sx * (w / 2 - 0.055), z: kbZ + keybedD * 0.34, h: keybedY - 0.05, rTop: 0.024, rBottom: 0.018 }));
  }

  // Ivory white keys strip + 28 crisp white key bevels
  const kbW = w - 0.13;
  const whiteKeys = 28;
  const kw = kbW / whiteKeys;
  const whiteParts: THREE.BufferGeometry[] = [];
  const blackParts: THREE.BufferGeometry[] = [];
  const keyD = keybedD * 0.72;
  const keyZ = kbZ + 0.02;
  for (let i = 0; i < whiteKeys; i++) {
    const kx = -kbW / 2 + kw * (i + 0.5);
    whiteParts.push(transformGeo(createBeveledSlab({ w: kw - 0.0025, h: 0.022, d: keyD, bevel: 0.002 }), [kx, keybedY + 0.011, keyZ]));
    const mod = i % 7;
    if (i < whiteKeys - 1 && (mod === 0 || mod === 1 || mod === 3 || mod === 4 || mod === 5)) {
      blackParts.push(transformGeo(createBeveledSlab({ w: kw * 0.56, h: 0.016, d: keyD * 0.6, bevel: 0.002 }), [kx + kw * 0.5, keybedY + 0.027, keyZ - keyD * 0.18]));
    }
  }

  // 3 gleaming brass foot pedals + brass hinge accents
  const brassParts: THREE.BufferGeometry[] = [];
  for (const px of [-0.075, 0, 0.075]) {
    brassParts.push(transformGeo(createBeveledSlab({ w: 0.022, h: 0.012, d: 0.085, bevel: 0.004 }), [px, 0.052, caseZ + caseD / 2 + 0.035], [0.16, 0, 0]));
  }
  brassParts.push(transformGeo(createBeveledSlab({ w: w * 0.16, h: 0.012, d: 0.006, bevel: 0.002 }), [0, keybedY + 0.145, caseZ + caseD / 2 + 0.004]));

  // Matching sleek piano bench tucked slightly in front
  const benchW = Math.min(0.68, w * 0.46);
  const benchD = 0.34;
  const benchH = 0.48;
  const benchZ = d / 2 + benchD * 0.34;
  caseParts.push(
    transformGeo(createBeveledSlab({ w: benchW, h: 0.045, d: benchD, bevel: 0.006 }), [0, benchH - 0.075, benchZ]),
  );
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      caseParts.push(createTaperedLeg({ x: sx * (benchW / 2 - 0.045), z: benchZ + sz * (benchD / 2 - 0.045), h: benchH - 0.06, rTop: 0.018, rBottom: 0.013 }));
    }
  }
  const benchPad = transformGeo(
    createSculptedCushion({ w: benchW + 0.01, h: 0.055, d: benchD + 0.01, r: 0.018, topCrown: 0.008, tile: 0.4, seg: [8, 3, 6] }),
    [0, benchH - 0.028, benchZ],
  );
  blackParts.push(benchPad);

  return {
    layers: [
      { slot: 'case', geometry: mergeAndDispose(caseParts), role: { kind: 'mainPainted', roughness: 0.22 } },
      { slot: 'whiteKeys', geometry: mergeAndDispose(whiteParts), role: { kind: 'fixedPainted', color: '#f7f5ee', roughness: 0.24 } },
      { slot: 'blackKeys', geometry: mergeAndDispose(blackParts), role: { kind: 'fixedPainted', color: '#1b1d20', roughness: 0.32 } },
      { slot: 'pedals', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#d6b667', finish: 'brass' } },
    ],
    shadows: [
      { x: 0, z: caseZ + 0.06, w: w + 0.2, d: d + 0.14, opacity: 0.5 },
      { x: 0, z: benchZ, w: benchW + 0.12, d: benchD + 0.12, opacity: 0.38 },
    ],
  };
}

/* ────────────────────── unified dispatcher ────────────────────── */

export type NonSofaFurnitureKind = Exclude<FurnitureKind, 'sofa' | 'cornerSofa' | 'armchair'>;

export function buildFurnitureBundle(opts: {
  kind: NonSofaFurnitureKind;
  dims: Dimensions;
  color: string;
  doors?: number;
  shelves?: number;
}): FurnitureMeshBundle {
  const { kind, dims, color, doors = 2, shelves = 5 } = opts;
  const { width: w, depth: d, height: h } = dims;
  switch (kind) {
    case 'ottoman':
      return buildOttoman(w, d, h);
    case 'loungeChair':
      return buildLoungeChair(w, d, h);
    case 'beanbag':
      return buildBeanbag(w, d, h);
    case 'chaiseLounge':
      return buildChaiseLounge(w, d, h);
    case 'benchUpholstered':
      return buildBenchUpholstered(w, d, h);
    case 'bed':
      return buildBed(w, d, h, color);
    case 'upholsteredBed':
      return buildUpholsteredBed(w, d, h);
    case 'bunkBed':
      return buildBunkBed(w, d, h, color);
    case 'crib':
      return buildCrib(w, d, h, color);
    case 'bedHigh':
      return buildBedHigh(w, d, h);
    case 'daybed':
      return buildDaybed(w, d, h);
    case 'bedside':
      return buildDrawers(w, d, h, 0.12, 1, color);
    case 'dressingTable':
      return buildDressingTable(w, d, h, color);
    case 'diningTable':
      return buildDiningTable(w, d, h, color);
    case 'ovalTable':
      return buildOvalTable(w, d, h, color);
    case 'roundTable':
      return buildRoundTable(w, d, h, color);
    case 'bistroTable':
      return buildBistroTable(w, d, h, color);
    case 'coffeeTable':
      return buildCoffeeTable(w, d, h, color);
    case 'nestingTables':
      return buildNestingTables(w, d, h, color);
    case 'sideTable':
      return buildSideTable(w, d, h);
    case 'consoleTable':
      return buildConsoleTable(w, d, h, color);
    case 'desk':
      return buildDesk(w, d, h, color);
    case 'cornerDesk':
      return buildCornerDesk(w, d, h, color);
    case 'trestleDesk':
      return buildTrestleDesk(w, d, h, color);
    case 'standingDesk':
      return buildStandingDesk(w, d, h, color);
    case 'diningChair':
      return buildDiningChair(w, d, h, color);
    case 'diningChairUpholstered':
      return buildDiningChairUpholstered(w, d, h);
    case 'officeChair':
      return buildOfficeChair(w, d, h);
    case 'barStool':
      return buildBarStool(w, d, h, color);
    case 'barChair':
      return buildBarChair(w, d, h);
    case 'stoolRound':
      return buildStoolRound(w, d, h, color);
    case 'bench':
      return buildBench(w, d, h, color);
    case 'wardrobe':
      return buildWardrobe(w, d, h, doors, color);
    case 'openWardrobe':
      return buildOpenWardrobe(w, d, h, color);
    case 'drawers':
      return buildDrawers(w, d, h, 0.1, w > 1.1 ? 2 : 1, color);
    case 'sideboard':
      return buildSideboard(w, d, h, doors, color);
    case 'tvBench':
      return buildTvBench(w, d, h, color);
    case 'bookcase':
      return buildBookcase(w, d, h, shelves, color);
    case 'bookcaseCube':
      return buildBookcaseCube(w, d, h, color);
    case 'shoeCabinet':
      return buildShoeCabinet(w, d, h, color);
    case 'kitchenIsland':
      return buildKitchenIsland(w, d, h);
    case 'displayCabinet':
      return buildDisplayCabinet(w, d, h, shelves);
    case 'rollingCart':
      return buildRollingCart(w, d, h);
    case 'wineCabinet':
      return buildWineCabinet(w, d, h, color);
    case 'coatRack':
      return buildCoatRack(w, d, h, color);
    case 'floorLamp':
      return buildFloorLamp(w, d, h);
    case 'arcLamp':
      return buildArcLamp(w, d, h);
    case 'tableLamp':
      return buildTableLamp(w, d, h);
    case 'pendantLamp':
      return buildPendantLamp(w, d, h);
    case 'floorMirror':
      return buildFloorMirror(w, d, h, color);
    case 'uprightPiano':
      return buildUprightPiano(w, d, h);
    case 'rug':
      return buildRug(w, d, h);
    case 'roundRug':
      return buildRoundRug(w, d, h);
  }
}
