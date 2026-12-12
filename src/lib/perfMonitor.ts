import * as THREE from 'three';
import { getModelStats } from './models';

/**
 * Lightweight runtime performance telemetry for the 3D viewport:
 *  - FPS & frame interval (aware of R3F demand rendering)
 *  - CPU frame duration + rolling max
 *  - GPU frame duration + rolling max via EXT_disjoint_timer_query_webgl2
 *  - Pixel ratio & drawing buffer size
 *  - JS Heap usage & allocation delta (MB/s)
 *  - WebGL draw calls, visible meshes / instances, triangles, pts/lines, geo/tex/programs
 *  - Shadow map cache status & rebuild count
 *  - GLB model cache & BVH acceleration counts
 *  - Visible triangle breakdown by home-design scene object category
 *
 * Near-zero overhead when closed: instrumentation hooks only attach while the
 * monitor is active.
 */

export type PerfCategory =
  | 'walls'
  | 'openings'
  | 'furniture'
  | 'appliances'
  | 'decor'
  | 'floor'
  | 'helpers';

export type PerfPassKind = 'main' | 'shadow' | 'other';

export interface PassStats {
  /** Number of render passes of this kind executed in the frame */
  count: number;
  /** Draw calls attributed exclusively to this pass kind */
  calls: number;
  /** Triangles attributed exclusively to this pass kind */
  triangles: number;
  /** GPU duration (ms) if timestamp query is available, else null */
  gpuMs: number | null;
}

export interface PassBreakdown {
  main: PassStats;
  shadow: PassStats;
  other: PassStats;
}

export interface MemTrend {
  /** Rolling JS heap samples (MB), oldest → newest */
  heapMB: number[];
  /** Rolling GPU memory estimate samples (MB), oldest → newest */
  gpuMB: number[];
  /** Linear trend slope in MB/min (null until enough samples) */
  heapSlopeMBMin: number | null;
  gpuSlopeMBMin: number | null;
}

export function emptyPassStats(): PassStats {
  return { count: 0, calls: 0, triangles: 0, gpuMs: null };
}

export function createEmptyPasses(): PassBreakdown {
  return {
    main: emptyPassStats(),
    shadow: emptyPassStats(),
    other: emptyPassStats(),
  };
}

export function createEmptyMemTrend(): MemTrend {
  return {
    heapMB: [],
    gpuMB: [],
    heapSlopeMBMin: null,
    gpuSlopeMBMin: null,
  };
}

export interface PerfSnapshot {
  /** Smoothed FPS while rendering frames; 0 when idle in demand mode */
  fps: number;
  /** True when no frame has been drawn in the last ~400ms (demand mode resting) */
  idle: boolean;
  /** Interval between recent active frames, ms */
  frameMs: number;
  /** CPU render duration (EMA), ms */
  cpuMs: number;
  /** Rolling 3s peak CPU frame duration, ms */
  cpuMaxMs: number;
  /** GPU render duration (EMA), ms; null if timer query extension unavailable */
  gpuMs: number | null;
  /** Rolling 3s peak GPU frame duration, ms */
  gpuMaxMs: number | null;
  /** Effective renderer pixel ratio */
  pixelRatio: number;
  /** Native window.devicePixelRatio */
  devicePixelRatio: number;
  /** Drawing buffer width & height (physical pixels) */
  bufferW: number;
  bufferH: number;
  /** JS heap (MB), null outside Chromium */
  heapUsedMB: number | null;
  heapTotalMB: number | null;
  /** Heap allocation rate (MB/s), null outside Chromium */
  heapDeltaMBs: number | null;
  /** Estimated GPU memory usage (MB), null if unavailable */
  gpuMemMB: number | null;
  /** Memory history & trend (JS Heap + GPU MB) */
  memTrend: MemTrend;
  /** WebGL/WebGPU render stats from the last rendered frame */
  drawCalls: number;
  triangles: number;
  points: number;
  lines: number;
  /** Per-pass breakdown (main / shadow / other) */
  passes: PassBreakdown;
  /** WebGL/WebGPU memory stats */
  geometries: number;
  textures: number;
  programs: number;
  /** Visible mesh / instance counts in the scene graph */
  visibleMeshes: number;
  visibleInstances: number;
  /** Shadow map stats */
  shadowSize: number;
  shadowUpdatedLastFrame: boolean;
  shadowUpdates: number;
  /** Model & BVH cache stats */
  modelsLoaded: number;
  modelsCached: number;
  modelsLoading: number;
  bvhCount: number;
  /** Visible triangles per category */
  trisByType: Record<PerfCategory, number>;
}

