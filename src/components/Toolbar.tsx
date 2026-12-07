import { memo, useEffect, useRef, useState } from 'react';
import { createEmptyScene, useScene, type Layout, type Tool, type ViewMode } from '../store/sceneStore';
import { usePrefs } from '../store/prefsStore';
import { exportSceneJson, parseSceneJson, saveProject } from '../lib/projectIO';
import { canExportGlb, exportSceneGlb } from '../lib/exportGlb';
import { useRuntime } from '../store/runtimeStore';
import { projectsDb } from '../lib/db';
import { recognizers } from '../services/recognition';
import { isDemoScene } from '../lib/demoScene';

// `hidden` tools have no toolbar button but keep their keyboard shortcut
const tools: { id: Tool; label: string; key: string; icon: string; hidden?: boolean }[] = [
  { id: 'select', label: '选择', key: 'V', icon: '↖' },
  { id: 'pan', label: '平移', key: 'H', icon: '✋' },
  { id: 'wall', label: '墙', key: 'W', icon: '▭', hidden: true },
  { id: 'door', label: '门', key: 'D', icon: '⌒', hidden: true },
  { id: 'window', label: '窗', key: 'N', icon: '⊟', hidden: true },
  { id: 'calibrate', label: '校准', key: 'C', icon: '⇔' },
];
const views: { id: ViewMode; label: string }[] = [
  { id: 'top', label: '俯视' },
  { id: 'iso', label: '等距' },
  { id: 'perspective', label: '透视' },
  { id: 'walk', label: '漫游' },
];
const layouts: { id: Layout; label: string }[] = [
  { id: '2d', label: '2D' },
  { id: 'split', label: '分屏' },
  { id: '3d', label: '3D' },
];

export const TOOL_KEYS = Object.fromEntries(tools.map((t) => [t.key.toLowerCase(), t.id])) as Record<string, Tool>;

