import type { BackgroundImage, Scene } from '../../types/scene';
import type { FloorplanRecognizer, RecognitionResult } from './types';
import { geminiRecognizer } from './gemini';
import { opencvRecognizer } from './opencv';
import { localRecognizer } from './local';

export * from './types';
export const recognizers: FloorplanRecognizer[] = [localRecognizer, opencvRecognizer, geminiRecognizer];
export { localRecognizer };

/**
 * Convert a pixel-space recognition result into scene walls/openings (metres).
 * Every wall gets the project's default thickness (15 cm unless changed):
 * the line widths on a plan image (often a few cm on scan / app plans) are
 * drawing strokes, not real wall thicknesses.
 */
export function applyRecognition(result: RecognitionResult, bg: BackgroundImage, defaultThickness: number, makeId: () => string): Pick<Scene, 'walls' | 'openings'> {
  const k = result.metersPerPixel ?? bg.metersPerPixel;
  const toM = (p: { x: number; y: number }) => ({ x: bg.x + p.x * k, y: bg.y + p.y * k });
  const walls = result.walls.map((w) => ({ id: makeId(), a: toM(w.a), b: toM(w.b), thickness: defaultThickness }));
  const openings = result.openings
    .filter((o) => walls[o.wallIndex])
    .map((o) => ({
      id: makeId(),
      wallId: walls[o.wallIndex].id,
      type: o.type,
      offset: o.offset * k,
      width: o.width * k,
      height: o.type === 'door' ? 2.1 : 1.2,
      sill: o.type === 'door' ? 0 : 0.9,
    }));
  return { walls, openings };
}
