import * as THREE from 'three';
import { mergeAndDispose, milledBox } from './sharedGeometries';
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
  } = opts;
  const geo = milledBox(w, h, d, bevel, tile, seed);
  setVertexAO(geo, (x, y, z, nx, ny) =>
    tone - aoBottom * Math.max(0, -2 * y / Math.max(h, 0.001))
      - aoBack * Math.max(0, -2 * z / Math.max(d, 0.001))
      - aoSides * Math.abs(nx) + 0.02 * Math.max(0, ny)
      + 0.012 * Math.sin(seed + x * 3.2));
  return geo;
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
    [1 - (1 - rInner) * 0.293, -hh + b * 0.293],
    [1.0, -hh + b],
    [1.0, hh - b],
    [1 - (1 - rInner) * 0.293, hh - b * 0.293],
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

/** Drawer pulls are supported by two recessed return posts, merged with the rail. */
function drawerPull(a: [number, number, number], b: [number, number, number], r: number, segments: number) {
  const parts = [createTubeBar(a, b, r, segments)];
  for (const t of [0.09, 0.91]) {
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    parts.push(createTubeBar([x, y, a[2] - 0.021], [x, y, a[2]], r * 0.78, 6, 0.84));
  }
  return mergeAndDispose(parts);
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
      createBeveledSlab({ w, h: hbH, d: hbT, bevel: 0.016, tile: frameTile, aoBottom: 0.2 }),
      [0, legH * 0.65 + hbH / 2, -d / 2 + hbT / 2],
      [-0.04, 0, 0],
    ),
  );

  // Narrow headboard rail catches light above the pillow line.
  frameParts.push(transformGeo(
    createBeveledSlab({ w: w * 0.97, h: 0.037, d: 0.018, bevel: 0.005, tile: frameTile, tone: 0.91 }),
    [0, headH - 0.044, -d / 2 + hbT - 0.009],
  ));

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
        seg: [20, 4, 16],
        tile: fabricTile,
        drape: 0.027,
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
      [0, mattTop + 0.063, mz + ml / 2 - duvetL + duvetL * 0.12 + 0.015],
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
        seg: [18, 3, 6],
        drape: 0.024,
        tile: fabricTile,
        seed: 37,
        aoBottom: 0.2,
      }),
      [0, mattTop + 0.074, mz + ml / 2 - Math.min(0.32, ml * 0.16)],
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
  // Keep the turned-back linen within the frame. The tails fall over the
  // mattress edges and the cuff sits on the same crowned surface.
  const length = innerD * 0.79;
  const start = z0 + innerD - length;
  const top = matBottom + matT;
  const duvet = transformGeo(createSculptedCushion({
    w: innerW + 0.035, h: 0.108, d: length, r: 0.047,
    drape: 0.078, topCrown: 0.034, frontDrop: 0.042, wrinkleAmp: 0.009,
    seg: [48, 6, 40], tile: fabricTile, seed: 32,
  }), [0, top + 0.021, start + length / 2]);
  const cuff = transformGeo(createSculptedCushion({
    w: innerW + 0.032, h: 0.062, d: length * 0.17, r: 0.025,
    drape: 0.061, topCrown: 0.017, wrinkleAmp: 0.005,
    seg: [40, 4, 10], tile: fabricTile, seed: 32,
  }), [0, top + 0.091, start + length * 0.085]);
  const pillows = innerW > 1.2 ? 2 : 1;
  const pw = Math.min(0.64, (innerW - 0.08) / pillows - 0.04);
  const pillowParts = Array.from({ length: pillows }, (_, i) =>
    transformGeo(
      createThrowPillow({ w: pw, h: 0.41, d: 0.17, tile: fabricTile, seed: 10 + i * 7 }),
      [(i - (pillows - 1) / 2) * (pw + 0.06), matBottom + matT + 0.155, z0 + 0.19],
      [-0.55, 0, 0],
    ),
  );
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainWood', preset: 'oak' } },
      { slot: 'mattress', geometry: mattGeo, role: { kind: 'fixedFabric', color: '#f5efe5', preset: 'linen' } },
      { slot: 'duvet', geometry: mergeAndDispose([duvet, cuff]), role: { kind: 'fixedFabric', color: '#b7a99a', preset: 'linen' } },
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
        seg: [32, 6, 16],
        drape: 0.025,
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
        createThrowPillow({ w: pW, h: 0.38, d: 0.16, tile: fabricTile, seed: 20 + i * 9 }),
        [px, matBottom + matT + 0.16, -d / 2 + back + 0.11],
        [-0.25, 0.025 * (i - 1), 0.03 * Math.cos(i * 3)],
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
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.009, tile, aoBottom: 0.16 }), [0, h - topT / 2, 0]),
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
    shadows: [{ x: 0, z: 0, w: w + 0.36, d: d + 0.36, opacity: 0.16 }],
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
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.011, tile, aoBottom: 0.16 }), [0, h - topT / 2, 0]),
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
    handleParts.push(drawerPull([px - pw * 0.18, y + dh * 0.2, fz + 0.019], [px + pw * 0.18, y + dh * 0.2, fz + 0.019], 0.0055, 8));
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
      handleParts.push(drawerPull([x - hw, y + dh * 0.18, fz + 0.018], [x + hw, y + dh * 0.18, fz + 0.018], 0.0055, 8));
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
    knobParts.push(drawerPull([kx, ky - 0.032, fz + 0.022], [kx, ky + 0.032, fz + 0.022], 0.006, 8));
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
      handleParts.push(drawerPull([x - sw * 0.14, y, fz + 0.018], [x + sw * 0.14, y, fz + 0.018], 0.005, 8));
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

/** Minimal TV bench: thick top slab on four chunky square legs, one open shelf fixed between the legs. */
function buildTvBenchShelf(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = Math.min(0.05, h * 0.12);
  const leg = Math.min(0.05, w * 0.08, d * 0.22);
  const inset = 0.012; // legs sit a little in from the top's edges
  const shelfT = 0.018;
  const shelfY = h * 0.4;
  const legH = h - topT;
  const lx = w / 2 - inset - leg / 2;
  const lz = d / 2 - inset - leg / 2;

  const parts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.004, tile, tone: 0.97 }), [0, h - topT / 2, 0]),
    // shelf spans between the legs, a touch shallower than the top
    transformGeo(createBeveledSlab({ w: lx * 2 - leg, h: shelfT, d: d - inset * 2 - 0.006, bevel: 0.002, tile }), [0, shelfY, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push(transformGeo(createBeveledSlab({ w: leg, h: legH, d: leg, bevel: 0.003, tile, aoBottom: 0.2 }), [sx * lx, legH / 2, sz * lz]));
    }
  }
  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(parts), role: painted ? { kind: 'mainPainted', roughness: 0.5 } : { kind: 'mainWood', preset } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.16, opacity: 0.42 }],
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
      const g = createBeveledSlab({ w: bw, h: bh, d: bd, bevel: 0.0025, aoBottom: 0.18 });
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
    createBeveledSlab({ w: w - 2 * f, h: len - 2 * f, d: 0.008, bevel: 0.001, aoBottom: 0.06 }),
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
    handleParts.push(drawerPull([-Math.min(0.11, w * 0.16), y + th * 0.3, fz + 0.018], [Math.min(0.11, w * 0.16), y + th * 0.3, fz + 0.018], 0.0055, 8));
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
    handleParts.push(drawerPull([cx - 0.042, cy + bh * 0.22, bd / 2 + 0.014], [cx + 0.042, cy + bh * 0.22, bd / 2 + 0.014], 0.006, 8));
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

function buildRecliner(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const baseH = 0.065;
  const armW = Math.min(0.2, w * 0.22);
  const innerW = w - armW * 2;
  const seatTopY = Math.min(0.47, h * 0.48);
  const seatH = 0.17;
  const armH = Math.min(0.62, h * 0.62);

  // Recessed dark swivel/reclining mechanism base plinth
  const plinthGeo = createPlinthBlock(w * 0.72, baseH, d * 0.74, 0, -0.02);

  // Plush multi-zone recliner upholstery: footrest apron, deep seat, pillow-top arms, split lumbar & winged headrest
  const fabParts: THREE.BufferGeometry[] = [
    // Tucked lower front footrest apron
    transformGeo(
      createSculptedCushion({
        w: innerW + 0.02,
        h: seatTopY - seatH - baseH + 0.04,
        d: 0.12,
        r: 0.036,
        topCrown: 0.01,
        sideBulge: 0.012,
        tile,
        seg: [10, 4, 4],
      }),
      [0, baseH + (seatTopY - seatH - baseH) / 2 + 0.015, d / 2 - 0.065],
      [0.14, 0, 0],
    ),
    // Lower side/back carcass shell
    transformGeo(
      createBeveledSlab({ w: w - 0.04, h: seatTopY - baseH - 0.05, d: d - 0.14, bevel: 0.022, tile, tone: 0.92, aoBottom: 0.25 }),
      [0, baseH + (seatTopY - baseH - 0.05) / 2, -0.04],
    ),
    // Deep contoured seat cushion with waterfall front drop
    transformGeo(
      createSculptedCushion({
        w: innerW + 0.03,
        h: seatH,
        d: d * 0.64,
        r: 0.052,
        topCrown: 0.024,
        sideBulge: 0.014,
        frontDrop: 0.018,
        wrinkleAmp: 0.0028,
        tile,
        seg: [12, 5, 10],
      }),
      [0, seatTopY - seatH / 2, 0.09],
    ),
    // Lower sculpted lumbar cushion
    transformGeo(
      createSculptedCushion({
        w: innerW + 0.04,
        h: (h - seatTopY) * 0.48,
        d: 0.2,
        r: 0.06,
        topCrown: 0.018,
        sideBulge: 0.016,
        wrinkleAmp: 0.0024,
        tile,
        seg: [12, 6, 6],
      }),
      [0, seatTopY + (h - seatTopY) * 0.24, -d / 2 + 0.2],
      [-0.22, 0, 0],
    ),
    // Upper ergonomic headrest bolster with gentle side cradling
    transformGeo(
      createSculptedCushion({
        w: innerW + 0.08,
        h: (h - seatTopY) * 0.56,
        d: 0.22,
        r: 0.068,
        topCrown: 0.022,
        sideBulge: 0.018,
        wrinkleAmp: 0.0024,
        tile,
        seg: [12, 6, 6],
      }),
      [0, seatTopY + (h - seatTopY) * 0.72, -d / 2 + 0.14],
      [-0.18, 0, 0],
    ),
  ];

  // Generous pillow-top curved armrests on ±X
  for (const sx of [-1, 1]) {
    const ax = sx * (w / 2 - armW / 2);
    // Lower arm flank
    fabParts.push(
      transformGeo(
        createSculptedCushion({
          w: armW - 0.02,
          h: armH - baseH - 0.1,
          d: d - 0.08,
          r: 0.036,
          sideBulge: 0.012,
          tile,
          seg: [6, 6, 10],
        }),
        [ax, baseH + (armH - baseH - 0.1) / 2, -0.02],
      ),
    );
    // Plush overhanging pillow-top arm bolster
    fabParts.push(
      transformGeo(
        createSculptedCushion({
          w: armW + 0.02,
          h: 0.145,
          d: d - 0.04,
          r: 0.056,
          topCrown: 0.02,
          sideBulge: 0.016,
          tile,
          seg: [8, 5, 12],
        }),
        [ax + sx * 0.005, armH - 0.055, 0.0],
      ),
    );
  }

  // Piping loop accent along seat & footrest edge + brushed metallic power-recline button panel on right flank
  const pipingGeo = transformGeo(
    createPipingLoop({ w: innerW + 0.02, d: d * 0.62, cornerR: 0.046, tubeR: 0.007 }),
    [0, seatTopY - seatH + 0.018, 0.09],
  );
  const controlGeo = transformGeo(
    createBeveledSlab({ w: 0.014, h: 0.075, d: 0.042, bevel: 0.004 }),
    [w / 2 + 0.002, armH - 0.17, d * 0.18],
  );

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'piping', geometry: pipingGeo, role: { kind: 'mainPiping', preset: 'linen' } },
      { slot: 'plinth', geometry: plinthGeo, role: { kind: 'plinth', color: '#242528' } },
      { slot: 'control', geometry: controlGeo, role: { kind: 'fixedMetal', color: '#a8adb4', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0.02, w: w + 0.22, d: d + 0.22, opacity: 0.5 }],
  };
}

function buildRockingChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const oakTile = woodTileMeters('oak');
  const fabTile = fabricTileMeters('boucle');
  const sideX = w / 2 - 0.045;
  const seatY = Math.min(0.44, h * 0.46);
  const armY = Math.min(0.62, h * 0.65);

  const woodParts: THREE.BufferGeometry[] = [];

  // 2 curved solid-oak rocker sled runners + A-frame side struts + armrests + spindles
  for (const sx of [-1, 1]) {
    const x = sx * sideX;
    const rockerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, 0.085, -d / 2 + 0.02),
      new THREE.Vector3(x, 0.028, -d * 0.24),
      new THREE.Vector3(x, 0.018, 0.02),
      new THREE.Vector3(x, 0.032, d * 0.26),
      new THREE.Vector3(x, 0.092, d / 2 - 0.02),
    ]);
    const rocker = new THREE.TubeGeometry(rockerCurve, 26, 0.017, 10, false);
    applyWorldUVs(rocker, oakTile);
    setVertexAO(rocker, (_x, y) => 0.78 + 0.2 * Math.min(1, y / 0.1));
    woodParts.push(rocker);

    // Front & rear angled leg posts rising from rocker up to armrest
    woodParts.push(
      createTubeBar([x, 0.026, d * 0.24], [x, armY, d * 0.2], 0.015, 10),
      createTubeBar([x, 0.026, -d * 0.2], [x, armY - 0.04, -d * 0.26], 0.015, 10),
      // Side seat rail
      createTubeBar([x, seatY - 0.05, -d * 0.24], [x, seatY - 0.01, d * 0.22], 0.014, 10),
      // Sculpted wooden armrest bar
      createTubeBar([x, armY - 0.04, -d * 0.27], [x, armY, d * 0.24], 0.018, 12),
      // Front armrest rounded end cap
      createKnobSphere(0.019, [x, armY, d * 0.24], 1, 0.85, 1.1, 10),
      // Vertical decorative side spindles between seat rail & armrest
      createTubeBar([x, seatY - 0.03, -d * 0.08], [x, armY - 0.025, -d * 0.08], 0.0085, 8),
      createTubeBar([x, seatY - 0.02, d * 0.06], [x, armY - 0.012, d * 0.06], 0.0085, 8),
    );
  }
  // Cross-stretchers uniting left & right frames
  woodParts.push(
    createTubeBar([-sideX, 0.16, -d * 0.18], [sideX, 0.16, -d * 0.18], 0.013, 10),
    createTubeBar([-sideX, 0.18, d * 0.22], [sideX, 0.18, d * 0.22], 0.013, 10),
    // Wooden seat deck slat
    transformGeo(createBeveledSlab({ w: sideX * 2 - 0.02, h: 0.024, d: d * 0.54, bevel: 0.005, tile: oakTile }), [0, seatY - 0.04, -0.01], [-0.1, 0, 0]),
    // Back wooden support rail
    createTubeBar([-sideX, h - 0.16, -d * 0.34], [sideX, h - 0.16, -d * 0.34], 0.014, 10),
    createTubeBar([-sideX, armY - 0.04, -d * 0.26], [-sideX, h - 0.12, -d * 0.35], 0.015, 10),
    createTubeBar([sideX, armY - 0.04, -d * 0.26], [sideX, h - 0.12, -d * 0.35], 0.015, 10),
  );

  // Softly reclined plush bouclé seat + tall channel-sculpted back cushion
  const cushionW = sideX * 2 - 0.05;
  const fabParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: cushionW, h: 0.105, d: d * 0.55, r: 0.036, topCrown: 0.016, tile: fabTile, seg: [10, 4, 10] }),
      [0, seatY + 0.02, 0.01],
      [-0.1, 0, 0],
    ),
    transformGeo(
      createSculptedCushion({ w: cushionW, h: h - seatY - 0.04, d: 0.115, r: 0.04, topCrown: 0.014, sideBulge: 0.01, tile: fabTile, seg: [10, 8, 5] }),
      [0, seatY + (h - seatY) * 0.52, -d * 0.26],
      [-0.24, 0, 0],
    ),
  ];

  // Matching cylindrical neck bolster pillow resting near top of backrest
  const bolster = new THREE.CylinderGeometry(0.055, 0.055, cushionW * 0.84, 18);
  bolster.rotateZ(Math.PI / 2);
  applyWorldUVs(bolster, fabTile);
  setVertexAO(bolster, (_x, _y, _z, _nx, ny) => 0.92 + 0.08 * ny);
  const accentGeo = transformGeo(bolster, [0, h - 0.11, -d * 0.26]);

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49b6c', preset: 'oak' } },
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'accent', geometry: accentGeo, role: { kind: 'mainAccent', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.18, opacity: 0.4 }],
  };
}

function buildLoftBed(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const oakTile = woodTileMeters('oak');
  const fabTile = fabricTileMeters('linen');
  const postW = 0.056;
  const deckY = Math.min(1.42, h * 0.72);
  const railTopY = h - 0.025;
  const deskY = 0.74;
  const px = w / 2 - postW / 2;
  const pz = d / 2 - postW / 2;

  const frameParts: THREE.BufferGeometry[] = [];
  // 4 full-height square beveled corner posts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      frameParts.push(
        transformGeo(createBeveledSlab({ w: postW, h, d: postW, bevel: 0.008, tile, aoBottom: 0.24 }), [sx * px, h / 2, sz * pz]),
      );
    }
  }
  // Upper bunk perimeter bed rails + support slats deck
  for (const sz of [-1, 1]) {
    frameParts.push(transformGeo(createBeveledSlab({ w: w - postW, h: 0.12, d: 0.028, bevel: 0.005, tile }), [0, deckY, sz * pz]));
  }
  for (const sx of [-1, 1]) {
    frameParts.push(transformGeo(createBeveledSlab({ w: 0.028, h: 0.12, d: d - postW, bevel: 0.005, tile }), [sx * px, deckY, 0]));
    // End-frame lower tie bars & ladder-side brace
    frameParts.push(transformGeo(createBeveledSlab({ w: 0.028, h: 0.055, d: d - postW, bevel: 0.004, tile }), [sx * px, 0.22, 0]));
  }
  // Upper bunk mattress base deck
  frameParts.push(transformGeo(createBeveledSlab({ w: w - 0.08, h: 0.024, d: d - 0.08, bevel: 0.004, tile, aoBottom: 0.26 }), [0, deckY - 0.015, 0]));

  // Upper perimeter safety guardrails (leaving a 0.44 m climbing gap at front-right +X, +Z)
  const gapW = 0.46;
  const frontRailLen = w - postW - gapW;
  const frontRailCx = -w / 2 + postW / 2 + frontRailLen / 2;
  for (const ry of [railTopY, (deckY + railTopY) * 0.56]) {
    // Back guardrail full width
    frameParts.push(transformGeo(createBeveledSlab({ w: w - postW, h: 0.036, d: 0.024, bevel: 0.005, tile }), [0, ry, -pz]));
    // Front guardrail spanning left/center up to ladder entry
    frameParts.push(transformGeo(createBeveledSlab({ w: frontRailLen, h: 0.036, d: 0.024, bevel: 0.005, tile }), [frontRailCx, ry, pz]));
    // Left & right end guardrails
    for (const sx of [-1, 1]) {
      frameParts.push(transformGeo(createBeveledSlab({ w: 0.024, h: 0.036, d: d - postW, bevel: 0.005, tile }), [sx * px, ry, 0]));
    }
  }
  // Vertical safety guardrail spindles along front & back
  const railBotY = deckY + 0.05;
  for (let i = 1; i <= 7; i++) {
    const x = -w / 2 + postW + (i / 8) * (frontRailLen - 0.06);
    frameParts.push(transformGeo(createBeveledSlab({ w: 0.022, h: railTopY - railBotY, d: 0.016, bevel: 0.003, tile }), [x, (railBotY + railTopY) / 2, pz]));
  }
  // Angled 5-rung climbing ladder at front-right
  const ladL = w / 2 - gapW + 0.05;
  const ladR = w / 2 - 0.07;
  const ladTopZ = pz + 0.02;
  const ladBotZ = pz + 0.16;
  frameParts.push(
    createTubeBar([ladL, 0.01, ladBotZ], [ladL, deckY + 0.14, ladTopZ], 0.016, 10),
    createTubeBar([ladR, 0.01, ladBotZ], [ladR, deckY + 0.14, ladTopZ], 0.016, 10),
  );
  const rungs = 5;
  for (let i = 0; i < rungs; i++) {
    const f = (i + 0.65) / rungs;
    const ry = f * (deckY - 0.04);
    const rz = ladBotZ + f * (ladTopZ - ladBotZ);
    frameParts.push(transformGeo(createBeveledSlab({ w: ladR - ladL, h: 0.02, d: 0.046, bevel: 0.004, tile }), [(ladL + ladR) / 2, ry, rz]));
  }

  // Built-in warm oak study desk spanning under left & center bay + side drawer + floating book shelf
  const deskW = w - gapW - 0.14;
  const deskCx = -w / 2 + postW + deskW / 2;
  const deskD = d * 0.62;
  const deskZ = -d / 2 + postW / 2 + deskD / 2;
  const deskParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: deskW, h: 0.032, d: deskD, bevel: 0.006, tile: oakTile }), [deskCx, deskY, deskZ]),
    // Right desk leg panel supporting inner end of desk
    transformGeo(createBeveledSlab({ w: 0.028, h: deskY, d: deskD - 0.04, bevel: 0.005, tile: oakTile, aoBottom: 0.24 }), [deskCx + deskW / 2 - 0.014, deskY / 2, deskZ]),
    // Compact under-desk drawer box on left
    transformGeo(createBeveledSlab({ w: 0.42, h: 0.13, d: deskD - 0.06, bevel: 0.005, tile: oakTile }), [deskCx - deskW / 2 + 0.24, deskY - 0.08, deskZ + 0.01]),
    // Hanging wall shelf above desk under the upper bunk
    transformGeo(createBeveledSlab({ w: deskW * 0.72, h: 0.022, d: 0.22, bevel: 0.004, tile: oakTile }), [deskCx, deskY + 0.34, -d / 2 + 0.14]),
  ];

  // Upper bunk cream mattress + pillow + folded throw blanket
  const mattH = 0.16;
  const mattGeo = transformGeo(
    createSculptedCushion({ w: w - 0.12, h: mattH, d: d - 0.12, r: 0.036, topCrown: 0.014, tile: fabTile, seg: [12, 4, 8] }),
    [0, deckY + mattH / 2, 0],
  );
  const beddingParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: (w - 0.14) * 0.58, h: 0.048, d: d - 0.14, r: 0.018, topCrown: 0.01, tile: fabTile, seg: [10, 3, 6] }),
      [w * 0.16, deckY + mattH + 0.02, 0],
    ),
    transformGeo(
      createSculptedCushion({ w: 0.38, h: 0.11, d: 0.56, r: 0.034, topCrown: 0.018, tile: fabTile, seg: [8, 4, 6] }),
      [-w * 0.34, deckY + mattH + 0.048, 0],
    ),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'desk', geometry: mergeAndDispose(deskParts), role: { kind: 'fixedWood', color: '#c8a074', preset: 'oak' } },
      { slot: 'mattress', geometry: mattGeo, role: { kind: 'fixedFabric', color: '#f6f3ec', preset: 'linen' } },
      { slot: 'bedding', geometry: mergeAndDispose(beddingParts), role: { kind: 'fixedFabric', color: '#c5d3cc', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0.03, w: w + 0.24, d: d + 0.28, opacity: 0.48 }],
  };
}

function buildChangingTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const oakTile = woodTileMeters('oak');
  const fabTile = fabricTileMeters('linen');
  const legH = 0.14;
  const rimH = 0.095;
  const trayY = h - rimH;
  const bodyH = trayY - legH;
  const cubbyH = 0.16;
  const drawersH = bodyH - cubbyH - 0.036;
  const board = 0.022;

  // Dresser carcass + open cubby shelf + 3-sided raised changing safety rim + 3 beveled drawer fronts
  const bodyParts: THREE.BufferGeometry[] = [
    // Lower dresser box (behind drawers)
    transformGeo(createBeveledSlab({ w, h: drawersH + 0.02, d: d - 0.02, bevel: 0.005, tile, aoBottom: 0.2 }), [0, legH + (drawersH + 0.02) / 2, -0.01]),
    // Open cubby left/right side panels, back panel & top changing tray deck
    transformGeo(createBeveledSlab({ w: board, h: cubbyH, d: d - 0.01, bevel: 0.004, tile }), [-w / 2 + board / 2, trayY - board - cubbyH / 2, -0.005]),
    transformGeo(createBeveledSlab({ w: board, h: cubbyH, d: d - 0.01, bevel: 0.004, tile }), [w / 2 - board / 2, trayY - board - cubbyH / 2, -0.005]),
    transformGeo(createBeveledSlab({ w: w - board, h: cubbyH, d: 0.016, bevel: 0.002, tile, tone: 0.88 }), [0, trayY - board - cubbyH / 2, -d / 2 + 0.01]),
    // Top changing table surface
    transformGeo(createBeveledSlab({ w: w + 0.016, h: board, d: d + 0.02, bevel: 0.006, tile, tone: 1.03 }), [0, trayY, 0.005]),
    // 3-sided raised safety changing rim (back, left, right)
    transformGeo(createBeveledSlab({ w: w + 0.016, h: rimH, d: 0.022, bevel: 0.006, tile }), [0, trayY + rimH / 2, -d / 2 + 0.004]),
    transformGeo(createBeveledSlab({ w: 0.022, h: rimH, d: d + 0.016, bevel: 0.006, tile }), [-w / 2 + 0.004, trayY + rimH / 2, 0.004]),
    transformGeo(createBeveledSlab({ w: 0.022, h: rimH, d: d + 0.016, bevel: 0.006, tile }), [w / 2 - 0.004, trayY + rimH / 2, 0.004]),
  ];

  // 3 wide drawer fronts + warm wooden knob pulls
  const woodParts: THREE.BufferGeometry[] = [];
  const dh = drawersH / 3;
  const fz = d / 2 - 0.006;
  for (let i = 0; i < 3; i++) {
    const cy = legH + 0.012 + dh * (i + 0.5);
    bodyParts.push(
      transformGeo(createBeveledSlab({ w: w - 0.024, h: dh - 0.01, d: 0.02, bevel: 0.005, tile, tone: 1.02 }), [0, cy, fz]),
    );
    for (const sx of [-1, 1]) {
      woodParts.push(createKnobSphere(0.015, [sx * w * 0.24, cy, fz + 0.018], 1, 1, 0.72, 12));
    }
  }
  // 4 splayed solid oak tapered legs
  const lx = w / 2 - 0.065;
  const lz = d / 2 - 0.06;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: legH + 0.012, rTop: 0.02, rBottom: 0.012, splayX: sx * 0.07, splayZ: sz * 0.06 }));
    }
  }

  // Contoured waterproof cream baby changing pad (center mat + raised side bolsters)
  const padW = w - 0.075;
  const padD = d - 0.06;
  const padParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: padW, h: 0.036, d: padD, r: 0.014, topCrown: 0.004, tile: fabTile, seg: [8, 3, 6] }),
      [0, trayY + board / 2 + 0.018, 0.01],
    ),
    // Soft left & right contoured safety bolsters on changing pad
    transformGeo(
      createSculptedCushion({ w: 0.09, h: 0.078, d: padD - 0.01, r: 0.032, topCrown: 0.008, tile: fabTile, seg: [6, 4, 6] }),
      [-padW / 2 + 0.045, trayY + board / 2 + 0.04, 0.01],
    ),
    transformGeo(
      createSculptedCushion({ w: 0.09, h: 0.078, d: padD - 0.01, r: 0.032, topCrown: 0.008, tile: fabTile, seg: [6, 4, 6] }),
      [padW / 2 - 0.045, trayY + board / 2 + 0.04, 0.01],
    ),
  ];

  // 2 woven nursery organizer baskets tucked inside the open cubby
  const basketParts: THREE.BufferGeometry[] = [];
  const bw = (w - board * 2 - 0.06) / 2;
  const bh = cubbyH - 0.026;
  const by = trayY - board - cubbyH + bh / 2 + 0.006;
  for (const sx of [-1, 1]) {
    basketParts.push(
      transformGeo(createBeveledSlab({ w: bw, h: bh, d: d - 0.06, bevel: 0.012, tile: oakTile, aoBottom: 0.2 }), [sx * (bw / 2 + 0.012), by, 0.01]),
    );
  }

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
      { slot: 'pad', geometry: mergeAndDispose(padParts), role: { kind: 'fixedFabric', color: '#f8f5ef', preset: 'linen' } },
      { slot: 'baskets', geometry: mergeAndDispose(basketParts), role: { kind: 'fixedFabric', color: '#d5c7b0', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.44 }],
  };
}

function buildExtendableTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.032;
  const apronH = 0.068;
  const apronY = h - topT - apronH / 2 + 0.004;

  // 3-piece extendable butterfly-leaf tabletop with crisp shadow seam lines
  const seam = 0.006;
  const leafW = w * 0.24;
  const endW = (w - leafW - seam * 2) / 2;
  const woodParts: THREE.BufferGeometry[] = [
    // Left fixed leaf
    transformGeo(createBeveledSlab({ w: endW, h: topT, d, bevel: 0.007, tile, tone: 1.0 }), [-w / 2 + endW / 2, h - topT / 2, 0]),
    // Center butterfly extension leaf (subtle tone contrast so seam reads crisply)
    transformGeo(createBeveledSlab({ w: leafW, h: topT, d, bevel: 0.006, tile, tone: 0.96 }), [0, h - topT / 2, 0]),
    // Right fixed leaf
    transformGeo(createBeveledSlab({ w: endW, h: topT, d, bevel: 0.007, tile, tone: 1.0 }), [w / 2 - endW / 2, h - topT / 2, 0]),
    // Recessed under-table apron frame
    transformGeo(createBeveledSlab({ w: w - 0.18, h: apronH, d: 0.026, bevel: 0.004, tile, tone: 0.92 }), [0, apronY, d / 2 - 0.08]),
    transformGeo(createBeveledSlab({ w: w - 0.18, h: apronH, d: 0.026, bevel: 0.004, tile, tone: 0.92 }), [0, apronY, -d / 2 + 0.08]),
    transformGeo(createBeveledSlab({ w: 0.026, h: apronH, d: d - 0.16, bevel: 0.004, tile, tone: 0.92 }), [-w / 2 + 0.1, apronY, 0]),
    transformGeo(createBeveledSlab({ w: 0.026, h: apronH, d: d - 0.16, bevel: 0.004, tile, tone: 0.92 }), [w / 2 - 0.1, apronY, 0]),
  ];

  // 4 chunky splayed solid-wood corner legs
  const lx = w / 2 - 0.11;
  const lz = d / 2 - 0.095;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: h - topT, rTop: 0.032, rBottom: 0.02, splayX: sx * 0.055, splayZ: sz * 0.055 }));
    }
  }

  // Subtle brushed aluminum extension slide rail tucked beneath apron center
  const railParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: leafW + 0.26, h: 0.016, d: 0.022, bevel: 0.002 }), [0, apronY - 0.01, -d * 0.18]),
    transformGeo(createBeveledSlab({ w: leafW + 0.26, h: 0.016, d: 0.022, bevel: 0.002 }), [0, apronY - 0.01, d * 0.18]),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'rail', geometry: mergeAndDispose(railParts), role: { kind: 'fixedMetal', color: '#aeb3b9', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.44 }],
  };
}

function buildStudyDeskHutch(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const deskY = Math.min(0.75, h * 0.57);
  const topT = 0.026;
  const apronH = 0.11;
  const hutchH = h - deskY;
  const hutchD = Math.min(0.24, d * 0.4);
  const hutchZ = -d / 2 + hutchD / 2;
  const board = 0.018;

  const woodParts: THREE.BufferGeometry[] = [
    // Main work desktop
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.006, tile }), [0, deskY - topT / 2, 0]),
    // Under-desk drawer housing box
    transformGeo(createBeveledSlab({ w: w - 0.08, h: apronH, d: d - 0.06, bevel: 0.005, tile, tone: 0.94, aoBottom: 0.2 }), [0, deskY - topT - apronH / 2, -0.01]),
    // 2 slim front drawer faces
    transformGeo(createBeveledSlab({ w: (w - 0.12) / 2, h: apronH - 0.018, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [-(w - 0.11) / 4, deskY - topT - apronH / 2, d / 2 - 0.022]),
    transformGeo(createBeveledSlab({ w: (w - 0.12) / 2, h: apronH - 0.018, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [(w - 0.11) / 4, deskY - topT - apronH / 2, d / 2 - 0.022]),
    // Desktop bookshelf hutch: left/right uprights, back panel, mid shelf & top cap shelf
    transformGeo(createBeveledSlab({ w: board, h: hutchH, d: hutchD, bevel: 0.004, tile }), [-w / 2 + 0.02, deskY + hutchH / 2, hutchZ]),
    transformGeo(createBeveledSlab({ w: board, h: hutchH, d: hutchD, bevel: 0.004, tile }), [w / 2 - 0.02, deskY + hutchH / 2, hutchZ]),
    transformGeo(createBeveledSlab({ w: w - 0.03, h: hutchH - 0.02, d: 0.014, bevel: 0.002, tile, tone: 0.9 }), [0, deskY + hutchH / 2, -d / 2 + 0.008]),
    transformGeo(createBeveledSlab({ w: w - 0.02, h: board, d: hutchD, bevel: 0.004, tile }), [0, h - board / 2, hutchZ]),
    transformGeo(createBeveledSlab({ w: w - 0.04, h: board, d: hutchD - 0.01, bevel: 0.004, tile }), [0, deskY + hutchH * 0.48, hutchZ + 0.004]),
    // Vertical hutch cubby dividers (asymmetric modern study layout)
    transformGeo(createBeveledSlab({ w: board, h: hutchH * 0.52, d: hutchD - 0.016, bevel: 0.003, tile }), [-w * 0.14, deskY + hutchH * 0.74, hutchZ + 0.004]),
    transformGeo(createBeveledSlab({ w: board, h: hutchH * 0.52, d: hutchD - 0.016, bevel: 0.003, tile }), [w * 0.18, deskY + hutchH * 0.74, hutchZ + 0.004]),
    transformGeo(createBeveledSlab({ w: board, h: hutchH * 0.48, d: hutchD - 0.016, bevel: 0.003, tile }), [w * 0.24, deskY + hutchH * 0.24, hutchZ + 0.004]),
  ];

  // 4 splayed solid tapered desk legs + rear H-stretcher
  const lx = w / 2 - 0.06;
  const lz = d / 2 - 0.06;
  const legH = deskY - topT;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * lx, z: sz * lz, h: legH, rTop: 0.022, rBottom: 0.013, splayX: sx * 0.06, splayZ: sz * 0.05 }));
    }
  }
  woodParts.push(createTubeBar([-lx, 0.22, -lz], [lx, 0.22, -lz], 0.012, 10));

  // Brushed brass bar drawer pulls
  const brassParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    const cx = sx * ((w - 0.11) / 4);
    brassParts.push(createTubeBar([cx - 0.055, deskY - topT - apronH / 2, d / 2 - 0.004], [cx + 0.055, deskY - topT - apronH / 2, d / 2 - 0.004], 0.005, 8));
  }

  // Decorative study books tucked on upper hutch left bay + ceramic pen cup on desktop
  const shelfY = deskY + hutchH * 0.48 + board / 2;
  const bookParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: 0.028, h: 0.21, d: 0.15, bevel: 0.003, tone: 0.92 }), [-w * 0.42, shelfY + 0.105, hutchZ + 0.01]),
    transformGeo(createBeveledSlab({ w: 0.024, h: 0.185, d: 0.145, bevel: 0.003, tone: 1.05 }), [-w * 0.39, shelfY + 0.092, hutchZ + 0.01]),
    transformGeo(createBeveledSlab({ w: 0.03, h: 0.22, d: 0.155, bevel: 0.003, tone: 0.85 }), [-w * 0.35, shelfY + 0.11, hutchZ + 0.01], [0, 0, -0.14]),
  ];
  const cup = new THREE.CylinderGeometry(0.036, 0.032, 0.095, 16);
  applyWorldUVs(cup, 0.3);
  setVertexAO(cup, (_x, y) => 0.9 + 0.08 * ((y + 0.048) / 0.095));
  const cupGeo = transformGeo(cup, [w * 0.34, deskY + 0.048, -d * 0.04]);

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'hardware', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'books', geometry: mergeAndDispose(bookParts), role: { kind: 'fixedPainted', color: '#5c7280', roughness: 0.65 } },
      { slot: 'cup', geometry: cupGeo, role: { kind: 'fixedCeramic', color: '#ebe6dc' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.44 }],
  };
}

function buildGamingChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const seatY = Math.min(0.47, h * 0.38);
  const seatW = w * 0.72;
  const seatD = d * 0.74;
  const backH = h - seatY - 0.03;

  // Main racing shell seat pan + side thigh bolsters + tall contoured bucket backrest + winged shoulder bolsters
  const fabParts: THREE.BufferGeometry[] = [
    // Center seat cushion
    transformGeo(
      createSculptedCushion({ w: seatW * 0.78, h: 0.088, d: seatD, r: 0.026, topCrown: 0.01, tile, seg: [8, 4, 8] }),
      [0, seatY, 0.03],
    ),
    // Tall contoured racing backrest center spine
    transformGeo(
      createSculptedCushion({ w: seatW * 0.74, h: backH, d: 0.088, r: 0.032, topCrown: 0.012, tile, seg: [8, 10, 4] }),
      [0, seatY + backH * 0.51, -seatD * 0.45],
      [-0.1, 0, 0],
    ),
  ];

  // Sculpted side racing bolsters on both seat (±X) & backrest (±X)
  for (const sx of [-1, 1]) {
    // Thigh side bolster
    fabParts.push(
      transformGeo(
        createSculptedCushion({ w: 0.088, h: 0.11, d: seatD * 0.94, r: 0.032, tile, seg: [4, 4, 8] }),
        [sx * (seatW * 0.44), seatY + 0.026, 0.025],
        [0, 0, -sx * 0.24],
      ),
    );
    // Lower/upper winged back bolster
    fabParts.push(
      transformGeo(
        createSculptedCushion({ w: 0.092, h: backH * 0.84, d: 0.098, r: 0.034, tile, seg: [4, 8, 4] }),
        [sx * (seatW * 0.41), seatY + backH * 0.47, -seatD * 0.4],
        [-0.1, -sx * 0.34, 0],
      ),
    );
  }

  // Ergonomic accent headrest pillow & curved lumbar support cushion (distinct contrast colour)
  const accentParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: seatW * 0.56, h: 0.145, d: 0.075, r: 0.034, topCrown: 0.014, tile, seg: [8, 4, 4] }),
      [0, h - 0.14, -seatD * 0.41],
      [-0.08, 0, 0],
    ),
    transformGeo(
      createSculptedCushion({ w: seatW * 0.62, h: 0.14, d: 0.075, r: 0.032, topCrown: 0.016, tile, seg: [8, 4, 4] }),
      [0, seatY + 0.16, -seatD * 0.35],
      [-0.08, 0, 0],
    ),
  ];

  // 5-star caster wheelbase, pneumatic column, tilt housing & adjustable T-armrests
  const baseParts: THREE.BufferGeometry[] = [
    // Under-seat tilt plate + gas-lift cylinder
    transformGeo(createBeveledSlab({ w: 0.22, h: 0.045, d: 0.24, bevel: 0.008 }), [0, seatY - 0.065, 0]),
    createTubeBar([0, 0.085, 0], [0, seatY - 0.06, 0], 0.026, 16),
    // Backrest metallic spine bracket
    createTubeBar([0, seatY - 0.06, -0.06], [0, seatY + 0.14, -seatD * 0.52], 0.02, 10),
  ];
  const starR = Math.min(w, d) * 0.46;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 10;
    const ex = Math.cos(a) * starR;
    const ez = Math.sin(a) * starR;
    baseParts.push(
      createTubeBar([0, 0.115, 0], [ex, 0.062, ez], 0.016, 10),
      createTubeBar([ex, 0.032, ez], [ex, 0.068, ez], 0.009, 8),
      createKnobSphere(0.026, [ex, 0.026, ez], 1, 1, 1, 10),
    );
  }
  // Adjustable T-armrests on ±X
  const armX = w / 2 - 0.042;
  const armTopY = seatY + 0.21;
  for (const sx of [-1, 1]) {
    baseParts.push(
      createTubeBar([sx * seatW * 0.36, seatY - 0.06, 0.02], [sx * armX, seatY - 0.06, 0.02], 0.014, 10),
      createTubeBar([sx * armX, seatY - 0.06, 0.02], [sx * armX, armTopY - 0.015, 0.02], 0.016, 10),
      transformGeo(createBeveledSlab({ w: 0.075, h: 0.028, d: 0.25, bevel: 0.009 }), [sx * armX, armTopY, 0.04]),
    );
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'accent', geometry: mergeAndDispose(accentParts), role: { kind: 'fixedFabric', color: '#c4553d', preset: 'linen' } },
      { slot: 'base', geometry: mergeAndDispose(baseParts), role: { kind: 'fixedMetal', color: '#222428', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.44 }],
  };
}

function buildLadderShelf(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const railX = w / 2 - 0.022;
  const backZ = -d / 2 + 0.022;
  const frontBotZ = d / 2 - 0.022;
  const frontTopZ = backZ + d * 0.34;
  const board = 0.02;

  const woodParts: THREE.BufferGeometry[] = [];
  // 2 leaning A-frame front stiles + 2 vertical rear stiles + top cap rails
  for (const sx of [-1, 1]) {
    const x = sx * railX;
    woodParts.push(
      createTubeBar([x, 0.005, frontBotZ], [x, h, frontTopZ], 0.017, 10),
      createTubeBar([x, 0.005, backZ], [x, h, backZ], 0.017, 10),
      createTubeBar([x, h - 0.01, backZ], [x, h - 0.01, frontTopZ], 0.014, 8),
    );
  }

  // 5 progressively narrower beveled shelves + rear book-stop lip rails
  const tiers = 5;
  const shelfYs: number[] = [];
  const shelfDs: number[] = [];
  const shelfZs: number[] = [];
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const sy = 0.16 + f * (h - 0.34);
    const frontZ = frontBotZ + (sy / h) * (frontTopZ - frontBotZ);
    const sd = Math.max(0.14, frontZ - backZ + 0.01);
    const sz = (backZ + frontZ) / 2;
    shelfYs.push(sy);
    shelfDs.push(sd);
    shelfZs.push(sz);
    woodParts.push(
      transformGeo(createBeveledSlab({ w: w - 0.036, h: board, d: sd, bevel: 0.004, tile }), [0, sy, sz]),
      // Slim rear lip rail
      transformGeo(createBeveledSlab({ w: w - 0.04, h: 0.036, d: 0.014, bevel: 0.003, tile }), [0, sy + 0.026, backZ + 0.008]),
    );
  }

  // Homestyler styling accents: woven storage bin on shelf 0, upright books on shelf 1, ceramic vase on shelf 3
  const binGeo = transformGeo(
    createBeveledSlab({ w: w * 0.42, h: 0.17, d: shelfDs[0] * 0.78, bevel: 0.012, tile: fabricTileMeters('boucle') }),
    [-w * 0.18, shelfYs[0] + board / 2 + 0.085, shelfZs[0]],
  );
  const bookParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: 0.028, h: 0.21, d: 0.15, bevel: 0.003, tone: 0.92 }), [w * 0.12, shelfYs[1] + board / 2 + 0.105, shelfZs[1]]),
    transformGeo(createBeveledSlab({ w: 0.024, h: 0.185, d: 0.14, bevel: 0.003, tone: 1.04 }), [w * 0.15, shelfYs[1] + board / 2 + 0.092, shelfZs[1]]),
    transformGeo(createBeveledSlab({ w: 0.03, h: 0.22, d: 0.15, bevel: 0.003, tone: 0.86 }), [w * 0.19, shelfYs[1] + board / 2 + 0.11, shelfZs[1]], [0, 0, -0.15]),
  ];
  const vasePts = [
    new THREE.Vector2(0.026, 0),
    new THREE.Vector2(0.052, 0.055),
    new THREE.Vector2(0.044, 0.115),
    new THREE.Vector2(0.024, 0.15),
    new THREE.Vector2(0.03, 0.17),
  ];
  const vaseGeo = new THREE.LatheGeometry(vasePts, 18);
  applyWorldUVs(vaseGeo, 0.35);
  setVertexAO(vaseGeo, (_x, y) => 0.9 + 0.08 * (y / 0.17));
  vaseGeo.translate(-w * 0.16, shelfYs[3] + board / 2, shelfZs[3]);

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'bin', geometry: binGeo, role: { kind: 'fixedFabric', color: '#cfc4b2', preset: 'boucle' } },
      { slot: 'books', geometry: mergeAndDispose(bookParts), role: { kind: 'fixedPainted', color: '#6b7e78', roughness: 0.65 } },
      { slot: 'vase', geometry: vaseGeo, role: { kind: 'fixedCeramic', color: '#ece7dd' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.18, opacity: 0.42 }],
  };
}

function buildFileCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const wheelH = 0.048;
  const bodyH = h - wheelH;
  const fz = d / 2 - 0.008;

  // Compact beveled rolling steel/matte pedestal carcass + 2 shallow stationery drawers + 1 tall bottom file drawer
  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: bodyH, d: d - 0.018, bevel: 0.008, aoBottom: 0.2 }), [0, wheelH + bodyH / 2, -0.009]),
  ];
  const hSmall = bodyH * 0.255;
  const hTall = bodyH * 0.44;
  const drawerSpecs = [
    { cy: wheelH + 0.014 + hTall / 2, dh: hTall - 0.012 },
    { cy: wheelH + 0.014 + hTall + hSmall / 2, dh: hSmall - 0.012 },
    { cy: wheelH + 0.014 + hTall + hSmall + hSmall / 2, dh: hSmall - 0.012 },
  ];

  const handleParts: THREE.BufferGeometry[] = [];
  for (const ds of drawerSpecs) {
    bodyParts.push(
      transformGeo(createBeveledSlab({ w: w - 0.022, h: ds.dh, d: 0.018, bevel: 0.005, tone: 1.03 }), [0, ds.cy, fz]),
    );
    // Sleek recessed brushed aluminum horizontal bar pull near top of each drawer
    const py = ds.cy + ds.dh * 0.24;
    handleParts.push(
      createTubeBar([-w * 0.24, py, fz + 0.018], [w * 0.24, py, fz + 0.018], 0.0055, 10),
      createTubeBar([-w * 0.22, py, fz + 0.005], [-w * 0.22, py, fz + 0.018], 0.0045, 8),
      createTubeBar([w * 0.22, py, fz + 0.005], [w * 0.22, py, fz + 0.018], 0.0045, 8),
    );
  }
  // Tiny metallic key-lock cylinder at top-right corner of top drawer
  const lockCyl = new THREE.CylinderGeometry(0.01, 0.01, 0.008, 14);
  lockCyl.rotateX(Math.PI / 2);
  setVertexAO(lockCyl, () => 0.96);
  handleParts.push(transformGeo(lockCyl, [w / 2 - 0.042, drawerSpecs[2].cy + drawerSpecs[2].dh * 0.24, fz + 0.01]));

  // 4 swivel caster wheels tucked beneath corners
  const wheelParts: THREE.BufferGeometry[] = [];
  const wx = w / 2 - 0.05;
  const wz = d / 2 - 0.055;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      wheelParts.push(createTubeBar([sx * wx, 0.022, sz * wz], [sx * wx, wheelH + 0.006, sz * wz], 0.008, 8));
      const wh = new THREE.CylinderGeometry(0.02, 0.02, 0.016, 14);
      wh.rotateZ(Math.PI / 2);
      setVertexAO(wh, () => 0.88);
      wheelParts.push(transformGeo(wh, [sx * wx, 0.02, sz * wz]));
    }
  }

  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.36 } : { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#c4c8cd', finish: 'brushed' } },
      { slot: 'wheels', geometry: mergeAndDispose(wheelParts), role: { kind: 'plinth', color: '#242629' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.42 }],
  };
}

function buildLaundryHamper(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const fabTile = fabricTileMeters('boucle');
  const oakTile = woodTileMeters('oak');
  const footH = 0.032;
  const lidT = 0.022;
  const bodyH = h - footH - lidT;
  const postW = 0.024;
  const px = w / 2 - postW / 2;
  const pz = d / 2 - postW / 2;

  // Dual-compartment woven linen/rattan hamper body (two slightly separated twin pouches for lights & darks)
  const bayW = (w - postW * 2 - 0.024) / 2;
  const fabParts: THREE.BufferGeometry[] = [
    transformGeo(
      createBeveledSlab({ w: bayW, h: bodyH - 0.016, d: d - 0.028, bevel: 0.014, tile: fabTile, aoBottom: 0.22 }),
      [-(bayW / 2 + 0.006), footH + bodyH / 2, 0],
    ),
    transformGeo(
      createBeveledSlab({ w: bayW, h: bodyH - 0.016, d: d - 0.028, bevel: 0.014, tile: fabTile, tone: 0.94, aoBottom: 0.22 }),
      [bayW / 2 + 0.006, footH + bodyH / 2, 0],
    ),
  ];

  // Bamboo/oak corner posts, base plinth frame, upper rim collar & dual-panel hinged overhanging lid
  const woodParts: THREE.BufferGeometry[] = [
    // Lower perimeter plinth rails
    transformGeo(createBeveledSlab({ w, h: 0.026, d, bevel: 0.005, tile: oakTile, aoBottom: 0.25 }), [0, footH + 0.006, 0]),
    // Upper collar rim rails
    transformGeo(createBeveledSlab({ w, h: 0.024, d, bevel: 0.005, tile: oakTile }), [0, h - lidT - 0.01, 0]),
    // Center vertical divider post on front & back
    transformGeo(createBeveledSlab({ w: 0.016, h: bodyH, d: d - 0.016, bevel: 0.003, tile: oakTile }), [0, footH + bodyH / 2, 0]),
    // Dual hinged beveled top lids (left & right split covers so 2-compartment sorting is obvious!)
    transformGeo(createBeveledSlab({ w: w / 2 + 0.004, h: lidT, d: d + 0.016, bevel: 0.006, tile: oakTile, tone: 1.03 }), [-w / 4 - 0.003, h - lidT / 2, 0.004]),
    transformGeo(createBeveledSlab({ w: w / 2 + 0.004, h: lidT, d: d + 0.016, bevel: 0.006, tile: oakTile, tone: 1.0 }), [w / 4 + 0.003, h - lidT / 2, 0.004]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(
        transformGeo(createBeveledSlab({ w: postW, h: h - lidT, d: postW, bevel: 0.005, tile: oakTile, aoBottom: 0.24 }), [sx * px, (h - lidT) / 2, sz * pz]),
      );
    }
  }

  // Brushed brass lid lift tabs & side carry handles
  const brassParts: THREE.BufferGeometry[] = [
    createTubeBar([-w * 0.25 - 0.032, h - lidT / 2, d / 2 + 0.016], [-w * 0.25 + 0.032, h - lidT / 2, d / 2 + 0.016], 0.0045, 8),
    createTubeBar([w * 0.25 - 0.032, h - lidT / 2, d / 2 + 0.016], [w * 0.25 + 0.032, h - lidT / 2, d / 2 + 0.016], 0.0045, 8),
    createTubeBar([-w / 2 - 0.008, h * 0.62, -0.055], [-w / 2 - 0.008, h * 0.62, 0.055], 0.0055, 8),
    createTubeBar([w / 2 + 0.008, h * 0.62, -0.055], [w / 2 + 0.008, h * 0.62, 0.055], 0.0055, 8),
  ];

  const isLightWood = !isPaintedChalk(color);
  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isLightWood ? { kind: 'fixedWood', color: '#cba679', preset: 'oak' } : { kind: 'mainPainted', roughness: 0.44 } },
      { slot: 'hardware', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.42 }],
  };
}

function buildCatTree(w: number, d: number, h: number): FurnitureMeshBundle {
  const plushTile = fabricTileMeters('boucle');
  const baseH = 0.038;
  const condoW = w * 0.52;
  const condoD = d * 0.64;
  const condoH = 0.34;
  const condoX = -w * 0.2;
  const condoZ = -d * 0.06;
  const condoTopY = baseH + condoH;

  const midPlatY = h * 0.56;
  const topPerchY = h - 0.1;

  // Plush bouclé/carpet platforms, enclosed cat condo cube, & rimmed top lookout cushion bed
  const plushParts: THREE.BufferGeometry[] = [
    // Heavy grounded carpeted base plinth
    transformGeo(createBeveledSlab({ w, h: baseH, d, bevel: 0.01, tile: plushTile, aoBottom: 0.24 }), [0, baseH / 2, 0]),
    // Enclosed cat condo box (left, right, back, top, and front wall panels framing doorway)
    transformGeo(createBeveledSlab({ w: 0.024, h: condoH, d: condoD, bevel: 0.006, tile: plushTile }), [condoX - condoW / 2 + 0.012, baseH + condoH / 2, condoZ]),
    transformGeo(createBeveledSlab({ w: 0.024, h: condoH, d: condoD, bevel: 0.006, tile: plushTile }), [condoX + condoW / 2 - 0.012, baseH + condoH / 2, condoZ]),
    transformGeo(createBeveledSlab({ w: condoW, h: condoH, d: 0.024, bevel: 0.006, tile: plushTile }), [condoX, baseH + condoH / 2, condoZ - condoD / 2 + 0.012]),
    transformGeo(createBeveledSlab({ w: condoW + 0.02, h: 0.028, d: condoD + 0.02, bevel: 0.008, tile: plushTile, tone: 1.03 }), [condoX, condoTopY, condoZ]),
    // Front condo wall pillars framing the arched cat entrance
    transformGeo(createBeveledSlab({ w: condoW * 0.24, h: condoH, d: 0.024, bevel: 0.005, tile: plushTile }), [condoX - condoW * 0.38, baseH + condoH / 2, condoZ + condoD / 2 - 0.012]),
    transformGeo(createBeveledSlab({ w: condoW * 0.24, h: condoH, d: 0.024, bevel: 0.005, tile: plushTile }), [condoX + condoW * 0.38, baseH + condoH / 2, condoZ + condoD / 2 - 0.012]),
    transformGeo(createBeveledSlab({ w: condoW * 0.56, h: condoH * 0.28, d: 0.024, bevel: 0.005, tile: plushTile }), [condoX, baseH + condoH * 0.86, condoZ + condoD / 2 - 0.012]),
    // Mid-height cantilevered plush lounging platform on right (+X)
    transformGeo(createBeveledDisc({ rx: w * 0.32, rz: d * 0.34, h: 0.032, bevel: 0.01, seg: 28, tile: plushTile }), [w * 0.18, midPlatY, d * 0.08]),
    // Top lookout plush perch floor
    transformGeo(createBeveledDisc({ rx: w * 0.35, rz: d * 0.36, h: 0.032, bevel: 0.01, seg: 30, tile: plushTile }), [-w * 0.04, topPerchY, -d * 0.04]),
  ];

  // Thick cozy circular bolster rim around the top lookout bed (torus ring) + dangling plush pom-pom toy
  const rim = new THREE.TorusGeometry(Math.min(w, d) * 0.32, 0.048, 12, 28);
  rim.rotateX(Math.PI / 2);
  applyWorldUVs(rim, plushTile);
  setVertexAO(rim, (_x, y) => 0.9 + 0.1 * Math.max(-1, Math.min(1, y / 0.05)));
  plushParts.push(transformGeo(rim, [-w * 0.04, topPerchY + 0.05, -d * 0.04]));

  // Hanging string + playful pom-pom ball suspended under top perch
  plushParts.push(
    createTubeBar([w * 0.18, topPerchY - 0.01, d * 0.12], [w * 0.2, topPerchY - 0.22, d * 0.14], 0.0035, 6),
    createKnobSphere(0.034, [w * 0.2, topPerchY - 0.24, d * 0.14], 1, 1, 1, 12),
  );

  // Dark cozy interior recess behind cat condo entrance so doorway reads with real depth
  const darkRecess = transformGeo(
    createBeveledSlab({ w: condoW - 0.06, h: condoH - 0.04, d: condoD - 0.06, bevel: 0.005 }),
    [condoX, baseH + condoH / 2 - 0.005, condoZ - 0.01],
  );

  // 3 natural sisal-rope wrapped scratching posts (with subtle ribbed rope rings)
  const sisalParts: THREE.BufferGeometry[] = [];
  const posts: { x: number; z: number; y0: number; y1: number; r: number }[] = [
    { x: w * 0.24, z: d * 0.12, y0: baseH, y1: midPlatY, r: 0.044 },
    { x: condoX + 0.03, z: condoZ - 0.02, y0: condoTopY, y1: topPerchY, r: 0.046 },
    { x: w * 0.06, z: -d * 0.12, y0: baseH, y1: topPerchY, r: 0.042 },
  ];
  for (const p of posts) {
    const postH = Math.max(0.1, p.y1 - p.y0);
    const cyl = new THREE.CylinderGeometry(p.r, p.r, postH, 18, 8);
    const pos = cyl.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      const wave = 1 + Math.sin(py * 115) * 0.025;
      pos.setX(i, pos.getX(i) * wave);
      pos.setZ(i, pos.getZ(i) * wave);
    }
    cyl.computeVertexNormals();
    applyWorldUVs(cyl, 0.28);
    setVertexAO(cyl, (_x, y) => 0.88 + 0.1 * ((y + postH / 2) / postH));
    sisalParts.push(transformGeo(cyl, [p.x, (p.y0 + p.y1) / 2, p.z]));
  }

  return {
    layers: [
      { slot: 'plush', geometry: mergeAndDispose(plushParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'sisal', geometry: mergeAndDispose(sisalParts), role: { kind: 'fixedFabric', color: '#c4a678', preset: 'linen' } },
      { slot: 'interior', geometry: darkRecess, role: { kind: 'plinth', color: '#24211f' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.46 }],
  };
}

function buildTreadmill(w: number, d: number, h: number): FurnitureMeshBundle {
  const deckH = 0.095;
  const hoodD = 0.34;
  const beltW = w * 0.68;
  const beltD = d - hoodD - 0.06;
  const beltZ = hoodD / 2 - 0.01;
  const hoodZ = -d / 2 + hoodD / 2;
  const colX = w / 2 - 0.045;
  const colBotZ = -d / 2 + 0.14;
  const colTopZ = -d / 2 + 0.34;
  const consoleY = h - 0.08;

  // Main matte-charcoal structural chassis, sculpted front motor hood, angled upright columns, handrails & console housing
  const bodyParts: THREE.BufferGeometry[] = [
    // Low-profile running deck undercarriage
    transformGeo(createBeveledSlab({ w: w - 0.04, h: deckH, d: d - 0.04, bevel: 0.016, aoBottom: 0.25 }), [0, deckH / 2 + 0.012, 0]),
    // Sculpted aerodynamic front motor hood
    transformGeo(createBeveledSlab({ w: w - 0.02, h: 0.145, d: hoodD, bevel: 0.032, tone: 1.04 }), [0, 0.095, hoodZ]),
    // Rear belt roller end-caps
    transformGeo(createBeveledSlab({ w: w - 0.02, h: 0.075, d: 0.08, bevel: 0.02 }), [0, deckH / 2 + 0.015, d / 2 - 0.045]),
    // Wide ergonomic control console deck tilted toward runner (+Z)
    transformGeo(createBeveledSlab({ w: w - 0.04, h: 0.075, d: 0.32, bevel: 0.024, tone: 1.05 }), [0, consoleY, colTopZ + 0.04], [0.46, 0, 0]),
    // Front tablet / phone holder lip along console top edge
    transformGeo(createBeveledSlab({ w: w * 0.48, h: 0.024, d: 0.032, bevel: 0.005 }), [0, consoleY + 0.072, colTopZ - 0.075], [0.46, 0, 0]),
  ];

  // 2 angled upright support columns + sweeping ergonomic side safety handrails
  for (const sx of [-1, 1]) {
    const x = sx * colX;
    bodyParts.push(
      createTubeBar([x, 0.11, colBotZ], [x, consoleY - 0.02, colTopZ], 0.026, 12),
      // Side safety handrail extending smoothly backward toward runner
      createTubeBar([x, consoleY - 0.14, colTopZ - 0.02], [x, consoleY - 0.24, colTopZ + 0.42], 0.02, 12),
      createKnobSphere(0.021, [x, consoleY - 0.24, colTopZ + 0.42], 1, 1, 1, 10),
    );
  }
  // Horizontal pulse-grip crossbar below console
  bodyParts.push(createTubeBar([-colX + 0.06, consoleY - 0.09, colTopZ + 0.17], [colX - 0.06, consoleY - 0.09, colTopZ + 0.17], 0.016, 10));

  // Matte-black rubberized running belt surface
  const beltGeo = transformGeo(
    createBeveledSlab({ w: beltW, h: 0.018, d: beltD, bevel: 0.004, aoBottom: 0.1 }),
    [0, deckH + 0.015, beltZ],
  );

  // Sleek brushed-silver aluminum side foot rails & console accent trim
  const silverParts: THREE.BufferGeometry[] = [];
  const railW = (w - beltW - 0.05) / 2;
  for (const sx of [-1, 1]) {
    silverParts.push(
      transformGeo(createBeveledSlab({ w: railW, h: 0.022, d: beltD + 0.02, bevel: 0.006 }), [sx * (beltW / 2 + railW / 2 + 0.004), deckH + 0.018, beltZ]),
      // Accent trim strip along upright column
      createTubeBar([sx * (colX + 0.022), 0.22, colBotZ + 0.02], [sx * (colX + 0.022), consoleY - 0.18, colTopZ - 0.02], 0.006, 8),
    );
  }

  // Glossy dark LED console screen + red safety key accent
  const screenGeo = transformGeo(
    createBeveledSlab({ w: w * 0.58, h: 0.014, d: 0.17, bevel: 0.004 }),
    [0, consoleY + 0.036, colTopZ + 0.03],
    [0.46, 0, 0],
  );
  const accentGeo = transformGeo(
    createBeveledSlab({ w: 0.046, h: 0.018, d: 0.032, bevel: 0.004 }),
    [0, consoleY - 0.022, colTopZ + 0.155],
    [0.46, 0, 0],
  );

  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'belt', geometry: beltGeo, role: { kind: 'plinth', color: '#1b1d20' } },
      { slot: 'rails', geometry: mergeAndDispose(silverParts), role: { kind: 'fixedMetal', color: '#bfc4ca', finish: 'brushed' } },
      { slot: 'screen', geometry: screenGeo, role: { kind: 'fixedPainted', color: '#141a22', roughness: 0.16 } },
      { slot: 'accent', geometry: accentGeo, role: { kind: 'fixedPainted', color: '#d44536', roughness: 0.35 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.2, opacity: 0.48 }],
  };
}

