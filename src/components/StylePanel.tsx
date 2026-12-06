import { useMemo } from 'react';
import { useScene } from '../store/sceneStore';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';
import { PaintPicker } from './PaintPicker';
import { DEFAULT_FLOOR, FLOOR_MATERIALS, floorDef, floorSwatch } from '../lib/floorMaterials';

/** Wall paint and floor finish for the whole project. */
export function StylePanel() {
  const wallColor = useScene((s) => s.scene.settings.wallColor ?? DEFAULT_WALL_COLOR);
  const floor = useScene((s) => s.scene.settings.floorMaterial ?? DEFAULT_FLOOR);
  const update = useScene((s) => s.updateSettings);
  const swatches = useMemo(() => Object.fromEntries(FLOOR_MATERIALS.map((m) => [m.id, floorSwatch(m.id)])), []);

  return (
    <div className="style-panel">
      <section>
        <h3>墙面颜色</h3>
        <div className="muted small">全部墙体；单面墙可在选中后单独设置</div>
        <PaintPicker
          value={wallColor}
          onPick={(hex) => update({ wallColor: hex })}
          onCustom={(hex) => update({ wallColor: hex })}
          reset={wallColor !== DEFAULT_WALL_COLOR ? { label: '恢复默认', onReset: () => update({ wallColor: undefined }) } : undefined}
        />
      </section>

      <section>
        <h3>地板材质</h3>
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
              <img src={swatches[m.id]} alt="" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
