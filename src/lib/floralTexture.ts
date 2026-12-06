import * as THREE from 'three';

/**
 * Botanical wallpaper-style pattern for sliding wardrobe doors: thin green
 * stems with leaves and small flower heads on cream (original, drawn on a
 * canvas with a fixed seed so it looks the same every time).
 * One tile covers TILE_W × TILE_H metres and repeats seamlessly sideways.
 */
export const TILE_W = 0.9;
export const TILE_H = 1.8;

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

const GREENS = ['#7d9670', '#93a888', '#5f7a5c', '#a3b596', '#6f8f7a', '#4e6a50'];
const FLOWERS = ['#b49ac4', '#d7a3b5', '#8fa6cf', '#d9b56a', '#c98f9c', '#9fb3dc', '#c9a7d6'];

export function floralTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const W = 512;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f5f2ea';
  g.fillRect(0, 0, W, H);
  const r = rng(20261206);

  // draw a stem and its copies one tile left / right, so the tile wraps sideways;
  // all random choices are made once per stem so the copies match
  const stem = (x0: number, y0: number, len: number, lean: number, color: string, flower: string | null) => {
    const bend = (r() - 0.5) * 30;
    const tipX = lean * len * 0.25;
    const count = 3 + Math.floor(r() * 5);
    const leaves = Array.from({ length: count }, (_, k) => {
      const t = (k + 1) / (count + 1);
      const side = k % 2 ? 1 : -1;
      return { x: 2 * (1 - t) * t * bend + t * t * tipX, y: -len * t, side, rot: side * (0.6 + r() * 0.5) - 0.2, l: 7 + r() * 7, w: 1.3 + r() * 1.1 };
    });
    const spike = r() < 0.4;
    const dots = flower
      ? Array.from({ length: 5 + Math.floor(r() * 8) }, (_, k) => ({
          x: tipX + (spike ? (r() - 0.5) * 6 : (r() - 0.5) * 16),
          y: -len + (spike ? -k * 4 : (r() - 0.5) * 12),
          r: 1.8 + r() * 2,
        }))
      : [];
    for (const dx of [-W, 0, W]) {
      g.save();
      g.translate(x0 + dx, y0);
      g.globalAlpha = 0.9;
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = 1.1;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(bend, -len / 2, tipX, -len);
      g.stroke();
      for (const lf of leaves) {
        g.save();
        g.translate(lf.x, lf.y);
        g.rotate(lf.rot);
        g.beginPath();
        g.ellipse(lf.side * 8, 0, lf.l, lf.w, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      if (flower) {
        g.fillStyle = flower;
        for (const d of dots) {
          g.beginPath();
          g.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.restore();
    }
  };

  // two staggered layers: fine background sprigs, then bolder stems
  for (let i = 0; i < 75; i++) {
    stem(r() * W, r() * (H + 120) + 40, 70 + r() * 90, (r() - 0.5) * 2, GREENS[Math.floor(r() * GREENS.length)], r() < 0.6 ? FLOWERS[Math.floor(r() * FLOWERS.length)] : null);
  }
  for (let i = 0; i < 36; i++) {
    stem(r() * W, r() * (H + 160) + 60, 140 + r() * 140, (r() - 0.5) * 1.6, GREENS[Math.floor(r() * 3)], r() < 0.75 ? FLOWERS[Math.floor(r() * FLOWERS.length)] : null);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cached = tex;
  return tex;
}
