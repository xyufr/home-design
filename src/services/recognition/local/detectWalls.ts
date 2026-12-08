import type { RecognitionResult, RecognizedOpening, RecognizedWall } from '../types';
import { t } from '../../../i18n';

/**
 * Dependency-free wall detector for typical architectural floor plans:
 * walls drawn as dark (or dark-outlined, grey-filled) bands on a light
 * background, mostly horizontal / vertical.
 *
 * Pipeline
 *  1. threshold: "ink" = noticeably darker than the paper
 *  2. morphological opening sized from the calibrated scale — removes text,
 *     dimension lines, door leaves and swing arcs, keeps wall bands
 *  3. scan rows (and columns) for long runs; stack runs with matching ends
 *     into bands → straight wall pieces with a thickness
 *  4. collinear pieces separated by a door-sized gap → one wall + an opening
 *     (a window when glazing lines cross the gap)
 *  5. snap wall ends onto perpendicular wall centre lines so corners join
 *
 * All coordinates are image pixels; the caller converts to metres.
 */

export interface DetectOptions {
  /** calibrated scale, metres per pixel */
  metersPerPixel: number;
  minThickness?: number; // m
  maxThickness?: number; // m
  minLength?: number; // m
  /** radius of the opening that strips thin strokes, m (default 3.5 cm) */
  openRadius?: number;
}

interface Band {
  orient: 'h' | 'v';
  /** centre line coordinate across the band (y for 'h', x for 'v') */
  c: number;
  /** extent along the band */
  s0: number;
  s1: number;
  /** thickness, px */
  t: number;
}

interface Track {
  j0: number;
  j1: number;
  last0: number;
  last1: number;
  starts: number[];
  ends: number[];
}

/** Otsu-free paper detection: ink is anything clearly darker than the 90th percentile. */
export function inkMask(gray: Uint8Array): Uint8Array {
  const hist = new Uint32Array(256);
  for (const g of gray) hist[g]++;
  let acc = 0;
  let paper = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= gray.length * 0.9) {
      paper = v;
      break;
    }
  }
  const threshold = Math.min(paper - 20, 235);
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = gray[i] < threshold ? 1 : 0;
  return out;
}

/** Binary erosion (op="min") or dilation (op="max") with a (2r+1)² square, separable. */
function morph(src: Uint8Array, w: number, h: number, r: number, op: 'min' | 'max'): Uint8Array {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  const k = 2 * r + 1;
  const need = op === 'min' ? k : 1;
  // horizontal pass: count set pixels in a sliding window (out of range = unset for
  // erosion so walls touching the border erode there, and unset for dilation)
  for (let y = 0; y < h; y++) {
    let count = 0;
    const row = y * w;
    for (let x = -r; x < w + r; x++) {
      const add = x + r;
      const rem = x - r - 1;
      if (add < w && add >= 0) count += src[row + add];
      if (rem >= 0 && rem < w) count -= src[row + rem];
      if (x >= 0 && x < w) tmp[row + x] = count >= need ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = -r; y < h + r; y++) {
      const add = y + r;
      const rem = y - r - 1;
      if (add < h && add >= 0) count += tmp[add * w + x];
      if (rem >= 0 && rem < h) count -= tmp[rem * w + x];
      if (y >= 0 && y < h) out[y * w + x] = count >= need ? 1 : 0;
    }
  }
  return out;
}

export function openMask(mask: Uint8Array, w: number, h: number, r: number) {
  return r > 0 ? morph(morph(mask, w, h, r, 'min'), w, h, r, 'max') : mask;
}

/** door opening width range, metres */
const DOOR_MIN = 0.45;
const DOOR_MAX = 1.6;

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

/**
 * Stack runs along `along` (length alongLen) across successive lines `across`
 * into bands. Runs belong to the same band when both ends line up within `tol`.
 */
