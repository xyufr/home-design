import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { saveStudioTheme, studioTheme, type StudioTheme } from './theme';
import { exportableCopy, exportSceneGlb, getLiveView } from '../lib/exportGlb';
import { sceneRooms } from '../lib/rooms';
import { floorMask } from '../lib/floorMask';
import { useScene } from '../store/sceneStore';
import { detectDevice, gpuLostRecently, noteGpuLost, stepDown, TIER_LABEL, type DeviceProfile } from './device';
import { aiRunning } from './reference/segment';
import { LIGHTING, loadHdriFile, SCENE_LIGHTING_PROFILES, type LightingPreset, type LightingProfile } from './environments';
import { DEFAULT_SETTINGS, RenderEngine, SAMPLE_STEPS, type BenchmarkResult, type RenderMode, type ToneMappingKind, type StudioSettings, type StudioStats, type StudioStatus } from './RenderEngine';
import { frontWallIds, isoView, roomView, VIEW_LABEL, walkView, type ViewKind } from './views';
import { applianceDef } from '../lib/appliances';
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

const PhotoReferenceStudio = lazy(() => import('./reference/PhotoReferenceStudio'));

/**
 * Render Studio: photo renders of the current home, on the visitor's GPU.
 * 实时 / Enhanced / Photorealistic, 白天 / 黄昏 / 夜晚 or an HDRI, four camera
 * presets, PNG export up to 8K (tiled), and a full-scene GLB export.
 */
const MODE_LABEL: Record<RenderMode, string> = { realtime: '实时', enhanced: 'Enhanced', photo: 'Photorealistic' };

const RESOLUTIONS = [
  { id: '1080p', w: 1920, h: 1080 },
  { id: '2K', w: 2560, h: 1440 },
  { id: '4K', w: 3840, h: 2160 },
  { id: '8K', w: 7680, h: 4320 },
] as const;

const MODES: { id: RenderMode; label: string; hint: string }[] = [
  { id: 'realtime', label: '实时', hint: '与编辑器 3D 视图相同的实时渲染' },
  { id: 'enhanced', label: 'Enhanced', hint: 'HDRI 环境光、柔和阴影、环境光遮蔽' },
  { id: 'photo', label: 'Photorealistic', hint: '路径追踪：全局光照、柔和阴影、玻璃反射与折射' },
];

const STAGE: Record<StudioStatus['stage'], string> = {
  idle: '',
  materials: '材质增强中（分类、烘焙）…',
  building: '正在构建加速结构…',
  compiling: '正在编译着色器…',
  rendering: '路径追踪中',
  denoising: '降噪中（OIDN）',
  complete: '完成',
  paused: '已停止',
};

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
    out.set(`${f.id}#mattress`, { id: `${f.id}#mattress`, name: `${f.name} 床垫`, type: 'Mattress', variant: '', source: 'placeholder', materials: undefined });
  }
  return out;
}

/** what the studio was doing, in the lost-device message */
const STAGE_TEXT: Partial<Record<StudioStatus['stage'], string>> = {
  materials: '烘焙增强材质',
  building: '准备路径追踪',
  compiling: '编译着色器',
  rendering: 'Photorealistic 路径追踪',
  denoising: '降噪',
};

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
  return out;
}

