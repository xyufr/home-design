import { useEffect, useMemo, useState } from 'react';
import type { EnhanceReport, ItemReport } from './materials/enhancer';
import { clearLocalMaps, importLocalMaps, loadLibrary, localMaterialIds, type MapKind } from './materials/library';
import { CLASS_LABEL, type EnhanceSettings, type Library, type MaterialClass } from './materials/types';
import type { DeviceProfile } from './device';

/**
 * Render Studio's 材质 section: original / enhanced, the engine's sliders,
 * what each furniture item's material slots became, and a per-slot choice.
 */
const STRATEGY: Record<string, string> = { bake: '烘焙', tiled: '平铺', params: '参数', glass: '玻璃', original: '原始' };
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
  const label = (id: string) => (id === 'original' ? '原始材质' : library?.materials.find((m) => m.id === id)?.label ?? id);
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
    if (!pick.color && !pick.normal && !pick.roughness) return setLibError('文件名需包含 color / normal / roughness 等关键字');
    await importLocalMaps(importId, pick);
    setLocal(await localMaterialIds());
    onLocalMaps();
  };

  return (
    <section>
      <h3>材质</h3>
      <div className="seg studio-seg">
        <button className={!enhanced ? 'active' : ''} onClick={() => onChange({ mode: 'original' })} title="IKEA 模型自带的材质，不做任何修改">Original Material</button>
        <button className={enhanced ? 'active' : ''} onClick={() => onChange({ mode: 'enhanced' })} title="CC0 PBR 材质增强：布纹、木纹、粗糙度、Sheen、Clearcoat、玻璃">Enhanced Material</button>
      </div>
      {libError && <div className="warn">{libError}</div>}
      <Slider label="材质增强强度" value={value.strength} min={0} max={1} step={0.05} disabled={!enhanced} onChange={(v) => onChange({ strength: v })} />
      <Slider label="Normal Map 强度" value={value.normalStrength} min={0} max={2} step={0.05} disabled={!enhanced} onChange={(v) => onChange({ normalStrength: v })} />
      <Slider label="粗糙度调整" value={value.roughnessOffset} min={-0.3} max={0.3} step={0.01} disabled={!enhanced} onChange={(v) => onChange({ roughnessOffset: v })} />
      <label className="check" title="在缺少倒角的锐利边缘烘焙约 2 mm 的圆角高光（只改法线贴图，不改尺寸与几何）">
        <input type="checkbox" checked={value.bevel} disabled={!enhanced} onChange={(e) => onChange({ bevel: e.target.checked })} />边缘倒角高光（Bevel）
      </label>
      <label className="studio-field">
        <span>烘焙纹理上限</span>
        <select value={String(value.textureSize)} disabled={!enhanced} onChange={(e) => onChange({ textureSize: e.target.value === 'auto' ? 'auto' : (+e.target.value as EnhanceSettings['textureSize']) })}>
          {SIZES.map((s) => <option key={String(s)} value={String(s)}>{s === 'auto' ? `自动（本机 ${autoSize}px）` : `${s}px`}</option>)}
        </select>
      </label>
      {report && (
        <div className="muted small">
          {busy ? '材质处理中…' : `${report.items.length} 件家具 · 烘焙 ${c!.bake} · 平铺 ${c!.tiled} · 参数 ${c!.params} · 玻璃 ${c!.glass} · 原始 ${c!.original}`}
          <br />
          {`用时 ${(report.ms / 1000).toFixed(1)} s · 增强纹理 ≈ ${report.textureMB.toFixed(0)} MB`}
          {report.library.length > 0 && ` · 材质库 ${report.library.length} 种（${report.library.some((l) => l.from === 'site') ? '已下载并缓存' : '来自 IndexedDB 缓存'}）`}
        </div>
      )}
      {report?.errors.map((e, i) => <div key={i} className="warn">{e}</div>)}
      {report && report.items.length > 0 && (
        <button className="small-btn" onClick={() => setOpen(!open)}>{open ? '收起家具材质列表' : `家具材质（${report.items.length}）…`}</button>
      )}
      {open && report && (
        <div className="studio-materials">
          {report.items.map((it) => <ItemRow key={it.id} item={it} groups={groups} label={label} onChoose={onChoose} />)}
        </div>
      )}
      <details className="studio-details">
        <summary>导入本地 PBR 贴图（免费额度不足时）</summary>
        <div className="muted small">替换材质库中的一种材质：一次选择颜色 / 法线（OpenGL）/ 粗糙度三张图，按文件名识别。贴图保存在本机 IndexedDB，不上传。</div>
        <label className="studio-field">
          <span>替换</span>
          <select value={importId} onChange={(e) => setImportId(e.target.value)}>
            <option value="">选择材质…</option>
            {[...groups].map(([cls, list]) => (
              <optgroup key={cls} label={CLASS_LABEL[cls]}>
                {list.filter((m) => !m.id.startsWith('glass')).map((m) => <option key={m.id} value={m.id}>{m.label}{local.includes(m.id) ? '（本地）' : ''}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className={`btn studio-file${importId ? '' : ' disabled'}`}>
          选择贴图文件…
          <input type="file" accept="image/*" multiple hidden disabled={!importId} onChange={(e) => { void importFiles(e.target.files); e.target.value = ''; }} />
        </label>
        {local.length > 0 && (
          <div className="muted small">
            本地替换：{local.map((id) => (
              <button key={id} className="small-btn" title="删除本地贴图，恢复站点自带的" onClick={async () => { await clearLocalMaps(id); setLocal(await localMaterialIds()); onLocalMaps(); }}>{label(id)} ×</button>
            ))}
          </div>
        )}
      </details>
    </section>
  );
}

function ItemRow({ item, groups, label, onChoose }: { item: ItemReport; groups: Map<MaterialClass, { id: string; label: string }[]>; label: (id: string) => string; onChoose: (itemId: string, slot: number, choice: string | undefined) => void }) {
  return (
    <div className="studio-item">
      <div className="studio-item-name" title={`${item.type}${item.variant ? ` · ${item.variant}` : ''}`}>
        {item.name} <span className="muted">{item.type}{item.variant ? ` · ${item.variant}` : ''}</span>
      </div>
      {item.slots.map((s) => (
        <label key={s.index} className="studio-field">
          <span>
            {item.slots.length > 1 ? `部件 ${s.index + 1}（${Math.round(s.areaShare * 100)}%）` : '材质'}
            <b className="muted">{STRATEGY[s.strategy]}{s.size ? ` ${s.size}px` : ''}{s.legs ? ` · ${s.legs} 腿保留` : ''}</b>
          </span>
          <select value={s.override ?? ''} onChange={(e) => onChoose(item.id, s.index, e.target.value || undefined)} title={`自动识别：${s.auto.reason}（${s.auto.confidence === 'high' ? '高' : s.auto.confidence === 'medium' ? '中' : '低'}置信度）`}>
            <option value="">自动：{s.auto.confidence === 'low' ? `原始（${s.auto.reason}）` : label(s.auto.choice)}</option>
            <option value="original">保持原始材质</option>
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
