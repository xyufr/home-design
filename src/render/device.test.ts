import { beforeEach, describe, expect, it } from 'vitest';
import { gpuLostRecently, noteGpuLost, stepDown, type DeviceProfile } from './device';

const high: DeviceProfile = {
  tier: 'high', webgpu: true, gpu: 'x', memoryGB: 16, cores: 10, mobile: false, maxTexture: 8192, maxBufferMB: 4096,
  limits: { pathTracing: true, ambientOcclusion: true, textureSize: 4096, maxExportWidth: 7680, tileWidth: 3840, previewScale: 1, shadowMapSize: 4096, skyWidth: 2048 },
};

describe('stepping down after a GPU timeout', () => {
  it('goes one tier lighter, then drops path tracing at the lowest', () => {
    const mid = stepDown(high);
    expect(mid).toMatchObject({ tier: 'medium', reduced: true, webgpu: true });
    expect(mid.limits).toMatchObject({ textureSize: 2048, shadowMapSize: 2048, pathTracing: true });
    const low = stepDown(mid);
    expect(low.tier).toBe('low');
    expect(low.limits).toMatchObject({ textureSize: 1024, pathTracing: false });
  });

  describe('memory', () => {
    const store = new Map<string, string>();
    beforeEach(() => {
      store.clear();
      (globalThis as unknown as { localStorage: Partial<Storage> }).localStorage = {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => void store.set(k, String(v)),
      };
    });
    it('remembers a timeout for a few days', () => {
      expect(gpuLostRecently()).toBe(false);
      noteGpuLost();
      expect(gpuLostRecently()).toBe(true);
      store.set('render-gpu-lost', String(Date.now() - 8 * 864e5));
      expect(gpuLostRecently()).toBe(false);
    });
  });
});