function buildSofaU(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const legH = 0.12;
  const baseH = 0.14;
  const seatH = 0.16;
  const seatTopY = legH + baseH + seatH;
  const armW = 0.18;
  const armH = Math.min(0.64, h * 0.76);
  const backD = 0.2;
  const mainD = Math.min(0.92, d * 0.6);
  const backZ = -d / 2 + backD / 2;
  const mainZ = -d / 2 + mainD / 2;
  const chaiseW = Math.min(0.92, (w - armW * 2) * 0.32);
  const centerW = w - armW * 2 - chaiseW * 2;

  const fabParts: THREE.BufferGeometry[] = [
    // Main rear horizontal base frame + full-width upholstered backrest shell
    transformGeo(createBeveledSlab({ w, h: baseH, d: mainD, bevel: 0.018, tile, tone: 0.94, aoBottom: 0.24 }), [0, legH + baseH / 2, mainZ]),
    transformGeo(
      createSculptedCushion({ w, h: h - legH - baseH * 0.5, d: backD, r: 0.042, topCrown: 0.014, tile, seg: [14, 6, 4] }),
      [0, legH + baseH * 0.5 + (h - legH - baseH * 0.5) / 2, backZ],
    ),
  ];

  // Left & right chaise extensions jutting forward to +d/2 + outer padded armrests
  const chaiseExtD = d - mainD;
  const chaiseExtZ = -d / 2 + mainD + chaiseExtD / 2;
  for (const sx of [-1, 1]) {
    const cx = sx * (w / 2 - armW - chaiseW / 2);
    const armX = sx * (w / 2 - armW / 2);
    // Chaise forward base extension
    fabParts.push(
      transformGeo(createBeveledSlab({ w: chaiseW + armW, h: baseH, d: chaiseExtD, bevel: 0.018, tile, tone: 0.94, aoBottom: 0.24 }), [sx * (w / 2 - (chaiseW + armW) / 2), legH + baseH / 2, chaiseExtZ]),
      // Outer padded armrest spanning rear bay and part of chaise
      transformGeo(
        createSculptedCushion({ w: armW, h: armH - legH, d: d * 0.74, r: 0.044, topCrown: 0.016, sideBulge: 0.01, tile, seg: [5, 6, 10] }),
        [armX, legH + (armH - legH) / 2, -d / 2 + d * 0.37],
      ),
      // Full-length plush chaise seat cushion
      transformGeo(
        createSculptedCushion({ w: chaiseW - 0.012, h: seatH, d: d - backD - 0.02, r: 0.048, topCrown: 0.022, sideBulge: 0.012, frontDrop: 0.016, wrinkleAmp: 0.0026, tile, seg: [8, 5, 12] }),
        [cx, seatTopY - seatH / 2, backD / 2],
      ),
      // Chaise back cushion
      transformGeo(
        createSculptedCushion({ w: chaiseW - 0.02, h: h - seatTopY + 0.06, d: 0.19, r: 0.056, topCrown: 0.018, sideBulge: 0.014, tile, seg: [8, 6, 5] }),
        [cx, seatTopY + (h - seatTopY) * 0.48, backZ + backD * 0.5 + 0.075],
        [-0.18, 0, 0],
      ),
    );
  }

  // 2 plush center seat cushions + 2 plush center back cushions
  const cw = centerW / 2;
  for (const sx of [-1, 1]) {
    const cx = sx * (cw / 2);
    fabParts.push(
      transformGeo(
        createSculptedCushion({ w: cw - 0.012, h: seatH, d: mainD - backD - 0.02, r: 0.048, topCrown: 0.022, sideBulge: 0.012, frontDrop: 0.016, wrinkleAmp: 0.0026, tile, seg: [8, 5, 8] }),
        [cx, seatTopY - seatH / 2, mainZ + backD / 2],
      ),
      transformGeo(
        createSculptedCushion({ w: cw - 0.02, h: h - seatTopY + 0.06, d: 0.19, r: 0.056, topCrown: 0.018, sideBulge: 0.014, tile, seg: [8, 6, 5] }),
        [cx, seatTopY + (h - seatTopY) * 0.48, backZ + backD * 0.5 + 0.075],
        [-0.18, 0, 0],
      ),
    );
  }

  // 3 inviting angled contrast throw pillows tucked into the corners & center
  const pillowParts: THREE.BufferGeometry[] = [
    transformGeo(createThrowPillow({ w: 0.42, h: 0.4, d: 0.13, tile, seed: 3 }), [-w / 2 + armW + 0.24, seatTopY + 0.21, backZ + 0.26], [-0.22, 0.45, 0.08]),
    transformGeo(createThrowPillow({ w: 0.42, h: 0.4, d: 0.13, tile, seed: 7 }), [w / 2 - armW - 0.24, seatTopY + 0.21, backZ + 0.26], [-0.22, -0.45, -0.08]),
    transformGeo(createThrowPillow({ w: 0.38, h: 0.36, d: 0.12, tile, seed: 13 }), [0.14, seatTopY + 0.19, backZ + 0.24], [-0.24, -0.18, 0.04]),
  ];

  // Solid oak tapered legs distributed cleanly under main bay & both chaises
  const legParts: THREE.BufferGeometry[] = [];
  const legCoords: [number, number][] = [
    [-w / 2 + 0.1, -d / 2 + 0.1],
    [w / 2 - 0.1, -d / 2 + 0.1],
    [-w / 2 + 0.1, d / 2 - 0.1],
    [-w / 2 + armW + chaiseW - 0.1, d / 2 - 0.1],
    [w / 2 - 0.1, d / 2 - 0.1],
    [w / 2 - armW - chaiseW + 0.1, d / 2 - 0.1],
    [0, -d / 2 + 0.1],
    [0, -d / 2 + mainD - 0.1],
  ];
  for (const [lx, lz] of legCoords) {
    legParts.push(createTaperedLeg({ x: lx, z: lz, h: legH + 0.015, rTop: 0.022, rBottom: 0.014 }));
  }

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillowParts), role: { kind: 'mainAccent', preset: 'linen' } },
      { slot: 'legs', geometry: mergeAndDispose(legParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
    ],
    shadows: [
      { x: 0, z: mainZ, w: w + 0.2, d: mainD + 0.16, opacity: 0.46 },
      { x: -(w / 2 - (chaiseW + armW) / 2), z: chaiseExtZ, w: chaiseW + armW + 0.14, d: chaiseExtD + 0.16, opacity: 0.44 },
      { x: w / 2 - (chaiseW + armW) / 2, z: chaiseExtZ, w: chaiseW + armW + 0.14, d: chaiseExtD + 0.16, opacity: 0.44 },
    ],
  };
}

function buildPouffeRound(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('boucle');
  const oakTile = woodTileMeters('oak');
  const rx = w / 2;
  const rz = d / 2;
  const baseH = 0.04;
  const bodyH = h - baseH;

  // Recessed solid oak plinth ring
  const baseGeo = transformGeo(
    createBeveledDisc({ rx: rx * 0.84, rz: rz * 0.84, h: baseH, bevel: 0.006, seg: 32, tile: oakTile, aoBottom: 0.24 }),
    [0, baseH / 2, 0],
  );

  // Sculpted cylindrical/pillowed knit pouffe with gentle vertical channel pleats & dimpled button crown
  const pts: THREE.Vector2[] = [];
  const segH = 16;
  for (let i = 0; i <= segH; i++) {
    const t = i / segH;
    const y = baseH + t * bodyH;
    const profile = t < 0.15
      ? 0.88 + 0.12 * Math.sin((t / 0.15) * (Math.PI / 2))
      : t > 0.82
        ? Math.cos(((t - 0.82) / 0.18) * (Math.PI / 2))
        : 1.0 + 0.025 * Math.sin(((t - 0.15) / 0.67) * Math.PI);
    const r = Math.max(0.004, rx * Math.max(0, profile));
    pts.push(new THREE.Vector2(r, t > 0.96 ? y - 0.008 : y));
  }
  const body = new THREE.LatheGeometry(pts, 44);
  const pos = body.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i) * (rz / Math.max(0.01, rx));
    const ny = Math.max(0, Math.min(1, (y - baseH) / Math.max(0.05, bodyH)));
    const ang = Math.atan2(x, z);
    const pleat = 1 + Math.sin(ang * 14) * 0.018 * Math.sin(ny * Math.PI);
    pos.setXYZ(i, x * pleat, y, z * pleat);
  }
  body.computeVertexNormals();
  applyWorldUVs(body, tile);
  setVertexAO(body, (_x, y) => 0.82 + 0.2 * Math.min(1, Math.max(0, (y - baseH) / Math.max(0.05, bodyH))));

  // Stitched center button tuft on top
  const button = createKnobSphere(0.022, [0, h - 0.012, 0], 1, 0.45, 1, 12);

  return {
    layers: [
      { slot: 'body', geometry: body, role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'button', geometry: button, role: { kind: 'mainPiping', preset: 'boucle' } },
      { slot: 'base', geometry: baseGeo, role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.44 }],
  };
}

function buildCanopyBed(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const fabTile = fabricTileMeters('linen');
  const postW = 0.044;
  const px = w / 2 - postW / 2;
  const pz = d / 2 - postW / 2;
  const railY = 0.28;
  const railH = 0.16;

  // Sleek architectural 4-poster canopy frame (4 full-height corner posts + overhead canopy perimeter beams + bed side rails)
  const frameParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      frameParts.push(
        transformGeo(createBeveledSlab({ w: postW, h, d: postW, bevel: 0.006, aoBottom: 0.25 }), [sx * px, h / 2, sz * pz]),
      );
    }
  }
  // Overhead canopy beams at y = h - postW / 2
  const topY = h - postW / 2;
  frameParts.push(
    transformGeo(createBeveledSlab({ w: w - postW, h: postW, d: postW, bevel: 0.006 }), [0, topY, -pz]),
    transformGeo(createBeveledSlab({ w: w - postW, h: postW, d: postW, bevel: 0.006 }), [0, topY, pz]),
    transformGeo(createBeveledSlab({ w: postW, h: postW, d: d - postW, bevel: 0.006 }), [-px, topY, 0]),
    transformGeo(createBeveledSlab({ w: postW, h: postW, d: d - postW, bevel: 0.006 }), [px, topY, 0]),
    // Lower perimeter platform bed frame rails + inner slat deck
    transformGeo(createBeveledSlab({ w: w - postW, h: railH, d: 0.036, bevel: 0.006 }), [0, railY, -pz]),
    transformGeo(createBeveledSlab({ w: w - postW, h: railH, d: 0.036, bevel: 0.006 }), [0, railY, pz]),
    transformGeo(createBeveledSlab({ w: 0.036, h: railH, d: d - postW, bevel: 0.006 }), [-px, railY, 0]),
    transformGeo(createBeveledSlab({ w: 0.036, h: railH, d: d - postW, bevel: 0.006 }), [px, railY, 0]),
    transformGeo(createBeveledSlab({ w: w - 0.09, h: 0.024, d: d - 0.09, bevel: 0.004, aoBottom: 0.25 }), [0, railY + 0.02, 0]),
  );

  // Plush upholstered linen headboard cushion inset between rear posts
  const hbH = 0.62;
  const headboard = transformGeo(
    createSculptedCushion({ w: w - postW * 2 - 0.02, h: hbH, d: 0.09, r: 0.032, topCrown: 0.012, tile: fabTile, seg: [10, 6, 4] }),
    [0, railY + railH / 2 + hbH / 2 + 0.04, -pz + 0.06],
  );

  // Thick cream sculpted mattress + 2 plump sleeping pillows
  const mattH = 0.23;
  const mattY = railY + 0.032 + mattH / 2;
  const mattParts: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: w - 0.1, h: mattH, d: d - 0.14, r: 0.044, topCrown: 0.016, tile: fabTile, seg: [12, 5, 12] }),
      [0, mattY, 0.03],
    ),
    transformGeo(
      createSculptedCushion({ w: w * 0.36, h: 0.14, d: 0.44, r: 0.046, topCrown: 0.02, tile: fabTile, seg: [8, 4, 6] }),
      [-w * 0.22, mattY + mattH / 2 + 0.055, -d / 2 + 0.36],
      [0.24, 0, 0],
    ),
    transformGeo(
      createSculptedCushion({ w: w * 0.36, h: 0.14, d: 0.44, r: 0.046, topCrown: 0.02, tile: fabTile, seg: [8, 4, 6] }),
      [w * 0.22, mattY + mattH / 2 + 0.055, -d / 2 + 0.36],
      [0.24, 0, 0],
    ),
  ];

  // Folded sage/warm-linen duvet blanket across lower two-thirds of mattress
  const blanket = transformGeo(
    createSculptedCushion({ w: w - 0.06, h: 0.072, d: d * 0.56, r: 0.028, topCrown: 0.014, wrinkleAmp: 0.003, tile: fabTile, seg: [12, 4, 10] }),
    [0, mattY + mattH / 2 + 0.028, d * 0.16],
  );

  const isDark = !isPaintedChalk(color);
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: isDark ? { kind: 'mainMetal', finish: 'powder' } : { kind: 'mainWood', preset: woodPresetForHex(color, 'oak') } },
      { slot: 'headboard', geometry: headboard, role: { kind: 'fixedFabric', color: '#d5cbbd', preset: 'linen' } },
      { slot: 'mattress', geometry: mergeAndDispose(mattParts), role: { kind: 'fixedFabric', color: '#f7f5ef', preset: 'linen' } },
      { slot: 'blanket', geometry: blanket, role: { kind: 'fixedFabric', color: '#9aa89e', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.46 }],
  };
}

function buildVanityStool(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('boucle');
  const r = Math.min(w, d) / 2;
  const cushH = 0.105;
  const legTopY = h - cushH + 0.01;

  // Plush rounded bouclé vanity cushion + subtle lower piping loop
  const cushGeo = transformGeo(
    createBeveledDisc({ rx: r, rz: r, h: cushH, bevel: 0.036, seg: 36, tile, aoBottom: 0.2 }),
    [0, h - cushH / 2, 0],
  );
  const piping = new THREE.TorusGeometry(r * 0.96, 0.006, 10, 32);
  piping.rotateX(Math.PI / 2);
  applyWorldUVs(piping, tile);
  setVertexAO(piping, () => 0.94);
  const pipingGeo = transformGeo(piping, [0, h - cushH + 0.018, 0]);

  // 4 slender splayed brushed-brass legs + horizontal circular brass stretcher ring
  const brassParts: THREE.BufferGeometry[] = [];
  const topR = r * 0.66;
  const footR = r * 0.92;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    brassParts.push(createTubeBar([dx * footR, 0.005, dz * footR], [dx * topR, legTopY, dz * topR], 0.0095, 10));
  }
  const ringY = legTopY * 0.36;
  const ringR = footR + (ringY / legTopY) * (topR - footR);
  const ring = new THREE.TorusGeometry(ringR, 0.0065, 10, 32);
  ring.rotateX(Math.PI / 2);
  applyWorldUVs(ring, 0.5);
  setVertexAO(ring, () => 0.94);
  brassParts.push(transformGeo(ring, [0, ringY, 0]));

  return {
    layers: [
      { slot: 'fabric', geometry: cushGeo, role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'piping', geometry: pipingGeo, role: { kind: 'mainPiping', preset: 'boucle' } },
      { slot: 'brass', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#cfb06d', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.38 }],
  };
}

function buildCSideTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.024;
  const frameX = -w / 2 + 0.022;
  const footEndX = w / 2 - 0.022;
  const sideZ = d / 2 - 0.022;

  // Beveled solid oak tabletop
  const topGeo = transformGeo(
    createBeveledSlab({ w, h: topT, d, bevel: 0.006, tile }),
    [0, h - topT / 2, 0],
  );

  // Powder-coated black steel cantilevered C-frame (2 floor skids + 2 left uprights + 2 top arms + crossbars)
  const metalParts: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const z = sz * sideZ;
    metalParts.push(
      // Lower floor skid sliding under sofa
      createTubeBar([frameX, 0.014, z], [footEndX, 0.014, z], 0.011, 10),
      // Vertical side upright on -X
      createTubeBar([frameX, 0.014, z], [frameX, h - topT - 0.01, z], 0.011, 10),
      // Upper cantilever support arm under tabletop
      createTubeBar([frameX, h - topT - 0.01, z], [footEndX, h - topT - 0.01, z], 0.011, 10),
    );
  }
  // Cross-ties joining front & rear tubes for visual stability
  metalParts.push(
    createTubeBar([frameX, 0.014, -sideZ], [frameX, 0.014, sideZ], 0.011, 10),
    createTubeBar([footEndX, 0.014, -sideZ], [footEndX, 0.014, sideZ], 0.011, 10),
    createTubeBar([frameX, h * 0.5, -sideZ], [frameX, h * 0.5, sideZ], 0.009, 8),
    createTubeBar([frameX, h - topT - 0.01, -sideZ], [frameX, h - topT - 0.01, sideZ], 0.011, 10),
  );

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'top', geometry: topGeo, role: painted ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'frame', geometry: mergeAndDispose(metalParts), role: { kind: 'fixedMetal', color: '#26282c', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.38 }],
  };
}

function buildMahjongTable(w: number, d: number, h: number): FurnitureMeshBundle {
  const rimW = 0.092;
  const topH = 0.115;
  const topY = h - topH / 2;
  const innerW = w - rimW * 2;
  const innerD = d - rimW * 2;
  const pedH = h - topH - 0.04;

  // Square beveled outer frame surround (4 thick rails framing recessed playing pit) + central tapered pedestal + cross base
  const frameParts: THREE.BufferGeometry[] = [
    // Undercarriage box beneath felt mat
    transformGeo(createBeveledSlab({ w: w - 0.06, h: topH * 0.72, d: d - 0.06, bevel: 0.012, aoBottom: 0.24 }), [0, topY - topH * 0.16, 0]),
    // 4 raised perimeter table rails framing the felt surface
    transformGeo(createBeveledSlab({ w, h: topH * 0.42, d: rimW, bevel: 0.01, tone: 1.04 }), [0, h - topH * 0.21, -d / 2 + rimW / 2]),
    transformGeo(createBeveledSlab({ w, h: topH * 0.42, d: rimW, bevel: 0.01, tone: 1.04 }), [0, h - topH * 0.21, d / 2 - rimW / 2]),
    transformGeo(createBeveledSlab({ w: rimW, h: topH * 0.42, d: innerD, bevel: 0.01, tone: 1.04 }), [-w / 2 + rimW / 2, h - topH * 0.21, 0]),
    transformGeo(createBeveledSlab({ w: rimW, h: topH * 0.42, d: innerD, bevel: 0.01, tone: 1.04 }), [w / 2 - rimW / 2, h - topH * 0.21, 0]),
    // Central automatic elevator pedestal column
    transformGeo(createBeveledSlab({ w: 0.26, h: pedH, d: 0.26, bevel: 0.018, aoBottom: 0.22 }), [0, 0.04 + pedH / 2, 0]),
    // Heavy beveled cross-base plinth
    transformGeo(createBeveledSlab({ w: w * 0.64, h: 0.045, d: 0.14, bevel: 0.012, aoBottom: 0.26 }), [0, 0.022, 0]),
    transformGeo(createBeveledSlab({ w: 0.14, h: 0.045, d: d * 0.64, bevel: 0.012, aoBottom: 0.26 }), [0, 0.022, 0]),
  ];

  // Recessed emerald-green baize felt playing surface
  const feltGeo = transformGeo(
    createBeveledSlab({ w: innerW + 0.01, h: 0.018, d: innerD + 0.01, bevel: 0.003, tile: fabricTileMeters('linen') }),
    [0, h - 0.022, 0],
  );

  // Center brushed-silver automatic dice/lift control disc + 4 corner cup-holder rings
  const metalParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: 0.095, rz: 0.095, h: 0.01, bevel: 0.003, seg: 28 }), [0, h - 0.011, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const ring = new THREE.TorusGeometry(0.028, 0.0045, 8, 18);
      ring.rotateX(Math.PI / 2);
      applyWorldUVs(ring, 0.3);
      setVertexAO(ring, () => 0.94);
      metalParts.push(transformGeo(ring, [sx * (w / 2 - rimW * 0.48), h + 0.002, sz * (d / 2 - rimW * 0.48)]));
    }
  }

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainPainted', roughness: 0.34 } },
      { slot: 'felt', geometry: feltGeo, role: { kind: 'fixedFabric', color: '#2b6a4b', preset: 'linen' } },
      { slot: 'trim', geometry: mergeAndDispose(metalParts), role: { kind: 'fixedMetal', color: '#c8ccd2', finish: 'brushed' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.46 }],
  };
}

function buildHighChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const oakTile = woodTileMeters('oak');
  const seatY = Math.min(0.56, h * 0.66);
  const footY = seatY - 0.22;
  const seatW = w * 0.64;
  const seatD = d * 0.56;
  const backH = h - seatY;

  // 4 generously splayed solid oak legs + wooden footrest step + rear cross-bar
  const woodParts: THREE.BufferGeometry[] = [];
  const topX = seatW * 0.42;
  const topZ = seatD * 0.4;
  const botX = w * 0.47;
  const botZ = d * 0.47;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTubeBar([sx * botX, 0.005, sz * botZ], [sx * topX, seatY, sz * topZ], 0.015, 10));
    }
  }
  // Wooden footrest board spanning front splayed legs
  const footT = footY / seatY;
  const fz = botZ + footT * (topZ - botZ);
  const fx = botX + footT * (topX - botX);
  woodParts.push(
    transformGeo(createBeveledSlab({ w: fx * 2 + 0.02, h: 0.022, d: 0.11, bevel: 0.005, tile: oakTile }), [0, footY, fz - 0.01]),
    // Rear & side cross-stretchers for safety stability
    createTubeBar([-fx, footY, -fz], [fx, footY, -fz], 0.01, 8),
    createTubeBar([-fx, footY, -fz], [-fx, footY, fz], 0.01, 8),
    createTubeBar([fx, footY, -fz], [fx, footY, fz], 0.01, 8),
  );

  // Molded matte baby bucket seat shell + curved wrap-around armrests + removable front feeding tray
  const shellParts: THREE.BufferGeometry[] = [
    // Seat pan
    transformGeo(createBeveledSlab({ w: seatW, h: 0.036, d: seatD, bevel: 0.012 }), [0, seatY, -0.02]),
    // High contoured rounded backrest
    transformGeo(createCurvedBackPanel({ w: seatW + 0.02, h: backH, t: 0.032, curve: 0.045 }), [0, seatY + backH / 2, -seatD / 2 - 0.01]),
    // Wrap-around safety side cheeks
    transformGeo(createBeveledSlab({ w: 0.028, h: backH * 0.52, d: seatD * 0.86, bevel: 0.01 }), [-seatW / 2, seatY + backH * 0.26, -0.02]),
    transformGeo(createBeveledSlab({ w: 0.028, h: backH * 0.52, d: seatD * 0.86, bevel: 0.01 }), [seatW / 2, seatY + backH * 0.26, -0.02]),
    // Front T-crotch safety pommel post under tray
    createTubeBar([0, seatY + 0.01, seatD * 0.36], [0, seatY + backH * 0.5, seatD * 0.46], 0.014, 10),
    // Removable front feeding tray with subtly raised spill rim
    transformGeo(createBeveledSlab({ w: seatW + 0.1, h: 0.026, d: 0.22, bevel: 0.009, tone: 1.04 }), [0, seatY + backH * 0.52, seatD * 0.52]),
  ];

  // Soft pastel seat cushion pad
  const padGeo = transformGeo(
    createSculptedCushion({ w: seatW - 0.05, h: 0.034, d: seatD - 0.05, r: 0.014, topCrown: 0.006, tile: fabricTileMeters('linen'), seg: [6, 3, 6] }),
    [0, seatY + 0.032, -0.02],
  );

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c8a172', preset: 'oak' } },
      { slot: 'shell', geometry: mergeAndDispose(shellParts), role: { kind: 'mainPainted', roughness: 0.34 } },
      { slot: 'pad', geometry: padGeo, role: { kind: 'fixedFabric', color: '#d5c7b4', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.4 }],
  };
}

function buildGarmentRack(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const oakTile = woodTileMeters('oak');
  const fabTile = fabricTileMeters('linen');
  const sideX = w / 2 - 0.06;
  const footZ = d / 2 - 0.022;
  const railY = h - 0.04;
  const shelfY = 0.16;

  // Powder-coated A-frame tubular steel uprights + top clothes hanging rail with end stoppers
  const frameParts: THREE.BufferGeometry[] = [
    // Full-width top hanging bar extending slightly past uprights
    createTubeBar([-w / 2 + 0.01, railY, 0], [w / 2 - 0.01, railY, 0], 0.014, 12),
    createKnobSphere(0.018, [-w / 2 + 0.01, railY, 0], 1, 1, 1, 10),
    createKnobSphere(0.018, [w / 2 - 0.01, railY, 0], 1, 1, 1, 10),
  ];
  for (const sx of [-1, 1]) {
    const x = sx * sideX;
    frameParts.push(
      // Front & rear A-frame legs meeting cleanly at top rail
      createTubeBar([x, 0.005, footZ], [x, railY, 0], 0.013, 10),
      createTubeBar([x, 0.005, -footZ], [x, railY, 0], 0.013, 10),
      // Lower horizontal side tie bar supporting shoe shelf
      createTubeBar([x, shelfY, -footZ * 0.88], [x, shelfY, footZ * 0.88], 0.011, 8),
    );
  }

  // Lower warm solid-oak shoe shelf + wooden clothes hangers
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: sideX * 2 - 0.02, h: 0.024, d: d * 0.72, bevel: 0.005, tile: oakTile, aoBottom: 0.22 }), [0, shelfY + 0.016, 0]),
  ];
  // 4 stylized hanging garments (coats/shirts in soft neutral palette) suspended on wooden hangers
  const clothA: THREE.BufferGeometry[] = [];
  const clothB: THREE.BufferGeometry[] = [];
  const xs = [-w * 0.24, -w * 0.08, w * 0.08, w * 0.24];
  const lens = [0.68, 0.82, 0.62, 0.76];
  for (let i = 0; i < xs.length; i++) {
    const gx = xs[i];
    const glen = lens[i];
    // Hanger hook & triangular shoulders
    woodParts.push(
      createTubeBar([gx, railY, 0], [gx, railY - 0.06, 0], 0.004, 6),
      createTubeBar([gx, railY - 0.06, 0], [gx, railY - 0.13, -0.17], 0.006, 6),
      createTubeBar([gx, railY - 0.06, 0], [gx, railY - 0.13, 0.17], 0.006, 6),
    );
    const garment = transformGeo(
      createSculptedCushion({ w: 0.058, h: glen, d: 0.36, r: 0.022, topCrown: 0.008, sideBulge: 0.008, tile: fabTile, seed: i * 11, seg: [3, 6, 6] }),
      [gx, railY - 0.11 - glen / 2, 0],
    );
    if (i % 2 === 0) clothA.push(garment);
    else clothB.push(garment);
  }

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
      { slot: 'garmentsA', geometry: mergeAndDispose(clothA), role: { kind: 'fixedFabric', color: '#dfd6c7', preset: 'linen' } },
      { slot: 'garmentsB', geometry: mergeAndDispose(clothB), role: { kind: 'fixedFabric', color: '#8d9b94', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.4 }],
  };
}

