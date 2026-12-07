import * as THREE from 'three';
import type { FurnitureItem } from '../types/scene';

/**
 * Bed frames from the catalogue come without a mattress (bare slats). For
 * those, the 3D view lays a generic mattress on the slatted deck, found by
 * probing the loaded model from above.
 */

// any bed or day-bed…
const FRAME = /\bbed\b|day-?bed|daybed/i;
// …except those that come with a mattress or cushions, and things that are
// only for a bed (covers, boxes, bases, linen, furniture beside it)
const NOT_FRAME =
  /mattress|cover|sofa|chair-bed|bedside|^(upholstered )?(bed )?storage box|^(slatted )?bed base|tray|tent|accessor|(pet|dog|cat) bed|pocket|colch|linen|rail|guard|canopy|slats|\blegs?\b|underbed/i;
// beds with a second deck below the first, hidden under it from above
const TWO_DECKS = /bunk/i;

/** a bare bed frame that should get a mattress */
export function isBedFrame(f: Pick<FurnitureItem, 'type' | 'source'>): boolean {
  return f.source !== 'appliance' && FRAME.test(f.type) && !NOT_FRAME.test(f.type);
}

/** whether to draw a mattress on this item (on by default for bed frames) */
export function showsMattress(f: Pick<FurnitureItem, 'type' | 'source' | 'mattress'>): boolean {
  return f.mattress ?? isBedFrame(f);
}

/** whether to also look for a lower deck (bunk beds) */
export const hasLowerDeck = (f: Pick<FurnitureItem, 'type'>) => TWO_DECKS.test(f.type);

export const MATTRESS_THICKNESS = 0.18;

/** the deck a mattress lies on, in the model's local frame (y-up, metres) */
export interface BedDeck {
  /** centre of the deck rectangle */
  x: number;
  z: number;
  width: number;
  depth: number;
  /** height of the deck's top surface */
  y: number;
}

/**
 * Top-surface height map of a model seen from above: for each `cell`-sized
 * square, the highest point of any triangle over its centre (-1 = nothing).
 * One pass over the triangles, so a detailed model costs milliseconds where
 * casting a ray per probe would take seconds.
 */
function heightMap(model: THREE.Object3D, toModel: THREE.Matrix4, box: THREE.Box3, cell: number, maxY: number) {
  const nx = Math.max(1, Math.ceil((box.max.x - box.min.x) / cell));
  const nz = Math.max(1, Math.ceil((box.max.z - box.min.z) / cell));
  const h = new Float32Array(nx * nz).fill(-1);
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    m.multiplyMatrices(toModel, mesh.matrixWorld);
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) return;
    // vertices in model space, as cell coordinates
    const xs = new Float32Array(pos.count);
    const ys = new Float32Array(pos.count);
    const zs = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      xs[i] = (v.x - box.min.x) / cell - 0.5;
      ys[i] = v.y;
      zs[i] = (v.z - box.min.z) / cell - 0.5;
    }
    const index = mesh.geometry.getIndex();
    const tris = index ? index.count / 3 : pos.count / 3;
    for (let t = 0; t < tris; t++) {
      const a = index ? index.getX(t * 3) : t * 3;
      const b = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const c = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      if (Math.max(ys[a], ys[b], ys[c]) > maxY) continue; // above the cap: looking under it
      const ax = xs[a], az = zs[a], bx = xs[b], bz = zs[b], cx = xs[c], cz = zs[c];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue; // vertical face: no top surface
      const invDet = 1 / det;
      const bzcz = bz - cz;
      const cxbx = cx - bx;
      const czaz = cz - az;
      const axcx = ax - cx;
      const ya = ys[a], yb = ys[b], yc = ys[c];
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
      const i1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx)));
      const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz)));
      const j1 = Math.min(nz - 1, Math.floor(Math.max(az, bz, cz)));
      for (let i = i0; i <= i1; i++) {
        const dx = i - cx;
        const l1x = bzcz * dx;
        const l2x = czaz * dx;
        const rowOff = i * nz;
        for (let j = j0; j <= j1; j++) {
          const dz = j - cz;
          const l1 = (l1x + cxbx * dz) * invDet;
          if (l1 < -1e-6) continue;
          const l2 = (l2x + axcx * dz) * invDet;
          if (l2 < -1e-6 || l1 + l2 > 1 + 1e-6) continue;
          const y = l1 * ya + l2 * yb + (1 - l1 - l2) * yc;
          const k = rowOff + j;
          if (y > h[k]) h[k] = y;
        }
      }
    }
  });
  return { h, nx, nz };
}

