import type { MaterialClass } from '../materials/types';
import { t } from '../../i18n';

/**
 * Photo Reference Studio: shared types.
 *
 * Real interior photos guide the look of the render. Everything here is a
 * render-time layer on top of Render Studio's copy of the room: no furniture
 * moves, no geometry or size changes, nothing in the editor's scene changes
 * except the reference settings saved with the project.
 */

/** what a photo region shows */
export type RegionLabel = 'sofa' | 'floor' | 'wall' | 'cabinet' | 'countertop' | 'glass' | 'table' | 'chair' | 'bed' | 'rug' | 'furniture';

const REGIONS: RegionLabel[] = ['sofa', 'floor', 'wall', 'cabinet', 'countertop', 'glass', 'table', 'chair', 'bed', 'rug', 'furniture'];

/** region names in the UI language */
export const LABEL_TEXT = Object.defineProperties(
  {} as Record<RegionLabel, string>,
  Object.fromEntries(REGIONS.map((r) => [r, { get: () => t(`ref.region.${r}`), enumerable: true }])),
);

/** overlay colour per label (sRGB hex) */
export const LABEL_COLOR: Record<RegionLabel, string> = {
  sofa: '#e4572e',
  floor: '#c08a3e',
  wall: '#7aa6c2',
  cabinet: '#8e6bbf',
  countertop: '#d4d4d4',
  glass: '#4fd1c5',
  table: '#a0c050',
  chair: '#f2b134',
  bed: '#e98ab7',
  rug: '#b08968',
  furniture: '#5c7cfa',
};

export interface ReferencePhoto {
  id: string;
  name: string;
  width: number;
  height: number;
  addedAt: number;
}

/** what a binding changes in the render */
export type BindingTarget =
  | { kind: 'furniture'; id: string; /** 'main' = the item's large slots, 'top' = its worktop slab, or slot indices */ slots: 'main' | 'top' | number[] }
  | { kind: 'floor' }
  | { kind: 'walls' };

/** colour, texture and light measured in a photo region */
export interface RegionFeatures {
  /** pixels used (after excluding highlights and deep shadow) */
  pixels: number;
  /** white-balanced, exposure-normalised diffuse colour, linear RGB 0–1 */
  albedo: [number, number, number];
  /** as observed (sRGB hex), for display */
  observedHex: string;
  albedoHex: string;
  /** up to 3 dominant colours (sRGB hex) with their share */
  palette: { hex: string; share: number }[];
  /** CIE L*a*b* of the albedo */
  lab: [number, number, number];
  /** local luminance contrast at a fine and a coarse scale (std / mean) */
  fineContrast: number;
  coarseContrast: number;
  /** 0 = isotropic, 1 = all gradients in one direction (wood grain, planks, brushed metal) */
  directionality: number;
  /** degrees, direction of the grain lines in the image (0 = horizontal) */
  orientation: number;
  /** share of near-white low-saturation highlight pixels: gloss */
  highlights: number;
  /** estimated roughness 0–1 */
  roughness: number;
  /** estimated metalness 0–1 */
  metalness: number;
  /** HSV saturation of the albedo */
  saturation: number;
}

export interface MaterialGuess {
  cls: MaterialClass;
  confidence: number;
  /** each class's score, best first */
  scores: { cls: MaterialClass; score: number }[];
  reason: string;
}

export interface MaterialCandidate {
  id: string;
  score: number;
}

/** physical look the binding gives the slot (all optional, blended by strength) */
export interface ReferenceLook {
  color?: [number, number, number];
  roughness?: number;
  metalness?: number;
  sheen?: number;
  clearcoat?: number;
  /** multiplies the normal map strength */
  normalBoost?: number;
}

export interface Binding {
  id: string;
  photoId: string;
  label: RegionLabel;
  /** optional user-edited display name (defaults to LABEL_TEXT[label]) */
  name?: string;
  /** region bounding box in photo pixels (for display) */
  box: [number, number, number, number];
  /** IndexedDB key of the region mask (PNG, white = inside) */
  maskKey: string;
  /** how the region was made */
  source: 'rect' | 'polygon' | 'brush' | 'wand' | 'grabcut' | 'ai';
  target: BindingTarget;
  features: RegionFeatures;
  guess: MaterialGuess;
  candidates: MaterialCandidate[];
  /** library material in use: the best candidate, or the user's choice */
  materialId: string;
  /** user picked materialId by hand */
  manual?: boolean;
  /** user pointed the binding at its scene target by hand */
  targetManual?: boolean;
  enabled: boolean;
  /** per-binding switch for colour transfer (keeps the piece's own colours when off) */
  transferColor: boolean;
  /** AI Enhance: the detected object this binding was made from */
  aiObjectId?: string;
  /** AI Enhance: PBR texture set extracted from the photo (replaces the slot's colour map) */
  texture?: AiTextureRef;
  /** hand-set material parameters (AI Enhance's sliders) */
  adjust?: MaterialAdjust;
}

