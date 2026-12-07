import type { RenderEngine } from '../RenderEngine';
import { floatToPng, linearToSrgb } from '../blenderBundle';
import { zip, type ZipEntry } from '../../lib/zip';
import { canny, grayOf } from './canny';
import { buildWorkflow, colabNotebook, comfyReadme, constraints, RUN_SCRIPT, safeOptions, type ComfyOptions } from './comfy';
import type { IdLegendEntry } from './storage';
import { photoBlob } from './storage';
import type { ReferencePhoto } from './types';
import { t } from '../../i18n';

/**
 * Control maps of the current studio view, for ControlNet and for checking:
 * RGB (the studio image as exported), Depth (normalised disparity, near =
 * white), Canny (from the RGB), Normal (camera space, OpenGL), Albedo and
 * Object ID (one flat colour per furniture item, legend in JSON). All from
 * the same camera at the same size.
 */
export interface ControlMaps {
  width: number;
  height: number;
  rgb: Blob;
  depth: Blob;
  canny: Blob;
  normal: Blob;
  albedo: Blob;
  objectId: Blob;
  legend: IdLegendEntry[];
}

const png = (u: Uint8Array) => new Blob([u as BlobPart], { type: 'image/png' });

export async function controlMaps(engine: RenderEngine, width: number, height: number, samples: number, onProgress: (f: number, step: string) => void, signal: AbortSignal): Promise<ControlMaps> {
  onProgress(0, 'RGB');
  const rgb = (await engine.exportImage(width, height, samples, (d) => onProgress(d * 0.6, 'RGB'), signal)).blob;
  if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');
  onProgress(0.62, t('engine.step.passesShort'));
  const p = await engine.renderPasses(width, height, ['albedo', 'normalView', 'depth', 'id']);
  const { bottomUp } = p;

  // depth: disparity between the 1st and 99th percentile of the visible depth
  const ds: number[] = [];
  for (let i = 0; i < p.depth.length; i += 16) if (p.depth[i + 3] > 0) ds.push(p.depth[i]);
  ds.sort((a, b) => a - b);
  const near = Math.max(0.05, ds[Math.floor(ds.length * 0.01)] ?? 0.1);
  const far = Math.max(near + 0.01, ds[Math.floor(ds.length * 0.99)] ?? 10);
  const inv = (d: number) => (1 / d - 1 / far) / (1 / near - 1 / far);
  const depth = png(await floatToPng(p.depth, width, height, bottomUp, (d, _g, _b, a) => {
    const v = a > 0 ? Math.min(1, Math.max(0, inv(Math.max(near, d)))) : 0;
    return [v, v, v, 1];
  }));
  const normal = png(await floatToPng(p.normalView, width, height, bottomUp, (x, y, z, a) => (a > 0 ? [0.5 + 0.5 * x, 0.5 + 0.5 * y, 0.5 + 0.5 * z, 1] : [0.5, 0.5, 1, 1])));
  const albedo = png(await floatToPng(p.albedo, width, height, bottomUp, (r, g, b, a) => [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b), a > 0 ? 1 : 0]));
  const objectId = png(await floatToPng(p.id, width, height, bottomUp, (r, g, b, a) => (a > 0 ? [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b), 1] : [0, 0, 0, 1])));
  onProgress(0.85, 'Canny');
  const bmp = await createImageBitmap(rgb);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, c.width, c.height);
  const edges = canny(grayOf(px.data, c.width, c.height), c.width, c.height);
  const out = ctx.createImageData(c.width, c.height);
  for (let i = 0; i < edges.length; i++) {
    out.data[4 * i] = out.data[4 * i + 1] = out.data[4 * i + 2] = edges[i];
    out.data[4 * i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  const cannyPng = await c.convertToBlob({ type: 'image/png' });
  onProgress(1, t('engine.step.done'));
  return { width, height, rgb, depth, canny: cannyPng, normal, albedo, objectId, legend: p.legend };
}

async function bytes(b: Blob) {
  return new Uint8Array(await b.arrayBuffer());
}

export async function controlMapsZip(m: ControlMaps, sceneName: string): Promise<Blob> {
  const files: ZipEntry[] = [
    { name: 'rgb.png', data: await bytes(m.rgb) },
    { name: 'depth.png', data: await bytes(m.depth) },
    { name: 'canny.png', data: await bytes(m.canny) },
    { name: 'normal.png', data: await bytes(m.normal) },
    { name: 'albedo.png', data: await bytes(m.albedo) },
    { name: 'object_id.png', data: await bytes(m.objectId) },
    { name: 'object_id.json', data: JSON.stringify({ scene: sceneName, width: m.width, height: m.height, background: [0, 0, 0], objects: m.legend }, null, 2) },
  ];
  return zip(files);
}

/** reference photos as JPEG files for the bundle (longest side ≤ 1024) */
async function referenceFiles(photos: ReferencePhoto[]): Promise<{ name: string; blob: Blob }[]> {
  const out: { name: string; blob: Blob }[] = [];
  for (const [i, p] of photos.slice(0, 4).entries()) {
    const blob = await photoBlob(p.id);
    if (!blob) continue;
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    out.push({ name: `reference_${i + 1}.jpg`, blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }) });
  }
  return out;
}

export async function comfyBundle(m: ControlMaps, photos: ReferencePhoto[], opts: ComfyOptions, sceneName: string): Promise<{ zip: Blob; files: Record<string, Blob>; workflow: ReturnType<typeof buildWorkflow> }> {
  const refs = await referenceFiles(photos);
  const o = safeOptions({ ...opts, references: refs.map((r) => r.name) });
  const workflow = buildWorkflow(o);
  const files: Record<string, Blob> = { 'rgb.png': m.rgb, 'depth.png': m.depth, 'canny.png': m.canny, 'normal.png': m.normal, 'albedo.png': m.albedo, 'object_id.png': m.objectId };
  for (const r of refs) files[r.name] = r.blob;
  const names = [...Object.keys(files), 'object_id.json', 'workflow_api.json', 'constraints.json', 'comfy_run.py', 'colab.ipynb', 'README.md'];
  const entries: ZipEntry[] = [];
  for (const [name, blob] of Object.entries(files)) entries.push({ name, data: await bytes(blob) });
  entries.push(
    { name: 'object_id.json', data: JSON.stringify({ scene: sceneName, width: m.width, height: m.height, background: [0, 0, 0], objects: m.legend }, null, 2) },
    { name: 'workflow_api.json', data: JSON.stringify(workflow, null, 2) },
    { name: 'constraints.json', data: JSON.stringify(constraints(o), null, 2) },
    { name: 'comfy_run.py', data: RUN_SCRIPT },
    { name: 'colab.ipynb', data: colabNotebook(o.preset) },
    { name: 'README.md', data: comfyReadme(o, names) },
  );
  return { zip: zip(entries), files, workflow };
}
