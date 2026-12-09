import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_ENHANCE } from './materials/types';
import { SCENE_LIGHTING_PROFILES } from './environments';
import { EYE_HEIGHT, walkView } from './views';
import { applyLook } from './reference/apply';
import { sceneRooms } from '../lib/rooms';
import type { Wall } from '../types/scene';

const w = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({
  id,
  a: { x: ax, y: ay },
  b: { x: bx, y: by },
  thickness: 0.12,
});

describe('photorealistic render presets and camera', () => {
  it('enables edge bevel highlights and enhanced materials by default', () => {
    expect(DEFAULT_ENHANCE.mode).toBe('enhanced');
    expect(DEFAULT_ENHANCE.bevel).toBe(true);
  });

  it('keeps independent lighting profiles for isometric floorplan and interior photography', () => {
    const iso = SCENE_LIGHTING_PROFILES.iso;
    const interior = SCENE_LIGHTING_PROFILES.interior;
    expect(iso.ceiling).toBe('auto');
    expect(iso.cutaway).toBe('lower');
    expect(iso.roomLights).toBe(false);

    expect(interior.ceiling).toBe('auto');
    expect(interior.cutaway).toBe('none');
    expect(interior.sunElevation).toBeLessThan(iso.sunElevation);
    expect(interior.envIntensity).toBeGreaterThan(iso.envIntensity);
    expect(interior.toneMapping).toBe('agx');
  });

  it('frames interior photography at ~1.6 m eye height with a natural wide-angle lens', () => {
    const walls = [w('n', 0, 0, 5, 0), w('e', 5, 0, 5, 4), w('s', 5, 4, 0, 4), w('w', 0, 4, 0, 0)];
    const map = sceneRooms({ walls })!;
    const cam = walkView(map, 0)!;
    expect(cam.position.y).toBeCloseTo(EYE_HEIGHT, 2);
    expect(cam.position.y).toBeCloseTo(1.6, 1);
    expect(cam.fov).toBeGreaterThanOrEqual(46);
    expect(cam.fov).toBeLessThanOrEqual(56);
    expect(cam.target.y).toBeGreaterThanOrEqual(1.2);
    expect(cam.target.y).toBeLessThanOrEqual(1.5);
  });

  it('applies visible fabric sheen from reference look even when preserving the model’s original colour', () => {
    const base = new THREE.MeshStandardMaterial({ color: '#6b7075', roughness: 0.9 });
    const out = applyLook(
      base,
      { roughness: 0.88, sheen: 0.65, normalBoost: 1.2 },
      1,
      { color: false, roughness: true, normal: true, metalness: true, sheen: true, clearcoat: true },
    )!;
    expect(out).not.toBeNull();
    expect(out.sheen).toBeCloseTo(0.65, 2);
    // sheenColor must be derived from the material colour (lightened toward warm white), not black
    expect(out.sheenColor.r).toBeGreaterThan(0.4);
    expect(out.sheenColor.g).toBeGreaterThan(0.4);
    expect(out.sheenColor.b).toBeGreaterThan(0.4);
    // the model's original colour is preserved untouched
    expect(out.color.getHexString()).toBe(base.color.getHexString());
    base.dispose();
    out.dispose();
  });
});
