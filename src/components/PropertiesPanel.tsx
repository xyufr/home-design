import { applianceDef, cabinetDoors, isFurnitureGroup, itemName, itemType, MAX_DOORS, MAX_SHELVES, shelfCount } from '../lib/appliances';
import { isBedFrame, showsMattress } from '../lib/bedMattress';
import { isFurnitureLocked } from '../lib/rooms';
import { memo, useEffect, useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { detectWallsFromPlan, removeWallClutter } from '../lib/autoDetect';
import { usePrefs } from '../store/prefsStore';
import { useRuntime } from '../store/runtimeStore';
import { wallLength, wallDir, add, mul, wallJoint, wallEndAtJointAngle } from '../lib/geometry';
import type { FurnitureItem, Opening, Wall } from '../types/scene';
import { DEFAULT_STYLE, OPENING_STYLES, openingStyle, restyle, styleDef } from '../lib/openingStyles';
import { OpeningThumb } from './OpeningPalette';
import { PlacedItems } from './PlacedItems';
import { CollapseButton } from './PanelToggle';
import { PaintPicker } from './PaintPicker';
import { RotateCcwIcon, RotateCwIcon } from './ActionIcons';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';
import { useT } from '../i18n';

/** fill of a placeholder box, as the 2D and 3D views draw it without a colour */
const PLACEHOLDER_COLOUR = '#c9b79c';
/** quick picks for a piece: woods, paints, then fabric shades */
const FURNITURE_COLOURS = [
  '#d4b27e', '#c49a6c', '#a5784c', '#7a5236', '#4a3426', '#e3d0b0',
  '#f2f1ec', '#e8e1d3', '#c9c7c2', '#8a8a86', '#4b4d50', '#2a2b2e',
  '#cfc4b2', '#7f938f', '#3f5a4a', '#8fa6b8', '#6f7a83', '#c9a24a',
];

/** Number input that edits in display units and commits on blur / Enter. */
function NumField({ label, value, unit = 'cm', factor = 100, min, step = 1, onCommit }: { label: string; value: number; unit?: string; factor?: number; min?: number; step?: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = Number((value * factor).toFixed(2)).toString();
  const text = draft ?? shown;
  const commit = () => {
    const raw = draft ?? shown;
    setDraft(null);
    const n = parseFloat(raw.replace(',', '.'));
    if (Number.isFinite(n) && (min == null || n >= min)) {
      if (n !== value * factor) onCommit(n / factor);
    }
  };
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-unit">
        <input
          value={text}
          inputMode="decimal"
          step={step}
          onFocus={() => setDraft(shown)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <em>{unit}</em>
      </div>
    </label>
  );
}

export const PropertiesPanel = memo(function PropertiesPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse: () => void }) {
  const [tab, setTab] = useState<'props' | 'placed'>('props');
  // Avoid subscribing to scene state or rendering children while collapsed
  if (collapsed) return null;
  return <PropertiesPanelBody tab={tab} setTab={setTab} onCollapse={onCollapse} />;
});

function PropertiesPanelBody({ tab, setTab, onCollapse }: { tab: 'props' | 'placed'; setTab: (t: 'props' | 'placed') => void; onCollapse: () => void }) {
  const selectionKind = useScene((s) => {
    const sel = s.selection;
    if (!sel) return null;
    if (sel.kind === 'furniture') return s.scene.furniture.some((f) => f.id === sel.id) ? 'furniture' : null;
    if (sel.kind === 'wall') return s.scene.walls.some((w) => w.id === sel.id) ? 'wall' : null;
    return s.scene.openings.some((o) => o.id === sel.id) ? 'opening' : null;
  });
  const count = useScene((s) => s.scene.furniture.length + s.scene.openings.length);

  const t = useT();
  const propsLabel =
    selectionKind === 'furniture' ? t('props.tab.furniture') : selectionKind === 'wall' ? t('props.tab.wall') : selectionKind === 'opening' ? t('props.tab.opening') : t('props.tab.project');

  return (
    <aside className="panel props">
      <div className="library-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'props'} className={tab === 'props' ? 'active' : ''} onClick={() => setTab('props')}>{propsLabel}</button>
        <button role="tab" aria-selected={tab === 'placed'} className={tab === 'placed' ? 'active' : ''} onClick={() => setTab('placed')}>
          {t('props.tab.placed')} <span className="tab-count">{count}</span>
        </button>
        {tab === 'placed' && <FoldAllButton />}
        <CollapseButton side="right" onClick={onCollapse} />
      </div>
      {tab === 'placed' ? <PlacedItems onEdit={() => setTab('props')} /> : <PropsTabContent />}
    </aside>
  );
}

