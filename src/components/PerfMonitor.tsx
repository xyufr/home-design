import { memo, useEffect, useState } from 'react';
import {
  createEmptySnapshot,
  formatCount,
  getPerfTarget,
  PerfCollector,
  subscribePerfTarget,
  type PerfCategory,
  type PerfSnapshot,
  type PerfTarget,
} from '../lib/perfMonitor';
import { useRuntime } from '../store/runtimeStore';

const REFRESH_MS = 250;

const TYPE_ROWS: readonly { key: PerfCategory; label: string }[] = [
  { key: 'walls', label: 'Walls' },
  { key: 'openings', label: 'Openings' },
  { key: 'furniture', label: 'Furniture' },
  { key: 'appliances', label: 'Appliances' },
  { key: 'decor', label: 'Decor / Beds' },
  { key: 'floor', label: 'Floor / Ground' },
  { key: 'helpers', label: 'Helpers / UI' },
];

/**
 * Floating real-time WebGL & memory performance overlay (`?debug` or `Shift+D`).
 * Only attaches its `renderer.render` & GPU timer-query hooks while mounted.
 */
export const PerfMonitor = memo(function PerfMonitor() {
  const [target, setTarget] = useState<PerfTarget | null>(getPerfTarget);
  const [snap, setSnap] = useState<PerfSnapshot>(createEmptySnapshot);

  useEffect(() => {
    setTarget(getPerfTarget());
    return subscribePerfTarget(setTarget);
  }, []);

  useEffect(() => {
    if (!target) {
      // Fallback heap-only ticker when 3D canvas is unmounted (2D-only layout)
      const id = window.setInterval(() => {
        const mem = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
        setSnap((prev) => ({
          ...createEmptySnapshot(),
          heapUsedMB: mem ? mem.usedJSHeapSize / (1024 * 1024) : prev.heapUsedMB,
          heapTotalMB: mem ? mem.totalJSHeapSize / (1024 * 1024) : prev.heapTotalMB,
        }));
      }, REFRESH_MS);
      return () => clearInterval(id);
    }

    if (target.kind === 'custom') {
      target.setActive?.(true);
      target.invalidate?.();
      const tick = () => setSnap(target.sample());
      const initTimer = window.setTimeout(tick, 60);
      const id = window.setInterval(tick, REFRESH_MS);
      return () => {
        window.clearTimeout(initTimer);
        window.clearInterval(id);
        target.setActive?.(false);
      };
    }

    const collector = new PerfCollector(target.gl, target.scene);
    // Request one frame immediately so draw calls / tris / CPU / GPU populate right away
    target.invalidate();
    const tick = () => setSnap(collector.sample());
    const initTimer = window.setTimeout(tick, 60);
    const id = window.setInterval(tick, REFRESH_MS);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(id);
      collector.dispose();
    };
  }, [target]);

  const fpsText = !target
    ? '2D only'
    : snap.idle
      ? 'idle (demand)'
      : `${snap.fps.toFixed(1)} (${snap.frameMs.toFixed(1)} ms)`;

  const cpuText = !target
    ? 'n/a'
    : `${snap.cpuMs.toFixed(1)} ms (max ${snap.cpuMaxMs.toFixed(1)})`;

  const gpuText = !target || snap.gpuMs === null
    ? 'n/a'
    : `${snap.gpuMs.toFixed(2)} ms (max ${(snap.gpuMaxMs ?? snap.gpuMs).toFixed(1)})`;

  const dprText = target && snap.bufferW > 0
    ? `${snap.pixelRatio.toFixed(2)}x / ${snap.devicePixelRatio.toFixed(1)}x · ${snap.bufferW}×${snap.bufferH}`
    : `${snap.pixelRatio.toFixed(2)}x / ${snap.devicePixelRatio.toFixed(1)}x`;

  const heapText = snap.heapUsedMB !== null && snap.heapTotalMB !== null
    ? `${Math.round(snap.heapUsedMB)} / ${Math.round(snap.heapTotalMB)} MB`
    : 'n/a';

  const heapDeltaText = snap.heapDeltaMBs !== null
    ? `${snap.heapDeltaMBs >= 0 ? '+' : ''}${snap.heapDeltaMBs.toFixed(2)} MB/s`
    : 'n/a';

  const meshesText = snap.visibleInstances > 0
    ? `${snap.visibleMeshes} (${formatCount(snap.visibleInstances)} inst)`
    : `${snap.visibleMeshes}`;

  const shadowText = `${snap.shadowSize}² · ${snap.shadowUpdatedLastFrame ? 'updated' : 'cached'} (${snap.shadowUpdates})`;

  const modelsText = `${snap.modelsLoaded}/${snap.modelsCached} · ${snap.bvhCount} bvh${snap.modelsLoading > 0 ? ` · ${snap.modelsLoading}q` : ''}`;

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <aside
      className="perf-hud"
      role="region"
      aria-label="Performance Monitor"
      onPointerDown={stop}
      onClick={stop}
    >
      <div className="perf-hud-head">
        <span className="perf-hud-title">PERF · SHIFT+D</span>
        <button
          type="button"
          className="perf-hud-close"
          aria-label="Close performance monitor"
          title="Close (Shift+D)"
          onClick={() => useRuntime.getState().setPerfOpen(false)}
        >
          ×
        </button>
      </div>

      <div className="perf-hud-section">
        <Row label="FPS" value={fpsText} muted={snap.idle && !!target} />
        <Row label="CPU Frame" value={cpuText} />
        <Row label="GPU Frame" value={gpuText} muted={snap.gpuMs === null} />
        <Row label="Pixel Ratio" value={dprText} />
        <Row label="JS Heap" value={heapText} muted={snap.heapUsedMB === null} />
        <Row label="Heap Δ" value={heapDeltaText} muted={snap.heapDeltaMBs === null} />
      </div>

      <div className="perf-hud-section">
        <div className="perf-hud-sub">RENDER</div>
        <Row label="Draw calls" value={String(snap.drawCalls)} />
        <Row label="Visible Meshes" value={meshesText} />
        <Row label="Triangles" value={formatCount(snap.triangles)} />
        <Row label="Pts / Lines" value={`${formatCount(snap.points)} / ${formatCount(snap.lines)}`} />
        <Row label="Geo / Tex" value={`${snap.geometries} / ${snap.textures} (${snap.programs}p)`} />
        <Row label="Shadow Map" value={shadowText} />
        <Row label="Models / BVH" value={modelsText} />
      </div>

      <div className="perf-hud-section">
        <div className="perf-hud-sub">VISIBLE TRIS BY TYPE</div>
        {TYPE_ROWS.map((r) => (
          <Row
            key={r.key}
            label={r.label}
            value={formatCount(snap.trisByType[r.key])}
            muted={snap.trisByType[r.key] === 0}
          />
        ))}
      </div>
    </aside>
  );
});

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="perf-hud-row">
      <span className="perf-hud-k">{label}</span>
      <span className={`perf-hud-v${muted ? ' muted' : ''}`}>{value}</span>
    </div>
  );
}
