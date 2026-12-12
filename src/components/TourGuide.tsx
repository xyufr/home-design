import { ToolbarIcon } from './ToolbarIcons';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, PerspectiveCamera, useProgress } from '@react-three/drei';
import { useScene } from '../store/sceneStore';
import { cameraSpace, CinematicCamera } from '../lib/cinematicCamera';
import { guidePose, useTour } from '../store/tourStore';
import { pickSight, planTour, pointAt, tourSights, type Sight, type TourPiece, type TourPlan, type TourStop } from '../lib/tourRoute';
import { frFurnitureType, zhFurnitureType } from '../lib/furnitureTypes';
import { NO_EXPORT } from '../lib/exportGlb';
import { currentLang, t, useT } from '../i18n';
import { roomIndexAt, sceneRooms } from '../lib/rooms';
import { listVoices, onVoicesChanged, onVoiceUnlock, pauseVoice, resumeVoice, setVoiceChoice, speak, stopVoice, voiceBusy, voiceChoice, voiceLocked, voiceSupported } from '../lib/guideVoice';
import { usePrefs } from '../store/prefsStore';
import type { TourPoint } from '../types/scene';

/**
 * Guided tour: 豆豆, a little cartoon guide in a cottage-roof hat, walks from
 * the entrance through every room and says a few words in each, while the
 * camera follows behind (with drag-to-peek look-around and Follow / Wide framing).
 */

/** base guide walking speed, m/s (scaled by tour.speed) */
const SPEED = 0.52;
/** the guide is modelled ~1.28 m tall and drawn at this scale (~0.83 m) */
const GUIDE_SCALE = 0.65;
/** how far behind the guide the camera stands, at most / at least */
const FOLLOW_DEFAULT = 1.9;
const FOLLOW_WIDE = 2.45;
const FOLLOW_MIN = 0.78;
const CAM_HEIGHT_DEFAULT = 1.32;
const CAM_HEIGHT_WIDE = 1.5;
const FOV_CINEMATIC = 54;
const FOV_DEFAULT = 60;
const FOV_WIDE = 68;
/** where the guide stands, along the route, while greeting */
const GREET_AT = 1.1;

/** Critically damped 2nd-order spring for cinema-gimbal smooth camera position & look-at transitions. */
function dampVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  omega: number,
  dt: number,
) {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);
  const cx = f * current.x + dt * velocity.x + hhoo * target.x;
  const cy = f * current.y + dt * velocity.y + hhoo * target.y;
  const cz = f * current.z + dt * velocity.z + hhoo * target.z;
  const vx = velocity.x + hoo * (target.x - current.x);
  const vy = velocity.y + hoo * (target.y - current.y);
  const vz = velocity.z + hoo * (target.z - current.z);
  current.set(cx * detInv, cy * detInv, cz * detInv);
  velocity.set(vx * detInv, vy * detInv, vz * detInv);
}

/**
 * Checks volumetric lens clearance around camera position `q` looking toward `p`
 * so the near-plane never clips into a nearby fridge, cabinet, or doorway jamb.
 * Returns a clearance score in [0, 1] (0 = clipped/blocked, 1 = wide open).
 */
function lensClearance(plan: TourPlan, p: { x: number; y: number }, q: { x: number; y: number }): number {
  if (!plan.viewFree(p, q)) return 0;
  const dx = p.x - q.x;
  const dy = p.y - q.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.35) return 0;
  const fx = dx / len;
  const fy = dy / len;
  const rx = -fy;
  const ry = fx;
  // Tight lateral & rear safety probes around the camera lens (0.34 m clearance)
  const sideR = 0.34;
  const leftPt = { x: q.x - rx * sideR, y: q.y - ry * sideR };
  const rightPt = { x: q.x + rx * sideR, y: q.y + ry * sideR };
  const backPt = { x: q.x - fx * 0.24, y: q.y - fy * 0.24 };
  const tightLeft = plan.viewFree(q, leftPt) && plan.viewFree(p, leftPt);
  const tightRight = plan.viewFree(q, rightPt) && plan.viewFree(p, rightPt);
  const tightBack = plan.viewFree(q, backPt);
  if (!tightLeft && !tightRight) return 0.08;
  let score = 0.35;
  if (tightLeft) score += 0.22;
  if (tightRight) score += 0.22;
  if (tightBack) score += 0.11;
  // Bonus for wider architectural breathing room (0.55 m either side)
  const wideR = 0.55;
  if (plan.viewFree(q, { x: q.x - rx * wideR, y: q.y - ry * wideR })) score += 0.05;
  if (plan.viewFree(q, { x: q.x + rx * wideR, y: q.y + ry * wideR })) score += 0.05;
  return score;
}

/**
 * Hand the 3D view to 豆豆 once the flat's models and textures have loaded:
 * started while they still suspend, the guide's speech bubble (a drei <Html>
 * root) is torn down mid-render. Gives up waiting after 8 s.
 */
