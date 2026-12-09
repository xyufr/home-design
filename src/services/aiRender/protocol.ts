/**
 * Wire format of AI Render: Nano Banana (Gemini image models) through the
 * site Worker's `/api/ai-render` proxy. Shared by the browser (builds the
 * request body, reads the answer) and by site/worker.ts (adds the key, the
 * model and nothing else), so both stay in step.
 *
 * Two request styles, both documented by Google (checked 2026-12-09):
 *  - 'interactions'    POST {endpoint}/interactions, the documented way to call
 *                      `gemini-nano-banana-3` on generativelanguage.googleapis.com
 *                      (snake_case, `input` items, `response_format`, header
 *                      `Api-Revision`). The Worker writes the `model` field.
 *  - 'generateContent' POST {endpoint}/models/{model}:generateContent, the
 *                      documented shape for the earlier Nano Banana models
 *                      (gemini-2.5-flash-image, gemini-3-pro-image-preview).
 * Model id, endpoint, style and API revision are Worker settings
 * (wrangler.jsonc vars), never fixed in the browser.
 */

export type ApiStyle = 'interactions' | 'generateContent';
export type ImageSize = '1K' | '2K' | '4K';

export const IMAGE_SIZES: ImageSize[] = ['1K', '2K', '4K'];
/** reference images the model takes in one request, Image 1 included (Nano Banana 3: 14) */
export const MAX_INPUT_IMAGES = 14;

/** what GET /api/ai-render/config says about the proxy (no secrets) */
export interface AiRenderConfig {
  enabled: boolean;
  /** why it is not enabled: 'disabled' */
  reason?: string;
  model: string;
  apiStyle: ApiStyle;
  /** the Worker answers with Image 1 instead of calling the API (local testing, free) */
  mock: boolean;
  /** AI Enhance: the vision model that reads the photos and answers in JSON (POST /api/ai-vision) */
  visionModel?: string;
  /** vision models the Worker lets a visitor pick; the first is the default */
  visionModels?: string[];
}

export interface InputImage {
  /** what the image is for, said to the model just before it ("Image 1: …") */
  caption: string;
  mimeType: string;
  /** base64, no data: prefix */
  data: string;
}

export interface GenerateRequest {
  prompt: string;
  images: InputImage[];
  aspectRatio: string;
  imageSize: ImageSize;
}

/**
 * The body the browser sends for `style`. For 'interactions' it has no
 * `model`: the Worker adds the configured one (and refuses a body that names
 * its own), so the page cannot switch the key to another, dearer model.
 */
export function buildRequestBody(style: ApiStyle, r: GenerateRequest): Record<string, unknown> {
  if (style === 'interactions') {
    const input: Record<string, unknown>[] = [];
    for (const img of r.images) {
      input.push({ type: 'text', text: img.caption });
      input.push({ type: 'image', mime_type: img.mimeType, data: img.data });
    }
    input.push({ type: 'text', text: r.prompt });
    return {
      input,
      response_modalities: ['IMAGE'],
      response_format: { type: 'image', aspect_ratio: r.aspectRatio, image_size: r.imageSize },
    };
  }
  const parts: Record<string, unknown>[] = [];
  for (const img of r.images) {
    parts.push({ text: img.caption });
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  }
  parts.push({ text: r.prompt });
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: r.aspectRatio, imageSize: r.imageSize } },
  };
}

export interface ParsedResult {
  image: { mimeType: string; data: string } | null;
  /** text the model gave with (or instead of) the image */
  text: string;
  /** finishReason / blockReason when it is not a plain stop */
  blocked: string | null;
}

/**
 * Finds the generated image in either style's answer: interactions
 * `steps[].content[]` items `{type:'image', mime_type, data}` (also a flat
 * `outputs[]`), or generateContent `candidates[].content.parts[].inlineData`.
 * The last image wins: "thought" images, when returned, come first.
 */
