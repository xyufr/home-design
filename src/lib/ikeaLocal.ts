import { isDesignItem, type CatalogItem } from './catalog';

/**
 * Which IKEA items get a copy of their 3D model and photo on our own server
 * (public/ikea/, downloaded by scripts/fetch-ikea.mjs at deploy time).
 * Everything else is still fetched from Hugging Face on demand.
 *
 * The budget is in files: each kept item costs its model, plus its photo.
 * Items are kept in this order until the budget is spent:
 *   1. one item per product (name + type), so every product can be placed;
 *   2. then the product's other sizes.
 * Colour variants of the same size are not kept: one is enough to plan with.
 */
export const LOCAL_FILE_BUDGET = 5000;

/** top-level categories not kept locally */
const SKIP_TOP = new Set(['od001', 'hs001', 'st007', 'pp001']);
/** sub-categories not kept locally: office and café furniture */
const SKIP_SUB = new Set(['47068', '54173', '700424', '19141']);
const SKIP_TYPE = /\b(?:conference|lighting|strip|café|cafe)\b/i;

const cm = (m: number) => Math.round(m * 100);
const sizeKey = (it: CatalogItem) => `${it.name}|${it.type}|${cm(it.dims.width)}x${cm(it.dims.depth)}x${cm(it.dims.height)}`.toLowerCase();
const productKey = (it: CatalogItem) => `${it.name}|${it.type}`.toLowerCase();

/** better representative first: has a photo, real dimensions, then article number */
const rank = (a: CatalogItem, b: CatalogItem) =>
  Number(!a.imagePath) - Number(!b.imagePath) ||
  Number(a.dimsEstimated) - Number(b.dimsEstimated) ||
  Number(a.inferred) - Number(b.inferred) ||
  a.id.localeCompare(b.id);

export function isLocalCandidate(it: CatalogItem): boolean {
  if (!isDesignItem(it)) return false;
  if (SKIP_TOP.has(it.categoryPath[0]) || it.categoryPath.some((c) => SKIP_SUB.has(c))) return false;
  return !SKIP_TYPE.test(it.type);
}

export function selectLocalItems(items: CatalogItem[], budget = LOCAL_FILE_BUDGET): CatalogItem[] {
  // one representative per size
  const bySize = new Map<string, CatalogItem>();
  for (const it of [...items].filter(isLocalCandidate).sort(rank)) {
    const k = sizeKey(it);
    if (!bySize.has(k)) bySize.set(k, it);
  }
  const sizes = [...bySize.values()].sort(rank);
  const seen = new Set<string>();
  const first: CatalogItem[] = [];
  const rest: CatalogItem[] = [];
  for (const it of sizes) {
    const k = productKey(it);
    (seen.has(k) ? rest : first).push(it);
    seen.add(k);
  }
  const kept: CatalogItem[] = [];
  let files = 0;
  for (const it of [...first, ...rest]) {
    const cost = 1 + (it.imagePath ? 1 : 0);
    if (files + cost > budget) continue;
    kept.push(it);
    files += cost;
  }
  return kept.sort((a, b) => a.id.localeCompare(b.id));
}
