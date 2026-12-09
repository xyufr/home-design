import { describe, expect, it } from 'vitest';
import { DATASET_BASE, DATASET_REVISION, isHosted, modelUrl, type LocalIndex } from './catalog';

const index: LocalIndex = { revision: DATASET_REVISION, models: new Set(['00058487']), thumbnails: new Set(['/thumbnails/ab/abc.jpg']) };

describe('isHosted: IKEA files this site serves itself', () => {
  it('is true for a model or photo in /ikea/local.json', () => {
    expect(isHosted(modelUrl('00058487'), index)).toBe(true);
    expect(isHosted(`${DATASET_BASE}/thumbnails/ab/abc.jpg`, index)).toBe(true);
  });

  it('is false for files only on Hugging Face, or with no local copy', () => {
    expect(isHosted(modelUrl('99999999'), index)).toBe(false);
    expect(isHosted(`${DATASET_BASE}/thumbnails/cd/cde.jpg`, index)).toBe(false);
    expect(isHosted(modelUrl('00058487'), null)).toBe(false);
    expect(isHosted(null, index)).toBe(false);
  });
});
