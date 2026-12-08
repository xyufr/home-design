import { describe, expect, it } from 'vitest';
import { APPLIANCES, applianceDef, cabinetDoors, furnitureFromAppliance, isOtherGroup, shelfCount } from './appliances';

describe('appliances', () => {
  it('have unique ids and real sizes', () => {
    expect(new Set(APPLIANCES.map((a) => a.id)).size).toBe(APPLIANCES.length);
    for (const a of APPLIANCES) for (const v of Object.values(a.dims)) expect(v).toBeGreaterThan(0.02);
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

  it('puts furniture and wall decor in the 其他 tab, appliances in 家电', () => {
    expect(isOtherGroup(applianceDef('hall-tree'))).toBe(true);
    expect(isOtherGroup(applianceDef('bar-counter'))).toBe(true);
    expect(isOtherGroup(applianceDef('fridge'))).toBe(false);
  });

  it('offers a potted ficus bonsai standing on the floor in 其他 > 植物', () => {
    const b = applianceDef('bonsai');
    expect(b).toMatchObject({ kind: 'bonsai', group: 'plants', elevation: 0 });
    expect(isOtherGroup(b)).toBe(true);
  });

  it('offers several potted plants, all standing on the floor in 其他 > 植物', () => {
    for (const id of ['monstera', 'snake-plant', 'fiddle-fig', 'areca-palm']) {
      const p = applianceDef(id);
      expect(p, id).toMatchObject({ group: 'plants', elevation: 0 });
      expect(isOtherGroup(p)).toBe(true);
      expect(p!.name).toMatch(/^绿植/);
    }
  });

  it('hangs the picture frame on the wall in 墙上装饰', () => {
    const p = applianceDef('picture-frame');
    expect(p).toMatchObject({ kind: 'pictureFrame', group: 'wallDecor' });
    expect(isOtherGroup(p)).toBe(true);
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
    expect(isOtherGroup(c)).toBe(true);
  });

  it('offers a hanging wall planter in 植物, still hung on the wall', () => {
    const p = applianceDef('wall-plant');
    expect(p).toMatchObject({ kind: 'wallPlant', group: 'plants' });
    expect(isOtherGroup(p)).toBe(true);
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
});
