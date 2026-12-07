import * as THREE from 'three';

/**
 * Quilted mattress ticking: soft diamond stitching on off-white, a small
 * four-petal flower in each diamond and a dotted stitch round it (original,
 * drawn on a canvas). One tile covers MATTRESS_TILE metres square and repeats
 * seamlessly both ways.
 */
export const MATTRESS_TILE = 0.3;

let cached: THREE.CanvasTexture | null = null;

export function mattressTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f5f3ee';
  g.fillRect(0, 0, S, S);

  // two diamonds per tile edge; draw each motif at its copies one tile away
  // so the pattern wraps
  const n = 2;
  const cell = S / n;
  const around = (fn: (ox: number, oy: number) => void) => {
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy);
  };

  // padding: each diamond lightly shaded towards its stitched edges
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= n; j++) {
      for (const [cx, cy] of [[(i + 0.5) * cell, j * cell], [i * cell, (j + 0.5) * cell]]) {
        const grad = g.createRadialGradient(cx, cy, cell * 0.08, cx, cy, cell * 0.72);
        grad.addColorStop(0, 'rgba(255,255,255,0.55)');
        grad.addColorStop(1, 'rgba(196,190,178,0.0)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(cx, cy - cell / 2);
        g.lineTo(cx + cell / 2, cy);
        g.lineTo(cx, cy + cell / 2);
        g.lineTo(cx - cell / 2, cy);
        g.closePath();
        g.fill();
      }
    }
  }

  // diamond quilting seams: a soft shadow line with a light stitch beside it
  const seams = (style: string, width: number, offset: number, dash: number[] = []) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.setLineDash(dash);
    g.beginPath();
    for (let k = -2 * n; k <= 2 * n; k++) {
      const x = k * cell + offset;
      g.moveTo(x, 0);
      g.lineTo(x + S, S);
      g.moveTo(x, S);
      g.lineTo(x + S, 0);
    }
    g.stroke();
    g.setLineDash([]);
  };
  seams('rgba(140,130,114,0.6)', 7, 0);
  seams('rgba(105,96,84,0.75)', 1.8, 0, [6, 4]);

  // a flower in the middle of each diamond (the seams cross at cell corners
  // and centres; diamond centres sit half a cell between them)
  const petal = '#8fa3c0';
  const petalDark = '#5f7598';
  const leaf = '#9fb08a';
  const flower = (x: number, y: number) => {
    g.save();
    g.translate(x, y);
    for (let k = 0; k < 4; k++) {
      g.rotate(Math.PI / 2);
      g.fillStyle = leaf;
      g.beginPath();
      g.ellipse(0, -cell * 0.19, cell * 0.032, cell * 0.075, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.rotate(Math.PI / 4);
    for (let k = 0; k < 4; k++) {
      g.rotate(Math.PI / 2);
      g.fillStyle = petal;
      g.beginPath();
      g.ellipse(0, -cell * 0.09, cell * 0.058, cell * 0.095, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = petalDark;
      g.lineWidth = 1.6;
      g.stroke();
    }
    g.fillStyle = '#d8c28e';
    g.beginPath();
    g.arc(0, 0, cell * 0.04, 0, Math.PI * 2);
    g.fill();
    // dotted ring of stitching
    g.fillStyle = 'rgba(95,117,152,0.8)';
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      g.beginPath();
      g.arc(Math.cos(a) * cell * 0.28, Math.sin(a) * cell * 0.28, 2.2, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  };
  around((ox, oy) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        flower(ox + (i + 0.5) * cell, oy + j * cell);
        flower(ox + i * cell, oy + (j + 0.5) * cell);
      }
    }
  });

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  cached = tex;
  return tex;
}
