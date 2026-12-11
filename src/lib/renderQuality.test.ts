import { describe, expect, it } from 'vitest';
import {
  AdaptiveQualityGovernor,
  chooseAutoQualityTier,
  QUALITY_CONFIGS,
  resolveRenderQuality,
  stepDownQuality,
} from './renderQuality';

describe('renderQuality', () => {
  it('selects high on desktop GPUs, medium on high-core mobile, low on constrained or software GPUs', () => {
    expect(chooseAutoQualityTier({ mobile: false, cores: 8, memoryGB: 8, gpuRenderer: 'Apple M2 Pro' })).toBe('high');
    expect(chooseAutoQualityTier({ mobile: true, cores: 6, memoryGB: 4 })).toBe('medium');
    expect(chooseAutoQualityTier({ mobile: true, cores: 4, memoryGB: 3 })).toBe('low');
    expect(chooseAutoQualityTier({ mobile: false, cores: 8, memoryGB: 8, gpuRenderer: 'Google SwiftShader' })).toBe('low');
    expect(chooseAutoQualityTier({ mobile: false, cores: 4, memoryGB: 2 })).toBe('low');
  });

  it('respects explicit user overrides and applies runtime step-down only in auto mode', () => {
    const desktop = { mobile: false, cores: 10, memoryGB: 16 };
    expect(resolveRenderQuality('low', desktop).tier).toBe('low');
    expect(resolveRenderQuality('high', { mobile: true, cores: 2, memoryGB: 2 }).tier).toBe('high');
    expect(resolveRenderQuality('auto', desktop, 'medium')).toEqual(QUALITY_CONFIGS.medium);
    expect(resolveRenderQuality('high', desktop, 'low')).toEqual(QUALITY_CONFIGS.high);
    expect(stepDownQuality('high')).toBe('medium');
    expect(stepDownQuality('medium')).toBe('low');
    expect(stepDownQuality('low')).toBe('low');
  });

  it('triggers adaptive step-down when sustained FPS stays below threshold', () => {
    const gov = new AdaptiveQualityGovernor(26, 1000);
    // Simulate 15 FPS (~66 ms/frame) for > 1.2s
    let triggered = false;
    for (let t = 0; t <= 1600; t += 66) {
      if (gov.record(t)) {
        triggered = true;
        break;
      }
    }
    expect(triggered).toBe(true);

    // Simulate steady 60 FPS (~16.6 ms/frame) -> never steps down
    const fastGov = new AdaptiveQualityGovernor(26, 1000);
    let fastTriggered = false;
    for (let t = 0; t <= 2000; t += 16.6) {
      if (fastGov.record(t)) fastTriggered = true;
    }
    expect(fastTriggered).toBe(false);
  });
});
