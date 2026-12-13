import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createEmptyScene, useScene, type Layout, type Tool, type ViewMode } from '../store/sceneStore';
import { usePrefs } from '../store/prefsStore';
import { duplicateProject, exportSceneJson, parseSceneJson, saveProject } from '../lib/projectIO';
import { DuplicateIcon } from './ActionIcons';
import { canExportGlb, exportSceneGlb } from '../lib/exportGlb';
import { useRuntime } from '../store/runtimeStore';
import { projectsDb } from '../lib/db';
import { recognizers } from '../services/recognition';
import { isDemoScene } from '../lib/demoScene';
import { formatDateTime, HTML_LANG, LANGS, useLang, useT } from '../i18n';
import { ToolbarIcon, type ToolbarIconName } from './ToolbarIcons';
import { NewProjectDialog } from './NewProjectDialog';
import { ConfirmDialog } from './ConfirmDialog';
import { rememberDeletedProject } from './DemoNotice';
import { CalibrateCallout } from './CalibrateCallout';

// `hidden` tools have no toolbar button but keep their keyboard shortcut
const tools: { id: Tool; key: string; icon?: ToolbarIconName; hidden?: boolean }[] = [
  { id: 'select', key: 'V', icon: 'select' },
  { id: 'pan', key: 'H', icon: 'pan' },
  { id: 'wall', key: 'W', hidden: true },
  { id: 'door', key: 'D', hidden: true },
  { id: 'window', key: 'N', hidden: true },
  { id: 'calibrate', key: 'C', icon: 'calibrate' },
];
const views: ViewMode[] = ['top', 'iso', 'perspective', 'walk', 'tour'];
const layouts: Layout[] = ['2d', 'split', '3d'];
const VIEW_ICON: Record<ViewMode, ToolbarIconName> = { top: 'viewTop', iso: 'viewIso', perspective: 'viewPerspective', walk: 'viewWalk', tour: 'viewTour' };
const LAYOUT_ICON: Record<Layout, ToolbarIconName> = { '2d': 'layout2d', split: 'layoutSplit', '3d': 'layout3d' };

/** a label without its menu caret / unsaved dot, for tooltips */
const plain = (label: string) => label.replace(/\s*[▾•]\s*$/, '');
/** small ▾ on buttons that open a menu */
const Caret = () => <span className="tb-caret" aria-hidden="true"><ToolbarIcon name="down" size={12} /></span>;

export const TOOL_KEYS = Object.fromEntries(tools.map((t) => [t.key.toLowerCase(), t.id])) as Record<string, Tool>;