export function parseResponse(json: unknown): ParsedResult {
  let image: ParsedResult['image'] = null;
  const texts: string[] = [];
  let blocked: string | null = null;
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 12 || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Record<string, unknown>;
    if (o.thought === true) return;
    const inline = (o.inlineData ?? o.inline_data) as Record<string, unknown> | undefined;
    if (inline && typeof inline.data === 'string') {
      image = { mimeType: String(inline.mimeType ?? inline.mime_type ?? 'image/png'), data: inline.data };
    } else if (o.type === 'image' && typeof o.data === 'string') {
      image = { mimeType: String(o.mime_type ?? o.mimeType ?? 'image/png'), data: o.data };
    } else if (typeof o.text === 'string' && (o.type === 'text' || o.type === undefined)) {
      texts.push(o.text);
    }
    for (const k of ['finishReason', 'finish_reason', 'blockReason', 'block_reason']) {
      const r = o[k];
      if (typeof r === 'string' && !/STOP$/i.test(r) && !/^(FINISH_REASON_UNSPECIFIED|BLOCK_REASON_UNSPECIFIED)$/.test(r)) blocked = r;
    }
    for (const [k, x] of Object.entries(o)) if (k !== 'data' && x && typeof x === 'object') walk(x, depth + 1);
  };
  walk(json, 0);
  return { image, text: texts.join('\n').trim(), blocked: image ? null : blocked };
}

/**
 * AI Enhance: a vision request that answers with JSON following `schema`.
 * Interactions API: `response_format {type:'text', mime_type:'application/json', schema}`
 * (Gemini structured output docs); generateContent: `generationConfig.responseMimeType`
 * and `responseJsonSchema`. Like buildRequestBody, no `model`: the Worker adds it.
 */
export interface VisionRequest {
  prompt: string;
  images: InputImage[];
  schema: Record<string, unknown>;
}

export function buildVisionBody(style: ApiStyle, r: VisionRequest): Record<string, unknown> {
  if (style === 'interactions') {
    const input: Record<string, unknown>[] = [];
    for (const img of r.images) {
      input.push({ type: 'text', text: img.caption });
      input.push({ type: 'image', mime_type: img.mimeType, data: img.data });
    }
    input.push({ type: 'text', text: r.prompt });
    return { input, response_format: { type: 'text', mime_type: 'application/json', schema: r.schema } };
  }
  const parts: Record<string, unknown>[] = [];
  for (const img of r.images) {
    parts.push({ text: img.caption });
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  }
  parts.push({ text: r.prompt });
  return { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', responseJsonSchema: r.schema } };
}

/**
 * The JSON a vision answer carries: `output_text` (Interactions), else the
 * text items of `steps[].content[]` / `candidates[].content.parts[]` (thoughts
 * skipped). Tolerates a fenced ```json block. Throws when there is none.
 */
export function parseVisionJson(json: unknown): unknown {
  let text = '';
  if (json && typeof json === 'object' && typeof (json as { output_text?: unknown }).output_text === 'string') text = (json as { output_text: string }).output_text;
  if (!text) text = parseResponse(json).text;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenced) text = fenced[1];
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in the answer');
  return JSON.parse(text.slice(start).trim());
}

/** the error message of a Google API / Worker error body */
export function errorMessage(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const e = (json as { error?: unknown }).error;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  return null;
}

/** the API's aspect ratio closest to width × height */
export const ASPECT_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
export function nearestAspect(width: number, height: number): string {
  const r = width / height;
  let best = '16:9';
  let err = Infinity;
  for (const a of ASPECT_RATIOS) {
    const [w, h] = a.split(':').map(Number);
    const e = Math.abs(Math.log(w / h / r));
    if (e < err) (err = e), (best = a);
  }
  return best;
}

/**
 * Published price per output image of gemini-nano-banana-3, standard tier, USD
 * (Gemini API pricing page, read 2026-12-09). There is NO free tier for this
 * model: every generation is billed to the key's Google Cloud project. Input
 * images and text are billed as input tokens on top. Prices change: the page
 * is the source of truth.
 */
export const PRICING_CHECKED = '2026-12-09';
export const PRICING_URL = 'https://ai.google.dev/gemini-api/docs/pricing';
export const OUTPUT_PRICE_USD: Record<string, Record<ImageSize, number>> = {
  'gemini-nano-banana-3': { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
};
