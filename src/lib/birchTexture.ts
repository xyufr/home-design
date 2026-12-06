import * as THREE from 'three';

/**
 * Solid birch butcher-block look: rows of light staves of random lengths
 * with slight tone differences and faint grain (original, drawn on a canvas
 * with a fixed seed). One tile covers TILE × TILE metres and repeats
 * seamlessly in both directions.
 */
export const BIRCH_TILE = 0.6;

let cached: THREE.CanvasTexture | null = null;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const TONES = ['#e9d9bd', '#e3d0b0', '#eddfc6', '#dcc7a5', '#e6d4b6', '#d8c19c', '#efe3cc'];

export function birchTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d')!;
  const r = rng(20261207);
  const rows = 13; // ≈ 4.6 cm staves
  const rowH = S / rows;
  for (let row = 0; row < rows; row++) {
    const y = row * rowH;
    // stave lengths along the row, summing to the tile width, then shifted so joints don't line up
    const lens: number[] = [];
    let total = 0;
    while (total < S) {
      const l = Math.min(S - total, S * (0.18 + r() * 0.5));
      lens.push(S - total - l < S * 0.12 ? S - total : l);
      total += lens[lens.length - 1];
    }
    let x = r() * S;
    for (const l of lens) {
      const tone = TONES[Math.floor(r() * TONES.length)];
      const grain = Array.from({ length: 4 + Math.floor(r() * 4) }, () => ({ y: r() * rowH, a: 0.03 + r() * 0.05, wob: r() * 6 }));
      const knot = r() < 0.12 ? { x: r() * l, y: rowH * (0.3 + r() * 0.4) } : null;
      // draw the stave and its copy one tile left so it wraps
      for (const ox of [x, x - S]) {
        g.fillStyle = tone;
        g.fillRect(ox, y, l, rowH);
        for (const gr of grain) {
          g.strokeStyle = `rgba(150,115,70,${gr.a})`;
          g.lineWidth = 1;
          g.beginPath();
          g.moveTo(ox, y + gr.y);
          g.bezierCurveTo(ox + l / 3, y + gr.y + gr.wob - 3, ox + (2 * l) / 3, y + gr.y - gr.wob + 3, ox + l, y + gr.y);
          g.stroke();
        }
        if (knot) {
          g.fillStyle = 'rgba(120,85,50,0.35)';
          g.beginPath();
          g.ellipse(ox + knot.x, y + knot.y, 3, 1.6, 0, 0, Math.PI * 2);
          g.fill();
        }
        // end joint
        g.fillStyle = 'rgba(120,90,55,0.25)';
        g.fillRect(ox + l - 1, y, 1, rowH);
      }
      x = (x + l) % S;
    }
    // glue line between rows
    g.fillStyle = 'rgba(130,100,60,0.18)';
    g.fillRect(0, y, S, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  cached = t;
  return t;
}