function buildToyStorage(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const board = 0.022;
  const cols = 3;
  const rows = 3;
  const binW = (w - board * 2 - 0.06) / cols;
  const binH = 0.16;
  const binD = d - 0.05;

  // Solid ash wood side frames (angled slightly wider at bottom for child safety) + top & bottom tie boards
  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: board, h, d, bevel: 0.006, tile, aoBottom: 0.24 }), [-w / 2 + board / 2, h / 2, 0]),
    transformGeo(createBeveledSlab({ w: board, h, d, bevel: 0.006, tile, aoBottom: 0.24 }), [w / 2 - board / 2, h / 2, 0]),
    // Top decorative shelf cap + lower rear tie stretcher
    transformGeo(createBeveledSlab({ w, h: board, d: d * 0.78, bevel: 0.005, tile }), [0, h - board / 2, -d * 0.09]),
    transformGeo(createBeveledSlab({ w: w - board * 2, h: 0.055, d: 0.02, bevel: 0.003, tile }), [0, 0.08, -d / 2 + 0.03]),
  ];

  // Horizontal steel bin support rails + 3×3 tilted colorful Scandinavian pastel toy bins
  const railParts: THREE.BufferGeometry[] = [];
  const binsA: THREE.BufferGeometry[] = [];
  const binsB: THREE.BufferGeometry[] = [];
  const binsC: THREE.BufferGeometry[] = [];
  for (let r = 0; r < rows; r++) {
    const ry = 0.16 + r * ((h - 0.34) / (rows - 1));
    railParts.push(
      createTubeBar([-w / 2 + board, ry - 0.04, -d * 0.24], [w / 2 - board, ry - 0.04, -d * 0.24], 0.008, 8),
      createTubeBar([-w / 2 + board, ry - 0.075, d * 0.24], [w / 2 - board, ry - 0.075, d * 0.24], 0.008, 8),
    );
    for (let c = 0; c < cols; c++) {
      const cx = -w / 2 + board + 0.02 + binW * (c + 0.5) + c * 0.01;
      const bin = transformGeo(
        createBeveledSlab({ w: binW - 0.012, h: binH, d: binD, bevel: 0.014, aoBottom: 0.16 }),
        [cx, ry + 0.01, 0.02],
        [0.2, 0, 0],
      );
      const bucket = (r + c) % 3;
      if (bucket === 0) binsA.push(bin);
      else if (bucket === 1) binsB.push(bin);
      else binsC.push(bin);
    }
  }

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'rails', geometry: mergeAndDispose(railParts), role: { kind: 'fixedMetal', color: '#cfd3d8', finish: 'brushed' } },
      { slot: 'binsCream', geometry: mergeAndDispose(binsA), role: { kind: 'fixedPainted', color: '#f3efe6', roughness: 0.42 } },
      { slot: 'binsSage', geometry: mergeAndDispose(binsB), role: { kind: 'fixedPainted', color: '#9eb2a4', roughness: 0.42 } },
      { slot: 'binsTerra', geometry: mergeAndDispose(binsC), role: { kind: 'fixedPainted', color: '#d49a79', roughness: 0.42 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.42 }],
  };
}

function buildRoomDivider(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const fabTile = fabricTileMeters('linen');
  const panels = 4;
  const foldZ = Math.min(0.24, d * 0.78);
  const segX = w / panels;
  const panelW = Math.hypot(segX, foldZ) - 0.008;
  const frameT = 0.028;
  const railW = 0.036;

  const woodParts: THREE.BufferGeometry[] = [];
  const screenParts: THREE.BufferGeometry[] = [];
  const brassParts: THREE.BufferGeometry[] = [];

  for (let i = 0; i < panels; i++) {
    const x0 = -w / 2 + i * segX;
    const x1 = x0 + segX;
    const z0 = i % 2 === 0 ? -foldZ / 2 : foldZ / 2;
    const z1 = i % 2 === 0 ? foldZ / 2 : -foldZ / 2;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const ang = -Math.atan2(z1 - z0, x1 - x0);

    // Panel perimeter solid oak frame (left/right stiles, top/bottom/mid rails)
    const pParts: THREE.BufferGeometry[] = [
      transformGeo(createBeveledSlab({ w: railW, h: h - 0.04, d: frameT, bevel: 0.004, tile, aoBottom: 0.24 }), [-panelW / 2 + railW / 2, h / 2 + 0.02, 0]),
      transformGeo(createBeveledSlab({ w: railW, h: h - 0.04, d: frameT, bevel: 0.004, tile, aoBottom: 0.24 }), [panelW / 2 - railW / 2, h / 2 + 0.02, 0]),
      transformGeo(createBeveledSlab({ w: panelW, h: railW, d: frameT, bevel: 0.004, tile }), [0, h - railW / 2, 0]),
      transformGeo(createBeveledSlab({ w: panelW, h: 0.075, d: frameT, bevel: 0.004, tile, aoBottom: 0.25 }), [0, 0.078, 0]),
      transformGeo(createBeveledSlab({ w: panelW - railW * 2, h: 0.028, d: frameT, bevel: 0.003, tile }), [0, h * 0.26, 0]),
    ];
    // Vertical decorative oak louver slats spanning upper 70%
    const slats = 5;
    const innerW = panelW - railW * 2;
    for (let s = 1; s < slats; s++) {
      const sx = -innerW / 2 + (s / slats) * innerW;
      pParts.push(
        transformGeo(createBeveledSlab({ w: 0.014, h: h * 0.72, d: 0.018, bevel: 0.003, tile }), [sx, h * 0.62, 0]),
      );
    }
    for (const part of pParts) {
      woodParts.push(transformGeo(part, [cx, 0, cz], [0, ang, 0]));
    }
    // Warm translucent shoji / woven linen backing sheet inset inside each panel
    screenParts.push(
      transformGeo(
        createBeveledSlab({ w: innerW + 0.006, h: h - 0.14, d: 0.006, bevel: 0.001, tile: fabTile }),
        [cx, h / 2 + 0.02, cz],
        [0, ang, 0],
      ),
    );
    // Tiny brass barrel hinges uniting adjacent panels
    if (i > 0) {
      for (const hy of [h * 0.22, h * 0.78]) {
        brassParts.push(createTubeBar([x0, hy - 0.025, z0], [x0, hy + 0.025, z0], 0.006, 8));
      }
    }
  }

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'screen', geometry: mergeAndDispose(screenParts), role: { kind: 'fixedFabric', color: '#f3ede0', preset: 'linen' } },
      { slot: 'hinges', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: foldZ + 0.24, opacity: 0.4 }],
  };
}

function buildFireplaceMantel(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const hearthH = 0.065;
  const shelfT = 0.055;
  const openW = w * 0.54;
  const openH = h * 0.58;
  const pilasterW = (w - openW) / 2;
  const friezeH = h - hearthH - openH - shelfT;

  // Classic architectural fluted chalk-white mantel surround, overhanging top shelf, side pilasters & hearth slab
  const mantelParts: THREE.BufferGeometry[] = [
    // Wide raised hearth base slab
    transformGeo(createBeveledSlab({ w: w + 0.06, h: hearthH, d: d + 0.06, bevel: 0.008, aoBottom: 0.26 }), [0, hearthH / 2, 0.02]),
    // Overhanging beveled top mantel shelf + decorative crown molding beneath it
    transformGeo(createBeveledSlab({ w: w + 0.08, h: shelfT, d: d + 0.06, bevel: 0.01, tone: 1.04 }), [0, h - shelfT / 2, 0.02]),
    transformGeo(createBeveledSlab({ w: w + 0.02, h: 0.036, d: d + 0.015, bevel: 0.006, tone: 0.98 }), [0, h - shelfT - 0.018, 0.005]),
    // Upper center frieze header above firebox
    transformGeo(createBeveledSlab({ w: openW + 0.02, h: friezeH, d, bevel: 0.006 }), [0, hearthH + openH + friezeH / 2, 0]),
    // Left & right pilaster columns framing firebox
    transformGeo(createBeveledSlab({ w: pilasterW, h: openH + friezeH, d, bevel: 0.006 }), [-w / 2 + pilasterW / 2, hearthH + (openH + friezeH) / 2, 0]),
    transformGeo(createBeveledSlab({ w: pilasterW, h: openH + friezeH, d, bevel: 0.006 }), [w / 2 - pilasterW / 2, hearthH + (openH + friezeH) / 2, 0]),
  ];
  // Vertical decorative fluted relief strips on left & right pilasters
  for (const sx of [-1, 1]) {
    const px = sx * (w / 2 - pilasterW / 2);
    for (const fx of [-0.048, 0, 0.048]) {
      mantelParts.push(
        transformGeo(createBeveledSlab({ w: 0.018, h: openH * 0.86, d: 0.012, bevel: 0.003, tone: 1.03 }), [px + fx, hearthH + openH * 0.52, d / 2 + 0.004]),
      );
    }
  }

  // Deep dark matte cast-iron recessed firebox surround + back wall + grate bars
  const boxParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: openW, h: openH, d: 0.024, bevel: 0.003 }), [0, hearthH + openH / 2, -d / 2 + 0.03]),
    transformGeo(createBeveledSlab({ w: 0.026, h: openH, d: d - 0.04, bevel: 0.003 }), [-openW / 2 + 0.013, hearthH + openH / 2, 0]),
    transformGeo(createBeveledSlab({ w: 0.026, h: openH, d: d - 0.04, bevel: 0.003 }), [openW / 2 - 0.013, hearthH + openH / 2, 0]),
    transformGeo(createBeveledSlab({ w: openW, h: 0.024, d: d - 0.04, bevel: 0.003 }), [0, hearthH + openH - 0.012, 0]),
    // Cast-iron log grate cradle
    createTubeBar([-openW * 0.34, hearthH + 0.04, 0.02], [openW * 0.34, hearthH + 0.04, 0.02], 0.008, 8),
    createTubeBar([-openW * 0.34, hearthH + 0.04, -0.06], [openW * 0.34, hearthH + 0.04, -0.06], 0.008, 8),
  ];

  // Stacked split oak firewood logs resting inside hearth
  const logParts: THREE.BufferGeometry[] = [
    createTubeBar([-openW * 0.3, hearthH + 0.085, -0.02], [openW * 0.28, hearthH + 0.09, -0.01], 0.034, 12),
    createTubeBar([-openW * 0.22, hearthH + 0.09, 0.035], [openW * 0.24, hearthH + 0.11, -0.04], 0.03, 12),
    createTubeBar([-openW * 0.14, hearthH + 0.14, -0.025], [openW * 0.18, hearthH + 0.155, 0.02], 0.028, 12),
  ];

  // Warm glowing amber ember & flame silhouette inside firebox
  const emberParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: openW * 0.32, rz: d * 0.24, h: 0.035, bevel: 0.012, seg: 20 }), [0, hearthH + 0.03, -0.01]),
    createKnobSphere(0.055, [0, hearthH + 0.18, -0.02], 0.72, 1.55, 0.55, 12),
    createKnobSphere(0.042, [-0.07, hearthH + 0.15, -0.01], 0.7, 1.4, 0.55, 10),
    createKnobSphere(0.042, [0.065, hearthH + 0.16, -0.02], 0.7, 1.45, 0.55, 10),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'mantel', geometry: mergeAndDispose(mantelParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset: woodPresetForHex(color, 'oak') } },
      { slot: 'firebox', geometry: mergeAndDispose(boxParts), role: { kind: 'plinth', color: '#202226' } },
      { slot: 'logs', geometry: mergeAndDispose(logParts), role: { kind: 'fixedWood', color: '#6b4930', preset: 'walnut' } },
      { slot: 'embers', geometry: mergeAndDispose(emberParts), role: { kind: 'fixedPainted', color: '#e57b28', roughness: 0.28 } },
    ],
    shadows: [{ x: 0, z: 0.02, w: w + 0.18, d: d + 0.18, opacity: 0.48 }],
  };
}

function buildExerciseBike(w: number, d: number, h: number): FurnitureMeshBundle {
  const stabY = 0.035;
  const frontZ = -d / 2 + 0.14;
  const rearZ = d / 2 - 0.12;
  const flyR = 0.22;
  const flyY = 0.36;
  const flyZ = frontZ + 0.14;
  const crankY = 0.32;
  const crankZ = 0.08;
  const seatY = h * 0.78;
  const seatZ = rearZ - 0.12;
  const barY = h - 0.08;
  const barZ = frontZ + 0.16;

  // Matte-black welded steel spin bike frame, stabilizer bars, seatpost, handlebar stem & multi-grip bars
  const frameParts: THREE.BufferGeometry[] = [
    // Front & rear horizontal floor stabilizer bars with rubber end feet
    createTubeBar([-w / 2 + 0.02, stabY, frontZ], [w / 2 - 0.02, stabY, frontZ], 0.022, 12),
    createTubeBar([-w / 2 + 0.02, stabY, rearZ], [w / 2 - 0.02, stabY, rearZ], 0.022, 12),
    createKnobSphere(0.026, [-w / 2 + 0.02, stabY - 0.005, frontZ], 1, 0.85, 1, 10),
    createKnobSphere(0.026, [w / 2 - 0.02, stabY - 0.005, frontZ], 1, 0.85, 1, 10),
    createKnobSphere(0.026, [-w / 2 + 0.02, stabY - 0.005, rearZ], 1, 0.85, 1, 10),
    createKnobSphere(0.026, [w / 2 - 0.02, stabY - 0.005, rearZ], 1, 0.85, 1, 10),
    // Central spine & triangular frame struts
    createTubeBar([0, stabY + 0.01, frontZ], [0, stabY + 0.01, rearZ], 0.024, 12),
    createTubeBar([0, stabY + 0.02, frontZ + 0.04], [0, 0.64, frontZ + 0.18], 0.026, 12),
    createTubeBar([0, stabY + 0.02, rearZ - 0.04], [0, 0.64, frontZ + 0.18], 0.026, 12),
    createTubeBar([0, crankY, crankZ], [0, 0.62, rearZ - 0.18], 0.024, 12),
    // Flywheel fork arms (±X) & belt guard cover
    createTubeBar([-0.042, flyY, flyZ], [-0.032, 0.58, flyZ + 0.06], 0.016, 10),
    createTubeBar([0.042, flyY, flyZ], [0.032, 0.58, flyZ + 0.06], 0.016, 10),
    transformGeo(createBeveledSlab({ w: 0.065, h: 0.13, d: 0.42, bevel: 0.014 }), [0, 0.34, (flyZ + crankZ) / 2], [0.08, 0, 0]),
    // Handlebar curved multi-grip racing horns
    createTubeBar([-0.19, barY, barZ + 0.04], [0.19, barY, barZ + 0.04], 0.015, 10),
    createTubeBar([-0.19, barY, barZ + 0.04], [-0.15, barY + 0.06, barZ - 0.1], 0.015, 10),
    createTubeBar([0.19, barY, barZ + 0.04], [0.15, barY + 0.06, barZ - 0.1], 0.015, 10),
    createTubeBar([-0.15, barY + 0.06, barZ - 0.1], [0.15, barY + 0.06, barZ - 0.1], 0.014, 10),
    // Compact tilted workout console screen mounted between handlebars
    transformGeo(createBeveledSlab({ w: 0.19, h: 0.024, d: 0.13, bevel: 0.006 }), [0, barY + 0.055, barZ - 0.04], [0.55, 0, 0]),
    // Ergonomic sculpted bike saddle
    transformGeo(createBeveledSlab({ w: 0.16, h: 0.05, d: 0.25, bevel: 0.02 }), [0, seatY + 0.025, seatZ]),
    // Crank arms + flat caged pedals
    createTubeBar([-0.085, crankY, crankZ], [-0.085, crankY - 0.13, crankZ + 0.04], 0.01, 8),
    createTubeBar([0.085, crankY, crankZ], [0.085, crankY + 0.13, crankZ - 0.04], 0.01, 8),
    transformGeo(createBeveledSlab({ w: 0.095, h: 0.022, d: 0.11, bevel: 0.005 }), [-0.135, crankY - 0.13, crankZ + 0.04]),
    transformGeo(createBeveledSlab({ w: 0.095, h: 0.022, d: 0.11, bevel: 0.005 }), [0.135, crankY + 0.13, crankZ - 0.04]),
  ];

  // Heavy brushed-chrome front flywheel + gleaming chrome seatpost & handlebar riser tubes
  const flyDisc = createBeveledDisc({ rx: flyR, rz: flyR, h: 0.044, bevel: 0.008, seg: 32 });
  flyDisc.rotateZ(Math.PI / 2);
  const chromeParts: THREE.BufferGeometry[] = [
    transformGeo(flyDisc, [0, flyY, flyZ]),
    // Adjustable chrome seatpost & handlebar riser
    createTubeBar([0, 0.56, rearZ - 0.18], [0, seatY, seatZ], 0.016, 12),
    createTubeBar([0, 0.62, frontZ + 0.18], [0, barY, barZ + 0.02], 0.016, 12),
  ];

  // Signature red resistance tension knob & flywheel accent rim
  const accentParts: THREE.BufferGeometry[] = [
    createKnobSphere(0.022, [0, 0.65, flyZ + 0.08], 1, 0.7, 1, 10),
    createTubeBar([0, 0.61, flyZ + 0.08], [0, 0.65, flyZ + 0.08], 0.008, 8),
  ];

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(frameParts), role: { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'chrome', geometry: mergeAndDispose(chromeParts), role: { kind: 'fixedMetal', color: '#cfd4da', finish: 'brushed' } },
      { slot: 'accent', geometry: mergeAndDispose(accentParts), role: { kind: 'fixedPainted', color: '#d44536', roughness: 0.34 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.44 }],
  };
}

/* ────────────────────── unified dispatcher ────────────────────── */

export type NonSofaFurnitureKind = Exclude<FurnitureKind, 'sofa' | 'cornerSofa' | 'armchair'>;

/* ────────────────────── everyday additions: tea table, egg chair, storage bed, banquette, shoe rack, drying rack ────────────────────── */

/** a copy of a shell geometry facing inward, so open shells (egg chair) read from inside too */
function insideOf(geo: THREE.BufferGeometry, scale: number): THREE.BufferGeometry {
  const g = geo.clone();
  g.scale(scale, scale, scale);
  const idx = g.getIndex();
  if (idx) {
    const a = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < a.length; i += 3) {
      const t = a[i + 1];
      a[i + 1] = a[i + 2];
      a[i + 2] = t;
    }
    idx.needsUpdate = true;
  }
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  n.needsUpdate = true;
  setVertexAO(g, (_x, y) => 0.8 + 0.1 * Math.max(-1, Math.min(1, y / 0.6)));
  return g;
}

/** Chinese tea table (茶桌): thick solid top with an inset tea tray, a small tea set, 3 drawers in the apron. */
function buildTeaTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const topT = 0.055;
  const legW = 0.065;
  const apronH = 0.12;
  const lx = w / 2 - legW / 2 - 0.03;
  const lz = d / 2 - legW / 2 - 0.03;

  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.012, tile, aoBottom: 0.2 }), [0, h - topT / 2, 0]),
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    wood.push(transformGeo(createBeveledSlab({ w: legW, h: h - topT, d: legW, bevel: 0.006, tile, aoBottom: 0.26 }), [sx * lx, (h - topT) / 2, sz * lz]));
  }
  const apronY = h - topT - apronH / 2;
  wood.push(
    transformGeo(createBeveledSlab({ w: 2 * lx, h: apronH, d: 0.022, bevel: 0.004, tile, tone: 0.9 }), [0, apronY, -lz]),
    transformGeo(createBeveledSlab({ w: 0.022, h: apronH, d: 2 * lz, bevel: 0.004, tile, tone: 0.9 }), [-lx, apronY, 0]),
    transformGeo(createBeveledSlab({ w: 0.022, h: apronH, d: 2 * lz, bevel: 0.004, tile, tone: 0.9 }), [lx, apronY, 0]),
    // low stretcher shelf for tea canisters
    transformGeo(createBeveledSlab({ w: 2 * lx, h: 0.024, d: 2 * lz - 0.02, bevel: 0.004, tile, tone: 0.92, aoBottom: 0.22 }), [0, 0.12, 0]),
  );
  // 3 drawer fronts across the front apron
  const brass: THREE.BufferGeometry[] = [];
  const dw = (2 * lx - legW) / 3 - 0.012;
  for (let i = -1; i <= 1; i++) {
    const x = i * (dw + 0.012);
    wood.push(transformGeo(createBeveledSlab({ w: dw, h: apronH - 0.02, d: 0.024, bevel: 0.004, tile, tone: 1.04 }), [x, apronY, lz]));
    brass.push(createKnobSphere(0.011, [x, apronY, lz + 0.018], 1, 1, 0.7));
  }

  // Inset tea tray at the right end (stone/ebony), drainage slats
  const trayW = Math.min(0.6, w * 0.38);
  const trayD = Math.min(0.42, d * 0.55);
  const trayX = w / 2 - trayW / 2 - 0.12;
  const trayY = h + 0.008;
  const tray: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: trayW, h: 0.02, d: trayD, bevel: 0.006, aoBottom: 0.3 }), [trayX, trayY, 0]),
  ];
  for (let i = 0; i < 7; i++) {
    const z = -trayD / 2 + 0.04 + (i * (trayD - 0.08)) / 6;
    tray.push(transformGeo(createBeveledSlab({ w: trayW - 0.06, h: 0.006, d: 0.012, bevel: 0.002, tone: 0.82 }), [trayX, trayY + 0.012, z]));
  }

  // Tea set: round teapot with spout & lid knob, 4 small cups, a fair cup
  const tea: THREE.BufferGeometry[] = [];
  const potY = trayY + 0.01 + 0.05;
  tea.push(
    createKnobSphere(0.06, [trayX - 0.06, potY, -0.02], 1, 0.82, 1, 18),
    createKnobSphere(0.014, [trayX - 0.06, potY + 0.055, -0.02], 1, 0.7, 1, 10),
    createTubeBar([trayX - 0.0, potY - 0.005, -0.02], [trayX + 0.05, potY + 0.03, -0.02], 0.008, 8, 0.96),
  );
  for (let i = 0; i < 4; i++) {
    const cup = new THREE.CylinderGeometry(0.026, 0.018, 0.036, 16);
    setVertexAO(cup, (_x, y) => 0.92 + y);
    tea.push(transformGeo(cup, [trayX + 0.1 - (i % 2) * 0.07, trayY + 0.03, 0.08 + Math.floor(i / 2) * 0.06]));
  }
  const fair = new THREE.CylinderGeometry(0.035, 0.03, 0.08, 18);
  setVertexAO(fair, (_x, y) => 0.92 + y * 0.5);
  tea.push(transformGeo(fair, [trayX - 0.12, trayY + 0.05, 0.09]));

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'tray', geometry: mergeAndDispose(tray), role: { kind: 'fixedPainted', color: '#2a2725', roughness: 0.3 } },
      { slot: 'teaSet', geometry: mergeAndDispose(tea), role: { kind: 'fixedCeramic', color: '#e9e4d8' } },
      { slot: 'knobs', geometry: mergeAndDispose(brass), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.48 }],
  };
}

/** Hanging egg chair (吊椅): woven shell open at the front, seat cushion, arched steel stand on a round base. */
function buildHangingChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const baseR = Math.min(w, d) * 0.4;
  const rc = Math.min(w * 0.42, 0.46);
  const ry = 1.28;
  const chairZ = 0.06;
  const bottom = 0.34;
  const cy = bottom + rc * ry;
  const topY = h - 0.04;

  // Shell: an egg with a wide front opening, plus its inner face
  const open = 0.95;
  const shell = new THREE.SphereGeometry(rc, 36, 26, Math.PI / 2 + open, Math.PI * 2 - 2 * open, 0.1 * Math.PI, 0.9 * Math.PI);
  shell.scale(1, ry, 1);
  applyWorldUVs(shell, 0.5);
  setVertexAO(shell, (_x, y) => 0.96 - 0.12 * Math.max(0, -y / (rc * ry)));
  const inner = insideOf(shell, 0.965);
  // bottom bowl closes the seat under the opening
  const bowl = new THREE.SphereGeometry(rc, 36, 10, 0, Math.PI * 2, 0.62 * Math.PI, 0.38 * Math.PI);
  bowl.scale(1, ry, 1);
  applyWorldUVs(bowl, 0.5);
  setVertexAO(bowl, () => 0.9);
  const shellParts = [shell, inner, bowl].map((g) => transformGeo(g, [0, cy, chairZ]));
  // woven rim ring around the opening edge reads as a thicker rattan band
  const rim = new THREE.TorusGeometry(rc * 0.98, 0.016, 8, 48);
  rim.scale(1, ry, 1);
  setVertexAO(rim, () => 0.9);
  shellParts.push(transformGeo(rim, [0, cy, chairZ], [0, Math.PI / 2, 0]));

  // Cushions: round seat pad + back pillow
  const seatY = cy - rc * ry * 0.55;
  const cushions = [
    transformGeo(createBeveledDisc({ rx: rc * 0.78, h: 0.1, bevel: 0.035, tile: fabricTileMeters('boucle'), aoBottom: 0.2 }), [0, seatY, chairZ + 0.02]),
    transformGeo(createThrowPillow({ w: rc * 1.0, h: rc * 0.85, d: 0.14, tile: fabricTileMeters('boucle'), seed: 7 }), [0, seatY + rc * 0.55, chairZ - rc * 0.55], [-0.3, 0, 0]),
  ];

  // Stand: round base, rear pole curving over the chair, hook and chain
  const stand: THREE.BufferGeometry[] = [transformGeo(createBeveledDisc({ rx: baseR, h: 0.035, bevel: 0.01 }), [0, 0.018, 0])];
  const poleZ = -Math.min(baseR * 0.85, d / 2 - 0.08);
  const p0 = new THREE.Vector3(0, 0.03, poleZ);
  const p1 = new THREE.Vector3(0, h * 0.62, poleZ - 0.04);
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, h * 0.62, poleZ - 0.04), new THREE.Vector3(0, h + 0.06, poleZ - 0.06), new THREE.Vector3(0, topY, chairZ));
  stand.push(createTubeBar([p0.x, p0.y, p0.z], [p1.x, p1.y, p1.z], 0.024, 14));
  const pts = curve.getPoints(10);
  for (let i = 0; i < pts.length - 1; i++) {
    stand.push(createTubeBar([pts[i].x, pts[i].y, pts[i].z], [pts[i + 1].x, pts[i + 1].y, pts[i + 1].z], 0.024, 14));
  }
  const chainTop = topY - 0.02;
  const shellTop = cy + rc * ry * Math.cos(0.1 * Math.PI);
  stand.push(createTubeBar([0, chainTop, chairZ], [0, shellTop, chairZ], 0.006, 6));
  for (let y = shellTop + 0.03; y < chainTop - 0.02; y += 0.05) {
    const link = new THREE.TorusGeometry(0.016, 0.004, 6, 12);
    setVertexAO(link, () => 0.9);
    stand.push(transformGeo(link, [0, y, chairZ], [0, (y * 37) % 2 > 1 ? Math.PI / 2 : 0, 0]));
  }

  return {
    layers: [
      { slot: 'shell', geometry: mergeAndDispose(shellParts), role: { kind: 'mainWood', preset: 'ash' } },
      { slot: 'cushions', geometry: mergeAndDispose(cushions), role: { kind: 'fixedFabric', color: '#f1ede4', preset: 'boucle' } },
      { slot: 'stand', geometry: mergeAndDispose(stand), role: { kind: 'fixedMetal', color: '#2e3033', finish: 'powder' } },
    ],
    shadows: [
      { x: 0, z: 0, w: baseR * 2 + 0.12, d: baseR * 2 + 0.12, opacity: 0.4 },
      { x: 0, z: chairZ, w: rc * 1.8, d: rc * 1.8, opacity: 0.22 },
    ],
  };
}

/** Upholstered storage bed (箱体储物床): solid base to the floor with 2 drawers each side, padded headboard, bedding. */
function buildStorageBed(w: number, d: number, h: number): FurnitureMeshBundle {
  const ftile = fabricTileMeters('linen');
  const plinthH = 0.04;
  const baseH = 0.36;
  const hbT = 0.09;
  const mattH = 0.2;
  const mw = w - 0.06;
  const ml = d - hbT - 0.04;
  const mz = -d / 2 + hbT + ml / 2 + 0.01;
  const mattTop = plinthH + baseH + mattH - 0.02;

  const body: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w, h: baseH, d: d - hbT, r: 0.03, topCrown: 0.002, bottomCrown: 0, sideBulge: 0.003, frontDrop: 0, seamPinch: 0.002, wrinkleAmp: 0.0008, seg: [10, 4, 12], tile: ftile, aoBottom: 0.22 }),
      [0, plinthH + baseH / 2, hbT / 2],
    ),
    // padded headboard with two horizontal channels
    transformGeo(
      createSculptedCushion({ w: w + 0.04, h: h - plinthH, d: hbT, r: 0.035, topCrown: 0.008, sideBulge: 0.006, frontDrop: 0, seamPinch: 0.004, wrinkleAmp: 0.0012, channels: [-0.6, -0.2, 0.2, 0.6], seg: [12, 10, 3], tile: ftile, aoBottom: 0.18 }),
      [0, plinthH + (h - plinthH) / 2, -d / 2 + hbT / 2],
    ),
  ];
  // drawers: 2 per long side, slightly proud, with a darker reveal
  const drawers: THREE.BufferGeometry[] = [];
  const handles: THREE.BufferGeometry[] = [];
  const dl = (d - hbT - 0.2) / 2 - 0.02;
  for (const sx of [-1, 1]) for (let i = 0; i < 2; i++) {
    const z = -d / 2 + hbT + 0.08 + dl / 2 + i * (dl + 0.04);
    const x = sx * (w / 2 + 0.006);
    drawers.push(transformGeo(createBeveledSlab({ w: 0.014, h: baseH - 0.1, d: dl, bevel: 0.004, tile: ftile }), [x, plinthH + baseH / 2, z]));
    handles.push(createTubeBar([x + sx * 0.014, plinthH + baseH * 0.68, z - 0.07], [x + sx * 0.014, plinthH + baseH * 0.68, z + 0.07], 0.005, 8));
  }
  const plinth = [transformGeo(createBeveledSlab({ w: w - 0.06, h: plinthH, d: d - hbT - 0.06, bevel: 0.004 }), [0, plinthH / 2, hbT / 2])];

  const mattress = [
    transformGeo(createSculptedCushion({ w: mw, h: mattH, d: ml, r: 0.045, topCrown: 0.012, sideBulge: 0.005, seamPinch: 0.003, wrinkleAmp: 0.0012, seg: [10, 4, 12], tile: ftile, aoBottom: 0.2 }), [0, mattTop - mattH / 2, mz]),
  ];
  const duvetL = ml * 0.7;
  const duvet = [
    transformGeo(
      createSculptedCushion({ w: mw + 0.06, h: mattH * 0.55, d: duvetL, r: 0.05, topCrown: 0.024, sideBulge: 0.014, frontDrop: 0.022, wrinkleAmp: 0.004, seg: [12, 4, 12], tile: ftile, seed: 5, aoBottom: 0.2 }),
      [0, mattTop - mattH * 0.12, mz + ml / 2 - duvetL / 2 + 0.02],
    ),
  ];
  const pillows: THREE.BufferGeometry[] = [];
  const n = w > 1.2 ? 2 : 1;
  const pw = Math.min(0.62, (mw - 0.1) / n - 0.04);
  for (let i = 0; i < n; i++) {
    const px = n === 1 ? 0 : (i === 0 ? -1 : 1) * (pw / 2 + 0.035);
    pillows.push(transformGeo(createThrowPillow({ w: pw, h: 0.4, d: 0.14, tile: ftile, seed: 60 + i * 9 }), [px, mattTop + 0.12, -d / 2 + hbT + 0.19], [-0.6, 0, 0]));
  }

  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(body), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'drawers', geometry: mergeAndDispose(drawers), role: { kind: 'mainFabric', preset: 'linen', shade: 0.93 } },
      { slot: 'handles', geometry: mergeAndDispose(handles), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'plinth', geometry: mergeAndDispose(plinth), role: { kind: 'plinth' } },
      { slot: 'mattress', geometry: mergeAndDispose(mattress), role: { kind: 'fixedFabric', color: '#f4f2ec', preset: 'linen' } },
      { slot: 'duvet', geometry: mergeAndDispose(duvet), role: { kind: 'fixedFabric', color: '#e3ddd2', preset: 'linen' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillows), role: { kind: 'fixedFabric', color: '#fbfaf7', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.24, d: d + 0.24, opacity: 0.55 }],
  };
}

