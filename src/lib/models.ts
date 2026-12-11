import * as THREE from 'three';
import type { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetsDb, cacheDb } from './db';
import { t } from '../i18n';

// The built-in catalog is procedural. Keep imported-model parsers and
// acceleration structures out of the initial editor download.
let pendingLoader: Promise<GLTFLoader> | undefined;
let ktx: Parameters<GLTFLoader['setKTX2Loader']>[0] | null = null;
function modelLoader() {
  return pendingLoader ??= Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/loaders/DRACOLoader.js'),
    import('three-mesh-bvh'),
  ]).then(([{ GLTFLoader }, { DRACOLoader }, bvh]) => {
    THREE.BufferGeometry.prototype.computeBoundsTree = bvh.computeBoundsTree;
    THREE.BufferGeometry.prototype.disposeBoundsTree = bvh.disposeBoundsTree;
    THREE.Mesh.prototype.raycast = bvh.acceleratedRaycast;
    const loader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath('/draco/'));
    if (ktx) loader.setKTX2Loader(ktx);
    return loader;
  }).catch((err) => { pendingLoader = undefined; throw err; });
}

interface CachedModel {
  promise: Promise<THREE.Group>;
  root: THREE.Group | null;
  size: { width: number; height: number; depth: number } | null;
  refs: number;
  lastUsed: number;
}

const parsed = new Map<string, CachedModel>();
const bvhGeometries = new WeakSet<THREE.BufferGeometry>();
let loadedCount = 0;
let loadingCount = 0;
let bvhCount = 0;
const MAX_IDLE_MODELS = 24;

/** Attaches a KTX2Loader (once configured with a renderer) so GLBs with KHR_texture_basisu decode directly to GPU compressed formats. */
export function setModelKtx2Loader(ktx2: Parameters<GLTFLoader['setKTX2Loader']>[0] | null) {
  ktx = ktx2;
  if (ktx2) void pendingLoader?.then(loader => loader.setKTX2Loader(ktx2), () => {});
}

/** Live model & BVH cache counters for the performance monitor. */
export function getModelStats() {
  return { loaded: loadedCount, loading: loadingCount, cached: parsed.size, bvh: bvhCount };
}

function disposeModelTree(root: THREE.Object3D) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) geos.add(mesh.geometry);
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of list) {
      mats.add(m);
      for (const v of Object.values(m)) {
        if ((v as THREE.Texture)?.isTexture) texs.add(v as THREE.Texture);
      }
    }
  });
  for (const g of geos) {
    if (bvhGeometries.has(g)) {
      g.disposeBoundsTree?.();
      bvhGeometries.delete(g);
      bvhCount = Math.max(0, bvhCount - 1);
    }
    g.dispose();
  }
  for (const t of texs) t.dispose();
  for (const m of mats) m.dispose();
}

function evictIdleModels() {
  const idle = [...parsed.entries()].filter(([, e]) => e.refs <= 0 && e.root !== null);
  if (idle.length <= MAX_IDLE_MODELS) return;
  idle.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  const drop = idle.length - MAX_IDLE_MODELS;
  for (let i = 0; i < drop; i++) {
    const [url, entry] = idle[i];
    if (entry.root) disposeModelTree(entry.root);
    parsed.delete(url);
    loadedCount = Math.max(0, loadedCount - 1);
  }
}

/** Increments active reference count for a loaded model URL. */
export function retainModel(url: string) {
  const entry = parsed.get(url);
  if (entry) {
    entry.refs++;
    entry.lastUsed = Date.now();
  }
}

/** Decrements active reference count for a model URL and trims idle LRU cache. */
export function releaseModel(url: string) {
  const entry = parsed.get(url);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  entry.lastUsed = Date.now();
  evictIdleModels();
}

/** Immediately disposes all 0-ref cached models (e.g. when switching projects). */
export function purgeUnusedModels(): number {
  let count = 0;
  for (const [url, entry] of [...parsed.entries()]) {
    if (entry.refs <= 0 && entry.root) {
      disposeModelTree(entry.root);
      parsed.delete(url);
      loadedCount = Math.max(0, loadedCount - 1);
      count++;
    }
  }
  return count;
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
  const res = await fetch(url);
  if (!res.ok) throw new Error(t('model.downloadFailed', { status: res.status }));
  const buf = await res.arrayBuffer();
  cacheDb.put(url, buf).catch(() => undefined);
  return buf;
}

async function parse(buf: ArrayBuffer): Promise<GLTF> {
  const loader = await modelLoader();
  return new Promise((resolve, reject) => loader.parse(buf, '', resolve, reject));
}

/** Returns a fresh clone of the model scene, normalised to sit on y=0 centred on x/z. */
export async function loadModel(url: string): Promise<THREE.Group> {
  let entry = parsed.get(url);
  if (!entry) {
    loadingCount++;
    const rec: CachedModel = { promise: null as unknown as Promise<THREE.Group>, root: null, size: null, refs: 0, lastUsed: Date.now() };
    const p = getBytes(url)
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
        rec.root = g;
        rec.size = measure(g);
        loadedCount++;
        return g;
      })
      .finally(() => {
        loadingCount = Math.max(0, loadingCount - 1);
      });
    rec.promise = p;
    parsed.set(url, rec);
    p.catch(() => {
      if (parsed.get(url) === rec) parsed.delete(url);
    });
    entry = rec;
  }
  entry.lastUsed = Date.now();
  return (await entry.promise).clone(true);
}

/** Synchronously returns a fresh clone + natural size if the model URL is already parsed in memory. */
export function getCachedModel(url: string): { group: THREE.Group; size: { width: number; height: number; depth: number } } | null {
  const entry = parsed.get(url);
  if (!entry?.root) return null;
  entry.lastUsed = Date.now();
  const size = entry.size ?? (entry.size = measure(entry.root));
  return { group: entry.root.clone(true), size };
}

export function measure(obj: THREE.Object3D) {
  const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  return { width: s.x, height: s.y, depth: s.z };
}