function PropsTabContent() {
  const selection = useScene((s) => s.selection);
  const item = useScene((s) =>
    s.selection?.kind === 'furniture' ? s.scene.furniture.find((f) => f.id === s.selection!.id)
    : s.selection?.kind === 'wall' ? s.scene.walls.find((w) => w.id === s.selection!.id)
    : s.selection?.kind === 'opening' ? s.scene.openings.find((o) => o.id === s.selection!.id)
    : undefined,
  );
  if (selection?.kind === 'furniture' && item) return <FurnitureProps f={item as FurnitureItem} />;
  if (selection?.kind === 'wall' && item) return <WallProps w={item as Wall} />;
  if (selection?.kind === 'opening' && item) return <OpeningProps o={item as Opening} />;
  return <SceneProps />;
}

/** the name shown for a piece in the lists and views; empty = the product name. One undo step per edit. */
function DisplayNameField({ f }: { f: FurnitureItem }) {
  const t = useT();
  const product = itemName({ ...f, label: undefined });
  const [draft, setDraft] = useState(f.label ?? '');
  // another piece selected, or the name changed by undo / elsewhere
  useEffect(() => setDraft(f.label ?? ''), [f.id, f.label]);
  const commit = () => {
    const next = draft.trim();
    if (next === (f.label ?? '').trim()) return;
    useScene.getState().updateFurniture(f.id, { label: next && next !== product ? next : undefined });
  };
  return (
    <label className="field">
      <span>{t('props.displayName')}</span>
      <input
        type="text"
        value={draft}
        placeholder={product}
        maxLength={60}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setDraft(f.label ?? '');
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
          e.stopPropagation();
        }}
      />
    </label>
  );
}

/** folds every room of the 已添加 list open or shut */
function FoldAllButton() {
  const t = useT();
  // anything open (by default or by hand) → the button folds everything shut
  const anyOpen = useRuntime((s) => !s.groupsFolded || Object.values(s.collapsedGroups).some((v) => !v));
  const label = anyOpen ? t('placed.collapseAll') : t('placed.expandAll');
  return (
    <button type="button" className="panel-toggle fold-all" title={label} aria-label={label} onClick={() => useRuntime.getState().setAllGroupsFolded(anyOpen)}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {anyOpen ? (
          <>
            <path d="M4.5 2.5 8 6l3.5-3.5" />
            <path d="M4.5 13.5 8 10l3.5 3.5" />
          </>
        ) : (
          <>
            <path d="M4.5 6 8 2.5 11.5 6" />
            <path d="M4.5 10 8 13.5 11.5 10" />
          </>
        )}
      </svg>
    </button>
  );
}

