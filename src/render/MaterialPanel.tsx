import { useEffect, useMemo, useState } from 'react';
import type { EnhanceReport, ItemReport } from './materials/enhancer';
import { clearLocalMaps, importLocalMaps, loadLibrary, localMaterialIds, type MapKind } from './materials/library';
import { CLASS_LABEL, type EnhanceSettings, type Library, type MaterialClass } from './materials/types';
import type { DeviceProfile } from './device';
import { useT } from '../i18n';
import { useScene } from '../store/sceneStore';
import { itemName } from '../lib/appliances';
import { reasonText } from './materials/classify';

/**
 * Render Studio's 材质 section: original / enhanced, the engine's sliders,
 * what each furniture item's material slots became, and a per-slot choice.
 */
const SIZES: EnhanceSettings['textureSize'][] = ['auto', 512, 1024, 2048, 4096];
const TIER_SIZE = { high: 2048, medium: 1024, low: 512 } as const;

export function MaterialPanel({
  value,
  onChange,
  report,
  device,
  busy,
  onChoose,
  onLocalMaps,
}: {
  value: EnhanceSettings;
  onChange: (p: Partial<EnhanceSettings>) => void;
  report: EnhanceReport | null;
  device: DeviceProfile | null;
  busy: boolean;
  /** a slot's choice: library id, 'original', or undefined for automatic */
  onChoose: (itemId: string, slot: number, choice: string | undefined) => void;
  onLocalMaps: () => void;
}) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState<string[]>([]);
  const [importId, setImportId] = useState('');
  const [libError, setLibError] = useState<string | null>(null);
  useEffect(() => {
    loadLibrary().then(setLibrary, (e) => setLibError(String((e as Error).message ?? e)));
    localMaterialIds().then(setLocal);
  }, []);
  const groups = useMemo(() => {
    const g = new Map<MaterialClass, { id: string; label: string }[]>();
    for (const m of library?.materials ?? []) {
      if (!g.has(m.class)) g.set(m.class, []);
      g.get(m.class)!.push({ id: m.id, label: m.label });
    }
    return g;
  }, [library]);
  const t = useT();
  const label = (id: string) => (id === 'original' ? t('mat.originalMaterial') : library?.materials.find((m) => m.id === id)?.label ?? id);
  const enhanced = value.mode === 'enhanced';
  const autoSize = device ? TIER_SIZE[device.tier] : 1024;
  const c = report?.counts;

  const importFiles = async (files: FileList | null) => {
    if (!files?.length || !importId) return;
    const pick: Partial<Record<MapKind, File>> = {};
    for (const f of Array.from(files)) {
      const n = f.name.toLowerCase();
      if (/normal|nor_gl|nrm|_n\./.test(n)) pick.normal = f;
      else if (/rough|_r\./.test(n)) pick.roughness = f;
      else if (/color|colour|albedo|diff|basecolor|base_color|_d\./.test(n)) pick.color = f;
    }
    if (!pick.color && !pick.normal && !pick.roughness) return setLibError(t('mat.badFileNames'));
    await importLocalMaps(importId, pick);
    setLocal(await localMaterialIds());
    onLocalMaps();
  };

  return (
    <section>
      <h3>{t('mat.title')}</h3>
      <div className="seg studio-seg">
        <button className={!enhanced ? 'active' : ''} onClick={() => onChange({ mode: 'original' })} title={t('mat.originalTitle')}>{t('studio.base.original')}</button>
        <button className={enhanced ? 'active' : ''} onClick={() => onChange({ mode: 'enhanced' })} title={t('mat.enhancedTitle')}>{t('studio.right.original')}</button>
      </div>
      {libError && <div className="warn">{libError}</div>}
      <Slider label={t('mat.strength')} value={value.strength} min={0} max={1} step={0.05} disabled={!enhanced} onChange={(v) => onChange({ strength: v })} />
      <Slider label={t('mat.normalStrength')} value={value.normalStrength} min={0} max={2} step={0.05} disabled={!enhanced} onChange={(v) => onChange({ normalStrength: v })} />
      <Slider label={t('mat.roughness')} value={value.roughnessOffset} min={-0.3} max={0.3} step={0.01} disabled={!enhanced} onChange={(v) => onChange({ roughnessOffset: v })} />
      <label className="check" title={t('mat.bevelTitle')}>
        <input type="checkbox" checked={value.bevel} disabled={!enhanced} onChange={(e) => onChange({ bevel: e.target.checked })} />{t('mat.bevel')}
      </label>
      <label className="studio-field">
        <span>{t('mat.textureLimit')}</span>
        <select value={String(value.textureSize)} disabled={!enhanced} onChange={(e) => onChange({ textureSize: e.target.value === 'auto' ? 'auto' : (+e.target.value as EnhanceSettings['textureSize']) })}>
          {SIZES.map((s) => <option key={String(s)} value={String(s)}>{s === 'auto' ? t('mat.autoSize', { px: autoSize }) : `${s}px`}</option>)}
        </select>
      </label>
      {report && (
        <div className="muted small">
          {busy ? t('mat.busy') : t('mat.counts', { n: report.items.length, bake: c!.bake, tiled: c!.tiled, params: c!.params, glass: c!.glass, original: c!.original })}
          <br />
          {t('mat.timing', { s: (report.ms / 1000).toFixed(1), mb: report.textureMB.toFixed(0) })}
          {report.library.length > 0 && t('mat.library', { n: report.library.length, from: report.library.some((l) => l.from === 'site') ? t('mat.fromSite') : t('mat.fromCache') })}
        </div>
      )}
      {report?.errors.map((e, i) => <div key={i} className="warn">{e}</div>)}
      {report && report.items.length > 0 && (
        <button className="small-btn" onClick={() => setOpen(!open)}>{open ? t('mat.hideList') : t('mat.showList', { n: report.items.length })}</button>
      )}
      {open && report && (
        <div className="studio-materials">
          {report.items.map((it) => <ItemRow key={it.id} item={it} groups={groups} label={label} onChoose={onChoose} />)}
        </div>
      )}
      <details className="studio-details">
        <summary>{t('mat.importTitle')}</summary>
        <div className="muted small">{t('mat.importNote')}</div>
        <label className="studio-field">
          <span>{t('mat.replace')}</span>
          <select value={importId} onChange={(e) => setImportId(e.target.value)}>
            <option value="">{t('mat.chooseMaterial')}</option>
            {[...groups].map(([cls, list]) => (
              <optgroup key={cls} label={CLASS_LABEL[cls]}>
                {list.filter((m) => !m.id.startsWith('glass')).map((m) => <option key={m.id} value={m.id}>{m.label}{local.includes(m.id) ? t('mat.local') : ''}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className={`btn studio-file${importId ? '' : ' disabled'}`}>
          {t('mat.chooseFiles')}
          <input type="file" accept="image/*" multiple hidden disabled={!importId} onChange={(e) => { void importFiles(e.target.files); e.target.value = ''; }} />
        </label>
        {local.length > 0 && (
          <div className="muted small">
            {t('mat.localReplaced')}{local.map((id) => (
              <button key={id} className="small-btn" title={t('mat.removeLocal')} onClick={async () => { await clearLocalMaps(id); setLocal(await localMaterialIds()); onLocalMaps(); }}>{label(id)} ×</button>
            ))}
          </div>
        )}
      </details>
    </section>
  );
}

function ItemRow({ item, groups, label, onChoose }: { item: ItemReport; groups: Map<MaterialClass, { id: string; label: string }[]>; label: (id: string) => string; onChoose: (itemId: string, slot: number, choice: string | undefined) => void }) {
  const t = useT();
  // built-in items keep their stored (Chinese) name for classification; show it in the UI language
  const placed = useScene((s) => s.scene.furniture.find((f) => f.id === item.id));
  return (
    <div className="studio-item">
      <div className="studio-item-name" title={`${item.type}${item.variant ? ` · ${item.variant}` : ''}`}>
        {placed ? itemName(placed) : item.name} <span className="muted">{item.type}{item.variant ? ` · ${item.variant}` : ''}</span>
      </div>
      {item.slots.map((s) => (
        <label key={s.index} className="studio-field">
          <span>
            {item.slots.length > 1 ? t('mat.part', { n: s.index + 1, pct: Math.round(s.areaShare * 100) }) : t('mat.slot')}
            <b className="muted">{t(`mat.strategy.${s.strategy}`)}{s.size ? ` ${s.size}px` : ''}{s.legs ? t('mat.legsKept', { n: s.legs }) : ''}</b>
          </span>
          <select value={s.override ?? ''} onChange={(e) => onChoose(item.id, s.index, e.target.value || undefined)} title={t('mat.autoTitle', { reason: reasonText(s.auto.reason), confidence: t(`mat.conf.${s.auto.confidence}`) })}>
            <option value="">{t('mat.auto', { choice: s.auto.confidence === 'low' ? t('mat.autoOriginal', { reason: reasonText(s.auto.reason) }) : label(s.auto.choice) })}</option>
            <option value="original">{t('mat.keepOriginal')}</option>
            {[...groups].map(([cls, list]) => (
              <optgroup key={cls} label={CLASS_LABEL[cls]}>
                {list.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function Slider({ label, value, min, max, step, disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label className="studio-field">
      <span>{label} <b className="mono">{value.toFixed(2)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}
