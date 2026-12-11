import { useState } from 'react';
import { useT } from '../i18n';

/** the editor's two side panels, Render Studio's settings panel, and Photo Reference Studio's photo list and settings panel */
export type PanelSide = 'left' | 'right' | 'studio' | 'refPhotos' | 'refSettings';

const PANEL_NAME = { left: 'panel.left', right: 'panel.right', studio: 'panel.studio', refPhotos: 'panel.refPhotos', refSettings: 'panel.refSettings' } as const;
// the studios' rails take the studio colours; 'studio' alone would pick up the studio overlay's own .studio rule
const RAIL_CLASS: Record<PanelSide, string> = { left: 'left', right: 'right', studio: 'studio-rail', refPhotos: 'studio-rail on-left', refSettings: 'studio-rail' };

const key = (side: PanelSide) => `panel-collapsed-${side}`;

function saved(side: PanelSide): boolean {
  try {
    return localStorage.getItem(key(side)) === '1';
  } catch {
    return false;
  }
}

/** whether a side panel is folded away, kept in this browser */
/** `start` overrides the saved state for this visit only (nothing is stored until the user toggles) */
export function usePanelCollapsed(side: PanelSide, start?: boolean): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => start ?? saved(side));
  const set = (c: boolean) => {
    setCollapsed(c);
    try {
      localStorage.setItem(key(side), c ? '1' : '0');
    } catch {
      /* private mode: lasts for this visit only */
    }
  };
  return [collapsed, set];
}

/** a pushpin: upright when the panel is pinned open, on its side when it is folded away */
function Pin({ pinned }: { pinned: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <g transform={pinned ? undefined : 'rotate(90 8 8)'} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.5 1.75h5v6.5h-5z" />
        <path d="M9 2.5v5" strokeWidth="1" />
        <path d="M3.5 8.75h9" />
        <path d="M8 9v5.5" />
      </g>
    </svg>
  );
}


/** the pin at the end of a side panel's tab bar */
export function CollapseButton({ side, onClick }: { side: PanelSide; onClick: () => void }) {
  const t = useT();
  const label = t('panel.collapse', { name: t(PANEL_NAME[side]) });
  return (
    <button className="panel-toggle" onClick={onClick} title={label} aria-label={label}>
      <Pin pinned />
    </button>
  );
}

/** the thin strip a folded panel leaves behind */
export function PanelRail({ side, label, onExpand }: { side: PanelSide; label: string; onExpand: () => void }) {
  const t = useT();
  const title = t('panel.expand', { name: t(PANEL_NAME[side]) });
  return (
    <button className={`panel-rail ${RAIL_CLASS[side]}`} onClick={onExpand} title={title} aria-label={title}>
      <Pin pinned={false} />
      <span>{label}</span>
    </button>
  );
}
