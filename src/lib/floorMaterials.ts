import * as THREE from 'three';
import { t } from '../i18n';

/**
 * Floor finishes, drawn procedurally on a canvas (no image assets, nothing to
 * license). Each texture covers `size` × `size` metres and tiles seamlessly.
 */

type Kind = 'planks' | 'herringbone' | 'tiles' | 'checker' | 'speckle' | 'marble';

export interface FloorMaterialDef {
  id: string;
  label: string;
  kind: Kind;
  /** main colour, and a second one (grout, alternate tile, vein…) */
  color: string;
  color2?: string;
  /** metres covered by one texture tile */
  size: number;
  roughness: number;
}

export const FLOOR_MATERIALS: FloorMaterialDef[] = [
  { id: 'oak', get label() { return t('floor.oak'); }, kind: 'planks', color: '#a8805d', size: 2.4, roughness: 0.7 },
  { id: 'oak-honey', get label() { return t('floor.oak-honey'); }, kind: 'planks', color: '#c98d3e', size: 2.4, roughness: 0.65 },
  { id: 'oak-grey', get label() { return t('floor.oak-grey'); }, kind: 'planks', color: '#8f8b85', size: 2.4, roughness: 0.75 },
  { id: 'walnut', get label() { return t('floor.walnut'); }, kind: 'planks', color: '#5c3b27', size: 2.4, roughness: 0.6 },
  { id: 'cherry', get label() { return t('floor.cherry'); }, kind: 'planks', color: '#7b301f', size: 2.4, roughness: 0.55 },
  { id: 'wenge', get label() { return t('floor.wenge'); }, kind: 'planks', color: '#2e2320', size: 2.4, roughness: 0.55 },
  { id: 'herringbone', get label() { return t('floor.herringbone'); }, kind: 'herringbone', color: '#c99a5e', size: 0.72, roughness: 0.65 },
  { id: 'teak', get label() { return t('floor.teak'); }, kind: 'planks', color: '#a05d1c', size: 2.4, roughness: 0.6 },
  { id: 'stone-beige', get label() { return t('floor.stone-beige'); }, kind: 'speckle', color: '#d5c9bb', size: 1.5, roughness: 0.8 },
  { id: 'taupe', get label() { return t('floor.taupe'); }, kind: 'speckle', color: '#b3a594', size: 1.5, roughness: 0.85 },
  { id: 'vinyl-grey', get label() { return t('floor.vinyl-grey'); }, kind: 'speckle', color: '#9a9ba3', size: 1.5, roughness: 0.6 },
  { id: 'linoleum', get label() { return t('floor.linoleum'); }, kind: 'speckle', color: '#d4ab55', size: 1.5, roughness: 0.6 },
  { id: 'marble', get label() { return t('floor.marble'); }, kind: 'marble', color: '#eeebe4', color2: '#c9c6c0', size: 2, roughness: 0.25 },
  { id: 'tile-grey', get label() { return t('floor.tile-grey'); }, kind: 'tiles', color: '#cfd1d4', color2: '#a9acb0', size: 1.2, roughness: 0.4 },
  { id: 'tile-small', get label() { return t('floor.tile-small'); }, kind: 'tiles', color: '#eff1f1', color2: '#c5c9cb', size: 0.5, roughness: 0.35 },
  { id: 'cream', get label() { return t('floor.cream'); }, kind: 'speckle', color: '#f4efdb', size: 1.5, roughness: 0.6 },
  { id: 'checker', get label() { return t('floor.checker'); }, kind: 'checker', color: '#e7c7a0', color2: '#f4dfc4', size: 1.2, roughness: 0.4 },
  { id: 'concrete', get label() { return t('floor.concrete'); }, kind: 'speckle', color: '#a09b91', size: 2, roughness: 0.9 },
  { id: 'terrazzo', get label() { return t('floor.terrazzo'); }, kind: 'speckle', color: '#b5ac99', color2: '#7d7466', size: 1.2, roughness: 0.5 },
];

export const DEFAULT_FLOOR = 'oak';

