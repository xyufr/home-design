import { applianceDef, cabinetDoors, isOtherGroup, MAX_DOORS, MAX_SHELVES, shelfCount } from '../lib/appliances';
import { isBedFrame, showsMattress } from '../lib/bedMattress';
import { isFurnitureLocked } from '../lib/rooms';
import { memo, useEffect, useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { detectWallsFromPlan } from '../lib/autoDetect';
import { usePrefs } from '../store/prefsStore';
import { useRuntime } from '../store/runtimeStore';
import { downloadUrl, formatArticle, ikeaFranceUrl } from '../lib/catalog';
import { wallLength, wallDir, add, mul } from '../lib/geometry';
import type { FurnitureItem, Opening, Wall } from '../types/scene';
import { DEFAULT_STYLE, OPENING_STYLES, openingStyle, restyle, styleDef } from '../lib/openingStyles';
import { OpeningThumb } from './OpeningPalette';
import { PlacedItems } from './PlacedItems';
import { CollapseButton } from './PanelToggle';
import { PaintPicker } from './PaintPicker';
import { RotateCcwIcon, RotateCwIcon } from './ActionIcons';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';

/** Number input that edits in display units and commits on blur / Enter. */
function NumField({ label, value, unit = 'cm', factor = 100, min, step = 1, onCommit }: { label: string; value: number; unit?: string; factor?: number; min?: number; step?: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState('');
  const shown = Number((value * factor).toFixed(2)).toString();
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const n = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(n) && (min == null || n >= min)) {
      if (n !== value * factor) onCommit(n / factor);
    } else setText(shown);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-unit">
        <input value={text} inputMode="decimal" step={step} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <em>{unit}</em>
      </div>
    </label>
  );
}

export const PropertiesPanel = memo(function PropertiesPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse: () => void }) {
  const selection = useScene((s) => s.selection);
  const item = useScene((s) =>
    s.selection?.kind === 'furniture' ? s.scene.furniture.find((f) => f.id === s.selection!.id)
    : s.selection?.kind === 'wall' ? s.scene.walls.find((w) => w.id === s.selection!.id)
    : s.selection?.kind === 'opening' ? s.scene.openings.find((o) => o.id === s.selection!.id)
    : undefined,
  );
  const count = useScene((s) => s.scene.furniture.length);

  const [tab, setTab] = useState<'props' | 'placed'>('props');
  const propsLabel =
    selection?.kind === 'furniture' && item ? '属性' : selection?.kind === 'wall' && item ? '墙体' : selection?.kind === 'opening' && item ? '门窗' : '项目';

  return (
    <aside className="panel props" hidden={collapsed}>
      <div className="library-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'props'} className={tab === 'props' ? 'active' : ''} onClick={() => setTab('props')}>{propsLabel}</button>
        <button role="tab" aria-selected={tab === 'placed'} className={tab === 'placed' ? 'active' : ''} onClick={() => setTab('placed')}>
          已添加 <span className="tab-count">{count}</span>
        </button>
        <CollapseButton side="right" onClick={onCollapse} />
      </div>
      {tab === 'placed' ? <PlacedItems onEdit={() => setTab('props')} />
        : selection?.kind === 'furniture' && item ? <FurnitureProps f={item as FurnitureItem} />
        : selection?.kind === 'wall' && item ? <WallProps w={item as Wall} />
        : selection?.kind === 'opening' && item ? <OpeningProps o={item as Opening} />
        : <SceneProps />}
    </aside>
  );
});

/** Transparency of auto-hidden front walls in 3D perspective mode (0% solid … 100% invisible). */
function HiddenWallsTransparency() {
  const frontWalls = usePrefs((s) => s.frontWalls);
  const opacity = usePrefs((s) => s.frontWallOpacity);
  const shown = frontWalls === 'solid' ? 0 : Math.round((1 - opacity) * 100);
  return (
    <div className="section">
      <h3>透视隐藏墙</h3>
      <label className="field" title="调整 3D 透视模式下隐藏的前方墙体透明度">
        <span>透明度 {shown}%</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={shown}
          aria-label="隐藏墙体透明度"
          onChange={(e) => {
            const t = Number(e.target.value) / 100;
            const p = usePrefs.getState();
            if (p.frontWalls !== 'transparent') p.setFrontWalls('transparent');
            p.setFrontWallOpacity(1 - t);
          }}
        />
      </label>
    </div>
  );
}

