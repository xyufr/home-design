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
const ikea = (name: string, type: string, variant: string): ItemInfo => ({ name, type, variant, source: 'ikea' });

describe('material classification', () => {
  it('reads the cover fabric from an IKEA sofa variant', () => {
    const c = classifyItem(ikea('VIMLE', '2-seat sofa', 'Gunnared medium grey'));
    expect(c.choice).toMatch(/^fabric_/);
    expect(c.confidence).toBe('high');
  });

  it('keeps a fabric product fabric even where the slot is marked metal', () => {
    const item = ikea('EKTORP', 'armchair', 'Tallmyra dark green');
    expect(classifySlot(item, slot({ metalness: 0.8 })).choice).toMatch(/^fabric_/);
  });

  it('recognises stainless steel and veneer', () => {
    expect(classifyItem(ikea('FLYTTA', 'kitchen trolley', 'stainless steel')).choice).toBe('steel_stainless');
    expect(classifyItem(ikea('LISABO', 'table', 'ash veneer')).choice).toMatch(/^veneer_/);
  });

  it('leaves opal glass and the non-metal parts of a chrome lamp as they are', () => {
    const lamp = ikea('SIMRISHAMN', 'ceiling lamp', 'chrome-plated/opal white glass');
    const shade = slot({ materialName: 'material_1', color: [0.9, 0.9, 0.9], areaShare: 0.49, slots: 2 });
    expect(classifySlot(lamp, shade).choice).toBe('original');
    const cushion = slot({ materialName: 'material_1', color: [0.2, 0.25, 0.4], areaShare: 0.3, slots: 2 });
    expect(classifySlot(ikea('VARMFRONT', 'chair', 'stainless steel'), cushion).choice).toBe('original');
  });

  it('turns see-through slots into glass only when the product mentions glass', () => {
    const pane = slot({ transparent: true, opacity: 0.3, areaShare: 0.2, slots: 2 });
    expect(classifySlot(ikea('ÄSPERÖD', 'coffee table', 'black/glass black'), pane).choice).toBe('glass_clear');
    expect(classifySlot(ikea('NYMÖ', 'lamp shade', 'white'), pane).choice).toBe('original');
  });

  it('acts on medium and high confidence only; a manual choice always wins', () => {
    expect(applies({ choice: 'wood_oak', confidence: 'low', reason: '' })).toBe(false);
    expect(choiceOf({ choice: 'wood_oak', confidence: 'low', reason: '' }, undefined)).toBe('original');
    expect(choiceOf({ choice: 'wood_oak', confidence: 'high', reason: '' }, 'original')).toBe('original');
  });

  it('applies enhanced painted PBR materials to white IKEA furniture and secondary slots', () => {
    const stool = classifyItem(ikea('INGOLF', 'bar stool', 'white'));
    expect(stool.choice).toBe('painted_matte');
    expect(applies(stool)).toBe(true);

    const bed = classifyItem(ikea('HEMNES', 'bed frame', 'white'));
    expect(bed.choice).toBe('painted_matte');
    expect(applies(bed)).toBe(true);

    const cabinet = ikea('BILLY', 'bookcase', 'white');
    const secondary = classifySlot(cabinet, slot({ color: [0.92, 0.92, 0.9], areaShare: 0.25, slots: 3 }));
    expect(secondary.choice).toBe('painted_matte');
    expect(applies(secondary)).toBe(true);

    const gloss = classifyItem(ikea('METOD', 'wall cabinet', 'high-gloss white'));
    expect(gloss.choice).toBe('painted_gloss');
    expect(applies(gloss)).toBe(true);
  });
});
