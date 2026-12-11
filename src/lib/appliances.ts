import type { Dimensions, FurnitureItem, Vec2 } from '../types/scene';
import { pick, t } from '../i18n';
import type { IconKind } from '../components/ProductIcon';
import { APPLIANCE_TYPES } from './applianceTypes';

/**
 * Common household appliances. Not catalogue products: generic models drawn
 * from simple shapes (components/Appliance3D) at typical real sizes, so they
 * need no download and carry no third-party licence.
 */
export type ApplianceKind =
  | 'tv' | 'tvWall' | 'monitor' | 'laptop' | 'printer' | 'smartSpeaker'
  | 'fridge' | 'fridgeSxs' | 'washer' | 'dryer' | 'dishwasher' | 'oven'
  | 'cooktop' | 'microwave' | 'hood'
  | 'coffeeMachine' | 'electricKettle' | 'toaster' | 'riceCooker' | 'airFryer' | 'blender' | 'waterDispenser'
  | 'kitchenSink' | 'kitchenSinkDouble' | 'kitchenFaucet' | 'soapDispenser' | 'dishRack'
  | 'ac' | 'acTower' | 'airPurifier' | 'humidifier' | 'towerFan' | 'waterHeater' | 'radiator' | 'robot'
  | FurnitureKind
  | 'barCounter' | 'wallCabinet' | 'baseCabinet' | 'wallShelves' | 'slidingWardrobe' | 'gatelegCabinet' | 'shakerCabinet' | 'hallTree' | 'bonsai' | 'monstera' | 'snakePlant' | 'fiddleFig' | 'arecaPalm' | 'bathtub' | 'shower' | 'vanity' | 'toilet' | 'pictureFrame' | 'wallMirror' | 'bathMirrorRound' | 'bathMirrorLed' | 'bathMirrorArch' | 'mirrorCabinet' | 'showerRail' | 'wallSpot' | 'wallClock' | 'wallPlant' | 'wallLamp' | 'galleryFrames' | 'decorShelf' | 'macrame' | 'wallBaskets'
  | 'pedalBin' | 'sortingBin' | 'bathroomBin' | 'wastebasket'
  | 'christmasTree' | 'capsuleCoffee' | 'wickerDrawers';

/**
 * The house furniture range (家具 tab): original designs drawn from simple
 * shapes (components/FurnitureModels), one kind per piece of furniture.
 */
export type FurnitureKind =
  | 'sofa' | 'cornerSofa' | 'sofaU' | 'armchair' | 'recliner' | 'rockingChair' | 'ottoman' | 'pouffeRound' | 'loungeChair' | 'beanbag' | 'chaiseLounge' | 'benchUpholstered' | 'daybed' | 'bedHigh'
  | 'bed' | 'upholsteredBed' | 'canopyBed' | 'bunkBed' | 'loftBed' | 'crib' | 'changingTable' | 'bedside' | 'dressingTable' | 'vanityStool'
  | 'diningTable' | 'extendableTable' | 'ovalTable' | 'roundTable' | 'bistroTable' | 'coffeeTable' | 'nestingTables' | 'sideTable' | 'cSideTable' | 'mahjongTable' | 'consoleTable' | 'desk' | 'cornerDesk' | 'studyDeskHutch' | 'standingDesk' | 'trestleDesk'
  | 'diningChair' | 'diningChairUpholstered' | 'highChair' | 'officeChair' | 'gamingChair' | 'barStool' | 'barChair' | 'stoolRound' | 'bench'
  | 'wardrobe' | 'openWardrobe' | 'garmentRack' | 'drawers' | 'sideboard' | 'tvBench' | 'bookcase' | 'bookcaseCube' | 'ladderShelf' | 'fileCabinet' | 'laundryHamper' | 'toyStorage' | 'shoeCabinet' | 'kitchenIsland' | 'displayCabinet' | 'rollingCart' | 'wineCabinet' | 'coatRack'
  | 'floorLamp' | 'arcLamp' | 'tableLamp' | 'pendantLamp' | 'floorMirror' | 'roomDivider' | 'fireplaceMantel' | 'uprightPiano' | 'catTree' | 'treadmill' | 'exerciseBike' | 'rug' | 'roundRug'
  | 'teaTable' | 'hangingChair' | 'storageBed' | 'banquette' | 'shoeRack' | 'dryingRack'
  | 'sofaBed' | 'tatami' | 'foldingChair' | 'stepStool' | 'plantStand' | 'petBed'
  | 'dogCrate' | 'litterCabinet' | 'petFeeder' | 'storageOttoman' | 'cornerShelf' | 'playTent'
  | 'tvWallUnit' | 'marbleCoffeeTable' | 'ironingBoard' | 'rockingHorse' | 'poolTable' | 'playpen'
  | 'modularSofa' | 'swivelChair' | 'trundleBed' | 'kidsTableSet' | 'barCart' | 'recordCabinet'
  | 'pantryCabinet' | 'entryBenchRack' | 'glassCoffeeTable' | 'easelStand' | 'deskLamp' | 'aquariumStand'
  | 'tvBenchShelf';

const FURNITURE_KINDS: ReadonlySet<string> = new Set<FurnitureKind>([
  'sofa', 'cornerSofa', 'sofaU', 'armchair', 'recliner', 'rockingChair', 'ottoman', 'pouffeRound', 'loungeChair', 'beanbag', 'chaiseLounge', 'benchUpholstered', 'daybed', 'bedHigh', 'bed', 'upholsteredBed', 'canopyBed', 'bunkBed', 'loftBed', 'crib', 'changingTable', 'bedside', 'dressingTable', 'vanityStool',
  'diningTable', 'extendableTable', 'ovalTable', 'roundTable', 'bistroTable', 'coffeeTable', 'nestingTables', 'sideTable', 'cSideTable', 'mahjongTable', 'consoleTable', 'desk', 'cornerDesk', 'studyDeskHutch', 'standingDesk', 'trestleDesk',
  'diningChair', 'diningChairUpholstered', 'highChair', 'officeChair', 'gamingChair', 'barStool', 'barChair', 'stoolRound', 'bench',
  'wardrobe', 'openWardrobe', 'garmentRack', 'drawers', 'sideboard', 'tvBench', 'bookcase', 'bookcaseCube', 'ladderShelf', 'fileCabinet', 'laundryHamper', 'toyStorage', 'shoeCabinet', 'kitchenIsland', 'displayCabinet', 'rollingCart', 'wineCabinet', 'coatRack',
  'floorLamp', 'arcLamp', 'tableLamp', 'pendantLamp', 'floorMirror', 'roomDivider', 'fireplaceMantel', 'uprightPiano', 'catTree', 'treadmill', 'exerciseBike', 'rug', 'roundRug',
  'teaTable', 'hangingChair', 'storageBed', 'banquette', 'shoeRack', 'dryingRack',
  'sofaBed', 'tatami', 'foldingChair', 'stepStool', 'plantStand', 'petBed',
  'dogCrate', 'litterCabinet', 'petFeeder', 'storageOttoman', 'cornerShelf', 'playTent',
  'tvWallUnit', 'marbleCoffeeTable', 'ironingBoard', 'rockingHorse', 'poolTable', 'playpen',
  'modularSofa', 'swivelChair', 'trundleBed', 'kidsTableSet', 'barCart', 'recordCabinet',
  'pantryCabinet', 'entryBenchRack', 'glassCoffeeTable', 'easelStand', 'deskLamp', 'aquariumStand',
  'tvBenchShelf',
]);

/** the line-art icon (components/ProductIcon) each piece of furniture is shown with */
export const FURNITURE_ICONS: Record<FurnitureKind, IconKind> = {
  sofa: 'sofa', cornerSofa: 'cornerSofa', sofaU: 'cornerSofa', armchair: 'armchair', recliner: 'armchair', rockingChair: 'armchair', ottoman: 'ottoman', pouffeRound: 'ottoman', loungeChair: 'armchair', beanbag: 'ottoman', chaiseLounge: 'daybed', benchUpholstered: 'bench', daybed: 'daybed', bedHigh: 'bedHigh',
  bed: 'bed', upholsteredBed: 'bed', canopyBed: 'bed', bunkBed: 'bed', loftBed: 'bed', crib: 'bed', changingTable: 'drawers', bedside: 'bedside', dressingTable: 'desk', vanityStool: 'stool',
  diningTable: 'table', extendableTable: 'table', ovalTable: 'table', roundTable: 'roundTable', bistroTable: 'roundTable', coffeeTable: 'table', nestingTables: 'roundTable', sideTable: 'roundTable', cSideTable: 'table', mahjongTable: 'table', consoleTable: 'table', desk: 'desk', cornerDesk: 'desk', studyDeskHutch: 'desk', standingDesk: 'standingDesk', trestleDesk: 'trestleDesk',
  diningChair: 'chair', diningChairUpholstered: 'chair', highChair: 'chair', officeChair: 'officeChair', gamingChair: 'officeChair', barStool: 'stool', barChair: 'barChair', stoolRound: 'stool', bench: 'bench',
  wardrobe: 'wardrobe', openWardrobe: 'wardrobe', garmentRack: 'wardrobe', drawers: 'drawers', sideboard: 'cabinet', tvBench: 'tvbench', bookcase: 'shelf', bookcaseCube: 'shelf', ladderShelf: 'shelf', fileCabinet: 'drawers', laundryHamper: 'cabinet', toyStorage: 'shelf', shoeCabinet: 'cabinet', kitchenIsland: 'cabinet', displayCabinet: 'cabinet', rollingCart: 'cabinet', wineCabinet: 'cabinet', coatRack: 'generic',
  floorLamp: 'lamp', arcLamp: 'lamp', tableLamp: 'lamp', pendantLamp: 'lamp', floorMirror: 'mirror', roomDivider: 'generic', fireplaceMantel: 'cabinet', uprightPiano: 'cabinet', catTree: 'generic', treadmill: 'generic', exerciseBike: 'generic', rug: 'rug', roundRug: 'rug',
  teaTable: 'table', hangingChair: 'armchair', storageBed: 'bed', banquette: 'bench', shoeRack: 'shelf', dryingRack: 'generic',
  sofaBed: 'sofa', tatami: 'bed', foldingChair: 'chair', stepStool: 'stool', plantStand: 'shelf', petBed: 'ottoman',
  dogCrate: 'cabinet', litterCabinet: 'cabinet', petFeeder: 'generic', storageOttoman: 'ottoman', cornerShelf: 'shelf', playTent: 'generic',
  tvWallUnit: 'tvbench', marbleCoffeeTable: 'roundTable', ironingBoard: 'generic', rockingHorse: 'generic', poolTable: 'table', playpen: 'bed',
  modularSofa: 'sofa', swivelChair: 'armchair', trundleBed: 'bed', kidsTableSet: 'table', barCart: 'cabinet', recordCabinet: 'cabinet',
  pantryCabinet: 'cabinet', entryBenchRack: 'bench', glassCoffeeTable: 'table', easelStand: 'generic', deskLamp: 'lamp', aquariumStand: 'cabinet',
  tvBenchShelf: 'tvbench',
};

