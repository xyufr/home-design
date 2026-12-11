import { ToolbarIcon } from '../../components/ToolbarIcons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDateTime, t, useLang } from '../../i18n';
import { useScene } from '../../store/sceneStore';
import { saveProject } from '../../lib/projectIO';
import { itemName } from '../../lib/appliances';
import { BUSY_RETRY_MS, fetchConfig, isBusyError, savedApiKey, saveApiKey, savedVisionModel, saveVisionModel, AiRenderError } from '../../services/aiRender/client';
import { OUTPUT_PRICE_USD, type AiRenderConfig } from '../../services/aiRender/protocol';
import { CLASS_LABEL } from '../materials/types';
import { addPhoto, photoBlob } from '../reference/storage';
import { useReference } from '../reference/store';
import { AI_MAPS, type AiAnalysis, type AiObject, type BindingTarget, type LightPatch, type ReferencePhoto } from '../reference/types';
import { adjustBinding, analyzePhoto, applyAnalysisLight, applyBindings, AUTO_CONFIDENCE, bindingOf, makeBinding, reextract, refineTexture, restoreLight, restoreMaterials, updateObject } from './actions';
import { TEXTURE_SIZES, textureMapBlob, type TextureSize } from './textureSet';

/**
 * AI Enhance (Render Studio panel): room photos → vision analysis → objects
 * matched to the scene → textures extracted in the browser → materials and
 * light on the live 3D scene. Three render modes compare the result with the
 * models' own materials (Standard) and the CC0 library (PBR).
 */

export type EnhanceMode = 'standard' | 'pbr' | 'ai';

import type { EnhanceReport } from '../materials/enhancer';

interface Props {
  ready: boolean;
  engine: { cameraAzimuth: number; windowAzimuths(): number[] } | null;
  getLight: () => LightPatch;
  materialMode: 'original' | 'enhanced';
  onMaterialMode: (m: 'original' | 'enhanced') => void;
  onOpenReference: () => void;
  onError: (msg: string) => void;
  /** the engine's last material report: which parts a binding really reached */
  report?: EnhanceReport | null;
}

const SIZE_KEY = 'ai-enhance-size';
const REFINE_ACK = 'ai-enhance-refine-ack';
const pct = (v: number) => Math.round(v * 100);