function scanBands(
  isSet: (along: number, across: number) => boolean,
  alongLen: number,
  acrossLen: number,
  minRun: number,
  tol: number,
  orient: 'h' | 'v',
  accept: (t: number, len: number) => boolean,
): Band[] {
  const done: Track[] = [];
  let active: Track[] = [];
  for (let j = 0; j <= acrossLen; j++) {
    const runs: [number, number][] = [];
    if (j < acrossLen) {
      let i = 0;
      while (i < alongLen) {
        if (!isSet(i, j)) {
          i++;
          continue;
        }
        const start = i;
        while (i < alongLen && isSet(i, j)) i++;
        if (i - start >= minRun) runs.push([start, i]); // [start, end)
      }
    }
    const next: Track[] = [];
    const used = new Set<Track>();
    for (const [a, b] of runs) {
      const match = active.find((t) => !used.has(t) && Math.abs(t.last0 - a) <= tol && Math.abs(t.last1 - b) <= tol);
      if (match) {
        match.j1 = j;
        match.last0 = a;
        match.last1 = b;
        match.starts.push(a);
        match.ends.push(b);
        used.add(match);
        next.push(match);
      } else {
        next.push({ j0: j, j1: j, last0: a, last1: b, starts: [a], ends: [b] });
      }
    }
    for (const t of active) if (!used.has(t)) done.push(t);
    active = next;
  }
  const bands: Band[] = [];
  for (const tr of done) {
    const t = tr.j1 - tr.j0 + 1;
    const s0 = median(tr.starts);
    const s1 = median(tr.ends);
    if (!accept(t, s1 - s0)) continue;
    bands.push({ orient, c: (tr.j0 + tr.j1 + 1) / 2, s0, s1, t });
  }
  return bands;
}

