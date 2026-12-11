import * as THREE from 'three';

/**
 * Impressionist-style paintings for the canvas print (画框), each drawn on a
 * canvas from short brush dabs with a fixed seed so it looks the same every
 * time. Painting 0 is a sunlit garden path between sunflowers; the others are
 * a seaside sunset, a lily pond, a bouquet still life, a lavender field, a
 * winter wood and a colour-field abstract. Every one is original and fills
 * the whole texture (no repeat); their aspect is PAINTING_ASPECT
 * (width / height).
 */
export const PAINTING_ASPECT = 2 / 3;
export const PAINTING_COUNT = 7;

const cache: (THREE.CanvasTexture | null)[] = Array(PAINTING_COUNT).fill(null);

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

type Brush = ReturnType<typeof brush>;

function brush(g: CanvasRenderingContext2D, r: () => number) {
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
  return { g, r, pick, dab, scumble };
}

/** 0: a sunlit path between sunflower banks up to a house under a deep blue sky */
function garden({ g, r, pick, dab, scumble }: Brush, W: number, H: number) {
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
}

/** 1: sunset over the sea, a headland on the right and a sail on the water */
function seaside({ g, r, dab, scumble }: Brush, W: number, H: number) {
  const horizon = H * 0.5;
  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#3b4a7a');
  sky.addColorStop(0.55, '#d98a6a');
  sky.addColorStop(1, '#f6c97a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, horizon);
  g.fillStyle = '#2d5568';
  g.fillRect(0, horizon, W, H - horizon);
  scumble(0, 0, W, H * 0.2, 700, ['#3b4a7a', '#4f5c8c', '#6a6c98', '#2f3d68'], 24, undefined, () => (r() - 0.5) * 0.3);
  scumble(0, H * 0.18, W, horizon, 1200, ['#e39a72', '#f0b07a', '#c97a6c', '#f6c97a', '#b9707a'], 22, undefined, () => (r() - 0.5) * 0.25);
  // the sun low over the horizon and its glitter path
  scumble(W * 0.32, horizon - 60, W * 0.5, horizon - 6, 160, ['#fff0c2', '#ffe08a', '#fbd36a'], 14, (x, y) => (x - W * 0.41) ** 2 + (y - horizon + 34) ** 2 < 30 ** 2);
  scumble(0, horizon, W, H, 6000, ['#2d5568', '#24485c', '#3a6b7c', '#1d3a4c', '#467d86'], 22, undefined, () => (r() - 0.5) * 0.15);
  for (let i = 0; i < 700; i++) {
    const y = horizon + r() * (H - horizon) * 0.8;
    const spread = 18 + (y - horizon) * 0.45;
    dab(W * 0.41 + (r() - 0.5) * spread * 2, y, 10 + r() * 14, 3, r() < 0.5 ? '#ffd98a' : '#f6b977', (r() - 0.5) * 0.1, 0.8);
  }
  // headland: dark cliffs with green tops
  const cliff = (x: number, y: number) => y > horizon - 120 + (W - x) * 0.55 && y < horizon + 40 + (x - W * 0.6) * 0.4;
  scumble(W * 0.55, horizon - 130, W, horizon + 120, 2600, ['#4a3b3a', '#5f4a42', '#3a2f33', '#7a5e4c'], 16, cliff);
  scumble(W * 0.55, horizon - 130, W, horizon - 40, 500, ['#5e7a44', '#47643a', '#7f8f4c'], 14, (x, y) => cliff(x, y) && cliff(x, y + 26) && !cliff(x, y - 18));
  // foam along the cliff foot and on the near waves
  scumble(W * 0.55, horizon + 10, W, H * 0.72, 300, ['#e8eef0', '#cfdde2'], 9, (x, y) => !cliff(x, y) && cliff(x, y - 14));
  scumble(0, H * 0.78, W, H, 500, ['#d8e6ea', '#a9c4cc', '#eef3f2'], 16, undefined, () => (r() - 0.5) * 0.2);
  // a small sailboat
  g.fillStyle = '#f6efe2';
  g.beginPath();
  g.moveTo(W * 0.2, horizon + 40);
  g.lineTo(W * 0.2, horizon - 10);
  g.lineTo(W * 0.245, horizon + 40);
  g.fill();
  dab(W * 0.215, horizon + 44, 46, 8, '#2a2b34', 0, 0.9);
}

/** 2: a lily pond seen from the bank, reeds at the edges and pink blooms */
function lilyPond({ g, r, pick, dab, scumble }: Brush, W: number, H: number) {
  g.fillStyle = '#2c4a5a';
  g.fillRect(0, 0, W, H);
  // water: deep blue-greens with sky reflections as long vertical strokes
  scumble(0, 0, W, H, 7000, ['#2c4a5a', '#3a6170', '#1f3a48', '#4c7a82', '#5f8f94', '#6f86a8'], 26, undefined, () => Math.PI / 2 + (r() - 0.5) * 0.2);
  scumble(W * 0.2, 0, W * 0.8, H * 0.45, 1200, ['#a8c3cf', '#c7d6e0', '#d9c9d8', '#8fb0c2'], 20, undefined, () => Math.PI / 2 + (r() - 0.5) * 0.2);
  // willow shadow from the top
  scumble(0, 0, W, H * 0.22, 1800, ['#2f5a3a', '#3f7448', '#24432e', '#5a8a4f'], 18, (x, y) => y < H * 0.12 + Math.sin(x * 0.03) * 30 + 40, () => Math.PI / 2 + (r() - 0.5) * 0.4);
  // lily pads in drifting rafts, flattened by perspective
  const rafts: [number, number, number][] = [[0.25, 0.4, 80], [0.7, 0.55, 110], [0.35, 0.72, 140], [0.78, 0.85, 120], [0.15, 0.9, 90]];
  for (const [cx, cy, n] of rafts) {
    for (let i = 0; i < n; i++) {
      const x = W * cx + (r() - 0.5) * W * 0.35;
      const y = H * cy + (r() - 0.5) * H * 0.08;
      const s = 10 + (y / H) * 22;
      dab(x, y, s * 1.3, s * 0.5, pick(['#4f7a3c', '#6a9446', '#3e6534', '#86a85a', '#5b8a6a']), (r() - 0.5) * 0.3, 0.9);
    }
    for (let i = 0; i < n / 8; i++) {
      const x = W * cx + (r() - 0.5) * W * 0.3;
      const y = H * cy + (r() - 0.5) * H * 0.06;
      const s = 6 + (y / H) * 10;
      dab(x, y, s, s * 0.8, pick(['#f2b6c6', '#f7d2dc', '#e88aa6', '#fff3f0']), 0, 0.95);
      dab(x, y - s * 0.2, s * 0.4, s * 0.35, '#f7d36a', 0, 0.9);
    }
  }
  // reeds at the sides
  for (let i = 0; i < 160; i++) {
    const left = r() < 0.5;
    const x = left ? r() * W * 0.12 : W - r() * W * 0.12;
    const y = H * (0.45 + r() * 0.55);
    dab(x, y, 70 + r() * 60, 4, pick(['#5a7a3a', '#7a9446', '#3e5a2c', '#a3a85a']), Math.PI / 2 + (left ? -0.25 : 0.25) + (r() - 0.5) * 0.3, 0.85);
  }
}

/** 3: a bouquet in a blue jug on a table against a warm dark wall */
function bouquet({ g, r, pick, dab, scumble }: Brush, W: number, H: number) {
  const tableY = H * 0.72;
  g.fillStyle = '#5a3f33';
  g.fillRect(0, 0, W, tableY);
  scumble(0, 0, W, tableY, 4000, ['#5a3f33', '#6b4b3a', '#4a3329', '#7a5a44', '#3f2d27'], 26);
  g.fillStyle = '#c9b08a';
  g.fillRect(0, tableY, W, H - tableY);
  scumble(0, tableY, W, H, 2500, ['#d9c29a', '#c9b08a', '#e8d6b2', '#b39874', '#a08a78'], 22, undefined, () => (r() - 0.5) * 0.2);
  // jug
  const jx = W * 0.5;
  const inJug = (x: number, y: number) => y > H * 0.5 && y < H * 0.8 && Math.abs(x - jx) < 70 - Math.abs(y - H * 0.66) * 0.35;
  scumble(jx - 80, H * 0.48, jx + 80, H * 0.82, 1400, ['#3f5f8f', '#2f4a76', '#5a7aa8', '#9ab3d4', '#24395e'], 14, inJug, () => Math.PI / 2 + (r() - 0.5) * 0.5);
  scumble(jx - 50, H * 0.54, jx - 20, H * 0.72, 80, ['#dfe9f5', '#c2d4ea'], 8, inJug);
  dab(jx + 6, H * 0.815, 170, 18, '#3a2a22', 0, 0.5);
  // stems and leaves
  for (let i = 0; i < 60; i++) {
    const a = -Math.PI / 2 + (r() - 0.5) * 2.2;
    const len = 60 + r() * 100;
    dab(jx + Math.cos(a) * len * 0.5, H * 0.5 + Math.sin(a) * len * 0.5, len, 3, pick(['#4a6a34', '#5f7f3c', '#3a5428']), a, 0.8);
  }
  scumble(jx - 200, H * 0.12, jx + 200, H * 0.55, 900, ['#4f7a3c', '#6a8f46', '#3a5a2e', '#86a05a'], 18, (x, y) => (x - jx) ** 2 / 190 ** 2 + (y - H * 0.33) ** 2 / 180 ** 2 < 1);
  // blooms: clusters of petal dabs in reds, whites, yellows and pinks
  for (let i = 0; i < 46; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    const x = jx + Math.cos(a) * d * 170;
    const y = H * 0.32 + Math.sin(a) * d * 150;
    const s = 16 + r() * 16;
    const cols = pick([['#d8433a', '#e8664a', '#b5302e'], ['#f4efe6', '#e6ded2', '#fffaf2'], ['#f2c43a', '#f7d660', '#e0a828'], ['#e98aa6', '#f2b3c4', '#c95f83'], ['#7a5aa8', '#9a7ac2']]);
    for (let k = 0; k < 7; k++) {
      const b = (k / 7) * Math.PI * 2 + r();
      dab(x + Math.cos(b) * s * 0.45, y + Math.sin(b) * s * 0.45, s * 0.7, s * 0.4, pick(cols), b, 0.92);
    }
    dab(x, y, s * 0.35, s * 0.35, pick(['#3a2a1a', '#f7d36a', '#6a4a20']), 0, 0.9);
  }
  // a fallen petal and a lemon on the table
  dab(W * 0.8, H * 0.86, 60, 44, '#f2cf3a', 0.2, 0.95);
  dab(W * 0.79, H * 0.85, 24, 12, '#fbe88a', 0.2, 0.9);
  dab(W * 0.2, H * 0.84, 18, 9, '#d8433a', 0.6, 0.9);
}

/** 4: lavender rows running to a golden horizon, one tree and a farmhouse */
function lavender({ g, r, pick, dab, scumble }: Brush, W: number, H: number) {
  const horizon = H * 0.38;
  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#8fb2d6');
  sky.addColorStop(1, '#f3dca6');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, horizon);
  scumble(0, 0, W, horizon, 900, ['#9fbedc', '#b9cfe2', '#f3dca6', '#f6e7c2', '#e9cfa0'], 24, undefined, () => (r() - 0.5) * 0.3);
  scumble(W * 0.1, H * 0.06, W * 0.5, H * 0.16, 120, ['#fbf6ec', '#eef0f2', '#f6eadb'], 18);
  // distant hills
  scumble(0, horizon - 40, W, horizon + 6, 600, ['#8a8fb0', '#9a9cb8', '#7c86a3'], 16, (x, y) => y > horizon - 26 - Math.sin(x * 0.012) * 14);
  g.fillStyle = '#9b7fa8';
  g.fillRect(0, horizon, W, H - horizon);
  // rows converging on a vanishing point on the horizon
  const vx = W * 0.55;
  const rows = 14;
  for (let k = 0; k <= rows; k++) {
    const xb = -W * 0.6 + (k / rows) * W * 2.2;
    const n = 260;
    for (let i = 0; i < n; i++) {
      const t = (i / n) ** 1.6;
      const y = horizon + t * (H - horizon);
      const x = vx + (xb - vx) * t + (r() - 0.5) * 18 * t;
      const s = 4 + t * 26;
      dab(x, y, s * 1.2, s * 0.6, pick(['#7b5ea8', '#9278c0', '#6a4f96', '#a990d0', '#5b4688']), -Math.PI / 2 + (r() - 0.5) * 0.6, 0.9);
    }
    // green furrow between rows
    for (let i = 0; i < 120; i++) {
      const t = (i / 120) ** 1.6;
      const xm = vx + (xb + W * 1.1 / rows - vx) * t;
      dab(xm, horizon + t * (H - horizon), 4 + t * 16, 2 + t * 6, pick(['#6a7a44', '#7f8a4a', '#566338']), (r() - 0.5) * 0.4, 0.7);
    }
  }
  // farmhouse and a round tree near the horizon
  g.fillStyle = '#e8d6b0';
  g.fillRect(W * 0.18, horizon - 22, 46, 22);
  g.fillStyle = '#b5664a';
  g.beginPath();
  g.moveTo(W * 0.18 - 4, horizon - 22);
  g.lineTo(W * 0.18 + 23, horizon - 36);
  g.lineTo(W * 0.18 + 50, horizon - 22);
  g.fill();
  g.fillStyle = '#4a3a2a';
  g.fillRect(W * 0.78, horizon - 30, 5, 30);
  scumble(W * 0.7, horizon - 90, W * 0.88, horizon - 20, 260, ['#3f5a2e', '#53703a', '#2e4424', '#6b8444'], 14, (x, y) => (x - W * 0.79) ** 2 + (y - horizon + 56) ** 2 < 36 ** 2);
}

