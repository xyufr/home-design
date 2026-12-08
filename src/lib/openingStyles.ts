import type { Opening, OpeningStyle, OpeningType, Scene, Vec2, Wall } from '../types/scene';
import { clampOpeningOffset, projectOnSegment, wallLength } from './geometry';
import { t } from '../i18n';

export interface OpeningStyleDef {
  style: OpeningStyle;
  type: OpeningType;
  label: string;
  /** default size, metres */
  width: number;
  height: number;
  sill: number;
}

/** Door and window styles offered in the library, with sensible default sizes. */
export const OPENING_STYLES: OpeningStyleDef[] = [
  { style: 'single', type: 'door', get label() { return t('opening.single'); }, width: 0.9, height: 2.1, sill: 0 },
  { style: 'glazed', type: 'door', get label() { return t('opening.glazed'); }, width: 0.9, height: 2.1, sill: 0 },
  { style: 'french', type: 'door', get label() { return t('opening.french'); }, width: 1.4, height: 2.15, sill: 0 },
  { style: 'double', type: 'door', get label() { return t('opening.double'); }, width: 1.4, height: 2.1, sill: 0 },
  { style: 'bifold', type: 'door', get label() { return t('opening.bifold'); }, width: 1.6, height: 2.1, sill: 0 },
  { style: 'sliding', type: 'door', get label() { return t('opening.sliding'); }, width: 1.8, height: 2.15, sill: 0 },
  { style: 'sash', type: 'window', get label() { return t('opening.sash'); }, width: 0.8, height: 1.3, sill: 0.9 },
  { style: 'casement2', type: 'window', get label() { return t('opening.casement2'); }, width: 1.2, height: 1.3, sill: 0.9 },
];

export const DEFAULT_STYLE: Record<OpeningType, OpeningStyle> = { door: 'single', window: 'casement2' };

export function styleDef(style: OpeningStyle): OpeningStyleDef {
  return OPENING_STYLES.find((s) => s.style === style) ?? OPENING_STYLES[0];
}

/** The style of an opening, falling back to its type's default (older projects have none). */
export function openingStyle(o: Pick<Opening, 'type' | 'style'>): OpeningStyle {
  const s = o.style && styleDef(o.style);
  return s && s.type === o.type ? s.style : DEFAULT_STYLE[o.type];
}

/** Two-leaf doors swing (or slide / fold) from both jambs. */
export function isDoubleLeaf(style: OpeningStyle) {
  return style === 'french' || style === 'double' || style === 'bifold' || style === 'sliding';
}

const GAP = 0.05; // minimum wall between two openings, m

/**
 * Centre position for an opening of `width` on `wall` closest to `desired`
 * that keeps clear of the wall ends and of `others` (openings on the same
 * wall). null when no free stretch is wide enough.
 */
/** stretches of `wall` (offset ranges, m) left free beside `others`, each kept GAP clear of them */
function freeStretches(wall: Wall, others: Pick<Opening, 'offset' | 'width'>[]): [number, number][] {
  const L = wallLength(wall);
  const busy = others.map((o) => [o.offset - o.width / 2 - GAP, o.offset + o.width / 2 + GAP]).sort((a, b) => a[0] - b[0]);
  const free: [number, number][] = [];
  let cursor = 0;
  for (const [a, b] of busy) {
    if (a > cursor) free.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < L) free.push([cursor, L]);
  return free;
}

export function freeOffset(width: number, desired: number, wall: Wall, others: Pick<Opening, 'offset' | 'width'>[]): number | null {
  let best: number | null = null;
  for (const [a, b] of freeStretches(wall, others)) {
    if (b - a < width - 1e-6) continue;
    const c = Math.min(Math.max(desired, a + width / 2), b - width / 2);
    if (best === null || Math.abs(c - desired) < Math.abs(best - desired)) best = c;
  }
  return best;
}

/** narrowest opening worth placing when a gap is too small for the style's own width, m */
export const MIN_OPENING_WIDTH: Record<OpeningType, number> = { door: 0.5, window: 0.3 };

/** the free stretch nearest `desired` that still takes `min`, or null */
function nearestStretch(wall: Wall, others: Pick<Opening, 'offset' | 'width'>[], desired: number, min: number): [number, number] | null {
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (const st of freeStretches(wall, others)) {
    if (st[1] - st[0] < min - 1e-6) continue;
    const d = desired < st[0] ? st[0] - desired : desired > st[1] ? desired - st[1] : 0;
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) < 1e-9 && best && st[1] - st[0] > best[1] - best[0])) {
      best = st;
      bestD = d;
    }
  }
  return best;
}