export const Toolbar = memo(function Toolbar({ onSaved }: { onSaved: (msg: string) => void }) {
  const tool = useScene((s) => s.tool);
  const viewMode = useScene((s) => s.viewMode);
  const layout = useScene((s) => s.layout);
  const dirty = useScene((s) => s.dirty);
  const canUndo = useScene((s) => s.past.length > 0);
  const canRedo = useScene((s) => s.future.length > 0);
  const { setTool, setViewMode, setLayout, undo, redo } = useScene.getState();
  const t = useT();
  const [menu, setMenu] = useState<null | 'project' | 'settings'>(null);
  const [newOpen, setNewOpen] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const planRef = useRef<HTMLInputElement>(null);
  const calibRef = useRef<HTMLButtonElement>(null);
  const [calibHint, setCalibHint] = useState(0);
  const endCalibHint = useCallback(() => setCalibHint(0), []);

  // other parts of the app (the first-visit notice) can open 新建项目
  useEffect(() => {
    const open = () => setNewOpen(true);
    window.addEventListener('irp:new-project', open);
    return () => window.removeEventListener('irp:new-project', open);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !(e.target as HTMLElement).closest('.menu-wrap') && setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  const save = async () => {
    const st = useScene.getState();
    await saveProject(st.scene);
    st.markSaved();
    onSaved(t('toast.savedIdb'));
  };

  const onPlanFile = (file: File) => {
    if (!/^image\/(png|jpe?g)$/.test(file.type)) return onSaved(t('toast.planPngJpg'));
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result as string;
      const img = new Image();
      img.onload = () => {
        // Uploading over the starter room begins a clean project, so the demo
        // walls and furniture don't cover the plan. The demo stays saved.
        const st = useScene.getState();
        if (isDemoScene(st.scene)) {
          st.loadScene(createEmptyScene(file.name.replace(/\.(png|jpe?g)$/i, '') || t('project.newName')));
        }
        // assume 1 px = 1 cm until calibrated
        useScene.getState().setBackground({ src, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight, x: 0, y: 0, metersPerPixel: 0.01, opacity: 0.6, visible: true, locked: true });
        useScene.getState().setTool('calibrate');
        window.dispatchEvent(new Event('irp:fit'));
        setCalibHint((n) => n + 1); // point at the Calibrate button (a new key restarts it on a second upload)
        onSaved(t('toast.planLoaded'));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  };

  return (
    <header className="toolbar">
      <div className="brand">
        <img src="/favicon.svg" width="26" height="26" alt="" />
        <span>DIY Room Planner</span>
      </div>

      <div className="menu-wrap">
        <button onClick={() => setMenu(menu === 'project' ? null : 'project')} title={plain(t('toolbar.project'))} aria-label={plain(t('toolbar.project'))}><ToolbarIcon name="project" /><Caret /></button>
        {menu === 'project' && (
          <ProjectMenu
            onClose={() => setMenu(null)}
            onNew={() => setNewOpen(true)}
            onSave={save}
            onImport={() => importRef.current?.click()}
            onExport={() => exportSceneJson(useScene.getState().scene)}
            onExportGlb={() => {
              if (!canExportGlb()) return onSaved(t('toast.glbNeeds3d'));
              onSaved(t('toast.glbExporting'));
              exportSceneGlb(useScene.getState().scene.name).then(
                () => onSaved(t('toast.glbExported')),
                (err) => onSaved(t('toast.glbFailed', { msg: (err as Error).message })),
              );
            }}
          />
        )}
        {newOpen && <NewProjectDialog onClose={() => setNewOpen(false)} />}
      </div>
      <button onClick={() => planRef.current?.click()} title={t('toolbar.uploadPlan')} aria-label={t('toolbar.uploadPlan')}><ToolbarIcon name="upload" /></button>
      <input ref={planRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { if (e.target.files?.[0]) onPlanFile(e.target.files[0]); e.target.value = ''; }} />
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          useScene.getState().loadScene(parseSceneJson(await f.text()));
          window.dispatchEvent(new Event('irp:fit'));
          onSaved(t('toast.jsonImported'));
        } catch (err) {
          onSaved(t('toast.importFailed', { msg: (err as Error).message }));
        }
      }} />

      <div className="sep" />
      <div className="seg tools">
        {tools.filter((b) => !b.hidden).map((b) => (
          <button key={b.id} ref={b.id === 'calibrate' ? calibRef : undefined} aria-pressed={tool === b.id} className={tool === b.id ? 'active' : ''} onClick={() => setTool(b.id)} title={`${t(`tool.${b.id}`)} (${b.key})`} aria-label={t(`tool.${b.id}`)}>
            {b.icon && <ToolbarIcon name={b.icon} />}
          </button>
        ))}
      </div>
      {calibHint > 0 && <CalibrateCallout key={calibHint} anchor={calibRef} onDone={endCalibHint} />}
      <div className="seg">
        <button disabled={!canUndo} onClick={undo} title={t('toolbar.undo')} aria-label={t('toolbar.undo')}><ToolbarIcon name="undo" /></button>
        <button disabled={!canRedo} onClick={redo} title={t('toolbar.redo')} aria-label={t('toolbar.redo')}><ToolbarIcon name="redo" /></button>
      </div>
      <button onClick={save} className={dirty ? 'accent' : ''} title={`${plain(dirty ? t('toolbar.save') : t('toolbar.saved'))} (Ctrl+S)`} aria-label={plain(dirty ? t('toolbar.save') : t('toolbar.saved'))}><ToolbarIcon name={dirty ? 'save' : 'saved'} /></button>

      <div className="spacer" />
      <div className="seg layouts">
        {layouts.map((l) => (
          <button key={l} aria-pressed={layout === l} className={layout === l ? 'active' : ''} onClick={() => setLayout(l)} title={t(`layout.${l}`)} aria-label={t(`layout.${l}`)}><ToolbarIcon name={LAYOUT_ICON[l]} /></button>
        ))}
      </div>
      <div className="seg views">
        {views.map((v) => (
          <button key={v} aria-pressed={viewMode === v} className={viewMode === v ? 'active' : ''} disabled={layout === '2d'} onClick={() => setViewMode(v)} title={t(`view.${v}`)} aria-label={t(`view.${v}`)}><ToolbarIcon name={VIEW_ICON[v]} /></button>
        ))}
      </div>
      <button
        className="render-btn"
        onClick={() => (canExportGlb() ? useRuntime.getState().setStudioOpen(true) : onSaved(t('toast.renderNeeds3d')))}
        title={t('toolbar.renderTitle')}
        aria-label={t('toolbar.render')}
      >
        <ToolbarIcon name="render" />
      </button>
      <button
        className="render-btn"
        onClick={() => (canExportGlb() ? useRuntime.getState().setStudioOpen(true, true) : onSaved(t('toast.renderNeeds3d')))}
        title={t('toolbar.photoRefTitle')}
        aria-label={t('toolbar.photoRef')}
      >
        <ToolbarIcon name="photoRef" />
      </button>
      <div className="menu-wrap">
        <button onClick={() => setMenu(menu === 'settings' ? null : 'settings')} title={plain(t('toolbar.settings'))} aria-label={plain(t('toolbar.settings'))}><ToolbarIcon name="settings" /><Caret /></button>
        {menu === 'settings' && <SettingsMenu />}
      </div>
    </header>
  );
});

