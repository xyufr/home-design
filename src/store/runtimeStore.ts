import { create } from 'zustand';
import type { Dimensions } from '../types/scene';
import { hasDebugQuery } from '../lib/perfMonitor';

/** Transient, non-serialised UI state shared between views. */
interface RuntimeState {
  dragging3D: boolean;
  /** measured mesh bounds of loaded models, keyed by furniture id */
  meshSizes: Record<string, Dimensions>;
  modelErrors: Record<string, string>;
  /** room shown highlighted in the 2D / 3D views (index in sceneRooms), null = none */
  highlightRoom: number | null;
  setHighlightRoom: (i: number | null) => void;
  /** groups folded open / shut by hand in the 已添加 list (by group id), for this session */
  collapsedGroups: Record<string, boolean>;
  /** the fold of every group not set by hand: folded (rooms only) by default */
  groupsFolded: boolean;
  toggleGroup: (id: string) => void;
  /** folds every group open or shut (clears the per-group choices) */
  setAllGroupsFolded: (folded: boolean) => void;
  /** opens one group (e.g. the selected item's) */
  unfoldGroup: (id: string) => void;
  setDragging3D: (v: boolean) => void;
  /** Render Studio is open: the editor's 3D view stops rendering meanwhile */
  studioOpen: boolean;
  /** Open Photo Reference Studio directly inside Render Studio */
  studioOpenRef: boolean;
  /** Open Render Studio on its AI Render tab */
  studioOpenAi: boolean;
  setStudioOpen: (v: boolean, openRef?: boolean, openAi?: boolean) => void;
  /** Performance monitor overlay (Shift+D or ?debug) */
  perfOpen: boolean;
  setPerfOpen: (v: boolean) => void;
  togglePerfOpen: () => void;
  setMeshSize: (id: string, d: Dimensions) => void;
  setModelError: (id: string, err: string | null) => void;
}

export const useRuntime = create<RuntimeState>((set) => ({
  dragging3D: false,
  meshSizes: {},
  modelErrors: {},
  highlightRoom: null,
  setHighlightRoom: (highlightRoom) => set({ highlightRoom }),
  collapsedGroups: {},
  groupsFolded: true,
  toggleGroup: (id) => set((s) => ({ collapsedGroups: { ...s.collapsedGroups, [id]: !(s.collapsedGroups[id] ?? s.groupsFolded) } })),
  setAllGroupsFolded: (groupsFolded) => set({ groupsFolded, collapsedGroups: {} }),
  unfoldGroup: (id) => set((s) => ((s.collapsedGroups[id] ?? s.groupsFolded) ? { collapsedGroups: { ...s.collapsedGroups, [id]: false } } : s)),
  setDragging3D: (dragging3D) => set({ dragging3D }),
  studioOpen: false,
  studioOpenRef: false,
  studioOpenAi: false,
  setStudioOpen: (studioOpen, openRef = false, openAi = false) => set({ studioOpen, studioOpenRef: studioOpen && openRef, studioOpenAi: studioOpen && openAi }),
  perfOpen: hasDebugQuery(),
  setPerfOpen: (perfOpen) => set({ perfOpen }),
  togglePerfOpen: () => set((s) => ({ perfOpen: !s.perfOpen })),
  setMeshSize: (id, d) => set((s) => ({ meshSizes: { ...s.meshSizes, [id]: d } })),
  setModelError: (id, err) =>
    set((s) => {
      const modelErrors = { ...s.modelErrors };
      if (err) modelErrors[id] = err;
      else delete modelErrors[id];
      return { modelErrors };
    }),
}));
