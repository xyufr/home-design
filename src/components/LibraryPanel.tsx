import { memo, useState } from 'react';
import { nanoid } from 'nanoid';
import { useScene } from '../store/sceneStore';
import { sceneBounds } from '../lib/geometry';
import { assetsDb } from '../lib/db';
import { loadModel, measure } from '../lib/models';
import { OpeningPalette } from './OpeningPalette';
import { CollapseButton } from './PanelToggle';
import { StylePanel } from './StylePanel';
import { ApplianceLibrary } from './ApplianceLibrary';
import { FURNITURE_GROUPS, OTHER_GROUPS } from '../lib/appliances';
import { useT } from '../i18n';

function placementPoint() {
  const { walls, furniture } = useScene.getState().scene;
  const b = sceneBounds(walls, furniture);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
}

export const LibraryPanel = memo(function LibraryPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse: () => void }) {
  const [tab, setTab] = useState<'furniture' | 'appliances' | 'other' | 'openings' | 'style'>('furniture');
  const t = useT();
  if (collapsed) return null;
  return (
    <aside className="panel library">
      <div className="library-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'furniture'} className={tab === 'furniture' ? 'active' : ''} onClick={() => setTab('furniture')}>{t('lib.tab.furniture')}</button>
        <button role="tab" aria-selected={tab === 'appliances'} className={tab === 'appliances' ? 'active' : ''} onClick={() => setTab('appliances')}>{t('lib.tab.appliances')}</button>
        <button role="tab" aria-selected={tab === 'other'} className={tab === 'other' ? 'active' : ''} onClick={() => setTab('other')}>{t('lib.tab.other')}</button>
        <button role="tab" aria-selected={tab === 'openings'} className={tab === 'openings' ? 'active' : ''} onClick={() => setTab('openings')}>{t('lib.tab.openings')}</button>
        <button role="tab" aria-selected={tab === 'style'} className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>{t('lib.tab.style')}</button>
        <CollapseButton side="left" onClick={onCollapse} />
      </div>
      {tab === 'furniture' ? <FurnitureLibrary /> : tab === 'appliances' ? <ApplianceLibrary /> : tab === 'other' ? <ApplianceLibrary key="other" title={t('lib.otherTitle')} groups={OTHER_GROUPS} tabbed /> : tab === 'openings' ? <OpeningPalette /> : <StylePanel />}
    </aside>
  );
});

/** the house furniture range, in sub-tabs by kind, and the import of the user's own models */
function FurnitureLibrary() {
  const t = useT();
  return (
    <>
      <ApplianceLibrary key="furniture" title={t('lib.title')} groups={FURNITURE_GROUPS} tabbed />
      <CustomModelImport />
    </>
  );
}

/** Import a GLB the user owns / is licensed to use. Stored locally in IndexedDB. */
function CustomModelImport() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const t = useT();
  const onFile = async (file: File) => {
    setBusy(true);
    setErr(null);
    try {
      const id = nanoid(10);
      await assetsDb.put(id, file, file.name);
      const url = `asset:${id}`;
      const model = await loadModel(url);
      const m = measure(model);
      useScene.getState().addFurniture({
        catalogId: id,
        name: file.name.replace(/\.glb$/i, ''),
        type: 'Custom model',
        dims: { width: m.width, depth: m.depth, height: m.height },
        position: placementPoint(),
        rotation: 0,
        elevation: 0,
        source: 'custom',
        modelUrl: url,
        color: '#c9b79c',
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="custom-import">
      <label className="btn block">
        {busy ? t('lib.importing') : t('lib.importGlb')}
        <input type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      <button className="btn block ghost" onClick={async () => {
        setBusy(true);
        try {
          const res = await fetch('/models/test-chair.glb');
          const blob = await res.blob();
          await onFile(new File([blob], 'test-chair.glb'));
        } finally { setBusy(false); }
      }}>{t('lib.addTestModel')}</button>
      {err && <div className="error-box small">{err}</div>}
    </div>
  );
}