/** Dining banquette (卡座): oak storage box with a lift-up seat line, upholstered seat and back cushions. */
function buildBanquette(w: number, d: number, h: number): FurnitureMeshBundle {
  const ftile = fabricTileMeters('melange');
  const wtile = woodTileMeters('oak');
  const plinthH = 0.06;
  const boxH = 0.36;
  const backT = 0.04;
  const seatT = 0.08;
  const seatD = d - backT - 0.02;

  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: boxH, d: d - backT, bevel: 0.008, tile: wtile, aoBottom: 0.24 }), [0, plinthH + boxH / 2, backT / 2]),
    transformGeo(createBeveledSlab({ w, h: h - 0.02, d: backT, bevel: 0.008, tile: wtile, aoBottom: 0.2 }), [0, (h - 0.02) / 2, -d / 2 + backT / 2]),
    // vertical slats on the front of the box
  ];
  const slats = Math.max(4, Math.round(w / 0.09));
  for (let i = 0; i < slats; i++) {
    const x = -w / 2 + 0.04 + (i * (w - 0.08)) / (slats - 1);
    wood.push(transformGeo(createBeveledSlab({ w: 0.024, h: boxH - 0.04, d: 0.012, bevel: 0.003, tile: wtile, tone: 1.05 }), [x, plinthH + boxH / 2, d / 2 + 0.004]));
  }
  const plinth = [transformGeo(createBeveledSlab({ w: w - 0.06, h: plinthH, d: d - backT - 0.06, bevel: 0.004 }), [0, plinthH / 2, backT / 2])];

  const seatY = plinthH + boxH + seatT / 2;
  const seats = Math.max(1, Math.round(w / 0.7));
  const sw = w / seats;
  const fabric: THREE.BufferGeometry[] = [
    transformGeo(
      createSculptedCushion({ w: w - 0.01, h: seatT, d: seatD, r: 0.03, topCrown: 0.008, frontDrop: 0.008, seg: [16, 4, 8], tile: ftile, aoBottom: 0.18 }),
      [0, seatY, -d / 2 + backT + seatD / 2 + 0.01],
    ),
  ];
  const backH = h - plinthH - boxH - seatT - 0.06;
  for (let i = 0; i < seats; i++) {
    const x = -w / 2 + sw / 2 + i * sw;
    fabric.push(
      transformGeo(
        createSculptedCushion({ w: sw - 0.02, h: backH, d: 0.1, r: 0.035, topCrown: 0.012, sideBulge: 0.008, lumbarBulge: 0.01, seg: [10, 8, 4], tile: ftile, seed: 3 + i, aoBottom: 0.16 }),
        [x, seatY + seatT / 2 + backH / 2 + 0.01, -d / 2 + backT + 0.055],
        [-0.12, 0, 0],
      ),
    );
  }

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: { kind: 'fixedWood', color: '#c9a378', preset: 'oak' } },
      { slot: 'cushions', geometry: mergeAndDispose(fabric), role: { kind: 'mainFabric', preset: 'melange' } },
      { slot: 'plinth', geometry: mergeAndDispose(plinth), role: { kind: 'plinth' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.5 }],
  };
}

/** Open shoe rack (鞋架): solid side frames, 4 tiers of round rails, a solid top, a few pairs of shoes. */
function buildShoeRack(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const sideT = 0.022;
  const topT = 0.022;
  const tiers = Math.max(2, Math.min(6, Math.round((h - topT) / 0.19)));
  const iw = w - 2 * sideT;

  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.005, tile, aoBottom: 0.18 }), [0, h - topT / 2, 0]),
  ];
  for (const sx of [-1, 1]) {
    wood.push(transformGeo(createBeveledSlab({ w: sideT, h: h - topT, d, bevel: 0.005, tile, aoBottom: 0.24 }), [sx * (w / 2 - sideT / 2), (h - topT) / 2, 0]));
  }
  const tierY = (i: number) => 0.05 + (i * (h - topT - 0.12)) / Math.max(1, tiers - 1);
  for (let i = 0; i < tiers; i++) {
    const y = tierY(i);
    // two rails per tier, the front one a little higher so heels hook on
    wood.push(
      createTubeBar([-iw / 2, y + 0.03, d / 2 - 0.04], [iw / 2, y + 0.03, d / 2 - 0.04], 0.011, 12),
      createTubeBar([-iw / 2, y, -d / 2 + 0.05], [iw / 2, y, -d / 2 + 0.05], 0.011, 12),
    );
  }
  applyWorldUVs(wood[wood.length - 1], tile);

  // shoes: rounded low blocks in pairs on the lower tiers
  const dark: THREE.BufferGeometry[] = [];
  const light: THREE.BufferGeometry[] = [];
  const pairW = 0.2;
  const pairs = Math.max(1, Math.floor(iw / (pairW + 0.04)));
  for (let t = 0; t < Math.min(tiers, 3); t++) {
    for (let p = 0; p < pairs; p++) {
      if ((t + p) % 3 === 2) continue;
      const target = (t + p) % 2 === 0 ? dark : light;
      const px = -iw / 2 + 0.03 + (pairW + 0.04) * p + pairW / 2;
      for (const s of [-1, 1]) {
        const shoe = createSculptedCushion({ w: 0.085, h: 0.075, d: Math.min(0.27, d - 0.04), r: 0.03, topCrown: 0.015, frontDrop: 0.03, topTaper: 0.2, seg: [6, 4, 8], tile: 0.3, seed: t * 7 + p, aoBottom: 0.26 });
        target.push(transformGeo(shoe, [px + s * 0.048, tierY(t) + 0.05, 0.005], [-0.12, 0, 0]));
      }
    }
  }

  const layers: FurnitureLayer[] = [
    { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
  ];
  if (dark.length) layers.push({ slot: 'shoesDark', geometry: mergeAndDispose(dark), role: { kind: 'fixedFabric', color: '#3a3b3e', preset: 'wool' } });
  if (light.length) layers.push({ slot: 'shoesLight', geometry: mergeAndDispose(light), role: { kind: 'fixedFabric', color: '#e9e6df', preset: 'linen' } });
  return { layers, shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.44 }] };
}

/** Wing clothes drying rack (落地晾衣架): flat central deck on X legs, two raised side wings, towels drying. */
function buildDryingRack(w: number, d: number, h: number): FurnitureMeshBundle {
  const r = 0.007;
  const deckY = h * 0.82;
  const cw = w * 0.52;
  const hz = d / 2 - 0.01;
  const steel: THREE.BufferGeometry[] = [];

  // deck frame and rails along the length
  steel.push(
    createTubeBar([-cw / 2, deckY, -hz], [cw / 2, deckY, -hz], r * 1.4),
    createTubeBar([-cw / 2, deckY, hz], [cw / 2, deckY, hz], r * 1.4),
    createTubeBar([-cw / 2, deckY, -hz], [-cw / 2, deckY, hz], r * 1.4),
    createTubeBar([cw / 2, deckY, -hz], [cw / 2, deckY, hz], r * 1.4),
  );
  const rails = Math.max(4, Math.round(d / 0.06));
  for (let i = 1; i < rails; i++) {
    const z = -hz + (i * 2 * hz) / rails;
    steel.push(createTubeBar([-cw / 2, deckY, z], [cw / 2, deckY, z], r, 8));
  }
  // X legs under each end of the deck, with a foot bar
  for (const sx of [-1, 1]) {
    const x = sx * (cw / 2 - 0.02);
    steel.push(
      createTubeBar([x, 0.01, -hz], [x, deckY, hz], r * 1.5),
      createTubeBar([x, 0.01, hz], [x, deckY, -hz], r * 1.5),
    );
  }
  steel.push(createTubeBar([-cw / 2 + 0.02, 0.012, -hz], [cw / 2 - 0.02, 0.012, -hz], r * 1.2), createTubeBar([-cw / 2 + 0.02, 0.012, hz], [cw / 2 - 0.02, 0.012, hz], r * 1.2));
  // wings rising outwards, rails across the depth
  const wingL = (w - cw) / 2;
  const rise = Math.min(h - deckY, wingL * 0.5);
  for (const sx of [-1, 1]) {
    const x0 = sx * (cw / 2);
    const x1 = sx * (w / 2);
    const y1 = deckY + rise;
    steel.push(createTubeBar([x0, deckY, -hz], [x1, y1, -hz], r * 1.3), createTubeBar([x0, deckY, hz], [x1, y1, hz], r * 1.3));
    const n = Math.max(3, Math.round(wingL / 0.07));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      steel.push(createTubeBar([x0 + (x1 - x0) * t, deckY + rise * t, -hz], [x0 + (x1 - x0) * t, deckY + rise * t, hz], r, 8));
    }
    // wing support strut down to the leg
    steel.push(createTubeBar([sx * (cw / 2 - 0.02), deckY * 0.6, 0], [x0 + (x1 - x0) * 0.6, deckY + rise * 0.6, 0], r));
  }
  // nylon foot caps
  const caps: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) caps.push(createKnobSphere(0.016, [sx * (cw / 2 - 0.02), 0.012, sz * hz], 1.2, 0.7, 1.2));

  // towels draped over deck rails (both sides hang down)
  const towelA: THREE.BufferGeometry[] = [];
  const towelB: THREE.BufferGeometry[] = [];
  const ttile = fabricTileMeters('boucle');
  const drape = (x: number, z: number, tw: number, drop: number, seed: number) =>
    transformGeo(
      createSculptedCushion({ w: tw, h: drop, d: 0.022, r: 0.01, topCrown: 0.004, sideBulge: 0.004, frontDrop: 0, wrinkleAmp: 0.004, seg: [8, 8, 2], tile: ttile, seed, aoBottom: 0.1 }),
      [x, deckY - drop / 2 + 0.008, z],
    );
  const step = (2 * hz) / rails;
  towelA.push(drape(-cw * 0.18, -hz + step * 1, cw * 0.4, Math.min(0.45, deckY * 0.5), 3));
  towelB.push(drape(cw * 0.2, -hz + step * 3, cw * 0.36, Math.min(0.38, deckY * 0.42), 9));
  if (rails > 5) towelA.push(drape(cw * 0.05, hz - step * 1, cw * 0.55, Math.min(0.3, deckY * 0.35), 17));

  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(steel), role: { kind: 'mainMetal', finish: 'brushed' } },
      { slot: 'caps', geometry: mergeAndDispose(caps), role: { kind: 'plinth', color: '#2b2c2e' } },
      { slot: 'towelA', geometry: mergeAndDispose(towelA), role: { kind: 'fixedFabric', color: '#e9e3d6', preset: 'boucle' } },
      { slot: 'towelB', geometry: mergeAndDispose(towelB), role: { kind: 'fixedFabric', color: '#9fb0b5', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.12, opacity: 0.3 }],
  };
}

/* ────────────────────── everyday additions 2: sofa bed, tatami, folding chair, step stool, plant stand, pet bed ────────────────────── */

/** Click-clack sofa bed (沙发床): tufted seat and back mattress on a low steel frame, two throw pillows. */
function buildSofaBed(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('melange');
  const legH = 0.17;
  const seatT = 0.15;
  const seatD = d * 0.78;
  const seatY = legH + 0.05 + seatT / 2;
  const backH = h - seatY - seatT / 2 + 0.06;
  const tuftsFor = (cols: number, rows: number): [number, number][] => {
    const t: [number, number][] = [];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) t.push([-0.8 + (1.6 * i) / (cols - 1), rows === 1 ? 0 : -0.6 + (1.2 * j) / (rows - 1)]);
    return t;
  };
  const cols = Math.max(3, Math.round(w / 0.3));
  const fabric = [
    transformGeo(
      createSculptedCushion({ w, h: seatT, d: seatD, r: 0.04, topCrown: 0.014, frontDrop: 0.012, seamPinch: 0.004, seg: [18, 4, 10], tile, aoBottom: 0.2 }),
      [0, seatY, d / 2 - seatD / 2],
    ),
    transformGeo(
      createSculptedCushion({ w, h: backH, d: seatT, r: 0.04, topCrown: 0.01, sideBulge: 0.006, frontDrop: 0, tufts: tuftsFor(cols, 2), seg: [18, 10, 4], tile, seed: 4, aoBottom: 0.16 }),
      [0, seatY + backH / 2 - 0.02, -d / 2 + seatT / 2 + 0.06],
      [-0.2, 0, 0],
    ),
  ];
  // steel frame: two side rails + cross bars, splayed tapered metal legs
  const steel: THREE.BufferGeometry[] = [];
  const fy = legH + 0.03;
  const fx = w / 2 - 0.04;
  for (const sx of [-1, 1]) {
    steel.push(createTubeBar([sx * fx, fy, -d / 2 + 0.08], [sx * fx, fy, d / 2 - 0.06], 0.014, 10));
    steel.push(createTubeBar([sx * (fx - 0.04), 0.004, -d / 2 + 0.12], [sx * fx, fy, -d / 2 + 0.16], 0.012, 10));
    steel.push(createTubeBar([sx * (fx - 0.04), 0.004, d / 2 - 0.1], [sx * fx, fy, d / 2 - 0.14], 0.012, 10));
  }
  steel.push(createTubeBar([-fx, fy, d / 2 - 0.06], [fx, fy, d / 2 - 0.06], 0.012, 10), createTubeBar([-fx, fy, -d / 2 + 0.1], [fx, fy, -d / 2 + 0.1], 0.012, 10));
  const pillows = [
    transformGeo(createThrowPillow({ w: 0.45, h: 0.45, d: 0.14, tile, seed: 21 }), [-w / 2 + 0.36, seatY + 0.27, -d / 2 + 0.3], [-0.28, 0.18, 0.05]),
    transformGeo(createThrowPillow({ w: 0.42, h: 0.42, d: 0.13, tile, seed: 33 }), [w / 2 - 0.34, seatY + 0.26, -d / 2 + 0.3], [-0.28, -0.2, -0.04]),
  ];
  return {
    layers: [
      { slot: 'mattress', geometry: mergeAndDispose(fabric), role: { kind: 'mainFabric', preset: 'melange' } },
      { slot: 'frame', geometry: mergeAndDispose(steel), role: { kind: 'fixedMetal', color: '#cfd2d5', finish: 'brushed' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillows), role: { kind: 'fixedFabric', color: '#e8e1d3', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.14, opacity: 0.46 }],
  };
}

/** Tatami platform (榻榻米地台): raised storage platform with drawers, straw mats with dark borders, a floor cushion. */
function buildTatami(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const plinth = 0.04;
  const matT = 0.03;
  const bodyH = h - matT - plinth;
  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: bodyH, d, bevel: 0.008, tile, aoBottom: 0.22 }), [0, plinth + bodyH / 2, 0]),
  ];
  // front drawers
  const n = Math.max(2, Math.round(w / 0.65));
  const dw = w / n - 0.016;
  const pulls: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (i + 0.5) * (w / n);
    wood.push(transformGeo(createBeveledSlab({ w: dw, h: bodyH - 0.05, d: 0.018, bevel: 0.004, tile, tone: 1.04 }), [x, plinth + bodyH / 2, d / 2 + 0.006]));
    pulls.push(transformGeo(createBeveledSlab({ w: 0.12, h: 0.014, d: 0.012, bevel: 0.003 }), [x, plinth + bodyH - 0.05, d / 2 + 0.02]));
  }
  const base = [transformGeo(createBeveledSlab({ w: w - 0.06, h: plinth, d: d - 0.06, bevel: 0.004 }), [0, plinth / 2, 0])];

  // mats: 90×180 cm rough grid, each with a dark cloth border (heri)
  const mats: THREE.BufferGeometry[] = [];
  const borders: THREE.BufferGeometry[] = [];
  const top = plinth + bodyH;
  const cols = Math.max(1, Math.round(w / 0.9));
  const rows = Math.max(1, Math.round(d / 1.8)) * (d > 1.2 ? 1 : 1);
  const mw = w / cols;
  const md = d / rows;
  const mtile = fabricTileMeters('linen');
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = -w / 2 + (i + 0.5) * mw;
    const z = -d / 2 + (j + 0.5) * md;
    mats.push(transformGeo(createBeveledSlab({ w: mw - 0.006, h: matT, d: md - 0.006, bevel: 0.006, tile: mtile }), [x, top + matT / 2, z]));
    for (const sx of [-1, 1]) borders.push(transformGeo(createBeveledSlab({ w: 0.03, h: matT + 0.002, d: md - 0.006, bevel: 0.003 }), [x + sx * (mw / 2 - 0.018), top + matT / 2, z]));
  }
  // a zabuton floor cushion
  const cushions = [transformGeo(createSculptedCushion({ w: 0.55, h: 0.08, d: 0.6, r: 0.03, topCrown: 0.02, seg: [8, 3, 8], tile: mtile, aoBottom: 0.2 }), [w * 0.18, top + matT + 0.04, d * 0.12], [0, 0.3, 0])];

  return {
    layers: [
      { slot: 'platform', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'mats', geometry: mergeAndDispose(mats), role: { kind: 'fixedFabric', color: '#cdbf8a', preset: 'linen' } },
      { slot: 'borders', geometry: mergeAndDispose(borders), role: { kind: 'fixedFabric', color: '#2f3a33', preset: 'linen' } },
      { slot: 'cushion', geometry: mergeAndDispose(cushions), role: { kind: 'fixedFabric', color: '#7c8f7f', preset: 'linen' } },
      { slot: 'pulls', geometry: mergeAndDispose(pulls), role: { kind: 'fixedMetal', color: '#2c2d2f', finish: 'powder' } },
      { slot: 'plinth', geometry: mergeAndDispose(base), role: { kind: 'plinth' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.5 }],
  };
}

/** Folding chair (折叠椅): steel tube frame with crossed legs, wooden slat seat and back. */
function buildFoldingChair(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const seatY = Math.min(0.46, h * 0.56);
  const fx = w / 2 - 0.02;
  const r = 0.011;
  const steel: THREE.BufferGeometry[] = [];
  const backZ = -d / 2 + 0.06;
  for (const sx of [-1, 1]) {
    const x = sx * fx;
    // rear upright runs from back foot up through the backrest
    steel.push(createTubeBar([x, 0.005, -d / 2 + 0.02], [x, h - 0.01, backZ - 0.03], r));
    // front leg rises to the back of the seat (crossing the upright)
    steel.push(createTubeBar([x, 0.005, d / 2 - 0.03], [x, seatY - 0.02, -d / 2 + 0.12], r));
    // seat side rail
    steel.push(createTubeBar([x, seatY - 0.02, -d / 2 + 0.1], [x, seatY - 0.02, d / 2 - 0.05], r * 0.9));
  }
  steel.push(
    createTubeBar([-fx, 0.06, d / 2 - 0.05], [fx, 0.06, d / 2 - 0.05], r * 0.85),
    createTubeBar([-fx, 0.06, -d / 2 + 0.03], [fx, 0.06, -d / 2 + 0.03], r * 0.85),
  );
  const caps: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const z of [-d / 2 + 0.02, d / 2 - 0.03]) caps.push(createKnobSphere(0.014, [sx * (fx - 0), 0.008, z], 1, 0.6, 1.2));

  const wood: THREE.BufferGeometry[] = [];
  const slats = 4;
  const sd = d - 0.16;
  for (let i = 0; i < slats; i++) {
    const z = -d / 2 + 0.1 + (i + 0.5) * (sd / slats);
    wood.push(transformGeo(createBeveledSlab({ w: w - 0.02, h: 0.018, d: sd / slats - 0.012, bevel: 0.004, tile }), [0, seatY, z]));
  }
  const bh = Math.min(0.2, (h - seatY) * 0.5);
  for (let i = 0; i < 2; i++) {
    const y = h - 0.06 - i * (bh / 2 + 0.02);
    const z = backZ - 0.03 + ((h - 0.01 - y) / (h - 0.01)) * 0.0;
    wood.push(transformGeo(createBeveledSlab({ w: w - 0.01, h: bh / 2 - 0.01, d: 0.018, bevel: 0.004, tile }), [0, y, z - 0.012 + i * 0.006], [-0.1, 0, 0]));
  }
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'frame', geometry: mergeAndDispose(steel), role: { kind: 'fixedMetal', color: '#3a3d41', finish: 'powder' } },
      { slot: 'caps', geometry: mergeAndDispose(caps), role: { kind: 'plinth', color: '#1f2022' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.1, opacity: 0.38 }],
  };
}

/** Two-step wooden step stool (梯凳): solid sides with a hand-hold slot, two treads, back brace. */
function buildStepStool(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const t = 0.022;
  const wood: THREE.BufferGeometry[] = [];
  // side profile: lower front block + taller back block (stepped silhouette)
  const lowH = h * 0.5;
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - t / 2);
    wood.push(
      transformGeo(createBeveledSlab({ w: t, h: lowH, d, bevel: 0.005, tile, aoBottom: 0.24 }), [x, lowH / 2, 0]),
      transformGeo(createBeveledSlab({ w: t, h: h - lowH, d: d / 2, bevel: 0.005, tile }), [x, lowH + (h - lowH) / 2, -d / 4]),
    );
  }
  // treads
  wood.push(
    transformGeo(createBeveledSlab({ w: w - 2 * t + 0.004, h: t, d: d / 2, bevel: 0.005, tile, tone: 1.04 }), [0, lowH - t / 2, d / 4]),
    transformGeo(createBeveledSlab({ w: w + 0.01, h: t, d: d / 2 + 0.01, bevel: 0.006, tile, tone: 1.04 }), [0, h - t / 2, -d / 4]),
    // risers / back panel
    transformGeo(createBeveledSlab({ w: w - 2 * t, h: h - lowH - t, d: t, bevel: 0.004, tile, tone: 0.95 }), [0, lowH + (h - lowH - t) / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * t, h: lowH * 0.45, d: t, bevel: 0.004, tile, tone: 0.93 }), [0, lowH * 0.3, -d / 2 + t / 2]),
  );
  // dark hand-hold slot cut into the top tread's side faces
  const slots: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) slots.push(transformGeo(createBeveledSlab({ w: 0.004, h: 0.03, d: Math.min(0.1, d * 0.25), bevel: 0.002 }), [sx * (w / 2 + 0.001), h - 0.07, -d / 4]));
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'slots', geometry: mergeAndDispose(slots), role: { kind: 'plinth', color: '#3b332b' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.1, opacity: 0.42 }],
  };
}

/** Leaves as a loose clump of flattened spheres, for potted plants on stands. */
function leafClump(cx: number, cy: number, cz: number, r: number, seed: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = seed * 1.7 + i * 2.39996;
    const rr = r * (0.45 + ((i * 37 + seed * 13) % 10) / 20);
    const y = cy + r * 0.2 + (i % 3) * r * 0.32;
    out.push(createKnobSphere(r * 0.42, [cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr], 1.2, 0.45, 0.8, 10));
  }
  return out;
}

/** 3-tier ladder plant stand (花架): splayed wooden frame, three shelves of different heights, potted plants. */
function buildPlantStand(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const wood: THREE.BufferGeometry[] = [];
  const legR = 0.016;
  // A-frame side legs: back legs vertical, front legs lean back to the top
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.03);
    wood.push(
      createTubeBar([x, 0, -d / 2 + 0.03], [x, h, -d / 2 + 0.05], legR, 10),
      createTubeBar([x, 0, d / 2 - 0.02], [x, h, -d / 2 + 0.09], legR, 10),
    );
  }
  // three stepped shelves (lowest deepest, front)
  const shelves = [0.22, 0.5, 0.78].map((f) => f * h);
  const pots: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  shelves.forEach((y, i) => {
    const frontZ = d / 2 - 0.02 - (y / h) * (d - 0.11);
    const sd = Math.max(0.12, frontZ + d / 2 - 0.03);
    const zc = frontZ - sd / 2;
    wood.push(transformGeo(createBeveledSlab({ w: w - 0.03, h: 0.02, d: sd, bevel: 0.004, tile, aoBottom: 0.2 }), [0, y, zc]));
    const count = i === 2 ? 1 : 2;
    for (let k = 0; k < count; k++) {
      const px = count === 1 ? 0 : (k === 0 ? -1 : 1) * w * 0.24;
      const pr = Math.min(0.075, sd * 0.42);
      const ph = pr * 1.4;
      const pot = new THREE.CylinderGeometry(pr, pr * 0.78, ph, 20);
      setVertexAO(pot, (_x, yy) => 0.9 + yy * 0.6);
      pots.push(transformGeo(pot, [px, y + 0.01 + ph / 2, zc]));
      leaves.push(...leafClump(px, y + ph, zc, pr * 1.5, i * 3 + k));
    }
  });
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'pots', geometry: mergeAndDispose(pots), role: { kind: 'fixedCeramic', color: '#e8e2d6' } },
      { slot: 'leaves', geometry: mergeAndDispose(leaves), role: { kind: 'fixedPainted', color: '#4f7a4a', roughness: 0.62 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.12, opacity: 0.38 }],
  };
}

/** Round pet bed (宠物窝): plush bolster ring around a soft inner cushion, a toy ball. */
function buildPetBed(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('boucle');
  const R = Math.min(w, d) / 2;
  const tube = Math.min(h / 2, R * 0.2);
  const ring = new THREE.TorusGeometry(R - tube, tube, 14, 48);
  ring.rotateX(Math.PI / 2);
  ring.scale(w / (2 * R), (h / 2) / tube * 1, d / (2 * R));
  applyWorldUVs(ring, tile);
  setVertexAO(ring, (_x, y) => 0.92 + 0.08 * Math.max(-1, Math.min(1, y / tube)));
  const outer = [transformGeo(ring, [0, h / 2, 0])];
  const base = transformGeo(createBeveledDisc({ rx: (R - tube) * (w / (2 * R)) + 0.01, rz: (R - tube) * (d / (2 * R)) + 0.01, h: 0.05, bevel: 0.02, tile, aoBottom: 0.2 }), [0, 0.025, 0]);
  const inner = [transformGeo(createBeveledDisc({ rx: (R - tube) * (w / (2 * R)), rz: (R - tube) * (d / (2 * R)), h: h * 0.5, bevel: h * 0.2, tile, aoBottom: 0.1 }), [0, 0.03 + h * 0.25, 0])];
  outer.push(base);
  const ball = [createKnobSphere(0.035, [R * 0.25, 0.03 + h * 0.5 + 0.03, R * 0.2], 1, 1, 1, 14)];
  return {
    layers: [
      { slot: 'bolster', geometry: mergeAndDispose(outer), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'cushion', geometry: mergeAndDispose(inner), role: { kind: 'fixedFabric', color: '#8f9c8c', preset: 'boucle' } },
      { slot: 'toy', geometry: mergeAndDispose(ball), role: { kind: 'fixedPainted', color: '#d9783f', roughness: 0.5 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.1, opacity: 0.42 }],
  };
}

/* ────────────────────── everyday additions 3: dog crate, litter cabinet, pet feeder, storage ottoman, corner shelf, play tent ────────────────────── */

/** Wooden dog crate end table (狗笼): solid top and base, slatted sides, barred front door, a cushion inside. */
function buildDogCrate(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.03;
  const baseT = 0.03;
  const post = 0.04;
  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w + 0.02, h: topT, d: d + 0.02, bevel: 0.008, tile, aoBottom: 0.2 }), [0, h - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: baseT, d, bevel: 0.005, tile, aoBottom: 0.25 }), [0, 0.02 + baseT / 2, 0]),
  ];
  const px = w / 2 - post / 2;
  const pz = d / 2 - post / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    wood.push(transformGeo(createBeveledSlab({ w: post, h: h - topT, d: post, bevel: 0.006, tile, aoBottom: 0.25 }), [sx * px, (h - topT) / 2, sz * pz]));
  }
  // slatted sides & back
  const slatW = 0.05;
  const iy0 = 0.02 + baseT;
  const ih = h - topT - iy0;
  const sideSlats = Math.max(3, Math.round((d - 2 * post) / (slatW + 0.03)));
  for (const sx of [-1, 1]) for (let i = 0; i < sideSlats; i++) {
    const z = -d / 2 + post + (i + 0.5) * ((d - 2 * post) / sideSlats);
    wood.push(transformGeo(createBeveledSlab({ w: 0.016, h: ih, d: slatW, bevel: 0.003, tile, tone: 0.97 }), [sx * px, iy0 + ih / 2, z]));
  }
  const backSlats = Math.max(4, Math.round((w - 2 * post) / (slatW + 0.03)));
  for (let i = 0; i < backSlats; i++) {
    const x = -w / 2 + post + (i + 0.5) * ((w - 2 * post) / backSlats);
    wood.push(transformGeo(createBeveledSlab({ w: slatW, h: ih, d: 0.016, bevel: 0.003, tile, tone: 0.95 }), [x, iy0 + ih / 2, -pz]));
  }
  // front: door frame with round steel bars, a latch
  const doorW = (w - 2 * post) * 0.62;
  const metal: THREE.BufferGeometry[] = [];
  const fz = d / 2 - 0.01;
  wood.push(
    transformGeo(createBeveledSlab({ w: doorW, h: 0.045, d: 0.02, bevel: 0.004, tile, tone: 1.04 }), [0, h - topT - 0.03, fz]),
    transformGeo(createBeveledSlab({ w: doorW, h: 0.045, d: 0.02, bevel: 0.004, tile, tone: 1.04 }), [0, iy0 + 0.025, fz]),
  );
  for (const sx of [-1, 1]) {
    const x0 = sx * (doorW / 2 + ((w - 2 * post) - doorW) / 4);
    wood.push(transformGeo(createBeveledSlab({ w: ((w - 2 * post) - doorW) / 2, h: ih, d: 0.02, bevel: 0.004, tile }), [x0, iy0 + ih / 2, fz]));
  }
  const bars = Math.max(5, Math.round(doorW / 0.05));
  for (let i = 0; i < bars; i++) {
    const x = -doorW / 2 + 0.03 + (i * (doorW - 0.06)) / (bars - 1);
    metal.push(createTubeBar([x, iy0 + 0.045, fz], [x, h - topT - 0.05, fz], 0.006, 8));
  }
  metal.push(createTubeBar([doorW / 2 - 0.02, h * 0.55, fz + 0.012], [doorW / 2 + 0.05, h * 0.55, fz + 0.012], 0.008, 8));
  const cushion = [transformGeo(createSculptedCushion({ w: w - 2 * post - 0.04, h: 0.08, d: d - 2 * post - 0.04, r: 0.03, topCrown: 0.02, seg: [10, 3, 8], tile: fabricTileMeters('boucle'), aoBottom: 0.2 }), [0, iy0 + 0.04, 0])];
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'bars', geometry: mergeAndDispose(metal), role: { kind: 'fixedMetal', color: '#2f3134', finish: 'powder' } },
      { slot: 'cushion', geometry: mergeAndDispose(cushion), role: { kind: 'fixedFabric', color: '#8c9a8f', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.48 }],
  };
}

