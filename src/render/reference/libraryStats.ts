import { kv } from '../../lib/db';
import { loadLibrary, loadMaps } from '../materials/library';
import { extractFeatures } from './features';
import type { LibraryStats } from './guess';

/**
 * Colour and texture statistics of the CC0 library materials, measured with
 * the same code as photo regions (from each 256 px colour map), then cached
 * in IndexedDB. Materials whose maps are missing (glass has none) are matched
 * by class and parameters only.
 */
const KEY = 'reference-library-stats-v1';
let pending: Promise<Map<string, LibraryStats>> | null = null;

export function libraryStats(): Promise<Map<string, LibraryStats>> {
  if (!pending) {
    pending = (async () => {
      const lib = await loadLibrary();
      const cached = (await kv.get<LibraryStats[]>(KEY)) ?? [];
      const out = new Map(cached.map((s) => [s.id, s]));
      let added = false;
      for (const m of lib.materials) {
        if (out.has(m.id) || m.source === 'none' || m.class === 'glass') continue;
        try {
          const maps = await loadMaps(m, 256);
          const c = new OffscreenCanvas(maps.color.width, maps.color.height);
          const ctx = c.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(maps.color, 0, 0);
          const data = ctx.getImageData(0, 0, c.width, c.height).data;
          const mask = new Uint8Array(c.width * c.height).fill(255);
          // scans are evenly lit: neutral illuminant, key 0.3 (gain 1)
          const f = extractFeatures({ data, width: c.width, height: c.height }, mask, { illuminant: [1, 1, 1], key: 0.3 });
          if (f) {
            out.set(m.id, { id: m.id, lab: f.lab, fineContrast: f.fineContrast, coarseContrast: f.coarseContrast, directionality: f.directionality, roughness: f.roughness });
            added = true;
          }
          // Yield to the event loop between materials so UI clicks (e.g. Back) are never blocked
          await new Promise((r) => setTimeout(r, 0));
        } catch (e) {
          console.warn('library stats', m.id, e);
        }
      }
      if (added) await kv.set(KEY, [...out.values()]);
      return out;
    })();
    pending.catch(() => (pending = null));
  }
  return pending;
}
