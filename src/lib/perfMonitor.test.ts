import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  classifyMeshCategory,
  createEmptySnapshot,
  formatCount,
  FramePerfTracker,
  getPerfTarget,
  hasDebugQuery,
  measureVisibleScene,
  meshTriangles,
  registerPerfTarget,
  setPerfTarget,
  type CustomPerfTarget,
} from './perfMonitor';
import { NO_EXPORT } from './exportGlb';

describe('perfMonitor helpers', () => {
  it('formats counts compactly', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(598)).toBe('598');
    expect(formatCount(5600)).toBe('5.6k');
    expect(formatCount(18240)).toBe('18.2k');
    expect(formatCount(1_580_000)).toBe('1.58M');
    expect(formatCount(4_560_000)).toBe('4.56M');
  });

  it('detects ?debug URL parameter', () => {
    expect(hasDebugQuery('')).toBe(false);
    expect(hasDebugQuery('?foo=1')).toBe(false);
    expect(hasDebugQuery('?debug')).toBe(true);
    expect(hasDebugQuery('?debug=1')).toBe(true);
    expect(hasDebugQuery('?a=1&debug')).toBe(true);
    expect(hasDebugQuery('?debug=0')).toBe(false);
    expect(hasDebugQuery('?debug=false')).toBe(false);
  });

  it('classifies meshes and counts visible triangles by category', () => {
    const scene = new THREE.Scene();

    const wall = new THREE.Group();
    wall.userData = { wallId: 'w1' };
    const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), new THREE.MeshStandardMaterial());
    wall.add(wallMesh);

    const opening = new THREE.Group();
    opening.userData = { openingId: 'o1' };
    const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.04), new THREE.MeshStandardMaterial());
    opening.add(doorMesh);
    wall.add(opening);

    const furn = new THREE.Group();
    furn.userData = { furnitureId: 'f1', perfKind: 'furniture' };
    furn.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    const gizmo = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
    gizmo.userData = { ...NO_EXPORT };
    furn.add(gizmo);

    const mattress = new THREE.Group();
    mattress.userData = { furnitureId: 'f1#mattress' };
    mattress.add(new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 2), new THREE.MeshStandardMaterial()));

    const app = new THREE.Group();
    app.userData = { furnitureId: 'a1', perfKind: 'appliances' };
    app.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 0.6), new THREE.MeshStandardMaterial()));

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.MeshStandardMaterial());
    floor.name = 'room-floor';

    const helper = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    helper.userData = { ...NO_EXPORT };

    // Invisible hit volume should be skipped
    const hitBox = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }));

    // Hidden subtree should be skipped
    const hidden = new THREE.Group();
    hidden.visible = false;
    hidden.userData = { wallId: 'w-hidden' };
    hidden.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));

    // InstancedMesh should multiply triangles by instance count
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshStandardMaterial(), 10);
    inst.userData = { perfKind: 'decor' };

    scene.add(wall, furn, mattress, app, floor, helper, hitBox, hidden, inst);

    expect(classifyMeshCategory(wallMesh)).toBe('walls');
    expect(classifyMeshCategory(doorMesh)).toBe('openings');
    expect(classifyMeshCategory(gizmo)).toBe('helpers');
    expect(meshTriangles(wallMesh)).toBe(12);
    expect(meshTriangles(inst)).toBe(120);

    const measured = measureVisibleScene(scene);
    expect(measured.visibleMeshes).toBe(9);
    expect(measured.visibleInstances).toBe(10);
    expect(measured.trisByType.walls).toBe(12);
    expect(measured.trisByType.openings).toBe(12);
    expect(measured.trisByType.furniture).toBe(12);
    expect(measured.trisByType.appliances).toBe(12);
    expect(measured.trisByType.decor).toBe(12 + 120);
    expect(measured.trisByType.floor).toBe(2);
    expect(measured.trisByType.helpers).toBe(24);
  });

  it('stacks perf targets and restores the previous target on unregister', () => {
    setPerfTarget(null);
    const editor: CustomPerfTarget = { kind: 'custom', sample: createEmptySnapshot };
    const studio: CustomPerfTarget = { kind: 'custom', sample: createEmptySnapshot };

    const offEditor = registerPerfTarget(editor);
    expect(getPerfTarget()).toBe(editor);

    const offStudio = registerPerfTarget(studio);
    expect(getPerfTarget()).toBe(studio);

    offStudio();
    expect(getPerfTarget()).toBe(editor);

    offEditor();
    expect(getPerfTarget()).toBeNull();
  });

  it('records studio frame metrics in FramePerfTracker', () => {
    const tracker = new FramePerfTracker();
    const scene = new THREE.Scene();
    const wall = new THREE.Group();
    wall.userData = { wallId: 'w1' };
    wall.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), new THREE.MeshStandardMaterial()));
    scene.add(wall);

    tracker.setActive(true);
    tracker.recordFrame(
      6.5,
      {
        calls: 42,
        triangles: 12000,
        points: 0,
        lines: 4,
        passes: {
          main: { count: 1, calls: 24, triangles: 7000, gpuMs: null },
          shadow: { count: 1, calls: 18, triangles: 5000, gpuMs: null },
          other: { count: 0, calls: 0, triangles: 0, gpuMs: null },
        },
      },
      true,
    );
    tracker.recordGpuTime(2.4, { main: 1.5, shadow: 0.9, other: 0 });
    const snap = tracker.sample({
      scene,
      pixelRatio: 1.5,
      bufferW: 1280,
      bufferH: 720,
      geometries: 18,
      textures: 9,
      programs: 5,
      shadowSize: 2048,
      gpuMemMB: 210,
    });

    expect(snap.cpuMs).toBeCloseTo(6.5);
    expect(snap.gpuMs).toBeCloseTo(2.4);
    expect(snap.gpuMemMB).toBe(210);
    expect(snap.drawCalls).toBe(42);
    expect(snap.passes.main.calls).toBe(24);
    expect(snap.passes.shadow.calls).toBe(18);
    expect(snap.passes.main.gpuMs).toBeCloseTo(1.5);
    expect(snap.passes.shadow.gpuMs).toBeCloseTo(0.9);
    expect(snap.memTrend.gpuMB).toEqual([210]);
    expect(snap.triangles).toBe(12000);
    expect(snap.lines).toBe(4);
    expect(snap.geometries).toBe(18);
    expect(snap.textures).toBe(9);
    expect(snap.programs).toBe(5);
    expect(snap.shadowUpdates).toBe(1);
    expect(snap.shadowUpdatedLastFrame).toBe(true);
    expect(snap.visibleMeshes).toBe(1);
    expect(snap.trisByType.walls).toBe(12);
  });
});
