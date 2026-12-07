import { isDesignItem, type CatalogItem } from '../../lib/catalog';
import type { FurnitureItem } from '../../types/scene';
import type { RegionLabel } from './types';
import { BAR_STOOL, furnitureKind, suggestTargets } from './targets';
import { t } from '../../i18n';

/**
 * Objects a photo shows that the scene has nothing for (a sofa, shelves,
 * plants…), each with a few IKEA products that could stand in for it. Only
 * suggestions: an item is added to the scene when the user clicks it.
 */
export interface AddKind {
  key: string;
  name: string;
  /** catalogue types that fit, tested on the lower-case type */
  types: RegExp;
}

const KINDS: Record<string, AddKind> = {
  sofa: { key: 'sofa', get name() { return t('ref.kind.sofa'); }, types: /^(?!cover)(?!.*(sofa-bed|frame|module|section)).*(sofa|loveseat)/ },
  bed: { key: 'bed', get name() { return t('ref.kind.bed'); }, types: /^(bed frame|day-bed|bed with storage)/ },
  table: { key: 'table', get name() { return t('ref.kind.table'); }, types: /^(coffee table|side table|table|dining table)$/ },
  chair: { key: 'chair', get name() { return t('ref.kind.chair'); }, types: /^(chair|armchair|stool|bench)$/ },
  barStool: { key: 'barStool', get name() { return t('ref.kind.barStool'); }, types: /^(bar stool|bar stool with backrest|bar stool with backrest, foldable)$/ },
  rug: { key: 'rug', get name() { return t('ref.kind.rug'); }, types: /^rug\b/ },
  cabinet: { key: 'cabinet', get name() { return t('ref.kind.cabinet'); }, types: /^(sideboard|cabinet|cabinet with doors|chest of \d+ drawers|storage combination|tv bench|tv bench with doors|tv bench with drawers)$/ },
  shelf: { key: 'shelf', get name() { return t('ref.kind.shelf'); }, types: /^(bookcase|shelving unit|open shelving unit|shelving unit with underframe)$/ },
};

/** the kind a recognised class asks for, or none (walls, floors, windows, a TV…) */
export function addKindOf(label: string, region: RegionLabel | null): AddKind | null {
  const l = label.toLowerCase();
  if (!region) return null;
  if (region === 'furniture') return furnitureKind(l)?.key === 'shelf' ? KINDS.shelf : null;
  if (region === 'chair' && BAR_STOOL.test(l)) return KINDS.barStool;
  return KINDS[region] ?? null;
}

/** true when some scene item already stands for the recognised object */
export function sceneHas(region: RegionLabel | null, cls: string, furniture: FurnitureItem[]): boolean {
  return region ? suggestTargets(region, furniture, cls).length > 0 : false;
}

/** IKEA colour words for a colour: the names the catalogue's variants use */
export function colourWords([r, g, b]: [number, number, number]): string[] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 510;
  const s = max === min ? 0 : (max - min) / (l > 0.5 ? 510 - max - min : max + min);
  let h = 0;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min) + 6) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h *= 60;
  }
  if (s < 0.15 || (s < 0.25 && l > 0.8)) {
    if (l > 0.82) return ['white', 'off-white'];
    if (l < 0.2) return ['black', 'anthracite'];
    return l > 0.55 ? ['light grey', 'grey'] : ['dark grey', 'grey', 'anthracite'];
  }
  // greige, tan, sand: warm but washed out
  if (h >= 8 && h < 65 && s < 0.35) return l > 0.5 ? ['beige', 'light beige', 'grey-beige', 'off-white'] : ['brown', 'grey-beige', 'dark brown'];
  if (h < 8 || h >= 345) return l > 0.65 ? ['pink'] : ['red', 'dark red'];
  if (h < 40) return l > 0.7 ? ['beige', 'light beige', 'off-white'] : l < 0.35 ? ['brown', 'dark brown'] : ['orange', 'rust', 'red', 'brown'];
  if (h < 65) return l > 0.65 ? ['beige', 'light beige'] : s > 0.5 ? ['yellow'] : ['beige', 'brown'];
  if (h < 170) return ['green', 'grey-green', 'dark green'];
  if (h < 260) return ['blue', 'dark blue', 'light blue'];
  return ['pink', 'lilac'];
}

/**
 * A few products for a kind, best first: the photo's colour in the variant,
 * a 3D model on our own server (quick to load), real dimensions, a photo.
 * One size per product name.
 */
export function catalogMatches(items: CatalogItem[], kind: AddKind, colour: [number, number, number] | null, localModels: Set<string> | null, limit = 4): CatalogItem[] {
  const words = colour ? colourWords(colour) : [];
  const scored: { it: CatalogItem; score: number }[] = [];
  for (const it of items) {
    if (!kind.types.test(it.type.toLowerCase()) || !isDesignItem(it) || it.categoryPath[0] === 'od001' || /outdoor/i.test(it.type)) continue;
    const variant = it.variant.toLowerCase();
    const hit = words.findIndex((w) => new RegExp(`(^|[^a-z-])${w}($|[^a-z-])`).test(variant));
    // the photo's colour first: a product in another colour is a worse stand-in than one that loads slowly
    const score = (hit >= 0 ? 6 - hit * 2 : 0) + (localModels?.has(it.id) ? 1.5 : 0) + (it.dimsEstimated ? 0 : 1) + (it.imagePath ? 0.5 : 0);
    scored.push({ it, score });
  }
  scored.sort((a, b) => b.score - a.score || a.it.id.localeCompare(b.it.id));
  const out: CatalogItem[] = [];
  const names = new Set<string>();
  for (const { it } of scored) {
    if (names.has(it.name)) continue;
    names.add(it.name);
    out.push(it);
    if (out.length >= limit) break;
  }
  return out;
}

export interface MissingGroup {
  kind: AddKind;
  /** mean colour in the photo */
  colour: [number, number, number] | null;
  /** how many the photo shows (separate recognised instances) */
  count: number;
}

/** recognised objects (≥ 0.4 % of the photo) that no scene item stands for, one group per kind */
export function missingGroups(
  segments: { label: string; region: RegionLabel | null; mask: Uint8Array; area: number }[],
  px: { data: Uint8ClampedArray; width: number; height: number },
  furniture: FurnitureItem[],
): MissingGroup[] {
  const min = px.width * px.height * 0.004;
  const acc = new Map<string, { kind: AddKind; r: number; g: number; b: number; n: number; count: number }>();
  for (const s of segments) {
    if (s.area < min) continue;
    const kind = addKindOf(s.label, s.region);
    if (!kind || sceneHas(s.region, s.label, furniture)) continue;
    const a = acc.get(kind.key) ?? { kind, r: 0, g: 0, b: 0, n: 0, count: 0 };
    a.count++;
    for (let i = 0; i < s.mask.length; i += 3) {
      if (!s.mask[i]) continue;
      a.r += px.data[4 * i];
      a.g += px.data[4 * i + 1];
      a.b += px.data[4 * i + 2];
      a.n++;
    }
    acc.set(kind.key, a);
  }
  return [...acc.values()].map((a) => ({ kind: a.kind, colour: a.n ? [a.r / a.n, a.g / a.n, a.b / a.n] : null, count: a.count }));
}
