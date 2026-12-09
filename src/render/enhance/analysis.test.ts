import { describe, expect, it } from 'vitest';
import { analysisPrompt, mockAnalysis, readAnalysis, sceneInventory } from './analysis';
import { parseVisionJson, buildVisionBody } from '../../services/aiRender/protocol';
import type { FurnitureItem, Scene } from '../../types/scene';

const item = (id: string, name: string, type: string): FurnitureItem => ({ id, catalogId: '1', name, type, dims: { width: 2, depth: 0.9, height: 0.8 }, position: { x: 1, y: 2 }, rotation: Math.PI / 2, elevation: 0, source: 'custom' } as FurnitureItem);
const furniture = [item('sofa1', 'KIVIK', 'Sofa, 3-seat'), item('tv1', 'BESTÅ', 'TV bench'), item('cab1', 'METOD', 'Kitchen base cabinet')];
let n = 0;
const id = () => `o${++n}`;

describe('AI Enhance analysis', () => {
  it('lists the scene for the model, sizes in cm', () => {
    const inv = sceneInventory({ walls: [], openings: [], furniture, settings: { wallHeight: 2.6 }, rooms: [{ id: 'r', anchor: { x: 0, y: 0 }, name: 'Living room' }] } as unknown as Scene);
    expect(inv.furniture[0]).toMatchObject({ id: 'sofa1', size_cm: [200, 90, 80], rotation_deg: 90 });
    expect(inv.rooms).toEqual(['Living room']);
    expect(analysisPrompt(inv)).toContain('"sofa1"');
  });

  it('reads an answer: boxes, matches, clamps, duplicates, lighting', () => {
    const a = readAnalysis(
      {
        summary: 'Scandinavian',
        objects: [
          { category: 'sofa', name: 'Blue sofa', box_2d: [400, 100, 700, 500], sample_quad: [[450, 200], [450, 400], [550, 400], [550, 200]], sample_size_m: [0.5, 0.3], material: 'fabric', pattern: 'weave', color_hex: '5A6B7C', roughness: 1.4, metalness: 0.2, opacity: 1, match_id: 'sofa1', match_confidence: 0.9, confidence: 0.8 },
          { category: 'sofa', name: 'Other sofa', box_2d: [400, 600, 700, 900], material: 'fabric', pattern: 'weave', color_hex: '#aabbcc', roughness: 0.8, metalness: 0, opacity: 1, match_id: 'sofa1', match_confidence: 0.4, confidence: 0.6 },
          { category: 'floor', name: 'Oak floor', box_2d: [700, 0, 1000, 1000], material: 'wood', pattern: 'planks', color_hex: '#a07850', roughness: 0.5, metalness: 0, opacity: 1, match_id: 'floor', match_confidence: 0.95, confidence: 0.9 },
          { category: 'countertop', name: 'Black stone top', box_2d: [300, 600, 330, 900], material: 'stone', pattern: 'stone_veining', color_hex: '#111111', roughness: 0.3, metalness: 0, opacity: 1, match_id: 'cab1', match_confidence: 0.7, confidence: 0.7 },
          { category: 'lamp', name: 'Ghost', box_2d: [1, 1, 1, 1], material: 'metal', pattern: 'plain', color_hex: '#fff', roughness: 0.3, metalness: 1, opacity: 1, match_id: 'nope', match_confidence: 0.9, confidence: 0.9 },
          { category: 'tv_unit', name: 'TV unit', box_2d: [500, 0, 650, 300], material: 'wood', pattern: 'wood_grain', color_hex: '#123456', roughness: 0.5, metalness: 0, opacity: 1, match_id: 'unknown-id', match_confidence: 0.9, confidence: 0.9 },
        ],
        lighting: { light_sources: [{ kind: 'window', x: 150, y: 300, kelvin: 6500 }], color_temperature_k: 5200, brightness: 0.7, direct_sun: false, softness: 0.8 },
      },
      'p1',
      furniture,
      'gemini-3.8-flash',
      id,
    );
    expect(a.objects).toHaveLength(5); // the zero-size box is dropped
    const [sofa, other, floor, top, tv] = a.objects;
    expect(sofa.box).toEqual([0.1, 0.4, 0.5, 0.7]);
    expect(sofa.sample?.[0]).toEqual([0.2, 0.45]);
    expect(sofa.material).toMatchObject({ color: '#5a6b7c', roughness: 1, metalness: 0 });
    expect(sofa.match.target).toEqual({ kind: 'furniture', id: 'sofa1', slots: 'main' });
    // the less sure claim on the same sofa is dropped to "not matched"
    expect(other.match.target).toBeNull();
    expect(floor.match.target).toEqual({ kind: 'floor' });
    expect(top.match.target).toEqual({ kind: 'furniture', id: 'cab1', slots: 'top' });
    expect(tv.match.target).toBeNull();
    expect(a.lighting).toMatchObject({ kelvin: 5200, directSun: false, sources: [{ kind: 'window', x: 0.15, y: 0.3 }] });
  });

  it('refuses an answer that is not an analysis', () => {
    expect(() => readAnalysis({ foo: 1 }, 'p', [], 'm', id)).toThrow();
  });

  it('mock analysis binds floor, walls and the scene furniture it recognises', () => {
    const a = mockAnalysis('p', furniture, id);
    expect(a.mock).toBe(true);
    expect(a.objects.map((o) => o.match.target?.kind)).toEqual(['floor', 'walls', 'furniture', 'furniture', 'furniture']);
  });

  it('vision body asks for JSON with the schema, and the answer is read from either API style', () => {
    const body = buildVisionBody('interactions', { prompt: 'p', images: [{ caption: 'Image 1', mimeType: 'image/jpeg', data: 'X' }], schema: { type: 'object' } });
    expect(body).toMatchObject({ response_format: { type: 'text', mime_type: 'application/json', schema: { type: 'object' } } });
    expect(body).not.toHaveProperty('model');
    expect(buildVisionBody('generateContent', { prompt: 'p', images: [], schema: {} })).toMatchObject({ generationConfig: { responseMimeType: 'application/json' } });
    expect(parseVisionJson({ output_text: '{"a":1}' })).toEqual({ a: 1 });
    expect(parseVisionJson({ steps: [{ content: [{ type: 'text', text: '```json\n{"b":2}\n```' }] }] })).toEqual({ b: 2 });
    expect(parseVisionJson({ candidates: [{ content: { parts: [{ text: '{"c":3}' }] } }] })).toEqual({ c: 3 });
    expect(() => parseVisionJson({ steps: [] })).toThrow();
  });

  it('retries a busy Gemini answer (503) but not other errors', async () => {
    const { retryBusy, AiRenderError } = await import('../../services/aiRender/client');
    const signal = new AbortController().signal;
    let calls = 0;
    const tries: number[] = [];
    const ok = await retryBusy(async () => {
      if (++calls < 3) throw new AiRenderError('gemini-3.8-flash is currently experiencing high demand', 503, 'UNAVAILABLE');
      return 'done';
    }, signal, (n) => tries.push(n), [1, 1, 1]);
    expect(ok).toBe('done');
    expect(tries).toEqual([1, 2]);
    calls = 0;
    await expect(retryBusy(async () => {
      calls++;
      throw new AiRenderError('quota exceeded', 429, 'RESOURCE_EXHAUSTED');
    }, signal, undefined, [1, 1])).rejects.toThrow('quota');
    expect(calls).toBe(1);
    calls = 0;
    await expect(retryBusy(async () => {
      calls++;
      throw new AiRenderError('high demand', 503);
    }, signal, undefined, [1, 1])).rejects.toThrow('high demand');
    expect(calls).toBe(3);
  });
});