export const isFurnitureKind = (kind: string): kind is FurnitureKind => FURNITURE_KINDS.has(kind);

/** the f* groups (furniture, built-in cabinets, bathroom fixtures), 'plants', 'wallDecor' and 'kitchen' make the 家具 tab; the rest are 家电 */
export type ApplianceGroup =
  | 'living' | 'office' | 'kitchen' | 'laundry' | 'climate' | 'plants' | 'wallDecor'
  | 'fSofa' | 'fBed' | 'fTable' | 'fChair' | 'fStorage' | 'fBath' | 'fDecor' | 'fFun' | 'fPet';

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

export const APPLIANCE_GROUPS: { id: ApplianceGroup; label: string }[] = (['living', 'office', 'laundry', 'climate'] as const).map(group);

export const FURNITURE_GROUPS: { id: ApplianceGroup; label: string }[] = (['fSofa', 'fBed', 'fChair', 'fStorage', 'kitchen', 'fTable', 'fBath', 'fDecor', 'plants', 'wallDecor', 'fFun', 'fPet'] as const).map(group);

/** whether an item is one of the house furniture range (家具 tab) */
export function isFurnitureGroup(def: ApplianceDef | null): boolean {
  return !!def && FURNITURE_GROUPS.some((g) => g.id === def.group);
}

const WHITE = '#f2f2f0';
// house furniture finishes
const OAK = '#c49a6c';
const WALNUT = '#7a5a40';
const ASH = '#dcc8a6';
const LINEN = '#cfc4b2';
const SAGE = '#7f9384';
const SLATE = '#6f7a83';
const CHALK = '#eeebe4';
const CHARCOAL = '#34363a';
const STEEL = '#c4c7ca';
const BLACK = '#25272b';

const d = (w: number, dp: number, h: number): Dimensions => ({ width: w / 100, depth: dp / 100, height: h / 100 });

