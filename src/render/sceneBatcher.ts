import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { classifyMeshCategory, type PerfCategory } from '../lib/perfMonitor';

/**
 * Render Studio scene batcher:
 *  1. Collapses repeated meshes sharing identical (geometry, material, shadow flags)
 *     into `THREE.InstancedMesh` — covering repeated IKEA furniture, doors/windows,
 *     appliances, cabinets, and unit primitives.
 *  2. Merges remaining static same-material wall meshes (and static same-material
 *     sub-meshes within individual non-instanced items) into single BufferGeometries.
 *
 * All original meshes stay in the scene graph (with `visible = false` while batched)
 * so:
 *  - `moveFurniture()` updates instance matrices in O(k) without rebuilding batches.
 *  - `applyCutaway()` syncs cut wall / opening instance matrices cleanly.
 *  - `pickAt()` maps `hit.instanceId` / `hit.faceIndex` back to the exact `furnitureId` / `wallId`.
 *  - `MaterialEnhancer`, `ReferenceSurfaces`, `renderPasses('id')`, and `sceneGlb()`
 *    can call `setSuspended(true)` / `setSuspended(false)` to inspect or swap original
 *    meshes with zero breakage.
 *  - `WebGPUPathTracer` natively supports `InstancedMesh` and shares 1 BVH per geometry.
 */

export interface InstanceOwner {
  mesh: THREE.Mesh;
  furnitureId: string | null;
  wallId: string | null;
  openingId: string | null;
}

interface InstancedBatch {
  kind: 'instanced';
  mesh: THREE.InstancedMesh;
  owners: InstanceOwner[];
  /** True if any instance belongs to a wall/opening (needs matrix sync on cutaway). */
  hasWallMembers: boolean;
  /** Distinct furnitureIds present in this batch for O(1) lookup on moveFurniture. */
  furnitureIds: Set<string>;
}

interface WallFaceRange {
  startFace: number;
  endFace: number;
  wallId: string;
}

interface StaticMergedBatch {
  kind: 'merged';
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  sourceMeshes: THREE.Mesh[];
  wallFaceRanges?: WallFaceRange[];
  furnitureId?: string | null;
  isWallBatch: boolean;
}

export interface BatchStats {
  originalMeshes: number;
  instancedBatches: number;
  totalInstances: number;
  mergedBatches: number;
  mergedSourceMeshes: number;
  drawCallsSaved: number;
}

const _invRoot = new THREE.Matrix4();
const _relMatrix = new THREE.Matrix4();
const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

function ownerInfo(mesh: THREE.Mesh): InstanceOwner {
  let furnitureId: string | null = null;
  let wallId: string | null = null;
  let openingId: string | null = null;
  for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
    if (!furnitureId && typeof p.userData?.furnitureId === 'string') furnitureId = p.userData.furnitureId;
    if (!openingId && typeof p.userData?.openingId === 'string') openingId = p.userData.openingId;
    if (!wallId && typeof p.userData?.wallId === 'string') wallId = p.userData.wallId;
  }
  return { mesh, furnitureId, wallId, openingId };
}

function isWallSegmentMesh(mesh: THREE.Mesh): boolean {
  return Boolean(mesh.parent && mesh.parent.parent?.userData?.wallId && mesh.parent === mesh.parent.parent.children[0]);
}

function isMergeCompatible(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  const keysA = Object.keys(a.attributes).sort();
  const keysB = Object.keys(b.attributes).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    if (keysA[i] !== keysB[i]) return false;
    const attrA = a.attributes[keysA[i]];
    const attrB = b.attributes[keysB[i]];
    if (attrA.itemSize !== attrB.itemSize || attrA.normalized !== attrB.normalized) return false;
  }
  return Boolean(a.index) === Boolean(b.index);
}

/** Normalizes a cloned geometry for safe merging (drops mismatched optional attrs like tangent if absent elsewhere). */
function cloneForMerge(src: THREE.BufferGeometry, matrix: THREE.Matrix4, indexed: boolean): THREE.BufferGeometry {
  const g = src.clone();
  if (indexed && !g.index) {
    const count = g.attributes.position.count;
    const arr = count <= 65535 ? new Uint16Array(count) : new Uint32Array(count);
    for (let i = 0; i < count; i++) arr[i] = i;
    g.setIndex(new THREE.BufferAttribute(arr, 1));
  } else if (!indexed && g.index) {
    const nonIdx = g.toNonIndexed();
    g.dispose();
    nonIdx.applyMatrix4(matrix);
    return nonIdx;
  }
  g.applyMatrix4(matrix);
  return g;
}

