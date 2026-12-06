import type { FloorplanRecognizer, RecognitionResult } from './types';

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
  label: 'OpenCV 本地识别',
  available: () => false,
  async recognize(): Promise<RecognitionResult> {
    throw new Error('OpenCV 户型识别将在第二阶段实现');
  },
};
