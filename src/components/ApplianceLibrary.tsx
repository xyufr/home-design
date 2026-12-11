import { ToolbarIcon, type ToolbarIconName } from './ToolbarIcons';
import { memo, useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { sceneBounds } from '../lib/geometry';
import { lockedRoomAt, sceneRooms } from '../lib/rooms';
import { APPLIANCE_GROUPS, APPLIANCES, applianceName, applianceType, furnitureFromAppliance, type ApplianceDef, type ApplianceGroup } from '../lib/appliances';
import { furnitureThumbnailUrl } from '../lib/furnitureThumbnails';
import { startFurnitureDrag } from './dragData';
import { useLang, useT } from '../i18n';

/**
 * Where a double-clicked piece goes: the middle of the plan, or, when that
 * lies in a locked room, the middle of the largest unlocked room.
 */
export function placementPoint() {
  const scene = useScene.getState().scene;
  const b = sceneBounds(scene.walls, scene.furniture);
  const mid = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  if (!lockedRoomAt(scene, mid)) return mid;
  const open = sceneRooms(scene)?.rooms.find((r) => !r.locked);
  return open ? open.centre : mid;
}

/**
 * Generic models at typical sizes, dragged in like furniture: the 家电 tab
 * (appliances) and the 家具 tab (furniture, fittings, plants and wall decor).
 */
/** sub-tab last open in a tabbed library, kept while the panel switches tabs */
const groupIcons: Record<ApplianceGroup, ToolbarIconName> = {
  fSofa: 'furniture', fBed: 'fBed', fChair: 'fChair', fStorage: 'fStorage', kitchen: 'kitchen',
  fTable: 'fTable', fBath: 'fBath', fDecor: 'fDecor', plants: 'plants', wallDecor: 'photoRef',
  fFun: 'fFun', fPet: 'fPet', living: 'fFun', office: 'fChair', climate: 'settings', laundry: 'appliances',
};
let lastSubTab: ApplianceGroup | null = null;

/**
 * The 家电 / 家具 item lists. With `tabbed`, each group is a sub-tab (one group
 * shown at a time); a search looks through every group and lists matches by group.
 */
export function ApplianceLibrary({ title: titleProp, groups = APPLIANCE_GROUPS, tabbed = false }: { title?: string; groups?: { id: ApplianceGroup; label: string }[]; tabbed?: boolean }) {
  const t = useT();
  const lang = useLang();
  const title = titleProp ?? t('appl.title');
  const [text, setText] = useState('');
  const [sub, setSub] = useState<ApplianceGroup>(() => (lastSubTab && groups.some((g) => g.id === lastSubTab) ? lastSubTab : groups[0].id));
  const pickSub = (id: ApplianceGroup) => {
    lastSubTab = id;
    setSub(id);
  };
  const searching = text.trim() !== '';
  const shown = tabbed && !searching ? groups.filter((g) => g.id === sub) : groups;
  const all = useMemo(() => APPLIANCES.filter((a) => groups.some((g) => g.id === a.group)), [groups]);
  const list = useMemo(() => {
    const q = text.trim().toLowerCase();
    return q ? all.filter((a) => `${a.name} ${a.nameEn} ${a.nameFr} ${a.type} ${applianceType(a)}`.toLowerCase().includes(q)) : all;
  }, [text, all, lang]);

  return (
    <>
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="muted small">{t('appl.count', { n: searching ? list.length : all.length })}</span>
      </div>
      <div className="library-filters">
        <ToolbarIcon name="search" size={16} />
        <input className="search" type="search" placeholder={t('appl.search', { title: lang === 'en' ? title.toLowerCase() : title })} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {tabbed && (
        <div className="quick-chips" role="tablist" aria-label={title}>
          {groups.map((g) => (
            <button key={g.id} title={g.label} role="tab" aria-selected={!searching && sub === g.id} className={!searching && sub === g.id ? 'active' : ''} onClick={() => { pickSub(g.id); setText(''); }}>
              <ToolbarIcon name={groupIcons[g.id]} size={15} />
              <span>{g.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="library-list" key={searching ? "results" : sub}>
        <p className="muted small appliance-note">{t('appl.note')}</p>
        {shown.map((g) => {
          const items = list.filter((a) => a.group === g.id);
          if (!items.length) return null;
          return (
            <section key={g.id} className="appliance-group">
              {(!tabbed || searching) && <h3>{g.label}</h3>}
              <div className="product-grid">
                {items.map((a) => <ApplianceCard key={a.id} a={a} />)}
              </div>
            </section>
          );
        })}
        {!list.length && <div className="muted small appliance-note">{t('appl.noMatch', { title: lang === 'en' ? title.toLowerCase() : title })}</div>}
      </div>
    </>
  );
}

/** Static, versioned WebP from the same model used for placement. */
export function FurnitureThumb({ id, alt }: { id: string; alt: string }) {
  const url = furnitureThumbnailUrl(id);
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <span role="img" aria-label={alt} className="thumb-error" title={alt}>{alt}</span>;
  return (
    <img
      className="furniture-thumb"
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

const ApplianceCard = memo(function ApplianceCard({ a }: { a: ApplianceDef }) {
  const add = () => useScene.getState().addFurniture(furnitureFromAppliance(a, placementPoint()));
  const t = useT();
  const d = a.dims;
  const label = applianceName(a);
  return (
    <div
      className="product"
      draggable
      onDragStart={(e) => startFurnitureDrag(e, a.id, (p) => furnitureFromAppliance(a, p))}
      onDoubleClick={add}
      title={t('appl.cardTitle')}
    >
      <div className="product-img appliance-img">
        <FurnitureThumb id={a.id} alt={label} />
        <button className="icon-btn add" onClick={(e) => { if (e.detail <= 1) add(); }} onDoubleClick={e => e.stopPropagation()} aria-label={t('appl.add') + ' · ' + label} title={t('appl.add')}><ToolbarIcon name="plus" size={17} /></button>
      </div>
      <div className="product-name" title={label}>{label}</div>
      <div className="product-desc" title={applianceType(a)}>{applianceType(a)}{a.elevation > 0 ? ` · ${t('item.aboveFloor', { cm: Math.round(a.elevation * 100) })}` : ''}</div>
      <div className="product-size">{Math.round(d.width * 100)} × {Math.round(d.depth * 100)} × {Math.round(d.height * 100)} cm</div>
    </div>
  );
});
