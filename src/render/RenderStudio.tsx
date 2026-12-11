import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTheme } from '../lib/theme';
import { exportableCopy, exportSceneGlb, getLiveView } from '../lib/exportGlb';
import { sceneRooms } from '../lib/rooms';
import { floorMask } from '../lib/floorMask';
import { isInsideView, useScene } from '../store/sceneStore';
import { useRuntime } from '../store/runtimeStore';
import { usePrefs } from '../store/prefsStore';
import { PerfMonitor } from '../components/PerfMonitor';
import { CollapseButton, PanelRail, usePanelCollapsed } from '../components/PanelToggle';
import { LoadingScreen, LoadingSpinner } from '../components/LoadingIndicator';
import { detectDevice, gpuLostRecently, noteGpuLost, stepDown, TIER_LABEL, type DeviceProfile } from './device';
import { aiRunning } from './reference/segment';
import { LIGHTING, loadHdriFile, SCENE_LIGHTING_PROFILES, type LightingPreset, type LightingProfile } from './environments';
import { DEFAULT_SETTINGS, RenderEngine, SAMPLE_STEPS, type BenchmarkResult, type RenderMode, type ToneMappingKind, type StudioSettings, type StudioStats, type StudioStatus } from './RenderEngine';
import { EYE_HEIGHT, frontWallIds, isoView, roomView, VIEW_LABEL, walkView, type ViewKind } from './views';
import { AiRenderPanel, type EyeParams } from './ai/AiRenderPanel';
import AiEnhancePanel, { EnhanceModeSwitch } from './enhance/AiEnhancePanel';
import { AiGallery } from './ai/AiGallery';
import { useAiRender } from './ai/store';
import type { CameraMode } from './ai/prompt';
import { applianceDef, itemName } from '../lib/appliances';
import type { Scene } from '../types/scene';
import { MaterialPanel } from './MaterialPanel';
import type { EnhanceReport, FurnitureMeta } from './materials/enhancer';
import { loadLibrary } from './materials/library';
import { DEFAULT_ENHANCE, type HdriEntry } from './materials/types';
import { useReference } from './reference/store';
import { resolveReference } from './reference/apply';
import { pickLight } from './reference/lighting';
import { photoBlob } from './reference/storage';
import type { LightPatch, ReferenceState } from './reference/types';
import { formatNumber, t, useLang } from '../i18n';

const PhotoReferenceStudio = lazy(() => import('./reference/PhotoReferenceStudio'));

/**
 * Render Studio: photo renders of the current home, on the visitor's GPU.
 * 实时 / Enhanced / Photorealistic, 白天 / 黄昏 / 夜晚 or an HDRI, four camera
 * presets, PNG export up to 8K (tiled), and a full-scene GLB export.
 */

const RESOLUTIONS = [
  { id: '1080p', w: 1920, h: 1080 },
  { id: '2K', w: 2560, h: 1440 },
  { id: '4K', w: 3840, h: 2160 },
  { id: '8K', w: 7680, h: 4320 },
] as const;

const MODES: RenderMode[] = ['realtime', 'enhanced', 'photo'];
type StudioTab = 'view' | 'material' | 'light' | 'export' | 'enhance' | 'ai';
const STUDIO_TABS: StudioTab[] = ['view', 'material', 'light', 'export', 'enhance', 'ai'];

const PANEL_WIDTH_KEY = 'studio-panel-width';
/** the side panel can be dragged between 260 px and 70% of the window */
const clampPanelWidth = (w: number) => Math.round(Math.max(260, Math.min(w, Math.max(320, window.innerWidth * 0.7))));

/** Image 1 of AI Render: 16:9 like the studio frame, at the size it is sent */
const AI_SOURCE = { w: 2048, h: 1152 };

const stageText = (stage: StudioStatus['stage']) => (stage === 'idle' ? '' : t(`studio.stage.${stage}`));

/** the left of the before / after split: what it shows decides both labels */
type BaselineKind = 'before' | 'original' | 'raw' | 'manual' | 'ai';

const EMPTY_STATS: StudioStats = { fps: 0, samplesPerSecond: 0, elapsed: 0, triangles: 0, meshes: 0, textures: 0, memory: { scene: 0, buffers: 0, pathTracer: 0 }, downscaled: 0, degraded: null, resets: 0, lastReset: '', exposure: 1, ceiling: false };

export interface ExportRecord {
  label: string;
  mode: RenderMode;
  seconds: number;
  tiles: number;
  samples: number | null;
  minSamples: number | null;
  denoised: boolean;
}

const TONE: { id: ToneMappingKind; label: string }[] = [
  { id: 'aces', label: 'ACES Filmic' },
  { id: 'agx', label: 'AgX' },
  { id: 'neutral', label: 'Neutral' },
];

/** what the material engine needs to know about each furniture item (and a bed's mattress) */
export function furnitureMeta(scene: Scene): Map<string, FurnitureMeta> {
  const out = new Map<string, FurnitureMeta>();
  for (const f of scene.furniture) {
    const kind = f.source === 'appliance' ? applianceDef(f.catalogId)?.kind : undefined;
    out.set(f.id, { id: f.id, name: f.name, type: f.type, variant: f.variant, source: f.source, kind, materials: f.materials });
    out.set(`${f.id}#mattress`, { id: `${f.id}#mattress`, name: t('studio.mattressOf', { name: itemName(f) }), type: 'Mattress', variant: '', source: 'placeholder', materials: undefined });
  }
  return out;
}

/** what the studio was doing, in the lost-device message */
const doingText = (stage: StudioStatus['stage']) =>
  stage === 'materials' || stage === 'building' || stage === 'compiling' || stage === 'rendering' || stage === 'denoising' ? t(`studio.doing.${stage}`) : '';

/** saved studio settings, checked against the current defaults */
export function restoreSettings(saved: Record<string, unknown> | undefined): StudioSettings {
  const out: StudioSettings = { ...DEFAULT_SETTINGS };
  if (!saved) return out;
  for (const [k, v] of Object.entries(saved)) {
    const key = k as keyof StudioSettings;
    if (key === 'material' && v && typeof v === 'object') {
      out.material = { ...DEFAULT_ENHANCE };
      for (const [mk, mv] of Object.entries(v)) {
        const mkey = mk as keyof typeof DEFAULT_ENHANCE;
        if (mkey in DEFAULT_ENHANCE && (typeof mv === typeof DEFAULT_ENHANCE[mkey] || mkey === 'textureSize')) (out.material as unknown as Record<string, unknown>)[mkey] = mv;
      }
    } else if (key in DEFAULT_SETTINGS && typeof v === typeof DEFAULT_SETTINGS[key]) (out as unknown as Record<string, unknown>)[key] = v;
  }
  // the ceiling always starts on auto (shown when the camera is under it), whatever was saved
  out.ceiling = 'auto';
  return out;
}

const baselineLabel = (b: { kind: BaselineKind; label?: string }) => (b.kind === 'ai' ? b.label ?? '' : t(`studio.base.${b.kind}`));

