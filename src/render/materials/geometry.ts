import * as THREE from 'three';

/**
 * Geometry analysis for the material bake, in the furniture item's own space
 * (metres, Y up, origin at the bottom centre of the footprint).
 *
 * - Parts: triangles connected through shared corners (positions welded at
 *   0.1 mm). Each part gets its wood grain axis (its longest extent: a table
 *   top along its length, legs vertically, an apron along its run) and a random
 *   offset so neighbouring boards do not repeat the same grain.
 * - Legs: on upholstered items, small parts standing on the floor keep their
 *   original material (they are wood, metal or plastic, not fabric).
 * - Sharp edges: for the optional bevel highlight, each triangle edge whose
 *   neighbour turns by more than 40° records that neighbour's normal.
 *
 * The geometry itself is never changed: the analysis feeds a separate
 * non-indexed copy used only by the bake.
 */
export interface BakePart {
  geometry: THREE.BufferGeometry;
  /** mesh → item space */
  matrix: THREE.Matrix4;
}

export interface BakeGeometry {
  /** non-indexed, item space, with the bake's extra attributes */
  geometry: THREE.BufferGeometry;
  /** surface area, m² */
  area: number;
  /** parts found / parts treated as legs */
  parts: number;
  legs: number;
}

const WELD = 1e4; // 0.1 mm

export interface AnalyseOptions {
  /** upholstered product: small parts on the floor are legs */
  softItem: boolean;
  /** item height, metres (for the leg test) */
  itemHeight: number;
}

