import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const projects = new Map<string, { id: string }>([['home', { id: 'home' }]]);
vi.mock('./db', () => ({
  kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v) },
  projectsDb: { get: async (id: string) => projects.get(id), put: async (s: { id: string }) => void projects.set(s.id, s) },
}));

const { loadLastProject, rememberProject } = await import('./projectIO');

describe('last project', () => {
  it('reopens the project last opened, not only the last saved', async () => {
    store.set('lastProjectId', 'all');
    projects.set('all', { id: 'all' });
    await rememberProject('home');
    expect((await loadLastProject())?.id).toBe('home');
  });

  it('ignores a project that was never saved', async () => {
    await rememberProject('scratch');
    expect((await loadLastProject())?.id).toBe('home');
  });
});
