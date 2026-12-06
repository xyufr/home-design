import { describe, expect, it } from 'vitest';
import { detectWalls } from './detectWalls';

/** tiny raster helper: white paper, draw grey-filled / dark rectangles */
function canvas(w: number, h: number) {
  const g = new Uint8Array(w * h).fill(255);
  const rect = (x0: number, y0: number, x1: number, y1: number, v = 60) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * w + x] = v;
  };
  return { g, rect };
}

const MPP = 0.02; // 2 cm per pixel

/**
 * 6 × 4 m room (300 × 200 px) with 16 cm exterior walls, a 10 cm partition
 * at x≈152 containing an 80 cm door, a 1.2 m window in the top wall drawn as
 * glazing lines, plus noise: 1 px lines and 2 px "text".
 */
function room() {
  const W = 360;
  const H = 260;
  const { g, rect } = canvas(W, H);
  // exterior walls, 8 px thick
  rect(20, 20, 320, 28); // top
  rect(20, 212, 320, 220); // bottom
  rect(20, 20, 28, 220); // left
  rect(312, 20, 320, 220); // right
  // window gap in the top wall x 200..260, with two glazing lines through it
  rect(200, 20, 260, 28, 255);
  rect(200, 21, 260, 22, 80);
  rect(200, 25, 260, 26, 80);
  // partition 5 px at x 150..155 with a door gap y 100..140 (80 cm)
  rect(150, 28, 155, 100);
  rect(150, 140, 155, 212);
  // noise: a thin dimension line and some 2 px text
  rect(40, 240, 300, 241, 0);
  rect(60, 120, 62, 132, 0);
  rect(64, 120, 70, 122, 0);
  // right wall: a 1 m window drawn as a single centre line
  rect(312, 60, 320, 110, 255);
  rect(312, 84, 320, 85, 255);
  rect(315, 60, 316, 110, 80);
  // bottom wall: a 1.6 m window drawn hollow (both wall faces continue as outlines)
  rect(60, 212, 140, 220, 255);
  rect(60, 212, 140, 213, 70);
  rect(60, 219, 140, 220, 70);
  // a bold room label: thick enough to survive the opening, but floating free
  rect(60, 60, 90, 66, 40);
  // a door leaf line in the gap (1 px)
  rect(155, 100, 185, 101, 0);
  return { g, W, H };
}

describe('detectWalls', () => {
  const { g, W, H } = room();
  const res = detectWalls(g, W, H, { metersPerPixel: MPP });

  it('finds the five walls and ignores noise', () => {
    expect(res.walls).toHaveLength(5);
  });

  it('measures thickness and joins corners on centre lines', () => {
    const top = res.walls.find((w) => w.a.y === w.b.y && w.a.y < 30)!;
    expect(top.a.y).toBeCloseTo(24);
    expect(top.thickness).toBe(8);
    // ends snapped onto the left / right wall centre lines
    expect(top.a.x).toBeCloseTo(24);
    expect(top.b.x).toBeCloseTo(316);
  });

  it('recognises single-line and hollow windows in the outline', () => {
    const wins = res.openings.filter((o) => o.type === 'window');
    expect(wins).toHaveLength(3);
    const right = wins.find((o) => res.walls[o.wallIndex].a.x > 300)!;
    expect(res.walls[right.wallIndex].a.y + right.offset).toBeCloseTo(85);
    expect(right.width).toBeCloseTo(50);
    const bottom = wins.find((o) => res.walls[o.wallIndex].a.y > 200)!;
    expect(res.walls[bottom.wallIndex].a.x + bottom.offset).toBeCloseTo(100);
    expect(bottom.width).toBeCloseTo(80);
    expect(res.openings.filter((o) => o.type === 'door')).toHaveLength(1);
  });

  it('turns the partition gap into a door and the glazed gap into a window', () => {
    const door = res.openings.find((o) => o.type === 'door')!;
    const win = res.openings.find((o) => o.type === 'window' && res.walls[o.wallIndex].a.y < 30)!;
    expect(door).toBeTruthy();
    expect(win).toBeTruthy();
    const part = res.walls[door.wallIndex];
    expect(part.a.x).toBeCloseTo(152.5);
    expect(part.a.y + door.offset).toBeCloseTo(120); // gap centre
    expect(door.width).toBeCloseTo(40);
    const top = res.walls[win.wallIndex];
    expect(top.a.x + win.offset).toBeCloseTo(230);
    expect(win.width).toBeCloseTo(60);
  });

  it('reports nothing on a blank page', () => {
    const blank = new Uint8Array(100 * 100).fill(255);
    const r = detectWalls(blank, 100, 100, { metersPerPixel: MPP });
    expect(r.walls).toHaveLength(0);
    expect(r.warnings?.length).toBe(1);
  });
});