export const APPLIANCES: ApplianceDef[] = [
  { id: 'monitor-27', kind: 'monitor', group: 'office', name: '显示器 27"', nameEn: 'Monitor 27"', nameFr: 'Écran 27"', type: 'Computer monitor on stand', dims: d(62, 20, 46), elevation: 0.75, color: BLACK },
  { id: 'laptop', kind: 'laptop', group: 'office', name: '笔记本电脑 (打开)', nameEn: 'Laptop (open)', nameFr: 'Ordinateur portable (ouvert)', type: 'Laptop, open, aluminium', dims: d(31, 22, 21), elevation: 0.75, color: '#c9cbce' },
  { id: 'printer', kind: 'printer', group: 'office', name: '无线打印机', nameEn: 'Wireless printer', nameFr: 'Imprimante sans fil', type: 'Compact wireless desktop printer with paper tray', dims: d(43, 34, 18), elevation: 0.75, color: '#f0efeb' },
  { id: 'tv-55', kind: 'tv', group: 'living', name: '电视 55"', nameEn: 'TV 55"', nameFr: 'Téléviseur 55"', type: 'TV on stand', dims: d(123, 25, 77), elevation: 0.5, color: BLACK },
  { id: 'tv-wall-75', kind: 'tvWall', group: 'living', name: '壁挂电视 75"', nameEn: 'Wall-mounted TV 75"', nameFr: 'Téléviseur mural 75"', type: 'Wall-mounted TV', dims: d(168, 6, 96), elevation: 0.85, color: BLACK },
  { id: 'smart-speaker', kind: 'smartSpeaker', group: 'living', name: '蓝牙音箱 (复古桌面)', nameEn: 'Bluetooth speaker', nameFr: 'Enceinte Bluetooth', type: 'Tabletop retro Bluetooth speaker with brass controls', dims: d(30, 18, 19), elevation: 0.52, color: '#2a2826' },
  { id: 'robot', kind: 'robot', group: 'living', name: '扫地机器人', nameEn: 'Robot vacuum', nameFr: 'Aspirateur robot', type: 'Robot vacuum', dims: d(35, 35, 10), elevation: 0, color: '#3a3d42' },

  { id: 'fridge', kind: 'fridge', group: 'kitchen', name: '冰箱 (上下门)', nameEn: 'Fridge (top/bottom doors)', nameFr: 'Réfrigérateur (congélateur en bas)', type: 'Fridge-freezer', dims: d(60, 66, 186), elevation: 0, color: WHITE },
  { id: 'fridge-sxs', kind: 'fridgeSxs', group: 'kitchen', name: '对开门冰箱', nameEn: 'Side-by-side fridge', nameFr: 'Réfrigérateur américain', type: 'Side-by-side fridge', dims: d(91, 72, 178), elevation: 0, color: STEEL },
  { id: 'dishwasher', kind: 'dishwasher', group: 'kitchen', name: '洗碗机', nameEn: 'Dishwasher', nameFr: 'Lave-vaisselle', type: 'Dishwasher', dims: d(60, 60, 85), elevation: 0, color: WHITE },
  { id: 'oven', kind: 'oven', group: 'kitchen', name: '烤箱 (立式灶)', nameEn: 'Oven (freestanding cooker)', nameFr: 'Cuisinière (four posable)', type: 'Cooker with oven', dims: d(60, 60, 85), elevation: 0, color: STEEL },
  { id: 'cooktop', kind: 'cooktop', group: 'kitchen', name: '电磁炉', nameEn: 'Induction hob', nameFr: 'Plaque à induction', type: 'Induction hob', dims: d(59, 52, 5), elevation: 0.9, color: BLACK },
  { id: 'microwave', kind: 'microwave', group: 'kitchen', name: '微波炉', nameEn: 'Microwave', nameFr: 'Micro-ondes', type: 'Microwave', dims: d(46, 36, 26), elevation: 0.9, color: STEEL },
  { id: 'hood', kind: 'hood', group: 'kitchen', name: '抽油烟机', nameEn: 'Extractor hood', nameFr: 'Hotte aspirante', type: 'Extractor hood', dims: d(90, 50, 70), elevation: 1.55, color: STEEL },
  { id: 'coffee-machine', kind: 'coffeeMachine', group: 'kitchen', name: '意式咖啡机', nameEn: 'Espresso coffee machine', nameFr: 'Machine à expresso', type: 'Espresso coffee machine with portafilter, steam wand and cup', dims: d(30, 32, 38), elevation: 0.9, color: '#c8ccd0' },
  { id: 'capsule-coffee', kind: 'capsuleCoffee', group: 'kitchen', name: '胶囊咖啡机 (圆头银色)', nameEn: 'Capsule coffee machine', nameFr: 'Machine à café à capsules', type: 'Capsule coffee machine, silver body, round head with cup buttons and lever, chrome cup grid, black drip tray', dims: d(21, 36, 33), elevation: 0.9, color: '#b9bcbf' },
  { id: 'electric-kettle', kind: 'electricKettle', group: 'kitchen', name: '电热水壶 (手冲恒温)', nameEn: 'Electric kettle', nameFr: 'Bouilloire électrique', type: 'Gooseneck electric kettle on circular power base', dims: d(22, 16, 25), elevation: 0.9, color: '#ece9e2' },
  { id: 'toaster', kind: 'toaster', group: 'kitchen', name: '烤面包机 (双槽)', nameEn: '2-slice toaster', nameFr: 'Grille-pain 2 tranches', type: 'Retro 2-slice countertop toaster with chrome trim', dims: d(28, 18, 20), elevation: 0.9, color: '#8da196' },
  { id: 'rice-cooker', kind: 'riceCooker', group: 'kitchen', name: '智能电饭煲', nameEn: 'Smart rice cooker', nameFr: 'Cuiseur à riz intelligent', type: 'Minimalist smart rice cooker with top touch display', dims: d(28, 33, 23), elevation: 0.9, color: '#f1efe9' },
  { id: 'air-fryer', kind: 'airFryer', group: 'kitchen', name: '空气炸锅', nameEn: 'Air fryer', nameFr: 'Friteuse sans huile', type: 'Countertop air fryer with pull-out basket and digital panel', dims: d(29, 34, 33), elevation: 0.9, color: '#2b2e33' },
  { id: 'blender', kind: 'blender', group: 'kitchen', name: '破壁机 / 搅拌机', nameEn: 'Countertop blender', nameFr: 'Blender de comptoir', type: 'High-speed countertop blender with glass pitcher', dims: d(20, 22, 44), elevation: 0.9, color: '#35383d' },
  { id: 'water-dispenser', kind: 'waterDispenser', group: 'kitchen', name: '台式即热净饮机', nameEn: 'Hot water dispenser', nameFr: 'Fontaine à eau instantanée', type: 'Countertop instant hot water dispenser with rear water tank', dims: d(22, 34, 36), elevation: 0.9, color: '#e9e7e1' },
  { id: 'kitchen-sink', kind: 'kitchenSink', group: 'kitchen', name: '水槽 (单槽不锈钢)', nameEn: 'Kitchen sink (single bowl)', nameFr: 'Évier (1 bac)', type: 'Single bowl stainless steel kitchen sink, drop-in on the worktop', dims: d(60, 45, 3), elevation: 0.9, color: STEEL },
  { id: 'kitchen-sink-double', kind: 'kitchenSinkDouble', group: 'kitchen', name: '水槽 (双槽不锈钢)', nameEn: 'Kitchen sink (double bowl)', nameFr: 'Évier (2 bacs)', type: 'Double bowl stainless steel kitchen sink, drop-in on the worktop', dims: d(86, 48, 3), elevation: 0.9, color: STEEL },
  { id: 'kitchen-faucet', kind: 'kitchenFaucet', group: 'kitchen', name: '厨房水龙头 (抽拉式)', nameEn: 'Kitchen faucet (pull-down)', nameFr: 'Robinet de cuisine (douchette)', type: 'Pull-down gooseneck kitchen mixer faucet, chrome', dims: d(12, 24, 40), elevation: 0.9, color: '#dfe3e6' },
  { id: 'soap-dispenser', kind: 'soapDispenser', group: 'kitchen', name: '皂液器 (按压式)', nameEn: 'Soap dispenser', nameFr: 'Distributeur de savon', type: 'Ceramic pump soap dispenser with brushed metal pump', dims: d(8, 8, 18), elevation: 0.9, color: '#ebe7df' },
  { id: 'dish-rack', kind: 'dishRack', group: 'kitchen', name: '沥水架 (碗碟架)', nameEn: 'Dish drying rack', nameFr: 'Égouttoir à vaisselle', type: 'Chrome wire dish drainer with drip tray, plates and cutlery cup', dims: d(45, 32, 22), elevation: 0.9, color: '#d6dadd' },
  { id: 'pedal-bin', kind: 'pedalBin', group: 'kitchen', name: '脚踏垃圾桶 (不锈钢 30 L)', nameEn: 'Pedal bin (stainless steel, 30 L)', nameFr: 'Poubelle à pédale (inox, 30 L)', type: 'Round brushed stainless steel pedal waste bin (trash can) with soft-close lid, 30 L', dims: d(31, 37, 65), elevation: 0, color: STEEL },
  { id: 'sorting-bin', kind: 'sortingBin', group: 'kitchen', name: '分类垃圾桶 (双桶)', nameEn: 'Recycling bin (2 compartments)', nameFr: 'Poubelle de tri (2 bacs)', type: 'Twin compartment recycling waste bin (trash can) with two lids, general waste and recyclables, 2 × 20 L', dims: d(52, 32, 62), elevation: 0, color: '#e9e8e4' },

  { id: 'washer', kind: 'washer', group: 'laundry', name: '滚筒洗衣机', nameEn: 'Front-load washer', nameFr: 'Lave-linge frontal', type: 'Washing machine', dims: d(60, 60, 85), elevation: 0, color: WHITE },
  { id: 'dryer', kind: 'dryer', group: 'laundry', name: '烘干机', nameEn: 'Tumble dryer', nameFr: 'Sèche-linge', type: 'Tumble dryer', dims: d(60, 64, 85), elevation: 0, color: WHITE },
  { id: 'water-heater', kind: 'waterHeater', group: 'laundry', name: '热水器 200 L', nameEn: 'Water heater 200 L', nameFr: 'Chauffe-eau 200 L', type: 'Water heater', dims: d(57, 57, 160), elevation: 0, color: WHITE },

  { id: 'ac', kind: 'ac', group: 'climate', name: '壁挂空调', nameEn: 'Wall AC unit', nameFr: 'Climatiseur mural', type: 'Wall AC unit', dims: d(85, 22, 29), elevation: 2.05, color: WHITE },
  { id: 'ac-tower', kind: 'acTower', group: 'climate', name: '立式空调', nameEn: 'Floor AC unit', nameFr: 'Climatiseur colonne', type: 'Floor AC unit', dims: d(50, 35, 180), elevation: 0, color: WHITE },
  { id: 'air-purifier', kind: 'airPurifier', group: 'climate', name: '空气净化器', nameEn: 'Air purifier', nameFr: 'Purificateur d’air', type: 'Floor-standing air purifier with OLED ring display', dims: d(26, 26, 56), elevation: 0, color: '#f2f1ed' },
  { id: 'humidifier', kind: 'humidifier', group: 'climate', name: '加湿器 (落地无雾)', nameEn: 'Floor humidifier', nameFr: 'Humidificateur d’air', type: 'Minimalist floor mist-free humidifier with silver collar', dims: d(24, 24, 46), elevation: 0, color: '#ecebe6' },
  { id: 'tower-fan', kind: 'towerFan', group: 'climate', name: '无叶风扇 / 塔扇', nameEn: 'Bladeless tower fan', nameFr: 'Ventilateur tour sans pales', type: 'Tall bladeless air multiplier tower fan', dims: d(28, 28, 104), elevation: 0, color: '#dfe2e6' },
  { id: 'bar-counter', kind: 'barCounter', group: 'fTable', name: '吧台', nameEn: 'Bar counter', nameFr: 'Comptoir de bar', type: 'Bar counter / half wall', dims: d(150, 60, 95), elevation: 0, color: '#f1f0ec' },
  { id: 'wall-cabinet-glass', kind: 'wallCabinet', group: 'fStorage', name: '上柜 (磨砂玻璃门)', nameEn: 'Wall cabinet (frosted glass doors)', nameFr: 'Élément mural (portes en verre dépoli)', type: 'Wall cabinet, 2 frosted glass doors', dims: d(80, 35, 70), elevation: 1.45, color: '#d6d9dc', doors: 2 },
  { id: 'base-cabinet', kind: 'baseCabinet', group: 'fStorage', name: '底柜 (抽屉+门)', nameEn: 'Base cabinet (drawer + door)', nameFr: 'Élément bas (tiroir + porte)', type: 'Base cabinet with drawer and door', dims: d(60, 62, 90), elevation: 0, color: '#c68d4e', doors: 1 },
  { id: 'wall-shelves', kind: 'wallShelves', group: 'fStorage', name: '墙面层架', nameEn: 'Wall shelving', nameFr: 'Étagères murales', type: 'Wall-mounted shelving on rails', dims: d(80, 38, 180), elevation: 0, color: '#f4f3ef', shelves: 4 },
  { id: 'sliding-wardrobe', kind: 'slidingWardrobe', group: 'fStorage', name: '墙柜 (推拉门)', nameEn: 'Built-in wardrobe (sliding doors)', nameFr: 'Placard intégré (portes coulissantes)', type: 'Built-in wardrobe, floral sliding doors', dims: d(240, 65, 248), elevation: 0, color: '#f6f5f2', doors: 3 },
  { id: 'gateleg-cabinet', kind: 'gatelegCabinet', group: 'fTable', name: '折叠桌柜 (双翻板)', nameEn: 'Gateleg table cabinet (2 drop leaves)', nameFr: 'Table pliante à abattants (2 abattants)', type: 'Drop-leaf gateleg table, folded, solid birch', dims: d(89, 26, 74), elevation: 0, color: '#e3d0b0' },
  { id: 'shaker-cabinet', kind: 'shakerCabinet', group: 'fStorage', name: '四门储物柜', nameEn: '4-door storage cabinet', nameFr: 'Armoire de rangement 4 portes', type: 'Storage cabinet, 4 panel doors', dims: d(80, 40, 140), elevation: 0, color: '#f1efe9' },
  { id: 'hall-tree', kind: 'hallTree', group: 'fStorage', name: '鞋凳衣帽架 (带镜)', nameEn: 'Hall tree (with mirror)', nameFr: 'Vestiaire d’entrée (avec miroir)', type: 'Hall tree: shoe bench, coat hooks, mirror', dims: d(100, 40, 183), elevation: 0, color: '#b48c60' },
  { id: 'bonsai', kind: 'bonsai', group: 'plants', name: '绿植 (人参榕盆景)', nameEn: 'Potted plant (ficus bonsai)', nameFr: 'Plante en pot (bonsaï ficus)', type: 'Ficus ginseng bonsai in ceramic pot', dims: d(38, 32, 45), elevation: 0, color: '#1f2023' },
  { id: 'monstera', kind: 'monstera', group: 'plants', name: '绿植 (龟背竹)', nameEn: 'Potted plant (monstera)', nameFr: 'Plante en pot (monstera)', type: 'Monstera deliciosa in ceramic pot', dims: d(75, 70, 95), elevation: 0, color: '#ece9e3' },
  { id: 'snake-plant', kind: 'snakePlant', group: 'plants', name: '绿植 (虎尾兰)', nameEn: 'Potted plant (snake plant)', nameFr: 'Plante en pot (sansevieria)', type: 'Sansevieria snake plant in stone pot', dims: d(36, 36, 80), elevation: 0, color: '#bdb8ad' },
  { id: 'fiddle-fig', kind: 'fiddleFig', group: 'plants', name: '绿植 (琴叶榕，落地)', nameEn: 'Potted plant (fiddle-leaf fig, floor)', nameFr: 'Plante en pot (ficus lyrata, au sol)', type: 'Fiddle-leaf fig tree in woven basket', dims: d(60, 55, 165), elevation: 0, color: '#c4a273' },
  { id: 'areca-palm', kind: 'arecaPalm', group: 'plants', name: '绿植 (散尾葵)', nameEn: 'Potted plant (areca palm)', nameFr: 'Plante en pot (palmier areca)', type: 'Areca palm in pot', dims: d(90, 90, 150), elevation: 0, color: '#3b3c3f' },
  { id: 'plant-stand', kind: 'plantStand', group: 'plants', name: '阶梯花架 (三层带绿植)', nameEn: 'Ladder plant stand (3 tiers)', nameFr: 'Étagère à plantes échelle (3 niveaux)', type: 'Three-tier ladder plant stand with potted plants, oak', dims: d(62, 40, 92), elevation: 0, color: OAK },
  { id: 'wall-plant', kind: 'wallPlant', group: 'plants', name: '壁挂绿植 (垂吊)', nameEn: 'Wall planter (trailing)', nameFr: 'Jardinière murale (retombante)', type: 'Wall planter with trailing plant', dims: d(40, 20, 70), elevation: 1.1, color: '#ece9e2' },
  { id: 'bathtub', kind: 'bathtub', group: 'fBath', name: '浴缸 (嵌入式，瓷砖面板)', nameEn: 'Bathtub (built-in, tiled panel)', nameFr: 'Baignoire (encastrée, tablier carrelé)', type: 'Built-in bathtub, tiled front panel', dims: d(170, 70, 56), elevation: 0, color: '#f7f6f2' },
  { id: 'vanity', kind: 'vanity', group: 'fBath', name: '洗漱台 (台盆+双抽屉)', nameEn: 'Vanity (basin + 2 drawers)', nameFr: 'Meuble vasque (vasque + 2 tiroirs)', type: 'Bathroom vanity, basin top, 2 drawers', dims: d(60, 46, 85), elevation: 0, color: '#f4f4f2' },
  { id: 'picture-frame', kind: 'pictureFrame', group: 'wallDecor', name: '画框 (油画布)', nameEn: 'Picture frame (canvas)', nameFr: 'Tableau (toile)', type: 'Wall art, stretched canvas print, garden painting', dims: d(60, 3, 90), elevation: 1.05, color: '#2a2722' },
  { id: 'wall-mirror', kind: 'wallMirror', group: 'wallDecor', name: '墙面镜 (无框拼接)', nameEn: 'Wall mirror (frameless, tiled)', nameFr: 'Miroir mural (sans cadre, en carreaux)', type: 'Frameless wall mirror, 2 stacked tiles', dims: d(50, 2.5, 100), elevation: 0.75, color: '#ffffff' },
  { id: 'wall-clock', kind: 'wallClock', group: 'wallDecor', name: '挂钟 (圆形)', nameEn: 'Wall clock (round)', nameFr: 'Horloge murale (ronde)', type: 'Round wall clock', dims: d(30, 4.5, 30), elevation: 1.75, color: '#2b2d30' },
  { id: 'wall-lamp', kind: 'wallLamp', group: 'wallDecor', name: '壁灯 (布艺灯罩)', nameEn: 'Wall lamp (fabric shade)', nameFr: 'Applique murale (abat-jour en tissu)', type: 'Wall lamp, brass arm, fabric shade', dims: d(22, 25, 30), elevation: 1.5, color: '#efe4cf' },
  { id: 'wall-spot-3', kind: 'wallSpot', group: 'wallDecor', name: '壁挂射灯 (三头可调)', nameEn: 'Wall spotlight (3 heads)', nameFr: 'Applique 3 spots orientables', type: 'Wall spotlight: round white wall plate with 3 adjustable spot heads, GU10 bulbs', dims: d(50, 18, 50), elevation: 1.8, color: '#f3f2ee' },
  { id: 'gallery-frames', kind: 'galleryFrames', group: 'wallDecor', name: '照片墙 (三联相框)', nameEn: 'Gallery wall (3 frames)', nameFr: 'Mur de cadres (3 cadres)', type: 'Wall art, set of 3 framed prints', dims: d(120, 3, 50), elevation: 1.3, color: '#1f1f21' },
  { id: 'decor-shelf', kind: 'decorShelf', group: 'wallDecor', name: '装饰搁板 (带摆件)', nameEn: 'Decor shelf (with ornaments)', nameFr: 'Étagère déco (avec objets)', type: 'Floating wall shelf with books, vase and plant', dims: d(80, 20, 32), elevation: 1.4, color: '#b98a5a' },
  { id: 'macrame', kind: 'macrame', group: 'wallDecor', name: '编织挂毯 (流苏)', nameEn: 'Macrame wall hanging', nameFr: 'Tenture murale en macramé', type: 'Macrame wall hanging on a wooden rod', dims: d(50, 3, 80), elevation: 1.2, color: '#a97c50' },
  { id: 'wall-baskets', kind: 'wallBaskets', group: 'wallDecor', name: '藤编挂盘 (三件套)', nameEn: 'Rattan wall baskets (set of 3)', nameFr: 'Paniers muraux en rotin (lot de 3)', type: 'Wall decor, 3 round woven rattan baskets', dims: d(90, 5, 60), elevation: 1.3, color: '#c79d63' },
  { id: 'shower', kind: 'shower', group: 'fBath', name: '淋浴 (玻璃隔断)', nameEn: 'Shower (glass enclosure)', nameFr: 'Douche (paroi en verre)', type: 'Corner shower: tray, glass screens, rain head', dims: d(90, 90, 200), elevation: 0, color: '#f4f3ef' },
  { id: 'shower-rail', kind: 'showerRail', group: 'fBath', name: '花洒升降杆 (手持花洒+皂盘)', nameEn: 'Shower slide rail (hand shower)', nameFr: 'Barre de douche (douchette et porte-savon)', type: 'Shower slide rail kit: chrome riser rail, handheld shower head on a sliding holder, soap dish and metal hose', dims: d(26, 14, 90), elevation: 0.95, color: '#c9ccd0' },
  { id: 'toilet', kind: 'toilet', group: 'fBath', name: '马桶 (连体水箱)', nameEn: 'Toilet (close-coupled)', nameFr: 'WC (réservoir attenant)', type: 'Close-coupled toilet with cistern', dims: d(37, 66, 80), elevation: 0, color: '#f3f1ec' },
  { id: 'bathroom-bin', kind: 'bathroomBin', group: 'fBath', name: '浴室垃圾桶 (按压弹盖)', nameEn: 'Bathroom bin (push-top lid)', nameFr: 'Poubelle de salle de bain (couvercle push)', type: 'Slim bathroom waste bin (trash can) with push-to-open lid, 6 L', dims: d(24, 17, 31), elevation: 0, color: '#f1f0ec' },
  { id: 'bath-mirror-round', kind: 'bathMirrorRound', group: 'fBath', name: '圆形浴室镜 (LED 背光)', nameEn: 'Round bathroom mirror (LED backlit)', nameFr: 'Miroir de salle de bain rond (rétroéclairé LED)', type: 'Round frameless bathroom mirror with LED backlight halo', dims: d(60, 3.5, 60), elevation: 1.1, color: '#ffffff' },
  { id: 'bath-mirror-led', kind: 'bathMirrorLed', group: 'fBath', name: '方形防雾镜 (LED 灯带)', nameEn: 'LED anti-fog bathroom mirror', nameFr: 'Miroir anti-buée à bandeau LED', type: 'Rectangular bathroom mirror with frosted LED light band and touch switch', dims: d(80, 3.5, 60), elevation: 1.1, color: '#ffffff' },
  { id: 'bath-mirror-arch', kind: 'bathMirrorArch', group: 'fBath', name: '拱形浴室镜 (黑色细框)', nameEn: 'Arched bathroom mirror (black frame)', nameFr: 'Miroir arche (cadre noir)', type: 'Arched bathroom mirror with slim black metal frame', dims: d(50, 3, 90), elevation: 1, color: '#2a2a2c' },
  { id: 'mirror-cabinet', kind: 'mirrorCabinet', group: 'fBath', name: '浴室镜柜 (双门)', nameEn: 'Bathroom mirror cabinet (2 doors)', nameFr: 'Armoire de toilette miroir (2 portes)', type: 'Wall-hung bathroom mirror cabinet with 2 mirrored doors and open bottom shelf', dims: d(70, 15, 70), elevation: 1.1, color: '#f4f4f2' },
  // ── house furniture range (家具 tab) ──
  { id: 'sofa-3', kind: 'sofa', group: 'fSofa', name: '三人沙发', nameEn: '3-seat sofa', nameFr: 'Canapé 3 places', type: '3-seat sofa, linen fabric, oak legs', dims: d(214, 92, 82), elevation: 0, color: LINEN },
  { id: 'sofa-2', kind: 'sofa', group: 'fSofa', name: '双人沙发', nameEn: '2-seat sofa', nameFr: 'Canapé 2 places', type: '2-seat sofa, woven fabric, oak legs', dims: d(166, 90, 82), elevation: 0, color: SLATE },
  { id: 'sofa-bed', kind: 'sofaBed', group: 'fSofa', name: '折叠沙发床 (可平躺)', nameEn: 'Click-clack sofa bed', nameFr: 'Banquette clic-clac', type: 'Click-clack sofa bed, tufted fabric mattress, steel legs', dims: d(195, 92, 85), elevation: 0, color: SLATE },
  { id: 'corner-sofa', kind: 'cornerSofa', group: 'fSofa', name: '转角沙发床 (储物贵妃位)', nameEn: 'Corner sofa-bed (storage chaise)', nameFr: 'Canapé d’angle convertible (méridienne coffre)', type: 'Corner sofa-bed, fabric, storage chaise, left or right', dims: d(240, 151, 85), elevation: 0, color: '#7f938f' },
  { id: 'sofa-u', kind: 'sofaU', group: 'fSofa', name: 'U 型转角大沙发 (双贵妃位)', nameEn: 'U-shaped sectional sofa', nameFr: 'Canapé panoramique en U', type: 'U-shaped sectional sofa with double chaise, linen fabric', dims: d(310, 156, 84), elevation: 0, color: '#9fa6a0' },
  { id: 'modular-sofa', kind: 'modularSofa', group: 'fSofa', name: '豆腐块模块沙发 (三人无扶手)', nameEn: 'Modular cloud sofa (3-seat)', nameFr: 'Canapé modulaire sans accoudoirs', type: 'Low-slung channel-tufted modular 3-seat cloud sofa, bouclé fabric', dims: d(225, 98, 74), elevation: 0, color: '#dcd4c8' },
  { id: 'armchair', kind: 'armchair', group: 'fSofa', name: '扶手椅', nameEn: 'Armchair', nameFr: 'Fauteuil', type: 'Armchair, fabric, oak legs', dims: d(84, 82, 84), elevation: 0, color: SAGE },
  { id: 'swivel-chair', kind: 'swivelChair', group: 'fSofa', name: '旋转单人沙发 (圆底软包)', nameEn: 'Swivel barrel armchair', nameFr: 'Fauteuil tonneau pivotant', type: 'Curved barrel swivel accent chair with brass plinth, bouclé fabric', dims: d(78, 78, 76), elevation: 0, color: '#c9a88c' },
  { id: 'hanging-chair', kind: 'hangingChair', group: 'fSofa', name: '吊椅 (蛋形藤编)', nameEn: 'Hanging egg chair', nameFr: 'Fauteuil suspendu (œuf)', type: 'Hanging egg chair on a steel stand, woven rattan shell, bouclé cushions', dims: d(105, 105, 195), elevation: 0, color: '#c8a274' },
  { id: 'recliner', kind: 'recliner', group: 'fSofa', name: '单人功能沙发 (电动躺椅)', nameEn: 'Recliner armchair', nameFr: 'Fauteuil relax', type: 'Plush recliner armchair, upholstered fabric, high headrest', dims: d(92, 94, 100), elevation: 0, color: '#786e65' },
  { id: 'rocking-chair', kind: 'rockingChair', group: 'fSofa', name: '实木摇椅 (休闲软垫)', nameEn: 'Rocking chair', nameFr: 'Fauteuil à bascule', type: 'Rocking chair, solid oak runners, linen cushions', dims: d(68, 88, 96), elevation: 0, color: '#c8b498' },
  { id: 'ottoman', kind: 'ottoman', group: 'fSofa', name: '脚凳 (方形软包)', nameEn: 'Footstool (square, upholstered)', nameFr: 'Repose-pieds (carré, rembourré)', type: 'Footstool, upholstered fabric', dims: d(62, 62, 42), elevation: 0, color: '#c6b399' },
  { id: 'storage-ottoman', kind: 'storageOttoman', group: 'fSofa', name: '收纳凳 (翻盖)', nameEn: 'Storage ottoman bench', nameFr: 'Banc coffre rembourré', type: 'Storage ottoman bench, padded lift-up lid, linen, oak feet', dims: d(90, 42, 46), elevation: 0, color: LINEN },
  { id: 'pouffe-round', kind: 'pouffeRound', group: 'fSofa', name: '圆形软包墩 / 换鞋矮凳', nameEn: 'Round knit pouffe', nameFr: 'Pouf rond capitonné', type: 'Round pleated bouclé pouffe ottoman with oak plinth', dims: d(48, 48, 38), elevation: 0, color: '#c7b39b' },
  { id: 'lounge-chair', kind: 'loungeChair', group: 'fSofa', name: '休闲躺椅 (实木框)', nameEn: 'Lounge chair (oak frame)', nameFr: 'Fauteuil lounge (cadre chêne)', type: 'Lounge chair, bouclé cushions, solid oak frame', dims: d(74, 84, 78), elevation: 0, color: '#d8cfc0' },
  { id: 'beanbag', kind: 'beanbag', group: 'fSofa', name: '懒人沙发 (豆袋)', nameEn: 'Beanbag chair', nameFr: 'Pouf poire', type: 'Beanbag pouffe chair, bouclé fabric', dims: d(85, 85, 68), elevation: 0, color: '#d1b99a' },
  { id: 'chaise-lounge', kind: 'chaiseLounge', group: 'fSofa', name: '贵妃榻 (单人软包)', nameEn: 'Chaise longue', nameFr: 'Méridienne', type: 'Chaise longue with bolster pillow, linen fabric, oak legs', dims: d(165, 78, 78), elevation: 0, color: '#95a39b' },
  { id: 'bench-upholstered', kind: 'benchUpholstered', group: 'fSofa', name: '床尾凳 (软包换鞋凳)', nameEn: 'Upholstered bench', nameFr: 'Banc capitonné (bout de lit)', type: 'Upholstered bedroom bench with lower shelf, linen and walnut', dims: d(130, 44, 46), elevation: 0, color: '#c8bbae' },

  { id: 'bed-double', kind: 'bed', group: 'fBed', name: '双人床 160×200', nameEn: 'Double bed 160x200', nameFr: 'Lit double 160×200', type: 'Bed frame with headboard and mattress, oak', dims: d(170, 212, 98), elevation: 0, color: OAK },
  { id: 'tatami', kind: 'tatami', group: 'fBed', name: '榻榻米地台 (带抽屉)', nameEn: 'Tatami platform (drawers)', nameFr: 'Estrade tatami (tiroirs)', type: 'Raised tatami platform with storage drawers, straw mats with cloth borders', dims: d(200, 200, 40), elevation: 0, color: '#d8bf98' },
  { id: 'bed-king-soft', kind: 'upholsteredBed', group: 'fBed', name: '软包双人床 180×200', nameEn: 'King bed 180x200 (upholstered)', nameFr: 'Lit king 180×200 (rembourré)', type: 'Upholstered bed frame, tufted linen headboard and mattress', dims: d(192, 216, 108), elevation: 0, color: '#c8bfb0' },
  { id: 'canopy-bed', kind: 'canopyBed', group: 'fBed', name: '四柱架子床 180×200', nameEn: 'Four-poster canopy bed', nameFr: 'Lit à baldaquin 180×200', type: 'Modern four-poster canopy bed frame with headboard and mattress', dims: d(190, 212, 210), elevation: 0, color: '#2a2c30' },
  { id: 'bed-single', kind: 'bed', group: 'fBed', name: '单人床 90×200', nameEn: 'Single bed 90x200', nameFr: 'Lit simple 90×200', type: 'Bed frame with headboard and mattress', dims: d(98, 208, 88), elevation: 0, color: CHALK },
  { id: 'trundle-bed', kind: 'trundleBed', group: 'fBed', name: '子母抽拉床 90×200 (带下铺)', nameEn: 'Trundle guest bed 90x200', nameFr: 'Lit gigogne 90×200', type: 'Single trundle bed with pull-out rolling guest bed and 2 mattresses, ash', dims: d(142, 208, 88), elevation: 0, color: ASH },
  { id: 'storage-bed', kind: 'storageBed', group: 'fBed', name: '箱体储物床 150×200 (侧抽屉)', nameEn: 'Storage bed 150x200 (side drawers)', nameFr: 'Lit coffre 150x200 (tiroirs latéraux)', type: 'Upholstered storage bed with 4 side drawers, padded headboard and mattress', dims: d(156, 213, 105), elevation: 0, color: '#bdb3a4' },
  { id: 'bunk-bed', kind: 'bunkBed', group: 'fBed', name: '上下铺高低床 90×200', nameEn: 'Bunk bed 90x200', nameFr: 'Lit superposé 90×200', type: 'Bunk bed with ladder, guardrails and 2 mattresses, oak', dims: d(102, 208, 172), elevation: 0, color: ASH },
  { id: 'loft-bed', kind: 'loftBed', group: 'fBed', name: '高架床 (上床下桌)', nameEn: 'Loft bed (with desk)', nameFr: 'Lit mezzanine (avec bureau)', type: 'Loft bed frame with study desk underneath, ladder and mattress', dims: d(208, 104, 192), elevation: 0, color: CHALK },
  { id: 'crib', kind: 'crib', group: 'fBed', name: '婴儿床 (实木栅栏)', nameEn: 'Baby crib (slatted)', nameFr: 'Lit bébé à barreaux', type: 'Baby crib with slatted rails and mattress, ash', dims: d(126, 66, 92), elevation: 0, color: '#e6d8be' },
  { id: 'playpen', kind: 'playpen', group: 'fBed', name: '婴儿游戏围栏', nameEn: 'Baby playpen', nameFr: 'Parc pour bébé', type: 'Baby playpen, wooden bars, padded floor mat', dims: d(125, 125, 68), elevation: 0, color: CHALK },
  { id: 'changing-table', kind: 'changingTable', group: 'fBed', name: '尿布台 / 婴儿护理斗柜', nameEn: 'Baby changing table', nameFr: 'Table à langer (commode)', type: 'Baby changing dresser with 3 drawers and padded mat', dims: d(82, 54, 98), elevation: 0, color: '#f1eee8' },
  { id: 'daybed', kind: 'daybed', group: 'fBed', name: '沙发床 (三抽屉)', nameEn: 'Daybed (3 drawers)', nameFr: 'Lit de repos (3 tiroirs)', type: 'Day bed with 3 drawers, painted wood, mattress', dims: d(208, 92, 84), elevation: 0, color: '#f1efea' },
  { id: 'bedside', kind: 'bedside', group: 'fBed', name: '床头柜 (两抽)', nameEn: 'Bedside table (2 drawers)', nameFr: 'Table de chevet (2 tiroirs)', type: 'Bedside table, oak, 2 drawers', dims: d(45, 40, 52), elevation: 0, color: OAK },
  { id: 'dressing-table', kind: 'dressingTable', group: 'fBed', name: '梳妆台 (带圆镜)', nameEn: 'Dressing table (with mirror)', nameFr: 'Coiffeuse (avec miroir)', type: 'Dressing table with round mirror and 2 drawers, ash', dims: d(100, 44, 134), elevation: 0, color: ASH },
  { id: 'vanity-stool', kind: 'vanityStool', group: 'fBed', name: '梳妆凳 (圆形软包金腿)', nameEn: 'Vanity stool (brass legs)', nameFr: 'Tabouret de coiffeuse', type: 'Round upholstered vanity stool with brushed brass legs', dims: d(40, 40, 45), elevation: 0, color: '#e4d5cc' },

  { id: 'dining-table-4', kind: 'diningTable', group: 'fTable', name: '餐桌 (4 人)', nameEn: 'Dining table (4 seats)', nameFr: 'Table à manger (4 places)', type: 'Dining table, ash veneer', dims: d(125, 75, 75), elevation: 0, color: ASH },
  { id: 'extendable-table', kind: 'extendableTable', group: 'fTable', name: '伸缩餐桌 (6–8 人)', nameEn: 'Extendable dining table (6-8)', nameFr: 'Table extensible (6–8 places)', type: 'Extendable dining table with center leaf, solid oak', dims: d(200, 95, 75), elevation: 0, color: OAK },
  { id: 'oval-table', kind: 'ovalTable', group: 'fTable', name: '椭圆餐桌 (6 人)', nameEn: 'Oval dining table (6 seats)', nameFr: 'Table à manger ovale (6 places)', type: 'Oval dining table, fluted twin pedestal, oak', dims: d(180, 95, 75), elevation: 0, color: OAK },
  { id: 'round-table', kind: 'roundTable', group: 'fTable', name: '圆餐桌', nameEn: 'Round dining table', nameFr: 'Table ronde', type: 'Round dining table, pedestal base', dims: d(110, 110, 75), elevation: 0, color: CHALK },
  { id: 'bistro-table', kind: 'bistroTable', group: 'fTable', name: '阳台圆桌 (小咖啡桌)', nameEn: 'Bistro coffee table', nameFr: 'Table bistrot (balcon)', type: 'Round bistro cafe table, marble top, pedestal base', dims: d(70, 70, 73), elevation: 0, color: '#efeae0' },
  { id: 'coffee-table', kind: 'coffeeTable', group: 'fTable', name: '茶几', nameEn: 'Coffee table', nameFr: 'Table basse', type: 'Coffee table with shelf, walnut', dims: d(110, 60, 42), elevation: 0, color: WALNUT },
  { id: 'marble-coffee-table', kind: 'marbleCoffeeTable', group: 'fTable', name: '圆形大理石茶几', nameEn: 'Round marble coffee table', nameFr: 'Table basse ronde en marbre', type: 'Round coffee table, honed marble top, fluted oak drum base', dims: d(90, 90, 38), elevation: 0, color: OAK },
  { id: 'glass-coffee-table', kind: 'glassCoffeeTable', group: 'fTable', name: '玻璃茶几 (胡桃木交叉腿)', nameEn: 'Glass coffee table (walnut)', nameFr: 'Table basse en verre (noyer)', type: 'Tempered glass coffee table on sculptural interlocking walnut legs', dims: d(120, 65, 40), elevation: 0, color: WALNUT },
  { id: 'bar-cart', kind: 'barCart', group: 'fTable', name: '轻奢酒水餐车 (黄铜玻璃)', nameEn: 'Brass & glass bar cart', nameFr: 'Chariot de bar en laiton', type: 'Two-tier rolling brass bar cart with glass shelves, handle and bottle', dims: d(76, 42, 82), elevation: 0, color: '#cbb072' },
  { id: 'tea-table', kind: 'teaTable', group: 'fTable', name: '茶桌 (带茶盘)', nameEn: 'Tea table (with tea tray)', nameFr: 'Table à thé (avec plateau)', type: 'Chinese tea table with inset tea tray, tea set and 3 drawers, walnut', dims: d(160, 80, 66), elevation: 0, color: WALNUT },
  { id: 'banquette', kind: 'banquette', group: 'fTable', name: '餐厅卡座 (储物)', nameEn: 'Dining banquette (storage)', nameFr: 'Banquette de salle à manger (coffre)', type: 'Dining banquette with storage seat, oak slatted base, upholstered cushions', dims: d(140, 56, 90), elevation: 0, color: SAGE },
  { id: 'nesting-tables', kind: 'nestingTables', group: 'fTable', name: '圆形组合茶几 (双层)', nameEn: 'Nesting coffee tables (set of 2)', nameFr: 'Tables basses gigognes (lot de 2)', type: 'Nesting round coffee tables, walnut and oak', dims: d(94, 74, 44), elevation: 0, color: WALNUT },
  { id: 'side-table', kind: 'sideTable', group: 'fTable', name: '边几 (圆形)', nameEn: 'Side table (round)', nameFr: 'Table d’appoint (ronde)', type: 'Round side table, metal', dims: d(45, 45, 55), elevation: 0, color: CHARCOAL },
  { id: 'c-side-table', kind: 'cSideTable', group: 'fTable', name: 'C 型沙发边桌 (可插沙发底)', nameEn: 'C-shaped sofa table', nameFr: 'Table d’appoint en C', type: 'Cantilevered C-shaped sofa side table, oak top and steel frame', dims: d(45, 32, 62), elevation: 0, color: OAK },
  { id: 'console-table', kind: 'consoleTable', group: 'fTable', name: '玄关桌 (窄边条案)', nameEn: 'Console table', nameFr: 'Console d’entrée', type: 'Slim console table, oak top, metal frame and shelf', dims: d(120, 34, 78), elevation: 0, color: OAK },
  { id: 'desk', kind: 'desk', group: 'fChair', name: '书桌 (带抽屉)', nameEn: 'Desk (with drawers)', nameFr: 'Bureau (avec tiroirs)', type: 'Desk with drawer unit, ash', dims: d(140, 70, 75), elevation: 0, color: ASH },
  { id: 'corner-desk', kind: 'cornerDesk', group: 'fChair', name: 'L 型转角书桌', nameEn: 'L-shaped corner desk', nameFr: 'Bureau d’angle en L', type: 'Corner desk with side return and drawers, oak', dims: d(150, 120, 75), elevation: 0, color: OAK },
  { id: 'study-desk-hutch', kind: 'studyDeskHutch', group: 'fChair', name: '学习桌 (带桌面书架)', nameEn: 'Study desk (with hutch)', nameFr: 'Bureau d’étude (avec étagère)', type: 'Study desk with upper bookshelf hutch and drawers, ash', dims: d(110, 62, 132), elevation: 0, color: ASH },
  { id: 'trestle-desk', kind: 'trestleDesk', group: 'fChair', name: '办公桌 (支架腿)', nameEn: 'Work desk (trestle legs)', nameFr: 'Bureau (tréteaux)', type: 'Desk on trestles, A-frame legs', dims: d(120, 60, 73), elevation: 0, color: '#d3cec4' },
  { id: 'standing-desk', kind: 'standingDesk', group: 'fChair', name: '升降桌 (电动)', nameEn: 'Standing desk (electric)', nameFr: 'Bureau assis-debout (électrique)', type: 'Sit-stand desk, electric frame with T feet', dims: d(120, 60, 74), elevation: 0, color: '#d6d1c6' },

  { id: 'dining-chair', kind: 'diningChair', group: 'fChair', name: '餐椅 (实木)', nameEn: 'Dining chair (solid wood)', nameFr: 'Chaise (bois massif)', type: 'Chair, solid oak, slatted back', dims: d(45, 52, 86), elevation: 0, color: OAK },
  { id: 'dining-chair-upholstered', kind: 'diningChairUpholstered', group: 'fChair', name: '软包餐椅 (弧形靠背)', nameEn: 'Upholstered dining chair', nameFr: 'Chaise rembourrée (dossier courbé)', type: 'Upholstered dining chair, curved fabric back, oak legs', dims: d(52, 54, 80), elevation: 0, color: '#b9a996' },
  { id: 'high-chair', kind: 'highChair', group: 'fChair', name: '儿童餐椅 (实木带餐盘)', nameEn: 'Baby high chair (with tray)', nameFr: 'Chaise haute bébé', type: 'Baby high chair with feeding tray, footrest and oak legs', dims: d(52, 56, 84), elevation: 0, color: '#e7decb' },
  { id: 'kids-table-set', kind: 'kidsTableSet', group: 'fChair', name: '儿童画画桌椅套装 (一桌两椅)', nameEn: 'Kids activity table & 2 chairs', nameFr: 'Table enfant et 2 chaises', type: 'Kids play and drawing table with 2 matching wooden chairs, birch', dims: d(78, 72, 54), elevation: 0, color: '#eadec9' },
  { id: 'office-chair', kind: 'officeChair', group: 'fChair', name: '办公椅 (转椅)', nameEn: 'Office chair (swivel)', nameFr: 'Chaise de bureau (pivotante)', type: 'Swivel office chair, mesh back', dims: d(62, 62, 104), elevation: 0, color: CHARCOAL },
  { id: 'gaming-chair', kind: 'gamingChair', group: 'fChair', name: '电竞椅 / 高背人体工学椅', nameEn: 'Ergonomic gaming chair', nameFr: 'Fauteuil gaming ergonomique', type: 'High-back ergonomic gaming chair with headrest and lumbar pillow', dims: d(68, 68, 126), elevation: 0, color: '#2f333a' },
  { id: 'bar-stool', kind: 'barStool', group: 'fChair', name: '吧台凳', nameEn: 'Bar stool', nameFr: 'Tabouret de bar', type: 'Bar stool, wooden seat, metal legs', dims: d(40, 40, 75), elevation: 0, color: OAK },
  { id: 'bar-chair', kind: 'barChair', group: 'fChair', name: '吧台椅 (折叠)', nameEn: 'Bar chair (folding)', nameFr: 'Chaise de bar (pliante)', type: 'Folding bar chair, steel frame, bent plywood seat and backrest', dims: d(44, 52, 95), elevation: 0, color: '#f2f1ec' },
  { id: 'stool-round', kind: 'stoolRound', group: 'fChair', name: '圆凳 (叠放木凳)', nameEn: 'Round wooden stool', nameFr: 'Tabouret rond en bois', type: 'Round bentwood stool, oak', dims: d(36, 36, 45), elevation: 0, color: '#c9a275' },
  { id: 'folding-chair', kind: 'foldingChair', group: 'fChair', name: '折叠椅', nameEn: 'Folding chair', nameFr: 'Chaise pliante', type: 'Folding chair, steel frame, wooden slat seat and back', dims: d(44, 50, 80), elevation: 0, color: OAK },
  { id: 'step-stool', kind: 'stepStool', group: 'fChair', name: '两步梯凳', nameEn: 'Two-step stool', nameFr: 'Escabeau 2 marches', type: 'Two-step wooden step stool with hand-hold slots, ash', dims: d(42, 44, 50), elevation: 0, color: ASH },
  { id: 'bench', kind: 'bench', group: 'fChair', name: '长凳 (实木)', nameEn: 'Bench (solid wood)', nameFr: 'Banc (bois massif)', type: 'Bench, solid oak', dims: d(120, 36, 45), elevation: 0, color: OAK },

  { id: 'open-wardrobe', kind: 'openWardrobe', group: 'fStorage', name: '开放式衣柜 (双挂杆)', nameEn: 'Open wardrobe (2 hanging rails)', nameFr: 'Dressing ouvert (2 tringles)', type: 'Open wardrobe: 2 shelf towers with a drawer, 2 hanging rails, light oak', dims: d(240, 50, 200), elevation: 0, color: ASH },
  { id: 'garment-rack', kind: 'garmentRack', group: 'fStorage', name: '落地挂衣架 (带底层鞋架)', nameEn: 'Standing garment rack', nameFr: 'Portant à vêtements', type: 'Freestanding steel garment rack with hangers and lower wood shoe shelf', dims: d(110, 44, 162), elevation: 0, color: '#2c2e33' },
  { id: 'wardrobe-2', kind: 'wardrobe', group: 'fStorage', name: '衣柜 (双门)', nameEn: 'Wardrobe (2 doors)', nameFr: 'Armoire (2 portes)', type: 'Wardrobe, 2 doors', dims: d(100, 60, 200), elevation: 0, color: CHALK, doors: 2 },
  { id: 'wardrobe-3', kind: 'wardrobe', group: 'fStorage', name: '衣柜 (三门)', nameEn: 'Wardrobe (3 doors)', nameFr: 'Armoire (3 portes)', type: 'Wardrobe, 3 doors', dims: d(150, 60, 220), elevation: 0, color: CHALK, doors: 3 },
  { id: 'drawers', kind: 'drawers', group: 'fStorage', name: '五斗柜', nameEn: 'Chest of 5 drawers', nameFr: 'Commode 5 tiroirs', type: 'Chest of drawers, ash', dims: d(80, 45, 110), elevation: 0, color: ASH },
  { id: 'sideboard', kind: 'sideboard', group: 'fStorage', name: '餐边柜', nameEn: 'Sideboard', nameFr: 'Buffet', type: 'Sideboard with doors, walnut', dims: d(160, 45, 78), elevation: 0, color: WALNUT, doors: 3 },
  { id: 'record-cabinet', kind: 'recordCabinet', group: 'fStorage', name: '黑胶唱片柜 / 音响边柜', nameEn: 'Vinyl record console', nameFr: 'Meuble vinyles et platine', type: 'Mid-century walnut vinyl record cabinet with turntable and LP dividers', dims: d(110, 42, 76), elevation: 0, color: WALNUT },
  { id: 'pantry-cabinet', kind: 'pantryCabinet', group: 'fStorage', name: '高身餐具储物柜 (上玻璃下实门)', nameEn: 'Tall pantry hutch cabinet', nameFr: 'Vaisselier haut (verre et portes)', type: 'Tall kitchen pantry hutch with glass upper doors, china dishes and lower cabinet', dims: d(90, 42, 195), elevation: 0, color: CHALK },
  { id: 'entry-bench-rack', kind: 'entryBenchRack', group: 'fStorage', name: '入户换鞋长凳 (带藤编抽屉)', nameEn: 'Entryway shoe bench (baskets)', nameFr: 'Banc d’entrée (3 paniers)', type: 'Entryway shoe bench with padded seat cushion and 3 woven rattan baskets', dims: d(105, 36, 48), elevation: 0, color: OAK },
  { id: 'tv-bench', kind: 'tvBench', group: 'fStorage', name: '电视柜 (低柜)', nameEn: 'TV bench (low)', nameFr: 'Meuble TV (bas)', type: 'TV bench with drawers and open shelf, oak', dims: d(180, 40, 48), elevation: 0, color: OAK },
  { id: 'tv-bench-shelf', kind: 'tvBenchShelf', group: 'fStorage', name: '电视低柜 (方腿开放层板)', nameEn: 'TV bench (open shelf)', nameFr: 'Meuble TV (étagère ouverte)', type: 'Low TV bench with thick square legs and one open lower shelf, matte white', dims: d(90, 26, 45), elevation: 0, color: CHALK },
  { id: 'tv-wall-unit', kind: 'tvWallUnit', group: 'fStorage', name: '电视墙组合柜', nameEn: 'TV wall unit', nameFr: 'Meuble TV mural combiné', type: 'TV wall unit, low drawer cabinet, 2 glass-door towers and a bridge shelf, oak', dims: d(260, 42, 200), elevation: 0, color: '#d8bf98' },
  { id: 'ironing-board', kind: 'ironingBoard', group: 'fStorage', name: '熨衣板 (带熨斗)', nameEn: 'Ironing board (with iron)', nameFr: 'Table à repasser (avec fer)', type: 'Ironing board, padded cotton cover, steel legs, iron on its rest', dims: d(130, 38, 90), elevation: 0, color: STEEL },
  { id: 'bookcase', kind: 'bookcase', group: 'fStorage', name: '书架 (开放式)', nameEn: 'Bookcase (open)', nameFr: 'Bibliothèque (ouverte)', type: 'Bookcase, open shelves', dims: d(80, 30, 200), elevation: 0, color: CHALK, shelves: 5 },
  { id: 'bookcase-cube', kind: 'bookcaseCube', group: 'fStorage', name: '方格书柜 (2×4 格子柜)', nameEn: 'Cube shelving (2x4)', nameFr: 'Étagère cubes (2×4)', type: 'Cube shelving unit with 2 storage baskets, matte white', dims: d(78, 39, 147), elevation: 0, color: CHALK },
  { id: 'ladder-shelf', kind: 'ladderShelf', group: 'fStorage', name: '梯形置物架 (五层靠墙)', nameEn: 'Ladder bookshelf (5-tier)', nameFr: 'Étagère échelle (5 niveaux)', type: 'Leaning A-frame ladder bookshelf, 5 shelves, solid oak', dims: d(64, 38, 178), elevation: 0, color: OAK },
  { id: 'corner-shelf', kind: 'cornerShelf', group: 'fStorage', name: '转角置物架 (五层)', nameEn: 'Corner shelf (5 tiers)', nameFr: 'Étagère d’angle (5 niveaux)', type: 'Corner shelf, 5 quarter-round walnut shelves on black steel posts', dims: d(42, 42, 160), elevation: 0, color: WALNUT },
  { id: 'file-cabinet', kind: 'fileCabinet', group: 'fStorage', name: '移动文件柜 (三抽屉)', nameEn: 'Rolling file cabinet (3-drawer)', nameFr: 'Caisson à roulettes (3 tiroirs)', type: 'Under-desk rolling drawer unit, 3 drawers, matte white', dims: d(42, 50, 60), elevation: 0, color: '#f0efeb' },
  { id: 'laundry-hamper', kind: 'laundryHamper', group: 'fStorage', name: '脏衣篮 (双格带盖)', nameEn: 'Double laundry hamper', nameFr: 'Panier à linge (double)', type: 'Divided 2-section laundry hamper with lid, woven bamboo and linen', dims: d(66, 38, 64), elevation: 0, color: '#cfc1a8' },
  { id: 'toy-storage', kind: 'toyStorage', group: 'fStorage', name: '儿童玩具收纳架 (九宫格斜斗)', nameEn: 'Kids toy storage organizer', nameFr: 'Meuble de rangement jouets', type: 'Kids toy storage shelf with 9 pastel bins, solid ash frame', dims: d(92, 34, 88), elevation: 0, color: '#e6d7bd' },
  { id: 'shoe-cabinet', kind: 'shoeCabinet', group: 'fStorage', name: '超薄翻斗鞋柜 (三层)', nameEn: 'Slim shoe cabinet (3-tier)', nameFr: 'Meuble à chaussures fin (3 tiroirs)', type: 'Slim entryway shoe cabinet, 3 tilt compartments, oak top', dims: d(80, 26, 112), elevation: 0, color: CHALK },
  { id: 'shoe-rack', kind: 'shoeRack', group: 'fStorage', name: '开放式鞋架 (四层)', nameEn: 'Open shoe rack (4 tiers)', nameFr: 'Étagère à chaussures (4 niveaux)', type: 'Open shoe rack, 4 tiers of rails, solid oak', dims: d(80, 30, 80), elevation: 0, color: OAK },
  { id: 'drying-rack', kind: 'dryingRack', group: 'fStorage', name: '落地晾衣架 (折翼)', nameEn: 'Clothes drying rack (wings)', nameFr: 'Étendoir à linge (ailes)', type: 'Floor-standing wing clothes drying rack, stainless steel', dims: d(170, 56, 105), elevation: 0, color: STEEL },
  { id: 'kitchen-island', kind: 'kitchenIsland', group: 'fStorage', name: '厨房中岛台', nameEn: 'Kitchen island', nameFr: 'Îlot de cuisine', type: 'Kitchen island, oak butcher-block top, drawers and open shelves', dims: d(130, 75, 90), elevation: 0, color: '#eef0ec' },
  { id: 'display-cabinet', kind: 'displayCabinet', group: 'fStorage', name: '玻璃展示柜', nameEn: 'Glass-door display cabinet', nameFr: 'Vitrine portes vitrées', type: 'Display cabinet, powder-coated steel and glass, 4 shelves', dims: d(80, 40, 180), elevation: 0, color: CHARCOAL, shelves: 4 },
  { id: 'rolling-cart', kind: 'rollingCart', group: 'fStorage', name: '移动小推车 (三层置物架)', nameEn: 'Rolling utility cart (3-tier)', nameFr: 'Desserte à roulettes (3 niveaux)', type: 'Kitchen trolley rolling utility cart, 3 mesh baskets, powder-coated steel', dims: d(45, 35, 78), elevation: 0, color: '#859c92' },
  { id: 'wine-cabinet', kind: 'wineCabinet', group: 'fStorage', name: '酒柜 / 咖啡角高柜', nameEn: 'Bar & coffee cabinet', nameFr: 'Meuble bar / coin café', type: 'Wine and coffee bar cabinet with bottle rack and fluted doors, walnut', dims: d(90, 42, 145), elevation: 0, color: WALNUT },
  { id: 'wicker-drawers', kind: 'wickerDrawers', group: 'fStorage', name: '藤编三层收纳抽屉 (黑色)', nameEn: 'Wicker drawer tower (3 baskets)', nameFr: 'Tour de rangement en osier (3 tiroirs)', type: 'Small black plastic wicker storage tower, 3 basket drawers with cut-out handles, black wire frame', dims: d(27, 20, 36), elevation: 0.9, color: '#4a4a4a' },
  { id: 'coat-rack', kind: 'coatRack', group: 'fStorage', name: '落地实木衣帽架', nameEn: 'Standing coat rack (oak)', nameFr: 'Porte-manteau sur pied (chêne)', type: 'Standing tripod coat rack, solid oak with tray', dims: d(46, 46, 176), elevation: 0, color: OAK },

  { id: 'floor-lamp', kind: 'floorLamp', group: 'fDecor', name: '落地灯 (布艺灯罩)', nameEn: 'Floor lamp (fabric shade)', nameFr: 'Lampadaire (abat-jour en tissu)', type: 'Floor lamp, fabric shade, metal stand', dims: d(40, 40, 158), elevation: 0, color: '#f1e8d8' },
  { id: 'arc-lamp', kind: 'arcLamp', group: 'fDecor', name: '弧形钓鱼落地灯', nameEn: 'Arc floor lamp', nameFr: 'Lampadaire arc', type: 'Arc floor lamp, marble base, curved metal stem, fabric shade', dims: d(118, 36, 192), elevation: 0, color: '#f2eadc' },
  { id: 'table-lamp', kind: 'tableLamp', group: 'fDecor', name: '床头台灯 (陶瓷底座)', nameEn: 'Table lamp (ceramic)', nameFr: 'Lampe de table (céramique)', type: 'Table lamp, ribbed ceramic base, linen shade', dims: d(28, 28, 44), elevation: 0.52, color: '#efe6d6' },
  { id: 'desk-lamp', kind: 'deskLamp', group: 'fDecor', name: '护眼折叠台灯 (长臂金属)', nameEn: 'Architect desk lamp', nameFr: 'Lampe de bureau articulée', type: 'Articulated swing-arm architect desk lamp, matte metal and brass', dims: d(18, 44, 52), elevation: 0.75, color: '#2b2e33' },
  { id: 'pendant-lamp', kind: 'pendantLamp', group: 'fDecor', name: '吊灯 (极简穹顶)', nameEn: 'Pendant lamp (dome)', nameFr: 'Suspension lumineuse (dôme)', type: 'Pendant ceiling lamp, matte dome shade, brass collar', dims: d(42, 42, 110), elevation: 1.5, color: '#e8e2d5' },
  { id: 'wastebasket', kind: 'wastebasket', group: 'fDecor', name: '网格纸篓 (办公室)', nameEn: 'Mesh wastebasket', nameFr: 'Corbeille à papier grillagée', type: 'Round black metal mesh wastepaper basket (trash can), open top', dims: d(28, 28, 33), elevation: 0, color: BLACK },
  { id: 'christmas-tree', kind: 'christmasTree', group: 'fDecor', name: '圣诞树 (彩灯彩球)', nameEn: 'Christmas tree (decorated)', nameFr: 'Sapin de Noël (décoré)', type: 'Decorated artificial Christmas tree, red and white tinsel, red and gold baubles, warm fairy lights, red star topper, knitted tree skirt', dims: d(130, 130, 210), elevation: 0, color: '#2c5a30' },
  { id: 'floor-mirror', kind: 'floorMirror', group: 'fDecor', name: '落地镜 (实木框)', nameEn: 'Floor mirror (wooden frame)', nameFr: 'Miroir sur pied (cadre en bois)', type: 'Standing floor mirror, oak frame', dims: d(55, 40, 170), elevation: 0, color: OAK },
  { id: 'room-divider', kind: 'roomDivider', group: 'fDecor', name: '折叠屏风隔断 (四扇木格栅)', nameEn: 'Folding room divider (4-panel)', nameFr: 'Paravent pliable (4 panneaux)', type: 'Folding 4-panel slatted oak and linen room divider screen', dims: d(168, 32, 178), elevation: 0, color: OAK },
  { id: 'fireplace-mantel', kind: 'fireplaceMantel', group: 'fDecor', name: '装饰壁炉 (仿真火焰壁炉架)', nameEn: 'Decorative fireplace mantel', nameFr: 'Cheminée décorative', type: 'Decorative fluted fireplace mantel with hearth logs and warm embers', dims: d(120, 34, 104), elevation: 0, color: '#f0ede6' },
  { id: 'upright-piano', kind: 'uprightPiano', group: 'fFun', name: '立式钢琴 (带琴凳)', nameEn: 'Upright piano (with bench)', nameFr: 'Piano droit (avec banquette)', type: 'Upright acoustic piano with bench, satin black and brass pedals', dims: d(148, 62, 118), elevation: 0, color: BLACK },
  { id: 'pool-table', kind: 'poolTable', group: 'fFun', name: '台球桌', nameEn: 'Pool table', nameFr: 'Billard', type: 'Pool table, walnut frame, green cloth, 6 pockets, balls and cue', dims: d(254, 142, 80), elevation: 0, color: WALNUT },
  { id: 'rocking-horse', kind: 'rockingHorse', group: 'fFun', name: '木马摇摇马', nameEn: 'Rocking horse', nameFr: 'Cheval à bascule', type: 'Wooden rocking horse with saddle and handle', dims: d(88, 34, 66), elevation: 0, color: ASH },
  { id: 'easel-stand', kind: 'easelStand', group: 'fFun', name: '实木落地画架 (带画布)', nameEn: 'Wooden art easel (with canvas)', nameFr: 'Chevalet de peintre en bois', type: 'Solid oak tripod studio easel with stretched painting canvas', dims: d(62, 68, 165), elevation: 0, color: OAK },
  { id: 'cat-tree', kind: 'catTree', group: 'fPet', name: '猫爬架 (剑麻猫窝)', nameEn: 'Cat tree tower', nameFr: 'Arbre à chat', type: 'Multi-level cat tree tower with condo house, sisal posts and top bed', dims: d(60, 52, 148), elevation: 0, color: '#d4c8b4' },
  { id: 'pet-bed', kind: 'petBed', group: 'fPet', name: '宠物窝 (圆形)', nameEn: 'Round pet bed', nameFr: 'Panier rond pour animal', type: 'Round plush pet bed with bolster rim and soft cushion', dims: d(70, 70, 22), elevation: 0, color: '#b9a48c' },
  { id: 'dog-crate', kind: 'dogCrate', group: 'fPet', name: '木质狗笼 (可当边几)', nameEn: 'Wooden dog crate', nameFr: 'Cage pour chien en bois', type: 'Wooden dog crate end table, slatted sides, barred front door, cushion', dims: d(92, 62, 70), elevation: 0, color: OAK },
  { id: 'litter-cabinet', kind: 'litterCabinet', group: 'fPet', name: '猫砂盆柜 (侧开洞)', nameEn: 'Litter box cabinet', nameFr: 'Meuble à litière', type: 'Litter box cabinet, 2 doors, side cat entrance, brass legs', dims: d(90, 50, 68), elevation: 0, color: CHALK },
  { id: 'pet-feeder', kind: 'petFeeder', group: 'fPet', name: '宠物喂食台 (双碗)', nameEn: 'Raised pet feeder (2 bowls)', nameFr: 'Gamelle surélevée (2 bols)', type: 'Raised pet feeding station, wooden stand, 2 stainless steel bowls', dims: d(46, 24, 15), elevation: 0, color: OAK },
  { id: 'aquarium-stand', kind: 'aquariumStand', group: 'fPet', name: '生态鱼缸柜 (带底柜与造景)', nameEn: 'Aquarium tank on cabinet', nameFr: 'Aquarium sur meuble', type: 'Rimless glass aquarium with aquatic plants, light bar and storage cabinet', dims: d(90, 42, 132), elevation: 0, color: '#2a2d32' },
  { id: 'treadmill', kind: 'treadmill', group: 'fFun', name: '家用折叠跑步机', nameEn: 'Folding treadmill', nameFr: 'Tapis de course pliable', type: 'Home folding treadmill with console display and handrails', dims: d(76, 156, 126), elevation: 0, color: '#2a2d32' },
  { id: 'play-tent', kind: 'playTent', group: 'fFun', name: '儿童游戏帐篷', nameEn: 'Kids play tent', nameFr: 'Tipi pour enfant', type: 'Kids play tent, canvas teepee on 5 wooden poles, floor mat', dims: d(120, 120, 165), elevation: 0, color: '#ece4d4' },
  { id: 'exercise-bike', kind: 'exerciseBike', group: 'fFun', name: '家用动感单车 / 健身车', nameEn: 'Indoor exercise bike', nameFr: 'Vélo d’appartement', type: 'Indoor spin exercise bike with flywheel, adjustable saddle and handlebars', dims: d(54, 110, 116), elevation: 0, color: '#292c31' },
  { id: 'mahjong-table', kind: 'mahjongTable', group: 'fFun', name: '自动麻将桌 / 棋牌桌', nameEn: 'Automatic mahjong table', nameFr: 'Table de mahjong / jeux', type: 'Square game and automatic mahjong table with felt mat and pedestal', dims: d(96, 96, 76), elevation: 0, color: '#2f343a' },
  { id: 'rug', kind: 'rug', group: 'fDecor', name: '地毯 160×230', nameEn: 'Rug 160x230', nameFr: 'Tapis 160×230', type: 'Rug, low pile, bordered', dims: d(160, 230, 1.2), elevation: 0, color: '#c9bca5' },
  { id: 'round-rug', kind: 'roundRug', group: 'fDecor', name: '圆地毯 Ø200', nameEn: 'Round rug 200 cm', nameFr: 'Tapis rond Ø200', type: 'Round rug, low pile', dims: d(200, 200, 1.2), elevation: 0, color: '#9aa7a1' },

  { id: 'radiator', kind: 'radiator', group: 'climate', name: '暖气片', nameEn: 'Radiator', nameFr: 'Radiateur', type: 'Radiator', dims: d(80, 10, 60), elevation: 0.15, color: WHITE },
];

