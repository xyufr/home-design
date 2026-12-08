import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import { assetsDb, cacheDb } from './db';
import { downloadUrl, loadLocalIndex } from './catalog';
import { t } from '../i18n';

// Patch BufferGeometry / Mesh prototypes once so any geometry with a precomputed
// BVH uses O(log N) raycasting; meshes without a boundsTree fall back automatically.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

/**
 * On-demand GLB loading. Each model is fetched individually the first time
 * it is placed, then cached as an ArrayBuffer in IndexedDB — the dataset is
 * never bulk-downloaded. Custom uploads live in the `assets` store and are
 * referenced as "asset:<id>".
 */
const draco = new DRACOLoader().setDecoderPath('/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);

const parsed = new Map<string, Promise<THREE.Group>>();
const bvhGeometries = new WeakSet<THREE.BufferGeometry>();
let loadedCount = 0;
let loadingCount = 0;
let bvhCount = 0;

/** Live model & BVH cache counters for the performance monitor. */
export function getModelStats() {
  return { loaded: loadedCount, loading: loadingCount, cached: parsed.size, bvh: bvhCount };
}

/** Minimum triangle count to bother building a raycast BVH. */
const BVH_MIN_TRIS = 128;

async function getBytes(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('asset:')) {
    const rec = await assetsDb.get(url.slice(6));
    if (!rec) throw new Error(t('model.localMissing'));
    return rec.blob.arrayBuffer();
  }
  const cached = await cacheDb.get(url).catch(() => undefined);
  if (cached && cached.data instanceof ArrayBuffer) return cached.data;
  const res = await fetch(downloadUrl(url, await loadLocalIndex()));
  if (!res.ok) throw new Error(t('model.downloadFailed', { status: res.status }));
  const buf = await res.arrayBuffer();
  cacheDb.put(url, buf).catch(() => undefined);
  return buf;
}

function parse(buf: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => loader.parse(buf, '', resolve, reject));
}

/** Returns a fresh clone of the model scene, normalised to sit on y=0 centred on x/z. */
export async function loadModel(url: string): Promise<THREE.Group> {
  let p = parsed.get(url);
  if (!p) {
    loadingCount++;
    p = getBytes(url)
      .then(parse)
      .then((gltf) => {
        const root = gltf.scene;
        root.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            const g = mesh.geometry;
            if (g && !bvhGeometries.has(g)) {
              const pos = g.getAttribute('position');
              const tris = g.index ? g.index.count / 3 : pos ? pos.count / 3 : 0;
              if (tris >= BVH_MIN_TRIS && typeof g.computeBoundsTree === 'function') {
                g.computeBoundsTree();
                bvhGeometries.add(g);
                bvhCount++;
              }
            }
          }
        });
        // Dataset models are already bottom-centred; re-centre anyway so
        // custom uploads behave the same way.
        const box = new THREE.Box3().setFromObject(root);
        const c = box.getCenter(new THREE.Vector3());
        root.position.set(-c.x, -box.min.y, -c.z);
        const g = new THREE.Group();
        g.add(root);
        loadedCount++;
        return g;
      })
      .finally(() => {
        loadingCount = Math.max(0, loadingCount - 1);
      });
    parsed.set(url, p);
    p.catch(() => parsed.delete(url));
  }
  return (await p).clone(true);
}

export function measure(obj: THREE.Object3D) {
  const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  return { width: s.x, height: s.y, depth: s.z };
}
