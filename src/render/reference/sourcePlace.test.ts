import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { demoScene } from '../../lib/demoScene';
import type { Scene, Wall } from '../../types/scene';
import { nudgeFurniture, placeFromSourceClick } from './sourcePlace';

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

  it('nudges wall-mounted items visually left/right along the wall and up/down in height', () => {
    const cam = cameraAt([2, 1.6, 3], [2, 1.6, 0]);
    const clock = { position: { x: 2, y: 0.08 }, rotation: 0, elevation: 1.5, dims: { width: 0.3, depth: 0.05, height: 0.3 } };
    const right = nudgeFurniture(clock, 'right', 0.1, { wallMount: true, wallHeight: 2.7, cameraMatrix: cam.matrix });
    expect(right.position.x).toBeCloseTo(2.1, 4);
    expect(right.position.y).toBeCloseTo(0.08, 4);
    expect(right.elevation).toBeCloseTo(1.5, 4);

    const up = nudgeFurniture(clock, 'up', 0.2, { wallMount: true, wallHeight: 2.7, cameraMatrix: cam.matrix });
    expect(up.elevation).toBeCloseTo(1.7, 4);

    // clamped to wallHeight - itemHeight
    const ceiling = nudgeFurniture(clock, 'up', 5, { wallMount: true, wallHeight: 2.7, cameraMatrix: cam.matrix });
    expect(ceiling.elevation).toBeCloseTo(2.4, 4);
  });

  it('nudges floor items aligned with the 3D camera view', () => {
    const cam = cameraAt([2, 3, 5], [2, 0, 2]);
    const chair = { position: { x: 2, y: 2 }, rotation: 0, elevation: 0, dims: { width: 0.5, depth: 0.5, height: 0.8 } };
    const fwd = nudgeFurniture(chair, 'up', 0.2, { wallMount: false, wallHeight: 2.7, cameraMatrix: cam.matrix });
    // looking toward -Z, so 'up' (forward) decreases y (world Z)
    expect(fwd.position.x).toBeCloseTo(2, 4);
    expect(fwd.position.y).toBeCloseTo(1.8, 4);
    const left = nudgeFurniture(chair, 'left', 0.2, { wallMount: false, wallHeight: 2.7, cameraMatrix: cam.matrix });
    expect(left.position.x).toBeCloseTo(1.8, 4);
    expect(left.position.y).toBeCloseTo(2, 4);
  });
});