export const EMPTY_TRIS_BY_TYPE: Record<PerfCategory, number> = {
  walls: 0,
  openings: 0,
  furniture: 0,
  appliances: 0,
  decor: 0,
  floor: 0,
  helpers: 0,
};

export function createEmptySnapshot(): PerfSnapshot {
  return {
    fps: 0,
    idle: true,
    frameMs: 0,
    cpuMs: 0,
    cpuMaxMs: 0,
    gpuMs: null,
    gpuMaxMs: null,
    pixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
    bufferW: 0,
    bufferH: 0,
    heapUsedMB: null,
    heapTotalMB: null,
    heapDeltaMBs: null,
    gpuMemMB: null,
    memTrend: createEmptyMemTrend(),
    drawCalls: 0,
    triangles: 0,
    points: 0,
    lines: 0,
    passes: createEmptyPasses(),
    geometries: 0,
    textures: 0,
    programs: 0,
    visibleMeshes: 0,
    visibleInstances: 0,
    shadowSize: 2048,
    shadowUpdatedLastFrame: false,
    shadowUpdates: 0,
    modelsLoaded: 0,
    modelsCached: 0,
    modelsLoading: 0,
    bvhCount: 0,
    trisByType: { ...EMPTY_TRIS_BY_TYPE },
  };
}

/** Compact human-readable count formatter matching the HUD style (e.g. 598, 18.2k, 4.56M). */
export function formatCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

/** Whether `?debug` is present in the current URL search parameters. */
export function hasDebugQuery(search = typeof window !== 'undefined' ? window.location.search : ''): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return params.has('debug') && params.get('debug') !== '0' && params.get('debug') !== 'false';
}

/**
 * Classifies a Three.js Mesh into one of the home-design scene categories
 * by walking up its parent chain for `userData.perfKind` / `userData.*` tags.
 */
export function classifyMeshCategory(mesh: THREE.Object3D): PerfCategory {
  let obj: THREE.Object3D | null = mesh;
  let hasOpening = false;
  let hasWall = false;
  let hasFurniture = false;
  let isMattress = false;

  while (obj) {
    const ud = obj.userData;
    if (ud) {
      if (ud.perfKind) return ud.perfKind as PerfCategory;
      if (ud.noExport) return 'helpers';
      if (ud.openingId) hasOpening = true;
      if (ud.wallId) hasWall = true;
      if (typeof ud.furnitureId === 'string') {
        hasFurniture = true;
        if (ud.furnitureId.endsWith('#mattress')) isMattress = true;
      }
      if (ud.floorMaterial) return 'floor';
    }
    if (obj.name === 'room-floor') return 'floor';
    obj = obj.parent;
  }

  if (isMattress) return 'decor';
  if (hasOpening) return 'openings';
  if (hasWall) return 'walls';
  if (hasFurniture) return 'furniture';
  return 'helpers';
}

/** Counts triangles of a single Mesh (multiplied by `count` for InstancedMesh). */
export function meshTriangles(mesh: THREE.Mesh): number {
  const g = mesh.geometry;
  if (!g) return 0;
  const pos = g.getAttribute('position');
  if (!pos) return 0;
  const raw = g.index ? g.index.count / 3 : pos.count / 3;
  const drawCount = g.drawRange.count;
  const tris = Number.isFinite(drawCount) && drawCount < (g.index ? g.index.count : pos.count)
    ? Math.max(0, drawCount / 3)
    : raw;
  const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
  return Math.round(tris * inst);
}

/**
 * Walks the scene graph once (skipping invisible subtrees) to compute visible
 * mesh/instance totals and per-category triangle counts.
 */
export function measureVisibleScene(scene: THREE.Object3D): {
  visibleMeshes: number;
  visibleInstances: number;
  trisByType: Record<PerfCategory, number>;
} {
  const trisByType: Record<PerfCategory, number> = { ...EMPTY_TRIS_BY_TYPE };
  let visibleMeshes = 0;
  let visibleInstances = 0;

  const visit = (obj: THREE.Object3D) => {
    if (!obj.visible) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      // Skip zero-opacity hit volumes and LineSegments2 shader edges
      const mat = mesh.material;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      const invisibleHit = mats.length > 0 && mats.every((m) => m.transparent && m.opacity === 0);
      if (!invisibleHit) {
        visibleMeshes++;
        if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
          visibleInstances += (mesh as THREE.InstancedMesh).count;
        }
        const tris = meshTriangles(mesh);
        if (tris > 0) {
          const cat = classifyMeshCategory(mesh);
          trisByType[cat] += tris;
        }
      }
    }
    const children = obj.children;
    for (let i = 0; i < children.length; i++) visit(children[i]);
  };

  visit(scene);
  return { visibleMeshes, visibleInstances, trisByType };
}