/** m:ss for render times */
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export default function RenderStudio({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [theme, setTheme] = useState<StudioTheme>(studioTheme);
  const [device, setDevice] = useState<DeviceProfile | null>(null);
  const [settings, setSettings] = useState<StudioSettings>(() => restoreSettings(useScene.getState().scene.render?.studio));
  const [report, setReport] = useState<EnhanceReport | null>(null);
  const [hdris, setHdris] = useState<HdriEntry[]>([]);
  /** before / after: a captured image (left of the split) against the live view */
  const [baseline, setBaseline] = useState<{ url: string; label: string } | null>(null);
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
  const [exporting, setExporting] = useState<{ label: string; done: number } | null>(null);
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
  const [refOpen, setRefOpen] = useState(false);
  const [pip, setPip] = useState<{ url: string; id: string } | null>(null);
  const [refBusy, setRefBusy] = useState(false);
  const libParams = useRef(new Map<string, { sheen?: number; clearcoat?: number; metalness?: number; normalScale?: number; class?: string }>());

  /** cut away the walls between the camera and what it looks at (none when standing inside) */
  const updateCutaway = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const inside = viewRef.current.view === 'walk' || (viewRef.current.view === 'current' && useScene.getState().viewMode === 'walk');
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
    if (!v || !engineRef.current) return setError(kind === 'room' || kind === 'walk' ? '没有检测到封闭的房间' : '请先打开 3D 视图');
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
    if (!engine || !live) return setError('请先打开 3D 视图（分屏或 3D）');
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
    (async () => {
      let dev = await detectDevice();
      // a tier lighter after a GPU timeout: on this visit, or on one in the last days
      if (lost === 1 || (lost === 0 && gpuLostRecently())) dev = stepDown(dev);
      // lost twice: WebGL 2 keeps the studio going on this GPU, without path tracing
      if (lost >= 2 && dev.webgpu) dev = { ...dev, webgpu: false, reduced: true, limits: { ...dev.limits, pathTracing: false } };
      if (!alive) return;
      setDevice(dev);
      engine = new RenderEngine(canvasRef.current!, dev, setStatus, setStats);
      engine.onDeviceLost = (message) => {
        if (!alive) return;
        lostRef.current++;
        noteGpuLost();
        const again = lostRef.current >= 2;
        const doing = [STAGE_TEXT[statusRef.current.stage], aiRunning() ? 'AI 识别' : ''].filter(Boolean).join('、');
        // the driver's own words are for the console; the visitor gets what happened and what was done
        console.warn('Render Studio: GPU device lost', { doing, message });
        setError(
          `显卡超时，Windows / 驱动重置了显卡${doing ? `（当时正在${doing}）` : ''}。` +
            (again
              ? '渲染器已改用 WebGL 2 重新启动：可继续实时与 Enhanced 预览，Photorealistic 不可用。'
              : '渲染器已自动重启：切回实时模式，并降低纹理与阴影精度以减轻显卡负担（之后几天也按较低精度启动）。'),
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
      await loadRoom();
      applyView('current', 0);
      setReady(true);
      if (start.mode !== 'realtime') {
        if (start.mode === 'photo' && !dev.limits.pathTracing) setSettings((x) => ({ ...x, mode: 'enhanced' }));
        await engine.update({ mode: start.mode === 'photo' && !dev.limits.pathTracing ? 'enhanced' : start.mode });
      }
    })().catch((e) => setError(`渲染器初始化失败：${(e as Error).message}`));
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
    const firstSync = setInterval(() => {
      if (!engineRef.current || !alive) return;
      clearInterval(firstSync);
      syncReference(useReference.getState().state);
    }, 200);
    return () => {
      alive = false;
      unsub();
      clearTimeout(refTimer);
      clearInterval(firstSync);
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
      if (abortRef.current) abortRef.current.abort();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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
  const captureBaseline = async (label: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    const blob = await engine.capture();
    setBaseline((b) => {
      if (b) URL.revokeObjectURL(b.url);
      return { url: URL.createObjectURL(blob), label };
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
      await captureBaseline('Original Material');
      set({ material: { ...settingsRef.current.material, mode: was === 'original' ? 'enhanced' : was } });
    } finally {
      setAbBusy(false);
    }
  };

  /**
   * Same-camera before/after comparison: renders the pre-optimization baseline
   * (original IKEA materials, procedural floor, procedural sky, ACES) from the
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
      await captureBaseline('优化前');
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
      const leftLabel = baseline.label;
      const rightLabel = baseline.label === '优化前' ? '优化后（PBR + 自然光）' : baseline.label === 'Original Material' ? 'Enhanced Material' : '当前渲染';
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
      const png = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('对比图编码失败'))), 'image/png'));
      download(png, `${scene.name.replace(/[^\w一-鿿-]+/g, '_') || 'room'}-compare.png`);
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
      await captureBaseline('原始渲染');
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
      return { url: URL.createObjectURL(blob), label };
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
      setError(`HDRI 读取失败：${(e as Error).message}`);
    }
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportImage = async (r: (typeof RESOLUTIONS)[number]) => {
    const engine = engineRef.current;
    if (!engine || exporting) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExporting({ label: r.id, done: 0 });
    try {
      const res = await engine.exportImage(r.w, r.h, settings.samples, (done) => setExporting({ label: r.id, done }), ctrl.signal);
      download(res.blob, `${scene.name.replace(/[^\w一-鿿-]+/g, '_') || 'room'}-${settings.mode}-${r.id}.png`);
      setLastExport({ label: r.id, mode: settings.mode, seconds: res.seconds, tiles: res.tiles, samples: settings.mode === 'photo' ? settings.samples : null, minSamples: res.minSamples, denoised: res.denoised });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(`导出失败：${(e as Error).message}`);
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
    setExporting({ label: `Blender 场景包 ${r.id}`, done: 0 });
    try {
      const res = await engine.exportBundle(r.w, r.h, (done, step) => setExporting({ label: `Blender 场景包 ${r.id} · ${step}`, done }), ctrl.signal);
      download(res.blob, `${scene.name.replace(/[^\w一-鿿-]+/g, '_') || 'room'}-blender-${r.id}.zip`);
      setLastExport({ label: `Blender 场景包 ${r.id}（${(res.blob.size / 2 ** 20).toFixed(0)} MB）`, mode: settings.mode, seconds: res.seconds, tiles: 1, samples: settings.mode === 'photo' ? settings.samples : null, minSamples: null, denoised: false });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(`导出 Blender 场景包失败：${(e as Error).message}`);
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  const exportGlb = async () => {
    try {
      await exportSceneGlb(scene.name);
    } catch (e) {
      setError(`导出 GLB 失败：${(e as Error).message}`);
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
              key={m.id}
              className={settings.mode === m.id ? 'active' : ''}
              disabled={!ready || !!exporting || (m.id === 'photo' && !canPhoto)}
              title={m.id === 'photo' && !canPhoto ? '此设备不支持（需要 WebGPU 及足够的显存）' : m.hint}
              onClick={() => set({ mode: m.id })}
            >
              {m.label}
            </button>
          ))}
        </div>
        {device && <span className="muted small" title={device.reduced ? '显卡曾超时：已自动降低纹理、阴影与天空精度，7 天后恢复' : undefined}>本机 GPU · 性能等级 {TIER_LABEL[device.tier]}{device.reduced ? '（显卡超时后已降低）' : ''}{device.webgpu ? '' : ' · 无 WebGPU'}</span>}
        <div className="spacer" />
        <button
          onClick={() => {
            const next = theme === 'dark' ? 'light' : 'dark';
            setTheme(next);
            saveStudioTheme(next);
          }}
          title="切换渲染界面的浅色 / 深色样式"
        >
          {theme === 'dark' ? '浅色界面' : '深色界面'}
        </button>
        <button onClick={onClose} disabled={!!exporting} title="Esc">关闭</button>
      </header>

      <div className="studio-body">
        <div className="studio-view" ref={frameRef}>
          {/* a fresh canvas per engine: one that held a lost WebGPU context cannot switch to WebGL */}
          <canvas key={generation} ref={canvasRef} />
          {photo && compare !== null && canvasRef.current && (
            <div className="studio-compare" style={{ left: canvasRef.current.offsetLeft, top: canvasRef.current.offsetTop, width: canvasRef.current.offsetWidth, height: canvasRef.current.offsetHeight }}>
              <span className="tag left">降噪前</span>
              <span className="tag right">降噪后</span>
              <div className="handle" style={{ left: `${compare * 100}%` }} onPointerDown={dragSplit} title="拖动对比" />
            </div>
          )}
          {ab !== null && baseline && canvasRef.current && (
            <div className="studio-compare" style={{ left: canvasRef.current.offsetLeft, top: canvasRef.current.offsetTop, width: canvasRef.current.offsetWidth, height: canvasRef.current.offsetHeight }}>
              <img src={baseline.url} alt="" className="studio-baseline" style={{ clipPath: `inset(0 ${(1 - ab) * 100}% 0 0)` }} />
              <span className="tag left">{baseline.label}</span>
              <span className="tag right">{baseline.label === '优化前' ? '优化后（PBR + 自然光）' : baseline.label === 'Original Material' ? (settings.material.mode === 'enhanced' ? 'Enhanced Material' : '当前') : baseline.label === '原始渲染' ? '参考照片增强' : baseline.label.startsWith('AI') ? '当前渲染（3D 场景未改动）' : '当前'}</span>
              <div className="handle" style={{ left: `${ab * 100}%` }} onPointerDown={(e) => dragAb(e)} title="拖动对比" />
            </div>
          )}
          {pip && <img className="studio-pip" src={pip.url} alt="参考照片" title="参考照片（仅显示）" />}
          <div className="studio-status">
            {photo ? (
              <>
                <span>{STAGE[status.stage]}</span>
                {sampling && (
                  <>
                    <div className="studio-progress"><div style={{ width: `${status.stage === 'denoising' ? (status.progress ?? 0) * 100 : pct}%` }} /></div>
                    <span className="mono">
                      {Math.floor(status.samples)} / {status.target} spp
                      {status.stage === 'complete' && status.minSamples != null ? `（每像素最少 ${status.minSamples}）` : ''}
                    </span>
                    {status.renderSeconds != null && <span className="mono">用时 {clock(status.renderSeconds)}</span>}
                    {status.stage === 'rendering' && status.etaSeconds != null && <span className="mono muted">剩余 ≈ {clock(status.etaSeconds)}</span>}
                    {status.stage === 'denoising' && <span className="mono">{Math.round((status.progress ?? 0) * 100)}%</span>}
                    {status.stage === 'complete' && <span className="muted">{status.denoised ? '已降噪' : '未降噪'}</span>}
                    {status.stage !== 'complete' && status.stage !== 'denoising' && (
                      <button className="small-btn" onClick={() => engineRef.current?.setPaused(status.stage !== 'paused')}>{status.stage === 'paused' ? '继续' : '停止'}</button>
                    )}
                  </>
                )}
                {(status.stage === 'building' || status.stage === 'compiling') && status.progress != null && <span className="mono">{Math.round(status.progress * 100)}%</span>}
              </>
            ) : status.stage === 'materials' ? (
              <>
                <span>{STAGE.materials}</span>
                <div className="studio-progress"><div style={{ width: `${(status.progress ?? 0) * 100}%` }} /></div>
              </>
            ) : (
              <span>{ready ? `${settings.mode === 'realtime' ? '实时' : 'Enhanced'} · 拖动旋转、滚轮缩放、右键平移` : '正在准备…'}</span>
            )}
          </div>
          <div className="studio-stats mono">
            <span>{photo ? `${stats.samplesPerSecond.toFixed(1)} spp/s · ${stats.elapsed.toFixed(1)} s` : stats.fps ? `${Math.round(stats.fps)} FPS` : '静止（按需渲染）'}</span>
            <span>{(stats.triangles / 1000).toFixed(0)}k 三角面 · {stats.textures} 纹理</span>
            <span>GPU ≈ {mem.toFixed(0)} MB</span>
          </div>
          {exporting && (
            <div className="studio-exporting">
              <div>正在导出 {exporting.label}{exporting.label.startsWith('Blender') ? '' : ' 图片'}… {Math.round(exporting.done * 100)}%</div>
              <div className="studio-progress wide"><div style={{ width: `${exporting.done * 100}%` }} /></div>
              <button onClick={() => abortRef.current?.abort()}>取消渲染</button>
            </div>
          )}
          {error && (
            <div className="error-box studio-error">
              <span>{error}</span>
              <button onClick={() => setError(null)}>知道了</button>
            </div>
          )}
        </div>

        <aside className="studio-panel">
          <section>
            <h3>视角</h3>
            <div className="seg studio-seg">
              {(Object.keys(VIEW_LABEL) as ViewKind[]).map((k) => (
                <button key={k} className={view === k ? 'active' : ''} disabled={!ready || ((k === 'room' || k === 'walk') && !rooms?.rooms.length)} onClick={() => { setView(k); viewRef.current.view = k; applyView(k, roomIndex, true); }}>
                  {VIEW_LABEL[k]}
                </button>
              ))}
            </div>
            {roomChoice && rooms && (
              <label className="studio-field">
                <span>房间</span>
                <select value={roomIndex} onChange={(e) => { const i = +e.target.value; setRoomIndex(i); viewRef.current.roomIndex = i; applyView(view, i); }}>
                  {rooms.rooms.map((r) => <option key={r.index} value={r.index}>{r.name} · {r.area.toFixed(1)} m²</option>)}
                </select>
              </label>
            )}
            <label className="studio-field">
              <span>前方墙体</span>
              <select value={settings.cutaway} disabled={view === 'walk'} onChange={(e) => set({ cutaway: e.target.value as StudioSettings['cutaway'] })}>
                <option value="lower">降低</option>
                <option value="hide">隐藏</option>
                <option value="none">实体</option>
              </select>
            </label>
            <label className="studio-field">
              <span>天花板 <b className="muted">{stats.ceiling ? '显示中' : '隐藏中'}</b></span>
              <select value={settings.ceiling} onChange={(e) => set({ ceiling: e.target.value as StudioSettings['ceiling'] })}>
                <option value="auto">自动（室内视角显示，俯视隐藏）</option>
                <option value="show">显示</option>
                <option value="hide">隐藏</option>
              </select>
            </label>
            <Slider label="视野" value={fov} min={20} max={90} step={1} unit="°" onChange={(v) => { setFov(v); engineRef.current?.setFov(v); }} />
            <div className="studio-row">
              <button onClick={() => loadRoom()} disabled={!ready} title="编辑房间后，重新读取 3D 视图的内容">刷新场景</button>
              <label className="check"><input type="checkbox" checked={settings.ground} onChange={(e) => set({ ground: e.target.checked })} />地面</label>
            </div>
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
            <h3>Photo Reference Studio</h3>
            <div className="muted small">
              {reference.photos.length} 张参考照片 · {reference.bindings.filter((b) => b.enabled).length} 个绑定{reference.lightApplied ? ' · 已应用照片光照' : ''}
              {settings.material.mode === 'original' && reference.bindings.length > 0 ? '（Original Material 下不显示）' : ''}
            </div>
            <button className="primary" disabled={!ready} onClick={() => setRefOpen(true)} title="上传真实室内照片，选区绑定家具，匹配 CC0 PBR 材质，估计自然光，导出 ComfyUI 工作流">打开 Photo Reference Studio</button>
            <label className="check">
              <input type="checkbox" checked={reference.enabled} disabled={!reference.bindings.length} onChange={(e) => useReference.getState().change((s) => ({ ...s, enabled: e.target.checked }))} />参考照片增强
            </label>
            <Slider label="增强强度" value={reference.strength} min={0} max={1} step={0.05} disabled={!reference.enabled || !reference.bindings.length} onChange={(v) => useReference.getState().change((s) => ({ ...s, strength: v }), { merge: 'strength' })} />
            <div className="studio-row">
              <button disabled={!ready || abBusy || !!exporting || (!reference.bindings.length && !reference.lightApplied)} onClick={() => { setRefBusy(true); void compareReference().finally(() => setRefBusy(false)); }} title="原始材质与光照 vs 参考照片增强，左右拖动对比">{refBusy ? '渲染原始画面…' : '原始 vs 参考增强'}</button>
              <button onClick={() => useReference.getState().undo()} disabled={!useReference.getState().past.length} title="撤销参考照片的上一步">撤销</button>
            </div>
            {reference.photos.length > 0 && (
              <label className="studio-field">
                <span>画面角落显示参考照片</span>
                <select value={pip?.id ?? ''} onChange={(e) => void togglePip(e.target.value || null)}>
                  <option value="">不显示</option>
                  {reference.photos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            )}
          </section>

          <section>
            <h3>渲染前后对比</h3>
            <div className="studio-row">
              <button onClick={compareFullOptimization} disabled={!ready || abBusy || !!exporting} title="在当前同一视角下，渲染优化前（原始材质 + 程序天空）并与当前优化渲染左右对比">{abBusy ? '正在渲染对比基准…' : '优化前 vs 优化后'}</button>
              <button onClick={compareMaterials} disabled={!ready || abBusy || !!exporting} title="仅对比原始材质与增强 PBR 材质">原始 vs 增强材质</button>
            </div>
            <div className="studio-row">
              <button onClick={() => captureBaseline('基准')} disabled={!ready || !!exporting} title="记录当前画面为对比基准，之后修改任意设置（材质、光照、降噪…）再对比">记录当前为基准</button>
              <button onClick={() => void exportComparisonPng()} disabled={!ready || !baseline || !!exporting} title="导出带标注的同视角左右对比截图 PNG">导出对比截图</button>
            </div>
            <label className="check">
              <input type="checkbox" checked={ab !== null} disabled={!baseline} onChange={(e) => setAb(e.target.checked ? 0.5 : null)} />显示对比{baseline ? `（左：${baseline.label}）` : '（先生成或记录基准）'}
            </label>
          </section>

          <section>
            <h3>光照</h3>
            {settings.mode === 'realtime' ? (
              <div className="muted small">实时模式使用编辑器的灯光；切换到 Enhanced 或 Photorealistic 以使用 HDRI 与昼夜光照。</div>
            ) : (
              <>
                <div className="studio-field"><span>场景光照预设</span></div>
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
                  <span>环境贴图</span>
                  <select value={settings.lighting === 'custom' ? 'custom' : settings.environment} onChange={(e) => (e.target.value === 'custom' ? set({ lighting: 'custom' }) : chooseEnvironment(e.target.value))}>
                    <option value="sky">程序天空（随预设与太阳方向）</option>
                    {hdris.map((h) => <option key={h.id} value={h.id}>CC0 HDRI · {h.label}</option>)}
                    {customName && <option value="custom">自定义：{customName}</option>}
                  </select>
                </label>
                <label className="btn studio-file">
                  {customName ? `HDRI：${customName}` : '载入 HDRI（.hdr / .exr）…'}
                  <input type="file" accept=".hdr,.exr" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onHdri(f); }} />
                </label>
                <Slider label="环境强度" value={settings.envIntensity} min={0} max={3} step={0.05} onChange={(v) => set({ envIntensity: v })} />
                <Slider label="环境旋转" value={settings.envRotation} min={0} max={360} step={1} unit="°" onChange={(v) => set({ envRotation: v })} />
                <label className="check"><input type="checkbox" checked={settings.showBackground} onChange={(e) => set({ showBackground: e.target.checked })} />显示为背景</label>
                <label className="check"><input type="checkbox" checked={settings.sun} onChange={(e) => set({ sun: e.target.checked })} />{settings.lighting === 'night' ? '月光' : '阳光'}</label>
                <Slider label="方位" value={settings.sunAzimuth} min={0} max={360} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunAzimuth: v })} />
                <Slider label="高度" value={settings.sunElevation} min={2} max={89} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunElevation: v })} />
                <Slider label="强度" value={settings.sunIntensity} min={0} max={8} step={0.05} disabled={!settings.sun} onChange={(v) => set({ sunIntensity: v })} />
                {photo && <Slider label="阴影柔和度（光源大小）" value={settings.sunSoftness} min={0.27} max={8} step={0.05} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunSoftness: v })} />}
                <label className="check"><input type="checkbox" checked={settings.roomLights} onChange={(e) => set({ roomLights: e.target.checked })} />室内灯光（每个房间）</label>
                <Slider label="灯光强度" value={settings.roomLightIntensity} min={0} max={4} step={0.05} disabled={!settings.roomLights} onChange={(v) => set({ roomLightIntensity: v })} />
              </>
            )}
          </section>

          <section>
            <h3>色调</h3>
            <label className="studio-field">
              <span>色调映射</span>
              <select value={settings.toneMapping} onChange={(e) => set({ toneMapping: e.target.value as ToneMappingKind })}>
                {TONE.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            {photo && (
              <label className="check" title="按画面平均亮度自动曝光（白天 / 黄昏 / 夜晚各有目标亮度）">
                <input type="checkbox" checked={settings.autoExposure} onChange={(e) => set({ autoExposure: e.target.checked })} />自动曝光 <span className="muted mono">×{stats.exposure.toFixed(2)}</span>
              </label>
            )}
            {photo && settings.autoExposure ? (
              <Slider label="曝光补偿" value={settings.exposureComp} min={-3} max={3} step={0.1} unit=" EV" onChange={(v) => set({ exposureComp: v })} />
            ) : (
              <Slider label="曝光" value={settings.exposure} min={0.05} max={3} step={0.05} onChange={(v) => set({ exposure: v })} />
            )}
            {photo && (
              <>
                <Slider label="白平衡" value={settings.whiteBalance} min={2500} max={10000} step={50} unit=" K" onChange={(v) => set({ whiteBalance: v })} />
                <Slider label="色调偏移（绿 ↔ 品红）" value={settings.tint} min={-1} max={1} step={0.05} onChange={(v) => set({ tint: v })} />
                <button className="small-btn" onClick={() => set({ whiteBalance: 6500, tint: 0, exposureComp: 0 })}>恢复默认</button>
              </>
            )}
          </section>

          {canPhoto && (
            <section>
              <h3>Photorealistic</h3>
              <div className="studio-field"><span>采样数（预览与导出）</span></div>
              <div className="seg studio-seg">
                {SAMPLE_STEPS.map((n) => (
                  <button key={n} className={settings.samples === n ? 'active' : ''} onClick={() => set({ samples: n })}>{n}</button>
                ))}
              </div>
              <Slider label="光线反弹次数" value={settings.bounces} min={1} max={16} step={1} onChange={(v) => set({ bounces: v })} />
              <label className="check" title="Open Image Denoise（WebGPU），使用反照率与法线辅助缓冲，保留纹理与边缘">
                <input type="checkbox" checked={settings.denoise} onChange={(e) => { set({ denoise: e.target.checked }); if (!e.target.checked) toggleCompare(false); }} />降噪（OIDN · 反照率 + 法线）
              </label>
              <label className="check">
                <input type="checkbox" checked={compare !== null} disabled={!photo || !settings.denoise} onChange={(e) => toggleCompare(e.target.checked)} />降噪前后对比
              </label>
              <button onClick={() => engineRef.current?.restart()} disabled={!photo}>重新采样</button>
            </section>
          )}

          <section>
            <h3>导出</h3>
            {photo && <div className="muted small">每块采样到 {settings.samples} spp{settings.denoise ? '，降噪后' : ''}再导出（与预览相同的曝光、白平衡与色调映射）</div>}
            <div className="studio-row">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.id}
                  className="primary"
                  disabled={!ready || !!exporting || r.w > maxExport || (photo && !sampling)}
                  onClick={() => exportImage(r)}
                  title={r.w > maxExport ? `此设备最高导出 ${maxExport} 像素宽` : `${r.w} × ${r.h} PNG`}
                >
                  {r.id}
                </button>
              ))}
            </div>
            <button onClick={exportGlb} disabled={!!exporting} title="墙体、门窗、地板、家具及纹理；PNG 纹理，可直接导入 Blender">导出完整场景 GLB</button>
            <div className="studio-row">
              <button
                onClick={exportBundle}
                disabled={!ready || !!exporting || (photo && !sampling)}
                title="一个 .zip：渲染图、Albedo / Normal / Depth 通道、带当前材质的场景 GLB、相机与灯光 scene.json、环境贴图，以及在本机 Blender Cycles 中重新渲染的 Python 脚本"
              >
                导出 Blender 场景包
              </button>
              <select value={bundleRes} onChange={(e) => setBundleRes(e.target.value as typeof bundleRes)} disabled={!!exporting} aria-label="场景包分辨率">
                {RESOLUTIONS.filter((r) => r.w <= Math.min(maxExport, 3840)).map((r) => (
                  <option key={r.id} value={r.id}>{r.id}</option>
                ))}
              </select>
            </div>
            {lastExport && (
              <div className="muted small">
                上次导出：{lastExport.label} · {lastExport.mode === 'photo' ? `${lastExport.samples} spp（每像素最少 ${lastExport.minSamples}）${lastExport.denoised ? ' · 已降噪' : ''} · ` : ''}{lastExport.tiles > 1 ? `${lastExport.tiles} 块拼接 · ` : ''}{lastExport.seconds.toFixed(1)} s
              </div>
            )}
          </section>

          {device && (
            <section className="studio-device">
              <h3>设备与性能</h3>
              <dl>
                <dt>GPU</dt><dd>{device.gpu || '未知'}</dd>
                <dt>等级</dt><dd>{TIER_LABEL[device.tier]}{device.memoryGB ? ` · 内存 ≥ ${device.memoryGB} GB` : ''} · {device.cores} 核</dd>
                <dt>纹理上限</dt><dd>{device.limits.textureSize}px{stats.downscaled ? `（已缩小 ${stats.downscaled} 张）` : ''}</dd>
                <dt>导出分块</dt><dd>{device.limits.tileWidth}px 宽</dd>
                <dt>GPU 内存</dt><dd>场景 {stats.memory.scene.toFixed(0)} · 缓冲 {stats.memory.buffers.toFixed(0)} · 路径追踪 {stats.memory.pathTracer.toFixed(0)} MB（估算）</dd>
                <dt>网格</dt><dd>{stats.meshes} 个 · {stats.triangles.toLocaleString()} 三角面</dd>
                {photo && <><dt>采样重置</dt><dd>{stats.resets} 次{stats.lastReset ? `（最近：${stats.lastReset}）` : ''}</dd></>}
              </dl>
              {stats.degraded && <div className="warn">{stats.degraded}</div>}
              <button
                disabled={benching || !!exporting || !ready}
                title="在当前模式和视角下测试：实时 / Enhanced 绕场景旋转 5 秒计 FPS；Photorealistic 采样 10 秒计 spp/s"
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
                {benching ? '测试中…' : '性能测试（当前模式）'}
              </button>
              {bench.length > 0 && (
                <table className="studio-bench mono">
                  <tbody>
                    {bench.map((r, i) => (
                      <tr key={i}>
                        <td>{MODE_LABEL[r.mode]}</td>
                        <td>{r.width}×{r.height}</td>
                        <td>{r.fps !== undefined ? `${r.fps.toFixed(0)} FPS · 最慢 ${r.worstFrameMs!.toFixed(0)} ms` : `${r.samplesPerSecond!.toFixed(1)} spp/s · 构建 ${r.buildSeconds!.toFixed(1)} s`}</td>
                        <td>{r.gpuMB.toFixed(0)} MB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}
        </aside>
      </div>
      {refOpen && (
        <Suspense fallback={<div className="refstudio studio-loading">正在载入 Photo Reference Studio…</div>}>
          <PhotoReferenceStudio
            engine={engineRef.current}
            report={report}
            samples={settings.samples}
            getLight={(): LightPatch => pickLight(settingsRef.current as unknown as Record<string, unknown>)}
            onClose={() => setRefOpen(false)}
            onCompare={() => void compareReference()}
            onAiResult={showAiResult}
            onError={setError}
            onReloadScene={() => void loadRoom()}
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
