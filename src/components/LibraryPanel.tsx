import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { nanoid } from 'nanoid';
import { useCatalog } from '../store/catalogStore';
import { useScene } from '../store/sceneStore';
import { usePrefs } from '../store/prefsStore';
import { downloadUrl, formatArticle, isDesignItem, searchCatalog, thumbnailUrl, type CatalogItem } from '../lib/catalog';
import { colorFor, furnitureFromCatalog } from '../lib/furnitureFactory';
import { sceneBounds } from '../lib/geometry';
import { assetsDb } from '../lib/db';
import { loadModel, measure } from '../lib/models';
import { startCatalogDrag } from './dragData';
import { iconKind, ProductIcon } from './ProductIcon';
import { OpeningPalette } from './OpeningPalette';
import { CollapseButton } from './PanelToggle';
import { StylePanel } from './StylePanel';
import { ApplianceLibrary } from './ApplianceLibrary';
import { OTHER_GROUPS } from '../lib/appliances';

const PAGE = 60;

function placementPoint() {
  const { walls, furniture } = useScene.getState().scene;
  const b = sceneBounds(walls, furniture);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
}

export const LibraryPanel = memo(function LibraryPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse: () => void }) {
  const [tab, setTab] = useState<'furniture' | 'appliances' | 'other' | 'openings' | 'style'>('furniture');
  return (
    <aside className="panel library" hidden={collapsed}>
      <div className="library-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'furniture'} className={tab === 'furniture' ? 'active' : ''} onClick={() => setTab('furniture')}>IKEA 家具</button>
        <button role="tab" aria-selected={tab === 'appliances'} className={tab === 'appliances' ? 'active' : ''} onClick={() => setTab('appliances')}>家电</button>
        <button role="tab" aria-selected={tab === 'other'} className={tab === 'other' ? 'active' : ''} onClick={() => setTab('other')}>其他</button>
        <button role="tab" aria-selected={tab === 'openings'} className={tab === 'openings' ? 'active' : ''} onClick={() => setTab('openings')}>门窗</button>
        <button role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>墙地</button>
        <CollapseButton side="left" onClick={onCollapse} />
      </div>
      {tab === 'furniture' ? <FurnitureLibrary /> : tab === 'appliances' ? <ApplianceLibrary /> : tab === 'other' ? <ApplianceLibrary key="other" title="其他" groups={OTHER_GROUPS} /> : tab === 'openings' ? <OpeningPalette /> : <StylePanel />}
    </aside>
  );
});

function FurnitureLibrary() {
  const { status, error, progress, manifest, items, query, load, setQuery } = useCatalog();
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const [limit, setLimit] = useState(PAGE);
  const deferredQuery = useDeferredValue(query);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setLimit(PAGE);
    listRef.current?.scrollTo({ top: 0 });
  }, [deferredQuery]);

  const designItems = useMemo(() => items.filter(isDesignItem), [items]);
  const { results, total } = useMemo(() => searchCatalog(designItems, deferredQuery, limit), [designItems, deferredQuery, limit]);
  // room-design pieces per top category (so the list and counts match what is shown)
  const designCounts = useMemo(() => {
    const n = new Map<string, number>();
    for (const it of designItems) n.set(it.categoryPath[0], (n.get(it.categoryPath[0]) ?? 0) + 1);
    return n;
  }, [designItems]);
  const topCategories = useMemo(() => {
    const tops = (manifest?.categories ?? []).filter((c) => c.path.length === 1);
    return tops
      .filter((c) => designCounts.get(c.path[0]))
      .map((c) => ({ ...c, count: designCounts.get(c.path[0])! }))
      .sort((a, b) => b.count - a.count);
  }, [manifest, designCounts]);
  const designTotal = useMemo(() => [...designCounts.values()].reduce((a, b) => a + b, 0), [designCounts]);

  const num = (v: string) => (v.trim() === '' ? null : Number(v));

  return (
    <>
      <div className="panel-head">
        <h2>家具库</h2>
        <span className="muted small">{status === 'ready' ? `${designTotal.toLocaleString()} 件` : ''}</span>
      </div>

      <div className="library-filters">
        <input
          className="search"
          type="search"
          placeholder="搜索名称、类型、商品编号…"
          value={query.text}
          onChange={(e) => setQuery({ text: e.target.value })}
        />
        <select value={query.category} onChange={(e) => setQuery({ category: e.target.value })}>
          <option value="">全部类别</option>
          {topCategories.map((c) => (
            <option key={c.path[0]} value={c.path[0]}>
              {c.name} ({c.count})
            </option>
          ))}
        </select>
        <details className="size-filter">
          <summary>尺寸筛选 (cm)</summary>
          <div className="grid2">
            <label className="field"><span>最小宽</span><input inputMode="numeric" value={query.minWidth ?? ''} onChange={(e) => setQuery({ minWidth: num(e.target.value) })} /></label>
            <label className="field"><span>最大宽</span><input inputMode="numeric" value={query.maxWidth ?? ''} onChange={(e) => setQuery({ maxWidth: num(e.target.value) })} /></label>
            <label className="field"><span>最大深</span><input inputMode="numeric" value={query.maxDepth ?? ''} onChange={(e) => setQuery({ maxDepth: num(e.target.value) })} /></label>
            <label className="field"><span>最大高</span><input inputMode="numeric" value={query.maxHeight ?? ''} onChange={(e) => setQuery({ maxHeight: num(e.target.value) })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={query.onlyKnownSize} onChange={(e) => setQuery({ onlyKnownSize: e.target.checked })} /> 仅显示完整尺寸的商品</label>
        </details>
      </div>

      {status === 'loading' && (
        <div className="progress">
          <div style={{ width: `${(progress.loadedChunks / Math.max(1, progress.totalChunks)) * 100}%` }} />
          <span>加载商品目录 {progress.loadedChunks}/{progress.totalChunks}（仅元数据）</span>
        </div>
      )}
      {status === 'error' && (
        <div className="error-box">
          目录加载失败：{error}
          <button onClick={() => { useCatalog.setState({ status: 'idle' }); load(); }}>重试</button>
        </div>
      )}

      <div className="result-count muted small">
        {status !== 'idle' && `${total.toLocaleString()} 个结果`}
      </div>

      <div className="quick-chips">
        {QUICK.map((c) => {
          const on = query.typePattern === c.re;
          return (
            <button key={c.label} className={on ? 'active' : ''} onClick={() => setQuery({ typePattern: on ? undefined : c.re })}>
              {c.label}
            </button>
          );
        })}
      </div>
      {!remote && status === 'ready' && (
        <div className="photo-hint muted small">商品照片需在「设置 → 按需加载 IKEA 3D 模型与商品图片」中开启；未开启时显示示意图标</div>
      )}

      <div className="library-list product-grid" ref={listRef} onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && limit < total) setLimit((l) => l + PAGE);
      }}>
        {results.map((it) => (
          <CatalogCard key={it.id} item={it} showImage={remote} />
        ))}
      </div>

      <CustomModelImport />
    </>
  );
}