/** Tracks shadow map cache rebuilds globally for the 3D editor viewport. */
export const shadowTelemetry = {
  size: 2048,
  updates: 0,
  updatedLastFrame: false,
  markDirty(gl?: THREE.WebGLRenderer | null) {
    if (gl && gl.shadowMap.enabled) {
      gl.shadowMap.needsUpdate = true;
    }
  },
  reset() {
    this.updates = 0;
    this.updatedLastFrame = false;
  },
};

export interface WebGLPerfTarget {
  kind?: 'webgl';
  gl: THREE.WebGLRenderer;
  scene: THREE.Scene;
  invalidate: () => void;
}

export interface CustomPerfTarget {
  kind: 'custom';
  sample: () => PerfSnapshot;
  invalidate?: () => void;
  setActive?: (active: boolean) => void;
}

export type PerfTarget = WebGLPerfTarget | CustomPerfTarget;

const targetStack: PerfTarget[] = [];
const targetListeners = new Set<(target: PerfTarget | null) => void>();

function notifyPerfTarget() {
  const top = targetStack.length > 0 ? targetStack[targetStack.length - 1] : null;
  for (const fn of targetListeners) fn(top);
}

/**
 * Registers a perf target on top of the active stack and returns an unregister
 * callback. When a modal renderer (e.g. Render Studio) unmounts, the underlying
 * editor viewport automatically becomes the active target again.
 */
export function registerPerfTarget(target: PerfTarget): () => void {
  targetStack.push(target);
  notifyPerfTarget();
  return () => {
    const idx = targetStack.lastIndexOf(target);
    if (idx >= 0) {
      targetStack.splice(idx, 1);
      notifyPerfTarget();
    }
  };
}

/** Replaces the entire perf target stack (legacy single-target helper). */
export function setPerfTarget(target: PerfTarget | null) {
  targetStack.length = 0;
  if (target) targetStack.push(target);
  notifyPerfTarget();
}

export function getPerfTarget(): PerfTarget | null {
  return targetStack.length > 0 ? targetStack[targetStack.length - 1] : null;
}

export function subscribePerfTarget(fn: (target: PerfTarget | null) => void): () => void {
  targetListeners.add(fn);
  return () => {
    targetListeners.delete(fn);
  };
}

interface DisjointTimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface PendingGpuQuery {
  query: WebGLQuery;
  createdAt: number;
}

interface PerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

interface WindowSample {
  t: number;
  v: number;
}

const PEAK_WINDOW_MS = 3000;
const IDLE_THRESHOLD_MS = 420;
const SCENE_SCAN_INTERVAL_MS = 500;
const MEM_TREND_INTERVAL_MS = 1000;
const MEM_TREND_MAX_SAMPLES = 40;

function computeSlopeMBPerMin(samples: WindowSample[]): number | null {
  if (samples.length < 4) return null;
  const n = samples.length;
  const t0 = samples[0].t;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    const x = (samples[i].t - t0) / 60000; // minutes
    const y = samples[i].v;
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom < 1e-9) return null;
  return (n * sumXY - sumX * sumY) / denom;
}

class MemTrendTracker {
  private lastSampleAt = -Infinity;
  private heapSamples: WindowSample[] = [];
  private gpuSamples: WindowSample[] = [];

  record(now: number, heapMB: number | null, gpuMB: number | null): MemTrend {
    if (now - this.lastSampleAt >= MEM_TREND_INTERVAL_MS) {
      this.lastSampleAt = now;
      if (heapMB !== null && Number.isFinite(heapMB)) {
        this.heapSamples.push({ t: now, v: heapMB });
        if (this.heapSamples.length > MEM_TREND_MAX_SAMPLES) this.heapSamples.shift();
      }
      if (gpuMB !== null && Number.isFinite(gpuMB)) {
        this.gpuSamples.push({ t: now, v: gpuMB });
        if (this.gpuSamples.length > MEM_TREND_MAX_SAMPLES) this.gpuSamples.shift();
      }
    }
    return {
      heapMB: this.heapSamples.map((s) => s.v),
      gpuMB: this.gpuSamples.map((s) => s.v),
      heapSlopeMBMin: computeSlopeMBPerMin(this.heapSamples),
      gpuSlopeMBMin: computeSlopeMBPerMin(this.gpuSamples),
    };
  }
}

