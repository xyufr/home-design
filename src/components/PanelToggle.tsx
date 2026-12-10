import { useState } from 'react';
import { useT } from '../i18n';

export type PanelSide = 'left' | 'right';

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
  const label = t('panel.collapse', { name: t(side === 'left' ? 'panel.left' : 'panel.right') });
  return (
    <button className="panel-toggle" onClick={onClick} title={label} aria-label={label}>
      <Pin pinned />
    </button>
  );
}

/** the thin strip a folded panel leaves behind */
export function PanelRail({ side, label, onExpand }: { side: PanelSide; label: string; onExpand: () => void }) {
  const t = useT();
  const title = t('panel.expand', { name: t(side === 'left' ? 'panel.left' : 'panel.right') });
  return (
    <button className={`panel-rail ${side}`} onClick={onExpand} title={title} aria-label={title}>
      <Pin pinned={false} />
      <span>{label}</span>
    </button>
  );
}
