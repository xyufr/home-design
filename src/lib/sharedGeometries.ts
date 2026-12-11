import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Shared immutable unit geometries and geometry-batching helpers for procedural
 * 3D meshes (walls, openings, appliances, decor).
 *
 * Sharing unit geometries cuts WebGL VBO/IBO allocations dramatically; merging
 * static same-material sub-parts into one BufferGeometry collapses dozens of
 * draw calls (e.g. 110+ WallPlant leaves, radiator fins, wall segments) into
 * 1–5 draw calls while staying 100% compatible with GLTFExporter, Render
 * Studio's MaterialEnhancer, and WebGPUPathTracer.
 *
 * Callers must never mutate or dispose geometries returned by unit*().
 */

let _unitBox: THREE.BoxGeometry | null = null;
let _unitPlane: THREE.PlaneGeometry | null = null;
const cylinderCache = new Map<string, THREE.CylinderGeometry>();
const circleCache = new Map<string, THREE.CircleGeometry>();
const sphereCache = new Map<string, THREE.SphereGeometry>();

/** 1 × 1 × 1 box centred at the origin; scale the mesh to `[w, h, d]`. */
export function unitBox(): THREE.BoxGeometry {
  return (_unitBox ??= new THREE.BoxGeometry(1, 1, 1));
}

/** 1 × 1 plane in XY centred at the origin; scale the mesh to `[w, h, 1]`. */
export function unitPlane(): THREE.PlaneGeometry {
  return (_unitPlane ??= new THREE.PlaneGeometry(1, 1));
}

/** Unit cylinder (radiusTop, radiusBottom, height=1). */
export function unitCylinder(radialSegments = 24, openEnded = false, radiusTop = 1, radiusBottom = 1): THREE.CylinderGeometry {
  const key = `${radialSegments}|${openEnded ? 1 : 0}|${radiusTop}|${radiusBottom}`;
  let g = cylinderCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(radiusTop, radiusBottom, 1, radialSegments, 1, openEnded);
    cylinderCache.set(key, g);
  }
  return g;
}

/** Unit circle (radius=1). */
export function unitCircle(segments = 32, thetaStart = 0, thetaLength = Math.PI * 2): THREE.CircleGeometry {
  const key = `${segments}|${thetaStart}|${thetaLength}`;
  let g = circleCache.get(key);
  if (!g) {
    g = new THREE.CircleGeometry(1, segments, thetaStart, thetaLength);
    circleCache.set(key, g);
  }
  return g;
}

/** Unit sphere (radius=1). */
export function unitSphere(widthSegments = 10, heightSegments = 6): THREE.SphereGeometry {
  const key = `${widthSegments}|${heightSegments}`;
  let g = sphereCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(1, widthSegments, heightSegments);
    sphereCache.set(key, g);
  }
  return g;
}

export interface BoxPart {
  /** centre [x, y, z] */
  p: [number, number, number];
  /** dimensions [w, h, d] */
  s: [number, number, number];
  /** optional euler rotation [rx, ry, rz] */
  rot?: [number, number, number];
}

export interface TransformedPart {
  p: [number, number, number];
  s: [number, number, number];
  rot?: [number, number, number];
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

/**
 * Builds a single merged BufferGeometry from multiple transformed copies of
 * `template` (e.g. a unit box, plane, or leaf sphere). Caller owns the returned
 * geometry and must dispose it when no longer needed.
 */
export function mergeTemplateParts(template: THREE.BufferGeometry, parts: readonly TransformedPart[]): THREE.BufferGeometry {
  if (parts.length === 0) return new THREE.BufferGeometry();
  const geos: THREE.BufferGeometry[] = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    _pos.set(part.p[0], part.p[1], part.p[2]);
    if (part.rot) {
      _euler.set(part.rot[0], part.rot[1], part.rot[2]);
      _quat.setFromEuler(_euler);
    } else {
      _quat.identity();
    }
    _scale.set(part.s[0], part.s[1], part.s[2]);
    _mat4.compose(_pos, _quat, _scale);
    const g = template.clone();
    g.applyMatrix4(_mat4);
    geos[i] = g;
  }
  const merged = mergeGeometries(geos, false);
  for (let i = 0; i < geos.length; i++) geos[i].dispose();
  if (!merged) throw new Error('Failed to merge geometries');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** Merges multiple axis-aligned (or rotated) boxes into one BufferGeometry. */
export function mergeBoxes(parts: readonly BoxPart[]): THREE.BufferGeometry {
  return mergeTemplateParts(unitBox(), parts);
}

/** Merges an array of already-built BufferGeometries and disposes the inputs. */
export function mergeAndDispose(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geos.length === 0) return new THREE.BufferGeometry();
  if (geos.length === 1) {
    geos[0].computeBoundingBox();
    geos[0].computeBoundingSphere();
    return geos[0];
  }
  const merged = mergeGeometries(geos, false);
  for (let i = 0; i < geos.length; i++) geos[i].dispose();
  if (!merged) throw new Error('Failed to merge geometries');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * A machined edge needs its support loops at the tangencies, even on a very
 * thin board. A uniform grid interpolates the corner across most of the face.
 * 6 × 3 × 3 quads, analytical fillet normals and independent face UV islands.
 */
export function milledBox(w: number, h: number, d: number, radius: number, tile = 1, seed = 0) {
  const box = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
  const { position, normal, uv } = box.attributes;
  const r = Math.max(0, Math.min(radius, Math.min(w, h, d) * 0.42));
  const edge = (v: number) => Math.abs(v) > 0.4 ? Math.sign(v) : 0;
  const coord = (v: number, length: number, k: number) => Math.sign(v) * (length / 2 - r) + edge(v) * k;
  for (let i = 0; i < position.count; i++) {
    const a = position.getX(i), b = position.getY(i), c = position.getZ(i);
    const nx = edge(a), ny = edge(b), nz = edge(c);
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    const x = coord(a, w, r * inv), y = coord(b, h, r * inv), z = coord(c, d, r * inv);
    const side = normal.getX(i) !== 0, top = normal.getY(i) !== 0;
    const u = side ? z : x, v = top ? z : y;
    // Run the long grain along the longest edge of each cut.
    const vertical = (top ? d : h) > (side ? d : w);
    uv.setXY(i, (vertical ? u : v) / tile + seed * 0.37, (vertical ? v : u) / tile + seed * 0.53);
    position.setXYZ(i, x, y, z);
    normal.setXYZ(i, nx * inv, ny * inv, nz * inv);
  }
  return box;
}
