import { useEffect, useState } from 'react';
import { downloadUrl, isHosted, loadLocalIndex, type LocalIndex } from './catalog';
import { usePrefs } from '../store/prefsStore';

// undefined: /ikea/local.json not answered yet; null: this site has no local copy
let settled: LocalIndex | null | undefined;
const ready = loadLocalIndex().then((i) => (settled = i));

/**
 * Where to load an IKEA dataset file (model or photo URL) from, or null when
 * it may not load. A file this site hosts under /ikea/ always comes from
 * there, never from Hugging Face; any other file comes from Hugging Face
 * only while "Load IKEA 3D models and product photos on demand" is on.
 * Until /ikea/local.json has answered nothing loads, so a hosted file is
 * never fetched from Hugging Face first. Re-renders once it answers.
 */
export function useIkeaAsset(): (url: string | null | undefined) => string | null {
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const [index, setIndex] = useState(settled);
  useEffect(() => {
    let live = true;
    if (index === undefined) void ready.then((i) => live && setIndex(i));
    return () => {
      live = false;
    };
  }, [index]);
  return (url) => {
    if (!url || index === undefined) return null;
    if (isHosted(url, index)) return downloadUrl(url, index);
    return remote ? url : null;
  };
}
