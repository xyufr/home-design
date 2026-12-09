import type { FurnitureItem, Scene } from '../types/scene';
import { applianceDef, isFurnitureGroup, itemName } from './appliances';
import { roomIndexAt, sceneRooms } from './rooms';
import { t } from '../i18n';

/** furniture of one room (or, without closed rooms, of one kind), as the 已添加 list shows it */
export interface RoomGroup {
  id: string;
  label: string;
  items: FurnitureItem[];
  room?: { index: number; area: number; locked: boolean; named: boolean; order?: number };
}

function kindOf(f: FurnitureItem): 'furniture' | 'appliance' {
  if (f.source === 'appliance') {
    const def = applianceDef(f.catalogId);
    return !def || isFurnitureGroup(def) ? 'furniture' : 'appliance';
  }
  return 'furniture';
}

const ORDER = { furniture: 0, appliance: 1 } as const;
const KINDS = ['furniture', 'appliance'] as const;
const labelCollator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
const compareLabel = (a: string, b: string) => labelCollator.compare(a, b);
/** rooms with a dragged-in place first, in that order */
const byOrder = (a?: number, b?: number) => (a ?? Infinity) - (b ?? Infinity) || 0;
const byKindAndName = (a: FurnitureItem, b: FurnitureItem) =>
  ORDER[kindOf(a)] - ORDER[kindOf(b)] || compareLabel(itemName(a), itemName(b));

/**
 * Everything placed, grouped by the room it stands in (rooms in the order
 * the user dragged them to, the rest after them by label), then pieces outside every room. Without closed
 * rooms, grouped by kind. Empty rooms are kept only when named or locked.
 */
export function furnitureByRoom(scene: Pick<Scene, 'walls' | 'rooms' | 'furniture'>): RoomGroup[] {
  const { furniture } = scene;
  const map = sceneRooms(scene);
  if (!map || !map.rooms.length) {
    return KINDS.map((id) => ({
      id,
      label: t(`placed.group.${id}`),
      items: furniture.filter((f) => kindOf(f) === id).sort(byKindAndName),
    })).filter((g) => g.items.length);
  }
  const per = new Map<number, FurnitureItem[]>();
  for (const f of furniture) {
    const i = roomIndexAt(map, f.position);
    let arr = per.get(i);
    if (!arr) per.set(i, (arr = []));
    arr.push(f);
  }
  const out: RoomGroup[] = map.rooms
    .map((r) => ({
      id: r.meta ? `room:${r.meta.id}` : `room${r.index}`,
      label: r.name,
      items: (per.get(r.index) ?? []).sort(byKindAndName),
      room: { index: r.index, area: r.area, locked: r.locked, named: !!r.meta?.name, order: r.meta?.order },
    }))
    .filter((g) => g.items.length || g.room?.locked || g.room?.named)
    .sort((a, b) => byOrder(a.room!.order, b.room!.order) || compareLabel(a.label, b.label));
  const outside = per.get(-1);
  if (outside?.length) out.push({ id: 'outside', label: t('placed.outside'), items: outside.sort(byKindAndName) });
  return out;
}