/** maps of an extracted texture set (IndexedDB assets `aitex:<id>:<map>`) */
export type AiMapKind = 'color' | 'normal' | 'roughness' | 'ao' | 'height';
export const AI_MAPS: AiMapKind[] = ['color', 'normal', 'roughness', 'ao', 'height'];

export interface AiTextureRef {
  id: string;
  /** pixels per side */
  size: number;
  /** metres covered by one tile (u, v) */
  tile: [number, number];
  /** grain direction measured in the texture: 'h' along u */
  grain: 'h' | 'v';
  /** mean linear colour of the colour map */
  mean: [number, number, number];
  /** made seamless by Nano Banana 3 (paid) instead of the browser only */
  refined?: boolean;
  /** photo pixels across the sample patch (small = soft texture) */
  sourcePx?: number;
  madeAt: number;
}

export interface MaterialAdjust {
  roughness?: number;
  metalness?: number;
  /** 1 = opaque */
  opacity?: number;
  /** multiplies the normal map, 0 – 2 */
  normalStrength?: number;
  /** multiplies the tile size, 0.25 – 4 */
  tileScale?: number;
  /** multiplies the colour (sRGB hex, #ffffff = as extracted) */
  tint?: string;
}

/** what AI Enhance's photo analysis calls an object */
export type AiCategory =
  | 'sofa' | 'armchair' | 'coffee_table' | 'dining_table' | 'side_table' | 'desk' | 'chair' | 'stool' | 'tv_unit' | 'cabinet' | 'kitchen_cabinet'
  | 'countertop' | 'glass_door' | 'shelf' | 'wardrobe' | 'bed' | 'rug' | 'curtain' | 'lamp' | 'floor' | 'wall' | 'ceiling' | 'door' | 'window' | 'other';

export const AI_CATEGORIES: AiCategory[] = ['sofa', 'armchair', 'coffee_table', 'dining_table', 'side_table', 'desk', 'chair', 'stool', 'tv_unit', 'cabinet', 'kitchen_cabinet', 'countertop', 'glass_door', 'shelf', 'wardrobe', 'bed', 'rug', 'curtain', 'lamp', 'floor', 'wall', 'ceiling', 'door', 'window', 'other'];

export type AiPattern = 'plain' | 'wood_grain' | 'planks' | 'weave' | 'knit' | 'leather_grain' | 'stone_veining' | 'terrazzo' | 'tiles' | 'print' | 'brushed' | 'other';
export const AI_PATTERNS: AiPattern[] = ['plain', 'wood_grain', 'planks', 'weave', 'knit', 'leather_grain', 'stone_veining', 'terrazzo', 'tiles', 'print', 'brushed', 'other'];

/** one object the vision model found in a photo, matched to the scene */
export interface AiObject {
  id: string;
  photoId: string;
  category: AiCategory;
  name: string;
  /** bounding box, normalised 0 – 1: x0, y0, x1, y1 */
  box: [number, number, number, number];
  /** a flat, unoccluded patch of the main surface: 4 corners (normalised x, y) in texture order (top-left, top-right, bottom-right, bottom-left) */
  sample: [number, number][] | null;
  /** real-world size of that patch, metres (width, height) */
  sampleSize: [number, number];
  material: {
    cls: MaterialClass;
    pattern: AiPattern;
    /** as the model saw it (sRGB hex) */
    color: string;
    roughness: number;
    metalness: number;
    /** 1 = opaque */
    opacity: number;
    description: string;
  };
  /** the scene object it stands for; null = not matched (the user picks one) */
  match: { target: BindingTarget | null; confidence: number; reason: string; manual?: boolean };
  confidence: number;
}

export interface AiLighting {
  sources: { kind: 'window' | 'ceiling' | 'lamp' | 'sun' | 'other'; x: number; y: number; kelvin: number }[];
  kelvin: number;
  /** 0 dark … 1 very bright */
  brightness: number;
  directSun: boolean;
  /** 0 hard … 1 soft */
  softness: number;
  description: string;
}

export interface AiAnalysis {
  photoId: string;
  model: string;
  at: number;
  objects: AiObject[];
  lighting: AiLighting | null;
  summary: string;
  /** a sample answer from mock mode (no API call) */
  mock?: boolean;
}

