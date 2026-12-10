import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { saveProject } from './lib/projectIO';
import { cacheDb } from './lib/db';
import { useScene } from './store/sceneStore';
import './styles/app.css';

// After a new deploy, a page still open on the old version asks for code
// files that no longer exist. Save the project, then reload once onto the
// new version (not again within a minute, so a real outage cannot loop).
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('reloaded-for-update') || 0);
  if (Date.now() - last < 60_000) return;
  e.preventDefault();
  sessionStorage.setItem('reloaded-for-update', String(Date.now()));
  const st = useScene.getState();
  const saved = st.dirty ? saveProject(st.scene).catch(() => undefined) : Promise.resolve();
  void saved.then(() => location.reload());
});

// the furniture catalogue the app once loaded (models, photos, metadata) is no
// longer used: free the space its downloads took in this browser
void cacheDb.dropPrefix('https://huggingface.co/datasets/T-K-233/ikea-furniture/').catch(() => undefined);

const root = createRoot(document.getElementById('root')!);

if (import.meta.env.DEV && new URLSearchParams(location.search).has('generate-thumbnails')) {
  void import('./lib/thumbnailGeneratorPage').then(({ ThumbnailGeneratorPage }) => {
    root.render(<ThumbnailGeneratorPage />);
  });
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
