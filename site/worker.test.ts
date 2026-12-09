import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './worker';

const assets = { fetch: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) };
const KEY = 'AIzaTestKey_0123456789abcdef';
const body = JSON.stringify({ input: [{ type: 'text', text: 'Image 1' }, { type: 'image', mime_type: 'image/jpeg', data: 'SRC' }, { type: 'text', text: 'p' }], response_format: { type: 'image', aspect_ratio: '16:9', image_size: '1K' } });
const post = (url: string, headers: Record<string, string> = {}, b = body) => new Request(url, { method: 'POST', body: b, headers: { 'content-type': 'application/json', ...headers } });

afterEach(() => vi.unstubAllGlobals());

describe('site worker: AI Render relay (bring your own key)', () => {
  it('reports its config, with no key of its own', async () => {
    const res = await worker.fetch(new Request('https://diyhome.example.com/api/ai-render/config'), { ASSETS: assets });
    expect(await res.json()).toEqual({ enabled: true, model: 'gemini-nano-banana-3', apiStyle: 'interactions', mock: false, visionModel: 'gemini-3.8-flash', visionModels: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'] });
  });

  it('passes the visitor’s key on to Google with the configured model', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"steps":[]}', { headers: { 'content-type': 'application/json' } });
    });
    const res = await worker.fetch(post('https://diyhome.example.com/api/ai-render', { 'x-goog-api-key': KEY }), { ASSETS: assets, NANO_BANANA_API_REVISION: '2026-05-20' });
    expect(res.status).toBe(200);
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
    const h = calls[0].init.headers as Record<string, string>;
    expect(h['x-goog-api-key']).toBe(KEY);
    expect(h['api-revision']).toBe('2026-05-20');
    const sent = JSON.parse(calls[0].init.body as string);
    expect(sent.model).toBe('gemini-nano-banana-3');
    expect(sent.input).toHaveLength(3);
  });

  it('asks for a key when the request has none, and refuses a malformed one', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const none = await worker.fetch(post('http://localhost:8787/api/ai-render'), { ASSETS: assets });
    expect(none.status).toBe(401);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('no-key');
    expect((await worker.fetch(post('http://localhost:8787/api/ai-render', { 'x-goog-api-key': 'short key!' }), { ASSETS: assets })).status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a body that picks its own model', async () => {
    const res = await worker.fetch(post('http://localhost:8787/api/ai-render', { 'x-goog-api-key': KEY }, '{"input":[],"model":"pricey"}'), { ASSETS: assets });
    expect(res.status).toBe(400);
  });

  it('calls generateContent with the model in the URL', async () => {
    let url = '';
    vi.stubGlobal('fetch', async (u: string) => ((url = u), new Response('{}')));
    await worker.fetch(post('http://localhost:8787/api/ai-render', { 'x-goog-api-key': KEY }), { ASSETS: assets, NANO_BANANA_API_STYLE: 'generateContent', NANO_BANANA_MODEL: 'gemini-3-pro-image-preview' });
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro-image-preview:generateContent');
  });

  it('refuses cross-origin calls and oversized bodies', async () => {
    const cross = post('https://diyhome.example.com/api/ai-render', { origin: 'https://evil.example', 'x-goog-api-key': KEY });
    expect((await worker.fetch(cross, { ASSETS: assets })).status).toBe(403);
    const big = post('http://localhost:8787/api/ai-render', { 'content-length': String(40 * 2 ** 20), 'x-goog-api-key': KEY });
    expect((await worker.fetch(big, { ASSETS: assets })).status).toBe(413);
  });

  it('answers at once and carries a Google error in the body (no Cloudflare 524 on slow answers)', async () => {
    vi.stubGlobal('fetch', async () => new Response('{"error":{"code":400,"message":"bad schema","status":"INVALID_ARGUMENT"}}', { status: 400 }));
    const res = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY }), { ASSETS: assets });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-ai-relay')).toBe('stream');
    expect(JSON.parse(await res.text())).toEqual({ error: { code: 400, message: 'bad schema', status: 'INVALID_ARGUMENT', http_status: 400 } });
    vi.stubGlobal('fetch', async () => new Response('[{"error":{"code":400,"message":"API key not valid."}}]', { status: 400 }));
    const wrapped = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY }), { ASSETS: assets });
    expect(JSON.parse(await wrapped.text()).error).toEqual({ code: 400, message: 'API key not valid.', http_status: 400 });
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    const down = await worker.fetch(post('http://localhost:8787/api/ai-render', { 'x-goog-api-key': KEY }), { ASSETS: assets });
    expect(JSON.parse(await down.text()).error.http_status).toBe(502);
  });

  it('keeps the connection alive with blanks while Google works, then passes the answer', async () => {
    vi.useFakeTimers();
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => (answer = r)));
    const res = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY }), { ASSETS: assets });
    const reading = res.text();
    await vi.advanceTimersByTimeAsync(25_000);
    answer(new Response('{"output_text":"{}"}'));
    vi.useRealTimers();
    const text = await reading;
    expect(text.startsWith('  ')).toBe(true);
    expect(JSON.parse(text)).toEqual({ output_text: '{}' });
  });

  it('relays AI Enhance photo analysis with the vision model', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response('{"output_text":"{}"}')));
    const res = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY }), { ASSETS: assets });
    expect(res.headers.get('x-ai-render-model')).toBe('gemini-3.8-flash');
    expect(JSON.parse(calls[0].init.body as string).model).toBe('gemini-3.8-flash');
    const mock = await worker.fetch(post('http://localhost:8787/api/ai-vision'), { ASSETS: assets, AI_RENDER_MOCK: '1' });
    expect(await mock.json()).toEqual({ output_text: '{"mock":true}' });
  });

  it('lets AI Enhance pick an allow-listed vision model and refuses others', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response('{"output_text":"{}"}')));
    const res = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY, 'x-ai-vision-model': 'gemini-3.6-flash' }), { ASSETS: assets });
    expect(res.headers.get('x-ai-render-model')).toBe('gemini-3.6-flash');
    expect(JSON.parse(calls[0].init.body as string).model).toBe('gemini-3.6-flash');
    const bad = await worker.fetch(post('http://localhost:8787/api/ai-vision', { 'x-goog-api-key': KEY, 'x-ai-vision-model': 'gemini-4-carbon' }), { ASSETS: assets });
    expect(bad.status).toBe(400);
    expect(calls).toHaveLength(1);
    // the image route ignores the header: it always uses NANO_BANANA_MODEL
    await worker.fetch(post('http://localhost:8787/api/ai-render', { 'x-goog-api-key': KEY, 'x-ai-vision-model': 'gemini-3.6-flash' }), { ASSETS: assets });
    expect(JSON.parse(calls[1].init.body as string).model).toBe('gemini-nano-banana-3');
    const custom = await worker.fetch(new Request('http://localhost:8787/api/ai-render/config'), { ASSETS: assets, VISION_MODEL: 'gemini-3.6-flash', VISION_MODELS: 'gemini-3.8-flash, BAD ID' });
    expect(((await custom.json()) as { visionModels: string[] }).visionModels).toEqual(['gemini-3.6-flash', 'gemini-3.8-flash']);
  });

  it('mock mode answers with Image 1 and needs no key', async () => {
    const res = await worker.fetch(post('http://localhost:8787/api/ai-render'), { ASSETS: assets, AI_RENDER_MOCK: '1' });
    const j = (await res.json()) as { steps: { content: { type: string; data?: string }[] }[] };
    expect(j.steps[0].content.find((c) => c.type === 'image')?.data).toBe('SRC');
  });
});

describe('site worker: static files', () => {
  it('answers a missing code or dataset file with 404, not the SPA page', async () => {
    for (const path of ['/assets/PhotoReferenceStudio-old.js', '/ikea/raw/00/0000/model.glb']) {
      const res = await worker.fetch(new Request(`https://diyhome.example.com${path}`), { ASSETS: assets });
      expect(res.status).toBe(404);
    }
    // app routes still get the SPA page
    const page = await worker.fetch(new Request('https://diyhome.example.com/some/route'), { ASSETS: assets });
    expect(page.status).toBe(200);
  });
});
