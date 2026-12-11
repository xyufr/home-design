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

/** a studio side panel's dragged width, kept in this browser under `storageKey`; null = the stylesheet's default */
export function useStoredWidth(storageKey: string, clampW: (w: number) => number) {
  const [width, setWidth] = useState<number | null>(() => {
    try {
      const w = Number(localStorage.getItem(storageKey));
      return w > 0 ? clampW(w) : null;
    } catch {
      return null;
    }
  });
  const store = (w: number | null) => {
    try {
      if (w == null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(Math.round(w)));
    } catch {
      /* private mode: the width lasts for this visit only */
    }
  };
  return [width, setWidth, store] as const;
}

/**
 * The editor's drag handle for a panel inside Render Studio or Photo Reference
 * Studio. It sits inside the panel (which must be position: relative) along
 * `edge`, the side that faces the viewport; with `after`, it sits right after a
 * panel that scrolls instead (so it stays put while the panel's content
 * scrolls). Drag or arrow keys change the width, double-click returns to the
 * default.
 */
export function StudioPanelResizer({
  edge,
  clampW,
  onChange,
  onCommit,
  after = false,
}: {
  edge: 'left' | 'right';
  after?: boolean;
  clampW: (w: number) => number;
  onChange: (w: number | null) => void;
  onCommit: (w: number | null) => void;
}) {
  const t = useT();
  const drag = useRef<{ x: number; w: number; latest: number } | null>(null);
  // dragging the left edge leftwards widens the panel
  const dir = edge === 'left' ? -1 : 1;
  const panel = (el: HTMLElement) => (after ? el.parentElement!.previousElementSibling! : el.parentElement!);
  const width = (el: HTMLElement) => panel(el).getBoundingClientRect().width;
  const handle = (
    <div
      className={`studio-resize ${edge}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('panelResize.aria')}
      title={t('panelResize.title')}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const w = width(e.currentTarget);
        drag.current = { x: e.clientX, w, latest: w };
        e.currentTarget.setPointerCapture(e.pointerId);
        document.body.classList.add('resizing-x');
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.latest = clampW(d.w + (e.clientX - d.x) * dir);
        onChange(d.latest);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        document.body.classList.remove('resizing-x');
        if (d) onCommit(d.latest);
      }}
      onDoubleClick={() => {
        onChange(null);
        onCommit(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const w = clampW(width(e.currentTarget) + (e.key === 'ArrowRight' ? 20 : -20) * dir);
        onChange(w);
        onCommit(w);
      }}
    />
  );
  return after ? <div className="studio-resize-after">{handle}</div> : handle;
}
