/**
 * Chinese names for English furniture types
 * ("2-seat sofa", "TV bench"), for the tour guide to say. Longer phrases are
 * tried first, so "coffee table" wins over "table".
 */
const ZH_TYPES: [RegExp, string][] = [
  [/corner sofa/i, '转角沙发'],
  [/sofa-?bed/i, '沙发床'],
  [/3-seat sofa|three-seat sofa/i, '三人沙发'],
  [/2-seat sofa|two-seat sofa/i, '双人沙发'],
  [/sofa|couch/i, '沙发'],
  [/chaise longue|chaise lounge/i, '贵妃榻'],
  [/beanbag/i, '懒人沙发'],
  [/armchair/i, '扶手椅'],
  [/footstool|pouffe/i, '脚凳'],
  [/coffee table/i, '茶几'],
  [/side table/i, '边桌'],
  [/bedside table|nightstand/i, '床头柜'],
  [/dining table/i, '餐桌'],
  [/bar table/i, '吧台桌'],
  [/desk/i, '书桌'],
  [/dressing table/i, '梳妆台'],
  [/table/i, '桌子'],
  [/tv bench|tv unit|tv storage/i, '电视柜'],
  [/sideboard/i, '餐边柜'],
  [/chest of (\d+ )?drawers|drawer unit/i, '抽屉柜'],
  [/wall cabinet/i, '吊柜'],
  [/high cabinet/i, '高柜'],
  [/base cabinet/i, '地柜'],
  [/glass-door cabinet|display cabinet/i, '玻璃门柜'],
  [/wardrobe/i, '衣柜'],
  [/bookcase/i, '书柜'],
  [/shelving unit|shelf unit|wall shelf|shelf/i, '置物架'],
  [/cabinet/i, '柜子'],
  [/storage/i, '储物柜'],
  [/bunk bed|loft bed/i, '双层床'],
  [/cot|crib/i, '婴儿床'],
  [/bed frame|bed/i, '床'],
  [/bar stool/i, '吧台凳'],
  [/stool/i, '凳子'],
  [/bench/i, '长凳'],
  [/office chair|swivel chair/i, '办公椅'],
  [/chair/i, '椅子'],
  [/kitchen trolley|trolley/i, '推车'],
  [/kitchen island|island/i, '厨房岛台'],
  [/bar counter|half wall/i, '吧台'],
  [/mirror/i, '镜子'],
  [/pendant.*lamp|ceiling lamp/i, '吊灯'],
  [/floor lamp/i, '落地灯'],
  [/lamp|light/i, '灯'],
  [/piano/i, '钢琴'],
  [/rug/i, '地毯'],
  [/plant/i, '绿植'],
  [/clock/i, '挂钟'],
  [/picture|frame|poster/i, '挂画'],
];

export function zhFurnitureType(type: string): string | null {
  for (const [re, zh] of ZH_TYPES) if (re.test(type)) return zh;
  return null;
}

/**
 * French names for the same catalogue types, without an article (the guide
 * says "Voici : canapé 3 places KIVIK"). Same order as ZH_TYPES.
 */
const FR_TYPES: [RegExp, string][] = [
  [/corner sofa/i, 'canapé d’angle'],
  [/sofa-?bed/i, 'canapé convertible'],
  [/3-seat sofa|three-seat sofa/i, 'canapé 3 places'],
  [/2-seat sofa|two-seat sofa/i, 'canapé 2 places'],
  [/sofa|couch/i, 'canapé'],
  [/chaise longue|chaise lounge/i, 'méridienne'],
  [/beanbag/i, 'pouf poire'],
  [/armchair/i, 'fauteuil'],
  [/footstool|pouffe/i, 'repose-pieds'],
  [/coffee table/i, 'table basse'],
  [/side table/i, 'table d’appoint'],
  [/bedside table|nightstand/i, 'table de chevet'],
  [/dining table/i, 'table à manger'],
  [/bar table/i, 'table de bar'],
  [/desk/i, 'bureau'],
  [/dressing table/i, 'coiffeuse'],
  [/table/i, 'table'],
  [/tv bench|tv unit|tv storage/i, 'meuble TV'],
  [/sideboard/i, 'buffet'],
  [/chest of (\d+ )?drawers|drawer unit/i, 'commode'],
  [/wall cabinet/i, 'élément mural'],
  [/high cabinet/i, 'armoire haute'],
  [/base cabinet/i, 'élément bas'],
  [/glass-door cabinet|display cabinet/i, 'vitrine'],
  [/wardrobe/i, 'armoire'],
  [/bookcase/i, 'bibliothèque'],
  [/shelving unit|shelf unit|wall shelf|shelf/i, 'étagère'],
  [/cabinet/i, 'meuble de rangement'],
  [/storage/i, 'rangement'],
  [/bunk bed|loft bed/i, 'lit superposé'],
  [/cot|crib/i, 'lit bébé'],
  [/bed frame|bed/i, 'lit'],
  [/bar stool/i, 'tabouret de bar'],
  [/stool/i, 'tabouret'],
  [/bench/i, 'banc'],
  [/office chair|swivel chair/i, 'chaise de bureau'],
  [/chair/i, 'chaise'],
  [/kitchen trolley|trolley/i, 'desserte'],
  [/kitchen island|island/i, 'îlot de cuisine'],
  [/bar counter|half wall/i, 'comptoir'],
  [/mirror/i, 'miroir'],
  [/pendant.*lamp|ceiling lamp/i, 'suspension'],
  [/floor lamp/i, 'lampadaire'],
  [/lamp|light/i, 'lampe'],
  [/piano/i, 'piano'],
  [/rug/i, 'tapis'],
  [/plant/i, 'plante'],
  [/clock/i, 'horloge'],
  [/picture|frame|poster/i, 'cadre'],
];

export function frFurnitureType(type: string): string | null {
  for (const [re, fr] of FR_TYPES) if (re.test(type)) return fr;
  return null;
}