/** Rough GPU VRAM estimate (MB) for a WebGL scene (geometries + unique texture sources + shadow map). */
export function estimateWebGLMemoryMB(scene: THREE.Object3D, shadowSize: number, bufferW: number, bufferH: number): number {
  const geos = new Set<THREE.BufferGeometry>();
  const sources = new Set<object>();
  let bytes = 0;
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !geos.has(mesh.geometry)) {
      geos.add(mesh.geometry);
      for (const a of Object.values(mesh.geometry.attributes)) {
        const attr = a as THREE.BufferAttribute;
        if (attr.array) bytes += attr.array.byteLength;
      }
      if (mesh.geometry.index?.array) bytes += mesh.geometry.index.array.byteLength;
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) {
        const t = v as THREE.Texture | null;
        if (!t || !t.isTexture) continue;
        const srcKey = (t.source as object | undefined) ?? t;
        if (sources.has(srcKey)) continue;
        sources.add(srcKey);
        if ((t as THREE.CompressedTexture).isCompressedTexture && Array.isArray(t.mipmaps) && t.mipmaps.length > 0) {
          for (const mip of t.mipmaps) {
            if ((mip as { data?: ArrayBufferView }).data) bytes += (mip as { data: ArrayBufferView }).data.byteLength;
          }
        } else {
          const img = t.image as { width?: number; height?: number } | null;
          if (img?.width && img.height) {
            const bpp = t.type === THREE.FloatType ? 16 : t.type === THREE.HalfFloatType ? 8 : 4;
            bytes += img.width * img.height * bpp * (t.generateMipmaps ? 4 / 3 : 1);
          }
        }
      }
    }
  });
  // Shadow map (4 bytes depth) + main framebuffer (color + depth = 8 bytes/px)
  bytes += shadowSize * shadowSize * 4 + bufferW * bufferH * 8;
  return bytes / (1024 * 1024);
}

function recordPeak(samples: WindowSample[], now: number, value: number): number {
  samples.push({ t: now, v: value });
  const cutoff = now - PEAK_WINDOW_MS;
  while (samples.length > 1 && samples[0].t < cutoff) samples.shift();
  let peak = 0;
  for (let i = 0; i < samples.length; i++) if (samples[i].v > peak) peak = samples[i].v;
  return peak;
}

/** Samples Chromium's `performance.memory` and smooths allocation rate (MB/s). */
class HeapSampler {
  private lastUsed: number | null = null;
  private lastAt = 0;
  private deltaEma: number | null = null;

  sample(now: number): { heapUsedMB: number | null; heapTotalMB: number | null; heapDeltaMBs: number | null } {
    const mem = (performance as Performance & { memory?: PerformanceMemory }).memory;
    let heapUsedMB: number | null = null;
    let heapTotalMB: number | null = null;
    if (mem && Number.isFinite(mem.usedJSHeapSize)) {
      heapUsedMB = mem.usedJSHeapSize / (1024 * 1024);
      heapTotalMB = mem.totalJSHeapSize / (1024 * 1024);
      if (this.lastUsed !== null && now > this.lastAt) {
        const dtSec = (now - this.lastAt) / 1000;
        if (dtSec >= 0.2) {
          const rate = (heapUsedMB - this.lastUsed) / dtSec;
          this.deltaEma = this.deltaEma === null ? rate : this.deltaEma * 0.65 + rate * 0.35;
          this.lastUsed = heapUsedMB;
          this.lastAt = now;
        }
      } else {
        this.lastUsed = heapUsedMB;
        this.lastAt = now;
      }
    }
    return { heapUsedMB, heapTotalMB, heapDeltaMBs: this.deltaEma };
  }
}

export interface FramePerfRenderInfo {
  calls: number;
  triangles: number;
  points: number;
  lines: number;
  passes?: PassBreakdown;
}

export interface FramePerfSampleInput {
  scene: THREE.Object3D;
  pixelRatio: number;
  bufferW: number;
  bufferH: number;
  geometries: number;
  textures: number;
  programs: number;
  shadowSize: number;
  gpuMs?: number | null;
  gpuMemMB?: number | null;
}

/**
 * Push-based frame tracker for renderers that manage their own loop (such as
 * Render Studio's WebGPURenderer + RenderPipeline + WebGPUPathTracer).
 */
