import { useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { applianceDef, isOtherGroup } from '../lib/appliances';
import { formatArticle } from '../lib/catalog';
import type { FurnitureItem } from '../types/scene';
import { roomIndexAt, sceneRooms } from '../lib/rooms';
import { useRuntime } from '../store/runtimeStore';
import { ApplianceIcon } from './ApplianceLibrary';
import { iconKind, ProductIcon } from './ProductIcon';

type Group = { id: string; label: string; items: FurnitureItem[]; room?: { index: number; area: number; locked: boolean; named: boolean } };

function groupOf(f: FurnitureItem): string {
  if (f.source === 'appliance') return isOtherGroup(applianceDef(f.catalogId)) ? 'other' : 'appliance';
  return 'furniture';
}

const ORDER: Record<string, number> = { furniture: 0, appliance: 1, other: 2 };
const byKind = (a: FurnitureItem, b: FurnitureItem) => ORDER[groupOf(a)] - ORDER[groupOf(b)];

const GROUPS: { id: string; label: string }[] = [
  { id: 'furniture', label: '家具' },
  { id: 'appliance', label: '家电' },
  { id: 'other', label: '其他' },
];

/**
 * Everything placed in the scene, grouped by the room it stands in (rooms are
 * the areas the walls enclose); a room can be renamed and locked. Without
 * closed rooms, grouped by kind. Click a row to select it, ✎ to edit it.
 */
export function PlacedItems({ onEdit }: { onEdit: () => void }) {
  const furniture = useScene((s) => s.scene.furniture);
  const walls = useScene((s) => s.scene.walls);
  const roomMeta = useScene((s) => s.scene.rooms);
  const selection = useScene((s) => s.selection);
  const collisions = useScene((s) => s.collisions);
  const [editing, setEditing] = useState<number | null>(null);
  const highlight = useRuntime((s) => s.highlightRoom);
  const collapsed = useRuntime((s) => s.collapsedGroups);
  const toggleHighlight = (i: number) => useRuntime.getState().setHighlightRoom(highlight === i ? null : i);

  const groups: Group[] = useMemo(() => {
    const map = sceneRooms({ walls, rooms: roomMeta });
    if (!map || !map.rooms.length) {
      return GROUPS.map((g) => ({ ...g, items: furniture.filter((f) => groupOf(f) === g.id) })).filter((g) => g.items.length);
    }
    const per = new Map<number, FurnitureItem[]>();
    for (const f of furniture) {
      const i = roomIndexAt(map, f.position);
      let arr = per.get(i);
      if (!arr) per.set(i, (arr = []));
      arr.push(f);
    }
    const out: Group[] = map.rooms.map((r) => ({
      id: r.meta ? `room:${r.meta.id}` : `room${r.index}`,
      label: r.name,
      items: (per.get(r.index) ?? []).sort(byKind),
      room: { index: r.index, area: r.area, locked: r.locked, named: !!r.meta?.name },
    }));
    const outside = per.get(-1);
    if (outside?.length) out.push({ id: 'outside', label: '房间外', items: outside.sort(byKind) });
    // empty rooms stay listed only when the user has named or locked them
    return out.filter((g) => g.items.length || g.room?.locked || g.room?.named);
  }, [furniture, walls, roomMeta]);

  const select = (f: FurnitureItem) => useScene.getState().select({ kind: 'furniture', id: f.id });
  const remove = (f: FurnitureItem) => {
    const st = useScene.getState();
    st.select({ kind: 'furniture', id: f.id });
    st.deleteSelection();
  };

  if (!furniture.length) {
    return <div className="placed-empty muted small">还没有添加家具。从左侧拖到 2D 或 3D 视图中即可放置。</div>;
  }

  return (
    <div className="placed">
      {groups.map((g) => (
        <section key={g.id} className={`placed-group${g.room?.locked ? ' locked' : ''}${g.room && highlight === g.room.index ? ' highlighted' : ''}`}>
          <h3>
            <button
              className="icon-btn group-fold"
              aria-expanded={!collapsed[g.id]}
              title={collapsed[g.id] ? '展开' : '折叠'}
              onClick={() => useRuntime.getState().toggleGroup(g.id)}
            >
              {collapsed[g.id] ? '▸' : '▾'}
            </button>
            {g.room && editing === g.room.index ? (
              <input
                className="room-name"
                autoFocus
                defaultValue={g.label}
                onFocus={(e) => e.target.select()}
                placeholder={`房间 ${g.room.index + 1}`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v !== g.label) useScene.getState().updateRoom(g.room!.index, { name: v || undefined });
                  setEditing(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') {
                    e.currentTarget.value = g.label;
                    setEditing(null);
                  }
                }}
              />
            ) : (
              <span
                className={g.room ? 'room-label' : undefined}
                title={g.room ? '单击在图中加亮，双击重命名' : undefined}
                onClick={() => g.room && toggleHighlight(g.room.index)}
                onDoubleClick={() => g.room && setEditing(g.room.index)}
              >
                {g.label}
              </span>
            )}{' '}
            <span className="muted">
              {g.items.length}
              {g.room ? ` · ${g.room.area.toFixed(1)} m²` : ''}
            </span>
            {g.room && editing !== g.room.index && (
              <button className="icon-btn room-edit" title="重命名房间" onClick={() => setEditing(g.room!.index)}>
                ✎
              </button>
            )}
            {g.room && (
              <button
                className={`icon-btn room-lock${g.room.locked ? ' on' : ''}`}
                aria-pressed={g.room.locked}
                title={g.room.locked ? '已锁定：房间内家具不能选中、移动或旋转，也不能移入。点击解锁' : '锁定房间：房间内家具不能选中或移动'}
                onClick={() => useScene.getState().updateRoom(g.room!.index, { locked: !g.room!.locked })}
              >
                <LockIcon open={!g.room.locked} />
              </button>
            )}
          </h3>
          {!collapsed[g.id] && <ul>
            {g.items.map((f) => {
              const def = f.source === 'appliance' ? applianceDef(f.catalogId) : null;
              const locked = !!g.room?.locked;
              const active = !locked && selection?.kind === 'furniture' && selection.id === f.id;
              const d = f.dims;
              return (
                <li
                  key={f.id}
                  className={`placed-row${active ? ' active' : ''}`}
                  onClick={locked ? undefined : () => select(f)}
                  onDoubleClick={
                    locked
                      ? undefined
                      : () => {
                          select(f);
                          onEdit();
                        }
                  }
                  title={locked ? '房间已锁定，解锁后可选中编辑' : '单击选中，双击编辑属性'}
                >
                  <span className="placed-icon" style={def ? undefined : { color: f.color }}>
                    {def ? <ApplianceIcon kind={def.kind} /> : <ProductIcon kind={iconKind(f.type, f.name)} />}
                  </span>
                  <span className="placed-text">
                    <b>{f.name}</b>
                    <small>
                      {f.source === 'ikea' ? `${formatArticle(f.catalogId)} · ` : ''}
                      {Math.round(d.width * 100)}×{Math.round(d.depth * 100)}×{Math.round(d.height * 100)} cm
                      {collisions[f.id] ? <em className="placed-warn"> · 碰撞</em> : null}
                    </small>
                  </span>
                  {!locked && (
                    <span className="placed-actions">
                      <button
                        className="icon-btn"
                        title="编辑属性"
                        onClick={(e) => {
                          e.stopPropagation();
                          select(f);
                          onEdit();
                        }}
                      >
                        ✎
                      </button>
                      <button
                        className="icon-btn danger"
                        title="删除"
                        onClick={(e) => {
                          e.stopPropagation();
                          remove(f);
                        }}
                      >
                        🗑
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>}
        </section>
      ))}
    </div>
  );
}

/** padlock, shackle closed or swung open */
function LockIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d={open ? 'M5 7V4.6a3 3 0 0 1 5.8-1' : 'M5 7V5a3 3 0 0 1 6 0v2'} />
      <rect x="3" y="7" width="10" height="7" rx="1.5" fill={open ? 'none' : 'currentColor'} />
      {open && <path d="M8 9.6v1.8" />}
    </svg>
  );
}
