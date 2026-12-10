import type { Classification, MaterialChoice } from './types';
import { t, type MessageKey } from '../../i18n';
import { isFurnitureKind } from '../../lib/appliances';

/**
 * Which library material fits a material slot of a furniture model.
 *
 * Models often carry no useful material names ("material_0",
 * "SimplygonCastMaterial") and may pack the whole product into one texture
 * atlas, so the product text decides: the `variant` names the finish
 * ("oak veneer", "beige fabric", "stainless steel"), the `type` names the
 * product ("3-seat sofa", "TV bench"). Pieces of the house furniture range
 * name their finish after the first comma of their type ("Sofa, linen
 * fabric, oak legs"). The slot's own data (transparency, metalness, colour,
 * share of the surface) refines it. Anything that is not recognised with
 * enough confidence keeps its original material.
 */
export interface ItemInfo {
  name: string;
  type: string;
  variant?: string;
  source: 'custom' | 'placeholder' | 'appliance';
  /** built-in appliance kind (lib/appliances) */
  kind?: string;
}

export interface SlotInfo {
  materialName: string;
  /** effective opacity (alpha blended materials) */
  opacity: number;
  transparent: boolean;
  transmission: number;
  /** mean metalness (factor × map) */
  metalness: number;
  /** mean roughness (factor × map) */
  roughness: number;
  /** mean base colour, linear RGB 0–1 */
  color: [number, number, number];
  /** share of the item's surface area covered by this slot, 0–1 */
  areaShare: number;
  /** slot count of the model */
  slots: number;
  /** a thin horizontal slab at the top of the item (a worktop, a counter top) */
  topSlab?: boolean;
}

const has = (text: string, re: RegExp) => re.test(text);

// cover names: fabric covers, and leather / coated fabric covers
const FABRIC_NAMES = /fabric|cotton|linen|wool|polyester|chenille|velvet|bouclé|boucle|corduroy|textile|tweed|melange|mélange/;
const LEATHER_NAMES = /leather|faux leather|nubuck|suede/;
const UPHOLSTERED = /sofa|armchair|loveseat|chaise|footstool|ottoman|pouffe|pouf|sectional|sleeper|futon|headboard|upholstered|cushion|seat pad|daybed/;

function fabricKind(text: string): string {
  if (has(text, /velvet|plush/)) return 'fabric_velvet';
  if (has(text, /boucl|teddy|shaggy|high pile/)) return 'fabric_boucle';
  if (has(text, /wool|herringbone|tweed|rug|carpet/)) return 'fabric_wool';
  if (has(text, /melange|mélange|woven|heather/)) return 'fabric_melange';
  return 'fabric_linen';
}

function woodKind(text: string, veneer: boolean): string {
  if (veneer) {
    if (has(text, /grey|gray|white stained|white-stained/)) return 'veneer_grey_oak';
    if (has(text, /walnut|dark|black-brown|brown-black/)) return 'veneer_fine';
    return 'veneer_oak';
  }
  if (has(text, /walnut|teak|mahogany|black-brown|brown-black|dark brown/)) return 'wood_walnut';
  if (has(text, /pine|softwood|spruce|fir/)) return 'wood_pine';
  if (has(text, /birch|ash|beech|maple|light/)) return 'wood_ash';
  if (has(text, /bamboo|rattan|cane|wicker|seagrass/)) return 'wood_bamboo';
  return 'wood_oak';
}

const WOOD_WORDS = /\boak\b|walnut|pine|birch|\bash\b|beech|acacia|bamboo|teak|eucalyptus|rubberwood|solid wood|softwood|hardwood|wood|rattan|spruce|maple|mango|veneer|black-brown|brown-black|stained|\bstain\b/;
const COLOR_WORDS = new Set('white black grey gray anthracite beige green blue pink red yellow turquoise orange lilac purple brown cream natural off matt matte dark light pale bright deep mixed multicolour multicolor colours colors silver gold golden'.split(' '));

