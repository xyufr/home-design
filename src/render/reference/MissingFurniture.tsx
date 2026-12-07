import { useEffect, useMemo, useState } from 'react';
import { useCatalog } from '../../store/catalogStore';
import { useScene } from '../../store/sceneStore';
import { usePrefs } from '../../store/prefsStore';
import { downloadUrl, formatArticle, loadLocalIndex, thumbnailUrl, type CatalogItem } from '../../lib/catalog';
import { furnitureFromCatalog } from '../../lib/furnitureFactory';
import { sceneBounds } from '../../lib/geometry';
import { catalogMatches, missingGroups, type AddKind } from './catalogMatch';
import type { Segment } from './segment';

export interface AddedPiece {
  id: string;
  label: string;
}

interface Props {
  /** pieces added from the studio so far (here or after recognition) */
  added: AddedPiece[];
  onAdded: (list: AddedPiece[]) => void;
  segments: Segment[];
  pixels: { data: Uint8ClampedArray; width: number; height: number };
  /** reads the 3D view into the studio again, once added items have loaded there */
  onReloadScene: () => void;
}

const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * 照片里有、场景里没有: recognised objects the scene has nothing for, with
 * IKEA products that could stand in. Nothing is added until the user clicks;
 * an added item is one step of the editor's undo, and can be taken out here.
 */
export function MissingFurniture({ added, onAdded, segments, pixels, onReloadScene }: Props) {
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

  const groups = useMemo(() => missingGroups(segments, pixels, furniture), [segments, pixels, furniture]);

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
  };

  return (
    <section>
      <h3>照片里有、场景里没有</h3>
      <div className="muted small">
        这些对象在场景中没有对应的家具。下面是 IKEA 家具库里相近的商品（按照片颜色排序）；点「＋ 加入」才会放进场景，可撤销。
      </div>
      {status !== 'ready' && <div className="muted small">正在加载家具库…</div>}
      {shown.map((g) => (
        <div key={g.kind.key} className="refstudio-missing">
          <div className="row1">
            {g.colour && <i className="sw" style={{ background: hex(g.colour) }} title={`照片中的颜色 ${hex(g.colour)}`} />}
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
                  <button className="small-btn" onClick={() => add(it, g.kind)}>＋ 加入</button>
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
              <span>已加入：{a.label}</span>
              <button className="small-btn" onClick={() => remove(a.id)} title="从场景中移除（编辑器里也可撤销）">移除</button>
            </div>
          ))}
          <div>识别后自动添加的家具已放在吧台前 / 桌边 / 房间空位，并绑定了照片材质；手动加入的放在场景中央。在 2D 平面图里调整位置后点「刷新场景」，手动加入的再点「重新生成绑定建议」。</div>
          <button className="small-btn" onClick={onReloadScene}>刷新场景</button>
        </div>
      )}
    </section>
  );
}