/** 5: a winter wood after snowfall, bare trunks and long blue shadows */
function winterWood({ g, r, pick, dab, scumble }: Brush, W: number, H: number) {
  const horizon = H * 0.55;
  g.fillStyle = '#d7dbe4';
  g.fillRect(0, 0, W, horizon);
  scumble(0, 0, W, horizon, 1500, ['#d7dbe4', '#e8e2e0', '#c5ccd9', '#f0e6dc', '#e3c9c0'], 26, undefined, () => (r() - 0.5) * 0.3);
  // far treeline in grey-violet
  scumble(0, horizon - 90, W, horizon + 10, 1400, ['#8f8aa0', '#a39cb0', '#7a7690', '#b4adbd'], 10, (x, y) => y > horizon - 60 - Math.abs(Math.sin(x * 0.05)) * 30, () => Math.PI / 2 + (r() - 0.5) * 0.3);
  g.fillStyle = '#eef0f4';
  g.fillRect(0, horizon, W, H - horizon);
  scumble(0, horizon, W, H, 4000, ['#f4f4f6', '#e6eaf2', '#fbf8f2', '#dde3ee'], 24, undefined, () => (r() - 0.5) * 0.2);
  // trunks: a few near ones, more far ones, each with a shadow across the snow
  for (let i = 0; i < 26; i++) {
    const near = i < 7;
    const x = r() * W;
    const base = near ? horizon + 60 + r() * (H - horizon - 100) : horizon + 4 + r() * 40;
    const top = near ? -20 : horizon - 120 - r() * 80;
    const wid = near ? 10 + r() * 12 : 2 + r() * 4;
    for (let y = top; y < base; y += wid * 0.9) dab(x + (r() - 0.5) * 2, y, wid * 1.4, wid, pick(near ? ['#3a2f2e', '#4a3c38', '#2c2426', '#5a4a40'] : ['#6a5f66', '#7a6e74', '#5a5058']), Math.PI / 2, 0.95);
    if (near) {
      for (let k = 0; k < 40; k++) dab(x + k * 6, base + k * 1.2, 16, wid * 0.7, pick(['#9fb0d0', '#a9b8d6', '#8a9cc4']), 0.2, 0.5);
      scumble(x - 40, top + 40, x + 40, base - 60, 60, ['#3a2f2e', '#4a3c38'], 30, undefined, () => (r() < 0.5 ? -0.8 : 0.8) + (r() - 0.5) * 0.4);
      scumble(x - wid, top, x + wid, base, 40, ['#ffffff', '#f2f4fa'], 8);
    }
  }
  // a red-capped walker in the distance
  dab(W * 0.62, horizon + 26, 8, 18, '#2a2a34', Math.PI / 2, 0.95);
  dab(W * 0.62, horizon + 14, 7, 6, '#c8423a', 0, 0.95);
}

