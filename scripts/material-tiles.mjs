// Downsample the existing CC0 source maps once at the editor's actual GPU sizes.
// Use lossless RGB for tangent-space vectors (lossy chroma would rotate normals).
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = 'public/tiles';
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
const hashes = {};
try {
  const page = await browser.newPage();
  for (const id of [
    'fabric_linen',
    'fabric_melange',
    'fabric_boucle',
    'fabric_wool',
    'wood_oak',
    'wood_ash',
    'wood_walnut',
    'stone_granite',
  ]) {
    const hash = createHash('sha256');
    for (const map of ['color', 'normal', 'roughness']) {
      const source = readFileSync('public/materials/' + id + '/' + map + '.jpg');
      const size = id.startsWith('fabric') && map !== 'roughness' ? 512 : 256;
      const ext = map === 'normal' ? 'png' : 'webp';
      const encoded = await page.evaluate(
        async ({ data, size, ext }) => {
          const blob = await (await fetch('data:image/jpeg;base64,' + data)).blob();
          const bitmap = await createImageBitmap(blob, {
            resizeWidth: size,
            resizeHeight: size,
            resizeQuality: 'high',
            colorSpaceConversion: 'none',
          });
          const c = document.createElement('canvas');
          c.width = c.height = size;
          c.getContext('2d').drawImage(bitmap, 0, 0);
          bitmap.close();
          return c.toDataURL('image/' + ext, 0.97).split(',')[1];
        },
        { data: source.toString('base64'), size, ext },
      );
      const bytes = Buffer.from(encoded, 'base64');
      writeFileSync(dir + '/' + id + '-' + map + '.' + ext, bytes);
      hash.update(bytes);
    }
    hashes[id] = hash.digest('hex').slice(0, 12);
  }
  writeFileSync('src/lib/tileVersions.json', JSON.stringify(hashes, null, 2) + '\n');
} finally {
  await browser.close();
}
