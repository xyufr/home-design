import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Dev-only endpoint used by `/?generate-thumbnails` to persist rendered WebP icons to public/thumbnails/<category>/. */
const ALLOWED_THUMB_CATEGORIES = new Set(['furniture', 'openings', 'floors']);

function thumbnailSaverPlugin(): Plugin {
  return {
    name: 'furniture-thumbnail-saver',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/save-thumbnail', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              category?: string;
              id?: string;
              dataUrl?: string;
            };
            const category = body.category ?? 'furniture';
            if (!ALLOWED_THUMB_CATEGORIES.has(category)) {
              res.statusCode = 400;
              res.end('Invalid category');
              return;
            }
            if (!body.id || !/^[a-z0-9-]+$/i.test(body.id)) {
              res.statusCode = 400;
              res.end('Invalid id');
              return;
            }
            const prefix = 'data:image/webp;base64,';
            if (!body.dataUrl || !body.dataUrl.startsWith(prefix)) {
              res.statusCode = 400;
              res.end('Expected WebP data URL');
              return;
            }
            const dir = resolve(process.cwd(), 'public/thumbnails', category);
            mkdirSync(dir, { recursive: true });
            const buf = Buffer.from(body.dataUrl.slice(prefix.length), 'base64');
            writeFileSync(resolve(dir, `${body.id}.webp`), buf);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, category, id: body.id, bytes: buf.length }));
          } catch (e) {
            res.statusCode = 500;
            res.end((e as Error).message);
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), thumbnailSaverPlugin()],
  // AI Render calls the site Worker (site/worker.ts): run `npx wrangler dev --port 8787` beside `npm run dev`
  server: { proxy: { '/api': 'http://localhost:8787' } },
  build: {
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
            { name: 'vendor-konva', test: /node_modules[\\/](konva|react-konva)[\\/]/, priority: 25 },
            { name: 'vendor-r3f', test: /node_modules[\\/](@react-three|troika|three-stdlib|maath|camera-controls)[\\/]/, priority: 20 },
            // only core WebGL three.js goes into the eager chunk; three/webgpu, three/tsl,
            // GLTFExporter, HDRLoader, EXRLoader stay in their lazy chunks
            { name: 'vendor-three', test: /node_modules[\\/]three[\\/]build[\\/]three\.(module|core)/, priority: 22 },
          ],
        },
      },
    },
  },
});
