import { describe, expect, it } from 'vitest';
import { DECOR_GAP, wallStandoff } from './wallDecor';
import type { Wall } from '../types/scene';

// a wall along y = 0, 10 cm thick: its faces are at y = ±0.05
const wall: Wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 5, y: 0 }, thickness: 0.1 };
const frame = (y: number, rotation = 0, elevation = 1.4, depth = 0.03) => ({ position: { x: 2, y }, rotation, elevation, dims: { width: 0.4, depth, height: 0.5 } });

describe('wall decor standoff', () => {
  it('moves a frame flush against the wall off it, along its front', () => {
    // back at y = 0.05 (the wall face), facing +y
    const s = wallStandoff(frame(0.05 + 0.015), [wall])!;
    expect(s.x).toBeCloseTo(0);
    expect(s.y).toBeCloseTo(DECOR_GAP);
  });

  it('pulls one sunk into the wall right out', () => {
    const s = wallStandoff(frame(0.04), [wall])!; // back 2.5 cm into the wall
    expect(s.y).toBeCloseTo(0.025 + DECOR_GAP);
  });

  it('works on the other side of the wall, facing the other way', () => {
    const s = wallStandoff(frame(-0.065, Math.PI), [wall])!;
    expect(s.y).toBeCloseTo(-DECOR_GAP);
  });

  it('leaves alone what is not hung on a wall', () => {
    expect(wallStandoff(frame(0.065, 0, 0), [wall])).toBeNull(); // on the floor
    expect(wallStandoff(frame(0.5), [wall])).toBeNull(); // away from the wall
    expect(wallStandoff(frame(0.065, 0, 1.4, 0.6), [wall])).toBeNull(); // a deep wall cabinet
    expect(wallStandoff(frame(0.065, Math.PI / 2), [wall])).toBeNull(); // side-on to the wall
  });
});
