import { useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';
import { PaintPicker } from './PaintPicker';
import { DEFAULT_FLOOR, FLOOR_MATERIALS, floorDef, floorSwatch } from '../lib/floorMaterials';
import { floorThumbnailUrl } from '../lib/furnitureThumbnails';
import { useT } from '../i18n';
import { ToolbarIcon } from './ToolbarIcons';

function FloorThumb({ id, fallback }: { id: string; fallback: string }) {
  const url = floorThumbnailUrl(id);
  const [failed, setFailed] = useState(false);
  return (
    <img
      src={!url || failed ? fallback : url}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

/** Wall paint and floor finish for the whole project. */
export function StylePanel() {
  const wallColor = useScene((s) => s.scene.settings.wallColor ?? DEFAULT_WALL_COLOR);
  const floor = useScene((s) => s.scene.settings.floorMaterial ?? DEFAULT_FLOOR);
  const update = useScene((s) => s.updateSettings);
  const t = useT();
  const drawing = useScene((s) => s.tool === 'wall');
  const swatches = useMemo(() => Object.fromEntries(FLOOR_MATERIALS.map((m) => [m.id, floorSwatch(m.id)])), []);

  return (
    <div className="style-panel">
      <section className="add-wall">
        <button
          className={`btn block add-wall-btn ${drawing ? 'active' : 'primary'}`}
          title={`${t('style.addWall')} (W)`}
          onClick={() => {
            const st = useScene.getState();
            if (drawing) return st.setTool('select');
            if (st.layout === '3d') st.setLayout('split');
            st.setTool('wall');
          }}
        >
          <ToolbarIcon name="wall" /> {drawing ? t('style.addWallStop') : t('style.addWall')} <kbd>W</kbd>
        </button>
        <div className="muted small">{t('style.addWallHint')}</div>
      </section>

      <section>
        <h3>{t('style.wallColor')}</h3>
        <div className="muted small">{t('style.wallColorNote')}</div>
        <PaintPicker
          value={wallColor}
          onPick={(hex) => update({ wallColor: hex })}
          onCustom={(hex) => update({ wallColor: hex })}
          reset={wallColor !== DEFAULT_WALL_COLOR ? { label: t('style.resetDefault'), onReset: () => update({ wallColor: undefined }) } : undefined}
        />
      </section>

      <section>
        <h3>{t('style.floor')}</h3>
        <div className="muted small current">{floorDef(floor).label}</div>
        <div className="floor-grid">
          {FLOOR_MATERIALS.map((m) => (
            <button
              key={m.id}
              className={m.id === floor ? 'active' : ''}
              title={m.label}
              aria-label={m.label}
              onClick={() => update({ floorMaterial: m.id })}
            >
              <FloorThumb id={m.id} fallback={swatches[m.id]} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