/** Litter box cabinet (猫砂盆柜): a sideboard with two doors and a round cat entrance on the side. */
function buildLitterCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const legH = 0.08;
  const bodyH = h - legH;
  const body: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: bodyH, d, bevel: 0.008, tile, aoBottom: 0.2 }), [0, legH + bodyH / 2, 0]),
  ];
  const doors: THREE.BufferGeometry[] = [];
  const dw = w / 2 - 0.02;
  for (const sx of [-1, 1]) {
    doors.push(transformGeo(createBeveledSlab({ w: dw, h: bodyH - 0.04, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [sx * (w / 4), legH + bodyH / 2, d / 2 + 0.006]));
    // vertical fluting / vent slots on each door
    for (let i = 0; i < 3; i++) doors.push(transformGeo(createBeveledSlab({ w: 0.012, h: bodyH * 0.22, d: 0.006, bevel: 0.002, tone: 0.8 }), [sx * (w / 4) + (i - 1) * 0.03, legH + bodyH * 0.72, d / 2 + 0.017]));
  }
  const brass: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) brass.push(createKnobSphere(0.012, [sx * 0.04, legH + bodyH * 0.5, d / 2 + 0.024], 1, 1, 0.7));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    brass.push(createTaperedLeg({ x: sx * (w / 2 - 0.05), z: sz * (d / 2 - 0.05), h: legH, rTop: 0.016, rBottom: 0.011 }));
  }
  // round entrance hole on the left side, with a dark interior disc
  const hole = new THREE.CylinderGeometry(Math.min(0.11, bodyH * 0.3), Math.min(0.11, bodyH * 0.3), 0.01, 28);
  hole.rotateZ(Math.PI / 2);
  setVertexAO(hole, () => 0.5);
  const holes = [transformGeo(hole, [-w / 2 - 0.002, legH + bodyH * 0.42, 0.02])];
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(body), role: painted ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'doors', geometry: mergeAndDispose(doors), role: painted ? { kind: 'mainPainted', roughness: 0.38, shade: 1.02 } : { kind: 'mainWood', preset, shade: 1.03 } },
      { slot: 'hardware', geometry: mergeAndDispose(brass), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'hole', geometry: mergeAndDispose(holes), role: { kind: 'plinth', color: '#1e1c1a' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.45 }],
  };
}

/** Raised pet feeding station (宠物喂食台): wooden stand with two stainless steel bowls, one with kibble. */
function buildPetFeeder(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const topT = 0.022;
  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: topT, d, bevel: 0.006, tile, aoBottom: 0.18 }), [0, h - topT - 0.005, 0]),
  ];
  for (const sx of [-1, 1]) wood.push(transformGeo(createBeveledSlab({ w: 0.022, h: h - topT, d: d - 0.02, bevel: 0.004, tile, aoBottom: 0.24 }), [sx * (w / 2 - 0.03), (h - topT) / 2, 0]));
  const r = Math.min(d * 0.38, w * 0.2);
  const bowls: THREE.BufferGeometry[] = [];
  const food: THREE.BufferGeometry[] = [];
  const water: THREE.BufferGeometry[] = [];
  const bowlH = Math.min(0.065, h * 0.45);
  const rimY = h - 0.005 + bowlH * 0.25;
  for (const sx of [-1, 1]) {
    const pts = [
      new THREE.Vector2(0, rimY - bowlH),
      new THREE.Vector2(r * 0.7, rimY - bowlH),
      new THREE.Vector2(r * 0.95, rimY - 0.01),
      new THREE.Vector2(r * 1.12, rimY),
      new THREE.Vector2(r * 1.08, rimY + 0.004),
      new THREE.Vector2(r * 0.9, rimY - 0.012),
      new THREE.Vector2(r * 0.66, rimY - bowlH + 0.006),
      new THREE.Vector2(0, rimY - bowlH + 0.006),
    ];
    const bowl = new THREE.LatheGeometry(pts, 32);
    bowl.computeVertexNormals();
    applyWorldUVs(bowl, 0.3);
    setVertexAO(bowl, () => 0.95);
    bowls.push(transformGeo(bowl, [sx * w * 0.24, 0, 0]));
    if (sx < 0) {
      for (let i = 0; i < 26; i++) {
        const a = i * 2.39996;
        const rr = r * 0.62 * Math.sqrt((i + 0.5) / 26);
        food.push(createKnobSphere(0.011, [sx * w * 0.24 + Math.cos(a) * rr, rimY - bowlH * 0.45 + (i % 3) * 0.004, Math.sin(a) * rr], 1, 0.7, 1, 6));
      }
    } else {
      water.push(transformGeo(createBeveledDisc({ rx: r * 0.86, h: 0.004, bevel: 0.001 }), [sx * w * 0.24, rimY - bowlH * 0.4, 0]));
    }
  }
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'bowls', geometry: mergeAndDispose(bowls), role: { kind: 'fixedMetal', color: '#d6d9dc', finish: 'brushed' } },
      { slot: 'kibble', geometry: mergeAndDispose(food), role: { kind: 'fixedPainted', color: '#8a5a33', roughness: 0.7 } },
      { slot: 'water', geometry: mergeAndDispose(water), role: { kind: 'glass', color: '#bcd8e6', opacity: 0.5 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.08, d: d + 0.08, opacity: 0.4 }],
  };
}

/** Storage ottoman bench (收纳凳): upholstered box with a padded lift-up lid, piping and small oak feet. */
function buildStorageOttoman(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const legH = 0.05;
  const lidH = 0.1;
  const boxH = h - legH - lidH;
  const fabric = [
    transformGeo(createSculptedCushion({ w, h: boxH, d, r: 0.02, topCrown: 0, bottomCrown: 0, sideBulge: 0.004, frontDrop: 0, seamPinch: 0.002, wrinkleAmp: 0.001, seg: [10, 4, 6], tile, aoBottom: 0.2 }), [0, legH + boxH / 2, 0]),
  ];
  const lid = [
    transformGeo(createSculptedCushion({ w: w + 0.012, h: lidH, d: d + 0.012, r: 0.035, topCrown: 0.016, sideBulge: 0.008, frontDrop: 0.008, tufts: [[-0.5, 0], [0, 0], [0.5, 0]], seg: [14, 4, 8], tile, seed: 5, aoBottom: 0.18 }), [0, legH + boxH + lidH / 2, 0]),
  ];
  const seam = [
    transformGeo(createBeveledSlab({ w: w + 0.004, h: 0.006, d: d + 0.004, bevel: 0.002 }), [0, legH + boxH, 0]),
  ];
  const legs: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(createTaperedLeg({ x: sx * (w / 2 - 0.05), z: sz * (d / 2 - 0.05), h: legH + 0.01, rTop: 0.02, rBottom: 0.014 }));
  return {
    layers: [
      { slot: 'box', geometry: mergeAndDispose(fabric), role: { kind: 'mainFabric', preset: 'linen', shade: 0.95 } },
      { slot: 'lid', geometry: mergeAndDispose(lid), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'seam', geometry: mergeAndDispose(seam), role: { kind: 'mainPiping', preset: 'linen' } },
      { slot: 'legs', geometry: mergeAndDispose(legs), role: { kind: 'fixedWood', color: '#b88a5c', preset: 'oak' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.45 }],
  };
}

/** Corner shelf (转角置物架): quarter-round shelves on three posts, fits into a room corner (back-left). */
function buildCornerShelf(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const n = Math.max(3, Math.round(h / 0.34));
  const cx = -w / 2;
  const cz = -d / 2;
  const wood: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const y = 0.06 + (i * (h - 0.08)) / (n - 1);
    // quarter disc centred on the corner, spanning +x/+z
    const q = new THREE.CylinderGeometry(1, 1, 0.022, 24, 1, false, 0, Math.PI / 2);
    q.scale(w - 0.01, 1, d - 0.01);
    applyWorldUVs(q, tile);
    setVertexAO(q, (_x, yy) => 0.94 + yy * 2);
    wood.push(transformGeo(q, [cx, y, cz]));
  }
  const metal: THREE.BufferGeometry[] = [
    createTubeBar([cx + 0.015, 0, cz + 0.015], [cx + 0.015, h, cz + 0.015], 0.012, 10),
    createTubeBar([cx + w - 0.02, 0, cz + 0.015], [cx + w - 0.02, h, cz + 0.015], 0.01, 10),
    createTubeBar([cx + 0.015, 0, cz + d - 0.02], [cx + 0.015, h, cz + d - 0.02], 0.01, 10),
  ];
  // a few objects: books, a vase and a small plant
  const books: THREE.BufferGeometry[] = [];
  const decor: THREE.BufferGeometry[] = [];
  const shelfY = (i: number) => 0.06 + (i * (h - 0.08)) / (n - 1) + 0.011;
  for (let b = 0; b < 4; b++) books.push(transformGeo(createBeveledSlab({ w: 0.028, h: 0.2 - b * 0.012, d: 0.15, bevel: 0.003 }), [cx + 0.08 + b * 0.031, shelfY(1) + (0.2 - b * 0.012) / 2, cz + 0.1], [0, 0.78, 0]));
  const vase = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.045, 0), new THREE.Vector2(0.055, 0.06), new THREE.Vector2(0.03, 0.15), new THREE.Vector2(0.034, 0.17), new THREE.Vector2(0, 0.17)], 20);
  vase.computeVertexNormals();
  setVertexAO(vase, () => 0.96);
  decor.push(transformGeo(vase, [cx + 0.16, shelfY(n - 2), cz + 0.12]));
  const pot = new THREE.CylinderGeometry(0.05, 0.04, 0.08, 18);
  setVertexAO(pot, () => 0.95);
  decor.push(transformGeo(pot, [cx + 0.12, shelfY(0) + 0.04, cz + 0.14]));
  const leaves = leafClump(cx + 0.12, shelfY(0) + 0.08, cz + 0.14, 0.07, 4);
  return {
    layers: [
      { slot: 'shelves', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'posts', geometry: mergeAndDispose(metal), role: { kind: 'fixedMetal', color: '#2e3033', finish: 'powder' } },
      { slot: 'books', geometry: mergeAndDispose(books), role: { kind: 'fixedPainted', color: '#b9714f', roughness: 0.6 } },
      { slot: 'decor', geometry: mergeAndDispose(decor), role: { kind: 'fixedCeramic', color: '#e8e2d6' } },
      { slot: 'leaves', geometry: mergeAndDispose(leaves), role: { kind: 'fixedPainted', color: '#4f7a4a', roughness: 0.62 } },
    ],
    shadows: [{ x: cx + w / 2 - 0.08, z: cz + d / 2 - 0.08, w: w * 0.8, d: d * 0.8, opacity: 0.32 }],
  };
}

/** Kids play tent (儿童帐篷): canvas teepee on five poles with a front opening, a floor mat and a pillow. */
function buildPlayTent(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('linen');
  const R = Math.min(w, d) / 2 - 0.04;
  const apexY = h - 0.2;
  const sx = w / (2 * R);
  const sz = d / (2 * R);
  // five poles around an ellipse; canvas panels between neighbours, the front (+z) panel left open
  const seg = (2 * Math.PI) / 5;
  const corners: THREE.Vector3[] = [];
  for (let i = 0; i < 5; i++) {
    const th = seg / 2 + i * seg;
    corners.push(new THREE.Vector3(Math.sin(th) * R * sx, 0, Math.cos(th) * R * sz));
  }
  const apex = new THREE.Vector3(0, apexY, 0);
  const pos: number[] = [];
  const uvs: number[] = [];
  const rows = 6;
  for (let i = 0; i < 4; i++) {
    const c0 = corners[i];
    const c1 = corners[i + 1];
    // subdivide each panel into strips so the vertex AO gradient reads
    for (let r = 0; r < rows; r++) {
      const t0 = r / rows;
      const t1 = (r + 1) / rows;
      const a0 = c0.clone().lerp(apex, t0), b0 = c1.clone().lerp(apex, t0);
      const a1 = c0.clone().lerp(apex, t1), b1 = c1.clone().lerp(apex, t1);
      const quad = [a0, b0, b1, a0, b1, a1];
      const quv = [[0, t0], [1, t0], [1, t1], [0, t0], [1, t1], [0, t1]];
      for (let k = 0; k < 6; k++) {
        pos.push(quad[k].x, quad[k].y, quad[k].z);
        uvs.push(quv[k][0] * (c0.distanceTo(c1) / tile), quv[k][1] * (apexY / tile));
      }
    }
  }
  const outerGeo = new THREE.BufferGeometry();
  outerGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  outerGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  // wind so normals point outward (panels go counter-clockwise seen from above)
  outerGeo.computeVertexNormals();
  const n0 = outerGeo.getAttribute('normal');
  const p0 = outerGeo.getAttribute('position');
  if (n0.getX(0) * p0.getX(0) + n0.getZ(0) * p0.getZ(0) < 0) {
    const arr = outerGeo.getAttribute('position').array as Float32Array;
    const uv = outerGeo.getAttribute('uv').array as Float32Array;
    for (let t = 0; t < arr.length; t += 9) for (let c = 0; c < 3; c++) { const tmp = arr[t + 3 + c]; arr[t + 3 + c] = arr[t + 6 + c]; arr[t + 6 + c] = tmp; }
    for (let t = 0; t < uv.length; t += 6) for (let c = 0; c < 2; c++) { const tmp = uv[t + 2 + c]; uv[t + 2 + c] = uv[t + 4 + c]; uv[t + 4 + c] = tmp; }
    outerGeo.computeVertexNormals();
  }
  setVertexAO(outerGeo, (_x, y) => 0.9 + 0.08 * (y / apexY));
  const innerGeo = outerGeo.clone();
  {
    const arr = innerGeo.getAttribute('position').array as Float32Array;
    const uv = innerGeo.getAttribute('uv').array as Float32Array;
    for (let t = 0; t < arr.length; t += 9) for (let c = 0; c < 3; c++) { const tmp = arr[t + 3 + c]; arr[t + 3 + c] = arr[t + 6 + c]; arr[t + 6 + c] = tmp; }
    for (let t = 0; t < uv.length; t += 6) for (let c = 0; c < 2; c++) { const tmp = uv[t + 2 + c]; uv[t + 2 + c] = uv[t + 4 + c]; uv[t + 4 + c] = tmp; }
    innerGeo.computeVertexNormals();
    innerGeo.scale(0.985, 0.995, 0.985);
    setVertexAO(innerGeo, (_x, y) => 0.78 + 0.1 * (y / apexY));
  }
  const canvas = [outerGeo, innerGeo];
  // poles crossing at the apex and sticking out above it
  const poles: THREE.BufferGeometry[] = [];
  const over = (h - apexY) / apexY;
  for (const c of corners) poles.push(createTubeBar([c.x, 0, c.z], [-c.x * over, h, -c.z * over], 0.012, 8));
  const mat = [transformGeo(createBeveledDisc({ rx: R * 0.92 * sx, rz: R * 0.92 * sz, h: 0.03, bevel: 0.012, tile, aoBottom: 0.2 }), [0, 0.015, 0])];
  const pillow = [transformGeo(createThrowPillow({ w: 0.36, h: 0.36, d: 0.12, tile, seed: 13 }), [0, 0.2, -R * 0.4], [-0.5, 0, 0])];
  return {
    layers: [
      { slot: 'canvas', geometry: mergeAndDispose(canvas), role: { kind: 'mainFabric', preset: 'linen' } },
      { slot: 'poles', geometry: mergeAndDispose(poles), role: { kind: 'fixedWood', color: '#cfae82', preset: 'ash' } },
      { slot: 'mat', geometry: mergeAndDispose(mat), role: { kind: 'fixedFabric', color: '#9db1a3', preset: 'boucle' } },
      { slot: 'pillow', geometry: mergeAndDispose(pillow), role: { kind: 'fixedFabric', color: '#e6b8a2', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.1, opacity: 0.4 }],
  };
}

/* ────────────────────── everyday additions 4: TV wall unit, marble coffee table, ironing board, rocking horse, pool table, playpen ────────────────────── */

/** TV wall unit (电视墙组合柜): low drawer cabinet between two tall glass-door towers, a bridge shelf above the TV space. */
function buildTvWallUnit(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const towerW = Math.min(0.5, w * 0.2);
  const lowH = 0.5;
  const plinth = 0.06;
  const bridgeH = 0.34;
  const midW = w - 2 * towerW;
  const body: THREE.BufferGeometry[] = [];
  const fronts: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const handles: THREE.BufferGeometry[] = [];
  const back: THREE.BufferGeometry[] = [];
  // towers
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - towerW / 2);
    body.push(transformGeo(createBeveledSlab({ w: towerW, h: h - plinth, d, bevel: 0.006, tile, aoBottom: 0.2 }), [x, plinth + (h - plinth) / 2, 0]));
    // lower solid door, upper glass door with a frame
    fronts.push(transformGeo(createBeveledSlab({ w: towerW - 0.02, h: lowH - 0.03, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [x, plinth + lowH / 2, d / 2 + 0.006]));
    const gh = h - plinth - lowH - 0.03;
    fronts.push(transformGeo(createBeveledSlab({ w: towerW - 0.02, h: gh, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [x, plinth + lowH + gh / 2 + 0.01, d / 2 + 0.004]));
    glass.push(transformGeo(createBeveledSlab({ w: towerW - 0.08, h: gh - 0.06, d: 0.006, bevel: 0.001 }), [x, plinth + lowH + gh / 2 + 0.01, d / 2 + 0.016]));
    handles.push(createTubeBar([x - sx * (towerW / 2 - 0.04), plinth + lowH - 0.16, d / 2 + 0.024], [x - sx * (towerW / 2 - 0.04), plinth + lowH - 0.04, d / 2 + 0.024], 0.006, 8));
    // books inside the glass tower
    for (let s = 0; s < 3; s++) {
      const sy = plinth + lowH + 0.04 + s * ((gh - 0.06) / 3);
      body.push(transformGeo(createBeveledSlab({ w: towerW - 0.04, h: 0.018, d: d - 0.04, bevel: 0.003, tile }), [x, sy, 0]));
    }
  }
  // low cabinet with 2 drawers
  body.push(transformGeo(createBeveledSlab({ w: midW + 0.004, h: lowH - 0.04, d, bevel: 0.006, tile, aoBottom: 0.2 }), [0, plinth + (lowH - 0.04) / 2, 0]));
  for (const sx of [-1, 1]) {
    fronts.push(transformGeo(createBeveledSlab({ w: midW / 2 - 0.016, h: lowH - 0.08, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [sx * (midW / 4), plinth + (lowH - 0.04) / 2, d / 2 + 0.006]));
    handles.push(createTubeBar([sx * (midW / 4) - 0.1, plinth + lowH - 0.1, d / 2 + 0.022], [sx * (midW / 4) + 0.1, plinth + lowH - 0.1, d / 2 + 0.022], 0.006, 8));
  }
  // bridge shelf across the top, open niche below it
  body.push(transformGeo(createBeveledSlab({ w: midW + 0.004, h: bridgeH, d, bevel: 0.006, tile }), [0, h - bridgeH / 2, 0]));
  fronts.push(transformGeo(createBeveledSlab({ w: midW - 0.02, h: bridgeH - 0.03, d: 0.018, bevel: 0.004, tile, tone: 1.03 }), [0, h - bridgeH / 2, d / 2 + 0.006]));
  // TV niche back panel (slightly darker)
  const nicheH = h - bridgeH - plinth - lowH + 0.04;
  back.push(transformGeo(createBeveledSlab({ w: midW, h: nicheH, d: 0.02, bevel: 0.003 }), [0, plinth + lowH - 0.04 + nicheH / 2, -d / 2 + 0.01]));
  // a couple of objects on the low cabinet
  const decor: THREE.BufferGeometry[] = [];
  const vase = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(0.06, 0), new THREE.Vector2(0.075, 0.08), new THREE.Vector2(0.04, 0.22), new THREE.Vector2(0.045, 0.24), new THREE.Vector2(0, 0.24)], 20);
  vase.computeVertexNormals();
  setVertexAO(vase, () => 0.96);
  decor.push(transformGeo(vase, [midW / 2 - 0.2, plinth + lowH - 0.04, 0]));
  return {
    layers: [
      { slot: 'carcass', geometry: mergeAndDispose(body), role: painted ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'fronts', geometry: mergeAndDispose(fronts), role: painted ? { kind: 'mainPainted', roughness: 0.38, shade: 1.02 } : { kind: 'mainWood', preset, shade: 1.03 } },
      { slot: 'glass', geometry: mergeAndDispose(glass), role: { kind: 'glass', color: '#d5e4ee', opacity: 0.3 } },
      { slot: 'handles', geometry: mergeAndDispose(handles), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'niche', geometry: mergeAndDispose(back), role: { kind: 'fixedWood', color: '#5e4634', preset: 'walnut' } },
      { slot: 'decor', geometry: mergeAndDispose(decor), role: { kind: 'fixedCeramic', color: '#d9d2c4' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.14, d: d + 0.14, opacity: 0.5 }],
  };
}

/** Round marble coffee table (圆形大理石茶几): honed marble top on a fluted drum base. */
function buildMarbleCoffeeTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const topT = 0.03;
  const baseR = Math.min(w, d) * 0.3;
  const top = [transformGeo(createBeveledDisc({ rx: w / 2, rz: d / 2, h: topT, bevel: 0.008, seg: 64, aoBottom: 0.2 }), [0, h - topT / 2, 0])];
  // fluted drum: a lathe with scalloped radius
  const drumH = h - topT;
  const flutes = 28;
  const segs = flutes * 4;
  const drum = new THREE.CylinderGeometry(baseR, baseR * 1.04, drumH, segs, 4, false);
  const pos = drum.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const a = Math.atan2(z, x);
    const k = 1 - 0.035 * Math.pow(Math.abs(Math.sin((a * flutes) / 2)), 0.6);
    pos.setXYZ(i, x * k, pos.getY(i), z * k);
  }
  drum.computeVertexNormals();
  applyWorldUVs(drum, woodTileMeters(preset));
  setVertexAO(drum, (_x, y) => 0.9 + 0.08 * (y / drumH + 0.5));
  const base = [transformGeo(drum, [0, drumH / 2, 0])];
  const tray = [createKnobSphere(0.05, [w * 0.18, h + 0.03, -d * 0.1], 1.4, 0.5, 1.4, 16)];
  const book = [transformGeo(createBeveledSlab({ w: 0.24, h: 0.03, d: 0.18, bevel: 0.003 }), [-w * 0.12, h + 0.015, d * 0.08], [0, 0.4, 0])];
  return {
    layers: [
      { slot: 'top', geometry: mergeAndDispose(top), role: { kind: 'fixedCeramic', color: '#ece9e3' } },
      { slot: 'base', geometry: mergeAndDispose(base), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'bowl', geometry: mergeAndDispose(tray), role: { kind: 'fixedMetal', color: '#c8ab6e', finish: 'brass' } },
      { slot: 'book', geometry: mergeAndDispose(book), role: { kind: 'fixedPainted', color: '#3f5a6b', roughness: 0.6 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.1, d: d + 0.1, opacity: 0.45 }],
  };
}

/** Ironing board (熨衣板): pointed padded board on crossed steel legs, an iron on its rest. */
function buildIroningBoard(w: number, d: number, h: number): FurnitureMeshBundle {
  const L = w;
  const B = d;
  const shape = new THREE.Shape();
  const tail = -L / 2;
  const noseStart = L / 2 - L * 0.32;
  shape.moveTo(tail, -B / 2);
  shape.lineTo(noseStart, -B / 2);
  shape.quadraticCurveTo(L / 2, -B * 0.32, L / 2, 0);
  shape.quadraticCurveTo(L / 2, B * 0.32, noseStart, B / 2);
  shape.lineTo(tail, B / 2);
  shape.lineTo(tail, -B / 2);
  const boardT = 0.03;
  const boardGeo = new THREE.ExtrudeGeometry(shape, { depth: boardT, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3, curveSegments: 20 });
  boardGeo.rotateX(-Math.PI / 2);
  boardGeo.translate(0, h - boardT - 0.008, 0);
  boardGeo.computeVertexNormals();
  applyWorldUVs(boardGeo, fabricTileMeters('linen'));
  setVertexAO(boardGeo, (_x, y) => (y > h - 0.02 ? 1 : 0.85));
  // the extrude is non-indexed; keep every layer's parts the same kind
  const cover = [boardGeo.index ? boardGeo.toNonIndexed() : boardGeo];
  const steel: THREE.BufferGeometry[] = [];
  const legTopY = h - boardT - 0.01;
  const lx = L * 0.26;
  for (const sz of [-1, 1]) {
    const z = sz * (B / 2 - 0.05);
    steel.push(createTubeBar([-lx, 0.01, z], [lx * 0.7, legTopY, z * 0.6], 0.011, 8), createTubeBar([lx, 0.01, z], [-lx * 0.7, legTopY, z * 0.6], 0.011, 8));
  }
  steel.push(createTubeBar([-lx, 0.01, -(B / 2 - 0.05)], [-lx, 0.01, B / 2 - 0.05], 0.012, 8), createTubeBar([lx, 0.01, -(B / 2 - 0.05)], [lx, 0.01, B / 2 - 0.05], 0.012, 8));
  // iron rest at the tail and the iron on it
  steel.push(createTubeBar([tail + 0.02, h - 0.012, -B * 0.32], [tail - 0.1, h - 0.012, -B * 0.32], 0.006, 8), createTubeBar([tail + 0.02, h - 0.012, B * 0.32], [tail - 0.1, h - 0.012, B * 0.32], 0.006, 8), createTubeBar([tail - 0.1, h - 0.012, -B * 0.32], [tail - 0.1, h - 0.012, B * 0.32], 0.006, 8));
  const ironShape = new THREE.Shape();
  ironShape.moveTo(-0.11, -0.05);
  ironShape.lineTo(0.05, -0.05);
  ironShape.quadraticCurveTo(0.13, 0, 0.05, 0.05);
  ironShape.lineTo(-0.11, 0.05);
  ironShape.lineTo(-0.11, -0.05);
  const ironGeo = new THREE.ExtrudeGeometry(ironShape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 3, curveSegments: 10 });
  ironGeo.rotateX(-Math.PI / 2);
  ironGeo.rotateY(Math.PI / 2);
  ironGeo.translate(tail - 0.04, h, 0);
  ironGeo.computeVertexNormals();
  applyWorldUVs(ironGeo, 0.3);
  setVertexAO(ironGeo, () => 0.95);
  const iron = [ironGeo.index ? ironGeo.toNonIndexed() : ironGeo];
  return {
    layers: [
      { slot: 'cover', geometry: mergeAndDispose(cover), role: { kind: 'fixedFabric', color: '#9fb7c4', preset: 'linen' } },
      { slot: 'frame', geometry: mergeAndDispose(steel), role: { kind: 'fixedMetal', color: '#d0d3d6', finish: 'brushed' } },
      { slot: 'iron', geometry: mergeAndDispose(iron), role: { kind: 'fixedPainted', color: '#f2f1ee', roughness: 0.3 } },
    ],
    shadows: [{ x: 0, z: 0, w: L * 0.7, d: B + 0.1, opacity: 0.3 }],
  };
}

/** Wooden rocking horse (摇摇马): horse body, head and legs on curved rockers, a saddle and a handle bar. */
function buildRockingHorse(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const wood: THREE.BufferGeometry[] = [];
  // rockers: arcs along x on each side
  const rz = d / 2 - 0.03;
  const arcR = w * 0.9;
  const sag = 0.06;
  for (const sz of [-1, 1]) {
    let prev: [number, number, number] | null = null;
    for (let i = 0; i <= 12; i++) {
      const t = -0.5 + i / 12;
      const x = t * w * 0.96;
      const y = 0.02 + sag * Math.pow((2 * t), 2) * (arcR / arcR);
      const p: [number, number, number] = [x, y, sz * rz];
      if (prev) wood.push(createTubeBar(prev, p, 0.018, 8));
      prev = p;
    }
    wood.push(createTubeBar([-w * 0.42, 0.06, sz * rz], [w * 0.42, 0.06, sz * rz], 0.008, 6));
  }
  wood.push(createTubeBar([-w * 0.3, 0.05, -rz], [-w * 0.3, 0.05, rz], 0.014, 8), createTubeBar([w * 0.3, 0.05, -rz], [w * 0.3, 0.05, rz], 0.014, 8));
  // legs from rockers up to the body
  const bodyY = h * 0.55;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wood.push(createTubeBar([sx * w * 0.24, 0.06, sz * (rz - 0.01)], [sx * w * 0.17, bodyY - 0.06, sz * 0.06], 0.02, 10));
  // body, neck, head (+x is the head)
  const body = transformGeo(createSculptedCushion({ w: w * 0.5, h: 0.16, d: 0.18, r: 0.07, topCrown: 0.01, sideBulge: 0.01, frontDrop: 0, seg: [10, 6, 6], tile, aoBottom: 0.15 }), [0, bodyY, 0]);
  const neck = transformGeo(createSculptedCushion({ w: 0.11, h: h * 0.3, d: 0.1, r: 0.045, topCrown: 0, frontDrop: 0, seg: [4, 6, 4], tile }), [w * 0.25, bodyY + h * 0.14, 0], [0, 0, -0.45]);
  const head = transformGeo(createSculptedCushion({ w: 0.24, h: 0.1, d: 0.1, r: 0.045, topCrown: 0, frontDrop: 0, seg: [6, 4, 4], tile }), [w * 0.34, h - 0.08, 0], [0, 0, -0.35]);
  wood.push(body, neck, head);
  // ears
  for (const sz of [-1, 1]) wood.push(createKnobSphere(0.02, [w * 0.27, h - 0.02, sz * 0.03], 0.6, 1.6, 0.6, 8));
  // saddle, mane, tail, handle, eyes
  const saddle = [transformGeo(createSculptedCushion({ w: 0.2, h: 0.04, d: 0.21, r: 0.02, topCrown: 0.01, seg: [6, 3, 6], tile: fabricTileMeters('wool'), aoBottom: 0.2 }), [-0.02, bodyY + 0.09, 0])];
  const mane: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) mane.push(createKnobSphere(0.03, [w * 0.18 + i * 0.022, bodyY + 0.12 + i * 0.035, 0], 1, 1, 0.6, 8));
  mane.push(transformGeo(createSculptedCushion({ w: 0.05, h: 0.16, d: 0.05, r: 0.02, topCrown: 0, frontDrop: 0, seg: [3, 5, 3], tile: 0.3 }), [-w * 0.28, bodyY - 0.04, 0], [0, 0, -0.5]));
  const metal = [createTubeBar([w * 0.27, h - 0.11, -0.1], [w * 0.27, h - 0.11, 0.1], 0.01, 8)];
  for (const sz of [-1, 1]) metal.push(createKnobSphere(0.012, [w * 0.37, h - 0.06, sz * 0.05], 1, 1, 0.5, 8));
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: painted ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'saddle', geometry: mergeAndDispose(saddle), role: { kind: 'fixedFabric', color: '#b4523f', preset: 'wool' } },
      { slot: 'mane', geometry: mergeAndDispose(mane), role: { kind: 'fixedFabric', color: '#5b4636', preset: 'wool' } },
      { slot: 'handle', geometry: mergeAndDispose(metal), role: { kind: 'fixedMetal', color: '#2c2d2f', finish: 'powder' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.08, d: d + 0.1, opacity: 0.38 }],
  };
}

