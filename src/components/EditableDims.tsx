import { useEffect, useState, type KeyboardEvent } from 'react';
import type { Dimensions } from '../types/scene';
import { useT } from '../i18n';

interface Props {
  dims: Dimensions;
  onCommit: (next: Dimensions) => void;
  minCm?: number;
  maxCm?: number;
}

type Axis = keyof Dimensions;

const AXES: { key: Axis; labelKey: 'props.width' | 'props.depth' | 'props.height' }[] = [
  { key: 'width', labelKey: 'props.width' },
  { key: 'depth', labelKey: 'props.depth' },
  { key: 'height', labelKey: 'props.height' },
];

const toCm = (m: number) => String(Math.max(1, Math.round(m * 100)));

/**
 * Compact inline W × D × H (cm) editor rendered inside the 3D floating
 * selection bar. Looks like plain dimensions at rest; click any number to
 * type a new centimetre value (Enter / blur commits, Esc cancels, ↑/↓ steps
 * by 1 cm or 10 cm with Shift).
 */
export function EditableDims({ dims, onCommit, minCm = 1, maxCm = 2000 }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<Record<Axis, string>>(() => ({
    width: toCm(dims.width),
    depth: toCm(dims.depth),
    height: toCm(dims.height),
  }));

  useEffect(() => {
    setDraft({
      width: toCm(dims.width),
      depth: toCm(dims.depth),
      height: toCm(dims.height),
    });
  }, [dims.width, dims.depth, dims.height]);

  const clampCm = (n: number) => Math.max(minCm, Math.min(maxCm, Math.round(n)));

  const commitAxis = (axis: Axis, raw: string) => {
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setDraft((d) => ({ ...d, [axis]: toCm(dims[axis]) }));
      return;
    }
    const cm = clampCm(parsed);
    const nextMeters = Number((cm / 100).toFixed(3));
    setDraft((d) => ({ ...d, [axis]: String(cm) }));
    if (Math.abs(nextMeters - dims[axis]) > 1e-4) {
      onCommit({ ...dims, [axis]: nextMeters });
    }
  };

  const stepAxis = (axis: Axis, deltaCm: number) => {
    const base = Number(draft[axis]);
    const currentCm = Number.isFinite(base) && base > 0 ? base : dims[axis] * 100;
    const cm = clampCm(currentCm + deltaCm);
    const nextMeters = Number((cm / 100).toFixed(3));
    setDraft((d) => ({ ...d, [axis]: String(cm) }));
    if (Math.abs(nextMeters - dims[axis]) > 1e-4) {
      onCommit({ ...dims, [axis]: nextMeters });
    }
  };

  const onKeyDown = (axis: Axis, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitAxis(axis, e.currentTarget.value);
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft((d) => ({ ...d, [axis]: toCm(dims[axis]) }));
      e.currentTarget.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
      stepAxis(axis, step);
    }
  };

  return (
    <span
      className="dims dims-edit"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {AXES.map(({ key, labelKey }, idx) => {
        const label = t(labelKey);
        const val = draft[key];
        const ch = Math.max(2, Math.min(5, val.length));
        return (
          <span key={key} className="dims-part">
            {idx > 0 && <span className="dims-sep" aria-hidden="true">×</span>}
            <input
              type="text"
              inputMode="numeric"
              className="dims-input"
              style={{ width: `${ch + 0.9}ch` }}
              value={val}
              title={`${label} (cm)`}
              aria-label={`${label} (cm)`}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value.replace(/[^\d.]/g, '') }))}
              onBlur={(e) => commitAxis(key, e.currentTarget.value)}
              onKeyDown={(e) => onKeyDown(key, e)}
            />
          </span>
        );
      })}
      <span className="dims-unit">cm</span>
    </span>
  );
}
