import { useState } from 'react';
import { findPaint, PAINT_FAMILIES } from '../lib/wallColors';
import { useT } from '../i18n';

/**
 * Paint swatches by family plus a custom colour input. Used for the project's
 * wall colour (墙地 tab) and for one wall's own colour (wall properties).
 */
export function PaintPicker({
  value,
  onPick,
  onCustomStart,
  onCustom,
  reset,
}: {
  value: string;
  /** a swatch was clicked */
  onPick: (hex: string) => void;
  /** the custom colour input is about to change (e.g. to checkpoint undo) */
  onCustomStart?: () => void;
  /** the custom colour input changed; fires continuously while dragging */
  onCustom: (hex: string) => void;
  /** shown as a link next to the custom input, when given */
  reset?: { label: string; onReset: () => void };
}) {
  const t = useT();
  const paint = findPaint(value);
  const [familyId, setFamilyId] = useState(paint?.family.id ?? PAINT_FAMILIES[0].id);
  const family = PAINT_FAMILIES.find((f) => f.id === familyId)!;
  return (
    <>
      <div className="muted small current">{paint ? paint.color.name : t('paint.custom', { hex: value })}</div>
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
            className={c.hex === value.toLowerCase() ? 'active' : ''}
            style={{ background: c.hex }}
            title={c.name}
            aria-label={c.name}
            onClick={() => onPick(c.hex)}
          />
        ))}
      </div>
      <label className="custom-color">
        <input type="color" value={value} onPointerDown={onCustomStart} onKeyDown={onCustomStart} onChange={(e) => onCustom(e.target.value)} />
        <span>{t('paint.customColor')}</span>
        {reset && (
          <button className="link" onClick={(e) => { e.preventDefault(); reset.onReset(); }}>{reset.label}</button>
        )}
      </label>
    </>
  );
}
