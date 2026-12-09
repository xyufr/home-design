import { describe, expect, it } from 'vitest';
import type { FurnitureItem } from '../../types/scene';
import { APPLIANCES, applianceDef, furnitureFromAppliance } from '../../lib/appliances';
import { addKindOf, colourDistance, furnitureMatches, sceneHas } from './catalogMatch';
import { markBarStools } from './segment';
import { suggestTargets } from './targets';

const furn = (type: string, name = 'X'): FurnitureItem =>
  ({ id: type, catalogId: '1', name, type, dims: { width: 1, depth: 1, height: 1 }, position: { x: 0, y: 0 }, rotation: 0, elevation: 0, source: 'custom' }) as FurnitureItem;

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

  it('knows the house range pieces it suggests', () => {
    const placed = (id: string) => ({ ...furnitureFromAppliance(applianceDef(id)!, { x: 0, y: 0 }), id }) as FurnitureItem;
    expect(sceneHas('sofa', 'couch', [placed('corner-sofa')])).toBe(true);
    expect(sceneHas('bed', 'bed', [placed('bedside')])).toBe(false);
    expect(sceneHas('bed', 'bed', [placed('bed-double')])).toBe(true);
    expect(sceneHas('chair', 'bar stool', [placed('bar-stool')])).toBe(true);
    expect(sceneHas('chair', 'chair', [placed('bar-stool')])).toBe(false);
  });

  it('ranks pieces of the kind by the photo colour, the usual choice first on a tie', () => {
    const sofa = addKindOf('couch', 'sofa')!;
    expect(furnitureMatches(sofa, null).map((d) => d.id)).toEqual(['sofa-3', 'sofa-2', 'corner-sofa', 'armchair']);
    // a slate-blue sofa in the photo: the slate-blue piece first
    expect(furnitureMatches(sofa, [110, 122, 131], 1)[0].id).toBe('sofa-2');
    // a grey-green one: the grey-green corner sofa and the sage armchair tie, the usual order decides
    expect(furnitureMatches(sofa, [127, 147, 132], 2).map((d) => d.id)).toEqual(['corner-sofa', 'armchair']);
    expect(colourDistance([0, 0, 0], [0, 0, 0])).toBe(0);
  });

  it('only suggests pieces that exist', () => {
    for (const label of ['sofa', 'bed', 'table', 'chair', 'rug', 'cabinet'] as const) {
      const kind = addKindOf(label, label)!;
      for (const id of kind.ids) expect(APPLIANCES.some((a) => a.id === id), id).toBe(true);
    }
    expect(addKindOf('shelf', 'furniture')!.ids.every((id) => applianceDef(id))).toBe(true);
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
