import { nanoid } from 'nanoid';
import { useScene } from '../../store/sceneStore';
import { analyzeVision, compressImage, generate, retryBusy } from '../../services/aiRender/client';
import type { AiRenderConfig } from '../../services/aiRender/protocol';
import { loadLibrary } from '../materials/library';
import { estimateIlluminant, extractFeatures, maskBox, photoKey } from '../reference/features';
import { matchLibrary, type LibraryStats } from '../reference/guess';
import { estimateLight, lightPatch, withLightPoint } from '../reference/lighting';
import { libraryStats } from '../reference/libraryStats';
import { emptyMask, fillPolygon, fillRect } from '../reference/regions';
import { analysisSize, photoBlob, photoPixels, saveMask } from '../reference/storage';
import { useReference } from '../reference/store';
import { targetKey } from '../reference/targets';
import type { AiAnalysis, AiObject, Binding, BindingTarget, LightPatch, MaterialGuess, ReferencePhoto, ReferenceState } from '../reference/types';
import { mockAnalysis, readAnalysis, regionOf, sceneInventory, analysisPrompt, ANALYSIS_SCHEMA } from './analysis';
import { cutPatch, extractTexture, patchJpeg, sampleQuad, textureFromImage, texturePrompt, type TextureSize } from './textureSet';

/**
 * AI Enhance actions. Every material change goes through the Photo Reference
 * store (one undo step each, saved with the project); the analysis itself is
 * kept beside it without an undo step. Nothing here touches furniture,
 * geometry, sizes or positions.
 */

/** the photo sent to the vision model: longest side (px) */
export const ANALYSIS_PX = 1536;
/** objects matched at least this surely are applied by Apply All without asking */
export const AUTO_CONFIDENCE = 0.5;

/** one photo → its analysis (vision model, or a sample in mock mode); stored with the project */
export async function analyzePhoto(config: AiRenderConfig, photo: ReferencePhoto, note: string, signal: AbortSignal, onRetry?: (attempt: number, waitMs: number) => void): Promise<AiAnalysis> {
  const furniture = useScene.getState().scene.furniture;
  let analysis: AiAnalysis;
  const blob = await photoBlob(photo.id);
  if (!blob) throw new Error(`photo missing: ${photo.name}`);
  const img = await compressImage(blob, ANALYSIS_PX);
  const { json, model } = await retryBusy(
    () =>
      analyzeVision(
        config,
        { prompt: analysisPrompt(sceneInventory(useScene.getState().scene), note), images: [{ caption: 'Image 1: the room photo', mimeType: 'image/jpeg', data: img.base64 }], schema: ANALYSIS_SCHEMA },
        signal,
      ),
    signal,
    onRetry,
  );
  if (json && typeof json === 'object' && (json as { mock?: unknown }).mock === true) analysis = mockAnalysis(photo.id, furniture, () => nanoid(8));
  else analysis = readAnalysis(json, photo.id, furniture, model, () => nanoid(8));
  useReference.getState().quiet((s) => ({ ...s, ai: [...s.ai.filter((a) => a.photoId !== photo.id), analysis] }));
  return analysis;
}

/** changes an object of a stored analysis (its match, picked by hand) */
export function updateObject(id: string, fn: (o: AiObject) => AiObject) {
  useReference.getState().quiet((s) => ({ ...s, ai: s.ai.map((a) => (a.objects.some((o) => o.id === id) ? { ...a, objects: a.objects.map((o) => (o.id === id ? fn(o) : o)) } : a)) }));
}

/** bindings of an AI object */
export const bindingOf = (s: ReferenceState, objectId: string) => s.bindings.find((b) => b.aiObjectId === objectId);

let statsCache: Promise<Map<string, LibraryStats>> | null = null;

/**
 * A Photo Reference binding for an AI object: the colour, gloss and texture
 * measured in its sample patch (white-balanced), the library material of the
 * class the model named, and (not for glass) the extracted PBR texture set.
 */
