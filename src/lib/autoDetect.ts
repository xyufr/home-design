import { nanoid } from 'nanoid';
import { useScene } from '../store/sceneStore';
import { applyRecognition, localRecognizer } from '../services/recognition';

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
  if (st.scene.walls.length && !window.confirm('当前项目已有墙体。用自动识别的结果替换它们吗？（可用 Ctrl+Z 撤销）')) return;
  running = true;
  toast('正在识别墙体…');
  try {
    const result = await localRecognizer.recognize({
      image: bg.src,
      pixelWidth: bg.pixelWidth,
      pixelHeight: bg.pixelHeight,
      metersPerPixel: bg.metersPerPixel,
    });
    const { walls, openings } = applyRecognition(result, bg, st.scene.settings.defaultWallThickness, () => nanoid(8));
    if (!walls.length) {
      toast(result.warnings?.[0] ?? '未识别到墙体');
      return;
    }
    useScene.getState().setStructure(walls, openings);
    const doors = openings.filter((o) => o.type === 'door').length;
    const windows = openings.length - doors;
    toast(`已识别 ${walls.length} 段墙、${doors} 扇门、${windows} 扇窗 · 可手动调整，Ctrl+Z 撤销`);
  } catch (e) {
    toast(`识别失败：${(e as Error).message}`);
  } finally {
    running = false;
  }
}