/** Union-find over welded vertex ids */
class Parts {
  parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(i: number): number {
    while (this.parent[i] !== i) {
      this.parent[i] = this.parent[this.parent[i]];
      i = this.parent[i];
    }
    return i;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

/** a deterministic 0..1 hash of an integer */
function hash01(n: number) {
  let x = (n * 2654435761) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 2246822507) >>> 0;
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

/**
 * Builds the bake geometry for every mesh that uses one material.
 * `withUv` false: the meshes have no UVs (the caller uses box projection instead).
 */
export function analyse(parts: BakePart[], opts: AnalyseOptions): BakeGeometry {
  // gather triangles in item space
  const pos: number[] = [];
  const nrm: number[] = [];
  const tan: number[] = [];
  const uvs: number[] = [];
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  for (const { geometry: g, matrix } of parts) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const t = g.getAttribute('tangent');
    const uv = g.getAttribute('uv');
    const idx = g.index;
    const count = idx ? idx.count : p.count;
    nm.getNormalMatrix(matrix);
    const flip = matrix.determinant() < 0;
    const tanFlip = flip ? -1 : 1;
    for (let k = 0; k < count; k += 3) {
      const i0 = idx ? idx.getX(k) : k;
      let i1 = idx ? idx.getX(k + 1) : k + 1;
      let i2 = idx ? idx.getX(k + 2) : k + 2;
      // keep the winding when the mesh is mirrored
      if (flip) {
        const tmp = i1;
        i1 = i2;
        i2 = tmp;
      }
      for (let c = 0; c < 3; c++) {
        const i = c === 0 ? i0 : c === 1 ? i1 : i2;
        v.fromBufferAttribute(p, i).applyMatrix4(matrix);
        pos.push(v.x, v.y, v.z);
        if (n) v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
        else v.set(0, 0, 0);
        nrm.push(v.x, v.y, v.z);
        if (t) {
          v.set(t.getX(i), t.getY(i), t.getZ(i)).transformDirection(matrix);
          tan.push(v.x, v.y, v.z, (t.getW(i) || 1) * tanFlip);
        } else tan.push(1, 0, 0, 1);
        if (uv) uvs.push(uv.getX(i), uv.getY(i));
        else uvs.push(0, 0);
      }
    }
  }
  const nv = pos.length / 3;
  const ntri = nv / 3;

  // weld corners by position
  const ids = new Int32Array(nv);
  const keys = new Map<string, number>();
  for (let i = 0; i < nv; i++) {
    const key = `${Math.round(pos[3 * i] * WELD)},${Math.round(pos[3 * i + 1] * WELD)},${Math.round(pos[3 * i + 2] * WELD)}`;
    let id = keys.get(key);
    if (id === undefined) keys.set(key, (id = keys.size));
    ids[i] = id;
  }
  const uf = new Parts(keys.size);
  for (let t = 0; t < ntri; t++) {
    uf.union(ids[3 * t], ids[3 * t + 1]);
    uf.union(ids[3 * t], ids[3 * t + 2]);
  }

  // per part: bounds and area
  const boxes = new Map<number, THREE.Box3>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceN = new Float32Array(ntri * 3);
  let area = 0;
  const altitudes = new Float32Array(nv);
  for (let t = 0; t < ntri; t++) {
    const o = 9 * t;
    a.set(pos[o], pos[o + 1], pos[o + 2]);
    b.set(pos[o + 3], pos[o + 4], pos[o + 5]);
    c.set(pos[o + 6], pos[o + 7], pos[o + 8]);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    ab.cross(ac);
    const twice = ab.length();
    area += twice / 2;
    const fo = 3 * t;
    if (twice > 0) {
      faceN[fo] = ab.x / twice;
      faceN[fo + 1] = ab.y / twice;
      faceN[fo + 2] = ab.z / twice;
    } else {
      faceN[fo] = 0;
      faceN[fo + 1] = 1;
      faceN[fo + 2] = 0;
    }
    // altitude from each corner to the opposite edge
    const l0 = b.distanceTo(c);
    const l1 = c.distanceTo(a);
    const l2 = a.distanceTo(b);
    altitudes[fo] = l0 > 0 ? twice / l0 : 0;
    altitudes[fo + 1] = l1 > 0 ? twice / l1 : 0;
    altitudes[fo + 2] = l2 > 0 ? twice / l2 : 0;
    const root = uf.find(ids[fo]);
    let box = boxes.get(root);
    if (!box) boxes.set(root, (box = new THREE.Box3()));
    box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
  }

  // grain axis, offset and leg flag per part
  const info = new Map<number, { axis: number; su: number; sv: number; leg: boolean }>();
  const size = new THREE.Vector3();
  let legs = 0;
  let n = 0;
  for (const [root, box] of boxes) {
    box.getSize(size);
    const axis = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
    const leg =
      opts.softItem &&
      box.min.y < 0.02 &&
      box.max.y < Math.min(0.3, opts.itemHeight * 0.45) &&
      Math.max(size.x, size.z) < 0.2;
    if (leg) legs++;
    info.set(root, { axis, su: hash01(n * 2 + 1), sv: hash01(n * 2 + 2), leg });
    n++;
  }

  // sharp edges: neighbour normal per triangle edge
  const edgeOwner = new Map<number, number>();
  const edgeN = new Float32Array(nv * 9); // per vertex: 3 vec3 (neighbour normals of edges opposite corners 0, 1, 2)
  const stride = keys.size + 1;
  const SHARP = Math.cos(THREE.MathUtils.degToRad(40));
  const setEdge = (t: number, corner: number, nx: number, ny: number, nz: number) => {
    const base = 3 * t;
    for (let k = 0; k < 3; k++) {
      const o = (base + k) * 9 + corner * 3;
      edgeN[o] = nx;
      edgeN[o + 1] = ny;
      edgeN[o + 2] = nz;
    }
  };
  for (let t = 0; t < ntri; t++) {
    const base = 3 * t;
    const tnx = faceN[base], tny = faceN[base + 1], tnz = faceN[base + 2];
    for (let j = 0; j < 3; j++) {
      // edge opposite corner j
      const id1 = ids[base + ((j + 1) % 3)];
      const id2 = ids[base + ((j + 2) % 3)];
      const key = id1 < id2 ? id1 * stride + id2 : id2 * stride + id1;
      const other = edgeOwner.get(key);
      if (other === undefined) {
        edgeOwner.set(key, base + j);
        continue;
      }
      const ot = (other / 3) | 0;
      const oj = other - ot * 3;
      const ob = 3 * ot;
      const onx = faceN[ob], ony = faceN[ob + 1], onz = faceN[ob + 2];
      if (tnx * onx + tny * ony + tnz * onz < SHARP) {
        setEdge(t, j, onx, ony, onz);
        setEdge(ot, oj, tnx, tny, tnz);
      }
    }
  }

  const detail = new Float32Array(nv * 4);
  const bary = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const p = info.get(uf.find(ids[i]))!;
    const d4 = 4 * i;
    detail[d4] = p.axis;
    detail[d4 + 1] = p.leg ? 0 : 1;
    detail[d4 + 2] = p.su;
    detail[d4 + 3] = p.sv;
    bary[3 * i + (i % 3)] = 1;
  }
  const alt = new Float32Array(nv * 3);
  for (let t = 0; t < ntri; t++) {
    const f3 = 3 * t;
    const a0 = altitudes[f3], a1 = altitudes[f3 + 1], a2 = altitudes[f3 + 2];
    for (let k = 0; k < 3; k++) {
      const o = (f3 + k) * 3;
      alt[o] = a0;
      alt[o + 1] = a1;
      alt[o + 2] = a2;
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('tangent', new THREE.Float32BufferAttribute(tan, 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aDetail', new THREE.BufferAttribute(detail, 4));
  g.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
  g.setAttribute('aAlt', new THREE.BufferAttribute(alt, 3));
  const en = (k: number) => {
    const out = new Float32Array(nv * 3);
    const k3 = k * 3;
    for (let i = 0; i < nv; i++) {
      const src = i * 9 + k3;
      const dst = i * 3;
      out[dst] = edgeN[src];
      out[dst + 1] = edgeN[src + 1];
      out[dst + 2] = edgeN[src + 2];
    }
    return new THREE.BufferAttribute(out, 3);
  };
  g.setAttribute('aEdge0', en(0));
  g.setAttribute('aEdge1', en(1));
  g.setAttribute('aEdge2', en(2));
  return { geometry: g, area, parts: boxes.size, legs };
}

function sequentialIndex(count: number): THREE.BufferAttribute {
  const arr = count <= 65535 ? new Uint16Array(count) : new Uint32Array(count);
  for (let i = 0; i < count; i++) arr[i] = i;
  return new THREE.BufferAttribute(arr, 1);
}

/**
 * Tangents for a mesh that has UVs and a normal map but no tangent attribute,
 * so the bake and both renderers share one tangent frame. Works on a copy.
 */
export function withTangents(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (g.getAttribute('tangent') || !g.getAttribute('uv') || !g.getAttribute('normal')) return g;
  const copy = g.clone();
  if (!copy.index) copy.setIndex(sequentialIndex(copy.getAttribute('position').count));
  copy.computeTangents();
  return copy;
}

/**
 * A copy with box-projected UVs in metres divided by `tile` (each face takes
 * the axis it faces most), for meshes without a usable UV layout. The u axis
 * follows `grainAxis` where the face contains it, so wood grain runs along the
 * part. Vertices are split per face so projections do not smear.
 */
export function boxProjected(g: THREE.BufferGeometry, matrix: THREE.Matrix4, tile: [number, number], grainAxis: number, grainTexture: 'h' | 'v' = 'h'): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g.clone();
  const p = src.getAttribute('position');
  const uv = new Float32Array(p.count * 2);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const invTile0 = 1 / tile[0];
  const invTile1 = 1 / tile[1];
  for (let t = 0; t < p.count; t += 3) {
    v0.fromBufferAttribute(p, t).applyMatrix4(matrix);
    v1.fromBufferAttribute(p, t + 1).applyMatrix4(matrix);
    v2.fromBufferAttribute(p, t + 2).applyMatrix4(matrix);
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    e1.cross(e2);
    const ax = Math.abs(e1.x);
    const ay = Math.abs(e1.y);
    const az = Math.abs(e1.z);
    const face = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    // the two in-plane axes, the grain axis first when it lies in the plane
    let ua = face === 0 ? 2 : 0;
    let va = face === 1 ? 2 : 1;
    if (va === grainAxis) {
      const tmp = ua;
      ua = va;
      va = tmp;
    }
    if (grainTexture === 'v') {
      const tmp = ua;
      ua = va;
      va = tmp;
    }
    const o = 2 * t;
    uv[o] = v0.getComponent(ua) * invTile0;
    uv[o + 1] = v0.getComponent(va) * invTile1;
    uv[o + 2] = v1.getComponent(ua) * invTile0;
    uv[o + 3] = v1.getComponent(va) * invTile1;
    uv[o + 4] = v2.getComponent(ua) * invTile0;
    uv[o + 5] = v2.getComponent(va) * invTile1;
  }
  src.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  src.deleteAttribute('tangent');
  if (!src.getAttribute('normal')) src.computeVertexNormals();
  src.setIndex(sequentialIndex(p.count));
  src.computeTangents();
  return src;
}

/** longest axis of a geometry in item space */
export function longestAxis(g: THREE.BufferGeometry, matrix: THREE.Matrix4): number {
  g.computeBoundingBox();
  const s = g.boundingBox!.clone().applyMatrix4(matrix).getSize(new THREE.Vector3());
  return s.x >= s.y && s.x >= s.z ? 0 : s.y >= s.z ? 1 : 2;
}
