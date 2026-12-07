/**
 * Site Worker for diyhome: puts the whole SPA behind one access key.
 *
 * - The access key is the ACCESS_KEY secret (wrangler secret put ACCESS_KEY).
 *   Without it, or if it is shorter than 4 characters, nobody can sign in.
 * - POST /api/session {key} sets a signed session cookie; DELETE clears it.
 * - The cookie is "<expiry>.<HMAC-SHA256(expiry)>", keyed by ACCESS_KEY, so no
 *   storage is needed. Changing ACCESS_KEY signs everyone out.
 * - Signed-out page loads get the login page; other requests get 401.
 * - /ikea/* is the local copy of the IKEA dataset (scripts/fetch-ikea.mjs),
 *   served to signed-in users only; a missing file is a 404, not the SPA page.
 */
interface Env {
  ASSETS: { fetch(req: Request | string): Promise<Response> };
  ACCESS_KEY?: string;
}

const COOKIE = '__Host-diyhome';
const MAX_AGE = 365 * 86400;
const PUBLIC = /^\/(auth\/[\w.-]+|favicon\.svg)$/;
const enc = new TextEncoder();

const configured = (env: Env) => !!env.ACCESS_KEY && env.ACCESS_KEY.length >= 4;

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));

const hmacKey = (env: Env) =>
  crypto.subtle.importKey('raw', enc.encode('diyhome-session|' + env.ACCESS_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function issue(env: Env): Promise<string> {
  const exp = String(Date.now() + MAX_AGE * 1000);
  return exp + '.' + hex(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(exp)));
}

async function signedIn(req: Request, env: Env): Promise<boolean> {
  if (!configured(env)) return false;
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{13,})\\.([a-f0-9]{64})(?:;|$)`).exec(req.headers.get('Cookie') || '');
  if (!m || Number(m[1]) <= Date.now()) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(env), unhex(m[2]), enc.encode(m[1]));
}

async function keyMatches(given: string, env: Env): Promise<boolean> {
  const hash = (v: string) => crypto.subtle.digest('SHA-256', enc.encode(v));
  const [a, b] = await Promise.all([hash(given), hash(env.ACCESS_KEY!)]);
  return (crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }).timingSafeEqual(a, b);
}

const json = (body: unknown, status = 200, cookie?: string) => {
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' });
  if (cookie !== undefined) headers.set('set-cookie', `${COOKIE}=${cookie}; Max-Age=${cookie ? MAX_AGE : 0}; Path=/; HttpOnly; Secure; SameSite=Lax`);
  return new Response(JSON.stringify(body), { status, headers });
};

async function session(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.method === 'GET') return json({ signedIn: await signedIn(req, env) });
  if (req.headers.get('Origin') !== url.origin) return json({ error: 'forbidden' }, 403);
  if (req.method === 'DELETE') return json({ ok: true }, 200, '');
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!configured(env)) return json({ error: 'not_configured' }, 503);
  let key = '';
  try {
    key = String(((await req.json()) as { key?: unknown }).key ?? '');
  } catch {
    /* empty or invalid body: treated as a wrong key */
  }
  if (!key || !(await keyMatches(key, env))) return json({ error: 'invalid_key' }, 401);
  return json({ ok: true }, 200, await issue(env));
}

async function loginPage(env: Env, url: URL): Promise<Response> {
  const page = await env.ASSETS.fetch(new Request(new URL('/auth/login', url)));
  return new Response(page.body, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    },
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/session') return session(req, env, url);
    if (PUBLIC.test(url.pathname)) return env.ASSETS.fetch(req);
    if (await signedIn(req, env)) {
      const res = await env.ASSETS.fetch(req);
      const missing = url.pathname.startsWith('/ikea/') && (res.headers.get('content-type') || '').includes('text/html');
      return missing ? new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } }) : res;
    }
    const page = (req.method === 'GET' || req.method === 'HEAD') && (req.headers.get('Accept') || '').includes('text/html');
    return page ? loginPage(env, url) : new Response('unauthorized', { status: 401, headers: { 'cache-control': 'no-store' } });
  },
};
