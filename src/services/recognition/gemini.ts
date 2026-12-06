import { workerEndpoint } from '../deploy/cloudflare';
import type { FloorplanRecognizer, RecognitionResult } from './types';

/**
 * Gemini vision recognizer — RESERVED, not implemented in phase 1.
 *
 * Design: the browser never holds the API key. It POSTs the plan image to the
 * Cloudflare Worker route `/api/recognize/gemini`, which calls Gemini with a
 * JSON-schema response format matching RecognitionResult and returns it.
 */
export const geminiRecognizer: FloorplanRecognizer = {
  id: 'gemini',
  label: 'Gemini 视觉识别',
  available: () => Boolean(workerEndpoint()),
  async recognize(input): Promise<RecognitionResult> {
    const base = workerEndpoint();
    if (!base) throw new Error('未配置 VITE_WORKER_URL，无法调用 Gemini 识别');
    const body = new FormData();
    body.append('image', typeof input.image === 'string' ? await (await fetch(input.image)).blob() : input.image);
    if (input.hint) body.append('hint', input.hint);
    const res = await fetch(`${base}/api/recognize/gemini`, { method: 'POST', body, signal: input.signal });
    if (!res.ok) throw new Error(`识别失败 ${res.status}`);
    return (await res.json()) as RecognitionResult;
  },
};
