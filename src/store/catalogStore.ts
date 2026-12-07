import { create } from 'zustand';
import { emptyQuery, loadCatalog, type CatalogItem, type CatalogQuery, type Manifest } from '../lib/catalog';

interface CatalogState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  progress: { loadedChunks: number; totalChunks: number };
  manifest: Manifest | null;
  items: CatalogItem[];
  query: CatalogQuery;
  load: () => Promise<void>;
  setQuery: (p: Partial<CatalogQuery>) => void;
}

export const useCatalog = create<CatalogState>((set, get) => ({
  status: 'idle',
  error: null,
  progress: { loadedChunks: 0, totalChunks: 0 },
  manifest: null,
  items: [],
  query: emptyQuery,
  load: async () => {
    if (get().status === 'loading' || get().status === 'ready') return;
    set({ status: 'loading', error: null });
    try {
      const { manifest, items } = await loadCatalog((progress, partial) =>
        set(partial ? { progress, items: partial } : { progress }),
      );
      set({ manifest, items, status: 'ready' });
    } catch (e) {
      set({ status: 'error', error: (e as Error).message });
    }
  },
  setQuery: (p) => set((s) => ({ query: { ...s.query, ...p } })),
}));
