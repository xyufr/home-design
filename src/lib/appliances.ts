import type { Dimensions, FurnitureItem, Vec2 } from '../types/scene';
import { pick, t } from '../i18n';

/**
 * Common household appliances. Not catalogue products: generic models drawn
 * from simple shapes (components/Appliance3D) at typical real sizes, so they
 * need no download and carry no third-party licence.
 */
export type ApplianceKind =
  | 'tv' | 'tvWall' | 'fridge' | 'fridgeSxs' | 'washer' | 'dryer' | 'dishwasher' | 'oven'
  | 'cooktop' | 'microwave' | 'hood' | 'ac' | 'acTower' | 'waterHeater' | 'radiator' | 'robot'
  | 'barCounter' | 'wallCabinet' | 'baseCabinet' | 'wallShelves' | 'slidingWardrobe' | 'gatelegCabinet' | 'shakerCabinet' | 'hallTree' | 'bonsai' | 'monstera' | 'snakePlant' | 'fiddleFig' | 'arecaPalm' | 'bathtub' | 'shower' | 'vanity' | 'toilet' | 'pictureFrame' | 'wallMirror' | 'wallClock' | 'wallPlant' | 'wallLamp' | 'galleryFrames' | 'decorShelf' | 'macrame' | 'wallBaskets';

/** 'other', 'furniture', 'plants' and 'wallDecor' items (fittings, furniture, potted plants, wall art) live in the 其他 tab */
export type ApplianceGroup = 'living' | 'kitchen' | 'laundry' | 'climate' | 'other' | 'furniture' | 'plants' | 'wallDecor';

export interface ApplianceDef {
  id: string;
  kind: ApplianceKind;
  group: ApplianceGroup;
  /** Chinese name: the name placed items store (scenes keep it as saved) */
  name: string;
  /** English name shown when the UI is in English */
  nameEn: string;
  /** French name shown when the UI is in French */
  nameFr: string;
  /** short English type, kept for search and the plan label */
  type: string;
  dims: Dimensions;
  /** metres above the floor (wall-mounted / worktop items) */
  elevation: number;
  /** main body colour */
  color: string;
  /** cabinets: default number of doors (the user can change it) */
  doors?: number;
  /** shelving: default number of shelf boards (the user can change it) */
  shelves?: number;
}

export const MAX_SHELVES = 8;

/** shelf count of a placed shelving item, or null for items without shelves to choose */
export function shelfCount(def: ApplianceDef | null, shelves: number | undefined): number | null {
  if (!def?.shelves) return null;
  return Math.max(1, Math.min(MAX_SHELVES, Math.round(shelves ?? def.shelves)));
}

export const MAX_DOORS = 4;

/** door count of a placed cabinet, or null for items without doors to choose */
export function cabinetDoors(def: ApplianceDef | null, doors: number | undefined): number | null {
  if (!def?.doors) return null;
  return Math.max(1, Math.min(MAX_DOORS, Math.round(doors ?? def.doors)));
}

const group = (id: ApplianceGroup) => ({
  id,
  get label() {
    return t(`appGroup.${id}`);
  },
});

export const APPLIANCE_GROUPS: { id: ApplianceGroup; label: string }[] = (['living', 'kitchen', 'laundry', 'climate'] as const).map(group);

export const OTHER_GROUPS: { id: ApplianceGroup; label: string }[] = (['other', 'furniture', 'plants', 'wallDecor'] as const).map(group);

/** whether an item belongs in the 其他 tab rather than 家电 */
export function isOtherGroup(def: ApplianceDef | null): boolean {
  return !!def && OTHER_GROUPS.some((g) => g.id === def.group);
}

const WHITE = '#f2f2f0';
const STEEL = '#c4c7ca';
const BLACK = '#25272b';

const d = (w: number, dp: number, h: number): Dimensions => ({ width: w / 100, depth: dp / 100, height: h / 100 });