/** How see-through every wall is in 3D, e.g. to see the floor plan through them. */
function AllWallsTransparency() {
  const opacity = usePrefs((s) => s.allWallsOpacity);
  const shown = Math.round((1 - opacity) * 100);
  return (
    <label className="field" title="3D 中所有墙体的透明度">
      <span>墙体透明度 {shown}%</span>
      <input
        type="range"
        min={0}
        max={95}
        step={5}
        value={shown}
        aria-label="墙体透明度"
        onChange={(e) => usePrefs.getState().setAllWallsOpacity(1 - Number(e.target.value) / 100)}
      />
    </label>
  );
}

function FurnitureProps({ f }: { f: FurnitureItem }) {
  const { updateFurniture, rotateFurniture, duplicateSelection, deleteSelection } = useScene.getState();
  const collisions = useScene((s) => s.collisions[f.id]);
  const walls = useScene((s) => s.scene.walls);
  const rooms = useScene((s) => s.scene.rooms);
  const locked = useMemo(() => isFurnitureLocked({ walls, rooms }, f), [walls, rooms, f]);
  const mesh = useRuntime((s) => s.meshSizes[f.id]);
  const modelError = useRuntime((s) => s.modelErrors[f.id]);
  const remote = usePrefs((s) => s.remoteIkeaAssets);
  const deg = Math.round((f.rotation * 180) / Math.PI);
  const isIkea = f.source === 'ikea';
  const doors = f.source === 'appliance' ? cabinetDoors(applianceDef(f.catalogId), f.doors) : null;
  const shelves = f.source === 'appliance' ? shelfCount(applianceDef(f.catalogId), f.shelves) : null;
  return (
    <>
      <div className="panel-head">
        <h2>{f.name}</h2>
        <span className="tag">{isIkea ? 'IKEA' : f.source === 'appliance' ? (isOtherGroup(applianceDef(f.catalogId)) ? '其他' : '家电') : '自定义'}</span>
      </div>
      <div className="section">
        <div className="muted">{f.type}{f.variant ? ` · ${f.variant}` : ''}</div>
        {f.source === 'appliance' && <div className="muted small">通用示意模型，尺寸为常见规格，可按实际产品修改。</div>}
        {isIkea && (
          <>
            <div className="kv"><span>商品编号</span><b className="mono">{formatArticle(f.catalogId)}</b></div>
            <a className="btn block primary" href={f.productUrl ?? ikeaFranceUrl(undefined, f.catalogId)} target="_blank" rel="noreferrer">在 IKEA France 查看 ↗</a>
          </>
        )}
        {f.imageUrl && remote && <img className="product-img" src={downloadUrl(f.imageUrl)} alt="" />}
      </div>

      {(isBedFrame(f) || f.mattress != null) && (
        <div className="section">
          <label className="check">
            <input type="checkbox" checked={showsMattress(f)} onChange={(e) => updateFurniture(f.id, { mattress: e.target.checked })} /> 床垫
          </label>
          {showsMattress(f) && <div className="muted small">{f.modelUrl && remote ? '3D 中在床板上显示通用床垫（不计入尺寸）' : '加载 3D 模型后显示（设置 → 按需加载 IKEA 3D 模型）'}</div>}
        </div>
      )}
      {doors != null && (
        <div className="section">
          <h3>柜门数量</h3>
          <div className="seg" role="group" aria-label="柜门数量">
            {Array.from({ length: MAX_DOORS }, (_, i) => i + 1).map((n) => (
              <button key={n} className={doors === n ? 'active' : ''} aria-pressed={doors === n} onClick={() => updateFurniture(f.id, { doors: n })}>
                {n} 扇
              </button>
            ))}
          </div>
          <div className="muted small">柜门平分柜体宽度；需要更宽的柜子请同时修改下方「宽」。</div>
        </div>
      )}

      {shelves != null && (
        <div className="section">
          <h3>层板数量</h3>
          <div className="seg" role="group" aria-label="层板数量">
            {Array.from({ length: MAX_SHELVES - 1 }, (_, i) => i + 2).map((n) => (
              <button key={n} className={shelves === n ? 'active' : ''} aria-pressed={shelves === n} onClick={() => updateFurniture(f.id, { shelves: n })}>
                {n}
              </button>
            ))}
          </div>
          <div className="muted small">层板在高度内均匀分布，最上层在顶部。</div>
        </div>
      )}

      <div className="section">
        <h3>实际尺寸</h3>
        <div className="dims-big">{Math.round(f.dims.width * 100)} × {Math.round(f.dims.depth * 100)} × {Math.round(f.dims.height * 100)} <small>cm (宽×深×高)</small></div>
        <div className="grid3">
          <NumField label="宽" value={f.dims.width} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, width: v } })} />
          <NumField label="深" value={f.dims.depth} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, depth: v } })} />
          <NumField label="高" value={f.dims.height} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, height: v } })} />
        </div>
        {mesh && (
          <div className="muted small">
            模型包围盒 {Math.round(mesh.width * 100)} × {Math.round(mesh.depth * 100)} × {Math.round(mesh.height * 100)} cm{' '}
            <button className="link" onClick={() => updateFurniture(f.id, { dims: { ...mesh } })}>使用</button>
          </div>
        )}
        {isIkea && !remote && <div className="muted small">当前显示占位方块。可在顶部「设置」启用远程 IKEA 模型。</div>}
        {modelError && <div className="error-box small">模型加载失败：{modelError}</div>}
      </div>

      <div className="section">
        <h3>位置与方向</h3>
        {locked && <div className="muted small">🔒 所在房间已锁定，不能移动或旋转（在「已添加」中解锁）</div>}
        <fieldset className="plain" disabled={locked}>
        <div className="grid3">
          <NumField label="X" value={f.position.x} unit="m" factor={1} onCommit={(v) => updateFurniture(f.id, { position: { ...f.position, x: v } })} />
          <NumField label="Y" value={f.position.y} unit="m" factor={1} onCommit={(v) => updateFurniture(f.id, { position: { ...f.position, y: v } })} />
          <NumField label="离地" value={f.elevation} min={0} onCommit={(v) => updateFurniture(f.id, { elevation: v })} />
        </div>
        <div className="row">
          <NumField label="旋转" value={deg} unit="°" factor={1} onCommit={(v) => updateFurniture(f.id, { rotation: (v * Math.PI) / 180 })} />
          <button className="rotate-btn" onClick={() => rotateFurniture(f.id, -Math.PI / 2)} title="逆时针 90°" aria-label="逆时针 90°"><RotateCcwIcon /></button>
          <button className="rotate-btn" onClick={() => rotateFurniture(f.id, Math.PI / 2)} title="顺时针 90° (R)" aria-label="顺时针 90°"><RotateCwIcon /></button>
        </div>
        </fieldset>
        {collisions && <div className="warn">⚠ 与 {collisions.length} 个对象发生碰撞</div>}
      </div>

      <div className="section row">
        <button onClick={duplicateSelection}>复制 <kbd>Ctrl D</kbd></button>
        <button className="danger" onClick={deleteSelection}>删除 <kbd>Del</kbd></button>
      </div>
    </>
  );
}