function ProjectMenu({ onClose, onNew, onSave, onImport, onExport, onExportGlb }: { onClose: () => void; onNew: () => void; onSave: () => void; onImport: () => void; onExport: () => void; onExportGlb: () => void }) {
  const [list, setList] = useState<{ id: string; name: string; updatedAt: number }[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const currentId = useScene((s) => s.scene.id);
  const t = useT();
  useEffect(() => {
    projectsDb.list().then(setList);
  }, []);
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };
  /** renames a saved project (and the open one, if it is the same project) without changing its save time */
  const renameProject = async (id: string, raw: string) => {
    setEditing(null);
    const name = raw.trim();
    const old = list?.find((p) => p.id === id);
    if (!name || !old || name === old.name) return;
    if (id === useScene.getState().scene.id) useScene.getState().rename(name);
    const saved = await projectsDb.get(id);
    if (saved) await projectsDb.put({ ...saved, name });
    setList(await projectsDb.list());
  };
  return (
    <div className="menu">
      <button onClick={act(() => {
        if (useScene.getState().dirty && !confirm(t('menu.confirmNew'))) return;
        onNew();
      })}><ToolbarIcon name="plus" size={16} />{t('menu.new')}</button>
      <button onClick={act(onSave)}><ToolbarIcon name="save" size={16} />{t('menu.save')} <kbd>Ctrl S</kbd></button>
      <button onClick={act(onImport)}><ToolbarIcon name="moveDown" size={16} />{t('menu.importJson')}</button>
      <button onClick={act(onExport)}><ToolbarIcon name="moveUp" size={16} />{t('menu.exportJson')}</button>
      <button onClick={act(onExportGlb)} title={t('menu.exportGlbTitle')}><ToolbarIcon name="layout3d" size={16} />{t('menu.exportGlb')}</button>
      <hr />
      <div className="menu-label">{t('menu.recent')}</div>
      {list?.length === 0 && <div className="muted small pad">{t('menu.none')}</div>}
      {list?.map((p) => (
        <div key={p.id} className={`menu-item ${p.id === currentId ? 'current' : ''}`}>
          {editing === p.id ? (
            <input
              className="menu-rename"
              autoFocus
              defaultValue={p.name}
              aria-label={t('menu.rename')}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => renameProject(p.id, e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = p.name;
                  e.currentTarget.blur();
                }
              }}
            />
          ) : (
          <button onClick={act(async () => {
            const s = await projectsDb.get(p.id);
            if (s) {
              useScene.getState().loadScene(s);
              window.dispatchEvent(new Event('irp:fit'));
            }
          })}>
            {p.name}
            <small>{formatDateTime(p.updatedAt)}</small>
          </button>
          )}
          <button className="icon-btn" title={t('menu.rename')} aria-label={t('menu.rename')} onClick={() => setEditing(p.id)}><ToolbarIcon name="edit" size={16} /></button>
          <button className="icon-btn" title={t('menu.duplicate')} aria-label={t('menu.duplicate')} onClick={async () => {
            const id = await duplicateProject(p.id, useScene.getState().scene);
            if (!id) return;
            setList(await projectsDb.list());
            setEditing(id); // name the copy right away
          }}><DuplicateIcon /></button>
          <button className="icon-btn danger" aria-label={t('menu.delete')} title={t('menu.delete')} onClick={() => setDeleting({ id: p.id, name: p.name })}><ToolbarIcon name="trash" size={16} /></button>
        </div>
      ))}
      {deleting && (
        <ConfirmDialog
          danger
          title={t('menu.deleteTitle')}
          message={t('menu.deleteBody', { name: deleting.name })}
          confirmLabel={t('menu.delete')}
          cancelLabel={t('menu.deleteCancel')}
          onCancel={() => setDeleting(null)}
          onConfirm={() => deleteProjectAndReload(deleting.id, deleting.name)}
        />
      )}
    </div>
  );
}

