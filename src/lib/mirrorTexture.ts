import * as THREE from 'three';

/**
 * Face of a mirror tile without reflected content: a cool silver gradient
 * (lighter at the top, as a mirror picks up the ceiling), two soft diagonal
 * glare streaks and a faint darkening towards the edges. Stretched over the
 * whole tile, no repeat.
 */
let cached: THREE.CanvasTexture | null = null;

export function mirrorTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const W = 256;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;

  const base = g.createLinearGradient(0, 0, W * 0.3, H);
  base.addColorStop(0, '#eef2f4');
  base.addColorStop(0.45, '#d5dde1');
  base.addColorStop(1, '#bcc6cb');
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);

  // glare: soft bands running from lower left to upper right
  const streak = (x: number, width: number, alpha: number) => {
    g.save();
    g.translate(x, H / 2);
    g.rotate(-Math.PI / 5);
    const s = g.createLinearGradient(-width / 2, 0, width / 2, 0);
    s.addColorStop(0, 'rgba(255,255,255,0)');
    s.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
    s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s;
    g.fillRect(-width / 2, -H, width, H * 2);
    g.restore();
  };
  streak(W * 0.3, W * 0.34, 0.55);
  streak(W * 0.52, W * 0.1, 0.45);
  streak(W * 0.82, W * 0.2, 0.25);

  // edges a touch darker, as the silvering is seen at a glancing angle
  const v = g.createRadialGradient(W / 2, H / 2, W * 0.35, W / 2, H / 2, W * 0.75);
  v.addColorStop(0, 'rgba(70,85,95,0)');
  v.addColorStop(1, 'rgba(70,85,95,0.22)');
  g.fillStyle = v;
  g.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cached = tex;
  return tex;
}
