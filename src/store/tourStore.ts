import { create } from 'zustand';
import type { TourPlan } from '../lib/tourRoute';

/** Live state of the guided tour, shared between the 3D guide and its on-screen controls. */
interface TourState {
  playing: boolean;
  /** stop the guide is at or heading to (0-based); equals total when the tour is over */
  stop: number;
  total: number;
  /** room name of the current stop */
  room: string;
  /** what the guide is saying, null when quiet */
  speech: string | null;
  /** no route could be planned (no walls) */
  empty: boolean;
  /** the planned route, for the 2D preview and the route editor */
  plan: TourPlan | null;
  /** 豆豆's voice is off (kept in localStorage) */
  muted: boolean;
  setMuted: (v: boolean) => void;
  /** the route editor panel is open */
  editing: boolean;
  setEditing: (v: boolean) => void;
  /** bumped to ask the guide to restart / skip ahead */
  restartSeq: number;
  skipSeq: number;
  setPlaying: (v: boolean) => void;
  restart: () => void;
  skip: () => void;
  report: (s: Partial<Pick<TourState, 'stop' | 'total' | 'room' | 'speech' | 'empty' | 'plan'>>) => void;
}

const MUTED_KEY = 'tour-voice-muted';
function readMuted() {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export const useTour = create<TourState>((set) => ({
  playing: true,
  stop: 0,
  total: 0,
  room: '',
  speech: null,
  empty: false,
  plan: null,
  muted: readMuted(),
  setMuted: (muted) => {
    try {
      localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
    } catch {
      /* storage unavailable: the choice lasts this session */
    }
    set({ muted });
  },
  editing: false,
  setEditing: (editing) => set({ editing }),
  restartSeq: 0,
  skipSeq: 0,
  setPlaying: (playing) => set({ playing }),
  restart: () => set((s) => ({ restartSeq: s.restartSeq + 1, playing: true })),
  skip: () => set((s) => ({ skipSeq: s.skipSeq + 1, playing: true })),
  report: (s) => set(s),
}));

/**
 * Where 豆豆 is right now (metres, plan coordinates) and which way it faces
 * (yaw: facing (sin yaw, cos yaw) in the plan). Written every frame by the 3D
 * tour, read every frame by the 2D plan: a plain object, not React state, so
 * it re-renders nothing. `live` is false when no tour is running.
 */
export const guidePose = { x: 0, y: 0, yaw: 0, live: false };