/** 6: colour-field abstract, soft-edged bands floating on an ochre ground */
function colourField({ g, r, pick, scumble }: Brush, W: number, H: number) {
  g.fillStyle = '#c98a3e';
  g.fillRect(0, 0, W, H);
  scumble(0, 0, W, H, 3000, ['#c98a3e', '#d49a4a', '#b87a34', '#dca45a'], 40);
  const bands: [number, number, string[]][] = [
    [0.06, 0.4, ['#a8382e', '#b8443a', '#962e28', '#c2503e']],
    [0.45, 0.6, ['#e9c46a', '#f2d27a', '#dcb45a']],
    [0.65, 0.94, ['#2e4a5e', '#365670', '#24394a', '#40627a']],
  ];
  for (const [t0, t1, cols] of bands) {
    const x0 = W * 0.08;
    const x1 = W * 0.92;
    const y0 = H * t0;
    const y1 = H * t1;
    g.fillStyle = cols[0];
    g.globalAlpha = 0.9;
    g.fillRect(x0 + 8, y0 + 8, x1 - x0 - 16, y1 - y0 - 16);
    g.globalAlpha = 1;
    scumble(x0, y0, x1, y1, Math.round(((x1 - x0) * (y1 - y0)) / 60), cols, 34, undefined, () => (r() - 0.5) * 0.3);
    // feathered edges
    scumble(x0 - 10, y0 - 10, x1 + 10, y1 + 10, 600, [pick(cols), '#c98a3e'], 18, (x, y) => x < x0 + 10 || x > x1 - 10 || y < y0 + 10 || y > y1 - 10);
  }
}