export async function makeBinding(o: AiObject, photo: ReferencePhoto, size: TextureSize, withTexture = true): Promise<Binding> {
  const target = o.match.target;
  if (!target) throw new Error('not matched');
  const px = await photoPixels(photo);
  const mask = emptyMask(px.width, px.height);
  fillPolygon(mask, sampleQuad(o).map(([x, y]) => [x * px.width, y * px.height]));
  if (!maskBox(mask.data, px.width, px.height)) fillRect(mask, o.box[0] * px.width, o.box[1] * px.height, o.box[2] * px.width, o.box[3] * px.height);
  const ctx = { illuminant: estimateIlluminant(px), key: photoKey(px) };
  let features = extractFeatures(px, mask.data, ctx);
  if (!features) {
    fillRect(mask, o.box[0] * px.width, o.box[1] * px.height, o.box[2] * px.width, o.box[3] * px.height);
    features = extractFeatures(px, mask.data, ctx);
  }
  if (!features) throw new Error('the patch is too small to measure');
  features = { ...features, roughness: o.material.roughness, metalness: o.material.metalness };
  const library = (await loadLibrary()).materials;
  statsCache ??= libraryStats().catch(() => new Map());
  const guess: MaterialGuess = { cls: o.material.cls, confidence: o.confidence, scores: [{ cls: o.material.cls, score: 1 }], reason: 'ai' };
  const candidates = matchLibrary(features, guess, library, await statsCache);
  const materialId = candidates[0]?.id ?? library.find((m) => m.class === o.material.cls)?.id ?? library[0]?.id ?? 'painted_matte';
  let texture: Binding['texture'];
  // glass is transmission and roughness only; plain paint needs no map
  if (withTexture && o.material.cls !== 'glass' && !(o.material.pattern === 'plain' && o.material.cls === 'painted')) {
    const blob = await photoBlob(photo.id);
    if (blob) texture = (await extractTexture(blob, o, features.albedo, size)).ref;
  }
  const box = maskBox(mask.data, mask.width, mask.height) ?? [0, 0, 1, 1];
  const k = 1 / analysisSize(photo).scale;
  return {
    id: nanoid(10),
    photoId: photo.id,
    label: regionOf(o, useScene.getState().scene.furniture),
    name: o.name,
    box: box.map((v) => Math.round(v * k)) as Binding['box'],
    maskKey: await saveMask(mask),
    source: 'ai',
    target,
    features,
    guess,
    candidates,
    materialId,
    manual: true,
    targetManual: !!o.match.manual,
    enabled: true,
    transferColor: true,
    aiObjectId: o.id,
    texture,
    adjust: { roughness: o.material.roughness, metalness: o.material.metalness, opacity: o.material.opacity },
  };
}

/** the same scene part (and glass apart from the rest): one binding replaces another */
const samePart = (a: BindingTarget, b: BindingTarget, glassA: boolean, glassB: boolean) =>
  targetKey(a) === targetKey(b) && glassA === glassB && (a.kind !== 'furniture' || b.kind !== 'furniture' || JSON.stringify(a.slots) === JSON.stringify(b.slots));

/** puts the bindings in, replacing what each object or scene part had: one undo step */
export function applyBindings(list: Binding[]) {
  if (!list.length) return;
  useReference.getState().change((s) => {
    const keep = s.bindings.filter((b) => !list.some((n) => n.aiObjectId === b.aiObjectId || samePart(n.target, b.target, n.guess.cls === 'glass', b.guess.cls === 'glass')));
    return { ...s, enabled: true, bindings: [...keep, ...list] };
  });
}

/** removes AI Enhance's bindings (all, or the given objects'): the original materials come back */
export function restoreMaterials(objectIds?: string[]) {
  useReference.getState().change((s) => ({ ...s, bindings: s.bindings.filter((b) => !b.aiObjectId || (objectIds && !objectIds.includes(b.aiObjectId))) }));
}

