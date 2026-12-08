import { describe, expect, it } from 'vitest';
import { isDesignItem, formatArticle, ikeaFranceUrl, normaliseDimensions, parseRows, searchCatalog, emptyQuery, type Manifest } from './catalog';

const manifest: Manifest = {
  version: 1, total: 1, snapshot: '', chunks: [],
  columns: ['id', 'name', 'type', 'path', 'variant', 'image', 'url', 'bytes', 'hash', 'dimensions', 'colors', 'productUrl', 'inferred'],
  categories: [{ path: ['st001'], name: 'Storage & organization', count: 1 }],
};
const row = ['00069768', 'OMAR', 'Shelf unit', ['st001'], 'galvanized', '/thumbnails/a3/x.jpg', '', 1, 'h', { height: 0.94, depth: 0.355, width: 0.46 }, [], 'https://www.ikea.com/us/en/p/omar-shelf-unit-galvanized-00069768/', false];

describe('catalog', () => {
  it('parses rows and dimensions', () => {
    const [it0] = parseRows(manifest, [row]);
    expect(it0.dims).toEqual({ width: 0.46, depth: 0.355, height: 0.94 });
    expect(it0.dimsEstimated).toBe(false);
    expect(searchCatalog([it0], { ...emptyQuery, text: 'storage omar' }).total).toBe(1);
    expect(searchCatalog([it0], { ...emptyQuery, maxWidth: 40 }).total).toBe(0);
    expect(searchCatalog([it0], { ...emptyQuery, typePattern: '^shelf' }).total).toBe(1);
    expect(searchCatalog([it0], { ...emptyQuery, typePattern: 'wardrobe' }).total).toBe(0);
  });
  it('keeps room-design items only by default', () => {
    const mk = (type: string, dims: Record<string, number>, cat = 'st001') =>
      parseRows({ ...manifest, categories: [] }, [['1', 'X', type, [cat], '', null, '', 1, 'h', dims, [], '', false]])[0];
    const big = { width: 1.2, depth: 0.6, height: 0.8 };
    expect(isDesignItem(mk('Glass-door cabinet', big))).toBe(true);
    expect(isDesignItem(mk('Cupboard', big))).toBe(true);
    expect(isDesignItem(mk('Cover for 3-seat sofa', big))).toBe(false);
    expect(isDesignItem(mk('Handle', { width: 0.12, depth: 0.03, height: 0.03 }))).toBe(false);
    expect(isDesignItem(mk('Cable tidy', { width: 5, depth: 0.05, height: 0.05 }))).toBe(false);
    expect(isDesignItem(mk('Wireless charger', { width: 0.09, depth: 0.09, height: 0.01 }))).toBe(false);
    expect(isDesignItem(mk('Serving bowl', big, 'kt001'))).toBe(false);
    expect(isDesignItem(mk('Table with air purifier', big, 'hs001'))).toBe(true);
    expect(isDesignItem(mk('Ceiling plug with cord', {}))).toBe(false);
    expect(isDesignItem(mk('Wardrobe', {}))).toBe(true);
    const small = mk('Box', { width: 0.2, depth: 0.2, height: 0.2 });
    expect(searchCatalog([small], emptyQuery).total).toBe(0);
    // parts and boards of furniture ranges
    expect(isDesignItem(mk('Top panel for TV', { width: 1.8, depth: 0.4, height: 0.01 }))).toBe(false);
    expect(isDesignItem(mk('Glass shelf', { width: 0.56, depth: 0.16 }))).toBe(false);
    expect(isDesignItem(mk('Shelf', { width: 0.77, depth: 0.28 }))).toBe(false);
    expect(isDesignItem(mk('TV bench with doors', big))).toBe(true);
    expect(isDesignItem(mk('Bed frame with 2 storage boxes', { width: 1.6, depth: 2.1, height: 0.9 }))).toBe(true);
    expect(isDesignItem(mk('Wash-stand with drawers', big))).toBe(true);
    expect(isDesignItem(mk('Bench cushion, outdoor', big))).toBe(false);
    expect(isDesignItem(mk('Cabinet lock', big))).toBe(false);
    expect(isDesignItem(mk('Rug, low pile', { width: 2, length: 3 }))).toBe(true);
  });
  it('finds pieces by Chinese words for their type', () => {
    const mk = (name: string, type: string) =>
      parseRows({ ...manifest, categories: [] }, [['1', name, type, ['fu001'], '', null, '', 1, 'h', { width: 0.6, depth: 0.6, height: 0.9 }, [], '', false]])[0];
    const items = [mk('FLINTAN', 'Office chair with armrests'), mk('NORDVIKEN', 'Bar stool'), mk('LISABO', 'Table'), mk('ALEX', 'Desk'), mk('MALM', 'Bedside table'), mk('BESTÅ', 'TV bench')];
    const names = (text: string) => searchCatalog(items, { ...emptyQuery, text }).results.map((x) => x.name);
    expect(names('椅子')).toEqual(['FLINTAN', 'NORDVIKEN']);
    expect(names('吧台凳')).toEqual(['NORDVIKEN']);
    expect(names('桌子')).toEqual(['LISABO', 'ALEX', 'MALM']);
    expect(names('床头柜')).toEqual(['MALM']);
    // a Chinese word and an English one together
    expect(names('椅子 flintan')).toEqual(['FLINTAN']);
  });
  it('handles diameter-only items', () => {
    expect(normaliseDimensions({ height: 0.16, diameter: 0.36 }).dims).toEqual({ width: 0.36, depth: 0.36, height: 0.16 });
  });
  it('builds IKEA France links', () => {
    expect(ikeaFranceUrl('https://www.ikea.com/us/en/p/omar-00069768/', '00069768')).toBe('https://www.ikea.com/fr/fr/p/omar-00069768/');
    expect(formatArticle('00069768')).toBe('000.697.68');
  });
});
