import { useMemo, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { DEFAULT_WALL_COLOR, findPaint, PAINT_FAMILIES } from '../lib/wallColors';
import { DEFAULT_FLOOR, FLOOR_MATERIALS, floorDef, floorSwatch } from '../lib/floorMaterials';

/** Wall paint and floor finish for the whole project. */
export function StylePanel() {
  const wallColor = useScene((s) => s.scene.settings.wallColor ?? DEFAULT_WALL_COLOR);
  const floor = useScene((s) => s.scene.settings.floorMaterial ?? DEFAULT_FLOOR);
  const update = useScene((s) => s.updateSettings);
  const paint = findPaint(wallColor);
  const [familyId, setFamilyId] = useState(paint?.family.id ?? PAINT_FAMILIES[0].id);
  const family = PAINT_FAMILIES.find((f) => f.id === familyId)!;
  const swatches = useMemo(() => Object.fromEntries(FLOOR_MATERIALS.map((m) => [m.id, floorSwatch(m.id)])), []);

  return (
    <div className="style-panel">
      <section>
        <h3>墙面颜色</h3>
        <div className="muted small current">{paint ? paint.color.name : `自定义 ${wallColor}`}</div>
        <div className="family-tabs" role="tablist">
          {PAINT_FAMILIES.map((f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={f.id === familyId}
              className={f.id === familyId ? 'active' : ''}
              style={{ background: f.preview }}
              title={f.label}
              onClick={() => setFamilyId(f.id)}
            />
          ))}
        </div>
        <div className="paint-grid">
          {family.colors.map((c) => (
            <button
              key={c.hex}
              className={c.hex === wallColor.toLowerCase() ? 'active' : ''}
              style={{ background: c.hex }}
              title={c.name}
              aria-label={c.name}
              onClick={() => update({ wallColor: c.hex })}
            />
          ))}
        </div>
        <label className="custom-color">
          <input type="color" value={wallColor} onChange={(e) => update({ wallColor: e.target.value })} />
          <span>自定义颜色</span>
          {wallColor !== DEFAULT_WALL_COLOR && (
            <button className="link" onClick={(e) => { e.preventDefault(); update({ wallColor: undefined }); }}>恢复默认</button>
          )}
        </label>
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
