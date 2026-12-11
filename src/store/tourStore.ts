import { create } from 'zustand';
import type { TourPlan } from '../lib/tourRoute';

export type TourSpeed = 0.75 | 1 | 1.2 | 1.5 | 2;
export type TourCameraMode = 'cinematic' | 'follow' | 'wide';

const SPEEDS: readonly TourSpeed[] = [0.75, 1, 1.2, 1.5, 2];
const CAM_MODES: readonly TourCameraMode[] = ['cinematic', 'follow', 'wide'];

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
  /** normalised route progress 0..1 */
  progress: number;
  /** furniture piece currently spotlighted by the guide, null when none */
  pieceLabel: string | null;
  /** whether speech synthesis is actively speaking right now */
  speaking: boolean;
  /** no route could be planned (no walls) */
  empty: boolean;
  /** the planned route, for the 2D preview and the route editor */
  plan: TourPlan | null;
  /** 豆豆's voice is off (kept in localStorage) */
  muted: boolean;
  setMuted: (v: boolean) => void;
  /** playback speed multiplier (0.75 / 1 / 1.2 / 1.5 / 2, kept in localStorage) */
  speed: TourSpeed;
  setSpeed: (v: TourSpeed) => void;
  cycleSpeed: () => void;
  /** camera framing mode: cinematic architectural framing, close follow, or wider room view */
  cameraMode: TourCameraMode;
  setCameraMode: (v: TourCameraMode) => void;
  toggleCameraMode: () => void;
  /** fullscreen immersive guided tour mode hiding toolbars & side panels */
  immersive: boolean;
  setImmersive: (v: boolean) => void;
  toggleImmersive: () => void;
  /** the route editor panel is open */
  editing: boolean;
  setEditing: (v: boolean) => void;
  /** the voice picker panel is open */
  voiceOpen: boolean;
  setVoiceOpen: (v: boolean) => void;
  /** bumped to ask the guide to restart / skip ahead / go back / jump */
  restartSeq: number;
  skipSeq: number;
  prevSeq: number;
  jumpTo: { index: number; seq: number } | null;
  setPlaying: (v: boolean) => void;
  restart: () => void;
  skip: () => void;
  prev: () => void;
  jumpToStop: (index: number) => void;
  report: (
    s: Partial<Pick<TourState, 'stop' | 'total' | 'room' | 'speech' | 'progress' | 'pieceLabel' | 'speaking' | 'empty' | 'plan'>>,
  ) => void;
}

const MUTED_KEY = 'tour-voice-muted';
const SPEED_KEY = 'tour-speed';
const CAM_KEY = 'tour-cam-mode';

function readMuted() {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function readSpeed(): TourSpeed {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    if (SPEEDS.includes(v as TourSpeed)) return v as TourSpeed;
  } catch {
    /* ignore */
  }
  return 1;
}

function readCameraMode(): TourCameraMode {
  try {
    const v = localStorage.getItem(CAM_KEY);
    if (v === 'follow' || v === 'wide' || v === 'cinematic') return v;
  } catch {
    /* ignore */
  }
  return 'cinematic';
}

export const useTour = create<TourState>((set) => ({
  playing: true,
  stop: 0,
  total: 0,
  room: '',
  speech: null,
  progress: 0,
  pieceLabel: null,
  speaking: false,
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
  speed: readSpeed(),
  setSpeed: (speed) => {
    try {
      localStorage.setItem(SPEED_KEY, String(speed));
    } catch {
      /* ignore */
    }
    set({ speed });
  },
  cycleSpeed: () =>
    set((s) => {
      const idx = SPEEDS.indexOf(s.speed);
      const next = SPEEDS[(idx + 1) % SPEEDS.length];
      try {
        localStorage.setItem(SPEED_KEY, String(next));
      } catch {
        /* ignore */
      }
      return { speed: next };
    }),
  cameraMode: readCameraMode(),
  setCameraMode: (cameraMode) => {
    try {
      localStorage.setItem(CAM_KEY, cameraMode);
    } catch {
      /* ignore */
    }
    set({ cameraMode });
  },
  toggleCameraMode: () =>
    set((s) => {
      const idx = CAM_MODES.indexOf(s.cameraMode);
      const next = CAM_MODES[(idx + 1) % CAM_MODES.length];
      try {
        localStorage.setItem(CAM_KEY, next);
      } catch {
        /* ignore */
      }
      return { cameraMode: next };
    }),
  immersive: false,
  setImmersive: (immersive) => set({ immersive }),
  toggleImmersive: () => set((s) => ({ immersive: !s.immersive })),
  editing: false,
  setEditing: (editing) => set((s) => ({ editing, voiceOpen: editing ? false : s.voiceOpen })),
  voiceOpen: false,
  setVoiceOpen: (voiceOpen) => set((s) => ({ voiceOpen, editing: voiceOpen ? false : s.editing })),
  restartSeq: 0,
  skipSeq: 0,
  prevSeq: 0,
  jumpTo: null,
  setPlaying: (playing) => set({ playing }),
  restart: () => set((s) => ({ restartSeq: s.restartSeq + 1, playing: true })),
  skip: () => set((s) => ({ skipSeq: s.skipSeq + 1, playing: true })),
  prev: () => set((s) => ({ prevSeq: s.prevSeq + 1, playing: true })),
  jumpToStop: (index) => set((s) => ({ jumpTo: { index, seq: (s.jumpTo?.seq ?? 0) + 1 }, playing: true })),
  report: (s) => set(s),
}));

/**
 * Where 豆豆 is right now (metres, plan coordinates) and which way it faces
 * (yaw: facing (sin yaw, cos yaw) in the plan). Written every frame by the 3D
 * tour, read every frame by the 2D plan: a plain object, not React state, so
 * it re-renders nothing. `live` is false when no tour is running.
 */
export const guidePose = { x: 0, y: 0, yaw: 0, live: false };
