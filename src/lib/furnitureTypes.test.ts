import { describe, expect, it } from 'vitest';
import { zhFurnitureType } from './furnitureTypes';

describe('furniture types in Chinese', () => {
  it('names common catalogue types, the specific phrase first', () => {
    expect(zhFurnitureType('2-seat sofa')).toBe('双人沙发');
    expect(zhFurnitureType('Coffee table')).toBe('茶几');
    expect(zhFurnitureType('TV bench')).toBe('电视柜');
    expect(zhFurnitureType('Wall cabinet')).toBe('吊柜');
    expect(zhFurnitureType('Kitchen trolley')).toBe('推车');
    expect(zhFurnitureType('Armchair')).toBe('扶手椅');
    expect(zhFurnitureType('Gadget')).toBeNull();
  });
});
