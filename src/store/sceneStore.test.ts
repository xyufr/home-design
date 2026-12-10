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

describe('锁定家具', () => {
  beforeEach(() => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({ ...scene, settings: { ...scene.settings, keepInsideWalls: false, snapToGrid: false, snapToWalls: false }, furniture: [box('a', 0), box('b', 3)] });
  });
  const a = () => useScene.getState().scene.furniture.find((f) => f.id === 'a');

  it('is unlocked by default', () => {
    expect(a()!.locked).toBeUndefined();
  });

  it('refuses selecting, moving, rotating, editing and deleting a locked piece', () => {
    const st = useScene.getState();
    st.select({ kind: 'furniture', id: 'a' });
    st.updateFurniture('a', { locked: true });
    expect(useScene.getState().selection).toBeNull();
    st.select({ kind: 'furniture', id: 'a' });
    expect(useScene.getState().selection).toBeNull();
    st.dragFurniture('a', { x: 1, y: 1 });
    st.rotateFurniture('a', Math.PI / 2);
    st.updateFurniture('a', { dims: { width: 2, depth: 2, height: 2 }, label: 'x' }, { ignoreLock: true });
    st.pick([{ kind: 'furniture', id: 'a' }, { kind: 'furniture', id: 'b' }]);
    expect(useScene.getState().picked).toEqual([]);
    expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: 'b' });
    st.deleteSelection();
    expect(a()).toMatchObject({ position: { x: 0, y: 0 }, rotation: 0, dims: { width: 1, depth: 1, height: 1 }, locked: true });
    expect(a()!.label).toBeUndefined();
  });

  it('allows edits again once unlocked', () => {
    const st = useScene.getState();
    st.updateFurniture('a', { locked: true });
    st.updateFurniture('a', { locked: false });
    expect(a()!.locked).toBeUndefined();
    st.rotateFurniture('a', Math.PI / 2);
    expect(a()!.rotation).toBeCloseTo(Math.PI / 2);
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

  it('moves the whole group together from where the drag began, in one undo step', () => {
    const st = useScene.getState();
    st.pick([{ kind: 'furniture', id: 'a' }, { kind: 'furniture', id: 'c' }]);
    const base = useScene.getState().scene;
    useScene.getState().checkpoint();
    useScene.getState().movePicked(0.5, 1, { base, history: false });
    useScene.getState().movePicked(1, 2, { base, history: false });
    const pos = () => Object.fromEntries(useScene.getState().scene.furniture.map((f) => [f.id, f.position]));
    expect(pos()).toEqual({ a: { x: 1, y: 2 }, b: { x: 3, y: 0 }, c: { x: 7, y: 2 } });
    useScene.getState().undo();
    expect(pos()).toEqual({ a: { x: 0, y: 0 }, b: { x: 3, y: 0 }, c: { x: 6, y: 0 } });
  });

  it('arrow keys nudge the whole group', () => {
    useScene.getState().pick([{ kind: 'furniture', id: 'a' }, { kind: 'furniture', id: 'b' }]);
    useScene.getState().nudgeSelection(0.1, 0);
    expect(useScene.getState().scene.furniture.map((f) => f.position.x)).toEqual([0.1, 3.1, 6]);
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

describe('box-select with walls', () => {
  const wall = (id: string, ax: number, ay: number, bx: number, by: number) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.1 });
  beforeEach(() => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({
      ...scene,
      settings: { ...scene.settings, keepInsideWalls: false, lockWalls: false },
      // an L: w1 along the top, w2 down the right, sharing the corner (4, 0); w3 apart
      walls: [wall('w1', 0, 0, 4, 0), wall('w2', 4, 0, 4, 3), wall('w3', 10, 0, 10, 3)],
      openings: [{ id: 'd1', wallId: 'w1', type: 'door', offset: 2, width: 0.9, height: 2.1, sill: 0 }],
      furniture: [box('a', 2)], // at (2, 0)
    });
  });

  it('skips redundant commits when dragFurniture snaps to the same position', () => {
    const scene = createEmptyScene();
    useScene.getState().loadScene({
      ...scene,
      settings: { ...scene.settings, snapToGrid: true, gridSize: 0.1, snapToWalls: false, keepInsideWalls: false },
      furniture: [box('a', 1), box('b', 4)],
    });
    const beforeScene = useScene.getState().scene;
    const beforeCollisions = useScene.getState().collisions;
    // 1.02 rounds back to 1.0 on a 10 cm grid -> must be a no-op (no re-render / shadow rebuild)
    useScene.getState().dragFurniture('a', { x: 1.02, y: 0.01 });
    expect(useScene.getState().scene).toBe(beforeScene);
    expect(useScene.getState().collisions).toBe(beforeCollisions);

    // 1.08 rounds to 1.1 -> commits cleanly
    useScene.getState().dragFurniture('a', { x: 1.08, y: 0 });
    expect(useScene.getState().scene).not.toBe(beforeScene);
    expect(useScene.getState().scene.furniture[0].position.x).toBeCloseTo(1.1);
  });

  it('deleting a picked wall takes its doors with it', () => {
    useScene.getState().pick([{ kind: 'wall', id: 'w1' }, { kind: 'furniture', id: 'a' }]);
    useScene.getState().deleteSelection();
    const s = useScene.getState().scene;
    expect(s.walls.map((w) => w.id)).toEqual(['w2', 'w3']);
    expect(s.openings).toEqual([]);
    expect(s.furniture).toEqual([]);
  });

  it('moving a picked wall carries its door and drags the shared corner of the next wall', () => {
    useScene.getState().pick([{ kind: 'wall', id: 'w1' }, { kind: 'furniture', id: 'a' }]);
    useScene.getState().movePicked(0, 1);
    const s = useScene.getState().scene;
    const w = Object.fromEntries(s.walls.map((x) => [x.id, x]));
    expect(w.w1.a).toEqual({ x: 0, y: 1 });
    expect(w.w1.b).toEqual({ x: 4, y: 1 });
    expect(w.w2.a).toEqual({ x: 4, y: 1 }); // corner followed
    expect(w.w2.b).toEqual({ x: 4, y: 3 }); // far end stays
    expect(w.w3.a).toEqual({ x: 10, y: 0 });
    expect(s.openings[0].offset).toBe(2); // the door rides along on its wall
    expect(s.furniture[0].position).toEqual({ x: 2, y: 1 });
  });

  it('leaves walls alone while they are locked', () => {
    useScene.getState().updateSettings({ lockWalls: true });
    useScene.getState().pick([{ kind: 'wall', id: 'w1' }, { kind: 'furniture', id: 'a' }]);
    expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: 'a' });
  });
});
