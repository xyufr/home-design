import * as THREE from 'three';
import { floorDef } from '../lib/floorMaterials';
import { loadLibrary, loadMaps } from './materials/library';

/**
 * High-resolution PBR floor builder for Render Studio.
 *
 * Replaces the editor's synthetic 2D-canvas floor with real CC0 Poly Haven /
 * ambientCG wood and stone PBR maps laid out at true architectural dimensions
 * (e.g. 19 cm × 1.4–2.2 m oak planks over a 3.8 m × 3.8 m seamless tile, each
 * board sampling a distinct random region & orientation with subtle per-plank
 * tone/roughness shift and carved V-groove bevel seams) so large living rooms
 * and open kitchens never look flat or repetitive.
 */

export interface FloorPbrSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  /** metres covered by one seamless repeat of the generated maps */
  tileSize: number;
  normalScale: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

interface FloorPbrRecipe {
  libraryId: string;
  mode: 'planks' | 'herringbone' | 'stone';
  tileSize: number;
  roughRange: [number, number];
  normalScale: number;
  clearcoat: number;
  clearcoatRoughness: number;
  /** how much of the library albedo colour vs the user's floorDef tint (0 = pure floorDef hue, 1 = pure library) */
  tintBlend: number;
}

const RECIPES: Record<string, FloorPbrRecipe> = {
  oak: { libraryId: 'wood_oak', mode: 'planks', tileSize: 3.8, roughRange: [0.30, 0.54], normalScale: 0.85, clearcoat: 0.16, clearcoatRoughness: 0.30, tintBlend: 0.35 },
  'oak-honey': { libraryId: 'wood_oak', mode: 'planks', tileSize: 3.8, roughRange: [0.28, 0.50], normalScale: 0.85, clearcoat: 0.18, clearcoatRoughness: 0.28, tintBlend: 0.25 },
  'oak-grey': { libraryId: 'veneer_grey_oak', mode: 'planks', tileSize: 3.8, roughRange: [0.36, 0.58], normalScale: 0.8, clearcoat: 0.12, clearcoatRoughness: 0.36, tintBlend: 0.35 },
  walnut: { libraryId: 'wood_walnut', mode: 'planks', tileSize: 3.8, roughRange: [0.26, 0.48], normalScale: 0.85, clearcoat: 0.20, clearcoatRoughness: 0.26, tintBlend: 0.30 },
  cherry: { libraryId: 'wood_walnut', mode: 'planks', tileSize: 3.8, roughRange: [0.24, 0.46], normalScale: 0.8, clearcoat: 0.22, clearcoatRoughness: 0.25, tintBlend: 0.20 },
  wenge: { libraryId: 'wood_walnut', mode: 'planks', tileSize: 3.8, roughRange: [0.26, 0.48], normalScale: 0.8, clearcoat: 0.18, clearcoatRoughness: 0.28, tintBlend: 0.18 },
  teak: { libraryId: 'wood_oak', mode: 'planks', tileSize: 3.8, roughRange: [0.28, 0.50], normalScale: 0.85, clearcoat: 0.20, clearcoatRoughness: 0.28, tintBlend: 0.22 },
  herringbone: { libraryId: 'wood_oak', mode: 'herringbone', tileSize: 2.2, roughRange: [0.30, 0.52], normalScale: 0.9, clearcoat: 0.18, clearcoatRoughness: 0.30, tintBlend: 0.35 },
  marble: { libraryId: 'stone_marble', mode: 'stone', tileSize: 2.4, roughRange: [0.10, 0.24], normalScale: 0.35, clearcoat: 0.40, clearcoatRoughness: 0.08, tintBlend: 0.55 },
  terrazzo: { libraryId: 'stone_terrazzo', mode: 'stone', tileSize: 1.6, roughRange: [0.26, 0.42], normalScale: 0.45, clearcoat: 0.22, clearcoatRoughness: 0.18, tintBlend: 0.55 },
  concrete: { libraryId: 'stone_granite', mode: 'stone', tileSize: 2.4, roughRange: [0.58, 0.82], normalScale: 0.55, clearcoat: 0, clearcoatRoughness: 0.5, tintBlend: 0.25 },
  'stone-beige': { libraryId: 'stone_granite', mode: 'stone', tileSize: 2.0, roughRange: [0.48, 0.72], normalScale: 0.5, clearcoat: 0.08, clearcoatRoughness: 0.38, tintBlend: 0.25 },
  taupe: { libraryId: 'stone_granite', mode: 'stone', tileSize: 2.0, roughRange: [0.52, 0.76], normalScale: 0.45, clearcoat: 0.05, clearcoatRoughness: 0.42, tintBlend: 0.25 },
};