/** light measured in a photo */
export interface LightEstimate {
  photoId: string;
  /** direction to the main light in the photo, relative to the camera: degrees, 0 = straight ahead, + = right */
  imageAzimuth: number;
  /** estimated elevation of the light, degrees */
  elevation: number;
  /** correlated colour temperature, K */
  kelvin: number;
  tint: number;
  /** exposure relative to a mid-grey key, EV */
  exposureEV: number;
  /** p95 / p5 luminance of the lit area: high = hard sun, low = overcast */
  contrast: number;
  /** 0 – 1 share of the photo that reads as direct sun patches */
  sunPatches: number;
  /** soft (overcast) 1 … hard (direct sun) 0 */
  softness: number;
  /** where the light source sits in the photo (normalised 0–1), for display */
  lightPoint: [number, number];
  /** user placed the light point by hand */
  manual?: boolean;
  confidence: number;
}

/** the studio settings the estimate turns into (applied with one undo step) */
export interface LightPatch {
  sun: boolean;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  sunSoftness: number;
  sunColor: string;
  envIntensity: number;
  whiteBalance: number;
  tint: number;
  exposureComp: number;
  exposure: number;
  /** ambient light: a neutral CC0 HDRI (the photo's diffuse light) instead of the blue generated sky */
  environment: string;
  /** an HDRI with the sun painted in would double the estimated sun */
  lighting: string;
}

export interface ReferenceChannels {
  color: boolean;
  normal: boolean;
  roughness: boolean;
  metalness: boolean;
  sheen: boolean;
  clearcoat: boolean;
}

export interface ReferenceState {
  version: 1;
  photos: ReferencePhoto[];
  bindings: Binding[];
  light: LightEstimate | null;
  /** the light patch in effect, and the studio values it replaced (restored on 恢复原始光照) */
  lightApplied: { patch: LightPatch; before: LightPatch } | null;
  /** reference layer on / off (off = the material engine's plain result) */
  enabled: boolean;
  /** 0 – 1 */
  strength: number;
  channels: ReferenceChannels;
  /** IDs of furniture items added from Photo Reference Studio (only these may be moved/deleted here) */
  addedFurnitureIds: string[];
  /** AI Enhance: the last analysis per photo */
  ai: AiAnalysis[];
}

export const DEFAULT_CHANNELS: ReferenceChannels = { color: true, normal: true, roughness: true, metalness: true, sheen: true, clearcoat: true };

export function emptyReference(): ReferenceState {
  return { version: 1, photos: [], bindings: [], light: null, lightApplied: null, enabled: true, strength: 0.75, channels: { ...DEFAULT_CHANNELS }, addedFurnitureIds: [], ai: [] };
}

/** saved state, checked */
export function restoreReference(saved: unknown): ReferenceState {
  const base = emptyReference();
  if (!saved || typeof saved !== 'object') return base;
  const s = saved as Partial<ReferenceState>;
  return {
    ...base,
    photos: Array.isArray(s.photos) ? s.photos : [],
    bindings: Array.isArray(s.bindings) ? s.bindings : [],
    light: s.light ?? null,
    lightApplied: s.lightApplied ?? null,
    enabled: s.enabled ?? true,
    strength: typeof s.strength === 'number' ? s.strength : base.strength,
    channels: { ...DEFAULT_CHANNELS, ...(s.channels ?? {}) },
    addedFurnitureIds: Array.isArray(s.addedFurnitureIds) ? s.addedFurnitureIds.filter((x): x is string => typeof x === 'string') : [],
    ai: Array.isArray(s.ai) ? s.ai.filter((a) => a && typeof a === 'object' && Array.isArray(a.objects)) : [],
  };
}

/** what the render engine needs per target, already blended by strength and channels */
export interface ResolvedReference {
  /** furniture id → slots and look */
  furniture: Map<string, ResolvedBinding[]>;
  floor: ResolvedBinding | null;
  walls: ResolvedBinding | null;
  channels: ReferenceChannels;
}

/** one binding as the engine applies it */
export interface ResolvedBinding {
  slots: 'main' | 'top' | number[];
  materialId: string;
  look: ReferenceLook;
  strength: number;
  /** extracted PBR maps: they replace the slot's colour, normal and roughness maps */
  texture?: AiTextureRef;
  adjust?: MaterialAdjust;
  /** material class (glass / metal handling) */
  cls?: MaterialClass;
  /** made by AI Enhance: the user (or the AI) picked this object, so a part is always found for it */
  ai?: boolean;
}