/** m:ss for render times */
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export default function RenderStudio({ onClose, initialRefOpen = false, initialAiOpen = false }: { onClose: () => void; initialRefOpen?: boolean; initialAiOpen?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // light / dark follows 设置 → 外观
  const theme = useTheme();
  useLang(); // re-render on a language switch: `t` below reads the current language
  const [device, setDevice] = useState<DeviceProfile | null>(null);
  const [settings, setSettings] = useState<StudioSettings>(() => restoreSettings(useScene.getState().scene.render?.studio));
  const [report, setReport] = useState<EnhanceReport | null>(null);
  const [hdris, setHdris] = useState<HdriEntry[]>([]);
  /** before / after: a captured image (left of the split) against the live view */
  const [baseline, setBaseline] = useState<{ url: string; kind: BaselineKind; label?: string } | null>(null);
  const [ab, setAb] = useState<number | null>(null);
  const [abBusy, setAbBusy] = useState(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const saveTimer = useRef(0);
  const [status, setStatus] = useState<StudioStatus>({ stage: 'idle', samples: 0, target: 0, progress: null });
  /** the stage now, for the lost-device message */
  const statusRef = useRef(status);
  statusRef.current = status;
  const [stats, setStats] = useState<StudioStats>(EMPTY_STATS);
  const [ready, setReady] = useState(false);
  /** engines started so far: each lost GPU device starts the next one */
  const [generation, setGeneration] = useState(0);
  const lostRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewKind>('current');
  const [lightProfile, setLightProfile] = useState<LightingProfile>('iso');
  const [roomIndex, setRoomIndex] = useState(0);
  const [fov, setFov] = useState(50);
  const [compare, setCompare] = useState<number | null>(null);
  const [exporting, setExporting] = useState<{ label: string; bundle?: boolean; done: number } | null>(null);
  const [lastExport, setLastExport] = useState<ExportRecord | null>(null);
  const [customName, setCustomName] = useState<string | null>(null);
  const [bench, setBench] = useState<BenchmarkResult[]>([]);
  const [benching, setBenching] = useState(false);
  const scene = useScene((s) => s.scene);
  const rooms = useMemo(() => sceneRooms(scene), [scene]);
  const viewRef = useRef({ view, roomIndex });
  viewRef.current = { view, roomIndex };
  /** Photo Reference Studio */
  const reference = useReference((s) => s.state);
  const [refOpen, setRefOpen] = useState(initialRefOpen);
  const refOpenRef = useRef(refOpen);
  refOpenRef.current = refOpen;
  /** remember where Photo Reference was opened from so 返回 returns to the previous step */
  const refOriginRef = useRef<'editor' | 'studio'>(initialRefOpen ? 'editor' : 'studio');
  const pendingModeRef = useRef<RenderMode | null>(null);
  const openRefFromStudio = () => {
    refOriginRef.current = 'studio';
    setRefOpen(true);
  };
  const closeRef = () => {
    if (refOriginRef.current === 'editor') onClose();
    else setRefOpen(false);
  };
  // the panel is never narrower than its tab row, so the tabs always fit on one line (in any language)
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabsWidth, setTabsWidth] = useState(0);
  const lang = usePrefs((s) => s.lang);
  useLayoutEffect(() => {
    const measure = () => {
      const row = tabsRef.current;
      if (!row) return;
      const cs = getComputedStyle(row);
      const buttons = [...row.children] as HTMLElement[];
      const gap = parseFloat(cs.columnGap) || 0;
      const w = buttons.reduce((sum, b) => sum + b.getBoundingClientRect().width, 0) + gap * Math.max(0, buttons.length - 1) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      setTabsWidth(Math.ceil(w) + 2);
    };
    measure();
    // web fonts can arrive later and change the labels' widths
    let live = true;
    document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
    };
  }, [lang]);
  // the side panel's width, set by dragging its left edge (null: the default for the tab)
  const [panelWidth, setPanelWidth] = useState<number | null>(() => {
    const w = Number(localStorage.getItem(PANEL_WIDTH_KEY));
    return w > 0 ? clampPanelWidth(w) : null;
  });
  const savePanelWidth = (w: number | null) => {
    setPanelWidth(w);
    try {
      if (w) localStorage.setItem(PANEL_WIDTH_KEY, String(Math.round(w)));
      else localStorage.removeItem(PANEL_WIDTH_KEY);
    } catch {
      /* storage unavailable: the width lasts this session */
    }
  };
  const startPanelResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const panel = e.currentTarget.parentElement!;
    const x0 = e.clientX;
    const w0 = panel.getBoundingClientRect().width;
    let w = w0;
    const move = (ev: PointerEvent) => {
      w = clampPanelWidth(w0 + (x0 - ev.clientX));
      setPanelWidth(w);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing-x');
      savePanelWidth(w);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.classList.add('resizing-x');
  };
  const [panelCollapsed, setPanelCollapsed] = usePanelCollapsed('studio');
  const [panelTab, setPanelTab] = useState<StudioTab>(() => (initialAiOpen ? 'ai' : (STUDIO_TABS.find((id) => id === localStorage.getItem('studio-panel-tab')) ?? 'view')));
  /** AI Render: camera mode and its room (-1 = the whole home, dollhouse only) */
  const [aiCamera, setAiCamera] = useState<CameraMode>('current');
  const [aiRoom, setAiRoom] = useState(0);
  const aiGalleryOpen = useAiRender((s) => s.galleryOpen);
  const choosePanelTab = (tab: StudioTab) => {
    setPanelTab(tab);
    localStorage.setItem('studio-panel-tab', tab);
  };
  const perfOpen = useRuntime((s) => s.perfOpen);
  const [pip, setPip] = useState<{ url: string; id: string } | null>(null);
  const [refBusy, setRefBusy] = useState(false);
  const libParams = useRef(new Map<string, { sheen?: number; clearcoat?: number; metalness?: number; normalScale?: number; class?: string }>());

  /** cut away the walls between the camera and what it looks at (none when standing inside) */
  const updateCutaway = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const inside = viewRef.current.view === 'walk' || (viewRef.current.view === 'current' && isInsideView(useScene.getState().viewMode));
    engine.setCutWalls(inside ? new Set() : frontWallIds(useScene.getState().scene.walls, engine.camera.position, engine.cameraTarget));
  };

  const cameraFor = (kind: ViewKind, index: number) => {
    const engine = engineRef.current!;
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    if (kind === 'iso') return isoView(st.walls, st.settings.wallHeight);
    if (kind === 'room') return map ? roomView(map, index, st.settings.wallHeight) : null;
    if (kind === 'walk') return map ? walkView(map, index) : null;
    const live = getLiveView();
    return live?.camera ? engine.viewFromCamera(live.camera) : null;
  };

  const applyLightingProfile = (profile: LightingProfile) => {
    const p = SCENE_LIGHTING_PROFILES[profile];
    const engine = engineRef.current;
    // in interior photography mode, aim daylight straight through the room's primary window at a slight raking angle
    const wins = profile === 'interior' ? engine?.windowAzimuths() ?? [] : [];
    const sunAzimuth = wins.length ? (wins[0] + 12) % 360 : p.sunAzimuth;
    const hasEnv = hdris.length === 0 || hdris.some((h) => h.id === p.environment);
    setLightProfile(profile);
    set({
      lighting: p.lighting,
      environment: hasEnv ? p.environment : 'sky',
      envIntensity: p.envIntensity,
      sun: p.sun,
      sunAzimuth,
      sunElevation: p.sunElevation,
      sunIntensity: p.sunIntensity,
      sunColor: p.sunColor,
      sunSoftness: p.sunSoftness,
      roomLights: p.roomLights,
      roomLightIntensity: p.roomLightIntensity,
      cutaway: p.cutaway,
      ceiling: p.ceiling,
      toneMapping: p.toneMapping,
      autoExposure: p.autoExposure,
      exposureComp: p.exposureComp,
      whiteBalance: p.whiteBalance,
      tint: p.tint,
    });
  };

  const applyView = (kind: ViewKind, index: number, syncProfile = false) => {
    const v = cameraFor(kind, index);
    if (!v || !engineRef.current) return setError(kind === 'room' || kind === 'walk' ? t('studio.noRooms') : t('studio.open3d'));
    engineRef.current.setView(v);
    setFov(v.fov);
    updateCutaway();
    if (syncProfile && kind === 'iso') applyLightingProfile('iso');
    if (syncProfile && kind === 'walk') applyLightingProfile('interior');
  };

  /** copies the 3D view into the studio (helpers left out, walls solid: the studio cuts them itself) */
  const loadRoom = async () => {
    const engine = engineRef.current;
    const live = getLiveView();
    if (!engine || !live) return setError(t('studio.open3dSplit'));
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    const lights = map ? map.rooms.map((r) => ({ x: r.centre.x, y: r.centre.y, area: r.area })) : [];
    await engine.setContent(exportableCopy(live.scene), lights, st.settings.wallHeight, floorMask(st.walls), furnitureMeta(st));
    updateCutaway();
  };

  // engine lifetime: a new engine (on a new canvas) each time the GPU device is lost
  useEffect(() => {
    let engine: RenderEngine | null = null;
    let alive = true;
    const lost = lostRef.current;
    // once: a restarted engine keeps the reference undo history
    if (!lost) useReference.getState().load();
    const libReady = loadLibrary().then(
      (l) => {
        if (alive) setHdris(l.hdri);
        for (const m of l.materials) libParams.current.set(m.id, { ...m.params, class: m.class });
      },
      () => undefined,
    );
    // the reference layer follows the store (bindings, strength, channels, on / off);
    // applying or undoing the light change sets the studio's light values
    let refTimer = 0;
    const syncReference = (s: ReferenceState) => {
      clearTimeout(refTimer);
      refTimer = window.setTimeout(async () => {
        await libReady;
        const e = engineRef.current;
        if (e && alive) await e.setReference(resolveReference(s, libParams.current)).catch((err) => setError(String((err as Error).message)));
      }, 250);
    };
    const unsub = useReference.subscribe((next, prev) => {
      const a = prev.state;
      const b = next.state;
      if (a.bindings !== b.bindings || a.enabled !== b.enabled || a.strength !== b.strength || a.channels !== b.channels) syncReference(b);
      if (a.lightApplied !== b.lightApplied) {
        if (b.lightApplied) setLightRef.current(b.lightApplied.patch);
        else if (a.lightApplied) setLightRef.current(a.lightApplied.before);
      }
    });
    (async () => {
      // When entering Photo Reference directly from the editor, let it paint and become clickable first
      if (refOpenRef.current) await new Promise((r) => setTimeout(r, 40));
      if (!alive) return;
      let dev = await detectDevice();
      // a tier lighter after a GPU timeout: on this visit, or on one in the last days
      if (lost === 1 || (lost === 0 && gpuLostRecently())) dev = stepDown(dev);
      // lost twice: WebGL 2 keeps the studio going on this GPU, without path tracing
      if (lost >= 2 && dev.webgpu) dev = { ...dev, webgpu: false, reduced: true, limits: { ...dev.limits, pathTracing: false } };
      if (!alive || !canvasRef.current) return;
      setDevice(dev);
      engine = new RenderEngine(canvasRef.current, dev, setStatus, setStats);
      engine.onDeviceLost = (message) => {
        if (!alive) return;
        lostRef.current++;
        noteGpuLost();
        const again = lostRef.current >= 2;
        const doing = [doingText(statusRef.current.stage), aiRunning() ? t('studio.doing.ai') : ''].filter(Boolean).join(t('studio.doingJoin'));
        // the driver's own words are for the console; the visitor gets what happened and what was done
        console.warn('Render Studio: GPU device lost', { doing, message });
        setError(
          t('studio.gpuLost', { doing: doing ? t('studio.gpuLostDoing', { doing }) : '' }) +
            (again ? t('studio.gpuLostWebgl') : t('studio.gpuLostRestart')),
        );
        setReady(false);
        setSettings((x) => ({ ...x, mode: 'realtime' }));
        settingsRef.current = { ...settingsRef.current, mode: 'realtime' };
        setGeneration((g) => g + 1);
      };
      engineRef.current = engine;
      // for checking from the browser console while developing
      if (import.meta.env.DEV) (window as unknown as { __studio: RenderEngine }).__studio = engine;
      await engine.init();
      if (!alive) return;
      engine.onCameraSettled = updateCutaway;
      engine.onMaterials = setReport;
      // the project's saved settings; the heavy modes start once the room is in
      const start = settingsRef.current;
      await engine.update({ ...start, mode: 'realtime' });
      if (!alive) return;
      await loadRoom();
      if (!alive) return;
      applyView('current', 0);
      setReady(true);
      const refState = useReference.getState().state;
      if (refState.enabled && refState.bindings.some((b) => b.enabled)) {
        syncReference(refState);
      }
      if (start.mode !== 'realtime') {
        const targetMode: RenderMode = start.mode === 'photo' && !dev.limits.pathTracing ? 'enhanced' : start.mode;
        if (start.mode === 'photo' && !dev.limits.pathTracing) setSettings((x) => ({ ...x, mode: 'enhanced' }));
        // Defer heavy path-tracer / enhanced pipeline startup while Photo Reference covers the screen
        if (refOpenRef.current) pendingModeRef.current = targetMode;
        else await engine.update({ mode: targetMode });
      }
    })().catch((e) => alive && setError(t('studio.initFailed', { msg: (e as Error).message })));
    return () => {
      alive = false;
      unsub();
      clearTimeout(refTimer);
      abortRef.current?.abort();
      try {
        engine?.dispose();
      } catch {
        // a lost device can fail to release its resources: they went with it
      }
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation]);

  // If Photo Reference deferred entering Enhanced / Photorealistic mode, start it when returning to Render Studio
  useEffect(() => {
    if (refOpen || !ready || !pendingModeRef.current) return;
    const targetMode = pendingModeRef.current;
    pendingModeRef.current = null;
    engineRef.current?.update({ mode: targetMode }).catch((e) => setError((e as Error).message));
  }, [refOpen, ready]);

  // keep the canvas 16:9 inside the available area
  useEffect(() => {
    const el = frameRef.current!;
    const fit = () => {
      const { width, height } = el.getBoundingClientRect();
      const w = Math.min(width - 32, ((height - 32) * 16) / 9);
      const h = (w * 9) / 16;
      const c = canvasRef.current;
      if (!c) return;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      engineRef.current?.setViewportSize(w, h);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Photo Reference handles its own Esc and is left only with its 返回 button
      if (refOpen) return;
      // the AI Render Gallery closes first (full screen leaves on its own)
      if (useAiRender.getState().galleryOpen && !document.fullscreenElement) return useAiRender.getState().setGalleryOpen(false);
      if (abortRef.current) abortRef.current.abort();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, refOpen]);

  const set = (patch: Partial<StudioSettings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      // saved with the project (IndexedDB autosave and the exported .room.json)
      clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => useScene.getState().setRenderSettings(next as unknown as Record<string, unknown>), 600);
      return next;
    });
    engineRef.current?.update(patch).catch((e) => {
      setError((e as Error).message);
      if (patch.mode === 'photo') set({ mode: 'enhanced' });
    });
  };

  /** light values from the Photo Reference Studio (apply / undo); keys a saved patch lacks are left alone */
  const setLight = (p: Partial<LightPatch>) => {
    const patch = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null)) as Partial<StudioSettings>;
    const env = patch.environment;
    // an HDRI with the sun painted in lights the room by itself
    if (env && env !== 'sky' && hdris.find((h) => h.id === env)?.sunInImage) patch.sun = false;
    set(patch);
  };
  const setLightRef = useRef(setLight);
  setLightRef.current = setLight;

  const choosePreset = (p: LightingPreset) => {
    const l = LIGHTING[p];
    // an HDRI of the same time of day, when the library has one and one is in use
    const env = settings.environment !== 'sky' && hdris.some((h) => h.id === p) ? p : settings.environment;
    const sunInImage = hdris.find((h) => h.id === env)?.sunInImage ?? false;
    set({ lighting: p, sunAzimuth: l.sunAzimuth, sunElevation: l.sunElevation, sunIntensity: l.sunIntensity, sunColor: l.sunColor, envIntensity: l.envIntensity, exposure: l.exposure, roomLights: l.roomLights, sun: !sunInImage, environment: env });
  };

  const chooseEnvironment = (id: string) => {
    const h = hdris.find((x) => x.id === id);
    // an HDRI with the sun in it lights the room by itself: the extra sun light would double it
    set({ environment: id, sun: h ? !h.sunInImage : true });
  };

  const setMaterial = (p: Partial<StudioSettings['material']>) => set({ material: { ...settingsRef.current.material, ...p } });

  /** a slot's material choice, saved on the furniture item (undo-able) */
  const chooseSlot = (itemId: string, slot: number, choice: string | undefined) => {
    const st = useScene.getState();
    const id = itemId.replace(/#mattress$/, '');
    const item = st.scene.furniture.find((f) => f.id === id);
    if (!item || itemId !== id) return;
    const materials = { ...(item.materials ?? {}) };
    if (choice) materials[String(slot)] = choice;
    else delete materials[String(slot)];
    st.updateFurniture(id, { materials: Object.keys(materials).length ? materials : undefined });
    void engineRef.current?.setFurniture(furnitureMeta(useScene.getState().scene));
  };

  /** keeps the current picture as the left side of the before / after split */
  const captureBaseline = async (kind: BaselineKind) => {
    const engine = engineRef.current;
    if (!engine) return;
    const blob = await engine.capture();
    setBaseline((b) => {
      if (b) URL.revokeObjectURL(b.url);
      return { url: URL.createObjectURL(blob), kind };
    });
    setAb(0.5);
  };

  /** original vs enhanced materials in one step: renders the original, keeps it, switches back */
  const compareMaterials = async () => {
    const engine = engineRef.current;
    if (!engine || abBusy) return;
    setAbBusy(true);
    try {
      const was = settingsRef.current.material.mode;
      set({ material: { ...settingsRef.current.material, mode: 'original' } });
      await engine.waitForImage();
      await captureBaseline('original');
      set({ material: { ...settingsRef.current.material, mode: was === 'original' ? 'enhanced' : was } });
    } finally {
      setAbBusy(false);
    }
  };

  /**
   * Same-camera before/after comparison: renders the pre-optimization baseline
   * (original model materials, procedural floor, procedural sky, ACES) from the
   * exact current camera, captures it on the left, then restores the full
   * optimized PBR + HDRI + AgX look on the right.
   */
  const compareFullOptimization = async () => {
    const engine = engineRef.current;
    if (!engine || abBusy) return;
    setAbBusy(true);
    const saved = settingsRef.current;
    try {
      await engine.update({
        environment: 'sky',
        toneMapping: 'aces',
        whiteBalance: 6500,
        tint: 0,
        exposureComp: 0,
        sunSoftness: 2,
        material: { ...saved.material, mode: 'original' },
      });
      await engine.waitForImage();
      await captureBaseline('before');
    } finally {
      await engine.update({ ...saved, material: { ...saved.material, mode: 'enhanced' } });
      if (saved.material.mode !== 'enhanced') setMaterial({ mode: 'enhanced' });
      setAbBusy(false);
    }
  };

  /** composites the left (baseline) and right (current live frame) into a labelled PNG */
  const exportComparisonPng = async () => {
    const engine = engineRef.current;
    if (!engine || !baseline) return;
    const afterBlob = await engine.capture();
    const [beforeBmp, afterBmp] = await Promise.all([
      fetch(baseline.url).then((r) => r.blob()).then((b) => createImageBitmap(b)),
      createImageBitmap(afterBlob),
    ]);
    try {
      const w = afterBmp.width;
      const h = afterBmp.height;
      const splitX = Math.round(w * (ab ?? 0.5));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(afterBmp, 0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, h);
      ctx.clip();
      ctx.drawImage(beforeBmp, 0, 0, w, h);
      ctx.restore();
      // crisp divider line
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(splitX - 1, 0, 2, h);
      // corner labels
      const leftLabel = baselineLabel(baseline);
      const rightLabel = baseline.kind === 'before' ? t('studio.right.before') : baseline.kind === 'original' ? t('studio.right.original') : t('studio.right.currentRender');
      const drawTag = (text: string, x: number, align: 'left' | 'right') => {
        ctx.font = `600 ${Math.max(14, Math.round(h * 0.022))}px system-ui, -apple-system, sans-serif`;
        const padX = 12;
        const padY = 6;
        const tw = ctx.measureText(text).width;
        const th = Math.max(18, Math.round(h * 0.026));
        const bx = align === 'left' ? x : x - tw - padX * 2;
        ctx.fillStyle = 'rgba(15, 18, 24, 0.72)';
        ctx.fillRect(bx, 16, tw + padX * 2, th + padY * 2);
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + padX, 16 + (th + padY * 2) / 2);
      };
      drawTag(leftLabel, 16, 'left');
      drawTag(rightLabel, w - 16, 'right');
      const png = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error(t('studio.compareEncodeFailed')))), 'image/png'));
      download(png, `${scene.name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'room'}-compare.png`);
    } finally {
      beforeBmp.close();
      afterBmp.close();
    }
  };

  /**
   * 原始渲染 vs 参考照片增强: renders the original materials with the light as
   * it was before the photo's, keeps that picture, then puts the reference look back.
   * Nothing is saved or added to the undo history.
   */
  const compareReference = async () => {
    const engine = engineRef.current;
    if (!engine || abBusy) return;
    setRefOpen(false);
    setAbBusy(true);
    const st = useReference.getState().state;
    try {
      await engine.setReference(null);
      await engine.update({ ...((st.lightApplied?.before ?? {}) as Partial<StudioSettings>), material: { ...settingsRef.current.material, mode: 'original' } });
      await engine.waitForImage();
      await captureBaseline('raw');
    } finally {
      await engine.update({ ...settingsRef.current, material: { ...settingsRef.current.material, mode: 'enhanced' } });
      if (settingsRef.current.material.mode !== 'enhanced') setMaterial({ mode: 'enhanced' });
      await engine.setReference(resolveReference(useReference.getState().state, libParams.current));
      setAbBusy(false);
    }
  };

  /** an AI result (ComfyUI), shown on the left of the split: a picture only, never applied to the scene */
  const showAiResult = (blob: Blob, label: string) => {
    setBaseline((b) => {
      if (b) URL.revokeObjectURL(b.url);
      return { url: URL.createObjectURL(blob), kind: 'ai', label };
    });
    setAb(0.5);
    setRefOpen(false);
  };

  const togglePip = async (id: string | null) => {
    if (pip) URL.revokeObjectURL(pip.url);
    if (!id) return setPip(null);
    const blob = await photoBlob(id);
    setPip(blob ? { url: URL.createObjectURL(blob), id } : null);
  };

  const onHdri = async (file: File) => {
    try {
      const tex = await loadHdriFile(file);
      await engineRef.current?.setCustomEnvironment(tex);
      setCustomName(file.name);
      setSettings((s) => ({ ...s, lighting: 'custom' }));
    } catch (e) {
      setError(t('studio.hdriFailed', { msg: (e as Error).message }));
    }
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ---------------------------------------------------------------- AI Render

  /**
   * AI Render camera modes on the studio's own camera:
   *   current    the editor's 3D view, as the View tab's 当前视角
   *   eye        standing at 1.6 m with a 70° lens, full walls and ceiling
   *   dollhouse  from above, front walls and ceiling removed (one room or the whole home)
   */
  const applyAiCamera = (mode: CameraMode, index: number) => {
    const engine = engineRef.current;
    if (!engine) return;
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    setAiCamera(mode);
    engine.setLookUp(mode === 'eye');
    if (mode === 'current') {
      setView('current');
      viewRef.current.view = 'current';
      return applyView('current', 0);
    }
    if (mode === 'eye') {
      const idx = Math.max(0, index);
      const live = getLiveView();
      // standing where the editor's walk view stands, else in the chosen room
      const v = isInsideView(useScene.getState().viewMode) && live?.camera && index === aiRoom ? engine.viewFromCamera(live.camera) : map ? walkView(map, idx) : null;
      if (!v) return setError(t('studio.noRooms'));
      const dir = v.target.clone().sub(v.position).setY(0);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.normalize();
      const position = new THREE.Vector3(v.position.x, EYE_HEIGHT, v.position.z);
      setAiRoom(idx);
      setRoomIndex(idx);
      setView('walk');
      viewRef.current = { view: 'walk', roomIndex: idx };
      engine.setView({ position, target: position.clone().addScaledVector(dir, 3), fov: 70 });
      setFov(70);
      // every view starts on auto: the ceiling shows when the camera is under it
      if (settingsRef.current.ceiling !== 'auto') set({ ceiling: 'auto' });
      return updateCutaway();
    }
    const v = index >= 0 && map ? roomView(map, index, st.settings.wallHeight) : isoView(st.walls, st.settings.wallHeight);
    if (!v) return setError(t('studio.noRooms'));
    setAiRoom(index);
    if (index >= 0) setRoomIndex(index);
    const kind: ViewKind = index >= 0 ? 'room' : 'iso';
    setView(kind);
    viewRef.current = { view: kind, roomIndex: Math.max(0, index) };
    engine.setView(v);
    setFov(v.fov);
    const patch: Partial<StudioSettings> = {};
    if (settingsRef.current.cutaway !== 'hide') patch.cutaway = 'hide';
    if (settingsRef.current.ceiling !== 'auto') patch.ceiling = 'auto';
    if (Object.keys(patch).length) set(patch);
    updateCutaway();
  };

  const readEye = (): EyeParams | null => {
    const engine = engineRef.current;
    if (!engine) return null;
    const p = engine.camera.position;
    const d = engine.cameraTarget.sub(p);
    const len = d.length() || 1;
    return { x: p.x, z: p.z, height: p.y, yaw: THREE.MathUtils.radToDeg(Math.atan2(d.x, d.z)), pitch: THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, d.y / len)))), fov: engine.camera.fov };
  };
  const applyEye = (q: EyeParams) => {
    const engine = engineRef.current;
    if (!engine) return;
    const yaw = THREE.MathUtils.degToRad(q.yaw);
    const pitch = THREE.MathUtils.degToRad(q.pitch);
    const position = new THREE.Vector3(q.x, q.height, q.z);
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    engine.setView({ position, target: position.clone().addScaledVector(dir, 3), fov: q.fov });
    setFov(q.fov);
    updateCutaway();
  };
  const planBounds = useMemo(() => {
    const xs = scene.walls.flatMap((w) => [w.a.x, w.b.x]);
    const zs = scene.walls.flatMap((w) => [w.a.y, w.b.y]);
    return xs.length ? { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) } : { minX: -5, maxX: 5, minZ: -5, maxZ: 5 };
  }, [scene.walls]);

  /** Image 1: straight from the render engine (the studio copy has no grid, gizmos, labels or editor UI) */
  const captureAi = async (): Promise<Blob> => {
    const engine = engineRef.current;
    if (!engine || exporting) throw new Error(t('studio.open3d'));
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const label = t('ai.exportLabel');
    setExporting({ label, done: 0 });
    try {
      return (await engine.exportImage(AI_SOURCE.w, AI_SOURCE.h, settingsRef.current.samples, (done) => setExporting({ label, done }), ctrl.signal)).blob;
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  const exportImage = async (r: (typeof RESOLUTIONS)[number]) => {
    const engine = engineRef.current;
    if (!engine || exporting) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExporting({ label: r.id, done: 0 });
    try {
      const res = await engine.exportImage(r.w, r.h, settings.samples, (done) => setExporting({ label: r.id, done }), ctrl.signal);
      download(res.blob, `${scene.name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'room'}-${settings.mode}-${r.id}.png`);
      setLastExport({ label: r.id, mode: settings.mode, seconds: res.seconds, tiles: res.tiles, samples: settings.mode === 'photo' ? settings.samples : null, minSamples: res.minSamples, denoised: res.denoised });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(t('studio.exportFailed', { msg: (e as Error).message }));
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  const [bundleRes, setBundleRes] = useState<(typeof RESOLUTIONS)[number]['id']>('1080p');
  const exportBundle = async () => {
    const engine = engineRef.current;
    const r = RESOLUTIONS.find((x) => x.id === bundleRes)!;
    if (!engine || exporting) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExporting({ label: t('studio.bundle', { res: r.id }), bundle: true, done: 0 });
    try {
      const res = await engine.exportBundle(r.w, r.h, (done, step) => setExporting({ label: `${t('studio.bundle', { res: r.id })} · ${step}`, bundle: true, done }), ctrl.signal);
      download(res.blob, `${scene.name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'room'}-blender-${r.id}.zip`);
      setLastExport({ label: t('studio.bundleSize', { res: r.id, mb: (res.blob.size / 2 ** 20).toFixed(0) }), mode: settings.mode, seconds: res.seconds, tiles: 1, samples: settings.mode === 'photo' ? settings.samples : null, minSamples: null, denoised: false });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(t('studio.bundleFailed', { msg: (e as Error).message }));
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  const exportGlb = async () => {
    try {
      await exportSceneGlb(scene.name);
    } catch (e) {
      setError(t('studio.glbFailed', { msg: (e as Error).message }));
    }
  };

  const photo = settings.mode === 'photo';
  const canPhoto = !!device?.limits.pathTracing;
  const pct = photo && status.target ? Math.min(100, (status.samples / status.target) * 100) : 0;
  const roomChoice = view === 'room' || view === 'walk';
  const maxExport = device?.limits.maxExportWidth ?? 3840;
  const mem = stats.memory.scene + stats.memory.buffers + stats.memory.pathTracer;
  const sampling = ['rendering', 'denoising', 'complete', 'paused'].includes(status.stage);
  const toggleCompare = (on: boolean) => {
    const v = on ? 0.5 : null;
    setCompare(v);
    engineRef.current?.setCompare(v);
  };
  /** drag the baseline / current divider */
  const dragAb = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => setAb(Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
    e.stopPropagation();
  };

  /** drag the before / after divider across the canvas */
  const dragSplit = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const v = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      setCompare(v);
      engineRef.current?.setCompare(v);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className={theme === 'dark' ? 'studio dark' : 'studio'}>
      <header className="studio-bar">
        <strong>Render Studio</strong>
        <div className="seg">
          {MODES.map((m) => (
            <button
              key={m}
              className={settings.mode === m ? 'active' : ''}
              disabled={!ready || !!exporting || (m === 'photo' && !canPhoto)}
              title={m === 'photo' && !canPhoto ? t('studio.photoUnsupported') : t(`studio.modeHint.${m}`)}
              onClick={() => set({ mode: m })}
            >
              {t(`studio.mode.${m}`)}
            </button>
          ))}
        </div>
        {device && <span className="muted small" title={device.reduced ? t('studio.reducedTitle') : undefined}>{t('studio.deviceTier', { tier: TIER_LABEL[device.tier] })}{device.reduced ? t('studio.deviceReduced') : ''}{device.webgpu ? '' : t('studio.noWebgpu')}</span>}
        <div className="spacer" />
        <button onClick={onClose} disabled={!!exporting} title="Esc">{t('studio.close')}</button>
      </header>

      <div className="studio-body">
        <div className="studio-view" ref={frameRef}>
          {/* a fresh canvas per engine: one that held a lost WebGPU context cannot switch to WebGL */}
          <canvas key={generation} ref={canvasRef} />
          {photo && compare !== null && canvasRef.current && (
            <div className="studio-compare" style={{ left: canvasRef.current.offsetLeft, top: canvasRef.current.offsetTop, width: canvasRef.current.offsetWidth, height: canvasRef.current.offsetHeight }}>
              <span className="tag left">{t('studio.beforeDenoise')}</span>
              <span className="tag right">{t('studio.afterDenoise')}</span>
              <div className="handle" style={{ left: `${compare * 100}%` }} onPointerDown={dragSplit} title={t('studio.dragCompare')} />
            </div>
          )}
          {ab !== null && baseline && canvasRef.current && (
            <div className="studio-compare" style={{ left: canvasRef.current.offsetLeft, top: canvasRef.current.offsetTop, width: canvasRef.current.offsetWidth, height: canvasRef.current.offsetHeight }}>
              <img src={baseline.url} alt="" className="studio-baseline" style={{ clipPath: `inset(0 ${(1 - ab) * 100}% 0 0)` }} />
              <span className="tag left">{baselineLabel(baseline)}</span>
              <span className="tag right">{baseline.kind === 'before' ? t('studio.right.before') : baseline.kind === 'original' ? (settings.material.mode === 'enhanced' ? t('studio.right.original') : t('studio.right.current')) : baseline.kind === 'raw' ? t('studio.right.raw') : baseline.kind === 'ai' ? t('studio.right.ai') : t('studio.right.current')}</span>
              <div className="handle" style={{ left: `${ab * 100}%` }} onPointerDown={(e) => dragAb(e)} title={t('studio.dragCompare')} />
            </div>
          )}
          {aiGalleryOpen && <AiGallery onClose={() => useAiRender.getState().setGalleryOpen(false)} />}
          {pip && <img className="studio-pip" src={pip.url} alt={t('studio.refPhoto')} title={t('studio.refPhotoTitle')} />}
          {perfOpen && !refOpen && <PerfMonitor />}
          {!refOpen && (!ready || status.stage === 'materials' || status.stage === 'building' || status.stage === 'compiling') && !exporting && (
            <LoadingScreen
              overlay
              message={!ready ? (status.stage === 'materials' ? stageText('materials') : t('studio.preparing')) : stageText(status.stage)}
              progress={status.progress}
            />
          )}
          <div className="studio-status">
            {photo ? (
              <>
                {(status.stage === 'building' || status.stage === 'compiling' || status.stage === 'denoising') && <LoadingSpinner size={13} />}
                <span>{stageText(status.stage)}</span>
                {sampling && (
                  <>
                    <div className="studio-progress"><div style={{ width: `${status.stage === 'denoising' ? (status.progress ?? 0) * 100 : pct}%` }} /></div>
                    <span className="mono">
                      {Math.floor(status.samples)} / {status.target} spp
                      {status.stage === 'complete' && status.minSamples != null ? t('studio.minSamples', { n: status.minSamples }) : ''}
                    </span>
                    {status.renderSeconds != null && <span className="mono">{t('studio.elapsed', { t: clock(status.renderSeconds) })}</span>}
                    {status.stage === 'rendering' && status.etaSeconds != null && <span className="mono muted">{t('studio.eta', { t: clock(status.etaSeconds) })}</span>}
                    {status.stage === 'denoising' && <span className="mono">{Math.round((status.progress ?? 0) * 100)}%</span>}
                    {status.stage === 'complete' && <span className="muted">{status.denoised ? t('studio.denoised') : t('studio.notDenoised')}</span>}
                    {status.stage !== 'complete' && status.stage !== 'denoising' && (
                      <button className="small-btn" onClick={() => engineRef.current?.setPaused(status.stage !== 'paused')}>{status.stage === 'paused' ? t('studio.resume') : t('studio.stop')}</button>
                    )}
                  </>
                )}
                {(status.stage === 'building' || status.stage === 'compiling') && status.progress != null && <span className="mono">{Math.round(status.progress * 100)}%</span>}
              </>
            ) : status.stage === 'materials' ? (
              <>
                <LoadingSpinner size={13} />
                <span>{stageText('materials')}</span>
                <div className="studio-progress"><div style={{ width: `${(status.progress ?? 0) * 100}%` }} /></div>
              </>
            ) : (
              <>
                {!ready && <LoadingSpinner size={13} />}
                <span>{ready ? t('studio.navHint', { mode: t(settings.mode === 'realtime' ? 'studio.mode.realtime' : 'studio.mode.enhanced') }) : t('studio.preparing')}</span>
              </>
            )}
          </div>
          <div className="studio-stats mono">
            <span>{photo ? `${stats.samplesPerSecond.toFixed(1)} spp/s · ${stats.elapsed.toFixed(1)} s` : stats.fps ? `${Math.round(stats.fps)} FPS` : t('studio.idle')}</span>
            <span>{t('studio.trisTextures', { k: (stats.triangles / 1000).toFixed(0), n: stats.textures })}</span>
            <span>GPU ≈ {mem.toFixed(0)} MB</span>
          </div>
          {exporting && (
            <div className="studio-exporting">
              <LoadingSpinner size={28} />
              <div>{t(exporting.bundle ? 'studio.exportingBundle' : 'studio.exportingImage', { label: exporting.label, pct: Math.round(exporting.done * 100) })}</div>
              <div className="studio-progress wide"><div style={{ width: `${exporting.done * 100}%` }} /></div>
              <button onClick={() => abortRef.current?.abort()}>{t('studio.cancelRender')}</button>
            </div>
          )}
          {error && (
            <div className="error-box studio-error">
              <span>{error}</span>
              <button onClick={() => setError(null)}>{t('studio.ok')}</button>
            </div>
          )}
        </div>

        {panelCollapsed && <PanelRail side="studio" label={t('panel.studioShort')} onExpand={() => setPanelCollapsed(false)} />}
        <aside hidden={panelCollapsed} className={panelTab === 'ai' || panelTab === 'enhance' ? 'studio-panel wide' : 'studio-panel'} style={{ width: panelWidth ?? undefined, minWidth: tabsWidth || undefined }}>
          <div
            className="studio-resize"
            role="separator"
            aria-orientation="vertical"
            title={t('studio.resizePanel')}
            onPointerDown={startPanelResize}
            onDoubleClick={() => savePanelWidth(null)}
          />
          <div className="studio-panel-head">
            <CollapseButton side="studio" onClick={() => setPanelCollapsed(true)} />
          </div>
          <div className="studio-tabbody">
            {panelTab === 'view' && (
              <>
                <section>
                  <h3>{t('studio.view')}</h3>
                  <div className="seg studio-seg">
                    {(Object.keys(VIEW_LABEL) as ViewKind[]).map((k) => (
                      <button key={k} className={view === k ? 'active' : ''} disabled={!ready || ((k === 'room' || k === 'walk') && !rooms?.rooms.length)} onClick={() => { setView(k); viewRef.current.view = k; engineRef.current?.setLookUp(k === 'walk'); setAiCamera('current'); applyView(k, roomIndex, true); }}>
                        {VIEW_LABEL[k]}
                      </button>
                    ))}
                  </div>
                  {roomChoice && rooms && (
                    <label className="studio-field">
                      <span>{t('studio.room')}</span>
                      <select value={roomIndex} onChange={(e) => { const i = +e.target.value; setRoomIndex(i); viewRef.current.roomIndex = i; applyView(view, i); }}>
                        {rooms.rooms.map((r) => <option key={r.index} value={r.index}>{r.name} · {r.area.toFixed(1)} m²</option>)}
                      </select>
                    </label>
                  )}
                  <label className="studio-field">
                    <span>{t('studio.frontWalls')}</span>
                    <select value={settings.cutaway} disabled={view === 'walk'} onChange={(e) => set({ cutaway: e.target.value as StudioSettings['cutaway'] })}>
                      <option value="lower">{t('studio.cut.lower')}</option>
                      <option value="hide">{t('studio.cut.hide')}</option>
                      <option value="none">{t('studio.cut.none')}</option>
                    </select>
                  </label>
                  <label className="studio-field">
                    <span>{t('studio.ceiling')} <b className="muted">{stats.ceiling ? t('studio.ceilingShown') : t('studio.ceilingHidden')}</b></span>
                    <select value={settings.ceiling} onChange={(e) => set({ ceiling: e.target.value as StudioSettings['ceiling'] })}>
                      <option value="auto">{t('studio.ceiling.auto')}</option>
                      <option value="show">{t('studio.ceiling.show')}</option>
                      <option value="hide">{t('studio.ceiling.hide')}</option>
                    </select>
                  </label>
                  <Slider label={t('studio.fov')} value={fov} min={20} max={90} step={1} unit="°" onChange={(v) => { setFov(v); engineRef.current?.setFov(v); }} />
                  <div className="studio-row">
                    <button onClick={() => loadRoom()} disabled={!ready} title={t('studio.refreshTitle')}>{t('studio.refresh')}</button>
                    <label className="check"><input type="checkbox" checked={settings.ground} onChange={(e) => set({ ground: e.target.checked })} />{t('studio.ground')}</label>
                  </div>
                </section>

                <section>
                  <h3>{t('studio.compareTitle')}</h3>
                  <div className="studio-row">
                    <button onClick={compareFullOptimization} disabled={!ready || abBusy || !!exporting} title={t('studio.compareFullTitle')}>{abBusy ? t('studio.compareFullBusy') : t('studio.compareFull')}</button>
                    <button onClick={compareMaterials} disabled={!ready || abBusy || !!exporting} title={t('studio.compareMaterialsTitle')}>{t('studio.compareMaterials')}</button>
                  </div>
                  <div className="studio-row">
                    <button onClick={() => captureBaseline('manual')} disabled={!ready || !!exporting} title={t('studio.captureBaselineTitle')}>{t('studio.captureBaseline')}</button>
                    <button onClick={() => void exportComparisonPng()} disabled={!ready || !baseline || !!exporting} title={t('studio.exportCompareTitle')}>{t('studio.exportCompare')}</button>
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={ab !== null} disabled={!baseline} onChange={(e) => setAb(e.target.checked ? 0.5 : null)} />{t('studio.showCompare')}{baseline ? t('studio.showCompareLeft', { label: baselineLabel(baseline) }) : t('studio.showCompareNone')}
                  </label>
                </section>
              </>
            )}

            {panelTab === 'material' && (
              <>
                <section>
                  <EnhanceModeSwitch materialMode={settings.material.mode} onMaterialMode={(mode) => setMaterial({ mode })} />
                </section>
                <MaterialPanel
                  value={settings.material}
                  onChange={setMaterial}
                  report={report}
                  device={device}
                  busy={status.stage === 'materials'}
                  onChoose={chooseSlot}
                  onLocalMaps={() => void engineRef.current?.setFurniture(furnitureMeta(useScene.getState().scene))}
                />

                <section>
                  <h3>{t('studio.refTitle')}</h3>
                  <div className="muted small">
                    {t('studio.refSummary', { photos: reference.photos.length, bindings: reference.bindings.filter((b) => b.enabled).length })}{reference.lightApplied ? t('studio.refLightApplied') : ''}
                    {settings.material.mode === 'original' && reference.bindings.length > 0 ? t('studio.refHiddenOriginal') : ''}
                  </div>
                  <button className="primary" disabled={!ready} onClick={openRefFromStudio} title={t('studio.openRefTitle')}>{t('studio.openRef')}</button>
                  <label className="check">
                    <input type="checkbox" checked={reference.enabled} disabled={!reference.bindings.length} onChange={(e) => useReference.getState().change((s) => ({ ...s, enabled: e.target.checked }))} />{t('studio.refEnhance')}
                  </label>
                  <Slider label={t('studio.refStrength')} value={reference.strength} min={0} max={1} step={0.05} disabled={!reference.enabled || !reference.bindings.length} onChange={(v) => useReference.getState().change((s) => ({ ...s, strength: v }), { merge: 'strength' })} />
                  <div className="studio-row">
                    <button disabled={!ready || abBusy || !!exporting || (!reference.bindings.length && !reference.lightApplied)} onClick={() => { setRefBusy(true); void compareReference().finally(() => setRefBusy(false)); }} title={t('studio.refCompareTitle')}>{refBusy ? t('studio.refCompareBusy') : t('studio.refCompare')}</button>
                    <button onClick={() => useReference.getState().undo()} disabled={!useReference.getState().past.length} title={t('studio.undoRefTitle')}>{t('studio.undo')}</button>
                  </div>
                  {reference.photos.length > 0 && (
                    <label className="studio-field">
                      <span>{t('studio.pip')}</span>
                      <select value={pip?.id ?? ''} onChange={(e) => void togglePip(e.target.value || null)}>
                        <option value="">{t('studio.pipNone')}</option>
                        {reference.photos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </label>
                  )}
                </section>
              </>
            )}

            {panelTab === 'light' && (
              <>
                <section>
                  <h3>{t('studio.lighting')}</h3>
                  {settings.mode === 'realtime' ? (
                    <div className="muted small">{t('studio.realtimeLighting')}</div>
                  ) : (
                    <>
                      <div className="studio-field"><span>{t('studio.lightingPresets')}</span></div>
                      <div className="seg studio-seg">
                        {(['iso', 'interior'] as LightingProfile[]).map((id) => (
                          <button key={id} className={lightProfile === id ? 'active' : ''} title={SCENE_LIGHTING_PROFILES[id].description} onClick={() => applyLightingProfile(id)}>
                            {SCENE_LIGHTING_PROFILES[id].label}
                          </button>
                        ))}
                      </div>
                      <div className="seg studio-seg">
                        {(Object.keys(LIGHTING) as LightingPreset[]).map((p) => (
                          <button key={p} className={settings.lighting === p ? 'active' : ''} onClick={() => choosePreset(p)}>{LIGHTING[p].label}</button>
                        ))}
                        {customName && <button className={settings.lighting === 'custom' ? 'active' : ''} onClick={() => set({ lighting: 'custom' })}>HDRI</button>}
                      </div>
                      <label className="studio-field">
                        <span>{t('studio.environment')}</span>
                        <select value={settings.lighting === 'custom' ? 'custom' : settings.environment} onChange={(e) => (e.target.value === 'custom' ? set({ lighting: 'custom' }) : chooseEnvironment(e.target.value))}>
                          <option value="sky">{t('studio.envSky')}</option>
                          {hdris.map((h) => <option key={h.id} value={h.id}>CC0 HDRI · {h.label}</option>)}
                          {customName && <option value="custom">{t('studio.envCustom', { name: customName })}</option>}
                        </select>
                      </label>
                      <label className="btn studio-file">
                        {customName ? t('studio.hdriName', { name: customName }) : t('studio.loadHdri')}
                        <input type="file" accept=".hdr,.exr" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onHdri(f); }} />
                      </label>
                      <Slider label={t('studio.envIntensity')} value={settings.envIntensity} min={0} max={3} step={0.05} onChange={(v) => set({ envIntensity: v })} />
                      <Slider label={t('studio.envRotation')} value={settings.envRotation} min={0} max={360} step={1} unit="°" onChange={(v) => set({ envRotation: v })} />
                      <label className="check"><input type="checkbox" checked={settings.showBackground} onChange={(e) => set({ showBackground: e.target.checked })} />{t('studio.showBackground')}</label>
                      <label className="check"><input type="checkbox" checked={settings.sun} onChange={(e) => set({ sun: e.target.checked })} />{settings.lighting === 'night' ? t('studio.moon') : t('studio.sun')}</label>
                      <Slider label={t('studio.azimuth')} value={settings.sunAzimuth} min={0} max={360} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunAzimuth: v })} />
                      <Slider label={t('studio.elevation')} value={settings.sunElevation} min={2} max={89} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunElevation: v })} />
                      <Slider label={t('studio.intensity')} value={settings.sunIntensity} min={0} max={8} step={0.05} disabled={!settings.sun} onChange={(v) => set({ sunIntensity: v })} />
                      {photo && <Slider label={t('studio.softness')} value={settings.sunSoftness} min={0.27} max={8} step={0.05} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunSoftness: v })} />}
                      <label className="check"><input type="checkbox" checked={settings.roomLights} onChange={(e) => set({ roomLights: e.target.checked })} />{t('studio.roomLights')}</label>
                      <Slider label={t('studio.roomLightIntensity')} value={settings.roomLightIntensity} min={0} max={4} step={0.05} disabled={!settings.roomLights} onChange={(v) => set({ roomLightIntensity: v })} />
                    </>
                  )}
                </section>

                <section>
                  <h3>{t('studio.tone')}</h3>
                  {/* realtime always uses the editor's ACES Filmic, like the 3D view */}
                  {settings.mode !== 'realtime' && (
                    <label className="studio-field">
                      <span>{t('studio.toneMapping')}</span>
                      <select value={settings.toneMapping} onChange={(e) => set({ toneMapping: e.target.value as ToneMappingKind })}>
                        {TONE.map((tm) => <option key={tm.id} value={tm.id}>{tm.label}</option>)}
                      </select>
                    </label>
                  )}
                  {photo && (
                    <label className="check" title={t('studio.autoExposureTitle')}>
                      <input type="checkbox" checked={settings.autoExposure} onChange={(e) => set({ autoExposure: e.target.checked })} />{t('studio.autoExposure')} <span className="muted mono">×{stats.exposure.toFixed(2)}</span>
                    </label>
                  )}
                  {photo && settings.autoExposure ? (
                    <Slider label={t('studio.exposureComp')} value={settings.exposureComp} min={-3} max={3} step={0.1} unit=" EV" onChange={(v) => set({ exposureComp: v })} />
                  ) : (
                    <Slider label={t('studio.exposure')} value={settings.exposure} min={0.05} max={3} step={0.05} onChange={(v) => set({ exposure: v })} />
                  )}
                  {photo && (
                    <>
                      <Slider label={t('studio.whiteBalance')} value={settings.whiteBalance} min={2500} max={10000} step={50} unit=" K" onChange={(v) => set({ whiteBalance: v })} />
                      <Slider label={t('studio.tint')} value={settings.tint} min={-1} max={1} step={0.05} onChange={(v) => set({ tint: v })} />
                      <button className="small-btn" onClick={() => set({ whiteBalance: 6500, tint: 0, exposureComp: 0 })}>{t('studio.resetDefault')}</button>
                    </>
                  )}
                </section>

                {canPhoto && (
                  <section>
                    <h3>{t('studio.mode.photo')}</h3>
                    <div className="studio-field"><span>{t('studio.samples')}</span></div>
                    <div className="seg studio-seg">
                      {SAMPLE_STEPS.map((n) => (
                        <button key={n} className={settings.samples === n ? 'active' : ''} onClick={() => set({ samples: n })}>{n}</button>
                      ))}
                    </div>
                    <Slider label={t('studio.bounces')} value={settings.bounces} min={1} max={16} step={1} onChange={(v) => set({ bounces: v })} />
                    <label className="check" title={t('studio.denoiseTitle')}>
                      <input type="checkbox" checked={settings.denoise} onChange={(e) => { set({ denoise: e.target.checked }); if (!e.target.checked) toggleCompare(false); }} />{t('studio.denoise')}
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={compare !== null} disabled={!photo || !settings.denoise} onChange={(e) => toggleCompare(e.target.checked)} />{t('studio.denoiseCompare')}
                    </label>
                    <button onClick={() => engineRef.current?.restart()} disabled={!photo}>{t('studio.resample')}</button>
                  </section>
                )}
              </>
            )}

            {panelTab === 'export' && (
              <>
                <section>
                  <h3>{t('studio.export')}</h3>
                  {photo && <div className="muted small">{t('studio.exportNote', { spp: settings.samples, denoised: settings.denoise ? t('studio.exportNoteDenoised') : '' })}</div>}
                  <div className="studio-row">
                    {RESOLUTIONS.map((r) => (
                      <button
                        key={r.id}
                        className="primary"
                        disabled={!ready || !!exporting || r.w > maxExport || (photo && !sampling)}
                        onClick={() => exportImage(r)}
                        title={r.w > maxExport ? t('studio.maxExport', { px: maxExport }) : `${r.w} × ${r.h} PNG`}
                      >
                        {r.id}
                      </button>
                    ))}
                  </div>
                  <button onClick={exportGlb} disabled={!!exporting} title={t('studio.exportGlbTitle')}>{t('studio.exportGlb')}</button>
                  <div className="studio-row">
                    <button
                      onClick={exportBundle}
                      disabled={!ready || !!exporting || (photo && !sampling)}
                      title={t('studio.exportBundleTitle')}
                    >
                      {t('studio.exportBundle')}
                    </button>
                    <select value={bundleRes} onChange={(e) => setBundleRes(e.target.value as typeof bundleRes)} disabled={!!exporting} aria-label={t('studio.bundleRes')}>
                      {RESOLUTIONS.filter((r) => r.w <= Math.min(maxExport, 3840)).map((r) => (
                        <option key={r.id} value={r.id}>{r.id}</option>
                      ))}
                    </select>
                  </div>
                  {lastExport && (
                    <div className="muted small">
                      {t('studio.lastExport', { label: lastExport.label })}{lastExport.mode === 'photo' ? t('studio.lastExportPhoto', { spp: String(lastExport.samples), min: String(lastExport.minSamples), denoised: lastExport.denoised ? t('studio.lastExportDenoised') : '' }) : ''}{lastExport.tiles > 1 ? t('studio.lastExportTiles', { n: lastExport.tiles }) : ''}{lastExport.seconds.toFixed(1)} s
                    </div>
                  )}
                </section>

                {device && (
                  <section className="studio-device">
                    <h3>{t('studio.device')}</h3>
                    <dl>
                      <dt>GPU</dt><dd>{device.gpu || t('studio.unknown')}</dd>
                      <dt>{t('studio.tier')}</dt><dd>{t('studio.tierValue', { tier: TIER_LABEL[device.tier], mem: device.memoryGB ? t('studio.tierMem', { gb: device.memoryGB }) : '', cores: device.cores })}</dd>
                      <dt>{t('studio.textureLimit')}</dt><dd>{device.limits.textureSize}px{stats.downscaled ? t('studio.downscaled', { n: stats.downscaled }) : ''}</dd>
                      <dt>{t('studio.exportTiles')}</dt><dd>{t('studio.tileWidth', { px: device.limits.tileWidth })}</dd>
                      <dt>{t('studio.gpuMemory')}</dt><dd>{t('studio.gpuMemoryValue', { scene: stats.memory.scene.toFixed(0), buffers: stats.memory.buffers.toFixed(0), pt: stats.memory.pathTracer.toFixed(0) })}</dd>
                      <dt>{t('studio.meshes')}</dt><dd>{t('studio.meshesValue', { n: stats.meshes, tris: formatNumber(stats.triangles) })}</dd>
                      {photo && <><dt>{t('studio.resets')}</dt><dd>{t('studio.resetsValue', { n: stats.resets })}{stats.lastReset ? t('studio.lastResetValue', { reason: stats.lastReset }) : ''}</dd></>}
                    </dl>
                    {stats.degraded && <div className="warn">{stats.degraded}</div>}
                    <button
                      disabled={benching || !!exporting || !ready}
                      title={t('studio.benchTitle')}
                      onClick={async () => {
                        const engine = engineRef.current;
                        if (!engine) return;
                        setBenching(true);
                        try {
                          const r = await engine.benchmark(settings.mode === 'photo' ? 10 : 5);
                          setBench((b) => [...b, r]);
                          console.info('[render benchmark]', JSON.stringify(r));
                        } catch (e) {
                          setError(String((e as Error).message ?? e));
                        } finally {
                          setBenching(false);
                        }
                      }}
                    >
                      {benching ? t('studio.benching') : t('studio.bench')}
                    </button>
                    {bench.length > 0 && (
                      <table className="studio-bench mono">
                        <tbody>
                          {bench.map((r, i) => (
                            <tr key={i}>
                              <td>{t(`studio.mode.${r.mode}`)}</td>
                              <td>{r.width}×{r.height}</td>
                              <td>{r.fps !== undefined ? t('studio.benchFps', { fps: r.fps.toFixed(0), ms: r.worstFrameMs!.toFixed(0) }) : t('studio.benchSpp', { spp: r.samplesPerSecond!.toFixed(1), s: r.buildSeconds!.toFixed(1) })}</td>
                              <td>{r.gpuMB.toFixed(0)} MB</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                )}
              </>
            )}
            {panelTab === 'enhance' && (
              <AiEnhancePanel
                ready={ready}
                engine={ready ? engineRef.current : null}
                getLight={(): LightPatch => pickLight(settingsRef.current as unknown as Record<string, unknown>)}
                materialMode={settings.material.mode}
                onMaterialMode={(mode) => setMaterial({ mode })}
                onOpenReference={openRefFromStudio}
                onError={setError}
                report={report}
              />
            )}
            {panelTab === 'ai' && (
              <AiRenderPanel
                ready={ready}
                busy={!!exporting}
                camera={aiCamera}
                onCamera={applyAiCamera}
                roomIndex={aiRoom}
                rooms={rooms?.rooms.map((r) => ({ index: r.index, name: r.name, area: r.area })) ?? []}
                readEye={readEye}
                applyEye={applyEye}
                planBounds={planBounds}
                capture={captureAi}
                referencePhotos={reference.photos}
                onError={setError}
              />
            )}
          </div>
          <div className="studio-tabs" role="tablist" ref={tabsRef}>
            {STUDIO_TABS.map((id) => (
              <button
                key={id}
                role="tab"
                aria-selected={panelTab === id}
                className={panelTab === id ? 'active' : ''}
                onClick={() => choosePanelTab(id)}
                title={t(`studio.tabTitle.${id}`)}
              >
                {t(`studio.tab.${id}`)}
                {(id === 'enhance' || id === 'ai') && <span className="tab-beta">Beta</span>}
              </button>
            ))}
          </div>
        </aside>
      </div>
      {refOpen && (
        <Suspense
          fallback={
            <LoadingScreen
              className="refstudio"
              title={t('ref.title')}
              message={t('studio.loadingRef')}
              onBack={closeRef}
              backLabel={t('ref.back')}
            />
          }
        >
          <PhotoReferenceStudio
            engine={ready ? engineRef.current : null}
            report={report}
            samples={settings.samples}
            getLight={(): LightPatch => pickLight(settingsRef.current as unknown as Record<string, unknown>)}
            onClose={closeRef}
            onCompare={() => void compareReference()}
            onAiResult={showAiResult}
            onError={setError}
            onReloadScene={() => loadRoom()}
          />
        </Suspense>
      )}
    </div>
  );
}

function Slider({ label, value, min, max, step, unit = '', disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label className="studio-field">
      <span>{label} <b className="mono">{step < 1 ? value.toFixed(2) : Math.round(value)}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}
