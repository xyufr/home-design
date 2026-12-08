import { describe, expect, it } from 'vitest';
import { applyRecognition } from '.';

describe('applyRecognition', () => {
  it('gives every recognised wall the default thickness, whatever the stroke width', () => {
    const bg = { src: '', pixelWidth: 100, pixelHeight: 100, x: 1, y: 2, metersPerPixel: 0.01, opacity: 1, visible: true, locked: true };
    const r = applyRecognition(
      { walls: [{ a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, thickness: 5 }, { a: { x: 0, y: 0 }, b: { x: 0, y: 50 } }], openings: [] },
      bg, 0.15, () => Math.random().toString(36),
    );
    expect(r.walls.map((w) => w.thickness)).toEqual([0.15, 0.15]);
    expect(r.walls[0].b).toEqual({ x: 2, y: 2 });
  });
});
