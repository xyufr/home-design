import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type FrontWalls = 'transparent' | 'lowered' | 'solid';
/** UI language: English (default), Simplified Chinese or French */
export type Lang = 'en' | 'zh' | 'fr';
/** UI colour theme: light (default), dark, gold (warm cream and amber), or follow the system's prefers-color-scheme */
export type ThemePref = 'light' | 'dark' | 'gold' | 'system';

/** User preferences, persisted in localStorage (separate from the Scene JSON). */
interface PrefsState {
  lang: Lang;
  setLang: (v: Lang) => void;
  theme: ThemePref;
  setTheme: (v: ThemePref) => void;
  /**
   * Fetch IKEA GLB models and product photos from the Hugging Face dataset
   * (on by default; the dataset grants no licence to IKEA's assets, so it can
   * be turned off). When off, furniture is rendered as dimensioned
   * placeholder boxes.
   */
  remoteIkeaAssets: boolean;
  showDimensions: boolean;
  /** orbit views: walls between the camera and the room — see-through, lowered to a stub, or left solid */
  frontWalls: FrontWalls;
  setFrontWalls: (v: FrontWalls) => void;
  /** opacity of see-through walls, 0 (completely hidden) … 1 (solid) */
  frontWallOpacity: number;
  setFrontWallOpacity: (v: number) => void;
  /** opacity of every wall in 3D, 0.05 … 1 (1 = solid); set under 户型图 */
  allWallsOpacity: number;
  setAllWallsOpacity: (v: number) => void;
  setRemoteIkeaAssets: (v: boolean) => void;
  setShowDimensions: (v: boolean) => void;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      lang: 'en',
      setLang: (lang) => set({ lang }),
      theme: 'light',
      setTheme: (theme) => set({ theme }),
      remoteIkeaAssets: false, // off until the user asks: no requests to IKEA's servers by default
      showDimensions: true,
      frontWalls: 'transparent',
      setFrontWalls: (frontWalls) => set({ frontWalls }),
      frontWallOpacity: 0.18,
      setFrontWallOpacity: (v) => set({ frontWallOpacity: Math.min(1, Math.max(0, v)) }),
      allWallsOpacity: 1,
      setAllWallsOpacity: (v) => set({ allWallsOpacity: Math.min(1, Math.max(0.05, v)) }),
      setRemoteIkeaAssets: (remoteIkeaAssets) => set({ remoteIkeaAssets }),
      setShowDimensions: (showDimensions) => set({ showDimensions }),
    }),
    { name: 'irp-prefs' },
  ),
);
