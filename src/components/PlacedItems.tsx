import { useMemo } from 'react';
import { useScene } from '../store/sceneStore';
import { applianceDef } from '../lib/appliances';
import { formatArticle } from '../lib/catalog';
import type { FurnitureItem } from '../types/scene';
import { ApplianceIcon } from './ApplianceLibrary';
import { iconKind, ProductIcon } from './ProductIcon';

type Group = { id: string; label: string; items: FurnitureItem[] };

function groupOf(f: FurnitureItem): string {
  if (f.source === 'appliance') return applianceDef(f.catalogId)?.group === 'other' ? 'other' : 'appliance';
  return 'furniture';
}

const GROUPS: { id: string; label: string }[] = [
  { id: 'furniture', label: '家具' },
  { id: 'appliance', label: '家电' },
  { id: 'other', label: '其他' },
];

/** Everything placed in the scene; click a row to select it, ✎ to edit it. */
export function PlacedItems({ onEdit }: { onEdit: () => void }) {
  const furniture = useScene((s) => s.scene.furniture);
  const selection = useScene((s) => s.selection);
  const collisions = useScene((s) => s.collisions);

  const groups: Group[] = useMemo(
    () => GROUPS.map((g) => ({ ...g, items: furniture.filter((f) => groupOf(f) === g.id) })).filter((g) => g.items.length),
    [furniture],
  );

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
        <section key={g.id} className="placed-group">
          <h3>
            {g.label} <span className="muted">{g.items.length}</span>
          </h3>
          <ul>
            {g.items.map((f) => {
              const def = f.source === 'appliance' ? applianceDef(f.catalogId) : null;
              const active = selection?.kind === 'furniture' && selection.id === f.id;
              const d = f.dims;
              return (
                <li
                  key={f.id}
                  className={`placed-row${active ? ' active' : ''}`}
                  onClick={() => select(f)}
                  onDoubleClick={() => {
                    select(f);
                    onEdit();
                  }}
                  title="单击选中，双击编辑属性"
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
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