export function floorDef(id: string | undefined): FloorMaterialDef {
  return FLOOR_MATERIALS.find((m) => m.id === id) ?? FLOOR_MATERIALS[0];
}

// ---- drawing ------------------------------------------------------------------

/** small deterministic PRNG so textures look the same every time */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeRgb(r: number, g: number, b: number, f: number) {
  if (f >= 0) {
    return `rgb(${Math.round(r + (255 - r) * f)},${Math.round(g + (255 - g) * f)},${Math.round(b + (255 - b) * f)})`;
  }
  const k = 1 + f;
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
}

/** colour shifted by `f` (−1 darker … +1 lighter) */
function shade(hex: string, f: number) {
  const [r, g, b] = hexToRgb(hex);
  return shadeRgb(r, g, b, f);
}

function seedOf(id: string) {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h;
}

/** wood grain inside a rectangle; `along` = grain direction */
function grain(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, along: 'x' | 'y', base: string, rand: () => number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const [br, bg, bb] = hexToRgb(base);
  const across = along === 'x' ? h : w;
  const len = along === 'x' ? w : h;
  const n = Math.max(6, Math.round(across / 1.6));
  const spacing = across / n;
  for (let i = 0; i < n; i++) {
    const off = (i + rand()) * spacing;
    ctx.strokeStyle = shadeRgb(br, bg, bb, (rand() - 0.55) * 0.22);
    ctx.globalAlpha = 0.25 + rand() * 0.35;
    ctx.lineWidth = 0.6 + rand() * 1.2;
    ctx.beginPath();
    const wob = 1 + rand() * 2.5;
    const freq = 0.01 + rand() * 0.03;
    const ph = rand() * 6;
    if (along === 'x') {
      for (let t = 0; t <= len; t += 6) {
        const py = y + off + Math.sin(t * freq + ph) * wob;
        if (t === 0) ctx.moveTo(x, py);
        else ctx.lineTo(x + t, py);
      }
    } else {
      for (let t = 0; t <= len; t += 6) {
        const px = x + off + Math.sin(t * freq + ph) * wob;
        if (t === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y + t);
      }
    }
    ctx.stroke();
  }
  // a knot now and then
  if (rand() < 0.25) {
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = shadeRgb(br, bg, bb, -0.3);
    const kx = x + rand() * w;
    const ky = y + rand() * h;
    ctx.beginPath();
    ctx.ellipse(kx, ky, along === 'x' ? 5 : 2.5, along === 'x' ? 2.5 : 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function noise(ctx: CanvasRenderingContext2D, S: number, base: string, amount: number, rand: () => number, dots = 9000) {
  // scale speckle density for smaller canvases (e.g. swatches) and batch by shade
  // bucket to avoid thousands of CSS colour parses and individual fillRect calls
  const count = S < 1024 ? Math.max(400, Math.round(dots * (S / 1024) * (S / 1024))) : dots;
  const BUCKETS = 16;
  const shades: string[] = new Array(BUCKETS);
  const rects: number[][] = Array.from({ length: BUCKETS }, () => []);
  for (let b = 0; b < BUCKETS; b++) {
    const f = ((b + 0.5) / BUCKETS - 0.5) * amount;
    shades[b] = shade(base, f);
  }
  for (let i = 0; i < count; i++) {
    const b = Math.min(BUCKETS - 1, (rand() * BUCKETS) | 0);
    const r = 0.6 + rand() * 1.4;
    rects[b].push(rand() * S, rand() * S, r);
  }
  ctx.globalAlpha = 0.5;
  for (let b = 0; b < BUCKETS; b++) {
    const list = rects[b];
    if (!list.length) continue;
    ctx.fillStyle = shades[b];
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 3) ctx.rect(list[i], list[i + 1], list[i + 2], list[i + 2]);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Paint material `def` on a square canvas of `S` px. */
export function paintFloor(ctx: CanvasRenderingContext2D, S: number, def: FloorMaterialDef) {
  const rand = rng(seedOf(def.id));
  const px = S / def.size; // pixels per metre
  ctx.fillStyle = def.color;
  ctx.fillRect(0, 0, S, S);
  switch (def.kind) {
    case 'planks': {
      const rows = Math.round(def.size / 0.185);
      const ph = S / rows;
      const seamCol = shade(def.color, -0.45);
      for (let r = 0; r < rows; r++) {
        // staggered boards covering one tile width from a random start; each is
        // also drawn one tile to the left when it crosses the right edge so the row wraps seamlessly
        const x0 = rand() * S;
        let x = x0;
        const ry = r * ph;
        while (x < x0 + S) {
          const len = Math.min((1.1 + rand() * 1.1) * px, x0 + S - x);
          const col = shade(def.color, (rand() - 0.5) * 0.22);
          if (x < S) {
            ctx.fillStyle = col;
            ctx.fillRect(x, ry, len, ph);
            grain(ctx, x, ry, len, ph, 'x', col, rand);
          }
          if (x + len > S) {
            ctx.fillStyle = col;
            ctx.fillRect(x - S, ry, len, ph);
            grain(ctx, x - S, ry, len, ph, 'x', col, rand);
          }
          ctx.fillStyle = seamCol;
          ctx.globalAlpha = 0.55;
          if (x < S) ctx.fillRect(x, ry, 1.2, ph);
          if (x >= S) ctx.fillRect(x - S, ry, 1.2, ph);
          ctx.globalAlpha = 1;
          x += len;
        }
        ctx.fillStyle = seamCol;
        ctx.globalAlpha = 0.6;
        ctx.fillRect(0, ry, S, 1.2);
        ctx.globalAlpha = 1;
      }
      break;
    }
    case 'herringbone': {
      // cells of one plank width; cell (i, j) is in a horizontal plank when
      // (i + j) mod 2n < n, else in a vertical one — a seamless herringbone
      const n = 4;
      const cells = 2 * n;
      const cw = S / cells;
      const colours = new Map<string, string>();
      const plankColour = (key: string) => {
        if (!colours.has(key)) colours.set(key, shade(def.color, (rand() - 0.5) * 0.24));
        return colours.get(key)!;
      };
      for (let j = 0; j < cells; j++) {
        for (let i = 0; i < cells; i++) {
          const m = (((i + j) % cells) + cells) % cells;
          const horizontal = m < n;
          // the plank's first cell identifies it
          const key = horizontal ? `h${(i - m + cells) % cells},${j}` : `v${i},${(j - (m - n) + cells) % cells}`;
          const col = plankColour(key);
          ctx.fillStyle = col;
          ctx.fillRect(i * cw, j * cw, cw + 0.5, cw + 0.5);
          grain(ctx, i * cw, j * cw, cw, cw, horizontal ? 'x' : 'y', col, rand);
          ctx.fillStyle = shade(def.color, -0.45);
          ctx.globalAlpha = 0.55;
          if (horizontal) {
            ctx.fillRect(i * cw, j * cw, cw, 1);
            if (m === 0) ctx.fillRect(i * cw, j * cw, 1, cw);
          } else {
            ctx.fillRect(i * cw, j * cw, 1, cw);
            if (m === n) ctx.fillRect(i * cw, j * cw, cw, 1);
          }
          ctx.globalAlpha = 1;
        }
      }
      break;
    }
    case 'tiles':
    case 'checker': {
      const count = def.kind === 'tiles' ? Math.round(def.size / (def.size > 1 ? 0.6 : 0.1)) : Math.round(def.size / 0.3);
      const t = S / count;
      for (let j = 0; j < count; j++) {
        for (let i = 0; i < count; i++) {
          const base = def.kind === 'checker' && (i + j) % 2 ? def.color2! : def.color;
          ctx.fillStyle = shade(base, (rand() - 0.5) * 0.05);
          ctx.fillRect(i * t, j * t, t, t);
        }
      }
      noise(ctx, S, def.color, 0.08, rand, 4000);
      if (def.kind === 'tiles') {
        ctx.fillStyle = def.color2!;
        const g = Math.max(1, t * 0.03);
        for (let k = 0; k <= count; k++) {
          ctx.fillRect(k * t - g / 2, 0, g, S);
          ctx.fillRect(0, k * t - g / 2, S, g);
        }
      }
      break;
    }
    case 'marble': {
      noise(ctx, S, def.color, 0.06, rand, 6000);
      // soft veins, drawn twice offset by the tile size so they wrap
      for (let v = 0; v < 7; v++) {
        const pts: [number, number][] = [];
        let x = rand() * S;
        let y = rand() * S;
        const dir = rand() * Math.PI;
        for (let k = 0; k < 14; k++) {
          pts.push([x, y]);
          x += Math.cos(dir + (rand() - 0.5) * 1.2) * S * 0.06;
          y += Math.sin(dir + (rand() - 0.5) * 1.2) * S * 0.06;
        }
        ctx.strokeStyle = def.color2!;
        ctx.lineWidth = 0.8 + rand() * 1.8;
        ctx.globalAlpha = 0.35 + rand() * 0.3;
        for (const [ox, oy] of [[0, 0], [-S, 0], [S, 0], [0, -S], [0, S]]) {
          ctx.beginPath();
          pts.forEach(([px2, py2], k) => (k ? ctx.lineTo(px2 + ox, py2 + oy) : ctx.moveTo(px2 + ox, py2 + oy)));
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'speckle': {
      noise(ctx, S, def.color, 0.12, rand);
      if (def.color2) {
        // terrazzo chips (batched into 2 paths instead of 900 individual fills)
        const chips = S < 1024 ? Math.max(80, Math.round(900 * (S / 1024) * (S / 1024))) : 900;
        const light = shade(def.color, 0.45);
        const darkList: number[] = [];
        const lightList: number[] = [];
        for (let i = 0; i < chips; i++) {
          const dst = rand() < 0.5 ? darkList : lightList;
          dst.push(rand() * S, rand() * S, 1 + rand() * 3.2);
        }
        for (const [color, list] of [[def.color2, darkList], [light, lightList]] as const) {
          ctx.fillStyle = color;
          ctx.beginPath();
          for (let i = 0; i < list.length; i += 3) {
            const cx = list[i], cy = list[i + 1], r = list[i + 2];
            ctx.moveTo(cx + r, cy);
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
      }
      break;
    }
  }
}

const cache = new Map<string, THREE.CanvasTexture>();

/** Repeating texture for material `id` (cached; one texture per material). */
export function floorTexture(id: string): THREE.CanvasTexture {
  const def = floorDef(id);
  let tex = cache.get(def.id);
  if (!tex) {
    const S = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    paintFloor(canvas.getContext('2d')!, S, def);
    tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    cache.set(def.id, tex);
  }
  return tex;
}

const swatchCache = new Map<string, string>();

/** Small swatch image for the picker (data URL, cached across panel mounts). */
export function floorSwatch(id: string, px = 96): string {
  const def = floorDef(id);
  const key = `${def.id}@${px}`;
  const hit = swatchCache.get(key);
  if (hit) return hit;
  const big = 256;
  const c = document.createElement('canvas');
  c.width = c.height = big;
  paintFloor(c.getContext('2d')!, big, def);
  const out = document.createElement('canvas');
  out.width = out.height = px;
  // show about 60 cm of floor so the pattern reads at swatch size
  const crop = Math.min(big, (big * 0.6) / def.size);
  out.getContext('2d')!.drawImage(c, 0, 0, crop, crop, 0, 0, px, px);
  const url = out.toDataURL();
  swatchCache.set(key, url);
  return url;
}

// ---- detail maps (Render Studio) ----------------------------------------------

function heightFieldToNormal(h: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const yPrev = (y === 0 ? size - 1 : y - 1) * size;
    const yCur = y * size;
    const yNext = (y === size - 1 ? 0 : y + 1) * size;
    for (let x = 0; x < size; x++) {
      const xPrev = x === 0 ? size - 1 : x - 1;
      const xNext = x === size - 1 ? 0 : x + 1;
      // Sobel; canvas row 0 is the texture's top (v = 1), so +y on the canvas is −v
      const tl = h[yPrev + xPrev], tc = h[yPrev + x], tr = h[yPrev + xNext];
      const ml = h[yCur + xPrev], mr = h[yCur + xNext];
      const bl = h[yNext + xPrev], bc = h[yNext + x], br = h[yNext + xNext];
      const dx = tr + 2 * mr + br - tl - 2 * ml - bl;
      const dy = bl + 2 * bc + br - tl - 2 * tc - tr;
      const nx = -dx * strength;
      const ny = dy * strength;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (yCur + x) * 4;
      out[i] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * Tangent-space normal map from a height field (RGBA bytes, height = luminance),
 * wrapping at the edges like the repeating texture. Dark seams and grain lines
 * become grooves. `strength` scales the slopes.
 */
export function heightToNormal(rgba: Uint8ClampedArray, size: number, strength: number): Uint8ClampedArray {
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
  return heightFieldToNormal(h, size, strength);
}

/**
 * Roughness map (green channel, as three.js reads it): the finish's roughness,
 * rougher in the dark seams and grain, a little glossier on the light wood.
 */
export function heightToRoughness(rgba: Uint8ClampedArray, size: number, roughness: number): Uint8ClampedArray {
  const n = size * size;
  let mean = 0;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lum[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
    mean += lum[i];
  }
  mean /= n;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const r = Math.min(1, Math.max(0.05, roughness + (mean - lum[i]) * 0.8));
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.round(r * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * Height field with relief only where the texture is much darker than its
 * average (board seams, grout, knots): fine grain lines stay flat, or every
 * line becomes a groove and the floor reads as stripes.
 */
export function seamHeight(rgba: Uint8ClampedArray, size: number, threshold = 0.08): Uint8ClampedArray {
  const n = size * size;
  const lum = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    lum[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
    mean += lum[i];
  }
  mean /= n;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const depth = Math.max(0, mean - lum[i] - threshold);
    const h = Math.round(255 * (1 - Math.min(1, depth * 3)));
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = h;
    out[i * 4 + 3] = 255;
  }
  return out;
}

const detailCache = new Map<string, { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture }>();

/**
 * Normal and roughness maps that match `floorTexture(id)` (same tiling), for the
 * path traced floor. The editor keeps the plain colour texture. Roughness in
 * the map is absolute, so the material's `roughness` must be 1.
 */
export function floorDetailMaps(id: string) {
  const def = floorDef(id);
  let maps = detailCache.get(def.id);
  if (!maps) {
    const src = floorTexture(def.id).image as HTMLCanvasElement;
    const S = src.width;
    const rgba = src.getContext('2d')!.getImageData(0, 0, S, S).data;
    const make = (data: Uint8ClampedArray) => {
      const c = document.createElement('canvas');
      c.width = c.height = S;
      c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, S, S), 0, 0);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.NoColorSpace;
      t.anisotropy = 16;
      return t;
    };
    // seams are ~1 px wide (2.3 mm): a gentle bevel, not a trench
    const strength = def.kind === 'planks' || def.kind === 'herringbone' ? 1.2 : def.kind === 'tiles' ? 1.5 : 0.6;
    const n = S * S;
    const lum = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const l = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
      lum[i] = l;
      mean += l;
    }
    mean /= n;
    const height = new Float32Array(n);
    const roughOut = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) {
      const diff = mean - lum[i];
      const depth = diff > 0.08 ? diff - 0.08 : 0;
      height[i] = Math.round(255 * (1 - Math.min(1, depth * 3))) / 255;
      const r = Math.min(1, Math.max(0.05, def.roughness + diff * 0.8));
      const rv = Math.round(r * 255);
      const o = i * 4;
      roughOut[o] = roughOut[o + 1] = roughOut[o + 2] = rv;
      roughOut[o + 3] = 255;
    }
    maps = { normalMap: make(heightFieldToNormal(height, S, strength)), roughnessMap: make(roughOut) };
    detailCache.set(def.id, maps);
  }
  return maps;
}
