import type { FurnitureItem, Scene } from '../../types/scene';
import { itemName } from '../../lib/appliances';
import type { MaterialClass } from '../materials/types';
import { labelOfTarget } from '../reference/targets';
import { AI_CATEGORIES, AI_PATTERNS, type AiAnalysis, type AiCategory, type AiLighting, type AiObject, type AiPattern, type BindingTarget, type RegionLabel } from '../reference/types';

/**
 * AI Enhance, step 1: the vision model reads a room photo together with the
 * scene's object list and answers in JSON (structured output): what it sees,
 * which scene object each thing is, the material, and a flat patch to take the
 * texture from. Nothing here changes the scene: the answer is checked, then
 * kept with the project for the user to confirm and apply.
 */

const CLASSES: MaterialClass[] = ['fabric', 'leather', 'wood', 'veneer', 'painted', 'plastic', 'metal', 'steel', 'glass', 'stone', 'ceramic'];

/** what the model is told about one scene object */
export interface InventoryItem {
  id: string;
  name: string;
  type: string;
  /** centimetres: width, depth, height */
  size_cm: [number, number, number];
  /** plan position, metres */
  position_m: [number, number];
  rotation_deg: number;
  elevation_m: number;
}

export interface Inventory {
  rooms: string[];
  wall_height_m: number;
  wall_count: number;
  openings: { doors: number; windows: number };
  furniture: InventoryItem[];
}

/** the model never sees more than this many items (a big plan stays well under the input limit) */
export const MAX_ITEMS = 160;

export function sceneInventory(scene: Scene): Inventory {
  const r1 = (v: number) => Math.round(v * 100) / 100;
  return {
    rooms: (scene.rooms ?? []).map((r) => (r as { name?: string }).name ?? '').filter(Boolean),
    wall_height_m: scene.settings.wallHeight,
    wall_count: scene.walls.length,
    openings: { doors: scene.openings.filter((o) => /door/i.test(o.type)).length, windows: scene.openings.filter((o) => /window/i.test(o.type)).length },
    furniture: scene.furniture.slice(0, MAX_ITEMS).map((f) => ({
      id: f.id,
      name: itemName(f),
      type: f.type,
      size_cm: [Math.round(f.dims.width * 100), Math.round(f.dims.depth * 100), Math.round(f.dims.height * 100)],
      position_m: [r1(f.position.x), r1(f.position.y)],
      rotation_deg: Math.round((f.rotation * 180) / Math.PI),
      elevation_m: r1(f.elevation),
    })),
  };
}

/** JSON schema of the answer (Gemini structured output: plain JSON Schema, kept shallow) */
export const ANALYSIS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    objects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: AI_CATEGORIES },
          name: { type: 'string' },
          box_2d: { type: 'array', items: { type: 'integer' }, description: '[ymin, xmin, ymax, xmax], 0-1000' },
          sample_quad: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, description: '4 points [y, x] 0-1000: top-left, top-right, bottom-right, bottom-left of a flat unoccluded patch' },
          sample_size_m: { type: 'array', items: { type: 'number' }, description: '[width, height] of that patch in metres' },
          material: { type: 'string', enum: CLASSES },
          pattern: { type: 'string', enum: AI_PATTERNS },
          color_hex: { type: 'string' },
          roughness: { type: 'number' },
          metalness: { type: 'number' },
          opacity: { type: 'number' },
          texture_description: { type: 'string' },
          match_id: { type: 'string', description: 'scene furniture id, "floor", "walls" or "none"' },
          match_part: { type: 'string', enum: ['main', 'top'] },
          match_confidence: { type: 'number' },
          match_reason: { type: 'string' },
          confidence: { type: 'number' },
        },
        required: ['category', 'name', 'box_2d', 'material', 'pattern', 'color_hex', 'roughness', 'metalness', 'opacity', 'match_id', 'match_confidence', 'confidence'],
      },
    },
    lighting: {
      type: 'object',
      properties: {
        light_sources: {
          type: 'array',
          items: {
            type: 'object',
            properties: { kind: { type: 'string', enum: ['window', 'ceiling', 'lamp', 'sun', 'other'] }, x: { type: 'integer' }, y: { type: 'integer' }, kelvin: { type: 'number' } },
            required: ['kind', 'x', 'y'],
          },
        },
        color_temperature_k: { type: 'number' },
        brightness: { type: 'number' },
        direct_sun: { type: 'boolean' },
        softness: { type: 'number' },
        description: { type: 'string' },
      },
      required: ['color_temperature_k', 'brightness', 'direct_sun', 'softness'],
    },
  },
  required: ['objects', 'lighting'],
};

