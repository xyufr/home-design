import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../../lib/catalog';
import type { FurnitureItem } from '../../types/scene';
import { addKindOf, catalogMatches, colourWords, sceneHas } from './catalogMatch';
import { markBarStools } from './segment';
import { suggestTargets } from './targets';

const item = (id: string, name: string, type: string, variant: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({
  id, name, type, variant, categoryPath: ['fu001'], imagePath: '/t.jpg', bytes: 1, hash: '', rawDimensions: {},
  dims: { width: 2, depth: 0.9, height: 0.8 }, dimsEstimated: false, colors: [], productUrl: '', inferred: false, haystack: '', ...extra,
});
const furn = (type: string, name = 'X'): FurnitureItem =>
  ({ id: type, catalogId: '1', name, type, dims: { width: 1, depth: 1, height: 1 }, position: { x: 0, y: 0 }, rotation: 0, elevation: 0, source: 'ikea' }) as FurnitureItem;

describe('missing furniture', () => {
  it('maps recognised classes to kinds to add', () => {
    expect(addKindOf('couch', 'sofa')?.key).toBe('sofa');
    expect(addKindOf('potted plant', null)).toBeNull();
    expect(addKindOf('shelf', 'furniture')?.key).toBe('shelf');
    expect(addKindOf('tv', 'furniture')).toBeNull();
    expect(addKindOf('wall-other-merged', 'wall')).toBeNull();
    expect(addKindOf('window', 'glass')).toBeNull();
  });

  it('knows what the scene already has', () => {
    expect(sceneHas('sofa', 'couch', [furn('3-seat sofa')])).toBe(true);
    expect(sceneHas('sofa', 'couch', [furn('Bed frame')])).toBe(false);
  });

  it('names colours the way the catalogue does', () => {
    expect(colourWords([215, 110, 80])).toContain('orange');
    expect(colourWords([245, 245, 242])).toContain('white');
    expect(colourWords([90, 90, 92])).toContain('grey');
    expect(colourWords([70, 120, 70])).toContain('green');
  });

  it('ranks products of the kind by the photo colour, one per name', () => {
    const items = [
      item('1', 'KIVIK', '3-seat sofa', 'Tibbleby beige/grey'),
      item('2', 'KIVIK', '2-seat sofa', 'Tibbleby beige/grey'),
      item('3', 'LINANÄS', '3-seat sofa', 'Vissle rust'),
      item('4', 'KIVIK', 'Cover for 3-seat sofa', 'orange'),
      item('5', 'LACK', 'Coffee table', 'orange'),
    ];
    const out = catalogMatches(items, addKindOf('couch', 'sofa')!, [205, 100, 70], null);
    expect(out.map((x) => x.id)).toEqual(['3', '1']);
  });
});

describe('missing furniture ranking', () => {
  it('puts the photo colour before a local 3D model, and leaves outdoor products out', () => {
    const items = [
      item('1', 'VÄGSKYLT', 'Rug, flatwoven', 'pink/orange'),
      item('2', 'VOLLERSLEV', 'Rug, high pile', 'beige'),
      item('3', 'MORUM', 'Rug flatwoven, in/outdoor', 'beige', { categoryPath: ['od001'] }),
    ];
    const out = catalogMatches(items, addKindOf('rug-merged', 'rug')!, [225, 215, 195], new Set(['1']));
    expect(out.map((x) => x.id)).toEqual(['2', '1']);
  });
});

describe('missing furniture colours', () => {
  it('reads washed-out warm colours as beige, not orange', () => {
    expect(colourWords([185, 168, 140])).toContain('beige');
    expect(colourWords([185, 168, 140])).not.toContain('orange');
  });
});

describe('bar stools', () => {
  const rect = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) => {
    const m = new Uint8Array(w * h);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m[y * w + x] = 1;
    return m;
  };
  it('reads a chair at a counter as a bar stool, and leaves other chairs alone', () => {
    const W = 100;
    const segs = markBarStools([
      { label: 'counter', region: 'countertop' as const, mask: rect(W, 100, 30, 40, 90, 70) },
      { label: 'chair', region: 'chair' as const, mask: rect(W, 100, 40, 42, 55, 95) },
      { label: 'chair', region: 'chair' as const, mask: rect(W, 100, 2, 60, 20, 95) },
    ], W);
    expect(segs.map((s) => s.label)).toEqual(['counter', 'bar stool', 'chair']);
  });
  it('binds bar stools and chairs to their own scene items', () => {
    const stool = furn('Bar stool with backrest');
    const desk = furn('Swivel chair');
    expect(suggestTargets('chair', [stool, desk], 'bar stool').map((t) => (t.kind === 'furniture' ? t.id : ''))).toEqual([stool.id]);
    expect(suggestTargets('chair', [stool, desk], 'chair').map((t) => (t.kind === 'furniture' ? t.id : ''))).toEqual([desk.id]);
    expect(sceneHas('chair', 'bar stool', [desk])).toBe(false);
    expect(addKindOf('bar stool', 'chair')?.key).toBe('barStool');
  });
});

describe('what counts as a seat', () => {
  it('does not take a hall tree, footstool or step stool for a chair', () => {
    const hall = { ...furn('Hall tree: shoe bench, coat hooks, mirror', '鞋凳衣帽架 (带镜)'), id: 'hall' };
    const foot = { ...furn('Footstool', 'X'), id: 'foot' };
    const chair = { ...furn('Chair', 'X'), id: 'chair' };
    expect(suggestTargets('chair', [hall, foot, chair], 'chair').map((t) => (t.kind === 'furniture' ? t.id : ''))).toEqual(['chair']);
    expect(sceneHas('chair', 'bar stool', [hall])).toBe(false);
    expect(sceneHas('chair', 'chair', [hall])).toBe(false);
  });
});