/** object URL of a stored blob, revoked when it changes */
function useBlobUrl(load: () => Promise<Blob | undefined>, deps: unknown[]) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    void load().then((b) => {
      if (!alive || !b) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return url;
}

export function currentEnhanceMode(materialMode: 'original' | 'enhanced', enabled: boolean, aiCount: number): EnhanceMode {
  if (materialMode === 'original') return 'standard';
  return enabled && aiCount > 0 ? 'ai' : 'pbr';
}

/** Standard / PBR / AI Enhanced: switches materials only (never the scene) */
export function EnhanceModeSwitch({ materialMode, onMaterialMode, compact }: { materialMode: 'original' | 'enhanced'; onMaterialMode: (m: 'original' | 'enhanced') => void; compact?: boolean }) {
  const ref = useReference((s) => s.state);
  const aiCount = ref.bindings.filter((b) => b.aiObjectId).length;
  const mode = currentEnhanceMode(materialMode, ref.enabled, aiCount);
  const set = (m: EnhanceMode) => {
    onMaterialMode(m === 'standard' ? 'original' : 'enhanced');
    const on = m === 'ai';
    if (m !== 'standard' && useReference.getState().state.enabled !== on) useReference.getState().change((s) => ({ ...s, enabled: on }));
  };
  return (
    <div className="studio-field">
      {!compact && <span>{t('enh.mode')}</span>}
      <div className="seg studio-seg">
        {(['standard', 'pbr', 'ai'] as EnhanceMode[]).map((m) => (
          <button key={m} className={mode === m ? 'active' : ''} disabled={m === 'ai' && !aiCount} title={m === 'ai' && !aiCount ? t('enh.modeNoAi') : t(`enh.modeTitle.${m}`)} onClick={() => set(m)}>
            {t(`enh.mode.${m}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

function PhotoThumb({ photo, active, onClick, onRemove }: { photo: ReferencePhoto; active: boolean; onClick: () => void; onRemove: () => void }) {
  const url = useBlobUrl(() => photoBlob(photo.id), [photo.id]);
  return (
    <figure className={active ? 'active' : ''} onClick={onClick} title={photo.name}>
      {url && <img src={url} alt={photo.name} />}
      <button className="ai-x" onClick={(e) => (e.stopPropagation(), onRemove())} aria-label={t('enh.removePhoto')}><ToolbarIcon name="close" size={14} /></button>
    </figure>
  );
}

function MapThumb({ id, map }: { id: string; map: (typeof AI_MAPS)[number] }) {
  const url = useBlobUrl(() => textureMapBlob(id, map), [id, map]);
  return (
    <figure>
      {url && <img src={url} alt="" />}
      <figcaption>{t(`enh.map.${map}`)}</figcaption>
    </figure>
  );
}

/** the photo with each object's box and sample patch drawn over it */
function PhotoOverlay({ photo, analysis, hover, selected, onPick }: { photo: ReferencePhoto; analysis: AiAnalysis | undefined; hover: string | null; selected: string | null; onPick: (id: string) => void }) {
  const url = useBlobUrl(() => photoBlob(photo.id), [photo.id]);
  const bindings = useReference((s) => s.state.bindings);
  return (
    <div className="enh-photo" style={{ aspectRatio: `${photo.width} / ${photo.height}` }}>
      {url && <img src={url} alt={photo.name} />}
      {analysis && (
        <svg viewBox="0 0 1 1" preserveAspectRatio="none">
          {analysis.objects.map((o) => {
            const on = o.id === hover || o.id === selected;
            const applied = bindings.some((b) => b.aiObjectId === o.id);
            const cls = `${o.match.target ? (applied ? 'applied' : 'matched') : 'none'}${on ? ' on' : ''}`;
            const [x0, y0, x1, y1] = o.box;
            return (
              <g key={o.id} className={cls} onClick={() => onPick(o.id)}>
                <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} vectorEffect="non-scaling-stroke" />
                {o.sample && on && <polygon points={o.sample.map((p) => p.join(',')).join(' ')} vectorEffect="non-scaling-stroke" />}
              </g>
            );
          })}
        </svg>
      )}
      {analysis?.objects.map((o) => (o.id === hover || o.id === selected ? <span key={o.id} className="enh-tag" style={{ left: `${o.box[0] * 100}%`, top: `${o.box[1] * 100}%` }}>{o.name}</span> : null))}
    </div>
  );
}

/** display names of the vision models the Worker offers (Google's model pages) */
const VISION_MODEL_NAMES: Record<string, string> = {
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
};

export default function AiEnhancePanel({ ready, engine, getLight, materialMode, onMaterialMode, onOpenReference, onError, report }: Props) {
  useLang();
  const ref = useReference((s) => s.state);
  const canUndo = useReference((s) => s.past.length > 0);
  const canRedo = useReference((s) => s.future.length > 0);
  const furniture = useScene((s) => s.scene.furniture);
  const [config, setConfig] = useState<AiRenderConfig | null | undefined>(undefined);
  const [apiKey, setApiKey] = useState(savedApiKey);
  const [, setModelTick] = useState(0);
  const [showKey, setShowKey] = useState(false);
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [size, setSize] = useState<TextureSize>(() => (Number(localStorage.getItem(SIZE_KEY)) === 2048 ? 2048 : 1024));
  const [hover, setHover] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ kind: 'analyze' | 'apply' | 'refine' | 'light'; id?: string; at: number; done?: number; total?: number; retry?: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [ack, setAck] = useState(() => localStorage.getItem(REFINE_ACK) === '1');
  const [msg, setMsg] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const c = new AbortController();
    void fetchConfig(c.signal).then(setConfig);
    return () => c.abort();
  }, []);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy]);
  useEffect(() => () => ctrl.current?.abort(), []);

  const photo = ref.photos.find((p) => p.id === photoId) ?? ref.photos[ref.photos.length - 1] ?? null;
  const analysis = photo ? ref.ai.find((a) => a.photoId === photo.id) : undefined;
  const sorted = useMemo(() => [...furniture].sort((a, b) => itemName(a).localeCompare(itemName(b), undefined, { numeric: true })), [furniture]);
  const needKey = !!config && !config.mock && !apiKey.trim();
  const sec = busy ? Math.round((now - busy.at) / 1000) : 0;
  const refinePrice = config ? OUTPUT_PRICE_USD[config.model]?.[size === 2048 ? '2K' : '1K'] : undefined;

  const fail = (e: unknown) => {
    if ((e as Error).name === 'AbortError') return;
    const err = e as AiRenderError;
    onError(`${t('studio.tab.enhance')}: ${isBusyError(err) ? t('enh.err.busy') : err.message}${err.status === 401 || err.status === 403 ? ` — ${t('ai.errApiKey')}` : ''}`);
  };
  const run = async (b: NonNullable<typeof busy>, fn: (signal: AbortSignal) => Promise<void>) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(b);
    setMsg(null);
    try {
      await fn(c.signal);
    } catch (e) {
      fail(e);
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setBusy(null);
      }
    }
  };

  const addFiles = async (files: FileList | File[]) => {
    const list = [...files].filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    const added: ReferencePhoto[] = [];
    for (const f of list) added.push(await addPhoto(f));
    useReference.getState().change((s) => ({ ...s, photos: [...s.photos, ...added] }));
    setPhotoId(added[added.length - 1].id);
  };
  const removePhoto = (p: ReferencePhoto) => {
    if (!confirm(t('enh.removePhotoConfirm', { name: p.name }))) return;
    useReference.getState().change((s) => ({ ...s, photos: s.photos.filter((x) => x.id !== p.id), ai: s.ai.filter((a) => a.photoId !== p.id) }));
    if (photoId === p.id) setPhotoId(null);
  };

  const analyze = () => {
    if (!photo || !config) return;
    void run({ kind: 'analyze', at: Date.now() }, async (signal) => {
      const a = await analyzePhoto(config, photo, note.trim(), signal, (retry) => setBusy((b) => (b ? { ...b, retry } : b)));
      setOpen(null);
      setMsg(a.objects.length ? null : t('enh.noObjects'));
    });
  };

  const photoOf = (o: AiObject) => ref.photos.find((p) => p.id === o.photoId);
  const applyOne = (o: AiObject) => {
    const p = photoOf(o);
    if (!p) return;
    if (!o.match.target) return onError(t('enh.err.notMatched'));
    void run({ kind: 'apply', id: o.id, at: Date.now() }, async () => {
      const b = await makeBinding(o, p, size);
      applyBindings([b]);
    });
  };
  const applyAll = () => {
    const todo = ref.ai.flatMap((a) => a.objects).filter((o) => o.match.target && (o.match.manual || o.match.confidence >= AUTO_CONFIDENCE) && photoOf(o));
    if (!todo.length) return;
    void run({ kind: 'apply', at: Date.now(), done: 0, total: todo.length }, async (signal) => {
      const made = [];
      for (const o of todo) {
        if (signal.aborted) break;
        try {
          made.push(await makeBinding(o, photoOf(o)!, size));
        } catch (e) {
          console.warn('AI Enhance', o.name, e);
        }
        setBusy((b) => (b ? { ...b, done: (b.done ?? 0) + 1 } : b));
      }
      // one undo step for the whole set
      applyBindings(made);
      if (materialMode !== 'enhanced') onMaterialMode('enhanced');
    });
  };
  const retarget = (o: AiObject, value: string) => {
    let target: BindingTarget | null = null;
    if (value === 'floor') target = { kind: 'floor' };
    else if (value === 'walls') target = { kind: 'walls' };
    else if (value.startsWith('f:') || value.startsWith('t:')) target = { kind: 'furniture', id: value.slice(2), slots: value.startsWith('t:') ? 'top' : 'main' };
    updateObject(o.id, (x) => ({ ...x, match: { ...x.match, target, confidence: target ? 1 : 0, manual: true } }));
    const b = bindingOf(useReference.getState().state, o.id);
    if (b) {
      if (target) useReference.getState().change((s) => ({ ...s, bindings: s.bindings.map((x) => (x.aiObjectId === o.id ? { ...x, target, targetManual: true } : x)) }));
      else restoreMaterials([o.id]);
    }
  };
  const refine = (o: AiObject) => {
    const p = photoOf(o);
    if (!p || !config) return;
    void run({ kind: 'refine', id: o.id, at: Date.now() }, (signal) => refineTexture(config, o, p, size, signal));
  };
  const again = (o: AiObject) => {
    const p = photoOf(o);
    if (!p) return;
    void run({ kind: 'apply', id: o.id, at: Date.now() }, () => reextract(o, p, size));
  };
  const applyLight = () => {
    if (!analysis || !photo || !engine) return;
    void run({ kind: 'light', at: Date.now() }, async () => {
      await applyAnalysisLight(analysis, photo, engine, getLight());
    });
  };
  const save = async () => {
    useReference.getState().flush();
    const st = useScene.getState();
    await saveProject(st.scene);
    st.markSaved();
    setMsg(t('enh.saved'));
  };

  const targetValue = (tg: BindingTarget | null) => (!tg ? '' : tg.kind === 'furniture' ? `${tg.slots === 'top' ? 't' : 'f'}:${tg.id}` : tg.kind);
  const aiApplied = ref.bindings.filter((b) => b.aiObjectId).length;
  const readyToApply = ref.ai.flatMap((a) => a.objects).filter((o) => o.match.target && (o.match.manual || o.match.confidence >= AUTO_CONFIDENCE)).length;

  return (
    <div className="ai-panel enh-panel">
      <section>
        <p className="muted small studio-first-line">{t('enh.intro')}</p>
        <EnhanceModeSwitch materialMode={materialMode} onMaterialMode={onMaterialMode} />
      </section>

      <section>
        <h3>{t('enh.api')}</h3>
        {config === undefined ? (
          <div className="muted small">{t('ai.checking')}</div>
        ) : !config ? (
          <div className="ai-note ai-cost small">{t('ai.unreachable')}</div>
        ) : (
          <>
            {config.visionModels && config.visionModels.length > 1 && !config.mock ? (
              <label className="studio-field">
                <span>{t('enh.model')}</span>
                <select
                  value={savedVisionModel(config)}
                  disabled={busy?.kind === 'analyze'}
                  onChange={(e) => {
                    saveVisionModel(e.target.value);
                    setModelTick((n) => n + 1);
                  }}
                >
                  {config.visionModels.map((m) => (
                    <option key={m} value={m}>
                      {VISION_MODEL_NAMES[m] ? `${VISION_MODEL_NAMES[m]} (${m})` : m}
                      {m === config.visionModel ? ` · ${t('enh.modelDefault')}` : ''}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="ai-config small">
                <code>{config.visionModel ?? 'gemini-3.8-flash'}</code>
                {config.mock && <b className="ai-badge">{t('ai.mock')}</b>}
              </div>
            )}
            <p className="muted small">{config.mock ? t('enh.apiMock') : t('enh.apiFree', { model: savedVisionModel(config) })}</p>
            {!config.mock && (
              <label className="studio-field">
                <span>
                  {t('enh.keyShared')} {apiKey ? <b className="ai-badge">{t('ai.saved')}</b> : null}
                </span>
                <div className="ai-token">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t('ai.apiKeyPlaceholder')}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      saveApiKey(e.target.value.trim());
                    }}
                  />
                  <button onClick={() => setShowKey((v) => !v)}>{showKey ? t('ai.hide') : t('ai.show')}</button>
                </div>
                <a className="small" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">{t('ai.apiKeyGet')}</a>
              </label>
            )}
          </>
        )}
      </section>

      <section>
        <h3>{t('enh.photos')}</h3>
        <div
          className={`ai-drop${over ? ' over' : ''}`}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void addFiles(e.dataTransfer.files);
          }}
        >
          {t('enh.drop')}
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => (e.target.files && void addFiles(e.target.files), (e.target.value = ''))} />
        </div>
        {ref.photos.length > 0 && (
          <div className="ai-refs enh-thumbs">
            {ref.photos.map((p) => (
              <PhotoThumb key={p.id} photo={p} active={p.id === photo?.id} onClick={() => setPhotoId(p.id)} onRemove={() => removePhoto(p)} />
            ))}
          </div>
        )}
        {photo && (
          <>
            <PhotoOverlay photo={photo} analysis={analysis} hover={hover} selected={open} onPick={(id) => setOpen(id)} />
            <label className="studio-field">
              <span>{t('enh.note')}</span>
              <input className="enh-input" value={note} placeholder={t('enh.notePlaceholder')} onChange={(e) => setNote(e.target.value)} />
            </label>
            {busy?.kind === 'analyze' ? (
              <div className="studio-row">
                <span className="ai-running small">{busy.retry ? t('enh.busyRetry', { n: busy.retry, max: BUSY_RETRY_MS.length, sec }) : t('enh.analyzing', { sec })}</span>
                <button onClick={() => ctrl.current?.abort()}>{t('enh.cancel')}</button>
              </div>
            ) : (
              <button className="primary ai-go" disabled={!ready || !config || needKey || !!busy} title={needKey ? t('enh.keyFirst') : undefined} onClick={analyze}>
                {analysis ? t('enh.analyzeAgain') : t('enh.analyze')}
              </button>
            )}
          </>
        )}
        {msg && <div className="muted small">{msg}</div>}
      </section>

      {analysis && (
        <section>
          <h3>{t('enh.objects', { n: analysis.objects.length })}</h3>
          <div className="muted small">
            {t('enh.summary', { model: analysis.model, when: formatDateTime(analysis.at) })}
            {analysis.summary ? ` — ${analysis.summary}` : ''}
          </div>
          <div className="studio-field">
            <span>{t('enh.textureSize')}</span>
            <div className="seg studio-seg">
              {TEXTURE_SIZES.map((s) => (
                <button key={s} className={size === s ? 'active' : ''} onClick={() => (setSize(s), localStorage.setItem(SIZE_KEY, String(s)))}>
                  {s} × {s}
                </button>
              ))}
            </div>
          </div>
          <ul className="enh-list">
            {analysis.objects.map((o) => {
              const b = ref.bindings.find((x) => x.aiObjectId === o.id);
              // applied, but the engine found no part of the model to put it on
              const item = b?.target.kind === 'furniture' && report ? report.items.find((i) => i.id === (b.target as { id: string }).id) : undefined;
              const missed = !!item && !item.slots.some((x) => x.reference);
              const status = b ? (missed ? 'missed' : 'applied') : !o.match.target ? 'none' : o.match.manual || o.match.confidence >= AUTO_CONFIDENCE ? 'matched' : 'confirm';
              const mine = busy?.id === o.id;
              const expanded = open === o.id;
              return (
                <li key={o.id} className={`enh-obj ${status}${expanded ? ' open' : ''}`} onMouseEnter={() => setHover(o.id)} onMouseLeave={() => setHover(null)}>
                  <div className="enh-obj-head" onClick={() => setOpen(expanded ? null : o.id)}>
                    <span className="enh-swatch" style={{ background: o.material.color }} />
                    <span className="enh-name">
                      <b>{o.name}</b>
                      <small className="muted">
                        {t('enh.material', { cls: CLASS_LABEL[o.material.cls], pattern: t(`enh.pattern.${o.material.pattern}`) })} · {t('enh.conf', { pct: pct(o.confidence) })}
                      </small>
                    </span>
                    <span className={`enh-chip ${status}`} title={status === 'missed' ? t(o.material.cls === 'glass' ? 'enh.missedGlass' : 'enh.missedTitle') : undefined}>{status === 'missed' ? t('enh.missed') : status === 'applied' ? t('enh.applied') : status === 'none' ? t('enh.notMatched') : status === 'confirm' ? t('enh.confirm') : t('enh.matched', { pct: pct(o.match.confidence) })}</span>
                  </div>
                  <div className="enh-row">
                    <select value={targetValue(o.match.target)} onChange={(e) => retarget(o, e.target.value)} aria-label={t('enh.target')} title={o.match.reason}>
                      <option value="">{t('enh.target.none')}</option>
                      <option value="floor">{t('enh.target.floor')}</option>
                      <option value="walls">{t('enh.target.walls')}</option>
                      {sorted.map((f) => (
                        <option key={f.id} value={`f:${f.id}`}>{itemName(f)}</option>
                      ))}
                      {o.category === 'countertop' || o.match.target?.kind === 'furniture' && o.match.target.slots === 'top'
                        ? sorted.map((f) => <option key={`t${f.id}`} value={`t:${f.id}`}>{t('enh.target.top', { name: itemName(f) })}</option>)
                        : null}
                    </select>
                    {b ? (
                      <button onClick={() => restoreMaterials([o.id])} disabled={!!busy}>{t('enh.restore')}</button>
                    ) : (
                      <button className="primary" onClick={() => applyOne(o)} disabled={!o.match.target || !!busy || !ready}>{mine ? '…' : t('enh.apply')}</button>
                    )}
                  </div>
                  {expanded && b && (
                    <div className="enh-detail">
                      {b.texture ? (
                        <>
                          <div className="small muted">{t('enh.preview')} · {b.texture.size}² {b.texture.refined ? `· ${t('enh.refined')}` : ''}</div>
                          <div className="enh-maps">
                            {(['color', 'normal', 'roughness', 'ao'] as const).map((m) => <MapThumb key={m} id={b.texture!.id} map={m} />)}
                          </div>
                          {b.texture.sourcePx !== undefined && b.texture.sourcePx < 200 && !b.texture.refined && <div className="ai-note ai-cost small">{t('enh.lowDetail', { px: b.texture.sourcePx })}</div>}
                        </>
                      ) : (
                        <div className="muted small">{t('enh.noTexture')}</div>
                      )}
                      <div className="small muted">{t('enh.params')}</div>
                      <Range label={t('enh.roughness')} value={b.adjust?.roughness ?? o.material.roughness} min={0.02} max={1} onChange={(v) => adjustBinding(o.id, { roughness: v })} />
                      <Range label={t('enh.metalness')} value={b.adjust?.metalness ?? o.material.metalness} min={0} max={1} onChange={(v) => adjustBinding(o.id, { metalness: v })} />
                      <Range label={t('enh.opacity')} value={b.adjust?.opacity ?? o.material.opacity} min={0.05} max={1} onChange={(v) => adjustBinding(o.id, { opacity: v })} />
                      {b.texture && <Range label={t('enh.normal')} value={b.adjust?.normalStrength ?? 1} min={0} max={2} onChange={(v) => adjustBinding(o.id, { normalStrength: v })} />}
                      {b.texture && <Range label={t('enh.tile')} value={b.adjust?.tileScale ?? 1} min={0.25} max={4} onChange={(v) => adjustBinding(o.id, { tileScale: v })} />}
                      <div className="enh-row">
                        <label className="small">
                          {t('enh.tint')} <input type="color" value={b.adjust?.tint ?? '#ffffff'} onChange={(e) => adjustBinding(o.id, { tint: e.target.value })} />
                        </label>
                        {b.adjust?.tint && <button onClick={() => adjustBinding(o.id, { tint: undefined })}>{t('enh.tintReset')}</button>}
                      </div>
                      {o.material.cls !== 'glass' && (
                        <>
                          <div className="enh-row">
                            <button onClick={() => again(o)} disabled={!!busy}>{t('enh.reextract')}</button>
                          </div>
                          {config && (
                            <div className={config.mock ? '' : 'ai-cost'}>
                              {!config.mock && (
                                <label className="check small">
                                  <input type="checkbox" checked={ack} onChange={(e) => (setAck(e.target.checked), localStorage.setItem(REFINE_ACK, e.target.checked ? '1' : '0'))} />
                                  {t('enh.refineAck')}
                                </label>
                              )}
                              {busy?.kind === 'refine' && mine ? (
                                <div className="studio-row">
                                  <span className="ai-running small">{t('enh.refining', { sec })}</span>
                                  <button onClick={() => ctrl.current?.abort()}>{t('enh.cancel')}</button>
                                </div>
                              ) : (
                                <button title={t('enh.refineTitle')} disabled={!!busy || (!config.mock && (!ack || needKey))} onClick={() => refine(o)}>
                                  {t('enh.refine', { price: config.mock ? '0' : (refinePrice ?? 0).toFixed(3) })}
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(ref.ai.length > 0 || aiApplied > 0) && (
        <section>
          {busy?.kind === 'apply' && busy.total ? (
            <div className="studio-row">
              <span className="ai-running small">{t('enh.applying', { done: busy.done ?? 0, total: busy.total })}</span>
              <button onClick={() => ctrl.current?.abort()}>{t('enh.cancel')}</button>
            </div>
          ) : (
            <button className="primary ai-go" disabled={!ready || !!busy || !readyToApply} title={t('enh.applyAllTitle')} onClick={applyAll}>
              {t('enh.applyAll')} ({readyToApply})
            </button>
          )}
          {aiApplied && currentEnhanceMode(materialMode, ref.enabled, aiApplied) !== 'ai' && (
            <div className="ai-note ai-cost small">
              {t('enh.modeOff')}{' '}
              <button
                className="link"
                onClick={() => {
                  onMaterialMode('enhanced');
                  if (!useReference.getState().state.enabled) useReference.getState().change((s) => ({ ...s, enabled: true }));
                }}
              >
                {t('enh.modeOn')}
              </button>
            </div>
          )}
          {ref.ai.flatMap((a) => a.objects).some((o) => o.material.pattern === 'plain' && ref.bindings.some((x) => x.aiObjectId === o.id)) && <p className="muted small">{t('enh.plainNote')}</p>}
          <div className="studio-row">
            <button disabled={!aiApplied || !!busy} title={t('enh.restoreAllTitle')} onClick={() => restoreMaterials()}>{t('enh.restoreAll')}</button>
            <button onClick={() => useReference.getState().undo()} disabled={!canUndo || !!busy}>{t('enh.undo')}</button>
            <button onClick={() => useReference.getState().redo()} disabled={!canRedo || !!busy}>{t('enh.redo')}</button>
          </div>
        </section>
      )}

      {analysis?.lighting && (
        <section>
          <h3>{t('enh.light')}</h3>
          <div className="muted small">
            {t('enh.lightInfo', { k: Math.round(analysis.lighting.kelvin), sun: analysis.lighting.directSun ? t('enh.sun') : t('enh.noSun'), soft: analysis.lighting.softness.toFixed(2) })}
            {analysis.lighting.description ? ` — ${analysis.lighting.description}` : ''}
          </div>
          {ref.lightApplied && <div className="muted small">{t('enh.lightApplied')}</div>}
          <div className="studio-row">
            <button onClick={applyLight} disabled={!ready || !engine || !!busy}>{t('enh.lightApply')}</button>
            <button onClick={restoreLight} disabled={!ref.lightApplied || !!busy}>{t('enh.lightRestore')}</button>
          </div>
        </section>
      )}

      <section>
        <div className="studio-row">
          <button className="primary" onClick={() => void save()}>{t('enh.save')}</button>
          <button onClick={onOpenReference} disabled={!ready}>{t('enh.openRef')}</button>
        </div>
        <p className="muted small">{t('enh.hint')}</p>
      </section>
    </div>
  );

}

function Range({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="enh-range small">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{value.toFixed(2)}</output>
    </label>
  );
}
