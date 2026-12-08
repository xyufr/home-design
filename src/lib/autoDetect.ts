import { nanoid } from 'nanoid';
import { useScene } from '../store/sceneStore';
import { applyRecognition, localRecognizer } from '../services/recognition';
import { t } from '../i18n';
import { pruneClutter } from './wallCleanup';

/** Show a transient message (App renders it). */
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent('irp:toast', { detail: message }));
}

let running = false;

/**
 * Recognise walls, doors and windows on the calibrated floor-plan image and
 * put them in the scene as one undoable step. Asks before replacing walls
 * that are already there.
 */
export async function detectWallsFromPlan() {
  const st = useScene.getState();
  const bg = st.scene.background;
  if (!bg || running) return;
  if (st.scene.walls.length && !window.confirm(t('detect.confirmReplace'))) return;
  running = true;
  toast(t('detect.running'));
  try {
    const result = await localRecognizer.recognize({
      image: bg.src,
      pixelWidth: bg.pixelWidth,
      pixelHeight: bg.pixelHeight,
      metersPerPixel: bg.metersPerPixel,
    });
    const raw = applyRecognition(result, bg, st.scene.settings.defaultWallThickness, () => nanoid(8));
    // only the building: walls with their doors and windows, no furniture edges or debris
    const { walls, openings } = pruneClutter(raw.walls, raw.openings);
    if (!walls.length) {
      toast(result.warnings?.[0] ?? t('detect.none'));
      return;
    }
    useScene.getState().setStructure(walls, openings);
    const doors = openings.filter((o) => o.type === 'door').length;
    const windows = openings.length - doors;
    toast(t('detect.done', { walls: walls.length, doors, windows }));
  } catch (e) {
    toast(t('detect.failed', { msg: (e as Error).message }));
  } finally {
    running = false;
  }
}

/** 清除杂物: drop wall pieces that are not part of the building (see pruneClutter), as one undoable step */
export function removeWallClutter() {
  const st = useScene.getState();
  const { walls, openings, removed } = pruneClutter(st.scene.walls, st.scene.openings);
  if (!removed) {
    toast(t('detect.cleanNone'));
    return;
  }
  st.setStructure(walls, openings);
  toast(t('detect.cleaned', { n: removed }));
}
