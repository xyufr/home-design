import { Group, InstancedMesh, type Mesh, type Object3D, type Scene } from 'three';
import { materialCache } from './resourceCache';

type Batch = { mesh: InstancedMesh; originals: Mesh[] };

/**
 * Editor-only draw substitution. Keep original objects (including ancestors,
 * event handlers and furniture IDs) for raycasting, Studio and GLB copies.
 * Only the WebGL pass sees the instances. Never batch custom or animated GLBs.
 */
export function editorBatches(scene: Scene) {
  const root = new Group();
  root.userData.noExport = true;
  root.visible = false;
  scene.add(root);
  const batches = new Map<string, Batch>();
  let owned = new Set<string>();
  const before = scene.onBeforeRender,
    after = scene.onAfterRender;

  scene.onBeforeRender = function (...args) {
    before.apply(this, args);
    if (!batches.size) return;
    for (const { originals } of batches.values()) {
      for (const mesh of originals) mesh.visible = false;
    }
    root.visible = true;
  };
  scene.onAfterRender = function (...args) {
    root.visible = false;
    for (const { originals } of batches.values()) {
      for (const mesh of originals) mesh.visible = true;
    }
    after.apply(this, args);
  };

  function update(enabled = true) {
    const groups = new Map<string, Mesh[]>();
    const next = new Set<string>();
    function visit(node: Object3D, catalogue = false, parentVisible = true) {
      if (node === root) return;
      const visible = parentVisible && node.visible && !node.userData.noExport;
      const mesh = node as Mesh;
      if (mesh.isMesh && mesh.material) {
        const mat = mesh.material;
        for (const m of Array.isArray(mat) ? mat : [mat]) {
          const key = materialCache.keyOf(m);
          if (key) next.add(key);
        }
        if (
          enabled &&
          catalogue &&
          visible &&
          !Array.isArray(mat) &&
          !mat.transparent &&
          mat.name !== 'mirror-face' &&
          !mesh.children.length &&
          !(mesh as InstancedMesh).isInstancedMesh
        ) {
          const key = [mesh.geometry.id, mat.id, +mesh.castShadow, +mesh.receiveShadow, mesh.renderOrder].join(
            '/',
          );
          let bucket = groups.get(key);
          if (!bucket) groups.set(key, (bucket = []));
          bucket.push(mesh);
        }
      }
      const active = catalogue || node.userData.catalogue === true;
      for (const child of node.children) visit(child, active, visible);
    }
    visit(scene);
    // Acquire the new snapshot before releasing the old one (shared finishes).
    for (const key of next) if (!owned.has(key)) materialCache.retain(key);
    for (const key of owned) if (!next.has(key)) materialCache.release(key);
    owned = next;
    for (const [key, batch] of batches) {
      const count = groups.get(key)?.length ?? 0;
      if (count < 4 || count > batch.mesh.instanceMatrix.count) {
        root.remove(batch.mesh);
        batch.mesh.dispose(); // frees instance buffers only
        batches.delete(key);
      }
    }
    for (const [key, originals] of groups) {
      if (originals.length < 4) continue;
      const first = originals[0];
      let batch = batches.get(key);
      if (!batch) {
        const capacity = 2 ** Math.ceil(Math.log2(originals.length));
        const mesh = new InstancedMesh(first.geometry, first.material, capacity);
        mesh.castShadow = first.castShadow;
        mesh.receiveShadow = first.receiveShadow;
        mesh.renderOrder = first.renderOrder;
        mesh.raycast = () => {};
        root.add(mesh);
        batch = { mesh, originals };
        batches.set(key, batch);
      }
      const mesh = batch.mesh;
      batch.originals = originals;
      let changed = mesh.count !== originals.length;
      mesh.count = originals.length;
      const matrices = mesh.instanceMatrix.array;
      for (let i = 0; i < originals.length; i++) {
        originals[i].updateWorldMatrix(true, false);
        // Compare at GPU precision. A drag normally changes only one item.
        const matrix = originals[i].matrixWorld;
        for (let j = 0; j < 16; j++) {
          if (matrices[i * 16 + j] === Math.fround(matrix.elements[j])) continue;
          mesh.setMatrixAt(i, matrix);
          changed = true;
          break;
        }
      }
      if (changed) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = null;
      }
    }
  }

  return {
    update,
    dispose() {
      scene.onBeforeRender = before;
      scene.onAfterRender = after;
      root.removeFromParent();
      for (const batch of batches.values()) batch.mesh.dispose();
      for (const key of owned) materialCache.release(key);
    },
  };
}