const CatalogCard = memo(function CatalogCard({ item, showImage }: { item: CatalogItem; showImage: boolean }) {
  const add = () => useScene.getState().addFurniture(furnitureFromCatalog(item, placementPoint()));
  const thumb = showImage ? thumbnailUrl(item.imagePath) : null;
  const img = thumb && downloadUrl(thumb);
  const [failed, setFailed] = useState(false);
  const d = item.dims;
  const kind = useMemo(() => iconKind(item.type, item.name), [item.type, item.name]);
  return (
    <div className="product" draggable onDragStart={(e) => startCatalogDrag(e, item)} onDoubleClick={add} title="拖到 2D 平面图，或双击添加">
      <div className="product-img" style={{ color: colorFor(item.categoryPath[0] ?? item.type) }}>
        {img && !failed ? <img src={img} loading="lazy" alt="" draggable={false} onError={() => setFailed(true)} /> : <ProductIcon kind={kind} />}
        <button className="icon-btn add" onClick={add} title="添加到场景">＋</button>
      </div>
      <div className="product-name">{item.name}</div>
      <div className="product-desc">{item.type}{item.variant ? `, ${item.variant}` : ''}</div>
      <div className={`product-size${item.dimsEstimated ? ' est' : ''}`} title={item.dimsEstimated ? '部分尺寸缺失，已估算' : ''}>
        {Math.round(d.width * 100)}×{Math.round(d.depth * 100)}×{Math.round(d.height * 100)} cm
      </div>
      <div className="product-art mono">{formatArticle(item.id)}</div>
    </div>
  );
});

/** one-tap filters on the product type (catalogue types are English) */
const QUICK = [
  { label: '床', re: '^(?!.*(cover|base|slatted)).*(bed frame|bunk bed|loft bed|day-bed|sofa-bed|cot)' },
  { label: '衣柜', re: '^wardrobe(?! (frame|interior|organiser|accessor))|wardrobe combination' },
  { label: '抽屉柜', re: '^(chest of|chest with|commode)' },
  { label: '沙发', re: '^(?!cover)(?!.*sofa-bed).*(sofa|loveseat)' },
  { label: '扶手椅', re: 'armchair' },
  { label: '椅子', re: '^(?!.*(cushion|pad|cover))(chair|swivel chair|conference chair|stool|bar stool)' },
  { label: '桌子', re: '^(?!.*(lamp|mirror|table ?top|cloth|runner|leg))(table|dining table|coffee table|side table|bar table)' },
  { label: '书桌', re: '^desk' },
  { label: '书架', re: 'bookcase|shelving unit' },
  { label: '电视柜', re: 'tv bench|tv storage' },
  { label: '灯具', re: 'lamp|pendant|ceiling light' },
  { label: '地毯', re: '^rug' },
];

/** Import a GLB the user owns / is licensed to use. Stored locally in IndexedDB. */
function CustomModelImport() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const onFile = async (file: File) => {
    setBusy(true);
    setErr(null);
    try {
      const id = nanoid(10);
      await assetsDb.put(id, file, file.name);
      const url = `asset:${id}`;
      const model = await loadModel(url);
      const m = measure(model);
      useScene.getState().addFurniture({
        catalogId: id,
        name: file.name.replace(/\.glb$/i, ''),
        type: '自定义模型',
        dims: { width: m.width, depth: m.depth, height: m.height },
        position: placementPoint(),
        rotation: 0,
        elevation: 0,
        source: 'custom',
        modelUrl: url,
        color: '#c9b79c',
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="custom-import">
      <label className="btn block">
        {busy ? '导入中…' : '导入自有 GLB 模型'}
        <input type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      <button className="btn block ghost" onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch('/models/test-chair.glb');
          const blob = await res.blob();
          await onFile(new File([blob], 'test-chair.glb'));
        } finally { setBusy(false); }
      }}>添加测试模型 (CC0)</button>
      {err && <div className="error-box small">{err}</div>}
    </div>
  );
}
