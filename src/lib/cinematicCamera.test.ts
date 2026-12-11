import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import showcase from '../../public/demo/home.room.json';
import { parseSceneJson } from './projectIO';
import { cameraSpace, CinematicCamera } from './cinematicCamera';
import { planTour, pointAt } from './tourRoute';
import type { Scene, Vec2 } from '../types/scene';

const scene = parseSceneJson(JSON.stringify(showcase));
const plan = planTour(scene)!;

describe('cinematic tour camera', () => {
  it('tests a counter at ray height, a suspended cabinet, closed doors, jambs and the ceiling', () => {
    const layout: Scene = { ...scene, rooms: [], furniture: [], openings: [],
      walls: [{ id: 'wall', a: { x: 2, y: -3 }, b: { x: 2, y: 3 }, thickness: 0.12 }],
    };
    const counter = { ...scene.furniture[0], position: { x: 0, y: 0 }, elevation: 0, rotation: Math.PI / 3,
      dims: { width: 1.8, depth: 0.4, height: 0.90 } };
    layout.furniture = [counter, { ...counter, id: 'cabinet', elevation: 1.8, dims: { ...counter.dims, height: 0.5 } }];
    const door = { ...scene.openings[0], type: 'door' as const, closed: false, wallId: 'wall', offset: 3, width: 0.8, sill: 0, height: 2.1 };
    layout.openings = [door];
    const space = cameraSpace(layout);
    const lens = new Vector3(-1, 1.5, 0);
    expect(space.clear(lens, new Vector3(1, 0.90, 0))).toBe(true);
    expect(space.clear(lens, new Vector3(1, 0.045, 0))).toBe(false);
    expect(space.lensFree(new Vector3(0, 1.15, 0))).toBe(true);
    expect(space.lensFree(new Vector3(0, 1.7, 0))).toBe(false);
    expect(space.lensFree(new Vector3(0, layout.settings.wallHeight - 0.05, 0))).toBe(false);
    const acrossDoor = (z: number) => [new Vector3(1.6, 1.4, z), new Vector3(2.4, 1.4, z)] as const;
    expect(space.clear(...acrossDoor(0), 0.18)).toBe(true);
    expect(space.clear(...acrossDoor(0.25), 0.18)).toBe(false);
    layout.openings = [{ ...door, closed: true }];
    expect(cameraSpace(layout).clear(...acrossDoor(0))).toBe(false);
  });

  it('moves continuously when a counter starts to cover the feet and a nearby clear shot is available', () => {
    const counter = { ...scene.furniture[0], position: { x: 0.3, y: 1.4 }, rotation: 0,
      dims: { width: 0.8, depth: 0.6, height: 0.9 }, elevation: 0 };
    const space = cameraSpace({ ...scene, walls: [], openings: [], furniture: [counter] });
    const director = new CinematicCamera(space);
    const camera = new PerspectiveCamera(54, 1.5, 0.15, 80);
    const look = new Vector3();
    const previous = new Vector3();
    for (let frame = 0; frame < 180; frame++) {
      const p = { x: -1.6 + frame * 0.02, y: 0 };
      previous.copy(camera.position);
      director.update(camera, look, {
        p, back: { x: 0, y: 1 }, piece: null, aspect: camera.aspect,
        ahead: { x: p.x + 0.35, y: 0 }, nextTurn: { x: p.x + 0.85, y: 0 },
      }, 'walk', frame === 0, 1 / 30);
      if (frame > 0) {
        expect(camera.position.distanceTo(previous)).toBeLessThan(0.13);
        expect(space.clear(previous, camera.position, 0.18)).toBe(true);
      }
      expect(space.clear(camera.position, new Vector3(p.x, 0.045, p.y))).toBe(true);
    }
  });

  it('finds a clear lens position even when a low object on a custom route covers the shoes', () => {
    const lowBox = { ...scene.furniture[0], position: { x: 3, y: 2 }, rotation: 0, elevation: 0,
      dims: { width: 0.6, depth: 0.6, height: 0.12 } };
    const space = cameraSpace({ ...scene, walls: [], openings: [], furniture: [lowBox] });
    const camera = new PerspectiveCamera(54, 1, 0.15, 80);
    new CinematicCamera(space).update(camera, new Vector3(), {
      p: lowBox.position, back: { x: 0, y: 1 }, aspect: 1, piece: null,
    }, 'greet', true, 0.05);
    expect(space.lensFree(camera.position)).toBe(true);
    expect(space.clear(camera.position, new Vector3(3, 0.7, 2))).toBe(true);
    expect(space.clear(camera.position, new Vector3(3, 0.045, 2))).toBe(false);
  });

  it.each([16 / 9, 9 / 16, 21 / 9])('keeps Bean visible and in frame along the showcase route at aspect %f', aspect => {
    const space = cameraSpace(scene);
    const director = new CinematicCamera(space);
    const camera = new PerspectiveCamera(54, aspect, 0.15, 80);
    const look = new Vector3();
    function check(p: Vec2) {
      camera.lookAt(look);
      camera.updateMatrixWorld();
      expect(space.lensFree(camera.position)).toBe(true);
      expect(camera.fov).toBeLessThanOrEqual(62);
      const horizontalFov = 2 * Math.atan(Math.tan(camera.fov * Math.PI / 360) * aspect) * 180 / Math.PI;
      expect(horizontalFov).toBeLessThanOrEqual(96.01);
      for (const height of [0.045, 0.43, 0.73, 1.00]) {
        const point = new Vector3(p.x, height, p.y);
        expect(space.clear(camera.position, point), 'occluded at height ' + height).toBe(true);
        point.project(camera);
        expect(Math.max(Math.abs(point.x), Math.abs(point.y))).toBeLessThan(0.97);
        expect(point.z).toBeGreaterThan(-1);
        expect(point.z).toBeLessThan(1);
      }
    }
    for (let distance = 0; distance < plan.length; distance += 0.04) {
      const { p, dir } = pointAt(plan, distance);
      director.update(camera, look, {
        p,
        back: { x: -dir.x, y: -dir.y },
        piece: null,
        aspect,
        ahead: pointAt(plan, distance + 0.35).p,
        nextTurn: pointAt(plan, distance + 0.85).p,
        trail: pointAt(plan, distance - 1.65).p,
      }, 'walk', distance === 0, 0.05);
      check(p);
    }
    for (const room of plan.stops) {
      for (const piece of [null, ...room.pieces]) {
        const { p, dir } = pointAt(plan, room.s);
        for (let frame = 0; frame < 20; frame++) {
          director.update(camera, look, { p, back: dir, piece, room, aspect }, piece?.id ?? room.name, !piece && frame === 0, 0.05);
          check(p);
        }
      }
    }
  });
});
