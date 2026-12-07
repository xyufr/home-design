#!/usr/bin/env node
/**
 * Phase 1 of the material enhancement work: what the IKEA GLBs carry.
 *
 * Reads only the glTF JSON chunk and the image headers of every model under
 * public/ikea/raw (no Draco decoding, no pixel decoding), joins them with the
 * catalog (type, category, variant text), and writes a summary:
 *
 *   node scripts/analyze-ikea-materials.mjs [--json out.json]
 *
 * The models are never modified.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../public/ikea/', import.meta.url).pathname;
const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;

if (!existsSync(join(ROOT, 'raw'))) {
  console.error('public/ikea/raw is missing: run npm run fetch:ikea first');
  process.exit(1);
}

// ---- catalog rows by id
const manifest = JSON.parse(readFileSync(join(ROOT, 'data/manifest.json'), 'utf8'));
const col = Object.fromEntries(manifest.columns.map((c, i) => [c, i]));
const catName = new Map(manifest.categories.map((c) => [c.path.join('/'), c.name]));
const rows = new Map();
for (const chunk of manifest.chunks) {
  const file = join(ROOT, 'data', chunk.replace(/^.*\//, ''));
  if (!existsSync(file)) continue;
  for (const r of JSON.parse(readFileSync(file, 'utf8'))) rows.set(r[col.id], r);
}

// ---- image size from the header (webp / jpeg / png)
function imageSize(b, mime) {
  if (mime === 'image/png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (mime === 'image/webp') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  }
  return null;
}

function readGlb(path) {
  const b = readFileSync(path);
  const jsonLen = b.readUInt32LE(12);
  const json = JSON.parse(b.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;
  return { json, bin: b.subarray(binStart), bytes: b.length };
}

const stats = {
  models: 0,
  bytes: 0,
  materials: 0,
  materialsPerModel: {},
  meshesPerModel: {},
  primitivesPerModel: {},
  materialNames: {},
  imageNames: {},
  maps: { baseColor: 0, normal: 0, occlusion: 0, metallicRoughness: 0, emissive: 0 },
  roughnessFactor: {},
  metallicFactor: {},
  alphaMode: {},
  doubleSided: 0,
  extensions: {},
  materialExtensions: {},
  imageSize: {},
  imageMime: {},
  samplers: {},
  attributes: {},
  tangents: 0,
  uv1: 0,
  byCategory: {},
  variantWords: {},
};
const inc = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n);
const bucket = (v) => (v === undefined ? 'default' : String(Math.round(v * 100) / 100));
const examples = [];

const dirs = readdirSync(join(ROOT, 'raw'));
for (const d of dirs) {
  for (const id of readdirSync(join(ROOT, 'raw', d))) {
    const file = join(ROOT, 'raw', d, id, 'model.glb');
    if (!existsSync(file)) continue;
    const { json, bin, bytes } = readGlb(file);
    stats.models++;
    stats.bytes += bytes;
    const mats = json.materials ?? [];
    stats.materials += mats.length;
    inc(stats.materialsPerModel, mats.length);
    inc(stats.meshesPerModel, (json.meshes ?? []).length);
    inc(stats.primitivesPerModel, (json.meshes ?? []).reduce((n, m) => n + m.primitives.length, 0));
    for (const e of json.extensionsUsed ?? []) inc(stats.extensions, e);
    for (const m of mats) {
      inc(stats.materialNames, m.name?.replace(/\d+/g, '#') ?? '(none)');
      const p = m.pbrMetallicRoughness ?? {};
      if (p.baseColorTexture) stats.maps.baseColor++;
      if (p.metallicRoughnessTexture) stats.maps.metallicRoughness++;
      if (m.normalTexture) stats.maps.normal++;
      if (m.occlusionTexture) stats.maps.occlusion++;
      if (m.emissiveTexture) stats.maps.emissive++;
      inc(stats.roughnessFactor, bucket(p.roughnessFactor));
      inc(stats.metallicFactor, bucket(p.metallicFactor));
      inc(stats.alphaMode, m.alphaMode ?? 'OPAQUE');
      if (m.doubleSided) stats.doubleSided++;
      for (const e of Object.keys(m.extensions ?? {})) inc(stats.materialExtensions, e);
    }
    for (const img of json.images ?? []) {
      inc(stats.imageNames, img.name?.replace(/_?\d+$/, '') ?? '(none)');
      inc(stats.imageMime, img.mimeType);
      const bv = json.bufferViews[img.bufferView];
      const size = imageSize(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength), img.mimeType);
      inc(stats.imageSize, size ? `${img.name?.replace(/_?\d+$/, '')} ${size[0]}x${size[1]}` : 'unknown');
    }
    for (const s of json.samplers ?? []) inc(stats.samplers, `wrap ${s.wrapS ?? 10497}/${s.wrapT ?? 10497} min ${s.minFilter ?? '-'} mag ${s.magFilter ?? '-'}`);
    let tangent = false;
    let uv1 = false;
    for (const mesh of json.meshes ?? []) {
      for (const prim of mesh.primitives) {
        inc(stats.attributes, Object.keys(prim.attributes).sort().join(','));
        if (prim.attributes.TANGENT !== undefined) tangent = true;
        if (prim.attributes.TEXCOORD_1 !== undefined) uv1 = true;
      }
    }
    if (tangent) stats.tangents++;
    if (uv1) stats.uv1++;
    const row = rows.get(id);
    if (row) {
      const path = row[col.path];
      const top = catName.get(path.slice(0, 2).join('/')) ?? catName.get(path[0]) ?? '?';
      inc(stats.byCategory, top);
      for (const w of String(row[col.variant] ?? '').toLowerCase().split(/[^a-zäöüåéè]+/).filter((w) => w.length > 2)) inc(stats.variantWords, w);
      if (examples.length < 12 && examples.every((e) => e.category !== top)) examples.push({ id, name: row[col.name], type: row[col.type], variant: row[col.variant], category: top, materials: mats.length, images: (json.images ?? []).map((i) => i.name) });
    }
  }
}

const top = (o, n = 25) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
const summary = {
  models: stats.models,
  totalMB: +(stats.bytes / 2 ** 20).toFixed(1),
  materials: stats.materials,
  materialsPerModel: stats.materialsPerModel,
  meshesPerModel: top(stats.meshesPerModel, 10),
  primitivesPerModel: top(stats.primitivesPerModel, 10),
  materialNames: top(stats.materialNames, 10),
  imageNames: top(stats.imageNames, 10),
  maps: stats.maps,
  roughnessFactor: top(stats.roughnessFactor, 10),
  metallicFactor: top(stats.metallicFactor, 10),
  alphaMode: stats.alphaMode,
  doubleSided: stats.doubleSided,
  extensions: stats.extensions,
  materialExtensions: stats.materialExtensions,
  imageMime: stats.imageMime,
  imageSize: top(stats.imageSize, 20),
  samplers: stats.samplers,
  attributes: top(stats.attributes, 6),
  modelsWithTangents: stats.tangents,
  modelsWithUv1: stats.uv1,
  byCategory: top(stats.byCategory, 30),
  variantWords: top(stats.variantWords, 60),
  examples,
};
console.log(JSON.stringify(summary, null, 1));
if (out) writeFileSync(out, JSON.stringify(summary, null, 1));