function WallProps({ w }: { w: Wall }) {
  const { updateWall, deleteSelection, checkpoint, moveWallEndpoint } = useScene.getState();
  const defaultH = useScene((s) => s.scene.settings.wallHeight);
  const sceneWallColor = useScene((s) => s.scene.settings.wallColor ?? DEFAULT_WALL_COLOR);
  // count, not a filtered array: a fresh array per render makes the store selector loop
  const openingCount = useScene((s) => s.scene.openings.reduce((n, o) => n + (o.wallId === w.id ? 1 : 0), 0));
  const L = wallLength(w);
  return (
    <>
      <div className="panel-head"><h2>墙体</h2></div>
      <div className="section">
        <NumField label="长度" value={L} min={5} onCommit={(v) => {
          checkpoint();
          moveWallEndpoint(w.id, 'b', add(w.a, mul(wallDir(w), v)));
        }} />
        <div className="grid2">
          <NumField label="厚度" value={w.thickness} min={2} onCommit={(v) => updateWall(w.id, { thickness: v })} />
          <NumField label="高度" value={w.height ?? defaultH} min={50} onCommit={(v) => updateWall(w.id, { height: v })} />
        </div>
        <label className="field">
          <span>透明度 {Math.round((1 - (w.opacity ?? 1)) * 100)}%</span>
          <input
            type="range"
            min={0}
            max={95}
            step={5}
            value={Math.round((1 - (w.opacity ?? 1)) * 100)}
            onPointerDown={checkpoint}
            onKeyDown={checkpoint}
            onChange={(e) => {
              const t = Number(e.target.value) / 100;
              updateWall(w.id, { opacity: t > 0 ? 1 - t : undefined }, { history: false });
            }}
            aria-label="墙体透明度"
          />
        </label>
        <div className="field">
          <span>颜色{w.color ? '' : '（跟随全部墙体）'}</span>
          <PaintPicker
            key={w.id}
            value={w.color ?? sceneWallColor}
            onPick={(hex) => updateWall(w.id, { color: hex })}
            onCustomStart={checkpoint}
            onCustom={(hex) => updateWall(w.id, { color: hex }, { history: false })}
            reset={w.color ? { label: '跟随全部墙体', onReset: () => updateWall(w.id, { color: undefined }) } : undefined}
          />
        </div>
        <div className="muted small">起点 ({w.a.x.toFixed(2)}, {w.a.y.toFixed(2)}) → 终点 ({w.b.x.toFixed(2)}, {w.b.y.toFixed(2)}) m</div>
        <div className="muted small">门窗 {openingCount} 个 · 拖动端点修改墙体，相连墙角一起移动</div>
      </div>
      <div className="section"><button className="danger" onClick={deleteSelection}>删除墙体 <kbd>Del</kbd></button></div>
    </>
  );
}

