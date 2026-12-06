import type { Opening, Vec2, Wall } from '../../types/scene';

/**
 * Floor-plan recognition contract (phase 2).
 *
 * A recognizer takes the uploaded plan image and returns walls/openings in
 * IMAGE PIXEL coordinates. The app converts them to plan metres using the
 * calibrated background (x/y offset + metersPerPixel), so recognizers never
 * need to know about scale.
 */
export interface RecognitionInput {
  /** PNG/JPG data URL or Blob of the plan */
  image: Blob | string;
  pixelWidth: number;
  pixelHeight: number;
  /** calibrated scale of the image, if known (metres per pixel) */
  metersPerPixel?: number;
  /** optional hint, e.g. "French apartment plan, cotes in cm" */
  hint?: string;
  signal?: AbortSignal;
}

export interface RecognizedWall {
  a: Vec2;
  b: Vec2;
  /** pixels */
  thickness?: number;
  confidence?: number;
}

export interface RecognizedOpening {
  type: Opening['type'];
  /** index into walls[] */
  wallIndex: number;
  /** centre, pixels along the wall from wall.a */
  offset: number;
  /** pixels */
  width: number;
  confidence?: number;
}

export interface RecognitionResult {
  walls: RecognizedWall[];
  openings: RecognizedOpening[];
  /** optional scale suggestion, e.g. read from dimension text on the plan */
  metersPerPixel?: number;
  warnings?: string[];
}

export interface FloorplanRecognizer {
  id: 'gemini' | 'opencv' | string;
  label: string;
  /** false when missing config (API key / worker URL / wasm) */
  available(): boolean;
  recognize(input: RecognitionInput): Promise<RecognitionResult>;
}

export type { Wall };
