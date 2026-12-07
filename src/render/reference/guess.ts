import type { LibraryMaterial, MaterialClass } from '../materials/types';
import { hsvOf } from './features';
import type { MaterialCandidate, MaterialGuess, RegionFeatures, RegionLabel } from './types';
import { t } from '../../i18n';

/**
 * Material type of a photo region, and the CC0 library materials that fit it.
 *
 * The region's label gives a prior (a sofa is fabric or leather, a floor is
 * wood, stone or tile…); the measured features move it: grain → wood, gloss
 * → leather / lacquer / ceramic / metal, matte fine texture → fabric. An
 * optional browser AI vote (CLIP zero-shot, see segment.worker.ts) is mixed in
 * when the user runs it.
 */
const CLASSES: MaterialClass[] = ['fabric', 'leather', 'wood', 'veneer', 'painted', 'plastic', 'metal', 'steel', 'glass', 'stone', 'ceramic'];

const PRIOR: Record<RegionLabel, Partial<Record<MaterialClass, number>>> = {
  sofa: { fabric: 0.7, leather: 0.3 },
  bed: { fabric: 0.8, wood: 0.1, veneer: 0.1 },
  rug: { fabric: 1 },
  floor: { wood: 0.4, veneer: 0.1, stone: 0.25, ceramic: 0.25 },
  wall: { painted: 0.85, stone: 0.05, ceramic: 0.1 },
  cabinet: { painted: 0.45, veneer: 0.25, wood: 0.15, steel: 0.05, plastic: 0.1 },
  countertop: { stone: 0.6, wood: 0.2, steel: 0.1, ceramic: 0.1 },
  glass: { glass: 1 },
  table: { wood: 0.4, veneer: 0.2, stone: 0.15, glass: 0.1, painted: 0.15 },
  chair: { wood: 0.3, fabric: 0.25, plastic: 0.2, metal: 0.15, leather: 0.1 },
  furniture: { wood: 0.2, veneer: 0.1, painted: 0.2, fabric: 0.2, metal: 0.1, plastic: 0.1, leather: 0.05, stone: 0.05 },
};

export function guessMaterial(f: RegionFeatures, label: RegionLabel, ai?: Partial<Record<MaterialClass, number>>): MaterialGuess {
  const prior = PRIOR[label];
  const gloss = Math.min(1, f.highlights * 14);
  const grain = f.directionality;
  const hsv = hsvOf(f.albedo);
  const woodHue = hsv.h >= 15 && hsv.h <= 50 && hsv.s > 0.2 && hsv.v > 0.12;
  const why: string[] = [];
  const score = new Map<MaterialClass, number>();
  for (const c of CLASSES) {
    let s = prior[c] ?? 0.01;
    switch (c) {
      case 'wood':
      case 'veneer':
        s *= 1 + 3 * Math.max(0, grain - 0.15);
        if (woodHue) s *= 1.6;
        break;
      case 'fabric':
        s *= (1 - 0.8 * gloss) * (1 + 2 * Math.min(0.3, f.fineContrast)) * (1 - 0.6 * Math.max(0, grain - 0.35));
        break;
      case 'leather':
        s *= 0.6 + 2.2 * gloss;
        break;
      case 'painted':
        s *= (1 - 0.7 * Math.max(0, grain - 0.25)) * (f.fineContrast < 0.08 ? 1.5 : 0.8);
        break;
      case 'plastic':
        s *= f.fineContrast < 0.06 ? 1.3 : 0.7;
        break;
      case 'stone':
        s *= (f.coarseContrast > 0.08 ? 1.5 : 0.9) * (1 + gloss);
        break;
      case 'ceramic':
        s *= (0.8 + 1.6 * gloss) * (f.fineContrast < 0.08 ? 1.2 : 0.8);
        break;
      case 'metal':
      case 'steel':
        s *= 0.3 + 3 * f.metalness;
        if (c === 'steel') s *= 1 + grain;
        break;
      case 'glass':
        break;
    }
    if (ai?.[c] !== undefined) s = 0.5 * s + 0.5 * ai[c]! * (prior[c] !== undefined ? 1 : 0.5);
    score.set(c, s);
  }
  const total = [...score.values()].reduce((a, b) => a + b, 0) || 1;
  const scores = CLASSES.map((cls) => ({ cls, score: Math.round((score.get(cls)! / total) * 1000) / 1000 })).sort((a, b) => b.score - a.score);
  const best = scores[0];
  // saved with the binding as language-neutral tokens; guessReasonText() words them
  if (label !== 'furniture') why.push('region');
  if (grain > 0.3) why.push(`grain=${Math.round(grain * 100)}`);
  if (gloss > 0.25) why.push('gloss');
  else if (gloss < 0.05) why.push('matte');
  if (woodHue) why.push('wood');
  if (f.metalness > 0.3) why.push('metal');
  if (ai) why.push('ai');
  return { cls: best.cls, confidence: best.score, scores, reason: why.join(' ') };
}