export const APPLIANCE_PREFIX = 'appliance:';

/** pieces taken out of the library, drawn as a close one so saved scenes keep them (with their own size) */
const RETIRED: Record<string, string> = { 'tv-65': 'tv-55' };

/** pieces no longer offered in the library but still drawn as they were where a scene has them */
const HIDDEN: ApplianceDef[] = [
  { id: 'dining-table', kind: 'diningTable', group: 'fTable', name: '餐桌 (6 人)', nameEn: 'Dining table (6 seats)', nameFr: 'Table à manger (6 places)', type: 'Dining table, solid oak', dims: d(160, 90, 75), elevation: 0, color: OAK },
  { id: 'bed-king', kind: 'bed', group: 'fBed', name: '大床 180×200 (软包)', nameEn: 'King bed 180x200 (upholstered)', nameFr: 'Grand lit 180×200 (rembourré)', type: 'Bed frame with upholstered headboard and mattress', dims: d(192, 216, 110), elevation: 0, color: '#9a948b' },
  { id: 'bed-high-oak', kind: 'bedHigh', group: 'fBed', name: '高箱床 160×200', nameEn: 'High bed frame 160x200', nameFr: 'Lit haut 160×200', type: 'Bed frame with high sides and tall headboard, oak veneer, mattress', dims: d(177, 211, 100), elevation: 0, color: '#d4b27e' },
];