export function startTourWhenLoaded(immersive = false) {
  const t0 = performance.now();
  let quiet = 0;
  const tick = () => {
    quiet = useProgress.getState().active ? 0 : quiet + 1;
    if (quiet >= 10 || performance.now() - t0 > 8000) {
      if (immersive) useTour.getState().setImmersive(true);
      useScene.getState().setViewMode('tour');
    } else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** greet → (walk → talk → present each piece)… → home (walk back to the start) → done */
type Phase = 'greet' | 'walk' | 'talk' | 'present' | 'home' | 'done';

function speechFor(stop: TourStop): string {
  if (stop.roomIndex < 0) return t('tour.openPlan');
  let text = t('tour.room', { name: stop.name, area: Math.round(stop.area) });
  if (stop.pieces.length) text += ' ' + t('tour.roomIntro');
  return text;
}

const CJK = /[\u3400-\u9fff]/;

/** what 豆豆 says about one piece: what it is and how big */
export function pieceLine(piece: TourPiece): string {
  const lang = currentLang();
  let what = piece.name;
  if (!piece.ownName && piece.type) {
    if (lang === 'zh') {
      const kind = zhFurnitureType(piece.type);
      if (kind && !CJK.test(piece.name)) what = `${kind} ${piece.name}`;
    } else if (lang === 'fr') {
      // French puts the noun first: « canapé 3 places KIVIK »; an unknown type is left out rather than said in English
      const kind = frFurnitureType(piece.type);
      if (kind && !CJK.test(piece.name)) what = `${kind} ${piece.name}`;
    } else what = `${piece.name} ${piece.type.toLowerCase()}`;
  }
  let text = t('tour.piece', { what, w: piece.width, d: piece.depth });
  if (piece.count > 1) text += ' ' + t('tour.pieceCount', { n: piece.count });
  return text;
}

/** seconds to leave a line of speech up (adapts smoothly to playback speed) */
const talkTime = (text: string, speed = 1) => {
  const base = Math.max(3.5, 1.5 + text.length * (currentLang() === 'zh' ? 0.13 : 0.06));
  return base / Math.pow(speed, 0.7);
};

/**
 * Where the camera stands: behind the guide along `back`, preferring open
 * volumetric lens clearance (so fridges/doorframes never clip into frame).
 */
function cameraSpot(plan: TourPlan, p: { x: number; y: number }, back: { x: number; y: number }, followDist: number) {
  const base = Math.atan2(back.y, back.x);
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (const turn of [0, 0.3, -0.3, 0.62, -0.62, 0.95, -0.95, 1.35, -1.35, 1.8, -1.8, 2.3, -2.3, Math.PI]) {
    const a = base + turn;
    for (let d = followDist; d >= FOLLOW_MIN - 1e-6; d -= 0.28) {
      const q = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
      const clr = lensClearance(plan, p, q);
      if (clr <= 0) continue;
      const distFit = Math.min(d, followDist) / followDist;
      const turnPen = Math.abs(turn) * 0.22;
      const score = clr * 2.4 + distFit * 1.15 - turnPen;
      if (score > bestScore) {
        bestScore = score;
        best = q;
      }
      if (clr >= 0.88 && d >= followDist - 0.15) break;
    }
    if (bestScore >= 3.35) break;
  }
  return best;
}

/**
 * Where the camera should stand to show a whole piece of furniture with the
 * guide in front of it: on the guide's side of the piece, turned a little so
 * the guide stands to one side, and far enough back for the piece to fill
 * the width of the view — or as far back as the room allows. Null if there is
 * no clear spot at all.
 */
function framePiece(plan: TourPlan, guide: { x: number; y: number }, piece: TourPiece, hfov: number) {
  const c = piece.point;
  const radius = Math.hypot(piece.width, piece.depth) / 200 + 0.15;
  const need = radius / Math.sin(hfov / 2);
  const gd = Math.hypot(guide.x - c.x, guide.y - c.y);
  const base = Math.atan2(guide.y - c.y, guide.x - c.x);
  const minD = gd + 0.6;
  const half = hfov / 2;
  // the camera looks at the piece, nudged towards the guide (as the frame loop does)
  const look = { x: c.x + (guide.x - c.x) * 0.2, y: c.y + (guide.y - c.y) * 0.2 };
  const angleTo = (q: { x: number; y: number }, x: { x: number; y: number }) => {
    let a = Math.atan2(x.y - q.y, x.x - q.x) - Math.atan2(look.y - q.y, look.x - q.x);
    a = Math.atan2(Math.sin(a), Math.cos(a));
    return Math.abs(a);
  };
  // aim just short of the piece: a tall piece blocks the view check at its own centre
  const sees = (q: { x: number; y: number }) => {
    const d = Math.hypot(c.x - q.x, c.y - q.y);
    const k = Math.max(0, d - radius * 0.6) / d;
    return plan.viewFree(q, guide) && plan.viewFree(q, { x: q.x + (c.x - q.x) * k, y: q.y + (c.y - q.y) * k });
  };
  let best: { x: number; y: number } | null = null;
  let bestScore = -Infinity;
  for (const turn of [0.34, -0.34, 0.18, -0.18, 0.54, -0.54, 0, 0.78, -0.78, 1.05, -1.05]) {
    const a = base + turn;
    for (let d = Math.max(need, minD) + 0.45; d >= minD - 1e-6; d -= 0.2) {
      const q = { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
      if (!sees(q)) continue;
      const clr = lensClearance(plan, guide, q);
      // how much of the piece's width fits in the picture (1 = all of it)
      const dc = Math.hypot(c.x - q.x, c.y - q.y);
      const fit = Math.min(1, half / (angleTo(q, c) + Math.asin(Math.min(1, radius / dc))));
      // the guide (about 0.3 m wide) must be in the picture too
      const dg = Math.hypot(guide.x - q.x, guide.y - q.y);
      const guideIn = angleTo(q, guide) + Math.atan(0.3 / dg) < half;
      const score = fit * 3 + (guideIn ? 2 : 0) + clr * 1.9 - Math.abs(Math.abs(turn) - 0.34) * 0.6 - Math.max(0, d - need) * 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = q;
      }
    }
  }
  return best;
}

const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _glance = new THREE.Vector3();
const _peekDir = new THREE.Vector3();
const _peekTarget = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _right = new THREE.Vector3();

const noRaycast = () => {};

function formatPieceLabel(piece: TourPiece): string {
  return `${piece.name} · ${piece.width}×${piece.depth} cm`;
}

export function TourMode({ realistic }: { realistic: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  const rooms = useScene((s) => s.scene.rooms);
  const settings = useScene((s) => s.scene.settings);
  const plan = useMemo<TourPlan | null>(
    () => planTour({ walls, openings, furniture, rooms, settings }),
    // only what changes the route: not, say, a wall colour
    [walls, openings, furniture, rooms, settings.wallHeight, settings.walkEntry, settings.tourStops],
  );

  const cinematic = useMemo(
    () => new CinematicCamera(cameraSpace({ walls, openings, furniture, rooms, settings })),
    [walls, openings, furniture, rooms, settings.wallHeight],
  );
  const walkTime = useRef(0);
  const previousCameraMode = useRef(useTour.getState().cameraMode);
  const camRef = useRef<THREE.PerspectiveCamera>(null);
  const guide = useRef<GuideHandle>({ walking: false, waving: false, lookYaw: 0, lookDown: 0, pointing: false, talking: false, speed: 1 });
  const sights = useMemo(() => tourSights(furniture), [furniture]);
  /** what the guide is looking at, re-picked a few times a second; pieces it has remarked on */
  const eye = useRef({ sight: null as Sight | null, next: 0, seen: new Set<string>(), lastRemark: -Infinity, remark: null as string | null, remarkUntil: 0 });
  const guideRoot = useRef<THREE.Group>(null);
  const spotlightRef = useRef<THREE.Group>(null);
  const spotlightOuterRef = useRef<THREE.Mesh>(null);
  const spotlightInnerRef = useRef<THREE.Mesh>(null);
  const look = useRef(new THREE.Vector3());
  const camVel = useRef(new THREE.Vector3());
  const lookVel = useRef(new THREE.Vector3());
  const framed = useRef<{ key: string; spot: { x: number; y: number } | null }>({ key: '', spot: null });
  const st = useRef({ s: 0, phase: 'greet' as Phase, timer: 0, hold: 0, next: 0, piece: 0, yaw: 0, snap: true, back: { x: 0, y: -1 } });
  const reportedRef = useRef({ progress: -1, speaking: false });

  /** user drag-to-peek look offset (holds while paused, springs smoothly back when playing) */
  const peek = useRef({ dragging: false, pointerId: -1, lastX: 0, lastY: 0, yaw: 0, pitch: 0, holdUntil: 0 });

  const restartSeq = useTour((s) => s.restartSeq);
  const skipSeq = useTour((s) => s.skipSeq);
  const prevSeq = useTour((s) => s.prevSeq);
  const jumpTo = useTour((s) => s.jumpTo);

  // drag on canvas to peek around the room without breaking tour camera collision safety
  useEffect(() => {
    const el = gl.domElement;
    const prevCursor = el.style.cursor;
    el.style.cursor = 'grab';
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      peek.current.dragging = true;
      peek.current.pointerId = e.pointerId;
      peek.current.lastX = e.clientX;
      peek.current.lastY = e.clientY;
      el.style.cursor = 'grabbing';
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!peek.current.dragging || e.pointerId !== peek.current.pointerId) return;
      const dx = e.clientX - peek.current.lastX;
      const dy = e.clientY - peek.current.lastY;
      peek.current.lastX = e.clientX;
      peek.current.lastY = e.clientY;
      peek.current.yaw = THREE.MathUtils.clamp(peek.current.yaw - dx * 0.005, -1.35, 1.35);
      peek.current.pitch = THREE.MathUtils.clamp(peek.current.pitch - dy * 0.004, -0.42, 0.55);
      invalidate();
    };
    const onUp = (e: PointerEvent) => {
      if (!peek.current.dragging || e.pointerId !== peek.current.pointerId) return;
      peek.current.dragging = false;
      peek.current.pointerId = -1;
      peek.current.holdUntil = performance.now() + 900;
      el.style.cursor = 'grab';
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    return () => {
      el.style.cursor = prevCursor;
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
    };
  }, [gl, invalidate]);

  // the 2D plan stops showing the guide when the tour closes
  useEffect(
    () => () => {
      guidePose.live = false;
    },
    [],
  );

  // (re)start whenever the route or the user asks
  useEffect(() => {
    const tour = useTour.getState();
    const report = tour.report;
    if (!plan) {
      report({ empty: true, total: 0, stop: 0, room: '', speech: null, progress: 0, pieceLabel: null, speaking: false, plan: null });
      return;
    }
    const s0 = Math.min(GREET_AT, plan.stops[0].s);
    const start = pointAt(plan, 0);
    eye.current = { sight: null, next: 0, seen: new Set(), lastRemark: -Infinity, remark: null, remarkUntil: 0 };
    peek.current.yaw = 0;
    peek.current.pitch = 0;
    st.current = {
      s: s0,
      phase: 'greet',
      timer: talkTime(t('tour.greet'), tour.speed),
      hold: 0,
      next: 0,
      piece: 0,
      yaw: Math.atan2(-start.dir.x, -start.dir.y),
      snap: true,
      back: { x: -start.dir.x, y: -start.dir.y },
    };
    reportedRef.current = { progress: 0, speaking: false };
    report({ empty: false, total: plan.stops.length, stop: 0, room: plan.stops[0].name, speech: t('tour.greet'), progress: 0, pieceLabel: null, plan });
    useTour.getState().setPlaying(true);
    invalidate();
  }, [plan, restartSeq, invalidate]);

  // helper to jump immediately to any stop index
  const jumpImmediate = (idx: number) => {
    if (!plan || !plan.stops.length) return;
    const clamped = Math.max(0, Math.min(plan.stops.length - 1, idx));
    const target = plan.stops[clamped];
    const tour = useTour.getState();
    const c = st.current;
    stopVoice();
    eye.current.remark = null;
    eye.current.sight = null;
    peek.current.yaw = 0;
    peek.current.pitch = 0;
    framed.current = { key: '', spot: null };
    const line = speechFor(target);
    const { dir } = pointAt(plan, target.s);
    c.s = target.s;
    c.next = clamped;
    c.piece = 0;
    c.phase = 'talk';
    c.timer = talkTime(line, tour.speed);
    c.hold = 0;
    c.back = { x: -dir.x, y: -dir.y };
    c.yaw = Math.atan2(-dir.x, -dir.y);
    c.snap = true;
    const prog = plan.length > 1e-3 ? Math.min(1, Math.max(0, target.s / plan.length)) : 0;
    reportedRef.current.progress = prog;
    tour.report({ stop: clamped, room: target.name, speech: line, pieceLabel: null, progress: prog });
    invalidate();
  };

  // The station buttons step by room even during furniture narration or a pause.
  const lastSkip = useRef(skipSeq);
  useEffect(() => {
    if (skipSeq === lastSkip.current || !plan) return;
    lastSkip.current = skipSeq;
    const c = st.current;
    if (c.next >= plan.stops.length) return;
    const target = c.phase === 'walk' || c.phase === 'greet' ? c.next : c.next + 1;
    if (target < plan.stops.length) jumpImmediate(target);
    else {
      stopVoice();
      c.piece = plan.stops[c.next].pieces.length - 1;
      c.phase = 'present';
      c.timer = c.hold = 0;
      useTour.getState().setPlaying(true);
      invalidate();
    }
  }, [skipSeq, plan, invalidate]);

  const lastPrev = useRef(prevSeq);
  useEffect(() => {
    if (prevSeq === lastPrev.current || !plan) return;
    lastPrev.current = prevSeq;
    jumpImmediate(st.current.next - 1);
  }, [prevSeq, plan, invalidate]);

  // direct jump to chosen stop
  const lastJumpSeq = useRef(jumpTo?.seq ?? 0);
  useEffect(() => {
    if (!jumpTo || jumpTo.seq === lastJumpSeq.current || !plan) return;
    lastJumpSeq.current = jumpTo.seq;
    jumpImmediate(jumpTo.index);
  }, [jumpTo, plan, invalidate]);

  useEffect(() => () => useTour.getState().report({ speech: null, pieceLabel: null, speaking: false, plan: null }), []);

  // read each line out (unless muted); pausing the tour pauses the voice
  const speech = useTour((s) => s.speech);
  const muted = useTour((s) => s.muted);
  const playing = useTour((s) => s.playing);
  const speed = useTour((s) => s.speed);
  const lang = usePrefs((s) => s.lang);
  useEffect(() => {
    if (!speech || muted) return stopVoice();
    // not allowed to speak yet: read out whatever 豆豆 is saying at the visitor's first click
    if (voiceLocked()) return onVoiceUnlock(() => {
      const now = useTour.getState().speech;
      if (now) speak(now, lang, speed);
    });
    speak(speech, lang, speed);
  }, [speech, muted, lang, speed]);
  useEffect(() => (playing ? resumeVoice() : pauseVoice()), [playing]);
  useEffect(() => () => stopVoice(), []);

  useFrame(({ clock }, rawDt) => {
    const cam = camRef.current;
    const root = guideRoot.current;
    if (!cam || !root || !plan) return;
    const dt = Math.min(rawDt, 0.05);
    const tour = useTour.getState();
    const c = st.current;
    const g = guide.current;
    const now = clock.elapsedTime;
    const isWide = tour.cameraMode === 'wide';
    const isCinematic = tour.cameraMode === 'cinematic';
    const followDist = isWide ? FOLLOW_WIDE : FOLLOW_DEFAULT;
    const camHeight = isWide ? CAM_HEIGHT_WIDE : CAM_HEIGHT_DEFAULT;
    const targetFov = isWide ? FOV_WIDE : FOV_DEFAULT;

    if (!isCinematic && Math.abs(cam.fov - targetFov) > 0.04) {
      cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-dt * 4.5));
      cam.updateProjectionMatrix();
    }

    if (c.phase !== 'walk' && c.phase !== 'home') walkTime.current = 0;
    if (tour.playing) {
      walkTime.current += dt * tour.speed;
      const acceleration = 0.25 + 0.75 * THREE.MathUtils.smoothstep(walkTime.current, 0, 0.65);
      if (c.phase === 'walk') {
        const target = plan.stops[c.next];
        const rem = Math.max(0, target.s - c.s);
        // smooth deceleration when arriving at a stop so 豆豆 comes to a gentle halt
        const easeFactor = rem < 0.45 ? 0.45 + 0.55 * (rem / 0.45) : 1;
        c.s += SPEED * tour.speed * easeFactor * acceleration * dt;
        if (c.s >= target.s) {
          c.s = target.s;
          c.phase = 'talk';
          const line = speechFor(target);
          c.timer = talkTime(line, tour.speed);
          tour.report({ speech: line, stop: c.next, room: target.name, pieceLabel: null });
        }
      } else if (c.phase === 'home') {
        // the tour is over: walk back to the entrance, then say goodbye
        const rem = Math.max(0, plan.length - c.s);
        const easeFactor = rem < 0.45 ? 0.45 + 0.55 * (rem / 0.45) : 1;
        c.s += SPEED * tour.speed * easeFactor * acceleration * dt;
        if (c.s >= plan.length) {
          c.s = plan.length;
          c.phase = 'done';
          tour.report({ speech: t('tour.end'), pieceLabel: null, progress: 1 });
          reportedRef.current.progress = 1;
        }
      } else if (c.phase === 'greet' || c.phase === 'talk' || c.phase === 'present') {
        c.timer -= dt;
        // let 豆豆 finish the sentence (up to 12 s more) before moving on
        if (c.timer <= 0 && voiceBusy() && c.hold < 12) c.hold += dt;
        else if (c.timer <= 0) {
          c.hold = 0;
          // after the room's introduction, each of its pieces in turn
          const pieces = c.phase === 'greet' ? [] : plan.stops[c.next].pieces;
          const nextPiece = c.phase === 'talk' ? 0 : c.piece + 1;
          if (c.phase !== 'greet' && nextPiece < pieces.length) {
            c.phase = 'present';
            c.piece = nextPiece;
            const pc = pieces[nextPiece];
            eye.current.seen.add(pc.id);
            const line = pieceLine(pc);
            c.timer = talkTime(line, tour.speed);
            tour.report({ speech: line, pieceLabel: formatPieceLabel(pc) });
          } else {
            if (c.phase !== 'greet') c.next++;
            if (c.next >= plan.stops.length && plan.length - c.s > 0.3) {
              c.phase = 'home';
              tour.report({ speech: t('tour.goHome'), stop: plan.stops.length, pieceLabel: null });
            } else if (c.next >= plan.stops.length) {
              c.phase = 'done';
              tour.report({ speech: t('tour.end'), stop: plan.stops.length, pieceLabel: null, progress: 1 });
              reportedRef.current.progress = 1;
            } else {
              c.phase = 'walk';
              tour.report({ speech: null, stop: c.next, room: plan.stops[c.next].name, pieceLabel: null });
            }
          }
        }
      }
    }

    // walking a leg of the route: to the next stop, or back home at the end
    const moving = c.phase === 'walk' || c.phase === 'home';
    // report throttled progress & live speaking indicator without per-frame store spam
    const rawProgress = c.phase === 'done' ? 1 : plan.length > 1e-3 ? Math.min(1, Math.max(0, c.s / plan.length)) : 0;
    const isSpeaking = !tour.muted && voiceBusy();
    const patch: { progress?: number; speaking?: boolean } = {};
    if (Math.abs(rawProgress - reportedRef.current.progress) > 0.008) {
      reportedRef.current.progress = rawProgress;
      patch.progress = rawProgress;
    }
    if (isSpeaking !== reportedRef.current.speaking) {
      reportedRef.current.speaking = isSpeaking;
      patch.speaking = isSpeaking;
    }
    if (patch.progress !== undefined || patch.speaking !== undefined) tour.report(patch);

    // guide: on the route, facing where it walks, or turned to the camera while talking
    const { p, dir } = pointAt(plan, c.s);
    root.position.set(p.x, 0, p.y);
    let yawGoal = Math.atan2(dir.x, dir.y);
    const shown = c.phase === 'present' ? plan.stops[c.next]?.pieces[c.piece] ?? null : null;
    if (!moving) {
      const dx = cam.position.x - p.x,
        dz = cam.position.z - p.y;
      if (dx * dx + dz * dz > 0.04) yawGoal = Math.atan2(dx, dz);
      // presenting a piece: turned to face it, like someone showing it off
      if (shown && (shown.point.x - p.x) ** 2 + (shown.point.y - p.y) ** 2 > 0.01) yawGoal = Math.atan2(shown.point.x - p.x, shown.point.y - p.y);
    }
    let dy = yawGoal - c.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    c.yaw += dy * (1 - Math.exp(-dt * 6.5));
    root.rotation.y = c.yaw;
    guidePose.x = p.x;
    guidePose.y = p.y;
    guidePose.yaw = c.yaw;
    guidePose.live = true;
    g.walking = moving && tour.playing;
    g.waving = !moving && !shown;
    g.pointing = !!shown;
    g.talking = !!tour.speech && tour.playing && (!moving || c.phase === 'home' || !!eye.current.remark);
    g.speed = tour.speed;

    // update golden floor spotlight ring beneath the currently presented furniture piece
    if (spotlightRef.current) {
      if (shown) {
        spotlightRef.current.visible = true;
        spotlightRef.current.position.set(shown.point.x, 0.018, shown.point.y);
        const radius = Math.max(0.32, Math.hypot(shown.width, shown.depth) / 200 + 0.08);
        const pulse = realistic ? 1 : 1 + Math.sin(now * 3.4) * 0.04;
        spotlightRef.current.scale.set(radius * pulse, 1, radius * pulse);
        if (spotlightOuterRef.current) spotlightOuterRef.current.rotation.z = now * 0.45;
        if (spotlightInnerRef.current) {
          const mat = spotlightInnerRef.current.material as THREE.MeshBasicMaterial;
          mat.opacity = realistic ? 0.06 : 0.22 + Math.sin(now * 3.4) * 0.08;
        }
      } else {
        spotlightRef.current.visible = false;
      }
    }

    // walking past furniture: turn the head to look at it, now and then say so
    const e = eye.current;
    if (!moving) e.sight = null;
    else if (now >= e.next) {
      e.next = now + 0.25;
      // aim just short of the piece: a tall piece blocks the view check at its own centre
      e.sight = pickSight(sights, p, dir, (a, b) => {
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        const k = Math.max(0, d - 0.6) / d;
        return plan.viewFree(a, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
      });
      const sg = e.sight;
      // not a piece it is about to introduce at the next stop anyway
      const upcoming = plan.stops[c.next]?.pieces.some((pc) => pc.id === sg?.id);
      if (sg && tour.playing && !upcoming && !e.seen.has(sg.id) && now - e.lastRemark > 6 && !tour.speech && !voiceBusy() && Math.hypot(sg.point.x - p.x, sg.point.y - p.y) < 1.9) {
        e.seen.add(sg.id);
        e.lastRemark = now;
        e.remark = t(`tour.glance${(e.seen.size % 3) + 1}` as 'tour.glance1', { name: sg.name });
        e.remarkUntil = now + 2.8 / Math.pow(tour.speed, 0.5);
        tour.report({ speech: e.remark });
      }
    }
    if (e.remark && now > e.remarkUntil && !voiceBusy()) {
      if (useTour.getState().speech === e.remark) tour.report({ speech: null });
      e.remark = null;
    }
    const lookAt = shown ?? e.sight;
    if (lookAt) {
      let rel = Math.atan2(lookAt.point.x - p.x, lookAt.point.y - p.y) - c.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      g.lookYaw = Math.max(-1.1, Math.min(1.1, rel));
      g.lookDown = lookAt.height < 0.7 ? 0.3 : 0.05;
    } else {
      g.lookYaw = 0;
      g.lookDown = 0;
    }

    if (isCinematic) {
      const room = c.phase === 'talk' || shown ? plan.stops[c.next] : undefined;
      const end = c.phase === 'walk' ? plan.stops[c.next].s : plan.length;
      cinematic.update(cam, look.current, {
        p, back: { x: -dir.x, y: -dir.y }, room, piece: shown, aspect: cam.aspect,
        ahead: moving ? pointAt(plan, Math.min(end, c.s + 0.35)).p : undefined,
        nextTurn: moving ? pointAt(plan, Math.min(end, c.s + 0.85)).p : undefined,
        trail: moving ? pointAt(plan, c.s - 1.65).p : undefined,
      }, `${c.phase}:${c.next}:${c.piece}`, c.snap || previousCameraMode.current !== 'cinematic', dt);
      c.snap = false;
    } else {
      if (previousCameraMode.current === 'cinematic') {
        camVel.current.set(0, 0, 0);
        lookVel.current.set(0, 0, 0);
        _camGoal.copy(cam.position);
      }
      // camera: behind the guide with a clear view, or framed to show a piece
      const frameKey = shown ? `${c.next}:${c.piece}:${tour.cameraMode}` : '';
      if (frameKey !== framed.current.key) {
        const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(targetFov / 2)) * cam.aspect);
        framed.current = { key: frameKey, spot: shown ? framePiece(plan, p, shown, hfov) : null };
      }
      const frame = framed.current.spot;
      if (shown && frame) {
        const close = Math.max(0, 1.8 - Math.hypot(frame.x - p.x, frame.y - p.y)) * 0.38;
        const goalY = camHeight + 0.1 + Math.min(0.7, Math.max(0, shown.height - 1) * 0.4 + close);
        _camGoal.set(frame.x, goalY, frame.y);
        _lookGoal.set(shown.point.x, Math.min(Math.max(shown.height * 0.5, 0.48), 1.12), shown.point.y);
        _lookGoal.lerp(_glance.set(p.x, 0.62, p.y), 0.22);
      } else {
        if (moving) c.back = { x: -dir.x, y: -dir.y };
        else if (!c.snap) {
          const dx = cam.position.x - p.x,
            dz = cam.position.z - p.y;
          const l = Math.hypot(dx, dz);
          if (l > 0.1) c.back = { x: dx / l, y: dz / l };
        }
        const prevX = c.snap ? null : _camGoal.x,
          prevZ = _camGoal.z;
        let behind: { x: number; y: number } | null = null;
        let bestScore = -Infinity;
        const consider = (q: { x: number; y: number }) => {
          const ex = q.x - p.x,
            ey = q.y - p.y;
          const dist = Math.hypot(ex, ey);
          if (dist < 0.55) return;
          const clr = lensClearance(plan, p, q);
          if (clr <= 0) return;
          const backness = (ex * c.back.x + ey * c.back.y) / dist;
          const jump = prevX === null ? 0 : Math.hypot(q.x - prevX, q.y - prevZ);
          const score = Math.min(dist, followDist) + 0.75 * backness + clr * 2.1 - 0.22 * jump;
          if (score > bestScore) {
            bestScore = score;
            behind = q;
          }
        };
        if (moving) {
          for (let d = Math.min(followDist + 0.4, c.s); d >= 0.65; d -= 0.3) {
            const q = pointAt(plan, c.s - d).p;
            if (plan.viewFree(p, q)) consider(q);
          }
        }
        const spot = cameraSpot(plan, p, c.back, followDist);
        if (spot) consider(spot);
        const chosen = behind as { x: number; y: number } | null;
        if (chosen) _camGoal.set(chosen.x, 0, chosen.y);
        else if (c.snap) _camGoal.set(p.x + c.back.x * FOLLOW_MIN, 0, p.y + c.back.y * FOLLOW_MIN);
        else _camGoal.set(cam.position.x, 0, cam.position.z);
        const near = Math.hypot(_camGoal.x - p.x, _camGoal.z - p.y);
        // Keep camera near architectural eye level (gentle elevation lift only in very tight nooks)
        _camGoal.y = camHeight + Math.min(0.55, Math.max(0, 1.7 - near) * 0.52);
        const ahead = moving ? 0.8 : 0;
        const lookY = moving ? 0.64 : 0.74;
        _lookGoal.set(p.x + dir.x * ahead, lookY, p.y + dir.y * ahead);
        const sight = shown ?? eye.current.sight;
        if (sight) _lookGoal.lerp(_glance.set(sight.point.x, Math.min(sight.height, 1.25) * 0.58, sight.point.y), shown ? 0.55 : 0.32);
      }

      if (c.snap) {
        cam.position.copy(_camGoal);
        look.current.copy(_lookGoal);
        camVel.current.set(0, 0, 0);
        lookVel.current.set(0, 0, 0);
        c.snap = false;
      } else {
        const posOmega = moving ? 4.4 : 3.2;
        const lookOmega = moving ? 5.2 : 3.8;
        dampVec3(cam.position, _camGoal, camVel.current, posOmega, dt);
        dampVec3(look.current, _lookGoal, lookVel.current, lookOmega, dt);
        // gliding across a corner put a wall between camera and guide: recover cleanly to the clear spot
        if (!plan.viewFree(p, { x: cam.position.x, y: cam.position.z })) {
          cam.position.copy(_camGoal);
          look.current.copy(_lookGoal);
          camVel.current.set(0, 0, 0);
          lookVel.current.set(0, 0, 0);
        }
      }
    }
    previousCameraMode.current = tour.cameraMode;

    // spring drag-to-peek back smoothly while playing (hold while paused so the user can inspect freely)
    if (!peek.current.dragging && tour.playing && performance.now() > peek.current.holdUntil) {
      const spring = 1 - Math.exp(-dt * 2.8);
      peek.current.yaw *= 1 - spring;
      peek.current.pitch *= 1 - spring;
      if (Math.abs(peek.current.yaw) < 1e-4) peek.current.yaw = 0;
      if (Math.abs(peek.current.pitch) < 1e-4) peek.current.pitch = 0;
    }

    if (peek.current.yaw !== 0 || peek.current.pitch !== 0) {
      _peekDir.subVectors(look.current, cam.position);
      const len = _peekDir.length();
      if (len > 1e-3) {
        _peekDir.applyAxisAngle(_up, peek.current.yaw);
        _right.crossVectors(_peekDir, _up);
        if (_right.lengthSq() > 1e-6) {
          _right.normalize();
          _peekDir.applyAxisAngle(_right, peek.current.pitch);
        }
        _peekTarget.copy(cam.position).add(_peekDir);
        cam.lookAt(_peekTarget);
      } else {
        cam.lookAt(look.current);
      }
    } else {
      cam.lookAt(look.current);
    }
    invalidate();
  });

  return (
    <>
      {/* near 0.15: the camera never comes that close to anything, and the depth precision this buys stops flush surfaces (frames on a wall, rugs) flickering */}
      <PerspectiveCamera ref={camRef} makeDefault fov={FOV_CINEMATIC} near={0.15} far={80} position={[0, CAM_HEIGHT_DEFAULT, 0]} />
      {/* golden pulsing floor spotlight under the furniture piece currently being introduced */}
      <group ref={spotlightRef} visible={false} userData={NO_EXPORT}>
        <mesh ref={spotlightOuterRef} rotation-x={-Math.PI / 2} raycast={noRaycast} renderOrder={3} userData={NO_EXPORT}>
          <ringGeometry args={[realistic ? 0.99 : 0.91, 1.0, 80]} />
          <meshBasicMaterial color="#f5a13d" transparent opacity={realistic ? 0.48 : 0.85} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
        <mesh ref={spotlightInnerRef} rotation-x={-Math.PI / 2} position={[0, -0.002, 0]} raycast={noRaycast} renderOrder={2} userData={NO_EXPORT}>
          <ringGeometry args={realistic ? [0.955, 0.99, 80] : [0.68, 0.91, 48]} />
          <meshBasicMaterial color="#ffd280" transparent opacity={0.25} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      </group>
      {plan && (
        <group ref={guideRoot} userData={NO_EXPORT}>
          <group scale={GUIDE_SCALE}>
            <Guide handle={guide} />
          </group>
          {speech && (
            <Html position={[0, 1.54 * GUIDE_SCALE + 0.14, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
              <div className="tour-bubble">
                <span className="tour-bubble-dot" aria-hidden />
                <span>{speech}</span>
              </div>
            </Html>
          )}
        </group>
      )}
    </>
  );
}

interface GuideHandle {
  walking: boolean;
  waving: boolean;
  /** head turn towards what the guide looks at (radians, + = to its left) and nod down */
  lookYaw: number;
  lookDown: number;
  /** right arm held out towards what it is presenting */
  pointing: boolean;
  /** actively speaking / chatting (animates cheerful mouth bounce & brow lift) */
  talking: boolean;
  /** current tour speed multiplier for walk cycle cadence */
  speed: number;
}

const BODY_HEX = '#f5a13d';
const HEAD_HEX = '#f9b75d';
const EAR_INNER_HEX = '#e08935';
const CREAM_HEX = '#fff1d6';
const ROOF_HEX = '#dc5246';
const ROOF_TRIM_HEX = '#fff6ea';
const CHIMNEY_HEX = '#975840';
const CHIMNEY_CAP_HEX = '#b87659';
const SHORTS_HEX = '#3a5987';
const SHORTS_CUFF_HEX = '#2d466d';
const SHOE_HEX = '#2a3a54';
const SOLE_HEX = '#f4f4f6';
const SCARF_HEX = '#23b0a0';
const BAG_HEX = '#a9673a';
const BAG_FLAP_HEX = '#c6824d';
const GOLD_HEX = '#f2c14e';

/** soft feathered radial ambient contact shadow texture (cached once) */
let guideShadowTex: THREE.CanvasTexture | null = null;
function getGuideShadowTexture(): THREE.CanvasTexture {
  if (guideShadowTex) return guideShadowTex;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(n / 2, n / 2, n * 0.04, n / 2, n / 2, n * 0.49);
  grad.addColorStop(0, 'rgba(18, 14, 9, 0.50)');
  grad.addColorStop(0.35, 'rgba(18, 14, 9, 0.30)');
  grad.addColorStop(0.68, 'rgba(18, 14, 9, 0.11)');
  grad.addColorStop(1, 'rgba(18, 14, 9, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, n, n);
  guideShadowTex = new THREE.CanvasTexture(c);
  guideShadowTex.colorSpace = THREE.SRGBColorSpace;
  guideShadowTex.needsUpdate = true;
  return guideShadowTex;
}

/** crisp tight foot-contact occlusion oval texture for Doudou's sneakers */
let guideFootShadowTex: THREE.CanvasTexture | null = null;
function getGuideFootShadowTexture(): THREE.CanvasTexture {
  if (guideFootShadowTex) return guideFootShadowTex;
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(n / 2, n / 2, n * 0.05, n / 2, n / 2, n * 0.48);
  grad.addColorStop(0, 'rgba(12, 9, 6, 0.62)');
  grad.addColorStop(0.55, 'rgba(12, 9, 6, 0.28)');
  grad.addColorStop(1, 'rgba(12, 9, 6, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, n, n);
  guideFootShadowTex = new THREE.CanvasTexture(c);
  guideFootShadowTex.colorSpace = THREE.SRGBColorSpace;
  guideFootShadowTex.needsUpdate = true;
  return guideFootShadowTex;
}

/**
 * Painted torso texture: smooth warm apricot bean gradient with a clean
 * soft-edged cream tummy medallion baked directly into the surface — zero z-fighting.
 */
let guideTorsoTex: THREE.CanvasTexture | null = null;
function getGuideTorsoTexture(): THREE.CanvasTexture {
  if (guideTorsoTex) return guideTorsoTex;
  const w = 512,
    h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // subtle vertical shading on bean torso
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#f9b252');
  bg.addColorStop(0.55, '#f5a13d');
  bg.addColorStop(1, '#e68c2e');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // in Three.js LatheGeometry (rotated Math.PI around Y so u=0.5 faces +Z), draw cream tummy at u = 0.5
  const cx = w * 0.5;
  const cy = h * 0.47;
  g.save();
  g.translate(cx, cy);
  g.scale(1.12, 0.92);
  // soft warm halo around cream tummy
  const halo = g.createRadialGradient(0, 0, 26, 0, 0, 58);
  halo.addColorStop(0, '#fff4dc');
  halo.addColorStop(0.82, '#fde8c2');
  halo.addColorStop(0.95, 'rgba(253, 232, 194, 0.45)');
  halo.addColorStop(1, 'rgba(245, 161, 61, 0)');
  g.fillStyle = halo;
  g.beginPath();
  g.arc(0, 0, 58, 0, Math.PI * 2);
  g.fill();
  g.restore();
  guideTorsoTex = new THREE.CanvasTexture(c);
  guideTorsoTex.colorSpace = THREE.SRGBColorSpace;
  guideTorsoTex.needsUpdate = true;
  return guideTorsoTex;
}

/** crisp guide pennant flag texture with warm cream chevron & subtle gold trim */
let guideFlagTex: THREE.CanvasTexture | null = null;
function getGuideFlagTexture(): THREE.CanvasTexture {
  if (guideFlagTex) return guideFlagTex;
  const w = 256,
    h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#29baa9');
  grad.addColorStop(1, '#1e9a8d');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  // subtle golden edge stripe near hoist
  g.fillStyle = '#f6cb5c';
  g.fillRect(0, 0, 14, h);
  // tiny cute white house emblem near hoist
  g.fillStyle = '#fff9ec';
  g.beginPath();
  g.moveTo(64, 34);
  g.lineTo(94, 58);
  g.lineTo(87, 58);
  g.lineTo(87, 88);
  g.lineTo(41, 88);
  g.lineTo(41, 58);
  g.lineTo(34, 58);
  g.closePath();
  g.fill();
  // tiny golden doorway on house emblem
  g.fillStyle = '#f5a13d';
  g.fillRect(58, 66, 12, 22);
  guideFlagTex = new THREE.CanvasTexture(c);
  guideFlagTex.colorSpace = THREE.SRGBColorSpace;
  guideFlagTex.needsUpdate = true;
  return guideFlagTex;
}

/** create a multi-segment triangular pennant geometry so it can ripple like real cloth */
function createPennantGeometry(): THREE.BufferGeometry {
  const cols = 8;
  const len = 0.25;
  const halfH = 0.085;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const u = i / cols;
    const x = u * len;
    const taper = 1 - u * 0.92;
    const yTop = halfH * taper;
    const yBot = -halfH * taper;
    // top vertex, bottom vertex
    positions.push(x, yTop, 0);
    uvs.push(u, 1);
    positions.push(x, yBot, 0);
    uvs.push(u, 0);
  }
  for (let i = 0; i < cols; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** smooth plump pear/bean torso LatheGeometry (y = 0.30..0.77) */
function createTorsoGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = bottom, 1 = neck
    const y = 0.30 + t * 0.47;
    // plump pear profile: fuller lower belly, softly rounded neck shoulder
    const sinProfile = Math.sin(Math.max(0, t) * Math.PI);
    const pear = 1.08 - 0.34 * t;
    const r = Math.max(0.004, 0.215 * Math.pow(Math.max(0, sinProfile), 0.62) * pear);
    pts.push(new THREE.Vector2(r, y));
  }
  return new THREE.LatheGeometry(pts, 32);
}

/** cute rounded denim shorts wrapping the lower hips (y = 0.28..0.44) */
function createShortsGeometry(): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.005, 0.28),
    new THREE.Vector2(0.145, 0.295),
    new THREE.Vector2(0.206, 0.335),
    new THREE.Vector2(0.222, 0.385),
    new THREE.Vector2(0.216, 0.435),
    new THREE.Vector2(0.195, 0.445),
  ];
  return new THREE.LatheGeometry(pts, 28);
}

