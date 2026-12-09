import { create } from 'zustand';
import { nanoid } from 'nanoid';
import { assetsDb, kv } from '../../lib/db';
import { compressImage, generate, AiRenderError, type Compressed } from '../../services/aiRender/client';
import { MAX_INPUT_IMAGES, OUTPUT_PRICE_USD, type AiRenderConfig, type ImageSize } from '../../services/aiRender/protocol';
import { buildPrompt, imageCaption, type CameraMode, type PromptOptions } from './prompt';

/**
 * AI Render jobs and the gallery history. Jobs run in the background (a
 * fetch to the Worker): the editor and the studio stay usable, and a job
 * keeps going when the studio is closed. Results are separate images in
 * IndexedDB (assets `airender:<id>:source|result|ref<n>`, list in kv
 * `airender:history`): nothing here ever changes the 3D scene.
 */

/** Image 1 is sent with its longest side at most this; reference photos at REF_MAX */
export const SOURCE_MAX = 2048;
export const REF_MAX = 1536;
const HISTORY_KEY = 'airender:history';
const HISTORY_LIMIT = 40;

export interface AiRef extends Compressed {
  id: string;
  name: string;
  url: string;
}

export interface AiRecord {
  id: string;
  createdAt: number;
  sceneId: string;
  sceneName: string;
  model: string;
  mock: boolean;
  camera: CameraMode;
  options: PromptOptions;
  /** the prompt as sent */
  prompt: string;
  /** the prompt was written by hand */
  promptEdited: boolean;
  imageSize: ImageSize;
  aspect: string;
  seconds: number;
  refCount: number;
  source: { width: number; height: number };
  resultMime: string;
  /** text the model answered with the image */
  note?: string;
}

/** everything a generation needs, kept so a failed one can be retried and a result regenerated */
export interface JobInput {
  /** the 3D render as exported (PNG), shown as "Original 3D Render" */
  sourcePng: Blob;
  source: Compressed;
  refs: AiRef[];
  prompt: string;
  promptEdited: boolean;
  options: PromptOptions;
  imageSize: ImageSize;
  aspect: string;
  camera: CameraMode;
  sceneId: string;
  sceneName: string;
}

export type JobStatus = 'running' | 'done' | 'error' | 'cancelled';

export interface AiJob {
  id: string;
  status: JobStatus;
  startedAt: number;
  finishedAt?: number;
  error?: { message: string; status: number; code?: string };
  recordId?: string;
  input: JobInput;
}

interface AiState {
  jobs: AiJob[];
  history: AiRecord[];
  loaded: boolean;
  /** estimated spend of this browser session, USD (real API calls only) */
  sessionCost: number;
  /** the record shown in the gallery */
  selected: string | null;
  galleryOpen: boolean;
  /** reference photos chosen for the next generation (Image 2…) */
  refs: AiRef[];
  addRefs: (files: { blob: Blob; name: string }[]) => Promise<number>;
  removeRef: (id: string) => void;
  clearRefs: () => void;
  loadHistory: () => Promise<void>;
  run: (config: AiRenderConfig, input: JobInput) => string;
  cancel: (jobId: string) => void;
  retry: (config: AiRenderConfig, jobId: string) => string | null;
  regenerate: (config: AiRenderConfig, recordId: string) => Promise<string | null>;
  remove: (recordId: string) => Promise<void>;
  dismissJob: (jobId: string) => void;
  select: (recordId: string | null) => void;
  setGalleryOpen: (open: boolean) => void;
}

const controllers = new Map<string, AbortController>();

export const estimateCost = (model: string, size: ImageSize, mock: boolean): number | null => (mock ? 0 : (OUTPUT_PRICE_USD[model]?.[size] ?? null));

export async function recordBlob(recordId: string, part: 'source' | 'result' | `ref${number}`): Promise<Blob | undefined> {
  return (await assetsDb.get(`airender:${recordId}:${part}`))?.blob;
}

async function saveHistory(list: AiRecord[]) {
  await kv.set(HISTORY_KEY, list);
}

export async function refFromBlob(blob: Blob, name: string): Promise<AiRef> {
  const c = await compressImage(blob, REF_MAX);
  return { ...c, id: nanoid(8), name, url: URL.createObjectURL(c.blob) };
}

