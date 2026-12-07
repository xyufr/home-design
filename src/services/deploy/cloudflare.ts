import { t } from '../../i18n';
/**
 * Cloudflare deployment hooks (phase 2).
 *
 * Phase 1 is a static SPA: `npm run build` → `dist/` can be served by
 * Cloudflare Pages as-is. The optional Worker in /worker adds:
 *   - GET  /api/assets/*            cached proxy for allow-listed dataset files
 *   - POST /api/recognize/gemini    server-side Gemini call (keeps the key secret)
 *   - PUT/GET /api/projects/:id     optional cloud save (KV / R2)
 *
 * Set VITE_WORKER_URL at build time to enable these features.
 */
export function workerEndpoint(): string | null {
  const url = import.meta.env.VITE_WORKER_URL as string | undefined;
  return url ? url.replace(/\/$/, '') : null;
}

export interface CloudProjectStore {
  save(id: string, json: string): Promise<void>;
  load(id: string): Promise<string | null>;
}

export function cloudProjectStore(): CloudProjectStore | null {
  const base = workerEndpoint();
  if (!base) return null;
  return {
    async save(id, json) {
      const res = await fetch(`${base}/api/projects/${encodeURIComponent(id)}`, { method: 'PUT', body: json, headers: { 'content-type': 'application/json' } });
      if (!res.ok) throw new Error(t('cloud.saveFailed', { status: res.status }));
    },
    async load(id) {
      const res = await fetch(`${base}/api/projects/${encodeURIComponent(id)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(t('cloud.loadFailed', { status: res.status }));
      return res.text();
    },
  };
}