/**
 * A new opening of `style` on `wall`, centred as close to `along` (metres from
 * wall.a) as fits beside the wall's `others`. It goes in the free gap `along`
 * falls in, narrowed to it if needed (down to MIN_OPENING_WIDTH); aimed at a
 * joint or another opening, it slides to the nearest gap. Wider than the
 * wall → shrunk to the wall length. null when no gap is even MIN wide.
 */
export function openingFromStyle(style: OpeningStyle, wall: Wall, along: number, others: Pick<Opening, 'offset' | 'width'>[] = []): Omit<Opening, 'id'> | null {
  const def = styleDef(style);
  let width = Math.min(def.width, wallLength(wall));
  let offset: number | null;
  const min = MIN_OPENING_WIDTH[def.type];
  const here = others.length ? freeStretches(wall, others).find(([a, b]) => along >= a - 1e-9 && along <= b + 1e-9) : null;
  if (!others.length) offset = clampOpeningOffset({ width }, along, wall);
  else if (here && here[1] - here[0] >= min - 1e-6) {
    // the gap that was aimed at wins, narrowed if it is smaller than the style (e.g. between two T-joints)
    width = Math.min(width, here[1] - here[0]);
    offset = Math.min(Math.max(along, here[0] + width / 2), here[1] - width / 2);
  } else {
    // aimed at a joint or another opening: slide to the nearest gap, narrowing into it if none takes the full width
    offset = freeOffset(width, along, wall, others);
    if (offset === null) {
      const st = nearestStretch(wall, others, along, min);
      if (!st) return null;
      width = Math.min(width, st[1] - st[0]);
      offset = Math.min(Math.max(along, st[0] + width / 2), st[1] - width / 2);
    }
  }
  return {
    wallId: wall.id,
    type: def.type,
    style: def.style,
    width,
    height: def.height,
    sill: def.sill,
    ...(def.type === 'door' ? { swing: 1 as const } : {}),
    offset,
  };
}

/** Patch that swaps an existing opening to another style, keeping its position. */
export function restyle(o: Opening, style: OpeningStyle): Partial<Opening> {
  const def = styleDef(style);
  const sameType = def.type === o.type;
  return {
    type: def.type,
    style: def.style,
    // keep a size the user tuned unless the kind of opening changes
    width: sameType && !isDoubleLeaf(style) === !isDoubleLeaf(openingStyle(o)) ? o.width : def.width,
    height: sameType ? o.height : def.height,
    sill: sameType ? o.sill : def.sill,
    swing: def.type === 'door' ? o.swing ?? 1 : undefined,
  };
}

/** The wall closest to plan point `p` (within `maxDist`), and how far along it `p` lies. */
export function nearestWallHit(p: Vec2, walls: Wall[], maxDist: number): { wall: Wall; along: number; distance: number } | null {
  let best: { wall: Wall; along: number; distance: number } | null = null;
  for (const w of walls) {
    const r = projectOnSegment(p, w.a, w.b);
    if (r.distance < maxDist && (!best || r.distance < best.distance)) best = { wall: w, along: r.t * wallLength(w), distance: r.distance };
  }
  return best;
}

/**
 * What already occupies `wallId`, as offset/width stretches: its openings
 * (except `exceptId`) and the joints where another wall meets it mid-length.
 */
export function wallOpenings(scene: Pick<Scene, 'openings' | 'walls'>, wallId: string, exceptId?: string): Pick<Opening, 'offset' | 'width'>[] {
  const busy: Pick<Opening, 'offset' | 'width'>[] = scene.openings.filter((o) => o.wallId === wallId && o.id !== exceptId);
  const wall = scene.walls.find((w) => w.id === wallId);
  if (!wall) return busy;
  const L = wallLength(wall);
  for (const other of scene.walls) {
    if (other.id === wallId) continue;
    for (const end of [other.a, other.b]) {
      const r = projectOnSegment(end, wall.a, wall.b);
      const along = r.t * L;
      // a T-joint: the other wall ends on this one, away from its corners
      if (r.distance <= wall.thickness / 2 + 0.02 && along > 0.05 && along < L - 0.05) busy.push({ offset: along, width: other.thickness });
    }
  }
  return busy;
}
