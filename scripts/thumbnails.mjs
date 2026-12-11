import { chromium } from 'playwright';
import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';

const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16);
const manifestFile = 'scripts/thumbnail-manifest.json';
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile)) : {};
const versionsFile = 'src/lib/thumbnailVersions.json';
const versions = existsSync(versionsFile) ? JSON.parse(readFileSync(versionsFile)) : {};
const args = process.argv.slice(2);
const groups = args.filter((a) => !a.startsWith('--'));
const files = [
  'src/components/Appliance3D.tsx',
  'src/components/FurnitureModels.tsx',
  'src/components/Opening3D.tsx',
  ...readdirSync('src/lib')
    .filter((n) =>
      /^(.*Texture[s]?|.*Geometry|sharedGeometries|.*Materials|finishGrain|thumbnailRenderer|thumbnailGeneratorPage|tileVersions)\.(tsx?|json)$/.test(
        n,
      ),
    )
    .map((n) => 'src/lib/' + n),
  ...readdirSync('public/tiles')
    .sort()
    .map((n) => 'public/tiles/' + n),
];
const common = hash(
  JSON.stringify([
    files.sort().map((f) => [f, hash(readFileSync(f))]),
    JSON.parse(readFileSync('package-lock.json')).packages['node_modules/three'].version,
  ]),
);
const server = await createServer({
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
});
let browser;
try {
  const { APPLIANCES } = await server.ssrLoadModule('/src/lib/appliances.ts');
  const { OPENING_STYLES } = await server.ssrLoadModule('/src/lib/openingStyles.ts');
  const { FLOOR_MATERIALS } = await server.ssrLoadModule('/src/lib/floorMaterials.ts');
  const jobs = [];
  for (const [category, defs] of Object.entries({
    furniture: APPLIANCES,
    openings: OPENING_STYLES,
    floors: FLOOR_MATERIALS,
  })) {
    for (const def of defs) {
      const id = def.id ?? def.style,
        key = category + '/' + id;
      if (!/^[a-z0-9-]+$/i.test(id)) throw Error('Invalid model id ' + id);
      const path = 'public/thumbnails/' + key + '.webp';
      const source = hash(common + JSON.stringify(def));
      const stale =
        versions[key] !== manifest[key]?.asset ||
        manifest[key]?.source !== source ||
        !existsSync(path) ||
        hash(readFileSync(path)) !== manifest[key]?.asset;
      jobs.push({ key, path, source, stale, filters: [category, def.group, id, key] });
    }
  }
  for (const name of groups)
    if (!jobs.some((j) => j.filters.includes(name))) throw Error('Unknown ID or category ' + name);
  const queue = jobs.filter(
    (j) =>
      (groups.length === 0 || groups.some((g) => j.filters.includes(g))) && (j.stale || args.includes('--force')),
  );
  console.log(queue.length + ' of ' + jobs.length + ' thumbnails queued');
  if (queue.length && args.includes('--check'))
    throw Error('Stale thumbnails: ' + queue.map((j) => j.key).join(', '));
  if (queue.length) {
    await server.listen();
    browser = await chromium.launch({ channel: 'chromium' });
  }
  for (let i = 0; i < queue.length; i += 32) {
    const batch = queue.slice(i, i + 32);
    const page = await browser.newPage();
    const images = new Map(),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.route('**/__dev/save-thumbnail', async (route) => {
      const { category, id, dataUrl } = route.request().postDataJSON();
      const key = category + '/' + id;
      const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
      if (!batch.some((j) => j.key === key) || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.length < 300)
        errors.push('Invalid render ' + key);
      images.set(key, bytes);
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto(
      server.resolvedUrls.local[0] +
        '?generate-thumbnails=' +
        encodeURIComponent('jobs:' + batch.map((j) => j.key).join(',')),
    );
    await page.waitForFunction(
      () => /^(Done|Error):/.test(document.querySelector('#thumb-status')?.textContent),
      null,
      { timeout: 180000 },
    );
    const status = await page.locator('#thumb-status').innerText();
    if (!status.startsWith('Done:') || errors.length || images.size !== batch.length)
      throw Error(status + ' ' + errors.join('\n'));
    for (const { key, path, source } of batch) {
      const bytes = images.get(key);
      mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true });
      writeFileSync(path + '.tmp', bytes);
      renameSync(path + '.tmp', path);
      manifest[key] = { source, asset: hash(bytes) };
      console.log(key, bytes.length);
    }
    await page.close();
    const ordered = jobs.filter((j) => manifest[j.key]);
    writeFileSync(
      manifestFile,
      JSON.stringify(Object.fromEntries(ordered.map((j) => [j.key, manifest[j.key]])), null, 2) + '\n',
    );
    writeFileSync(
      versionsFile,
      JSON.stringify(Object.fromEntries(ordered.map((j) => [j.key, manifest[j.key].asset])), null, 2) + '\n',
    );
  }
} finally {
  await browser?.close();
  await server.close();
}
