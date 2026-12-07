import { useEffect, useMemo, useState } from 'react';
import { useCatalog } from '../../store/catalogStore';
import { useScene } from '../../store/sceneStore';
import { usePrefs } from '../../store/prefsStore';
import { downloadUrl, formatArticle, loadLocalIndex, thumbnailUrl, type CatalogItem } from '../../lib/catalog';
import { furnitureFromCatalog } from '../../lib/furnitureFactory';
import { sceneBounds } from '../../lib/geometry';
import { addKindOf, catalogMatches, sceneHas, type AddKind } from './catalogMatch';
import type { Segment } from './segment';

interface Props {
  segments: Segment[];
  pixels: { data: Uint8ClampedArray; width: number; height: number };
  /** reads the 3D view into the studio again, once added items have loaded there */
  onReloadScene: () => void;
}

interface Group {
  kind: AddKind;
  colour: [number, number, number] | null;
}

const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * 照片里有、场景里没有: recognised objects the scene has nothing for, with
 * IKEA products that could stand in. Nothing is added until the user clicks;
 * an added item is one step of the editor's undo, and can be taken out here.
 */
export function MissingFurniture({ segments, pixels, onReloadScene }: Props) {
  const furniture = useScene((s) => s.scene.furniture);
  const items = useCatalog((s) => s.items);
  const status = useCatalog((s) => s.status);
  // product photos follow the library's setting (设置 → 按需加载 IKEA 3D 模型与商品图片)
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const [local, setLocal] = useState<Set<string> | null>(null);
  const [added, setAdded] = useState<{ id: string; label: string }[]>([]);

  useEffect(() => {
    if (status === 'idle') void useCatalog.getState().load();
  }, [status]);
  useEffect(() => {
    void loadLocalIndex().then((i) => setLocal(i?.models ?? null));
  }, []);

  const groups = useMemo(() => {
    const min = pixels.width * pixels.height * 0.004;
    const acc = new Map<string, { kind: AddKind; r: number; g: number; b: number; n: number }>();
    for (const s of segments) {
      if (s.area < min) continue;
      const kind = addKindOf(s.label, s.region);
      if (!kind || sceneHas(s.region, s.label, furniture)) continue;
      const a = acc.get(kind.key) ?? { kind, r: 0, g: 0, b: 0, n: 0 };
      for (let i = 0; i < s.mask.length; i += 3) {
        if (!s.mask[i]) continue;
        a.r += pixels.data[4 * i];
        a.g += pixels.data[4 * i + 1];
        a.b += pixels.data[4 * i + 2];
        a.n++;
      }
      acc.set(kind.key, a);
    }
    return [...acc.values()].map((a): Group => ({ kind: a.kind, colour: a.n ? [a.r / a.n, a.g / a.n, a.b / a.n] : null }));
  }, [segments, pixels, furniture]);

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
    setAdded((list) => [...list, { id, label: `${kind.name} · ${it.name} ${it.type}` }]);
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
          <div>新家具放在房间中央：请在 2D 平面图里摆到合适的位置，再点「刷新场景」，然后「重新生成绑定建议」，让它用上照片的材质。</div>
          <button className="small-btn" onClick={onReloadScene}>刷新场景</button>
        </div>
      )}
    </section>
  );
}
