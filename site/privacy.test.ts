import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

// The site keeps no visitor data on the server: no storage, no logs, no cloud save.
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const config = JSON.parse(strip(fs.readFileSync('wrangler.jsonc', 'utf8'))) as Record<string, unknown>;
const worker = strip(fs.readFileSync('site/worker.ts', 'utf8'));

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe('privacy: the server keeps no user data', () => {
  it('the Worker has no storage bindings and no log collection', () => {
    for (const k of ['kv_namespaces', 'r2_buckets', 'd1_databases', 'durable_objects', 'queues', 'analytics_engine_datasets', 'vectorize', 'hyperdrive', 'logpush', 'tail_consumers', 'observability']) {
      expect(config[k], k).toBeUndefined();
    }
  });

  it('the Worker holds no secret of its own and logs nothing', () => {
    expect(worker).not.toMatch(/console\.\w+\(/);
    expect(worker).not.toMatch(/caches\.|\.put\(/);
    expect(JSON.stringify(config.vars)).not.toMatch(/key|token|secret/i);
  });

  it('the page sends projects and photos nowhere but this browser (no cloud save, no server-side Gemini)', () => {
    for (const f of files('src')) {
      const s = fs.readFileSync(f, 'utf8');
      expect(s, f).not.toMatch(/\/api\/projects|\/api\/recognize|VITE_WORKER_URL/);
    }
  });

  it('the Google API key is only sent to this site’s own relay, never to another host', () => {
    for (const f of files('src')) {
      const s = fs.readFileSync(f, 'utf8');
      if (!/x-goog-api-key/.test(s)) continue;
      expect(f).toMatch(/services[\\/]aiRender[\\/]client\.ts$/);
      expect(s).toMatch(/const BASE = '\/api\/ai-render'/);
    }
  });
});
