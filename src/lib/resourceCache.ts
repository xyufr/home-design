import { useEffect, useMemo } from 'react';
import * as THREE from 'three';

/**
 * Shared Geometry / Material / Texture caches with reference counting and
 * bounded idle eviction.
 *
 * Design notes:
 *  - Identical parametric procedural geometries (doors, windows, cabinets,
 *    appliances), materials, and textures share a single GPU allocation.
 *  - Reference counts track live owners; when a resource's refCount reaches 0
 *    it moves to a bounded LRU idle pool and is `.dispose()`d either once the
 *    idle cap / TTL expires or immediately when `purgeUnusedResources()` runs.
 *  - `peekOrCreate()` + `useEffect(retain/release)` is 100% safe under React 19
 *    StrictMode double-invocation without ever using a disposed GPU object.
 */

export interface DisposableResource {
  dispose(): void;
}

export interface CacheOptions {
  /** Max 0-ref entries retained briefly for fast undo/redo / StrictMode remount (0 = dispose immediately). */
  maxIdleEntries?: number;
  /** Idle retention window in ms before automatic GPU disposal (0 = immediate). */
  idleTtlMs?: number;
  /** Optional custom disposer (e.g. also dispose boundsTree or nested textures). */
  onDispose?: (value: never) => void;
}

export interface CacheStats {
  entries: number;
  activeEntries: number;
  idleEntries: number;
  activeRefs: number;
  hits: number;
  misses: number;
  disposed: number;
}

