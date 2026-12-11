import { useMemo } from 'react';
import type { FurnitureItem } from '../../types/scene';
import { useScene } from '../../store/sceneStore';
import { applianceName, furnitureFromAppliance, type ApplianceDef } from '../../lib/appliances';
import { sceneBounds } from '../../lib/geometry';
import { FurnitureThumb } from '../../components/ApplianceLibrary';
import { furnitureMatches, missingGroups, type AddKind } from './catalogMatch';
import type { Segment } from './segment';
import { useReference } from './store';
import { useT } from '../../i18n';

export interface AddedPiece {
  id: string;
  label: string;
}

interface Props {
  /** pieces added from the studio so far (here or after recognition) */
  added: AddedPiece[];
  onAdded: (list: AddedPiece[]) => void;
  segments: Segment[];
  /** scene items in the room the photo shows: only these count as already there */
  roomFurniture: FurnitureItem[];
  pixels: { data: Uint8ClampedArray; width: number; height: number };
  /** reads the 3D view into the studio again, once added items have loaded there */
  onReloadScene: () => void;
  /** opens live 3D view to adjust an added piece's position */
  onAdjust?: (id: string) => void;
}

const hex = ([r, g, b]: [number, number, number]) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * 照片里有、场景里没有: recognised objects the scene has nothing for, with
 * pieces of the house furniture range that could stand in. Nothing is added until the user clicks;
 * an added item is one step of the editor's undo, and can be taken out here.
 */
export function MissingFurniture({ added, onAdded, segments, roomFurniture, pixels, onReloadScene, onAdjust }: Props) {
  const t = useT();
  const furniture = useScene((s) => s.scene.furniture);
  const groups = useMemo(() => missingGroups(segments, pixels, roomFurniture), [segments, pixels, roomFurniture]);

  // kinds the range has no piece for are left out
  const shown = useMemo(() => groups.map((g) => ({ ...g, items: furnitureMatches(g.kind, g.colour) })).filter((g) => g.items.length), [groups]);
  const present = added.filter((a) => furniture.some((f) => f.id === a.id));

  if (!shown.length && !present.length) return null;

  const add = (it: ApplianceDef, kind: AddKind) => {
    const { walls, furniture: all } = useScene.getState().scene;
    const b = sceneBounds(walls, all);
    const id = useScene.getState().addFurniture(furnitureFromAppliance(it, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }));
    if (id) onAdded([{ id, label: `${kind.name} · ${applianceName(it)}` }]);
  };
  const remove = (id: string) => {
    const st = useScene.getState();
    st.select({ kind: 'furniture', id });
    st.deleteSelection();
    useReference.getState().removeFurnitureId(id);
  };

  return (
    <section>
      <h3>{t('ref.missing.title')}</h3>
      <div className="muted small">
        {t('ref.missing.note')}
      </div>
      {shown.map((g) => (
        <div key={g.kind.key} className="refstudio-missing">
          <div className="row1">
            {g.colour && <i className="sw" style={{ background: hex(g.colour) }} title={t('ref.missing.colour', { hex: hex(g.colour) })} />}
            <b>{g.kind.name}</b>
          </div>
          <div className="refstudio-products">
            {g.items.map((it) => (
              <div key={it.id} className="refstudio-product" title={`${applianceName(it)} · ${it.type}`}>
                <div className="ph refstudio-product-icon"><FurnitureThumb id={it.id} alt={applianceName(it)} /></div>
                <div className="name">{applianceName(it)}</div>
                <div className="muted">{it.type}</div>
                <div className="muted">{Math.round(it.dims.width * 100)}×{Math.round(it.dims.depth * 100)}×{Math.round(it.dims.height * 100)} cm</div>
                <button className="small-btn" onClick={() => add(it, g.kind)}>{t('ref.missing.add')}</button>
              </div>
            ))}
          </div>
        </div>
      ))}
      {present.length > 0 && (
        <div className="refstudio-ai-status ok">
          {present.map((a) => (
            <div key={a.id} className="studio-row">
              <span>{t('ref.missing.added', { label: a.label })}</span>
              {onAdjust && <button className="small-btn" onClick={() => onAdjust(a.id)} title={t('ref.adjust.open3dTitle')}>{t('ref.adjust.open3d')}</button>}
              <button className="small-btn" onClick={() => remove(a.id)} title={t('ref.missing.removeTitle')}>{t('ref.missing.remove')}</button>
            </div>
          ))}
          <div>{t('ref.missing.placed')}</div>
          <button className="small-btn" onClick={onReloadScene}>{t('ref.missing.refresh')}</button>
        </div>
      )}
    </section>
  );
}
