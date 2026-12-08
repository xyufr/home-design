import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SceneBatcher } from './sceneBatcher';

describe('SceneBatcher', () => {
  it('instances repeated furniture meshes and resolves raycast hits back to furnitureId', () => {
    const room = new THREE.Group();
    const sharedGeo = new THREE.BoxGeometry(0.5, 0.9, 0.5);
    const sharedMat = new THREE.MeshStandardMaterial({ color: '#888888' });

    const chairs: THREE.Group[] = [];
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group();
      g.userData = { furnitureId: `chair-${i}`, perfKind: 'furniture' };
      g.position.set(i * 1.5, 0, 0);
      const m = new THREE.Mesh(sharedGeo, sharedMat);
      m.castShadow = true;
      g.add(m);
      room.add(g);
      chairs.push(g);
    }

    const batcher = new SceneBatcher();
    const stats = batcher.build(room);

    expect(stats.instancedBatches).toBe(1);
    expect(stats.totalInstances).toBe(4);
    expect(stats.drawCallsSaved).toBe(3);

    // Original meshes are hidden while batched
    for (const c of chairs) {
      expect((c.children[0] as THREE.Mesh).visible).toBe(false);
    }

    // Moving one chair updates its instance matrix
    chairs[2].position.set(10, 0, 5);
    batcher.syncFurniture('chair-2');

    const batchGroup = room.children.find((c) => c.userData.isStudioBatchGroup)!;
    const inst = batchGroup.children[0] as THREE.InstancedMesh;
    const mat = new THREE.Matrix4();
    inst.getMatrixAt(2, mat);
    expect(mat.elements[12]).toBeCloseTo(10, 4);
    expect(mat.elements[14]).toBeCloseTo(5, 4);

    // Hit resolution maps instanceId back to exact furnitureId
    const resolved = batcher.resolveHit({ object: inst, instanceId: 2 } as unknown as THREE.Intersection);
    expect(resolved).toEqual({ furnitureId: 'chair-2' });

    // Suspend restores originals; dispose cleans up
    batcher.setSuspended(true);
    expect((chairs[0].children[0] as THREE.Mesh).visible).toBe(true);
    expect(inst.visible).toBe(false);

    batcher.dispose();
    expect(room.children.some((c) => c.userData.isStudioBatchGroup)).toBe(false);
    sharedGeo.dispose();
    sharedMat.dispose();
  });

  it('merges same-material walls and resolves faceIndex back to wallId', () => {
    const room = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({ color: '#f4f2ee' });

    for (let i = 0; i < 3; i++) {
      const wg = new THREE.Group();
      wg.userData = { wallId: `w${i}` };
      wg.position.set(i * 4, 0, 0);
      const segs = new THREE.Group();
      const segMesh = new THREE.Mesh(new THREE.BoxGeometry(3, 2.7, 0.15), wallMat);
      segMesh.castShadow = true;
      segMesh.receiveShadow = true;
      segs.add(segMesh);
      wg.add(segs, new THREE.Group());
      room.add(wg);
    }

    const batcher = new SceneBatcher();
    const stats = batcher.build(room, { mergeWalls: true });

    expect(stats.mergedBatches).toBe(1);
    expect(stats.mergedSourceMeshes).toBe(3);
    expect(stats.drawCallsSaved).toBe(2);

    const batchGroup = room.children.find((c) => c.userData.isStudioBatchGroup)!;
    const mergedWall = batchGroup.children[0] as THREE.Mesh;
    // Each BoxGeometry has 12 triangles: faces 0..11 = w0, 12..23 = w1, 24..35 = w2
    expect(batcher.resolveHit({ object: mergedWall, faceIndex: 5 } as unknown as THREE.Intersection)).toEqual({ wallId: 'w0' });
    expect(batcher.resolveHit({ object: mergedWall, faceIndex: 15 } as unknown as THREE.Intersection)).toEqual({ wallId: 'w1' });
    expect(batcher.resolveHit({ object: mergedWall, faceIndex: 30 } as unknown as THREE.Intersection)).toEqual({ wallId: 'w2' });

    batcher.dispose();
    wallMat.dispose();
  });

  it('invalidates InstancedMesh boundingSphere on syncFurniture so raycasting finds moved/elevated items', () => {
    const room = new THREE.Group();
    const sharedGeo = new THREE.BoxGeometry(0.4, 0.8, 0.4);
    const sharedMat = new THREE.MeshStandardMaterial({ color: '#4d7c4d' });

    const plants: THREE.Group[] = [];
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      g.userData = { furnitureId: `plant-${i}`, perfKind: 'furniture' };
      g.position.set(i * 2, 0.4, 0);
      g.add(new THREE.Mesh(sharedGeo, sharedMat));
      room.add(g);
      plants.push(g);
    }

    const batcher = new SceneBatcher();
    batcher.build(room);

    // Prime InstancedMesh.boundingSphere via an initial raycast at elevation 0.4
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0.4, 3), new THREE.Vector3(0, 0, -1));
    room.updateMatrixWorld(true);
    const initialHit = ray.intersectObjects(room.children, true).find((h) => h.object.visible);
    expect(initialHit).toBeDefined();
    expect(batcher.resolveHit(initialHit!)).toEqual({ furnitureId: 'plant-0' });

    // Elevate and move plant-0 far outside its initial bounding sphere
    plants[0].position.set(0, 1.6, 0);
    batcher.syncFurniture('plant-0');
    room.updateMatrixWorld(true);

    // Raycast at the new elevated position must hit plant-0's InstancedMesh
    const highRay = new THREE.Raycaster(new THREE.Vector3(0, 1.6, 3), new THREE.Vector3(0, 0, -1));
    const highHit = highRay.intersectObjects(room.children, true).find((h) => h.object.visible);
    expect(highHit).toBeDefined();
    expect(batcher.resolveHit(highHit!)).toEqual({ furnitureId: 'plant-0' });

    batcher.dispose();
    sharedGeo.dispose();
    sharedMat.dispose();
  });

  it('keeps merged furniture sub-meshes free of userData.furnitureId so moving parent group does not double-transform', () => {
    const room = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#6b8e23' });

    const plant = new THREE.Group();
    plant.userData = { furnitureId: 'plant-unique', perfKind: 'furniture' };
    plant.position.set(1, 0, 2);
    const leaf1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.05), mat);
    leaf1.position.set(-0.05, 0.25, 0);
    const leaf2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.05), mat);
    leaf2.position.set(0.05, 0.3, 0);
    plant.add(leaf1, leaf2);
    room.add(plant);

    const batcher = new SceneBatcher();
    batcher.build(room);

    // Only the parent group should carry userData.furnitureId; merged child uses batchFurnitureId
    const taggedNodes: THREE.Object3D[] = [];
    room.traverse((o) => {
      if (o.userData.furnitureId === 'plant-unique') taggedNodes.push(o);
    });
    expect(taggedNodes).toEqual([plant]);

    const mergedChild = plant.children.find((c) => c.userData.isStudioBatch) as THREE.Mesh | undefined;
    expect(mergedChild).toBeDefined();
    expect(mergedChild!.userData.furnitureId).toBeUndefined();
    expect(batcher.resolveHit({ object: mergedChild! } as unknown as THREE.Intersection)).toEqual({ furnitureId: 'plant-unique' });

    batcher.dispose();
    mat.dispose();
  });
});