/** colour and texture statistics of a library material, measured once from its colour map */
export interface LibraryStats {
  id: string;
  lab: [number, number, number];
  fineContrast: number;
  coarseContrast: number;
  directionality: number;
  roughness: number;
}

/**
 * Ranks library materials for a region: material class first (from the guess),
 * then lightness / hue, texture and gloss. The colour itself is transferred
 * separately, so it weighs less than the class and the texture.
 */
export function matchLibrary(f: RegionFeatures, guess: MaterialGuess, library: LibraryMaterial[], stats: Map<string, LibraryStats>): MaterialCandidate[] {
  const classScore = new Map(guess.scores.map((s) => [s.cls, s.score]));
  const out: MaterialCandidate[] = [];
  for (const m of library) {
    const cs = classScore.get(m.class) ?? 0;
    if (cs < 0.02) continue;
    const st = stats.get(m.id);
    const rough = (m.params.roughness[0] + m.params.roughness[1]) / 2;
    let sim = Math.exp(-Math.abs(rough - f.roughness) / 0.35);
    if (st) {
      const dL = Math.abs(st.lab[0] - f.lab[0]);
      const dC = Math.hypot(st.lab[1] - f.lab[1], st.lab[2] - f.lab[2]);
      // wood and stone: the species / stone is mostly told apart by lightness and hue
      const colourMatters = m.class === 'wood' || m.class === 'veneer' || m.class === 'stone';
      const colour = Math.exp(-dL / (colourMatters ? 22 : 45)) * Math.exp(-dC / (colourMatters ? 30 : 80));
      const tex = Math.exp(-Math.abs(st.directionality - f.directionality) / 0.3) * Math.exp(-Math.abs(Math.log((st.fineContrast + 0.01) / (f.fineContrast + 0.01))) / 1.2);
      sim = 0.35 * sim + 0.3 * colour + 0.35 * tex;
    }
    out.push({ id: m.id, score: Math.round((0.6 * cs + 0.4 * cs * sim * 2) * 1000) / 1000 });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}

const GUESS_TOKENS = ['gloss', 'matte', 'wood', 'metal', 'ai'] as const;

/** a guess's reason in the UI language (reasons saved before it was tokenised are shown as they are) */
export function guessReasonText(reason: string): string {
  const tokens = reason.split(' ').filter(Boolean);
  if (!tokens.every((k) => k === 'region' || k.startsWith('grain=') || (GUESS_TOKENS as readonly string[]).includes(k))) return reason;
  const parts = tokens.flatMap((k) =>
    k === 'region' ? [] : k.startsWith('grain=') ? [t('ref.guess.grain', { n: k.slice(6) })] : [t(`ref.guess.${k as (typeof GUESS_TOKENS)[number]}`)],
  );
  const list = parts.length ? parts.reduce((a, b) => t('ref.list', { a, b })) : t('ref.guess.colour');
  return `${tokens.includes('region') ? t('ref.guess.region') : ''}${list}`;
}
