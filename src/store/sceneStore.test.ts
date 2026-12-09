import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyScene, useScene } from './sceneStore';
import type { FurnitureItem } from '../types/scene';

const box = (id: string, x: number): FurnitureItem => ({
  id,
  catalogId: 'test',
  name: id,
  type: 'Box',
  dims: { width: 1, depth: 1, height: 1 },
  position: { x, y: 0 },
  rotation: 0,
  elevation: 0,
  source: 'custom',
});

describe('忽略碰撞', () => {
  beforeEach(() => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({ ...scene, settings: { ...scene.settings, keepInsideWalls: false }, furniture: [box('a', 0), box('b', 0.5)] });
  });

  it('is off by default, so overlapping items are flagged', () => {
    expect(createEmptyScene().settings.ignoreCollisions).toBe(false);
    expect(Object.keys(useScene.getState().collisions).sort()).toEqual(['a', 'b']);
  });

  it('clears every collision while on and brings them back when turned off', () => {
    useScene.getState().updateSettings({ ignoreCollisions: true });
    expect(useScene.getState().collisions).toEqual({});
    useScene.getState().updateSettings({ ignoreCollisions: false });
    expect(Object.keys(useScene.getState().collisions).sort()).toEqual(['a', 'b']);
  });

  it('lets a drag through even with 阻止碰撞 on', () => {
    useScene.getState().updateSettings({ preventCollisions: true, ignoreCollisions: true, snapToGrid: false, snapToWalls: false });
    useScene.getState().dragFurniture('a', { x: 0.4, y: 0 });
    expect(useScene.getState().scene.furniture.find((f) => f.id === 'a')!.position.x).toBeCloseTo(0.4);
  });
});

describe('锁定墙体', () => {
  beforeEach(() => {
    useScene.getState().loadScene(createEmptyScene());
    const st = useScene.getState();
    const w = st.addWall({ x: 0, y: 0 }, { x: 4, y: 0 });
    st.addOpening({ wallId: w, type: 'window', offset: 2, width: 1, height: 1, sill: 0.9 });
  });

  it('refuses selecting, moving, adding and deleting walls, doors and windows', () => {
    const st = useScene.getState();
    const wall = st.scene.walls[0];
    const win = st.scene.openings[0];
    st.select({ kind: 'opening', id: win.id });
    st.updateSettings({ lockWalls: true });
    expect(useScene.getState().selection).toBeNull();

    const before = useScene.getState().scene;
    st.select({ kind: 'wall', id: wall.id });
    st.select({ kind: 'opening', id: win.id });
    expect(useScene.getState().selection).toBeNull();
    st.updateOpening(win.id, { offset: 1 });
    st.updateWall(wall.id, { thickness: 0.3 });
    st.moveWallEndpoint(wall.id, 'b', { x: 5, y: 0 });
    expect(st.addWall({ x: 0, y: 1 }, { x: 1, y: 1 })).toBe('');
    expect(st.addOpening({ wallId: wall.id, type: 'door', offset: 0.6, width: 0.9, height: 2.1, sill: 0 })).toBe('');
    st.setStructure([], []);
    const after = useScene.getState().scene;
    expect(after.walls).toBe(before.walls);
    expect(after.openings).toBe(before.openings);
  });

  it('allows edits again once unlocked', () => {
    const st = useScene.getState();
    const win = st.scene.openings[0];
    st.updateSettings({ lockWalls: true });
    st.updateSettings({ lockWalls: false });
    st.updateOpening(win.id, { offset: 1 });
    expect(useScene.getState().scene.openings[0].offset).toBe(1);
  });
});