/** "matt dark grey", "white", "grey-green": only colour words (sizes such as "80x35 cm" are ignored) */
export function colourOnly(text: string): boolean {
  const words = text
    .replace(/\d+([.,]\d+)?\s*(x|×)\s*\d+([.,]\d+)?(\s*(x|×)\s*\d+([.,]\d+)?)?\s*(cm|mm|m|")?/g, ' ')
    .split(/[^a-z]+/)
    .filter(Boolean);
  return words.every((w) => COLOR_WORDS.has(w));
}

/**
 * The finish of the main body: the first part of a variant such as
 * "white/mirror glass" or "black · 80x37 cm" that names a finish.
 */
export function mainFinish(variant: string): string {
  const parts = variant.toLowerCase().split(/[/·,;]/).map((p) => p.trim()).filter(Boolean);
  return parts.find((p) => !/^[\d\s.,x×"'cm-]+$/.test(p)) ?? '';
}

/** hue in degrees, saturation and value of a linear RGB colour (converted to sRGB first) */
function hsv([r, g, b]: [number, number, number]) {
  const s = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const R = s(r);
  const G = s(g);
  const B = s(b);
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

/** classification of the product as a whole, from its text */
export function classifyItem(item: ItemInfo): Classification {
  // the house furniture range names its finish in the type, after the first comma
  const furniture = item.source === 'appliance' && isFurnitureKind(item.kind ?? '');
  const full = (item.variant ?? (furniture ? item.type.split(',').slice(1).join(',') : '')).toLowerCase();
  const type = (furniture ? item.type.split(',')[0] : item.type).toLowerCase();
  const all = `${type} ${full} ${item.name.toLowerCase()}`;

  if (item.source === 'appliance' && !furniture) return classifyAppliance(item.kind ?? '', all);
  // upholstery is named anywhere in the variant ("white/Vissle grey", "Gunnared dark grey/wood")
  if (has(type, UPHOLSTERED) || has(full, FABRIC_NAMES) || has(full, LEATHER_NAMES)) {
    const leather = full.match(LEATHER_NAMES);
    const fabric = full.match(FABRIC_NAMES);
    if (leather && (!fabric || leather.index! <= fabric.index!)) return { choice: has(full, /grain|textured|aniline/) ? 'leather_grain' : 'leather_smooth', confidence: 'high', reason: 'why.variantLeather' };
    if (fabric) return { choice: fabricKind(full), confidence: 'high', reason: 'why.variantFabric' };
  }
  const variant = mainFinish(full);

  // finishes named in the variant decide first
  if (has(variant, /mirror/)) return { choice: 'metal_chrome', confidence: 'high', reason: 'why.variantMirror' };
  if (has(variant, /stainless/)) return { choice: 'steel_stainless', confidence: 'high', reason: 'why.variantStainless' };
  if (has(variant, /chrome|nickel|plated|polished/)) return { choice: 'metal_chrome', confidence: 'high', reason: 'why.variantChrome' };
  if (has(variant, /alumin|galvani|brushed|steel|brass|copper/)) return { choice: 'metal_brushed', confidence: 'high', reason: 'why.variantMetal' };
  if (has(variant, /marble/)) return { choice: 'stone_marble', confidence: 'high', reason: 'why.variantMarble' };
  if (has(variant, /terrazzo/)) return { choice: 'stone_terrazzo', confidence: 'high', reason: 'why.variantTerrazzo' };
  if (has(variant, /quartz|granite|stone|mineral|concrete/)) return { choice: 'stone_granite', confidence: 'high', reason: 'why.variantStone' };
  if (has(variant, /ceramic|stoneware|porcelain|earthenware/)) return { choice: 'ceramic_glazed', confidence: 'high', reason: 'why.variantCeramic' };
  if (has(variant, /high-gloss|high gloss|gloss|lacquer/)) return { choice: 'painted_gloss', confidence: 'high', reason: 'why.variantGloss' };
  if (has(variant, LEATHER_NAMES)) return { choice: has(variant, /grain|textured|aniline/) ? 'leather_grain' : 'leather_smooth', confidence: 'high', reason: 'why.variantLeather' };
  if (has(variant, FABRIC_NAMES)) return { choice: fabricKind(variant), confidence: 'high', reason: 'why.variantFabric' };
  if (has(variant, /plastic|polypropylene|polyethylene|acrylic|pvc|abs/)) return { choice: has(variant, /gloss/) ? 'plastic_gloss' : 'plastic_matte', confidence: 'high', reason: 'why.variantPlastic' };
  if (has(variant, WOOD_WORDS)) {
    // "oak effect", "walnut effect": printed foil; "oak veneer": thin real wood; both read as veneer;
    // "black-brown" and "... stained" are stained ash / oak
    const veneer = has(variant, /effect|veneer|foil|laminate|black-brown|brown-black/);
    const stained = has(variant, /stain/) && !has(variant, /oak|pine|birch|ash|beech|walnut/);
    return { choice: stained ? woodKind(`${variant} ${has(variant, /white/) ? 'light' : 'dark'}`, true) : woodKind(variant, veneer), confidence: 'high', reason: veneer || stained ? 'why.variantVeneer' : 'why.variantWood' };
  }
  if (has(variant, /^glass|^tempered glass|^clear glass|^frosted glass/)) return { choice: has(variant, /frosted/) ? 'glass_frosted' : 'glass_clear', confidence: 'medium', reason: 'why.variantGlass' };
  if (has(variant, /metal|powder|steel/)) return { choice: 'metal_powder', confidence: 'medium', reason: 'why.variantPowder' };

  // then the product type
  if (has(type, /mattress|pillow|quilt|duvet/)) return { choice: 'fabric_linen', confidence: 'medium', reason: 'why.typeBedding' };
  if (has(type, /rug|carpet|mat\b/)) return { choice: fabricKind(all), confidence: 'medium', reason: 'why.typeRug' };
  if (has(type, UPHOLSTERED)) return { choice: fabricKind(all), confidence: 'medium', reason: 'why.typeUpholstered' };
  if (has(type, /worktop|countertop|work top/)) return { choice: 'stone_granite', confidence: 'medium', reason: 'why.typeWorktop' };
  if (has(type, /sink|basin|wash-basin|toilet|bath/)) return { choice: 'ceramic_glazed', confidence: 'medium', reason: 'why.typeSanitary' };
  if (has(type, /mirror/)) return { choice: 'metal_chrome', confidence: 'medium', reason: 'why.typeMirror' };
  if (has(type, /painting|wall art|artwork|canvas print|framed print|poster/)) {
    return { choice: 'original', confidence: 'low', reason: 'why.unknown' };
  }
  const plain = colourOnly(variant);
  if (plain && has(type, /cabinet|tv bench|tv unit|media|chest|drawer|wardrobe|bookcase|shelf|shelving|sideboard|dresser|nightstand|bedside|desk|table|door|front|storage|bench|console|hutch|bed\b|bunk|crib|cot|kitchen|island|trolley|cart|rack|stand|locker|frame|combination|vitrine|closet|pantry|credenza|display|unit/)) {
    return { choice: 'painted_matte', confidence: 'medium', reason: 'why.typePainted' };
  }
  if (plain && has(type, /chair|stool/) && !has(type, /arm|easy/)) {
    // plain white / painted dining chairs and bar stools get satin-matte painted finish
    return { choice: 'painted_matte', confidence: 'medium', reason: 'why.typePaintedSeat' };
  }
  // fallback for unrecognised plain-colour furniture (keeps colour, adds subtle painted micro-surface)
  if (plain && variant.length > 0 && item.source !== 'placeholder') {
    return { choice: 'painted_matte', confidence: 'medium', reason: 'why.variantSolidFinish' };
  }
  return { choice: 'original', confidence: 'low', reason: 'why.unknown' };
}

function classifyAppliance(kind: string, all: string): Classification {
  const k = kind.toLowerCase();
  if (/fridge|oven|hood|microwave|dishwasher|washer|dryer/.test(k)) return { choice: /steel|stainless/.test(all) || /sxs|oven|hood|microwave/.test(k) ? 'steel_stainless' : 'painted_gloss', confidence: 'medium', reason: 'why.appliance' };
  if (/kitchensink/.test(k)) return { choice: 'steel_stainless', confidence: 'medium', reason: 'why.appliance' };
  if (/kitchenfaucet|dishrack|showerrail/.test(k)) return { choice: 'metal_chrome', confidence: 'medium', reason: 'why.appliance' };
  if (/toilet|bathtub|shower|vanity|soapdispenser/.test(k)) return { choice: 'ceramic_glazed', confidence: 'medium', reason: 'why.sanitary' };
  if (/barcounter/.test(k)) return { choice: 'stone_granite', confidence: 'medium', reason: 'why.barTop' };
  if (/cabinet|wardrobe|shelves|halltree/.test(k)) return { choice: /birch|wood|oak|pine/.test(all) ? woodKind(all, false) : 'painted_matte', confidence: 'medium', reason: 'why.cabinet' };
  if (/tv|robot|ac|radiator|cooktop|waterheater/.test(k)) return { choice: /radiator|ac|waterheater/.test(k) ? 'painted_matte' : 'plastic_gloss', confidence: 'medium', reason: 'why.casing' };
  return { choice: 'original', confidence: 'low', reason: 'why.unknown' };
}

/**
 * The slot's own evidence, on top of the product's classification:
 *  - see-through slots become glass only when the product mentions glass (lamp shades stay as they are)
 *  - metal slots (marked with metalness in the model) become metal
 *  - smaller extra slots of a fabric / leather product (legs, frames) keep their original material
 *    unless they are clearly metal or wood
 */
export function classifySlot(item: ItemInfo, slot: SlotInfo, whole: Classification = classifyItem(item)): Classification {
  const text = `${item.type} ${item.variant ?? ''} ${item.name} ${slot.materialName}`.toLowerCase();
  const name = slot.materialName.toLowerCase();
  const seeThrough = slot.transmission > 0.3 || (slot.transparent && slot.opacity < 0.75);

  if (seeThrough) {
    if (has(text, /glass|vitrine|display|mirror/) || has(name, /glass|glas/)) {
      return { choice: has(text, /frosted|satin|opal|tempered.*frosted/) ? 'glass_frosted' : 'glass_clear', confidence: 'high', reason: 'why.clearGlass' };
    }
    return { choice: 'original', confidence: 'low', reason: 'why.translucent' };
  }
  // material names carry a hint now and then
  if (has(name, /chrome|mirror/)) return { choice: 'metal_chrome', confidence: 'high', reason: 'why.nameChrome' };
  if (has(name, /stainless|steel|metal|alu/)) return { choice: has(name, /stainless/) ? 'steel_stainless' : 'metal_brushed', confidence: 'high', reason: 'why.nameMetal' };
  if (has(name, /^wood|_wood|wood_|oak|walnut|birch|pine/)) return { choice: woodKind(text, false), confidence: 'high', reason: 'why.nameWood' };
  if (has(name, /fabric|textile|cloth/)) return { choice: fabricKind(text), confidence: 'high', reason: 'why.nameFabric' };
  if (has(name, /leather/)) return { choice: 'leather_smooth', confidence: 'high', reason: 'why.nameLeather' };

  const c = hsv(slot.color);
  const main = slot.slots === 1 || slot.areaShare >= 0.5;
  // a product named by its cover (fabric, leather) keeps that over the slot's metalness:
  // the bake leaves metal texels (legs, frames) metal by itself
  if (main && whole.confidence === 'high' && /^fabric|^leather/.test(whole.choice)) return whole;
  if (item.source === 'appliance') return applianceSlot(item, slot, whole, c);
  if (slot.metalness >= 0.5) {
    if (/steel_stainless|metal_chrome|metal_brushed/.test(whole.choice)) return { ...whole, reason: `${whole.reason}+why.metalPartSuffix` };
    return { choice: c.v > 0.7 && slot.roughness < 0.25 ? 'metal_chrome' : 'metal_brushed', confidence: 'high', reason: 'why.modelMetal' };
  }

  // opal / milk glass is opaque white in the models: it is not the metal the product is named after
  if (has(text, /opal|milk glass|frosted glass/) && c.v > 0.75 && c.s < 0.12) {
    return { choice: 'original', confidence: 'low', reason: 'why.opal' };
  }
  // a product named by its metal: the non-metal slots are something else (shades, cushions, tops)
  if (!main && /steel_stainless|metal_chrome|metal_brushed/.test(whole.choice)) {
    return { choice: 'original', confidence: 'low', reason: 'why.nonMetalPart' };
  }
  if (main) return whole;

  // secondary slots: only clear cases
  const soft = /^fabric|^leather/.test(whole.choice);
  const brown = c.h >= 15 && c.h <= 50 && c.s > 0.25 && c.v > 0.15 && c.v < 0.85;
  if (brown) return { choice: woodKind(c.v < 0.35 ? 'dark' : c.v > 0.6 ? 'light' : '', false), confidence: soft ? 'medium' : 'low', reason: 'why.woodPart' };
  if (soft) return { choice: 'original', confidence: 'low', reason: 'why.part' };
  // secondary painted / wood / veneer parts of a recognised piece inherit its finish
  if (whole.confidence === 'high' || (whole.confidence === 'medium' && /^painted|^wood|^veneer|^plastic|^stone|^ceramic/.test(whole.choice))) {
    return { ...whole, confidence: 'medium' };
  }
  return { choice: 'original', confidence: 'low', reason: 'why.part' };
}

/**
 * Built-in models (lib/appliances) are drawn from boxes with plain colours, one
 * material per finish: each slot is judged by its own colour and gloss.
 */
function applianceSlot(item: ItemInfo, slot: SlotInfo, whole: Classification, c: { h: number; s: number; v: number }): Classification {
  const kind = (item.kind ?? '').toLowerCase();
  // Wall art & decorative prints/hangings keep their original artwork textures untouched
  if (/pictureframe|galleryframes|wallclock|macrame|wallbaskets|wallplant/.test(kind)) {
    return { choice: 'original', confidence: 'low', reason: 'why.unknown' };
  }
  // Wall mirror reflective face becomes smooth mirror chrome (not brushed stainless steel)
  if (/wallmirror|bathmirror|mirrorcabinet/.test(kind)) {
    if (slot.metalness >= 0.25 && slot.roughness < 0.15) return { choice: 'metal_chrome', confidence: 'high', reason: 'why.typeMirror' };
    return { choice: 'original', confidence: 'low', reason: 'why.unknown' };
  }
  if (slot.metalness >= 0.3) return { choice: slot.roughness < 0.35 ? 'steel_stainless' : 'metal_powder', confidence: 'medium', reason: 'why.metalPart' };
  if (slot.topSlab && /cabinet|barcounter|vanity|bathtub/.test(kind)) return { choice: 'stone_granite', confidence: 'medium', reason: 'why.top' };
  const brown = c.h >= 15 && c.h <= 50 && c.s > 0.25 && c.v > 0.2 && c.v < 0.9;
  if (brown) return { choice: c.v > 0.65 ? 'wood_ash' : 'wood_oak', confidence: 'medium', reason: 'why.woodColour' };
  if (/toilet|bathtub|shower|vanity/.test(kind) && c.v > 0.85 && slot.roughness < 0.4) return { choice: 'ceramic_glazed', confidence: 'medium', reason: 'why.whiteGlaze' };
  if (c.v < 0.12 && slot.roughness < 0.2) return { choice: 'plastic_gloss', confidence: 'low', reason: 'why.blackGloss' };
  if (whole.choice === 'stone_granite') return { choice: 'painted_matte', confidence: 'medium', reason: 'why.carcass' };
  return whole.choice === 'original' ? whole : { ...whole, confidence: whole.confidence === 'high' ? 'medium' : whole.confidence };
}

/** confidence the automatic mode acts on */
export const applies = (c: Classification) => c.choice !== 'original' && c.confidence !== 'low';

export function choiceOf(c: Classification, override: MaterialChoice | undefined): MaterialChoice {
  if (override) return override;
  return applies(c) ? c.choice : 'original';
}

/** a classification's reason (message keys, `+`-joined) in the UI language */
export function reasonText(reason: string): string {
  return reason
    .split('+')
    .map((k) => (k.startsWith('why.') ? t(k as MessageKey) : k))
    .join('');
}