export class FramePerfTracker {
  private active = false;
  private lastFrameAt = 0;
  private frameIntervalEma = 0;
  private cpuEma = 0;
  private gpuEma: number | null = null;
  private cpuSamples: WindowSample[] = [];
  private gpuSamples: WindowSample[] = [];
  private heap = new HeapSampler();
  private memTrend = new MemTrendTracker();
  private lastSceneScanAt = -Infinity;
  private lastRenderInfo: FramePerfRenderInfo = { calls: 0, triangles: 0, points: 0, lines: 0 };
  private lastPasses: PassBreakdown = createEmptyPasses();
  private shadowUpdates = 0;
  private shadowUpdatedLastFrame = false;
  private cachedScene = {
    visibleMeshes: 0,
    visibleInstances: 0,
    trisByType: { ...EMPTY_TRIS_BY_TYPE },
  };

  setActive(active: boolean) {
    this.active = active;
    if (active) {
      this.lastSceneScanAt = -Infinity;
    }
  }

  isActive(): boolean {
    return this.active;
  }

  /** Updates smoothed GPU timing asynchronously when WebGPU timestamp queries resolve. */
  recordGpuTime(totalMs: number, passGpu?: Partial<Record<PerfPassKind, number | null>>) {
    if (!Number.isFinite(totalMs) || totalMs < 0) return;
    const now = performance.now();
    this.gpuEma = this.gpuEma === null ? totalMs : this.gpuEma * 0.8 + totalMs * 0.2;
    recordPeak(this.gpuSamples, now, totalMs);
    if (passGpu) {
      for (const k of ['main', 'shadow', 'other'] as const) {
        const v = passGpu[k];
        if (v !== undefined) this.lastPasses[k].gpuMs = v;
      }
    }
  }

  recordFrame(cpuMs: number, info: FramePerfRenderInfo, shadowUpdated = false, gpuMs: number | null = null) {
    const now = performance.now();
    if (this.lastFrameAt > 0) {
      const dt = now - this.lastFrameAt;
      if (dt > 0.5 && dt < IDLE_THRESHOLD_MS) {
        this.frameIntervalEma = this.frameIntervalEma > 0 ? this.frameIntervalEma * 0.85 + dt * 0.15 : dt;
      }
    }
    this.lastFrameAt = now;
    this.cpuEma = this.cpuEma > 0 ? this.cpuEma * 0.8 + cpuMs * 0.2 : cpuMs;
    recordPeak(this.cpuSamples, now, cpuMs);
    if (gpuMs !== null && Number.isFinite(gpuMs) && gpuMs >= 0) {
      this.gpuEma = this.gpuEma === null ? gpuMs : this.gpuEma * 0.8 + gpuMs * 0.2;
      recordPeak(this.gpuSamples, now, gpuMs);
    }
    if (shadowUpdated) this.shadowUpdates++;
    this.shadowUpdatedLastFrame = shadowUpdated;
    this.lastRenderInfo = info;
    if (info.passes) {
      this.lastPasses = {
        main: { ...info.passes.main, gpuMs: info.passes.main.gpuMs ?? this.lastPasses.main.gpuMs },
        shadow: { ...info.passes.shadow, gpuMs: info.passes.shadow.gpuMs ?? (info.passes.shadow.count > 0 ? this.lastPasses.shadow.gpuMs : 0) },
        other: { ...info.passes.other, gpuMs: info.passes.other.gpuMs ?? (info.passes.other.count > 0 ? this.lastPasses.other.gpuMs : 0) },
      };
    } else {
      this.lastPasses = {
        main: { count: 1, calls: info.calls, triangles: info.triangles, gpuMs: this.lastPasses.main.gpuMs },
        shadow: { count: shadowUpdated ? 1 : 0, calls: 0, triangles: 0, gpuMs: null },
        other: emptyPassStats(),
      };
    }
  }