export function applianceDef(catalogId: string): ApplianceDef | null {
  const raw = catalogId.startsWith(APPLIANCE_PREFIX) ? catalogId.slice(APPLIANCE_PREFIX.length) : catalogId;
  const id = RETIRED[raw] ?? raw;
  return APPLIANCES.find((a) => a.id === id) ?? HIDDEN.find((a) => a.id === id) ?? null;
}

/** an appliance's short description in the current UI language */
export function applianceType(a: ApplianceDef): string {
  const tr = APPLIANCE_TYPES[a.id];
  return tr ? pick(a.type, tr[0], tr[1]) : a.type;
}

/** a placed item's description: a built-in piece's own type in the current language, any other as stored */
export function itemType(f: Pick<FurnitureItem, 'type' | 'catalogId' | 'source'>): string {
  if (f.source !== 'appliance') return f.type;
  const def = applianceDef(f.catalogId);
  return def && f.type === def.type ? applianceType(def) : f.type;
}

/** an appliance's name in the current UI language */
export function applianceName(a: ApplianceDef): string {
  return pick(a.nameEn, a.name, a.nameFr);
}

/**
 * The name to show for a placed item. Built-in appliances store their Chinese
 * name (as scenes always have), so while that name is unchanged it is shown
 * in the current language; any other name is the user's own and is shown as is.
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

/**
 * The house furniture piece closest to a product type ("3-seat sofa",
 * "Bed frame with storage"…): what a piece from the former IKEA catalogue
 * in an old save becomes. Null when nothing in the range fits.
 */
