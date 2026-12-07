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
  for (const { geometry: g, matrix } of parts) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const t = g.getAttribute('tangent');
    const uv = g.getAttribute('uv');
    const idx = g.index;
    const count = idx ? idx.count : p.count;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    const flip = matrix.determinant() < 0;
    for (let k = 0; k < count; k += 3) {
      const tri = [0, 1, 2].map((j) => (idx ? idx.getX(k + j) : k + j));
      // keep the winding when the mesh is mirrored
      if (flip) [tri[1], tri[2]] = [tri[2], tri[1]];
      for (const i of tri) {
        v.fromBufferAttribute(p, i).applyMatrix4(matrix);
        pos.push(v.x, v.y, v.z);
        if (n) v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
        else v.set(0, 0, 0);
        nrm.push(v.x, v.y, v.z);
        if (t) {
          v.set(t.getX(i), t.getY(i), t.getZ(i)).transformDirection(matrix);
          tan.push(v.x, v.y, v.z, (t.getW(i) || 1) * (flip ? -1 : 1));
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
  const areas = new Map<number, number>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const faceN: THREE.Vector3[] = [];
  let area = 0;
  const altitudes = new Float32Array(nv);
  for (let t = 0; t < ntri; t++) {
    a.fromArray(pos, 9 * t);
    b.fromArray(pos, 9 * t + 3);
    c.fromArray(pos, 9 * t + 6);
    const cross = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const twice = cross.length();
    area += twice / 2;
    faceN.push(twice > 0 ? cross.divideScalar(twice) : new THREE.Vector3(0, 1, 0));
    // altitude from each corner to the opposite edge
    const corners = [a, b, c];
    for (let j = 0; j < 3; j++) {
      const len = corners[(j + 1) % 3].distanceTo(corners[(j + 2) % 3]);
      altitudes[3 * t + j] = len > 0 ? twice / len : 0;
    }
    const root = uf.find(ids[3 * t]);
    let box = boxes.get(root);
    if (!box) boxes.set(root, (box = new THREE.Box3()));
    box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    areas.set(root, (areas.get(root) ?? 0) + twice / 2);
  }

  // grain axis, offset and leg flag per part
  const info = new Map<number, { axis: number; su: number; sv: number; leg: boolean }>();
  let legs = 0;
  let n = 0;
  for (const [root, box] of boxes) {
    const size = box.getSize(new THREE.Vector3());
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
  const edgeOwner = new Map<string, number>();
  const edgeN = new Float32Array(nv * 3 * 3); // per vertex: 3 vec3 (neighbour normals of edges opposite corners 0, 1, 2)
  const edgeKey = (i: number, j: number) => (ids[i] < ids[j] ? `${ids[i]}_${ids[j]}` : `${ids[j]}_${ids[i]}`);
  const SHARP = Math.cos(THREE.MathUtils.degToRad(40));
  const setEdge = (t: number, corner: number, other: THREE.Vector3) => {
    for (let k = 0; k < 3; k++) {
      const o = (3 * t + k) * 9 + corner * 3;
      edgeN[o] = other.x;
      edgeN[o + 1] = other.y;
      edgeN[o + 2] = other.z;
    }
  };
  for (let t = 0; t < ntri; t++) {
    for (let j = 0; j < 3; j++) {
      // edge opposite corner j
      const key = edgeKey(3 * t + ((j + 1) % 3), 3 * t + ((j + 2) % 3));
      const other = edgeOwner.get(key);
      if (other === undefined) {
        edgeOwner.set(key, t * 3 + j);
        continue;
      }
      const ot = Math.floor(other / 3);
      const oj = other % 3;
      if (faceN[t].dot(faceN[ot]) < SHARP) {
        setEdge(t, j, faceN[ot]);
        setEdge(ot, oj, faceN[t]);
      }
    }
  }

  const detail = new Float32Array(nv * 4);
  const bary = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const p = info.get(uf.find(ids[i]))!;
    detail.set([p.axis, p.leg ? 0 : 1, p.su, p.sv], 4 * i);
    bary[3 * i + (i % 3)] = 1;
  }
  const alt = new Float32Array(nv * 3);
  for (let t = 0; t < ntri; t++) for (let k = 0; k < 3; k++) alt.set([altitudes[3 * t], altitudes[3 * t + 1], altitudes[3 * t + 2]], (3 * t + k) * 3);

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
    for (let i = 0; i < nv; i++) out.set(edgeN.subarray(i * 9 + k * 3, i * 9 + k * 3 + 3), i * 3);
    return new THREE.BufferAttribute(out, 3);
  };
  g.setAttribute('aEdge0', en(0));
  g.setAttribute('aEdge1', en(1));
  g.setAttribute('aEdge2', en(2));
  return { geometry: g, area, parts: boxes.size, legs };
}

/**
 * Tangents for a mesh that has UVs and a normal map but no tangent attribute,
 * so the bake and both renderers share one tangent frame. Works on a copy.
 */
export function withTangents(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (g.getAttribute('tangent') || !g.getAttribute('uv') || !g.getAttribute('normal')) return g;
  const copy = g.index ? g.clone() : g.clone();
  if (!copy.index) {
    const n = copy.getAttribute('position').count;
    copy.setIndex([...Array(n).keys()]);
  }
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
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < p.count; t += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, t + k).applyMatrix4(matrix);
    const n = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0]));
    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);
    const face = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    // the two in-plane axes, the grain axis first when it lies in the plane
    let [ua, va] = face === 0 ? [2, 1] : face === 1 ? [0, 2] : [0, 1];
    if (va === grainAxis) [ua, va] = [va, ua];
    if (grainTexture === 'v') [ua, va] = [va, ua];
    for (let k = 0; k < 3; k++) {
      uv[2 * (t + k)] = v[k].getComponent(ua) / tile[0];
      uv[2 * (t + k) + 1] = v[k].getComponent(va) / tile[1];
    }
  }
  src.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  src.deleteAttribute('tangent');
  if (!src.getAttribute('normal')) src.computeVertexNormals();
  src.setIndex([...Array(p.count).keys()]);
  src.computeTangents();
  return src;
}

/** longest axis of a geometry in item space */
export function longestAxis(g: THREE.BufferGeometry, matrix: THREE.Matrix4): number {
  g.computeBoundingBox();
  const s = g.boundingBox!.clone().applyMatrix4(matrix).getSize(new THREE.Vector3());
  return s.x >= s.y && s.x >= s.z ? 0 : s.y >= s.z ? 1 : 2;
}