function OpeningProps({ o }: { o: Opening }) {
  const { updateOpening, deleteSelection } = useScene.getState();
  return (
    <>
      <div className="panel-head"><h2>{styleDef(openingStyle(o)).label}</h2></div>
      <div className="section">
        <div className="style-swap">
          {OPENING_STYLES.map((d) => (
            <button
              key={d.style}
              className={openingStyle(o) === d.style ? 'active' : ''}
              title={d.label}
              onClick={() => updateOpening(o.id, restyle(o, d.style))}
            >
              <OpeningThumb style={d.style} />
            </button>
          ))}
        </div>

        <div className="grid2">
          <NumField label="宽度" value={o.width} min={20} onCommit={(v) => updateOpening(o.id, { width: v })} />
          <NumField label="高度" value={o.height} min={20} onCommit={(v) => updateOpening(o.id, { height: v })} />
          <NumField label="离地高度" value={o.sill} min={0} onCommit={(v) => updateOpening(o.id, { sill: v })} />
          <NumField label="距墙起点" value={o.offset} unit="m" factor={1} onCommit={(v) => updateOpening(o.id, { offset: v })} />
        </div>
        <div className="row">
          <button onClick={() => updateOpening(o.id, restyle(o, DEFAULT_STYLE[o.type === 'door' ? 'window' : 'door']))}>
            改为{o.type === 'door' ? '窗' : '门'}
          </button>
          {o.type === 'door' && <button onClick={() => updateOpening(o.id, { swing: (o.swing ?? 1) === 1 ? -1 : 1 })}>翻转开向</button>}
        </div>
        {o.type === 'door' && <WalkEntryToggle doorId={o.id} />}
      </div>
      <div className="section"><button className="danger" onClick={deleteSelection}>删除 <kbd>Del</kbd></button></div>
    </>
  );
}

