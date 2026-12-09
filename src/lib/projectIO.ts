import { nanoid } from 'nanoid';
import { SCENE_VERSION, type Scene } from '../types/scene';
import { defaultSettings } from '../store/sceneStore';
import { kv, projectsDb } from './db';
import { t } from '../i18n';

const LAST_PROJECT = 'lastProjectId';

export async function saveProject(scene: Scene) {
  await projectsDb.put(scene);
  await kv.set(LAST_PROJECT, scene.id);
}

/**
 * Remember the open project, so a reload reopens it — opening one from the
 * menu does not save it. Only a project that is saved (in the list) counts.
 */
export async function rememberProject(id: string) {
  if (await projectsDb.get(id)) await kv.set(LAST_PROJECT, id);
}

/**
 * Save a copy of a project under a new id and a "… copy" name; it does not
 * open it. The open project is copied as it is now, unsaved changes included.
 * Returns the copy's id, or null if the project is gone.
 */
export async function duplicateProject(id: string, open?: Scene): Promise<string | null> {
  const source = open?.id === id ? open : await projectsDb.get(id);
  if (!source) return null;
  const copy: Scene = { ...structuredClone(source), id: nanoid(), name: t('menu.copyName', { name: source.name }), updatedAt: Date.now() };
  await projectsDb.put(copy);
  return copy.id;
}

export async function loadLastProject(): Promise<Scene | null> {
  const id = await kv.get<string>(LAST_PROJECT);
  return id ? (await projectsDb.get(id)) ?? null : null;
}

export function exportSceneJson(scene: Scene) {
  const blob = new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${scene.name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'scene'}.room.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Validate and migrate an imported Scene JSON. Throws on malformed input. */
export function parseSceneJson(text: string): Scene {
  const raw = JSON.parse(text) as Partial<Scene>;
  if (typeof raw !== 'object' || raw == null) throw new Error(t('io.notObject'));
  if (!Array.isArray(raw.walls) || !Array.isArray(raw.furniture)) throw new Error(t('io.missingFields'));
  if ((raw.version ?? 1) > SCENE_VERSION) throw new Error(t('io.newerVersion', { v: String(raw.version), max: SCENE_VERSION }));
  const now = Date.now();
  return {
    version: SCENE_VERSION,
    // imported files get a fresh id so they never overwrite an existing project
    id: nanoid(10),
    name: raw.name ?? t('project.imported'),
    createdAt: raw.createdAt ?? now,
    updatedAt: now,
    settings: { ...defaultSettings, ...(raw.settings ?? {}) },
    background: raw.background ?? null,
    walls: raw.walls,
    openings: raw.openings ?? [],
    furniture: raw.furniture,
    ...(Array.isArray(raw.rooms) ? { rooms: raw.rooms } : {}),
    ...(raw.render && typeof raw.render === 'object' ? { render: raw.render } : {}),
  };
}
