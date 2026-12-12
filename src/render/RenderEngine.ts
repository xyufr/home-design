import * as THREE from 'three/webgpu';
import { pass, mrt, normalView, normalWorld, positionView, screenUV, builtinAOContext, texture, uniform, uv, vec3, vec4, mix, step, abs, smoothstep, float } from 'three/tsl';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RectAreaLightTexturesLib } from 'three/examples/jsm/lights/RectAreaLightTexturesLib.js';
import { OIDNDenoiser, WebGPUPathTracer } from 'three-gpu-pathtracer/webgpu';
import { initUNetFromURL } from 'oidn-webgpu';
import type { FloorMask } from '../lib/floorMask';
import { floorDetailMaps } from '../lib/floorMaterials';
import { ceilingTriangles, overFloor } from './ceiling';
import { buildFloorPbr } from './floorPbr';
import { whiteBalanceGain } from './color';
import { directionFromAngles, LIGHTING, proceduralSky, type LightingPreset } from './environments';
import type { DeviceProfile } from './device';
import { applyCutaway, type Cutaway, type ViewCamera } from './views';
import { MaterialEnhancer, type EnhanceReport, type FurnitureMeta } from './materials/enhancer';
import { loadLibrary } from './materials/library';
import { DEFAULT_ENHANCE, type EnhanceSettings } from './materials/types';
import { blenderMatrix, CYCLES_SCRIPT, encodeRgbe, flattenFactors, floatToPng, linearToSrgb, readme, toBlender, type BundleSceneJson } from './blenderBundle';
import { zip, type ZipEntry } from '../lib/zip';
import { createEmptyPasses, FramePerfTracker, registerPerfTarget, type PassBreakdown, type PerfPassKind } from '../lib/perfMonitor';
import { estimateTextureBytes, initKtx2Support } from '../lib/ktx2';
import { purgeUnusedResources } from '../lib/resourceCache';
import { ReferenceSurfaces } from './reference/surfaces';
import { pruneLoaded } from './enhance/textureSet';
import { SceneBatcher } from './sceneBatcher';
import type { ResolvedReference } from './reference/types';
import type { IdLegendEntry } from './reference/storage';
import { t } from '../i18n';

/** passes renderPasses can make: linear albedo, world / view normals, view depth (metres), object ids */
export type AovKind = 'albedo' | 'normal' | 'normalView' | 'depth' | 'id';


let ltcReady = false;
/** load the area-light BRDF tables once per page (shared by every engine) */
function ensureRectAreaLtc() {
  if (ltcReady) return;
  THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());
  ltcReady = true;
}

/**
 * Render Studio engine. Everything runs on the visitor's GPU:
 *  - realtime:  the editor's own look (hemisphere + sun, shadow map)
 *  - enhanced:  HDRI image lighting, soft shadow maps, ambient occlusion (GTAO)
 *  - photo:     three-gpu-pathtracer: progressive path tracing with global
 *               illumination, soft shadows, glass reflection and refraction
 * One WebGPURenderer serves all three (path tracing needs WebGPU; the raster
 * modes also run on its WebGL 2 fallback). The scene is a copy of the 3D view:
 * Models keep their geometry, size, position and materials.
 */
export type RenderMode = 'realtime' | 'enhanced' | 'photo';

export interface StudioSettings {
  mode: RenderMode;
  lighting: LightingPreset | 'custom';
  envIntensity: number;
  /** degrees */
  envRotation: number;
  showBackground: boolean;
  sun: boolean;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  sunColor: string;
  roomLights: boolean;
  roomLightIntensity: number;
  exposure: number;
  cutaway: Cutaway;
  ground: boolean;
  /** photo mode: samples per pixel, for the preview and for exports */
  samples: number;
  bounces: number;
  /** photo mode: Open Image Denoise (WebGPU) guided by albedo + normal */
  denoise: boolean;
  /** photo mode: meter the image and expose for the preset's key; `exposureComp` (EV) on top */
  autoExposure: boolean;
  exposureComp: number;
  /** photo mode: white balance, kelvin (6500 = neutral), and green ↔ magenta tint */
  whiteBalance: number;
  tint: number;
  toneMapping: ToneMappingKind;
  /** photo mode: angular radius of the sun, degrees: bigger = softer shadows */
  sunSoftness: number;
  /** auto: shown when the camera is indoors, hidden from above */
  ceiling: 'auto' | 'show' | 'hide';
  /** material enhancement engine (materials/) */
  material: EnhanceSettings;
  /** environment light: 'sky' (generated from the preset) or a CC0 HDRI id from the material library */
  environment: string;
}

export interface SelectionGizmoSpec {
  id: string;
  position: { x: number; y: number };
  rotation: number;
  elevation: number;
  dims: { width: number; depth: number; height: number };
  active?: 'rotate' | 'height' | null;
  /** false: only the box, to point a piece out (no rotate ring or height arrow to drag) */
  handles?: boolean;
}

export type ToneMappingKind = 'aces' | 'agx' | 'neutral';
const TONE_MAPPING: Record<ToneMappingKind, THREE.ToneMapping> = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
};

export const SAMPLE_STEPS = [64, 128, 256, 512, 1024, 2048] as const;

export const DEFAULT_SETTINGS: StudioSettings = {
  mode: 'realtime',
  lighting: 'day',
  envIntensity: LIGHTING.day.envIntensity,
  envRotation: 0,
  showBackground: true,
  sun: true,
  sunAzimuth: LIGHTING.day.sunAzimuth,
  sunElevation: LIGHTING.day.sunElevation,
  sunIntensity: LIGHTING.day.sunIntensity,
  sunColor: LIGHTING.day.sunColor,
  roomLights: LIGHTING.day.roomLights,
  roomLightIntensity: 0.45,
  exposure: LIGHTING.day.exposure,
  cutaway: 'lower',
  ground: true,
  samples: 256,
  bounces: 8,
  denoise: true,
  autoExposure: true,
  exposureComp: 0.1,
  whiteBalance: 6300,
  tint: 0,
  toneMapping: 'agx',
  sunSoftness: 2.8,
  ceiling: 'auto',
  material: DEFAULT_ENHANCE,
  environment: 'overcast',
};

export interface StudioStatus {
  stage: 'idle' | 'materials' | 'building' | 'compiling' | 'rendering' | 'denoising' | 'complete' | 'paused';
  /** average samples per pixel so far (photo mode) */
  samples: number;
  target: number;
  /** fraction of the current stage, when known */
  progress: number | null;
  /** fewest samples any pixel has, measured on the GPU when the image completes */
  minSamples?: number;
  /** seconds spent sampling since the image restarted */
  renderSeconds?: number;
  /** estimated seconds until `target` samples */
  etaSeconds?: number | null;
  /** whether the shown image is denoised */
  denoised?: boolean;
}

export interface StudioStats {
  fps: number;
  /** photo mode: samples per pixel per second */
  samplesPerSecond: number;
  /** photo mode: seconds since the image restarted */
  elapsed: number;
  triangles: number;
  meshes: number;
  textures: number;
  /** estimated GPU memory, MB: scene data, render buffers, path tracer data */
  memory: { scene: number; buffers: number; pathTracer: number };
  /** textures scaled down to the device's limit */
  downscaled: number;
  /** what was turned off to keep frames smooth, if anything */
  degraded: string | null;
  /** photo mode: times the accumulated image was restarted, and the last reason */
  resets: number;
  lastReset: string;
  /** exposure in use (photo mode: metered when auto exposure is on) */
  exposure: number;
  /** whether the ceiling is shown */
  ceiling: boolean;
}

export interface BenchmarkResult {
  mode: RenderMode;
  width: number;
  height: number;
  seconds: number;
  /** realtime / enhanced: frames per second while the camera orbits */
  fps?: number;
  /** slowest frame, ms */
  worstFrameMs?: number;
  /** photo: samples per pixel reached, and how fast */
  samples?: number;
  samplesPerSecond?: number;
  /** photo: seconds spent building the BVH before the first sample */
  buildSeconds?: number;
  /** GPU memory three.js tracks (geometry, textures, buffers), MB */
  gpuMB: number;
  estimateMB: number;
}

export interface ExportResult {
  blob: Blob;
  seconds: number;
  tiles: number;
  /** photo: fewest / mean samples per pixel actually accumulated, measured per tile */
  minSamples: number | null;
  avgSamples: number | null;
  denoised: boolean;
}

export interface RoomLight {
  x: number;
  y: number;
  area: number;
}

const EDITOR_BACKGROUND = new THREE.Color('#eef1f4');
/**
 * The 3D view's own lights (components/Viewer3D), which the realtime mode
 * copies so it looks like the editor and the guided tour: a sky / ground
 * hemisphere fill (warmer and a little stronger indoors), the sun, and a dim
 * environment for reflections, under ACES Filmic at exposure 1.
 */
const EDITOR_LOOK = {
  hemiSky: '#fbfcff',
  hemiSkyIndoors: '#fff2dc',
  hemiGround: '#cfc6b8',
  hemiIntensity: 0.48,
  hemiIntensityIndoors: 0.59,
  sunColor: '#fffaf2',
  sunIntensity: 1.65,
  sunDirection: new THREE.Vector3(6, 9, -5.5).normalize(),
  envIntensity: 0.23,
} as const;
/**
 * The lighting presets and sliders are tuned for the path tracer, where walls
 * and ceilings shadow the sky. The Enhanced (raster) mode has no such
 * occlusion beyond a little AO, so the same sky would light every surface of
 * the room as if it stood outdoors and wash the picture out. It scales the
 * environment and the sun down by these factors and uses ACES Filmic like the
 * realtime mode; measured on the demo flat, that gives the 3D view's
 * brightness and contrast.
 */
const RASTER_ENV_SCALE = 0.3;
const RASTER_SUN_SCALE = 0.8;
const NO_BACKGROUND = new THREE.Color('#d9dde2');
const AWAY = -1000;
const _upAxis = new THREE.Vector3(0, 1, 0);
const _scratchSize = new THREE.Vector2();

/**
 * A copy of a canvas texture with a sub-pixel blur: the path tracer samples
 * textures without mipmaps, so detail finer than a pixel (the floor's wood grain,
 * a line every ~1.6 texels) beats against the pixel grid as stripes. This takes
 * out roughly what the first mip level would, keeping boards and seams.
 */
function prefiltered(tex: THREE.Texture): THREE.Texture {
  const img = tex.image as HTMLCanvasElement | undefined;
  if (!img?.getContext) return tex;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.filter = 'blur(0.8px)';
  // draw wrapped copies around the edges so the blur tiles seamlessly
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) ctx.drawImage(img, dx * img.width, dy * img.height);
  const t = tex.clone();
  t.source = new THREE.Source(c);
  t.needsUpdate = true;
  return t;
}
/** photo mode room light: a disc of this radius, metres */
const PANEL_RADIUS = 0.2;
/** photo mode sun: a disc this far away, metres */
const SUN_DISTANCE = 400;
/** photo mode: how long the camera must be still before tracing restarts */
const CAMERA_SETTLE_MS = 200;

