import * as THREE from 'three';

/**
 * Canvas textures for the wall decorations (original, drawn in code):
 * three minimal art prints, a macramé wall hanging with a transparent
 * background, and a woven rattan disc.
 */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function finish(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const prints: (THREE.CanvasTexture | null)[] = [null, null, null];

/** minimal art print i (0–2): stacked arches, a line-drawn leaf, a sun over a horizon */
export function galleryPrint(i: number): THREE.CanvasTexture {
  const k = ((i % 3) + 3) % 3;
  const hit = prints[k];
  if (hit) return hit;
  const W = 256;
  const H = 320;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#f3ede3';
  g.fillRect(0, 0, W, H);
  if (k === 0) {
    // nested arches in earth tones
    const cols = ['#c8714f', '#e3b48f', '#8f9a7a', '#f3ede3'];
    cols.forEach((col, j) => {
      const r = 96 - j * 22;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(W / 2 - r, H * 0.82);
      g.lineTo(W / 2 - r, H * 0.5);
      g.arc(W / 2, H * 0.5, r, Math.PI, 0);
      g.lineTo(W / 2 + r, H * 0.82);
      g.closePath();
      g.fill();
    });
  } else if (k === 1) {
    // single line-drawn leaf with veins
    g.strokeStyle = '#2f3a33';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(W / 2, H * 0.88);
    g.quadraticCurveTo(W / 2 - 10, H * 0.5, W / 2 + 6, H * 0.14);
    g.stroke();
    g.beginPath();
    g.moveTo(W / 2 + 6, H * 0.14);
    g.bezierCurveTo(W * 0.95, H * 0.3, W * 0.85, H * 0.7, W / 2 - 4, H * 0.78);
    g.bezierCurveTo(W * 0.1, H * 0.66, W * 0.12, H * 0.3, W / 2 + 6, H * 0.14);
    g.stroke();
    g.lineWidth = 2;
    for (let j = 1; j <= 6; j++) {
      const y = H * (0.2 + j * 0.085);
      const x = W / 2 + 4 - j * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 40, y - 18, x + 62 - j * 4, y - 34);
      g.moveTo(x, y);
      g.quadraticCurveTo(x - 40, y - 18, x - 62 + j * 4, y - 34);
      g.stroke();
    }
  } else {
    // sun over layered hills
    g.fillStyle = '#e9a94b';
    g.beginPath();
    g.arc(W / 2, H * 0.42, 46, 0, Math.PI * 2);
    g.fill();
    const hills = ['#b9c4c0', '#7f948f', '#4f6461'];
    hills.forEach((col, j) => {
      g.fillStyle = col;
      g.beginPath();
      const y0 = H * (0.56 + j * 0.1);
      g.moveTo(0, H);
      g.lineTo(0, y0);
      g.bezierCurveTo(W * 0.3, y0 - 30 + j * 8, W * 0.6, y0 + 26, W, y0 - 10);
      g.lineTo(W, H);
      g.closePath();
      g.fill();
    });
  }
  return (prints[k] = finish(c));
}

let macrame: THREE.CanvasTexture | null = null;
/**
 * Macramé hanging: cream cords from the rod, a band of gathering knots, a
 * knotted panel that narrows to a V (deepest in the middle) with the cords
 * crossing diagonally between knots, then a frayed fringe; transparent
 * between the cords.
 */
export function macrameTexture(): THREE.CanvasTexture {
  if (macrame) return macrame;
  const W = 256;
  const H = 400;
  const { c, g } = canvas(W, H);
  const cord = '#efe6d4';
  const shade = '#c9bca2';
  const cx = W / 2;
  const cords = 16;
  const step = W / cords;
  const top = 34;
  const rowH = 17;
  const rows = 13;
  // depth of the knotted panel above each x: a V, deepest in the middle
  const panelEnd = (x: number) => top + rowH * rows * Math.max(0.12, 1 - Math.abs(x - cx) / (W / 2));
  const knot = (x: number, y: number, rx = step * 0.62) => {
    g.fillStyle = cord;
    g.beginPath();
    g.ellipse(x, y, rx, 5.5, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = shade;
    g.lineWidth = 1.2;
    g.stroke();
    g.beginPath();
    g.moveTo(x - rx * 0.6, y);
    g.lineTo(x + rx * 0.6, y);
    g.stroke();
  };
  g.lineCap = 'round';
  // straight cords from the rod down to the first knot row
  g.strokeStyle = cord;
  g.lineWidth = 3;
  for (let i = 0; i < cords; i++) {
    const x = step * (i + 0.5);
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, top);
    g.stroke();
  }
  // diagonal lattice: knots on alternating offsets, cords crossing between them
  const knots: [number, number][] = [];
  for (let row = 0; row <= rows; row++) {
    const y = top + row * rowH;
    const off = row % 2 ? step : 0;
    for (let x = step + off; x < W - step / 2; x += step * 2) {
      if (y > panelEnd(x)) continue;
      knots.push([x, y]);
    }
  }
  g.strokeStyle = cord;
  g.lineWidth = 2.6;
  for (const [x, y] of knots) {
    for (const dx of [-step, step]) {
      const nx = x + dx;
      const ny = y + rowH;
      if (ny > panelEnd(nx) || nx < 0 || nx > W) continue;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(nx, ny);
      g.stroke();
    }
  }
  for (const [x, y] of knots) knot(x, y);
  // gathering band under the rod
  for (let x = step; x < W; x += step * 2) knot(x, top - 12, step * 0.8);
  // fringe: from the panel's edge down, frayed, longest in the middle
  for (let i = 0; i < cords; i++) {
    const x = step * (i + 0.5);
    const start = panelEnd(x);
    const end = Math.min(H - 4, start + 70 + ((i * 37) % 13));
    g.strokeStyle = cord;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(x, start - 6);
    g.lineTo(x, start + 6);
    g.stroke();
    g.lineWidth = 1;
    g.strokeStyle = shade;
    for (let f = -2; f <= 2; f++) {
      g.beginPath();
      g.moveTo(x, start + 4);
      g.lineTo(x + f * 1.8, end - Math.abs(f) * 3);
      g.stroke();
    }
  }
  return (macrame = finish(c));
}

