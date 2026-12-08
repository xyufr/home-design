import { describe, expect, it } from 'vitest';
import { clampMenuPos } from './FloorPlanContextMenu';

describe('clampMenuPos', () => {
  it('keeps coordinates inside viewport bounds', () => {
    expect(clampMenuPos(200, 150, 180, 90, 1280, 720)).toEqual({ x: 200, y: 150 });
  });

  it('clamps right and bottom overflow with margin', () => {
    expect(clampMenuPos(1250, 700, 180, 90, 1280, 720, 8)).toEqual({ x: 1092, y: 622 });
  });

  it('clamps negative or edge coordinates to the margin', () => {
    expect(clampMenuPos(2, -10, 180, 90, 1280, 720, 8)).toEqual({ x: 8, y: 8 });
  });
});
