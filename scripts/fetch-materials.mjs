// Downloads the CC0 PBR materials and HDRIs listed in public/materials/library.json
// into public/materials, where the site serves them as static files:
//
//   public/materials/<id>/color.jpg       base colour (sRGB)
//   public/materials/<id>/normal.jpg      normal map, OpenGL convention (+Y up)
//   public/materials/<id>/roughness.jpg   roughness
//   public/materials/hdri/<id>.hdr        2K equirectangular HDRI
//   public/materials/SOURCES.md           where each file came from (all CC0)
//
// Sources: Poly Haven (api.polyhaven.com) and ambientCG (ambientcg.com), both CC0.
// Only missing files are downloaded. The textures are not in git (see .gitignore);
// `npm run deploy` runs this first. Everything is free: no keys, no paid services.
//
// Usage: node scripts/fetch-materials.mjs
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const OUT = 'public/materials';
const lib = JSON.parse(readFileSync(join(OUT, 'library.json'), 'utf8'));
const MAPS = ['color', 'normal', 'roughness'];

async function get(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'diy-room-planner material fetch' } });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
}

function save(path, buf) {
  writeFileSync(path + '.part', buf);
  renameSync(path + '.part', path);
}

async function polyHavenTexture(m, dir) {
  const files = JSON.parse((await get(`https://api.polyhaven.com/files/${m.asset}`)).toString());
  const pick = { color: files.Diffuse, normal: files.nor_gl, roughness: files.Rough };
  for (const k of MAPS) {
    const dst = join(dir, `${k}.jpg`);
    if (existsSync(dst)) continue;
    const url = pick[k]?.['1k']?.jpg?.url;
    if (!url) throw new Error(`${m.asset}: no 1k ${k}`);
    save(dst, await get(url));
  }
}

async function ambientCgTexture(m, dir) {
  if (MAPS.every((k) => existsSync(join(dir, `${k}.jpg`)))) return;
  const zip = await get(`https://ambientcg.com/get?file=${m.asset}_1K-JPG.zip`);
  // each zip gets its own empty folder; only the three maps are copied out of it
  const tmp = join(tmpdir(), `acg-${m.asset}-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  try {
    writeFileSync(join(tmp, 'a.zip'), zip);
    execFileSync('unzip', ['-q', '-o', join(tmp, 'a.zip'), '-d', join(tmp, 'x')]);
    const names = readdirSync(join(tmp, 'x'));
    const find = (suffix) => names.find((n) => n.endsWith(suffix));
    const pick = { color: find('_Color.jpg'), normal: find('_NormalGL.jpg'), roughness: find('_Roughness.jpg') };
    for (const k of MAPS) {
      if (!pick[k]) throw new Error(`${m.asset}: zip has no ${k} map`);
      save(join(dir, `${k}.jpg`), readFileSync(join(tmp, 'x', pick[k])));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function hdri(h) {
  const dir = join(OUT, 'hdri');
  mkdirSync(dir, { recursive: true });
  const dst = join(dir, `${h.id}.hdr`);
  if (existsSync(dst)) return;
  const files = JSON.parse((await get(`https://api.polyhaven.com/files/${h.asset}`)).toString());
  save(dst, await get(files.hdri['2k'].hdr.url));
}

const sources = ['# Material sources', '', 'All files are CC0 (public domain). Downloaded by `scripts/fetch-materials.mjs`.', '', '| id | source | asset |', '|---|---|---|'];
let fetched = 0;
for (const m of lib.materials) {
  if (m.source === 'none') continue;
  const dir = join(OUT, m.id);
  mkdirSync(dir, { recursive: true });
  const before = MAPS.filter((k) => existsSync(join(dir, `${k}.jpg`))).length;
  if (m.source === 'polyhaven') await polyHavenTexture(m, dir);
  else await ambientCgTexture(m, dir);
  if (before < MAPS.length) {
    fetched++;
    console.log(`[fetch-materials] ${m.id} ← ${m.source} ${m.asset}`);
  }
  const page = m.source === 'polyhaven' ? `https://polyhaven.com/a/${m.asset}` : `https://ambientcg.com/view?id=${m.asset}`;
  sources.push(`| ${m.id} | ${m.source} | [${m.asset}](${page}) |`);
}
for (const h of lib.hdri) {
  await hdri(h);
  sources.push(`| hdri/${h.id} | ${h.source} | [${h.asset}](https://polyhaven.com/a/${h.asset}) |`);
}
writeFileSync(join(OUT, 'SOURCES.md'), sources.join('\n') + '\n');
console.log(`[fetch-materials] done, ${fetched} material(s) downloaded`);
