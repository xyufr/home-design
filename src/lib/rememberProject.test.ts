import { describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const projects = new Map<string, { id: string }>([['home', { id: 'home' }]]);
vi.mock('./db', () => ({
  kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v) },
  projectsDb: { get: async (id: string) => projects.get(id), put: async (s: { id: string }) => void projects.set(s.id, s) },
}));

const { duplicateProject, loadLastProject, rememberProject } = await import('./projectIO');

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

describe('duplicate project', () => {
  it('saves a separate copy with a new id and name, leaving the original', async () => {
    const original = { id: 'kitchen', name: 'Kitchen', updatedAt: 1, furniture: [{ id: 'f1' }] };
    projects.set('kitchen', original);
    const id = await duplicateProject('kitchen');
    expect(id).toBeTruthy();
    expect(id).not.toBe('kitchen');
    const copy = projects.get(id!) as unknown as typeof original;
    expect(copy.name).toContain('Kitchen');
    expect(copy.name).not.toBe('Kitchen');
    expect(copy.furniture).toEqual(original.furniture);
    expect(copy.furniture).not.toBe(original.furniture);
    expect(projects.get('kitchen')).toBe(original);
  });

  it('copies the open project as it is now, unsaved changes included', async () => {
    projects.set('den', { id: 'den', name: 'Den', updatedAt: 1, furniture: [] } as never);
    const open = { id: 'den', name: 'Den', updatedAt: 2, furniture: [{ id: 'new' }] };
    const id = await duplicateProject('den', open as never);
    expect((projects.get(id!) as unknown as typeof open).furniture).toEqual([{ id: 'new' }]);
  });

  it('does nothing for a project that is gone', async () => {
    expect(await duplicateProject('missing')).toBeNull();
  });
});
