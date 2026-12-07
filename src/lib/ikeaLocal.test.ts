import { describe, expect, it } from 'vitest';
import { DATASET_BASE, DATASET_REVISION, downloadUrl, modelUrl, parseRows, thumbnailUrl, type Manifest } from './catalog';
import { selectLocalItems } from './ikeaLocal';

const manifest: Manifest = {
  version: 1, total: 0, snapshot: '', chunks: [], categories: [],
  columns: ['id', 'name', 'type', 'path', 'variant', 'image', 'url', 'bytes', 'hash', 'dimensions', 'colors', 'productUrl', 'inferred'],
};
const mk = (id: string, name: string, w: number, opts: { cat?: string; image?: string | null; type?: string } = {}) =>
  parseRows(manifest, [[id, name, opts.type ?? 'Wardrobe', [opts.cat ?? 'st001'], '', opts.image === undefined ? `/thumbnails/aa/${id}.jpg` : opts.image, '', 1, 'h', { width: w, depth: 0.6, height: 2 }, [], '', false]])[0];

describe('local IKEA copy', () => {
  it('keeps one item per product first, then other sizes, within the file budget', () => {
    const items = [
      mk('10000001', 'PAX', 1.0),
      mk('10000002', 'PAX', 1.0), // same size, other colour: never kept
      mk('10000003', 'PAX', 1.5), // other size: kept once every product has one
      mk('10000004', 'KLEPPSTAD', 0.8, { image: null }),
      mk('10000005', 'TÄRNÖ', 1.0, { cat: 'od001' }), // outdoor: skipped
    ];
    expect(selectLocalItems(items, 3).map((i) => i.id)).toEqual(['10000001', '10000004']);
    expect(selectLocalItems(items, 10).map((i) => i.id)).toEqual(['10000001', '10000003', '10000004']);
  });

  it('downloads listed files from /ikea and the rest from Hugging Face', () => {
    const index = { revision: DATASET_REVISION, models: new Set(['10000001']), thumbnails: new Set(['/thumbnails/aa/x.jpg']) };
    expect(downloadUrl(`${DATASET_BASE}/data/catalog-3.json`, index)).toBe('/ikea/data/catalog-3.json');
    expect(downloadUrl(modelUrl('10000001'), index)).toBe('/ikea/raw/10/10000001/model.glb');
    expect(downloadUrl(modelUrl('10000002'), index)).toBe(modelUrl('10000002'));
    expect(downloadUrl(thumbnailUrl('/thumbnails/aa/x.jpg')!, index)).toBe('/ikea/thumbnails/aa/x.jpg');
    expect(downloadUrl(thumbnailUrl('/thumbnails/aa/y.jpg')!, index)).toBe(thumbnailUrl('/thumbnails/aa/y.jpg'));
    // no local copy on this site
    expect(downloadUrl(modelUrl('10000001'), null)).toBe(modelUrl('10000001'));
    expect(downloadUrl('asset:abc', index)).toBe('asset:abc');
  });
});

describe('library listing', () => {
  it('lists only items whose photo and model this site keeps', async () => {
    const { isLocalItem } = await import('./catalog');
    const index = { revision: DATASET_REVISION, models: new Set(['10000001', '10000003']), thumbnails: new Set(['/thumbnails/aa/10000001.jpg', '/thumbnails/aa/10000002.jpg']) };
    expect(isLocalItem(mk('10000001', 'PAX', 1), index)).toBe(true);
    expect(isLocalItem(mk('10000002', 'PAX', 1), index)).toBe(false); // photo only
    expect(isLocalItem(mk('10000003', 'PAX', 1), index)).toBe(false); // model only
    expect(isLocalItem(mk('10000003', 'PAX', 1, { image: null }), null)).toBe(true);
  });
});