/**
 * Deletes a saved project, then reloads the page. Unsaved changes to another
 * open project are saved first so the reload does not lose them; deleting the
 * open project makes the reload fall back to the demo scene.
 */
async function deleteProjectAndReload(id: string, name: string) {
  const st = useScene.getState();
  const wasOpen = st.scene.id === id;
  if (!wasOpen && st.dirty) await saveProject(st.scene);
  await projectsDb.remove(id);
  rememberDeletedProject(name, wasOpen);
  window.location.reload();
}

function SettingsMenu() {
  const { showDimensions, setShowDimensions, frontWalls, setFrontWalls, frontWallOpacity, setFrontWallOpacity, setLang, theme, setTheme, renderQuality, setRenderQuality } = usePrefs();
  const perfOpen = useRuntime((s) => s.perfOpen);
  const lang = useLang();
  const t = useT();
  return (
    <div className="menu right wide">
      <div className="menu-field">
        <span>{t('settings.language')}</span>
        <div className="seg" role="group" aria-label={t('settings.language')}>
          {LANGS.map((l) => (
            <button key={l.id} lang={HTML_LANG[l.id]} className={lang === l.id ? 'active' : ''} onClick={() => setLang(l.id)}>{l.label}</button>
          ))}
        </div>
      </div>
      <div className="menu-field">
        <span>{t('settings.theme')}</span>
        <div className="seg" role="group" aria-label={t('settings.theme')}>
          {(['light', 'dark', 'gold', 'system'] as const).map((v) => (
            <button key={v} className={(theme ?? 'light') === v ? 'active' : ''} onClick={() => setTheme(v)}>{t(`settings.theme.${v}`)}</button>
          ))}
        </div>
      </div>
      <div className="menu-field">
        <span>{t('settings.quality')}</span>
        <div className="seg" role="group" aria-label={t('settings.quality')}>
          {(['auto', 'high', 'medium', 'low'] as const).map((q) => (
            <button key={q} className={(renderQuality ?? 'auto') === q ? 'active' : ''} onClick={() => setRenderQuality(q)}>{t(`settings.quality.${q}`)}</button>
          ))}
        </div>
      </div>
      <hr />
      <label className="check"><input type="checkbox" checked={showDimensions} onChange={(e) => setShowDimensions(e.target.checked)} /> {t('settings.showDims')}</label>
      <label className="check">
        <input type="checkbox" checked={perfOpen} onChange={(e) => useRuntime.getState().setPerfOpen(e.target.checked)} />
        {t('settings.perfMonitor')} <kbd>Shift D</kbd>
      </label>
      <div className="menu-field">
        <span>{t('settings.frontWalls')}</span>
        <div className="seg">
          {(['transparent', 'lowered', 'solid'] as const).map((v) => (
            <button key={v} className={frontWalls === v ? 'active' : ''} onClick={() => setFrontWalls(v)}>{t(`settings.frontWalls.${v}`)}</button>
          ))}
        </div>
      </div>
      {frontWalls === 'transparent' && (
        <label className="menu-field">
          <span>{t('settings.wallTransparency')}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round((1 - frontWallOpacity) * 100)}
            onChange={(e) => setFrontWallOpacity(1 - Number(e.target.value) / 100)}
            aria-label={t('settings.wallTransparencyAria')}
          />
          <b className="mono">{Math.round((1 - frontWallOpacity) * 100)}%</b>
        </label>
      )}
      <hr />
      <div className="menu-label">{t('settings.recognition')}</div>
      {recognizers.map((r) => (
        <div key={r.id} className="muted small pad">{r.label} — {r.available() ? t('settings.available') : t('settings.notConfigured')}</div>
      ))}
    </div>
  );
}
