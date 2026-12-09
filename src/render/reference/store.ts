import { create } from 'zustand';
import { useScene } from '../../store/sceneStore';
import { emptyReference, restoreReference, type ReferenceState } from './types';

/**
 * Photo Reference Studio state with its own undo / redo. Every change is one
 * step: a region bound, a material picked, the light applied, the strength
 * moved. The state is saved with the project (scene.render.reference, no step
 * in the editor's history, so undoing here never moves furniture).
 * The light patch is part of the state: undoing "apply light" brings the
 * studio's previous light values back.
 */
const LIMIT = 100;

interface ReferenceStore {
  state: ReferenceState;
  past: ReferenceState[];
  future: ReferenceState[];
  /** load the project's saved state (clears the history) */
  load: () => void;
  /** a change; `merge` folds it into the previous step (slider drags) */
  change: (fn: (s: ReferenceState) => ReferenceState, opts?: { merge?: string }) => void;
  undo: () => void;
  redo: () => void;
  /** removes every binding and the light change in one step (restores original materials and light) */
  resetAll: () => void;
  /** records furniture IDs added from Photo Reference Studio (persisted without touching material undo stack) */
  addFurnitureIds: (ids: string[]) => void;
  /** unmarks a furniture ID after it is deleted in Photo Reference Studio */
  removeFurnitureId: (id: string) => void;
  /** writes the state into the project now (instead of after the short debounce) */
  flush: () => void;
  /** a change that is not an undo step (AI Enhance's stored analyses) */
  quiet: (fn: (s: ReferenceState) => ReferenceState) => void;
}

let saveTimer = 0;
let lastMerge: { key: string; at: number } | null = null;

function persist(s: ReferenceState) {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => useScene.getState().setReferenceSettings(s as unknown as Record<string, unknown>), 400);
}

export const useReference = create<ReferenceStore>((set, get) => ({
  state: emptyReference(),
  past: [],
  future: [],
  load: () => set({ state: restoreReference(useScene.getState().scene.render?.reference), past: [], future: [] }),
  change: (fn, opts) => {
    const prev = get().state;
    const next = fn(prev);
    if (next === prev) return;
    const merging = !!opts?.merge && lastMerge?.key === opts.merge && performance.now() - lastMerge.at < 1500;
    lastMerge = opts?.merge ? { key: opts.merge, at: performance.now() } : null;
    set((st) => ({ state: next, past: merging ? st.past : [...st.past, prev].slice(-LIMIT), future: [] }));
    persist(next);
  },
  undo: () => {
    const { past, state, future } = get();
    if (!past.length) return;
    lastMerge = null;
    const prev = past[past.length - 1];
    set({ state: prev, past: past.slice(0, -1), future: [state, ...future] });
    persist(prev);
  },
  redo: () => {
    const { past, state, future } = get();
    if (!future.length) return;
    lastMerge = null;
    const next = future[0];
    set({ state: next, past: [...past, state], future: future.slice(1) });
    persist(next);
  },
  resetAll: () => get().change((s) => ({ ...s, bindings: [], lightApplied: null })),
  addFurnitureIds: (ids) => {
    if (!ids.length) return;
    const prev = get().state;
    const merged = Array.from(new Set([...prev.addedFurnitureIds, ...ids]));
    if (merged.length === prev.addedFurnitureIds.length) return;
    const next = { ...prev, addedFurnitureIds: merged };
    set({ state: next });
    persist(next);
  },
  flush: () => {
    clearTimeout(saveTimer);
    useScene.getState().setReferenceSettings(get().state as unknown as Record<string, unknown>);
  },
  quiet: (fn) => {
    const next = fn(get().state);
    if (next === get().state) return;
    // the analysis rides along in every undo snapshot: undoing a material keeps the latest analysis
    set((st) => ({ state: next, past: st.past.map((p) => ({ ...p, ai: next.ai })), future: st.future.map((p) => ({ ...p, ai: next.ai })) }));
    persist(next);
  },
  removeFurnitureId: (id) => {
    const prev = get().state;
    if (!prev.addedFurnitureIds.includes(id)) return;
    const next = { ...prev, addedFurnitureIds: prev.addedFurnitureIds.filter((x) => x !== id) };
    set({ state: next });
    persist(next);
  },
}));
