import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { exportableCopy, NO_EXPORT } from './exportGlb';

const box = (name: string, mat: THREE.Material = new THREE.MeshStandardMaterial()) => Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), mat), { name });

describe('GLB export', () => {
  it('leaves out on-screen helpers and exports walls solid', () => {
    const scene = new THREE.Scene();
    scene.add(new THREE.DirectionalLight());
    const ground = Object.assign(new THREE.Group(), { userData: { ...NO_EXPORT } });
    ground.add(box('ground'));
    scene.add(ground);

    // a front wall the view has faded and lowered, its openings hidden
    const faded = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.2, depthWrite: false });
    const wall = Object.assign(new THREE.Group(), { userData: { wallId: 'w1' } });
    wall.scale.y = 0.12;
    const segs = new THREE.Group();
    segs.add(box('wall-seg', faded));
    const openings = new THREE.Group();
    openings.visible = false;
    openings.add(box('window'));
    wall.add(segs, openings);
    scene.add(wall);

    const chair = box('chair');
    chair.add(Object.assign(box('selection', new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }))));
    chair.add(new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()));
    scene.add(chair);

    const out = exportableCopy(scene);
    const names: string[] = [];
    out.traverse((o) => o.name && names.push(o.name));
    expect(names.sort()).toEqual(['chair', 'room', 'wall-seg', 'window']);

    const w = out.children.find((o) => o.userData.wallId)!;
    expect(w.scale.y).toBe(1);
    const seg = w.children[0].children[0] as THREE.Mesh;
    const m = seg.material as THREE.MeshStandardMaterial;
    expect([m.opacity, m.transparent, m.depthWrite]).toEqual([1, false, true]);
    // the live scene is untouched
    expect([faded.opacity, wall.scale.y, openings.visible]).toEqual([0.2, 0.12, false]);
  });

  it('can keep walls cut away as the 3D view shows them', () => {
    const scene = new THREE.Scene();
    const wall = (id: string, opts: { scale?: number; openingsVisible?: boolean }) => {
      const g = Object.assign(new THREE.Group(), { userData: { wallId: id }, name: id });
      g.scale.y = opts.scale ?? 1;
      const segs = new THREE.Group();
      segs.add(box(`${id}-seg`, new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 })));
      const openings = new THREE.Group();
      openings.visible = opts.openingsVisible ?? true;
      openings.add(box(`${id}-door`));
      g.add(segs, openings);
      scene.add(g);
      return g;
    };
    wall('back', {});
    wall('front', { openingsVisible: false }); // faded out to look inside
    wall('side', { scale: 0.12, openingsVisible: false }); // lowered
    const out = exportableCopy(scene, { walls: 'view' });
    const names: string[] = [];
    out.traverse((o) => o.name && names.push(o.name));
    expect(names.sort()).toEqual(['back', 'back-door', 'back-seg', 'room', 'side', 'side-seg']);
    expect(out.children.find((o) => o.name === 'side')!.scale.y).toBe(0.12);
    // materials are copies, so the live view's fading no longer reaches them
    const live = (scene.children[0].children[0].children[0] as THREE.Mesh).material;
    const copy = (out.children[0].children[0].children[0] as THREE.Mesh).material;
    expect(copy).not.toBe(live);
  });
});
