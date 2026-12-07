import { useEffect, useMemo, useRef, useState } from 'react';
import { exportableCopy, exportSceneGlb, getLiveView } from '../lib/exportGlb';
import { sceneRooms } from '../lib/rooms';
import { floorMask } from '../lib/floorMask';
import { useScene } from '../store/sceneStore';
import { detectDevice, TIER_LABEL, type DeviceProfile } from './device';
import { LIGHTING, loadHdriFile, type LightingPreset } from './environments';
import { DEFAULT_SETTINGS, RenderEngine, SAMPLE_STEPS, type BenchmarkResult, type RenderMode, type ToneMappingKind, type StudioSettings, type StudioStats, type StudioStatus } from './RenderEngine';
import { frontWallIds, isoView, roomView, VIEW_LABEL, walkView, type ViewKind } from './views';

/**
 * Render Studio: photo renders of the current home, on the visitor's GPU.
 * 实时 / Enhanced / Photorealistic, 白天 / 黄昏 / 夜晚 or an HDRI, four camera
 * presets, PNG export up to 8K (tiled), and a full-scene GLB export.
 */
const MODE_LABEL: Record<RenderMode, string> = { realtime: '实时', enhanced: 'Enhanced', photo: 'Photorealistic' };

const RESOLUTIONS = [
  { id: '1080p', w: 1920, h: 1080 },
  { id: '2K', w: 2560, h: 1440 },
  { id: '4K', w: 3840, h: 2160 },
  { id: '8K', w: 7680, h: 4320 },
] as const;

const MODES: { id: RenderMode; label: string; hint: string }[] = [
  { id: 'realtime', label: '实时', hint: '与编辑器 3D 视图相同的实时渲染' },
  { id: 'enhanced', label: 'Enhanced', hint: 'HDRI 环境光、柔和阴影、环境光遮蔽' },
  { id: 'photo', label: 'Photorealistic', hint: '路径追踪：全局光照、柔和阴影、玻璃反射与折射' },
];

const STAGE: Record<StudioStatus['stage'], string> = {
  idle: '',
  building: '正在构建加速结构…',
  compiling: '正在编译着色器…',
  rendering: '路径追踪中',
  denoising: '降噪中（OIDN）',
  complete: '完成',
  paused: '已停止',
};

const EMPTY_STATS: StudioStats = { fps: 0, samplesPerSecond: 0, elapsed: 0, triangles: 0, meshes: 0, textures: 0, memory: { scene: 0, buffers: 0, pathTracer: 0 }, downscaled: 0, degraded: null, resets: 0, lastReset: '', exposure: 1, ceiling: false };

export interface ExportRecord {
  label: string;
  mode: RenderMode;
  seconds: number;
  tiles: number;
  samples: number | null;
  minSamples: number | null;
  denoised: boolean;
}

const TONE: { id: ToneMappingKind; label: string }[] = [
  { id: 'aces', label: 'ACES Filmic' },
  { id: 'agx', label: 'AgX' },
  { id: 'neutral', label: 'Neutral' },
];

