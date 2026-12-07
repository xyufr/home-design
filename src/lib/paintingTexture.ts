import * as THREE from 'three';

/**
 * Impressionist-style garden painting for the canvas print (画框): a sunlit
 * path running up between banks of sunflowers towards a house under a deep
 * blue sky. Original, drawn on a canvas from short brush dabs with a fixed
 * seed so it looks the same every time. The image fills the whole texture
 * (no repeat); its aspect is PAINTING_ASPECT (width / height).
 */
export const PAINTING_ASPECT = 2 / 3;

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

export function paintingTexture(): THREE.CanvasTexture {
  if (cached) return cached;
  const W = 512;
  const H = 768;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const r = rng(20261207);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];

  /** one short brush dab: a rotated, slightly translucent ellipse */
  const dab = (x: number, y: number, len: number, wid: number, col: string, ang = (r() - 0.5) * 1.2, alpha = 0.85) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.globalAlpha = alpha;
    g.fillStyle = col;
    g.beginPath();
    g.ellipse(0, 0, len / 2, wid / 2, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  /** fill a region with dabs; inside(x, y) decides membership */
  const scumble = (x0: number, y0: number, x1: number, y1: number, n: number, cols: string[], size: number, inside: (x: number, y: number) => boolean = () => true, ang?: () => number) => {
    for (let i = 0; i < n; i++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0);
      if (!inside(x, y)) continue;
      dab(x, y, size * (0.6 + r() * 0.8), size * (0.25 + r() * 0.25), pick(cols), ang ? ang() : undefined);
    }
  };

  const skyY = H * 0.13;
  const roofY = H * 0.24;
  const pathTop = H * 0.34;
  // path edges: narrow at the top centre, widening towards the viewer
  const pathL = (y: number) => W * 0.5 - (W * 0.03 + ((y - pathTop) / (H - pathTop)) ** 1.3 * W * 0.34);
  const pathR = (y: number) => W * 0.56 + ((y - pathTop) / (H - pathTop)) ** 1.3 * W * 0.3;
  const inPath = (x: number, y: number) => y > pathTop && x > pathL(y) && x < pathR(y);

  // ground layers
  g.fillStyle = '#26365e';
  g.fillRect(0, 0, W, skyY + 10);
  g.fillStyle = '#b9858c';
  g.fillRect(0, skyY, W, roofY - skyY + 10);
  g.fillStyle = '#e8d3b4';
  g.fillRect(W * 0.6, skyY + 8, W * 0.4, roofY - skyY);
  g.fillStyle = '#3d5a35';
  g.fillRect(0, roofY, W, H - roofY);

  // sky: deep blues with a few pale cloud dabs
  scumble(0, 0, W, skyY + 6, 900, ['#1f2f57', '#2c4073', '#33497f', '#1a2747', '#3c5287'], 22);
  scumble(W * 0.18, skyY * 0.2, W * 0.42, skyY * 0.75, 70, ['#e9c9c0', '#f2ddd2', '#d8b2b0'], 16);
  scumble(W * 0.72, skyY * 0.15, W * 0.82, skyY * 0.45, 25, ['#e4e2ea', '#c9cfe0'], 10);
  // chimney and house wall
  g.fillStyle = '#5a3530';
  g.fillRect(W * 0.6, skyY * 0.3, 14, roofY * 0.75);
  scumble(W * 0.62, skyY, W, roofY, 380, ['#ecd9bb', '#f3e4c9', '#d9bf9f', '#e6cbb0'], 14, undefined, () => (r() - 0.5) * 0.4);
  // pink-brown roofs on the left
  scumble(0, skyY, W * 0.62, roofY + 10, 650, ['#b07a83', '#c49196', '#8f5e66', '#d1a1a1', '#a06b72'], 15, undefined, () => -0.2 + (r() - 0.5) * 0.4);
  scumble(W * 0.45, skyY - 10, W * 0.62, roofY, 140, ['#2b2c3d', '#3a3550', '#24283a'], 14);

  // foliage: dense greens down both sides, darker underneath
  const notPath = (x: number, y: number) => !inPath(x, y);
  scumble(0, roofY - 20, W, H, 9000, ['#2f4a2a', '#3f6236', '#557a3e', '#6d8d47', '#28402a', '#7b9a55', '#4b6b3a'], 20, notPath);
  scumble(0, H * 0.55, W, H, 2500, ['#8aa04f', '#a7b45a', '#c2c370', '#5d7e3a'], 18, notPath, () => -1.2 + (r() - 0.5) * 0.6);
  scumble(0, roofY, W, H, 900, ['#7a95a8', '#9cb3c0', '#5f7891'], 12, notPath);

  // path: warm ochre with lilac shadows, strokes running across it
  scumble(0, pathTop, W, H, 4200, ['#e3c58b', '#efd5a0', '#d6b071', '#f3e2b8', '#c9a46a'], 22, inPath, () => (r() - 0.5) * 0.3);
  scumble(0, pathTop, W, H, 450, ['#a78f9a', '#8c7f8f', '#b49ca0', '#6e6a63'], 20, inPath, () => (r() - 0.5) * 0.25);
  // shadow bands across the upper path read as steps
  for (let y = pathTop + 8; y < H * 0.68; y += 11 + (y - pathTop) * 0.08) {
    for (let x = pathL(y); x < pathR(y); x += 6) dab(x, y, 10, 3, pick(['#4a4335', '#5d5240', '#6b5d45']), (r() - 0.5) * 0.2, 0.4);
  }

  // flowers: red/pink spikes low down, then sunflowers high on both banks
  scumble(0, H * 0.4, W, H * 0.95, 900, ['#d06b5c', '#e4927e', '#c25168', '#f0b3a2'], 7, notPath);
  const sunflower = (x: number, y: number, s: number) => {
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + r() * 0.4;
      dab(x + Math.cos(a) * s * 0.7, y + Math.sin(a) * s * 0.7, s * 0.9, s * 0.45, pick(['#f2b91e', '#f7cd3b', '#e8a313', '#fbd858']), a, 0.95);
    }
    dab(x, y, s * 0.8, s * 0.7, pick(['#7a4a14', '#5e3a12', '#8d5a1c']), 0, 0.95);
  };
  const banks: [number, number, number, number, number][] = [
    // x0, x1, y0, y1, count
    [W * 0.08, W * 0.5, H * 0.17, H * 0.5, 75],
    [W * 0.6, W * 0.98, H * 0.2, H * 0.6, 55],
  ];
  for (const [x0, x1, y0, y1, n] of banks) {
    for (let i = 0; i < n; i++) {
      const x = x0 + r() * (x1 - x0);
      const y = y0 + r() * (y1 - y0);
      if (inPath(x, y)) continue;
      sunflower(x, y, 6 + r() * 7);
    }
  }

  // small figures on the path: a pale child near the front, two further up
  const figure = (x: number, y: number, s: number) => {
    scumble(x - s * 0.35, y - s * 0.4, x + s * 0.35, y + s * 0.55, 60, ['#eef0f4', '#dfe3ec', '#c9d0dc', '#f7f6f2'], s * 0.3);
    dab(x, y - s * 0.62, s * 0.38, s * 0.36, '#e8b98c', 0, 0.95);
    dab(x, y - s * 0.75, s * 0.5, s * 0.2, '#e2b046', 0, 0.9);
    dab(x - s * 0.1, y + s * 0.75, s * 0.1, s * 0.3, '#c69273', 0, 0.9);
    dab(x + s * 0.12, y + s * 0.75, s * 0.1, s * 0.3, '#c69273', 0, 0.9);
  };
  figure(W * 0.565, H * 0.65, 46);
  figure(W * 0.54, H * 0.4, 22);
  figure(W * 0.58, H * 0.43, 14);
  // the child's toy cart and its shadow
  dab(W * 0.555, H * 0.775, 34, 9, '#4f4a40', 0.05, 0.6);
  g.strokeStyle = '#d9d2c2';
  g.lineWidth = 2;
  g.strokeRect(W * 0.52, H * 0.735, 28, 12);

  // potted plants in the bottom corners
  for (const [x, col] of [[W * 0.1, '#53647a'], [W * 0.88, '#5b6673']] as const) {
    scumble(x - 26, H * 0.88, x + 26, H, 180, [col, '#8a95a6', '#2f3a46', '#c9cdd3'], 12);
  }

  // canvas weave: very faint cross-hatching over everything
  g.globalAlpha = 0.05;
  g.fillStyle = '#000';
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  for (let x = 0; x < W; x += 3) g.fillRect(x, 0, 1, H);
  g.globalAlpha = 1;

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  cached = t;
  return t;
}
