/**
 * Adaptive real-time rendering quality profile for desktop and mobile devices.
 *
 * Resolves concrete WebGL viewport parameters (DPR cap, shadow map resolution,
 * soft shadow blur radius, floor PBR texture resolution, curtain mesh density,
 * and indoor bounce lights) from hardware heuristics + optional user override,
 * and supports safe runtime step-down if sustained FPS drops below threshold.
 */

export type RenderQualityPref = 'auto' | 'high' | 'medium' | 'low';
export type ResolvedQualityTier = 'high' | 'medium' | 'low';

export interface RenderQualityConfig {
  tier: ResolvedQualityTier;
  /** Device pixel ratio range passed to R3F Canvas */
  dpr: [number, number];
  /** Directional sun shadow map size (px per side) */
  shadowMapSize: number;
  /** PCF soft shadow filter radius */
  shadowRadius: number;
  /** Real-world oak/stone floor PBR texture size (1024 or 2048) */
  floorPbrSize: 1024 | 2048;
  /** Horizontal wave subdivisions per curtain panel */
  curtainSegments: number;
  /** Enable per-room indirect GI fill lights */
  interiorBounceLights: boolean;
  /** Enable real equirectangular HDRI environment loading */
  hdriEnvironment: boolean;
  /** Enable floor/wall contact shadows & AO strips */
  contactShadows: boolean;
  /** Texture anisotropy cap */
  anisotropy: number;
}

export const QUALITY_CONFIGS: Record<ResolvedQualityTier, RenderQualityConfig> = {
  high: {
    tier: 'high',
    dpr: [1, 2],
    shadowMapSize: 2048,
    shadowRadius: 3.5,
    floorPbrSize: 2048,
    curtainSegments: 24,
    interiorBounceLights: true,
    hdriEnvironment: true,
    contactShadows: true,
    anisotropy: 16,
  },
  medium: {
    tier: 'medium',
    dpr: [1, 1.5],
    shadowMapSize: 1536,
    shadowRadius: 2.5,
    floorPbrSize: 1024,
    curtainSegments: 18,
    interiorBounceLights: true,
    hdriEnvironment: true,
    contactShadows: true,
    anisotropy: 8,
  },
  low: {
    tier: 'low',
    dpr: [1, 1.25],
    shadowMapSize: 1024,
    shadowRadius: 1.5,
    floorPbrSize: 1024,
    curtainSegments: 12,
    interiorBounceLights: false,
    hdriEnvironment: true,
    contactShadows: true,
    anisotropy: 4,
  },
};

export interface DeviceHints {
  mobile: boolean;
  cores: number;
  memoryGB: number | null;
  gpuRenderer?: string;
}

/** Synchronous fast hardware detection (zero GPU stall on startup). */
export function detectDeviceHints(gpuRenderer?: string): DeviceHints {
  if (typeof navigator === 'undefined') {
    return { mobile: false, cores: 8, memoryGB: 8, gpuRenderer };
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const ua = navigator.userAgent || '';
  const mobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
  const cores = navigator.hardwareConcurrency || 4;
  const memoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  return { mobile, cores, memoryGB, gpuRenderer };
}

/** Maps hardware hints to a safe initial rendering tier. */
export function chooseAutoQualityTier(hints: DeviceHints): ResolvedQualityTier {
  const gpu = (hints.gpuRenderer ?? '').toLowerCase();
  const isSoftwareGpu = /swiftshader|llvmpipe|software|microsoft basic render/.test(gpu);
  if (isSoftwareGpu) return 'low';
  if (hints.memoryGB !== null && hints.memoryGB <= 2) return 'low';
  if (hints.mobile) {
    // Modern iPads / high-end phones can run medium comfortably; low-core mobile starts low
    return hints.cores >= 6 && (hints.memoryGB === null || hints.memoryGB >= 4) ? 'medium' : 'low';
  }
  if (hints.cores < 4 || (hints.memoryGB !== null && hints.memoryGB < 4)) return 'medium';
  return 'high';
}

export function stepDownQuality(tier: ResolvedQualityTier): ResolvedQualityTier {
  if (tier === 'high') return 'medium';
  return 'low';
}

export function resolveRenderQuality(
  pref: RenderQualityPref,
  hints: DeviceHints = detectDeviceHints(),
  runtimeStepDown: ResolvedQualityTier | null = null,
): RenderQualityConfig {
  let tier: ResolvedQualityTier = pref === 'auto' ? chooseAutoQualityTier(hints) : pref;
  if (pref === 'auto' && runtimeStepDown) {
    const order: Record<ResolvedQualityTier, number> = { low: 0, medium: 1, high: 2 };
    if (order[runtimeStepDown] < order[tier]) tier = runtimeStepDown;
  }
  return QUALITY_CONFIGS[tier];
}

/**
 * Lightweight frame-time watchdog used during continuous animation (Tour / Walk).
 * If rolling FPS stays below `minFps` for `windowMs`, signals a tier step-down.
 */
export class AdaptiveQualityGovernor {
  private emaMs = 16.6;
  private slowSince: number | null = null;
  private lastTick = 0;

  constructor(
    private readonly minFps = 26,
    private readonly windowMs = 3500,
  ) {}

  reset() {
    this.emaMs = 16.6;
    this.slowSince = null;
    this.lastTick = 0;
  }

  /** Record a live frame timestamp (ms). Returns true when a step-down is recommended. */
  record(nowMs: number): boolean {
    if (this.lastTick > 0) {
      const dt = nowMs - this.lastTick;
      // Ignore long pauses (demand rendering rest or background tab)
      if (dt > 2 && dt < 250) {
        this.emaMs = this.emaMs * 0.9 + dt * 0.1;
        const fps = 1000 / this.emaMs;
        if (fps < this.minFps) {
          if (this.slowSince === null) this.slowSince = nowMs;
          else if (nowMs - this.slowSince >= this.windowMs) {
            this.reset();
            return true;
          }
        } else {
          this.slowSince = null;
        }
      }
    }
    this.lastTick = nowMs;
    return false;
  }
}