export function analysisPrompt(inv: Inventory, note = ''): string {
  return [
    'You are a material and lighting analyst for a 3D interior planner. Image 1 is a real photo of a room. The 3D scene of the same room is listed below as JSON (sizes in cm, plan positions in metres).',
    'Find every visible piece of furniture and every large surface: sofas, armchairs, tables, chairs, TV units, cabinets, kitchen cabinets, countertops, glass cabinet doors, shelves, beds, rugs, curtains, lamps, the floor, the walls, the ceiling, doors and windows.',
    'For each one:',
    '- box_2d: its bounding box as [ymin, xmin, ymax, xmax] normalised to 0-1000.',
    '- sample_quad: four points [y, x] (0-1000) around a flat, evenly lit, unoccluded patch of its MAIN surface material (for a sofa: the seat or back fabric; for a cabinet: a door front; for the floor: an open area of floor), in the order top-left, top-right, bottom-right, bottom-left as seen on that surface (for the floor: far-left, far-right, near-right, near-left). Keep the patch away from edges, cushions seams, shadows, reflections and objects in front. Leave it out when no clean patch is visible.',
    '- sample_size_m: the real width and height of that patch in metres (estimate from the furniture sizes in the scene list).',
    '- material: one of the classes; pattern; color_hex: the true surface colour as it would look under neutral white light (not the shaded colour); roughness 0-1 (0 mirror, 1 chalk); metalness 0 or 1 (1 only for bare metal); opacity 0-1 (1 opaque, clear glass about 0.1, frosted glass about 0.4).',
    '- texture_description: a short description of the visible texture (grain, weave, veining, print).',
    '- match_id: the id of the scene object it is (from the list), "floor", "walls", or "none" when nothing in the scene fits. Match by type, size, relative position and count; never give two photo objects the same id unless they are different parts (match_part "top" for a countertop or table top on a cabinet). match_confidence 0-1 and a short match_reason.',
    '- confidence: how sure you are about the material, 0-1.',
    'lighting: the visible light sources with their position [x, y] (0-1000) and colour temperature, the overall colour temperature in kelvin, brightness 0-1, whether direct sunlight falls into the room, and softness 0 (hard shadows) to 1 (no visible shadows).',
    'summary: one sentence about the room style and materials.',
    'Report only what is visible. Do not invent objects.',
    note ? `User note: ${note}` : '',
    'Scene:',
    JSON.stringify(inv),
  ]
    .filter(Boolean)
    .join('\n');
}

const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');

/** 0-1000 [ymin, xmin, ymax, xmax] → normalised [x0, y0, x1, y1], or null */
function box(v: unknown): AiObject['box'] | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const [y0, x0, y1, x1] = (v as number[]).map((x) => Math.min(1, Math.max(0, x / 1000)));
  if (x1 - x0 < 0.005 || y1 - y0 < 0.005) return null;
  return [x0, y0, x1, y1];
}

function quad(v: unknown): [number, number][] | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const pts: [number, number][] = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length < 2 || typeof p[0] !== 'number' || typeof p[1] !== 'number') return null;
    pts.push([Math.min(1, Math.max(0, p[1] / 1000)), Math.min(1, Math.max(0, p[0] / 1000))]);
  }
  // a usable patch has some area (shoelace)
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % 4];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a / 2) > 0.0004 ? pts : null;
}

/** default real-world size of a sample patch when the model gives none */
export function defaultTile(c: AiCategory): [number, number] {
  if (c === 'floor') return [1.2, 1.2];
  if (c === 'wall' || c === 'ceiling') return [1, 1];
  if (c === 'rug' || c === 'curtain') return [0.6, 0.6];
  return [0.4, 0.4];
}

const HEX = /^#?[0-9a-f]{6}$/i;

/**
 * The model's answer, checked: unknown ids become "not matched", a scene object
 * claimed twice for the same part keeps only the surer match, values are
 * clamped. Throws when the answer is not an analysis at all.
 */
