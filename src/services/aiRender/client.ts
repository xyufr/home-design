import { buildRequestBody, buildVisionBody, errorMessage, parseResponse, parseVisionJson, type AiRenderConfig, type GenerateRequest, type VisionRequest } from './protocol';

/**
 * Browser side of AI Render: talks only to this site's own Worker
 * (`/api/ai-render`, site/worker.ts), which relays to Google. The visitor's
 * own Google API key lives in this browser's localStorage only and goes with
 * each request as a header; the server never keeps it. In development Vite proxies /api to `wrangler dev` on :8787.
 */

const BASE = '/api/ai-render';
/** a generation that has not answered in this long is given up */
export const REQUEST_TIMEOUT_MS = 5 * 60 * 1000;
export const API_KEY_KEY = 'ai-render-api-key';

export const savedApiKey = () => localStorage.getItem(API_KEY_KEY) ?? '';
export const saveApiKey = (v: string) => (v ? localStorage.setItem(API_KEY_KEY, v) : localStorage.removeItem(API_KEY_KEY));

export async function fetchConfig(signal?: AbortSignal): Promise<AiRenderConfig | null> {
  try {
    const res = await fetch(`${BASE}/config`, { signal, cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return null;
    return (await res.json()) as AiRenderConfig;
  } catch {
    return null;
  }
}

export interface Compressed {
  blob: Blob;
  base64: string;
  width: number;
  height: number;
}

/** longest side ≤ maxSide, re-encoded as JPEG: photos are sent at a size the model can use, not as taken */
export async function compressImage(src: Blob, maxSide: number, quality = 0.88): Promise<Compressed> {
  const bmp = await createImageBitmap(src);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const width = Math.max(1, Math.round(bmp.width * k));
  const height = Math.max(1, Math.round(bmp.height * k));
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d')!;
  // JPEG has no alpha: transparent pixels become white, not black
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
  return { blob, base64: await blobToBase64(blob), width, height };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

export function base64ToBlob(data: string, mimeType: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export class AiRenderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'AiRenderError';
  }
}

export interface GenerateResult {
  blob: Blob;
  mimeType: string;
  text: string;
  model: string;
}

/** one generation through the Worker; aborts with `signal` or after REQUEST_TIMEOUT_MS */
/** POSTs a body to the site Worker with the visitor's key; the parsed JSON answer, or an AiRenderError */
async function post(path: string, config: AiRenderConfig, payload: unknown, signal: AbortSignal, extra: Record<string, string> = {}): Promise<{ body: unknown; model: string | null }> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const both = AbortSignal.any([signal, timeout]);
  const headers: Record<string, string> = { 'content-type': 'application/json', ...extra };
  const key = savedApiKey();
  if (key && !config.mock) headers['x-goog-api-key'] = key;
  let res: Response;
  try {
    res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(payload), signal: both });
  } catch (e) {
    if (timeout.aborted && !signal.aborted) throw new AiRenderError('timeout', 504, 'timeout');
    throw e;
  }
  const text = await res.text().catch(() => '');
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // not JSON: a proxy or gateway page
  }
  // the Worker answers 200 at once and puts a Google error in the body ({error: {…, http_status}})
  const err = body && typeof body === 'object' ? (body as { error?: { code?: unknown; status?: unknown; http_status?: unknown } }).error : undefined;
  if (!res.ok || (err && typeof err === 'object')) {
    const status = typeof err?.http_status === 'number' ? err.http_status : res.ok ? (typeof err?.code === 'number' ? err.code : 502) : res.status;
    const code = err && typeof err === 'object' ? (err.code ?? err.status) : undefined;
    throw new AiRenderError(errorMessage(body) ?? (text.slice(0, 300) || res.statusText), status, code == null ? undefined : String(code));
  }
  return { body, model: res.headers.get('x-ai-render-model') };
}

export async function generate(config: AiRenderConfig, req: GenerateRequest, signal: AbortSignal): Promise<GenerateResult> {
  const { body, model } = await post(BASE, config, buildRequestBody(config.apiStyle, req), signal);
  const parsed = parseResponse(body);
  if (!parsed.image) {
    const why = parsed.blocked ? `blocked: ${parsed.blocked}` : parsed.text || 'no image in the answer';
    throw new AiRenderError(why, 422, parsed.blocked ? 'blocked' : 'no-image');
  }
  return { blob: base64ToBlob(parsed.image.data, parsed.image.mimeType), mimeType: parsed.image.mimeType, text: parsed.text, model: model ?? config.model };
}

/** AI Enhance: photo analysis by the vision model (/api/ai-vision); the answer's JSON */
/** Google is overloaded for a moment (503 "high demand", 504): worth trying again; quota (429) and bad requests are not */
export function isBusyError(e: unknown): boolean {
  if (!(e instanceof AiRenderError)) return false;
  return e.status === 503 || e.status === 504 || e.code === 'UNAVAILABLE' || /high demand|overloaded/i.test(e.message);
}

/** waits between tries when Google is busy */
export const BUSY_RETRY_MS = [5_000, 15_000, 30_000];

/** runs `fn` again after a pause while Google answers "busy"; stops at once when `signal` aborts */
export async function retryBusy<T>(fn: () => Promise<T>, signal: AbortSignal, onRetry?: (attempt: number, waitMs: number) => void, delays = BUSY_RETRY_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (signal.aborted || attempt >= delays.length || !isBusyError(e)) throw e;
      const wait = delays[attempt];
      onRetry?.(attempt + 1, wait);
      await new Promise<void>((resolve, reject) => {
        const id = setTimeout(() => {
          signal.removeEventListener('abort', stop);
          resolve();
        }, wait);
        function stop() {
          clearTimeout(id);
          reject(new DOMException('aborted', 'AbortError'));
        }
        signal.addEventListener('abort', stop, { once: true });
      });
    }
  }
}

const VISION_MODEL_KEY = 'ai-enhance-model';

/** the vision model picked in AI Enhance (this browser only), if the Worker still offers it */
export function savedVisionModel(config: AiRenderConfig | null | undefined): string {
  const fallback = config?.visionModel ?? 'gemini-3.8-flash';
  let saved = '';
  try {
    saved = localStorage.getItem(VISION_MODEL_KEY) || '';
  } catch {
    // storage blocked
  }
  return saved && config?.visionModels?.includes(saved) ? saved : fallback;
}

export function saveVisionModel(model: string) {
  try {
    localStorage.setItem(VISION_MODEL_KEY, model);
  } catch {
    // storage blocked
  }
}

export async function analyzeVision(config: AiRenderConfig, req: VisionRequest, signal: AbortSignal): Promise<{ json: unknown; model: string }> {
  const picked = savedVisionModel(config);
  const extra: Record<string, string> = picked !== config.visionModel ? { 'x-ai-vision-model': picked } : {};
  const { body, model } = await post('/api/ai-vision', config, buildVisionBody(config.apiStyle, req), signal, extra);
  try {
    return { json: parseVisionJson(body), model: model ?? config.visionModel ?? '' };
  } catch (e) {
    const parsed = parseResponse(body);
    throw new AiRenderError(parsed.blocked ? `blocked: ${parsed.blocked}` : `${(e as Error).message}${parsed.text ? `: ${parsed.text.slice(0, 200)}` : ''}`, 422, parsed.blocked ? 'blocked' : 'no-json');
  }
}