  sample(input: FramePerfSampleInput): PerfSnapshot {
    const now = performance.now();
    const idle = this.lastFrameAt === 0 || now - this.lastFrameAt > IDLE_THRESHOLD_MS;
    const fps = idle || this.frameIntervalEma <= 0 ? 0 : 1000 / this.frameIntervalEma;

    const cutoff = now - PEAK_WINDOW_MS;
    while (this.cpuSamples.length > 1 && this.cpuSamples[0].t < cutoff) this.cpuSamples.shift();
    while (this.gpuSamples.length > 1 && this.gpuSamples[0].t < cutoff) this.gpuSamples.shift();
    let cpuMaxMs = this.cpuEma;
    for (let i = 0; i < this.cpuSamples.length; i++) if (this.cpuSamples[i].v > cpuMaxMs) cpuMaxMs = this.cpuSamples[i].v;
    let gpuMaxMs: number | null = this.gpuEma;
    if (gpuMaxMs !== null) {
      for (let i = 0; i < this.gpuSamples.length; i++) if (this.gpuSamples[i].v > gpuMaxMs) gpuMaxMs = this.gpuSamples[i].v;
    }

    const { heapUsedMB, heapTotalMB, heapDeltaMBs } = this.heap.sample(now);
    const gpuMemMB = input.gpuMemMB ?? null;
    const memTrend = this.memTrend.record(now, heapUsedMB, gpuMemMB);

    if (now - this.lastSceneScanAt >= SCENE_SCAN_INTERVAL_MS) {
      this.lastSceneScanAt = now;
      this.cachedScene = measureVisibleScene(input.scene);
    }

    const models = getModelStats();

    return {
      fps,
      idle,
      frameMs: this.frameIntervalEma,
      cpuMs: this.cpuEma,
      cpuMaxMs,
      gpuMs: this.gpuEma,
      gpuMaxMs,
      pixelRatio: input.pixelRatio,
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      bufferW: input.bufferW,
      bufferH: input.bufferH,
      heapUsedMB,
      heapTotalMB,
      heapDeltaMBs,
      gpuMemMB,
      memTrend,
      drawCalls: this.lastRenderInfo.calls,
      triangles: this.lastRenderInfo.triangles,
      points: this.lastRenderInfo.points,
      lines: this.lastRenderInfo.lines,
      passes: {
        main: { ...this.lastPasses.main },
        shadow: { ...this.lastPasses.shadow },
        other: { ...this.lastPasses.other },
      },
      geometries: input.geometries,
      textures: input.textures,
      programs: input.programs,
      visibleMeshes: this.cachedScene.visibleMeshes,
      visibleInstances: this.cachedScene.visibleInstances,
      shadowSize: input.shadowSize,
      shadowUpdatedLastFrame: this.shadowUpdatedLastFrame,
      shadowUpdates: this.shadowUpdates,
      modelsLoaded: models.loaded,
      modelsCached: models.cached,
      modelsLoading: models.loading,
      bvhCount: models.bvh,
      trisByType: this.cachedScene.trisByType,
    };
  }
}

// A composited frame can include a reflection and several full-screen passes.
// Count it once, including all draws, when the optional monitor is open.
const collectors = new WeakMap<THREE.WebGLRenderer, PerfCollector>();
export const extraTargetBytes = new WeakMap<THREE.Scene, number>();

export function renderComposite(gl: THREE.WebGLRenderer, draw: (camera: THREE.Camera) => void, camera: THREE.Camera) {
  const collector = collectors.get(gl);
  if (collector) collector.measureComposite(draw, camera);
  else draw(camera);
}

/**
 * Live collector attached to a Three.js WebGLRenderer + Scene while the perf
 * monitor is open. Wraps `renderer.render` to time CPU & GPU frames without
 * blocking the GPU pipeline, and restores `renderer.render` cleanly on dispose.
 */
