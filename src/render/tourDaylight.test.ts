import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import showcase from '../../public/demo/home.room.json';
import { parseSceneJson } from '../lib/projectIO';
import type { Scene } from '../types/scene';
import { attachDaylight, bakeDaylight, daylightWindows, sunVector } from './tourDaylight';

const demo = parseSceneJson(JSON.stringify(showcase));
const wall = (id: string, x: number, y: number, bx: number, by: number) => ({
  id,
  a: { x, y },
  b: { x: bx, y: by },
  thickness: 0.1,
});
const exterior = {
  ...demo.openings[0],
  type: 'window' as const,
  closed: false,
  wallId: 'north',
  offset: 2,
  width: 1.5,
  height: 1.4,
  sill: 0.7,
};
const plan: Scene = {
  ...demo,
  furniture: [],
  rooms: [],
  openings: [exterior],
  walls: [
    wall('north', 0, 0, 4, 0),
    wall('east', 4, 0, 4, 6),
    wall('south', 4, 6, 0, 6),
    wall('west', 0, 6, 0, 0),
    wall('divider', 0, 3, 4, 3),
  ],
};

function sample(scene: Scene, depth: number) {
  const { rect, texture, tiles } = bakeDaylight(scene);
  const { width, height, data } = texture.image;
  const i = Math.floor(((2 - rect.x) * width) / rect.z);
  const j = Math.floor(((depth - rect.y) * height) / rect.w);
  const red = data![(j * width + i) * 4];
  texture.dispose();
  tiles.dispose();
  return red;
}

describe('tour daylight', () => {
  it('orients the sun only by exterior glazing', () => {
    const windows = daylightWindows({ walls: plan.walls, openings: [exterior, { ...exterior, wallId: 'divider' }] });
    expect(windows).toHaveLength(1);
    expect(windows[0].x).toBeCloseTo(2);
    expect(sunVector(windows).z).toBeLessThan(0);
    expect(sunVector(windows).y).toBeGreaterThan(0);
    expect(sample({ ...plan, openings: [] }, 1)).toBe(0);
  });

  it('attenuates with distance and recomputes occlusion across an edited door', () => {
    expect(sample(plan, 0.8)).toBeGreaterThan(sample(plan, 2.5));
    const door = { ...exterior, wallId: 'divider', type: 'door' as const, sill: 0, height: 2.1 };
    expect(sample(plan, 4)).toBe(0);
    expect(sample({ ...plan, openings: [exterior, door] }, 4)).toBeGreaterThan(0);
    expect(sample({ ...plan, openings: [exterior, { ...door, closed: true }] }, 4)).toBe(0);
    const cabinet = {
      ...demo.furniture[0],
      elevation: 0,
      rotation: 0,
      position: { x: 2, y: 1 },
      dims: { width: 1, height: 2, depth: 0.5 },
    };
    expect(sample({ ...plan, furniture: [cabinet] }, 2.5)).toBeLessThan(sample(plan, 2.5));
  });

  it('restores shared shader hooks and releases both fields on tour exit', () => {
    const scene = new THREE.Scene();
    const material = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
    scene.add(mesh, mesh.clone());
    const before = material.onBeforeCompile,
      key = material.customProgramCacheKey;
    const bake = bakeDaylight(plan);
    const dispose = vi.fn();
    bake.texture.addEventListener('dispose', dispose);
    bake.tiles.addEventListener('dispose', dispose);
    const detach = attachDaylight(scene, bake);
    expect(material.customProgramCacheKey()).toContain('tour-daylight');
    detach();
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(material.onBeforeCompile).toBe(before);
    expect(material.customProgramCacheKey).toBe(key);
    mesh.geometry.dispose();
    material.dispose();
  });
});
