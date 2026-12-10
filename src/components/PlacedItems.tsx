import { useEffect, useMemo, useState } from 'react';
import { useFlash } from '../store/flashStore';
import { useScene } from '../store/sceneStore';
import { applianceDef, itemName } from '../lib/appliances';
import type { FurnitureItem, Opening } from '../types/scene';
import { openingStyle, styleDef } from '../lib/openingStyles';
import { OpeningThumb } from './OpeningPalette';
import { furnitureByRoom, type RoomGroup } from '../lib/roomGroups';
import { useRuntime } from '../store/runtimeStore';
import { FurnitureThumb } from './ApplianceLibrary';
import { iconKind, ProductIcon } from './ProductIcon';
import { useLang, useT } from '../i18n';

type Group = RoomGroup;

/** set while a row of the list itself is being clicked: the list then needn't point the item out */
let pickedInList = false;
const markListPick = () => {
  pickedInList = true;
  setTimeout(() => (pickedInList = false), 0);
};

/**
 * When something is selected elsewhere (the 2D plan, the 3D view), scroll its
 * row into view and make it blink, so it is easy to find in the list.
 */
function usePointOutRow(key: string | null) {
  useEffect(() => {
    if (!key || pickedInList) return;
    let raf = requestAnimationFrame(() => {
      // a second frame: a folded group opens first
      raf = requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(`.placed-row[data-key="${CSS.escape(key)}"]`);
        if (!row) return;
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row.classList.remove('row-flash');
        void row.offsetWidth; // restart the animation
        row.classList.add('row-flash');
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [key]);
}

/**
 * Everything placed in the scene, grouped by the room it stands in (rooms are
 * the areas the walls enclose); a room can be renamed and locked. Without
 * closed rooms, grouped by kind. Click a row to select it, ✎ to edit it.
 */
export function PlacedItems({ onEdit }: { onEdit: () => void }) {
  const furniture = useScene((s) => s.scene.furniture);
  const openings = useScene((s) => s.scene.openings);
  const hasWalls = useScene((s) => s.scene.walls.length > 0);
  const walls = useScene((s) => s.scene.walls);
  const roomMeta = useScene((s) => s.scene.rooms);
  const selection = useScene((s) => s.selection);
  const picked = useScene((s) => s.picked);
  const collisions = useScene((s) => s.collisions);
  const [editing, setEditing] = useState<number | null>(null);
  // dragging a room's title row to reorder the rooms
  const [dragRoom, setDragRoom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<{ index: number; after: boolean } | null>(null);
  const t = useT();
  const lang = useLang();
  const highlight = useRuntime((s) => s.highlightRoom);
  const overrides = useRuntime((s) => s.collapsedGroups);
  const foldedByDefault = useRuntime((s) => s.groupsFolded);
  const isFolded = (id: string) => overrides[id] ?? foldedByDefault;
  usePointOutRow(selection && (selection.kind === 'furniture' || selection.kind === 'opening') ? `${selection.kind}:${selection.id}` : null);
  const toggleHighlight = (i: number) => useRuntime.getState().setHighlightRoom(highlight === i ? null : i);

  const groups: Group[] = useMemo(
    () => furnitureByRoom({ walls, rooms: roomMeta, furniture }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [furniture, walls, roomMeta, lang],
  );

  // the selected piece's room opens, so it shows in the list
  const selectedId = selection?.kind === 'furniture' ? selection.id : null;
  useEffect(() => {
    if (!selectedId) return;
    const g = groups.find((x) => x.items.some((f) => f.id === selectedId));
    if (g) useRuntime.getState().unfoldGroup(g.id);
  }, [selectedId, groups]);

  const select = (f: FurnitureItem) => useScene.getState().select({ kind: 'furniture', id: f.id });
  const pick = (f: FurnitureItem, locked: boolean) => {
    markListPick();
    if (!locked) select(f);
    useFlash.getState().flash('furniture', f.id);
  };
  const remove = (f: FurnitureItem) => {
    const st = useScene.getState();
    st.select({ kind: 'furniture', id: f.id });
    st.deleteSelection();
  };

  const roomOrder = groups.filter((g) => g.room).map((g) => g.room!.index);
  const dropRoom = () => {
    if (dragRoom === null || !dropAt || dragRoom === dropAt.index) return;
    const rest = roomOrder.filter((i) => i !== dragRoom);
    const at = rest.indexOf(dropAt.index) + (dropAt.after ? 1 : 0);
    rest.splice(at, 0, dragRoom);
    if (rest.some((i, k) => i !== roomOrder[k])) useScene.getState().reorderRooms(rest);
  };
  const endRoomDrag = () => {
    setDragRoom(null);
    setDropAt(null);
  };

  if (!furniture.length && !openings.length && !hasWalls) {
    return <div className="placed-empty muted small">{t('placed.empty')}</div>;
  }

  return (
    <div className="placed">
      {!furniture.length && <div className="placed-empty muted small">{t('placed.empty')}</div>}
      {groups.map((g) => (
        <section
          key={g.id}
          className={`placed-group${g.room?.locked ? ' locked' : ''}${g.room && highlight === g.room.index ? ' highlighted' : ''}${g.room && dragRoom === g.room.index ? ' dragging' : ''}${g.room && dropAt?.index === g.room.index && dragRoom !== g.room.index ? (dropAt.after ? ' drop-after' : ' drop-before') : ''}`}
          onDragOver={(e) => {
            if (dragRoom === null || !g.room) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const r = e.currentTarget.getBoundingClientRect();
            const after = e.clientY > r.top + Math.min(r.height, 34) / 2;
            if (dropAt?.index !== g.room.index || dropAt.after !== after) setDropAt({ index: g.room.index, after });
          }}
          onDrop={(e) => {
            if (dragRoom === null) return;
            e.preventDefault();
            dropRoom();
            endRoomDrag();
          }}
        >
          <h3
            draggable={!!g.room && editing !== g.room.index}
            className={g.room ? 'room-drag' : undefined}
            title={g.room ? t('placed.dragRoom') : undefined}
            onDragStart={(e) => {
              if (!g.room) return;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', g.label);
              setDragRoom(g.room.index);
            }}
            onDragEnd={endRoomDrag}
          >
            <button
              className="icon-btn group-fold"
              aria-expanded={!isFolded(g.id)}
              title={isFolded(g.id) ? t('placed.expand') : t('placed.collapse')}
              onClick={() => useRuntime.getState().toggleGroup(g.id)}
            >
              {isFolded(g.id) ? '▸' : '▾'}
            </button>
            {g.room && editing === g.room.index ? (
              <input
                className="room-name"
                autoFocus
                defaultValue={g.label}
                onFocus={(e) => e.target.select()}
                placeholder={t('room.default', { n: g.room.index + 1 })}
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
                title={g.room ? t('placed.roomLabelTitle') : undefined}
                onClick={() => g.room && toggleHighlight(g.room.index)}
                onDoubleClick={() => g.room && setEditing(g.room.index)}
              >
                {g.label}
              </span>
            )}{' '}
            <span className="muted placed-stats">
              : {g.items.length}
              {g.room ? ` · ${g.room.area.toFixed(1)} m²` : ''}
            </span>
            {g.room && editing !== g.room.index && (
              <button className="icon-btn room-edit" title={t('placed.rename')} onClick={() => setEditing(g.room!.index)}>
                ✎
              </button>
            )}
            {g.room && (
              <button
                className={`icon-btn room-lock${g.room.locked ? ' on' : ''}`}
                aria-pressed={g.room.locked}
                title={g.room.locked ? t('placed.lockedTitle') : t('placed.lockTitle')}
                onClick={() => useScene.getState().updateRoom(g.room!.index, { locked: !g.room!.locked })}
              >
                <LockIcon open={!g.room.locked} />
              </button>
            )}
          </h3>
          {!isFolded(g.id) && <ul>
            {g.items.map((f) => {
              const def = f.source === 'appliance' ? applianceDef(f.catalogId) : null;
              const roomLocked = !!g.room?.locked;
              const locked = roomLocked || !!f.locked;
              const active = !locked && ((selection?.kind === 'furniture' && selection.id === f.id) || picked.some((p) => p.id === f.id));
              const d = f.dims;
              return (
                <li
                  key={f.id}
                  data-key={`furniture:${f.id}`}
                  className={`placed-row${active ? ' active' : ''}${f.locked ? ' item-locked' : ''}`}
                  onClick={() => pick(f, locked)}
                  onDoubleClick={
                    locked
                      ? undefined
                      : () => {
                          select(f);
                          onEdit();
                        }
                  }
                  title={f.locked ? t('placed.itemRowLocked') : roomLocked ? t('placed.rowLocked') : t('placed.rowTitle')}
                >
                  <span className="placed-icon" style={def ? undefined : { color: f.color }}>
                    {def ? <FurnitureThumb id={def.id} kind={def.kind} alt={itemName(f)} /> : <ProductIcon kind={iconKind(f.type, f.name)} />}
                  </span>
                  <span className="placed-text">
                    <b>{itemName(f)}</b>
                    <small>
                      {f.label?.trim() ? `${itemName({ ...f, label: undefined })} · ` : ''}
                      {Math.round(d.width * 100)}×{Math.round(d.depth * 100)}×{Math.round(d.height * 100)} cm
                      {collisions[f.id] ? <em className="placed-warn">{t('placed.collision')}</em> : null}
                    </small>
                  </span>
                  {!locked && (
                    <span className="placed-actions">
                      <button
                        className="icon-btn"
                        title={t('placed.edit')}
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
                        title={t('placed.delete')}
                        onClick={(e) => {
                          e.stopPropagation();
                          remove(f);
                        }}
                      >
                        🗑
                      </button>
                    </span>
                  )}
                  <button
                    className={`icon-btn item-lock${f.locked ? ' on' : ''}`}
                    aria-pressed={!!f.locked}
                    title={f.locked ? t('placed.itemLockedTitle') : t('placed.itemLockTitle')}
                    onClick={(e) => {
                      e.stopPropagation();
                      useScene.getState().updateFurniture(f.id, { locked: !f.locked });
                    }}
                  >
                    <LockIcon open={!f.locked} />
                  </button>
                </li>
              );
            })}
          </ul>}
        </section>
      ))}
      {(openings.length > 0 || hasWalls) && <OpeningGroup openings={openings} onEdit={onEdit} />}
    </div>
  );
}

const OPENINGS_GROUP = 'openings';

/**
 * The 墙体 group: every door and window in the walls, doors first. Its lock
 * (锁定墙体) freezes the walls, doors and windows.
 */
function OpeningGroup({ openings, onEdit }: { openings: Opening[]; onEdit: () => void }) {
  const t = useT();
  useLang(); // style labels follow the UI language
  const selection = useScene((s) => s.selection);
  const picked = useScene((s) => s.picked);
  const folded = useRuntime((s) => s.collapsedGroups[OPENINGS_GROUP] ?? s.groupsFolded);
  const locked = useScene((s) => !!s.scene.settings.lockWalls);
  const sorted = useMemo(
    () => [...openings].sort((a, b) => (a.type === b.type ? 0 : a.type === 'door' ? -1 : 1)),
    [openings],
  );
  const openingSelected = selection?.kind === 'opening';
  useEffect(() => {
    if (openingSelected) useRuntime.getState().unfoldGroup(OPENINGS_GROUP);
  }, [openingSelected]);
  const select = (o: Opening) => useScene.getState().select({ kind: 'opening', id: o.id });
  const pick = (o: Opening) => {
    markListPick();
    if (!locked) select(o);
    useFlash.getState().flash('opening', o.id);
  };
  const doors = openings.filter((o) => o.type === 'door').length;
  const cm = (m: number) => Math.round(m * 100);

  return (
    <section className={`placed-group${locked ? ' locked' : ''}`}>
      <h3>
        <button
          className="icon-btn group-fold"
          aria-expanded={!folded}
          title={folded ? t('placed.expand') : t('placed.collapse')}
          onClick={() => useRuntime.getState().toggleGroup(OPENINGS_GROUP)}
        >
          {folded ? '▸' : '▾'}
        </button>
        <span>{t('placed.group.walls')}</span>{' '}
        <span className="muted placed-stats">: {t('placed.openingsCount', { doors, windows: openings.length - doors })}</span>
        <button
          className={`icon-btn room-lock${locked ? ' on' : ''}`}
          aria-pressed={locked}
          title={locked ? t('placed.wallsLockedTitle') : t('placed.wallsLockTitle')}
          onClick={() => useScene.getState().updateSettings({ lockWalls: !locked })}
        >
          <LockIcon open={!locked} />
        </button>
      </h3>
      {!folded && (
        <ul>
          {sorted.map((o) => {
            const active = !locked && ((selection?.kind === 'opening' && selection.id === o.id) || picked.some((p) => p.id === o.id));
            return (
              <li
                key={o.id}
                data-key={`opening:${o.id}`}
                className={`placed-row${active ? ' active' : ''}`}
                onClick={() => pick(o)}
                onDoubleClick={
                  locked
                    ? undefined
                    : () => {
                        select(o);
                        onEdit();
                      }
                }
                title={locked ? t('placed.wallsRowLocked') : t('placed.rowTitle')}
              >
                <span className="placed-icon">
                  <OpeningThumb style={openingStyle(o)} />
                </span>
                <span className="placed-text">
                  <b>{styleDef(openingStyle(o)).label}</b>
                  <small>
                    {cm(o.width)}×{cm(o.height)} cm
                    {o.type === 'window' ? ` · ${t('placed.sill', { n: cm(o.sill) })}` : ''}
                  </small>
                </span>
                {!locked && <span className="placed-actions">
                  <button
                    className="icon-btn"
                    title={t('placed.edit')}
                    onClick={(e) => {
                      e.stopPropagation();
                      select(o);
                      onEdit();
                    }}
                  >
                    ✎
                  </button>
                  <button
                    className="icon-btn danger"
                    title={t('placed.delete')}
                    onClick={(e) => {
                      e.stopPropagation();
                      select(o);
                      useScene.getState().deleteSelection();
                    }}
                  >
                    🗑
                  </button>
                </span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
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