export class SceneBatcher {
  private root: THREE.Object3D | null = null;
  private batchGroup: THREE.Group | null = null;
  private instanced: InstancedBatch[] = [];
  private merged: StaticMergedBatch[] = [];
  private hiddenOriginals: THREE.Mesh[] = [];
  private suspended = false;
  private mergeWallsEnabled = true;
  private stats: BatchStats = {
    originalMeshes: 0,
    instancedBatches: 0,
    totalInstances: 0,
    mergedBatches: 0,
    mergedSourceMeshes: 0,
    drawCallsSaved: 0,
  };

  get lastStats(): BatchStats {
    return this.stats;
  }

  /**
   * Builds InstancedMesh + static same-material merged batches under `room`.
   * Set `mergeWalls = false` when WebGPUPathTracer needs per-wall transform updates.
   */
  build(room: THREE.Object3D, opts: { mergeWalls?: boolean } = {}): BatchStats {
    this.dispose();
    this.root = room;
    this.mergeWallsEnabled = opts.mergeWalls ?? true;
    this.suspended = false;

    room.updateMatrixWorld(true);
    _invRoot.copy(room.matrixWorld).invert();

    const batchGroup = new THREE.Group();
    batchGroup.name = '__studio_batches__';
    batchGroup.userData.isStudioBatchGroup = true;
    this.batchGroup = batchGroup;

    // Collect all eligible single-material visible meshes
    const candidates: { mesh: THREE.Mesh; owner: InstanceOwner; perfKind: PerfCategory; isWallSeg: boolean }[] = [];
    room.traverse((o) => {
      if (o === batchGroup || o.userData?.isStudioBatchGroup) return;
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      if ((mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
      if (mesh.name === 'room-floor' || mesh.name === 'ceiling') return;
      if (Array.isArray(mesh.material) || !mesh.material) return;
      if (!mesh.geometry?.getAttribute('position')) return;
      const owner = ownerInfo(mesh);
      candidates.push({
        mesh,
        owner,
        perfKind: classifyMeshCategory(mesh),
        isWallSeg: isWallSegmentMesh(mesh),
      });
    });

    // 1. Group identical (geometry, material, shadow flags) for InstancedMesh
    const instGroups = new Map<string, typeof candidates>();
    for (const c of candidates) {
      if (c.isWallSeg) continue; // walls have unique lengths/openings, handled in static wall merge
      const key = `${c.mesh.geometry.uuid}|${(c.mesh.material as THREE.Material).uuid}|${c.mesh.castShadow ? 1 : 0}|${c.mesh.receiveShadow ? 1 : 0}|${c.perfKind}`;
      let list = instGroups.get(key);
      if (!list) instGroups.set(key, (list = []));
      list.push(c);
    }

    const batchedMeshes = new Set<THREE.Mesh>();
    let totalInstances = 0;

    for (const list of instGroups.values()) {
      if (list.length < 2) continue;
      const first = list[0].mesh;
      const inst = new THREE.InstancedMesh(first.geometry, first.material as THREE.Material, list.length);
      inst.castShadow = first.castShadow;
      inst.receiveShadow = first.receiveShadow;
      inst.frustumCulled = false; // bounds span multiple rooms; updated matrices stay reliable on cutaway/move
      const owners: InstanceOwner[] = new Array(list.length);
      const furnitureIds = new Set<string>();
      let hasWallMembers = false;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        owners[i] = c.owner;
        if (c.owner.furnitureId) furnitureIds.add(c.owner.furnitureId);
        if (c.owner.wallId || c.owner.openingId) hasWallMembers = true;
        _relMatrix.multiplyMatrices(_invRoot, c.mesh.matrixWorld);
        // Parked cutaway openings sit at y <= -500: collapse to zero scale so they never bloat shadow bounds
        if (c.mesh.matrixWorld.elements[13] < -50) {
          inst.setMatrixAt(i, _zeroMatrix);
        } else {
          inst.setMatrixAt(i, _relMatrix);
        }
        c.mesh.visible = false;
        this.hiddenOriginals.push(c.mesh);
        batchedMeshes.add(c.mesh);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.userData = {
        perfKind: list[0].perfKind,
        isStudioBatch: true,
        instanceOwners: owners,
      };
      batchGroup.add(inst);
      this.instanced.push({ kind: 'instanced', mesh: inst, owners, hasWallMembers, furnitureIds });
      totalInstances += list.length;
    }

    // 2. Merge remaining static same-material sub-meshes within the same furnitureId
    const byFurnMat = new Map<string, typeof candidates>();
    for (const c of candidates) {
      if (batchedMeshes.has(c.mesh) || c.isWallSeg || !c.owner.furnitureId) continue;
      const key = `${c.owner.furnitureId}|${(c.mesh.material as THREE.Material).uuid}|${c.mesh.castShadow ? 1 : 0}|${c.mesh.receiveShadow ? 1 : 0}`;
      let list = byFurnMat.get(key);
      if (!list) byFurnMat.set(key, (list = []));
      list.push(c);
    }

    let mergedSourceMeshes = 0;
    for (const list of byFurnMat.values()) {
      if (list.length < 2) continue;
      // Only merge compatible geometries (same vertex attribute layout)
      const baseGeo = list[0].mesh.geometry;
      const compatible = list.filter((c) => isMergeCompatible(baseGeo, c.mesh.geometry));
      if (compatible.length < 2) continue;

      // Merge in the furniture group's local space so moveFurniture() can still move the parent group!
      let furnGroup: THREE.Object3D | null = compatible[0].mesh;
      while (furnGroup && furnGroup.userData?.furnitureId !== compatible[0].owner.furnitureId) {
        furnGroup = furnGroup.parent;
      }
      if (!furnGroup) continue;
      const invFurn = new THREE.Matrix4().copy(furnGroup.matrixWorld).invert();
      const indexed = Boolean(baseGeo.index);
      const parts: THREE.BufferGeometry[] = [];
      for (const c of compatible) {
        _relMatrix.multiplyMatrices(invFurn, c.mesh.matrixWorld);
        parts.push(cloneForMerge(c.mesh.geometry, _relMatrix, indexed));
      }
      const mergedGeo = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!mergedGeo) continue;
      mergedGeo.computeBoundingBox();
      mergedGeo.computeBoundingSphere();

      const first = compatible[0].mesh;
      const mergedMesh = new THREE.Mesh(mergedGeo, first.material as THREE.Material);
      mergedMesh.castShadow = first.castShadow;
      mergedMesh.receiveShadow = first.receiveShadow;
      mergedMesh.userData = {
        perfKind: compatible[0].perfKind,
        // Use batchFurnitureId (not furnitureId) so RenderEngine.moveFurniture()
        // only moves the parent furnGroup instead of double-transforming this child.
        batchFurnitureId: compatible[0].owner.furnitureId,
        isStudioBatch: true,
      };
      furnGroup.add(mergedMesh);
      const srcs: THREE.Mesh[] = [];
      for (const c of compatible) {
        c.mesh.visible = false;
        this.hiddenOriginals.push(c.mesh);
        batchedMeshes.add(c.mesh);
        srcs.push(c.mesh);
      }
      this.merged.push({
        kind: 'merged',
        mesh: mergedMesh,
        geometry: mergedGeo,
        sourceMeshes: srcs,
        furnitureId: compatible[0].owner.furnitureId,
        isWallBatch: false,
      });
      mergedSourceMeshes += srcs.length;
    }

    // 3. Merge visible static wall segments sharing the same material into 1 draw call per paint colour
    if (this.mergeWallsEnabled) {
      mergedSourceMeshes += this.buildWallBatches(candidates.filter((c) => c.isWallSeg));
    }

    room.add(batchGroup);

    const drawCallsSaved =
      (totalInstances - this.instanced.length) +
      (mergedSourceMeshes - this.merged.length);
    this.stats = {
      originalMeshes: candidates.length,
      instancedBatches: this.instanced.length,
      totalInstances,
      mergedBatches: this.merged.length,
      mergedSourceMeshes,
      drawCallsSaved: Math.max(0, drawCallsSaved),
    };
    return this.stats;
  }

  private buildWallBatches(wallCandidates: { mesh: THREE.Mesh; owner: InstanceOwner; perfKind: PerfCategory }[]): number {
    if (!this.batchGroup || !this.root) return 0;
    const byMat = new Map<string, typeof wallCandidates>();
    for (const c of wallCandidates) {
      // Skip walls hidden at AWAY (-1000) so shadow/bounds stay tight
      if (c.mesh.matrixWorld.elements[13] < -50) {
        c.mesh.visible = false;
        this.hiddenOriginals.push(c.mesh);
        continue;
      }
      const key = `${(c.mesh.material as THREE.Material).uuid}|${c.mesh.castShadow ? 1 : 0}|${c.mesh.receiveShadow ? 1 : 0}`;
      let list = byMat.get(key);
      if (!list) byMat.set(key, (list = []));
      list.push(c);
    }
    let count = 0;
    for (const list of byMat.values()) {
      if (list.length < 2) continue;
      const baseGeo = list[0].mesh.geometry;
      const compatible = list.filter((c) => isMergeCompatible(baseGeo, c.mesh.geometry));
      if (compatible.length < 2) continue;
      const indexed = Boolean(baseGeo.index);
      const parts: THREE.BufferGeometry[] = [];
      const ranges: WallFaceRange[] = [];
      let faceCursor = 0;
      for (const c of compatible) {
        _relMatrix.multiplyMatrices(_invRoot, c.mesh.matrixWorld);
        const cloned = cloneForMerge(c.mesh.geometry, _relMatrix, indexed);
        const tris = (cloned.index ? cloned.index.count : cloned.attributes.position.count) / 3;
        ranges.push({ startFace: faceCursor, endFace: faceCursor + tris, wallId: c.owner.wallId ?? '' });
        faceCursor += tris;
        parts.push(cloned);
      }
      const mergedGeo = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!mergedGeo) continue;
      mergedGeo.computeBoundingBox();
      mergedGeo.computeBoundingSphere();

      const first = compatible[0].mesh;
      const mergedMesh = new THREE.Mesh(mergedGeo, first.material as THREE.Material);
      mergedMesh.castShadow = first.castShadow;
      mergedMesh.receiveShadow = first.receiveShadow;
      mergedMesh.userData = {
        perfKind: 'walls' as PerfCategory,
        isStudioBatch: true,
        wallFaceRanges: ranges,
      };
      this.batchGroup.add(mergedMesh);
      const srcs: THREE.Mesh[] = [];
      for (const c of compatible) {
        c.mesh.visible = false;
        this.hiddenOriginals.push(c.mesh);
        srcs.push(c.mesh);
      }
      this.merged.push({
        kind: 'merged',
        mesh: mergedMesh,
        geometry: mergedGeo,
        sourceMeshes: srcs,
        wallFaceRanges: ranges,
        isWallBatch: true,
      });
      count += srcs.length;
    }
    return count;
  }

