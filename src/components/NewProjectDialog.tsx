import { useEffect, useRef, useState } from 'react';
import { createEmptyScene, useScene } from '../store/sceneStore';
import { buildNewProject, gridColumns, MAX_ROOMS } from '../lib/newProject';
import { useT } from '../i18n';

type Mode = 'single' | 'multi' | 'empty';

/** 新建项目: a name, then 1 室 / 多室 (with count and room size) or a blank plan */
export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState(t('project.newName'));
  const [mode, setMode] = useState<Mode>('single');
  const [count, setCount] = useState(3);
  const [width, setWidth] = useState(4);
  const [depth, setDepth] = useState(3.5);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const rooms = mode === 'single' ? 1 : Math.max(2, Math.min(MAX_ROOMS, count || 2));
  const valid = width >= 1 && depth >= 1;

  const create = () => {
    if (!valid) return;
    const scene = mode === 'empty'
      ? createEmptyScene(name.trim() || t('project.untitled'))
      : buildNewProject({ name, rooms, width, depth });
    useScene.getState().loadScene(scene);
    window.dispatchEvent(new Event('irp:fit'));
    onClose();
  };

  return (
    <div className="modal-backdrop fixed" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal new-project" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <h3>{t('newProject.title')}</h3>
        <label className="field">
          <span>{t('newProject.name')}</span>
          <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>{t('newProject.rooms')}</span>
          <div className="seg new-project-mode" role="group">
            {(['single', 'multi', 'empty'] as const).map((m) => (
              <button type="button" key={m} className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>{t(`newProject.${m}`)}</button>
            ))}
          </div>
        </div>
        {mode !== 'empty' && (
          <>
            <div className="grid3">
              {mode === 'multi' && (
                <label className="field">
                  <span>{t('newProject.count')}</span>
                  <input type="number" min={2} max={MAX_ROOMS} step={1} value={count} onChange={(e) => setCount(Number(e.target.value))} />
                </label>
              )}
              <label className="field">
                <span>{t('newProject.width')}</span>
                <div className="input-unit"><input type="number" min={1} max={30} step={0.1} value={width} onChange={(e) => setWidth(Number(e.target.value))} /><em>m</em></div>
              </label>
              <label className="field">
                <span>{t('newProject.depth')}</span>
                <div className="input-unit"><input type="number" min={1} max={30} step={0.1} value={depth} onChange={(e) => setDepth(Number(e.target.value))} /><em>m</em></div>
              </label>
            </div>
            <LayoutPreview rooms={rooms} width={width} depth={depth} />
            {mode === 'multi' && <p className="muted small">{t('newProject.hint')}</p>}
          </>
        )}
        <div className="row end">
          <button type="button" onClick={onClose}>{t('newProject.cancel')}</button>
          <button type="submit" className="primary" disabled={!valid}>{t('newProject.add')}</button>
        </div>
      </form>
    </div>
  );
}

/** a thumbnail of the room grid, with each room's number */
function LayoutPreview({ rooms, width, depth }: { rooms: number; width: number; depth: number }) {
  const W = Math.max(1, width || 1), D = Math.max(1, depth || 1);
  const cols = gridColumns(rooms);
  const rows = Math.ceil(rooms / cols);
  const pad = 0.3;
  const vw = cols * W + pad * 2, vh = rows * D + pad * 2;
  return (
    <div className="new-project-preview">
      <svg viewBox={`${-pad} ${-pad} ${vw} ${vh}`} preserveAspectRatio="xMidYMid meet">
        {Array.from({ length: rooms }, (_, i) => {
          const x = (i % cols) * W, y = Math.floor(i / cols) * D;
          return (
            <g key={i}>
              <rect x={x} y={y} width={W} height={D} />
              {rooms > 1 && <text x={x + W / 2} y={y + D / 2} fontSize={Math.min(W, D) * 0.28}>{i + 1}</text>}
            </g>
          );
        })}
      </svg>
      <span className="muted small">{(rooms * W * D).toFixed(1)} m²</span>
    </div>
  );
}
