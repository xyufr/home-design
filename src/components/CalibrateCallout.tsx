import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { useScene } from '../store/sceneStore';
import { useT } from '../i18n';

const AUTO_HIDE_MS = 12000;

/**
 * After a floor plan is uploaded: a pulsing ring around the Calibrate button
 * and a bubble under it saying what to do next. Drawn on a fixed layer, since
 * the toolbar's button group clips its children. It goes away once the user
 * starts calibrating (clicks the plan), picks another tool, calibrates, clicks
 * the bubble, or after a while.
 */
export function CalibrateCallout({ anchor, onDone }: { anchor: RefObject<HTMLElement | null>; onDone: () => void }) {
  const t = useT();
  const tool = useScene((s) => s.tool);
  const scale = useScene((s) => s.scene.background?.metersPerPixel);
  const [startScale] = useState(scale);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    const place = () => setRect(anchor.current?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);

  // another tool, or the plan got a scale: the hint has done its job
  useEffect(() => {
    if (tool !== 'calibrate' || scale !== startScale) onDone();
  }, [tool, scale, startScale, onDone]);

  useEffect(() => {
    const timer = window.setTimeout(onDone, AUTO_HIDE_MS);
    // the first click on the plan starts calibrating
    const onDown = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('.pane-2d')) onDone();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onDone]);

  if (!rect) return null;
  const cx = rect.left + rect.width / 2;
  return (
    <div className="calib-callout-layer" aria-live="polite">
      <span className="calib-callout-ring" style={{ left: rect.left - 3, top: rect.top - 3, width: rect.width + 6, height: rect.height + 6 }} />
      <span className="calib-callout-ring delay" style={{ left: rect.left - 3, top: rect.top - 3, width: rect.width + 6, height: rect.height + 6 }} />
      <div className="calib-callout" role="status" style={{ left: cx, top: rect.bottom + 12 }} onClick={onDone}>
        <b>{t('calibHint.title')}</b>
        <span>{t('calibHint.body')}</span>
      </div>
    </div>
  );
}
