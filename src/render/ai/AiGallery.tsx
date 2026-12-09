import { useEffect, useRef, useState } from 'react';
import { formatDateTime, useT } from '../../i18n';
import type { AiRenderConfig } from '../../services/aiRender/protocol';
import { fetchConfig } from '../../services/aiRender/client';
import { recordBlob, useAiRender, type AiRecord } from './store';

/**
 * AI Render Gallery: the selected result as AI render, Original 3D Render,
 * reference photos, or a before / after slider; full screen, PNG / WebP
 * download, regenerate, and the history strip. Shown over the studio view.
 */

type GalleryView = 'ai' | 'compare' | 'original' | 'refs';
const VIEWS: GalleryView[] = ['ai', 'compare', 'original', 'refs'];

interface Urls {
  id: string;
  result: string;
  source: string | null;
  refs: string[];
}

async function convert(blob: Blob, type: 'image/png' | 'image/webp'): Promise<Blob> {
  if (blob.type === type) return blob;
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c.convertToBlob({ type, quality: 0.95 });
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const fileBase = (r: AiRecord) => `${r.sceneName.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'room'}-ai-${r.imageSize}-${r.id}`;

export function AiGallery({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [config, setConfig] = useState<AiRenderConfig | null>(null);
  useEffect(() => void fetchConfig().then(setConfig), []);
  const history = useAiRender((s) => s.history);
  const selected = useAiRender((s) => s.selected);
  const running = useAiRender((s) => s.jobs.filter((j) => j.status === 'running').length);
  const [view, setView] = useState<GalleryView>('ai');
  const [split, setSplit] = useState(0.5);
  const [urls, setUrls] = useState<Urls | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const record = history.find((r) => r.id === selected) ?? history[0] ?? null;

  // full-size images of the shown record
  useEffect(() => {
    if (!record) return setUrls(null);
    let alive = true;
    const made: string[] = [];
    const url = (b: Blob | undefined) => {
      if (!b) return null;
      const u = URL.createObjectURL(b);
      made.push(u);
      return u;
    };
    (async () => {
      const result = url(await recordBlob(record.id, 'result'));
      const source = url(await recordBlob(record.id, 'source'));
      const refs: string[] = [];
      for (let i = 0; i < record.refCount; i++) {
        const u = url(await recordBlob(record.id, `ref${i}`));
        if (u) refs.push(u);
      }
      if (alive && result) setUrls({ id: record.id, result, source, refs });
    })();
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [record?.id]);

  // history thumbnails (the result images themselves; the browser scales them)
  useEffect(() => {
    let alive = true;
    const made: Record<string, string> = {};
    (async () => {
      for (const r of history) {
        const b = await recordBlob(r.id, 'result');
        if (b) made[r.id] = URL.createObjectURL(b);
      }
      if (alive) setThumbs(made);
    })();
    return () => {
      alive = false;
      Object.values(made).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [history]);

  const dragSplit = (e: React.PointerEvent) => {
    const el = (e.currentTarget as HTMLElement).parentElement!;
    const rect = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => setSplit(Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    move(e.nativeEvent);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  };

  const save = async (type: 'image/png' | 'image/webp') => {
    if (!record) return;
    const b = await recordBlob(record.id, 'result');
    if (b) download(await convert(b, type), `${fileBase(record)}.${type === 'image/png' ? 'png' : 'webp'}`);
  };
  const regenerate = async () => {
    if (!record || !config?.enabled) return;
    const id = await useAiRender.getState().regenerate(config, record.id);
    setMsg(id ? t('ai.regenStarted') : t('ai.regenMissing'));
  };
  const fullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  return (
    <div className="ai-gallery">
      <header className="ai-gallery-bar">
        <strong>{t('ai.gallery')}</strong>
        <div className="seg">
          {VIEWS.map((v) => (
            <button key={v} className={view === v ? 'active' : ''} disabled={!record || (v === 'refs' && !record.refCount) || ((v === 'compare' || v === 'original') && !urls?.source)} onClick={() => setView(v)}>
              {t(`ai.gview.${v}`)}
            </button>
          ))}
        </div>
        <div className="spacer" />
        {running > 0 && <span className="small ai-running">{t('ai.runningN', { n: running })}</span>}
        <button disabled={!record} onClick={fullscreen} title={t('ai.fullscreenTitle')}>{t('ai.fullscreen')}</button>
        <button disabled={!record} onClick={() => void save('image/png')}>PNG</button>
        <button disabled={!record} onClick={() => void save('image/webp')}>WebP</button>
        <button disabled={!record || !config?.enabled} onClick={() => void regenerate()} title={t('ai.regenerateTitle')}>{t('ai.regenerate')}</button>
        <button disabled={!record} onClick={() => record && confirm(t('ai.deleteConfirm')) && void useAiRender.getState().remove(record.id)}>{t('ai.delete')}</button>
        <button onClick={onClose} title="Esc">{t('ai.closeGallery')}</button>
      </header>

      <div className="ai-stage" ref={stageRef} onDoubleClick={fullscreen}>
        {!record && <p className="muted">{t('ai.galleryEmpty')}</p>}
        {record && urls?.id === record.id && (
          <>
            {view === 'ai' && <img src={urls.result} alt={t('ai.gview.ai')} />}
            {view === 'original' && urls.source && <img src={urls.source} alt={t('ai.gview.original')} />}
            {view === 'refs' && (
              <div className="ai-refgrid">
                {urls.refs.map((u, i) => (
                  <figure key={u}>
                    <img src={u} alt="" />
                    <figcaption>{t('ai.imageN', { n: i + 2 })}</figcaption>
                  </figure>
                ))}
              </div>
            )}
            {view === 'compare' && urls.source && (
              <div className="ai-compare" style={{ aspectRatio: `${record.source.width} / ${record.source.height}` }}>
                <img src={urls.result} alt="" />
                <img src={urls.source} alt="" style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }} />
                <span className="tag left">{t('ai.gview.original')}</span>
                <span className="tag right">{t('ai.gview.ai')}</span>
                <div className="ai-handle" style={{ left: `${split * 100}%` }} onPointerDown={dragSplit} />
              </div>
            )}
          </>
        )}
      </div>

      {record && (
        <p className="ai-meta small">
          <span className="mono">{record.mock ? t('ai.mock') : record.model}</span> · {record.imageSize} · {record.aspect} · {t(`ai.cameraMode.${record.camera}`)} · {t(`ai.lighting.${record.options.lighting}`)} · {t(`ai.material.${record.options.material}`)} · {t('ai.refsShort', { n: record.refCount })} · {record.seconds.toFixed(1)} s · {formatDateTime(record.createdAt)}
          {record.promptEdited ? ` · ${t('ai.promptEdited')}` : ''}
          {record.note ? <span className="muted"> — {record.note.slice(0, 200)}</span> : null}
          {msg && <b> · {msg}</b>}
        </p>
      )}

      {history.length > 0 && (
        <div className="ai-strip" role="listbox" aria-label={t('ai.history')}>
          {history.map((r) => (
            <button key={r.id} role="option" aria-selected={r.id === record?.id} className={r.id === record?.id ? 'active' : ''} onClick={() => { useAiRender.getState().select(r.id); setMsg(null); }} title={`${r.sceneName} · ${formatDateTime(r.createdAt)}`}>
              {thumbs[r.id] ? <img src={thumbs[r.id]} alt="" /> : <span className="muted small">…</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
