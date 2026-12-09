import { applianceDef } from '../../lib/appliances';
import type { FurnitureItem } from '../../types/scene';
import type { BindingTarget, RegionLabel } from './types';
import { t } from '../../i18n';
import { itemName } from '../../lib/appliances';

/**
 * Which parts of the scene a photo region can stand for: the floor, the
 * walls, or furniture whose type / name / built-in kind fits the label.
 * Only suggestions: a binding is made when the user confirms it.
 */
const PATTERNS: Partial<Record<RegionLabel, RegExp>> = {
  sofa: /sofa|couch|loveseat|armchair|chaise|sectional|沙发/,
  cabinet: /cabinet|kitchen|sideboard|wardrobe|chest of drawers|tv bench|tv unit|storage|drawer|cupboard|base unit|wall unit|high cabinet|橱柜|柜/,
  countertop: /worktop|countertop|kitchen island|island|bar counter|counter|台面|吧台|岛台/,
  table: /table|desk|桌/,
  chair: /(?<!arm)chair|stool|(?<!tv |storage |shoe )bench|椅|凳/,
  bed: /\bbed\b|bed frame|daybed|床(?!垫|头柜)/,
  rug: /rug|carpet|地毯/,
  // by type only: a lamp or a table with a glass part is not a glass item
  glass: /glass-door|glass door|glass cabinet|glass (display )?shel(f|ves)|vitrine|display cabinet|玻璃柜/,
};

const KIND: Partial<Record<RegionLabel, RegExp>> = {
  cabinet: /cabinet|wardrobe|kitchen|vanity/i,
  countertop: /barcounter|cabinet|kitchen|vanity/i,
  table: /table|desk/i,
  chair: /chair|stool/i,
  bed: /^bed$/i,
  sofa: /sofa/i,
};

/** pieces named like seats that are not chairs: a hall tree's shoe bench, a footstool, a step stool */
const NOT_A_SEAT = /hall tree|shoe bench|coat (rack|hook|stand)|footstool|step stool|鞋凳|衣帽|脚凳|踏脚/;

/** scene items that are bar stools: a chair at a counter in the photo binds to these only */
export const BAR_STOOL = /bar stool|bar chair|counter stool|barstool|吧台凳|吧椅|高脚凳/;

export function itemText(f: FurnitureItem) {
  const kind = f.source === 'appliance' ? applianceDef(f.catalogId)?.kind ?? '' : '';
  return { text: `${f.type} ${f.name} ${f.variant ?? ''}`.toLowerCase(), kind };
}

/**
 * Kinds of "other furniture" a model class can name, and the scene items
 * each one fits. A class with no entry here (a TV, a fridge…) is not bound.
 */
const FURNITURE_KINDS: { key: string; cls: RegExp; name: string; items: RegExp }[] = [
  { key: 'shelf', cls: /shelf|bookcase/, get name() { return t('ref.kind.shelf'); }, items: /bookcase|bookshelf|shelving|shelf|书架|置物架/ },
];

/** the "other furniture" kind a model class names, e.g. shelf → 书架 */
export function furnitureKind(cls: string) {
  return FURNITURE_KINDS.find((k) => k.cls.test(cls.toLowerCase()));
}

export function suggestTargets(label: RegionLabel, furniture: FurnitureItem[], cls?: string): BindingTarget[] {
  if (label === 'floor') return [{ kind: 'floor' }];
  if (label === 'wall') return [{ kind: 'walls' }];
  if (label === 'furniture') {
    const k = cls ? furnitureKind(cls) : undefined;
    return k ? furniture.filter((f) => k.items.test(itemText(f).text)).map((f) => ({ kind: 'furniture', id: f.id, slots: 'main' })) : [];
  }
  const re = PATTERNS[label];
  const kre = KIND[label];
  if (!re && !kre) return [];
  const out: BindingTarget[] = [];
  // the photo told a bar stool from a chair: keep the two apart
  const bar = label === 'chair' && cls ? BAR_STOOL.test(cls.toLowerCase()) : null;
  for (const f of furniture) {
    const { text, kind } = itemText(f);
    const hay = label === 'glass' ? f.type.toLowerCase() : text;
    if (bar !== null && BAR_STOOL.test(`${text} ${kind.toLowerCase()}`) !== bar) continue;
    if (label === 'chair' && (NOT_A_SEAT.test(text) || /halltree/i.test(kind))) continue;
    if ((re && re.test(hay)) || (kre && kind && kre.test(kind))) out.push({ kind: 'furniture', id: f.id, slots: label === 'countertop' ? 'top' : 'main' });
  }
  return out;
}

/** labels in the order an item's name is tested: the more specific first */
const ITEM_ORDER: RegionLabel[] = ['sofa', 'bed', 'rug', 'countertop', 'table', 'cabinet', 'chair', 'glass'];

/** the region type a target stands for: a bar counter is a countertop, a wardrobe a cabinet… */
export function labelOfTarget(t: BindingTarget, furniture: FurnitureItem[]): RegionLabel {
  if (t.kind === 'floor') return 'floor';
  if (t.kind === 'walls') return 'wall';
  const f = furniture.find((x) => x.id === t.id);
  if (!f) return 'furniture';
  const { text, kind } = itemText(f);
  for (const l of ITEM_ORDER) {
    const re = PATTERNS[l];
    const kre = KIND[l];
    if (l === 'chair' && NOT_A_SEAT.test(text)) continue;
    if ((re && re.test(text)) || (kre && kind && kre.test(kind))) return l;
  }
  return 'furniture';
}

export function targetKey(t: BindingTarget) {
  return t.kind === 'furniture' ? `f:${t.id}` : t.kind;
}

export function targetName(target: BindingTarget, furniture: FurnitureItem[]) {
  if (target.kind === 'floor') return t('ref.floor');
  if (target.kind === 'walls') return t('ref.allWalls');
  const f = furniture.find((x) => x.id === target.id);
  const part = target.slots === 'top' ? t('ref.topSuffix') : Array.isArray(target.slots) ? t('ref.partsSuffix', { list: target.slots.map((s) => s + 1).join(',') }) : '';
  return f ? `${itemName(f)}${part}` : `${t('ref.deletedItem')}${part}`;
}