export class PerfCollector {
  private origRender: THREE.WebGLRenderer['render'];
  private gl2: WebGL2RenderingContext | null = null;
  private timerExt: DisjointTimerExt | null = null;
  private pendingQueries: PendingGpuQuery[] = [];
  private activeQuery: WebGLQuery | null = null;
  private lastFrameAt = 0;
  private frameIntervalEma = 0;
  private cpuEma = 0;
  private gpuEma: number | null = null;
  private cpuSamples: WindowSample[] = [];
  private gpuSamples: WindowSample[] = [];
  private lastHeapUsed: number | null = null;
  private lastHeapAt = 0;
  private heapDeltaEma: number | null = null;
  private lastSceneScanAt = -Infinity;
  private lastRenderInfo = { calls: 0, triangles: 0, points: 0, lines: 0 };
  private lastPasses: PassBreakdown = createEmptyPasses();
  private memTrend = new MemTrendTracker();
  private cachedGpuMemMB: number | null = null;
  private cachedScene = {
    visibleMeshes: 0,
    visibleInstances: 0,
    trisByType: { ...EMPTY_TRIS_BY_TYPE },
  };
  private disposed = false;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
  ) {
    this.origRender = renderer.render.bind(renderer);
    const ctx = renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext) {
      this.gl2 = ctx;
      this.timerExt = ctx.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerExt | null;
    }

    collectors.set(renderer, this);
    renderer.render = (scene, camera) => {
      if (this.measuring) this.origRender(scene, camera);
      else this.measure(() => this.origRender(scene, camera));
    };
  }

  measureComposite(draw: (camera: THREE.Camera) => void, camera: THREE.Camera) {
    this.measure(() => draw(camera));
  }

  private measuring = false;
  private measure(draw: () => void) {
    const renderer = this.renderer;
    this.measuring = true;
    try {
      const now = performance.now();
      if (this.lastFrameAt > 0) {
        const dt = now - this.lastFrameAt;
        if (dt > 0.5 && dt < IDLE_THRESHOLD_MS) {
          this.frameIntervalEma = this.frameIntervalEma > 0 ? this.frameIntervalEma * 0.85 + dt * 0.15 : dt;
        }
      }
      this.lastFrameAt = now;

      const shadowWasDirty = renderer.shadowMap.enabled && (renderer.shadowMap.autoUpdate || renderer.shadowMap.needsUpdate);
      if (shadowWasDirty) {
        shadowTelemetry.updates++;
      }
      shadowTelemetry.updatedLastFrame = shadowWasDirty;

      this.beginGpuQuery();
      const t0 = performance.now();
      try {
        draw();
      } finally {
        const cpuMs = performance.now() - t0;
        this.endGpuQuery(now);
        this.cpuEma = this.cpuEma > 0 ? this.cpuEma * 0.8 + cpuMs * 0.2 : cpuMs;
        recordPeak(this.cpuSamples, now, cpuMs);
        const totalCalls = renderer.info.render.calls;
        const totalTris = renderer.info.render.triangles;
        this.lastRenderInfo = {
          calls: totalCalls,
          triangles: totalTris,
          points: renderer.info.render.points,
          lines: renderer.info.render.lines,
        };
        // WebGLRenderer counts shadow pass + main pass together in info.render when shadowMap updates
        if (shadowWasDirty) {
          const shadowCalls = Math.max(0, totalCalls - this.cachedScene.visibleMeshes);
          const mainCalls = Math.max(0, totalCalls - shadowCalls);
          const visTris = Object.values(this.cachedScene.trisByType).reduce((a, b) => a + b, 0);
          const shadowTris = Math.max(0, totalTris - visTris);
          const mainTris = Math.max(0, totalTris - shadowTris);
          this.lastPasses = {
            main: { count: 1, calls: mainCalls, triangles: mainTris, gpuMs: null },
            shadow: { count: 1, calls: shadowCalls, triangles: shadowTris, gpuMs: null },
            other: emptyPassStats(),
          };
        } else {
          this.lastPasses = {
            main: { count: 1, calls: totalCalls, triangles: totalTris, gpuMs: this.gpuEma },
            shadow: { count: 0, calls: 0, triangles: 0, gpuMs: 0 },
            other: emptyPassStats(),
          };
        }
      }
    } finally {
      this.measuring = false;
    }
  }

  private beginGpuQuery() {
    if (!this.gl2 || !this.timerExt || this.activeQuery) return;
    // Cap queued queries to avoid leaks if driver delays availability
    if (this.pendingQueries.length >= 8) return;
    const q = this.gl2.createQuery();
    if (!q) return;
    this.activeQuery = q;
    this.gl2.beginQuery(this.timerExt.TIME_ELAPSED_EXT, q);
  }

  private endGpuQuery(now: number) {
    if (!this.gl2 || !this.timerExt || !this.activeQuery) return;
    this.gl2.endQuery(this.timerExt.TIME_ELAPSED_EXT);
    this.pendingQueries.push({ query: this.activeQuery, createdAt: now });
    this.activeQuery = null;
  }

  private pollGpuQueries(now: number) {
    if (!this.gl2 || !this.timerExt || this.pendingQueries.length === 0) return;
    const gl = this.gl2;
    const disjoint = gl.getParameter(this.timerExt.GPU_DISJOINT_EXT);
    while (this.pendingQueries.length > 0) {
      const head = this.pendingQueries[0];
      const available = gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE);
      if (!available) {
        // Drop stale queries older than 2s
        if (now - head.createdAt > 2000) {
          gl.deleteQuery(head.query);
          this.pendingQueries.shift();
          continue;
        }
        break;
      }
      const ns = gl.getQueryParameter(head.query, gl.QUERY_RESULT) as number;
      gl.deleteQuery(head.query);
      this.pendingQueries.shift();
      if (!disjoint && Number.isFinite(ns) && ns >= 0) {
        const ms = ns / 1e6;
        this.gpuEma = this.gpuEma === null ? ms : this.gpuEma * 0.8 + ms * 0.2;
        recordPeak(this.gpuSamples, now, ms);
      }
    }
  }

  sample(): PerfSnapshot {
    const now = performance.now();
    this.pollGpuQueries(now);

    const idle = this.lastFrameAt === 0 || now - this.lastFrameAt > IDLE_THRESHOLD_MS;
    const fps = idle || this.frameIntervalEma <= 0 ? 0 : 1000 / this.frameIntervalEma;

    // Trim peak windows so max decays smoothly after spikes
    const cutoff = now - PEAK_WINDOW_MS;
    while (this.cpuSamples.length > 1 && this.cpuSamples[0].t < cutoff) this.cpuSamples.shift();
    while (this.gpuSamples.length > 1 && this.gpuSamples[0].t < cutoff) this.gpuSamples.shift();
    let cpuMaxMs = this.cpuEma;
    for (let i = 0; i < this.cpuSamples.length; i++) if (this.cpuSamples[i].v > cpuMaxMs) cpuMaxMs = this.cpuSamples[i].v;
    let gpuMaxMs: number | null = this.gpuEma;
    if (gpuMaxMs !== null) {
      for (let i = 0; i < this.gpuSamples.length; i++) if (this.gpuSamples[i].v > gpuMaxMs) gpuMaxMs = this.gpuSamples[i].v;
    }

    // JS Heap
    const mem = (performance as Performance & { memory?: PerformanceMemory }).memory;
    let heapUsedMB: number | null = null;
    let heapTotalMB: number | null = null;
    if (mem && Number.isFinite(mem.usedJSHeapSize)) {
      heapUsedMB = mem.usedJSHeapSize / (1024 * 1024);
      heapTotalMB = mem.totalJSHeapSize / (1024 * 1024);
      if (this.lastHeapUsed !== null && now > this.lastHeapAt) {
        const dtSec = (now - this.lastHeapAt) / 1000;
        if (dtSec >= 0.2) {
          const rate = (heapUsedMB - this.lastHeapUsed) / dtSec;
          this.heapDeltaEma = this.heapDeltaEma === null ? rate : this.heapDeltaEma * 0.65 + rate * 0.35;
          this.lastHeapUsed = heapUsedMB;
          this.lastHeapAt = now;
        }
      } else {
        this.lastHeapUsed = heapUsedMB;
        this.lastHeapAt = now;
      }
    }

    const dom = this.renderer.domElement;
    // Scene breakdown & GPU memory estimate (throttled to ~2 Hz)
    if (now - this.lastSceneScanAt >= SCENE_SCAN_INTERVAL_MS) {
      this.lastSceneScanAt = now;
      this.cachedScene = measureVisibleScene(this.scene);
      this.cachedGpuMemMB = estimateWebGLMemoryMB(this.scene, shadowTelemetry.size, dom.width, dom.height)
        + (extraTargetBytes.get(this.scene) ?? 0) / 1048576;
    }

    const memTrend = this.memTrend.record(now, heapUsedMB, this.cachedGpuMemMB);
    const models = getModelStats();

    return {
      fps,
      idle,
      frameMs: this.frameIntervalEma,
      cpuMs: this.cpuEma,
      cpuMaxMs,
      gpuMs: this.gpuEma,
      gpuMaxMs,
      pixelRatio: this.renderer.getPixelRatio(),
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      bufferW: dom.width,
      bufferH: dom.height,
      heapUsedMB,
      heapTotalMB,
      heapDeltaMBs: this.heapDeltaEma,
      gpuMemMB: this.cachedGpuMemMB,
      memTrend,
      drawCalls: this.lastRenderInfo.calls,
      triangles: this.lastRenderInfo.triangles,
      points: this.lastRenderInfo.points,
      lines: this.lastRenderInfo.lines,
      passes: {
        main: { ...this.lastPasses.main },
        shadow: { ...this.lastPasses.shadow },
        other: { ...this.lastPasses.other },
      },
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      programs: this.renderer.info.programs?.length ?? 0,
      visibleMeshes: this.cachedScene.visibleMeshes,
      visibleInstances: this.cachedScene.visibleInstances,
      shadowSize: shadowTelemetry.size,
      shadowUpdatedLastFrame: shadowTelemetry.updatedLastFrame,
      shadowUpdates: shadowTelemetry.updates,
      modelsLoaded: models.loaded,
      modelsCached: models.cached,
      modelsLoading: models.loading,
      bvhCount: models.bvh,
      trisByType: this.cachedScene.trisByType,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    collectors.delete(this.renderer);
    this.renderer.render = this.origRender;
    if (this.gl2) {
      if (this.activeQuery && this.timerExt) {
        this.gl2.endQuery(this.timerExt.TIME_ELAPSED_EXT);
        this.gl2.deleteQuery(this.activeQuery);
        this.activeQuery = null;
      }
      for (const p of this.pendingQueries) this.gl2.deleteQuery(p.query);
    }
    this.pendingQueries = [];
  }
}