export function detectWalls(gray: Uint8Array, w: number, h: number, opts: DetectOptions): RecognitionResult {
  const mpp = opts.metersPerPixel;
  const px = (m: number) => m / mpp;
  const minT = Math.max(2, px(opts.minThickness ?? 0.04));
  const maxT = Math.max(minT + 1, px(opts.maxThickness ?? 0.6));
  const minLen = Math.max(4, px(opts.minLength ?? 0.3));
  const warnings: string[] = [];

  const ink = inkMask(gray);
  // remove strokes thinner than ~7 cm (text, arcs, door leaves, dimension lines)
  const r = Math.max(1, Math.min(20, Math.round(px(opts.openRadius ?? 0.035))));
  const solid = openMask(ink, w, h, r);

  const tol = Math.max(2, Math.round(minT));
  const accept = (t: number, len: number) => t >= minT && t <= maxT && len >= Math.max(minLen, 2.5 * t);
  const hBands = scanBands((x, y) => solid[y * w + x] === 1, w, h, minLen, tol, 'h', accept);
  const vBands = scanBands((y, x) => solid[y * w + x] === 1, h, w, minLen, tol, 'v', accept);
  // blocks far thicker than the plan's long walls are furniture / fixtures, not walls
  const longT = [...hBands, ...vBands].filter((b) => b.s1 - b.s0 >= px(2)).map((b) => b.t);
  const refT = longT.length ? Math.max(...longT) : maxT;
  const keepBand = (b: Band) => b.t <= Math.max(refT * 1.5, refT + 2);

  // ---- merge collinear pieces across door / window gaps -------------------
  interface Wall extends Band {
    gaps: { s0: number; s1: number; type: 'door' | 'window' }[];
    attached: { s0: boolean; s1: boolean };
  }
  const inkAt = (b: Band, s: number, c: number) => {
    const [x, y] = b.orient === 'h' ? [s, c] : [c, s];
    return x >= 0 && y >= 0 && x < w && y < h ? ink[y * w + x] : 0;
  };
  /**
   * What fills a gap in a wall?
   *  - window: glazing — at least one line running along the gap inside the
   *    wall band, and no door swing beside it
   *  - door: a swing arc / leaf drawn in the room next to the gap, or a plain
   *    gap of door width
   *  - null: not an opening (too narrow / wide, or two unrelated walls)
   */
  const classifyGap = (b: Band, s0: number, s1: number): 'door' | 'window' | null => {
    const g = s1 - s0;
    if (g < px(0.3) || g > px(4)) return null;
    const a0 = Math.round(s0);
    const a1 = Math.round(s1);
    // glazing lines: rows inside the band (edges excluded) inked along most of the gap
    const c0 = Math.round(b.c - b.t / 2);
    const c1 = Math.round(b.c + b.t / 2);
    const along = (c: number) => {
      let on = 0;
      for (let s = a0; s < a1; s++) on += inkAt(b, s, c);
      return on >= 0.7 * (a1 - a0);
    };
    let lines = 0;
    for (let c = c0 + 1; c < c1 - 1; c++) if (along(c)) lines++;
    // outlined (hollow) wall section: both faces keep going across the gap
    const faceAt = (c: number) => along(c) || along(c - 1) || along(c + 1);
    if (faceAt(c0) && faceAt(c1 - 1)) lines++;
    // door swing: a leaf / arc reaches away from the wall, so ink shows up at
    // many depths in the gap-sized square beside it (a parallel dimension line
    // or furniture edge sits at one depth only)
    const depth = Math.max(2, Math.round(Math.min(g, px(1.2))));
    const side = (dir: 1 | -1) => {
      const from = dir > 0 ? c1 + 1 : c0 - 2;
      let rows = 0;
      for (let k = 0; k < depth; k++) {
        const c = from + dir * k;
        for (let s = a0; s < a1; s++) {
          if (inkAt(b, s, c)) {
            rows++;
            break;
          }
        }
      }
      return rows / depth;
    };
    const swing = Math.max(side(1), side(-1)) >= 0.4;
    const doorSized = g >= px(DOOR_MIN) && g <= px(DOOR_MAX);
    if (lines > 0 && !swing) return 'window';
    if (doorSized) return 'door';
    return null;
  };
  const merge = (bands: Band[]): Wall[] => {
    // walk along the wall direction; a piece continues the nearest collinear
    // wall that ends before it starts
    const sorted = [...bands].sort((a, b) => a.s0 - b.s0);
    const out: Wall[] = [];
    for (const b of sorted) {
      let prev: Wall | null = null;
      for (const p of out) {
        if (Math.abs(p.c - b.c) > Math.max(p.t, b.t) / 2 + 1 || p.s1 > b.s0 + 1) continue;
        if (!prev || p.s1 > prev.s1) prev = p;
      }
      if (prev) {
        const gap = b.s0 - prev.s1;
        const type = gap > 0 ? classifyGap(prev, prev.s1, b.s0) : null;
        if (type) {
          prev.gaps.push({ s0: prev.s1, s1: b.s0, type });
          prev.c = (prev.c * (prev.s1 - prev.s0) + b.c * (b.s1 - b.s0)) / (prev.s1 - prev.s0 + b.s1 - b.s0);
          prev.t = Math.max(prev.t, b.t);
          prev.s1 = b.s1;
          continue;
        }
      }
      out.push({ ...b, gaps: [], attached: { s0: false, s1: false } });
    }
    return out;
  };
  const walls = [...merge(hBands.filter(keepBand)), ...merge(vBands.filter(keepBand))];

  // ---- snap ends onto perpendicular centre lines ---------------------------
  const snapTol = tol + 1;
  for (const wl of walls) {
    const perpWalls = walls.filter((o) => o.orient !== wl.orient);
    for (const end of ['s0', 's1'] as const) {
      const e = wl[end];
      let best: { pos: number; d: number } | null = null;
      for (const o of perpWalls) {
        // o must cross this wall's centre line, and our end must lie within o's band
        if (wl.c < o.s0 - snapTol || wl.c > o.s1 + snapTol) continue;
        const d = Math.abs(e - o.c);
        if (d <= o.t / 2 + snapTol && (!best || d < best.d)) best = { pos: o.c, d };
      }
      if (best) {
        wl[end] = best.pos;
        wl.attached[end] = true;
      }
    }
  }

  // ---- doors beside a corner: a free wall end that stops a door width short
  // of a perpendicular wall, with nothing solid in between -------------------
  const solidFraction = (wl: Wall, s0: number, s1: number) => {
    let n = 0;
    let on = 0;
    const c0 = Math.round(wl.c - wl.t / 2);
    const c1 = Math.round(wl.c + wl.t / 2);
    for (let s = Math.round(s0); s < Math.round(s1); s++) {
      for (let c = c0; c < c1; c++) {
        const [x, y] = wl.orient === 'h' ? [s, c] : [c, s];
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        n++;
        on += solid[y * w + x];
      }
    }
    return n ? on / n : 1;
  };
  for (const wl of walls) {
    for (const end of ['s0', 's1'] as const) {
      // only stubs anchored at their other end (labels float free)
      if (wl.attached[end] || !wl.attached[end === 's0' ? 's1' : 's0']) continue;
      const e = wl[end];
      const sign = end === 's1' ? 1 : -1;
      let best: { o: Wall; gap: number } | null = null;
      for (const o of walls) {
        if (o.orient === wl.orient || wl.c < o.s0 - snapTol || wl.c > o.s1 + snapTol) continue;
        const gap = (o.c - e) * sign - o.t / 2;
        if (gap < px(0.3) || gap > px(4)) continue;
        if (!best || gap < best.gap) best = { o, gap };
      }
      if (!best) continue;
      const face = best.o.c - (sign * best.o.t) / 2;
      const [g0, g1] = sign > 0 ? [e, face] : [face, e];
      if (solidFraction(wl, g0, g1) > 0.15) continue;
      const type = classifyGap(wl, g0, g1);
      if (!type) continue;
      wl.gaps.push({ s0: g0, s1: g1, type });
      wl[end] = best.o.c;
      wl.attached[end] = true;
    }
  }

  // ---- drop short floating pieces (labels, fixtures): real walls touch others
  const endOn = (wl: Wall, e: number, o: Wall) =>
    o.orient !== wl.orient && wl.c >= o.s0 - snapTol && wl.c <= o.s1 + snapTol && Math.abs(e - o.c) <= o.t / 2 + snapTol;
  const connected = (a: Wall) =>
    walls.some((b) => b !== a && (endOn(a, a.s0, b) || endOn(a, a.s1, b) || endOn(b, b.s0, a) || endOn(b, b.s1, a)));

  // ---- windows only sit in the outline; glazing-like marks on an interior
  // wall are door jambs / thresholds --------------------------------------------
  const kept = walls.filter((wl) => wl.s1 - wl.s0 >= Math.max(minLen / 2, wl.t) && (wl.s1 - wl.s0 >= px(1.2) || connected(wl)));
  const ext = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const wl of kept) {
    const [xa, xb, ya, yb] = wl.orient === 'h' ? [wl.s0, wl.s1, wl.c, wl.c] : [wl.c, wl.c, wl.s0, wl.s1];
    ext.x0 = Math.min(ext.x0, xa);
    ext.x1 = Math.max(ext.x1, xb);
    ext.y0 = Math.min(ext.y0, ya);
    ext.y1 = Math.max(ext.y1, yb);
  }
  for (const wl of kept) {
    const [lo, hi] = wl.orient === 'h' ? [ext.y0, ext.y1] : [ext.x0, ext.x1];
    const exterior = Math.abs(wl.c - lo) <= wl.t + snapTol || Math.abs(wl.c - hi) <= wl.t + snapTol;
    if (!exterior) for (const g of wl.gaps) g.type = 'door';
  }

  // ---- output ---------------------------------------------------------------
  const outWalls: RecognizedWall[] = [];
  const outOpenings: RecognizedOpening[] = [];
  for (const wl of kept) {
    const a = wl.orient === 'h' ? { x: wl.s0, y: wl.c } : { x: wl.c, y: wl.s0 };
    const b = wl.orient === 'h' ? { x: wl.s1, y: wl.c } : { x: wl.c, y: wl.s1 };
    outWalls.push({ a, b, thickness: wl.t });
    for (const g of wl.gaps) {
      outOpenings.push({ type: g.type, wallIndex: outWalls.length - 1, offset: (g.s0 + g.s1) / 2 - wl.s0, width: g.s1 - g.s0 });
    }
  }
  if (!outWalls.length) warnings.push(t('detect.noWallsHint'));
  return { walls: outWalls, openings: outOpenings, warnings };
}
