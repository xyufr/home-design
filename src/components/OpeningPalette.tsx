import { useState } from 'react';
import { useScene } from '../store/sceneStore';
import { OPENING_STYLES, openingFromStyle, openingStyle, restyle, wallOpenings, type OpeningStyleDef } from '../lib/openingStyles';
import { wallLength } from '../lib/geometry';
import { toast } from '../lib/autoDetect';
import { openingThumbnailUrl } from '../lib/furnitureThumbnails';
import type { OpeningStyle } from '../types/scene';
import { endOpeningDrag, startOpeningDrag } from './dragData';
import { useT } from '../i18n';

/**
 * Door & window styles. Drag one onto a wall (2D or 3D); clicking swaps the
 * selected opening's style, or adds one in the middle of the selected wall.
 */
export function OpeningPalette() {
  const selected = useScene((s) => (s.selection?.kind === 'opening' ? s.scene.openings.find((o) => o.id === s.selection!.id) ?? null : null));
  const current = selected ? openingStyle(selected) : null;
  const t = useT();

  const onPick = (def: OpeningStyleDef) => {
    const st = useScene.getState();
    const sel = st.selection;
    if (sel?.kind === 'opening' && selected) {
      st.updateOpening(selected.id, restyle(selected, def.style));
      return;
    }
    const wall = sel?.kind === 'wall' ? st.scene.walls.find((w) => w.id === sel.id) : null;
    if (!wall) {
      toast(t('openings.needWall'));
      return;
    }
    const o = openingFromStyle(def.style, wall, wallLength(wall) / 2, wallOpenings(st.scene, wall.id));
    if (!o) {
      toast(t('openings.noRoom'));
      return;
    }
    st.select({ kind: 'opening', id: st.addOpening(o) });
  };

  const group = (type: 'door' | 'window', title: string) => (
    <section className="opening-group">
      <h3>{title}</h3>
      <div className="opening-grid">
        {OPENING_STYLES.filter((d) => d.type === type).map((d) => (
          <button
            key={d.style}
            className={`opening-tile${current === d.style ? ' active' : ''}`}
            draggable
            onDragStart={(e) => startOpeningDrag(e, d.style)}
            onDragEnd={endOpeningDrag}
            onClick={() => onPick(d)}
            title={t('openings.tileTitle', { label: d.label, w: Math.round(d.width * 100), h: Math.round(d.height * 100) })}
          >
            <OpeningThumb style={d.style} />
            <span>{d.label}</span>
            <small>{Math.round(d.width * 100)} × {Math.round(d.height * 100)}</small>
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <div className="opening-palette">
      <p className="muted small">
        {t('openings.dragHint')}{selected ? t('openings.clickReplace') : t('openings.clickCentre')}
      </p>
      {group('door', t('openings.doors'))}
      {group('window', t('openings.windows'))}
    </div>
  );
}

/** Pre-generated 3D studio WebP preview of a door/window style, falling back to SVG line art on load failure. */
export function OpeningThumb({ style }: { style: OpeningStyle }) {
  const url = openingThumbnailUrl(style);
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      <img
        className="opening-thumb opening-thumb-img"
        src={url}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
      />
    );
  }
  return <OpeningThumbSvg style={style} />;
}

/** Small front-elevation drawing of each style (original line art fallback). */
function OpeningThumbSvg({ style }: { style: OpeningStyle }) {
  const stroke = '#5b6470';
  const glass = '#cfdbe6';
  const leaf = '#fbfbf9';
  const common = { stroke, strokeWidth: 1.4, strokeLinejoin: 'round' as const };
  let body: React.ReactNode;
  switch (style) {
    case 'single':
      body = (
        <>
          <rect x="16" y="6" width="28" height="52" fill={leaf} {...common} />
          <circle cx="39" cy="33" r="1.6" fill={stroke} />
        </>
      );
      break;
    case 'glazed':
      body = (
        <>
          <rect x="16" y="6" width="28" height="52" fill={leaf} {...common} />
          <rect x="21" y="11" width="18" height="38" fill={glass} {...common} />
          <circle cx="41" cy="33" r="1.4" fill={stroke} />
        </>
      );
      break;
    case 'french':
      body = (
        <>
          {[8, 30].map((x) => (
            <g key={x}>
              <rect x={x} y="6" width="22" height="52" fill={leaf} {...common} />
              <rect x={x + 3} y="9" width="16" height="46" fill={glass} {...common} />
              {[1, 2].map((i) => <line key={i} x1={x + 3 + (16 / 3) * i} y1="9" x2={x + 3 + (16 / 3) * i} y2="55" {...common} strokeWidth={0.9} />)}
              {[1, 2, 3, 4].map((i) => <line key={i} x1={x + 3} y1={9 + 9.2 * i} x2={x + 19} y2={9 + 9.2 * i} {...common} strokeWidth={0.9} />)}
            </g>
          ))}
        </>
      );
      break;
    case 'double':
      body = (
        <>
          {[8, 30].map((x) => (
            <g key={x}>
              <rect x={x} y="6" width="22" height="52" fill={leaf} {...common} />
              <rect x={x + 4} y="11" width="14" height="18" fill="none" {...common} strokeWidth={0.9} />
              <rect x={x + 4} y="34" width="14" height="19" fill="none" {...common} strokeWidth={0.9} />
            </g>
          ))}
          <circle cx="27.5" cy="32" r="1.3" fill={stroke} />
          <circle cx="32.5" cy="32" r="1.3" fill={stroke} />
        </>
      );
      break;
    case 'bifold':
      body = (
        <>
          <rect x="6" y="6" width="48" height="52" fill={leaf} {...common} />
          {[18, 30, 42].map((x) => <line key={x} x1={x} y1="6" x2={x} y2="58" {...common} />)}
          {[6, 18, 30, 42].map((x) => (
            <g key={x}>
              <rect x={x + 2.5} y="11" width="7" height="18" fill="none" {...common} strokeWidth={0.8} />
              <rect x={x + 2.5} y="34" width="7" height="19" fill="none" {...common} strokeWidth={0.8} />
            </g>
          ))}
        </>
      );
      break;
    case 'sliding':
      body = (
        <>
          <rect x="4" y="8" width="52" height="48" fill={leaf} {...common} />
          <rect x="7" y="11" width="22" height="42" fill={glass} {...common} />
          <rect x="31" y="11" width="22" height="42" fill={glass} {...common} />
          <line x1="30" y1="8" x2="30" y2="56" {...common} strokeWidth={2.2} />
          <line x1="27" y1="30" x2="27" y2="36" {...common} strokeWidth={1.8} />
        </>
      );
      break;
    case 'sash':
      body = (
        <>
          <rect x="15" y="8" width="30" height="46" fill={leaf} {...common} />
          <rect x="18" y="11" width="24" height="40" fill={glass} {...common} />
          <rect x="12" y="54" width="36" height="3" fill={leaf} {...common} />
        </>
      );
      break;
    case 'casement2':
      body = (
        <>
          <rect x="6" y="12" width="48" height="38" fill={leaf} {...common} />
          <rect x="9" y="15" width="19" height="32" fill={glass} {...common} />
          <rect x="32" y="15" width="19" height="32" fill={glass} {...common} />
          <rect x="3" y="50" width="54" height="3" fill={leaf} {...common} />
        </>
      );
      break;
  }
  return (
    <svg className="opening-thumb" viewBox="0 0 60 64" aria-hidden>
      {body}
    </svg>
  );
}
