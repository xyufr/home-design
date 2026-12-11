import { chromium } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const revision = process.argv[2] || 'cff7a2db20859a89dab7e2b0f5a2f7b805d0e492';
const dir = 'docs/audit/';
const load = (name) => JSON.parse(readFileSync(name, 'utf8'));
const old = load(dir + 'before/models.json');
const rows = load(dir + 'after/models.json');
const manifest = load('scripts/thumbnail-manifest.json');
const changes = {
  fSofa: ['Sofas', 12000, 6, 'Inspect seat roll, piping, back seams and the gap under the frame.'],
  fBed: ['Beds', 8000, 8, 'Check pillow tucks, headboard edge, duvet overhang and folded runner where fitted.'],
  fChair: ['Desks & chairs', 5000, 6, 'Check narrow legs, cushion contacts and the bevel under the top.'],
  fStorage: ['Storage', 8500, 16, 'Check grain direction, rail returns, door reveals and shelf spacing.'],
  kitchen: ['Kitchen', 8500, 18, 'Check casing edges, metal trim, door splits and stone counters.'],
  fTable: ['Dining', 5000, 8, 'Check rim highlights, leg spacing and support thickness.'],
  fBath: ['Bath', 4000, 14, 'Check ceramic highlights, taps, glaze and painted faces.'],
  fDecor: ['Decor', 8000, 16, 'Check small trims, fine strands and silhouette complexity.'],
  plants: ['Plants', 16000, 12, 'Check curled margins, overlapping leaves and the pot rim.'],
  wallDecor: ['Wall decor', 4000, 16, 'Check frame overlap, inset art and grazing reflections.'],
  fFun: ['Entertainment', 10000, 8, 'Check cabinet edges, cloth, wood and small controls.'],
  fPet: ['Pets', 5000, 8, 'Check soft inserts, enclosure joints and thin bars.'],
  office: ['Office electronics', 6500, 12, 'Check the screen bezel and body edge reflections.'],
  living: ['Living room electronics', 4500, 14, 'Check dark glass separation and grille detail.'],
  climate: ['Climate', 6000, 12, 'Check vents, casings and rounded control edges.'],
  laundry: ['Laundry', 1200, 10, 'Check drum, trim and panel separation.'],
};
const before = new Map(old.map((m) => [m.id, m]));
assert.equal(before.size, rows.length);
assert.equal(new Set(rows.map((m) => m.id)).size, rows.length);
const md = [
  '# Catalogue review',
  '',
  '[Audit and methods](REPORT.md) · [Raw original meshes](before/models.json) · [Raw revised meshes](after/models.json)',
  '',
  'Each sheet shows the original WebP on the left and the new WebP on the right. Open the sheet at full size for visual review. Measurements are for the unedited default model. Dimensions are width × depth × height in cm. Δ is the largest absolute change in a rendered bounding-box face in mm. It includes rotated local boxes and trim. Plan and collision dimensions come from the unchanged catalogue.',
  '',
  'Triangles and draws show original → revised. Draws count visible mesh material groups before instancing, excluding helpers. Map slots count material uses with a colour, normal or roughness map, including procedural textures. They do not measure texture resolution. Named finishes omit generic Three.js class names. Full names, bounds and colour are in the raw files.',
  '',
  'Review flags are heuristics. “Simple” marks under 150 triangles, “thin” a dimension less than one tenth the longest, “extent” a visible axis more than 5% larger than the catalogue dimension, “budget” a soft limit exceeded, “low contrast” a luminance range below 40 levels. Small details can deliberately protrude. A dash means no flag. Each image was decoded at native size. These checks do not certify artistic quality.',
  '',
  '| Group and sheet | Items | Total triangles | Soft triangles / draws per item | Over budget |',
  '|---|---:|---:|---:|---|',
];
mkdirSync(dir + 'sheets', { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
const detail = [],
  checks = {};
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 400 } });
  for (const [key, [title, tri, draw, note]] of Object.entries(changes)) {
    const group = rows.filter((m) => m.group === key);
    const sum = (fn) => group.reduce((n, m) => n + fn(m).tris, 0);
    const over = (m) => m.tris > tri || m.calls > draw;
    md.push(
      '| [' +
        title +
        '](sheets/' +
        key +
        '.jpg) | ' +
        group.length +
        ' | ' +
        sum((m) => before.get(m.id)) +
        ' → ' +
        sum((m) => m) +
        ' | ' +
        tri +
        ' / ' +
        draw +
        ' | ' +
        (group
          .filter(over)
          .map((m) => m.id)
          .join(', ') || '—') +
        ' |',
    );
    detail.push(
      '',
      '## ' + title,
      '',
      '[See all pairs](sheets/' + key + '.jpg) · ' + note,
      '',
      '| ID · name | cm | Δ mm | Triangles | Draws | Map slots | Finish families | New KiB | Review |',
      '|---|---|---:|---:|---:|---:|---|---:|---|',
    );
    const input = group.map((m) => {
      const f = 'public/thumbnails/furniture/' + m.id + '.webp';
      return {
        name: m.name,
        id: m.id,
        images: [execFileSync('git', ['show', revision + ':' + f]), readFileSync(f)].map(
          (buf) => 'data:image/webp;base64,' + buf.toString('base64'),
        ),
      };
    });
    await page.setContent(
      '<style>*{box-sizing:border-box}body{margin:0;padding:24px;font:16px system-ui;color:#1b3345;background:#ebeff1}h2{margin:0 0 16px}main{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}section{border-radius:8px;overflow:hidden;background:white}p{margin:12px 14px;font-weight:600}small{float:right;color:#5a6874}img{width:50%}</style><h2>' +
        title +
        '　 /　 Before　 →　 After</h2><main></main>',
    );
    const results = await page.evaluate(async (items) => {
      const out = [];
      for (const item of items) {
        const section = document.createElement('section'),
          p = document.createElement('p'),
          small = document.createElement('small');
        small.textContent = item.id;
        p.append(small, item.name);
        section.append(p);
        document.querySelector('main').append(section);
        const pair = [];
        for (const src of item.images) {
          const img = new Image();
          img.src = src;
          await img.decode();
          section.append(img);
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, c.width, c.height).data;
          let lo = 255,
            hi = 0;
          for (let i = 0; i < data.length; i += 4) {
            const y = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
            lo = Math.min(lo, y);
            hi = Math.max(hi, y);
          }
          pair.push([c.width, c.height, Math.round(hi - lo)]);
        }
        out.push(pair);
      }
      return out;
    }, input);
    await page.screenshot({ fullPage: true, quality: 90, path: dir + 'sheets/' + key + '.jpg' });
    for (const [i, m] of group.entries()) {
      const b = before.get(m.id);
      for (const k of ['id', 'name', 'kind', 'group', 'color', 'dims']) assert.deepEqual(m[k], b[k]);
      checks[m.id] = results[i];
      assert.deepEqual(results[i][1].slice(0, 2), [512, 512]);
      assert.ok(results[i][1][2] > 5);
      const dims = Object.values(m.dims),
        delta = Math.max(...m.bounds.map((v, j) => Math.abs(v - b.bounds[j]))) * 1000;
      const flags = [
        m.tris < 150 && 'simple',
        Math.min(...dims) < Math.max(...dims) * 0.1 && 'thin',
        [dims[0], dims[2], dims[1]].some((d, j) => m.bounds[j + 3] - m.bounds[j] > 1.05 * d) && 'extent',
        over(m) && 'budget',
        results[i][1][2] < 40 && 'low contrast',
      ].filter(Boolean);
      const mat =
        m.materials
          .filter((n) => !/^Mesh/.test(n))
          .map((n) => n.replace(/^furniture_/, '').replaceAll('_', ' '))
          .join(', ') || 'standard';
      const kb = (readFileSync('public/thumbnails/furniture/' + m.id + '.webp').length / 1024).toFixed(1);
      detail.push(
        '| ' +
          m.id +
          ' · ' +
          m.name +
          ' | ' +
          dims.map((d) => +(d * 100).toFixed(2)).join(' × ') +
          ' | ' +
          delta.toFixed(2) +
          ' | ' +
          b.tris +
          ' → ' +
          m.tris +
          ' | ' +
          b.calls +
          ' → ' +
          m.calls +
          ' | ' +
          b.mapped +
          ' → ' +
          m.mapped +
          ' | ' +
          mat +
          ' | ' +
          kb +
          ' | ' +
          (flags.join(', ') || '—') +
          ' |',
      );
    }
  }
  assert.equal(Object.keys(checks).length, rows.length);
  for (const key of Object.keys(manifest).filter((k) => !k.startsWith('furniture/'))) {
    const bytes = readFileSync('public/thumbnails/' + key + '.webp');
    const size = await page.evaluate(
      async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      },
      'data:image/webp;base64,' + bytes.toString('base64'),
    );
    const n = key.startsWith('floors/') ? 256 : 512;
    assert.deepEqual(size, [n, n]);
  }
} finally {
  await browser.close();
}
writeFileSync(dir + 'INVENTORY.md', [...md, ...detail, ''].join('\n'));
writeFileSync(dir + 'image-checks.json', JSON.stringify(checks, null, 1) + '\n');
console.log(rows.length + ' model pairs, ' + Object.keys(manifest).length + ' current assets decoded');
