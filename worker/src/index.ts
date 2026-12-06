/**
 * Phase-2 Cloudflare Worker scaffold. Routes return 501 until implemented.
 * Deploy: cd worker && npx wrangler deploy
 */
export interface Env {
  ALLOWED_ORIGIN: string;
  DATASET_BASE: string;
  GEMINI_API_KEY?: string;
  PROJECTS?: { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void> };
}

const cors = (env: Env) => ({
  'access-control-allow-origin': env.ALLOWED_ORIGIN,
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
  'access-control-allow-headers': 'content-type',
});

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(env) });

    if (url.pathname.startsWith('/api/assets/')) {
      // Only metadata is proxied by default; model/photo proxying must stay
      // behind the same licence opt-in as the client.
      const path = url.pathname.slice('/api/assets/'.length);
      if (!/^data\/(manifest|catalog-\d+)\.json$/.test(path)) return new Response('forbidden', { status: 403, headers: cors(env) });
      const res = await fetch(`${env.DATASET_BASE}/${path}`, { cf: { cacheTtl: 86400, cacheEverything: true } } as RequestInit);
      return new Response(res.body, { status: res.status, headers: { ...cors(env), 'content-type': 'application/json' } });
    }

    if (url.pathname === '/api/recognize/gemini' && req.method === 'POST') {
      return new Response(JSON.stringify({ error: 'not implemented (phase 2)' }), { status: 501, headers: cors(env) });
    }

    const m = url.pathname.match(/^\/api\/projects\/([\w-]+)$/);
    if (m && env.PROJECTS) {
      if (req.method === 'PUT') {
        await env.PROJECTS.put(m[1], await req.text());
        return new Response(null, { status: 204, headers: cors(env) });
      }
      const v = await env.PROJECTS.get(m[1]);
      return v ? new Response(v, { headers: { ...cors(env), 'content-type': 'application/json' } }) : new Response('not found', { status: 404, headers: cors(env) });
    }
    return new Response('not found', { status: 404, headers: cors(env) });
  },
};
