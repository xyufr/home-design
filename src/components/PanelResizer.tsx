import { useRef, useState } from 'react';
import { useT } from '../i18n';

export type PanelSide = 'left' | 'right';

const MIN = 220;
const MAX = 640;
const key = (side: PanelSide) => `panel-width-${side}`;
const clamp = (w: number) => Math.round(Math.min(MAX, Math.max(MIN, w)));

function load(side: PanelSide): number | null {
  try {
    const w = Number(localStorage.getItem(key(side)));
    return w > 0 ? clamp(w) : null;
  } catch {
    return null;
  }
}

function save(side: PanelSide, w: number | null) {
  try {
    if (w == null) localStorage.removeItem(key(side));
    else localStorage.setItem(key(side), String(w));
  } catch {
    /* private mode: the width lasts for this visit only */
  }
}

/** the panel's current on-screen width */
function panelWidth(side: PanelSide): number {
  const el = document.querySelector(side === 'left' ? '.panel.library' : '.panel.props');
  return el ? el.getBoundingClientRect().width : 300;
}

/** a side panel's width set by dragging, kept in this browser; null = the stylesheet's default */
export function usePanelWidth(side: PanelSide) {
  return useState<number | null>(() => load(side));
}

/**
 * Drag handle on a side panel's inner edge (the library's right edge, the
 * properties panel's left edge), placed over the workspace grid at the column
 * boundary. Double-click returns to the default width.
 */
export function PanelResizer({ side, width, onChange }: { side: PanelSide; width: number | null; onChange: (w: number | null) => void }) {
  const t = useT();
  const drag = useRef<{ x: number; w: number; latest: number } | null>(null);
  const dir = side === 'left' ? 1 : -1;
  return (
    <div
      className={`panel-resizer ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('panelResize.aria')}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={width ?? undefined}
      title={t('panelResize.title')}
      tabIndex={0}
      onPointerDown={(e) => {
        const w = panelWidth(side);
        drag.current = { x: e.clientX, w, latest: w };
        e.currentTarget.setPointerCapture(e.pointerId);
        document.body.classList.add('panel-dragging');
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.latest = clamp(d.w + (e.clientX - d.x) * dir);
        onChange(d.latest);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        document.body.classList.remove('panel-dragging');
        if (d) save(side, d.latest);
      }}
      onDoubleClick={() => {
        onChange(null);
        save(side, null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const w = clamp(panelWidth(side) + (e.key === 'ArrowRight' ? 20 : -20) * dir);
        onChange(w);
        save(side, w);
      }}
    />
  );
}