const MAX_CACHED_FLOORS = 3;
const cache = new Map<string, Promise<FloorPbrSet | null>>();

function trimFloorCache() {
  while (cache.size > MAX_CACHED_FLOORS) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const oldPromise = cache.get(oldestKey);
    cache.delete(oldestKey);
    void oldPromise?.then((set) => {
      if (!set) return;
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    }).catch(() => undefined);
  }
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function seedOf(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h;
}

function hexToLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const toLin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [toLin((n >> 16) & 255), toLin((n >> 8) & 255), toLin(n & 255)];
}

const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const linToSrgbByte = (v: number) => {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
};

function bitmapPixels(bmp: ImageBitmap): { data: Uint8ClampedArray; w: number; h: number } {
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  return { data: ctx.getImageData(0, 0, bmp.width, bmp.height).data, w: bmp.width, h: bmp.height };
}

function toTexture(data: Uint8ClampedArray, size: number, srgb: boolean, outSize = size): THREE.CanvasTexture {
  const src = document.createElement('canvas');
  src.width = src.height = size;
  src.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, size, size), 0, 0);
  let c = src;
  if (outSize < size) {
    c = document.createElement('canvas');
    c.width = c.height = outSize;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, outSize, outSize);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 16;
  t.needsUpdate = true;
  return t;
}

/**
 * Loads / synthesizes a high-res CC0 PBR floor texture set for `floorId` at
 * `size` pixels (1024 or 2048). Returns null if `floorId` uses procedural tiles.
 */
export function buildFloorPbr(floorId: string | undefined, maxSize: number): Promise<FloorPbrSet | null> {
  const def = floorDef(floorId);
  const recipe = RECIPES[def.id];
  if (!recipe) return Promise.resolve(null);
  const size = maxSize >= 2048 ? 2048 : 1024;
  const key = `${def.id}@${size}`;
  let p = cache.get(key);
  if (!p) {
    p = synthesize(def.id, def.color, recipe, size).catch((e) => {
      console.warn('floor PBR build failed, falling back', def.id, e);
      cache.delete(key);
      return null;
    });
    cache.set(key, p);
    trimFloorCache();
  }
  return p;
}

