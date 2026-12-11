import { ToolbarIcon } from './ToolbarIcons';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useScene } from '../store/sceneStore';
import { toast } from '../lib/autoDetect';
import { useT } from '../i18n';

export interface ContextMenuPos {
  x: number;
  y: number;
}

/** Clamp a fixed-position menu inside the viewport with a small margin. */
export function clampMenuPos(
  x: number,
  y: number,
  width: number,
  height: number,
  viewW: number,
  viewH: number,
  margin = 8,
): ContextMenuPos {
  return {
    x: Math.max(margin, Math.min(x, viewW - width - margin)),
    y: Math.max(margin, Math.min(y, viewH - height - margin)),
  };
}

/**
 * Right-click menu for the imported floor plan image (shared by 2D and 3D views).
 * Allows toggling visibility or deleting the imported floor plan.
 */
export function FloorPlanContextMenu({ pos, onClose }: { pos: ContextMenuPos; onClose: () => void }) {
  const background = useScene((s) => s.scene.background);
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<ContextMenuPos>(pos);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      setCoords(pos);
      return;
    }
    const r = el.getBoundingClientRect();
    setCoords(clampMenuPos(pos.x, pos.y, r.width, r.height, window.innerWidth, window.innerHeight));
  }, [pos]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDismiss = () => onClose();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onDismiss, { capture: true, passive: true });
    window.addEventListener('resize', onDismiss);
    window.addEventListener('blur', onDismiss);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('blur', onDismiss);
    };
  }, [onClose]);

  if (!background) return null;

  return (
    <div
      ref={ref}
      className="menu context-menu"
      role="menu"
      style={{ left: coords.x, top: coords.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="menu-label">{t('props.plan')}</div>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          useScene.getState().updateBackground({ visible: !background.visible });
          onClose();
        }}
      >
        <ToolbarIcon name={background.visible ? 'hide' : 'show'} size={16} /> {background.visible ? t('ctx.hidePlan') : t('ctx.showPlan')}
      </button>
      <button
        type="button"
        role="menuitem"
        className="danger"
        onClick={() => {
          const st = useScene.getState();
          st.setBackground(null);
          if (st.tool === 'calibrate') st.setTool('select');
          toast(t('toast.planRemoved'));
          onClose();
        }}
      >
        <ToolbarIcon name="trash" size={16} /> {t('ctx.deletePlan')}
      </button>
    </div>
  );
}
