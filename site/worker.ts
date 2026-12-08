/**
 * Site Worker for diyhome: serves the SPA's static assets.
 *
 * /ikea/* is the local copy of the IKEA dataset (scripts/fetch-ikea.mjs); a
 * missing file there is a 404, not the SPA page the asset fallback would give.
 */
interface Env {
  ASSETS: { fetch(req: Request | string): Promise<Response> };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const res = await env.ASSETS.fetch(req);
    const missing = url.pathname.startsWith('/ikea/') && (res.headers.get('content-type') || '').includes('text/html');
    return missing ? new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } }) : res;
  },
};