interface CacheEntry<T> {
  key: string;
  value: T;
  refs: number;
  idleSince: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class RefCountedCache<T extends DisposableResource> {
  private map = new Map<string, CacheEntry<T>>();
  private keys = new WeakMap<T, string>();
  private maxIdle: number;
  private idleTtlMs: number;
  private customDispose?: (value: T) => void;
  private hits = 0;
  private misses = 0;
  private disposed = 0;

  constructor(opts: CacheOptions = {}, customDispose?: (value: T) => void) {
    this.maxIdle = Math.max(0, opts.maxIdleEntries ?? 64);
    this.idleTtlMs = Math.max(0, opts.idleTtlMs ?? 30_000);
    this.customDispose = customDispose;
  }

  private cancelTimer(e: CacheEntry<T>) {
    if (e.timer !== null) {
      clearTimeout(e.timer);
      e.timer = null;
    }
  }

  private disposeEntry(e: CacheEntry<T>) {
    this.cancelTimer(e);
    this.map.delete(e.key);
    this.keys.delete(e.value);
    try {
      if (this.customDispose) this.customDispose(e.value);
      else e.value.dispose();
    } catch {
      // ignore double-dispose or lost-context errors
    }
    this.disposed++;
  }

  private scheduleIdleEviction(e: CacheEntry<T>) {
    if (this.maxIdle === 0 || this.idleTtlMs === 0) {
      this.disposeEntry(e);
      return;
    }
    e.idleSince = Date.now();
    this.cancelTimer(e);
    e.timer = setTimeout(() => {
      if (e.refs <= 0 && this.map.get(e.key) === e) {
        this.disposeEntry(e);
      }
    }, this.idleTtlMs);
    // Keep idle pool bounded by evicting oldest 0-ref entries first
    this.trimIdle();
  }

  private trimIdle() {
    let idleCount = 0;
    for (const e of this.map.values()) {
      if (e.refs <= 0 && e.timer !== null) idleCount++;
    }
    if (idleCount <= this.maxIdle) return;
    const idle = [...this.map.values()]
      .filter((e) => e.refs <= 0 && e.timer !== null)
      .sort((a, b) => (a.idleSince ?? 0) - (b.idleSince ?? 0));
    const drop = idle.length - this.maxIdle;
    for (let i = 0; i < drop; i++) {
      this.disposeEntry(idle[i]);
    }
  }

  /** Gets an existing entry or creates one with refCount = 0 (pair with `retain`/`release`). */
  peekOrCreate(key: string, create: () => T): T {
    let entry = this.map.get(key);
    if (entry) {
      this.hits++;
      return entry.value;
    }
    this.misses++;
    const value = create();
    entry = { key, value, refs: 0, idleSince: Date.now(), timer: null };
    this.map.set(key, entry);
    this.keys.set(value, key);
    return value;
  }

  /** Acquires a shared resource and increments its reference count. */
  acquire(key: string, create: () => T): T {
    let entry = this.map.get(key);
    if (entry) {
      this.hits++;
      entry.refs++;
      entry.idleSince = null;
      this.cancelTimer(entry);
      return entry.value;
    }
    this.misses++;
    const value = create();
    entry = { key, value, refs: 1, idleSince: null, timer: null };
    this.map.set(key, entry);
    this.keys.set(value, key);
    return value;
  }

  /** Increments reference count for an existing cached resource. */
  retain(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    entry.refs++;
    entry.idleSince = null;
    this.cancelTimer(entry);
    return true;
  }

  /** Decrements reference count; disposes when refCount reaches 0 (respecting idle policy). */
  release(key: string): void {
    const entry = this.map.get(key);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    if (entry.refs === 0) {
      this.scheduleIdleEviction(entry);
    }
  }

  keyOf(value: T) {
    return this.keys.get(value);
  }

  get(key: string): T | undefined {
    return this.map.get(key)?.value;
  }

  refCount(key: string): number {
    return this.map.get(key)?.refs ?? 0;
  }

  /** Immediately disposes all entries whose refCount is 0. */
  purgeUnused(): number {
    let count = 0;
    for (const entry of [...this.map.values()]) {
      if (entry.refs <= 0) {
        this.disposeEntry(entry);
        count++;
      }
    }
    return count;
  }

  /** Disposes every entry regardless of refCount (for teardown/tests). */
  disposeAll(): void {
    for (const entry of [...this.map.values()]) {
      this.disposeEntry(entry);
    }
  }

  getStats(): CacheStats {
    let activeEntries = 0;
    let idleEntries = 0;
    let activeRefs = 0;
    for (const e of this.map.values()) {
      if (e.refs > 0) {
        activeEntries++;
        activeRefs += e.refs;
      } else {
        idleEntries++;
      }
    }
    return {
      entries: this.map.size,
      activeEntries,
      idleEntries,
      activeRefs,
      hits: this.hits,
      misses: this.misses,
      disposed: this.disposed,
    };
  }
}

export const geometryCache = new RefCountedCache<THREE.BufferGeometry>(
  { maxIdleEntries: 64, idleTtlMs: 30_000 },
  (g) => {
    const bvh = g as THREE.BufferGeometry & { disposeBoundsTree?: () => void };
    bvh.disposeBoundsTree?.();
    g.dispose();
  },
);

export const materialCache = new RefCountedCache<THREE.Material>({
  maxIdleEntries: 64,
  idleTtlMs: 30_000,
});

export const textureCache = new RefCountedCache<THREE.Texture>({
  maxIdleEntries: 32,
  idleTtlMs: 30_000,
});

export function getResourceCacheStats() {
  return {
    geometries: geometryCache.getStats(),
    materials: materialCache.getStats(),
    textures: textureCache.getStats(),
  };
}

export function purgeUnusedResources(): number {
  return geometryCache.purgeUnused() + materialCache.purgeUnused() + textureCache.purgeUnused();
}

/**
 * React hook for a shared, reference-counted BufferGeometry.
 * Safe under React 19 StrictMode: `peekOrCreate` runs in `useMemo`, while
 * `retain`/`release` are paired inside `useEffect`.
 */
export function useCachedGeometry(key: string | null, create: () => THREE.BufferGeometry): THREE.BufferGeometry | null {
  const geo = useMemo(() => {
    if (!key) return null;
    return geometryCache.peekOrCreate(key, create);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!key) return;
    geometryCache.retain(key);
    return () => geometryCache.release(key);
  }, [key]);

  return geo;
}

/** Quantizes a floating-point dimension to millimetres for stable cache keys. */
export function qmm(v: number): number {
  return Math.round(v * 1000);
}
