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
