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
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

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

type Pipe = ((...args: unknown[]) => Promise<unknown>) & { dispose?: () => Promise<void> };
type Loaded = { run: Pipe; device: 'webgpu' | 'wasm' };

const segs = new Map<string, Promise<Loaded>>();
let clip: Promise<Loaded> | null = null;

/**
 * Set once WebGPU has failed in this worker, e.g. "[Device] is lost" while
 * Render Studio's path tracer holds most of the GPU: from then on every
 * model runs on WASM, which is slower but always works.
 */
let gpuFailed = false;

async function hasWebGpu() {
  if (gpuFailed) return false;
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

/** a pipeline on WebGPU when the browser has it, else (or when WebGPU fails to build it) on WASM */
async function load(task: 'image-segmentation' | 'zero-shot-image-classification', model: string, id: number): Promise<Loaded> {
  const { pipeline } = await transformers();
  // segmentation stays full precision on WASM: the 8-bit DETR misses most objects (and fp32 is the file WebGPU already cached)
  const wasmType = task === 'image-segmentation' ? 'fp32' : 'q8';
  const wasm = async (): Promise<Loaded> => ({ run: (await pipeline(task, model, { device: 'wasm', dtype: wasmType, progress_callback: progress(id) })) as unknown as Pipe, device: 'wasm' });
  if (!(await hasWebGpu())) return wasm();
  try {
    return { run: (await pipeline(task, model, { device: 'webgpu', dtype: 'fp32', progress_callback: progress(id) })) as unknown as Pipe, device: 'webgpu' };
  } catch {
    // some operators have no WebGPU kernel
    gpuFailed = true;
    return wasm();
  }
}

/** raised when a WebGPU run fails: the page restarts the worker on WASM and sends the request again */
class GpuLost extends Error {}

/**
 * Runs a cached pipeline. A failure on WebGPU (the device can be lost in the
 * middle of a run, e.g. "[Device] is lost" while the path tracer holds the
 * GPU) leaves ONNX Runtime unusable in this worker, WASM sessions included,
 * so it is reported as GpuLost and the page starts a fresh, WASM-only worker.
 */
async function runWith(get: () => Promise<Loaded>, args: unknown[]): Promise<{ out: unknown; device: string }> {
  const loaded = await get();
  try {
    return { out: await loaded.run(...args), device: loaded.device };
  } catch (e) {
    if (loaded.device !== 'webgpu') throw e;
    gpuFailed = true;
    throw new GpuLost(String((e as Error)?.message ?? e));
  }
}

function segPipe(model: string, id: number) {
  let p = segs.get(model);
  if (!p) {
    p = load('image-segmentation', model, id);
    segs.set(model, p);
    p.catch(() => segs.delete(model));
  }
  return p;
}

function clipPipe(id: number) {
  if (!clip) {
    clip = load('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32', id);
    clip.catch(() => (clip = null));
  }
  return clip;
}

interface PixelsMsg {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

self.onmessage = async (e: MessageEvent) => {
  // sent by the page before any request: a worker started after a lost GPU stays on WASM
  if ((e.data as { type?: string }).type === 'config') {
    gpuFailed = !!(e.data as { wasmOnly?: boolean }).wasmOnly;
    return;
  }
  const msg = e.data as { type: 'segment'; id: number; model: string; pixels: PixelsMsg } | { type: 'classify'; id: number; pixels: PixelsMsg; labels: string[]; template?: string };
  try {
    if (msg.type === 'segment') {
      const loaded = await segPipe(msg.model, msg.id);
      const { RawImage } = await transformers();
      postMessage({ type: 'progress', id: msg.id, status: 'running', file: '', progress: null, device: loaded.device });
      const t0 = performance.now();
      const img = new RawImage(msg.pixels.data, msg.pixels.width, msg.pixels.height, 4).rgb();
      const res = await runWith(() => segPipe(msg.model, msg.id), [img]);
      const device = res.device;
      const out = res.out as { label: string | null; score: number | null; mask: Transformers.RawImage }[];
      const segments = out.map((s) => {
        // masks come at the input size, one channel; keep 0..255 so upscaling can interpolate smoothly
        const m = s.mask;
        const data = new Uint8Array(m.width * m.height);
        const ch = m.channels;
        for (let i = 0; i < data.length; i++) data[i] = m.data[i * ch];
        return { label: s.label ?? '', score: s.score ?? 1, width: m.width, height: m.height, mask: data };
      });
      postMessage({ type: 'result', id: msg.id, segments, device, ms: performance.now() - t0 }, { transfer: segments.map((s) => s.mask.buffer) });
    } else {
      const loaded = await clipPipe(msg.id);
      const { RawImage } = await transformers();
      postMessage({ type: 'progress', id: msg.id, status: 'running', file: '', progress: null, device: loaded.device });
      const img = new RawImage(msg.pixels.data, msg.pixels.width, msg.pixels.height, 4).rgb();
      const res = await runWith(() => clipPipe(msg.id), [img, msg.labels, { hypothesis_template: msg.template ?? 'a close-up photo of {}' }]);
      const out = res.out as { label: string; score: number }[];
      postMessage({ type: 'result', id: msg.id, scores: out });
    }
  } catch (err) {
    postMessage({ type: 'error', id: msg.id, message: String((err as Error)?.message ?? err), gpuLost: err instanceof GpuLost });
  }
};
