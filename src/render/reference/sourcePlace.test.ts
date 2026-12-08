import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { demoScene } from '../../lib/demoScene';
import type { Scene, Wall } from '../../types/scene';
import { placeFromSourceClick } from './sourcePlace';

const wall = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({
  id,
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
  thickness: 0.1,
});

function cameraAt(pos: [number, number, number], target: [number, number, number], fov = 50, width = 800, height = 600) {
  const cam = new THREE.PerspectiveCamera(fov, width / height, 0.05, 300);
  cam.position.set(...pos);
  cam.lookAt(...target);
  cam.updateMatrixWorld(true);
  return { matrix: cam.matrixWorld.toArray(), fov, width, height };
}

describe('placeFromSourceClick', () => {
  const scene: Scene = {
    ...demoScene(),
    walls: [wall('north', 0, 0, 4, 0), wall('south', 4, 4, 0, 4)],
    openings: [],
    furniture: [],
    rooms: [],
  };

  it('places a wall clock flush on the clicked wall face at the clicked height', () => {
    // camera at (2, 1.6, 3) looking straight at the centre of the north wall (2, 1.6, 0)
    const cam = cameraAt([2, 1.6, 3], [2, 1.6, 0]);
    const res = placeFromSourceClick(
      scene,
      cam,
      { x: 400, y: 300 },
      { width: 0.3, depth: 0.045, height: 0.3 },
      { wallMount: true, defaultElevation: 1.75 },
    );
    expect(res).not.toBeNull();
    expect(res!.surface).toBe('wall');
    expect(res!.position.x).toBeCloseTo(2, 2);
    // wall half-thickness (0.05) + clock half-depth (0.0225) + 0.005 = 0.0775
    expect(res!.position.y).toBeCloseTo(0.0775, 2);
    // facing +Z (out from the north wall toward the camera) -> rotation 0
    expect(Math.abs(res!.rotation)).toBeLessThan(1e-5);
    // centred vertically around hitY = 1.6 -> elevation = 1.6 - 0.15 = 1.45
    expect(res!.elevation).toBeCloseTo(1.45, 2);
  });

  it('ignores hidden cutaway front walls and hits the visible back wall', () => {
    // camera outside looking through the south wall toward the north wall
    const cam = {
      ...cameraAt([2, 1.6, 6], [2, 1.6, 0]),
      cutaway: { ids: ['south'], mode: 'hide' as const },
    };
    const res = placeFromSourceClick(
      scene,
      cam,
      { x: 400, y: 300 },
      { width: 0.3, depth: 0.045, height: 0.3 },
      { wallMount: true, defaultElevation: 1.75 },
    );
    expect(res).not.toBeNull();
    expect(res!.surface).toBe('wall');
    // landed on north wall (z ≈ 0.08), NOT south wall (z ≈ 4)
    expect(res!.position.y).toBeLessThan(0.2);
  });

  it('places floor-standing furniture on the clicked floor point', () => {
    const cam = cameraAt([2, 3, 4], [2, 0, 2]);
    const res = placeFromSourceClick(
      scene,
      cam,
      { x: 400, y: 300 },
      { width: 0.6, depth: 0.6, height: 0.8 },
      { wallMount: false, defaultElevation: 0 },
    );
    expect(res).not.toBeNull();
    expect(res!.surface).toBe('floor');
    expect(res!.position.x).toBeCloseTo(2, 2);
    expect(res!.position.y).toBeCloseTo(2, 2);
    expect(res!.elevation).toBe(0);
  });
});
