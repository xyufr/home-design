import * as THREE from 'three';
import { useRuntime } from '../store/runtimeStore';

type SetEvents = (state: { enabled: boolean }) => void;

const pauseCounts = new WeakMap<SetEvents, number>();

/**
 * Ref-counted pause for R3F's pointer raycasting (`events.enabled = false`).
 * Eliminates expensive per-pointermove full-scene mesh raycasting while
 * orbiting the camera or dragging an object in 3D. Safe under overlapping
 * gestures; calling the returned resume function more than once is a no-op.
 */
export function pauseR3fEvents(setEvents?: SetEvents): () => void {
  if (!setEvents) return () => {};
  const next = (pauseCounts.get(setEvents) ?? 0) + 1;
  pauseCounts.set(setEvents, next);
  if (next === 1) setEvents({ enabled: false });
  let resumed = false;
  return () => {
    if (resumed) return;
    resumed = true;
    const cur = pauseCounts.get(setEvents) ?? 0;
    const rem = Math.max(0, cur - 1);
    pauseCounts.set(setEvents, rem);
    if (rem === 0) setEvents({ enabled: true });
  };
}

const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _hit = new THREE.Vector3();

export interface PlaneDragOptions {
  /** Canvas / container element used to map clientX/Y to NDC */
  domElement: HTMLElement;
  /** Live Three.js camera */
  camera: THREE.Camera;
  /** World-space plane to intersect pointer rays against */
  plane: THREE.Plane;
  /** Optional R3F setEvents callback to skip mesh raycasting during drag */
  setEvents?: SetEvents;
  /** Pointer ID of the initiating pointerdown event */
  pointerId?: number;
  /** Called at most once per animation frame with the latest plane hit */
  onMove: (point: THREE.Vector3, event: PointerEvent) => void;
  /** Called once when the drag ends (pointerup, pointercancel, blur, or cancel) */
  onEnd?: () => void;
}

/**
 * Runs a 3D plane-intersection drag directly on `window` pointer events.
 *
 * Compared to R3F's `onPointerMove`, this:
 *  - Avoids full-scene mesh raycasting on every high-frequency pointermove
 *  - Never loses or jitters the drag if the cursor crosses another mesh, a DOM
 *    `<Html>` overlay, or leaves the canvas
 *  - Coalesces pointer moves to at most one update per animation frame and
 *    flushes the final position cleanly on release
 *  - Synchronously sets `dragging3D = true` before OrbitControls receives the
 *    native pointerdown so OrbitControls never starts a competing orbit
 */
export function startPlaneDrag(opts: PlaneDragOptions): () => void {
  const { domElement, camera, plane, setEvents, pointerId, onMove, onEnd } = opts;
  useRuntime.getState().setDragging3D(true);
  const resumeEvents = pauseR3fEvents(setEvents);

  let rafId = 0;
  let pending: PointerEvent | null = null;
  let ended = false;

  const projectAndApply = (e: PointerEvent) => {
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    _ndc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    _raycaster.setFromCamera(_ndc, camera);
    if (_raycaster.ray.intersectPlane(plane, _hit)) {
      onMove(_hit, e);
    }
  };

  const flush = () => {
    rafId = 0;
    const ev = pending;
    pending = null;
    if (ev && !ended) projectAndApply(ev);
  };

  const handleMove = (e: PointerEvent) => {
    if (pointerId !== undefined && e.pointerId !== pointerId) return;
    pending = e;
    if (!rafId) rafId = requestAnimationFrame(flush);
  };

  const finish = (e?: Event) => {
    if (ended) return;
    if (e && 'pointerId' in e && pointerId !== undefined && (e as PointerEvent).pointerId !== pointerId) return;
    ended = true;
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    window.removeEventListener('blur', handleBlur);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    const finalEvent = pending;
    pending = null;
    if (finalEvent) projectAndApply(finalEvent);
    resumeEvents();
    onEnd?.();
    // Defer so an immediate click / onPointerMissed from this same release still sees dragging3D=true
    setTimeout(() => useRuntime.getState().setDragging3D(false), 0);
  };

  const handleBlur = () => finish();

  window.addEventListener('pointermove', handleMove, { passive: true });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  window.addEventListener('blur', handleBlur);

  return () => {
    if (ended) return;
    ended = true;
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    window.removeEventListener('blur', handleBlur);
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    pending = null;
    resumeEvents();
    onEnd?.();
    useRuntime.getState().setDragging3D(false);
  };
}