export function readAnalysis(json: unknown, photoId: string, furniture: FurnitureItem[], model: string, newId: () => string): AiAnalysis {
  if (!json || typeof json !== 'object' || !Array.isArray((json as { objects?: unknown }).objects)) throw new Error('the answer has no objects list');
  const j = json as { objects: unknown[]; lighting?: Record<string, unknown>; summary?: unknown };
  const ids = new Set(furniture.map((f) => f.id));
  const objects: AiObject[] = [];
  for (const raw of j.objects.slice(0, 80)) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const b = box(o.box_2d);
    if (!b) continue;
    const category = (AI_CATEGORIES as string[]).includes(o.category as string) ? (o.category as AiCategory) : 'other';
    const cls = (CLASSES as string[]).includes(o.material as string) ? (o.material as MaterialClass) : 'painted';
    const pattern = (AI_PATTERNS as string[]).includes(o.pattern as string) ? (o.pattern as AiPattern) : 'other';
    const mid = str(o.match_id, 80);
    let target: BindingTarget | null = null;
    if (mid === 'floor' || category === 'floor') target = mid === 'floor' || mid === '' || mid === 'none' ? { kind: 'floor' } : null;
    else if (mid === 'walls' || mid === 'wall') target = { kind: 'walls' };
    else if (ids.has(mid)) target = { kind: 'furniture', id: mid, slots: o.match_part === 'top' || category === 'countertop' ? 'top' : 'main' };
    if (category === 'wall' && !target && (mid === '' || mid === 'none')) target = { kind: 'walls' };
    const size = Array.isArray(o.sample_size_m) && o.sample_size_m.length >= 2 ? [num(o.sample_size_m[0], 0.05, 6, 0), num(o.sample_size_m[1], 0.05, 6, 0)] : [0, 0];
    const tile = size[0] > 0 && size[1] > 0 ? (size as [number, number]) : defaultTile(category);
    const color = str(o.color_hex, 9);
    objects.push({
      id: newId(),
      photoId,
      category,
      name: str(o.name, 80) || category,
      box: b,
      sample: quad(o.sample_quad),
      sampleSize: tile,
      material: {
        cls,
        pattern,
        color: HEX.test(color) ? (color.startsWith('#') ? color : `#${color}`).toLowerCase() : '#808080',
        roughness: num(o.roughness, 0.02, 1, 0.6),
        metalness: num(o.metalness, 0, 1, 0) >= 0.5 ? 1 : 0,
        opacity: num(o.opacity, 0.02, 1, 1),
        description: str(o.texture_description, 240),
      },
      match: { target, confidence: target ? num(o.match_confidence, 0, 1, 0.5) : 0, reason: str(o.match_reason, 240) },
      confidence: num(o.confidence, 0, 1, 0.5),
    });
  }
  // one photo object per scene part: the surer match keeps it
  const best = new Map<string, AiObject>();
  for (const o of objects) {
    const t = o.match.target;
    if (!t || t.kind !== 'furniture') continue;
    const key = `${t.id}|${t.slots}|${o.material.cls === 'glass' ? 'glass' : ''}`;
    const prev = best.get(key);
    if (!prev || o.match.confidence > prev.match.confidence) {
      if (prev) prev.match = { target: null, confidence: 0, reason: prev.match.reason };
      best.set(key, o);
    } else o.match = { target: null, confidence: 0, reason: o.match.reason };
  }
  const l = j.lighting;
  let lighting: AiLighting | null = null;
  if (l && typeof l === 'object') {
    const sources = Array.isArray(l.light_sources) ? l.light_sources : [];
    lighting = {
      sources: sources
        .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
        .slice(0, 12)
        .map((s) => ({
          kind: (['window', 'ceiling', 'lamp', 'sun', 'other'] as const).find((k) => k === s.kind) ?? 'other',
          x: num(s.x, 0, 1000, 500) / 1000,
          y: num(s.y, 0, 1000, 500) / 1000,
          kelvin: num(s.kelvin, 1500, 12000, 0),
        })),
      kelvin: num(l.color_temperature_k, 1800, 12000, 5000),
      brightness: num(l.brightness, 0, 1, 0.5),
      directSun: l.direct_sun === true,
      softness: num(l.softness, 0, 1, 0.6),
      description: str(l.description, 300),
    };
  }
  return { photoId, model, at: Date.now(), objects, lighting, summary: str(j.summary, 300) };
}

