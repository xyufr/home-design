import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type FrontWalls = 'transparent' | 'lowered' | 'solid';

/** User preferences, persisted in localStorage (separate from the Scene JSON). */
interface PrefsState {
  /**
   * Opt-in: fetch IKEA GLB models and product photos from the Hugging Face
   * dataset. Off by default because the dataset grants no licence to IKEA's
   * assets; when off, furniture is rendered as dimensioned placeholder boxes.
   */
  remoteIkeaAssets: boolean;
  showDimensions: boolean;
  /** orbit views: walls between the camera and the room — see-through, lowered to a stub, or left solid */
  frontWalls: FrontWalls;
  setFrontWalls: (v: FrontWalls) => void;
  setRemoteIkeaAssets: (v: boolean) => void;
  setShowDimensions: (v: boolean) => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      remoteIkeaAssets: false,
      showDimensions: true,
      frontWalls: 'transparent',
      setFrontWalls: (frontWalls) => set({ frontWalls }),
      setRemoteIkeaAssets: (remoteIkeaAssets) => set({ remoteIkeaAssets }),
      setShowDimensions: (showDimensions) => set({ showDimensions }),
    }),
    { name: 'irp-prefs' },
  ),
);
