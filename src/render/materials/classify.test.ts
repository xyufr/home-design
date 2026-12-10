import { describe, expect, it } from 'vitest';
import { applies, choiceOf, classifyItem, classifySlot, type ItemInfo, type SlotInfo } from './classify';

const slot = (o: Partial<SlotInfo> = {}): SlotInfo => ({
  materialName: 'material_0',
  opacity: 1,
  transparent: false,
  transmission: 0,
  metalness: 0,
  roughness: 0.6,
  color: [0.3, 0.3, 0.3],
  areaShare: 1,
  slots: 1,
  ...o,
});
const item = (name: string, type: string, variant: string): ItemInfo => ({ name, type, variant, source: 'custom' });
const house = (type: string, kind: string): ItemInfo => ({ name: 'x', type, source: 'appliance', kind });

describe('material classification', () => {
  it('reads the cover fabric from a sofa variant', () => {
    const c = classifyItem(item('Sofa', '2-seat sofa', 'woven fabric, medium grey'));
    expect(c.choice).toMatch(/^fabric_/);
    expect(c.confidence).toBe('high');
  });

  it('keeps a fabric product fabric even where the slot is marked metal', () => {
    const chair = item('Armchair', 'armchair', 'dark green velvet');
    expect(classifySlot(chair, slot({ metalness: 0.8 })).choice).toMatch(/^fabric_/);
  });

  it('recognises stainless steel and veneer', () => {
    expect(classifyItem(item('Trolley', 'kitchen trolley', 'stainless steel')).choice).toBe('steel_stainless');
    expect(classifyItem(item('Table', 'table', 'ash veneer')).choice).toMatch(/^veneer_/);
  });

  it('leaves opal glass and the non-metal parts of a chrome lamp as they are', () => {
    const lamp = item('Lamp', 'ceiling lamp', 'chrome-plated/opal white glass');
    const shade = slot({ materialName: 'material_1', color: [0.9, 0.9, 0.9], areaShare: 0.49, slots: 2 });
    expect(classifySlot(lamp, shade).choice).toBe('original');
    const cushion = slot({ materialName: 'material_1', color: [0.2, 0.25, 0.4], areaShare: 0.3, slots: 2 });
    expect(classifySlot(item('Chair', 'chair', 'stainless steel'), cushion).choice).toBe('original');
  });

  it('turns see-through slots into glass only when the product mentions glass', () => {
    const pane = slot({ transparent: true, opacity: 0.3, areaShare: 0.2, slots: 2 });
    expect(classifySlot(item('Table', 'coffee table', 'black/glass black'), pane).choice).toBe('glass_clear');
    expect(classifySlot(item('Shade', 'lamp shade', 'white'), pane).choice).toBe('original');
  });

  it('acts on medium and high confidence only; a manual choice always wins', () => {
    expect(applies({ choice: 'wood_oak', confidence: 'low', reason: '' })).toBe(false);
    expect(choiceOf({ choice: 'wood_oak', confidence: 'low', reason: '' }, undefined)).toBe('original');
    expect(choiceOf({ choice: 'wood_oak', confidence: 'high', reason: '' }, 'original')).toBe('original');
  });

  it('applies enhanced painted PBR materials to white furniture and secondary slots', () => {
    const stool = classifyItem(item('Stool', 'bar stool', 'white'));
    expect(stool.choice).toBe('painted_matte');
    expect(applies(stool)).toBe(true);

    const bed = classifyItem(item('Bed', 'bed frame', 'white'));
    expect(bed.choice).toBe('painted_matte');
    expect(applies(bed)).toBe(true);

    const cabinet = item('Bookcase', 'bookcase', 'white');
    const secondary = classifySlot(cabinet, slot({ color: [0.92, 0.92, 0.9], areaShare: 0.25, slots: 3 }));
    expect(secondary.choice).toBe('painted_matte');
    expect(applies(secondary)).toBe(true);

    const gloss = classifyItem(item('Cabinet', 'wall cabinet', 'high-gloss white'));
    expect(gloss.choice).toBe('painted_gloss');
    expect(applies(gloss)).toBe(true);
  });

  it('reads the finish of the house furniture range from its type', () => {
    expect(classifyItem(house('3-seat sofa, linen fabric, oak legs', 'sofa')).choice).toMatch(/^fabric_/);
    expect(classifyItem(house('Dining table, solid oak', 'diningTable')).choice).toBe('wood_oak');
    expect(classifyItem(house('Sideboard with doors, walnut', 'sideboard')).choice).toBe('wood_walnut');
    expect(classifyItem(house('Wardrobe, white, 2 doors', 'wardrobe')).choice).toBe('painted_matte');
    expect(classifyItem(house('Fridge-freezer', 'fridge')).reason).toBe('why.appliance');
  });

  it('keeps wall paintings original and classifies wall mirrors as smooth mirror chrome', () => {
    const painting: ItemInfo = { name: '画框 (油画布)', type: 'Wall art, stretched canvas print, garden painting', source: 'appliance', kind: 'pictureFrame' };
    // Even if the painting's mean pixel colour is warm olive/ochre (brown heuristic), it must never be baked as oak wood
    expect(classifySlot(painting, slot({ color: [0.35, 0.25, 0.12], roughness: 0.8 })).choice).toBe('original');

    const wallMirror: ItemInfo = { name: '墙面镜 (无框拼接)', type: 'Frameless wall mirror, 2 stacked tiles', source: 'appliance', kind: 'wallMirror' };
    expect(classifySlot(wallMirror, slot({ metalness: 0.3, roughness: 0.06, color: [0.8, 0.85, 0.88] })).choice).toBe('metal_chrome');
    expect(classifySlot(wallMirror, slot({ metalness: 0, roughness: 0.7, color: [0.2, 0.2, 0.2] })).choice).toBe('original');

    const customArt = item('Poster', 'Wall art, framed print', 'black');
    expect(classifyItem(customArt).choice).toBe('original');
  });
});
