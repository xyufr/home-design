import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Scene } from '../types/scene';

/**
 * IndexedDB layout
 *  - projects: saved scenes
 *  - assets:   binary blobs (floor-plan images, user GLBs)
 *  - cache:    remote downloads (GLB models) keyed by URL
 *  - kv:       small settings (last project id, preferences)
 */
interface PlannerDB extends DBSchema {
  projects: { key: string; value: Scene; indexes: { updatedAt: number } };
  assets: { key: string; value: { id: string; blob: Blob; name: string; createdAt: number } };
  cache: { key: string; value: { url: string; data: ArrayBuffer | string; storedAt: number } };
  kv: { key: string; value: unknown };
}

export const DB_NAME = 'diyhome-planner';
/** the database's name before the planner dropped the IKEA catalogue; its data moves to DB_NAME */
const OLD_DB_NAME = 'ikea-room-planner';
/** what moves over: the old download cache only held the IKEA catalogue, so it is left behind */
const MOVED_STORES = ['projects', 'assets', 'kv'] as const;

let dbPromise: Promise<IDBPDatabase<PlannerDB>> | null = null;

export function db() {
  dbPromise ??= openDB<PlannerDB>(DB_NAME, 1, {
    upgrade(d) {
      const projects = d.createObjectStore('projects', { keyPath: 'id' });
      projects.createIndex('updatedAt', 'updatedAt');
      d.createObjectStore('assets', { keyPath: 'id' });
      d.createObjectStore('cache', { keyPath: 'url' });
      d.createObjectStore('kv');
    },
  }).then(async (d) => {
    await moveOldDatabase(d).catch((e) => console.warn('could not move projects from the old database', e));
    return d;
  });
  return dbPromise;
}

/**
 * Projects, uploaded files and settings saved under the old database name
 * are copied into this one, then the old database is deleted. A record this
 * database already has is never overwritten, so running again (an earlier
 * move cut short, another tab still holding the old database) is harmless.
 */
async function moveOldDatabase(target: IDBPDatabase<PlannerDB>) {
  // only browsers that can list databases are asked; elsewhere the old one is opened to look (an empty one is made and deleted)
  if (indexedDB.databases) {
    const names = (await indexedDB.databases()).map((i) => i.name);
    if (!names.includes(OLD_DB_NAME)) return;
  }
  const old = await openDB(OLD_DB_NAME);
  try {
    for (const store of MOVED_STORES) {
      if (!old.objectStoreNames.contains(store)) continue;
      const [keys, values] = await Promise.all([old.getAllKeys(store), old.getAll(store)]);
      const tx = target.transaction(store, 'readwrite');
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i] as string;
        if (await tx.store.getKey(key)) continue;
        // projects and assets carry their key in the record; kv keeps it apart
        if (store === 'kv') await tx.store.put(values[i], key);
        else await tx.store.put(values[i]);
      }
      await tx.done;
    }
  } finally {
    old.close();
  }
  // waits while another open tab still holds the old database; nothing here waits for it
  void deleteDB(OLD_DB_NAME);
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
  /** deletes every cached download whose URL starts with `prefix`; resolves to how many */
  async dropPrefix(prefix: string) {
    const tx = (await db()).transaction('cache', 'readwrite');
    let n = 0;
    for await (const cur of tx.store.iterate(IDBKeyRange.bound(prefix, prefix + '\uffff'))) {
      await cur.delete();
      n++;
    }
    await tx.done;
    return n;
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