/** highest deck looked for: loft and bunk beds sleep up to ~1.6 m */
const MAX_DECK = 2;

/**
 * Find the sleeping deck of a bed model from above: the most common surface
 * height between 8 cm and 2 m (loft beds) (slats, or a solid base), then, walking out
 * from its centre, the rails / headboard / footboard that stand higher bound
 * it. The floor showing between slats is lower and is skipped.
 */
export function findBedDeck(model: THREE.Object3D, cell = 0.01, maxY = Infinity): BedDeck | null {
  // work in the model's own frame, whether or not it is already placed in the scene
  model.updateMatrixWorld(true);
  const toModel = model.matrixWorld.clone().invert();
  const box = new THREE.Box3().setFromObject(model).applyMatrix4(toModel);
  if (box.isEmpty()) return null;
  const { h, nx, nz } = heightMap(model, toModel, box, cell, maxY);
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= nz ? -2 : h[i * nz + j]);
  // 2 cm histogram of candidate deck heights; the fullest bin (with neighbours) wins
  const bins = new Map<number, number>();
  for (const y of h) {
    if (y < 0.08 || y > MAX_DECK) continue;
    const b = Math.round(y / 0.02);
    bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  if (!bins.size) return null;
  const score = (b: number) => (bins.get(b) ?? 0) + (bins.get(b - 1) ?? 0) + (bins.get(b + 1) ?? 0);
  const best = [...bins.keys()].reduce((a, b) => (score(b) > score(a) ? b : a));
  const onDeck = (y: number) => Math.abs(y - best * 0.02) <= 0.03;
  let n = 0, si = 0, sj = 0, y = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const v = h[i * nz + j];
      if (!onDeck(v)) continue;
      n++;
      si += i;
      sj += j;
      y = Math.max(y, v);
    }
  }
  if (n * cell * cell < 0.3) return null; // too small to sleep on
  const ci = Math.round(si / n);
  const cj = Math.round(sj / n);
  // walk from (i, j) along (di, dj) until something higher blocks; with no rail,
  // stop just past the last cell still on the deck
  const edge = (i: number, j: number, di: number, dj: number) => {
    let last = 0;
    for (let t = 0; ; t++) {
      const v = at(i + di * t, j + dj * t);
      if (v === -2) return last;
      if (v > y + 0.03) return t;
      if (onDeck(v)) last = t + 1;
    }
  };
  const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const offs = [-0.25, 0, 0.25];
  const lines = (len: number) => offs.map((o) => Math.round(o * len));
  const left = median(lines(nz).map((o) => edge(ci, cj + o, -1, 0)));
  const right = median(lines(nz).map((o) => edge(ci, cj + o, 1, 0)));
  const back = median(lines(nx).map((o) => edge(ci + o, cj, 0, -1)));
  const front = median(lines(nx).map((o) => edge(ci + o, cj, 0, 1)));
  // cell index i covers [i, i+1) cells from box.min; the walk counts whole cells
  const minX = box.min.x + (ci - left + 1) * cell;
  const maxX = box.min.x + (ci + right) * cell;
  const minZ = box.min.z + (cj - back + 1) * cell;
  const maxZ = box.min.z + (cj + front) * cell;
  // the mattress sits inside the frame, a little inset
  const width = maxX - minX - 0.01;
  const depth = maxZ - minZ - 0.01;
  if (Math.min(width, depth) < 0.5 || Math.max(width, depth) < 0.9) return null; // day-beds lie along x
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, width, depth, y };
}

/**
 * Every deck to put a mattress on: the top one and, for a bunk bed, the one
 * under it (found by ignoring everything from just below the top deck up).
 */
export function findBedDecks(model: THREE.Object3D, lower: boolean): BedDeck[] {
  const top = findBedDeck(model);
  if (!top) return [];
  const below = lower && top.y > 0.6 ? findBedDeck(model, 0.01, top.y - 0.25) : null;
  return below ? [top, below] : [top];
}
