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
