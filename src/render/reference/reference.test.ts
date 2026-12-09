import { describe, expect, it } from 'vitest';
import { canny } from './canny';
import { buildWorkflow, constraints, defaultComfyOptions, safeOptions } from './comfy';
import { estimateIlluminant, extractFeatures, linearOfHex, photoKey, type Pixels } from './features';
import { guessMaterial, matchLibrary } from './guess';
import { cctOf, estimateLight, lightPatch, withLightPoint } from './lighting';
import { emptyMask, fillPolygon, fillRect, magicWand, maskArea } from './regions';
import { className, isAbortError, regionOfLabel, sortSegments, upscaleMask } from './segment';
import { labelOfTarget, suggestTargets } from './targets';
import { restoreReference, emptyReference } from './types';
import type { LibraryMaterial } from '../materials/types';
import type { FurnitureItem } from '../../types/scene';

/** a W×H image from a per-pixel function returning sRGB bytes */
function image(w: number, h: number, f: (x: number, y: number) => [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = f(x, y);
      const i = 4 * (y * w + x);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return { data, width: w, height: h };
}

const full = (p: Pixels) => new Uint8Array(p.width * p.height).fill(255);
const rand = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

describe('features', () => {
  it('measures the colour of a flat region, white-balanced', () => {
    const img = image(64, 64, () => [180, 120, 80]);
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(f.observedHex).toBe('#b47850');
    // key 0.3 → gain 1: albedo equals the observed colour
    expect(f.albedoHex).toBe('#b47850');
    expect(f.directionality).toBeLessThan(0.05);
    expect(f.fineContrast).toBeLessThan(0.01);
  });

  it('reads small bright spots as gloss, a large sunlit patch as a light surface', () => {
    // dark floor with a big white counter in the sun: no gloss
    const counter = image(96, 96, (x, y) => (x > 30 && y > 20 ? [245, 245, 242] : [70, 45, 30]));
    const a = extractFeatures(counter, full(counter), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(a.highlights).toBe(0);
    expect(a.metalness).toBe(0);
    expect(a.roughness).toBeGreaterThan(0.8);
    // dark leather with small specular glints: gloss
    const leather = image(96, 96, (x, y) => (x % 16 < 2 && y % 16 < 2 ? [250, 250, 250] : [70, 45, 30]));
    const b = extractFeatures(leather, full(leather), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(b.highlights).toBeGreaterThan(0.01);
    expect(b.roughness).toBeLessThan(a.roughness - 0.1);
  });

  it('removes a warm colour cast', () => {
    // a grey surface under warm light
    const img = image(64, 64, () => [200, 160, 120]);
    const illum = estimateIlluminant(img);
    expect(illum[0]).toBeGreaterThan(illum[2]);
    const f = extractFeatures(img, full(img), { illuminant: illum, key: photoKey(img) })!;
    const [r, g, b] = f.albedo;
    expect(Math.abs(r - b) / Math.max(r, b)).toBeLessThan(0.05);
    expect(Math.abs(r - g) / Math.max(r, g)).toBeLessThan(0.05);
  });

  it('finds grain direction in stripes', () => {
    // horizontal planks: lines along x
    const img = image(96, 96, (_x, y) => (Math.floor(y / 3) % 2 ? [150, 100, 60] : [120, 80, 45]));
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(f.directionality).toBeGreaterThan(0.8);
    expect(Math.abs(f.orientation - 0) % 180).toBeLessThan(10);
  });

  it('reads gloss from highlights', () => {
    const r = rand(3);
    const img = image(80, 80, () => (r() < 0.05 ? [255, 255, 255] : [60, 30, 20]));
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(f.highlights).toBeGreaterThan(0.03);
    expect(f.roughness).toBeLessThan(0.5);
  });

  it('ignores pixels outside the mask', () => {
    const img = image(40, 40, (x) => (x < 20 ? [255, 0, 0] : [0, 0, 255]));
    const m = emptyMask(40, 40);
    fillRect(m, 0, 0, 19, 39);
    const f = extractFeatures(img, m.data, { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(f.observedHex).toBe('#ff0000');
  });
});

describe('material guess and library match', () => {
  const lib: LibraryMaterial[] = [
    { id: 'fabric_linen', label: '', class: 'fabric', source: 'polyhaven', params: { roughness: [0.78, 0.95], sheen: 0.75 } },
    { id: 'leather_smooth', label: '', class: 'leather', source: 'polyhaven', params: { roughness: [0.3, 0.5] } },
    { id: 'wood_oak', label: '', class: 'wood', source: 'polyhaven', params: { roughness: [0.4, 0.6] } },
    { id: 'wood_walnut', label: '', class: 'wood', source: 'polyhaven', params: { roughness: [0.4, 0.6] } },
    { id: 'stone_marble', label: '', class: 'stone', source: 'polyhaven', params: { roughness: [0.1, 0.3] } },
    { id: 'painted_matte', label: '', class: 'painted', source: 'none', params: { roughness: [0.6, 0.8] } },
  ];
  const stats = new Map([
    ['wood_oak', { id: 'wood_oak', lab: [62, 8, 25] as [number, number, number], fineContrast: 0.08, coarseContrast: 0.1, directionality: 0.6, roughness: 0.5 }],
    ['wood_walnut', { id: 'wood_walnut', lab: [32, 10, 18] as [number, number, number], fineContrast: 0.1, coarseContrast: 0.12, directionality: 0.6, roughness: 0.5 }],
  ]);

  it('a matte sofa is fabric', () => {
    const img = image(64, 64, (x, y) => [130 + ((x * 7 + y * 13) % 9), 128, 125]);
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    const g = guessMaterial(f, 'sofa');
    expect(g.cls).toBe('fabric');
    expect(matchLibrary(f, g, lib, stats)[0].id).toBe('fabric_linen');
  });

  it('a dark grained floor matches walnut over oak', () => {
    const img = image(96, 96, (_x, y) => (Math.floor(y / 3) % 2 ? [92, 58, 38] : [72, 44, 28]));
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    const g = guessMaterial(f, 'floor');
    expect(g.cls).toBe('wood');
    expect(matchLibrary(f, g, lib, stats)[0].id).toBe('wood_walnut');
  });

  it('a CLIP vote moves the guess', () => {
    const img = image(64, 64, () => [200, 200, 200]);
    const f = extractFeatures(img, full(img), { illuminant: [1, 1, 1], key: 0.3 })!;
    expect(guessMaterial(f, 'countertop', { stone: 0.05, wood: 0.05, steel: 0.85 }).cls).toBe('steel');
  });
});

describe('light estimate', () => {
  it('colour temperature of daylight and of a warm lamp', () => {
    expect(Math.abs(cctOf([1, 1, 1]).kelvin - 6500)).toBeLessThan(300);
    const warm = linearOfHex('#ffb46b');
    expect(cctOf(warm).kelvin).toBeLessThan(3600);
  });

  it('finds a window on the left of the frame', () => {
    const img = image(160, 90, (x, y) => (x < 30 && y > 10 && y < 60 ? [255, 255, 250] : [90 - Math.floor(x / 4), 85 - Math.floor(x / 4), 80 - Math.floor(x / 4)]));
    const e = estimateLight(img, 'p');
    expect(e.imageAzimuth).toBeLessThan(-20);
    expect(e.lightPoint[0]).toBeLessThan(0.25);
    expect(e.confidence).toBeGreaterThan(0.4);
  });

  it('turns the sun to the window nearest the photo direction, relative to the camera', () => {
    const est = withLightPoint(estimateLight(image(32, 18, () => [128, 128, 128]), 'p'), [0.95, 0.4]);
    expect(est.imageAzimuth).toBeGreaterThan(40);
    const current = { sun: true, sunAzimuth: 0, sunElevation: 50, sunIntensity: 3, sunSoftness: 2, sunColor: '#ffffff', envIntensity: 1, whiteBalance: 6500, tint: 0, exposureComp: 0, exposure: 1, environment: 'sky', lighting: 'day' };
    // camera looking along +x (azimuth 0): light on the right → +z side (azimuth ≈ 90)
    const free = lightPatch(est, 0, [], current);
    expect(free.environment).toBe('overcast');
    expect(lightPatch(est, 0, [], current, null).environment).toBe('sky');
    expect(free.sunAzimuth).toBeGreaterThan(45);
    expect(free.sunAzimuth).toBeLessThan(135);
    const snapped = lightPatch(est, 0, [{ azimuth: 100 }], current);
    // through the window, keeping a little of the photo's angle
    expect(Math.abs(snapped.sunAzimuth - 100)).toBeLessThan(Math.abs(free.sunAzimuth - 100));
    expect(Math.abs(snapped.sunAzimuth - 100)).toBeLessThan(20);
  });
});

describe('canny', () => {
  it('draws thin edges at a step', () => {
    const w = 40, h = 30;
    const g = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x < 20 ? 0.1 : 0.9;
    const e = canny(g, w, h);
    let onEdge = 0, off = 0;
    for (let y = 3; y < h - 3; y++)
      for (let x = 0; x < w; x++) {
        if (!e[y * w + x]) continue;
        if (x >= 18 && x <= 21) onEdge++;
        else off++;
      }
    expect(onEdge).toBeGreaterThan(h - 8);
    expect(off).toBe(0);
  });
});

describe('regions', () => {
  it('fills a polygon', () => {
    const m = emptyMask(20, 20);
    fillPolygon(m, [[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(maskArea(m)).toBe(100);
  });

  it('magic wand stops at a colour edge', () => {
    const img = image(40, 40, (x) => (x < 25 ? [200, 50, 50] : [50, 50, 200]));
    const m = magicWand(img, 5, 5, 12);
    expect(maskArea(m)).toBe(25 * 40);
  });
});

describe('ComfyUI workflow', () => {
  it('builds a layout-safe img2img graph with Depth, Canny and IP-Adapter', () => {
    const o = defaultComfyOptions(['reference_1.jpg', 'reference_2.jpg']);
    const wf = buildWorkflow(o);
    const types = Object.values(wf).map((n) => n.class_type);
    expect(types.filter((t) => t === 'ControlNetApplyAdvanced')).toHaveLength(2);
    expect(types).toContain('IPAdapterAdvanced');
    expect(types).toContain('ImageBatch');
    expect(types).toContain('VAEEncode');
    const ks = Object.values(wf).find((n) => n.class_type === 'KSampler')!;
    expect(ks.inputs.denoise).toBeLessThanOrEqual(0.6);
    // every link points at a node that exists
    for (const n of Object.values(wf))
      for (const v of Object.values(n.inputs)) if (Array.isArray(v) && typeof v[0] === 'string') expect(wf[v[0]]).toBeDefined();
    expect(safeOptions({ ...o, denoise: 0.95 }).denoise).toBe(0.6);
    expect(constraints(o)).toMatchObject({ overwriteScene: false, allowMoveFurniture: false, allowRemoveFurniture: false, allowReplaceFurniture: false, allowLayoutChange: false });
  });

  it('runs without reference photos', () => {
    const wf = buildWorkflow(defaultComfyOptions([]));
    expect(Object.values(wf).some((n) => n.class_type.startsWith('IPAdapter'))).toBe(false);
  });
});

describe('targets and labels', () => {
  const f = (id: string, type: string, name = 'X'): FurnitureItem => ({ id, catalogId: id, name, type, dims: { width: 1, depth: 1, height: 1 }, position: { x: 0, y: 0 }, rotation: 0, elevation: 0, source: 'custom' });
  const items = [f('a', '3-seat sofa', 'KIVIK'), f('b', 'Armchair', 'POÄNG'), f('c', 'Base cabinet with drawers', 'METOD'), f('d', 'Dining chair', 'ADDE'), f('e', 'Dining table', 'EKEDALEN')];

  it('suggests furniture by type', () => {
    expect(suggestTargets('sofa', items).map((t) => (t.kind === 'furniture' ? t.id : t.kind))).toEqual(['a', 'b']);
    expect(suggestTargets('chair', items).map((t) => (t.kind === 'furniture' ? t.id : ''))).toEqual(['d']);
    expect(suggestTargets('countertop', items)).toEqual([]);
    expect(suggestTargets('cabinet', items)[0]).toEqual({ kind: 'furniture', id: 'c', slots: 'main' });
    expect(suggestTargets('floor', items)).toEqual([{ kind: 'floor' }]);
  });

  it('takes the region type from the chosen target', () => {
    const bar = { ...f('g', 'Bar counter / half wall', '吧台'), source: 'appliance' as const, catalogId: 'barcounter' };
    const all = [...items, bar, f('h', 'Wardrobe', 'PAX'), f('i', 'Lamp'), { ...f('j', 'Coffee table', 'ÄSPERÖD'), variant: 'black-brown/glass' }, f('k', 'Glass-door cabinet', 'HAVSTA'), f('m', 'Glass display shelf')];
    const of = (id: string) => labelOfTarget({ kind: 'furniture', id, slots: 'main' }, all);
    expect(of('g')).toBe('countertop');
    expect(of('a')).toBe('sofa');
    expect(of('b')).toBe('sofa');
    expect(of('c')).toBe('cabinet');
    expect(of('d')).toBe('chair');
    expect(of('e')).toBe('table');
    expect(of('h')).toBe('cabinet');
    expect(of('i')).toBe('furniture');
    expect(of('j')).toBe('table');
    expect(of('k')).toBe('cabinet');
    expect(of('m')).toBe('glass');
    expect(labelOfTarget({ kind: 'floor' }, all)).toBe('floor');
    expect(labelOfTarget({ kind: 'walls' }, all)).toBe('wall');
  });

  it('names unnamed COCO classes and skips TV benches and glass-trimmed items', () => {
    expect(className('LABEL_199')).toBe('wall-other-merged');
    expect(regionOfLabel(className('LABEL_199'))).toBe('wall');
    expect(regionOfLabel(className('LABEL_188'))).toBe('cabinet');
    expect(className('LABEL_5')).toBe('LABEL_5');
    const more = [...items, f('t', 'TV bench', 'BESTÅ'), f('s', 'Storage bench', 'HEMNES'), f('b2', 'Bench', 'TÄRNÖ'), { ...f('l', 'Floor lamp', 'SIMRISHAMN'), variant: 'chrome-plated/opal white glass' }, f('v', 'Glass-door cabinet', 'HAVSTA')];
    const ids = (l: 'chair' | 'glass') => suggestTargets(l, more).map((t) => (t.kind === 'furniture' ? t.id : ''));
    expect(ids('chair')).toEqual(['d', 'b2']);
    expect(ids('glass')).toEqual(['v']);
  });

  it('binds recognised shelves to bookcases, other furniture to nothing', () => {
    const more = [...items, f('k1', 'Bookcase', 'BILLY'), f('k2', 'Shelving unit', 'KALLAX'), f('k3', 'Wall shelf', 'LACK'), f('tv', 'TV bench', 'BESTÅ')];
    const ids = (cls?: string) => suggestTargets('furniture', more, cls).map((t) => (t.kind === 'furniture' ? t.id : ''));
    expect(ids('shelf')).toEqual(['k1', 'k2', 'k3']);
    expect(ids('tv')).toEqual([]);
    expect(ids()).toEqual([]);
  });

  it('maps model classes to regions', () => {
    expect(regionOfLabel('couch')).toBe('sofa');
    expect(regionOfLabel('floor-wood')).toBe('floor');
    expect(regionOfLabel('wall-other-merged')).toBe('wall');
    expect(regionOfLabel('countertop')).toBe('countertop');
    expect(regionOfLabel('counter')).toBe('countertop');
    expect(regionOfLabel('cabinet-merged')).toBe('cabinet');
    expect(regionOfLabel('windowpane')).toBe('glass');
    expect(regionOfLabel('ceiling-merged')).toBeNull();
    expect(regionOfLabel('person')).toBeNull();
    expect(regionOfLabel('bookcase')).toBe('furniture');
    expect(regionOfLabel('window-blind')).toBeNull();
  });

  it('restores saved state with defaults', () => {
    const s = restoreReference({ strength: 0.3, channels: { sheen: false }, addedFurnitureIds: ['f1', 42] });
    expect(s.strength).toBe(0.3);
    expect(s.channels.sheen).toBe(false);
    expect(s.channels.color).toBe(true);
    expect(s.addedFurnitureIds).toEqual(['f1']);
    expect(restoreReference(null)).toEqual(emptyReference());
  });

  it('upscales and smooths segmentation masks cleanly', () => {
    // 10x10 square with a 1-px pinhole and a 1-px stray speckle at 20x20
    const src = new Uint8Array(20 * 20);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) src[y * 20 + x] = 255;
    src[10 * 20 + 10] = 0; // pinhole inside square
    src[1 * 20 + 1] = 255; // stray speckle outside
    const { mask, area } = upscaleMask(src, 20, 20, 20, 20);
    expect(mask[10 * 20 + 10]).toBe(1);
    expect(mask[1 * 20 + 1]).toBe(0);
    expect(area).toBe(12 * 12);

    // bilinear upscale from 10x10 half-filled to 40x40 keeps ~50% coverage
    const half = new Uint8Array(10 * 10);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 5; x++) half[y * 10 + x] = 1;
    const up = upscaleMask(half, 10, 10, 40, 40);
    expect(up.area).toBe(800);
  });

  it('sorts bindable interior regions ahead of unmapped background classes', () => {
    const list = sortSegments([
      { label: 'ceiling-merged', region: null, area: 2400 },
      { label: 'couch', region: 'sofa' as const, area: 1100 },
      { label: 'floor-wood', region: 'floor' as const, area: 1600 },
      { label: 'sky-other-merged', region: null, area: 300 },
    ]);
    expect(list.map((x) => x.label)).toEqual(['floor-wood', 'couch', 'ceiling-merged', 'sky-other-merged']);
    const err = new Error('Cancelled');
    err.name = 'AbortError';
    expect(isAbortError(err)).toBe(true);
    expect(isAbortError(new Error('other'))).toBe(false);
  });
});