export const APPLIANCES: ApplianceDef[] = [
  { id: 'tv-55', kind: 'tv', group: 'living', name: '电视 55"', nameEn: 'TV 55"', nameFr: 'Téléviseur 55"', type: 'TV on stand', dims: d(123, 25, 77), elevation: 0.5, color: BLACK },
  { id: 'tv-65', kind: 'tv', group: 'living', name: '电视 65"', nameEn: 'TV 65"', nameFr: 'Téléviseur 65"', type: 'TV on stand', dims: d(145, 28, 90), elevation: 0.5, color: BLACK },
  { id: 'tv-wall-75', kind: 'tvWall', group: 'living', name: '壁挂电视 75"', nameEn: 'Wall-mounted TV 75"', nameFr: 'Téléviseur mural 75"', type: 'Wall-mounted TV', dims: d(168, 6, 96), elevation: 0.85, color: BLACK },
  { id: 'robot', kind: 'robot', group: 'living', name: '扫地机器人', nameEn: 'Robot vacuum', nameFr: 'Aspirateur robot', type: 'Robot vacuum', dims: d(35, 35, 10), elevation: 0, color: '#3a3d42' },

  { id: 'fridge', kind: 'fridge', group: 'kitchen', name: '冰箱 (上下门)', nameEn: 'Fridge (top/bottom doors)', nameFr: 'Réfrigérateur (congélateur en bas)', type: 'Fridge-freezer', dims: d(60, 66, 186), elevation: 0, color: WHITE },
  { id: 'fridge-sxs', kind: 'fridgeSxs', group: 'kitchen', name: '对开门冰箱', nameEn: 'Side-by-side fridge', nameFr: 'Réfrigérateur américain', type: 'Side-by-side fridge', dims: d(91, 72, 178), elevation: 0, color: STEEL },
  { id: 'dishwasher', kind: 'dishwasher', group: 'kitchen', name: '洗碗机', nameEn: 'Dishwasher', nameFr: 'Lave-vaisselle', type: 'Dishwasher', dims: d(60, 60, 85), elevation: 0, color: WHITE },
  { id: 'oven', kind: 'oven', group: 'kitchen', name: '烤箱 (立式灶)', nameEn: 'Oven (freestanding cooker)', nameFr: 'Cuisinière (four posable)', type: 'Cooker with oven', dims: d(60, 60, 85), elevation: 0, color: STEEL },
  { id: 'cooktop', kind: 'cooktop', group: 'kitchen', name: '电磁炉', nameEn: 'Induction hob', nameFr: 'Plaque à induction', type: 'Induction hob', dims: d(59, 52, 5), elevation: 0.9, color: BLACK },
  { id: 'microwave', kind: 'microwave', group: 'kitchen', name: '微波炉', nameEn: 'Microwave', nameFr: 'Micro-ondes', type: 'Microwave', dims: d(46, 36, 26), elevation: 0.9, color: STEEL },
  { id: 'hood', kind: 'hood', group: 'kitchen', name: '抽油烟机', nameEn: 'Extractor hood', nameFr: 'Hotte aspirante', type: 'Extractor hood', dims: d(90, 50, 70), elevation: 1.55, color: STEEL },

  { id: 'washer', kind: 'washer', group: 'laundry', name: '滚筒洗衣机', nameEn: 'Front-load washer', nameFr: 'Lave-linge frontal', type: 'Washing machine', dims: d(60, 60, 85), elevation: 0, color: WHITE },
  { id: 'dryer', kind: 'dryer', group: 'laundry', name: '烘干机', nameEn: 'Tumble dryer', nameFr: 'Sèche-linge', type: 'Tumble dryer', dims: d(60, 64, 85), elevation: 0, color: WHITE },
  { id: 'water-heater', kind: 'waterHeater', group: 'laundry', name: '热水器 200 L', nameEn: 'Water heater 200 L', nameFr: 'Chauffe-eau 200 L', type: 'Water heater', dims: d(57, 57, 160), elevation: 0, color: WHITE },

  { id: 'ac', kind: 'ac', group: 'climate', name: '壁挂空调', nameEn: 'Wall AC unit', nameFr: 'Climatiseur mural', type: 'Wall AC unit', dims: d(85, 22, 29), elevation: 2.05, color: WHITE },
  { id: 'ac-tower', kind: 'acTower', group: 'climate', name: '立式空调', nameEn: 'Floor AC unit', nameFr: 'Climatiseur colonne', type: 'Floor AC unit', dims: d(50, 35, 180), elevation: 0, color: WHITE },
  { id: 'bar-counter', kind: 'barCounter', group: 'other', name: '吧台', nameEn: 'Bar counter', nameFr: 'Comptoir de bar', type: 'Bar counter / half wall', dims: d(150, 60, 95), elevation: 0, color: '#f1f0ec' },
  { id: 'wall-cabinet-glass', kind: 'wallCabinet', group: 'other', name: '上柜 (磨砂玻璃门)', nameEn: 'Wall cabinet (frosted glass doors)', nameFr: 'Élément mural (portes en verre dépoli)', type: 'Wall cabinet, 2 frosted glass doors', dims: d(80, 35, 70), elevation: 1.45, color: '#d6d9dc', doors: 2 },
  { id: 'base-cabinet', kind: 'baseCabinet', group: 'other', name: '底柜 (抽屉+门)', nameEn: 'Base cabinet (drawer + door)', nameFr: 'Élément bas (tiroir + porte)', type: 'Base cabinet with drawer and door', dims: d(60, 62, 90), elevation: 0, color: '#c68d4e', doors: 1 },
  { id: 'wall-shelves', kind: 'wallShelves', group: 'other', name: '墙面层架', nameEn: 'Wall shelving', nameFr: 'Étagères murales', type: 'Wall-mounted shelving on rails', dims: d(80, 38, 180), elevation: 0, color: '#f4f3ef', shelves: 4 },
  { id: 'sliding-wardrobe', kind: 'slidingWardrobe', group: 'other', name: '墙柜 (推拉门)', nameEn: 'Built-in wardrobe (sliding doors)', nameFr: 'Placard intégré (portes coulissantes)', type: 'Built-in wardrobe, floral sliding doors', dims: d(240, 65, 248), elevation: 0, color: '#f6f5f2', doors: 3 },
  { id: 'gateleg-cabinet', kind: 'gatelegCabinet', group: 'furniture', name: '折叠桌柜 (双翻板)', nameEn: 'Gateleg table cabinet (2 drop leaves)', nameFr: 'Table pliante à abattants (2 abattants)', type: 'Drop-leaf gateleg table, folded, solid birch', dims: d(89, 26, 74), elevation: 0, color: '#e3d0b0' },
  { id: 'shaker-cabinet', kind: 'shakerCabinet', group: 'furniture', name: '四门储物柜 (白色)', nameEn: '4-door storage cabinet (white)', nameFr: 'Armoire de rangement 4 portes (blanche)', type: 'Storage cabinet, 4 panel doors, white', dims: d(80, 40, 140), elevation: 0, color: '#f1efe9' },
  { id: 'hall-tree', kind: 'hallTree', group: 'furniture', name: '鞋凳衣帽架 (带镜)', nameEn: 'Hall tree (with mirror)', nameFr: 'Vestiaire d’entrée (avec miroir)', type: 'Hall tree: shoe bench, coat hooks, mirror', dims: d(100, 40, 183), elevation: 0, color: '#b48c60' },
  { id: 'bonsai', kind: 'bonsai', group: 'plants', name: '绿植 (人参榕盆景)', nameEn: 'Potted plant (ficus bonsai)', nameFr: 'Plante en pot (bonsaï ficus)', type: 'Ficus ginseng bonsai in black ceramic pot', dims: d(38, 32, 45), elevation: 0, color: '#1f2023' },
  { id: 'monstera', kind: 'monstera', group: 'plants', name: '绿植 (龟背竹)', nameEn: 'Potted plant (monstera)', nameFr: 'Plante en pot (monstera)', type: 'Monstera deliciosa in white ceramic pot', dims: d(75, 70, 95), elevation: 0, color: '#ece9e3' },
  { id: 'snake-plant', kind: 'snakePlant', group: 'plants', name: '绿植 (虎尾兰)', nameEn: 'Potted plant (snake plant)', nameFr: 'Plante en pot (sansevieria)', type: 'Sansevieria snake plant in stone pot', dims: d(36, 36, 80), elevation: 0, color: '#bdb8ad' },
  { id: 'fiddle-fig', kind: 'fiddleFig', group: 'plants', name: '绿植 (琴叶榕，落地)', nameEn: 'Potted plant (fiddle-leaf fig, floor)', nameFr: 'Plante en pot (ficus lyrata, au sol)', type: 'Fiddle-leaf fig tree in woven basket', dims: d(60, 55, 165), elevation: 0, color: '#c4a273' },
  { id: 'areca-palm', kind: 'arecaPalm', group: 'plants', name: '绿植 (散尾葵)', nameEn: 'Potted plant (areca palm)', nameFr: 'Plante en pot (palmier areca)', type: 'Areca palm in dark grey pot', dims: d(90, 90, 150), elevation: 0, color: '#3b3c3f' },
  { id: 'wall-plant', kind: 'wallPlant', group: 'plants', name: '壁挂绿植 (垂吊)', nameEn: 'Wall planter (trailing)', nameFr: 'Jardinière murale (retombante)', type: 'Wall planter with trailing plant', dims: d(40, 20, 70), elevation: 1.1, color: '#ece9e2' },
  { id: 'bathtub', kind: 'bathtub', group: 'other', name: '浴缸 (嵌入式，瓷砖面板)', nameEn: 'Bathtub (built-in, tiled panel)', nameFr: 'Baignoire (encastrée, tablier carrelé)', type: 'Built-in bathtub, tiled front panel', dims: d(170, 70, 56), elevation: 0, color: '#f7f6f2' },
  { id: 'vanity', kind: 'vanity', group: 'other', name: '洗漱台 (台盆+双抽屉)', nameEn: 'Vanity (basin + 2 drawers)', nameFr: 'Meuble vasque (vasque + 2 tiroirs)', type: 'Bathroom vanity, basin top, 2 drawers', dims: d(60, 46, 85), elevation: 0, color: '#f4f4f2' },
  { id: 'picture-frame', kind: 'pictureFrame', group: 'wallDecor', name: '画框 (油画布)', nameEn: 'Picture frame (canvas)', nameFr: 'Tableau (toile)', type: 'Wall art, stretched canvas print, garden painting', dims: d(60, 3, 90), elevation: 1.05, color: '#2a2722' },
  { id: 'wall-mirror', kind: 'wallMirror', group: 'wallDecor', name: '墙面镜 (无框拼接)', nameEn: 'Wall mirror (frameless, tiled)', nameFr: 'Miroir mural (sans cadre, en carreaux)', type: 'Frameless wall mirror, 2 stacked tiles', dims: d(50, 2.5, 100), elevation: 0.75, color: '#ffffff' },
  { id: 'wall-clock', kind: 'wallClock', group: 'wallDecor', name: '挂钟 (圆形)', nameEn: 'Wall clock (round)', nameFr: 'Horloge murale (ronde)', type: 'Round wall clock', dims: d(30, 4.5, 30), elevation: 1.75, color: '#2b2d30' },
  { id: 'wall-lamp', kind: 'wallLamp', group: 'wallDecor', name: '壁灯 (布艺灯罩)', nameEn: 'Wall lamp (fabric shade)', nameFr: 'Applique murale (abat-jour en tissu)', type: 'Wall lamp, brass arm, fabric shade', dims: d(22, 25, 30), elevation: 1.5, color: '#efe4cf' },
  { id: 'gallery-frames', kind: 'galleryFrames', group: 'wallDecor', name: '照片墙 (三联相框)', nameEn: 'Gallery wall (3 frames)', nameFr: 'Mur de cadres (3 cadres)', type: 'Wall art, set of 3 framed prints', dims: d(120, 3, 50), elevation: 1.3, color: '#1f1f21' },
  { id: 'decor-shelf', kind: 'decorShelf', group: 'wallDecor', name: '装饰搁板 (带摆件)', nameEn: 'Decor shelf (with ornaments)', nameFr: 'Étagère déco (avec objets)', type: 'Floating wall shelf with books, vase and plant', dims: d(80, 20, 32), elevation: 1.4, color: '#b98a5a' },
  { id: 'macrame', kind: 'macrame', group: 'wallDecor', name: '编织挂毯 (流苏)', nameEn: 'Macrame wall hanging', nameFr: 'Tenture murale en macramé', type: 'Macrame wall hanging on a wooden rod', dims: d(50, 3, 80), elevation: 1.2, color: '#a97c50' },
  { id: 'wall-baskets', kind: 'wallBaskets', group: 'wallDecor', name: '藤编挂盘 (三件套)', nameEn: 'Rattan wall baskets (set of 3)', nameFr: 'Paniers muraux en rotin (lot de 3)', type: 'Wall decor, 3 round woven rattan baskets', dims: d(90, 5, 60), elevation: 1.3, color: '#c79d63' },
  { id: 'shower', kind: 'shower', group: 'other', name: '淋浴 (玻璃隔断)', nameEn: 'Shower (glass enclosure)', nameFr: 'Douche (paroi en verre)', type: 'Corner shower: tray, glass screens, rain head', dims: d(90, 90, 200), elevation: 0, color: '#f4f3ef' },
  { id: 'toilet', kind: 'toilet', group: 'other', name: '马桶 (连体水箱)', nameEn: 'Toilet (close-coupled)', nameFr: 'WC (réservoir attenant)', type: 'Close-coupled toilet with cistern', dims: d(37, 66, 80), elevation: 0, color: '#f3f1ec' },
  { id: 'radiator', kind: 'radiator', group: 'climate', name: '暖气片', nameEn: 'Radiator', nameFr: 'Radiateur', type: 'Radiator', dims: d(80, 10, 60), elevation: 0.15, color: WHITE },
];

