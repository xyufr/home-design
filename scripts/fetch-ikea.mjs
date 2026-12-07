// Keeps a copy of part of the IKEA dataset in public/ikea, deployed with the
// site, so the app stops asking Hugging Face for it.
//
//   public/ikea/data/manifest.json, data/catalog-*.json   the whole catalog (metadata)
//   public/ikea/raw/<id[0:2]>/<id>/model.glb                 3D models of the selected items
//   public/ikea/thumbnails/<h[0:2]>/<h>.jpg                  their photos
//   public/ikea/local.json                                   what is here, read by the app
//
// The selection (src/lib/ikeaLocal.ts) keeps the whole thing under 5000 files.
// Only files that are missing are downloaded, so after the first run this is
// quick; files no longer selected are deleted. public/ikea is not in git.
//
// Usage: node scripts/fetch-ikea.mjs   (also run by npm run deploy)
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { runnerImport } from 'vite';

const OUT = 'public/ikea';
const CONCURRENCY = 8;

const { module: catalog } = await runnerImport('./src/lib/catalog.ts');
const { module: local } = await runnerImport('./src/lib/ikeaLocal.ts');
const { DATASET_BASE, DATASET_REVISION, parseRows } = catalog;

const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

async function download(path) {
  const dst = join(OUT, path);
  if (existsSync(dst)) return false;
  mkdirSync(dirname(dst), { recursive: true });
  let errors = 0;
  let limited = 0;
  for (;;) {
    let res;
    try {
      res = await fetch(`${DATASET_BASE}/${path}`);
    } catch (e) {
      if (++errors >= 3) throw new Error(`${path}: ${e.message}`);
      await sleep(errors);
      continue;
    }
    if (res.status === 429 && ++limited <= 10) {
      // rate limited by Hugging Face: wait as long as it asks (default a minute)
      const wait = Math.min(Number(res.headers.get('retry-after')) || 60, 300);
      console.log(`[fetch-ikea] rate limited, waiting ${wait}s`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      if (res.status < 500 || ++errors >= 3) throw new Error(`${path}: ${res.status} ${res.statusText}`);
      await sleep(errors);
      continue;
    }
    writeFileSync(dst + '.part', Buffer.from(await res.arrayBuffer()));
    renameSync(dst + '.part', dst);
    return true;
  }
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [relative(OUT, p)];
  });
}

// a copy from another dataset revision is thrown away
const indexFile = join(OUT, 'local.json');
if (existsSync(indexFile) && JSON.parse(readFileSync(indexFile, 'utf8')).revision !== DATASET_REVISION) {
  rmSync(OUT, { recursive: true, force: true });
}

await download('data/manifest.json');
const manifest = JSON.parse(readFileSync(join(OUT, 'data/manifest.json'), 'utf8'));
const dataFiles = ['data/manifest.json', ...manifest.chunks.map((c) => `data/${c}`)];
await Promise.all(dataFiles.map(download));

const items = manifest.chunks.flatMap((c) => parseRows(manifest, JSON.parse(readFileSync(join(OUT, 'data', c), 'utf8'))));
// the catalog files and local.json count towards the budget too
const kept = local.selectLocalItems(items, local.LOCAL_FILE_BUDGET - dataFiles.length - 1);
const models = kept.map((it) => it.id);
const thumbnails = kept.filter((it) => it.imagePath).map((it) => it.imagePath.replace(/^\//, ''));
const wanted = [...dataFiles, ...models.map((id) => `raw/${id.slice(0, 2)}/${id}/model.glb`), ...thumbnails];

// local.json lists the files that are here; the app downloads only those from /ikea/.
// Written now, so the app already uses the local catalog while the models download.
const have = (p) => existsSync(join(OUT, p));
const writeIndex = () =>
  writeFileSync(
    indexFile,
    JSON.stringify({
      revision: DATASET_REVISION,
      models: models.filter((id) => have(`raw/${id.slice(0, 2)}/${id}/model.glb`)),
      thumbnails: thumbnails.map((p) => '/' + p).filter((p) => have(p)),
    }),
  );
writeIndex();

let done = 0;
let fetched = 0;
const failed = [];
const queue = [...wanted];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let path; (path = queue.shift()); ) {
      try {
        if (await download(path)) fetched++;
      } catch (e) {
        failed.push(e.message);
      }
      if (++done % 250 === 0) console.log(`[fetch-ikea] ${done}/${wanted.length}`);
    }
  }),
);

// drop files that are no longer selected
const keep = new Set([...wanted, 'local.json']);
let removed = 0;
for (const f of listFiles(OUT)) {
  if (!keep.has(f)) {
    rmSync(join(OUT, f));
    removed++;
  }
}

writeIndex();

const files = listFiles(OUT).length;
console.log(`[fetch-ikea] ${kept.length} items, ${files} files in ${OUT} (${fetched} downloaded, ${removed} removed)`);
if (failed.length) {
  console.warn(`[fetch-ikea] ${failed.length} downloads failed; those files stay on Hugging Face:\n  ` + failed.slice(0, 10).join('\n  '));
}