  /** Syncs instance matrices for a single moved furniture item in O(instances of that item). */
  syncFurniture(furnitureId: string) {
    if (!this.root || this.suspended) return;
    this.root.updateMatrixWorld(true);
    _invRoot.copy(this.root.matrixWorld).invert();
    for (const b of this.instanced) {
      if (!b.furnitureIds.has(furnitureId)) continue;
      let dirty = false;
      for (let i = 0; i < b.owners.length; i++) {
        if (b.owners[i].furnitureId !== furnitureId) continue;
        _relMatrix.multiplyMatrices(_invRoot, b.owners[i].mesh.matrixWorld);
        b.mesh.setMatrixAt(i, _relMatrix);
        dirty = true;
      }
      if (dirty) {
        b.mesh.instanceMatrix.needsUpdate = true;
        b.mesh.boundingSphere = null;
        b.mesh.boundingBox = null;
      }
    }
  }

  /** Syncs wall/opening instance matrices and rebuilds merged wall geometry after `applyCutaway()`. */
  syncCutaway() {
    if (!this.root) return;
    this.root.updateMatrixWorld(true);
    _invRoot.copy(this.root.matrixWorld).invert();

    // Update opening/wall instances
    for (const b of this.instanced) {
      if (!b.hasWallMembers) continue;
      let dirty = false;
      for (let i = 0; i < b.owners.length; i++) {
        const o = b.owners[i];
        if (!o.wallId && !o.openingId) continue;
        if (o.mesh.matrixWorld.elements[13] < -50) {
          b.mesh.setMatrixAt(i, _zeroMatrix);
        } else {
          _relMatrix.multiplyMatrices(_invRoot, o.mesh.matrixWorld);
          b.mesh.setMatrixAt(i, _relMatrix);
        }
        dirty = true;
      }
      if (dirty) {
        b.mesh.instanceMatrix.needsUpdate = true;
        b.mesh.boundingSphere = null;
        b.mesh.boundingBox = null;
      }
    }

    // Rebuild static wall batches if enabled (very fast: ~10–30 walls)
    if (this.mergeWallsEnabled && this.batchGroup) {
      const remaining: StaticMergedBatch[] = [];
      for (const m of this.merged) {
        if (m.isWallBatch) {
          m.mesh.removeFromParent();
          m.geometry.dispose();
          for (const s of m.sourceMeshes) s.visible = true;
        } else {
          remaining.push(m);
        }
      }
      this.merged = remaining;

      // Also restore any previously hidden cutaway walls that are now visible again
      const wallCandidates: { mesh: THREE.Mesh; owner: InstanceOwner; perfKind: PerfCategory }[] = [];
      this.root.traverse((o) => {
        if (o === this.batchGroup || o.userData?.isStudioBatchGroup) return;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !isWallSegmentMesh(mesh)) return;
        if (Array.isArray(mesh.material) || !mesh.material) return;
        mesh.visible = true;
        wallCandidates.push({ mesh, owner: ownerInfo(mesh), perfKind: 'walls' });
      });
      this.buildWallBatches(wallCandidates);
      if (this.suspended) {
        for (const m of this.merged) {
          if (m.isWallBatch) {
            m.mesh.visible = false;
            for (const s of m.sourceMeshes) s.visible = true;
          }
        }
      }
    }
  }

  /**
   * Temporarily suspends batching (shows original meshes, hides batches) for
   * operations that walk original scene hierarchy (MaterialEnhancer, GLB export,
   * ID AOV pass), then resumes cleanly.
   */
  setSuspended(suspend: boolean) {
    if (this.suspended === suspend) return;
    this.suspended = suspend;
    for (const m of this.hiddenOriginals) m.visible = suspend;
    for (const b of this.instanced) b.mesh.visible = !suspend;
    for (const m of this.merged) m.mesh.visible = !suspend;
  }

  /** Resolves a raycast hit on a batched mesh back to its logical owner (`furnitureId` or `wallId`). */
  resolveHit(hit: THREE.Intersection): { furnitureId?: string; wallId?: string } | null {
    if (!hit.object.visible) return null;
    const ud = hit.object.userData;
    if (!ud?.isStudioBatch) return null;
    if (typeof hit.instanceId === 'number' && Array.isArray(ud.instanceOwners)) {
      const owner = (ud.instanceOwners as InstanceOwner[])[hit.instanceId];
      if (!owner) return null;
      if (owner.furnitureId) return { furnitureId: owner.furnitureId };
      if (owner.wallId) return { wallId: owner.wallId };
      return null;
    }
    if (typeof ud.batchFurnitureId === 'string') return { furnitureId: ud.batchFurnitureId };
    if (typeof ud.furnitureId === 'string') return { furnitureId: ud.furnitureId };
    if (typeof hit.faceIndex === 'number' && Array.isArray(ud.wallFaceRanges)) {
      const ranges = ud.wallFaceRanges as WallFaceRange[];
      for (const r of ranges) {
        if (hit.faceIndex >= r.startFace && hit.faceIndex < r.endFace) {
          return { wallId: r.wallId };
        }
      }
    }
    return null;
  }

  dispose() {
    for (const m of this.hiddenOriginals) m.visible = true;
    this.hiddenOriginals = [];
    for (const b of this.instanced) {
      b.mesh.removeFromParent();
      b.mesh.dispose();
    }
    this.instanced = [];
    for (const m of this.merged) {
      m.mesh.removeFromParent();
      m.geometry.dispose();
    }
    this.merged = [];
    this.batchGroup?.removeFromParent();
    this.batchGroup = null;
    this.root = null;
    this.suspended = false;
  }
}
