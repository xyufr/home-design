import { cacheDb } from './db';
import type { Dimensions } from '../types/scene';

/**
 * IKEA furniture catalog from the Hugging Face dataset T-K-233/ikea-furniture.
 *
 * Layout (inspected at commit DATASET_REVISION, snapshot 2026-10-28):
 *   data/manifest.json        columns, categories (path → name, count), chunk names
 *   data/catalog-{0..7}.json  arrays of rows in the manifest's column order (~1.9 MB each)
 *   raw/<id[0:2]>/<id>/model.glb   Draco-compressed GLB, WebP textures
 *   thumbnails/<h[0:2]>/<h>.jpg     product photos
 *
 * Models are in metres, Y-up, origin at the bottom centre of the footprint.
 * Catalog dimensions are product dimensions and may differ from mesh bounds.
 *
 * LICENCE: the dataset README states it "does not grant a new license to the
 * source assets" — names, photos and models remain IKEA's. The app therefore
 * only fetches metadata by default; models/photos are fetched one at a time,
 * on demand, only after the user opts in (see prefsStore.remoteIkeaAssets).
 * Files this site hosts itself under /ikea/ load either way (isHosted, useIkeaAsset).
 */
export const DATASET_REPO = 'T-K-233/ikea-furniture';
/** pinned commit so URLs, hashes and geometry stay consistent */
export const DATASET_REVISION = 'a6dea1bba516ec9ce963a56fbe21f8a5741da17d';
export const DATASET_BASE = `https://huggingface.co/datasets/${DATASET_REPO}/resolve/${DATASET_REVISION}`;

export interface CatalogCategory {
  path: string[];
  name: string;
  count: number;
}

export interface Manifest {
  version: number;
  total: number;
  snapshot: string;
  chunks: string[];
  columns: string[];
  categories: CatalogCategory[];
}

export interface CatalogItem {
  id: string;
  name: string;
  type: string;
  categoryPath: string[];
  variant: string;
  imagePath: string | null;
  bytes: number;
  hash: string;
  rawDimensions: Record<string, number>;
  dims: Dimensions;
  /** true when width/depth/height had to be guessed */
  dimsEstimated: boolean;
  colors: string[];
  productUrl: string;
  inferred: boolean;
  /** pre-lowercased text used for search */
  haystack: string;
  /** cached result of isDesignItem() computed once at parse time */
  isDesign?: boolean;
}

/**
 * Part of the dataset is deployed with the site under /ikea/ (see
 * scripts/fetch-ikea.mjs): the whole catalog, plus the models and photos of
 * the items picked in ikeaLocal.ts. /ikea/local.json lists them. Dataset URLs
 * stay the canonical form in scenes and in the IndexedDB cache; only where
 * a file is downloaded from changes. Anything not listed comes from Hugging Face.
 */
export const LOCAL_BASE = '/ikea';

export interface LocalIndex {
  revision: string;
  models: Set<string>;
  thumbnails: Set<string>;
}

let localIndex: LocalIndex | null = null;
let localIndexPromise: Promise<LocalIndex | null> | null = null;

/** Loads /ikea/local.json once; null when this site has no local copy. */
export function loadLocalIndex(): Promise<LocalIndex | null> {
  localIndexPromise ??= fetch(`${LOCAL_BASE}/local.json`)
    .then(async (res) => {
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
      const raw = (await res.json()) as { revision: string; models: string[]; thumbnails: string[] };
      if (raw.revision !== DATASET_REVISION) return null;
      localIndex = { revision: raw.revision, models: new Set(raw.models), thumbnails: new Set(raw.thumbnails) };
      return localIndex;
    })
    .catch(() => null);
  return localIndexPromise;
}

/** Where to download a dataset URL from, given what /ikea/local.json lists. */
export function downloadUrl(url: string, index: LocalIndex | null = localIndex): string {
  if (!index || !url.startsWith(DATASET_BASE + '/')) return url;
  const path = url.slice(DATASET_BASE.length + 1);
  const local = `${LOCAL_BASE}/${path}`;
  if (path.startsWith('data/')) return local;
  const model = /^raw\/[^/]+\/([^/]+)\/model\.glb$/.exec(path);
  if (model) return index.models.has(model[1]) ? local : url;
  return index.thumbnails.has('/' + path) ? local : url;
}