const PAINTERS = [garden, seaside, lilyPond, bouquet, lavender, winterWood, colourField];

/** painting i (0 … PAINTING_COUNT-1, wrapped), drawn once and cached */
export function paintingTexture(i = 0): THREE.CanvasTexture {
  const k = ((Math.floor(i) % PAINTING_COUNT) + PAINTING_COUNT) % PAINTING_COUNT;
  const hit = cache[k];
  if (hit) return hit;
  const W = 512;
  const H = 768;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  PAINTERS[k](brush(g, rng(20261207 + k * 7919)), W, H);

  // canvas weave: very faint cross-hatching over everything
  g.globalAlpha = 0.05;
  g.fillStyle = '#000';
  for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
  for (let x = 0; x < W; x += 3) g.fillRect(x, 0, 1, H);
  g.globalAlpha = 1;

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  cache[k] = t;
  return t;
}

/** cheap stable string hash (FNV-1a) */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Which picture each frame shows: frames are ordered by a hash of their id
 * (a random-looking but stable order) and dealt the pictures in turn, so no
 * two frames repeat until there are more frames than pictures.
 */
export function assignPictures(ids: string[], count: number): Map<string, number> {
  const sorted = [...ids].sort((a, b) => hashString(a) - hashString(b) || (a < b ? -1 : 1));
  return new Map(sorted.map((id, i) => [id, i % count]));
}
