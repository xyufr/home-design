import { describe, expect, it } from 'vitest';
import type { RoomMap } from './rooms';
import { roomShadowFit } from './roomShadow';

function map(): RoomMap {
  // 6 × 2 cells of 0.5 m: room 0 in columns 0–1, a wall column, room 1 in columns 3–5
  const cols = 6, rows = 2;
  const labels = new Int32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) labels[r * cols + c] = c < 2 ? 0 : c === 2 ? -1 : 1;
  }
  return {
    mask: { x: 10, y: 20, res: 0.5, cols, rows } as RoomMap['mask'],
    labels,
    rooms: [],
  };
}

describe('roomShadowFit', () => {
  it('centres on the room box and covers its 3D diagonal plus the margin', () => {
    const fit = roomShadowFit(map(), 1, 2, 0)!;
    expect(fit.cx).toBeCloseTo(12.25);
    expect(fit.cz).toBeCloseTo(20.5);
    expect(fit.half).toBeCloseTo(Math.hypot(1.5, 1, 2) / 2);
  });

  it('adds the margin', () => {
    const m = map();
    expect(roomShadowFit(m, 0, 2, 1.5)!.half - roomShadowFit(m, 0, 2, 0)!.half).toBeCloseTo(1.5);
  });

  it('gives null outside every room', () => {
    expect(roomShadowFit(map(), -1, 2)).toBeNull();
    expect(roomShadowFit(map(), 7, 2)).toBeNull();
  });
});
