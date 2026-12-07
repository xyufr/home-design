import { t } from '../i18n';
/**
 * What this device can render, and the limits Render Studio applies to it.
 * Detected once from the WebGPU adapter and the browser's hints; the studio
 * can still step down at run time when frames are slow.
 */
export type DeviceTier = 'high' | 'medium' | 'low';

export interface DeviceProfile {
  tier: DeviceTier;
  webgpu: boolean;
  gpu: string;
  /** GB, from navigator.deviceMemory (Chromium only, capped at 8); null when unknown */
  memoryGB: number | null;
  cores: number;
  mobile: boolean;
  maxTexture: number;
  maxBufferMB: number;
  limits: TierLimits;
  /** stepped down after the GPU timed out (this visit or one in the last days) */
  reduced?: boolean;
}

export interface TierLimits {
  /** Photorealistic mode (path tracing) is offered */
  pathTracing: boolean;
  /** Enhanced mode's ambient occlusion pass */
  ambientOcclusion: boolean;
  /** textures larger than this are scaled down in the studio copy (the 3D view keeps the originals) */
  textureSize: number;
  /** largest export, in pixels wide */
  maxExportWidth: number;
  /** exports are rendered in tiles of at most this many pixels wide, then stitched */
  tileWidth: number;
  /** path tracing resolution as a fraction of the preview canvas */
  previewScale: number;
  shadowMapSize: number;
  skyWidth: number;
}

const LIMITS: Record<DeviceTier, TierLimits> = {
  high: { pathTracing: true, ambientOcclusion: true, textureSize: 4096, maxExportWidth: 7680, tileWidth: 3840, previewScale: 1, shadowMapSize: 4096, skyWidth: 2048 },
  medium: { pathTracing: true, ambientOcclusion: true, textureSize: 2048, maxExportWidth: 3840, tileWidth: 1920, previewScale: 0.75, shadowMapSize: 2048, skyWidth: 1024 },
  low: { pathTracing: false, ambientOcclusion: false, textureSize: 1024, maxExportWidth: 2560, tileWidth: 1280, previewScale: 0.5, shadowMapSize: 1024, skyWidth: 1024 },
};

export const TIER_LABEL: Record<DeviceTier, string> = {
  get high() {
    return t('studio.tier.high');
  },
  get medium() {
    return t('studio.tier.medium');
  },
  get low() {
    return t('studio.tier.low');
  },
};

/** one tier lighter: smaller textures, shadow maps and sky; path tracing only while the tier allows it */
export function stepDown(dev: DeviceProfile): DeviceProfile {
  const tier: DeviceTier = dev.tier === 'high' ? 'medium' : 'low';
  const limits = { ...LIMITS[tier], pathTracing: dev.limits.pathTracing && LIMITS[tier].pathTracing };
  limits.maxExportWidth = Math.min(limits.maxExportWidth, dev.limits.maxExportWidth);
  limits.tileWidth = Math.min(limits.tileWidth, dev.limits.tileWidth);
  return { ...dev, tier, limits, reduced: true };
}

const LOST_KEY = 'render-gpu-lost';
const LOST_DAYS = 7;

/** the GPU timed out in Render Studio: later visits start a tier lighter for a few days */
export function noteGpuLost() {
  localStorage.setItem(LOST_KEY, String(Date.now()));
}

export function gpuLostRecently(): boolean {
  const t = Number(localStorage.getItem(LOST_KEY));
  return t > 0 && Date.now() - t < LOST_DAYS * 864e5;
}

export async function detectDevice(): Promise<DeviceProfile> {
  const nav = navigator as Navigator & { deviceMemory?: number; gpu?: { requestAdapter(o?: object): Promise<GPUAdapterLike | null> } };
  // iPadOS reports itself as a Mac, but with touch points
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const memoryGB = nav.deviceMemory ?? null;
  const cores = navigator.hardwareConcurrency || 4;
  let adapter: GPUAdapterLike | null = null;
  try {
    adapter = (await nav.gpu?.requestAdapter({ powerPreference: 'high-performance' })) ?? null;
  } catch {
    adapter = null;
  }
  const webgpu = !!adapter && !adapter.info?.isFallbackAdapter;
  const maxTexture = adapter?.limits.maxTextureDimension2D ?? 4096;
  const maxBufferMB = Math.round((adapter?.limits.maxBufferSize ?? 256 * 2 ** 20) / 2 ** 20);
  const gpu = adapter?.info ? [adapter.info.vendor, adapter.info.architecture, adapter.info.description].filter(Boolean).join(' ') : 'WebGL';

  let tier: DeviceTier = 'high';
  if (!webgpu || (memoryGB != null && memoryGB <= 2)) tier = 'low';
  else if (mobile || (memoryGB != null && memoryGB < 8) || cores < 6 || maxBufferMB < 1024 || maxTexture < 8192) tier = 'medium';

  const limits = { ...LIMITS[tier], pathTracing: webgpu && LIMITS[tier].pathTracing };
  limits.maxExportWidth = Math.min(limits.maxExportWidth, maxTexture >= 8192 ? 7680 : 3840);
  limits.tileWidth = Math.min(limits.tileWidth, maxTexture);
  return { tier, webgpu, gpu, memoryGB, cores, mobile, maxTexture, maxBufferMB, limits };
}

interface GPUAdapterLike {
  limits: { maxTextureDimension2D: number; maxBufferSize: number };
  info?: { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean };
}
