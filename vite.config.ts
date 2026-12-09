import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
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