let rattan: THREE.CanvasTexture | null = null;
/** woven rattan disc: concentric weave rows over radial spokes */
export function rattanTexture(): THREE.CanvasTexture {
  if (rattan) return rattan;
  const S = 256;
  const { c, g } = canvas(S, S);
  const cx = S / 2;
  g.fillStyle = '#c79d63';
  g.beginPath();
  g.arc(cx, cx, S / 2, 0, Math.PI * 2);
  g.fill();
  const spokes = 28;
  for (let ring = 6; ring < S / 2; ring += 5) {
    const n = Math.max(8, Math.round((ring * Math.PI * 2) / 9));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + (ring % 10 ? 0 : Math.PI / n);
      const light = (k + ring / 5) % 2 === 0;
      g.fillStyle = light ? '#dcb57c' : '#a97c46';
      g.save();
      g.translate(cx + Math.cos(a) * ring, cx + Math.sin(a) * ring);
      g.rotate(a + Math.PI / 2);
      g.beginPath();
      g.ellipse(0, 0, ((Math.PI * 2 * ring) / n) * 0.48, 2.2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }
  g.strokeStyle = 'rgba(110,75,35,0.35)';
  g.lineWidth = 1;
  for (let k = 0; k < spokes; k++) {
    const a = (k / spokes) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx, cx);
    g.lineTo(cx + Math.cos(a) * S / 2, cx + Math.sin(a) * S / 2);
    g.stroke();
  }
  return (rattan = finish(c));
}

let wicker: THREE.CanvasTexture | null = null;
/**
 * Plastic wicker in a basket weave: flat vertical strands passing over and
 * under horizontal ones, with a couple of tied-in horizontal bands. Painted
 * light so a material colour tints it (black for a black basket).
 */
export function wickerTexture(): THREE.CanvasTexture {
  if (wicker) return wicker;
  const S = 256;
  const { c, g } = canvas(S, S);
  g.fillStyle = '#3a3a3a';
  g.fillRect(0, 0, S, S);
  const cols = 16;
  const rows = 8;
  const cw = S / cols;
  const rh = S / rows;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      // strands lean a little, alternating row by row, like the photo's twill
      const over = (r + k) % 2 === 0;
      const x = k * cw + (r % 2 ? cw * 0.25 : 0);
      const y = r * rh;
      const grad = g.createLinearGradient(x, 0, x + cw, 0);
      grad.addColorStop(0, over ? '#9a9a9a' : '#6a6a6a');
      grad.addColorStop(0.5, over ? '#e6e6e6' : '#a8a8a8');
      grad.addColorStop(1, over ? '#8a8a8a' : '#5e5e5e');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x + 1, y + 1);
      g.lineTo(x + cw - 1, y + 1);
      g.lineTo(x + cw - 1 + cw * 0.18, y + rh - 1);
      g.lineTo(x + 1 + cw * 0.18, y + rh - 1);
      g.closePath();
      g.fill();
    }
  }
  // two horizontal tie bands
  for (const y of [S * 0.31, S * 0.69]) {
    g.fillStyle = '#4a4a4a';
    g.fillRect(0, y - 5, S, 10);
    g.fillStyle = '#b8b8b8';
    for (let x = 0; x < S; x += 6) g.fillRect(x, y - 3, 4, 6);
  }
  wicker = finish(c);
  wicker.wrapS = wicker.wrapT = THREE.RepeatWrapping;
  return wicker;
}
