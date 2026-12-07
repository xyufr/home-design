import { workerEndpoint } from '../deploy/cloudflare';
import type { FloorplanRecognizer, RecognitionResult } from './types';
import { t } from '../../i18n';

/**
 * Gemini vision recognizer — RESERVED, not implemented in phase 1.
 *
 * Design: the browser never holds the API key. It POSTs the plan image to the
 * Cloudflare Worker route `/api/recognize/gemini`, which calls Gemini with a
 * JSON-schema response format matching RecognitionResult and returns it.
 */
export const geminiRecognizer: FloorplanRecognizer = {
  id: 'gemini',
  get label() {
    return t('recog.gemini');
  },
  available: () => Boolean(workerEndpoint()),
  async recognize(input): Promise<RecognitionResult> {
    const base = workerEndpoint();
    if (!base) throw new Error(t('recog.geminiNoUrl'));
    const body = new FormData();
    body.append('image', typeof input.image === 'string' ? await (await fetch(input.image)).blob() : input.image);
    if (input.hint) body.append('hint', input.hint);
    const res = await fetch(`${base}/api/recognize/gemini`, { method: 'POST', body, signal: input.signal });
    if (!res.ok) throw new Error(t('recog.failed', { status: res.status }));
    return (await res.json()) as RecognitionResult;
  },
};
