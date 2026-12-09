import { describe, expect, it } from 'vitest';
import { buildPrompt, DEFAULT_PROMPT_OPTIONS, imageCaption } from './prompt';

describe('AI Render prompt', () => {
  it('default prompt keeps the reconstruction rules, geometry locks and reference priority', () => {
    const p = buildPrompt({ ...DEFAULT_PROMPT_OPTIONS, references: 2 });
    expect(p).toContain('Transform Image 1, the architectural 3D scene, into an ultra-photorealistic interior photograph using Image 2 and the additional reference photographs');
    expect(p).toContain('NOT an interior redesign');
    expect(p).toContain('REFERENCE PRIORITY:');
    expect(p).toContain('* Do not add, remove, resize or relocate furniture.');
    expect(p).toContain('* Do not copy the camera angle from the reference photographs.');
    expect(p).toContain('* Reproduce the lighting atmosphere of the reference photographs.');
    expect(p).toContain('STRICTLY AVOID:');
    expect(p).toMatch(/maintaining the aspect ratio and camera composition of Image 1\.$/);
  });

  it('drops the reference parts when no photo is given', () => {
    const p = buildPrompt({ ...DEFAULT_PROMPT_OPTIONS, references: 0 });
    expect(p).not.toContain('Image 2');
    expect(p).not.toContain('REFERENCE PRIORITY');
    expect(p).toContain('No reference photograph is given');
  });

  it('follows lighting, material and geometry options', () => {
    const p = buildPrompt({ ...DEFAULT_PROMPT_OPTIONS, lighting: 'golden', material: 'preserve', geometry: { layout: true, furniture: false, camera: false } });
    expect(p).toContain('Golden hour');
    expect(p).not.toContain('Reproduce the lighting atmosphere of the reference photographs.');
    expect(p).toContain('MATERIALS (PRESERVE ORIGINAL)');
    expect(p).not.toContain('relocate furniture');
    expect(p).not.toContain('Preserve the original camera perspective');
    expect(p).toContain('Preserve walls, doors, windows and openings.');
  });

  it('describes the dollhouse cutaway and appends custom instructions', () => {
    const p = buildPrompt({ ...DEFAULT_PROMPT_OPTIONS, camera: 'dollhouse', custom: '  oak floor  ' });
    expect(p).toContain('dollhouse cutaway');
    expect(p).toContain('do not add a ceiling');
    expect(p).toContain('ADDITIONAL INSTRUCTIONS');
    expect(p).toContain('oak floor');
  });

  it('captions images by role', () => {
    expect(imageCaption(0, 3)).toMatch(/^Image 1 .*geometry/);
    expect(imageCaption(1, 3)).toMatch(/^Image 2 .*materials/);
    expect(imageCaption(2, 3)).toMatch(/^Image 3 of 3/);
  });
});
