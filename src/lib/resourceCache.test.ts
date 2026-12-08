import { describe, expect, it } from 'vitest';
import { RefCountedCache, qmm } from './resourceCache';

describe('RefCountedCache', () => {
  it('shares instances and disposes when refCount reaches 0 (immediate policy)', () => {
    let created = 0;
    let disposed = 0;
    const cache = new RefCountedCache<{ id: number; dispose: () => void }>({ maxIdleEntries: 0, idleTtlMs: 0 });
    const make = () => ({ id: ++created, dispose: () => { disposed++; } });

    const a = cache.acquire('k1', make);
    const b = cache.acquire('k1', make);
    expect(a).toBe(b);
    expect(created).toBe(1);
    expect(cache.refCount('k1')).toBe(2);

    cache.release('k1');
    expect(disposed).toBe(0);
    expect(cache.refCount('k1')).toBe(1);

    cache.release('k1');
    expect(disposed).toBe(1);
    expect(cache.get('k1')).toBeUndefined();
    expect(cache.getStats()).toMatchObject({ entries: 0, hits: 1, misses: 1, disposed: 1 });
  });

  it('retains bounded idle entries and purges unused entries on demand', () => {
    let disposed = 0;
    const cache = new RefCountedCache<{ dispose: () => void }>({ maxIdleEntries: 2, idleTtlMs: 60_000 });
    const make = () => ({ dispose: () => { disposed++; } });

    cache.acquire('a', make);
    cache.acquire('b', make);
    cache.acquire('c', make);
    cache.release('a');
    cache.release('b');
    expect(disposed).toBe(0);
    expect(cache.getStats().idleEntries).toBe(2);

    // 3rd idle entry exceeds maxIdleEntries=2 → evicts oldest ('a')
    cache.release('c');
    expect(disposed).toBe(1);
    expect(cache.get('a')).toBeUndefined();

    // Re-acquiring 'b' hits cache without creating a new entry
    const beforeMisses = cache.getStats().misses;
    cache.acquire('b', make);
    expect(cache.getStats().misses).toBe(beforeMisses);
    expect(cache.refCount('b')).toBe(1);

    // purgeUnused drops 'c' (0 refs) while keeping active 'b' (1 ref)
    expect(cache.purgeUnused()).toBe(1);
    expect(cache.get('b')).toBeDefined();
    expect(cache.get('c')).toBeUndefined();
    cache.disposeAll();
  });

  it('quantizes dimensions to millimetres stably', () => {
    expect(qmm(0.800000001)).toBe(800);
    expect(qmm(1.2346)).toBe(1235);
  });
});