export const Toolbar = memo(function Toolbar({ onSaved }: { onSaved: (msg: string) => void }) {
  const tool = useScene((s) => s.tool);
  const viewMode = useScene((s) => s.viewMode);
  const layout = useScene((s) => s.layout);
  const dirty = useScene((s) => s.dirty);
  const canUndo = useScene((s) => s.past.length > 0);
  const canRedo = useScene((s) => s.future.length > 0);
  const { setTool, setViewMode, setLayout, undo, redo } = useScene.getState();
  const [menu, setMenu] = useState<null | 'project' | 'settings'>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const planRef = useRef<HTMLInputElement>(null);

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
    onSaved('已保存到浏览器 (IndexedDB)');
  };

  const onPlanFile = (file: File) => {
    if (!/^image\/(png|jpe?g)$/.test(file.type)) return onSaved('仅支持 PNG / JPG');
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result as string;
      const img = new Image();
      img.onload = () => {
        // Uploading over the starter room begins a clean project, so the demo
        // walls and furniture don't cover the plan. The demo stays saved.
        const st = useScene.getState();
        if (isDemoScene(st.scene)) {
          st.loadScene(createEmptyScene(file.name.replace(/\.(png|jpe?g)$/i, '') || '新项目'));
        }
        // assume 1 px = 1 cm until calibrated
        useScene.getState().setBackground({ src, pixelWidth: img.naturalWidth, pixelHeight: img.naturalHeight, x: 0, y: 0, metersPerPixel: 0.01, opacity: 0.6, visible: true, locked: true });
        useScene.getState().setTool('calibrate');
        window.dispatchEvent(new Event('irp:fit'));
        onSaved('户型图已加载：请点击两点并输入实际距离进行校准');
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
        <button onClick={() => setMenu(menu === 'project' ? null : 'project')}>项目 ▾</button>
        {menu === 'project' && (
          <ProjectMenu
            onClose={() => setMenu(null)}
            onSave={save}
            onImport={() => importRef.current?.click()}
            onExport={() => exportSceneJson(useScene.getState().scene)}
            onExportGlb={() => {
              if (!canExportGlb()) return onSaved('导出 GLB 需要 3D 视图：请切换到「分屏」或「3D」');
              onSaved('正在导出 GLB…');
              exportSceneGlb(useScene.getState().scene.name).then(
                () => onSaved('已导出 GLB'),
                (err) => onSaved(`导出 GLB 失败：${(err as Error).message}`),
              );
            }}
          />
        )}
      </div>
      <button onClick={save} className={dirty ? 'accent' : ''} title="Ctrl+S">{dirty ? '保存 •' : '已保存'}</button>
      <button onClick={() => planRef.current?.click()}>上传户型图</button>
      <input ref={planRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { if (e.target.files?.[0]) onPlanFile(e.target.files[0]); e.target.value = ''; }} />
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          useScene.getState().loadScene(parseSceneJson(await f.text()));
          window.dispatchEvent(new Event('irp:fit'));
          onSaved('已导入 JSON');
        } catch (err) {
          onSaved(`导入失败：${(err as Error).message}`);
        }
      }} />

      <div className="sep" />
      <div className="seg">
        {tools.filter((t) => !t.hidden).map((t) => (
          <button key={t.id} className={tool === t.id ? 'active' : ''} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`}>
            <span className="ico">{t.icon}</span>{t.label}
          </button>
        ))}
      </div>
      <div className="seg">
        <button disabled={!canUndo} onClick={undo} title="撤销 Ctrl+Z">↶</button>
        <button disabled={!canRedo} onClick={redo} title="重做 Ctrl+Shift+Z">↷</button>
      </div>

      <div className="spacer" />
      <div className="seg">
        {layouts.map((l) => (
          <button key={l.id} className={layout === l.id ? 'active' : ''} onClick={() => setLayout(l.id)}>{l.label}</button>
        ))}
      </div>
      <div className="seg">
        {views.map((v) => (
          <button key={v.id} className={viewMode === v.id ? 'active' : ''} disabled={layout === '2d'} onClick={() => setViewMode(v.id)}>{v.label}</button>
        ))}
      </div>
      <button
        className="render-btn"
        onClick={() => (canExportGlb() ? useRuntime.getState().setStudioOpen(true) : onSaved('渲染需要 3D 视图：请切换到「分屏」或「3D」'))}
        title="Render Studio：实时 / Enhanced / Photorealistic，导出 1080p–8K 图片与 GLB"
      >
        渲染
      </button>
      <div className="menu-wrap">
        <button onClick={() => setMenu(menu === 'settings' ? null : 'settings')}>设置 ▾</button>
        {menu === 'settings' && <SettingsMenu />}
      </div>
      <SignOutButton />
    </header>
  );
});

/** Shown only when the diyhome site Worker reports a session (not in `vite dev`). */
function SignOutButton() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    fetch('/api/session')
      .then((r) => r.json())
      .then((b: { signedIn?: boolean }) => setSignedIn(b.signedIn === true))
      .catch(() => setSignedIn(false));
  }, []);
  if (!signedIn) return null;
  const signOut = async () => {
    if (useScene.getState().dirty && !confirm('当前项目有未保存的修改，确定退出登录？')) return;
    await fetch('/api/session', { method: 'DELETE' });
    location.reload();
  };
  return <button onClick={signOut} title="退出登录">退出</button>;
}

function ProjectMenu({ onClose, onSave, onImport, onExport, onExportGlb }: { onClose: () => void; onSave: () => void; onImport: () => void; onExport: () => void; onExportGlb: () => void }) {
  const [list, setList] = useState<{ id: string; name: string; updatedAt: number }[] | null>(null);
  const currentId = useScene((s) => s.scene.id);
  useEffect(() => {
    projectsDb.list().then(setList);
  }, []);
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div className="menu">
      <button onClick={act(() => {
        if (useScene.getState().dirty && !confirm('当前项目有未保存的修改，确定新建？')) return;
        useScene.getState().loadScene(createEmptyScene());
      })}>新建项目</button>
      <button onClick={act(onSave)}>保存 <kbd>Ctrl S</kbd></button>
      <button onClick={act(onImport)}>导入 JSON…</button>
      <button onClick={act(onExport)}>导出 JSON</button>
      <button onClick={act(onExportGlb)} title="导出 3D 场景（墙体、门窗、家具）为 .glb 文件">导出 GLB</button>
      <hr />
      <div className="menu-label">最近项目</div>
      {list?.length === 0 && <div className="muted small pad">暂无</div>}
      {list?.map((p) => (
        <div key={p.id} className={`menu-item ${p.id === currentId ? 'current' : ''}`}>
          <button onClick={act(async () => {
            const s = await projectsDb.get(p.id);
            if (s) {
              useScene.getState().loadScene(s);
              window.dispatchEvent(new Event('irp:fit'));
            }
          })}>
            {p.name}
            <small>{new Date(p.updatedAt).toLocaleString()}</small>
          </button>
          <button className="icon-btn" title="删除" onClick={async () => {
            if (!confirm(`删除项目「${p.name}」？此操作无法撤销。`)) return;
            await projectsDb.remove(p.id);
            setList(await projectsDb.list());
          }}>✕</button>
        </div>
      ))}
    </div>
  );
}

function SettingsMenu() {
  const { remoteIkeaAssets, setRemoteIkeaAssets, showDimensions, setShowDimensions, frontWalls, setFrontWalls, frontWallOpacity, setFrontWallOpacity } = usePrefs();
  return (
    <div className="menu right wide">
      <label className="check"><input type="checkbox" checked={showDimensions} onChange={(e) => setShowDimensions(e.target.checked)} /> 显示尺寸标注</label>
      <div className="menu-field">
        <span>3D 中挡住视线的墙</span>
        <div className="seg">
          {([['transparent', '透明'], ['lowered', '降低'], ['solid', '实体']] as const).map(([v, label]) => (
            <button key={v} className={frontWalls === v ? 'active' : ''} onClick={() => setFrontWalls(v)}>{label}</button>
          ))}
        </div>
      </div>
      {frontWalls === 'transparent' && (
        <label className="menu-field">
          <span>墙体透明度</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round((1 - frontWallOpacity) * 100)}
            onChange={(e) => setFrontWallOpacity(1 - Number(e.target.value) / 100)}
            aria-label="透明墙透明度"
          />
          <b className="mono">{Math.round((1 - frontWallOpacity) * 100)}%</b>
        </label>
      )}
      <hr />
      <label className="check">
        <input type="checkbox" checked={remoteIkeaAssets} onChange={(e) => setRemoteIkeaAssets(e.target.checked)} />
        按需加载 IKEA 3D 模型与商品图片
      </label>
      <p className="muted small pad">
        模型和图片来自 Hugging Face 数据集 T-K-233/ikea-furniture，版权归 IKEA 所有；该数据集声明<b>不授予</b>任何新的许可。
        启用即表示你确认自己有权以个人、非商业方式预览这些素材。每个模型仅在放置时单独下载并缓存，不会批量下载。
        关闭时使用按商品尺寸生成的占位方块。
      </p>
      <hr />
      <div className="menu-label">户型自动识别（预留）</div>
      {recognizers.map((r) => (
        <div key={r.id} className="muted small pad">{r.label} — {r.available() ? '可用' : '未配置'}</div>
      ))}
    </div>
  );
}
