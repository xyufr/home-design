import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useScene } from './store/sceneStore';
import { useRuntime } from './store/runtimeStore';
import { useTour } from './store/tourStore';
import { Toolbar, TOOL_KEYS } from './components/Toolbar';
import { LoadingScreen } from './components/LoadingIndicator';
import { LibraryPanel } from './components/LibraryPanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { Editor2D } from './components/Editor2D';
import { Viewer3D } from './components/Viewer3D';
import { startTourWhenLoaded } from './components/TourGuide';
import { PerfMonitor } from './components/PerfMonitor';
import { DemoNotice, demoNoticeSeen, takeDeletedProject, type NoticeInfo } from './components/DemoNotice';
import { loadLastProject, parseSceneJson, rememberProject, saveProject } from './lib/projectIO';
import { demoScene } from './lib/demoScene';
import { savedSplitRatio, SplitDivider } from './components/SplitDivider';
import { PanelRail, usePanelCollapsed } from './components/PanelToggle';
import { PanelResizer, usePanelWidth } from './components/PanelResizer';
import { HTML_LANG, t as translateNow, useLang, useT } from './i18n';
import { useTheme } from './lib/theme';

// loaded on first use: it brings the WebGPU renderer and the path tracer
/** opened as /?demo: the showcase flat with 豆豆's tour */
const SHOWCASE = new URLSearchParams(location.search).has('demo');

/** the showcase flat /?demo opens: always the same project id, so repeat visits reuse one saved copy */
const SHOWCASE_URL = '/demo/home.room.json';
async function loadShowcase() {
  const res = await fetch(SHOWCASE_URL);
  if (!res.ok) throw new Error(`showcase ${res.status}`);
  return { ...parseSceneJson(await res.text()), id: 'showcase-home', demo: true };
}

const RenderStudio = lazy(() => import('./render/RenderStudio'));

const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
};


/** plan directions of the arrow keys (y grows down the plan) */
const ARROW_STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let lastNudge = { key: '', t: 0 };

