import type { FloorplanRecognizer, RecognitionResult } from './types';
import { t } from '../../i18n';

/**
 * OpenCV.js recognizer — RESERVED, not implemented in phase 1.
 *
 * Planned pipeline (fully client-side, no paid API):
 *   grayscale → adaptive threshold → morphological close (remove text/hatching)
 *   → thin to skeleton → HoughLinesP → merge collinear segments → snap corners
 *   → detect door arcs / window triple-lines as openings.
 * opencv.js (~8 MB wasm) will be lazy-loaded from /opencv/opencv.js only when
 * the user triggers recognition, ideally inside a Web Worker.
 */
export const opencvRecognizer: FloorplanRecognizer = {
  id: 'opencv',
  get label() {
    return t('recog.opencv');
  },
  available: () => false,
  async recognize(): Promise<RecognitionResult> {
    throw new Error(t('recog.opencvLater'));
  },
};
