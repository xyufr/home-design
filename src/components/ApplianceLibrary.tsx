import { useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { sceneBounds } from '../lib/geometry';
import { lockedRoomAt, sceneRooms } from '../lib/rooms';
import { APPLIANCE_GROUPS, APPLIANCES, applianceName, applianceType, furnitureFromAppliance, type ApplianceDef, type ApplianceGroup, type ApplianceKind } from '../lib/appliances';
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
  }, [text, all]);

  return (
    <>
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="muted small">{t('appl.count', { n: all.length })}</span>
      </div>
      <div className="library-filters">
        <input className="search" type="search" placeholder={t('appl.search', { title: lang === 'en' ? title.toLowerCase() : title })} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {tabbed && (
        <div className="quick-chips" role="tablist" aria-label={title}>
          {groups.map((g) => (
            <button key={g.id} role="tab" aria-selected={!searching && sub === g.id} className={!searching && sub === g.id ? 'active' : ''} onClick={() => { pickSub(g.id); setText(''); }}>
              {g.label}
            </button>
          ))}
        </div>
      )}
      <p className="muted small appliance-note">{t('appl.note')}</p>
      <div className="library-list">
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

/**
 * Renders the pre-generated static WebP 3D studio thumbnail for upgraded
 * furniture items, falling back seamlessly to the vector SVG icon if no
 * thumbnail exists yet or if the image fails to load.
 */
export function FurnitureThumb({ id, kind, alt }: { id: string; kind: ApplianceKind; alt: string }) {
  const url = furnitureThumbnailUrl(id);
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <ApplianceIcon kind={kind} />;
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

function ApplianceCard({ a }: { a: ApplianceDef }) {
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
        <FurnitureThumb id={a.id} kind={a.kind} alt={label} />
        <button className="icon-btn add" onClick={add} title={t('appl.add')}>＋</button>
      </div>
      <div className="product-name">{label}</div>
      <div className="product-desc">{applianceType(a)}{a.elevation > 0 ? ` · ${t('item.aboveFloor', { cm: Math.round(a.elevation * 100) })}` : ''}</div>
      <div className="product-size">{Math.round(d.width * 100)}×{Math.round(d.depth * 100)}×{Math.round(d.height * 100)} cm</div>
    </div>
  );
}

/**
 * Front-view icons of each appliance and fitting (original drawings).
 * One style for the 家电 and 家具 tabs: a 2.4 outline and 1.6 detail stroke on
 * an 80×72 grid, white bodies, a pale blue panel tint, glass, one blue accent
 * and a warm accent for heat, plus a soft floor shadow for free-standing items.
 * Colours live in app.css (.appliance-icon) so the palette stays in one place.
 */
export function ApplianceIcon({ kind }: { kind: ApplianceKind }) {
  const shadow = (rx: number, cy = 67) => <ellipse className="ai-sh" cx="40" cy={cy} rx={rx} ry="2.6" />;
  const glare = (d: string) => <path className="ai-hl" d={d} />;
  const shapes: Record<ApplianceKind, React.ReactNode> = {
    // ---- furniture range (家具) ----
    sofa: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="12" y="20" width="56" height="22" rx="5" />
        <rect className="ai-o" x="12" y="46" width="56" height="12" rx="2" />
        <rect className="ai-o" x="15" y="38" width="25" height="10" rx="3" />
        <rect className="ai-o" x="40" y="38" width="25" height="10" rx="3" />
        <rect className="ai-o" x="5" y="30" width="11" height="28" rx="4" />
        <rect className="ai-o" x="64" y="30" width="11" height="28" rx="4" />
        <path className="ai-k" d="M15 58v6M65 58v6" />
      </>
    ),
    cornerSofa: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="11" y="20" width="44" height="22" rx="5" />
        <rect className="ai-o" x="8" y="46" width="66" height="12" rx="2" />
        <rect className="ai-o" x="12" y="38" width="20" height="10" rx="3" />
        <rect className="ai-o" x="32" y="38" width="20" height="10" rx="3" />
        <path className="ai-p" d="M52 32h20a3 3 0 0 1 3 3v13H52z" />
        <path className="ai-l" d="M56 40h15" />
        <rect className="ai-o" x="4" y="30" width="10" height="28" rx="4" />
        <path className="ai-k" d="M11 58v6M71 58v6" />
      </>
    ),
    armchair: (
      <>
        {shadow(24)}
        <rect className="ai-p" x="20" y="14" width="40" height="30" rx="7" />
        <rect className="ai-o" x="20" y="46" width="40" height="12" rx="2" />
        <rect className="ai-o" x="22" y="38" width="36" height="10" rx="3" />
        <rect className="ai-o" x="11" y="28" width="12" height="30" rx="4" />
        <rect className="ai-o" x="57" y="28" width="12" height="30" rx="4" />
        <path className="ai-k" d="M17 58v6M63 58v6" />
      </>
    ),
    ottoman: (
      <>
        {shadow(24)}
        <rect className="ai-o" x="19" y="42" width="42" height="16" rx="2" />
        <rect className="ai-p" x="16" y="32" width="48" height="12" rx="5" />
        <path className="ai-l" d="M29 38h.5M40 38h.5M51 38h.5" />
        <path className="ai-k" d="M23 58v6M57 58v6" />
      </>
    ),
    loungeChair: (
      <>
        {shadow(24)}
        <path className="ai-k" d="M16 32l4 32M64 32l-4 32M14 34h52" />
        <rect className="ai-p" x="20" y="18" width="40" height="22" rx="6" />
        <rect className="ai-o" x="18" y="38" width="44" height="13" rx="4" />
      </>
    ),
    beanbag: (
      <>
        {shadow(26)}
        <path className="ai-p" d="M28 18c8-4 16-4 24 0l12 24c4 10-4 20-24 20s-28-10-24-20z" />
        <path className="ai-l" d="M36 16c2 10 2 24 0 42" />
      </>
    ),
    chaiseLounge: (
      <>
        {shadow(34)}
        <path className="ai-p" d="M12 22c6-4 12 0 18 12h38c4 0 6 4 6 9v9H10V28c0-3 1-5 2-6z" />
        <ellipse className="ai-o" cx="22" cy="31" rx="5" ry="4" />
        <path className="ai-k" d="M16 52v11M68 52v11" />
      </>
    ),
    benchUpholstered: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="10" y="30" width="60" height="13" rx="5" />
        <path className="ai-l" d="M25 32v9M40 32v9M55 32v9" />
        <path className="ai-k" d="M15 43v20M65 43v20M15 54h50" />
      </>
    ),
    crib: (
      <>
        {shadow(33)}
        <rect className="ai-o" x="11" y="20" width="58" height="34" rx="2" />
        <path className="ai-l" d="M20 20v34M28 20v34M36 20v34M44 20v34M52 20v34M60 20v34" />
        <rect className="ai-p" x="13" y="42" width="54" height="8" rx="2" />
        <path className="ai-k" d="M12 54v9M68 54v9" />
      </>
    ),
    bistroTable: (
      <>
        {shadow(24)}
        <ellipse className="ai-p" cx="40" cy="24" rx="26" ry="5.5" />
        <path className="ai-k" d="M40 30v30" />
        <ellipse className="ai-o" cx="40" cy="60" rx="14" ry="3.5" />
      </>
    ),
    diningChairUpholstered: (
      <>
        {shadow(20)}
        <path className="ai-p" d="M22 22c0-6 36-6 36 0v14c0 4-36 4-36 0z" />
        <rect className="ai-o" x="22" y="38" width="36" height="8" rx="3" />
        <path className="ai-k" d="M26 46l-2 17M54 46l2 17" />
      </>
    ),
    stoolRound: (
      <>
        {shadow(18)}
        <ellipse className="ai-p" cx="40" cy="28" rx="18" ry="4.5" />
        <path className="ai-k" d="M27 32l-4 31M53 32l4 31M36 33l-1 30M44 33l1 30" />
      </>
    ),
    bookcaseCube: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="20" y="8" width="40" height="56" rx="1.5" />
        <path className="ai-l" d="M40 8v56M20 22h40M20 36h40M20 50h40" />
        <rect className="ai-o" x="22" y="52" width="16" height="10" rx="1" />
        <rect className="ai-o" x="42" y="52" width="16" height="10" rx="1" />
      </>
    ),
    rollingCart: (
      <>
        {shadow(20)}
        <path className="ai-k" d="M22 14v44M58 14v44" />
        <rect className="ai-p" x="22" y="20" width="36" height="8" rx="2" />
        <rect className="ai-p" x="22" y="34" width="36" height="8" rx="2" />
        <rect className="ai-p" x="22" y="48" width="36" height="8" rx="2" />
        <circle className="ai-k" cx="24" cy="61" r="2.5" />
        <circle className="ai-k" cx="56" cy="61" r="2.5" />
      </>
    ),
    wineCabinet: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="18" y="10" width="44" height="48" rx="2" />
        <rect className="ai-o" x="22" y="14" width="36" height="16" rx="1" />
        <path className="ai-l" d="M40 34v24M22 33h36" />
        <path className="ai-k" d="M22 58v6M58 58v6" />
      </>
    ),
    pendantLamp: (
      <>
        <path className="ai-k" d="M32 6h16M40 6v24" />
        <path className="ai-p" d="M20 48c0-11 9-18 20-18s20 7 20 18z" />
        <ellipse className="ai-a-soft" cx="40" cy="49" rx="7" ry="4" />
      </>
    ),
    uprightPiano: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="12" y="10" width="56" height="46" rx="2" />
        <rect className="ai-o" x="14" y="34" width="52" height="6" />
        <path className="ai-l" d="M20 34v6M26 34v6M32 34v6M38 34v6M44 34v6M50 34v6M56 34v6" />
        <rect className="ai-a-soft" x="26" y="54" width="28" height="8" rx="2" />
      </>
    ),
    recliner: (
      <>
        {shadow(28)}
        <rect className="ai-p" x="20" y="12" width="40" height="28" rx="7" />
        <rect className="ai-o" x="12" y="30" width="12" height="26" rx="4" />
        <rect className="ai-o" x="56" y="30" width="12" height="26" rx="4" />
        <rect className="ai-p" x="22" y="38" width="36" height="18" rx="4" />
        <rect className="ai-a-soft" x="22" y="54" width="36" height="7" rx="2" />
      </>
    ),
    rockingChair: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="22" y="14" width="36" height="24" rx="5" />
        <rect className="ai-o" x="20" y="36" width="40" height="10" rx="3" />
        <path className="ai-k" d="M22 46l-4 14M58 46l4 14M12 58q28 8 56 0" />
      </>
    ),
    loftBed: (
      <>
        {shadow(34)}
        <path className="ai-k" d="M10 8v56M70 8v56" />
        <rect className="ai-p" x="10" y="16" width="60" height="10" rx="2" />
        <rect className="ai-o" x="10" y="26" width="60" height="5" />
        <rect className="ai-o" x="12" y="44" width="40" height="4" rx="1" />
        <path className="ai-l" d="M56 20v44M64 20v44M56 32h8M56 44h8M56 54h8" />
      </>
    ),
    changingTable: (
      <>
        {shadow(28)}
        <rect className="ai-o" x="14" y="16" width="52" height="10" rx="2" />
        <rect className="ai-p" x="14" y="26" width="52" height="32" rx="2" />
        <path className="ai-l" d="M14 37h52M14 48h52" />
        <path className="ai-k" d="M18 58v6M62 58v6" />
      </>
    ),
    extendableTable: (
      <>
        {shadow(36)}
        <rect className="ai-p" x="6" y="22" width="68" height="6" rx="1.5" />
        <path className="ai-l" d="M32 22v6M48 22v6" />
        <path className="ai-k" d="M12 28v35M68 28v35" />
      </>
    ),
    studyDeskHutch: (
      <>
        {shadow(32)}
        <rect className="ai-o" x="12" y="12" width="56" height="18" rx="1.5" />
        <path className="ai-l" d="M30 12v18M50 12v18" />
        <rect className="ai-p" x="8" y="32" width="64" height="5" rx="1" />
        <rect className="ai-o" x="12" y="37" width="56" height="8" />
        <path className="ai-k" d="M12 45v19M68 45v19" />
      </>
    ),
    gamingChair: (
      <>
        {shadow(22)}
        <path className="ai-p" d="M26 10h28l4 28H22z" />
        <rect className="ai-a-soft" x="32" y="15" width="16" height="5" rx="2" />
        <rect className="ai-o" x="22" y="38" width="36" height="8" rx="3" />
        <path className="ai-k" d="M40 46v13M22 61h36" />
      </>
    ),
    ladderShelf: (
      <>
        {shadow(24)}
        <path className="ai-k" d="M24 8l-8 56M56 8l8 56" />
        <path className="ai-l" d="M23 18h34M21 30h38M19 42h42M17 54h46" />
      </>
    ),
    fileCabinet: (
      <>
        {shadow(20)}
        <rect className="ai-p" x="22" y="18" width="36" height="40" rx="2" />
        <path className="ai-l" d="M22 30h36M22 42h36" />
        <circle className="ai-k" cx="27" cy="61" r="2.2" />
        <circle className="ai-k" cx="53" cy="61" r="2.2" />
      </>
    ),
    laundryHamper: (
      <>
        {shadow(26)}
        <rect className="ai-o" x="15" y="18" width="50" height="7" rx="2" />
        <rect className="ai-p" x="16" y="25" width="48" height="36" rx="3" />
        <path className="ai-l" d="M40 25v36" />
      </>
    ),
    catTree: (
      <>
        {shadow(26)}
        <rect className="ai-o" x="16" y="56" width="48" height="6" rx="2" />
        <rect className="ai-p" x="18" y="36" width="24" height="20" rx="2" />
        <circle className="ai-k" cx="30" cy="46" r="5" />
        <path className="ai-k" d="M52 22v34M30 16v20" />
        <rect className="ai-p" x="20" y="12" width="22" height="6" rx="3" />
        <rect className="ai-o" x="42" y="24" width="20" height="5" rx="2" />
      </>
    ),
    treadmill: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="10" y="50" width="60" height="9" rx="2" />
        <path className="ai-k" d="M20 50l8-34M16 18h20" />
        <rect className="ai-o" x="18" y="12" width="18" height="8" rx="2" />
      </>
    ),
    sofaU: (
      <>
        {shadow(38)}
        <rect className="ai-p" x="8" y="20" width="64" height="16" rx="4" />
        <rect className="ai-o" x="8" y="34" width="16" height="24" rx="4" />
        <rect className="ai-o" x="56" y="34" width="16" height="24" rx="4" />
        <rect className="ai-p" x="24" y="34" width="32" height="14" rx="3" />
      </>
    ),
    pouffeRound: (
      <>
        {shadow(22)}
        <ellipse className="ai-p" cx="40" cy="40" rx="22" ry="15" />
        <path className="ai-l" d="M30 27v26M40 25v30M50 27v26" />
      </>
    ),
    canopyBed: (
      <>
        {shadow(34)}
        <path className="ai-k" d="M12 10h56M12 10v52M68 10v52" />
        <rect className="ai-p" x="12" y="38" width="56" height="16" rx="3" />
        <rect className="ai-o" x="18" y="32" width="18" height="7" rx="2" />
        <rect className="ai-o" x="44" y="32" width="18" height="7" rx="2" />
      </>
    ),
    vanityStool: (
      <>
        {shadow(18)}
        <ellipse className="ai-p" cx="40" cy="26" rx="18" ry="6" />
        <path className="ai-k" d="M26 31l-2 30M54 31l2 30M25 50h30" />
      </>
    ),
    cSideTable: (
      <>
        {shadow(22)}
        <rect className="ai-p" x="18" y="18" width="44" height="6" rx="2" />
        <path className="ai-k" d="M22 24v36h36" />
      </>
    ),
    mahjongTable: (
      <>
        {shadow(30)}
        <rect className="ai-o" x="12" y="20" width="56" height="14" rx="3" />
        <rect className="ai-a-soft" x="18" y="23" width="44" height="8" rx="1" />
        <rect className="ai-p" x="33" y="34" width="14" height="24" rx="2" />
        <rect className="ai-o" x="22" y="56" width="36" height="5" rx="2" />
      </>
    ),
    highChair: (
      <>
        {shadow(20)}
        <rect className="ai-p" x="24" y="14" width="32" height="22" rx="4" />
        <rect className="ai-o" x="20" y="26" width="40" height="5" rx="2" />
        <path className="ai-k" d="M28 36l-8 26M52 36l8 26M24 50h32" />
      </>
    ),
    garmentRack: (
      <>
        {shadow(30)}
        <path className="ai-k" d="M16 14h48M18 14l-4 48M62 14l4 48" />
        <rect className="ai-o" x="16" y="52" width="48" height="5" rx="1" />
        <path className="ai-p" d="M26 20h10v22H26zM40 20h12v25H40z" />
      </>
    ),
    toyStorage: (
      <>
        {shadow(30)}
        <path className="ai-k" d="M14 14v48M66 14v48" />
        <rect className="ai-p" x="18" y="18" width="13" height="10" rx="2" />
        <rect className="ai-o" x="34" y="18" width="13" height="10" rx="2" />
        <rect className="ai-a-soft" x="50" y="18" width="13" height="10" rx="2" />
        <rect className="ai-o" x="18" y="34" width="13" height="10" rx="2" />
        <rect className="ai-a-soft" x="34" y="34" width="13" height="10" rx="2" />
        <rect className="ai-p" x="50" y="34" width="13" height="10" rx="2" />
      </>
    ),
    roomDivider: (
      <>
        {shadow(34)}
        <path className="ai-p" d="M10 12l15 4v44l-15-4zM25 16l15-4v44l-15 4zM40 12l15 4v44l-15-4zM55 16l15-4v44l-15 4z" />
      </>
    ),
    fireplaceMantel: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="10" y="14" width="60" height="8" rx="2" />
        <rect className="ai-o" x="14" y="22" width="52" height="38" rx="2" />
        <rect className="ai-k" x="26" y="30" width="28" height="30" rx="2" />
        <path className="ai-a-soft" d="M34 55c0-6 6-12 6-12s6 6 6 12z" />
      </>
    ),
    teaTable: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="8" y="26" width="64" height="7" rx="1.5" />
        <rect className="ai-a-soft" x="44" y="22" width="22" height="4" rx="1" />
        <circle className="ai-o" cx="50" cy="18" r="4" />
        <rect className="ai-o" x="14" y="33" width="52" height="9" />
        <path className="ai-l" d="M31 33v9M49 33v9" />
        <path className="ai-k" d="M14 42v21M66 42v21M14 56h52" />
      </>
    ),
    hangingChair: (
      <>
        {shadow(22)}
        <path className="ai-k" d="M22 64V22q0-14 18-14M40 8v12" />
        <ellipse className="ai-p" cx="44" cy="38" rx="16" ry="20" />
        <ellipse className="ai-a-soft" cx="46" cy="40" rx="10" ry="13" />
        <rect className="ai-o" x="34" y="46" width="22" height="6" rx="3" />
        <ellipse className="ai-o" cx="22" cy="64" rx="12" ry="2.5" />
      </>
    ),
    storageBed: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="8" y="14" width="64" height="30" rx="4" />
        <path className="ai-l" d="M24 16v26M40 16v26M56 16v26" />
        <rect className="ai-a-soft" x="10" y="38" width="60" height="8" rx="3" />
        <rect className="ai-o" x="8" y="46" width="64" height="15" rx="2" />
        <path className="ai-l" d="M40 46v15M20 53h8M52 53h8" />
      </>
    ),
    banquette: (
      <>
        {shadow(34)}
        <rect className="ai-o" x="10" y="12" width="60" height="4" rx="1" />
        <rect className="ai-p" x="12" y="16" width="27" height="20" rx="5" />
        <rect className="ai-p" x="41" y="16" width="27" height="20" rx="5" />
        <rect className="ai-p" x="10" y="36" width="60" height="8" rx="3" />
        <rect className="ai-o" x="10" y="44" width="60" height="18" rx="1" />
        <path className="ai-l" d="M18 46v14M26 46v14M34 46v14M42 46v14M50 46v14M58 46v14" />
      </>
    ),
    shoeRack: (
      <>
        {shadow(30)}
        <rect className="ai-o" x="12" y="16" width="56" height="4" rx="1" />
        <path className="ai-k" d="M14 20v44M66 20v44M14 34h52M14 48h52M14 62h52" />
        <rect className="ai-p" x="20" y="27" width="9" height="6" rx="3" />
        <rect className="ai-p" x="31" y="27" width="9" height="6" rx="3" />
        <rect className="ai-a-soft" x="46" y="41" width="9" height="6" rx="3" />
        <rect className="ai-a-soft" x="57" y="41" width="6" height="6" rx="3" />
        <rect className="ai-p" x="22" y="55" width="9" height="6" rx="3" />
      </>
    ),
    dryingRack: (
      <>
        {shadow(34)}
        <path className="ai-k" d="M26 30h28M26 30L8 20M54 30l18-10M26 30l8 34M34 30l-8 34M46 30l8 34M54 30l-8 34" />
        <path className="ai-l" d="M14 23v-3M20 26v-3M60 26v-3M66 23v-3" />
        <rect className="ai-p" x="28" y="30" width="10" height="16" rx="1" />
        <rect className="ai-a-soft" x="42" y="30" width="10" height="12" rx="1" />
      </>
    ),
    sofaBed: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="8" y="18" width="64" height="22" rx="3" />
        <path className="ai-l" d="M20 24v1M32 24v1M44 24v1M56 24v1" />
        <rect className="ai-a-soft" x="12" y="26" width="14" height="12" rx="4" />
        <rect className="ai-p" x="8" y="40" width="64" height="12" rx="3" />
        <path className="ai-k" d="M14 52l-2 10M66 52l2 10M14 54h52" />
      </>
    ),
    tatami: (
      <>
        {shadow(36)}
        <path className="ai-a-soft" d="M14 26h52l8 12H6z" />
        <path className="ai-l" d="M40 26v12M27 26l-3 12M53 26l3 12" />
        <rect className="ai-o" x="6" y="38" width="68" height="22" rx="1.5" />
        <path className="ai-l" d="M29 38v22M51 38v22M14 42h8M36 42h8M58 42h8" />
      </>
    ),
    foldingChair: (
      <>
        {shadow(20)}
        <rect className="ai-o" x="27" y="12" width="26" height="6" rx="1.5" />
        <rect className="ai-o" x="27" y="20" width="26" height="6" rx="1.5" />
        <path className="ai-k" d="M28 10l4 54M52 10l-4 54M26 40l26 22M54 40L28 62" />
        <rect className="ai-p" x="24" y="38" width="32" height="5" rx="1.5" />
      </>
    ),
    stepStool: (
      <>
        {shadow(24)}
        <path className="ai-o" d="M18 64V40h20V14h26v50z" />
        <rect className="ai-p" x="16" y="38" width="24" height="5" rx="1" />
        <rect className="ai-p" x="36" y="12" width="30" height="5" rx="1" />
        <rect className="ai-k" x="46" y="22" width="10" height="3" rx="1.5" />
      </>
    ),
    plantStand: (
      <>
        {shadow(30)}
        <path className="ai-k" d="M18 64L44 10M62 64V10" />
        <rect className="ai-o" x="20" y="52" width="44" height="3" />
        <rect className="ai-o" x="30" y="34" width="34" height="3" />
        <rect className="ai-o" x="40" y="16" width="24" height="3" />
        <path className="ai-a-soft" d="M26 44h8l-1 8h-6zM46 26h8l-1 8h-6zM50 8h6l-1 8h-4z" />
        <circle className="ai-p" cx="30" cy="42" r="5" />
        <circle className="ai-p" cx="50" cy="24" r="5" />
        <circle className="ai-p" cx="53" cy="6" r="4" />
      </>
    ),
    petBed: (
      <>
        {shadow(32)}
        <ellipse className="ai-p" cx="40" cy="50" rx="30" ry="13" />
        <ellipse className="ai-a-soft" cx="40" cy="46" rx="20" ry="7" />
        <circle className="ai-o" cx="50" cy="44" r="3.5" />
      </>
    ),
    dogCrate: (
      <>
        {shadow(32)}
        <rect className="ai-o" x="8" y="18" width="64" height="6" rx="1.5" />
        <rect className="ai-p" x="10" y="24" width="60" height="36" rx="1" />
        <rect className="ai-a-soft" x="26" y="28" width="28" height="28" rx="1" />
        <path className="ai-k" d="M30 28v28M35 28v28M40 28v28M45 28v28M50 28v28" />
      </>
    ),
    litterCabinet: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="10" y="18" width="60" height="38" rx="2" />
        <path className="ai-l" d="M40 20v34" />
        <circle className="ai-k" cx="36" cy="37" r="1.5" />
        <circle className="ai-k" cx="44" cy="37" r="1.5" />
        <ellipse className="ai-a-soft" cx="11" cy="40" rx="3" ry="8" />
        <path className="ai-k" d="M16 56l-2 8M64 56l2 8" />
      </>
    ),
    petFeeder: (
      <>
        {shadow(30)}
        <path className="ai-a-soft" d="M14 32h20l-3 8H17zM46 32h20l-3 8H49z" />
        <rect className="ai-p" x="10" y="40" width="60" height="5" rx="1.5" />
        <rect className="ai-o" x="14" y="45" width="5" height="17" />
        <rect className="ai-o" x="61" y="45" width="5" height="17" />
      </>
    ),
    storageOttoman: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="10" y="26" width="60" height="12" rx="5" />
        <rect className="ai-o" x="12" y="38" width="56" height="20" rx="2" />
        <path className="ai-k" d="M18 58v5M62 58v5" />
      </>
    ),
    cornerShelf: (
      <>
        {shadow(22)}
        <path className="ai-k" d="M24 8v56M56 12v52" />
        <path className="ai-o" d="M24 16h32q0 6-8 8H24zM24 32h32q0 6-8 8H24zM24 48h32q0 6-8 8H24z" />
        <rect className="ai-p" x="30" y="24" width="4" height="8" />
        <rect className="ai-p" x="35" y="25" width="4" height="7" />
        <circle className="ai-a-soft" cx="44" cy="44" r="4" />
      </>
    ),
    playTent: (
      <>
        {shadow(32)}
        <path className="ai-p" d="M40 12L12 64h56z" />
        <path className="ai-a-soft" d="M40 26L28 64h24z" />
        <path className="ai-k" d="M34 6l6 8 6-8M40 14L12 64M40 14l28 50" />
      </>
    ),
    tvWallUnit: (
      <>
        {shadow(36)}
        <rect className="ai-o" x="6" y="8" width="14" height="56" rx="1" />
        <rect className="ai-o" x="60" y="8" width="14" height="56" rx="1" />
        <rect className="ai-a-soft" x="9" y="11" width="8" height="26" rx="1" />
        <rect className="ai-a-soft" x="63" y="11" width="8" height="26" rx="1" />
        <rect className="ai-o" x="20" y="8" width="40" height="10" />
        <rect className="ai-k" x="24" y="22" width="32" height="20" rx="1" />
        <rect className="ai-p" x="20" y="46" width="40" height="18" />
        <path className="ai-l" d="M40 46v18" />
      </>
    ),
    marbleCoffeeTable: (
      <>
        {shadow(32)}
        <ellipse className="ai-a-soft" cx="40" cy="30" rx="32" ry="8" />
        <path className="ai-p" d="M24 33h32v28H24z" />
        <path className="ai-l" d="M30 35v24M36 35v24M44 35v24M50 35v24" />
      </>
    ),
    ironingBoard: (
      <>
        {shadow(28)}
        <path className="ai-a-soft" d="M8 26h46q18 0 18 4t-18 4H8z" />
        <path className="ai-k" d="M22 34l22 30M44 34L22 64M16 64h12M38 64h12" />
        <path className="ai-p" d="M10 20h14q4 0 4 4v2H8v-2q0-4 2-4z" />
      </>
    ),
    rockingHorse: (
      <>
        {shadow(32)}
        <path className="ai-k" d="M8 58q32 10 64 0" />
        <path className="ai-k" d="M24 60l4-18M54 60l-4-18" />
        <rect className="ai-p" x="20" y="32" width="38" height="12" rx="6" />
        <path className="ai-p" d="M52 34l6-18h12l2 6-8 2-4 12z" />
        <rect className="ai-a-soft" x="30" y="28" width="14" height="5" rx="2" />
        <path className="ai-o" d="M56 16l-6 16M20 36l-8 10" />
      </>
    ),
    poolTable: (
      <>
        {shadow(36)}
        <rect className="ai-o" x="6" y="22" width="68" height="16" rx="2" />
        <rect className="ai-a-soft" x="11" y="24" width="58" height="6" rx="1" />
        <rect className="ai-p" x="10" y="38" width="60" height="10" />
        <path className="ai-k" d="M14 48v15M66 48v15M40 48v15" />
        <circle className="ai-k" cx="10" cy="24" r="2" />
        <circle className="ai-k" cx="70" cy="24" r="2" />
      </>
    ),
    playpen: (
      <>
        {shadow(34)}
        <rect className="ai-o" x="8" y="22" width="64" height="4" rx="1" />
        <rect className="ai-o" x="8" y="58" width="64" height="4" rx="1" />
        <path className="ai-l" d="M14 26v32M20 26v32M26 26v32M32 26v32M38 26v32M44 26v32M50 26v32M56 26v32M62 26v32M68 26v32" />
        <circle className="ai-a-soft" cx="46" cy="52" r="5" />
      </>
    ),
    exerciseBike: (
      <>
        {shadow(28)}
        <circle className="ai-o" cx="24" cy="44" r="11" />
        <path className="ai-k" d="M24 44l18-12 12 22M52 24l-4 18M24 22l4 16M14 58h52" />
        <rect className="ai-p" x="48" y="20" width="12" height="5" rx="2" />
      </>
    ),
    upholsteredBed: (
      <>
        {shadow(35)}
        <rect className="ai-p" x="10" y="10" width="60" height="32" rx="6" />
        <path className="ai-l" d="M25 14v22M40 14v22M55 14v22" />
        <rect className="ai-o" x="17" y="28" width="20" height="9" rx="3" />
        <rect className="ai-o" x="43" y="28" width="20" height="9" rx="3" />
        <rect className="ai-a-soft" x="8" y="36" width="64" height="12" rx="3" />
        <rect className="ai-o" x="7" y="47" width="66" height="11" rx="2" />
        <path className="ai-k" d="M11 58v6M69 58v6" />
      </>
    ),
    bunkBed: (
      <>
        {shadow(34)}
        <path className="ai-k" d="M10 8v56M70 8v56" />
        <rect className="ai-p" x="10" y="18" width="60" height="8" rx="2" />
        <rect className="ai-o" x="10" y="26" width="60" height="6" />
        <rect className="ai-p" x="10" y="44" width="60" height="8" rx="2" />
        <rect className="ai-o" x="10" y="52" width="60" height="6" />
        <path className="ai-l" d="M54 20v44M62 20v44M54 30h8M54 40h8M54 50h8" />
      </>
    ),
    dressingTable: (
      <>
        {shadow(30)}
        <circle className="ai-g" cx="40" cy="18" r="11" />
        {glare('M35 23l8-10')}
        <rect className="ai-p" x="8" y="32" width="64" height="5" rx="1" />
        <rect className="ai-o" x="12" y="37" width="56" height="11" />
        <path className="ai-l" d="M40 37v11" />
        <path className="ai-k" d="M14 48v16M66 48v16" />
      </>
    ),
    ovalTable: (
      <>
        {shadow(34)}
        <ellipse className="ai-p" cx="40" cy="24" rx="35" ry="6" />
        <rect className="ai-o" x="20" y="30" width="9" height="32" rx="2" />
        <rect className="ai-o" x="51" y="30" width="9" height="32" rx="2" />
      </>
    ),
    nestingTables: (
      <>
        {shadow(32)}
        <ellipse className="ai-p" cx="31" cy="34" rx="22" ry="5.5" />
        <path className="ai-k" d="M18 39l-3 24M44 39l3 24" />
        <ellipse className="ai-o" cx="53" cy="43" rx="17" ry="4.5" />
        <path className="ai-k" d="M43 47l-2 16M63 47l2 16" />
      </>
    ),
    consoleTable: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="6" y="20" width="68" height="5" rx="1" />
        <path className="ai-k" d="M12 25v39M68 25v39M12 52h56" />
      </>
    ),
    cornerDesk: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="6" y="24" width="68" height="6" rx="1" />
        <rect className="ai-o" x="50" y="30" width="22" height="34" />
        <path className="ai-l" d="M50 41h22M50 52h22" />
        <path className="ai-k" d="M10 30v34M28 30v34" />
      </>
    ),
    shoeCabinet: (
      <>
        {shadow(24)}
        <rect className="ai-p" x="14" y="10" width="52" height="4" rx="1" />
        <rect className="ai-o" x="16" y="14" width="48" height="46" />
        <path className="ai-l" d="M16 29h48M16 44h48" />
        <path className="ai-k" d="M34 19h12M34 34h12M34 49h12M20 60v4M60 60v4" />
      </>
    ),
    kitchenIsland: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="4" y="18" width="72" height="6" rx="1.5" />
        <rect className="ai-o" x="9" y="24" width="62" height="40" />
        <path className="ai-l" d="M9 36h62M9 50h62M40 24v12" />
        <path className="ai-k" d="M20 30h8M52 30h8" />
      </>
    ),
    displayCabinet: (
      <>
        {shadow(24)}
        <rect className="ai-o" x="18" y="6" width="44" height="54" rx="1.5" />
        <rect className="ai-g" x="22" y="10" width="36" height="46" />
        <path className="ai-l" d="M40 10v46M22 22h36M22 34h36M22 46h36" />
        <path className="ai-k" d="M21 60v4M59 60v4" />
      </>
    ),
    coatRack: (
      <>
        {shadow(16)}
        <path className="ai-k" d="M40 10v44M40 54l-14 10M40 54l14 10M40 18l-11-6M40 22l11-6M40 28l-10-4" />
        <ellipse className="ai-p" cx="40" cy="44" rx="10" ry="2.5" />
      </>
    ),
    arcLamp: (
      <>
        {shadow(24)}
        <rect className="ai-o" x="12" y="54" width="12" height="10" rx="2" />
        <path className="ai-k" d="M18 54V22c0-14 34-16 38-2" />
        <path className="ai-p" d="M46 20h20l4 13H42z" />
        <path className="ai-w" d="M50 36l-2 4M56 36v4M62 36l2 4" />
      </>
    ),
    tableLamp: (
      <>
        {shadow(16)}
        <path className="ai-p" d="M24 14h32l6 20H18z" />
        <ellipse className="ai-o" cx="40" cy="50" rx="12" ry="13" />
        <path className="ai-w" d="M32 37l-2 4M48 37l2 4" />
      </>
    ),
    daybed: (
      <>
        {shadow(34)}
        <rect className="ai-o" x="7" y="16" width="66" height="24" rx="2" />
        <rect className="ai-p" x="11" y="32" width="58" height="9" rx="3" />
        <rect className="ai-o" x="7" y="40" width="66" height="22" rx="1" />
        <rect className="ai-l" x="11" y="44" width="18" height="14" rx="1" />
        <rect className="ai-l" x="31" y="44" width="18" height="14" rx="1" />
        <rect className="ai-l" x="51" y="44" width="18" height="14" rx="1" />
        <circle className="ai-d" cx="20" cy="51" r="1.6" />
        <circle className="ai-d" cx="40" cy="51" r="1.6" />
        <circle className="ai-d" cx="60" cy="51" r="1.6" />
      </>
    ),
    bed: (
      <>
        {shadow(34)}
        <rect className="ai-o" x="12" y="12" width="56" height="30" rx="4" />
        <rect className="ai-o" x="18" y="28" width="19" height="9" rx="3" />
        <rect className="ai-o" x="43" y="28" width="19" height="9" rx="3" />
        <rect className="ai-a-soft" x="9" y="36" width="62" height="11" rx="3" />
        <rect className="ai-o" x="7" y="46" width="66" height="11" rx="2" />
        <path className="ai-k" d="M11 57v7M69 57v7" />
      </>
    ),
    bedHigh: (
      <>
        {shadow(34)}
        <rect className="ai-o" x="12" y="6" width="56" height="36" rx="2" />
        <path className="ai-l" d="M12 18h56" />
        <rect className="ai-o" x="18" y="28" width="19" height="9" rx="3" />
        <rect className="ai-o" x="43" y="28" width="19" height="9" rx="3" />
        <rect className="ai-a-soft" x="9" y="35" width="62" height="10" rx="3" />
        <rect className="ai-p" x="7" y="42" width="66" height="22" rx="1" />
      </>
    ),
    bedside: (
      <>
        {shadow(22)}
        <rect className="ai-p" x="18" y="20" width="44" height="5" rx="1" />
        <rect className="ai-o" x="20" y="25" width="40" height="34" />
        <path className="ai-l" d="M20 42h40" />
        <path className="ai-k" d="M35 33h10M35 50h10" />
        <path className="ai-k" d="M23 59v5M57 59v5" />
      </>
    ),
    diningTable: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="5" y="24" width="70" height="6" rx="1" />
        <rect className="ai-o" x="10" y="30" width="60" height="6" />
        <rect className="ai-o" x="11" y="36" width="6" height="28" />
        <rect className="ai-o" x="63" y="36" width="6" height="28" />
      </>
    ),
    roundTable: (
      <>
        {shadow(22)}
        <ellipse className="ai-p" cx="40" cy="26" rx="32" ry="6" />
        <rect className="ai-o" x="36" y="32" width="8" height="26" />
        <ellipse className="ai-o" cx="40" cy="61" rx="17" ry="3.5" />
      </>
    ),
    coffeeTable: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="6" y="38" width="68" height="6" rx="1" />
        <rect className="ai-o" x="10" y="44" width="6" height="20" />
        <rect className="ai-o" x="64" y="44" width="6" height="20" />
        <rect className="ai-o" x="16" y="54" width="48" height="4" />
        <rect className="ai-a-soft" x="24" y="32" width="14" height="6" rx="1" />
      </>
    ),
    sideTable: (
      <>
        {shadow(18)}
        <ellipse className="ai-p" cx="40" cy="32" rx="18" ry="4.5" />
        <path className="ai-k" d="M30 36l-5 28M50 36l5 28M40 37v27" />
        <path className="ai-l" d="M29 52h22" />
      </>
    ),
    desk: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="5" y="26" width="70" height="6" rx="1" />
        <rect className="ai-o" x="10" y="32" width="6" height="32" />
        <rect className="ai-o" x="46" y="32" width="24" height="32" />
        <path className="ai-l" d="M46 43h24M46 54h24" />
        <path className="ai-k" d="M54 37.5h8M54 48.5h8M54 59h8" />
      </>
    ),
    standingDesk: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="6" y="20" width="68" height="6" rx="1" />
        <rect className="ai-o" x="16" y="26" width="7" height="34" />
        <rect className="ai-o" x="57" y="26" width="7" height="34" />
        <path className="ai-l" d="M16 40h7M57 40h7" />
        <rect className="ai-o" x="8" y="59" width="23" height="5" rx="2" />
        <rect className="ai-o" x="49" y="59" width="23" height="5" rx="2" />
        <rect className="ai-a" x="62" y="26" width="8" height="3" rx="1" />
      </>
    ),
    trestleDesk: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="5" y="20" width="70" height="6" rx="1" />
        <path className="ai-o" d="M14 26h6l1 38h-5zM58 26h6l-1 38h-5z" />
        <path className="ai-o" d="M18 26h5l9 38h-5zM57 26h5l-9 38h-5z" />
      </>
    ),
    diningChair: (
      <>
        {shadow(20)}
        <rect className="ai-o" x="24" y="8" width="32" height="30" rx="2" />
        <path className="ai-l" d="M32 14v20M40 14v20M48 14v20" />
        <rect className="ai-p" x="20" y="36" width="40" height="7" rx="2" />
        <rect className="ai-o" x="23" y="43" width="5" height="21" />
        <rect className="ai-o" x="52" y="43" width="5" height="21" />
      </>
    ),
    officeChair: (
      <>
        {shadow(22)}
        <rect className="ai-g" x="24" y="6" width="32" height="28" rx="9" />
        <path className="ai-l" d="M30 14h20M29 20h22M30 26h20" />
        <path className="ai-k" d="M20 42v-8h7M60 42v-8h-7" />
        <rect className="ai-o" x="19" y="36" width="42" height="9" rx="4" />
        <rect className="ai-p" x="37" y="45" width="6" height="10" />
        <path className="ai-k" d="M22 61l18-6 18 6M40 55v6" />
        <circle className="ai-d" cx="22" cy="63" r="2.2" />
        <circle className="ai-d" cx="40" cy="63" r="2.2" />
        <circle className="ai-d" cx="58" cy="63" r="2.2" />
      </>
    ),
    barStool: (
      <>
        {shadow(18)}
        <path className="ai-k" d="M28 22l-5 42M52 22l5 42M35 22l-2 42M45 22l2 42" />
        <path className="ai-l" d="M25 48h30" />
        <rect className="ai-p" x="22" y="14" width="36" height="8" rx="4" />
      </>
    ),
    barChair: (
      <>
        {shadow(18)}
        <path className="ai-k" d="M28 10l-5 54M52 10l5 54" />
        <path className="ai-l" d="M25 50h30" />
        <rect className="ai-p" x="26" y="6" width="28" height="14" rx="5" />
        <rect className="ai-p" x="22" y="28" width="36" height="7" rx="3" />
      </>
    ),
    bench: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="5" y="34" width="70" height="7" rx="1" />
        <rect className="ai-o" x="11" y="41" width="6" height="23" />
        <rect className="ai-o" x="63" y="41" width="6" height="23" />
        <path className="ai-l" d="M17 54h46" />
      </>
    ),
    openWardrobe: (
      <>
        {shadow(36)}
        <rect className="ai-o" x="4" y="6" width="72" height="58" rx="1" />
        <path className="ai-k" d="M22 6v58M58 6v58" />
        <path className="ai-l" d="M4 18h18M4 30h18M4 42h18M58 18h18M58 30h18M58 42h18" />
        <rect className="ai-p" x="6" y="44" width="14" height="12" />
        <rect className="ai-p" x="60" y="44" width="14" height="12" />
        <path className="ai-l" d="M24 12h32M24 36h32" />
        <path className="ai-a-soft" d="M30 12l-3 4v14h8V16zM44 36l-3 4v18h7V40z" />
        <path className="ai-l" d="M64 36h8M63 39h10" />
      </>
    ),
    wardrobe: (
      <>
        {shadow(26)}
        <rect className="ai-o" x="15" y="5" width="50" height="55" rx="1" />
        <path className="ai-l" d="M40 5v55" />
        <path className="ai-k" d="M36 28v9M44 28v9" />
        <rect className="ai-p" x="15" y="60" width="50" height="4" />
      </>
    ),
    drawers: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="14" y="10" width="52" height="5" rx="1" />
        <rect className="ai-o" x="16" y="15" width="48" height="45" />
        <path className="ai-l" d="M16 24h48M16 33h48M16 42h48M16 51h48" />
        <path className="ai-k" d="M36 19.5h8M36 28.5h8M36 37.5h8M36 46.5h8M36 55.5h8" />
        <path className="ai-k" d="M19 60v4M61 60v4" />
      </>
    ),
    sideboard: (
      <>
        {shadow(34)}
        <rect className="ai-p" x="5" y="24" width="70" height="5" rx="1" />
        <rect className="ai-o" x="7" y="29" width="66" height="27" />
        <path className="ai-l" d="M29 29v27M51 29v27" />
        <path className="ai-k" d="M26 38v8M32 38v8M54 38v8" />
        <path className="ai-k" d="M12 56v8M68 56v8" />
      </>
    ),
    tvBench: (
      <>
        {shadow(36)}
        <rect className="ai-p" x="3" y="38" width="74" height="5" rx="1" />
        <rect className="ai-o" x="5" y="43" width="70" height="16" />
        <rect className="ai-p" x="30" y="46" width="20" height="10" />
        <path className="ai-k" d="M14 51h8M58 51h8" />
        <path className="ai-k" d="M9 59v5M71 59v5" />
      </>
    ),
    tvBenchShelf: (
      <>
        {shadow(36)}
        <rect className="ai-o" x="4" y="30" width="72" height="7" rx="1" />
        <rect className="ai-o" x="7" y="37" width="7" height="27" />
        <rect className="ai-o" x="66" y="37" width="7" height="27" />
        <rect className="ai-p" x="14" y="50" width="52" height="4" />
      </>
    ),
    bookcase: (
      <>
        {shadow(26)}
        <rect className="ai-o" x="16" y="4" width="48" height="60" rx="1" />
        <path className="ai-l" d="M16 19h48M16 34h48M16 49h48" />
        <rect className="ai-a-soft" x="21" y="9" width="5" height="10" />
        <rect className="ai-p" x="26" y="8" width="5" height="11" />
        <rect className="ai-a-soft" x="31" y="10" width="4" height="9" />
        <rect className="ai-p" x="44" y="25" width="6" height="9" />
        <rect className="ai-a-soft" x="50" y="24" width="5" height="10" />
        <rect className="ai-p" x="22" y="41" width="12" height="8" />
        <rect className="ai-a-soft" x="46" y="54" width="5" height="10" />
        <rect className="ai-p" x="51" y="55" width="5" height="9" />
      </>
    ),
    floorLamp: (
      <>
        {shadow(14)}
        <path className="ai-p" d="M28 6h24l7 18H21z" />
        <path className="ai-w" d="M30 27l-3 4M40 27v5M50 27l3 4" />
        <path className="ai-k" d="M40 24v36" />
        <ellipse className="ai-o" cx="40" cy="62" rx="12" ry="3" />
      </>
    ),
    floorMirror: (
      <>
        {shadow(18)}
        <rect className="ai-o" x="25" y="3" width="30" height="59" rx="2" />
        <rect className="ai-g" x="29" y="7" width="22" height="51" rx="1" />
        {glare('M33 30l12-16M35 40l10-13')}
        <path className="ai-k" d="M33 62l-4 3M47 62l4 3" />
      </>
    ),
    rug: (
      <>
        <path className="ai-p" d="M14 36h52l10 26H4z" />
        <path className="ai-l" d="M18 40h44l7 18H11z" />
        <path className="ai-a-soft" d="M30 45h20l3 8H27z" />
        <path className="ai-f" d="M6 64v3M14 64v3M22 64v3M30 64v3M38 64v3M46 64v3M54 64v3M62 64v3M70 64v3" />
      </>
    ),
    roundRug: (
      <>
        <ellipse className="ai-p" cx="40" cy="50" rx="35" ry="13" />
        <ellipse className="ai-l" cx="40" cy="50" rx="27" ry="9" />
        <ellipse className="ai-a-soft" cx="40" cy="50" rx="13" ry="4" />
      </>
    ),
    monitor: (
      <>
        {shadow(16, 65)}
        <rect className="ai-o" x="26" y="58" width="28" height="4" rx="2" />
        <rect className="ai-p" x="37" y="44" width="6" height="14" />
        <rect className="ai-o" x="9" y="10" width="62" height="38" rx="3" />
        <rect className="ai-g" x="13" y="14" width="54" height="30" rx="1" />
        {glare('M19 38l11-18M25 38l7-11')}
      </>
    ),
    laptop: (
      <>
        {shadow(22, 65)}
        <path className="ai-o" d="M8 54h64l-5 8H13z" />
        <rect className="ai-o" x="16" y="16" width="48" height="36" rx="3" />
        <rect className="ai-g" x="20" y="20" width="40" height="28" rx="1" />
        {glare('M25 42l9-15M31 42l6-10')}
      </>
    ),
    tv: (
      <>
        {shadow(18, 65)}
        <rect className="ai-p" x="37" y="50" width="6" height="8" />
        <rect className="ai-o" x="25" y="58" width="30" height="4" rx="2" />
        <rect className="ai-o" x="7" y="10" width="66" height="41" rx="3" />
        <rect className="ai-g" x="11" y="14" width="58" height="32" rx="1" />
        {glare('M18 40l12-20M24 40l8-13')}
      </>
    ),
    tvWall: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-o" x="12" y="13" width="62" height="41" rx="3" />
        <rect className="ai-g" x="16" y="17" width="54" height="32" rx="1" />
        {glare('M23 43l12-20M29 43l8-13')}
        <circle className="ai-a" cx="43" cy="51.5" r="1.2" />
      </>
    ),
    robot: (
      <>
        {shadow(28, 58)}
        <path className="ai-p" d="M12 38v7c0 6 12.5 11 28 11s28-5 28-11v-7" />
        <ellipse className="ai-o" cx="40" cy="38" rx="28" ry="11" />
        <ellipse className="ai-g" cx="40" cy="34.5" rx="8" ry="3.4" />
        <path className="ai-la" d="M22 44c5 3 11 4 18 4s13-1 18-4" />
        <circle className="ai-a" cx="40" cy="42" r="1.6" />
      </>
    ),
    fridge: (
      <>
        {shadow(20)}
        <rect className="ai-o" x="23" y="5" width="34" height="61" rx="3" />
        <path className="ai-k" d="M23 26h34M50 11v9M50 32v16" />
        <rect className="ai-g" x="28" y="10" width="9" height="5" rx="1" />
        <path className="ai-l" d="M23 60h34" />
      </>
    ),
    fridgeSxs: (
      <>
        {shadow(27)}
        <rect className="ai-o" x="15" y="5" width="50" height="61" rx="3" />
        <path className="ai-k" d="M40 5v61M35 22v20M45 22v20" />
        <rect className="ai-g" x="20" y="14" width="10" height="13" rx="1.5" />
        <path className="ai-l" d="M15 60h50" />
      </>
    ),
    washer: (
      <>
        {shadow(25)}
        <rect className="ai-o" x="17" y="7" width="46" height="59" rx="3" />
        <path className="ai-k" d="M17 19h46" />
        <circle className="ai-a" cx="25" cy="13" r="2.4" />
        <rect className="ai-g" x="40" y="10.5" width="16" height="5" rx="1" />
        <circle className="ai-p" cx="40" cy="42" r="15" />
        <circle className="ai-g" cx="40" cy="42" r="10" />
        {glare('M34 38a8 8 0 0 1 6-5')}
      </>
    ),
    dryer: (
      <>
        {shadow(25)}
        <rect className="ai-o" x="17" y="7" width="46" height="59" rx="3" />
        <path className="ai-k" d="M17 19h46" />
        <circle className="ai-a" cx="25" cy="13" r="2.4" />
        <rect className="ai-g" x="40" y="10.5" width="16" height="5" rx="1" />
        <circle className="ai-p" cx="40" cy="42" r="15" />
        <circle className="ai-o" cx="40" cy="42" r="10" />
        <path className="ai-w" d="M33 42c2.3-3.5 4.7 3.5 7 0s4.7 3.5 7 0" />
      </>
    ),
    dishwasher: (
      <>
        {shadow(25)}
        <rect className="ai-o" x="17" y="7" width="46" height="59" rx="3" />
        <path className="ai-k" d="M17 19h46M30 25h20" />
        <circle className="ai-a" cx="25" cy="13" r="2.4" />
        <rect className="ai-g" x="40" y="10.5" width="16" height="5" rx="1" />
        <rect className="ai-p" x="17" y="58" width="46" height="8" rx="2" />
        <path className="ai-l" d="M26 34h28M26 41h28M26 48h28" />
      </>
    ),
    oven: (
      <>
        {shadow(25)}
        <path className="ai-p" d="M17 12l4-5h38l4 5z" />
        <rect className="ai-o" x="17" y="12" width="46" height="54" rx="2" />
        <path className="ai-k" d="M17 22h46M27 27h26" />
        {[25, 33, 47, 55].map((x) => <circle key={x} className="ai-d" cx={x} cy="17" r="1.9" />)}
        <circle className="ai-w-fill" cx="40" cy="17" r="1.6" />
        <rect className="ai-g" x="23" y="31" width="34" height="27" rx="2" />
        {glare('M28 53l10-17M34 53l6-10')}
      </>
    ),
    cooktop: (
      <>
        <path className="ai-p" d="M7 46v5h66v-5" />
        <path className="ai-o" d="M7 46l11-19h44l11 19z" />
        <ellipse className="ai-w" cx="29" cy="32" rx="6" ry="2.4" />
        <ellipse className="ai-l" cx="51" cy="32" rx="6" ry="2.4" />
        <ellipse className="ai-l" cx="26" cy="40" rx="7.5" ry="3" />
        <ellipse className="ai-l" cx="54" cy="40" rx="7.5" ry="3" />
        <circle className="ai-a" cx="40" cy="43" r="1.4" />
      </>
    ),
    microwave: (
      <>
        {shadow(30, 61)}
        <rect className="ai-o" x="9" y="16" width="62" height="41" rx="3" />
        <rect className="ai-g" x="14" y="21" width="38" height="31" rx="2" />
        {glare('M19 47l10-20M25 47l6-12')}
        <path className="ai-l" d="M57 21v31" />
        <rect className="ai-g" x="60" y="22" width="7" height="4" rx="1" />
        {[61.5, 65.5].flatMap((x) => [31, 36].map((y) => <circle key={`${x}-${y}`} className="ai-d" cx={x} cy={y} r="1.1" />))}
        <circle className="ai-l" cx="63.5" cy="45" r="3" />
      </>
    ),
    hood: (
      <>
        <rect className="ai-p" x="32" y="4" width="16" height="27" />
        <path className="ai-o" d="M14 31h52l8 13H6z" />
        <rect className="ai-p" x="6" y="44" width="68" height="5" rx="1.5" />
        <circle className="ai-w-fill" cx="22" cy="46.5" r="1.3" />
        <circle className="ai-w-fill" cx="58" cy="46.5" r="1.3" />
        <path className="ai-l" d="M35 38h10" />
      </>
    ),
    ac: (
      <>
        <rect className="ai-o" x="7" y="19" width="66" height="27" rx="8" />
        <rect className="ai-p" x="13" y="37" width="54" height="5" rx="2.5" />
        <circle className="ai-a" cx="62" cy="28" r="1.8" />
        <path className="ai-l" d="M16 27h22" />
        <path className="ai-la" d="M24 51c-1 3-3 5-5 8M40 51v8M56 51c1 3 3 5 5 8" />
      </>
    ),
    acTower: (
      <>
        {shadow(16)}
        <rect className="ai-o" x="27" y="5" width="26" height="61" rx="6" />
        <rect className="ai-p" x="31" y="11" width="18" height="23" rx="3" />
        <path className="ai-l" d="M34 16h12M34 21h12M34 26h12M34 30h12" />
        <rect className="ai-g" x="35" y="40" width="10" height="6" rx="1" />
        <circle className="ai-a" cx="40" cy="52" r="1.6" />
        <path className="ai-l" d="M27 60h26" />
      </>
    ),
    waterHeater: (
      <>
        {shadow(17)}
        <path className="ai-o" d="M25 11v47a15 5 0 0 0 30 0V11" />
        <ellipse className="ai-p" cx="40" cy="11" rx="15" ry="5" />
        <rect className="ai-g" x="34" y="34" width="12" height="9" rx="1.5" />
        <circle className="ai-w-fill" cx="40" cy="49" r="1.8" />
        <path className="ai-w" d="M34 62v6" />
        <path className="ai-la" d="M46 62v6" />
      </>
    ),
    barCounter: (
      <>
        {shadow(31)}
        <rect className="ai-o" x="9" y="26" width="62" height="40" />
        <rect className="ai-p" x="5" y="20" width="70" height="6" rx="1.5" />
        <path className="ai-l" d="M9 59h62" />
        <path className="ai-f" d="M30 30v25M50 30v25" />
      </>
    ),
    wallCabinet: (
      <>
        <rect className="ai-o" x="13" y="8" width="54" height="42" rx="2" />
        <rect className="ai-g" x="17" y="12" width="20" height="34" rx="1" />
        <rect className="ai-g" x="43" y="12" width="20" height="34" rx="1" />
        {glare('M20 40l12-22M46 40l12-22')}
        <path className="ai-k" d="M34 25v7M46 25v7" />
        <path className="ai-fd" d="M8 63h64" />
      </>
    ),
    baseCabinet: (
      <>
        {shadow(25)}
        <rect className="ai-p" x="17" y="58" width="46" height="6" />
        <rect className="ai-o" x="15" y="18" width="50" height="40" />
        <path className="ai-k" d="M15 30h50M33 24h14M57 36v12" />
        <rect className="ai-p" x="12" y="12" width="56" height="6" rx="1.5" />
      </>
    ),
    wallShelves: (
      <>
        <path className="ai-k" d="M24 3v65M56 3v65" />
        <rect className="ai-p" x="15" y="9" width="5" height="9" rx="0.8" />
        <rect className="ai-g" x="21" y="11" width="4" height="7" rx="0.8" />
        <rect className="ai-a-soft" x="26" y="8" width="4" height="10" rx="0.8" />
        <rect className="ai-o" x="46" y="25" width="13" height="9" rx="1" />
        <ellipse className="ai-g" cx="31" cy="47" rx="5" ry="3" />
        {[18, 34, 50, 64].map((y) => <rect key={y} className="ai-p" x="9" y={y} width="62" height="4" rx="1" />)}
      </>
    ),
    slidingWardrobe: (
      <>
        {shadow(33)}
        <rect className="ai-o" x="7" y="5" width="66" height="61" rx="2" />
        <rect className="ai-p" x="11" y="9" width="19" height="53" />
        <rect className="ai-p" x="31" y="9" width="19" height="53" />
        <rect className="ai-p" x="50" y="9" width="19" height="53" />
        <path className="ai-l" d="M19 56c2-10 0-18 2-28M21 37l-4-3M20 46l4-3M40 56c-1-9 2-16 1-25M41 41l-4-3M41 49l4-2M60 56c2-8 0-14 2-22M61 42l4-3M61 49l-4-2" />
        <circle className="ai-w-fill" cx="21" cy="26" r="2" />
        <circle className="ai-w-fill" cx="41" cy="29" r="2" />
        <circle className="ai-w-fill" cx="62" cy="32" r="2" />
      </>
    ),
    gatelegCabinet: (
      <>
        {shadow(28)}
        <path className="ai-k" d="M16 55v9M22 55v9M58 55v9M64 55v9" />
        <rect className="ai-o" x="12" y="19" width="56" height="36" />
        <path className="ai-f" d="M12 27h22M38 27h30M12 35h30M46 35h22M12 43h18M34 43h34M12 50h36M52 50h16" />
        <rect className="ai-p" x="9" y="14" width="62" height="5" rx="1.5" />
      </>
    ),
    shakerCabinet: (
      <>
        {shadow(22)}
        <path className="ai-k" d="M22 64v4M58 64v4" />
        <rect className="ai-o" x="19" y="9" width="42" height="55" />
        <path className="ai-k" d="M19 37h42M40 9v55" />
        <rect className="ai-p" x="23" y="13" width="13" height="20" rx="1" />
        <rect className="ai-p" x="44" y="13" width="13" height="20" rx="1" />
        <rect className="ai-p" x="23" y="41" width="13" height="19" rx="1" />
        <rect className="ai-p" x="44" y="41" width="13" height="19" rx="1" />
        {[27, 45].flatMap((y) => [37.5, 42.5].map((x) => <circle key={`${x}-${y}`} className="ai-d" cx={x} cy={y} r="1.1" />))}
        <rect className="ai-p" x="17" y="5" width="46" height="4" rx="1" />
      </>
    ),
    hallTree: (
      <>
        {shadow(31, 69)}
        <rect className="ai-o" x="12" y="5" width="56" height="43" />
        <rect className="ai-g" x="15" y="9" width="17" height="35" rx="1" />
        {glare('M18 38l10-20M22 40l8-14')}
        <path className="ai-k" d="M35 5v43M38 16h27" />
        <path className="ai-l" d="M44 16v5a2 2 0 0 0 4 0M53 16v5a2 2 0 0 0 4 0" />
        <rect className="ai-p" x="8" y="48" width="64" height="4" rx="1" />
        <path className="ai-k" d="M11 52v16M69 52v16M11 68h58" />
        <path className="ai-l" d="M11 60h58" />
      </>
    ),
    bonsai: (
      <>
        {shadow(13)}
        <rect className="ai-p" x="28" y="63" width="24" height="3" rx="1" />
        <path className="ai-o" d="M30 44h20l-1 19H31z" />
        <path className="ai-o" d="M35 45c-2-5 0-9 3-11 2-2 2-5 1-9l3 .5c-1 3 0 6 2 8 3 3 4 8 2 12z" />
        <path className="ai-l" d="M40 26c-3-3-9-5-14-6M41 25c3-4 9-6 15-6M40 25c0-4 1-8 0-12" />
        {[[18, 22], [24, 17], [31, 14], [38, 10], [45, 12], [52, 15], [59, 19], [63, 24], [21, 27], [28, 23], [35, 19], [43, 17], [50, 21], [57, 26], [33, 27], [47, 26]].map(([x, y], i) => (
          <ellipse key={i} className="ai-a-soft" cx={x} cy={y} rx="4.2" ry="2.6" transform={`rotate(${(i % 3 - 1) * 25} ${x} ${y})`} />
        ))}
      </>
    ),
    monstera: (
      <>
        {shadow(14)}
        <path className="ai-o" d="M29 50h22l-2 16H31z" />
        <path className="ai-l" d="M40 50c-2-8-9-14-17-17M40 50c0-10 2-18 6-25M40 50c4-7 11-11 19-13M40 50c-6-6-9-15-9-24" />
        {[[19, 31, -35], [31, 21, -10], [47, 20, 15], [61, 33, 40]].map(([x, y, a], i) => (
          <g key={i} transform={`rotate(${a} ${x} ${y})`}>
            <path className="ai-a-soft" d={`M${x} ${y - 11}c8 2 11 8 9 14-2 5-6 7-9 7s-7-2-9-7c-2-6 1-12 9-14z`} />
            <path className="ai-l" d={`M${x} ${y - 10}v20M${x + 3} ${y - 3}l5-2M${x + 3} ${y + 3}l5 1M${x - 3} ${y - 3}l-5-2M${x - 3} ${y + 3}l-5 1`} />
          </g>
        ))}
      </>
    ),
    snakePlant: (
      <>
        {shadow(11)}
        <path className="ai-o" d="M30 48h20l-1.5 18h-17z" />
        {[[33, 47, 24, 10], [37, 47, 34, 4], [41, 47, 44, 6], [45, 47, 52, 12], [39, 47, 39, 16], [35, 47, 30, 18]].map(([x, y, tx, ty], i) => (
          <path key={i} className="ai-a-soft" d={`M${x - 2} ${y}C${x - 3} ${y - 15} ${tx - 3} ${ty + 12} ${tx} ${ty}C${tx + 3} ${ty + 12} ${x + 3} ${y - 15} ${x + 2} ${y}z`} />
        ))}
      </>
    ),
    fiddleFig: (
      <>
        {shadow(12)}
        <path className="ai-o" d="M31 54h18l-1.5 12h-15z" />
        <path className="ai-l" d="M33 58h14M32.5 62h15" />
        <path className="ai-k" d="M40 54c-1-12 1-26 0-44" />
        {[[33, 44, -50], [47, 40, 50], [32, 32, -45], [48, 28, 45], [34, 20, -35], [46, 16, 35], [40, 8, 0]].map(([x, y, a], i) => (
          <path key={i} className="ai-a-soft" transform={`rotate(${a} ${x} ${y})`} d={`M${x} ${y + 7}c-3-1-5-4-4-7 1-2-1-3 0-5 1-2 3-3 4-3s3 1 4 3c1 2-1 3 0 5 1 3-1 6-4 7z`} />
        ))}
      </>
    ),
    arecaPalm: (
      <>
        {shadow(15)}
        <path className="ai-o" d="M31 52h18l-1.5 14h-15z" />
        <path className="ai-l" d="M37 52c-1-8-2-14-5-20M40 52c0-10 0-18 1-26M43 52c1-7 3-13 6-18" />
        <path className="ai-la" d="M32 32c-6-6-14-6-20-2M41 26c-3-8-10-12-17-12M41 26c4-8 11-11 18-10M49 34c6-5 13-5 19 0" />
        {[[28, 30], [22, 30], [16, 31], [35, 19], [30, 16], [25, 15], [46, 19], [52, 17], [57, 17], [53, 31], [59, 31], [64, 32]].map(([x, y], i) => (
          <path key={i} className="ai-l" d={`M${x} ${y}l-2 7M${x} ${y}l2 7`} />
        ))}
      </>
    ),
    pictureFrame: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <path className="ai-l" d="M40 4l-11 9M40 4l11 9" />
        <circle className="ai-a" cx="40" cy="4" r="1.6" />
        <rect className="ai-o" x="23" y="13" width="34" height="52" />
        <rect className="ai-p" x="26.5" y="16.5" width="27" height="45" />
        <path className="ai-f" d="M38 30l-9 31M42 30l9 31M28 26h24" />
        {[[31, 24], [35, 34], [30, 42], [49, 25], [47, 36], [50, 45]].map(([x, y]) => <circle key={`${x}-${y}`} className="ai-w-fill" cx={x} cy={y} r="2" />)}
      </>
    ),
    wallMirror: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-g" x="26" y="5" width="28" height="30" rx="0.5" />
        <rect className="ai-g" x="26" y="37" width="28" height="30" rx="0.5" />
        {glare('M30 28l14-18M36 30l12-15')}
        {glare('M30 60l14-18M36 62l12-15')}
      </>
    ),
    bathMirrorRound: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <circle className="ai-la" cx="42" cy="36" r="29" />
        <circle className="ai-g" cx="42" cy="36" r="24" />
        {glare('M30 44l18-20M36 48l14-16')}
      </>
    ),
    bathMirrorLed: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-g" x="14" y="12" width="56" height="44" rx="3" />
        <rect className="ai-la" x="18" y="16" width="48" height="36" rx="2" />
        {glare('M24 46l20-24M32 48l16-19')}
        <circle className="ai-l" cx="62" cy="50" r="1.5" />
      </>
    ),
    bathMirrorArch: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <path className="ai-k" d="M26 68V22a14 14 0 0 1 28 0v46z" />
        <path className="ai-g" d="M29 65V22a11 11 0 0 1 22 0v43z" />
        {glare('M32 50l14-18M36 56l12-15')}
      </>
    ),
    wallSpot: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <circle className="ai-o" cx="40" cy="38" r="18" />
        <rect className="ai-o" x="33" y="6" width="14" height="18" rx="2" />
        <rect className="ai-o" x="10" y="46" width="14" height="18" rx="2" transform="rotate(-60 17 55)" />
        <rect className="ai-o" x="56" y="46" width="14" height="18" rx="2" transform="rotate(60 63 55)" />
        <ellipse className="ai-a-soft" cx="40" cy="8" rx="6" ry="2.5" />
      </>
    ),
    showerRail: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <path className="ai-k" d="M34 6v52" />
        <circle className="ai-p" cx="34" cy="10" r="3" />
        <rect className="ai-p" x="30" y="36" width="14" height="5" rx="1.5" />
        <path className="ai-k" d="M42 36l4-10" />
        <ellipse className="ai-o" cx="50" cy="18" rx="12" ry="9" />
        <ellipse className="ai-a-soft" cx="50" cy="18" rx="8" ry="5.5" />
        <path className="ai-l" d="M44 36c-1 12 2 22 -2 32" />
        <path className="ai-o" d="M20 58h36a4 4 0 0 1 0 8H20a4 4 0 0 1 0-8z" />
      </>
    ),
    mirrorCabinet: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-o" x="12" y="10" width="60" height="50" rx="1" />
        <rect className="ai-g" x="15" y="13" width="26" height="38" />
        <rect className="ai-g" x="43" y="13" width="26" height="38" />
        <path className="ai-p" d="M15 55h54" />
        {glare('M18 42l14-18M48 42l14-18')}
      </>
    ),
    wallPlant: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <path className="ai-l" d="M30 28c-2 10 2 18-1 28M38 30c1 12-3 20 0 32M48 29c2 9-1 15 2 24" />
        {[[29, 38], [31, 47], [28, 55], [38, 41], [37, 51], [39, 60], [49, 38], [48, 46], [51, 52]].map(([x, y], i) => (
          <ellipse key={i} className="ai-a-soft" cx={x + (i % 2 ? 3 : -3)} cy={y} rx="3.4" ry="2" transform={`rotate(${i % 2 ? 30 : -30} ${x + (i % 2 ? 3 : -3)} ${y})`} />
        ))}
        <path className="ai-o" d="M24 18h32v4c0 6-7 10-16 10s-16-4-16-10z" />
        {[[30, 14], [36, 11], [42, 10], [48, 12], [53, 15], [26, 16]].map(([x, y], i) => (
          <ellipse key={`m${i}`} className="ai-a-soft" cx={x} cy={y} rx="4" ry="2.4" transform={`rotate(${(i - 3) * 14} ${x} ${y})`} />
        ))}
      </>
    ),
    wallLamp: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <circle className="ai-w-fill" cx="44" cy="30" r="16" opacity=".25" />
        <rect className="ai-p" x="8" y="44" width="5" height="14" rx="1.5" />
        <path className="ai-k" d="M13 51c10 0 18-2 22-8s5-8 5-10" />
        <path className="ai-o" d="M36 14h16l8 22H28z" />
        <path className="ai-l" d="M37 41l-3 5M44 42v6M51 41l3 5" />
        <circle className="ai-w-fill" cx="44" cy="37" r="3" />
      </>
    ),
    galleryFrames: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-o" x="12" y="24" width="17" height="24" />
        <rect className="ai-o" x="32" y="18" width="22" height="36" />
        <rect className="ai-o" x="57" y="24" width="17" height="24" />
        <path className="ai-l" d="M16 42v-7a4.5 4.5 0 0 1 9 0v7M43 48c0-12 2-18 0-24M43 30c5 1 6 5 7 8M43 36c-5 1-6 4-7 7" />
        <circle className="ai-w-fill" cx="65.5" cy="33" r="3.2" />
        <path className="ai-l" d="M60 43c3-3 7-3 11 0" />
      </>
    ),
    decorShelf: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <rect className="ai-p" x="9" y="48" width="64" height="5" rx="1" />
        <rect className="ai-o" x="14" y="26" width="5" height="22" />
        <rect className="ai-o" x="19" y="30" width="5" height="18" />
        <rect className="ai-o" x="24" y="24" width="5" height="24" />
        <path className="ai-o" d="M41 48c-4 0-6-3-6-7s3-7 4-9v-6h4v6c1 2 4 5 4 9s-2 7-6 7z" />
        <path className="ai-o" d="M56 48l-2-11h12l-2 11z" />
        {[[56, 33], [60, 30], [64, 33], [60, 35]].map(([x, y], i) => <ellipse key={i} className="ai-a-soft" cx={x} cy={y} rx="3.2" ry="1.8" />)}
      </>
    ),
    macrame: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <path className="ai-l" d="M24 14L40 5l16 9" />
        <rect className="ai-p" x="18" y="13" width="44" height="4" rx="2" />
        <path className="ai-o" d="M22 17h36v22L40 54 22 39z" />
        <path className="ai-l" d="M26 22l6 6 6-6 6 6 6-6 6 6M29 32l6 6 5-5 5 5 6-6M34 43l6 5 6-5" />
        <path className="ai-l" d="M28 44v12M34 49v14M40 54v12M46 49v14M52 44v12" />
      </>
    ),
    wallBaskets: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <circle className="ai-o" cx="30" cy="36" r="17" />
        <circle className="ai-l" cx="30" cy="36" r="11" />
        <circle className="ai-l" cx="30" cy="36" r="5" />
        <circle className="ai-o" cx="61" cy="22" r="10" />
        <circle className="ai-l" cx="61" cy="22" r="5" />
        <circle className="ai-o" cx="59" cy="52" r="8" />
        <circle className="ai-l" cx="59" cy="52" r="3.5" />
      </>
    ),
    wallClock: (
      <>
        <path className="ai-fd" d="M6 4v64" />
        <circle className="ai-o" cx="42" cy="36" r="25" />
        <circle className="ai-p" cx="42" cy="36" r="20" />
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2;
          const r0 = i % 3 === 0 ? 14.5 : 16.5;
          return <path key={i} className="ai-l" d={`M${42 + Math.sin(a) * r0} ${36 - Math.cos(a) * r0}L${42 + Math.sin(a) * 18.5} ${36 - Math.cos(a) * 18.5}`} />;
        })}
        <path className="ai-k" d="M42 36l-8-6M42 36l9-11" />
        <circle className="ai-a" cx="42" cy="36" r="1.8" />
      </>
    ),
    bathtub: (
      <>
        {shadow(34, 64)}
        <path className="ai-k" d="M18 23v-9h8v3" />
        <rect className="ai-o" x="6" y="28" width="68" height="33" rx="1.5" />
        <path className="ai-f" d="M23 28v33M40 28v33M57 28v33M6 44.5h68" />
        <rect className="ai-p" x="3" y="22" width="74" height="7" rx="3" />
        <path className="ai-la" d="M26 19v2" />
      </>
    ),
    shower: (
      <>
        {shadow(30, 66)}
        <rect className="ai-p" x="10" y="58" width="60" height="6" rx="1.5" />
        <path className="ai-l" d="M14 58V12h52v46M40 12v46" />
        <path className="ai-k" d="M22 52V18M22 18h10M32 18v4" />
        <ellipse className="ai-a" cx="32" cy="23" rx="6" ry="1.6" />
        <path className="ai-w" d="M28 28v6M32 28v8M36 28v6" />
      </>
    ),
    vanity: (
      <>
        {shadow(26)}
        <path className="ai-k" d="M19 58v7M61 58v7" />
        <rect className="ai-o" x="15" y="24" width="50" height="17" />
        <rect className="ai-o" x="15" y="41" width="50" height="17" />
        <path className="ai-k" d="M32 32.5h16M32 49.5h16" />
        <path className="ai-k" d="M40 18v-8h6v3" />
        <rect className="ai-p" x="11" y="18" width="58" height="6" rx="2" />
        <path className="ai-g" d="M28 18h24a12 3 0 0 1-24 0z" />
      </>
    ),
    pedalBin: (
      <>
        {shadow(18)}
        <path className="ai-p" d="M27 22h26l-1 41H28z" />
        <path className="ai-o" d="M26 22c0-6 6-9 14-9s14 3 14 9z" />
        <path className="ai-l" d="M28 58h24" />
        <rect className="ai-a" x="34" y="62" width="14" height="3" rx="1" />
        {glare('M33 28v28')}
      </>
    ),
    sortingBin: (
      <>
        {shadow(28)}
        <rect className="ai-p" x="14" y="22" width="52" height="42" rx="3" />
        <rect className="ai-o" x="14" y="16" width="25" height="7" rx="2" />
        <rect className="ai-a" x="41" y="16" width="25" height="7" rx="2" />
        <path className="ai-l" d="M40 23v40" />
        <rect className="ai-o" x="21" y="32" width="11" height="11" rx="1" />
        <rect className="ai-a" x="48" y="32" width="11" height="11" rx="1" />
      </>
    ),
    bathroomBin: (
      <>
        {shadow(14)}
        <rect className="ai-p" x="28" y="24" width="24" height="40" rx="7" />
        <rect className="ai-o" x="27" y="19" width="26" height="7" rx="3.5" />
        <rect className="ai-a" x="37" y="16" width="6" height="3" rx="1.5" />
      </>
    ),
    capsuleCoffee: (
      <>
        {shadow(16)}
        <rect className="ai-p" x="26" y="24" width="28" height="40" rx="4" />
        <rect className="ai-l" x="31" y="30" width="18" height="22" />
        <circle className="ai-p" cx="40" cy="20" r="13" />
        <rect className="ai-a" x="26" y="18" width="28" height="4" rx="2" />
        <circle className="ai-a" cx="35" cy="13" r="1.8" />
        <circle className="ai-a" cx="40" cy="12" r="1.8" />
        <circle className="ai-a" cx="45" cy="13" r="1.8" />
        <rect className="ai-a" x="28" y="57" width="24" height="9" rx="2" />
      </>
    ),
    wickerDrawers: (
      <>
        {shadow(16)}
        <path className="ai-l" d="M22 10v56M58 10v56M22 10h36M22 28h36M22 47h36M22 66h36" />
        <rect className="ai-o" x="24" y="12" width="32" height="15" rx="1" />
        <rect className="ai-o" x="24" y="30" width="32" height="16" rx="1" />
        <rect className="ai-o" x="24" y="49" width="32" height="16" rx="1" />
        <rect className="ai-a" x="35" y="15" width="10" height="5" rx="1" />
        <rect className="ai-a" x="35" y="33" width="10" height="5" rx="1" />
        <rect className="ai-a" x="35" y="52" width="10" height="5" rx="1" />
      </>
    ),
    christmasTree: (
      <>
        {shadow(16)}
        <rect className="ai-a" x="33" y="62" width="14" height="8" rx="2" />
        <path className="ai-p" d="M40 12L22 34h8L18 50h9L14 64h52L53 50h9L50 34h8z" />
        <path className="ai-l" d="M29 38l20 6M26 52l27 7" />
        <circle className="ai-a" cx="34" cy="44" r="2.5" />
        <circle className="ai-a" cx="47" cy="55" r="2.5" />
        <path className="ai-a" d="M40 3l2.2 4.6 5 .6-3.7 3.4 1 5-4.5-2.5-4.5 2.5 1-5-3.7-3.4 5-.6z" />
      </>
    ),
    wastebasket: (
      <>
        {shadow(16)}
        <path className="ai-o" d="M24 20h32l-4 44H28z" />
        <path className="ai-l" d="M30 20l2 44M35 20l1 44M40 20v44M45 20l-1 44M50 20l-2 44M25 30h30M26 42h28M27 54h26" />
        <circle className="ai-w-fill" cx="40" cy="17" r="5" />
      </>
    ),
    toilet: (
      <>
        {shadow(18)}
        <path className="ai-o" d="M30 50l2 15h16l2-15" />
        <rect className="ai-p" x="33" y="27" width="14" height="6" />
        <rect className="ai-o" x="24" y="5" width="32" height="23" rx="3" />
        <rect className="ai-a" x="36" y="2" width="8" height="3" rx="1.5" />
        <path className="ai-o" d="M16 37c0-3 6-4.5 24-4.5s24 1.5 24 4.5v3c0 7-9 12-24 12S16 47 16 40z" />
        <path className="ai-l" d="M17 39c5 2 13 3 23 3s18-1 23-3" />
      </>
    ),
    radiator: (
      <>
        {shadow(30, 66)}
        <path className="ai-w" d="M30 14c-2-2.5 2-4.5 0-7M40 14c-2-2.5 2-4.5 0-7M50 14c-2-2.5 2-4.5 0-7" />
        <path className="ai-k" d="M15 58v6M65 58v6" />
        {[11, 20, 29, 38, 47, 56, 65].map((x) => <rect key={x} className="ai-o" x={x - 3.5} y="18" width="7" height="40" rx="3.5" />)}
        <path className="ai-l" d="M8 24h64M8 52h64" />
        <rect className="ai-w-fill" x="71" y="53" width="4" height="4" rx="1" />
      </>
    ),
    kitchenSink: (
      <>
        <path className="ai-p" d="M8 44v5h64v-5" />
        <path className="ai-o" d="M8 44l10-18h44l10 18z" />
        <path className="ai-g" d="M22 41l6-11h24l6 11z" />
        <ellipse className="ai-l" cx="40" cy="37" rx="3" ry="1.2" />
      </>
    ),
    kitchenSinkDouble: (
      <>
        <path className="ai-p" d="M4 44v5h72v-5" />
        <path className="ai-o" d="M4 44l10-18h52l10 18z" />
        <path className="ai-g" d="M13 41l6-11h20l-1 11z" />
        <path className="ai-g" d="M43 41l1-11h16l6 11z" />
        <ellipse className="ai-l" cx="28" cy="37" rx="2.6" ry="1" />
        <ellipse className="ai-l" cx="54" cy="37" rx="2.6" ry="1" />
      </>
    ),
    kitchenFaucet: (
      <>
        <rect className="ai-p" x="20" y="60" width="20" height="5" rx="2" />
        <path className="ai-k" d="M30 60V24c0-12 24-14 26 2v8" />
        <rect className="ai-o" x="52" y="32" width="8" height="12" rx="2" />
        <path className="ai-k" d="M30 40l12-6" />
        <path className="ai-la" d="M56 48v6M53 50v4M59 50v4" />
      </>
    ),
    soapDispenser: (
      <>
        {shadow(14)}
        <path className="ai-o" d="M28 30h24l2 34H26z" />
        <rect className="ai-p" x="34" y="24" width="12" height="6" rx="1.5" />
        <path className="ai-k" d="M40 24v-8h14" />
        <path className="ai-a-soft" d="M30 46h20l1 14H29z" />
      </>
    ),
    dishRack: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="8" y="56" width="64" height="7" rx="2" />
        <path className="ai-k" d="M12 56V36h56v20" />
        <circle className="ai-o" cx="26" cy="38" r="14" />
        <circle className="ai-l" cx="26" cy="38" r="8" />
        <rect className="ai-g" x="52" y="30" width="12" height="26" rx="2" />
        <path className="ai-l" d="M55 30l-2-8M59 30v-9M62 30l2-7" />
      </>
    ),
    coffeeMachine: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="18" y="14" width="44" height="46" rx="4" />
        <rect className="ai-o" x="26" y="34" width="28" height="20" rx="2" />
        <circle className="ai-k" cx="40" cy="24" r="4.5" />
        <path className="ai-k" d="M35 36h10M40 36l12 4" />
        <rect className="ai-a-soft" x="34" y="44" width="12" height="10" rx="2" />
      </>
    ),
    electricKettle: (
      <>
        {shadow(22)}
        <rect className="ai-o" x="22" y="56" width="36" height="5" rx="2" />
        <path className="ai-p" d="M26 22h26l3 34H23z" />
        <path className="ai-k" d="M25 48c-8-2-10-16-12-22M53 28c7 0 8 18 2 22" />
        <rect className="ai-o" x="34" y="16" width="10" height="5" rx="2" />
      </>
    ),
    toaster: (
      <>
        {shadow(26)}
        <rect className="ai-a-soft" x="22" y="18" width="14" height="12" rx="3" />
        <rect className="ai-a-soft" x="44" y="18" width="14" height="12" rx="3" />
        <rect className="ai-p" x="14" y="26" width="52" height="32" rx="7" />
        <rect className="ai-o" x="14" y="53" width="52" height="6" rx="2" />
        <circle className="ai-k" cx="56" cy="42" r="3" />
      </>
    ),
    riceCooker: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="16" y="26" width="48" height="34" rx="10" />
        <path className="ai-l" d="M18 36h44" />
        <rect className="ai-k" x="30" y="29" width="20" height="5" rx="2" />
        <circle className="ai-o" cx="40" cy="48" r="3.5" />
      </>
    ),
    airFryer: (
      <>
        {shadow(24)}
        <rect className="ai-p" x="20" y="14" width="40" height="48" rx="8" />
        <path className="ai-l" d="M20 38h40" />
        <rect className="ai-k" x="28" y="20" width="24" height="10" rx="2" />
        <path className="ai-k" d="M40 43v14" />
      </>
    ),
    blender: (
      <>
        {shadow(20)}
        <rect className="ai-o" x="24" y="44" width="32" height="18" rx="4" />
        <path className="ai-p" d="M24 14h32l-4 30H28z" />
        <rect className="ai-k" x="23" y="10" width="34" height="5" rx="2" />
        <circle className="ai-k" cx="40" cy="53" r="3.5" />
      </>
    ),
    waterDispenser: (
      <>
        {shadow(24)}
        <rect className="ai-p" x="22" y="12" width="36" height="50" rx="4" />
        <rect className="ai-k" x="26" y="16" width="28" height="12" rx="2" />
        <rect className="ai-o" x="26" y="34" width="28" height="22" rx="2" />
        <rect className="ai-a-soft" x="35" y="44" width="10" height="11" rx="1.5" />
      </>
    ),
    airPurifier: (
      <>
        {shadow(22)}
        <rect className="ai-p" x="24" y="10" width="32" height="52" rx="5" />
        <circle className="ai-k" cx="40" cy="24" r="6" />
        <path className="ai-l" d="M28 40h24M28 46h24M28 52h24" />
      </>
    ),
    humidifier: (
      <>
        {shadow(20)}
        <rect className="ai-p" x="25" y="16" width="30" height="46" rx="6" />
        <path className="ai-l" d="M25 28h30" />
        <path className="ai-w" d="M35 12c-1-2 1-4 0-6M45 12c-1-2 1-4 0-6" />
      </>
    ),
    towerFan: (
      <>
        {shadow(18)}
        <ellipse className="ai-o" cx="40" cy="61" rx="14" ry="3.5" />
        <rect className="ai-p" x="32" y="42" width="16" height="18" rx="3" />
        <ellipse className="ai-k" cx="40" cy="25" rx="10" ry="18" />
      </>
    ),
    smartSpeaker: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="14" y="24" width="52" height="34" rx="5" />
        <rect className="ai-o" x="19" y="29" width="42" height="24" rx="2" />
        <circle className="ai-k" cx="28" cy="21" r="2" />
        <circle className="ai-k" cx="40" cy="21" r="2" />
        <circle className="ai-k" cx="52" cy="21" r="2" />
      </>
    ),
    printer: (
      <>
        {shadow(30)}
        <path className="ai-o" d="M24 14h32v14H24z" />
        <rect className="ai-p" x="12" y="28" width="56" height="24" rx="4" />
        <rect className="ai-o" x="22" y="46" width="36" height="14" rx="1.5" />
        <path className="ai-l" d="M26 52h28" />
      </>
    ),
    modularSofa: (
      <>
        {shadow(36)}
        <rect className="ai-p" x="8" y="22" width="21" height="34" rx="6" />
        <rect className="ai-p" x="29.5" y="22" width="21" height="34" rx="6" />
        <rect className="ai-p" x="51" y="22" width="21" height="34" rx="6" />
        <path className="ai-l" d="M10 38h60M10 47h60" />
      </>
    ),
    swivelChair: (
      <>
        {shadow(22)}
        <path className="ai-p" d="M16 32c0-14 48-14 48 0v18c0 6-48 6-48 0z" />
        <ellipse className="ai-o" cx="40" cy="44" rx="20" ry="7" />
        <ellipse className="ai-k" cx="40" cy="60" rx="14" ry="3.5" />
      </>
    ),
    trundleBed: (
      <>
        {shadow(36)}
        <rect className="ai-p" x="10" y="18" width="60" height="24" rx="3" />
        <rect className="ai-o" x="12" y="44" width="56" height="14" rx="2" />
        <path className="ai-l" d="M16 34h48M22 52h36" />
      </>
    ),
    kidsTableSet: (
      <>
        {shadow(30)}
        <rect className="ai-p" x="20" y="30" width="40" height="6" rx="2" />
        <path className="ai-k" d="M24 36v24M56 36v24" />
        <rect className="ai-o" x="8" y="34" width="12" height="12" rx="2" />
        <rect className="ai-o" x="60" y="34" width="12" height="12" rx="2" />
        <path className="ai-k" d="M10 46v14M18 46v14M62 46v14M70 46v14" />
      </>
    ),
    barCart: (
      <>
        {shadow(28)}
        <path className="ai-k" d="M16 18h48v38H16z" />
        <path className="ai-l" d="M16 36h48" />
        <circle className="ai-k" cx="22" cy="60" r="3" />
        <circle className="ai-k" cx="58" cy="60" r="3" />
      </>
    ),
    recordCabinet: (
      <>
        {shadow(32)}
        <rect className="ai-o" x="24" y="16" width="24" height="7" rx="1.5" />
        <rect className="ai-p" x="12" y="24" width="56" height="28" rx="2" />
        <path className="ai-l" d="M24 24v28M36 24v28M48 24v28M16 52l-2 10M64 52l2 10" />
      </>
    ),
    pantryCabinet: (
      <>
        {shadow(26)}
        <rect className="ai-p" x="18" y="8" width="44" height="54" rx="2" />
        <rect className="ai-g" x="22" y="12" width="16" height="22" rx="1" />
        <rect className="ai-g" x="42" y="12" width="16" height="22" rx="1" />
        <path className="ai-l" d="M18 38h44M40 38v24" />
      </>
    ),
    entryBenchRack: (
      <>
        {shadow(32)}
        <rect className="ai-p" x="10" y="28" width="60" height="8" rx="3" />
        <rect className="ai-o" x="14" y="38" width="16" height="18" rx="2" />
        <rect className="ai-o" x="32" y="38" width="16" height="18" rx="2" />
        <rect className="ai-o" x="50" y="38" width="16" height="18" rx="2" />
      </>
    ),
    glassCoffeeTable: (
      <>
        {shadow(34)}
        <rect className="ai-g" x="8" y="32" width="64" height="5" rx="1.5" />
        <path className="ai-k" d="M22 37l16 24M58 37L42 61M22 61l36-24" />
      </>
    ),
    easelStand: (
      <>
        {shadow(24)}
        <path className="ai-k" d="M40 8L20 62M40 8l20 54M40 16v42" />
        <rect className="ai-p" x="24" y="18" width="32" height="26" rx="1.5" />
      </>
    ),
    deskLamp: (
      <>
        {shadow(18)}
        <ellipse className="ai-o" cx="26" cy="60" rx="12" ry="3.5" />
        <path className="ai-k" d="M26 58L18 34l24-16 12 8" />
        <path className="ai-p" d="M46 24l14 6-6 10-12-8z" />
      </>
    ),
    aquariumStand: (
      <>
        {shadow(30)}
        <rect className="ai-g" x="14" y="14" width="52" height="22" rx="1.5" />
        <path className="ai-l" d="M18 30q11-4 22 0t22 0" />
        <rect className="ai-p" x="14" y="36" width="52" height="26" rx="1.5" />
        <path className="ai-l" d="M40 36v26" />
      </>
    ),
  };
  return (
    <svg className="product-icon appliance-icon" viewBox="0 0 80 72" aria-hidden>
      {shapes[kind]}
    </svg>
  );
}
