import { useState } from 'react';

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
export function usePanelCollapsed(side: PanelSide): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => saved(side));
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

/** a chevron pointing left or right */
function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const NAME: Record<PanelSide, string> = { left: '家具库', right: '属性面板' };

/** the fold button at the end of a side panel's tab bar */
export function CollapseButton({ side, onClick }: { side: PanelSide; onClick: () => void }) {
  return (
    <button className="panel-toggle" onClick={onClick} title={`收起${NAME[side]}`} aria-label={`收起${NAME[side]}`}>
      <Chevron dir={side} />
    </button>
  );
}

/** the thin strip a folded panel leaves behind */
export function PanelRail({ side, label, onExpand }: { side: PanelSide; label: string; onExpand: () => void }) {
  return (
    <button className={`panel-rail ${side}`} onClick={onExpand} title={`展开${NAME[side]}`} aria-label={`展开${NAME[side]}`}>
      <Chevron dir={side === 'left' ? 'right' : 'left'} />
      <span>{label}</span>
    </button>
  );
}