const STAND_INS: [RegExp, string][] = [
  [/corner sofa|sectional|chaise/i, 'corner-sofa'],
  [/2-seat|two-seat|loveseat/i, 'sofa-2'],
  [/sofa|couch/i, 'sofa-3'],
  [/armchair|recliner/i, 'armchair'],
  [/footstool|pouffe|ottoman/i, 'ottoman'],
  [/bedside|nightstand/i, 'bedside'],
  [/day-?bed|day bed/i, 'daybed'],
  [/bunk|loft bed|single|90x|cot\b|crib/i, 'bed-single'],
  [/\bbed\b|bed frame/i, 'bed-double'],
  [/coffee table/i, 'coffee-table'],
  [/side table|lamp table/i, 'side-table'],
  [/round/i, 'round-table'],
  [/sit.?stand|standing desk|height.?adjustable/i, 'standing-desk'],
  [/trestle/i, 'trestle-desk'],
  [/desk/i, 'desk'],
  [/table/i, 'dining-table-4'],
  [/office chair|swivel/i, 'office-chair'],
  [/bar stool with backrest|bar chair|folding bar/i, 'bar-chair'],
  [/bar stool/i, 'bar-stool'],
  [/bench(?!.*tv)/i, 'bench'],
  [/chair|stool/i, 'dining-chair'],
  [/wardrobe/i, 'wardrobe-2'],
  [/chest of|drawer|commode|dresser/i, 'drawers'],
  [/tv bench|tv unit|tv storage/i, 'tv-bench'],
  [/bookcase|shelving|shelf/i, 'bookcase'],
  [/sideboard|cabinet|cupboard|storage/i, 'sideboard'],
  [/lamp|light/i, 'floor-lamp'],
  [/mirror/i, 'floor-mirror'],
  [/rug|carpet/i, 'rug'],
];

export function furnitureStandIn(type: string): ApplianceDef | null {
  const hit = STAND_INS.find(([re]) => re.test(type));
  return hit ? applianceDef(hit[1]) : null;
}

/**
 * Old saves can hold pieces from the former IKEA catalogue (source "ikea",
 * with links to its models and photos). On load each becomes the closest piece
 * of the house range, keeping its place, size, turn and the user's own name;
 * with no close piece it stays as a plain box of its size.
 */
export function migrateLegacyFurniture(f: FurnitureItem): FurnitureItem {
  if ((f.source as string) !== 'ikea') return f;
  const { modelUrl, productUrl, imageUrl, variant, fittedToModel, scaleModel, materials, mattress, ...rest } = f;
  const def = furnitureStandIn(f.type);
  if (!def) return { ...rest, source: 'placeholder' };
  return {
    ...rest,
    ...furnitureFromAppliance(def, f.position),
    id: f.id,
    dims: f.dims,
    rotation: f.rotation,
    elevation: f.elevation,
    ...(f.label ? { label: f.label } : {}),
  };
}