/** Transparency of auto-hidden front walls in 3D perspective mode (0% solid … 100% invisible). */
function HiddenWallsTransparency() {
  const frontWalls = usePrefs((s) => s.frontWalls);
  const opacity = usePrefs((s) => s.frontWallOpacity);
  const shown = frontWalls === 'solid' ? 0 : Math.round((1 - opacity) * 100);
  const tr = useT();
  return (
    <div className="section">
      <h3>{tr('props.hiddenWalls')}</h3>
      <label className="field" title={tr('props.hiddenWallsTitle')}>
        <span>{tr('props.transparency', { n: shown })}</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={shown}
          aria-label={tr('props.hiddenWallsAria')}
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
  const t = useT();
  return (
    <label className="field" title={t('props.allWallsTitle')}>
      <span>{t('props.wallTransparency', { n: shown })}</span>
      <input
        type="range"
        min={0}
        max={95}
        step={5}
        value={shown}
        aria-label={t('props.wallTransparencyAria')}
        onChange={(e) => usePrefs.getState().setAllWallsOpacity(1 - Number(e.target.value) / 100)}
      />
    </label>
  );
}

function FurnitureProps({ f }: { f: FurnitureItem }) {
  const { updateFurniture, rotateFurniture, duplicateSelection, deleteSelection, checkpoint } = useScene.getState();
  const collisions = useScene((s) => s.collisions[f.id]);
  const walls = useScene((s) => s.scene.walls);
  const rooms = useScene((s) => s.scene.rooms);
  const locked = useMemo(() => isFurnitureLocked({ walls, rooms }, f), [walls, rooms, f]);
  const mesh = useRuntime((s) => s.meshSizes[f.id]);
  const modelError = useRuntime((s) => s.modelErrors[f.id]);
  const deg = Math.round((f.rotation * 180) / Math.PI);
  const t = useT();
  const doors = f.source === 'appliance' ? cabinetDoors(applianceDef(f.catalogId), f.doors) : null;
  const shelves = f.source === 'appliance' ? shelfCount(applianceDef(f.catalogId), f.shelves) : null;
  const cornerSofa = f.source === 'appliance' && applianceDef(f.catalogId)?.kind === 'cornerSofa';
  const fridge = f.source === 'appliance' && applianceDef(f.catalogId)?.kind === 'fridge';
  // a custom model keeps its own materials; built-in pieces and boxes take one colour
  const defaultColour = f.source === 'appliance' ? applianceDef(f.catalogId)?.color ?? null : f.source === 'placeholder' ? PLACEHOLDER_COLOUR : null;
  return (
    <>
      <div className="panel-head">
        <h2>{itemName(f)}</h2>
        <span className="tag">{f.source === 'appliance' ? (isFurnitureGroup(applianceDef(f.catalogId)) ? t('props.tag.furniture') : t('props.tag.appliance')) : t('props.tag.custom')}</span>
      </div>
      <div className="section">
        <DisplayNameField f={f} />
        <div className="muted">{itemType(f)}{f.variant ? ` · ${f.variant}` : ''}</div>
        {f.source === 'appliance' && <div className="muted small">{t('props.applianceNote')}</div>}
      </div>

      {defaultColour && (
        <div className="section">
          <h3>{t('props.colour')}</h3>
          <div className="paint-grid furniture-colours">
            {FURNITURE_COLOURS.map((hex) => (
              <button key={hex} className={hex === (f.color ?? defaultColour).toLowerCase() ? 'active' : ''} style={{ background: hex }} title={hex} aria-label={hex} onClick={() => updateFurniture(f.id, { color: hex })} />
            ))}
          </div>
          <label className="custom-color">
            <input type="color" value={f.color ?? defaultColour} onPointerDown={checkpoint} onKeyDown={checkpoint} onChange={(e) => updateFurniture(f.id, { color: e.target.value }, { history: false })} />
            <span>{t('paint.customColor')}</span>
            {(f.color ?? defaultColour).toLowerCase() !== defaultColour.toLowerCase() && (
              <button className="link" onClick={(e) => { e.preventDefault(); updateFurniture(f.id, { color: f.source === 'appliance' ? defaultColour : undefined }); }}>{t('props.colourReset')}</button>
            )}
          </label>
        </div>
      )}

      {(isBedFrame(f) || f.mattress != null) && (
        <div className="section">
          <label className="check">
            <input type="checkbox" checked={showsMattress(f)} onChange={(e) => updateFurniture(f.id, { mattress: e.target.checked })} /> {t('props.mattress')}
          </label>
          {showsMattress(f) && <div className="muted small">{f.modelUrl ? t('props.mattressShown') : t('props.mattressNeedsModel')}</div>}
        </div>
      )}
      {doors != null && (
        <div className="section">
          <h3>{t('props.doors')}</h3>
          <div className="seg" role="group" aria-label={t('props.doors')}>
            {Array.from({ length: MAX_DOORS }, (_, i) => i + 1).map((n) => (
              <button key={n} className={doors === n ? 'active' : ''} aria-pressed={doors === n} onClick={() => updateFurniture(f.id, { doors: n })}>
                {t('props.doorsN', { n })}
              </button>
            ))}
          </div>
          <div className="muted small">{t('props.doorsNote')}</div>
        </div>
      )}

      {cornerSofa && (
        <div className="section">
          <h3>{t('props.chaise')}</h3>
          <div className="seg" role="group" aria-label={t('props.chaise')}>
            {(['left', 'right'] as const).map((side) => (
              <button key={side} className={(f.chaise ?? 'right') === side ? 'active' : ''} aria-pressed={(f.chaise ?? 'right') === side} onClick={() => updateFurniture(f.id, { chaise: side })}>
                {t(`props.chaise.${side}`)}
              </button>
            ))}
          </div>
          <div className="muted small">{t('props.chaiseNote')}</div>
        </div>
      )}

      {fridge && (
        <div className="section">
          <h3>{t('props.hinge')}</h3>
          <div className="seg" role="group" aria-label={t('props.hinge')}>
            {(['left', 'right'] as const).map((side) => (
              <button key={side} className={(f.hinge ?? 'right') === side ? 'active' : ''} aria-pressed={(f.hinge ?? 'right') === side} onClick={() => updateFurniture(f.id, { hinge: side })}>
                {t(`props.hinge.${side}`)}
              </button>
            ))}
          </div>
          <div className="muted small">{t('props.hingeNote')}</div>
        </div>
      )}

      {shelves != null && (
        <div className="section">
          <h3>{t('props.shelves')}</h3>
          <div className="seg" role="group" aria-label={t('props.shelves')}>
            {Array.from({ length: MAX_SHELVES - 1 }, (_, i) => i + 2).map((n) => (
              <button key={n} className={shelves === n ? 'active' : ''} aria-pressed={shelves === n} onClick={() => updateFurniture(f.id, { shelves: n })}>
                {n}
              </button>
            ))}
          </div>
          <div className="muted small">{t('props.shelvesNote')}</div>
        </div>
      )}

      <div className="section">
        <h3>{t('props.size')}</h3>
        <div className="dims-big">{Math.round(f.dims.width * 100)} × {Math.round(f.dims.depth * 100)} × {Math.round(f.dims.height * 100)} <small>{t('props.sizeUnit')}</small></div>
        <div className="grid3">
          <NumField label={t('props.width')} value={f.dims.width} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, width: v }, scaleModel: true, fittedToModel: true })} />
          <NumField label={t('props.depth')} value={f.dims.depth} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, depth: v }, scaleModel: true, fittedToModel: true })} />
          <NumField label={t('props.height')} value={f.dims.height} min={1} onCommit={(v) => updateFurniture(f.id, { dims: { ...f.dims, height: v }, scaleModel: true, fittedToModel: true })} />
        </div>
        {mesh && (
          <div className="muted small">
            {t('props.modelBox', { w: Math.round(mesh.width * 100), d: Math.round(mesh.depth * 100), h: Math.round(mesh.height * 100) })}{' '}
            <button className="link" onClick={() => updateFurniture(f.id, { dims: { ...mesh }, scaleModel: false, fittedToModel: true })}>{t('props.use')}</button>
          </div>
        )}
        {modelError && <div className="error-box small">{t('props.modelFailed', { msg: modelError })}</div>}
      </div>

      <div className="section">
        <h3>{t('props.position')}</h3>
        {locked && <div className="muted small">{t('props.lockedNote')}</div>}
        <fieldset className="plain" disabled={locked}>
        <div className="grid3">
          <NumField label="X" value={f.position.x} unit="m" factor={1} onCommit={(v) => updateFurniture(f.id, { position: { ...f.position, x: v } })} />
          <NumField label="Y" value={f.position.y} unit="m" factor={1} onCommit={(v) => updateFurniture(f.id, { position: { ...f.position, y: v } })} />
          <NumField label={t('props.elevation')} value={f.elevation} min={0} onCommit={(v) => updateFurniture(f.id, { elevation: v })} />
        </div>
        <div className="row">
          <NumField label={t('props.rotation')} value={deg} unit="°" factor={1} onCommit={(v) => updateFurniture(f.id, { rotation: (v * Math.PI) / 180 })} />
          <button className="rotate-btn" onClick={() => rotateFurniture(f.id, -Math.PI / 2)} title={t('props.ccw')} aria-label={t('props.ccw')}><RotateCcwIcon /></button>
          <button className="rotate-btn" onClick={() => rotateFurniture(f.id, Math.PI / 2)} title={t('props.cwKey')} aria-label={t('props.cw')}><RotateCwIcon /></button>
        </div>
        </fieldset>
        {collisions && <div className="warn">{t('props.collides', { n: collisions.length })}</div>}
      </div>

      <div className="section row">
        <button onClick={duplicateSelection}>{t('props.duplicate')} <kbd>Ctrl D</kbd></button>
        <button className="danger" onClick={deleteSelection}>{t('props.delete')} <kbd>Del</kbd></button>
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
  const tr = useT();
  const walls = useScene((s) => s.scene.walls);
  const joint = useMemo(() => wallJoint(w, walls), [w, walls]);
  return (
    <>
      <div className="panel-head"><h2>{tr('props.wall')}</h2></div>
      <div className="section">
        <NumField label={tr('props.length')} value={L} min={5} onCommit={(v) => {
          checkpoint();
          moveWallEndpoint(w.id, 'b', add(w.a, mul(wallDir(w), v)));
        }} />
        {joint && (
          <>
            <NumField
              label={tr('props.jointAngle')}
              value={Math.round(Math.abs(joint.angle) * (180 / Math.PI) * 10) / 10}
              unit="°"
              factor={1}
              min={1}
              onCommit={(v) => {
                checkpoint();
                moveWallEndpoint(w.id, joint.end === 'a' ? 'b' : 'a', wallEndAtJointAngle(w, joint, Math.min(180, v)));
              }}
            />
            <div className="muted small">{tr('props.jointHint')}</div>
          </>
        )}
        <div className="grid2">
          <NumField label={tr('props.thickness')} value={w.thickness} min={2} onCommit={(v) => updateWall(w.id, { thickness: v })} />
          <NumField label={tr('props.height')} value={w.height ?? defaultH} min={50} onCommit={(v) => updateWall(w.id, { height: v })} />
        </div>
        <label className="field">
          <span>{tr('props.transparency', { n: Math.round((1 - (w.opacity ?? 1)) * 100) })}</span>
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
            aria-label={tr('props.wallTransparencyAria')}
          />
        </label>
        <div className="field">
          <span>{tr('props.colour')}{w.color ? '' : tr('props.colourFollows')}</span>
          <PaintPicker
            key={w.id}
            value={w.color ?? sceneWallColor}
            onPick={(hex) => updateWall(w.id, { color: hex })}
            onCustomStart={checkpoint}
            onCustom={(hex) => updateWall(w.id, { color: hex }, { history: false })}
            reset={w.color ? { label: tr('props.followAll'), onReset: () => updateWall(w.id, { color: undefined }) } : undefined}
          />
        </div>
        <div className="muted small">{tr('props.wallEnds', { ax: w.a.x.toFixed(2), ay: w.a.y.toFixed(2), bx: w.b.x.toFixed(2), by: w.b.y.toFixed(2) })}</div>
        <div className="muted small">{tr('props.wallOpenings', { n: openingCount })}</div>
      </div>
      <div className="section"><button className="danger" onClick={deleteSelection}>{tr('props.deleteWall')} <kbd>Del</kbd></button></div>
    </>
  );
}

