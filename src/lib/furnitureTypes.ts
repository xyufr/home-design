/**
 * Chinese names for the English product types the IKEA catalogue gives
 * ("2-seat sofa", "TV bench"), for the tour guide to say. Longer phrases are
 * tried first, so "coffee table" wins over "table".
 */
const ZH_TYPES: [RegExp, string][] = [
  [/corner sofa/i, '转角沙发'],
  [/sofa-?bed/i, '沙发床'],
  [/3-seat sofa|three-seat sofa/i, '三人沙发'],
  [/2-seat sofa|two-seat sofa/i, '双人沙发'],
  [/sofa|couch/i, '沙发'],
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
  [/floor lamp/i, '落地灯'],
  [/lamp|light/i, '灯'],
  [/rug/i, '地毯'],
  [/plant/i, '绿植'],
  [/clock/i, '挂钟'],
  [/picture|frame|poster/i, '挂画'],
];

export function zhFurnitureType(type: string): string | null {
  for (const [re, zh] of ZH_TYPES) if (re.test(type)) return zh;
  return null;
}