/** m:ss for render times */
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export default function RenderStudio({ onClose }: { onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RenderEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [device, setDevice] = useState<DeviceProfile | null>(null);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<StudioStatus>({ stage: 'idle', samples: 0, target: 0, progress: null });
  const [stats, setStats] = useState<StudioStats>(EMPTY_STATS);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewKind>('current');
  const [roomIndex, setRoomIndex] = useState(0);
  const [fov, setFov] = useState(50);
  const [compare, setCompare] = useState<number | null>(null);
  const [exporting, setExporting] = useState<{ label: string; done: number } | null>(null);
  const [lastExport, setLastExport] = useState<ExportRecord | null>(null);
  const [customName, setCustomName] = useState<string | null>(null);
  const [bench, setBench] = useState<BenchmarkResult[]>([]);
  const [benching, setBenching] = useState(false);
  const scene = useScene((s) => s.scene);
  const rooms = useMemo(() => sceneRooms(scene), [scene]);
  const viewRef = useRef({ view, roomIndex });
  viewRef.current = { view, roomIndex };

  /** cut away the walls between the camera and what it looks at (none when standing inside) */
  const updateCutaway = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const inside = viewRef.current.view === 'walk' || (viewRef.current.view === 'current' && useScene.getState().viewMode === 'walk');
    engine.setCutWalls(inside ? new Set() : frontWallIds(useScene.getState().scene.walls, engine.camera.position, engine.cameraTarget));
  };

  const cameraFor = (kind: ViewKind, index: number) => {
    const engine = engineRef.current!;
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    if (kind === 'iso') return isoView(st.walls, st.settings.wallHeight);
    if (kind === 'room') return map ? roomView(map, index, st.settings.wallHeight) : null;
    if (kind === 'walk') return map ? walkView(map, index) : null;
    const live = getLiveView();
    return live?.camera ? engine.viewFromCamera(live.camera) : null;
  };

  const applyView = (kind: ViewKind, index: number) => {
    const v = cameraFor(kind, index);
    if (!v || !engineRef.current) return setError(kind === 'room' || kind === 'walk' ? '没有检测到封闭的房间' : '请先打开 3D 视图');
    engineRef.current.setView(v);
    setFov(v.fov);
    updateCutaway();
  };

  /** copies the 3D view into the studio (helpers left out, walls solid: the studio cuts them itself) */
  const loadRoom = async () => {
    const engine = engineRef.current;
    const live = getLiveView();
    if (!engine || !live) return setError('请先打开 3D 视图（分屏或 3D）');
    const st = useScene.getState().scene;
    const map = sceneRooms(st);
    const lights = map ? map.rooms.map((r) => ({ x: r.centre.x, y: r.centre.y, area: r.area })) : [];
    await engine.setContent(exportableCopy(live.scene), lights, st.settings.wallHeight, floorMask(st.walls));
    updateCutaway();
  };

  // engine lifetime
  useEffect(() => {
    let engine: RenderEngine | null = null;
    let alive = true;
    (async () => {
      const dev = await detectDevice();
      if (!alive) return;
      setDevice(dev);
      engine = new RenderEngine(canvasRef.current!, dev, setStatus, setStats);
      engineRef.current = engine;
      await engine.init();
      if (!alive) return;
      engine.onCameraSettled = updateCutaway;
      await loadRoom();
      applyView('current', 0);
      setReady(true);
    })().catch((e) => setError(`渲染器初始化失败：${(e as Error).message}`));
    return () => {
      alive = false;
      abortRef.current?.abort();
      engine?.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keep the canvas 16:9 inside the available area
  useEffect(() => {
    const el = frameRef.current!;
    const fit = () => {
      const { width, height } = el.getBoundingClientRect();
      const w = Math.min(width - 32, ((height - 32) * 16) / 9);
      const h = (w * 9) / 16;
      const c = canvasRef.current!;
      c.style.width = `${w}px`;
      c.style.height = `${h}px`;
      engineRef.current?.setViewportSize(w, h);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (abortRef.current) abortRef.current.abort();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (patch: Partial<StudioSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    engineRef.current?.update(patch).catch((e) => {
      setError((e as Error).message);
      if (patch.mode === 'photo') set({ mode: 'enhanced' });
    });
  };

  const choosePreset = (p: LightingPreset) => {
    const l = LIGHTING[p];
    set({ lighting: p, sunAzimuth: l.sunAzimuth, sunElevation: l.sunElevation, sunIntensity: l.sunIntensity, sunColor: l.sunColor, envIntensity: l.envIntensity, exposure: l.exposure, roomLights: l.roomLights, sun: true });
  };

  const onHdri = async (file: File) => {
    try {
      const tex = await loadHdriFile(file);
      await engineRef.current?.setCustomEnvironment(tex);
      setCustomName(file.name);
      setSettings((s) => ({ ...s, lighting: 'custom' }));
    } catch (e) {
      setError(`HDRI 读取失败：${(e as Error).message}`);
    }
  };

  const download = (blob: Blob, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportImage = async (r: (typeof RESOLUTIONS)[number]) => {
    const engine = engineRef.current;
    if (!engine || exporting) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setExporting({ label: r.id, done: 0 });
    try {
      const res = await engine.exportImage(r.w, r.h, settings.samples, (done) => setExporting({ label: r.id, done }), ctrl.signal);
      download(res.blob, `${scene.name.replace(/[^\w一-鿿-]+/g, '_') || 'room'}-${settings.mode}-${r.id}.png`);
      setLastExport({ label: r.id, mode: settings.mode, seconds: res.seconds, tiles: res.tiles, samples: settings.mode === 'photo' ? settings.samples : null, minSamples: res.minSamples, denoised: res.denoised });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(`导出失败：${(e as Error).message}`);
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  const exportGlb = async () => {
    try {
      await exportSceneGlb(scene.name);
    } catch (e) {
      setError(`导出 GLB 失败：${(e as Error).message}`);
    }
  };

  const photo = settings.mode === 'photo';
  const canPhoto = !!device?.limits.pathTracing;
  const pct = photo && status.target ? Math.min(100, (status.samples / status.target) * 100) : 0;
  const roomChoice = view === 'room' || view === 'walk';
  const maxExport = device?.limits.maxExportWidth ?? 3840;
  const mem = stats.memory.scene + stats.memory.buffers + stats.memory.pathTracer;
  const sampling = ['rendering', 'denoising', 'complete', 'paused'].includes(status.stage);
  const toggleCompare = (on: boolean) => {
    const v = on ? 0.5 : null;
    setCompare(v);
    engineRef.current?.setCompare(v);
  };
  /** drag the before / after divider across the canvas */
  const dragSplit = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const v = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      setCompare(v);
      engineRef.current?.setCompare(v);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="studio">
      <header className="studio-bar">
        <strong>Render Studio</strong>
        <div className="seg">
          {MODES.map((m) => (
            <button
              key={m.id}
              className={settings.mode === m.id ? 'active' : ''}
              disabled={!ready || !!exporting || (m.id === 'photo' && !canPhoto)}
              title={m.id === 'photo' && !canPhoto ? '此设备不支持（需要 WebGPU 及足够的显存）' : m.hint}
              onClick={() => set({ mode: m.id })}
            >
              {m.label}
            </button>
          ))}
        </div>
        {device && <span className="muted small">本机 GPU · 性能等级 {TIER_LABEL[device.tier]}{device.webgpu ? '' : ' · 无 WebGPU'}</span>}
        <div className="spacer" />
        <button onClick={onClose} disabled={!!exporting} title="Esc">关闭</button>
      </header>

      <div className="studio-body">
        <div className="studio-view" ref={frameRef}>
          <canvas ref={canvasRef} />
          {photo && compare !== null && canvasRef.current && (
            <div className="studio-compare" style={{ left: canvasRef.current.offsetLeft, top: canvasRef.current.offsetTop, width: canvasRef.current.offsetWidth, height: canvasRef.current.offsetHeight }}>
              <span className="tag left">降噪前</span>
              <span className="tag right">降噪后</span>
              <div className="handle" style={{ left: `${compare * 100}%` }} onPointerDown={dragSplit} title="拖动对比" />
            </div>
          )}
          <div className="studio-status">
            {photo ? (
              <>
                <span>{STAGE[status.stage]}</span>
                {sampling && (
                  <>
                    <div className="studio-progress"><div style={{ width: `${status.stage === 'denoising' ? (status.progress ?? 0) * 100 : pct}%` }} /></div>
                    <span className="mono">
                      {Math.floor(status.samples)} / {status.target} spp
                      {status.stage === 'complete' && status.minSamples != null ? `（每像素最少 ${status.minSamples}）` : ''}
                    </span>
                    {status.renderSeconds != null && <span className="mono">用时 {clock(status.renderSeconds)}</span>}
                    {status.stage === 'rendering' && status.etaSeconds != null && <span className="mono muted">剩余 ≈ {clock(status.etaSeconds)}</span>}
                    {status.stage === 'denoising' && <span className="mono">{Math.round((status.progress ?? 0) * 100)}%</span>}
                    {status.stage === 'complete' && <span className="muted">{status.denoised ? '已降噪' : '未降噪'}</span>}
                    {status.stage !== 'complete' && status.stage !== 'denoising' && (
                      <button className="small-btn" onClick={() => engineRef.current?.setPaused(status.stage !== 'paused')}>{status.stage === 'paused' ? '继续' : '停止'}</button>
                    )}
                  </>
                )}
                {(status.stage === 'building' || status.stage === 'compiling') && status.progress != null && <span className="mono">{Math.round(status.progress * 100)}%</span>}
              </>
            ) : (
              <span>{ready ? `${settings.mode === 'realtime' ? '实时' : 'Enhanced'} · 拖动旋转、滚轮缩放、右键平移` : '正在准备…'}</span>
            )}
          </div>
          <div className="studio-stats mono">
            <span>{photo ? `${stats.samplesPerSecond.toFixed(1)} spp/s · ${stats.elapsed.toFixed(1)} s` : stats.fps ? `${Math.round(stats.fps)} FPS` : '静止（按需渲染）'}</span>
            <span>{(stats.triangles / 1000).toFixed(0)}k 三角面 · {stats.textures} 纹理</span>
            <span>GPU ≈ {mem.toFixed(0)} MB</span>
          </div>
          {exporting && (
            <div className="studio-exporting">
              <div>正在导出 {exporting.label} 图片… {Math.round(exporting.done * 100)}%</div>
              <div className="studio-progress wide"><div style={{ width: `${exporting.done * 100}%` }} /></div>
              <button onClick={() => abortRef.current?.abort()}>取消渲染</button>
            </div>
          )}
          {error && (
            <div className="error-box studio-error">
              <span>{error}</span>
              <button onClick={() => setError(null)}>知道了</button>
            </div>
          )}
        </div>

        <aside className="studio-panel">
          <section>
            <h3>视角</h3>
            <div className="seg studio-seg">
              {(Object.keys(VIEW_LABEL) as ViewKind[]).map((k) => (
                <button key={k} className={view === k ? 'active' : ''} disabled={!ready || ((k === 'room' || k === 'walk') && !rooms?.rooms.length)} onClick={() => { setView(k); viewRef.current.view = k; applyView(k, roomIndex); }}>
                  {VIEW_LABEL[k]}
                </button>
              ))}
            </div>
            {roomChoice && rooms && (
              <label className="studio-field">
                <span>房间</span>
                <select value={roomIndex} onChange={(e) => { const i = +e.target.value; setRoomIndex(i); viewRef.current.roomIndex = i; applyView(view, i); }}>
                  {rooms.rooms.map((r) => <option key={r.index} value={r.index}>{r.name} · {r.area.toFixed(1)} m²</option>)}
                </select>
              </label>
            )}
            <label className="studio-field">
              <span>前方墙体</span>
              <select value={settings.cutaway} disabled={view === 'walk'} onChange={(e) => set({ cutaway: e.target.value as StudioSettings['cutaway'] })}>
                <option value="lower">降低</option>
                <option value="hide">隐藏</option>
                <option value="none">实体</option>
              </select>
            </label>
            <label className="studio-field">
              <span>天花板 <b className="muted">{stats.ceiling ? '显示中' : '隐藏中'}</b></span>
              <select value={settings.ceiling} onChange={(e) => set({ ceiling: e.target.value as StudioSettings['ceiling'] })}>
                <option value="auto">自动（室内视角显示，俯视隐藏）</option>
                <option value="show">显示</option>
                <option value="hide">隐藏</option>
              </select>
            </label>
            <Slider label="视野" value={fov} min={20} max={90} step={1} unit="°" onChange={(v) => { setFov(v); engineRef.current?.setFov(v); }} />
            <div className="studio-row">
              <button onClick={() => loadRoom()} disabled={!ready} title="编辑房间后，重新读取 3D 视图的内容">刷新场景</button>
              <label className="check"><input type="checkbox" checked={settings.ground} onChange={(e) => set({ ground: e.target.checked })} />地面</label>
            </div>
          </section>

          <section>
            <h3>光照</h3>
            {settings.mode === 'realtime' ? (
              <div className="muted small">实时模式使用编辑器的灯光；切换到 Enhanced 或 Photorealistic 以使用 HDRI 与昼夜光照。</div>
            ) : (
              <>
                <div className="seg studio-seg">
                  {(Object.keys(LIGHTING) as LightingPreset[]).map((p) => (
                    <button key={p} className={settings.lighting === p ? 'active' : ''} onClick={() => choosePreset(p)}>{LIGHTING[p].label}</button>
                  ))}
                  {customName && <button className={settings.lighting === 'custom' ? 'active' : ''} onClick={() => set({ lighting: 'custom' })}>HDRI</button>}
                </div>
                <label className="btn studio-file">
                  {customName ? `HDRI：${customName}` : '载入 HDRI（.hdr / .exr）…'}
                  <input type="file" accept=".hdr,.exr" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onHdri(f); }} />
                </label>
                <Slider label="环境强度" value={settings.envIntensity} min={0} max={3} step={0.05} onChange={(v) => set({ envIntensity: v })} />
                <Slider label="环境旋转" value={settings.envRotation} min={0} max={360} step={1} unit="°" onChange={(v) => set({ envRotation: v })} />
                <label className="check"><input type="checkbox" checked={settings.showBackground} onChange={(e) => set({ showBackground: e.target.checked })} />显示为背景</label>
                <label className="check"><input type="checkbox" checked={settings.sun} onChange={(e) => set({ sun: e.target.checked })} />{settings.lighting === 'night' ? '月光' : '阳光'}</label>
                <Slider label="方位" value={settings.sunAzimuth} min={0} max={360} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunAzimuth: v })} />
                <Slider label="高度" value={settings.sunElevation} min={2} max={89} step={1} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunElevation: v })} />
                <Slider label="强度" value={settings.sunIntensity} min={0} max={8} step={0.05} disabled={!settings.sun} onChange={(v) => set({ sunIntensity: v })} />
                {photo && <Slider label="阴影柔和度（光源大小）" value={settings.sunSoftness} min={0.27} max={8} step={0.05} unit="°" disabled={!settings.sun} onChange={(v) => set({ sunSoftness: v })} />}
                <label className="check"><input type="checkbox" checked={settings.roomLights} onChange={(e) => set({ roomLights: e.target.checked })} />室内灯光（每个房间）</label>
                <Slider label="灯光强度" value={settings.roomLightIntensity} min={0} max={4} step={0.05} disabled={!settings.roomLights} onChange={(v) => set({ roomLightIntensity: v })} />
              </>
            )}
          </section>

          <section>
            <h3>色调</h3>
            <label className="studio-field">
              <span>色调映射</span>
              <select value={settings.toneMapping} onChange={(e) => set({ toneMapping: e.target.value as ToneMappingKind })}>
                {TONE.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
            {photo && (
              <label className="check" title="按画面平均亮度自动曝光（白天 / 黄昏 / 夜晚各有目标亮度）">
                <input type="checkbox" checked={settings.autoExposure} onChange={(e) => set({ autoExposure: e.target.checked })} />自动曝光 <span className="muted mono">×{stats.exposure.toFixed(2)}</span>
              </label>
            )}
            {photo && settings.autoExposure ? (
              <Slider label="曝光补偿" value={settings.exposureComp} min={-3} max={3} step={0.1} unit=" EV" onChange={(v) => set({ exposureComp: v })} />
            ) : (
              <Slider label="曝光" value={settings.exposure} min={0.05} max={3} step={0.05} onChange={(v) => set({ exposure: v })} />
            )}
            {photo && (
              <>
                <Slider label="白平衡" value={settings.whiteBalance} min={2500} max={10000} step={50} unit=" K" onChange={(v) => set({ whiteBalance: v })} />
                <Slider label="色调偏移（绿 ↔ 品红）" value={settings.tint} min={-1} max={1} step={0.05} onChange={(v) => set({ tint: v })} />
                <button className="small-btn" onClick={() => set({ whiteBalance: 6500, tint: 0, exposureComp: 0 })}>恢复默认</button>
              </>
            )}
          </section>

          {canPhoto && (
            <section>
              <h3>Photorealistic</h3>
              <div className="studio-field"><span>采样数（预览与导出）</span></div>
              <div className="seg studio-seg">
                {SAMPLE_STEPS.map((n) => (
                  <button key={n} className={settings.samples === n ? 'active' : ''} onClick={() => set({ samples: n })}>{n}</button>
                ))}
              </div>
              <Slider label="光线反弹次数" value={settings.bounces} min={1} max={16} step={1} onChange={(v) => set({ bounces: v })} />
              <label className="check" title="Open Image Denoise（WebGPU），使用反照率与法线辅助缓冲，保留纹理与边缘">
                <input type="checkbox" checked={settings.denoise} onChange={(e) => { set({ denoise: e.target.checked }); if (!e.target.checked) toggleCompare(false); }} />降噪（OIDN · 反照率 + 法线）
              </label>
              <label className="check">
                <input type="checkbox" checked={compare !== null} disabled={!photo || !settings.denoise} onChange={(e) => toggleCompare(e.target.checked)} />降噪前后对比
              </label>
              <button onClick={() => engineRef.current?.restart()} disabled={!photo}>重新采样</button>
            </section>
          )}

          <section>
            <h3>导出</h3>
            {photo && <div className="muted small">每块采样到 {settings.samples} spp{settings.denoise ? '，降噪后' : ''}再导出（与预览相同的曝光、白平衡与色调映射）</div>}
            <div className="studio-row">
              {RESOLUTIONS.map((r) => (
                <button
                  key={r.id}
                  className="primary"
                  disabled={!ready || !!exporting || r.w > maxExport || (photo && !sampling)}
                  onClick={() => exportImage(r)}
                  title={r.w > maxExport ? `此设备最高导出 ${maxExport} 像素宽` : `${r.w} × ${r.h} PNG`}
                >
                  {r.id}
                </button>
              ))}
            </div>
            <button onClick={exportGlb} disabled={!!exporting} title="墙体、门窗、地板、家具及纹理；PNG 纹理，可直接导入 Blender">导出完整场景 GLB</button>
            {lastExport && (
              <div className="muted small">
                上次导出：{lastExport.label} · {lastExport.mode === 'photo' ? `${lastExport.samples} spp（每像素最少 ${lastExport.minSamples}）${lastExport.denoised ? ' · 已降噪' : ''} · ` : ''}{lastExport.tiles > 1 ? `${lastExport.tiles} 块拼接 · ` : ''}{lastExport.seconds.toFixed(1)} s
              </div>
            )}
          </section>

          {device && (
            <section className="studio-device">
              <h3>设备与性能</h3>
              <dl>
                <dt>GPU</dt><dd>{device.gpu || '未知'}</dd>
                <dt>等级</dt><dd>{TIER_LABEL[device.tier]}{device.memoryGB ? ` · 内存 ≥ ${device.memoryGB} GB` : ''} · {device.cores} 核</dd>
                <dt>纹理上限</dt><dd>{device.limits.textureSize}px{stats.downscaled ? `（已缩小 ${stats.downscaled} 张）` : ''}</dd>
                <dt>导出分块</dt><dd>{device.limits.tileWidth}px 宽</dd>
                <dt>GPU 内存</dt><dd>场景 {stats.memory.scene.toFixed(0)} · 缓冲 {stats.memory.buffers.toFixed(0)} · 路径追踪 {stats.memory.pathTracer.toFixed(0)} MB（估算）</dd>
                <dt>网格</dt><dd>{stats.meshes} 个 · {stats.triangles.toLocaleString()} 三角面</dd>
                {photo && <><dt>采样重置</dt><dd>{stats.resets} 次{stats.lastReset ? `（最近：${stats.lastReset}）` : ''}</dd></>}
              </dl>
              {stats.degraded && <div className="warn">{stats.degraded}</div>}
              <button
                disabled={benching || !!exporting || !ready}
                title="在当前模式和视角下测试：实时 / Enhanced 绕场景旋转 5 秒计 FPS；Photorealistic 采样 10 秒计 spp/s"
                onClick={async () => {
                  const engine = engineRef.current;
                  if (!engine) return;
                  setBenching(true);
                  try {
                    const r = await engine.benchmark(settings.mode === 'photo' ? 10 : 5);
                    setBench((b) => [...b, r]);
                    console.info('[render benchmark]', JSON.stringify(r));
                  } catch (e) {
                    setError(String((e as Error).message ?? e));
                  } finally {
                    setBenching(false);
                  }
                }}
              >
                {benching ? '测试中…' : '性能测试（当前模式）'}
              </button>
              {bench.length > 0 && (
                <table className="studio-bench mono">
                  <tbody>
                    {bench.map((r, i) => (
                      <tr key={i}>
                        <td>{MODE_LABEL[r.mode]}</td>
                        <td>{r.width}×{r.height}</td>
                        <td>{r.fps !== undefined ? `${r.fps.toFixed(0)} FPS · 最慢 ${r.worstFrameMs!.toFixed(0)} ms` : `${r.samplesPerSecond!.toFixed(1)} spp/s · 构建 ${r.buildSeconds!.toFixed(1)} s`}</td>
                        <td>{r.gpuMB.toFixed(0)} MB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function Slider({ label, value, min, max, step, unit = '', disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label className="studio-field">
      <span>{label} <b className="mono">{step < 1 ? value.toFixed(2) : Math.round(value)}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}
