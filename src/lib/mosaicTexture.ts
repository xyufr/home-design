import * as THREE from 'three';

/**
 * Small square white mosaic with grey grout, as on a tiled bath panel
 * (drawn on a canvas). One tile covers MOSAIC_TILE metres square: 8 × 8
 * chips of 2.5 cm.
 */
export const MOSAIC_TILE = 0.2;

let cached: THREE.CanvasTexture | null = null;

export function mosaicTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const S = 256;
  const n = 8;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c4c7c8';
  g.fillRect(0, 0, S, S);
  const step = S / n;
  const grout = 2;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      // faint tone differences chip to chip
      const l = 94 + ((i * 7 + j * 13) % 5) * 0.6;
      g.fillStyle = `hsl(40, 12%, ${l}%)`;
      g.fillRect(i * step + grout / 2, j * step + grout / 2, step - grout, step - grout);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  cached = t;
  return t;
}