async function synthesize(id: string, targetHex: string, recipe: FloorPbrRecipe, S: number): Promise<FloorPbrSet | null> {
  const lib = await loadLibrary();
  const mat = lib.materials.find((m) => m.id === recipe.libraryId);
  if (!mat) return null;
  const maps = await loadMaps(mat, 1024);
  const srcC = bitmapPixels(maps.color);
  const srcN = bitmapPixels(maps.normal);
  const srcR = bitmapPixels(maps.roughness);
  const sw = srcC.w;
  const sh = srcC.h;
  const srcGrainV = maps.grain === 'v';

  // measure average linear colour of the source texture so we tint cleanly without losing grain contrast
  let mr = 0, mg = 0, mb = 0;
  const totalSrc = sw * sh;
  for (let i = 0; i < totalSrc; i++) {
    const o = i * 4;
    mr += SRGB_TO_LIN[srcC.data[o]];
    mg += SRGB_TO_LIN[srcC.data[o + 1]];
    mb += SRGB_TO_LIN[srcC.data[o + 2]];
  }
  mr = Math.max(0.02, mr / totalSrc);
  mg = Math.max(0.02, mg / totalSrc);
  mb = Math.max(0.02, mb / totalSrc);

  const [tr, tg, tb] = hexToLinear(targetHex);
  const goalR = tr + (mr - tr) * recipe.tintBlend;
  const goalG = tg + (mg - tg) * recipe.tintBlend;
  const goalB = tb + (mb - tb) * recipe.tintBlend;
  const mulR = goalR / mr;
  const mulG = goalG / mg;
  const mulB = goalB / mb;

  const outC = new Uint8ClampedArray(S * S * 4);
  const outN = new Uint8ClampedArray(S * S * 4);
  const outR = new Uint8ClampedArray(S * S * 4);
  const [rMin, rMax] = recipe.roughRange;
  const rMid = (rMin + rMax) / 2;
  const rSpan = rMax - rMin;
  const invRoughDenom = 1 / Math.max(0.08, 4 * maps.roughStd);
  const rand = rng(seedOf(`pbr:${id}`));

  /** Write one pixel from source (sx, sy) with orientation, plank tint, roughness shift and optional V-groove bevel. */
  const writePixel = (
    dstIdx: number,
    sx: number,
    sy: number,
    rot90: boolean,
    flipX: boolean,
    flipY: boolean,
    toneR: number,
    toneG: number,
    toneB: number,
    rShift: number,
    bevelX: number,
    bevelY: number,
    grooveAo: number,
    grooveRough: number,
  ) => {
    const u = ((sx % sw) + sw) % sw;
    const v = ((sy % sh) + sh) % sh;
    const so = (v * sw + u) * 4;

    // albedo: source grain × target tint × per-plank subtle tone × seam AO
    const lr = SRGB_TO_LIN[srcC.data[so]] * toneR * grooveAo;
    const lg = SRGB_TO_LIN[srcC.data[so + 1]] * toneG * grooveAo;
    const lb = SRGB_TO_LIN[srcC.data[so + 2]] * toneB * grooveAo;
    outC[dstIdx] = linToSrgbByte(lr);
    outC[dstIdx + 1] = linToSrgbByte(lg);
    outC[dstIdx + 2] = linToSrgbByte(lb);
    outC[dstIdx + 3] = 255;

    // normal: transform tangent-space XY for rotation & flips, then add V-groove bevel slope
    let nx = (srcN.data[so] / 255) * 2 - 1;
    let ny = (srcN.data[so + 1] / 255) * 2 - 1;
    let nz = (srcN.data[so + 2] / 255) * 2 - 1;
    if (rot90) {
      const t = nx;
      nx = ny;
      ny = -t;
    }
    if (flipX) nx = -nx;
    if (flipY) ny = -ny;
    if (bevelX !== 0 || bevelY !== 0) {
      nx = nx * 0.4 + bevelX;
      ny = ny * 0.4 + bevelY;
      nz = Math.max(0.2, nz);
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
    }
    outN[dstIdx] = Math.round((nx * 0.5 + 0.5) * 255);
    outN[dstIdx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    outN[dstIdx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    outN[dstIdx + 3] = 255;

    // roughness: remap source roughness variation into the finish's realistic satin range
    const rawR = srcR.data[so + 1] / 255;
    const rn = Math.min(1, Math.max(0, 0.5 + (rawR - maps.roughMean) * invRoughDenom));
    let rough = Math.min(0.98, Math.max(0.04, rMid + (rn - 0.5) * rSpan + rShift));
    if (grooveRough > rough) rough = grooveRough;
    const rb = Math.round(rough * 255);
    // Packed linear ORM: the tour can shade plank grooves without another texture.
    outR[dstIdx] = Math.round(255 * grooveAo);
    outR[dstIdx + 1] = rb;
    outR[dstIdx + 2] = 0;
    outR[dstIdx + 3] = 255;
  };

  if (recipe.mode === 'stone') {
    const scale = sw / S;
    for (let y = 0; y < S; y++) {
      const sy = Math.floor(y * scale);
      const row = y * S;
      for (let x = 0; x < S; x++) {
        writePixel((row + x) * 4, Math.floor(x * scale), sy, false, false, false, mulR, mulG, mulB, 0, 0, 0, 1, 0);
      }
    }
  } else if (recipe.mode === 'planks') {
    // 20 rows across 3.8 m => 19 cm realistic European oak plank width
    const rows = 20;
    const rowH = S / rows;
    const bevelW = S >= 2048 ? 2 : 1;
    // texture scale: match real grain density (source tile covers mat.size metres)
    const srcMetres = mat.size?.[0] ?? 1.2;
    const pxRatio = (sw / srcMetres) / (S / recipe.tileSize);

    for (let r = 0; r < rows; r++) {
      const y0 = Math.round(r * rowH);
      const y1 = Math.round((r + 1) * rowH);
      const h = y1 - y0;
      // 2–3 staggered planks across 3.8 m (each 1.2–2.2 m long), wrapping seamlessly
      const nPlanks = rand() < 0.45 ? 2 : 3;
      const startOffset = Math.floor(rand() * S);
      const joints: number[] = [];
      let acc = 0;
      for (let p = 0; p < nPlanks; p++) {
        joints.push(acc);
        const share = p === nPlanks - 1 ? S - acc : Math.round((S / nPlanks) * (0.78 + rand() * 0.44));
        acc = Math.min(S - 40, acc + Math.max(Math.round(S * 0.25), share));
      }
      joints.push(S);

      for (let p = 0; p < nPlanks; p++) {
        const len = joints[p + 1] - joints[p];
        const xStart = (startOffset + joints[p]) % S;
        const offU = Math.floor(rand() * sw);
        const offV = Math.floor(rand() * sh);
        const flipX = rand() < 0.5;
        const flipY = rand() < 0.5;
        // subtle natural board-to-board variation (never patchy, never uniform)
        const lumVar = 0.92 + rand() * 0.16;
        const warmVar = (rand() - 0.5) * 0.05;
        const tR = mulR * lumVar * (1 + warmVar);
        const tG = mulG * lumVar;
        const tB = mulB * lumVar * (1 - warmVar * 1.1);
        const rShift = (rand() - 0.5) * 0.06;
        // planks run along +x; if source wood grain is vertical ('v'), rotate 90° so grain follows length
        const rot90 = srcGrainV;

        for (let ly = 0; ly < h; ly++) {
          const y = y0 + ly;
          const rowOff = y * S;
          let by = 0;
          let aoY = 1;
          let rY = 0;
          if (ly < bevelW) {
            by = ly === 0 ? -0.55 : -0.32;
            aoY = ly === 0 ? 0.56 : 0.82;
            rY = ly === 0 ? 0.90 : 0.65;
          } else if (ly >= h - bevelW) {
            by = ly === h - 1 ? 0.55 : 0.32;
            aoY = ly === h - 1 ? 0.56 : 0.82;
            rY = ly === h - 1 ? 0.90 : 0.65;
          }

          for (let lx = 0; lx < len; lx++) {
            const x = (xStart + lx) % S;
            let bx = 0;
            let aoX = 1;
            let rX = 0;
            if (lx < bevelW) {
              bx = lx === 0 ? -0.50 : -0.28;
              aoX = lx === 0 ? 0.60 : 0.85;
              rX = lx === 0 ? 0.88 : 0.62;
            } else if (lx >= len - bevelW) {
              bx = lx === len - 1 ? 0.50 : 0.28;
              aoX = lx === len - 1 ? 0.60 : 0.85;
              rX = lx === len - 1 ? 0.88 : 0.62;
            }
            const uStep = Math.floor(lx * pxRatio);
            const vStep = Math.floor(ly * pxRatio);
            const sx = rot90 ? offU + (flipY ? -vStep : vStep) : offU + (flipX ? -uStep : uStep);
            const sy = rot90 ? offV + (flipX ? -uStep : uStep) : offV + (flipY ? -vStep : vStep);
            writePixel(
              (rowOff + x) * 4,
              sx,
              sy,
              rot90,
              flipX,
              flipY,
              tR,
              tG,
              tB,
              rShift,
              bx,
              by,
              aoX < aoY ? aoX : aoY,
              rX > rY ? rX : rY,
            );
          }
        }
      }
    }
  } else {
    // herringbone: 4:1 blocks over 2.2 m × 2.2 m (16×16 cells => 13.75 cm × 55 cm real parquet blocks)
    const n = 4;
    const cells = 16;
    const cw = S / cells;
    const bevelW = S >= 2048 ? 2 : 1;
    const srcMetres = mat.size?.[0] ?? 1.2;
    const pxRatio = (sw / srcMetres) / (S / recipe.tileSize);
    const props = new Map<string, { offU: number; offV: number; flipX: boolean; flipY: boolean; tR: number; tG: number; tB: number; rShift: number }>();
    const propFor = (key: string) => {
      let pr = props.get(key);
      if (!pr) {
        const lumVar = 0.90 + rand() * 0.20;
        const warmVar = (rand() - 0.5) * 0.05;
        pr = {
          offU: Math.floor(rand() * sw),
          offV: Math.floor(rand() * sh),
          flipX: rand() < 0.5,
          flipY: rand() < 0.5,
          tR: mulR * lumVar * (1 + warmVar),
          tG: mulG * lumVar,
          tB: mulB * lumVar * (1 - warmVar),
          rShift: (rand() - 0.5) * 0.06,
        };
        props.set(key, pr);
      }
      return pr;
    };

    for (let cj = 0; cj < cells; cj++) {
      const y0 = Math.round(cj * cw);
      const y1 = Math.round((cj + 1) * cw);
      for (let ci = 0; ci < cells; ci++) {
        const x0 = Math.round(ci * cw);
        const x1 = Math.round((ci + 1) * cw);
        const m = (ci + cj) % (2 * n);
        const horiz = m < n;
        const idxInBlock = horiz ? m : m - n;
        const key = horiz ? `h${(ci - m + cells) % cells},${cj}` : `v${ci},${(cj - (m - n) + cells) % cells}`;
        const pr = propFor(key);
        const rot90 = horiz ? srcGrainV : !srcGrainV;

        for (let y = y0; y < y1; y++) {
          const ly = y - y0;
          const h = y1 - y0;
          const rowOff = y * S;
          for (let x = x0; x < x1; x++) {
            const lx = x - x0;
            const w = x1 - x0;
            let bx = 0, by = 0, ao = 1, gr = 0;
            if (horiz) {
              if (ly < bevelW) { by = -0.5; ao = 0.62; gr = 0.88; }
              else if (ly >= h - bevelW) { by = 0.5; ao = 0.62; gr = 0.88; }
              if (idxInBlock === 0 && lx < bevelW) { bx = -0.5; ao = 0.62; gr = 0.88; }
              if (idxInBlock === n - 1 && lx >= w - bevelW) { bx = 0.5; ao = 0.62; gr = 0.88; }
            } else {
              if (lx < bevelW) { bx = -0.5; ao = 0.62; gr = 0.88; }
              else if (lx >= w - bevelW) { bx = 0.5; ao = 0.62; gr = 0.88; }
              if (idxInBlock === 0 && ly < bevelW) { by = -0.5; ao = 0.62; gr = 0.88; }
              if (idxInBlock === n - 1 && ly >= h - bevelW) { by = 0.5; ao = 0.62; gr = 0.88; }
            }
            const along = horiz ? idxInBlock * cw + lx : idxInBlock * cw + ly;
            const across = horiz ? ly : lx;
            const uStep = Math.floor(along * pxRatio);
            const vStep = Math.floor(across * pxRatio);
            const sx = rot90 ? pr.offU + (pr.flipY ? -vStep : vStep) : pr.offU + (pr.flipX ? -uStep : uStep);
            const sy = rot90 ? pr.offV + (pr.flipX ? -uStep : uStep) : pr.offV + (pr.flipY ? -vStep : vStep);
            writePixel((rowOff + x) * 4, sx, sy, rot90, pr.flipX, pr.flipY, pr.tR, pr.tG, pr.tB, pr.rShift, bx, by, ao, gr);
          }
        }
      }
    }
  }

  return {
    map: toTexture(outC, S, true, S),
    normalMap: toTexture(outN, S, false, S),
    // Scalar roughness map at half resolution (min 512) cuts VRAM 75% with zero visible quality loss
    roughnessMap: toTexture(outR, S, false, Math.max(512, S >> 1)),
    tileSize: recipe.tileSize,
    normalScale: recipe.normalScale,
    clearcoat: recipe.clearcoat,
    clearcoatRoughness: recipe.clearcoatRoughness,
  };
}
