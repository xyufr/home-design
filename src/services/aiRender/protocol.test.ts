import { describe, expect, it } from 'vitest';
import { buildRequestBody, errorMessage, nearestAspect, parseResponse, type GenerateRequest } from './protocol';

const req: GenerateRequest = {
  prompt: 'PROMPT',
  images: [
    { caption: 'Image 1', mimeType: 'image/jpeg', data: 'AAA' },
    { caption: 'Image 2', mimeType: 'image/jpeg', data: 'BBB' },
  ],
  aspectRatio: '16:9',
  imageSize: '2K',
};

describe('AI Render protocol', () => {
  it('builds an Interactions body without a model, captions before each image, prompt last', () => {
    const b = buildRequestBody('interactions', req) as { input: Record<string, string>[]; response_format: Record<string, string> };
    expect(b).not.toHaveProperty('model');
    expect(b.input.map((x) => x.type)).toEqual(['text', 'image', 'text', 'image', 'text']);
    expect(b.input[1]).toEqual({ type: 'image', mime_type: 'image/jpeg', data: 'AAA' });
    expect(b.input[4].text).toBe('PROMPT');
    expect(b.response_format).toEqual({ type: 'image', aspect_ratio: '16:9', image_size: '2K' });
    // the Worker writes the model in front: the body must start with a key
    expect(JSON.stringify(b).startsWith('{"')).toBe(true);
  });

  it('builds a generateContent body with inlineData parts and imageConfig', () => {
    const b = buildRequestBody('generateContent', req) as { contents: { parts: Record<string, unknown>[] }[]; generationConfig: { imageConfig: unknown } };
    expect(b.contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'AAA' } });
    expect(b.contents[0].parts.at(-1)).toEqual({ text: 'PROMPT' });
    expect(b.generationConfig.imageConfig).toEqual({ aspectRatio: '16:9', imageSize: '2K' });
  });

  it('reads the image from an Interactions answer, skipping thought images', () => {
    const r = parseResponse({
      steps: [
        { type: 'thought', content: [{ type: 'image', data: 'THINK', thought: true }] },
        { type: 'model_output', content: [{ type: 'text', text: 'here it is' }, { type: 'image', mime_type: 'image/jpeg', data: 'OUT' }] },
      ],
    });
    expect(r.image).toEqual({ mimeType: 'image/jpeg', data: 'OUT' });
    expect(r.text).toBe('here it is');
    expect(r.blocked).toBeNull();
  });

  it('reads the image from a generateContent answer (camel or snake case)', () => {
    expect(parseResponse({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'P' } }] }, finishReason: 'STOP' }] }).image).toEqual({ mimeType: 'image/png', data: 'P' });
    expect(parseResponse({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/webp', data: 'W' } }] } }] }).image).toEqual({ mimeType: 'image/webp', data: 'W' });
  });

  it('reports a blocked answer with no image', () => {
    const r = parseResponse({ candidates: [{ finishReason: 'IMAGE_SAFETY' }], promptFeedback: { blockReason: 'BLOCK_REASON_UNSPECIFIED' } });
    expect(r.image).toBeNull();
    expect(r.blocked).toBe('IMAGE_SAFETY');
  });

  it('reads API error messages', () => {
    expect(errorMessage({ error: { code: 400, message: 'bad', status: 'INVALID_ARGUMENT' } })).toBe('bad');
    expect(errorMessage({ error: 'plain' })).toBe('plain');
    expect(errorMessage('x')).toBeNull();
  });

  it('picks the nearest supported aspect ratio', () => {
    expect(nearestAspect(2048, 1152)).toBe('16:9');
    expect(nearestAspect(1000, 1000)).toBe('1:1');
    expect(nearestAspect(1200, 900)).toBe('4:3');
  });
});
