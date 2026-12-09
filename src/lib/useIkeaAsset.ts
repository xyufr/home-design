import { useEffect, useState } from 'react';
import { isHosted, loadLocalIndex, type LocalIndex } from './catalog';
import { usePrefs } from '../store/prefsStore';

/**
 * Whether an IKEA dataset file (model or photo URL) may be loaded: always when
 * this site hosts it under /ikea/, otherwise only once the user turned on
 * "Load IKEA 3D models and product photos on demand" (from Hugging Face).
 * Re-renders when /ikea/local.json arrives.
 */
export function useIkeaAsset(): (url: string | null | undefined) => boolean {
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const [index, setIndex] = useState<LocalIndex | null>(null);
  useEffect(() => {
    let live = true;
    void loadLocalIndex().then((i) => live && setIndex(i));
    return () => {
      live = false;
    };
  }, []);
  return (url) => !!url && (remote || isHosted(url, index));
}
