/**
 * Site Worker for diyhome: serves the SPA's static assets, and relays AI
 * Render requests to the Nano Banana image API.
 *
 * /ikea/* is the local copy of the IKEA dataset (scripts/fetch-ikea.mjs); a
 * missing file there, or under /assets/, is a 404, not the SPA page the asset
 * fallback would give.
 *
 * AI Render (src/services/aiRender):
 *   GET  /api/ai-render/config   model, request style, whether it is set up (no secrets)
 *   POST /api/ai-render          body built by the page (protocol.ts), relayed to Google
 *   POST /api/ai-vision          AI Enhance: photo analysis with the vision model (JSON answer)
 *
 * Bring your own key: every visitor types their own Google API key in the
 * page (kept in their browser's localStorage only) and it comes with each
 * request in the `x-goog-api-key` header. The Worker holds no API key of its
 * own, passes the visitor's straight on to Google, and never stores or logs
 * it. Each generation is billed by Google to that visitor's key (no free tier
 * for gemini-nano-banana-3).
 * Settings: vars NANO_BANANA_MODEL, NANO_BANANA_ENDPOINT, NANO_BANANA_API_STYLE,
 * NANO_BANANA_API_REVISION (wrangler.jsonc). No secrets: the Worker holds no
 * key and no password of its own.
 * The Worker fits Cloudflare's free plan: it streams the request and the
 * answer through without parsing the images.
 */
import type { AiRenderConfig, ApiStyle } from '../src/services/aiRender/protocol';

interface Env {
  ASSETS: { fetch(req: Request | string): Promise<Response> };
  NANO_BANANA_MODEL?: string;
  NANO_BANANA_ENDPOINT?: string;
  NANO_BANANA_API_STYLE?: string;
  NANO_BANANA_API_REVISION?: string;
  /** AI Enhance vision model (photo analysis, structured JSON), default gemini-3.8-flash */
  VISION_MODEL?: string;
  /** comma-separated: the vision models a visitor may pick (the default is always allowed) */
  VISION_MODELS?: string;
  /** "1": answer with Image 1 instead of calling the API (free, for testing the flow) */
  AI_RENDER_MOCK?: string;
  /** "0" turns the route off */
  AI_RENDER_ENABLED?: string;
  /** largest request body in bytes (default 30 MB) */
  AI_RENDER_MAX_BYTES?: string;
}

const DEFAULT_MODEL = 'gemini-nano-banana-3';
const DEFAULT_VISION_MODEL = 'gemini-3.8-flash';
/** Gemini models with image input, structured output and a free tier (Google's model pages, checked 2026-12-09) */
const DEFAULT_VISION_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{1,63}$/;
const DEFAULT_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });

const isLocalHost = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');

function visionModels(env: Env): string[] {
  const main = (env.VISION_MODEL || DEFAULT_VISION_MODEL).trim();
  const listed = env.VISION_MODELS ? env.VISION_MODELS.split(',').map((m) => m.trim()).filter((m) => MODEL_ID.test(m)) : DEFAULT_VISION_MODELS;
  return [main, ...listed.filter((m) => m !== main)];
}

function settings(env: Env) {
  const style: ApiStyle = env.NANO_BANANA_API_STYLE === 'generateContent' ? 'generateContent' : 'interactions';
  return {
    model: (env.NANO_BANANA_MODEL || DEFAULT_MODEL).trim(),
    visionModel: (env.VISION_MODEL || DEFAULT_VISION_MODEL).trim(),
    visionModels: visionModels(env),
    endpoint: (env.NANO_BANANA_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/+$/, ''),
    style,
    revision: env.NANO_BANANA_API_REVISION?.trim() || '',
    mock: env.AI_RENDER_MOCK === '1' || env.AI_RENDER_MOCK === 'true',
  };
}

function config(env: Env): AiRenderConfig {
  const s = settings(env);
  const off = env.AI_RENDER_ENABLED === '0' || env.AI_RENDER_ENABLED === 'false';
  const reason = off ? 'disabled' : undefined;
  return { enabled: !reason, reason, model: s.model, apiStyle: s.style, mock: s.mock, visionModel: s.visionModel, visionModels: s.visionModels };
}

async function aiRender(req: Request, env: Env, url: URL, vision = false, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const c = config(env);
  if (!c.enabled) return json({ error: { message: `AI Render is not set up on this server (${c.reason})`, code: c.reason } }, 503);
  // same-origin only (the dev server's proxy counts on a local host)
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== url.host && !(isLocalHost(url.hostname) && isLocalHost(new URL(origin).hostname))) {
    return json({ error: { message: 'cross-origin requests are not accepted' } }, 403);
  }
  const max = Number(env.AI_RENDER_MAX_BYTES) || 30 * 2 ** 20;
  const length = Number(req.headers.get('content-length') || 0);
  if (length > max) return json({ error: { message: `request too large (${(length / 2 ** 20).toFixed(1)} MB > ${(max / 2 ** 20).toFixed(0)} MB)` } }, 413);

  const s = settings(env);
  // AI Enhance's photo analysis uses the vision model; mock: the page builds a sample analysis itself
  if (s.mock) return vision ? json({ output_text: '{"mock":true}' }, 200, { 'x-ai-render-model': 'mock' }) : mockAnswer(req, s.style);
  // AI Enhance may pick another vision model, but only one on the allow-list
  const picked = vision ? (req.headers.get('x-ai-vision-model') || '').trim() : '';
  if (picked && !s.visionModels.includes(picked)) return json({ error: { message: `vision model not allowed: ${picked.slice(0, 64)}`, code: 'bad-model' } }, 400);
  const model = vision ? picked || s.visionModel : s.model;

  // the visitor's own key, used for this one call and nothing else
  const key = (req.headers.get('x-goog-api-key') || '').trim();
  if (!key) return json({ error: { message: 'no API key: enter your own Google API key in the AI Render panel', code: 'no-key' } }, 401);
  if (!/^[\w.-]{20,200}$/.test(key)) return json({ error: { message: 'the API key does not look like a Google API key', code: 'bad-key' } }, 400);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-goog-api-key': key };
  let target: string;
  let body: BodyInit | null;
  if (s.style === 'interactions') {
    target = `${s.endpoint}/interactions`;
    if (s.revision) headers['api-revision'] = s.revision;
    // the model is the server's choice: write it in, refuse a body that names one
    const text = await req.text();
    if (text.length > max) return json({ error: { message: 'request too large' } }, 413);
    if (!text.startsWith('{"') || /"model"\s*:/.test(text)) return json({ error: { message: 'malformed request body' } }, 400);
    body = `{"model":${JSON.stringify(model)},${text.slice(1)}`;
  } else {
    target = `${s.endpoint}/models/${encodeURIComponent(model)}:generateContent`;
    body = req.body;
  }
  return relay(fetch(target, { method: 'POST', headers, body, signal: req.signal }), model, ctx);
}

