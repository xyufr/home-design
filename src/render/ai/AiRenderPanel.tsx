import { ToolbarIcon } from '../../components/ToolbarIcons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { API_KEY_KEY, fetchConfig, compressImage, savedApiKey, saveApiKey } from '../../services/aiRender/client';
import { IMAGE_SIZES, MAX_INPUT_IMAGES, nearestAspect, OUTPUT_PRICE_USD, PRICING_CHECKED, PRICING_URL, type AiRenderConfig, type ImageSize } from '../../services/aiRender/protocol';
import { useScene } from '../../store/sceneStore';
import { photoBlob } from '../reference/storage';
import type { ReferencePhoto } from '../reference/types';
import { buildPrompt, DEFAULT_PROMPT_OPTIONS, LIGHTING_OPTIONS, MATERIAL_OPTIONS, type CameraMode, type GeometryLocks, type LightingOption, type MaterialOption } from './prompt';
import { estimateCost, SOURCE_MAX, useAiRender, type AiJob } from './store';

/** standing camera of the Eye Level mode: plan position, eye height, heading, tilt, field of view */
export interface EyeParams {
  x: number;
  z: number;
  height: number;
  /** degrees, 0 = looking towards +z (down the plan) */
  yaw: number;
  /** degrees, up positive */
  pitch: number;
  fov: number;
}

export interface AiRenderPanelProps {
  ready: boolean;
  /** an export is under way in the studio */
  busy: boolean;
  camera: CameraMode;
  onCamera: (mode: CameraMode, roomIndex: number) => void;
  roomIndex: number;
  rooms: { index: number; name: string; area: number }[];
  readEye: () => EyeParams | null;
  applyEye: (p: EyeParams) => void;
  planBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** renders Image 1 from the studio camera, without any editor overlay */
  capture: () => Promise<Blob>;
  referencePhotos: ReferencePhoto[];
  onError: (msg: string) => void;
}

const OPTIONS_KEY = 'ai-render-options';
const ACK_KEY = 'ai-render-cost-ack';
/** the full prompt as edited by hand (absent = the generated one) */
const PROMPT_KEY = 'ai-render-prompt';
/** everything the panel keeps, all in this browser's localStorage: nothing is stored on the server */
const LOCAL_KEYS = [OPTIONS_KEY, ACK_KEY, PROMPT_KEY, API_KEY_KEY];
/** where a Gemini API key is made (Google AI Studio) */
const GET_KEY_URL = 'https://aistudio.google.com/apikey';

interface SavedOptions {
  lighting: LightingOption;
  material: MaterialOption;
  geometry: GeometryLocks;
  imageSize: ImageSize;
  custom: string;
}

function loadOptions(): SavedOptions {
  const d: SavedOptions = { lighting: 'match', material: 'match', geometry: { ...DEFAULT_PROMPT_OPTIONS.geometry }, imageSize: '2K', custom: '' };
  try {
    const s = JSON.parse(localStorage.getItem(OPTIONS_KEY) || '{}') as Partial<SavedOptions>;
    return {
      lighting: LIGHTING_OPTIONS.includes(s.lighting as LightingOption) ? (s.lighting as LightingOption) : d.lighting,
      material: MATERIAL_OPTIONS.includes(s.material as MaterialOption) ? (s.material as MaterialOption) : d.material,
      geometry: { ...d.geometry, ...(s.geometry ?? {}) },
      imageSize: IMAGE_SIZES.includes(s.imageSize as ImageSize) ? (s.imageSize as ImageSize) : d.imageSize,
      custom: typeof s.custom === 'string' ? s.custom : '',
    };
  } catch {
    return d;
  }
}

const usd = (v: number) => `$${v < 0.1 ? v.toFixed(3) : v.toFixed(2)}`;
const secs = (ms: number) => `${Math.max(0, ms / 1000).toFixed(0)} s`;