/** a hand-set parameter of an applied object (slider drags merge into one undo step) */
export function adjustBinding(objectId: string, patch: Partial<NonNullable<Binding['adjust']>>) {
  useReference.getState().change((s) => ({ ...s, bindings: s.bindings.map((b) => (b.aiObjectId === objectId ? { ...b, adjust: { ...b.adjust, ...patch } } : b)) }), { merge: `adjust:${objectId}:${Object.keys(patch).join(',')}` });
}

/**
 * Nano Banana 3 (paid): the perspective-corrected patch → a flat, seamless
 * texture of the same material; then the same map derivation. The new set
 * replaces the object's texture (the old one stays on disk for undo).
 */
export async function refineTexture(config: AiRenderConfig, o: AiObject, photo: ReferencePhoto, size: TextureSize, signal: AbortSignal) {
  const s = useReference.getState().state;
  const b = bindingOf(s, o.id);
  if (!b) throw new Error('apply the material first');
  const blob = await photoBlob(photo.id);
  if (!blob) throw new Error(`photo missing: ${photo.name}`);
  const { patch } = await cutPatch(blob, o, 1024);
  const jpeg = await compressImage(await patchJpeg(patch), 1024);
  const res = await generate(config, { prompt: texturePrompt(o), images: [{ caption: 'Image 1: the material patch', mimeType: 'image/jpeg', data: jpeg.base64 }], aspectRatio: '1:1', imageSize: size === 2048 ? '2K' : '1K' }, signal);
  // mock mode answers with Image 1 itself: still a valid (unrefined) texture
  const ref = await textureFromImage(res.blob, o, b.features.albedo, size);
  useReference.getState().change((st) => ({ ...st, bindings: st.bindings.map((x) => (x.aiObjectId === o.id ? { ...x, texture: { ...ref, refined: !config.mock } } : x)) }));
}

/** extracts the object's texture again (another texture size, or after a new analysis) */
export async function reextract(o: AiObject, photo: ReferencePhoto, size: TextureSize) {
  const b = bindingOf(useReference.getState().state, o.id);
  const blob = await photoBlob(photo.id);
  if (!b || !blob) return;
  const { ref } = await extractTexture(blob, o, b.features.albedo, size);
  useReference.getState().change((st) => ({ ...st, bindings: st.bindings.map((x) => (x.aiObjectId === o.id ? { ...x, texture: ref } : x)) }));
}


/**
 * The analysis' light → the studio's sun, sky and white balance, using the
 * same mapping as Photo Reference Studio: the photo's measured exposure and
 * shading, the model's light source position (its main window), colour
 * temperature and softness. One undo step; 恢复 brings the previous values back.
 */
export async function applyAnalysisLight(a: AiAnalysis, photo: ReferencePhoto, engine: { cameraAzimuth: number; windowAzimuths(): number[] }, current: LightPatch) {
  const px = await photoPixels(photo);
  let est = estimateLight(px, photo.id);
  const l = a.lighting;
  if (l) {
    const main = l.sources.find((s) => s.kind === 'sun') ?? l.sources.find((s) => s.kind === 'window') ?? l.sources[0];
    if (main) est = withLightPoint(est, [main.x, main.y]);
    est = { ...est, kelvin: l.kelvin, softness: l.softness, sunPatches: l.directSun ? Math.max(est.sunPatches, 0.01) : 0 };
  }
  const prev = useReference.getState().state.lightApplied;
  const base = prev?.before ?? current;
  const neutral = (await loadLibrary()).hdri.find((h) => h.id === 'overcast' && !h.sunInImage)?.id ?? null;
  const patch = lightPatch(est, engine.cameraAzimuth, engine.windowAzimuths().map((azimuth) => ({ azimuth })), base, neutral);
  if (l && !l.directSun && l.softness > 0.6) patch.sun = base.sun && patch.sun;
  useReference.getState().change((s) => ({ ...s, light: est, lightApplied: { patch, before: s.lightApplied?.before ?? current } }));
  return patch;
}

export function restoreLight() {
  useReference.getState().change((s) => (s.lightApplied ? { ...s, lightApplied: null } : s));
}
