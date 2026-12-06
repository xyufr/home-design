import { describe, expect, it } from 'vitest';
import { formatArticle, ikeaFranceUrl, normaliseDimensions, parseRows, searchCatalog, emptyQuery, type Manifest } from './catalog';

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
  it('handles diameter-only items', () => {
    expect(normaliseDimensions({ height: 0.16, diameter: 0.36 }).dims).toEqual({ width: 0.36, depth: 0.36, height: 0.16 });
  });
  it('builds IKEA France links', () => {
    expect(ikeaFranceUrl('https://www.ikea.com/us/en/p/omar-00069768/', '00069768')).toBe('https://www.ikea.com/fr/fr/p/omar-00069768/');
    expect(formatArticle('00069768')).toBe('000.697.68');
  });
});
