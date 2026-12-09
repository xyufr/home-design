import { applianceDef, type ApplianceDef } from '../../lib/appliances';
import type { FurnitureItem } from '../../types/scene';
import type { RegionLabel } from './types';
import { BAR_STOOL, furnitureKind, suggestTargets } from './targets';
import { t } from '../../i18n';

/**
 * Objects a photo shows that the scene has nothing for (a sofa, shelves,
 * plants…), each with a few pieces of the house furniture range that could
 * stand in for it. Only suggestions: an item is added to the scene when the
 * user clicks it.
 */
export interface AddKind {
  key: string;
  name: string;
  /** built-in pieces (lib/appliances ids) that fit, the usual choice first */
  ids: string[];
}

const KINDS: Record<string, AddKind> = {
  sofa: { key: 'sofa', get name() { return t('ref.kind.sofa'); }, ids: ['sofa-3', 'sofa-2', 'corner-sofa', 'armchair'] },
  bed: { key: 'bed', get name() { return t('ref.kind.bed'); }, ids: ['bed-double', 'bed-king', 'bed-single', 'bed-high-oak', 'daybed'] },
  table: { key: 'table', get name() { return t('ref.kind.table'); }, ids: ['coffee-table', 'dining-table', 'dining-table-4', 'round-table', 'side-table'] },
  chair: { key: 'chair', get name() { return t('ref.kind.chair'); }, ids: ['dining-chair', 'armchair', 'office-chair', 'bench'] },
  barStool: { key: 'barStool', get name() { return t('ref.kind.barStool'); }, ids: ['bar-stool', 'bar-chair'] },
  rug: { key: 'rug', get name() { return t('ref.kind.rug'); }, ids: ['rug', 'round-rug'] },
  cabinet: { key: 'cabinet', get name() { return t('ref.kind.cabinet'); }, ids: ['sideboard', 'drawers', 'tv-bench', 'wardrobe-2'] },
  shelf: { key: 'shelf', get name() { return t('ref.kind.shelf'); }, ids: ['bookcase'] },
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

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** how far apart two colours look (weighted RGB distance, 0 … ~765) */
export function colourDistance(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  const r = (a[0] + b[0]) / 2;
  return Math.sqrt((2 + r / 256) * dr * dr + 4 * dg * dg + (2 + (255 - r) / 256) * db * db);
}

/**
 * A few pieces for a kind, best first: closest in colour to the photo
 * (a piece's finish as shown in the library), then the usual choice.
 */
export function furnitureMatches(kind: AddKind, colour: [number, number, number] | null, limit = 4): ApplianceDef[] {
  const defs = kind.ids.map((id) => applianceDef(id)).filter((d): d is ApplianceDef => !!d);
  if (!colour) return defs.slice(0, limit);
  // a near tie in colour keeps the usual order
  const score = (d: ApplianceDef, i: number) => Math.round(colourDistance(rgb(d.color), colour) / 60) * 10 + i;
  return defs
    .map((d, i) => ({ d, s: score(d, i) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((x) => x.d);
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
