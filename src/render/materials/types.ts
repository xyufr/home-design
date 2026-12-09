/**
 * Material enhancement engine: shared types.
 *
 * A library material is a CC0 PBR texture set (Poly Haven / ambientCG) with
 * physical parameters. The engine never replaces a model's texture: it keeps the
 * original colour, geometry and UV layout, and adds the library material's
 * relief (normal), gloss variation (roughness) and fine colour variation,
 * projected at the material's real-world size.
 */
import { t } from '../../i18n';

export type MaterialClass = 'fabric' | 'leather' | 'wood' | 'veneer' | 'painted' | 'plastic' | 'metal' | 'steel' | 'glass' | 'stone' | 'ceramic';

const CLASSES: MaterialClass[] = ['fabric', 'leather', 'wood', 'veneer', 'painted', 'plastic', 'metal', 'steel', 'glass', 'stone', 'ceramic'];

/** material class names in the UI language */
export const CLASS_LABEL = Object.defineProperties(
  {} as Record<MaterialClass, string>,
  Object.fromEntries(CLASSES.map((c) => [c, { get: () => t(`mat.class.${c}`), enumerable: true }])),
);

export interface MaterialParams {
  /** roughness range the detail roughness map is remapped into */
  roughness: [number, number];
  metalness?: number;
  sheen?: number;
  sheenRoughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transmission?: number;
  ior?: number;
  /** metres, for transmission */
  thickness?: number;
  /** brushed metals: anisotropic highlights along the grain */
  anisotropy?: number;
  /** strength of the detail normal map at 100 % */
  normalScale?: number;
  /** how much of the library texture's light / dark variation is laid over the original colour (0 – 1) */
  colorDetail?: number;
}

export interface LibraryMaterial {
  id: string;
  /** in the UI language once loaded (library.json: Chinese `label`, English `labelEn`, French `labelFr`) */
  label: string;
  labelEn?: string;
  labelFr?: string;
  class: MaterialClass;
  source: 'polyhaven' | 'ambientcg' | 'none' | 'local';
  asset?: string;
  /** metres covered by one tile of the texture */
  size?: [number, number];
  /** grain direction of the texture: 'h' along u, 'v' along v (detected from the pixels when loaded) */
  grain?: 'h' | 'v';
  params: MaterialParams;
}

export interface HdriEntry {
  id: string;
  label: string;
  labelEn?: string;
  labelFr?: string;
  source: string;
  asset: string;
  /** the image has a sun: the studio's own sun light is turned off when it is chosen */
  sunInImage: boolean;
}

export interface Library {
  version: number;
  materials: LibraryMaterial[];
  hdri: HdriEntry[];
}

/** what a material slot became: a library id, or kept as the model has it */
export type MaterialChoice = string | 'original';

export type Confidence = 'high' | 'medium' | 'low';

export interface Classification {
  choice: MaterialChoice;
  confidence: Confidence;
  /** short human readable reason (shown in the studio) */
  reason: string;
}

/** user settings of the engine (saved with the project) */
export interface EnhanceSettings {
  /** 'original' keeps the model's materials as they are */
  mode: 'original' | 'enhanced';
  /** 0 – 1: overall amount of added detail */
  strength: number;
  /** 0 – 2: multiplies every detail normal map */
  normalStrength: number;
  /** -0.3 – 0.3: added to every enhanced roughness */
  roughnessOffset: number;
  /** rounded-edge highlights on sharp edges, baked into the normal map */
  bevel: boolean;
  /** largest baked texture; 'auto' picks from the device tier */
  textureSize: 'auto' | 512 | 1024 | 2048 | 4096;
}

export const DEFAULT_ENHANCE: EnhanceSettings = {
  mode: 'enhanced',
  strength: 1,
  normalStrength: 1,
  roughnessOffset: 0,
  bevel: true,
  textureSize: 'auto',
};
