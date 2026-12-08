// Encodes CC0 PBR textures in public/materials/<id>/{color,normal,roughness}.jpg
// into GPU-compressed Basis Universal .ktx2 files (UASTC + Zstd for color/normal,
// ETC1S for roughness) with full mipmaps, and writes public/materials/ktx2-manifest.json.
//
// Requires free local Khronos KTX-Software (`ktx` or `toktx`) or `basisu`.
// Usage: npm run encode:ktx2
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const OUT = 'public/materials';
const MAPS = ['color', 'normal', 'roughness'];

function findEncoder() {
  for (const bin of ['ktx', 'toktx', 'basisu']) {
    const r = spawnSync('which', [bin], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim()) return bin;
  }
  return null;
}

const encoder = findEncoder();
const lib = JSON.parse(readFileSync(join(OUT, 'library.json'), 'utf8'));
const manifest = { version: 1, files: {} };

let encoded = 0;
let skipped = 0;

for (const m of lib.materials) {
  if (m.source === 'none') continue;
  const dir = join(OUT, m.id);
  if (!existsSync(dir)) continue;
  const avail = [];
  for (const kind of MAPS) {
    const src = join(dir, `${kind}.jpg`);
    const dst = join(dir, `${kind}.ktx2`);
    if (!existsSync(src)) continue;
    if (existsSync(dst)) {
      avail.push(kind);
      skipped++;
      continue;
    }
    if (!encoder) continue;
    const isColor = kind === 'color';
    const isNormal = kind === 'normal';
    try {
      if (encoder === 'ktx') {
        const args = [
          'create',
          '--format', isColor ? 'R8G8B8_SRGB' : 'R8G8B8_UNORM',
          '--assign-oetf', isColor ? 'srgb' : 'linear',
          '--generate-mipmap',
          ...(isNormal || isColor ? ['--encode', 'uastc', '--uastc-quality', '2', '--zstd', '6'] : ['--encode', 'basis-lz', '--qlevel', '160']),
          ...(isNormal ? ['--normal-mode'] : []),
          src,
          dst,
        ];
        execFileSync('ktx', args, { stdio: 'inherit' });
      } else if (encoder === 'toktx') {
        const args = [
          '--t2',
          '--genmipmap',
          ...(isColor ? ['--assign_oetf', 'srgb'] : ['--assign_oetf', 'linear']),
          ...(isNormal || isColor ? ['--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '6'] : ['--encode', 'etc1s', '--qlevel', '160']),
          ...(isNormal ? ['--normal_mode'] : []),
          dst,
          src,
        ];
        execFileSync('toktx', args, { stdio: 'inherit' });
      } else {
        const args = [
          '-ktx2',
          '-mipmap',
          ...(isNormal || isColor ? ['-uastc', '-uastc_level', '2'] : ['-q', '160']),
          ...(isColor ? [] : ['-linear']),
          ...(isNormal ? ['-normal_map'] : []),
          '-output_file', dst,
          src,
        ];
        execFileSync('basisu', args, { stdio: 'inherit' });
      }
      avail.push(kind);
      encoded++;
    } catch (e) {
      console.warn(`[encode-ktx2] failed ${m.id}/${kind}:`, e.message);
    }
  }
  if (avail.length > 0) manifest.files[m.id] = avail;
}

if (!encoder) {
  // Still record any pre-existing .ktx2 files if present
  for (const d of readdirSync(OUT, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === 'hdri') continue;
    const avail = MAPS.filter((k) => existsSync(join(OUT, d.name, `${k}.ktx2`)));
    if (avail.length > 0) manifest.files[d.name] = avail;
  }
  console.log('[encode-ktx2] No KTX2 CLI encoder (ktx / toktx / basisu) found on PATH.');
  console.log('[encode-ktx2] Install Khronos KTX-Software (https://github.com/KhronosGroup/KTX-Software) and re-run `npm run encode:ktx2` to pre-encode .ktx2 assets.');
}

writeFileSync(join(OUT, 'ktx2-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`[encode-ktx2] manifest updated (${encoded} encoded, ${skipped} existing)`);