export default function App() {
  const layout = useScene((s) => s.layout);
  const viewMode = useScene((s) => s.viewMode);
  const tourImmersive = useTour((s) => s.immersive);
  const [split, setSplit] = useState(savedSplitRatio);
  // the /?demo showcase opens on the 3D view alone, both side panels folded away
  const [leftPinnedOff, setLeftCollapsed] = usePanelCollapsed('left', SHOWCASE || undefined);
  const [rightPinnedOff, setRightCollapsed] = usePanelCollapsed('right', SHOWCASE || undefined);
  // Compact drawers are transient. Resizing back to desktop restores the
  // user's exact pinned widths and state without writing over preferences.
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 900px)').matches);
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);
  useEffect(() => {
    const media = matchMedia('(max-width: 900px)');
    const change = () => { setCompact(media.matches); setDrawer(null); };
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const leftCollapsed = compact ? drawer !== 'left' : leftPinnedOff;
  const rightCollapsed = compact ? drawer !== 'right' : rightPinnedOff;
  const [leftW, setLeftW] = usePanelWidth('left');
  const [rightW, setRightW] = usePanelWidth('right');
  const studioOpen = useRuntime((s) => s.studioOpen);
  const studioOpenRef = useRuntime((s) => s.studioOpenRef);
  const studioOpenAi = useRuntime((s) => s.studioOpenAi);
  const perfOpen = useRuntime((s) => s.perfOpen);
  const immersiveTour = viewMode === 'tour' && tourImmersive && !studioOpen;
  const t = useT();
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
  }, [lang]);
  const theme = useTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const [toast, setToast] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeInfo | null>(null);
  const closeNotice = useCallback(() => setNotice(null), []);
  const toastTimer = useRef<number>(0);
  const notify = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  }, []);
  const expandLeft = useCallback(() => compact ? setDrawer('left') : setLeftCollapsed(false), [compact, setLeftCollapsed]);
  const collapseLeft = useCallback(() => compact ? setDrawer(null) : setLeftCollapsed(true), [compact, setLeftCollapsed]);
  const expandRight = useCallback(() => compact ? setDrawer('right') : setRightCollapsed(false), [compact, setRightCollapsed]);
  const collapseRight = useCallback(() => compact ? setDrawer(null) : setRightCollapsed(true), [compact, setRightCollapsed]);
  const closeStudio = useCallback(() => useRuntime.getState().setStudioOpen(false), []);

  // messages from non-React code (e.g. wall recognition)
  useEffect(() => {
    const h = (e: Event) => notify((e as CustomEvent<string>).detail);
    window.addEventListener('irp:toast', h);
    return () => window.removeEventListener('irp:toast', h);
  }, []);

  // Exit immersive fullscreen cleanly only when transitioning away from guided tour mode
  const prevViewMode = useRef(viewMode);
  useEffect(() => {
    if (prevViewMode.current === 'tour' && viewMode !== 'tour' && tourImmersive) {
      useTour.getState().setImmersive(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
    prevViewMode.current = viewMode;
  }, [viewMode, tourImmersive]);

  // restore last project (or a demo room); /?demo opens the showcase flat and starts 豆豆's immersive tour
  useEffect(() => {
    const open = SHOWCASE
      ? loadShowcase().then((s) => {
          const st = useScene.getState();
          st.loadScene(s);
          st.setLayout('3d');
          startTourWhenLoaded(true);
        })
      : loadLastProject().then((s) => {
          useScene.getState().loadScene(s ?? demoScene());
          // after a delete: say which project went; first visit: say the room on screen is only a sample
          const deleted = takeDeletedProject();
          if (deleted) setNotice({ deleted });
          else if (!s && !demoNoticeSeen()) setNotice({});
        });
    open.catch(() => useScene.getState().loadScene(demoScene())).finally(() => window.dispatchEvent(new Event('irp:fit')));
  }, []);

  // the project open now is the one a reload brings back
  useEffect(
    () =>
      useScene.subscribe((st, prev) => {
        if (st.scene.id !== prev.scene.id) void rememberProject(st.scene.id).catch(() => {});
      }),
    [],
  );

  // room indices follow the walls: a wall edit or another project drops the highlight
  useEffect(
    () =>
      useScene.subscribe((st, prev) => {
        if (st.scene.walls !== prev.scene.walls && useRuntime.getState().highlightRoom != null) useRuntime.getState().setHighlightRoom(null);
      }),
    [],
  );

  // autosave to IndexedDB 1.5 s after the last change
  useEffect(() => {
    let timer = 0;
    return useScene.subscribe((st, prev) => {
      if (st.scene === prev.scene || !st.dirty) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const cur = useScene.getState();
        saveProject(cur.scene).then(() => cur.scene === useScene.getState().scene && useScene.getState().markSaved());
      }, 1500);
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const st = useScene.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (st.viewMode === 'walk' && document.pointerLockElement) return;
      // in walk mode the arrows move the camera; W A S D do nothing there rather than switch tools
      if (st.viewMode === 'walk' && st.layout !== '2d' && !mod && /^(Key[WASD]|Arrow\w+)$/.test(e.code)) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        return e.shiftKey ? st.redo() : st.undo();
      }
      if (mod && e.key.toLowerCase() === 'y') return (e.preventDefault(), st.redo());
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        return saveProject(st.scene).then(() => (st.markSaved(), notify(translateNow('toast.saved'))));
      }
      if (mod && e.key.toLowerCase() === 'd') return (e.preventDefault(), st.duplicateSelection());
      if (e.key === 'Delete' || e.key === 'Backspace') return (e.preventDefault(), st.deleteSelection());
      if (e.key === 'Escape') return (st.select(null), st.setTool('select'));
      if (mod || e.altKey) return;
      const arrow = ARROW_STEPS[e.key];
      if (arrow && (st.selection || st.picked.length)) {
        // 1 cm a press, 10 cm with Shift; a quick run of presses is one undo step
        e.preventDefault();
        const step = e.shiftKey ? 0.1 : 0.01;
        const key = st.selection ? `${st.selection.kind}:${st.selection.id}` : `picked:${st.picked.map((p) => p.id).join(',')}`;
        const now = performance.now();
        const history = key !== lastNudge.key || now - lastNudge.t > 800;
        lastNudge = { key, t: now };
        return st.nudgeSelection(arrow[0] * step, arrow[1] * step, history);
      }
      if (e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        return useRuntime.getState().togglePerfOpen();
      }
      if (e.key.toLowerCase() === 'r' && st.selection?.kind === 'furniture') {
        return st.rotateFurniture(st.selection.id, ((e.shiftKey ? 15 : 90) * Math.PI) / 180);
      }
      const t = TOOL_KEYS[e.key.toLowerCase()];
      if (t) st.setTool(t);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`app${immersiveTour ? ' immersive-tour' : ''}`}>
      {!immersiveTour && <Toolbar onSaved={notify} />}
      <main
        className={`workspace layout-${immersiveTour ? '3d' : layout}${leftCollapsed || immersiveTour ? ' left-collapsed' : ''}${rightCollapsed || immersiveTour ? ' right-collapsed' : ''}`}
        style={{ ...(!leftCollapsed && !immersiveTour && leftW ? { '--left-w': `${leftW}px` } : {}), ...(!rightCollapsed && !immersiveTour && rightW ? { '--right-w': `${rightW}px` } : {}) } as CSSProperties}
      >
        {!immersiveTour && leftCollapsed && <PanelRail side="left" label={t('panel.library')} onExpand={expandLeft} />}
        {!immersiveTour && <LibraryPanel collapsed={leftCollapsed} onCollapse={collapseLeft} />}
        <section className="editors" onPointerDownCapture={() => { if (drawer) setDrawer(null); }}>
          {!immersiveTour && layout !== '3d' && (
            <div className="pane pane-2d" style={layout === 'split' ? { flex: `0 0 ${split * 100}%` } : undefined}>
              <span className="pane-label">{t('app.pane2d')}</span>
              <Editor2D />
            </div>
          )}
          {!immersiveTour && layout === 'split' && <SplitDivider ratio={split} onChange={setSplit} />}
          {(immersiveTour || layout !== '2d') && (
            <div className="pane pane-3d">
              {!immersiveTour && <span className="pane-label">3D</span>}
              <Viewer3D />
            </div>
          )}
          {perfOpen && !studioOpen && <PerfMonitor />}
        </section>
        {!immersiveTour && <PropertiesPanel collapsed={rightCollapsed} onCollapse={collapseRight} />}
        {!immersiveTour && rightCollapsed && <PanelRail side="right" label={t('panel.properties')} onExpand={expandRight} />}
        {!immersiveTour && !leftCollapsed && <PanelResizer side="left" width={leftW} onChange={setLeftW} />}
        {!immersiveTour && !rightCollapsed && <PanelResizer side="right" width={rightW} onChange={setRightW} />}
      </main>
      {studioOpen && (
        <Suspense
          fallback={
            <LoadingScreen
              className={`studio${theme === 'dark' ? ' dark' : ''}`}
              title={studioOpenRef ? t('ref.title') : t('studio.title')}
              message={studioOpenRef ? t('studio.loadingRef') : t('app.loadingStudio')}
              onBack={closeStudio}
              backLabel={studioOpenRef ? t('ref.back') : t('studio.close')}
            />
          }
        >
          <RenderStudio onClose={closeStudio} initialRefOpen={studioOpenRef} initialAiOpen={studioOpenAi} />
        </Suspense>
      )}
      {notice && !immersiveTour && !studioOpen && <DemoNotice info={notice} onClose={closeNotice} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