export const APPLIANCE_PREFIX = 'appliance:';

export function applianceDef(catalogId: string): ApplianceDef | null {
  const id = catalogId.startsWith(APPLIANCE_PREFIX) ? catalogId.slice(APPLIANCE_PREFIX.length) : catalogId;
  return APPLIANCES.find((a) => a.id === id) ?? null;
}

/** an appliance's name in the current UI language */
export function applianceName(a: ApplianceDef): string {
  return pick(a.nameEn, a.name, a.nameFr);
}

/**
 * The name to show for a placed item. Built-in appliances store their Chinese
 * name (as scenes always have), so while that name is unchanged it is shown
 * in the current language; any other name is the user's or IKEA's and is shown as is.
 */
export function itemName(f: Pick<FurnitureItem, 'name' | 'catalogId' | 'source' | 'label'>): string {
  if (f.label?.trim()) return f.label.trim();
  if (f.source !== 'appliance') return f.name;
  const def = applianceDef(f.catalogId);
  return def && (f.name === def.name || f.name === def.nameEn || f.name === def.nameFr) ? applianceName(def) : f.name;
}

export function furnitureFromAppliance(a: ApplianceDef, position: Vec2): Omit<FurnitureItem, 'id'> {
  return {
    catalogId: APPLIANCE_PREFIX + a.id,
    name: a.name,
    type: a.type,
    dims: { ...a.dims },
    position,
    rotation: 0,
    elevation: a.elevation,
    source: 'appliance',
    color: a.color,
    ...(a.doors ? { doors: a.doors } : {}),
    ...(a.shelves ? { shelves: a.shelves } : {}),
  };
}
