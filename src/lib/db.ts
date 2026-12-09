import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Scene } from '../types/scene';

/**
 * IndexedDB layout
 *  - projects: saved scenes
 *  - assets:   binary blobs (floor-plan images, user GLBs)
 *  - cache:    remote downloads (catalog chunks, GLB models) keyed by URL
 *  - kv:       small settings (last project id, preferences)
 */
interface PlannerDB extends DBSchema {
  projects: { key: string; value: Scene; indexes: { updatedAt: number } };
  assets: { key: string; value: { id: string; blob: Blob; name: string; createdAt: number } };
  cache: { key: string; value: { url: string; data: ArrayBuffer | string; storedAt: number } };
  kv: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<PlannerDB>> | null = null;

export function db() {
  if (!dbPromise) {
    // keeps its original name so projects saved before the rename still load
    dbPromise = openDB<PlannerDB>('ikea-room-planner', 1, {
      upgrade(d) {
        const projects = d.createObjectStore('projects', { keyPath: 'id' });
        projects.createIndex('updatedAt', 'updatedAt');
        d.createObjectStore('assets', { keyPath: 'id' });
        d.createObjectStore('cache', { keyPath: 'url' });
        d.createObjectStore('kv');
      },
    });
  }
  return dbPromise;
}

export const projectsDb = {
  async list() {
    const all = await (await db()).getAllFromIndex('projects', 'updatedAt');
    return all.reverse().map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt }));
  },
  async get(id: string) {
    return (await db()).get('projects', id);
  },
  async put(scene: Scene) {
    await (await db()).put('projects', scene);
  },
  async remove(id: string) {
    await (await db()).delete('projects', id);
  },
};

export const assetsDb = {
  async put(id: string, blob: Blob, name: string) {
    await (await db()).put('assets', { id, blob, name, createdAt: Date.now() });
  },
  async get(id: string) {
    return (await db()).get('assets', id);
  },
  async remove(id: string) {
    await (await db()).delete('assets', id);
  },
};

export const cacheDb = {
  async get(url: string) {
    return (await db()).get('cache', url);
  },
  async put(url: string, data: ArrayBuffer | string) {
    await (await db()).put('cache', { url, data, storedAt: Date.now() });
  },
};

export const kv = {
  async get<T>(key: string): Promise<T | undefined> {
    return (await db()).get('kv', key) as Promise<T | undefined>;
  },
  async set(key: string, value: unknown) {
    await (await db()).put('kv', value, key);
  },
};
