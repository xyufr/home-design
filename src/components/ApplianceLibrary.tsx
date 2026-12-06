import { useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { sceneBounds } from '../lib/geometry';
import { APPLIANCE_GROUPS, APPLIANCES, furnitureFromAppliance, type ApplianceDef, type ApplianceGroup, type ApplianceKind } from '../lib/appliances';
import { startFurnitureDrag } from './dragData';

function placementPoint() {
  const { walls, furniture } = useScene.getState().scene;
  const b = sceneBounds(walls, furniture);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
}

/**
 * Generic models at typical sizes, dragged in like furniture: the 家电 tab
 * (appliances) and the 其他 tab (fittings such as a bar counter).
 */
export function ApplianceLibrary({ title = '家电', groups = APPLIANCE_GROUPS }: { title?: string; groups?: { id: ApplianceGroup; label: string }[] }) {
  const [text, setText] = useState('');
  const all = useMemo(() => APPLIANCES.filter((a) => groups.some((g) => g.id === a.group)), [groups]);
  const list = useMemo(() => {
    const q = text.trim().toLowerCase();
    return q ? all.filter((a) => `${a.name} ${a.type}`.toLowerCase().includes(q)) : all;
  }, [text, all]);

  return (
    <>
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="muted small">{all.length} 种</span>
      </div>
      <div className="library-filters">
        <input className="search" type="search" placeholder={`搜索${title}…`} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <p className="muted small appliance-note">通用示意模型，常见规格尺寸；放置后可在右侧修改尺寸。</p>
      <div className="library-list">
        {groups.map((g) => {
          const items = list.filter((a) => a.group === g.id);
          if (!items.length) return null;
          return (
            <section key={g.id} className="appliance-group">
              <h3>{g.label}</h3>
              <div className="product-grid">
                {items.map((a) => <ApplianceCard key={a.id} a={a} />)}
              </div>
            </section>
          );
        })}
        {!list.length && <div className="muted small appliance-note">没有匹配的{title}</div>}
      </div>
    </>
  );
}

function ApplianceCard({ a }: { a: ApplianceDef }) {
  const add = () => useScene.getState().addFurniture(furnitureFromAppliance(a, placementPoint()));
  const d = a.dims;
  return (
    <div
      className="product"
      draggable
      onDragStart={(e) => startFurnitureDrag(e, a.id, (p) => furnitureFromAppliance(a, p))}
      onDoubleClick={add}
      title="拖到 2D 或 3D 视图，或双击添加"
    >
      <div className="product-img appliance-img">
        <ApplianceIcon kind={a.kind} />
        <button className="icon-btn add" onClick={add} title="添加到场景">＋</button>
      </div>
      <div className="product-name">{a.name}</div>
      <div className="product-desc">{a.type}{a.elevation > 0 ? ` · 离地 ${Math.round(a.elevation * 100)} cm` : ''}</div>
      <div className="product-size">{Math.round(d.width * 100)}×{Math.round(d.depth * 100)}×{Math.round(d.height * 100)} cm</div>
    </div>
  );
}

/** front-view line art of each appliance (original drawings) */
export function ApplianceIcon({ kind }: { kind: ApplianceKind }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const thin = { ...p, strokeWidth: 1.6 };
  const shapes: Record<ApplianceKind, React.ReactNode> = {
    tv: (
      <>
        <rect x="8" y="12" width="64" height="38" rx="2" {...p} />
        <rect x="12" y="16" width="56" height="30" {...thin} />
        <path d="M22 50l-4 8M58 50l4 8" {...p} />
      </>
    ),
    tvWall: (
      <>
        <path d="M6 8v56" {...thin} strokeDasharray="3 3" />
        <rect x="12" y="14" width="62" height="38" rx="1.5" {...p} />
        <rect x="16" y="18" width="54" height="30" {...thin} />
      </>
    ),
    robot: (
      <>
        <ellipse cx="40" cy="42" rx="26" ry="12" {...p} />
        <path d="M14 42v6c0 6.6 11.6 12 26 12s26-5.4 26-12v-6" {...p} />
        <ellipse cx="40" cy="38" rx="6" ry="3" {...thin} />
      </>
    ),
    fridge: (
      <>
        <rect x="24" y="6" width="32" height="60" rx="2" {...p} />
        <path d="M24 30h32M50 14v10M50 36v12" {...p} />
      </>
    ),
    fridgeSxs: (
      <>
        <rect x="18" y="6" width="44" height="60" rx="2" {...p} />
        <path d="M40 6v60M36 22v22M44 22v22" {...p} />
        <rect x="23" y="14" width="9" height="8" {...thin} />
      </>
    ),
    washer: (
      <>
        <rect x="18" y="8" width="44" height="58" rx="2" {...p} />
        <path d="M18 18h44M44 13h12" {...p} />
        <circle cx="24" cy="13" r="1.8" fill="currentColor" />
        <circle cx="40" cy="42" r="14" {...p} />
        <circle cx="40" cy="42" r="9" {...thin} />
      </>
    ),
    dryer: (
      <>
        <rect x="18" y="8" width="44" height="58" rx="2" {...p} />
        <path d="M18 18h44M44 13h12M30 61h20" {...p} />
        <circle cx="40" cy="40" r="13" {...p} />
        <path d="M34 38c2-3 4 3 6 0s4 3 6 0" {...thin} />
      </>
    ),
    dishwasher: (
      <>
        <rect x="18" y="8" width="44" height="58" rx="2" {...p} />
        <path d="M18 18h44M30 24h20M18 58h44" {...p} />
        <path d="M44 13h12" {...thin} />
      </>
    ),
    oven: (
      <>
        <rect x="18" y="12" width="44" height="54" rx="2" {...p} />
        <path d="M18 22h44M28 28h24" {...p} />
        <rect x="24" y="32" width="32" height="26" rx="1.5" {...thin} />
        <path d="M24 17h0M33 17h0M47 17h0M56 17h0" {...p} strokeWidth={4} />
        <path d="M20 12l4-4h32l4 4" {...thin} />
      </>
    ),
    cooktop: (
      <>
        <path d="M8 46l10-18h44l10 18z" {...p} />
        <ellipse cx="30" cy="33" rx="6" ry="2.6" {...thin} />
        <ellipse cx="50" cy="33" rx="6" ry="2.6" {...thin} />
        <ellipse cx="27" cy="41" rx="7" ry="3" {...thin} />
        <ellipse cx="53" cy="41" rx="7" ry="3" {...thin} />
        <path d="M8 46v4h64v-4" {...p} />
      </>
    ),
    microwave: (
      <>
        <rect x="10" y="18" width="60" height="38" rx="2" {...p} />
        <rect x="15" y="23" width="38" height="28" rx="1.5" {...thin} />
        <path d="M58 24v26M62 28h4M62 34h4" {...p} />
      </>
    ),
    hood: (
      <>
        <path d="M32 6h16v26H32z" {...p} />
        <path d="M32 32H14l-6 12h64l-6-12H48" {...p} />
        <path d="M8 44v4h64v-4" {...p} />
      </>
    ),
    ac: (
      <>
        <rect x="8" y="22" width="64" height="24" rx="6" {...p} />
        <path d="M14 40h52" {...p} />
        <path d="M24 52l-3 6M40 52v6M56 52l3 6" {...thin} />
        <circle cx="62" cy="30" r="1.6" fill="currentColor" />
      </>
    ),
    acTower: (
      <>
        <rect x="27" y="6" width="26" height="60" rx="4" {...p} />
        <path d="M31 12h18M31 17h18M31 22h18M31 27h18" {...thin} />
        <rect x="35" y="34" width="10" height="5" {...thin} />
      </>
    ),
    waterHeater: (
      <>
        <path d="M26 12v48a14 5 0 0 0 28 0V12" {...p} />
        <ellipse cx="40" cy="12" rx="14" ry="5" {...p} />
        <rect x="35" y="44" width="10" height="6" {...thin} />
        <path d="M34 64v4M46 64v4" {...p} />
      </>
    ),
    barCounter: (
      <>
        <path d="M6 22h68v5H6z" {...p} />
        <path d="M9 27v31h62V27" {...p} />
        <path d="M9 52h62" {...thin} />
        <path d="M11 27v25" {...thin} />
      </>
    ),
    wallCabinet: (
      <>
        <rect x="14" y="10" width="52" height="40" {...p} />
        <path d="M40 10v40" {...p} />
        <rect x="18" y="14" width="18" height="32" {...thin} strokeDasharray="2 2" />
        <rect x="44" y="14" width="18" height="32" {...thin} strokeDasharray="2 2" />
        <path d="M37 26v6M43 26v6" {...p} />
        <path d="M8 62h64" {...thin} />
      </>
    ),
    baseCabinet: (
      <>
        <path d="M14 14h52v5H14z" {...p} />
        <rect x="17" y="19" width="46" height="11" {...p} />
        <rect x="17" y="31" width="46" height="27" {...p} />
        <path d="M33 24.5h14M56 36v10" {...p} />
        <path d="M20 58v5h40v-5" {...thin} />
      </>
    ),
    wallShelves: (
      <>
        <path d="M24 6v60M56 6v60" {...thin} />
        {[18, 34, 50, 64].map((y) => <path key={y} d={`M10 ${y}h60`} {...p} />)}
        {[18, 34, 50, 64].map((y) => <path key={`b${y}`} d={`M24 ${y + 1}v4M56 ${y + 1}v4`} {...thin} />)}
      </>
    ),
    slidingWardrobe: (
      <>
        <rect x="8" y="6" width="64" height="60" {...p} />
        <path d="M29 9v54M51 9v54" {...p} />
        <path d="M8 9h64M8 63h64" {...thin} />
        <path d="M16 54c2-10 0-18 3-28M19 34l-5-3M18 44l5-3M38 56c-1-9 2-16 1-26M39 40l-5-3M39 48l5-2M60 52c2-8 0-14 2-22M61 38l4-3M61 46l-5-2" {...thin} />
        <circle cx="19" cy="25" r="1.6" fill="currentColor" />
        <circle cx="39" cy="29" r="1.6" fill="currentColor" />
        <circle cx="62" cy="29" r="1.6" fill="currentColor" />
      </>
    ),
    gatelegCabinet: (
      <>
        <path d="M10 16h60v4H10z" {...p} />
        <rect x="12" y="21" width="56" height="35" {...p} />
        <path d="M12 28h20M36 28h32M12 35h28M44 35h24M12 42h16M32 42h36M12 49h34M50 49h18" {...thin} />
        <path d="M15 56v7M20 56v7M60 56v7M65 56v7" {...p} />
      </>
    ),
    shakerCabinet: (
      <>
        <path d="M18 6h44v3H18z" {...p} />
        <rect x="20" y="9" width="40" height="55" {...p} />
        <path d="M20 37h40M40 11v24M40 39v23" {...p} />
        <rect x="24" y="14" width="12" height="17" {...thin} />
        <rect x="44" y="14" width="12" height="17" {...thin} />
        <rect x="24" y="43" width="12" height="15" {...thin} />
        <rect x="44" y="43" width="12" height="15" {...thin} />
        <path d="M37.5 27v3M42.5 27v3M37.5 42v3M42.5 42v3" {...p} />
        <path d="M21 64v4M59 64v4" {...p} />
      </>
    ),
    hallTree: (
      <>
        <path d="M12 72V6h56v66M34 6v42" {...p} />
        <rect x="15" y="10" width="16" height="26" {...thin} />
        <path d="M38 18h28M42 18v5M50 18v5M58 18v5" {...thin} />
        <path d="M8 48h64v3H8z" {...p} />
        <path d="M10 51v21M70 51v21M10 61h60M10 70h60" {...thin} />
      </>
    ),
    bathtub: (
      <>
        <rect x="6" y="22" width="68" height="36" rx="3" {...p} />
        <rect x="14" y="27" width="52" height="26" rx="10" {...thin} />
        <circle cx="21" cy="40" r="2" {...thin} />
        <path d="M6 64h68M10 58v6M70 58v6" {...thin} />
      </>
    ),
    vanity: (
      <>
        <path d="M14 18h52v5H14z" {...p} />
        <path d="M30 20h20" {...thin} />
        <path d="M40 18v-7h5" {...thin} />
        <rect x="16" y="23" width="48" height="16" {...p} />
        <rect x="16" y="40" width="48" height="16" {...p} />
        <path d="M22 27h36M22 44h36" {...p} />
        <path d="M40 56v8h8" {...thin} />
      </>
    ),
    toilet: (
      <>
        <rect x="24" y="6" width="32" height="24" rx="3" {...p} />
        <path d="M37 6v-2h6v2" {...thin} />
        <path d="M32 30v4h16v-4" {...thin} />
        <path d="M18 38c0-3 4-4 22-4s22 1 22 4v4c0 6-8 10-22 10s-22-4-22-10z" {...p} />
        <path d="M30 52l2 14h16l2-14" {...p} />
      </>
    ),
    radiator: (
      <>
        {[12, 21, 30, 39, 48, 57, 66].map((x) => <rect key={x} x={x - 3} y="18" width="6" height="40" rx="3" {...thin} />)}
        <path d="M8 24h64M8 52h64" {...p} />
      </>
    ),
  };
  return (
    <svg className="product-icon" viewBox="0 0 80 72" aria-hidden>
      {shapes[kind]}
    </svg>
  );
}
