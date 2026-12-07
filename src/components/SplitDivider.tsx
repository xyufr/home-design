import { useRef } from 'react';
import { useT } from '../i18n';

const KEY = 'split-ratio';
const MIN = 0.15;
const MAX = 0.85;

const clamp = (r: number) => Math.min(MAX, Math.max(MIN, r));

/** the 2D pane's share of the split view, kept in this browser */
export function savedSplitRatio(): number {
  try {
    const r = Number(localStorage.getItem(KEY));
    return r > 0 ? clamp(r) : 0.5;
  } catch {
    return 0.5;
  }
}

function save(r: number) {
  try {
    localStorage.setItem(KEY, String(r));
  } catch {
    /* private mode: the ratio lasts for this visit only */
  }
}

/** Drag left / right to share the width between the 2D and 3D panes; double-click for 50 / 50. */
export function SplitDivider({ ratio, onChange }: { ratio: number; onChange: (r: number) => void }) {
  const drag = useRef<{ left: number; width: number; latest: number } | null>(null);
  const t = useT();
  const set = (r: number, persist: boolean) => {
    const v = clamp(r);
    onChange(v);
    if (persist) save(v);
    return v;
  };
  return (
    <div
      className="split-divider"
      role="separator"
      aria-orientation="vertical"
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      aria-valuenow={Math.round(ratio * 100)}
      aria-label={t('split.aria')}
      title={t('split.title')}
      tabIndex={0}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        drag.current = { left: box.left, width: box.width, latest: ratio };
        e.currentTarget.setPointerCapture(e.pointerId);
        document.body.classList.add('split-dragging');
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) d.latest = set((e.clientX - d.left) / d.width, false);
      }}
      onPointerUp={(e) => {
        if (drag.current) save(drag.current.latest);
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        document.body.classList.remove('split-dragging');
      }}
      onPointerCancel={() => {
        if (drag.current) save(drag.current.latest);
        drag.current = null;
        document.body.classList.remove('split-dragging');
      }}
      onDoubleClick={() => set(0.5, true)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          set(ratio + (e.key === 'ArrowLeft' ? -0.02 : 0.02), true);
        }
      }}
    />
  );
}