export function AiRenderPanel(p: AiRenderPanelProps) {
  const t = useT();
  const [config, setConfig] = useState<AiRenderConfig | null | undefined>(undefined);
  const [opts, setOpts] = useState<SavedOptions>(loadOptions);
  const [ack, setAck] = useState(() => localStorage.getItem(ACK_KEY) === '1');
  const [apiKey, setApiKey] = useState(savedApiKey);
  const [showKey, setShowKey] = useState(false);
  const changeApiKey = (v: string) => {
    setApiKey(v);
    saveApiKey(v.trim());
  };
  const [override, setOverrideState] = useState<string | null>(() => localStorage.getItem(PROMPT_KEY));
  const setOverride = (v: string | null) => {
    setOverrideState(v);
    if (v === null) localStorage.removeItem(PROMPT_KEY);
    else localStorage.setItem(PROMPT_KEY, v);
  };
  const clearLocal = () => {
    if (!confirm(t('ai.local.clearConfirm'))) return;
    for (const k of LOCAL_KEYS) localStorage.removeItem(k);
    setApiKey('');
    setOverrideState(null);
    setAck(false);
    setOpts(loadOptions());
  };
  const [capturing, setCapturing] = useState(false);
  const [drag, setDrag] = useState(false);
  const [eye, setEye] = useState<EyeParams | null>(null);
  const [, tick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const refs = useAiRender((s) => s.refs);
  const jobs = useAiRender((s) => s.jobs);
  const history = useAiRender((s) => s.history);
  const sessionCost = useAiRender((s) => s.sessionCost);

  const checkConfig = () => {
    setConfig(undefined);
    void fetchConfig().then(setConfig);
  };
  useEffect(() => {
    localStorage.removeItem('ai-render-token');
    checkConfig();
    void useAiRender.getState().loadHistory();
  }, []);
  useEffect(() => localStorage.setItem(OPTIONS_KEY, JSON.stringify(opts)), [opts]);

  // elapsed time of running jobs
  const running = jobs.some((j) => j.status === 'running');
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);

  // Eye Level: the sliders follow the studio camera (it can also be dragged in the view)
  useEffect(() => {
    if (p.camera !== 'eye' || !p.ready) return setEye(null);
    setEye(p.readEye());
    const id = setInterval(() => setEye(p.readEye()), 600);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.camera, p.ready, p.roomIndex]);
  const moveEye = (patch: Partial<EyeParams>) => {
    const cur = p.readEye();
    if (!cur) return;
    const next = { ...cur, ...patch };
    p.applyEye(next);
    setEye(next);
  };

  const promptOptions = useMemo(() => ({ ...opts, camera: p.camera, references: refs.length }), [opts, p.camera, refs.length]);
  const prompt = override ?? buildPrompt(promptOptions);
  const price = config ? estimateCost(config.model, opts.imageSize, config.mock) : null;
  const paid = !!config && !config.mock;

  const addFiles = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    const added = await useAiRender.getState().addRefs(images.map((f) => ({ blob: f, name: f.name })));
    if (added < images.length) p.onError(t('ai.refsSkipped', { n: images.length - added, max: MAX_INPUT_IMAGES - 1 }));
  };
  const importReference = async () => {
    const have = new Set(refs.map((r) => r.name));
    const files: { blob: Blob; name: string }[] = [];
    for (const ph of p.referencePhotos) {
      if (have.has(ph.name)) continue;
      const b = await photoBlob(ph.id);
      if (b) files.push({ blob: b, name: ph.name });
    }
    await useAiRender.getState().addRefs(files);
  };

  const generate = async () => {
    if (!config?.enabled || capturing) return;
    if (paid && !apiKey.trim()) return p.onError(t('ai.apiKeyFirst'));
    if (paid && !ack) return p.onError(t('ai.ackFirst'));
    setCapturing(true);
    try {
      const png = await p.capture();
      const source = await compressImage(png, SOURCE_MAX, 0.92);
      const st = useScene.getState().scene;
      useAiRender.getState().run(config, {
        sourcePng: png,
        source,
        refs,
        prompt,
        promptEdited: override !== null,
        options: promptOptions,
        imageSize: opts.imageSize,
        aspect: nearestAspect(source.width, source.height),
        camera: p.camera,
        sceneId: st.id,
        sceneName: st.name,
      });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') p.onError(t('ai.captureFailed', { msg: (e as Error).message }));
    } finally {
      setCapturing(false);
    }
  };

  const geometryKeys: (keyof GeometryLocks)[] = ['layout', 'furniture', 'camera'];
  const roomChoice = p.camera !== 'current' && p.rooms.length > 0;

  return (
    <div className="ai-panel">
      <section>
        <h3>{t('ai.title')}</h3>
        {config === undefined && <p className="muted small">{t('ai.checking')}</p>}
        {config === null && (
          <p className="warn ai-note">
            {t('ai.unreachable')} <button className="small-btn" onClick={checkConfig}>{t('ai.recheck')}</button>
          </p>
        )}
        {config && (
          <div className="ai-config small">
            <span className="mono">{config.model}</span>
            {config.mock && <b className="ai-badge">{t('ai.mock')}</b>}
            {!config.enabled && <p className="warn ai-note">{t('ai.notSetUp.disabled')}</p>}
          </div>
        )}
      </section>

      <section className="ai-local">
        <h3>{t('ai.local')}</h3>
        <label className="studio-field">
          <span>
            {t('ai.apiKey')}
            <b className={paid && !apiKey ? 'ai-need' : 'muted'}>{config?.mock ? t('ai.apiKeyMock') : apiKey ? t('ai.saved') : t('ai.apiKeyNeeded')}</b>
          </span>
          <div className="ai-token">
            <input type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={apiKey} placeholder={t('ai.apiKeyPlaceholder')} onChange={(e) => changeApiKey(e.target.value)} />
            <button className="small-btn" onClick={() => setShowKey(!showKey)} aria-pressed={showKey}>{showKey ? t('ai.hide') : t('ai.show')}</button>
            {apiKey && <button className="small-btn" onClick={() => changeApiKey('')}>{t('ai.clear')}</button>}
          </div>
          <a className="small" href={GET_KEY_URL} target="_blank" rel="noreferrer">{t('ai.apiKeyGet')}</a>
        </label>
        <label className="studio-field">
          <span>{t('ai.custom')}</span>
          <textarea rows={3} value={opts.custom} placeholder={t('ai.customPlaceholder')} onChange={(e) => setOpts({ ...opts, custom: e.target.value })} />
        </label>
        <details className="ai-prompt" open={override !== null || undefined}>
          <summary>{override === null ? t('ai.promptShow') : t('ai.promptEdited')}</summary>
          <textarea rows={12} className="mono" value={prompt} onChange={(e) => setOverride(e.target.value)} />
          {override !== null && <button className="small-btn" onClick={() => setOverride(null)}>{t('ai.promptReset')}</button>}
        </details>
        <p className="muted small">{t('ai.local.note')}</p>
        <button className="small-btn" onClick={clearLocal}>{t('ai.local.clear')}</button>
      </section>

      <section>
        <h3>{t('ai.camera')}</h3>
        <div className="seg studio-seg">
          {(['current', 'eye', 'dollhouse'] as CameraMode[]).map((m) => (
            <button key={m} className={p.camera === m ? 'active' : ''} disabled={!p.ready || p.busy || (m === 'eye' && !p.rooms.length)} title={t(`ai.cameraHint.${m}`)} onClick={() => p.onCamera(m, p.roomIndex)}>
              {t(`ai.cameraMode.${m}`)}
            </button>
          ))}
        </div>
        {roomChoice && (
          <label className="studio-field">
            <span>{t('ai.room')}</span>
            <select value={p.roomIndex} disabled={!p.ready || p.busy} onChange={(e) => p.onCamera(p.camera, +e.target.value)}>
              {p.camera === 'dollhouse' && <option value={-1}>{t('ai.wholeHome')}</option>}
              {p.rooms.map((r) => <option key={r.index} value={r.index}>{r.name} · {r.area.toFixed(1)} m²</option>)}
            </select>
          </label>
        )}
        {p.camera === 'eye' && eye && (
          <div className="ai-eye">
            <EyeSlider label={t('ai.eye.x')} value={eye.x} min={p.planBounds.minX} max={p.planBounds.maxX} step={0.05} unit=" m" onChange={(x) => moveEye({ x })} />
            <EyeSlider label={t('ai.eye.z')} value={eye.z} min={p.planBounds.minZ} max={p.planBounds.maxZ} step={0.05} unit=" m" onChange={(z) => moveEye({ z })} />
            <EyeSlider label={t('ai.eye.height')} value={eye.height} min={0.8} max={2.4} step={0.05} unit=" m" onChange={(height) => moveEye({ height })} />
            <EyeSlider label={t('ai.eye.yaw')} value={eye.yaw} min={-180} max={180} step={1} unit="°" onChange={(yaw) => moveEye({ yaw })} />
            <EyeSlider label={t('ai.eye.pitch')} value={eye.pitch} min={-45} max={45} step={1} unit="°" onChange={(pitch) => moveEye({ pitch })} />
            <EyeSlider label={t('ai.eye.fov')} value={eye.fov} min={35} max={100} step={1} unit="°" onChange={(fov) => moveEye({ fov })} />
            <button className="small-btn" onClick={() => moveEye({ height: 1.6, pitch: 0, fov: 70 })}>{t('ai.eye.reset')}</button>
          </div>
        )}
        <p className="muted small">{t('ai.cameraNote')}</p>
      </section>

      <section>
        <h3>{t('ai.refs', { n: refs.length, max: MAX_INPUT_IMAGES - 1 })}</h3>
        <div
          className={`ai-drop${drag ? ' over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void addFiles([...e.dataTransfer.files]); }}
        >
          {t('ai.dropHint')}
        </div>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
        {refs.length > 0 && (
          <div className="ai-refs">
            {refs.map((r, i) => (
              <figure key={r.id} title={`${r.name} · ${r.width}×${r.height}`}>
                <img src={r.url} alt={r.name} />
                <figcaption>{t('ai.imageN', { n: i + 2 })}</figcaption>
                <button className="ai-x" onClick={() => useAiRender.getState().removeRef(r.id)} aria-label={t('ai.removeRef')}><ToolbarIcon name="close" size={14} /></button>
              </figure>
            ))}
          </div>
        )}
        <div className="studio-row">
          {p.referencePhotos.length > 0 && <button onClick={() => void importReference()} title={t('ai.importRefTitle')}>{t('ai.importRef', { n: p.referencePhotos.length })}</button>}
          {refs.length > 0 && <button onClick={() => useAiRender.getState().clearRefs()}>{t('ai.clearRefs')}</button>}
        </div>
        <p className="muted small">{t('ai.refsNote')}</p>
      </section>

      <section>
        <h3>{t('ai.params')}</h3>
        <label className="studio-field">
          <span>{t('ai.lighting')}</span>
          <select value={opts.lighting} onChange={(e) => setOpts({ ...opts, lighting: e.target.value as LightingOption })}>
            {LIGHTING_OPTIONS.map((l) => <option key={l} value={l}>{t(`ai.lighting.${l}`)}</option>)}
          </select>
        </label>
        <label className="studio-field">
          <span>{t('ai.material')}</span>
          <select value={opts.material} onChange={(e) => setOpts({ ...opts, material: e.target.value as MaterialOption })}>
            {MATERIAL_OPTIONS.map((m) => <option key={m} value={m}>{t(`ai.material.${m}`)}</option>)}
          </select>
        </label>
        <div className="studio-field"><span>{t('ai.geometry')}</span></div>
        {geometryKeys.map((k) => (
          <label key={k} className="check small">
            <input type="checkbox" checked={opts.geometry[k]} onChange={(e) => setOpts({ ...opts, geometry: { ...opts.geometry, [k]: e.target.checked } })} /> {t(`ai.geometry.${k}`)}
          </label>
        ))}
        <div className="studio-field"><span>{t('ai.resolution')}</span></div>
        <div className="seg studio-seg">
          {IMAGE_SIZES.map((s) => (
            <button key={s} className={opts.imageSize === s ? 'active' : ''} onClick={() => setOpts({ ...opts, imageSize: s })}>
              {s}
              {config && OUTPUT_PRICE_USD[config.model] && !config.mock ? <small className="ai-price"> {usd(OUTPUT_PRICE_USD[config.model][s])}</small> : null}
            </button>
          ))}
        </div>
      </section>

      <section>
        {paid && (
          <div className="ai-cost">
            <p className="small">
              {price !== null ? t('ai.costEach', { price: usd(price), size: opts.imageSize }) : t('ai.costUnknown')} {t('ai.costNoFree')}{' '}
              <a href={PRICING_URL} target="_blank" rel="noreferrer">{t('ai.costPage', { date: PRICING_CHECKED })}</a>
            </p>
            {sessionCost > 0 && <p className="small muted">{t('ai.costSession', { total: usd(sessionCost) })}</p>}
            <label className="check small">
              <input type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); localStorage.setItem(ACK_KEY, e.target.checked ? '1' : '0'); }} /> {t('ai.ack')}
            </label>
          </div>
        )}
        <button className="primary ai-go" disabled={!p.ready || p.busy || capturing || !config?.enabled || (paid && (!ack || !apiKey.trim()))} onClick={() => void generate()}>
          {capturing ? t('ai.capturing') : t('ai.generate')}
        </button>
        {history.length > 0 && <button onClick={() => useAiRender.getState().setGalleryOpen(true)}>{t('ai.openGallery', { n: history.length })}</button>}
        {jobs.map((j) => <JobRow key={j.id} job={j} config={config ?? null} />)}
      </section>
    </div>
  );
}

function JobRow({ job, config }: { job: AiJob; config: AiRenderConfig | null }) {
  const t = useT();
  const s = useAiRender.getState();
  const elapsed = (job.finishedAt ?? Date.now()) - job.startedAt;
  return (
    <div className={`ai-job ${job.status}`}>
      <div className="ai-job-head small">
        <b>{t(`ai.job.${job.status}`)}</b>
        <span className="mono">{job.input.imageSize} · {t('ai.refsShort', { n: job.input.refs.length })} · {secs(elapsed)}</span>
      </div>
      {job.status === 'running' && <div className="studio-progress wide ai-indeterminate"><div /></div>}
      {job.error && <p className="small ai-err">{job.error.status ? `${job.error.status} · ` : ''}{job.error.message}{job.error.code === 'no-key' || job.error.code === 'bad-key' || /api key/i.test(job.error.message) ? ` — ${t('ai.errApiKey')}` : job.error.status === 429 ? ` — ${t('ai.errRate')}` : ''}</p>}
      <div className="studio-row">
        {job.status === 'running' && <button className="small-btn" onClick={() => s.cancel(job.id)}>{t('ai.cancel')}</button>}
        {(job.status === 'error' || job.status === 'cancelled') && config?.enabled && <button className="small-btn" onClick={() => s.retry(config, job.id)}>{t('ai.retry')}</button>}
        {job.status === 'done' && job.recordId && <button className="small-btn" onClick={() => { s.select(job.recordId!); s.setGalleryOpen(true); }}>{t('ai.view')}</button>}
        {job.status !== 'running' && <button className="small-btn" onClick={() => s.dismissJob(job.id)}>{t('ai.dismiss')}</button>}
      </div>
    </div>
  );
}

function EyeSlider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="studio-field">
      <span>{label} <b className="mono">{step < 1 ? value.toFixed(2) : Math.round(value)}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}