/** the Photo Reference region type an AI category binds as */
export function regionOf(o: AiObject, furniture: FurnitureItem[]): RegionLabel {
  switch (o.category) {
    case 'sofa':
    case 'armchair':
      return 'sofa';
    case 'coffee_table':
    case 'dining_table':
    case 'side_table':
    case 'desk':
      return 'table';
    case 'chair':
    case 'stool':
      return 'chair';
    case 'tv_unit':
    case 'cabinet':
    case 'kitchen_cabinet':
    case 'wardrobe':
      return 'cabinet';
    case 'countertop':
      return 'countertop';
    case 'glass_door':
      return 'glass';
    case 'bed':
      return 'bed';
    case 'rug':
      return 'rug';
    case 'floor':
      return 'floor';
    case 'wall':
      return 'wall';
    default:
      return o.match.target ? labelOfTarget(o.match.target, furniture) : 'furniture';
  }
}

/**
 * Mock mode (AI_RENDER_MOCK=1, no API call): a plausible answer laid out from
 * the scene list, so the whole flow (textures, matching, apply) can be tried
 * for free. Patches are placed where a typical room photo has them.
 */
export function mockAnalysis(photoId: string, furniture: FurnitureItem[], newId: () => string): AiAnalysis {
  const objects: AiObject[] = [];
  const add = (category: AiCategory, name: string, b: AiObject['box'], target: BindingTarget | null, cls: MaterialClass, pattern: AiPattern, color: string, roughness: number, tile: [number, number]) => {
    const [x0, y0, x1, y1] = b;
    const mx = (x1 - x0) * 0.25;
    const my = (y1 - y0) * 0.25;
    objects.push({
      id: newId(),
      photoId,
      category,
      name,
      box: b,
      sample: [[x0 + mx, y0 + my], [x1 - mx, y0 + my], [x1 - mx, y1 - my], [x0 + mx, y1 - my]],
      sampleSize: tile,
      material: { cls, pattern, color, roughness, metalness: 0, opacity: cls === 'glass' ? 0.4 : 1, description: 'mock' },
      match: { target, confidence: target ? 0.8 : 0, reason: 'mock' },
      confidence: 0.7,
    });
  };
  add('floor', 'Floor', [0.05, 0.72, 0.95, 0.99], { kind: 'floor' }, 'wood', 'planks', '#a07850', 0.55, [1.2, 1.2]);
  add('wall', 'Walls', [0.05, 0.02, 0.95, 0.4], { kind: 'walls' }, 'painted', 'plain', '#e8e4dc', 0.85, [1, 1]);
  const picks: [RegExp, AiCategory, MaterialClass, AiPattern, string][] = [
    [/sofa|couch|沙发/i, 'sofa', 'fabric', 'weave', '#6f7f8c'],
    [/tv|media|电视/i, 'tv_unit', 'wood', 'wood_grain', '#8a6a4a'],
    [/table|桌/i, 'coffee_table', 'wood', 'wood_grain', '#7a5a3a'],
    [/cabinet|storage|sideboard|柜/i, 'cabinet', 'painted', 'print', '#c9c2b0'],
  ];
  let slot = 0;
  for (const [re, category, cls, pattern, color] of picks) {
    const f = furniture.find((x) => re.test(`${x.type} ${x.name}`) && !objects.some((o) => o.match.target?.kind === 'furniture' && o.match.target.id === x.id));
    if (!f) continue;
    const x0 = 0.08 + slot * 0.22;
    add(category, itemName(f), [x0, 0.42, x0 + 0.2, 0.68], { kind: 'furniture', id: f.id, slots: 'main' }, cls, pattern, color, cls === 'fabric' ? 0.85 : 0.5, cls === 'fabric' ? [0.4, 0.4] : [0.6, 0.6]);
    slot++;
  }
  return {
    photoId,
    model: 'mock',
    at: Date.now(),
    objects,
    lighting: { sources: [{ kind: 'window', x: 0.2, y: 0.35, kelvin: 6000 }], kelvin: 5200, brightness: 0.6, directSun: false, softness: 0.7, description: 'mock' },
    summary: 'Sample analysis (mock mode, no API call).',
    mock: true,
  };
}
