import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  Scene,
  Vector3,
} from 'three';
import { editorBatches } from './editorBatches';
import { exportableCopy } from './exportGlb';
import { materialCache } from './resourceCache';
import { milledBox } from './sharedGeometries';
import { APPLIANCES } from './appliances';
import { FLOOR_MATERIALS } from './floorMaterials';
import { OPENING_STYLES } from './openingStyles';
import { floorThumbnailUrl, furnitureThumbnailUrl, openingThumbnailUrl } from './furnitureThumbnails';

describe('editor pass', () => {
  it('substitutes opaque leaves during the draw and preserves picking and exports', () => {
    const scene = new Scene();
    const before = scene.onBeforeRender;
    const batch = editorBatches(scene);
    const group = new Group();
    group.userData.catalogue = true;
    const mat = materialCache.peekOrCreate('test-batch', () => new MeshStandardMaterial());
    const geo = new BoxGeometry();
    const originals = Array.from({ length: 4 }, (_, i) => {
      const o = new Mesh(geo, mat);
      o.position.x = i * 2;
      return o;
    });
    const glass = new Mesh(geo, new MeshStandardMaterial({ transparent: true }));
    const imported = new Mesh(geo, mat);
    scene.add(group, imported);
    group.add(...originals, glass);
    batch.update();
    const root = scene.children.find((o) => o.userData.noExport)!;
    const mesh = root.children[0] as InstancedMesh;
    expect(mesh.count).toBe(4);
    group.position.y = 2;
    batch.update();
    const matrix = new Matrix4();
    mesh.getMatrixAt(1, matrix);
    expect(matrix.elements.slice(12, 15)).toEqual([2, 2, 0]);
    Reflect.apply(scene.onBeforeRender, scene, []);
    expect(root.visible).toBe(true);
    expect(originals.every((o) => !o.visible)).toBe(true);
    expect(imported.visible && glass.visible).toBe(true);
    Reflect.apply(scene.onAfterRender, scene, []);
    expect(root.visible).toBe(false);
    expect(originals.every((o) => o.visible)).toBe(true);
    const hit = new Raycaster(new Vector3(2, 2, 5), new Vector3(0, 0, -1)).intersectObjects(scene.children);
    expect(hit[0].object).toBe(originals[1]);
    let count = 0;
    exportableCopy(scene).traverse((o) => {
      if (o instanceof Mesh) count++;
    });
    expect(count).toBe(6);
    const released = vi.fn(),
      disposed = vi.fn();
    mesh.addEventListener('dispose', released);
    mat.addEventListener('dispose', disposed);
    group.remove(originals[0]);
    batch.update();
    expect(released).toHaveBeenCalledOnce();
    expect(root.children.length).toBe(0);
    materialCache.purgeUnused();
    expect(disposed).not.toHaveBeenCalled();
    batch.dispose();
    expect(scene.onBeforeRender).toBe(before);
    materialCache.purgeUnused();
    expect(disposed).toHaveBeenCalledOnce();
  });

  it('preserves extents and unit normals on thin, bevelled parts', () => {
    const g = milledBox(1.2, 0.008, 0.55, 0.01);
    g.computeBoundingBox();
    const d = g.boundingBox!.getSize(new Vector3());
    expect(d.distanceTo(new Vector3(1.2, 0.008, 0.55))).toBeLessThan(1e-6);
    expect(g.index!.count / 3).toBe(108);
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) expect(new Vector3().fromBufferAttribute(n, i).length()).toBeCloseTo(1);
  });

  it('resolves a unique versioned studio image for every catalogue entry', () => {
    const urls = [
      ...APPLIANCES.map((a) => furnitureThumbnailUrl(a.id)),
      ...OPENING_STYLES.map((o) => openingThumbnailUrl(o.style)),
      ...FLOOR_MATERIALS.map((f) => floorThumbnailUrl(f.id)),
    ];
    expect(new Set(urls).size).toBe(urls.length);
    for (const url of urls) expect(url).toMatch(/\.webp\?v=[0-9a-f]{16}$/);
  });
});