/** true when the site serves this dataset file itself (/ikea/), so it loads without the remote option */
export function isHosted(url: string | null | undefined, index: LocalIndex | null = localIndex): boolean {
  return !!url && !!index && downloadUrl(url, index).startsWith(LOCAL_BASE + '/');
}

export const modelUrl = (id: string) => `${DATASET_BASE}/raw/${id.slice(0, 2)}/${id}/model.glb`;
export const thumbnailUrl = (path: string | null) => (path ? `${DATASET_BASE}${path}` : null);

/** Rewrite any IKEA locale product URL to IKEA France (fr/fr). */
export function ikeaFranceUrl(productUrl: string | undefined, id: string): string {
  if (productUrl && /ikea\.com\/[a-z]{2}\/[a-z]{2}\//.test(productUrl)) {
    return productUrl.replace(/ikea\.com\/[a-z]{2}\/[a-z]{2}\//, 'ikea.com/fr/fr/');
  }
  return `https://www.ikea.com/fr/fr/search/?q=${encodeURIComponent(id)}`;
}

/** IKEA article numbers are displayed as 000.000.00 */
export const formatArticle = (id: string) =>
  /^\d{8}$/.test(id) ? `${id.slice(0, 3)}.${id.slice(3, 6)}.${id.slice(6)}` : id;

const FALLBACK = 0.5;

export function normaliseDimensions(raw: Record<string, number> | null | undefined): { dims: Dimensions; estimated: boolean } {
  const r = raw ?? {};
  const width = r.width ?? r.diameter ?? r.length ?? r.depth;
  const depth = r.depth ?? r.diameter ?? (r.width != null ? Math.min(r.width, FALLBACK) : undefined);
  const height = r.height;
  return {
    dims: {
      width: width ?? FALLBACK,
      depth: depth ?? width ?? FALLBACK,
      height: height ?? FALLBACK,
    },
    estimated: width == null || (r.depth == null && r.diameter == null) || height == null,
  };
}

async function fetchJson<T>(path: string, onBytes?: (n: number) => void): Promise<T> {
  const url = `${DATASET_BASE}/${path}`;
  const cached = await cacheDb.get(url).catch(() => undefined);
  if (cached && typeof cached.data === 'string') return JSON.parse(cached.data) as T;
  const res = await fetch(downloadUrl(url, await loadLocalIndex()));
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} — ${path}`);
  const text = await res.text();
  onBytes?.(text.length);
  cacheDb.put(url, text).catch(() => undefined);
  return JSON.parse(text) as T;
}

export function parseRows(manifest: Manifest, rows: unknown[][]): CatalogItem[] {
  const col = Object.fromEntries(manifest.columns.map((c, i) => [c, i])) as Record<string, number>;
  const catNames = new Map(manifest.categories.map((c) => [c.path.join('/'), c.name]));
  const idIdx = col.id;
  const nameIdx = col.name;
  const typeIdx = col.type;
  const pathIdx = col.path;
  const variantIdx = col.variant;
  const imageIdx = col.image;
  const bytesIdx = col.bytes;
  const hashIdx = col.hash;
  const dimsIdx = col.dimensions;
  const colorsIdx = col.colors;
  const urlIdx = col.productUrl;
  const inferredIdx = col.inferred;
  const out: CatalogItem[] = new Array(rows.length);
  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const raw = (r[dimsIdx] ?? {}) as Record<string, number>;
    const { dims, estimated } = normaliseDimensions(raw);
    const path = (r[pathIdx] ?? []) as string[];
    let cats = '';
    let prefix = '';
    for (let i = 0; i < path.length; i++) {
      prefix = i === 0 ? path[0] : `${prefix}/${path[i]}`;
      const cname = catNames.get(prefix);
      if (cname) cats = cats ? `${cats} ${cname}` : cname;
    }
    const item: CatalogItem = {
      id: String(r[idIdx]),
      name: String(r[nameIdx] ?? ''),
      type: String(r[typeIdx] ?? ''),
      categoryPath: path,
      variant: String(r[variantIdx] ?? ''),
      imagePath: (r[imageIdx] as string) ?? null,
      bytes: Number(r[bytesIdx] ?? 0),
      hash: String(r[hashIdx] ?? ''),
      rawDimensions: raw,
      dims,
      dimsEstimated: estimated,
      colors: (r[colorsIdx] ?? []) as string[],
      productUrl: String(r[urlIdx] ?? ''),
      inferred: Boolean(r[inferredIdx]),
      haystack: '',
    };
    item.haystack = `${item.name} ${item.type} ${item.variant} ${item.id} ${cats}`.toLowerCase();
    item.isDesign = computeIsDesignItem(item);
    out[idx] = item;
  }
  return out;
}

export interface CatalogLoadProgress {
  loadedChunks: number;
  totalChunks: number;
}

/** true when this site keeps the item's photo and 3D model itself (always true without a local copy) */
export function isLocalItem(it: CatalogItem, index: LocalIndex | null): boolean {
  return !index || (!!it.imagePath && index.thumbnails.has(it.imagePath) && index.models.has(it.id));
}

/**
 * Load manifest + all catalog chunks (metadata only, ~15 MB, cached in IndexedDB).
 * On a site with a local copy of the dataset, only items whose photo and model
 * are in it are listed: the rest would show a blank card or need Hugging Face.
 */
export async function loadCatalog(onProgress?: (p: CatalogLoadProgress, partial?: CatalogItem[]) => void, onPartial?: (items: CatalogItem[]) => void) {
  const index = await loadLocalIndex();
  const manifest = await fetchJson<Manifest>('data/manifest.json');
  const idCol = manifest.columns.indexOf('id');
  const imgCol = manifest.columns.indexOf('image');
  const canPreFilter = !!index && idCol >= 0 && imgCol >= 0;
  const items: CatalogItem[] = [];
  let loaded = 0;
  onProgress?.({ loadedChunks: 0, totalChunks: manifest.chunks.length });
  await Promise.all(
    manifest.chunks.map(async (chunk) => {
      const rows = await fetchJson<unknown[][]>(`data/${chunk}`);
      const filtered = canPreFilter
        ? rows.filter((r) => {
            const img = r[imgCol] as string | null | undefined;
            return !!img && index.thumbnails.has(img) && index.models.has(String(r[idCol]));
          })
        : rows;
      const parsed = parseRows(manifest, filtered);
      if (canPreFilter) items.push(...parsed);
      else for (const it of parsed) if (isLocalItem(it, index)) items.push(it);
      loaded++;
      const snapshot = onPartial || (onProgress && onProgress.length >= 2) ? [...items] : undefined;
      onProgress?.({ loadedChunks: loaded, totalChunks: manifest.chunks.length }, snapshot);
      if (onPartial && snapshot) onPartial(snapshot);
    }),
  );
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { manifest, items };
}

export interface CatalogQuery {
  text: string;
  /** top-level category id, e.g. "fu002"; empty = all */
  category: string;
  /** cm bounds; null = no limit */
  maxWidth: number | null;
  maxDepth: number | null;
  maxHeight: number | null;
  minWidth: number | null;
  /** hide items whose width/depth/height had to be estimated */
  onlyKnownSize: boolean;
  /** quick filter on the product type, a regular expression (case-insensitive); empty = any */
  typePattern?: string;
}

/** top-level categories with nothing to place in a room plan */
export const NON_DESIGN_CATEGORIES = new Set([
  'kt001', // Kitchenware & tableware
  'st007', // Small storage & organizers
  'he001', // Home electronics
  'hs001', // Smart home
  'hi001', // Home improvement (hardware, tools)
  'lc001', // Laundry & cleaning
  'fb001', // Food & beverages
  'pt001', // Pet products
  'wt001', // Seasonal decor
  'root', // Other products
]);

/**
 * Large pieces placed in a room plan (allow list on the product type):
 * beds, seating, tables, storage furniture, floor lamps, rugs, big mirrors…
 */
const DESIGN_TYPE = new RegExp(
  '\\b(?:' +
    [
      'bed', 'beds', 'bunk', 'day-?bed', 'sofa', 'sofa-bed', 'loveseat', 'chaise longue', 'armchair', 'recliner',
      'chair', 'chairs', 'stool', 'bench', 'footstool', 'pouffe', 'table', 'desk', 'wardrobe', 'wardrobes',
      'cabinet', 'cupboard', 'bookcase', 'shelving', 'shelf unit', 'storage combination', 'storage unit',
      'chest', 'drawer unit', 'sideboard', 'dresser', 'tv storage', 'trolley', 'kitchen island', 'island',
      'vanity', 'washstand', 'room divider', 'clothes rack', 'clothes stand', 'coat stand', 'hat stand',
      'hallway', 'crib', 'cot', 'changing table', 'high chair', 'floor lamp', 'floor/reading lamp',
      'floor uplighter', 'rug', 'mirror', 'module', 'section', 'laundry combination', 'kitchen',
      'wash-stand', 'tv unit', 'ottoman', 'sectional', 'chaise', 'nightstand', 'bedside', 'wall storage', 'utility cart', 'cart',
    ].join('|') +
    ')\\b',
  'i',
);

/** parts, accessories and add-ons, even when their names mention furniture */
const PART_TYPE = new RegExp(
  '^(?:' +
    [
      'cover', 'cushion', 'seat pad', 'chair pad', 'pad\\b', '(?:foam |spring |latex |pocket spring |futon )?mattress',
      'mattress (?:pad|protector|topper)', 'slatted', 'headboard', 'bed base', 'bed storage', 'underbed', 'bed legs?',
      'top panel', 'glass shelf', 'shelf\\b(?! unit)', 'shelves', '(?:glass |sliding |hinged |\\d-p )?doors?\\b',
      'drawer\\b(?! unit)', 'drawer front', 'front\\b', '.*\\bpanel$', 'cover panel', 'deco strip', 'legs?\\b',
      'plinth', 'handle', 'knob', 'insert', 'organi[sz]er', 'box', 'basket', '.*\\btray$', 'lamp shade', 'shade\\b',
      'rail', 'hook', 'fitting', 'castors?', 'connector', 'bracket', 'support', 'standing support', '.*worktop',
      'countertop', 'sink', 'tap\\b', 'table ?top', 'tablecloth', '.*runner', 'place mat', '.*\\bmat$', 'frame\\b',
      'underframe', 'hanging', 'clothes rail', 'lighting', '.*\\bstrip', 'cable', 'protector', 'plate',
      '.*cushion', '.*\\btoy\\b', '.*\\bdoll', '.*\\block\\b', '.*\\btap\\b', '.*organi[sz]er', '.*hinge',
      '.*(?:desk|table|work) lamp', '.*decorative light', '.*utensil',
    ].join('|') +
    ')',
  'i',
);

const MIN_SIZE = 0.4; // m: the largest real dimension must reach this
const MIN_THICK = 0.03; // m: thinner than this is a board / panel (rugs and mirrors excepted)

function computeIsDesignItem(it: CatalogItem): boolean {
  const type = it.type.trim();
  if (!DESIGN_TYPE.test(type) || PART_TYPE.test(type)) return false;
  if (NON_DESIGN_CATEGORIES.has(it.categoryPath[0]) && !/\b(?:table|desk|sofa|armchair|cabinet|bench|wardrobe|bookcase|shelving unit)\b/i.test(type)) return false;
  // judge size on the real measurements: missing ones were filled with a guess
  const raw = it.rawDimensions;
  if (raw) {
    let count = 0;
    let max = -Infinity;
    let min = Infinity;
    for (const k in raw) {
      const v = raw[k];
      if (typeof v === 'number' && v > 0) {
        count++;
        if (v > max) max = v;
        if (v < min) min = v;
      }
    }
    if (count > 0 && max < MIN_SIZE) return false;
    if (count >= 3 && min < MIN_THICK && !/\b(?:rug|mirror)\b/i.test(type)) return false;
  }
  return true;
}

/** a large piece worth placing in a room plan */
export function isDesignItem(it: CatalogItem): boolean {
  return it.isDesign ?? computeIsDesignItem(it);
}

export const emptyQuery: CatalogQuery = {
  text: '',
  category: '',
  maxWidth: null,
  maxDepth: null,
  maxHeight: null,
  minWidth: null,
  onlyKnownSize: false,
};

/**
 * Chinese words for what a piece is, as patterns on the catalogue's English
 * type (the catalogue has no Chinese text): 椅子 finds chairs, stools…
 * More specific words first; a term matches the first entry it contains.
 */
const ZH_TYPES: [RegExp, RegExp][] = [
  [/吧台凳|高脚凳|吧椅/, /bar stool|bar chair/],
  [/扶手椅|单人沙发/, /armchair/],
  [/办公椅|转椅/, /swivel chair|office chair|conference chair/],
  [/沙发床/, /sofa-bed/],
  [/沙发/, /^(?!cover)(?!.*sofa-bed).*(sofa|loveseat)/],
  [/凳/, /stool|^(?!.*(tv|storage|shoe|cushion|pad)).*bench/],
  [/椅/, /^(?!.*(cushion|pad|cover|tv |storage|shoe)).*(chair|stool|(?<!tv |storage |shoe )bench)/],
  [/书桌|电脑桌|办公桌/, /^desk/],
  [/餐桌/, /dining table/],
  [/茶几/, /coffee table/],
  [/边几|边桌/, /side table/],
  [/桌|台(?!灯)/, /^(?!.*(lamp|mirror|table ?top|cloth|runner|leg))(.*table|desk)/],
  [/衣柜/, /^wardrobe|wardrobe combination/],
  [/抽屉柜|斗柜/, /^(chest of|chest with|commode)/],
  [/电视柜/, /tv bench|tv storage|tv unit/],
  [/床头柜/, /bedside table|nightstand/],
  [/书架|书柜|置物架|搁架/, /bookcase|shelving unit|shelf/],
  [/鞋柜/, /shoe cabinet|shoe storage/],
  [/餐边柜|斗橱/, /sideboard/],
  [/柜/, /cabinet|wardrobe|sideboard|chest of|storage/],
  [/床垫/, /mattress/],
  [/床/, /^(?!.*(cover|base|slatted|linen|spread))(.*bed frame|bunk bed|loft bed|day-bed|sofa-bed|cot|bed)/],
  [/地毯/, /^rug/],
  [/灯/, /lamp|pendant|ceiling light|light/],
  [/镜/, /mirror/],
  [/窗帘/, /curtain/],
  [/植物|绿植|盆栽/, /plant/],
];

/** the type pattern a Chinese search word stands for, if any */
export function zhTypePattern(term: string): RegExp | null {
  if (!/[\u4e00-\u9fff]/.test(term)) return null;
  return ZH_TYPES.find(([zh]) => zh.test(term))?.[1] ?? null;
}

export function searchCatalog(items: CatalogItem[], q: CatalogQuery, limit = 200): { results: CatalogItem[]; total: number } {
  const terms = q.text.toLowerCase().split(/\s+/).filter(Boolean);
  const zh = terms.map((t) => (zhTypePattern(t) ? new RegExp(zhTypePattern(t)!.source, 'i') : null));
  const typeRe = q.typePattern ? new RegExp(q.typePattern, 'i') : null;
  const cm = (m: number) => m * 100;
  const results: CatalogItem[] = [];
  let total = 0;
  for (const it of items) {
    if (q.category && it.categoryPath[0] !== q.category && !it.categoryPath.includes(q.category)) continue;
    if (q.onlyKnownSize && it.dimsEstimated) continue;
    if (!isDesignItem(it)) continue;
    if (typeRe && !typeRe.test(it.type)) continue;
    if (q.maxWidth != null && cm(it.dims.width) > q.maxWidth) continue;
    if (q.minWidth != null && cm(it.dims.width) < q.minWidth) continue;
    if (q.maxDepth != null && cm(it.dims.depth) > q.maxDepth) continue;
    if (q.maxHeight != null && cm(it.dims.height) > q.maxHeight) continue;
    if (terms.length && !terms.every((t, i) => it.haystack.includes(t) || zh[i]?.test(it.type))) continue;
    total++;
    if (results.length < limit) results.push(it);
  }
  return { results, total };
}
