import { create } from 'zustand';
import type { Dimensions } from '../types/scene';

/** Transient, non-serialised UI state shared between views. */
interface RuntimeState {
  dragging3D: boolean;
  /** measured mesh bounds of loaded models, keyed by furniture id */
  meshSizes: Record<string, Dimensions>;
  modelErrors: Record<string, string>;
  setDragging3D: (v: boolean) => void;
  setMeshSize: (id: string, d: Dimensions) => void;
  setModelError: (id: string, err: string | null) => void;
}

export const useRuntime = create<RuntimeState>((set) => ({
  dragging3D: false,
  meshSizes: {},
  modelErrors: {},
  setDragging3D: (dragging3D) => set({ dragging3D }),
  setMeshSize: (id, d) => set((s) => ({ meshSizes: { ...s.meshSizes, [id]: d } })),
  setModelError: (id, err) =>
    set((s) => {
      const modelErrors = { ...s.modelErrors };
      if (err) modelErrors[id] = err;
      else delete modelErrors[id];
      return { modelErrors };
    }),
}));