/** a blank sent this often keeps the connection alive while Google is still working */
const KEEP_ALIVE_MS = 10_000;

/**
 * Cloudflare drops a request (error 524) whose response has not started
 * within 100 s, and a large analysis or a 4K image can take Google longer.
 * So the answer starts at once (200, JSON) with a blank every few seconds,
 * which JSON ignores, then Google's body follows. A Google error becomes
 * `{"error": {..., "http_status": N}}` in that body: the page reads it there.
 */
function relay(upstream: Promise<Response>, model: string, ctx?: { waitUntil(p: Promise<unknown>): void }): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  const work = (async () => {
    const timer = setInterval(() => void writer.write(enc.encode(' ')).catch(() => undefined), KEEP_ALIVE_MS);
    let up: Response;
    try {
      up = await upstream;
    } catch (e) {
      clearInterval(timer);
      await writer.write(enc.encode(JSON.stringify({ error: { message: `could not reach the Gemini API: ${(e as Error).message}`, http_status: 502 } }))).catch(() => undefined);
      await writer.close().catch(() => undefined);
      return;
    }
    clearInterval(timer);
    if (!up.ok || !up.body) {
      const text = await up.text().catch(() => '');
      let error: Record<string, unknown> = { message: text.slice(0, 500) || up.statusText };
      try {
        // some endpoints wrap the error in an array: [{"error": {...}}]
        const parsed = JSON.parse(text) as unknown;
        const j = (Array.isArray(parsed) ? parsed[0] : parsed) as { error?: unknown };
        if (j.error && typeof j.error === 'object') error = j.error as Record<string, unknown>;
        else if (typeof j.error === 'string') error = { message: j.error };
      } catch {
        // not JSON: a gateway page
      }
      await writer.write(enc.encode(JSON.stringify({ error: { ...error, http_status: up.status } }))).catch(() => undefined);
      await writer.close().catch(() => undefined);
      return;
    }
    writer.releaseLock();
    await up.body.pipeTo(writable).catch(() => undefined);
  })();
  ctx?.waitUntil(work);
  return new Response(readable, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-ai-render-model': model, 'x-ai-relay': 'stream' } });
}

/** AI_RENDER_MOCK: Image 1 back as "the result", in the configured style's answer shape */
async function mockAnswer(req: Request, style: ApiStyle): Promise<Response> {
  let first: { mimeType: string; data: string } | null = null;
  try {
    const b = (await req.json()) as { input?: { type: string; mime_type?: string; data?: string }[]; contents?: { parts: { inlineData?: { mimeType: string; data: string } }[] }[] };
    const item = b.input?.find((x) => x.type === 'image' && x.data);
    if (item) first = { mimeType: item.mime_type || 'image/jpeg', data: item.data! };
    const part = b.contents?.[0]?.parts.find((p) => p.inlineData);
    if (part?.inlineData) first = part.inlineData;
  } catch {
    return json({ error: { message: 'malformed request body' } }, 400);
  }
  if (!first) return json({ error: { message: 'no input image' } }, 400);
  await new Promise((r) => setTimeout(r, 1500));
  const answer =
    style === 'interactions'
      ? { id: 'mock', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'mock result: Image 1 returned unchanged' }, { type: 'image', mime_type: first.mimeType, data: first.data }] }] }
      : { candidates: [{ content: { parts: [{ text: 'mock result: Image 1 returned unchanged' }, { inlineData: first }] }, finishReason: 'STOP' }] };
  return json(answer, 200, { 'x-ai-render-model': 'mock' });
}

export default {
  async fetch(req: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/ai-render/config' && req.method === 'GET') return json(config(env));
    if (url.pathname === '/api/ai-render' || url.pathname === '/api/ai-vision') {
      if (req.method !== 'POST') return json({ error: { message: 'method not allowed' } }, 405, { allow: 'POST' });
      return aiRender(req, env, url, url.pathname === '/api/ai-vision', ctx);
    }
    const res = await env.ASSETS.fetch(req);
    // a missing dataset file or code file (/assets/, e.g. from a page open on an older deploy) is a 404, not the SPA page
    const missing = (url.pathname.startsWith('/ikea/') || url.pathname.startsWith('/assets/')) && (res.headers.get('content-type') || '').includes('text/html');
    return missing ? new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } }) : res;
  },
};