/** Pool table (台球桌): solid wood frame with cushion rails, green cloth, six pockets, balls and a cue. */
function buildPoolTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const railW = 0.12;
  const railH = 0.06;
  const bedY = h - railH + 0.025;
  const apronH = 0.22;
  const wood: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w - 0.08, h: apronH, d: d - 0.08, bevel: 0.01, tile, aoBottom: 0.2 }), [0, h - railH - apronH / 2, 0]),
  ];
  // rails
  wood.push(
    transformGeo(createBeveledSlab({ w, h: railH, d: railW, bevel: 0.012, tile }), [0, h - railH / 2, d / 2 - railW / 2]),
    transformGeo(createBeveledSlab({ w, h: railH, d: railW, bevel: 0.012, tile }), [0, h - railH / 2, -d / 2 + railW / 2]),
    transformGeo(createBeveledSlab({ w: railW, h: railH, d: d - 2 * railW + 0.002, bevel: 0.012, tile }), [w / 2 - railW / 2, h - railH / 2, 0]),
    transformGeo(createBeveledSlab({ w: railW, h: railH, d: d - 2 * railW + 0.002, bevel: 0.012, tile }), [-w / 2 + railW / 2, h - railH / 2, 0]),
  );
  // turned legs
  const legH = h - railH - apronH;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    wood.push(transformGeo(createBeveledSlab({ w: 0.14, h: legH, d: 0.14, bevel: 0.012, tile, aoBottom: 0.25 }), [sx * (w / 2 - 0.16), legH / 2, sz * (d / 2 - 0.16)]));
  }
  if (w > 2) for (const sz of [-1, 1]) wood.push(transformGeo(createBeveledSlab({ w: 0.14, h: legH, d: 0.14, bevel: 0.012, tile, aoBottom: 0.25 }), [0, legH / 2, sz * (d / 2 - 0.16)]));
  // cloth bed and cushions
  const cloth = [
    transformGeo(createBeveledSlab({ w: w - 2 * railW + 0.01, h: 0.02, d: d - 2 * railW + 0.01, bevel: 0.002, tile: 0.5 }), [0, bedY - 0.01, 0]),
    transformGeo(createBeveledSlab({ w: w - 2 * railW, h: 0.035, d: 0.03, bevel: 0.008 }), [0, bedY + 0.015, d / 2 - railW - 0.012]),
    transformGeo(createBeveledSlab({ w: w - 2 * railW, h: 0.035, d: 0.03, bevel: 0.008 }), [0, bedY + 0.015, -d / 2 + railW + 0.012]),
    transformGeo(createBeveledSlab({ w: 0.03, h: 0.035, d: d - 2 * railW, bevel: 0.008 }), [w / 2 - railW - 0.012, bedY + 0.015, 0]),
    transformGeo(createBeveledSlab({ w: 0.03, h: 0.035, d: d - 2 * railW, bevel: 0.008 }), [-w / 2 + railW + 0.012, bedY + 0.015, 0]),
  ];
  // pockets: dark cups at 4 corners and 2 long-side middles
  const pockets: THREE.BufferGeometry[] = [];
  const px = w / 2 - railW + 0.01;
  const pz = d / 2 - railW + 0.01;
  for (const [x, z] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz], [0, -pz - 0.01], [0, pz + 0.01]] as [number, number][]) {
    pockets.push(transformGeo(createBeveledDisc({ rx: 0.058, h: railH + 0.004, bevel: 0.004 }), [x, h - railH / 2 + 0.003, z]));
  }
  // balls: a racked triangle and the cue ball
  const ballsR = 0.028;
  const bY = bedY + ballsR;
  const red: THREE.BufferGeometry[] = [];
  const yellow: THREE.BufferGeometry[] = [];
  let k = 0;
  for (let row = 0; row < 5; row++) for (let j = 0; j <= row; j++) {
    const x = w * 0.22 + row * ballsR * 1.75;
    const z = (j - row / 2) * ballsR * 2.02;
    (k++ % 2 ? red : yellow).push(createKnobSphere(ballsR, [x, bY, z], 1, 1, 1, 14));
  }
  const white = [createKnobSphere(ballsR, [-w * 0.25, bY, 0.05], 1, 1, 1, 14)];
  const cue = [createTubeBar([-w * 0.25 - 0.05, bY + 0.005, 0.06], [-w / 2 + 0.06, h + 0.012, d * 0.28], 0.009, 10)];
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(wood), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'cloth', geometry: mergeAndDispose(cloth), role: { kind: 'fixedFabric', color: '#2f6b4f', preset: 'wool' } },
      { slot: 'pockets', geometry: mergeAndDispose(pockets), role: { kind: 'plinth', color: '#141414' } },
      { slot: 'ballsRed', geometry: mergeAndDispose(red), role: { kind: 'fixedPainted', color: '#b3262b', roughness: 0.15 } },
      { slot: 'ballsYellow', geometry: mergeAndDispose(yellow), role: { kind: 'fixedPainted', color: '#e6b422', roughness: 0.15 } },
      { slot: 'cueBall', geometry: mergeAndDispose(white), role: { kind: 'fixedPainted', color: '#f6f4ee', roughness: 0.15 } },
      { slot: 'cue', geometry: mergeAndDispose(cue), role: { kind: 'fixedWood', color: '#d2b48c', preset: 'ash' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.2, opacity: 0.55 }],
  };
}

/** Baby playpen (婴儿游戏围栏): wooden bars on four sides with a top rail, a padded floor mat and a soft toy. */
function buildPlaypen(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const painted = isPaintedChalk(color);
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const post = 0.045;
  const wood: THREE.BufferGeometry[] = [];
  const px = w / 2 - post / 2;
  const pz = d / 2 - post / 2;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wood.push(transformGeo(createBeveledSlab({ w: post, h, d: post, bevel: 0.008, tile, aoBottom: 0.25 }), [sx * px, h / 2, sz * pz]));
  // top and bottom rails
  for (const y of [0.04, h - 0.03]) {
    wood.push(
      transformGeo(createBeveledSlab({ w: w - 2 * post, h: 0.035, d: 0.03, bevel: 0.006, tile }), [0, y, pz]),
      transformGeo(createBeveledSlab({ w: w - 2 * post, h: 0.035, d: 0.03, bevel: 0.006, tile }), [0, y, -pz]),
      transformGeo(createBeveledSlab({ w: 0.03, h: 0.035, d: d - 2 * post, bevel: 0.006, tile }), [px, y, 0]),
      transformGeo(createBeveledSlab({ w: 0.03, h: 0.035, d: d - 2 * post, bevel: 0.006, tile }), [-px, y, 0]),
    );
  }
  const gap = 0.085;
  const nx = Math.max(4, Math.floor((w - 2 * post) / gap));
  const nz = Math.max(4, Math.floor((d - 2 * post) / gap));
  for (let i = 1; i < nx; i++) {
    const x = -w / 2 + post + (i * (w - 2 * post)) / nx;
    for (const z of [-pz, pz]) wood.push(createTubeBar([x, 0.05, z], [x, h - 0.04, z], 0.012, 8));
  }
  for (let i = 1; i < nz; i++) {
    const z = -d / 2 + post + (i * (d - 2 * post)) / nz;
    for (const x of [-px, px]) wood.push(createTubeBar([x, 0.05, z], [x, h - 0.04, z], 0.012, 8));
  }
  const mat = [transformGeo(createSculptedCushion({ w: w - 2 * post - 0.01, h: 0.04, d: d - 2 * post - 0.01, r: 0.015, topCrown: 0.004, seg: [10, 3, 10], tile: fabricTileMeters('linen'), aoBottom: 0.2 }), [0, 0.02, 0])];
  // a soft toy ball and a small plush block
  const toys = [createKnobSphere(0.07, [w * 0.15, 0.04 + 0.07, -d * 0.12], 1, 1, 1, 16), transformGeo(createSculptedCushion({ w: 0.12, h: 0.12, d: 0.12, r: 0.03, seg: [4, 4, 4], tile: 0.3 }), [-w * 0.18, 0.1, d * 0.1], [0, 0.5, 0])];
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(wood), role: painted ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainWood', preset } },
      { slot: 'mat', geometry: mergeAndDispose(mat), role: { kind: 'fixedFabric', color: '#e9dfcf', preset: 'linen' } },
      { slot: 'toys', geometry: mergeAndDispose(toys), role: { kind: 'fixedFabric', color: '#e5a58c', preset: 'boucle' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.12, d: d + 0.12, opacity: 0.4 }],
  };
}

/** Low-slung channel-tufted 3-module armless cloud sofa (豆腐块模块沙发). */
function buildModularSofa(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('boucle');
  const mods = 3;
  const mw = (w - 0.02) / mods;
  const plinthH = 0.045;
  const seatH = 0.34;
  const backH = h - plinthH;
  const plinthGeo = createPlinthBlock(w - 0.08, plinthH, d - 0.1, 0, -0.02);

  const fabParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < mods; i++) {
    const cx = -w / 2 + 0.01 + mw * (i + 0.5);
    fabParts.push(
      transformGeo(
        createSculptedCushion({ w: mw - 0.01, h: seatH * 0.54, d: d - 0.02, r: 0.068, topCrown: 0.018, sideBulge: 0.018, tile, seed: i * 11, seg: [10, 4, 10] }),
        [cx, plinthH + seatH * 0.27, 0],
      ),
      transformGeo(
        createSculptedCushion({ w: mw - 0.012, h: seatH * 0.54, d: d * 0.72, r: 0.072, topCrown: 0.026, sideBulge: 0.016, frontDrop: 0.02, wrinkleAmp: 0.003, tile, seed: i * 19 + 3, seg: [10, 5, 10] }),
        [cx, plinthH + seatH * 0.75, d * 0.13],
      ),
      transformGeo(
        createSculptedCushion({ w: mw - 0.012, h: backH * 0.44, d: d * 0.32, r: 0.072, topCrown: 0.02, sideBulge: 0.016, tile, seed: i * 23 + 7, seg: [10, 5, 6] }),
        [cx, plinthH + seatH * 0.92, -d / 2 + d * 0.18],
        [-0.22, 0, 0],
      ),
      transformGeo(
        createSculptedCushion({ w: mw - 0.014, h: backH * 0.44, d: d * 0.28, r: 0.068, topCrown: 0.022, sideBulge: 0.015, tile, seed: i * 29 + 5, seg: [10, 5, 6] }),
        [cx, h - backH * 0.22, -d / 2 + d * 0.14],
        [-0.16, 0, 0],
      ),
    );
  }
  const pillows: THREE.BufferGeometry[] = [
    transformGeo(createThrowPillow({ w: 0.44, h: 0.42, d: 0.14, tile, seed: 5 }), [-w * 0.32, plinthH + seatH + 0.19, -d * 0.14], [-0.24, 0.32, 0.06]),
    transformGeo(createThrowPillow({ w: 0.4, h: 0.38, d: 0.13, tile, seed: 13 }), [w * 0.31, plinthH + seatH + 0.18, -d * 0.14], [-0.22, -0.35, -0.05]),
  ];

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'pillows', geometry: mergeAndDispose(pillows), role: { kind: 'mainAccent', preset: 'boucle' } },
      { slot: 'plinth', geometry: plinthGeo, role: { kind: 'plinth', color: '#242528' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.22, d: d + 0.22, opacity: 0.5 }],
  };
}

/** Curved barrel swivel armchair (旋转单人沙发) with bouclé C-wrap shell, deep round seat & brass swivel disc plinth. */
function buildSwivelChair(w: number, d: number, h: number): FurnitureMeshBundle {
  const tile = fabricTileMeters('boucle');
  const rx = w / 2;
  const rz = d / 2;
  const baseH = 0.048;
  const tubH = 0.26;
  const seatTopY = Math.min(0.45, h * 0.6);

  const brassBase = transformGeo(
    createBeveledDisc({ rx: rx * 0.72, rz: rz * 0.72, h: baseH, bevel: 0.008, seg: 36, aoBottom: 0.24 }),
    [0, baseH / 2, 0],
  );

  const fabParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: rx * 0.94, rz: rz * 0.94, h: tubH, bevel: 0.032, seg: 36, tile, aoBottom: 0.2 }), [0, baseH + tubH / 2 - 0.006, 0]),
    transformGeo(createBeveledDisc({ rx: rx * 0.82, rz: rz * 0.82, h: seatTopY - baseH - tubH + 0.04, bevel: 0.044, seg: 36, tile, tone: 1.03 }), [0, seatTopY - (seatTopY - baseH - tubH) / 2, 0.03]),
  ];
  const backH = h - baseH - tubH * 0.45;
  const arcSegs = 11;
  const arcSpan = Math.PI * 1.18;
  const arcRx = rx * 0.85;
  const arcRz = rz * 0.85;
  const segW = (arcSpan * arcRx) / arcSegs + 0.04;
  for (let i = 0; i < arcSegs; i++) {
    const f = i / (arcSegs - 1);
    const a = -arcSpan / 2 + f * arcSpan;
    const cx = Math.sin(a) * arcRx;
    const cz = -Math.cos(a) * arcRz;
    const taper = 0.68 + 0.32 * Math.sin(f * Math.PI);
    const sh = backH * taper;
    fabParts.push(
      transformGeo(
        createSculptedCushion({ w: segW, h: sh, d: 0.13, r: 0.048, topCrown: 0.016, tile, seg: [4, 6, 4] }),
        [cx, baseH + tubH * 0.45 + sh / 2, cz],
        [0, -a, 0],
      ),
    );
  }
  const pillow = transformGeo(createThrowPillow({ w: 0.36, h: 0.32, d: 0.12, tile, seed: 9 }), [0, seatTopY + 0.17, -rz * 0.32], [-0.22, 0.08, 0]);

  return {
    layers: [
      { slot: 'fabric', geometry: mergeAndDispose(fabParts), role: { kind: 'mainFabric', preset: 'boucle' } },
      { slot: 'pillow', geometry: pillow, role: { kind: 'mainAccent', preset: 'boucle' } },
      { slot: 'brass', geometry: brassBase, role: { kind: 'fixedMetal', color: '#c8ab68', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.46 }],
  };
}

/** Single trundle guest bed (子母抽拉床) with slatted headboard, upper twin mattress & partially rolled-out lower guest bed. */
function buildTrundleBed(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const fabTile = fabricTileMeters('linen');
  const mainW = Math.min(0.98, w * 0.68);
  const mainX = -w / 2 + mainW / 2;
  const trundleW = mainW - 0.06;
  const trundleX = w / 2 - trundleW / 2;
  const deckY = 0.36;
  const postW = 0.048;

  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: postW, h, d: postW, bevel: 0.006, tile, aoBottom: 0.24 }), [mainX - mainW / 2 + postW / 2, h / 2, -d / 2 + postW / 2]),
    transformGeo(createBeveledSlab({ w: postW, h, d: postW, bevel: 0.006, tile, aoBottom: 0.24 }), [mainX + mainW / 2 - postW / 2, h / 2, -d / 2 + postW / 2]),
    transformGeo(createBeveledSlab({ w: postW, h: 0.62, d: postW, bevel: 0.006, tile, aoBottom: 0.24 }), [mainX - mainW / 2 + postW / 2, 0.31, d / 2 - postW / 2]),
    transformGeo(createBeveledSlab({ w: postW, h: 0.62, d: postW, bevel: 0.006, tile, aoBottom: 0.24 }), [mainX + mainW / 2 - postW / 2, 0.31, d / 2 - postW / 2]),
    transformGeo(createBeveledSlab({ w: mainW - postW, h: 0.042, d: 0.028, bevel: 0.005, tile }), [mainX, h - 0.04, -d / 2 + postW / 2]),
    transformGeo(createBeveledSlab({ w: mainW - postW, h: 0.14, d: 0.028, bevel: 0.005, tile }), [mainX, deckY, -d / 2 + postW / 2]),
    transformGeo(createBeveledSlab({ w: mainW - postW, h: 0.042, d: 0.028, bevel: 0.005, tile }), [mainX, 0.58, d / 2 - postW / 2]),
    transformGeo(createBeveledSlab({ w: mainW - postW, h: 0.14, d: 0.028, bevel: 0.005, tile }), [mainX, deckY, d / 2 - postW / 2]),
    transformGeo(createBeveledSlab({ w: 0.028, h: 0.14, d: d - postW, bevel: 0.005, tile }), [mainX - mainW / 2 + 0.018, deckY, 0]),
    transformGeo(createBeveledSlab({ w: mainW - 0.06, h: 0.022, d: d - 0.08, bevel: 0.004, tile, aoBottom: 0.26 }), [mainX, deckY - 0.01, 0]),
    transformGeo(createBeveledSlab({ w: trundleW, h: 0.024, d: d - 0.12, bevel: 0.004, tile, aoBottom: 0.25 }), [trundleX, 0.075, 0]),
    transformGeo(createBeveledSlab({ w: 0.026, h: 0.22, d: d - 0.1, bevel: 0.006, tile, tone: 1.03 }), [trundleX + trundleW / 2 - 0.013, 0.14, 0]),
    transformGeo(createBeveledSlab({ w: trundleW, h: 0.14, d: 0.022, bevel: 0.004, tile }), [trundleX, 0.12, -d / 2 + 0.07]),
    transformGeo(createBeveledSlab({ w: trundleW, h: 0.14, d: 0.022, bevel: 0.004, tile }), [trundleX, 0.12, d / 2 - 0.07]),
  ];
  for (let i = 1; i <= 5; i++) {
    const sx = mainX - mainW / 2 + postW + (i / 6) * (mainW - postW * 2);
    woodParts.push(transformGeo(createBeveledSlab({ w: 0.024, h: h - deckY - 0.08, d: 0.018, bevel: 0.003, tile }), [sx, (deckY + h) / 2, -d / 2 + postW / 2]));
  }

  const mattParts: THREE.BufferGeometry[] = [
    transformGeo(createSculptedCushion({ w: mainW - 0.08, h: 0.17, d: d - 0.1, r: 0.038, topCrown: 0.016, tile: fabTile, seg: [8, 4, 12] }), [mainX, deckY + 0.09, 0]),
    transformGeo(createSculptedCushion({ w: trundleW - 0.06, h: 0.13, d: d - 0.16, r: 0.032, topCrown: 0.012, tile: fabTile, seg: [8, 4, 10] }), [trundleX - 0.01, 0.155, 0]),
    transformGeo(createSculptedCushion({ w: mainW * 0.64, h: 0.11, d: 0.42, r: 0.036, topCrown: 0.018, tile: fabTile, seg: [6, 4, 6] }), [mainX, deckY + 0.22, -d / 2 + 0.32], [0.22, 0, 0]),
  ];
  const beddingParts: THREE.BufferGeometry[] = [
    transformGeo(createSculptedCushion({ w: mainW - 0.04, h: 0.055, d: d * 0.56, r: 0.022, topCrown: 0.012, tile: fabTile, seg: [8, 3, 8] }), [mainX, deckY + 0.195, d * 0.16]),
    transformGeo(createSculptedCushion({ w: trundleW - 0.06, h: 0.042, d: d * 0.48, r: 0.018, topCrown: 0.01, tile: fabTile, seg: [6, 3, 8] }), [trundleX - 0.01, 0.23, d * 0.16]),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'frame', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'mattress', geometry: mergeAndDispose(mattParts), role: { kind: 'fixedFabric', color: '#f7f5ef', preset: 'linen' } },
      { slot: 'bedding', geometry: mergeAndDispose(beddingParts), role: { kind: 'fixedFabric', color: '#b4c6bc', preset: 'linen' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.2, d: d + 0.2, opacity: 0.46 }],
  };
}

/** Montessori kids activity table & 2 matching rounded wooden chairs (儿童画画桌椅套装). */
function buildKidsTableSet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const tw = w * 0.88;
  const td = d * 0.62;
  const tableH = Math.min(0.5, h * 0.92);
  const topT = 0.024;

  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: tw, h: topT, d: td, bevel: 0.012, tile }), [0, tableH - topT / 2, 0]),
    transformGeo(createBeveledSlab({ w: tw - 0.08, h: 0.042, d: td - 0.08, bevel: 0.005, tile, tone: 0.94 }), [0, tableH - topT - 0.02, 0]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * (tw / 2 - 0.06), z: sz * (td / 2 - 0.06), h: tableH - topT, rTop: 0.018, rBottom: 0.012, splayX: sx * 0.07, splayZ: sz * 0.07 }));
    }
  }

  const cw = 0.28;
  const cd = 0.26;
  const cSeatY = 0.27;
  const cBackH = 0.25;
  const seatAccent: THREE.BufferGeometry[] = [];
  for (const sz of [-1, 1]) {
    const cz = sz * (td / 2 + 0.08);
    for (const lx of [-1, 1]) {
      for (const lz of [-1, 1]) {
        woodParts.push(createTaperedLeg({ x: lx * (cw * 0.36), z: cz + lz * (cd * 0.34), h: cSeatY, rTop: 0.014, rBottom: 0.01, splayX: lx * 0.06, splayZ: lz * 0.06 }));
      }
    }
    seatAccent.push(
      transformGeo(createBeveledDisc({ rx: cw / 2, rz: cd / 2, h: 0.022, bevel: 0.007, seg: 24, tile }), [0, cSeatY, cz]),
      transformGeo(createBeveledSlab({ w: cw * 0.9, h: cBackH, d: 0.02, bevel: 0.008, tile }), [0, cSeatY + cBackH / 2 + 0.01, cz + sz * (cd / 2 - 0.01)]),
    );
  }

  const paperGeo = transformGeo(createBeveledSlab({ w: 0.28, h: 0.008, d: 0.2, bevel: 0.002 }), [-0.08, tableH + 0.004, 0.02], [0, 0.14, 0]);
  const cup = new THREE.CylinderGeometry(0.032, 0.028, 0.075, 16);
  applyWorldUVs(cup, 0.3);
  setVertexAO(cup, () => 0.94);
  const cupGeo = transformGeo(cup, [0.18, tableH + 0.038, -0.05]);

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'chairs', geometry: mergeAndDispose(seatAccent), role: { kind: 'fixedPainted', color: '#dce5df', roughness: 0.44 } },
      { slot: 'paper', geometry: paperGeo, role: { kind: 'fixedPainted', color: '#faf8f2', roughness: 0.72 } },
      { slot: 'cup', geometry: cupGeo, role: { kind: 'fixedCeramic', color: '#d89a78' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.22, opacity: 0.4 }],
  };
}

/** Rolling 2-tier brass & glass bar cart (轻奢酒水餐车) with arched push handle, casters & wine bottle. */
function buildBarCart(w: number, d: number, h: number): FurnitureMeshBundle {
  const wheelH = 0.06;
  const botY = 0.18;
  const topY = h - 0.12;
  const frameW = w - 0.06;
  const frameD = d - 0.04;
  const hx = frameW / 2;
  const hz = frameD / 2;

  const brassParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const topPostY = sx < 0 ? h - 0.02 : topY + 0.055;
      brassParts.push(createTubeBar([sx * hx, wheelH, sz * hz], [sx * hx, topPostY, sz * hz], 0.01, 10));
    }
  }
  brassParts.push(createTubeBar([-hx, h - 0.02, -hz], [-hx, h - 0.02, hz], 0.011, 10));

  for (const sy of [botY, topY, botY + 0.055, topY + 0.055]) {
    const r = sy === botY || sy === topY ? 0.0095 : 0.0055;
    brassParts.push(
      createTubeBar([-hx, sy, -hz], [hx, sy, -hz], r, 8),
      createTubeBar([-hx, sy, hz], [hx, sy, hz], r, 8),
      createTubeBar([-hx, sy, -hz], [-hx, sy, hz], r, 8),
      createTubeBar([hx, sy, -hz], [hx, sy, hz], r, 8),
    );
  }

  const glassParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: frameW - 0.012, h: 0.01, d: frameD - 0.012, bevel: 0.002 }), [0, botY, 0]),
    transformGeo(createBeveledSlab({ w: frameW - 0.012, h: 0.01, d: frameD - 0.012, bevel: 0.002 }), [0, topY, 0]),
  ];

  const wheelParts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      wheelParts.push(createTubeBar([sx * hx, 0.028, sz * hz], [sx * hx, wheelH + 0.005, sz * hz], 0.007, 8));
      const wh = new THREE.CylinderGeometry(0.026, 0.026, 0.016, 16);
      wh.rotateZ(Math.PI / 2);
      setVertexAO(wh, () => 0.88);
      wheelParts.push(transformGeo(wh, [sx * hx, 0.026, sz * hz]));
    }
  }

  const bPts = [
    new THREE.Vector2(0.003, 0),
    new THREE.Vector2(0.036, 0),
    new THREE.Vector2(0.036, 0.16),
    new THREE.Vector2(0.013, 0.21),
    new THREE.Vector2(0.013, 0.27),
    new THREE.Vector2(0.003, 0.27),
  ];
  const bottle = new THREE.LatheGeometry(bPts, 16);
  applyWorldUVs(bottle, 0.3);
  setVertexAO(bottle, () => 0.96);
  bottle.translate(-w * 0.14, topY + 0.006, -0.02);

  return {
    layers: [
      { slot: 'brass', geometry: mergeAndDispose(brassParts), role: { kind: 'mainMetal', finish: 'brass' } },
      { slot: 'glass', geometry: mergeAndDispose(glassParts), role: { kind: 'glass', color: '#cde0ea', opacity: 0.32 }, castShadow: false },
      { slot: 'wheels', geometry: mergeAndDispose(wheelParts), role: { kind: 'plinth', color: '#242629' } },
      { slot: 'bottle', geometry: bottle, role: { kind: 'fixedCeramic', color: '#264638' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.38 }],
  };
}