function OpeningProps({ o }: { o: Opening }) {
  const { updateOpening, deleteSelection } = useScene.getState();
  const t = useT();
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
          <NumField label={t('props.width')} value={o.width} min={20} onCommit={(v) => updateOpening(o.id, { width: v })} />
          <NumField label={t('props.height')} value={o.height} min={20} onCommit={(v) => updateOpening(o.id, { height: v })} />
          <NumField label={t('props.sill')} value={o.sill} min={0} onCommit={(v) => updateOpening(o.id, { sill: v })} />
          <NumField label={t('props.offset')} value={o.offset} unit="m" factor={1} onCommit={(v) => updateOpening(o.id, { offset: v })} />
        </div>
        <div className="row">
          <button onClick={() => updateOpening(o.id, restyle(o, DEFAULT_STYLE[o.type === 'door' ? 'window' : 'door']))}>
            {o.type === 'door' ? t('props.toWindow') : t('props.toDoor')}
          </button>
          {o.type === 'door' && <button onClick={() => updateOpening(o.id, { swing: (o.swing ?? 1) === 1 ? -1 : 1 })}>{t('props.flipSwing')}</button>}
        </div>
        {o.type === 'door' && (
          <label className="check">
            <input type="checkbox" checked={!!o.closed} onChange={(e) => updateOpening(o.id, { closed: e.target.checked || undefined })} />
            {t('props.closeDoor')}
          </label>
        )}
        {o.type === 'door' && <WalkEntryToggle doorId={o.id} />}
      </div>
      <div className="section"><button className="danger" onClick={deleteSelection}>{t('props.delete')} <kbd>Del</kbd></button></div>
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
  const t = useT();
  return (
    <>
      <div className="panel-head"><h2>{t('props.project')}</h2></div>
      <div className="section">
        <label className="field"><span>{t('props.name')}</span><input value={name} onChange={(e) => rename(e.target.value)} /></label>
        <div className="kv"><span>{t('props.walls')}</span><b>{t('props.wallsValue', { n: walls.length, m: wallTotal.toFixed(1) })}</b></div>
        <div className="kv"><span>{t('props.openings')}</span><b>{openingCount}</b></div>
        <div className="kv"><span>{t('props.furniture')}</span><b>{furnitureCount}</b></div>
      </div>
      <div className="section">
        <h3>{t('props.building')}</h3>
        <div className="grid2">
          <NumField label={t('props.wallHeight')} value={s.wallHeight} min={100} onCommit={(v) => updateSettings({ wallHeight: v })} />
          <NumField label={t('props.wallThickness')} value={s.defaultWallThickness} min={2} onCommit={(v) => updateSettings({ defaultWallThickness: v })} />
          <NumField label={t('props.grid')} value={s.gridSize} min={1} onCommit={(v) => updateSettings({ gridSize: v })} />
        </div>
        <label className="check"><input type="checkbox" checked={s.snapToGrid} onChange={(e) => updateSettings({ snapToGrid: e.target.checked })} /> {t('props.snapGrid')}</label>
        <label className="check"><input type="checkbox" checked={s.snapToWalls} onChange={(e) => updateSettings({ snapToWalls: e.target.checked })} /> {t('props.snapWalls')}</label>
        <label className="check"><input type="checkbox" checked={s.keepInsideWalls !== false} onChange={(e) => updateSettings({ keepInsideWalls: e.target.checked })} /> {t('props.keepInside')}</label>
        <label className="check"><input type="checkbox" checked={!!s.ignoreCollisions} onChange={(e) => updateSettings({ ignoreCollisions: e.target.checked })} /> {t('props.ignoreCollisions')}</label>
        <label className={`check${s.ignoreCollisions ? ' muted' : ''}`}><input type="checkbox" checked={s.preventCollisions && !s.ignoreCollisions} disabled={!!s.ignoreCollisions} onChange={(e) => updateSettings({ preventCollisions: e.target.checked })} /> {t('props.preventCollisions')}</label>
      </div>
      {bg && (
        <div className="section">
          <h3>{t('props.plan')}</h3>
          <div className="kv"><span>{t('props.scale')}</span><b>{(1 / bg.metersPerPixel).toFixed(1)} px/m</b></div>
          <AllWallsTransparency />
          <label className="check"><input type="checkbox" checked={bg.visible} onChange={(e) => updateBackground({ visible: e.target.checked })} /> {t('props.show')}</label>
          <div className="row">
            <button onClick={() => useScene.getState().setTool('calibrate')}>{t('props.calibrate')}</button>
            <button onClick={detectWallsFromPlan} title={t('props.detectWallsTitle')}>{t('props.detectWalls')}</button>
            <button onClick={removeWallClutter} disabled={!walls.length} title={t('props.cleanWallsTitle')}>{t('props.cleanWalls')}</button>
            <button className="danger" onClick={() => setBackground(null)}>{t('props.remove')}</button>
          </div>
        </div>
      )}
      <div className="section muted small">
        {t('props.tip')}
      </div>
      {showPerspectiveOpacity && <HiddenWallsTransparency />}
    </>
  );
}

function WalkEntryToggle({ doorId }: { doorId: string }) {
  const entry = useScene((s) => s.scene.settings.walkEntry);
  const firstDoorId = useScene((s) => s.scene.openings.find((o) => o.type === 'door')?.id);
  const explicit = entry === doorId;
  const implicit = entry === 'auto' && firstDoorId === doorId;
  const t = useT();
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={explicit}
        onChange={(e) => useScene.getState().updateSettings({ walkEntry: e.target.checked ? doorId : undefined })}
      />
      {t('props.walkEntry')}{implicit && <span className="muted small">{t('props.walkEntryDefault')}</span>}
    </label>
  );
}