/** 豆豆: sculpted Pixar-chibi guide with cottage roof hat, chimney smoke puffs, explorer scarf, backpack & waving cloth flag */
function Guide({ handle }: { handle: React.MutableRefObject<GuideHandle> }) {
  const root = useRef<THREE.Group>(null);
  const shadow = useRef<THREE.Mesh>(null);
  const footShadowL = useRef<THREE.Mesh>(null);
  const footShadowR = useRef<THREE.Mesh>(null);
  const bob = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const eyeL = useRef<THREE.Group>(null);
  const eyeR = useRef<THREE.Group>(null);
  const browL = useRef<THREE.Mesh>(null);
  const browR = useRef<THREE.Mesh>(null);
  const talkMouth = useRef<THREE.Mesh>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const flagMesh = useRef<THREE.Mesh>(null);
  const puff0 = useRef<THREE.Mesh>(null);
  const puff1 = useRef<THREE.Mesh>(null);
  const puff2 = useRef<THREE.Mesh>(null);
  const phase = useRef(0);
  const blinkTimer = useRef(2.4);

  const torsoGeo = useMemo(() => createTorsoGeometry(), []);
  const shortsGeo = useMemo(() => createShortsGeometry(), []);
  const pennantGeo = useMemo(() => createPennantGeometry(), []);
  const shadowTex = useMemo(() => getGuideShadowTexture(), []);
  const footShadowTex = useMemo(() => getGuideFootShadowTexture(), []);
  const torsoTex = useMemo(() => getGuideTorsoTexture(), []);
  const flagTex = useMemo(() => getGuideFlagTexture(), []);

  useEffect(
    () => () => {
      torsoGeo.dispose();
      shortsGeo.dispose();
      pennantGeo.dispose();
    },
    [torsoGeo, shortsGeo, pennantGeo],
  );

  // decoration only: never picked by clicks, never casts into the cached shadow map
  useLayoutEffect(() => {
    root.current?.traverse((o) => {
      o.raycast = noRaycast;
      o.userData = { ...o.userData, ...NO_EXPORT };
    });
  }, []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const time = clock.elapsedTime;
    const { walking, waving, lookYaw, lookDown, pointing, talking, speed } = handle.current;
    if (walking) phase.current += dt * (8.4 * Math.pow(speed, 0.7));
    const swing = walking ? Math.sin(phase.current) : 0;
    const ease = (o: THREE.Object3D | null, axis: 'x' | 'y' | 'z', goal: number, rate = 10) => {
      if (o) o.rotation[axis] += (goal - o.rotation[axis]) * (1 - Math.exp(-dt * rate));
    };

    // lively walk stride & expressive wave / point gestures
    ease(legL.current, 'x', swing * 0.62);
    ease(legR.current, 'x', -swing * 0.62);
    ease(armL.current, 'x', -0.92 + swing * 0.14);
    ease(armL.current, 'z', 0.14 + Math.sin(time * 2.2) * 0.03);
    ease(armR.current, 'x', pointing ? -1.32 : waving ? -0.15 : swing * 0.52);
    ease(armR.current, 'y', pointing ? lookYaw * 0.55 : 0, 8);
    ease(armR.current, 'z', pointing ? -0.26 + Math.sin(time * 3.2) * 0.05 : waving ? -2.42 + Math.sin(time * 7.2) * 0.34 : -0.14, 8);

    // playful bounce + subtle hip waddle while walking
    const bounce = walking ? Math.abs(Math.sin(phase.current)) * 0.048 : Math.sin(time * 2.1) * 0.009;
    if (bob.current) {
      bob.current.position.y = bounce;
      ease(bob.current, 'z', walking ? Math.sin(phase.current) * 0.045 : 0, 9);
    }
    if (shadow.current) {
      const s = 1 - bounce * 2.0;
      shadow.current.scale.set(s * 1.06, s * 0.94, 1);
      (shadow.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0.55, 0.95 - bounce * 4.5);
    }
    // Dynamic per-foot contact occlusion tracking sneaker stride & ground contact
    const strideL = walking ? Math.sin(phase.current) : 0;
    const strideR = -strideL;
    if (footShadowL.current) {
      const liftL = walking ? Math.max(0, strideL) : 0;
      footShadowL.current.position.set(0.088, 0.013, 0.025 + strideL * 0.12);
      const sc = 1 - liftL * 0.25;
      footShadowL.current.scale.set(sc, sc * 1.25, 1);
      (footShadowL.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0.28, 0.92 - liftL * 0.55 - bounce * 3.5);
    }
    if (footShadowR.current) {
      const liftR = walking ? Math.max(0, strideR) : 0;
      footShadowR.current.position.set(-0.088, 0.013, 0.025 + strideR * 0.12);
      const sc = 1 - liftR * 0.25;
      footShadowR.current.scale.set(sc, sc * 1.25, 1);
      (footShadowR.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0.28, 0.92 - liftR * 0.55 - bounce * 3.5);
    }

    // head tilt & gaze
    if (head.current) {
      head.current.rotation.z = walking ? Math.sin(phase.current) * 0.055 : Math.sin(time * 1.45) * 0.055;
      ease(head.current, 'y', lookYaw, 5.5);
      ease(head.current, 'x', lookDown, 5.5);
    }

    // natural periodic blinking (~every 3.2..4.2 s)
    blinkTimer.current -= dt;
    if (blinkTimer.current < -0.16) blinkTimer.current = 2.9 + ((Math.sin(time * 1.7) + 1) * 0.65);
    const blinkScale = blinkTimer.current < 0 ? Math.max(0.1, 1 - Math.sin((-blinkTimer.current / 0.16) * Math.PI) * 0.92) : 1;
    if (eyeL.current) eyeL.current.scale.y = blinkScale;
    if (eyeR.current) eyeR.current.scale.y = blinkScale;

    // expressive brows & happy talking mouth animation
    const browLift = talking ? 0.008 + Math.abs(Math.sin(time * 6.5)) * 0.007 : 0;
    if (browL.current) browL.current.position.y = 0.095 + browLift;
    if (browR.current) browR.current.position.y = 0.095 + browLift;
    if (talkMouth.current) {
      const open = talking ? 0.25 + Math.abs(Math.sin(time * 10.5)) * 0.85 : 0.001;
      talkMouth.current.visible = talking;
      talkMouth.current.scale.set(1, open, 1);
    }

    // cloth wave ripple along pennant flag vertices
    const pos = pennantGeo.attributes.position as THREE.BufferAttribute;
    const waveSpeed = walking ? 8.5 : 5.2;
    const waveAmp = walking ? 0.036 : 0.022;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const u = x / 0.25;
      const z = Math.sin(u * 5.8 - time * waveSpeed) * waveAmp * Math.pow(Math.max(0, u), 1.15);
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
    if (flagMesh.current) flagMesh.current.rotation.y = Math.sin(time * 3.1) * 0.16;

    // cozy cartoon smoke puffs rising gently from the roof chimney
    const puffs = [puff0.current, puff1.current, puff2.current];
    for (let i = 0; i < puffs.length; i++) {
      const m = puffs[i];
      if (!m) continue;
      const cycle = ((time * 0.42 + i / puffs.length) % 1 + 1) % 1;
      m.position.set(0.105 + Math.sin(time * 1.4 + i * 2.1) * 0.018 + cycle * 0.02, 0.42 + cycle * 0.17, -0.02 - cycle * 0.025);
      const sc = 0.55 + Math.sin(cycle * Math.PI) * 0.85;
      m.scale.setScalar(sc);
      (m.material as THREE.MeshStandardMaterial).opacity = Math.sin(cycle * Math.PI) * 0.65;
    }
  });

  return (
    <group ref={root}>
      {/* dual-layer Pixar grounding contact shadow: soft ambient body occlusion + tight per-foot contact shadows */}
      <mesh ref={shadow} rotation-x={-Math.PI / 2} position={[0, 0.011, -0.01]} renderOrder={2}>
        <planeGeometry args={[0.82, 0.78]} />
        <meshBasicMaterial map={shadowTex} transparent opacity={0.92} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <mesh ref={footShadowL} rotation-x={-Math.PI / 2} position={[0.088, 0.013, 0.025]} renderOrder={3}>
        <planeGeometry args={[0.20, 0.24]} />
        <meshBasicMaterial map={footShadowTex} transparent opacity={0.9} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
      </mesh>
      <mesh ref={footShadowR} rotation-x={-Math.PI / 2} position={[-0.088, 0.013, 0.025]} renderOrder={3}>
        <planeGeometry args={[0.20, 0.24]} />
        <meshBasicMaterial map={footShadowTex} transparent opacity={0.9} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
      </mesh>

      <group ref={bob}>
        {/* legs with denim cuffs, tiny white socks & two-tone sneakers */}
        {[legL, legR].map((ref, i) => (
          <group key={i} ref={ref} position={[i ? -0.088 : 0.088, 0.31, 0]}>
            {/* denim shorts leg */}
            <mesh position={[0, -0.06, 0]}>
              <capsuleGeometry args={[0.056, 0.08, 6, 12]} />
              <meshStandardMaterial color={SHORTS_HEX} roughness={0.76} />
            </mesh>
            {/* white sock cuff */}
            <mesh position={[0, -0.17, 0]}>
              <cylinderGeometry args={[0.044, 0.046, 0.075, 14]} />
              <meshStandardMaterial color="#f5f4f0" roughness={0.7} />
            </mesh>
            {/* sneaker upper */}
            <mesh position={[0, -0.235, 0.028]} scale={[0.068, 0.048, 0.105]}>
              <sphereGeometry args={[1, 16, 12]} />
              <meshStandardMaterial color={SHOE_HEX} roughness={0.55} />
            </mesh>
            {/* crisp white rubber toe cap */}
            <mesh position={[0, -0.244, 0.095]} scale={[0.05, 0.032, 0.046]}>
              <sphereGeometry args={[1, 12, 10]} />
              <meshStandardMaterial color={SOLE_HEX} roughness={0.45} />
            </mesh>
            {/* crisp white sole */}
            <mesh position={[0, -0.272, 0.028]} scale={[0.072, 0.02, 0.112]}>
              <cylinderGeometry args={[1, 1.02, 1, 16]} />
              <meshStandardMaterial color={SOLE_HEX} roughness={0.6} />
            </mesh>
          </group>
        ))}

        {/* plump pear-shaped bean torso with UV-baked cream tummy (zero z-fighting!) */}
        <mesh geometry={torsoGeo} rotation-y={Math.PI}>
          <meshStandardMaterial map={torsoTex} roughness={0.52} metalness={0.02} />
        </mesh>

        {/* denim shorts waistband & cute brass buttons */}
        <mesh geometry={shortsGeo}>
          <meshStandardMaterial color={SHORTS_HEX} roughness={0.78} />
        </mesh>
        <mesh position={[0, 0.432, 0]} rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.208, 0.016, 8, 28]} />
          <meshStandardMaterial color={SHORTS_CUFF_HEX} roughness={0.74} />
        </mesh>
        {[-0.055, 0.055].map((bx, i) => (
          <mesh key={i} position={[bx, 0.432, 0.212]}>
            <sphereGeometry args={[0.015, 10, 8]} />
            <meshStandardMaterial color={GOLD_HEX} roughness={0.32} metalness={0.55} />
          </mesh>
        ))}

        {/* cozy teal explorer neckerchief + knot + front ribbon tails */}
        <mesh position={[0, 0.75, 0]} rotation-x={Math.PI / 2}>
          <torusGeometry args={[0.132, 0.032, 12, 28]} />
          <meshStandardMaterial color={SCARF_HEX} roughness={0.68} />
        </mesh>
        <mesh position={[0, 0.735, 0.148]} scale={[0.036, 0.028, 0.028]}>
          <sphereGeometry args={[1, 12, 10]} />
          <meshStandardMaterial color="#1d9b8d" roughness={0.65} />
        </mesh>
        <mesh position={[-0.026, 0.685, 0.165]} rotation={[0.22, 0, 0.3]}>
          <capsuleGeometry args={[0.018, 0.065, 4, 8]} />
          <meshStandardMaterial color={SCARF_HEX} roughness={0.68} />
        </mesh>
        <mesh position={[0.028, 0.678, 0.165]} rotation={[0.22, 0, -0.28]}>
          <capsuleGeometry args={[0.018, 0.075, 4, 8]} />
          <meshStandardMaterial color={SCARF_HEX} roughness={0.68} />
        </mesh>

        {/* miniature saddle-leather explorer backpack on Doudou's back (charming rear follow-cam view!) */}
        <group position={[0, 0.555, -0.205]}>
          <mesh scale={[1.05, 1.12, 0.65]}>
            <capsuleGeometry args={[0.095, 0.075, 8, 16]} />
            <meshStandardMaterial color={BAG_HEX} roughness={0.68} />
          </mesh>
          {/* top rounded flap */}
          <mesh position={[0, 0.068, -0.022]} rotation={[0.18, 0, 0]} scale={[1.08, 0.42, 0.72]}>
            <sphereGeometry args={[0.098, 16, 12]} />
            <meshStandardMaterial color={BAG_FLAP_HEX} roughness={0.62} />
          </mesh>
          {/* brass clasp */}
          <mesh position={[0, 0.018, -0.066]}>
            <boxGeometry args={[0.038, 0.032, 0.016]} />
            <meshStandardMaterial color={GOLD_HEX} roughness={0.3} metalness={0.6} />
          </mesh>
          {/* tiny front pocket on backpack */}
          <mesh position={[0, -0.055, -0.052]} scale={[0.72, 0.48, 0.35]}>
            <sphereGeometry args={[0.08, 14, 10]} />
            <meshStandardMaterial color={BAG_FLAP_HEX} roughness={0.65} />
          </mesh>
          {/* top carry handle */}
          <mesh position={[0, 0.145, 0.005]}>
            <torusGeometry args={[0.032, 0.009, 8, 16, Math.PI]} />
            <meshStandardMaterial color="#7a4725" roughness={0.7} />
          </mesh>
        </group>

        {/* left arm (+X) holds the waving pennant flag */}
        <group ref={armL} position={[0.205, 0.675, 0.01]} rotation={[-0.92, 0, 0.14]}>
          {/* seamless shoulder cap */}
          <mesh>
            <sphereGeometry args={[0.054, 14, 10]} />
            <meshStandardMaterial color={BODY_HEX} roughness={0.52} />
          </mesh>
          <mesh position={[0, -0.105, 0]}>
            <capsuleGeometry args={[0.044, 0.14, 6, 12]} />
            <meshStandardMaterial color={BODY_HEX} roughness={0.52} />
          </mesh>
          {/* warm cream mitten + thumb nub */}
          <mesh position={[0, -0.225, 0]} scale={[1, 1.06, 0.95]}>
            <sphereGeometry args={[0.054, 14, 12]} />
            <meshStandardMaterial color={CREAM_HEX} roughness={0.62} />
          </mesh>
          <mesh position={[-0.035, -0.205, 0.025]}>
            <sphereGeometry args={[0.022, 10, 8]} />
            <meshStandardMaterial color={CREAM_HEX} roughness={0.62} />
          </mesh>
          {/* turned oak flagpole + brass finial + waving cloth pennant */}
          <group position={[0, -0.225, 0]} rotation={[0.92, 0, -0.14]}>
            <mesh position={[0, 0.22, 0]}>
              <cylinderGeometry args={[0.009, 0.011, 0.58, 10]} />
              <meshStandardMaterial color="#875c38" roughness={0.55} />
            </mesh>
            <mesh position={[0, 0.522, 0]}>
              <sphereGeometry args={[0.022, 14, 10]} />
              <meshStandardMaterial color={GOLD_HEX} roughness={0.28} metalness={0.58} />
            </mesh>
            <mesh ref={flagMesh} position={[0.006, 0.425, 0]} geometry={pennantGeo}>
              <meshStandardMaterial map={flagTex} side={THREE.DoubleSide} roughness={0.58} />
            </mesh>
          </group>
        </group>

        {/* right arm (−X) swings, waves & points at furniture */}
        <group ref={armR} position={[-0.205, 0.675, 0.01]} rotation={[0, 0, -0.14]}>
          <mesh>
            <sphereGeometry args={[0.054, 14, 10]} />
            <meshStandardMaterial color={BODY_HEX} roughness={0.52} />
          </mesh>
          <mesh position={[0, -0.105, 0]}>
            <capsuleGeometry args={[0.044, 0.14, 6, 12]} />
            <meshStandardMaterial color={BODY_HEX} roughness={0.52} />
          </mesh>
          <mesh position={[0, -0.225, 0]} scale={[1, 1.06, 0.95]}>
            <sphereGeometry args={[0.054, 14, 12]} />
            <meshStandardMaterial color={CREAM_HEX} roughness={0.62} />
          </mesh>
          <mesh position={[0.035, -0.205, 0.025]}>
            <sphereGeometry args={[0.022, 10, 8]} />
            <meshStandardMaterial color={CREAM_HEX} roughness={0.62} />
          </mesh>
        </group>

        {/* expressive chibi head + storybook cottage roof hat */}
        <group ref={head} position={[0, 0.985, 0]}>
          {/* softly wider chibi head */}
          <mesh scale={[1.06, 0.97, 1.0]}>
            <sphereGeometry args={[0.25, 32, 24]} />
            <meshStandardMaterial color={HEAD_HEX} roughness={0.48} metalness={0.02} />
          </mesh>

          {/* cute rounded side ears */}
          {[1, -1].map((sx) => (
            <group key={`ear-${sx}`} position={[sx * 0.258, -0.01, -0.01]}>
              <mesh scale={[0.72, 1, 0.85]}>
                <sphereGeometry args={[0.052, 14, 10]} />
                <meshStandardMaterial color={HEAD_HEX} roughness={0.48} />
              </mesh>
              <mesh position={[sx * 0.012, -0.004, 0.024]} scale={[0.55, 0.72, 0.45]}>
                <sphereGeometry args={[0.036, 10, 8]} />
                <meshStandardMaterial color={EAR_INNER_HEX} roughness={0.62} />
              </mesh>
            </group>
          ))}

          {/* blinking glossy eyes with dual Pixar catchlights + arched brows + rosy cheeks */}
          {[1, -1].map((sx, idx) => (
            <group key={`face-${sx}`}>
              <group ref={idx === 0 ? eyeL : eyeR} position={[sx * 0.09, 0.018, 0.228]}>
                <mesh scale={[1, 1.24, 0.62]}>
                  <sphereGeometry args={[0.041, 16, 12]} />
                  <meshStandardMaterial color="#1a1621" roughness={0.14} metalness={0.08} />
                </mesh>
                {/* primary sparkle */}
                <mesh position={[0.014, 0.019, 0.024]}>
                  <sphereGeometry args={[0.0135, 10, 8]} />
                  <meshBasicMaterial color="#ffffff" />
                </mesh>
                {/* secondary lower glint */}
                <mesh position={[-0.011, -0.016, 0.023]}>
                  <sphereGeometry args={[0.0065, 8, 6]} />
                  <meshBasicMaterial color="#fff8e8" />
                </mesh>
              </group>
              {/* arched eyebrow */}
              <mesh
                ref={idx === 0 ? browL : browR}
                position={[sx * 0.092, 0.095, 0.214]}
                rotation={[0.2, sx * 0.22, sx * -0.14]}
              >
                <torusGeometry args={[0.032, 0.0075, 6, 14, Math.PI * 0.78]} />
                <meshStandardMaterial color="#87491c" roughness={0.65} />
              </mesh>
              {/* soft cheek blush cleanly hugging cheek curvature */}
              <mesh position={[sx * 0.156, -0.048, 0.194]} rotation={[0.08, sx * 0.52, 0]} scale={[0.048, 0.03, 0.016]}>
                <sphereGeometry args={[1, 14, 10]} />
                <meshStandardMaterial color="#ff8ea2" roughness={0.78} />
              </mesh>
            </group>
          ))}

          {/* tiny cute button nose */}
          <mesh position={[0, -0.022, 0.249]} scale={[1.1, 0.85, 0.75]}>
            <sphereGeometry args={[0.017, 12, 10]} />
            <meshStandardMaterial color="#eb953b" roughness={0.5} />
          </mesh>

          {/* cheerful smile + animated talking mouth */}
          <mesh position={[0, -0.058, 0.236]} rotation={[0.25, 0, Math.PI]}>
            <torusGeometry args={[0.042, 0.0095, 8, 18, Math.PI]} />
            <meshStandardMaterial color="#7b2b27" roughness={0.55} />
          </mesh>
          <mesh ref={talkMouth} visible={false} position={[0, -0.082, 0.233]} scale={[1, 0.001, 1]}>
            <sphereGeometry args={[0.026, 12, 10]} />
            <meshStandardMaterial color="#d9535c" roughness={0.55} />
          </mesh>

          {/* iconic storybook cottage roof hat with white eaves fascia, golden finial, dormer badge & smoking chimney */}
          <group position={[0, 0.155, 0]}>
            {/* pitched terracotta hip roof */}
            <mesh position={[0, 0.125, 0]} rotation-y={Math.PI / 4}>
              <coneGeometry args={[0.315, 0.235, 4]} />
              <meshStandardMaterial color={ROOF_HEX} roughness={0.54} />
            </mesh>
            {/* crisp cream eaves fascia rim framing the hat base */}
            <mesh position={[0, 0.01, 0]} rotation-y={Math.PI / 4}>
              <cylinderGeometry args={[0.312, 0.324, 0.026, 4]} />
              <meshStandardMaterial color={ROOF_TRIM_HEX} roughness={0.62} />
            </mesh>
            {/* golden roof-peak button finial */}
            <mesh position={[0, 0.246, 0]}>
              <sphereGeometry args={[0.024, 14, 10]} />
              <meshStandardMaterial color={GOLD_HEX} roughness={0.3} metalness={0.55} />
            </mesh>
            {/* charming tiny glowing cottage window dormer on front slope */}
            <group position={[0, 0.105, 0.145]} rotation={[-0.74, 0, 0]}>
              <mesh>
                <boxGeometry args={[0.068, 0.068, 0.022]} />
                <meshStandardMaterial color={ROOF_TRIM_HEX} roughness={0.55} />
              </mesh>
              <mesh position={[0, 0, 0.008]}>
                <boxGeometry args={[0.048, 0.048, 0.012]} />
                <meshStandardMaterial color="#ffefb8" emissive="#ffd46b" emissiveIntensity={0.45} roughness={0.3} />
              </mesh>
              {/* warm wood window mullions */}
              <mesh position={[0, 0, 0.015]}>
                <boxGeometry args={[0.048, 0.007, 0.005]} />
                <meshStandardMaterial color="#c46a4d" roughness={0.6} />
              </mesh>
              <mesh position={[0, 0, 0.015]}>
                <boxGeometry args={[0.007, 0.048, 0.005]} />
                <meshStandardMaterial color="#c46a4d" roughness={0.6} />
              </mesh>
            </group>
            {/* brick chimney + stone cap + flue */}
            <mesh position={[0.105, 0.18, -0.02]}>
              <boxGeometry args={[0.062, 0.115, 0.062]} />
              <meshStandardMaterial color={CHIMNEY_HEX} roughness={0.75} />
            </mesh>
            <mesh position={[0.105, 0.242, -0.02]}>
              <boxGeometry args={[0.078, 0.02, 0.078]} />
              <meshStandardMaterial color={CHIMNEY_CAP_HEX} roughness={0.68} />
            </mesh>
            <mesh position={[0.105, 0.253, -0.02]}>
              <boxGeometry args={[0.042, 0.004, 0.042]} />
              <meshStandardMaterial color="#362620" roughness={0.9} />
            </mesh>
          </group>

          {/* 3 animated cartoon smoke puffs gently drifting up from chimney */}
          {[puff0, puff1, puff2].map((ref, i) => (
            <mesh key={`puff-${i}`} ref={ref} position={[0.105, 0.44 + i * 0.05, -0.02]}>
              <sphereGeometry args={[0.024, 10, 8]} />
              <meshStandardMaterial color="#ffffff" transparent opacity={0.5} depthWrite={false} roughness={0.9} />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}

/** Tour controls over the 3D view: progress bar, clickable stops, prev/play/next, speed, camera angle, fullscreen immersive mode, voice & route. */
export function TourOverlay({ realistic, toggleRendering }: { realistic: boolean; toggleRendering: () => void }) {
  const t = useT();
  const {
    playing,
    stop,
    total,
    room,
    progress,
    pieceLabel,
    speaking,
    empty,
    plan,
    editing,
    voiceOpen,
    muted,
    speed,
    cameraMode,
    immersive,
    setPlaying,
    restart,
    skip,
    prev,
    jumpToStop,
    setEditing,
    setVoiceOpen,
    setMuted,
    cycleSpeed,
    toggleCameraMode,
    setImmersive,
  } = useTour();
  // speech is blocked until the visitor first clicks or presses a key
  const [soundLocked, setSoundLocked] = useState(voiceLocked);
  const [hudDimmed, setHudDimmed] = useState(false);
  const enteredNativeFs = useRef(false);
  useEffect(() => onVoiceUnlock(() => setSoundLocked(false)), []);

  const toggleFullscreen = () => {
    const next = !useTour.getState().immersive;
    setImmersive(next);
    if (next) {
      enteredNativeFs.current = false;
      const req = document.documentElement.requestFullscreen?.();
      if (req && typeof req.then === 'function') {
        req.then(() => {
          enteredNativeFs.current = true;
        }).catch(() => {});
      }
    } else {
      enteredNativeFs.current = false;
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    }
  };

  // Keep immersive mode synced if user exits native browser fullscreen via Esc
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && enteredNativeFs.current) {
        enteredNativeFs.current = false;
        useTour.getState().setImmersive(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Auto-dim the floating HUD after 4s of pointer idle during immersive playback
  useEffect(() => {
    if (!immersive || !playing || editing || voiceOpen) {
      setHudDimmed(false);
      return;
    }
    let timer = window.setTimeout(() => setHudDimmed(true), 4200);
    const wake = () => {
      setHudDimmed(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setHudDimmed(true), 4200);
    };
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, [immersive, playing, editing, voiceOpen]);

  // keyboard shortcuts for smooth tour playback (capture phase so editor nudge/rotate shortcuts never interfere)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const s = useTour.getState();
      if (s.empty) return;
      const key = e.key.toLowerCase();
      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (s.stop >= s.total) s.restart();
        else s.setPlaying(!s.playing);
      } else if (e.code === 'ArrowRight' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (s.stop < s.total) s.skip();
      } else if (e.code === 'ArrowLeft' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        s.prev();
      } else if ((e.code === 'KeyM' || key === 'm') && voiceSupported) {
        e.preventDefault();
        e.stopPropagation();
        s.setMuted(!s.muted);
      } else if (e.code === 'KeyR' || key === 'r') {
        e.preventDefault();
        e.stopPropagation();
        s.restart();
      } else if (e.code === 'KeyF' || key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        const next = !s.immersive;
        s.setImmersive(next);
        if (next) void document.documentElement.requestFullscreen?.().catch(() => {});
        else if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
      } else if ((e.code === 'Escape' || e.key === 'Escape') && (s.editing || s.voiceOpen || s.immersive)) {
        e.preventDefault();
        e.stopPropagation();
        if (s.editing) s.setEditing(false);
        else if (s.voiceOpen) s.setVoiceOpen(false);
        else if (s.immersive) {
          s.setImmersive(false);
          if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  if (empty) return <div className="walk-hint">{t('tour.empty')}</div>;
  const done = stop >= total;
  const showUnmute = soundLocked && !muted && voiceSupported;
  const stops = plan?.stops ?? [];
  const camLabel =
    cameraMode === 'cinematic' ? t('tour.camCinematic') : cameraMode === 'wide' ? t('tour.camWide') : t('tour.camFollow');

  return (
    <>
      {immersive && (
        <div className={`tour-immersive-top${hudDimmed ? ' dimmed' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
          <div className="tour-immersive-badge">
            <span className="tour-piece-dot" aria-hidden />
            <span>{done ? t('tour.finished') : room || t('tour.stop', { n: stop + 1, total })}</span>
            {!done && total > 0 && <small>{`${stop + 1} / ${total}`}</small>}
          </div>
          <button
            type="button"
            className="tour-immersive-exit"
            onClick={toggleFullscreen}
            title={t('tour.exitFullscreen')}
            aria-label={t('tour.exitFullscreen')}
          >
            <span aria-hidden><ToolbarIcon name="close" size={16} /></span>
            <span>{t('tour.exitFullscreen')}</span>
          </button>
        </div>
      )}
      <div className={`tour-hud${immersive && hudDimmed ? ' dimmed' : ''}`} onPointerDown={(e) => e.stopPropagation()}>
        {showUnmute && (
          // any click unlocks speech (see onVoiceUnlock); this one just says so
          <button type="button" className="tour-unmute">
            <span aria-hidden><ToolbarIcon name="sound" size={16} /></span>
            <span>{t('tour.tapForSound')}</span>
          </button>
        )}
        {pieceLabel && (
          <div className="tour-piece-tag">
            <span className="tour-piece-dot" aria-hidden />
            <span>{pieceLabel}</span>
          </div>
        )}
        <div className="tour-bar" title={t('tour.dragLook')}>
          <div className="tour-progress" aria-hidden>
            <div className="tour-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <span className="tour-where">
            {done ? t('tour.finished') : `${t('tour.stop', { n: stop + 1, total })}${room ? ` · ${room}` : ''}`}
          </span>
          {stops.length > 1 && stops.length <= 12 && (
            <div className="tour-dots" role="tablist">
              {stops.map((st, idx) => (
                <button
                  key={`${st.roomIndex}-${idx}`}
                  type="button"
                  className={`tour-dot${idx === stop ? ' active' : idx < stop ? ' visited' : ''}`}
                  onClick={() => jumpToStop(idx)}
                  title={t('tour.jumpTo', { name: st.name })}
                  aria-label={t('tour.jumpTo', { name: st.name })}
                />
              ))}
            </div>
          )}
          <span className="tour-sep" aria-hidden />
          {done ? (
            <button type="button" className="tour-again" onClick={restart}>
              <ToolbarIcon name="rotateLeft" size={16} /> {t('tour.again')}
            </button>
          ) : (
            <>
              <button type="button" onClick={prev} title={t('tour.prev')} aria-label={t('tour.prev')}>
                <ToolbarIcon name="previous" size={16} />
              </button>
              <button
                type="button"
                className="tour-play-btn"
                onClick={() => setPlaying(!playing)}
                title={playing ? t('tour.pause') : t('tour.play')}
                aria-label={playing ? t('tour.pause') : t('tour.play')}
              >
                <ToolbarIcon name={playing ? 'pause' : 'play'} />
              </button>
              <button type="button" onClick={skip} title={t('tour.next')} aria-label={t('tour.next')}>
                <ToolbarIcon name="next" size={16} />
              </button>
              <button type="button" onClick={restart} title={t('tour.restart')} aria-label={t('tour.restart')}>
                <ToolbarIcon name="rotateLeft" size={16} />
              </button>
            </>
          )}
          <span className="tour-sep" aria-hidden />
          <button
            type="button"
            className="tour-chip"
            onClick={cycleSpeed}
            title={t('tour.speed', { v: speed })}
            aria-label={t('tour.speed', { v: speed })}
          >
            {speed}×
          </button>
          <button
            type="button"
            className={`tour-chip${cameraMode !== 'follow' ? ' active' : ''}`}
            onClick={toggleCameraMode}
            title={t('tour.camToggle', { mode: camLabel })}
            aria-label={t('tour.camToggle', { mode: camLabel })}
          >
            {camLabel}
          </button>
          <button type="button" className={`tour-chip${realistic ? ' active' : ''}`}
            aria-pressed={realistic} title={t('tour.renderMode')} onClick={toggleRendering}>
            {realistic ? t('tour.realistic') : t('tour.standard')}
          </button>
          {voiceSupported && (
            <button
              type="button"
              className={speaking && !muted ? 'tour-speaking' : ''}
              onClick={() => setMuted(!muted)}
              title={muted ? t('tour.unmute') : t('tour.mute')}
              aria-label={muted ? t('tour.unmute') : t('tour.mute')}
            >
              <ToolbarIcon name={muted ? 'mute' : 'sound'} />
            </button>
          )}
          {voiceSupported && (
            <button type="button" className={voiceOpen ? 'active' : ''} onClick={() => setVoiceOpen(!voiceOpen)} title={t('tour.voice')}>
              {t('tour.voice')}
            </button>
          )}
          <button type="button" className={editing ? 'active' : ''} onClick={() => setEditing(!editing)} title={t('tour.route')}>
            {t('tour.route')}
          </button>
          <button
            type="button"
            className={`tour-chip${immersive ? ' active' : ''}`}
            onClick={toggleFullscreen}
            title={immersive ? t('tour.exitFullscreen') : t('tour.fullscreen')}
            aria-label={immersive ? t('tour.exitFullscreen') : t('tour.fullscreen')}
          >
            <ToolbarIcon name={immersive ? 'exit' : 'fullscreen'} />
          </button>
        </div>
      </div>
      {editing && <TourRouteEditor onClose={() => setEditing(false)} />}
      {voiceOpen && <TourVoicePicker onClose={() => setVoiceOpen(false)} />}
    </>
  );
}

/** choose 豆豆's voice from the ones this browser has, and hear it */
function TourVoicePicker({ onClose }: { onClose: () => void }) {
  const t = useT();
  const lang = usePrefs((s) => s.lang);
  const speed = useTour((s) => s.speed);
  const [voices, setVoices] = useState(() => listVoices(lang));
  const [choice, setChoice] = useState(() => voiceChoice() ?? '');
  useEffect(() => {
    setVoices(listVoices(lang));
    return onVoicesChanged(() => setVoices(listVoices(lang)));
  }, [lang]);
  const pick = (name: string) => {
    setChoice(name);
    setVoiceChoice(name || null);
    speak(t('tour.voiceSample'), lang, speed);
  };
  return (
    <div className="tour-voice" onPointerDown={(e) => e.stopPropagation()}>
      <div className="tour-route-head">
        <strong>{t('tour.voiceTitle')}</strong>
        <button className="icon-btn" onClick={onClose} aria-label={t('tour.close')} title={t('tour.close')}>
          <ToolbarIcon name="close" size={16} />
        </button>
      </div>
      {voices.length ? (
        <>
          <select value={choice} onChange={(e) => pick(e.target.value)}>
            <option value="">{t('tour.voiceAuto', { name: voices[0].name })}</option>
            {voices.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
          <button onClick={() => speak(t('tour.voiceSample'), lang, speed)}><ToolbarIcon name="play" size={16} /> {t('tour.voiceTry')}</button>
          <p className="muted small">{t('tour.voiceHint')}</p>
        </>
      ) : (
        <p className="muted small">{t('tour.voiceNone')}</p>
      )}
    </div>
  );
}

/**
 * The tour's route: the automatic one (every room, nearest first) or the
 * user's own list of stops, which can be reordered, removed and added to.
 * Saved with the project (settings.tourStops).
 */
function TourRouteEditor({ onClose }: { onClose: () => void }) {
  const t = useT();
  const walls = useScene((s) => s.scene.walls);
  const roomsMeta = useScene((s) => s.scene.rooms);
  const custom = useScene((s) => s.scene.settings.tourStops);
  const plan = useTour((s) => s.plan);
  const currentStop = useTour((s) => s.stop);
  const jumpToStop = useTour((s) => s.jumpToStop);
  const map = useMemo(() => sceneRooms({ walls, rooms: roomsMeta }), [walls, roomsMeta]);
  const rooms = map?.rooms ?? [];
  const isCustom = !!custom?.length;
  const nameAt = (p: TourPoint, i: number) => {
    if (p.via) return `· ${t('tour.via')}`;
    const r = map ? rooms[roomIndexAt(map, p)] : undefined;
    return r?.name ?? t('tour.point', { n: i + 1 });
  };
  // a route of pass-through points only has nowhere to stop: back to automatic
  const save = (stops: TourPoint[]) => useScene.getState().updateSettings({ tourStops: stops.some((p) => !p.via) ? stops : undefined });
  // editing starts from the route as it is now
  const current = (): TourPoint[] => (isCustom ? custom! : plan?.editable ?? []);
  const move = (i: number, by: number) => {
    const next = [...current()];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  const remove = (i: number) => save(current().filter((_, k) => k !== i));
  const list = current();
  // map each non-via list item to its index in plan.stops so clicking jumps straight to that stop
  let stopCursor = 0;
  const rows = list.map((p, i) => ({
    p,
    i,
    stopIdx: p.via ? -1 : stopCursor++,
  }));
  return (
    <div className="tour-route" onPointerDown={(e) => e.stopPropagation()}>
      <div className="tour-route-head">
        <strong>{t('tour.routeTitle')}</strong>
        <span className="muted small">{isCustom ? t('tour.routeCustom') : t('tour.routeAuto')}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('tour.close')} title={t('tour.close')}>
          <ToolbarIcon name="close" size={16} />
        </button>
      </div>
      <ol>
        {rows.map(({ p, i, stopIdx }) => {
          const isCurrent = stopIdx >= 0 && stopIdx === currentStop;
          const label = nameAt(p, i);
          return (
            <li key={i} className={isCurrent ? 'current' : undefined}>
              {stopIdx >= 0 ? (
                <button
                  type="button"
                  className="tour-stop-jump"
                  onClick={() => jumpToStop(stopIdx)}
                  title={t('tour.jumpTo', { name: label })}
                >
                  {label}
                </button>
              ) : (
                <span>{label}</span>
              )}
              <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title={t('tour.up')} aria-label={t('tour.up')}>
                <ToolbarIcon name="moveUp" size={16} />
              </button>
              <button className="icon-btn" disabled={i === list.length - 1} onClick={() => move(i, 1)} title={t('tour.down')} aria-label={t('tour.down')}>
                <ToolbarIcon name="moveDown" size={16} />
              </button>
              <button className="icon-btn" disabled={list.length <= 1} onClick={() => remove(i)} title={t('tour.remove')} aria-label={t('tour.remove')}>
                <ToolbarIcon name="close" size={16} />
              </button>
            </li>
          );
        })}
      </ol>
      <div className="tour-route-foot">
        <select
          value=""
          disabled={!rooms.length}
          onChange={(e) => {
            const r = rooms[Number(e.target.value)];
            if (r) save([...current(), r.centre]);
            e.target.blur();
          }}
        >
          <option value="">{t('tour.addStop')}</option>
          {rooms.map((r) => (
            <option key={r.index} value={r.index}>
              {r.name} · {Math.round(r.area)} m²
            </option>
          ))}
        </select>
      </div>
      <p className="muted small tour-route-hint">{t('tour.dragHint')}</p>
      {isCustom && (
        <button className="tour-route-reset" onClick={() => save([])} title={t('tour.resetTitle')}>
          <ToolbarIcon name="rotateLeft" size={16} /> {t('tour.reset')}
        </button>
      )}
    </div>
  );
}
