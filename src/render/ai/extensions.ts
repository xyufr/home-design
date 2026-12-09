import type { RenderEngine } from '../RenderEngine';
import { controlMaps } from '../reference/exports';

/**
 * Reserved extension points of AI Render. Not wired into the UI yet.
 *
 * Conditioning maps (depth / normal / segmentation) can already be made: the
 * Photo Reference export (reference/exports.ts) renders them from the same
 * camera, so a later model that takes them as extra guidance can be sent
 * them with no new rendering code.
 *
 * Interactive scenes and walkthrough videos are interfaces only: their APIs
 * must be checked against the providers' documentation before anything is
 * built on them. No endpoint is assumed here.
 */

export type ConditioningKind = 'depth' | 'normal' | 'segmentation';

export interface ConditioningMaps {
  width: number;
  height: number;
  maps: Partial<Record<ConditioningKind, Blob>>;
}

/** depth (near = white), camera-space normals and object-id segmentation of the studio's current view */
export async function exportConditioningMaps(engine: RenderEngine, kinds: ConditioningKind[], width: number, height: number, signal: AbortSignal): Promise<ConditioningMaps> {
  const m = await controlMaps(engine, width, height, 1, () => undefined, signal);
  const all: Record<ConditioningKind, Blob> = { depth: m.depth, normal: m.normal, segmentation: m.objectId };
  return { width, height, maps: Object.fromEntries(kinds.map((k) => [k, all[k]])) };
}

/** an interactive, explorable photoreal scene made from an AI render (e.g. PlayBanana3) */
export interface InteractiveSceneProvider {
  id: string;
  label: string;
  available(): Promise<boolean>;
  create(input: { image: Blob; depth?: Blob; prompt: string }, signal: AbortSignal): Promise<{ url: string }>;
}

/** a walkthrough video of the home made from AI renders (e.g. Google Flow) */
export interface WalkthroughVideoProvider {
  id: string;
  label: string;
  available(): Promise<boolean>;
  create(input: { keyframes: Blob[]; prompt: string; seconds: number }, signal: AbortSignal): Promise<{ video: Blob } | { url: string }>;
}

/** registered providers; empty until one is implemented against a confirmed API */
export const interactiveSceneProviders: InteractiveSceneProvider[] = [];
export const walkthroughVideoProviders: WalkthroughVideoProvider[] = [];
