import { describe, expect, it } from 'vitest';
import { APPLIANCES, applianceDef, cabinetDoors, FURNITURE_GROUPS, furnitureFromAppliance, isFurnitureGroup, migrateLegacyFurniture, shelfCount } from './appliances';
import type { FurnitureItem } from '../types/scene';
import { APPLIANCE_TYPES } from './applianceTypes';

describe('appliances', () => {
  it('describe every piece in Chinese and French', () => {
    for (const a of APPLIANCES) {
      const tr = APPLIANCE_TYPES[a.id];
      expect(tr, a.id).toBeDefined();
      expect(tr[0].trim(), a.id).not.toBe('');
      expect(tr[1].trim(), a.id).not.toBe('');
    }
  });
  it('have unique ids and real sizes', () => {
    expect(new Set(APPLIANCES.map((a) => a.id)).size).toBe(APPLIANCES.length);
    for (const a of APPLIANCES) for (const v of Object.values(a.dims)) expect(v, a.id).toBeGreaterThan(0.01); // rugs are about 1 cm thick
  });

  it('round-trips a placed item back to its definition', () => {
    const fridge = APPLIANCES.find((a) => a.id === 'fridge')!;
    const f = furnitureFromAppliance(fridge, { x: 1, y: 2 });
    expect(f).toMatchObject({ source: 'appliance', position: { x: 1, y: 2 }, elevation: 0, dims: { width: 0.6, height: 1.86 } });
    expect(applianceDef(f.catalogId)).toBe(fridge);
    expect(applianceDef('appliance:nope')).toBeNull();
  });

  it('gives cabinets a door count, clamped to 1–4', () => {
    const wall = applianceDef('wall-cabinet-glass');
    expect(furnitureFromAppliance(wall!, { x: 0, y: 0 }).doors).toBe(2);
    expect(cabinetDoors(wall, undefined)).toBe(2);
    expect(cabinetDoors(wall, 3)).toBe(3);
    expect(cabinetDoors(wall, 9)).toBe(4);
    expect(cabinetDoors(wall, 0)).toBe(1);
    expect(cabinetDoors(applianceDef('fridge'), 2)).toBeNull();
  });

  it('gives shelving a shelf count, clamped to 1–8', () => {
    const sh = applianceDef('wall-shelves');
    expect(furnitureFromAppliance(sh!, { x: 0, y: 0 }).shelves).toBe(4);
    expect(shelfCount(sh, 6)).toBe(6);
    expect(shelfCount(sh, 20)).toBe(8);
    expect(shelfCount(applianceDef('base-cabinet'), 3)).toBeNull();
  });

  it('puts cabinets, the bar counter, bathroom fixtures, plants, wall decor and the kitchen in 家具, appliances in 家电', () => {
    expect(applianceDef('hall-tree')?.group).toBe('fStorage');
    expect(applianceDef('sliding-wardrobe')?.group).toBe('fStorage');
    expect(applianceDef('bar-counter')?.group).toBe('fTable');
    for (const id of ['bathtub', 'vanity', 'shower', 'toilet']) expect(applianceDef(id)?.group, id).toBe('fBath');
    expect(isFurnitureGroup(applianceDef('hall-tree'))).toBe(true);
    for (const id of ['fridge', 'cooktop', 'kitchen-sink', 'kitchen-faucet']) expect(isFurnitureGroup(applianceDef(id)), id).toBe(true);
    expect(isFurnitureGroup(applianceDef('washer'))).toBe(false);
  });

  it('offers a potted ficus bonsai standing on the floor in 家具 > 绿植', () => {
    const b = applianceDef('bonsai');
    expect(b).toMatchObject({ kind: 'bonsai', group: 'plants', elevation: 0 });
    expect(isFurnitureGroup(b)).toBe(true);
  });

  it('offers several potted plants, all standing on the floor in 家具 > 绿植', () => {
    for (const id of ['monstera', 'snake-plant', 'fiddle-fig', 'areca-palm']) {
      const p = applianceDef(id);
      expect(p, id).toMatchObject({ group: 'plants', elevation: 0 });
      expect(isFurnitureGroup(p)).toBe(true);
      expect(p!.name).toMatch(/^绿植/);
    }
  });

  it('hangs the picture frame on the wall in 墙上装饰', () => {
    const p = applianceDef('picture-frame');
    expect(p).toMatchObject({ kind: 'pictureFrame', group: 'wallDecor' });
    expect(isFurnitureGroup(p)).toBe(true);
    expect(p!.elevation).toBeGreaterThan(0.8);
    expect(p!.dims.depth).toBeLessThan(0.05);
  });

  it('offers a thin wall mirror the photoreal renderer reads as a mirror', () => {
    const m = applianceDef('wall-mirror');
    expect(m).toMatchObject({ kind: 'wallMirror', group: 'wallDecor' });
    expect(m!.type).toMatch(/mirror/i);
    expect(m!.dims.depth).toBeLessThan(0.03);
  });

  it('offers a round wall clock in 墙上装饰', () => {
    const c = applianceDef('wall-clock');
    expect(c).toMatchObject({ kind: 'wallClock', group: 'wallDecor' });
    expect(c!.dims.width).toBe(c!.dims.height);
    expect(isFurnitureGroup(c)).toBe(true);
  });

  it('offers a hanging wall planter in 植物, still hung on the wall', () => {
    const p = applianceDef('wall-plant');
    expect(p).toMatchObject({ kind: 'wallPlant', group: 'plants' });
    expect(isFurnitureGroup(p)).toBe(true);
    expect(p!.elevation).toBeGreaterThan(0.5);
  });

  it('offers a wall lamp in 墙上装饰', () => {
    const l = applianceDef('wall-lamp');
    expect(l).toMatchObject({ kind: 'wallLamp', group: 'wallDecor' });
    expect(l!.elevation).toBeGreaterThan(1);
  });

  it('offers more wall decor in 墙上装饰, each with an English name', () => {
    for (const id of ['gallery-frames', 'decor-shelf', 'macrame', 'wall-baskets']) {
      const a = applianceDef(id);
      expect(a?.group).toBe('wallDecor');
      expect(a!.nameEn.length).toBeGreaterThan(3);
      expect(a!.elevation).toBeGreaterThan(1);
    }
  });

  it('has a furniture range in every 家具 sub-tab, kept out of 家电', () => {
    for (const g of FURNITURE_GROUPS) expect(APPLIANCES.some((a) => a.group === g.id), g.id).toBe(true);
    const sofa = applianceDef('sofa-3')!;
    expect(isFurnitureGroup(sofa)).toBe(true);
    expect(isFurnitureGroup(applianceDef('washer'))).toBe(false);
  });

  it('no longer offers the king bed, the high bed or the 6-seat table, but still draws ones already placed', () => {
    expect(APPLIANCES.some((a) => ['bed-king', 'bed-high-oak', 'dining-table'].includes(a.id))).toBe(false);
    expect(applianceDef('appliance:dining-table')?.kind).toBe('diningTable');
    expect(applianceDef('appliance:bed-king')?.kind).toBe('bed');
    expect(applianceDef('appliance:bed-high-oak')?.kind).toBe('bedHigh');
  });

  it('no longer offers the 65" TV, but still draws one already placed', () => {
    expect(APPLIANCES.some((a) => a.id === 'tv-65')).toBe(false);
    expect(applianceDef('appliance:tv-65')?.kind).toBe('tv');
  });

  it('turns a piece from the former IKEA catalogue in an old save into the closest house piece', () => {
    const old = {
      id: 'f1', catalogId: '09305704', name: 'SÖDERHAMN', type: '3-seat sofa', variant: 'beige', label: 'Our sofa',
      dims: { width: 1.98, depth: 0.99, height: 0.83 }, position: { x: 1, y: 2 }, rotation: 0.5, elevation: 0,
      source: 'ikea', modelUrl: 'https://huggingface.co/x/model.glb', productUrl: 'https://example.com', imageUrl: 'https://huggingface.co/x.jpg',
    } as unknown as FurnitureItem;
    const f = migrateLegacyFurniture(old);
    expect(f).toMatchObject({ id: 'f1', source: 'appliance', catalogId: 'appliance:sofa-3', label: 'Our sofa', rotation: 0.5, position: { x: 1, y: 2 }, dims: old.dims });
    expect(f.modelUrl).toBeUndefined();
    expect(f.productUrl).toBeUndefined();
    expect(f.imageUrl).toBeUndefined();
    expect(migrateLegacyFurniture({ ...old, type: 'Bed frame with storage' }).catalogId).toBe('appliance:bed-double');
    expect(migrateLegacyFurniture({ ...old, type: 'Bedside table' }).catalogId).toBe('appliance:bedside');
    expect(migrateLegacyFurniture({ ...old, type: 'Gadget' })).toMatchObject({ source: 'placeholder', catalogId: '09305704' });
    const mine = { ...old, source: 'custom' } as FurnitureItem;
    expect(migrateLegacyFurniture(mine)).toBe(mine);
  });
});