/** Mid-century walnut vinyl record cabinet (黑胶唱片柜) with upright LP sleeves & tabletop turntable. */
function buildRecordCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const legH = 0.22;
  const cabTopY = h - 0.09;
  const bodyH = cabTopY - legH;
  const board = 0.022;

  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: board, d, bevel: 0.005, tile }), [0, cabTopY - board / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: board, d, bevel: 0.005, tile, aoBottom: 0.22 }), [0, legH + board / 2, 0]),
    transformGeo(createBeveledSlab({ w: board, h: bodyH, d, bevel: 0.005, tile }), [-w / 2 + board / 2, legH + bodyH / 2, 0]),
    transformGeo(createBeveledSlab({ w: board, h: bodyH, d, bevel: 0.005, tile }), [w / 2 - board / 2, legH + bodyH / 2, 0]),
    transformGeo(createBeveledSlab({ w: w - board, h: bodyH - board, d: 0.016, bevel: 0.002, tile, tone: 0.88 }), [0, legH + bodyH / 2, -d / 2 + 0.01]),
    transformGeo(createBeveledSlab({ w: 0.016, h: bodyH - board * 2, d: d - 0.03, bevel: 0.003, tile }), [-w * 0.18, legH + bodyH / 2, 0]),
    transformGeo(createBeveledSlab({ w: 0.016, h: bodyH - board * 2, d: d - 0.03, bevel: 0.003, tile }), [w * 0.12, legH + bodyH / 2, 0]),
    transformGeo(createBeveledSlab({ w: w * 0.36, h: bodyH - board * 2 - 0.006, d: 0.018, bevel: 0.004, tile, tone: 1.04 }), [w * 0.31, legH + bodyH / 2, d / 2 - 0.012]),
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      woodParts.push(createTaperedLeg({ x: sx * (w / 2 - 0.08), z: sz * (d / 2 - 0.06), h: legH + 0.01, rTop: 0.02, rBottom: 0.012, splayX: sx * 0.1, splayZ: sz * 0.07 }));
    }
  }

  const sleevesA: THREE.BufferGeometry[] = [];
  const sleevesB: THREE.BufferGeometry[] = [];
  const lpY = legH + board + 0.165;
  for (let i = 0; i < 10; i++) {
    const x = -w / 2 + board + 0.035 + i * 0.024;
    if (Math.abs(x - -w * 0.18) < 0.02) continue;
    const lp = transformGeo(createBeveledSlab({ w: 0.008, h: 0.31, d: 0.31, bevel: 0.002 }), [x, lpY, 0.01], [0, 0, i % 4 === 0 ? -0.08 : 0]);
    if (i % 2 === 0) sleevesA.push(lp);
    else sleevesB.push(lp);
  }

  const ttX = -w * 0.16;
  const ttBase = transformGeo(createBeveledSlab({ w: 0.42, h: 0.042, d: 0.33, bevel: 0.006 }), [ttX, cabTopY + 0.021, 0]);
  const vinyl = transformGeo(createBeveledDisc({ rx: 0.142, rz: 0.142, h: 0.01, bevel: 0.003, seg: 28 }), [ttX - 0.035, cabTopY + 0.048, 0]);
  const blackParts: THREE.BufferGeometry[] = [ttBase, vinyl];

  const brassParts: THREE.BufferGeometry[] = [
    createKnobSphere(0.012, [w * 0.17, legH + bodyH * 0.56, d / 2 + 0.008], 1, 1, 0.75, 10),
    createTubeBar([ttX + 0.14, cabTopY + 0.056, -0.1], [ttX + 0.06, cabTopY + 0.056, 0.06], 0.0045, 8),
    transformGeo(createBeveledDisc({ rx: 0.045, rz: 0.045, h: 0.004, bevel: 0.001, seg: 18 }), [ttX - 0.035, cabTopY + 0.054, 0]),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'turntable', geometry: mergeAndDispose(blackParts), role: { kind: 'plinth', color: '#1d1f22' } },
      { slot: 'brass', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab68', finish: 'brass' } },
      { slot: 'lpsA', geometry: mergeAndDispose(sleevesA), role: { kind: 'fixedPainted', color: '#c66f53', roughness: 0.6 } },
      { slot: 'lpsB', geometry: mergeAndDispose(sleevesB), role: { kind: 'fixedPainted', color: '#58747c', roughness: 0.6 } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.44 }],
  };
}

/** Tall kitchen pantry hutch cabinet (高身餐具储物柜) with glass upper doors, china dishes, oak counter & lower shaker doors. */
function buildPantryCabinet(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'ash');
  const tile = woodTileMeters(preset);
  const oakTile = woodTileMeters('oak');
  const counterY = Math.min(0.86, h * 0.44);
  const plinthH = 0.08;
  const upperD = d * 0.84;
  const upperZ = -d / 2 + upperD / 2;
  const upperH = h - counterY;
  const board = 0.022;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w - 0.03, h: plinthH, d: d - 0.04, bevel: 0.004, tile, aoBottom: 0.25 }), [0, plinthH / 2, -0.01]),
    transformGeo(createBeveledSlab({ w, h: counterY - plinthH - 0.02, d: d - 0.02, bevel: 0.005, tile }), [0, plinthH + (counterY - plinthH - 0.02) / 2, -0.01]),
    transformGeo(createBeveledSlab({ w: board, h: upperH, d: upperD, bevel: 0.004, tile }), [-w / 2 + board / 2, counterY + upperH / 2, upperZ]),
    transformGeo(createBeveledSlab({ w: board, h: upperH, d: upperD, bevel: 0.004, tile }), [w / 2 - board / 2, counterY + upperH / 2, upperZ]),
    transformGeo(createBeveledSlab({ w: w + 0.03, h: 0.04, d: upperD + 0.03, bevel: 0.006, tile, tone: 1.03 }), [0, h - 0.02, upperZ + 0.01]),
    transformGeo(createBeveledSlab({ w: w - board, h: upperH, d: 0.016, bevel: 0.002, tile, tone: 0.92 }), [0, counterY + upperH / 2, -d / 2 + 0.01]),
  ];

  const dw = (w - 0.024) / 2;
  const lowDh = counterY - plinthH - 0.05;
  for (const sx of [-1, 1]) {
    const cx = sx * (dw / 2 + 0.004);
    bodyParts.push(
      transformGeo(createBeveledSlab({ w: dw - 0.006, h: lowDh, d: 0.02, bevel: 0.004, tile, tone: 1.03 }), [cx, plinthH + 0.015 + lowDh / 2, d / 2 - 0.008]),
    );
    const fz = upperZ + upperD / 2 - 0.008;
    const uh = upperH - 0.06;
    const uy = counterY + 0.02 + uh / 2;
    const fw = 0.042;
    bodyParts.push(
      transformGeo(createBeveledSlab({ w: fw, h: uh, d: 0.018, bevel: 0.003, tile, tone: 1.03 }), [cx - dw / 2 + fw / 2, uy, fz]),
      transformGeo(createBeveledSlab({ w: fw, h: uh, d: 0.018, bevel: 0.003, tile, tone: 1.03 }), [cx + dw / 2 - fw / 2, uy, fz]),
      transformGeo(createBeveledSlab({ w: dw - 0.006, h: fw, d: 0.018, bevel: 0.003, tile, tone: 1.03 }), [cx, counterY + 0.02 + fw / 2, fz]),
      transformGeo(createBeveledSlab({ w: dw - 0.006, h: fw, d: 0.018, bevel: 0.003, tile, tone: 1.03 }), [cx, h - 0.04 - fw / 2, fz]),
    );
  }
  const dishParts: THREE.BufferGeometry[] = [];
  for (const frac of [0.34, 0.66]) {
    const sy = counterY + upperH * frac;
    bodyParts.push(transformGeo(createBeveledSlab({ w: w - board * 2, h: 0.018, d: upperD - 0.05, bevel: 0.003, tile }), [0, sy, upperZ]));
    for (let k = 0; k < 3; k++) {
      dishParts.push(transformGeo(createBeveledDisc({ rx: 0.11, rz: 0.11, h: 0.016, bevel: 0.004, seg: 20 }), [-w * 0.22, sy + 0.017 + k * 0.018, upperZ]));
    }
    dishParts.push(transformGeo(createBeveledDisc({ rx: 0.08, rz: 0.08, h: 0.065, bevel: 0.012, seg: 20 }), [w * 0.2, sy + 0.04, upperZ]));
  }

  const oakCounter = transformGeo(createBeveledSlab({ w: w + 0.02, h: 0.028, d: d + 0.018, bevel: 0.006, tile: oakTile }), [0, counterY, 0.004]);
  const glassParts: THREE.BufferGeometry[] = [-1, 1].map((sx) =>
    transformGeo(createBeveledSlab({ w: dw - 0.07, h: upperH - 0.12, d: 0.006, bevel: 0.001 }), [sx * (dw / 2 + 0.004), counterY + 0.02 + (upperH - 0.06) / 2, upperZ + upperD / 2 - 0.008]),
  );
  const brassParts: THREE.BufferGeometry[] = [
    createKnobSphere(0.011, [-0.036, counterY - 0.12, d / 2 + 0.012], 1, 1, 0.75, 10),
    createKnobSphere(0.011, [0.036, counterY - 0.12, d / 2 + 0.012], 1, 1, 0.75, 10),
    createKnobSphere(0.011, [-0.036, counterY + 0.14, upperZ + upperD / 2 + 0.012], 1, 1, 0.75, 10),
    createKnobSphere(0.011, [0.036, counterY + 0.14, upperZ + upperD / 2 + 0.012], 1, 1, 0.75, 10),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: painted ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'counter', geometry: oakCounter, role: { kind: 'fixedWood', color: '#c49a6c', preset: 'oak' } },
      { slot: 'glass', geometry: mergeAndDispose(glassParts), role: { kind: 'glass', color: '#d4e4ee', opacity: 0.26 }, castShadow: false },
      { slot: 'dishes', geometry: mergeAndDispose(dishParts), role: { kind: 'fixedCeramic', color: '#f3efe6' } },
      { slot: 'hardware', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#c8ab68', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.48 }],
  };
}

/** Entryway shoe bench with padded linen seat & 3 pull-out woven rattan baskets (入户换鞋长凳). */
function buildEntryBenchRack(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const fabTile = fabricTileMeters('linen');
  const cushH = 0.072;
  const benchH = h - cushH;
  const board = 0.024;
  const bays = 3;
  const bayW = (w - board * (bays + 1)) / bays;

  const woodParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: board, d, bevel: 0.005, tile }), [0, benchH - board / 2, 0]),
    transformGeo(createBeveledSlab({ w, h: board, d, bevel: 0.005, tile, aoBottom: 0.24 }), [0, 0.055, 0]),
    transformGeo(createBeveledSlab({ w: w - board, h: benchH - 0.06, d: 0.016, bevel: 0.002, tile, tone: 0.9 }), [0, 0.055 + (benchH - 0.06) / 2, -d / 2 + 0.01]),
  ];
  for (let i = 0; i <= bays; i++) {
    const x = -w / 2 + board / 2 + i * (bayW + board);
    const isOuter = i === 0 || i === bays;
    woodParts.push(
      transformGeo(createBeveledSlab({ w: board, h: isOuter ? benchH : benchH - 0.06, d, bevel: 0.004, tile, aoBottom: 0.24 }), [x, isOuter ? benchH / 2 : 0.055 + (benchH - 0.06) / 2, 0]),
    );
  }

  const cushion = transformGeo(
    createSculptedCushion({ w: w - 0.01, h: cushH, d: d - 0.01, r: 0.028, topCrown: 0.014, tile: fabTile, seg: [12, 4, 6] }),
    [0, h - cushH / 2, 0],
  );

  const basketParts: THREE.BufferGeometry[] = [];
  const handleParts: THREE.BufferGeometry[] = [];
  const bh = benchH - 0.06 - board * 1.4;
  for (let i = 0; i < bays; i++) {
    const cx = -w / 2 + board + bayW / 2 + i * (bayW + board);
    const cy = 0.068 + bh / 2;
    basketParts.push(transformGeo(createBeveledSlab({ w: bayW - 0.018, h: bh - 0.014, d: d - 0.032, bevel: 0.014, tile: fabricTileMeters('boucle'), aoBottom: 0.2 }), [cx, cy, 0.006]));
    handleParts.push(drawerPull([cx - 0.038, cy + bh * 0.22, d / 2 - 0.002], [cx + 0.038, cy + bh * 0.22, d / 2 - 0.002], 0.0055, 8));
  }

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'cushion', geometry: cushion, role: { kind: 'fixedFabric', color: '#e6ded0', preset: 'linen' } },
      { slot: 'baskets', geometry: mergeAndDispose(basketParts), role: { kind: 'fixedFabric', color: '#bfa27a', preset: 'boucle' } },
      { slot: 'handles', geometry: mergeAndDispose(handleParts), role: { kind: 'fixedMetal', color: '#c8ab68', finish: 'brass' } },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.16, d: d + 0.16, opacity: 0.44 }],
  };
}

/** Mid-century architectural glass coffee table on interlocking walnut X-trestle legs (玻璃茶几). */
function buildGlassCoffeeTable(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'walnut');
  const tile = woodTileMeters(preset);
  const topT = 0.016;
  const baseH = h - topT;

  const woodParts: THREE.BufferGeometry[] = [
    createTubeBar([-w * 0.34, 0.02, -d * 0.3], [w * 0.34, baseH - 0.01, d * 0.26], 0.028, 14),
    createTubeBar([-w * 0.34, baseH - 0.01, d * 0.26], [w * 0.34, 0.02, -d * 0.3], 0.028, 14),
    createTubeBar([-w * 0.34, 0.02, d * 0.3], [w * 0.34, baseH - 0.01, -d * 0.26], 0.028, 14),
    createTubeBar([-w * 0.34, baseH - 0.01, -d * 0.26], [w * 0.34, 0.02, d * 0.3], 0.028, 14),
    transformGeo(createBeveledSlab({ w: w * 0.74, h: 0.032, d: 0.042, bevel: 0.008, tile }), [0, baseH - 0.016, -d * 0.25]),
    transformGeo(createBeveledSlab({ w: w * 0.74, h: 0.032, d: 0.042, bevel: 0.008, tile }), [0, baseH - 0.016, d * 0.25]),
    transformGeo(createBeveledSlab({ w: 0.11, h: 0.06, d: 0.11, bevel: 0.012, tile }), [0, baseH * 0.48, 0]),
  ];

  const glassTop = transformGeo(
    createBeveledSlab({ w, h: topT, d, bevel: 0.006 }),
    [0, h - topT / 2, 0],
  );

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.42 } : { kind: 'mainWood', preset } },
      { slot: 'glass', geometry: glassTop, role: { kind: 'glass', color: '#cde2ec', opacity: 0.34 }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.38 }],
  };
}

/** Solid oak tripod artist studio easel with stretched painting canvas (实木落地画架). */
function buildEaselStand(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const preset = woodPresetForHex(color, 'oak');
  const tile = woodTileMeters(preset);
  const footX = w * 0.44;
  const frontZ = d * 0.22;
  const rearZ = -d * 0.46;
  const topZ = -d * 0.08;
  const trayY = h * 0.44;

  const woodParts: THREE.BufferGeometry[] = [
    createTubeBar([-footX, 0.01, frontZ], [-0.03, h, topZ], 0.016, 10),
    createTubeBar([footX, 0.01, frontZ], [0.03, h, topZ], 0.016, 10),
    createTubeBar([0, 0.34, frontZ - 0.05], [0, h, topZ], 0.016, 10),
    createTubeBar([0, 0.01, rearZ], [0, h - 0.14, topZ - 0.02], 0.016, 10),
    createTubeBar([-footX * 0.78, 0.34, frontZ - 0.05], [footX * 0.78, 0.34, frontZ - 0.05], 0.014, 8),
    createTubeBar([0, 0.42, frontZ - 0.07], [0, 0.42, rearZ * 0.7], 0.011, 8),
    transformGeo(createBeveledSlab({ w: w * 0.96, h: 0.028, d: 0.068, bevel: 0.005, tile }), [0, trayY, frontZ * 0.56]),
    transformGeo(createBeveledSlab({ w: 0.09, h: 0.045, d: 0.052, bevel: 0.005, tile }), [0, trayY + 0.68, topZ + 0.06]),
  ];

  const cw = w * 0.84;
  const ch = 0.64;
  const canvasTilt = -0.17;
  const canvasCenterY = trayY + ch / 2 + 0.018;
  const canvasZ = frontZ * 0.52 - 0.01;
  const canvasGeo = transformGeo(
    createBeveledSlab({ w: cw, h: ch, d: 0.022, bevel: 0.004, tile: fabricTileMeters('linen') }),
    [0, canvasCenterY, canvasZ],
    [canvasTilt, 0, 0],
  );
  const paintA = transformGeo(
    createBeveledSlab({ w: cw * 0.42, h: ch * 0.38, d: 0.004, bevel: 0.001 }),
    [-cw * 0.14, canvasCenterY + ch * 0.12, canvasZ + 0.016],
    [canvasTilt, 0, 0],
  );
  const paintB = transformGeo(
    createBeveledSlab({ w: cw * 0.52, h: ch * 0.26, d: 0.004, bevel: 0.001 }),
    [cw * 0.1, canvasCenterY - ch * 0.14, canvasZ + 0.007],
    [canvasTilt, 0, 0],
  );

  return {
    layers: [
      { slot: 'wood', geometry: mergeAndDispose(woodParts), role: isPaintedChalk(color) ? { kind: 'mainPainted', roughness: 0.44 } : { kind: 'mainWood', preset } },
      { slot: 'canvas', geometry: canvasGeo, role: { kind: 'fixedFabric', color: '#f4efe5', preset: 'linen' } },
      { slot: 'artA', geometry: paintA, role: { kind: 'fixedPainted', color: '#c47c58', roughness: 0.72 } },
      { slot: 'artB', geometry: paintB, role: { kind: 'fixedPainted', color: '#70877f', roughness: 0.72 } },
    ],
    shadows: [{ x: 0, z: -0.06, w: w + 0.16, d: d + 0.16, opacity: 0.36 }],
  };
}

/** Articulated swing-arm architect desk lamp (护眼折叠台灯) with weighted round base, twin spring booms & conical shade. */
function buildDeskLamp(w: number, d: number, h: number): FurnitureMeshBundle {
  const baseR = Math.min(w, d) * 0.46;
  const baseZ = -d * 0.26;
  const elbowY = h * 0.54;
  const elbowZ = -d * 0.44;
  const topY = h * 0.94;
  const topZ = d * 0.04;
  const headY = h * 0.78;
  const headZ = d * 0.24;

  const bodyParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledDisc({ rx: baseR, rz: baseR, h: 0.024, bevel: 0.006, seg: 28, aoBottom: 0.24 }), [0, 0.012, baseZ]),
    createTubeBar([-0.014, 0.03, baseZ], [-0.014, elbowY, elbowZ], 0.0055, 8),
    createTubeBar([0.014, 0.03, baseZ], [0.014, elbowY, elbowZ], 0.0055, 8),
    createTubeBar([0, elbowY, elbowZ], [0, topY, topZ], 0.0065, 8),
    createTubeBar([0, topY, topZ], [0, headY + 0.06, headZ - 0.02], 0.0065, 8),
  ];
  const shade = new THREE.CylinderGeometry(0.028, 0.072, 0.125, 24);
  applyWorldUVs(shade, 0.4);
  setVertexAO(shade, (_x, y) => 0.88 + 0.1 * ((y + 0.062) / 0.125));
  bodyParts.push(transformGeo(shade, [0, headY, headZ], [-0.42, 0, 0]));

  const brassParts: THREE.BufferGeometry[] = [
    createKnobSphere(0.014, [0, 0.03, baseZ], 1.2, 1, 1, 10),
    createKnobSphere(0.015, [0, elbowY, elbowZ], 1.3, 1, 1, 10),
    createKnobSphere(0.013, [0, topY, topZ], 1.2, 1, 1, 10),
    createKnobSphere(0.014, [0, headY + 0.06, headZ - 0.02], 1, 1, 1, 10),
  ];
  const bulb = createKnobSphere(0.032, [0, headY - 0.042, headZ + 0.018], 1, 0.85, 1, 14);

  return {
    layers: [
      { slot: 'body', geometry: mergeAndDispose(bodyParts), role: { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'brass', geometry: mergeAndDispose(brassParts), role: { kind: 'fixedMetal', color: '#cfb06a', finish: 'brass' } },
      { slot: 'bulb', geometry: bulb, role: { kind: 'mainShade' }, castShadow: false },
    ],
    shadows: [{ x: 0, z: baseZ, w: baseR * 2.5, d: baseR * 2.5, opacity: 0.36 }],
  };
}

/** Rimless glass planted aquarium on flush modern cabinet (生态鱼缸柜) with aquascape rocks, plants & LED light bar. */
function buildAquariumStand(w: number, d: number, h: number, color: string): FurnitureMeshBundle {
  const cabH = Math.min(0.78, h * 0.58);
  const tankH = Math.min(0.46, h - cabH - 0.08);
  const tankY = cabH;
  const glassT = 0.008;

  const cabParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w, h: cabH, d: d - 0.018, bevel: 0.006, aoBottom: 0.24 }), [0, cabH / 2, -0.009]),
    transformGeo(createBeveledSlab({ w: w / 2 - 0.012, h: cabH - 0.03, d: 0.018, bevel: 0.004, tone: 1.03 }), [-w / 4, cabH / 2, d / 2 - 0.008]),
    transformGeo(createBeveledSlab({ w: w / 2 - 0.012, h: cabH - 0.03, d: 0.018, bevel: 0.004, tone: 1.03 }), [w / 4, cabH / 2, d / 2 - 0.008]),
  ];

  const waterParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w - 0.02, h: tankH * 0.88, d: d - 0.02, bevel: 0.002 }), [0, tankY + tankH * 0.44 + 0.006, 0]),
    transformGeo(createBeveledSlab({ w, h: tankH, d: glassT, bevel: 0.001 }), [0, tankY + tankH / 2, d / 2 - glassT / 2]),
    transformGeo(createBeveledSlab({ w, h: tankH, d: glassT, bevel: 0.001 }), [0, tankY + tankH / 2, -d / 2 + glassT / 2]),
  ];

  const sandGeo = transformGeo(
    createBeveledSlab({ w: w - 0.032, h: 0.055, d: d - 0.032, bevel: 0.008 }),
    [0, tankY + 0.028, 0],
  );

  const rockParts: THREE.BufferGeometry[] = [
    createKnobSphere(0.075, [-w * 0.2, tankY + 0.085, -0.04], 1.35, 0.9, 1.05, 10),
    createKnobSphere(0.055, [-w * 0.06, tankY + 0.07, 0.02], 1.2, 0.78, 0.9, 10),
    createKnobSphere(0.065, [w * 0.24, tankY + 0.08, -0.05], 1.15, 0.95, 0.95, 10),
  ];

  const plantParts: THREE.BufferGeometry[] = [];
  const stems: [number, number, number][] = [
    [-w * 0.34, -0.06, 0.24],
    [-w * 0.28, -0.08, 0.28],
    [w * 0.14, -0.07, 0.22],
    [w * 0.3, -0.05, 0.26],
    [w * 0.35, -0.02, 0.19],
  ];
  for (const [px, pz, ph] of stems) {
    plantParts.push(
      createTubeBar([px, tankY + 0.04, pz], [px + 0.015, tankY + 0.04 + ph, pz], 0.009, 6),
      createKnobSphere(0.032, [px + 0.012, tankY + 0.04 + ph * 0.78, pz], 0.9, 1.8, 0.7, 8),
      createKnobSphere(0.028, [px - 0.01, tankY + 0.04 + ph * 0.55, pz + 0.01], 0.85, 1.6, 0.7, 8),
    );
  }

  const lightY = tankY + tankH + 0.07;
  const lightParts: THREE.BufferGeometry[] = [
    transformGeo(createBeveledSlab({ w: w * 0.86, h: 0.016, d: 0.085, bevel: 0.004 }), [0, lightY, 0]),
    createTubeBar([-w * 0.44, tankY + tankH - 0.01, 0], [-w * 0.44, lightY, 0], 0.006, 8),
    createTubeBar([w * 0.44, tankY + tankH - 0.01, 0], [w * 0.44, lightY, 0], 0.006, 8),
  ];

  const painted = isPaintedChalk(color);
  return {
    layers: [
      { slot: 'cabinet', geometry: mergeAndDispose(cabParts), role: painted ? { kind: 'mainPainted', roughness: 0.4 } : { kind: 'mainMetal', finish: 'powder' } },
      { slot: 'sand', geometry: sandGeo, role: { kind: 'fixedFabric', color: '#d8ccb4', preset: 'linen' } },
      { slot: 'rocks', geometry: mergeAndDispose(rockParts), role: { kind: 'fixedPainted', color: '#585c62', roughness: 0.78 } },
      { slot: 'plants', geometry: mergeAndDispose(plantParts), role: { kind: 'fixedPainted', color: '#4c8c5a', roughness: 0.65 } },
      { slot: 'light', geometry: mergeAndDispose(lightParts), role: { kind: 'fixedMetal', color: '#cfd4da', finish: 'brushed' } },
      { slot: 'water', geometry: mergeAndDispose(waterParts), role: { kind: 'glass', color: '#78cbe0', opacity: 0.34 }, castShadow: false },
    ],
    shadows: [{ x: 0, z: 0, w: w + 0.18, d: d + 0.18, opacity: 0.48 }],
  };
}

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
    case 'sofaU':
      return buildSofaU(w, d, h);
    case 'ottoman':
      return buildOttoman(w, d, h);
    case 'pouffeRound':
      return buildPouffeRound(w, d, h);
    case 'loungeChair':
      return buildLoungeChair(w, d, h);
    case 'recliner':
      return buildRecliner(w, d, h);
    case 'rockingChair':
      return buildRockingChair(w, d, h);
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
    case 'canopyBed':
      return buildCanopyBed(w, d, h, color);
    case 'bunkBed':
      return buildBunkBed(w, d, h, color);
    case 'loftBed':
      return buildLoftBed(w, d, h, color);
    case 'crib':
      return buildCrib(w, d, h, color);
    case 'changingTable':
      return buildChangingTable(w, d, h, color);
    case 'bedHigh':
      return buildBedHigh(w, d, h);
    case 'daybed':
      return buildDaybed(w, d, h);
    case 'bedside':
      return buildDrawers(w, d, h, 0.12, 1, color);
    case 'dressingTable':
      return buildDressingTable(w, d, h, color);
    case 'vanityStool':
      return buildVanityStool(w, d, h);
    case 'diningTable':
      return buildDiningTable(w, d, h, color);
    case 'extendableTable':
      return buildExtendableTable(w, d, h, color);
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
    case 'cSideTable':
      return buildCSideTable(w, d, h, color);
    case 'mahjongTable':
      return buildMahjongTable(w, d, h);
    case 'consoleTable':
      return buildConsoleTable(w, d, h, color);
    case 'desk':
      return buildDesk(w, d, h, color);
    case 'studyDeskHutch':
      return buildStudyDeskHutch(w, d, h, color);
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
    case 'highChair':
      return buildHighChair(w, d, h);
    case 'officeChair':
      return buildOfficeChair(w, d, h);
    case 'gamingChair':
      return buildGamingChair(w, d, h);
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
    case 'garmentRack':
      return buildGarmentRack(w, d, h, color);
    case 'drawers':
      return buildDrawers(w, d, h, 0.1, w > 1.1 ? 2 : 1, color);
    case 'sideboard':
      return buildSideboard(w, d, h, doors, color);
    case 'tvBench':
      return buildTvBench(w, d, h, color);
    case 'tvBenchShelf':
      return buildTvBenchShelf(w, d, h, color);
    case 'bookcase':
      return buildBookcase(w, d, h, shelves, color);
    case 'bookcaseCube':
      return buildBookcaseCube(w, d, h, color);
    case 'ladderShelf':
      return buildLadderShelf(w, d, h, color);
    case 'fileCabinet':
      return buildFileCabinet(w, d, h, color);
    case 'laundryHamper':
      return buildLaundryHamper(w, d, h, color);
    case 'toyStorage':
      return buildToyStorage(w, d, h, color);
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
    case 'roomDivider':
      return buildRoomDivider(w, d, h, color);
    case 'fireplaceMantel':
      return buildFireplaceMantel(w, d, h, color);
    case 'uprightPiano':
      return buildUprightPiano(w, d, h);
    case 'catTree':
      return buildCatTree(w, d, h);
    case 'treadmill':
      return buildTreadmill(w, d, h);
    case 'exerciseBike':
      return buildExerciseBike(w, d, h);
    case 'teaTable':
      return buildTeaTable(w, d, h, color);
    case 'hangingChair':
      return buildHangingChair(w, d, h);
    case 'storageBed':
      return buildStorageBed(w, d, h);
    case 'banquette':
      return buildBanquette(w, d, h);
    case 'shoeRack':
      return buildShoeRack(w, d, h, color);
    case 'dryingRack':
      return buildDryingRack(w, d, h);
    case 'sofaBed':
      return buildSofaBed(w, d, h);
    case 'tatami':
      return buildTatami(w, d, h, color);
    case 'foldingChair':
      return buildFoldingChair(w, d, h, color);
    case 'stepStool':
      return buildStepStool(w, d, h, color);
    case 'plantStand':
      return buildPlantStand(w, d, h, color);
    case 'petBed':
      return buildPetBed(w, d, h);
    case 'dogCrate':
      return buildDogCrate(w, d, h, color);
    case 'litterCabinet':
      return buildLitterCabinet(w, d, h, color);
    case 'petFeeder':
      return buildPetFeeder(w, d, h, color);
    case 'storageOttoman':
      return buildStorageOttoman(w, d, h);
    case 'cornerShelf':
      return buildCornerShelf(w, d, h, color);
    case 'playTent':
      return buildPlayTent(w, d, h);
    case 'tvWallUnit':
      return buildTvWallUnit(w, d, h, color);
    case 'marbleCoffeeTable':
      return buildMarbleCoffeeTable(w, d, h, color);
    case 'ironingBoard':
      return buildIroningBoard(w, d, h);
    case 'rockingHorse':
      return buildRockingHorse(w, d, h, color);
    case 'poolTable':
      return buildPoolTable(w, d, h, color);
    case 'playpen':
      return buildPlaypen(w, d, h, color);
    case 'modularSofa':
      return buildModularSofa(w, d, h);
    case 'swivelChair':
      return buildSwivelChair(w, d, h);
    case 'trundleBed':
      return buildTrundleBed(w, d, h, color);
    case 'kidsTableSet':
      return buildKidsTableSet(w, d, h, color);
    case 'barCart':
      return buildBarCart(w, d, h);
    case 'recordCabinet':
      return buildRecordCabinet(w, d, h, color);
    case 'pantryCabinet':
      return buildPantryCabinet(w, d, h, color);
    case 'entryBenchRack':
      return buildEntryBenchRack(w, d, h, color);
    case 'glassCoffeeTable':
      return buildGlassCoffeeTable(w, d, h, color);
    case 'easelStand':
      return buildEaselStand(w, d, h, color);
    case 'deskLamp':
      return buildDeskLamp(w, d, h);
    case 'aquariumStand':
      return buildAquariumStand(w, d, h, color);
    case 'rug':
      return buildRug(w, d, h);
    case 'roundRug':
      return buildRoundRug(w, d, h);
  }
}
