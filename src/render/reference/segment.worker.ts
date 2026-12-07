/// <reference lib="webworker" />
import type * as Transformers from '@huggingface/transformers';

/**
 * Browser AI for the Photo Reference Studio, off the main thread:
 *  - image segmentation (Transformers.js + ONNX Runtime Web): finds sofa,
 *    floor, wall, cabinet, counter, glass… in a reference photo
 *  - zero-shot material recognition of a region (CLIP)
 * Models are free and open, downloaded once from the Hugging Face hub and
 * kept in the browser's cache. WebGPU when the browser has it, else WASM.
 * Nothing leaves the browser.
 *
 * Transformers.js and ONNX Runtime Web come from the jsDelivr CDN at the
 * pinned version (free, CORS-enabled): bundling them would put a 27 MB wasm
 * file in dist/, over Cloudflare's 25 MiB per-asset limit. The npm package
 * is only used for its types.
 */
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';

let lib: Promise<typeof Transformers> | null = null;
function transformers(): Promise<typeof Transformers> {
  if (!lib) {
    lib = (import(/* @vite-ignore */ TRANSFORMERS_URL) as Promise<typeof Transformers>).then((t) => {
      t.env.allowLocalModels = false;
      return t;
    });
    lib.catch(() => (lib = null));
  }
  return lib;
}

type Seg = Awaited<ReturnType<typeof loadSeg>>;
const segs = new Map<string, Promise<Seg>>();
let clip: Promise<Awaited<ReturnType<typeof loadClip>>> | null = null;

async function hasWebGpu() {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!gpu && !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

function progress(id: number) {
  return (p: { status?: string; file?: string; progress?: number }) => {
    if (p.status === 'progress' || p.status === 'download' || p.status === 'ready') postMessage({ type: 'progress', id, file: p.file ?? '', progress: p.progress ?? null, status: p.status });
  };
}

async function loadSeg(model: string, id: number) {
  const { pipeline } = await transformers();
  const gpu = await hasWebGpu();
  try {
    return { run: await pipeline('image-segmentation', model, { device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp32' : 'q8', progress_callback: progress(id) }), device: gpu ? 'webgpu' : 'wasm' };
  } catch (e) {
    if (!gpu) throw e;
    // some operators have no WebGPU kernel: WASM always works
    return { run: await pipeline('image-segmentation', model, { device: 'wasm', dtype: 'q8', progress_callback: progress(id) }), device: 'wasm' };
  }
}

async function loadClip(id: number) {
  const { pipeline } = await transformers();
  const gpu = await hasWebGpu();
  return pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32', { device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp32' : 'q8', progress_callback: progress(id) });
}

interface PixelsMsg {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data as { type: 'segment'; id: number; model: string; pixels: PixelsMsg } | { type: 'classify'; id: number; pixels: PixelsMsg; labels: string[] };
  try {
    if (msg.type === 'segment') {
      let p = segs.get(msg.model);
      if (!p) {
        p = loadSeg(msg.model, msg.id);
        segs.set(msg.model, p);
        p.catch(() => segs.delete(msg.model));
      }
      const { run, device } = await p;
      const { RawImage } = await transformers();
      postMessage({ type: 'progress', id: msg.id, status: 'running', file: '', progress: null });
      const t0 = performance.now();
      const img = new RawImage(msg.pixels.data, msg.pixels.width, msg.pixels.height, 4).rgb();
      const out = (await run(img)) as unknown as { label: string | null; score: number | null; mask: Transformers.RawImage }[];
      const segments = out.map((s) => {
        // masks come at the input size, one channel
        const m = s.mask;
        const data = new Uint8Array(m.width * m.height);
        const ch = m.channels;
        for (let i = 0; i < data.length; i++) data[i] = m.data[i * ch] > 127 ? 1 : 0;
        return { label: s.label ?? '', score: s.score ?? 1, width: m.width, height: m.height, mask: data };
      });
      postMessage({ type: 'result', id: msg.id, segments, device, ms: performance.now() - t0 }, { transfer: segments.map((s) => s.mask.buffer) });
    } else {
      clip ??= loadClip(msg.id);
      const run = await clip;
      const { RawImage } = await transformers();
      const img = new RawImage(msg.pixels.data, msg.pixels.width, msg.pixels.height, 4).rgb();
      const out = (await run(img, msg.labels, { hypothesis_template: 'a close-up photo of {}' })) as { label: string; score: number }[];
      postMessage({ type: 'result', id: msg.id, scores: out });
    }
  } catch (err) {
    postMessage({ type: 'error', id: msg.id, message: String((err as Error)?.message ?? err) });
  }
};