function SceneProps() {
  const name = useScene((s) => s.scene.name);
  const s = useScene((s) => s.scene.settings);
  const bg = useScene((s) => s.scene.background);
  const walls = useScene((s) => s.scene.walls);
  const openingCount = useScene((s) => s.scene.openings.length);
  const furnitureCount = useScene((s) => s.scene.furniture.length);
  const showPerspectiveOpacity = useScene((st) => st.layout !== '2d' && st.viewMode === 'perspective');
  const { updateSettings, updateBackground, setBackground, rename } = useScene.getState();
  const wallTotal = useMemo(() => walls.reduce((a, w) => a + wallLength(w), 0), [walls]);
  return (
    <>
      <div className="panel-head"><h2>项目</h2></div>
      <div className="section">
        <label className="field"><span>名称</span><input value={name} onChange={(e) => rename(e.target.value)} /></label>
        <div className="kv"><span>墙体</span><b>{walls.length} 段 · {wallTotal.toFixed(1)} m</b></div>
        <div className="kv"><span>门窗</span><b>{openingCount}</b></div>
        <div className="kv"><span>家具</span><b>{furnitureCount}</b></div>
      </div>
      <div className="section">
        <h3>建筑</h3>
        <div className="grid2">
          <NumField label="默认层高" value={s.wallHeight} min={100} onCommit={(v) => updateSettings({ wallHeight: v })} />
          <NumField label="默认墙厚" value={s.defaultWallThickness} min={2} onCommit={(v) => updateSettings({ defaultWallThickness: v })} />
          <NumField label="网格" value={s.gridSize} min={1} onCommit={(v) => updateSettings({ gridSize: v })} />
        </div>
        <label className="check"><input type="checkbox" checked={s.snapToGrid} onChange={(e) => updateSettings({ snapToGrid: e.target.checked })} /> 吸附网格</label>
        <label className="check"><input type="checkbox" checked={s.snapToWalls} onChange={(e) => updateSettings({ snapToWalls: e.target.checked })} /> 家具吸附墙壁</label>
        <label className="check"><input type="checkbox" checked={s.keepInsideWalls !== false} onChange={(e) => updateSettings({ keepInsideWalls: e.target.checked })} /> 家具不穿墙、不出室外</label>
        <label className="check"><input type="checkbox" checked={!!s.ignoreCollisions} onChange={(e) => updateSettings({ ignoreCollisions: e.target.checked })} /> 忽略碰撞（不显示红框）</label>
        <label className={`check${s.ignoreCollisions ? ' muted' : ''}`}><input type="checkbox" checked={s.preventCollisions && !s.ignoreCollisions} disabled={!!s.ignoreCollisions} onChange={(e) => updateSettings({ preventCollisions: e.target.checked })} /> 阻止碰撞（否则仅高亮）</label>
      </div>
      {bg && (
        <div className="section">
          <h3>户型图</h3>
          <div className="kv"><span>比例</span><b>{(1 / bg.metersPerPixel).toFixed(1)} px/m</b></div>
          <AllWallsTransparency />
          <label className="check"><input type="checkbox" checked={bg.visible} onChange={(e) => updateBackground({ visible: e.target.checked })} /> 显示</label>
          <div className="row">
            <button onClick={() => useScene.getState().setTool('calibrate')}>校准比例</button>
            <button onClick={detectWallsFromPlan} title="根据户型图自动生成墙体和门窗">识别墙体</button>
            <button className="danger" onClick={() => setBackground(null)}>移除</button>
          </div>
        </div>
      )}
      <div className="section muted small">
        提示：选择「墙」工具绘制墙体；将左侧家具拖到 2D 平面图中放置。
      </div>
      {showPerspectiveOpacity && <HiddenWallsTransparency />}
    </>
  );
}

function WalkEntryToggle({ doorId }: { doorId: string }) {
  const entry = useScene((s) => s.scene.settings.walkEntry);
  const firstDoorId = useScene((s) => s.scene.openings.find((o) => o.type === 'door')?.id);
  const explicit = entry === doorId;
  const implicit = !entry && firstDoorId === doorId;
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={explicit}
        onChange={(e) => useScene.getState().updateSettings({ walkEntry: e.target.checked ? doorId : undefined })}
      />
      设为漫游入口{implicit && <span className="muted small">（当前默认）</span>}
    </label>
  );
}