export const useAiRender = create<AiState>((set, get) => {
  const patchJob = (id: string, patch: Partial<AiJob>) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));

  const execute = async (config: AiRenderConfig, job: AiJob) => {
    const ctrl = new AbortController();
    controllers.set(job.id, ctrl);
    const { input } = job;
    const total = 1 + input.refs.length;
    try {
      const res = await generate(
        config,
        {
          prompt: input.prompt,
          images: [
            { caption: imageCaption(0, total), mimeType: 'image/jpeg', data: input.source.base64 },
            ...input.refs.map((r, i) => ({ caption: imageCaption(i + 1, total), mimeType: 'image/jpeg', data: r.base64 })),
          ],
          aspectRatio: input.aspect,
          imageSize: input.imageSize,
        },
        ctrl.signal,
      );
      const finishedAt = Date.now();
      const record: AiRecord = {
        id: nanoid(10),
        createdAt: finishedAt,
        sceneId: input.sceneId,
        sceneName: input.sceneName,
        model: res.model,
        mock: config.mock,
        camera: input.camera,
        options: input.options,
        prompt: input.prompt,
        promptEdited: input.promptEdited,
        imageSize: input.imageSize,
        aspect: input.aspect,
        seconds: (finishedAt - job.startedAt) / 1000,
        refCount: input.refs.length,
        source: { width: input.source.width, height: input.source.height },
        resultMime: res.mimeType,
        note: res.text || undefined,
      };
      await assetsDb.put(`airender:${record.id}:source`, input.sourcePng, 'source.png');
      await assetsDb.put(`airender:${record.id}:result`, res.blob, 'result');
      for (const [i, r] of input.refs.entries()) await assetsDb.put(`airender:${record.id}:ref${i}`, r.blob, r.name);
      const history = [record, ...get().history];
      for (const old of history.splice(HISTORY_LIMIT)) void removeAssets(old);
      await saveHistory(history);
      const cost = estimateCost(config.model, input.imageSize, config.mock) ?? 0;
      set((s) => ({ history, selected: record.id, galleryOpen: true, sessionCost: s.sessionCost + cost }));
      patchJob(job.id, { status: 'done', finishedAt, recordId: record.id });
    } catch (e) {
      const err = e as Error;
      if (err.name === 'AbortError') patchJob(job.id, { status: 'cancelled', finishedAt: Date.now() });
      else patchJob(job.id, { status: 'error', finishedAt: Date.now(), error: { message: err.message, status: err instanceof AiRenderError ? err.status : 0, code: err instanceof AiRenderError ? err.code : undefined } });
    } finally {
      controllers.delete(job.id);
    }
  };

  const start = (config: AiRenderConfig, input: JobInput) => {
    const job: AiJob = { id: nanoid(8), status: 'running', startedAt: Date.now(), input };
    set((s) => ({ jobs: [job, ...s.jobs.filter((j) => j.status === 'running' || Date.now() - j.startedAt < 30 * 60 * 1000)].slice(0, 8) }));
    void execute(config, job);
    return job.id;
  };

  return {
    jobs: [],
    history: [],
    loaded: false,
    sessionCost: 0,
    selected: null,
    galleryOpen: false,
    refs: [],
    async addRefs(files) {
      const room = MAX_INPUT_IMAGES - 1 - get().refs.length;
      const added: AiRef[] = [];
      for (const f of files.slice(0, Math.max(0, room))) {
        if (!f.blob.type.startsWith('image/')) continue;
        try {
          added.push(await refFromBlob(f.blob, f.name));
        } catch {
          // not a decodable image: skipped
        }
      }
      set((s) => ({ refs: [...s.refs, ...added] }));
      return added.length;
    },
    removeRef(id) {
      const r = get().refs.find((x) => x.id === id);
      if (r) URL.revokeObjectURL(r.url);
      set((s) => ({ refs: s.refs.filter((x) => x.id !== id) }));
    },
    clearRefs() {
      for (const r of get().refs) URL.revokeObjectURL(r.url);
      set({ refs: [] });
    },
    async loadHistory() {
      if (get().loaded) return;
      const list = (await kv.get<AiRecord[]>(HISTORY_KEY)) ?? [];
      set({ history: Array.isArray(list) ? list : [], loaded: true });
    },
    run: start,
    cancel(jobId) {
      controllers.get(jobId)?.abort();
    },
    retry(config, jobId) {
      const job = get().jobs.find((j) => j.id === jobId);
      if (!job || job.status === 'running') return null;
      set((s) => ({ jobs: s.jobs.filter((j) => j.id !== jobId) }));
      return start(config, job.input);
    },
    async regenerate(config, recordId) {
      const r = get().history.find((x) => x.id === recordId);
      if (!r) return null;
      // every stored input read first, before any (slower) re-encoding, so a delete meanwhile cannot drop some
      const [sourcePng, ...refBlobs] = await Promise.all([recordBlob(r.id, 'source'), ...Array.from({ length: r.refCount }, (_, i) => recordBlob(r.id, `ref${i}`))]);
      if (!sourcePng || refBlobs.some((b) => !b)) return null;
      const refs: AiRef[] = [];
      for (const [i, b] of refBlobs.entries()) refs.push(await refFromBlob(b!, `ref${i + 1}.jpg`));
      const options = { ...r.options, references: refs.length };
      return start(config, {
        sourcePng,
        source: await compressImage(sourcePng, SOURCE_MAX, 0.92),
        refs,
        prompt: r.promptEdited ? r.prompt : buildPrompt(options),
        promptEdited: r.promptEdited,
        options,
        imageSize: r.imageSize,
        aspect: r.aspect,
        camera: r.camera,
        sceneId: r.sceneId,
        sceneName: r.sceneName,
      });
    },
    async remove(recordId) {
      const r = get().history.find((x) => x.id === recordId);
      const history = get().history.filter((x) => x.id !== recordId);
      set((s) => ({ history, selected: s.selected === recordId ? (history[0]?.id ?? null) : s.selected }));
      await saveHistory(history);
      if (r) await removeAssets(r);
    },
    dismissJob(jobId) {
      set((s) => ({ jobs: s.jobs.filter((j) => j.id !== jobId) }));
    },
    select(selected) {
      set({ selected });
    },
    setGalleryOpen(galleryOpen) {
      set({ galleryOpen });
    },
  };
});

async function removeAssets(r: AiRecord) {
  await assetsDb.remove(`airender:${r.id}:source`);
  await assetsDb.remove(`airender:${r.id}:result`);
  for (let i = 0; i < r.refCount; i++) await assetsDb.remove(`airender:${r.id}:ref${i}`);
}

/** jobs still waiting for the API */
export const runningJobs = (s: AiState) => s.jobs.filter((j) => j.status === 'running').length;
