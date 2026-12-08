import { useEffect, useMemo, useState } from 'react';
import type { FurnitureItem } from '../../types/scene';
import { useCatalog } from '../../store/catalogStore';
import { useScene } from '../../store/sceneStore';
import { usePrefs } from '../../store/prefsStore';
import { downloadUrl, formatArticle, loadLocalIndex, thumbnailUrl, type CatalogItem } from '../../lib/catalog';
import { furnitureFromCatalog } from '../../lib/furnitureFactory';
import { sceneBounds } from '../../lib/geometry';
import { catalogMatches, missingGroups, type AddKind } from './catalogMatch';
import type { Segment } from './segment';
import { useReference } from './store';
import { useT } from '../../i18n';

export interface AddedPiece {
  id: string;
  label: string;
}

interface Props {
  /** pieces added from the studio so far (here or after recognition) */
  added: AddedPiece[];
  onAdded: (list: AddedPiece[]) => void;
  segments: Segment[];
  /** scene items in the room the photo shows: only these count as already there */
  roomFurniture: FurnitureItem[];
  pixels: { data: Uint8ClampedArray; width: number; height: number };
  /** reads the 3D view into the studio again, once added items have loaded there */
  onReloadScene: () => void;
  /** opens live 3D view to adjust an added piece's position */
  onAdjust?: (id: string) => void;
}

const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * 照片里有、场景里没有: recognised objects the scene has nothing for, with
 * IKEA products that could stand in. Nothing is added until the user clicks;
 * an added item is one step of the editor's undo, and can be taken out here.
 */
export function MissingFurniture({ added, onAdded, segments, roomFurniture, pixels, onReloadScene, onAdjust }: Props) {
  const t = useT();
  const furniture = useScene((s) => s.scene.furniture);
  const items = useCatalog((s) => s.items);
  const status = useCatalog((s) => s.status);
  // product photos follow the library's setting (设置 → 按需加载 IKEA 3D 模型与商品图片)
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const [local, setLocal] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (status === 'idle') void useCatalog.getState().load();
  }, [status]);
  useEffect(() => {
    void loadLocalIndex().then((i) => setLocal(i?.models ?? null));
  }, []);

  const groups = useMemo(() => missingGroups(segments, pixels, roomFurniture), [segments, pixels, roomFurniture]);

  // kinds the library has no product for are left out
  const shown = useMemo(
    () => groups.map((g) => ({ ...g, items: catalogMatches(items, g.kind, g.colour, local) })).filter((g) => status !== 'ready' || g.items.length),
    [groups, items, local, status],
  );
  const present = added.filter((a) => furniture.some((f) => f.id === a.id));

  if (!shown.length && !present.length) return null;

  const add = (it: CatalogItem, kind: AddKind) => {
    const { walls, furniture: all } = useScene.getState().scene;
    const b = sceneBounds(walls, all);
    const id = useScene.getState().addFurniture(furnitureFromCatalog(it, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }));
    onAdded([{ id, label: `${kind.name} · ${it.name} ${it.type}` }]);
  };
  const remove = (id: string) => {
    const st = useScene.getState();
    st.select({ kind: 'furniture', id });
    st.deleteSelection();
    useReference.getState().removeFurnitureId(id);
  };

  return (
    <section>
      <h3>{t('ref.missing.title')}</h3>
      <div className="muted small">
        {t('ref.missing.note')}
      </div>
      {status !== 'ready' && <div className="muted small">{t('ref.missing.loading')}</div>}
      {shown.map((g) => (
        <div key={g.kind.key} className="refstudio-missing">
          <div className="row1">
            {g.colour && <i className="sw" style={{ background: hex(g.colour) }} title={t('ref.missing.colour', { hex: hex(g.colour) })} />}
            <b>{g.kind.name}</b>
          </div>
          <div className="refstudio-products">
            {g.items.map((it) => {
              const thumb = thumbnailUrl(it.imagePath);
              return (
                <div key={it.id} className="refstudio-product" title={`${it.name} · ${it.type}${it.variant ? `, ${it.variant}` : ''} · ${formatArticle(it.id)}`}>
                  {thumb && remote ? <img src={downloadUrl(thumb)} alt="" loading="lazy" /> : <div className="ph" />}
                  <div className="name">{it.name}</div>
                  <div className="muted">{it.variant || it.type}</div>
                  <div className="muted">{Math.round(it.dims.width * 100)}×{Math.round(it.dims.depth * 100)}×{Math.round(it.dims.height * 100)} cm</div>
                  <button className="small-btn" onClick={() => add(it, g.kind)}>{t('ref.missing.add')}</button>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {present.length > 0 && (
        <div className="refstudio-ai-status ok">
          {present.map((a) => (
            <div key={a.id} className="studio-row">
              <span>{t('ref.missing.added', { label: a.label })}</span>
              {onAdjust && <button className="small-btn" onClick={() => onAdjust(a.id)} title={t('ref.adjust.open3dTitle')}>{t('ref.adjust.open3d')}</button>}
              <button className="small-btn" onClick={() => remove(a.id)} title={t('ref.missing.removeTitle')}>{t('ref.missing.remove')}</button>
            </div>
          ))}
          <div>{t('ref.missing.placed')}</div>
          <button className="small-btn" onClick={onReloadScene}>{t('ref.missing.refresh')}</button>
        </div>
      )}
    </section>
  );
}