describe('nudgeSelection (arrow keys)', () => {
  beforeEach(() => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({
      ...scene,
      settings: { ...scene.settings, keepInsideWalls: false },
      walls: [
        { id: 'w1', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.15 },
        { id: 'w2', a: { x: 4, y: 0 }, b: { x: 4, y: 3 }, thickness: 0.15 },
      ],
      openings: [{ id: 'd', wallId: 'w1', type: 'door', offset: 2, width: 0.8, height: 2.05, sill: 0 } as never],
      furniture: [box('a', 1)],
    });
  });
  const st = () => useScene.getState();

  it('moves furniture by the step and undoes a run of presses at once', () => {
    st().select({ kind: 'furniture', id: 'a' });
    st().nudgeSelection(0.01, 0, true);
    st().nudgeSelection(0.01, 0, false);
    st().nudgeSelection(0, -0.1, false);
    const f = st().scene.furniture[0];
    expect(f.position.x).toBeCloseTo(1.02);
    expect(f.position.y).toBeCloseTo(-0.1);
    st().undo();
    expect(st().scene.furniture[0].position).toEqual({ x: 1, y: 0 });
  });

  it('moves a wall with its joined corners', () => {
    st().select({ kind: 'wall', id: 'w2' });
    st().nudgeSelection(0.1, 0);
    const [w1, w2] = st().scene.walls;
    expect(w2.a.x).toBeCloseTo(4.1);
    expect(w2.b.x).toBeCloseTo(4.1);
    expect(w1.b.x).toBeCloseTo(4.1);
    expect(w1.a.x).toBe(0);
  });

  it('slides a door along its wall', () => {
    st().select({ kind: 'opening', id: 'd' });
    st().nudgeSelection(-0.1, 0.5);
    expect(st().scene.openings[0].offset).toBeCloseTo(1.9);
  });

  it('updates furniture dimensions with scaleModel flag and supports undo', () => {
    st().updateFurniture('a', { dims: { width: 0.6, depth: 0.35, height: 1.1 }, scaleModel: true, fittedToModel: true });
    expect(st().scene.furniture[0].dims).toEqual({ width: 0.6, depth: 0.35, height: 1.1 });
    expect(st().scene.furniture[0].scaleModel).toBe(true);
    st().undo();
    expect(st().scene.furniture[0].dims).toEqual({ width: 1, depth: 1, height: 1 });
  });

  it('duplicates a wall-mounted mirror side-by-side along the wall and flips left near a corner', () => {
    const mirror = {
      id: 'm1',
      catalogId: 'wall-mirror',
      name: 'Mirror',
      type: 'mirror',
      dims: { width: 0.4, depth: 0.03, height: 0.4 },
      position: { x: 2.0, y: 0.095 },
      rotation: 0,
      elevation: 1.01,
      source: 'appliance' as const,
    };
    useScene.getState().loadScene({
      ...createEmptyScene(),
      walls: [
        { id: 'w1', a: { x: 0, y: 0 }, b: { x: 4, y: 0 }, thickness: 0.15 },
        { id: 'w2', a: { x: 4, y: 0 }, b: { x: 4, y: 3 }, thickness: 0.15 },
        { id: 'w3', a: { x: 4, y: 3 }, b: { x: 0, y: 3 }, thickness: 0.15 },
        { id: 'w4', a: { x: 0, y: 3 }, b: { x: 0, y: 0 }, thickness: 0.15 },
      ],
      furniture: [mirror],
    });
    st().select({ kind: 'furniture', id: 'm1' });
    st().duplicateSelection();

    expect(st().scene.furniture).toHaveLength(2);
    const copy1 = st().scene.furniture[1];
    // Stays flush on the exact same north wall (y ≈ 0.095), shifted 48 cm to the right
    expect(copy1.position.y).toBeCloseTo(0.095, 3);
    expect(copy1.position.x).toBeCloseTo(2.48, 3);
    expect(copy1.elevation).toBe(1.01);
    expect(copy1.dims).not.toBe(mirror.dims);

    // Near the right corner, duplicating flips cleanly to the left along the same wall
    st().updateFurniture('m1', { position: { x: 3.65, y: 0.095 } });
    st().select({ kind: 'furniture', id: 'm1' });
    st().duplicateSelection();
    const copy2 = st().scene.furniture[2];
    expect(copy2.position.y).toBeCloseTo(0.095, 3);
    expect(copy2.position.x).toBeCloseTo(3.17, 3);
  });
});

describe('box-select (pick several)', () => {
  beforeEach(() => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({ ...scene, settings: { ...scene.settings, keepInsideWalls: false }, furniture: [box('a', 0), box('b', 3), box('c', 6)] });
  });

  it('deletes every picked item in one undo step', () => {
    const st = useScene.getState();
    st.pick([{ kind: 'furniture', id: 'a' }, { kind: 'furniture', id: 'c' }]);
    expect(useScene.getState().picked).toHaveLength(2);
    expect(useScene.getState().selection).toBeNull();
    useScene.getState().deleteSelection();
    expect(useScene.getState().scene.furniture.map((f) => f.id)).toEqual(['b']);
    expect(useScene.getState().picked).toEqual([]);
    useScene.getState().undo();
    expect(useScene.getState().scene.furniture.map((f) => f.id)).toEqual(['a', 'b', 'c']);
  });

  it('one picked item becomes the ordinary selection', () => {
    useScene.getState().pick([{ kind: 'furniture', id: 'b' }]);
    expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: 'b' });
    expect(useScene.getState().picked).toEqual([]);
  });

  it('selecting one item clears the group', () => {
    const st = useScene.getState();
    st.pick([{ kind: 'furniture', id: 'a' }, { kind: 'furniture', id: 'b' }]);
    useScene.getState().select(null);
    expect(useScene.getState().picked).toEqual([]);
  });
});