export class RenderEngine {
  readonly camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 500);
  private renderer!: THREE.WebGPURenderer;
  private controls!: OrbitControls;
  private scene = new THREE.Scene();
  private content = new THREE.Group();
  private room: THREE.Object3D | null = null;
  private walls: { cut: Set<string> } = { cut: new Set() };
  private sun = new THREE.DirectionalLight('#fff4e5', 3);
  private editorLights = new THREE.Group();
  private editorHemi = new THREE.HemisphereLight(EDITOR_LOOK.hemiSky, EDITOR_LOOK.hemiGround, EDITOR_LOOK.hemiIntensity);
  private roomLights = new THREE.Group();
  private ground: THREE.Mesh;
  private pipeline: THREE.RenderPipeline | null = null;
  private pathTracer: WebGPUPathTracer | null = null;
  private pathScene = false;
  private sky: THREE.Texture | null = null;
  private customEnv: THREE.Texture | null = null;
  private skyTimer = 0;
  /**
   * Photo mode: the camera is moving. Every camera change voids the samples so
   * far, so while it moves the view is drawn by the rasteriser and tracing
   * restarts once it has been still for CAMERA_SETTLE_MS.
   */
  private cameraMoving = false;
  private settleTimer = 0;
  /** the ceiling was shown or hidden since tracing last took the camera */
  private ceilingChanged = false;
  private settings: StudioSettings = { ...DEFAULT_SETTINGS };
  private dirty = true;
  private exporting = false;
  /** benchmark: orbit the camera a little every frame */
  private spin = 0;
  private drawn = 0;
  private worstFrame = 0;
  private lastFrame = 0;
  private status: StudioStatus = { stage: 'idle', samples: 0, target: 0, progress: null };
  private owned: THREE.Material[] = [];
  private ownedTextures = new Map<string, THREE.Texture>();
  private frames = 0;
  private frameClock = performance.now();
  private slowSeconds = 0;
  private stats: StudioStats = { fps: 0, samplesPerSecond: 0, elapsed: 0, triangles: 0, meshes: 0, textures: 0, memory: { scene: 0, buffers: 0, pathTracer: 0 }, downscaled: 0, degraded: null, resets: 0, lastReset: '', exposure: 1, ceiling: false };
  /** photo mode lights: the sun as a distant disc, a ceiling downlight per room, and soft daylight portals at exterior windows */
  private sunDisc = new THREE.RectAreaLight('#ffffff', 1, 1, 1);
  private roomPanels = new THREE.Group();
  private windowPortals = new THREE.Group();
  private floorMesh: THREE.Mesh | null = null;
  private floorRaw: THREE.MeshStandardMaterial | null = null;
  private floorOriginal: THREE.Material | null = null;
  private floorEnhanced: THREE.Material | null = null;
  private floorPbrSize = 0;
  private ceiling: THREE.Mesh | null = null;
  private ceilingShown = false;
  private mask: FloorMask | null = null;
  private wallHeight = 2.6;
  private denoiser: OIDNDenoiser | null = null;
  /** photo display: the tracer's image → white balance, before / after split → tone mapping */
  private display: { after: THREE.RenderTarget; before: THREE.RenderTarget; quad: THREE.QuadMesh; gain: ReturnType<typeof uniform>; split: ReturnType<typeof uniform>; afterNode: ReturnType<typeof texture>; beforeNode: ReturnType<typeof texture> } | null = null;
  private compare: number | null = null;
  private presentDirty = true;
  /** the tracer reported the image complete (all samples, denoised); cleared on every restart */
  private completeFired = false;
  private meter = { target: new THREE.RenderTarget(64, 36, { type: THREE.FloatType, depthBuffer: false }), busy: false, last: 0, value: 0 };
  private aoEnabled: boolean;
  private perf = new FramePerfTracker();
  private unregisterPerf: (() => void) | null = null;
  private passStack: { kind: PerfPassKind; uid: string; startCalls: number; startTris: number; childCalls: number; childTris: number }[] = [];
  private framePasses: PassBreakdown = createEmptyPasses();
  private framePassUids: { kind: PerfPassKind; uid: string }[] = [];
  private gpuResolveInFlight = false;
  private lastShadowSize = 2048;
  /** called when the camera stops moving, to recompute the wall cutaway */
  onCameraSettled: (() => void) | null = null;
  /** called with what the material engine did, after each run */
  onMaterials: ((r: EnhanceReport) => void) | null = null;
  /** the GPU device is gone (a driver timeout, a reset): the engine stops drawing and must be replaced */
  onDeviceLost: ((message: string) => void) | null = null;
  private enhancer: MaterialEnhancer;
  private furniture = new Map<string, FurnitureMeta>();
  private enhanceTimer = 0;
  private enhanceRun: Promise<void> | null = null;
  private enhanceAbort: AbortController | null = null;
  private contentGen = 0;
  private disposed = false;
  private hdris = new Map<string, Promise<THREE.Texture>>();
  private loadedHdri = new Map<string, THREE.Texture>();
  private hdriSun = new Map<string, boolean>();
  /** Photo Reference Studio: floor and wall layer, and the resolved bindings */
  private surfaces = new ReferenceSurfaces();
  private batcher = new SceneBatcher();
  private reference: ResolvedReference | null = null;
  /** Preview-only 3D selection gizmo (only visible during paintPreview, never in Render Studio or exports) */
  private gizmoGroup: THREE.Group | null = null;
  private gizmoSpec: SelectionGizmoSpec | null = null;
  private gizmoBadgeIdle: THREE.CanvasTexture | null = null;
  private gizmoBadgeActive: THREE.CanvasTexture | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    readonly device: DeviceProfile,
    private onStatus: (s: StudioStatus) => void,
    private onStats: (s: StudioStats) => void,
  ) {
    this.aoEnabled = device.limits.ambientOcclusion;
    this.enhancer = new MaterialEnhancer(device.tier);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: '#c9c4ba', roughness: 0.95 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.sun.castShadow = true;
    const initShadowSize = Math.min(device.limits.shadowMapSize, 2048);
    this.lastShadowSize = initShadowSize;
    this.sun.shadow.mapSize.set(initShadowSize, initShadowSize);
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.needsUpdate = true;
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.02;
    // the editor's lights, for the realtime mode
    this.editorLights.add(this.editorHemi);
    (this.sunDisc as unknown as { isCircular: boolean }).isCircular = true;
    (this.sunDisc as unknown as { visibleToCameraRays: boolean }).visibleToCameraRays = false;
    this.sunDisc.visible = false;
    this.scene.add(this.content, this.ground, this.sun, this.sun.target, this.editorLights, this.roomLights, this.roomPanels, this.windowPortals, this.sunDisc);
  }

  async init() {
    // RectAreaLights (sun disc, window portals, ceiling panels) need the LTC
    // lookup textures; without them the raster pass fails to build its
    // shaders ("Cannot read properties of null (reading 'LTC_FLOAT_1')")
    ensureRectAreaLtc();
    this.renderer = new THREE.WebGPURenderer({
      canvas: this.canvas,
      antialias: true,
      forceWebGL: !this.device.webgpu,
      trackTimestamp: true,
    } as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
    // three.js only logs a lost device: stop drawing and let the studio start a new engine
    this.renderer.onDeviceLost = (info: { message?: string; reason?: string | null }) => {
      this.renderer.setAnimationLoop(null);
      this.unregisterPerf?.();
      this.unregisterPerf = null;
      this.onDeviceLost?.([info.message, info.reason].filter(Boolean).join(' · '));
    };
    await this.renderer.init();
    if (this.disposed) return;
    initKtx2Support(this.renderer);
    this.enhancer.setRenderer(this.renderer);
    this.attachPassInspector();
    this.applyToneMapping();
    this.renderer.shadowMap.enabled = true;
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.01;
    this.controls.addEventListener('change', () => this.cameraMoved());
    this.controls.addEventListener('end', () => this.onCameraSettled?.());
    this.renderer.setAnimationLoop(() => this.frame());
    this.applyMode();
    this.unregisterPerf?.();
    this.unregisterPerf = registerPerfTarget({
      kind: 'custom',
      setActive: (active) => this.perf.setActive(active),
      invalidate: () => {
        if (this.settings.mode !== 'photo') this.dirty = true;
      },
      sample: () => {
        const info = this.renderer.info as unknown as {
          memory?: { geometries?: number; textures?: number; programs?: number };
        };
        const dom = this.renderer.domElement;
        return this.perf.sample({
          scene: this.scene as unknown as Parameters<FramePerfTracker['sample']>[0]['scene'],
          pixelRatio: this.renderer.getPixelRatio(),
          bufferW: dom.width,
          bufferH: dom.height,
          geometries: info.memory?.geometries ?? 0,
          textures: info.memory?.textures ?? 0,
          programs: typeof info.memory?.programs === 'number' ? info.memory.programs : 0,
          shadowSize: this.sun.shadow.mapSize.width || this.lastShadowSize,
          gpuMemMB: this.estimateMB(),
        });
      },
    });
  }

  /** Marks cached shadow maps dirty so they re-render once on the next raster frame. */
  private markShadowsDirty() {
    this.sun.shadow.needsUpdate = true;
    for (const l of this.roomLights.children as THREE.PointLight[]) {
      if (l.castShadow) l.shadow.needsUpdate = true;
    }
  }

  /**
   * Hooks WebGPURenderer's built-in inspector (`beginRender`/`finishRender`) to measure
   * exact per-pass Draw Calls, Triangles, and GPU timestamp durations with near-zero
   * overhead when PerfMonitor is closed.
   */
  private attachPassInspector() {
    const inspector = (this.renderer as unknown as {
      inspector?: {
        beginRender: (uid: string, scene: THREE.Object3D, camera: THREE.Camera, rt: THREE.RenderTarget | null) => void;
        finishRender: (uid: string) => void;
      };
    }).inspector;
    if (!inspector) return;
    const origBegin = inspector.beginRender.bind(inspector);
    const origFinish = inspector.finishRender.bind(inspector);
    const readInfo = () => {
      const ri = (this.renderer.info as unknown as {
        render?: { drawCalls?: number; calls?: number; triangles?: number };
      }).render;
      return { calls: ri?.drawCalls ?? ri?.calls ?? 0, tris: ri?.triangles ?? 0 };
    };
    inspector.beginRender = (uid, scene, camera, rt) => {
      origBegin(uid, scene, camera, rt);
      if (!this.perf.isActive()) return;
      const isShadow =
        (typeof scene.name === 'string' && scene.name.startsWith('Shadow Map')) ||
        Boolean((scene as THREE.Scene).overrideMaterial);
      const isMain = !isShadow && scene === this.scene && !this.renderer.getMRT();
      const kind: PerfPassKind = isShadow ? 'shadow' : isMain ? 'main' : 'other';
      const cur = readInfo();
      this.passStack.push({ kind, uid, startCalls: cur.calls, startTris: cur.tris, childCalls: 0, childTris: 0 });
    };
    inspector.finishRender = (uid) => {
      origFinish(uid);
      if (!this.perf.isActive() || this.passStack.length === 0) return;
      const top = this.passStack.pop()!;
      const cur = readInfo();
      // Guard against renderer.info.reset() resetting counters mid-pipeline
      const rawCalls = cur.calls >= top.startCalls ? cur.calls - top.startCalls : cur.calls;
      const rawTris = cur.tris >= top.startTris ? cur.tris - top.startTris : cur.tris;
      const exclCalls = Math.max(0, rawCalls - top.childCalls);
      const exclTris = Math.max(0, rawTris - top.childTris);
      const bucket = this.framePasses[top.kind];
      bucket.count++;
      bucket.calls += exclCalls;
      bucket.triangles += exclTris;
      if (top.uid) this.framePassUids.push({ kind: top.kind, uid: top.uid });
      if (this.passStack.length > 0) {
        const parent = this.passStack[this.passStack.length - 1];
        parent.childCalls += rawCalls;
        parent.childTris += rawTris;
      }
    };
  }

  /** Asynchronously resolves WebGPU/WebGL2 render timestamp queries into FramePerfTracker. */
  private scheduleGpuTimestampRead(uids: { kind: PerfPassKind; uid: string }[]) {
    if (this.gpuResolveInFlight || !this.renderer) return;
    const backend = this.renderer.backend as unknown as {
      trackTimestamp?: boolean;
      getTimestamp?: (uid: string) => number;
    };
    if (!backend?.trackTimestamp) return;
    this.gpuResolveInFlight = true;
    const snapUids = uids.slice();
    void this.renderer
      .resolveTimestampsAsync('render')
      .then(() => {
        if (!this.perf.isActive()) return;
        const total = (this.renderer.info as unknown as { render?: { timestamp?: number } }).render?.timestamp;
        let mainMs = 0;
        let shadowMs = 0;
        let otherMs = 0;
        let hasPerPass = false;
        if (typeof backend.getTimestamp === 'function') {
          for (const entry of snapUids) {
            const ms = backend.getTimestamp(entry.uid);
            if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
              hasPerPass = true;
              if (entry.kind === 'main') mainMs += ms;
              else if (entry.kind === 'shadow') shadowMs += ms;
              else otherMs += ms;
            }
          }
        }
        const resolvedTotal = hasPerPass ? mainMs + shadowMs + otherMs : typeof total === 'number' && total > 0 ? total : null;
        if (resolvedTotal !== null && resolvedTotal > 0) {
          this.perf.recordGpuTime(
            resolvedTotal,
            hasPerPass
              ? {
                  main: mainMs > 0 ? mainMs : null,
                  shadow: shadowMs,
                  other: otherMs,
                }
              : undefined,
          );
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.gpuResolveInFlight = false;
      });
  }

  get pathTracingAvailable() {
    return this.device.limits.pathTracing;
  }

  // ---------------------------------------------------------------- content

  /**
   * Puts a copy of the room in the studio (the copy is owned by the studio from
   * now on). `mask` is the enclosed floor, for the ceiling.
   */
  async setContent(room: THREE.Object3D, lights: RoomLight[], wallHeight: number, mask: FloorMask | null, furniture: Map<string, FurnitureMeta> = new Map()) {
    const gen = ++this.contentGen;
    this.enhanceAbort?.abort();
    this.batcher.dispose();
    if (this.room) this.content.remove(this.room);
    this.disposeOwned();
    this.floorMesh = null;
    this.floorRaw = null;
    this.floorOriginal = null;
    this.floorEnhanced = null;
    this.floorPbrSize = 0;
    const downscaled = this.prepareMaterials(room);
    this.room = room;
    this.furniture = furniture;
    this.content.add(room);
    this.wallHeight = wallHeight;
    this.mask = mask && !mask.fallback ? mask : null;
    await new Promise((r) => setTimeout(r, 0));
    if (this.disposed || gen !== this.contentGen) return;
    await this.upgradeFloor();
    if (this.disposed || gen !== this.contentGen) return;
    await new Promise((r) => setTimeout(r, 0));
    if (this.disposed || gen !== this.contentGen) return;
    await this.enhance(false);
    if (this.disposed || gen !== this.contentGen) return;
    this.buildCeiling();
    this.placeRoomLights(lights, wallHeight);
    this.buildWindowPortals(room);
    this.fitSunAndGround();
    applyCutaway(room, this.walls.cut, this.settings.cutaway);
    await new Promise((r) => setTimeout(r, 0));
    if (this.disposed || gen !== this.contentGen) return;
    this.rebuildBatches();
    this.measureScene(downscaled);
    this.pathScene = false;
    if (this.settings.environment !== 'sky') await this.loadEnvironment(this.settings.environment).catch(() => undefined);
    if (this.disposed || gen !== this.contentGen) return;
    this.applyLighting(true);
    if (this.settings.mode === 'photo') await this.startPath();
    if (this.disposed || gen !== this.contentGen) return;
    this.dirty = true;
  }

  private rebuildBatches() {
    if (!this.room) return;
    this.batcher.build(this.room, { mergeWalls: this.settings.mode !== 'photo' });
    this.markShadowsDirty();
  }

  /**
   * - the app's window glass becomes real glass (transmission, IOR 1.5)
   * - materials the path tracer cannot use become MeshStandardMaterial
   * - textures over the device's size limit are scaled down (on copies)
   * Model materials are otherwise kept as they are.
   */
  private prepareMaterials(root: THREE.Object3D): number {
    // Cap raster/studio texture dimension at <=2048 px (4096² RGBA8 costs 85 MB per texture!)
    const cap = Math.min(this.device.limits.textureSize, 2048);
    let downscaled = 0;
    const smaller = (tex: THREE.Texture): THREE.Texture => {
      const img = tex.image as { width?: number; height?: number } | null;
      if (!img?.width || !img.height || Math.max(img.width, img.height) <= cap || (tex as THREE.DataTexture).isDataTexture) return tex;
      const hit = this.ownedTextures.get(tex.uuid);
      if (hit) return hit;
      const k = cap / Math.max(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * k);
      canvas.height = Math.round(img.height * k);
      canvas.getContext('2d')!.drawImage(tex.image as CanvasImageSource, 0, 0, canvas.width, canvas.height);
      const copy = tex.clone();
      copy.source = new THREE.Source(canvas);
      copy.needsUpdate = true;
      this.ownedTextures.set(tex.uuid, copy);
      downscaled++;
      return copy;
    };
    const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'transmissionMap', 'clearcoatNormalMap'] as const;
    const fix = (m: THREE.Material): THREE.Material => {
      if (m.name === 'glass') {
        // clear architectural window glass (avoids the editor's opaque blue tint while keeping realistic Fresnel reflections)
        const g = new THREE.MeshPhysicalMaterial({
          name: 'glass',
          color: new THREE.Color('#f8fbfc'),
          transmission: 0.98,
          roughness: 0.015,
          metalness: 0,
          ior: 1.5,
          thickness: 0.003,
          attenuationColor: new THREE.Color('#ffffff'),
          attenuationDistance: 10,
          specularIntensity: 0.5,
          transparent: false,
          opacity: 1,
        });
        this.owned.push(g);
        return g;
      }
      let out = m;
      if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const src = m as THREE.MeshBasicMaterial;
        out = new THREE.MeshStandardMaterial({ color: src.color ?? 0xffffff, map: src.map ?? null, transparent: src.transparent, opacity: src.opacity, side: src.side, roughness: 0.8 });
        this.owned.push(out);
      }
      const rec = out as unknown as Record<string, THREE.Texture | null>;
      const big = MAPS.some((k) => rec[k] && smaller(rec[k]!) !== rec[k]);
      if (big) {
        if (out === m) {
          out = m.clone();
          this.owned.push(out);
        }
        const r = out as unknown as Record<string, THREE.Texture | null>;
        for (const k of MAPS) if (r[k]) r[k] = smaller(r[k]!);
      }
      return out;
    };
    const wallMats = new Map<string, THREE.MeshStandardMaterial>();
    const fixWallMat = (m: THREE.Material): THREE.Material => {
      const std = m as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial || std.map) return fix(m);
      const key = `${std.color.getHexString()}|${std.roughness}|${std.metalness}|${std.side}`;
      let shared = wallMats.get(key);
      if (!shared) {
        shared = std;
        wallMats.set(key, shared);
        this.owned.push(shared);
      } else if (shared !== std) {
        // Dispose redundant clone created by exportableCopy().solidWall()
        std.dispose();
      }
      return shared;
    };
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const isWallSeg = !!(o.parent && o.parent.parent?.userData.wallId && o.parent === o.parent.parent.children[0]);
      if (isWallSeg && !Array.isArray(mesh.material)) {
        mesh.material = fixWallMat(mesh.material);
      } else {
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(fix) : fix(mesh.material);
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mats.some((m) => m.name === 'glass')) mesh.castShadow = false;
      if (mesh.name === 'room-floor' && !Array.isArray(mesh.material)) {
        // Defer building floorWithDetail (3 extra textures) until user actually switches to Original mode
        this.floorMesh = mesh;
        this.floorRaw = mesh.material as THREE.MeshStandardMaterial;
        if (this.settings.material.mode === 'original') {
          const orig = this.floorWithDetail(this.floorRaw, mesh.userData.floorMaterial);
          mesh.material = orig;
          this.floorOriginal = orig;
        }
      }
    });
    return downscaled;
  }

  /** Lazily builds the detailed procedural floor material only when Original mode is shown. */
  private ensureFloorOriginal(): THREE.Material | null {
    if (this.floorOriginal) return this.floorOriginal;
    if (!this.floorMesh || !this.floorRaw) return null;
    this.floorOriginal = this.floorWithDetail(this.floorRaw, this.floorMesh.userData.floorMaterial);
    return this.floorOriginal;
  }

  /**
   * Builds a real-world-scale CC0 PBR wood / stone floor material for the
   * enhanced mode, keeping the procedural floor for Original Material comparison.
   * Real-time mode uses 1024² floor maps; Enhanced / Photo upgrade to 2048² on high tier.
   */
  private async upgradeFloor() {
    const mesh = this.floorMesh;
    const base = this.floorRaw;
    if (!mesh || !base) return;
    const targetMax = this.settings.mode === 'realtime' ? 1024 : this.device.limits.textureSize;
    const wantSize = targetMax >= 2048 ? 2048 : 1024;
    if (this.floorEnhanced && this.floorPbrSize === wantSize) return;
    const pbr = await buildFloorPbr(mesh.userData.floorMaterial, targetMax);
    if (!pbr) return;
    const g = mesh.geometry as THREE.PlaneGeometry;
    const w = g.parameters?.width ?? (this.mask ? this.mask.cols * this.mask.res : 4);
    const h = g.parameters?.height ?? (this.mask ? this.mask.rows * this.mask.res : 4);
    const tile = (t: THREE.Texture) => {
      const c = t.clone();
      c.repeat.set(w / pbr.tileSize, h / pbr.tileSize);
      c.needsUpdate = true;
      this.ownedTextures.set(c.uuid, c);
      return c;
    };
    const mat = new THREE.MeshPhysicalMaterial({
      name: 'room-floor-pbr',
      color: 0xffffff,
      map: tile(pbr.map),
      normalMap: tile(pbr.normalMap),
      normalScale: new THREE.Vector2(pbr.normalScale, pbr.normalScale),
      roughnessMap: tile(pbr.roughnessMap),
      roughness: 1,
      metalness: 0,
      clearcoat: pbr.clearcoat,
      clearcoatRoughness: pbr.clearcoatRoughness,
      alphaMap: base.alphaMap,
      alphaTest: base.alphaTest,
    });
    if (this.floorEnhanced) {
      const prev = this.floorEnhanced as THREE.MeshPhysicalMaterial;
      for (const k of ['map', 'normalMap', 'roughnessMap'] as const) {
        const oldTex = prev[k];
        if (oldTex && this.ownedTextures.has(oldTex.uuid)) {
          oldTex.dispose();
          this.ownedTextures.delete(oldTex.uuid);
        }
      }
      prev.dispose();
      const idx = this.owned.indexOf(prev);
      if (idx >= 0) this.owned.splice(idx, 1);
    }
    this.owned.push(mat);
    this.floorEnhanced = mat;
    this.floorPbrSize = wantSize;
    mesh.material = this.settings.material.mode === 'enhanced' ? mat : (this.ensureFloorOriginal() ?? base);
    // the photo layer was built on the floor material just replaced: build it again on the new one
    if (this.reference?.floor && this.room) {
      await this.surfaces.prepare(this.room, this.reference);
      this.surfaces.apply(this.settings.material.mode === 'enhanced');
      this.trace(t('engine.reason.materialSwitch'), (pt) => pt.updateMaterials());
      this.dirty = true;
    }
  }

  /**
   * Soft inward-facing daylight portal area lights at every exterior window:
   * gives the path tracer clean importance-sampled skylight entering the room
   * (crisp contact shadows and natural GI bounce at 256 spp) while staying
   * invisible to camera rays so window glass remains crystal clear.
   */
  private buildWindowPortals(room: THREE.Object3D) {
    this.windowPortals.clear();
    if (!this.mask) return;
    room.updateMatrixWorld(true);
    const q = new THREE.Quaternion();
    const normal = new THREE.Vector3();
    const centre = new THREE.Vector3();
    const size = new THREE.Vector3();
    const box = new THREE.Box3();
    room.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh.material as THREE.Material)?.name !== 'glass') return;
      let isWallOpening = false;
      for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p.userData.wallId) isWallOpening = true;
      if (!isWallOpening) return;
      box.setFromObject(mesh);
      box.getSize(size);
      box.getCenter(centre);
      const w = Math.hypot(size.x, size.z);
      const h = size.y;
      if (w < 0.25 || h < 0.25) return;
      mesh.getWorldQuaternion(q);
      normal.set(0, 0, 1).applyQuaternion(q).setY(0);
      if (normal.lengthSq() < 1e-6) return;
      normal.normalize();
      const inPlus = overFloor(this.mask!, centre.x + normal.x * 0.25, centre.z + normal.z * 0.25);
      const inMinus = overFloor(this.mask!, centre.x - normal.x * 0.25, centre.z - normal.z * 0.25);
      if (inPlus === inMinus) return; // interior glass partition or unenclosed
      const inward = inPlus ? normal.clone() : normal.clone().negate();
      const portal = new THREE.RectAreaLight('#edf4ff', 1, Math.max(0.25, w * 0.88), Math.max(0.25, h * 0.88));
      (portal as unknown as { visibleToCameraRays: boolean }).visibleToCameraRays = false;
      portal.position.copy(centre).addScaledVector(inward, 0.04);
      portal.lookAt(centre.x + inward.x, centre.y, centre.z + inward.z);
      this.windowPortals.add(portal);
    });
  }

  /**
   * The floor finish with relief and varied gloss: normal and roughness maps
   * derived from its colour texture, tiled the same way; mipmapped, anisotropic.
   */
  private floorWithDetail(src: THREE.MeshStandardMaterial, id: string | undefined): THREE.Material {
    if (!src.map) return src;
    const m = src.clone();
    const { normalMap, roughnessMap } = floorDetailMaps(id ?? '');
    const tile = (t: THREE.Texture) => {
      const c = t.clone();
      c.repeat.copy(src.map!.repeat);
      c.offset.copy(src.map!.offset);
      c.needsUpdate = true;
      this.ownedTextures.set(c.uuid, c);
      return c;
    };
    m.map = tile(prefiltered(src.map));
    m.map.anisotropy = 16;
    m.map.minFilter = THREE.LinearMipmapLinearFilter;
    m.normalMap = tile(normalMap);
    m.normalScale.set(1, 1);
    m.roughnessMap = tile(roughnessMap);
    m.roughness = 1;
    this.owned.push(m);
    return m;
  }

  /** the ceiling: quads over the enclosed floor at wall height (shown or hidden by moving it) */
  private buildCeiling() {
    if (this.ceiling) {
      this.content.remove(this.ceiling);
      this.ceiling.geometry.dispose();
      (this.ceiling.material as THREE.Material).dispose();
      this.ceiling = null;
    }
    if (!this.mask) return;
    const { position, normal } = ceilingTriangles(this.mask, this.wallHeight);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    // a warm-white plaster ceiling, drawn from both sides so it blocks direct sky and bounces natural indoor GI
    const m = new THREE.MeshStandardMaterial({ name: 'ceiling', color: '#f6f4ef', roughness: 0.90, side: THREE.DoubleSide });
    this.ceiling = new THREE.Mesh(g, m);
    this.ceiling.name = 'ceiling';
    this.ceiling.castShadow = true;
    this.ceiling.receiveShadow = true;
    this.ceilingShown = false;
    this.ceiling.position.y = AWAY;
    this.content.add(this.ceiling);
    this.updateCeiling(true);
  }

  /** shows the ceiling when the camera is under it (auto), or as set; true if it changed */
  private updateCeiling(force = false): boolean {
    if (!this.ceiling) return false;
    const c = this.settings.ceiling;
    const p = this.camera.position;
    const indoors = !!this.mask && p.y < this.wallHeight - 0.05 && overFloor(this.mask, p.x, p.z);
    this.updateEditorHemi(indoors);
    const show = c === 'show' || (c === 'auto' && indoors);
    if (show === this.ceilingShown && !force) return false;
    this.ceilingShown = show;
    this.ceiling.position.y = show ? 0 : AWAY;
    this.ceiling.updateMatrixWorld();
    return true;
  }

  get ceilingVisible() {
    return this.ceilingShown;
  }

  private disposeOwned() {
    for (const m of this.owned) m.dispose();
    for (const t of this.ownedTextures.values()) t.dispose();
    this.owned = [];
    this.ownedTextures.clear();
  }

  private measureScene(downscaled = this.stats.downscaled) {
    const geos = new Set<THREE.BufferGeometry>();
    const sources = new Map<object, THREE.Texture>();
    let triangles = 0;
    let meshes = 0;
    this.room?.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      meshes++;
      const g = mesh.geometry;
      geos.add(g);
      const instCount = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
      triangles += ((g.index ? g.index.count : g.attributes.position.count) / 3) * instCount;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const v of Object.values(m)) {
          const t = v as THREE.Texture | null;
          if (t?.isTexture) {
            const srcKey = (t.source as object | undefined) ?? t;
            if (!sources.has(srcKey)) sources.set(srcKey, t);
          }
        }
      }
    });
    let geoBytes = 0;
    for (const g of geos) {
      for (const a of Object.values(g.attributes)) geoBytes += (a as THREE.BufferAttribute).array.byteLength;
      if (g.index) geoBytes += g.index.array.byteLength;
    }
    let texBytes = 0;
    for (const t of sources.values()) {
      texBytes += estimateTextureBytes(t);
    }
    this.stats.triangles = Math.round(triangles);
    this.stats.meshes = meshes;
    this.stats.textures = sources.size;
    this.stats.downscaled = downscaled;
    this.stats.memory.scene = (geoBytes + texBytes) / 2 ** 20;
    // path tracer: BVH (~2 nodes per triangle, 32 B) + triangle data (~96 B) + texture atlas (~ the textures again)
    this.stats.memory.pathTracer = (triangles * (64 + 96) + texBytes) / 2 ** 20;
  }

  private placeRoomLights(lights: RoomLight[], wallHeight: number) {
    this.roomLights.clear();
    this.roomPanels.clear();
    const shadows = lights.length <= 6;
    for (const l of lights) {
      const p = new THREE.PointLight('#ffd2a1', 1, 0, 2);
      p.userData.area = l.area;
      p.position.set(l.x, wallHeight - 0.25, l.y);
      p.castShadow = shadows;
      p.shadow.mapSize.set(512, 512);
      p.shadow.autoUpdate = false;
      p.shadow.needsUpdate = true;
      p.shadow.bias = -0.002;
      this.roomLights.add(p);
      // path tracing: a round ceiling downlight, 40 cm across, just under the ceiling, facing down
      const panel = new THREE.RectAreaLight('#ffd2a1', 1, 2 * PANEL_RADIUS, 2 * PANEL_RADIUS);
      (panel as unknown as { isCircular: boolean }).isCircular = true;
      panel.userData.area = l.area;
      panel.position.set(l.x, wallHeight - 0.01, l.y);
      panel.lookAt(l.x, 0, l.y);
      this.roomPanels.add(panel);
    }
  }

  private bounds() {
    const box = this.room ? new THREE.Box3().setFromObject(this.room) : new THREE.Box3();
    if (box.isEmpty() || box.min.y < AWAY / 2) {
      // hidden walls sit far below the ground: measure without them
      box.makeEmpty();
      this.room?.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const b = new THREE.Box3().setFromObject(o);
          if (b.min.y > AWAY / 2) box.union(b);
        }
      });
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 2.5, 3));
    return box;
  }

  private fitSunAndGround() {
    const box = this.bounds();
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 4);
    this.ground.scale.set(span * 8, span * 8, 1);
    this.ground.position.set(center.x, this.settings.ground ? -0.002 : AWAY, center.z);
    const cam = this.sun.shadow.camera;
    const r = Math.hypot(size.x, size.y, size.z) / 2 + 0.5;
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 4 });
    cam.updateProjectionMatrix();
    this.sun.target.position.copy(center);
    this.markShadowsDirty();
  }

  // ---------------------------------------------------------------- camera

  setView(v: ViewCamera) {
    this.camera.position.copy(v.position);
    this.camera.fov = v.fov;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(v.target);
    this.camera.lookAt(v.target);
    this.controls.update();
    this.cameraMoved();
  }

  /** the 3D view's camera, with an orbit target where it looks */
  viewFromCamera(from: THREE.Camera): ViewCamera {
    from.updateMatrixWorld();
    const position = new THREE.Vector3().setFromMatrixPosition(from.matrixWorld);
    const q = new THREE.Quaternion().setFromRotationMatrix(from.matrixWorld);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    const fov = (from as THREE.PerspectiveCamera).isPerspectiveCamera ? (from as THREE.PerspectiveCamera).fov : 30;
    let target = position.clone().addScaledVector(dir, 3);
    if (dir.y < -0.05) {
      const t = (0.5 - position.y) / dir.y;
      if (t > 0) target = position.clone().addScaledVector(dir, t);
    }
    // orthographic views (俯视 / 等距) have no position worth keeping: back off along the view direction
    if (!(from as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const span = this.bounds().getSize(new THREE.Vector3()).length();
      position.copy(target).addScaledVector(dir, -span * 1.6);
    }
    return { position, target, fov };
  }

  get cameraTarget() {
    return this.controls.target.clone();
  }

  /**
   * Standing views (AI Render's Eye Level) look level or up at the ceiling;
   * overviews keep the orbit above the horizon.
   */
  setLookUp(allow: boolean) {
    this.controls.maxPolarAngle = allow ? Math.PI - 0.05 : Math.PI / 2 - 0.01;
  }

  setFov(fov: number) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.cameraMoved();
  }

  /** lowers / hides the walls between the camera and the room */
  setCutWalls(ids: Set<string>, force = false) {
    const same = ids.size === this.walls.cut.size && [...ids].every((id) => this.walls.cut.has(id));
    this.walls.cut = ids;
    if (!this.room || (same && !force)) return;
    applyCutaway(this.room, ids, this.settings.cutaway);
    this.batcher.syncCutaway();
    this.markShadowsDirty();
    this.trace(t('engine.reason.cutaway'), (pt) => pt.updateTransforms());
    this.dirty = true;
  }

  /** current wall cutaway state (used by Source Render 3D raycast placement) */
  get cutawayState(): { ids: string[]; mode: Cutaway } {
    return { ids: [...this.walls.cut], mode: this.settings.cutaway };
  }

  /** live camera + canvas dimensions + cutaway for exact 3D click placement */
  get liveCameraInfo(): { matrix: number[]; fov: number; width: number; height: number; cutaway: { ids: string[]; mode: Cutaway } } {
    this.camera.updateMatrixWorld(true);
    return {
      matrix: this.camera.matrixWorld.toArray(),
      fov: this.camera.fov,
      width: this.canvas.width,
      height: this.canvas.height,
      cutaway: this.cutawayState,
    };
  }

  /** orbit the studio camera around its current target (radians) */
  orbitBy(deltaAzimuth: number, deltaPolar: number) {
    const target = this.controls.target;
    const offset = this.camera.position.clone().sub(target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta -= deltaAzimuth;
    sph.phi = Math.max(0.06, Math.min(Math.PI / 2 - 0.02, sph.phi - deltaPolar));
    offset.setFromSpherical(sph);
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld(true);
    this.cameraMoved();
  }

  /** pan the studio camera & target in screen space */
  panBy(dxPixels: number, dyPixels: number, viewportHeight: number) {
    const target = this.controls.target;
    const dist = this.camera.position.distanceTo(target);
    const scale = (2 * dist * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, viewportHeight);
    this.camera.updateMatrixWorld(true);
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const move = right.multiplyScalar(-dxPixels * scale).addScaledVector(up, dyPixels * scale);
    this.camera.position.add(move);
    target.add(move);
    this.camera.updateMatrixWorld(true);
    this.cameraMoved();
  }

  /** zoom the studio camera toward/away from its target (factor < 1 zooms in) */
  zoomBy(factor: number) {
    const target = this.controls.target;
    const offset = this.camera.position.clone().sub(target);
    const nextDist = Math.max(0.45, Math.min(60, offset.length() * factor));
    offset.setLength(nextDist);
    this.camera.position.copy(target).add(offset);
    this.camera.updateMatrixWorld(true);
    this.cameraMoved();
  }

  /** trigger cutaway recomputation after interactive camera adjustments */
  settleCamera() {
    this.onCameraSettled?.();
  }

  /**
   * Moves an existing furniture group in the live 3D studio scene immediately
   * (world coordinates matching Viewer3D: position=[x, elevation, y], rotation.y=-rotation).
   * Returns true if the mesh was found and updated without needing a full reload.
   */
  moveFurniture(id: string, x: number, elevation: number, y: number, rotation: number): boolean {
    if (!this.room) return false;
    let moved = false;
    this.room.traverse((o) => {
      if (o.userData.furnitureId === id) {
        o.position.set(x, elevation, y);
        o.rotation.y = -rotation;
        o.updateMatrixWorld(true);
        moved = true;
      }
    });
    if (moved) {
      this.batcher.syncFurniture(id);
      this.markShadowsDirty();
      this.dirty = true;
      this.trace('move', (pt) => pt.updateTransforms());
    }
    return moved;
  }

  /**
   * Builds or updates the preview-only 3D selection gizmo (blue wireframe box,
   * floor rotation ring + circular rotate icon sprite, and side elevation arrow)
   * matching Viewer3D's FurnitureGizmo. Kept hidden except during paintPreview().
   */
  setSelectionGizmo(spec: SelectionGizmoSpec | null) {
    this.gizmoSpec = spec;
    if (this.gizmoGroup) {
      this.scene.remove(this.gizmoGroup);
      this.disposeGizmoGroup(this.gizmoGroup);
      this.gizmoGroup = null;
    }
    if (!spec) return;
    const { width: w, depth: d, height: h } = spec.dims;
    const radius = Math.hypot(w, d) / 2 + 0.18;
    const rotActive = spec.active === 'rotate';
    const heightActive = spec.active === 'height';

    const root = new THREE.Group();
    root.visible = false;
    root.position.set(spec.position.x, spec.elevation, spec.position.y);
    root.rotation.y = -spec.rotation;

    // 1. Crisp blue selection bounding box (12 thin bars so thickness renders identically on WebGPU & WebGL)
    const boxMat = new THREE.MeshBasicMaterial({ color: 0x0058a3, depthTest: false, depthWrite: false, toneMapped: false });
    const bw = w + 0.014;
    const bh = h + 0.014;
    const bd = d + 0.014;
    const thick = Math.max(0.006, Math.min(0.014, Math.min(w, h) * 0.032));
    const barGeo = new THREE.BoxGeometry(1, 1, 1);
    const addBar = (sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
      const m = new THREE.Mesh(barGeo, boxMat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.renderOrder = 9;
      root.add(m);
    };
    const hx = bw / 2;
    const hz = bd / 2;
    for (const sy of [0, bh]) {
      addBar(bw + thick, thick, thick, 0, sy, -hz);
      addBar(bw + thick, thick, thick, 0, sy, hz);
      addBar(thick, thick, bd + thick, -hx, sy, 0);
      addBar(thick, thick, bd + thick, hx, sy, 0);
    }
    for (const sx of [-hx, hx]) {
      for (const sz of [-hz, hz]) {
        addBar(thick, bh, thick, sx, bh / 2, sz);
      }
    }
    // Invisible grab volume inside the blue selection box so sparse items (plants, chairs) are easy to drag
    if (spec.handles !== false) {
      const bodyHitMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      const bodyHit = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), bodyHitMat);
      bodyHit.position.set(0, bh / 2, 0);
      bodyHit.userData.gizmoHandle = 'body';
      root.add(bodyHit);
    }

    // 2. Floor rotation ring + camera-facing circular rotate icon sprite
    const ringGroup = new THREE.Group();
    ringGroup.position.set(0, 0.02, 0);
    const hitRingMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const hitRing = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.12, radius - 0.14), radius + 0.14, 48), hitRingMat);
    hitRing.rotation.x = -Math.PI / 2;
    hitRing.userData.gizmoHandle = 'rotate';
    ringGroup.add(hitRing);

    const visRingMat = new THREE.MeshBasicMaterial({
      color: 0x0058a3,
      transparent: true,
      opacity: rotActive ? 0.85 : 0.45,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const visRing = new THREE.Mesh(new THREE.RingGeometry(radius - (rotActive ? 0.022 : 0.014), radius + (rotActive ? 0.022 : 0.014), 64), visRingMat);
    visRing.rotation.x = -Math.PI / 2;
    visRing.renderOrder = 10;
    ringGroup.add(visRing);

    const badgeMat = new THREE.SpriteMaterial({
      map: this.rotateBadgeTexture(rotActive),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const badge = new THREE.Sprite(badgeMat);
    const badgeScale = rotActive ? 0.28 : 0.24;
    badge.position.set(0, 0.06, radius);
    badge.scale.set(badgeScale, badgeScale, 1);
    badge.renderOrder = 12;
    badge.userData.gizmoHandle = 'rotate';
    ringGroup.add(badge);
    if (spec.handles !== false) root.add(ringGroup);
    else this.disposeGizmoGroup(ringGroup);

    // 3. Side vertical up/down elevation arrow
    const heightGroup = new THREE.Group();
    heightGroup.position.set(w / 2 + 0.22, h / 2, 0);
    const L = 0.34;
    const hitCylMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    const hitCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, L + 0.22, 12), hitCylMat);
    hitCyl.userData.gizmoHandle = 'height';
    heightGroup.add(hitCyl);

    const arrowGroup = new THREE.Group();
    if (heightActive) arrowGroup.scale.setScalar(1.15);
    const arrowMat = new THREE.MeshBasicMaterial({ color: heightActive ? 0x0a6fd1 : 0x0058a3, depthTest: false, depthWrite: false, toneMapped: false });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, L, 12), arrowMat);
    shaft.renderOrder = 11;
    arrowGroup.add(shaft);
    const coneGeo = new THREE.ConeGeometry(0.05, 0.1, 14);
    for (const s of [1, -1]) {
      const cone = new THREE.Mesh(coneGeo, arrowMat);
      cone.position.set(0, (s * L) / 2, 0);
      if (s < 0) cone.rotation.x = Math.PI;
      cone.renderOrder = 11;
      arrowGroup.add(cone);
    }
    heightGroup.add(arrowGroup);
    if (spec.handles !== false) root.add(heightGroup);
    else this.disposeGizmoGroup(heightGroup);

    this.gizmoGroup = root;
    this.scene.add(root);
  }

  private disposeGizmoGroup(group: THREE.Group) {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => mats.add(m));
        else mats.add(mesh.material);
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
  }

  private rotateBadgeTexture(active: boolean): THREE.CanvasTexture {
    const hit = active ? this.gizmoBadgeActive : this.gizmoBadgeIdle;
    if (hit) return hit;
    const S = 128;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    const cx = S / 2;
    const cy = S / 2;
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.28)';
    g.shadowBlur = 10;
    g.shadowOffsetY = 3;
    g.beginPath();
    g.arc(cx, cy, 46, 0, Math.PI * 2);
    g.fillStyle = active ? '#0058a3' : '#ffffff';
    g.fill();
    g.restore();

    g.beginPath();
    g.arc(cx, cy, 46, 0, Math.PI * 2);
    g.lineWidth = 6;
    g.strokeStyle = active ? '#ffffff' : '#0058a3';
    g.stroke();

    const fg = active ? '#ffffff' : '#0058a3';
    const r = 22;
    g.strokeStyle = fg;
    g.lineWidth = 6.5;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const drawArcArrow = (start: number, end: number) => {
      g.beginPath();
      g.arc(cx, cy, r, start, end);
      g.stroke();
      const px = cx + Math.cos(end) * r;
      const py = cy + Math.sin(end) * r;
      const tx = -Math.sin(end);
      const ty = Math.cos(end);
      const rx = Math.cos(end);
      const ry = Math.sin(end);
      g.beginPath();
      g.moveTo(px - tx * 11 + rx * 7, py - ty * 11 + ry * 7);
      g.lineTo(px + tx * 2, py + ty * 2);
      g.lineTo(px - tx * 10 - rx * 8, py - ty * 10 - ry * 8);
      g.stroke();
    };
    drawArcArrow((-145 * Math.PI) / 180, (-25 * Math.PI) / 180);
    drawArcArrow((35 * Math.PI) / 180, (155 * Math.PI) / 180);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    if (active) this.gizmoBadgeActive = tex;
    else this.gizmoBadgeIdle = tex;
    return tex;
  }

  /** Raycasts only the preview selection gizmo handles (rotate ring/icon, vertical height arrow, or body grab box). */
  pickGizmoAt(ndcX: number, ndcY: number): { handle: 'rotate' | 'height' | 'body'; point: { x: number; y: number; z: number } } | null {
    if (!this.gizmoGroup || !this.gizmoSpec) return null;
    this.camera.updateMatrixWorld(true);
    this.gizmoGroup.visible = true;
    this.gizmoGroup.updateMatrixWorld(true);
    try {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
      const hits = ray.intersectObjects(this.gizmoGroup.children, true);
      let bodyHit: { handle: 'body'; point: { x: number; y: number; z: number } } | null = null;
      for (const h of hits) {
        const handle = h.object.userData.gizmoHandle as 'rotate' | 'height' | 'body' | undefined;
        if (handle === 'rotate' || handle === 'height') {
          return { handle, point: { x: h.point.x, y: h.point.y, z: h.point.z } };
        }
        if (handle === 'body' && !bodyHit) {
          bodyHit = { handle: 'body', point: { x: h.point.x, y: h.point.y, z: h.point.z } };
        }
      }
      return bodyHit;
    } finally {
      this.gizmoGroup.visible = false;
    }
  }

  /** Intersects a camera ray at NDC with an arbitrary 3D plane (used for smooth gizmo & body dragging). */
  raycastPlane(
    ndcX: number,
    ndcY: number,
    normal: [number, number, number],
    anchor: [number, number, number],
  ): { x: number; y: number; z: number } | null {
    this.camera.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      new THREE.Vector3(normal[0], normal[1], normal[2]).normalize(),
      new THREE.Vector3(anchor[0], anchor[1], anchor[2]),
    );
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, hit) ? { x: hit.x, y: hit.y, z: hit.z } : null;
  }

  /** Projects a 3D world point into normalized preview canvas coordinates (0..1, top-left origin). */
  projectWorld(x: number, y: number, z: number): { u: number; v: number; visible: boolean } {
    this.camera.updateMatrixWorld(true);
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return { u: (p.x + 1) / 2, v: (1 - p.y) / 2, visible: p.z >= -1 && p.z <= 1 };
  }

  /** render one raster frame and blit it synchronously into an external 2D preview canvas */
  paintPreview(dst: HTMLCanvasElement) {
    if (!this.renderer || this.exporting) return;
    if (this.gizmoGroup) {
      this.gizmoGroup.visible = true;
      this.gizmoGroup.updateMatrixWorld(true);
    }
    try {
      this.renderRaster();
    } finally {
      if (this.gizmoGroup) this.gizmoGroup.visible = false;
    }
    this.dirty = false;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w <= 0 || h <= 0) return;
    if (dst.width !== w || dst.height !== h) {
      dst.width = w;
      dst.height = h;
    }
    const ctx = dst.getContext('2d');
    if (ctx) ctx.drawImage(this.canvas, 0, 0, w, h);
  }

  /** raycast the live 3D studio scene at normalized device coordinates (-1..1) */
  pickAt(ndcX: number, ndcY: number): { kind: 'furniture' | 'wall' | 'floor'; id: string; name: string } | null {
    if (!this.room) return null;
    this.camera.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = ray.intersectObjects(this.content.children, true);
    for (const h of hits) {
      if (h.point.y < -50) continue; // hidden cutaway wall parked at AWAY
      const batched = this.batcher.resolveHit(h);
      if (batched) {
        if (batched.furnitureId) {
          const clean = batched.furnitureId.replace(/#mattress$/, '');
          const meta = this.furniture.get(clean) ?? this.furniture.get(batched.furnitureId);
          return { kind: 'furniture', id: clean, name: meta?.name ?? clean };
        }
        if (batched.wallId) return { kind: 'wall', id: batched.wallId, name: t('engine.part.walls') };
      }
      let wall: string | null = null;
      for (let p: THREE.Object3D | null = h.object; p; p = p.parent) {
        if (!p.visible || p.position.y < -50) {
          wall = null;
          break;
        }
        const fid = p.userData.furnitureId as string | undefined;
        if (fid) {
          const clean = fid.replace(/#mattress$/, '');
          const meta = this.furniture.get(clean) ?? this.furniture.get(fid);
          return { kind: 'furniture', id: clean, name: meta?.name ?? clean };
        }
        if (p.name === 'room-floor') return { kind: 'floor', id: 'floor', name: t('engine.part.floor') };
        if (p.userData.wallId && !wall) wall = p.userData.wallId as string;
      }
      if (wall) return { kind: 'wall', id: wall, name: t('engine.part.walls') };
    }
    return null;
  }

  private cameraMoved() {
    this.dirty = true;
    const ceiling = this.updateCeiling();
    if (ceiling) {
      this.syncWindowPortals();
      this.markShadowsDirty();
    }
    this.ceilingChanged ||= ceiling;
    if (this.settings.mode === 'photo' && this.pathTracer && this.pathScene && !this.exporting) {
      this.cameraMoving = true;
      clearTimeout(this.settleTimer);
      this.settleTimer = window.setTimeout(() => this.cameraSettled(), CAMERA_SETTLE_MS);
      return;
    }
    this.cameraSettled();
  }

  /** restarts tracing from the camera where it came to rest */
  private cameraSettled() {
    clearTimeout(this.settleTimer);
    this.cameraMoving = false;
    const ceiling = this.ceilingChanged;
    this.ceilingChanged = false;
    this.trace(t('engine.reason.camera'), (pt) => {
      if (ceiling) {
        pt.updateTransforms();
        pt.updateLights();
      }
      pt.updateCamera();
    });
  }

  /**
   * Photo mode's view while the camera moves: a raster frame of the same scene.
   * The path tracer's sun is a distant area light with no shadow map, so the
   * directional sun stands in for it, with the same settings, for this frame.
   */
  private renderMovingPreview() {
    const disc = this.sunDisc.visible;
    const sun = this.sun.visible;
    this.sunDisc.visible = false;
    this.sun.visible = this.settings.sun;
    try {
      this.renderer.render(this.scene, this.camera);
    } finally {
      this.sunDisc.visible = disc;
      this.sun.visible = sun;
    }
  }

  /**
   * Calls the path tracer for a change that restarts its image, counting the
   * restarts so the panel can show whether anything resets sampling by accident.
   */
  private trace(reason: string, fn: (pt: WebGPUPathTracer) => void) {
    if (!this.pathTracer || !this.pathScene) return;
    fn(this.pathTracer);
    if (this.settings.mode === 'photo' && !this.exporting) {
      this.stats.resets++;
      this.stats.lastReset = reason;
    }
    this.meter.last = 0;
    this.completeFired = false;
    this.presentDirty = true;
  }

  // ---------------------------------------------------------------- settings

  async setCustomEnvironment(tex: THREE.Texture) {
    this.customEnv?.dispose();
    this.customEnv = tex;
    await this.update({ lighting: 'custom' });
  }

  async update(patch: Partial<StudioSettings>) {
    const prev = this.settings;
    const s = (this.settings = { ...prev, ...patch });
    const changed = (...keys: (keyof StudioSettings)[]) => keys.some((k) => prev[k] !== s[k]);
    if (changed('toneMapping', 'mode')) this.applyToneMapping();
    this.applyExposure();
    if (changed('whiteBalance', 'tint', 'toneMapping', 'exposure', 'exposureComp', 'autoExposure')) this.presentDirty = true;
    if (changed('mode')) this.applyMode();
    if (changed('cutaway') && this.room) this.setCutWalls(this.walls.cut, true);
    if (changed('ceiling') && this.updateCeiling()) {
      this.syncWindowPortals();
      this.markShadowsDirty();
      this.trace(t('engine.reason.ceiling'), (pt) => {
        pt.updateTransforms();
        pt.updateLights();
      });
    }
    if (changed('material')) {
      const a = prev.material;
      const b = s.material;
      const onlyMode = a.strength === b.strength && a.normalStrength === b.normalStrength && a.roughnessOffset === b.roughnessOffset && a.bevel === b.bevel && a.textureSize === b.textureSize;
      if (onlyMode) this.applyMaterialMode();
      else {
        // sliders: wait until they settle, then bake again
        clearTimeout(this.enhanceTimer);
        this.enhanceTimer = window.setTimeout(() => void this.enhance(true), 300);
      }
    }
    if (changed('environment')) await this.loadEnvironment(s.environment);
    if (changed('ground')) {
      this.ground.position.y = s.ground ? -0.002 : AWAY;
      this.markShadowsDirty();
      this.trace(t('engine.reason.ground'), (pt) => pt.updateTransforms());
    }
    // the sky depends only on the preset and the sun's direction (the sun itself is a light)
    const skyChanged = changed('lighting', 'sunAzimuth', 'sunElevation', 'environment');
    if (skyChanged || changed('mode', 'envIntensity', 'envRotation', 'showBackground', 'sun', 'sunIntensity', 'sunColor', 'sunSoftness', 'roomLights', 'roomLightIntensity')) {
      this.applyLighting(skyChanged);
    }
    if (this.pathTracer) {
      // raising the target keeps the samples so far; lowering it just stops sooner
      this.pathTracer.maxSamples = s.samples;
      if (changed('samples')) this.completeFired = false;
      if (changed('bounces')) {
        this.pathTracer.maxBounces = s.bounces;
        this.trace(t('engine.reason.bounces'), (pt) => pt.reset());
      }
      if (changed('denoise')) this.applyDenoiser();
      if (changed('samples') && s.mode === 'photo') this.setStatus({ ...this.status, target: s.samples, stage: this.pathTracer.pause ? 'paused' : 'rendering' });
    }
    if (changed('mode')) {
      if (this.floorMesh && this.settings.material.mode === 'enhanced') {
        await this.upgradeFloor();
        this.measureScene();
      }
      if (s.mode === 'photo') await this.startPath();
      else this.setStatus({ stage: 'idle', samples: 0, target: 0, progress: null });
    }
    this.dirty = true;
  }

  /** the raster modes keep the editor's ACES Filmic; path tracing uses the chosen curve */
  private applyToneMapping() {
    this.renderer.toneMapping = this.settings.mode === 'photo' ? TONE_MAPPING[this.settings.toneMapping] : THREE.ACESFilmicToneMapping;
  }

  /** realtime mode: the editor's hemisphere fill, warmer and stronger with the camera indoors */
  private updateEditorHemi(indoors: boolean) {
    this.editorHemi.color.set(indoors ? EDITOR_LOOK.hemiSkyIndoors : EDITOR_LOOK.hemiSky);
    this.editorHemi.intensity = indoors ? EDITOR_LOOK.hemiIntensityIndoors : EDITOR_LOOK.hemiIntensity;
  }

  /** manual exposure in the raster modes; metered (auto) or manual when path tracing */
  private applyExposure() {
    const s = this.settings;
    let e = s.exposure;
    if (s.mode === 'photo' && s.autoExposure && this.meter.value > 0) {
      const key = s.lighting === 'custom' ? 0.18 : LIGHTING[s.lighting].exposureKey;
      e = THREE.MathUtils.clamp(key / this.meter.value, 0.02, 40) * Math.pow(2, s.exposureComp);
    }
    this.renderer.toneMappingExposure = e;
    this.stats.exposure = e;
  }

  private applyMode() {
    const s = this.settings;
    const realtime = s.mode === 'realtime';
    this.editorLights.visible = realtime;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.sun.shadow.radius = realtime ? 1.5 : 4;
    // Real-time mode uses 2048² shadow map for fast interactive frames; Enhanced preserves up to 4096²
    const targetShadowSize = realtime
      ? Math.min(this.device.limits.shadowMapSize, 2048)
      : this.device.limits.shadowMapSize;
    if (this.sun.shadow.mapSize.width !== targetShadowSize || this.sun.shadow.mapSize.height !== targetShadowSize) {
      this.sun.shadow.mapSize.set(targetShadowSize, targetShadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.pipeline = null;
      this.lastShadowSize = targetShadowSize;
      this.markShadowsDirty();
    }
    this.renderer.setPixelRatio(s.mode === 'enhanced' ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1.5));
    if (s.mode === 'enhanced' && this.aoEnabled && !this.pipeline) this.buildPipeline();
    if (this.room) this.rebuildBatches();
  }

  private buildPipeline() {
    try {
      const pipeline = new THREE.RenderPipeline(this.renderer);
      const pre = pass(this.scene, this.camera);
      pre.setMRT(mrt({ output: normalView }));
      const gtao = ao(pre.getTextureNode('depth'), pre.getTextureNode(), this.camera);
      gtao.resolutionScale = 0.5;
      const main = pass(this.scene, this.camera);
      main.contextNode = builtinAOContext(gtao.getTextureNode().sample(screenUV).r);
      pipeline.outputNode = main;
      this.pipeline = pipeline;
    } catch (e) {
      console.warn('ambient occlusion unavailable', e);
      this.aoEnabled = false;
    }
  }

  /** sky / HDRI, sun, room lights, for the current mode and preset */
  private applyLighting(rebuildSky: boolean) {
    const s = this.settings;
    const photo = s.mode === 'photo';
    const preset = s.lighting === 'custom' ? null : LIGHTING[s.lighting];
    const sunDir = directionFromAngles(s.sunAzimuth, s.sunElevation);
    const box = this.bounds();
    const center = box.getCenter(new THREE.Vector3());

    // sun: a directional light (raster, shadow maps), or when path tracing a distant
    // disc-shaped area light: soft shadows whose softness is the disc's size, and the
    // tracer samples it directly (MIS with the BSDF) instead of finding it in the sky
    this.sun.visible = s.sun && !photo;
    const realtime = s.mode === 'realtime';
    this.sun.color.set(realtime ? EDITOR_LOOK.sunColor : s.sunColor);
    this.sun.intensity = realtime ? EDITOR_LOOK.sunIntensity : s.sunIntensity * RASTER_SUN_SCALE;
    this.sun.position.copy(center).addScaledVector(realtime ? EDITOR_LOOK.sunDirection : sunDir, box.getSize(new THREE.Vector3()).length() + 5);
    this.sun.target.position.copy(center);
    this.sun.updateMatrixWorld();
    this.sun.target.updateMatrixWorld();

    const radius = SUN_DISTANCE * Math.tan(THREE.MathUtils.degToRad(Math.max(0.27, s.sunSoftness)));
    // radiance that gives the same irradiance as a DirectionalLight of that intensity: E / Ω
    const solidAngle = (Math.PI * radius * radius) / (SUN_DISTANCE * SUN_DISTANCE);
    this.sunDisc.visible = s.sun && photo;
    this.sunDisc.color.set(s.sunColor);
    this.sunDisc.intensity = s.sunIntensity / solidAngle;
    this.sunDisc.width = this.sunDisc.height = 2 * radius;
    this.sunDisc.position.copy(center).addScaledVector(sunDir, SUN_DISTANCE);
    this.sunDisc.lookAt(center);
    this.sunDisc.updateMatrixWorld();

    for (const l of this.roomLights.children as THREE.PointLight[]) {
      l.visible = s.roomLights && s.mode === 'enhanced';
      // ~800 lm bulb per 12 m², scaled with the room
      l.intensity = 9 * s.roomLightIntensity * THREE.MathUtils.clamp(l.userData.area / 12, 0.6, 2.2);
    }
    const panelArea = Math.PI * PANEL_RADIUS * PANEL_RADIUS;
    for (const l of this.roomPanels.children as THREE.RectAreaLight[]) {
      l.visible = s.roomLights && photo;
      // same flux as the point light: 4π·I = π·L·A for a one-sided Lambertian disc
      l.intensity = (4 * 9 * s.roomLightIntensity * THREE.MathUtils.clamp(l.userData.area / 12, 0.6, 2.2)) / panelArea;
    }
    this.syncWindowPortals();
    this.markShadowsDirty();

    if (rebuildSky) {
      // a whole sky takes a moment to build: wait for sliders to settle
      clearTimeout(this.skyTimer);
      const build = () => {
        if (this.sky && this.sky !== this.customEnv && !this.sky.userData.hdri) this.sky.dispose();
        const hdri = s.environment !== 'sky' && s.lighting !== 'custom' ? this.loadedHdri.get(s.environment) : undefined;
        this.sky = hdri ?? (preset ? proceduralSky(preset.sky, sunDir, null, this.device.limits.skyWidth) : this.customEnv);
        this.applyEnvironment();
      };
      if (this.sky) this.skyTimer = window.setTimeout(build, 120);
      else build();
      this.trace(t('engine.reason.lights'), (pt) => pt.updateLights());
    } else {
      // one restart for lights and environment together
      this.applyEnvironment(false);
      this.trace(t('engine.reason.lights'), (pt) => {
        pt.updateLights();
        pt.updateEnvironment();
      });
    }
    this.dirty = true;
  }

  private applyEnvironment(trace = true) {
    const s = this.settings;
    const realtime = s.mode === 'realtime';
    const photo = s.mode === 'photo';
    const rot = new THREE.Euler(0, THREE.MathUtils.degToRad(s.envRotation), 0);
    // realtime keeps the editor's dim environment: enough for mirrors, chrome and
    // brushed metal to catch soft reflections without washing the room out
    this.scene.environment = this.sky;
    this.scene.environmentIntensity = realtime ? EDITOR_LOOK.envIntensity : photo ? s.envIntensity : s.envIntensity * RASTER_ENV_SCALE;
    this.scene.environmentRotation.copy(rot);
    this.scene.background = realtime ? EDITOR_BACKGROUND : s.showBackground && this.sky ? this.sky : NO_BACKGROUND;
    this.scene.backgroundIntensity = s.envIntensity;
    this.scene.backgroundRotation.copy(rot);
    if (trace) this.trace(t('engine.reason.environment'), (pt) => pt.updateEnvironment());
    this.dirty = true;
  }

  // ---------------------------------------------------------------- materials

  /** the furniture's text (and material choices) the engine classifies by */
  async setFurniture(furniture: Map<string, FurnitureMeta>) {
    this.furniture = furniture;
    await this.enhance(true);
  }

  /**
   * Runs the material engine on the room: classification, bakes. Geometry may
   * get same-shape copies (tangents, UVs in metres), so a path tracer scene
   * built before is rebuilt; otherwise only its materials are re-read.
   */
  private enhance(restart: boolean): Promise<void> {
    const run = async () => {
      if (!this.room) return;
      this.enhanceAbort?.abort();
      const ctrl = new AbortController();
      this.enhanceAbort = ctrl;
      // Restore original meshes before MaterialEnhancer walks the scene graph
      this.batcher.dispose();
      const before = new Map<THREE.Mesh, THREE.BufferGeometry>();
      this.room.traverse((o) => (o as THREE.Mesh).isMesh && before.set(o as THREE.Mesh, (o as THREE.Mesh).geometry));
      const prevStage = this.status;
      this.setStatus({ stage: 'materials', samples: 0, target: 0, progress: 0 });
      try {
        const report = await this.enhancer.prepare(this.room, this.furniture, this.settings.material, (f) => this.setStatus({ stage: 'materials', samples: 0, target: 0, progress: f }), ctrl.signal);
        if (ctrl.signal.aborted) return;
        await this.surfaces.prepare(this.room, this.reference);
        this.surfaces.apply(this.settings.material.mode === 'enhanced');
        if (ctrl.signal.aborted) return;
        this.onMaterials?.(report);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        console.warn('material engine failed', e);
        this.stats.degraded = t('engine.materialsFailed', { msg: (e as Error).message });
      } finally {
        if (this.enhanceAbort === ctrl) this.enhanceAbort = null;
      }
      if (restart) this.rebuildBatches();
      this.measureScene();
      this.dirty = true;
      if (!restart) {
        this.setStatus(prevStage.stage === 'materials' ? { stage: 'idle', samples: 0, target: 0, progress: null } : prevStage);
        return;
      }
      let geometryChanged = false;
      this.room.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && before.get(m) !== m.geometry) geometryChanged = true;
      });
      if (this.pathTracer && this.pathScene && geometryChanged) {
        this.pathScene = false;
        if (this.settings.mode === 'photo') await this.startPath();
      } else if (this.pathTracer && this.pathScene) {
        this.trace(t('engine.reason.materials'), (pt) => pt.updateMaterials());
        this.setStatus({ stage: 'rendering', samples: 0, target: this.settings.samples, progress: 0 });
      } else this.setStatus({ stage: 'idle', samples: 0, target: 0, progress: null });
    };
    const p = (this.enhanceRun ?? Promise.resolve()).then(run, run);
    this.enhanceRun = p;
    return p;
  }

  /**
   * Photo Reference Studio bindings (null = layer off). Shown with the
   * enhanced materials; Original Material shows the model materials untouched.
   */
  async setReference(r: ResolvedReference | null) {
    this.reference = r;
    // decoded AI texture sets no binding uses any more are freed
    const used = new Set<string>();
    if (r) for (const e of [...[...r.furniture.values()].flat(), r.floor, r.walls]) if (e?.texture) used.add(e.texture.id);
    pruneLoaded(used);
    this.enhancer.setReference(r);
    await this.enhance(true);
  }

  /** number of floor / wall meshes the reference layer changes */
  get referenceSurfaces() {
    return this.surfaces.count;
  }

  /** the camera's horizontal viewing direction in the sun's angle convention (degrees) */
  get cameraAzimuth() {
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    return ((THREE.MathUtils.radToDeg(Math.atan2(d.z, d.x)) % 360) + 360) % 360;
  }

  /** windows of the room as azimuths pointing outdoors (from the room's centre through each window) */
  windowAzimuths(): number[] {
    if (!this.room) return [];
    const centre = this.bounds().getCenter(new THREE.Vector3());
    const out: number[] = [];
    this.room.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh.material as THREE.Material)?.name !== 'glass') return;
      const p = mesh.getWorldPosition(new THREE.Vector3());
      // only glass in walls (windows, glazed doors), not furniture
      let wall = false;
      for (let q: THREE.Object3D | null = mesh; q; q = q.parent) if (q.userData.wallId) wall = true;
      if (!wall) return;
      const az = ((THREE.MathUtils.radToDeg(Math.atan2(p.z - centre.z, p.x - centre.x)) % 360) + 360) % 360;
      if (!out.some((a) => Math.abs(a - az) < 10)) out.push(az);
    });
    return out;
  }

  private syncWindowPortals() {
    const s = this.settings;
    const on = s.mode === 'photo' && this.ceilingShown && s.lighting !== 'night';
    const base = s.lighting === 'dusk' ? 1.8 : 3.2;
    const intensity = base * Math.max(0.2, s.envIntensity);
    const color = s.lighting === 'dusk' ? '#ffd9b3' : '#edf4ff';
    for (const l of this.windowPortals.children as THREE.RectAreaLight[]) {
      l.visible = on;
      l.intensity = intensity;
      l.color.set(color);
    }
  }

  /** original ↔ enhanced: swaps materials, no bake */
  private applyMaterialMode() {
    this.batcher.dispose();
    const enhanced = this.settings.material.mode === 'enhanced';
    let geometry = this.enhancer.apply(this.settings.material.mode);
    const origFloor = enhanced ? this.floorOriginal : this.ensureFloorOriginal();
    if (this.floorMesh && this.floorEnhanced) {
      this.floorMesh.material = enhanced ? this.floorEnhanced : (origFloor ?? this.floorRaw ?? this.floorMesh.material);
    }
    geometry = this.surfaces.apply(enhanced) || geometry;
    if (!enhanced && this.floorMesh && origFloor) {
      this.floorMesh.material = origFloor;
    }
    this.rebuildBatches();
    this.measureScene();
    if (geometry && this.pathTracer && this.pathScene) {
      // photo-texture UVs came in or went out: the path tracer's scene is rebuilt
      this.pathScene = false;
      if (this.settings.mode === 'photo') void this.startPath();
    } else this.trace(t('engine.reason.materialSwitch'), (pt) => pt.updateMaterials());
    this.dirty = true;
  }

  /** a CC0 HDRI from the material library (public/materials/hdri), loaded once */
  private async loadEnvironment(id: string) {
    if (id === 'sky' || this.loadedHdri.has(id)) return;
    let p = this.hdris.get(id);
    if (!p) {
      p = (async () => {
        const lib = await loadLibrary();
        const entry = lib.hdri.find((h) => h.id === id);
        if (!entry) throw new Error(t('engine.noHdri', { id }));
        this.hdriSun.set(id, entry.sunInImage);
        const tex = (await new HDRLoader().loadAsync(`/materials/hdri/${id}.hdr`)) as THREE.DataTexture;
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.userData.hdri = id;
        this.loadedHdri.set(id, tex);
        return tex as THREE.Texture;
      })();
      this.hdris.set(id, p);
      p.catch(() => this.hdris.delete(id));
    }
    await p;
  }

  /**
   * Resolves once the picture is final for the current settings: materials
   * baked, and when path tracing, all samples taken (and denoised) or paused.
   */
  async waitForImage(timeoutMs = 10 * 60 * 1000) {
    await this.enhanceRun;
    const frame = () => new Promise(requestAnimationFrame);
    const t0 = performance.now();
    if (this.settings.mode === 'photo' && this.pathTracer) {
      while (!(this.pathScene && (this.completeFired || this.pathTracer.pause)) && performance.now() - t0 < timeoutMs) await frame();
      await frame();
    } else {
      this.dirty = true;
      for (let i = 0; i < 3; i++) await frame();
    }
  }

  /** whether a library HDRI already contains the sun */
  hdriHasSun(id: string) {
    return this.hdriSun.get(id) ?? false;
  }

  /**
   * The picture as shown now, as a PNG (for the before / after comparison):
   * draws a frame and copies the canvas in the same task.
   */
  async capture(): Promise<Blob> {
    if (this.settings.mode === 'photo' && this.pathTracer && this.pathScene) this.present();
    else this.renderRaster();
    const bitmap = await createImageBitmap(this.canvas);
    const c = document.createElement('canvas');
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext('2d')!.drawImage(bitmap, 0, 0);
    bitmap.close();
    return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error(t('engine.captureFailed')))), 'image/png'));
  }

  // ---------------------------------------------------------------- path tracing

  private async startPath() {
    if (!this.pathTracingAvailable) throw new Error(t('engine.needWebgpu'));
    if (!this.pathTracer) {
      const pt = new WebGPUPathTracer(this.renderer);
      pt.addEventListener('progress', (e) => {
        const ev = e as unknown as { stage: StudioStatus['stage']; progress: number | null; samples?: { avg: number; samplesPerSecond: number; elapsedTime: number; renderTime: number } };
        if (ev.samples) {
          this.stats.samplesPerSecond = ev.samples.samplesPerSecond;
          this.stats.elapsed = ev.samples.elapsedTime / 1000;
        }
        const samples = ev.samples?.avg ?? this.status.samples;
        const sps = ev.samples?.samplesPerSecond ?? this.stats.samplesPerSecond;
        this.setStatus({
          stage: pt.pause ? 'paused' : ev.stage,
          progress: ev.progress,
          samples,
          target: pt.maxSamples,
          renderSeconds: ev.samples ? ev.samples.renderTime / 1000 : this.status.renderSeconds,
          etaSeconds: ev.stage === 'rendering' && sps > 0 ? Math.max(0, pt.maxSamples - samples) / sps : null,
          denoised: false,
        });
      });
      pt.addEventListener('complete', () => {
        if (this.exporting) return;
        this.completeFired = true;
        // measure what every pixel really got, rather than trusting the target
        void pt.getSampleCountsAsync().then((c) => {
          this.setStatus({ ...this.status, stage: 'complete', samples: c.avg, minSamples: c.min, progress: 1, renderSeconds: c.renderTime / 1000, etaSeconds: 0, denoised: !!this.denoiser && this.settings.denoise });
        });
        this.meter.last = 0;
      });
      pt.renderScale = this.device.limits.previewScale;
      // the image goes through the studio's display pass (white balance, compare, tone mapping)
      pt.renderToCanvas = false;
      pt.multipleImportanceSampling = true;
      // samples always start from the same sequence: a restart after a no-op change looks the same
      pt.stableNoise = true;
      this.pathTracer = pt;
      this.buildDisplay();
      this.applyDenoiser();
    }
    const pt = this.pathTracer;
    pt.pause = false;
    pt.maxSamples = this.settings.samples;
    pt.maxBounces = this.settings.bounces;
    pt.maxTransparentBounces = 16;
    if (!this.pathScene) {
      this.setStatus({ stage: 'building', samples: 0, target: pt.maxSamples, progress: null });
      this.scene.updateMatrixWorld(true);
      await pt.setScene(this.scene, this.camera);
      this.pathScene = true;
    } else this.trace(t('engine.reason.toPhoto'), (p) => p.reset());
    this.meter.last = 0;
  }

  /** Open Image Denoise on WebGPU, guided by the albedo + normal the tracer accumulates */
  private applyDenoiser() {
    const pt = this.pathTracer;
    if (!pt) return;
    const want = this.settings.denoise;
    if (want && !this.denoiser) {
      // weights are served by the site itself; the small network on mid-range GPUs
      const weights = this.device.tier === 'high' ? '/oidn/rt_hdr_alb_nrm.tza' : '/oidn/rt_hdr_alb_nrm_small.tza';
      this.denoiser = new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: weights, useAuxiliaryBuffers: true, maxTileSize: this.device.tier === 'high' ? 1024 : 512 });
      this.denoiser.addEventListener('error', (e) => {
        console.warn('denoiser failed', (e as unknown as { error: Error }).error);
        this.stats.degraded = t('engine.denoiserFailed');
      });
    }
    pt.setDenoiser(want ? this.denoiser : null);
    this.completeFired = false;
    this.presentDirty = true;
  }

  /**
   * The photo display pass: samples the tracer's image (denoised once done) and,
   * when comparing, the raw accumulated samples left of the split; applies the
   * white balance gains; the renderer then applies exposure, tone mapping and sRGB.
   */
  private buildDisplay() {
    const opts = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    const after = new THREE.RenderTarget(1, 1, opts);
    const before = new THREE.RenderTarget(1, 1, opts);
    const afterNode = texture(after.texture);
    const beforeNode = texture(before.texture);
    const gain = uniform(new THREE.Vector3(1, 1, 1));
    const split = uniform(-1);
    const u = uv().x;
    const left = step(u, split);
    const col = mix(afterNode.rgb, beforeNode.rgb, left).mul(gain);
    // a thin white line at the split
    const line = float(1).sub(smoothstep(0, 0.0012, abs(u.sub(split)))).mul(step(0, split));
    const material = new THREE.MeshBasicNodeMaterial();
    material.colorNode = vec4(mix(col, col.mul(0).add(4), line), 1);
    material.depthTest = false;
    material.depthWrite = false;
    this.display = { after, before, quad: new THREE.QuadMesh(material), gain, split, afterNode, beforeNode };
  }

  /** draws the path traced image to the canvas through the display pass */
  private present() {
    const pt = this.pathTracer;
    const d = this.display;
    if (!pt || !d) return;
    const s = this.settings;
    pt.renderTo(d.after, { output: 'beauty' });
    const comparing = this.compare !== null;
    if (comparing) pt.renderTo(d.before, { output: 'accumulated' });
    d.beforeNode.value = comparing ? d.before.texture : d.after.texture;
    (d.split.value as number) = comparing ? this.compare! : -1;
    const g = whiteBalanceGain(s.whiteBalance, s.tint);
    (d.gain.value as THREE.Vector3).set(g[0], g[1], g[2]);
    this.renderer.setRenderTarget(null);
    d.quad.render(this.renderer);
    this.presentDirty = false;
  }

  /**
   * Auto exposure: the log-average luminance of the accumulated image, read back
   * at 64 × 36, about once a second while sampling and once when done.
   */
  private meterExposure() {
    const pt = this.pathTracer;
    const s = this.settings;
    if (!pt || !s.autoExposure || this.meter.busy || this.exporting) return;
    const now = performance.now();
    if (this.meter.last && now - this.meter.last < 1000) return;
    if (this.status.samples < 4) return;
    this.meter.last = now;
    void this.readMeter(true);
  }

  /** reads the accumulated image's log-average luminance and updates the exposure */
  private async readMeter(smooth: boolean) {
    const pt = this.pathTracer;
    if (!pt || this.meter.busy) return;
    this.meter.busy = true;
    try {
      pt.renderTo(this.meter.target, { output: 'accumulated', resize: false });
      const data = (await this.renderer.readRenderTargetPixelsAsync(this.meter.target, 0, 0, 64, 36)) as Float32Array;
      let sum = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (!Number.isFinite(l)) continue;
        sum += Math.log(1e-4 + Math.max(0, l));
        n++;
      }
      if (!n) return;
      const avg = Math.exp(sum / n);
      // settle quickly at first, then follow gently so the picture doesn't pump
      this.meter.value = smooth && this.meter.value ? this.meter.value * 0.5 + avg * 0.5 : avg;
      this.applyExposure();
      this.presentDirty = true;
    } catch {
      // keep the last exposure
    } finally {
      this.meter.busy = false;
    }
  }

  /**
   * Before an export with auto exposure: make sure the preview has enough samples
   * for a steady reading, and meter it. The export then keeps that exposure for
   * every tile, so tiles match each other and the preview.
   */
  private async settleExposure(signal: AbortSignal) {
    const pt = this.pathTracer;
    if (!pt || !this.settings.autoExposure) return;
    const need = Math.min(16, this.settings.samples);
    pt.pause = false;
    while (this.status.samples < need && !pt.complete) {
      if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');
      pt.renderSample();
      await new Promise(requestAnimationFrame);
    }
    while (this.meter.busy) await new Promise(requestAnimationFrame);
    await this.readMeter(false);
  }

  /** before / after denoising split at `x` (0..1 across the image), or null to show the result only */
  setCompare(x: number | null) {
    this.compare = x === null ? null : THREE.MathUtils.clamp(x, 0, 1);
    this.presentDirty = true;
  }

  /** stop / resume accumulating samples (photo mode) */
  setPaused(paused: boolean) {
    if (!this.pathTracer) return;
    this.pathTracer.pause = paused;
    this.setStatus({ ...this.status, stage: paused ? 'paused' : 'rendering' });
  }

  restart() {
    this.trace(t('engine.reason.resample'), (pt) => {
      pt.pause = false;
      pt.reset();
    });
    this.dirty = true;
  }

  /** GPU memory three.js has allocated, MB */
  get gpuMemoryMB() {
    const mem = (this.renderer.info as unknown as { memory: { total?: number } }).memory;
    return (mem.total ?? 0) / 2 ** 20;
  }

  /**
   * Measure the current mode on the current scene: raster modes orbit the camera
   * for `seconds` and count frames; photo mode restarts and samples for `seconds`
   * (or until the target samples are reached), timing the BVH build separately.
   */
  async benchmark(seconds: number, signal?: AbortSignal): Promise<BenchmarkResult> {
    const size = this.renderer.getDrawingBufferSize(_scratchSize);
    const saved = this.camera.position.clone();
    const wait = (ms: number) => new Promise<void>((r, j) => {
      const id = setTimeout(r, ms);
      signal?.addEventListener('abort', () => { clearTimeout(id); j(new DOMException('cancelled', 'AbortError')); }, { once: true });
    });
    const base = { mode: this.settings.mode, width: size.x, height: size.y };
    try {
      if (this.settings.mode !== 'photo') {
        this.spin = (2 * Math.PI) / 600; // a full turn in ~10 s at 60 FPS
        await wait(500); // warm-up: shader compiles, texture uploads
        this.drawn = 0;
        this.worstFrame = 0;
        this.lastFrame = 0;
        const t0 = performance.now();
        await wait(seconds * 1000);
        const dt = (performance.now() - t0) / 1000;
        return { ...base, seconds: dt, fps: this.drawn / dt, worstFrameMs: this.worstFrame, gpuMB: this.gpuMemoryMB, estimateMB: this.estimateMB() };
      }
      const t0 = performance.now();
      if (!this.pathScene) await this.startPath();
      const build = (performance.now() - t0) / 1000;
      this.restart();
      const t1 = performance.now();
      while (performance.now() - t1 < seconds * 1000 && !this.pathTracer!.complete) await wait(100);
      const dt = (performance.now() - t1) / 1000;
      const spp = this.status.samples;
      return { ...base, seconds: dt, samples: spp, samplesPerSecond: spp / dt, buildSeconds: build, gpuMB: this.gpuMemoryMB, estimateMB: this.estimateMB() };
    } finally {
      this.spin = 0;
      this.camera.position.copy(saved);
      this.camera.lookAt(this.controls.target);
      if (this.pathTracer && this.pathScene) this.pathTracer.updateCamera();
      this.dirty = true;
    }
  }

  private estimateMB() {
    const m = this.stats.memory;
    return m.scene + m.buffers + (this.pathScene ? m.pathTracer : 0);
  }

  private setStatus(s: StudioStatus) {
    this.status = s;
    this.onStatus(s);
  }

  // ---------------------------------------------------------------- frames

  private renderRaster() {
    if (this.settings.mode === 'enhanced' && this.pipeline && this.aoEnabled) this.pipeline.render();
    else this.renderer.render(this.scene, this.camera);
  }

  private frame() {
    if (this.exporting) return;
    if (this.spin) {
      const t = this.controls.target;
      this.camera.position.sub(t).applyAxisAngle(_upAxis, this.spin).add(t);
      this.camera.lookAt(t);
      this.dirty = true;
      if (this.pathTracer && this.pathScene && this.settings.mode === 'photo') this.pathTracer.updateCamera();
    }
    this.controls.update();
    const trackPerf = this.perf.isActive();
    const perfT0 = trackPerf ? performance.now() : 0;
    if (trackPerf) {
      this.passStack.length = 0;
      this.framePasses = createEmptyPasses();
      this.framePassUids.length = 0;
    }
    let drew = false;
    if (this.settings.mode === 'photo') {
      const pt = this.pathTracer;
      if (pt && this.pathScene && this.cameraMoving) {
        if (this.dirty) {
          this.renderMovingPreview();
          this.dirty = false;
          drew = true;
        }
      } else if (pt && this.pathScene) {
        // keeps running after the last sample while the denoiser finishes its tiles, and
        // once more after that: the tracer fires 'complete' from inside renderSample
        if (!this.completeFired && !pt.pause) {
          pt.renderSample();
          drew = true;
        }
        this.meterExposure();
        if (drew || this.presentDirty) this.present();
      }
    } else if (this.dirty) {
      this.renderRaster();
      this.dirty = false;
      drew = true;
    }
    if (drew && trackPerf) {
      const cpuMs = performance.now() - perfT0;
      const ri = (this.renderer.info as unknown as {
        render?: { drawCalls?: number; calls?: number; triangles?: number; points?: number; lines?: number };
      }).render;
      const p = this.framePasses;
      const passCalls = p.main.calls + p.shadow.calls + p.other.calls;
      const passTris = p.main.triangles + p.shadow.triangles + p.other.triangles;
      const calls = passCalls > 0 ? passCalls : (ri?.drawCalls ?? ri?.calls ?? 0);
      const rawTris = passTris > 0 ? passTris : (ri?.triangles ?? 0);
      const triangles = this.settings.mode === 'photo' && rawTris <= 2 ? this.stats.triangles : rawTris;
      const shadowUpdated = p.shadow.count > 0;
      this.perf.recordFrame(
        cpuMs,
        {
          calls,
          triangles,
          points: ri?.points ?? 0,
          lines: ri?.lines ?? 0,
          passes: p,
        },
        shadowUpdated,
      );
      if (this.framePassUids.length > 0) {
        this.scheduleGpuTimestampRead(this.framePassUids);
      }
    }
    this.countFrame(drew);
  }

  /** FPS over the last second; Enhanced drops its AO pass if frames stay slow */
  private countFrame(drew: boolean) {
    const now = performance.now();
    if (drew) {
      this.frames++;
      this.drawn++;
      if (this.lastFrame) this.worstFrame = Math.max(this.worstFrame, now - this.lastFrame);
      this.lastFrame = now;
    }
    if (now - this.frameClock < 1000) return;
    this.stats.fps = (this.frames * 1000) / (now - this.frameClock);
    this.frames = 0;
    this.frameClock = now;
    if (this.settings.mode === 'enhanced' && this.aoEnabled && this.stats.fps > 0 && this.stats.fps < 20 && this.controls) {
      if (++this.slowSeconds >= 3) {
        this.aoEnabled = false;
        this.stats.degraded = t('engine.aoOff');
        this.dirty = true;
      }
    } else this.slowSeconds = 0;
    const size = this.renderer.getDrawingBufferSize(_scratchSize);
    // colour + depth, plus the AO pre-pass or the path tracer's float buffers, plus active shadow map
    const perPixel = this.settings.mode === 'photo' ? 4 + 4 + 16 * 3 : this.settings.mode === 'enhanced' && this.aoEnabled ? 4 + 4 + 8 + 4 + 2 : 8;
    const shadowPx = this.settings.mode === 'photo' ? 0 : this.sun.shadow.mapSize.width * this.sun.shadow.mapSize.height * 4;
    this.stats.memory.buffers = (size.x * size.y * perPixel + shadowPx) / 2 ** 20;
    this.stats.ceiling = this.ceilingShown;
    this.onStats({ ...this.stats, memory: { ...this.stats.memory, pathTracer: this.pathScene ? this.stats.memory.pathTracer : 0 } });
  }

  setViewportSize(width: number, height: number) {
    if (this.exporting || width < 2 || height < 2) return;
    const now = this.renderer.getSize(_scratchSize);
    if (now.x === width && now.y === height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.cameraMoved();
  }

  // ---------------------------------------------------------------- export

  /**
   * Renders the current view at width × height and returns it as a PNG.
   * Large images are rendered in tiles (camera view offsets) no wider than the
   * device's tile limit and stitched, so 4K / 8K fit in GPU memory. Tiles
   * overlap by a margin that is cropped away, so the denoiser never sees a tile
   * edge where tiles meet. Photo mode samples every tile to `samples` per pixel,
   * waits for the denoiser, and captures it through the same display pass as the
   * preview (white balance, exposure, tone mapping) — the final image, never an
   * intermediate frame.
   */
  async exportImage(width: number, height: number, samples: number, onProgress: (done: number) => void, signal: AbortSignal): Promise<ExportResult> {
    const started = performance.now();
    const prevSize = this.renderer.getSize(new THREE.Vector2());
    const prevRatio = this.renderer.getPixelRatio();
    const photo = this.settings.mode === 'photo' && !!this.pathTracer;
    const pad = photo ? 32 : 0;
    // a tile renders up to its margin wider: 4K stays one tile on a 3840 px limit
    const tileW = this.device.limits.tileWidth;
    const cols = Math.ceil(width / tileW);
    const rows = Math.ceil(height / Math.round((tileW * 9) / 16));
    const tw = Math.ceil(width / cols);
    const th = Math.ceil(height / rows);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d')!;
    const compare = this.compare;
    this.compare = null;
    let minSamples = Infinity;
    let avgSamples = 0;
    this.exporting = true;
    try {
      if (photo) await this.settleExposure(signal);
      this.renderer.setPixelRatio(1);
      this.camera.aspect = width / height;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');
          const x = c * tw;
          const y = r * th;
          const w = Math.min(tw, width - x);
          const h = Math.min(th, height - y);
          // the rendered region: the tile plus the margin, within the image
          const rx = Math.max(0, x - pad);
          const ry = Math.max(0, y - pad);
          const rw = Math.min(width, x + w + pad) - rx;
          const rh = Math.min(height, y + h + pad) - ry;
          const tile = r * cols + c;
          const share = 1 / (rows * cols);
          this.renderer.setSize(rw, rh, false);
          this.camera.setViewOffset(width, height, rx, ry, rw, rh);
          this.camera.updateProjectionMatrix();
          if (photo) {
            const pt = this.pathTracer!;
            pt.renderScale = 1;
            pt.pause = false;
            pt.maxSamples = samples;
            pt.updateCamera();
            pt.reset();
            while (!pt.complete) {
              if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');
              pt.renderSample();
              // sampling is ~90 % of a tile's time, denoising the rest
              const st = this.status;
              const f = st.stage === 'denoising' ? 0.9 + 0.1 * (st.progress ?? 0) : 0.9 * Math.min(1, st.samples / samples);
              onProgress((tile + Math.min(0.99, f)) * share);
              await new Promise(requestAnimationFrame);
            }
            const counts = await pt.getSampleCountsAsync();
            minSamples = Math.min(minSamples, counts.min);
            avgSamples += counts.avg * share;
            this.present();
          } else {
            this.renderRaster();
          }
          const bitmap = await createImageBitmap(this.canvas);
          ctx.drawImage(bitmap, x - rx, y - ry, w, h, x, y, w, h);
          bitmap.close();
          onProgress((tile + 1) * share);
          await new Promise(requestAnimationFrame);
        }
      }
      const blob = await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error(t('engine.encodeFailed')))), 'image/png'));
      return {
        blob,
        seconds: (performance.now() - started) / 1000,
        tiles: rows * cols,
        minSamples: photo ? minSamples : null,
        avgSamples: photo ? avgSamples : null,
        denoised: photo && !!this.denoiser && this.settings.denoise,
      };
    } finally {
      this.exporting = false;
      this.compare = compare;
      this.camera.clearViewOffset();
      this.renderer.setPixelRatio(prevRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.camera.aspect = prevSize.x / prevSize.y;
      this.camera.updateProjectionMatrix();
      if (this.pathTracer) {
        this.pathTracer.renderScale = this.device.limits.previewScale;
        this.pathTracer.maxSamples = this.settings.samples;
        this.pathTracer.updateCamera();
      }
      this.completeFired = false;
      this.presentDirty = true;
      this.dirty = true;
    }
  }

  // ---------------------------------------------------------------- Blender bundle

  /**
   * Everything to re-render this view in Blender Cycles, as one .zip (see
   * blenderBundle.ts): the image as exportImage makes it, raster passes (albedo,
   * world normal, depth) from the same camera, the scene as GLB with the
   * materials in use, the environment, scene.json and render_cycles.py.
   */
  async exportBundle(width: number, height: number, onProgress: (done: number, step: string) => void, signal: AbortSignal): Promise<{ blob: Blob; seconds: number; files: string[] }> {
    const started = performance.now();
    const files: ZipEntry[] = [];
    const s = this.settings;

    const render = await this.exportImage(width, height, s.samples, (d) => onProgress(d * 0.7, t('engine.step.render')), signal);
    files.push({ name: 'render.png', data: new Uint8Array(await render.blob.arrayBuffer()) });

    onProgress(0.72, t('engine.step.passes'));
    const aov = await this.renderPasses(width, height);
    if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');
    const { albedo, normal, depth, bottomUp } = aov;
    files.push({ name: 'albedo.png', data: await floatToPng(albedo, width, height, bottomUp, (r, g, b, a) => [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b), a > 0 ? 1 : 0]) });
    // world normal in Blender coordinates (x, −z, y), 0.5 + 0.5·n
    files.push({ name: 'normal.png', data: await floatToPng(normal, width, height, bottomUp, (x, y, z, a) => (a > 0 ? [0.5 + 0.5 * x, 0.5 - 0.5 * z, 0.5 + 0.5 * y, 1] : [0.5, 0.5, 0.5, 0])) });
    let far = 0;
    for (let i = 0; i < depth.length; i += 4) if (depth[i + 3] > 0) far = Math.max(far, depth[i]);
    const span = Math.max(0.01, far - this.camera.near);
    files.push({ name: 'depth.png', data: await floatToPng(depth, width, height, bottomUp, (d, _g, _b, a) => {
      const v = a > 0 ? 1 - (d - this.camera.near) / span : 0;
      return [v, v, v, 1];
    }) });
    files.push({ name: 'depth.hdr', data: encodeRgbe(depth, width, height, bottomUp) });

    onProgress(0.8, t('engine.step.glb'));
    files.push({ name: 'scene.glb', data: new Uint8Array(await this.sceneGlb()) });
    if (signal.aborted) throw new DOMException(t('engine.cancelled'), 'AbortError');

    onProgress(0.92, t('engine.step.env'));
    const env = await this.environmentFile();
    if (env) files.push({ name: 'environment.hdr', data: env.data });

    const m = this.camera.matrixWorld;
    const sunColor = new THREE.Color(s.sunColor);
    const panelArea = Math.PI * PANEL_RADIUS * PANEL_RADIUS;
    const json: BundleSceneJson = {
      generator: 'DIY Room Planner · Render Studio',
      version: 1,
      units: 'metres',
      resolution: { width, height },
      camera: { matrix: m.toArray(), blenderMatrix: blenderMatrix(m), fovY: this.camera.fov, aspect: width / height, near: this.camera.near, far: this.camera.far },
      sun: {
        enabled: s.sun && s.mode !== 'realtime',
        direction: toBlender(directionFromAngles(s.sunAzimuth, s.sunElevation)),
        strength: s.sunIntensity,
        color: [sunColor.r, sunColor.g, sunColor.b],
        angle: 2 * Math.max(0.27, s.sunSoftness),
      },
      lights: s.roomLights
        ? (this.roomPanels.children as THREE.RectAreaLight[]).map((l) => ({
            position: toBlender(l.getWorldPosition(new THREE.Vector3())),
            size: 2 * PANEL_RADIUS,
            power: Math.PI * l.intensity * panelArea,
            color: [l.color.r, l.color.g, l.color.b] as [number, number, number],
          }))
        : [],
      environment: {
        kind: env?.kind ?? 'none',
        id: s.lighting === 'custom' ? 'custom' : s.environment,
        file: env ? 'environment.hdr' : null,
        strength: s.envIntensity,
        rotation: s.envRotation,
        showBackground: s.showBackground,
      },
      exposure: { multiplier: this.stats.exposure, stops: Math.log2(Math.max(1e-4, this.stats.exposure)) },
      toneMapping: s.toneMapping,
      whiteBalance: { kelvin: s.whiteBalance, tint: s.tint },
      cycles: { samples: s.samples, bounces: s.bounces, denoise: s.denoise },
      ground: s.ground,
      passes: { render: 'render.png', albedo: 'albedo.png', normal: 'normal.png', depth: 'depth.hdr', depthPreview: 'depth.png' },
      materials: { mode: this.enhancer.activeMode, strength: s.material.strength, normalStrength: s.material.normalStrength, roughnessOffset: s.material.roughnessOffset },
    };
    files.push({ name: 'scene.json', data: JSON.stringify(json, null, 2) });
    files.push({ name: 'render_cycles.py', data: CYCLES_SCRIPT });
    files.push({ name: 'README.md', data: readme(json) });
    onProgress(1, t('engine.step.pack'));
    return { blob: zip(files), seconds: (performance.now() - started) / 1000, files: files.map((f) => f.name) };
  }

  /**
   * Raster passes of the current view as RGBA floats: albedo (linear), world
   * normal, view-space normal, view depth (metres) and object ids (one flat
   * colour per furniture item / surface, listed in the legend).
   */
  async renderPasses<K extends AovKind = 'albedo' | 'normal' | 'depth'>(width: number, height: number, kinds: K[] = ['albedo', 'normal', 'depth'] as K[]) {
    const r = this.renderer;
    const rt = new THREE.RenderTarget(width, height, { type: THREE.FloatType, depthBuffer: true });
    const made: THREE.Material[] = [];
    const swaps: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
    const background = this.scene.background;
    const clear = r.getClearColor(new THREE.Color());
    const clearAlpha = r.getClearAlpha();
    const aspect = this.camera.aspect;
    const legend: IdLegendEntry[] = [];
    const idColor = new Map<string, THREE.Color>();
    const idOf = (mesh: THREE.Object3D): { key: string; kind: IdLegendEntry['kind']; name: string } => {
      if (mesh === this.ceiling) return { key: 'ceiling', kind: 'ceiling', name: t('engine.part.ceiling') };
      if (mesh.name === 'room-floor') return { key: 'floor', kind: 'floor', name: t('engine.part.floor') };
      let wall: string | null = null;
      for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
        const fid = p.userData.furnitureId as string | undefined;
        if (fid) {
          const meta = this.furniture.get(fid);
          return { key: `f:${fid}`, kind: 'furniture', name: meta?.name ?? fid };
        }
        if (p.parent?.userData.wallId && p !== p.parent.children[0]) return { key: `o:${p.parent.userData.wallId}`, kind: 'opening', name: t('engine.part.opening') };
        if (p.userData.wallId && !wall) wall = p.userData.wallId;
      }
      if (wall) return { key: 'walls', kind: 'wall', name: t('engine.part.walls') };
      return { key: 'other', kind: 'other', name: t('engine.part.other') };
    };
    const FIXED: Record<string, [number, number, number]> = { walls: [120, 120, 120], floor: [80, 50, 50], ceiling: [120, 120, 80], other: [40, 40, 40] };
    const colorFor = (o: THREE.Object3D) => {
      const id = idOf(o);
      let c = idColor.get(id.key);
      if (!c) {
        let rgb = FIXED[id.key];
        if (!rgb) {
          // golden-angle hues, two brightness levels: distinct, never black, never a fixed colour
          const i = legend.filter((l) => l.kind === 'furniture' || l.kind === 'opening').length;
          const h = (i * 137.508) % 360;
          const col = new THREE.Color().setHSL(h / 360, 0.75, i % 2 ? 0.45 : 0.6, THREE.SRGBColorSpace);
          const srgb = col.getRGB(new THREE.Color(), THREE.SRGBColorSpace);
          rgb = [Math.round(srgb.r * 255), Math.round(srgb.g * 255), Math.round(srgb.b * 255)];
        }
        c = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
        idColor.set(id.key, c);
        legend.push({ color: rgb, kind: id.kind, id: id.key.replace(/^[fo]:/, ''), name: id.name });
      }
      return c;
    };
    const pass = (kind: AovKind) => {
      const cache = new Map<THREE.Material, THREE.Material>();
      const make = (src: THREE.Material): THREE.Material => {
        let out = cache.get(src);
        if (out) return out;
        const m = src as THREE.MeshPhysicalMaterial;
        const n = new THREE.MeshBasicNodeMaterial({ side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest });
        if (kind === 'albedo') {
          if (m.color) n.color.copy(m.color);
          n.map = m.map ?? null;
          n.alphaMap = m.alphaMap ?? null;
        } else {
          n.colorNode = kind === 'normal' ? normalWorld : kind === 'normalView' ? normalView : vec3(positionView.z.negate());
          n.opacity = 1;
          n.transparent = false;
        }
        made.push(n);
        cache.set(src, n);
        out = n;
        return out;
      };
      const makeId = (src: THREE.Material, mesh: THREE.Mesh): THREE.Material => {
        const m = src as THREE.MeshPhysicalMaterial;
        const n = new THREE.MeshBasicNodeMaterial({ side: m.side, alphaTest: m.alphaTest });
        n.color.copy(colorFor(mesh));
        made.push(n);
        return n;
      };
      this.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        // the studio ground is background in the id pass
        if (kind === 'id' && mesh === this.ground) {
          swaps.push({ mesh, material: mesh.material });
          mesh.visible = false;
          hiddenGround = true;
          return;
        }
        swaps.push({ mesh, material: mesh.material });
        if (kind === 'id') mesh.material = Array.isArray(mesh.material) ? mesh.material.map((x) => makeId(x, mesh)) : makeId(mesh.material, mesh);
        else mesh.material = Array.isArray(mesh.material) ? mesh.material.map(make) : make(mesh.material);
      });
    };
    let hiddenGround = false;
    const restore = () => {
      for (const w of swaps) w.mesh.material = w.material;
      swaps.length = 0;
      if (hiddenGround) this.ground.visible = true;
      hiddenGround = false;
    };
    const out: Record<K, Float32Array> = {} as never;
    this.batcher.setSuspended(true);
    try {
      this.scene.background = null;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      r.setClearColor(0x000000, 0);
      for (const kind of kinds) {
        pass(kind);
        r.setRenderTarget(rt);
        r.clear();
        r.render(this.scene, this.camera);
        r.setRenderTarget(null);
        restore();
        const px = (await r.readRenderTargetPixelsAsync(rt, 0, 0, width, height)) as Float32Array;
        // rows may be padded to the GPU's copy alignment
        const stride = px.length / height;
        if (stride === width * 4) out[kind] = px;
        else {
          const packed = new Float32Array(width * height * 4);
          for (let y = 0; y < height; y++) packed.set(px.subarray(y * stride, y * stride + width * 4), y * width * 4);
          out[kind] = packed;
        }
      }
    } finally {
      restore();
      r.setRenderTarget(null);
      this.scene.background = background;
      r.setClearColor(clear, clearAlpha);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      rt.dispose();
      for (const m of made) m.dispose();
      this.dirty = true;
      this.presentDirty = true;
      this.batcher.setSuspended(false);
    }
    const bottomUp = !(this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
    return { ...out, bottomUp, legend };
  }

  /** the rendered scene as GLB: walls as cut, the ceiling when shown, the materials in use */
  private async sceneGlb(): Promise<ArrayBuffer> {
    if (!this.room) throw new Error(t('engine.noScene'));
    this.batcher.setSuspended(true);
    const roots: THREE.Object3D[] = [this.room];
    if (this.ceiling && this.ceilingShown) roots.push(this.ceiling);
    const hidden: THREE.Object3D[] = [];
    const swaps: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
    const webp: THREE.Texture[] = [];
    const flat = new Map<string, THREE.Texture>();
    const clones: THREE.Material[] = [];
    const fix = (m: THREE.Material) => {
      const f = flattenFactors(m, flat);
      if (f !== m) clones.push(f);
      for (const v of Object.values(f)) {
        const t = v as THREE.Texture;
        if (t?.isTexture && t.userData.mimeType === 'image/webp') webp.push(t);
      }
      return f;
    };
    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        // cut-away walls and openings are parked far below the ground
        if (o.visible && o.position.y <= AWAY / 2) {
          o.visible = false;
          hidden.push(o);
        }
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        swaps.push({ mesh, material: mesh.material });
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(fix) : fix(mesh.material);
      });
    }
    const ceilingY = this.ceiling?.position.y;
    if (this.ceiling && this.ceilingShown) this.ceiling.position.y = 0;
    for (const t of webp) t.userData.mimeType = 'image/png';
    try {
      return (await new GLTFExporter().parseAsync(roots, { binary: true, onlyVisible: true, maxTextureSize: 4096 })) as ArrayBuffer;
    } finally {
      for (const t of webp) t.userData.mimeType = 'image/webp';
      for (const w of swaps) w.mesh.material = w.material;
      for (const o of hidden) o.visible = true;
      if (this.ceiling && ceilingY !== undefined) this.ceiling.position.y = ceilingY;
      for (const m of clones) m.dispose();
      for (const t of flat.values()) t.dispose();
      this.batcher.setSuspended(false);
    }
  }

  /** the environment as .hdr: the library HDRI's file, or the generated / loaded sky encoded */
  private async environmentFile(): Promise<{ kind: 'hdri' | 'sky' | 'custom'; data: Uint8Array } | null> {
    const s = this.settings;
    if (s.lighting !== 'custom' && s.environment !== 'sky') {
      try {
        const res = await fetch(`/materials/hdri/${s.environment}.hdr`);
        if (res.ok) return { kind: 'hdri', data: new Uint8Array(await res.arrayBuffer()) };
      } catch {
        /* fall through to the texture in use */
      }
    }
    const tex = this.sky as THREE.DataTexture | null;
    const img = tex?.image as { data?: Float32Array | Uint16Array; width: number; height: number } | undefined;
    if (!tex || !img?.data) return null;
    const half = img.data instanceof Uint16Array;
    return { kind: s.lighting === 'custom' ? 'custom' : tex.userData.hdri ? 'hdri' : 'sky', data: encodeRgbe(img.data, img.width, img.height, !tex.flipY, half) };
  }

  dispose() {
    this.disposed = true;
    this.contentGen++;
    this.unregisterPerf?.();
    this.unregisterPerf = null;
    clearTimeout(this.skyTimer);
    clearTimeout(this.settleTimer);
    clearTimeout(this.enhanceTimer);
    this.enhanceAbort?.abort();
    this.batcher.dispose();
    this.enhancer.dispose();
    this.surfaces.dispose();
    for (const t of this.loadedHdri.values()) t.dispose();
    this.renderer?.setAnimationLoop(null);
    this.controls?.dispose();
    this.pathTracer?.dispose?.();
    this.denoiser?.dispose();
    if (this.display) {
      this.display.after.dispose();
      this.display.before.dispose();
      (this.display.quad.material as THREE.Material).dispose();
    }
    this.meter.target.dispose();
    if (this.ceiling) {
      this.ceiling.geometry.dispose();
      (this.ceiling.material as THREE.Material).dispose();
    }
    this.pipeline?.dispose();
    this.disposeOwned();
    if (this.sky && this.sky !== this.customEnv && !this.sky.userData.hdri) this.sky.dispose();
    this.customEnv?.dispose();
    if (this.gizmoGroup) {
      this.scene.remove(this.gizmoGroup);
      this.disposeGizmoGroup(this.gizmoGroup);
      this.gizmoGroup = null;
    }
    this.gizmoBadgeIdle?.dispose();
    this.gizmoBadgeActive?.dispose();
    this.ground.geometry.dispose();
    (this.ground.material as THREE.Material).dispose();
    this.sun.shadow.map?.dispose();
    for (const l of this.roomLights.children as THREE.PointLight[]) {
      l.shadow.map?.dispose();
    }
    this.renderer?.dispose();
    purgeUnusedResources();
  }
}
