import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, PerspectiveCamera } from '@react-three/drei';
import { useScene } from '../store/sceneStore';
import { guidePose, useTour } from '../store/tourStore';
import { pickSight, planTour, pointAt, tourSights, type Sight, type TourPiece, type TourPlan, type TourStop } from '../lib/tourRoute';
import { frFurnitureType, zhFurnitureType } from '../lib/furnitureTypes';
import { NO_EXPORT } from '../lib/exportGlb';
import { currentLang, t, useT } from '../i18n';
import { roomIndexAt, sceneRooms } from '../lib/rooms';
import { listVoices, onVoicesChanged, pauseVoice, resumeVoice, setVoiceChoice, speak, stopVoice, voiceBusy, voiceChoice, voiceSupported } from '../lib/guideVoice';
import { usePrefs } from '../store/prefsStore';
import type { TourPoint } from '../types/scene';

/**
 * Guided tour: 豆豆, a little cartoon guide in a roof-shaped hat, walks from
 * the entrance through every room and says a few words in each, while the
 * camera follows a couple of steps behind.
 */

/** guide walking speed, m/s */
const SPEED = 0.5;
/** the guide is modelled ~1.25 m tall and drawn at this scale (~0.8 m) */
const GUIDE_SCALE = 0.65;
/** how far behind the guide the camera stands, at most / at least */
const FOLLOW = 1.9;
const FOLLOW_MIN = 0.7;
const CAM_HEIGHT = 1.35;
/** where the guide stands, along the route, while greeting */
const GREET_AT = 1.1;

/** greet → (walk → talk → present each piece)… → done */
type Phase = 'greet' | 'walk' | 'talk' | 'present' | 'done';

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

/** seconds to leave a line of speech up */
const talkTime = (text: string) => Math.max(3.5, 1.5 + text.length * (currentLang() === 'zh' ? 0.13 : 0.06));

/**
 * Where the camera stands: behind the guide along `back`, or, when a wall or
 * furniture is in the way, the nearest direction to it with a clear view.
 */
function cameraSpot(plan: TourPlan, p: { x: number; y: number }, back: { x: number; y: number }) {
  const base = Math.atan2(back.y, back.x);
  let best: { x: number; y: number } | null = null;
  let bestD = 0;
  for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, Math.PI]) {
    const a = base + turn;
    for (let d = FOLLOW; d >= FOLLOW_MIN - 1e-6; d -= 0.35) {
      const q = { x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d };
      if (!plan.viewFree(p, q)) continue;
      // straight behind wins unless a turn gives a much longer view
      if (bestD === 0 || d > bestD + 0.4) {
        best = q;
        bestD = d;
      }
      break;
    }
    if (bestD >= FOLLOW - 1e-6) break;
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
  for (const turn of [0.3, -0.3, 0.15, -0.15, 0.5, -0.5, 0, 0.75, -0.75, 1.05, -1.05]) {
    const a = base + turn;
    for (let d = Math.max(need, minD) + 0.4; d >= minD - 1e-6; d -= 0.2) {
      const q = { x: c.x + Math.cos(a) * d, y: c.y + Math.sin(a) * d };
      if (!sees(q)) continue;
      // how much of the piece's width fits in the picture (1 = all of it)
      const dc = Math.hypot(c.x - q.x, c.y - q.y);
      const fit = Math.min(1, half / (angleTo(q, c) + Math.asin(Math.min(1, radius / dc))));
      // the guide (about 0.3 m wide) must be in the picture too
      const dg = Math.hypot(guide.x - q.x, guide.y - q.y);
      const guideIn = angleTo(q, guide) + Math.atan(0.3 / dg) < half;
      const score = fit * 3 + (guideIn ? 2 : 0) - Math.abs(Math.abs(turn) - 0.3) * 0.6 - Math.max(0, d - need) * 0.3;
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

export function TourMode() {
  const invalidate = useThree((s) => s.invalidate);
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

  const camRef = useRef<THREE.PerspectiveCamera>(null);
  const guide = useRef<GuideHandle>({ walking: false, waving: false, lookYaw: 0, lookDown: 0, pointing: false });
  const sights = useMemo(() => tourSights(furniture), [furniture]);
  /** what the guide is looking at, re-picked a few times a second; pieces it has remarked on */
  const eye = useRef({ sight: null as Sight | null, next: 0, seen: new Set<string>(), lastRemark: -Infinity, remark: null as string | null, remarkUntil: 0 });
  const guideRoot = useRef<THREE.Group>(null);
  const look = useRef(new THREE.Vector3());
  const framed = useRef<{ key: string; spot: { x: number; y: number } | null }>({ key: '', spot: null });
  const st = useRef({ s: 0, phase: 'greet' as Phase, timer: 0, hold: 0, next: 0, piece: 0, yaw: 0, snap: true, back: { x: 0, y: -1 } });

  const restartSeq = useTour((s) => s.restartSeq);
  const skipSeq = useTour((s) => s.skipSeq);

  // the 2D plan stops showing the guide when the tour closes
  useEffect(
    () => () => {
      guidePose.live = false;
    },
    [],
  );

  // (re)start whenever the route or the user asks
  useEffect(() => {
    const report = useTour.getState().report;
    if (!plan) {
      report({ empty: true, total: 0, stop: 0, room: '', speech: null, plan: null });
      return;
    }
    const s0 = Math.min(GREET_AT, plan.stops[0].s);
    const start = pointAt(plan, 0);
    eye.current = { sight: null, next: 0, seen: new Set(), lastRemark: -Infinity, remark: null, remarkUntil: 0 };
    st.current = { s: s0, phase: 'greet', timer: 3.5, hold: 0, next: 0, piece: 0, yaw: Math.atan2(-start.dir.x, -start.dir.y), snap: true, back: { x: -start.dir.x, y: -start.dir.y } };
    report({ empty: false, total: plan.stops.length, stop: 0, room: plan.stops[0].name, speech: t('tour.greet'), plan });
    useTour.getState().setPlaying(true);
    invalidate();
  }, [plan, restartSeq, invalidate]);

  // skip: finish talking now, or walk straight on to the next stop
  const lastSkip = useRef(skipSeq);
  useEffect(() => {
    if (skipSeq === lastSkip.current || !plan) return;
    lastSkip.current = skipSeq;
    const c = st.current;
    if (c.phase === 'walk') c.s = plan.stops[c.next].s - 1e-3;
    else stopVoice();
    c.timer = 0;
    c.hold = 0;
    invalidate();
  }, [skipSeq, plan, invalidate]);

  useEffect(() => () => useTour.getState().report({ speech: null, plan: null }), []);

  // read each line out (unless muted); pausing the tour pauses the voice
  const speech = useTour((s) => s.speech);
  const muted = useTour((s) => s.muted);
  const playing = useTour((s) => s.playing);
  const lang = usePrefs((s) => s.lang);
  useEffect(() => {
    if (!speech || muted) return stopVoice();
    speak(speech, lang);
  }, [speech, muted, lang]);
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

    if (tour.playing) {
      if (c.phase === 'walk') {
        c.s += SPEED * dt;
        const target = plan.stops[c.next];
        if (c.s >= target.s) {
          c.s = target.s;
          c.phase = 'talk';
          const line = speechFor(target);
          c.timer = talkTime(line);
          tour.report({ speech: line, stop: c.next, room: target.name });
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
            eye.current.seen.add(pieces[nextPiece].id);
            const line = pieceLine(pieces[nextPiece]);
            c.timer = talkTime(line);
            tour.report({ speech: line });
          } else {
            if (c.phase !== 'greet') c.next++;
            if (c.next >= plan.stops.length) {
              c.phase = 'done';
              tour.report({ speech: t('tour.end'), stop: plan.stops.length });
            } else {
              c.phase = 'walk';
              tour.report({ speech: null, stop: c.next, room: plan.stops[c.next].name });
            }
          }
        }
      }
    }

    // guide: on the route, facing where it walks, or turned to the camera while talking
    const { p, dir } = pointAt(plan, c.s);
    root.position.set(p.x, 0, p.y);
    let yawGoal = Math.atan2(dir.x, dir.y);
    const shown = c.phase === 'present' ? plan.stops[c.next].pieces[c.piece] : null;
    if (c.phase !== 'walk') {
      const dx = cam.position.x - p.x, dz = cam.position.z - p.y;
      if (dx * dx + dz * dz > 0.04) yawGoal = Math.atan2(dx, dz);
      // presenting a piece: turned to face it, like someone showing it off
      if (shown && (shown.point.x - p.x) ** 2 + (shown.point.y - p.y) ** 2 > 0.01) yawGoal = Math.atan2(shown.point.x - p.x, shown.point.y - p.y);
    }
    let dy = yawGoal - c.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    c.yaw += dy * (1 - Math.exp(-dt * 6));
    root.rotation.y = c.yaw;
    guidePose.x = p.x;
    guidePose.y = p.y;
    guidePose.yaw = c.yaw;
    guidePose.live = true;
    g.walking = c.phase === 'walk' && tour.playing;
    g.waving = c.phase !== 'walk' && !shown;
    g.pointing = !!shown;

    // walking past furniture: turn the head to look at it, now and then say so
    const e = eye.current;
    const now = clock.elapsedTime;
    if (c.phase !== 'walk') e.sight = null;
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
        e.remarkUntil = now + 2.8;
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

    // camera: a couple of metres from the guide with a clear view of it —
    // walking, behind it (on floor it has just crossed, or straight back);
    // standing, on the side the camera is already on. Candidates are scored
    // on distance, being behind, and not jumping about.
    // presenting a piece: stand back far enough to see all of it, a little to
    // one side so the guide does not hide it (worked out once per piece)
    const frameKey = shown ? `${c.next}:${c.piece}` : '';
    if (frameKey !== framed.current.key) {
      const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect);
      framed.current = { key: frameKey, spot: shown ? framePiece(plan, p, shown, hfov) : null };
    }
    const frame = framed.current.spot;
    if (shown && frame) {
      // higher for a tall piece, and when close behind the guide, to look over its head
      const close = Math.max(0, 1.8 - Math.hypot(frame.x - p.x, frame.y - p.y)) * 0.5;
      _camGoal.set(frame.x, CAM_HEIGHT + 0.1 + Math.min(0.7, Math.max(0, shown.height - 1) * 0.4 + close), frame.y);
      // look at the middle of the piece, nudged towards the guide to keep it in the picture
      _lookGoal.set(shown.point.x, Math.min(Math.max(shown.height * 0.45, 0.35), 1.1), shown.point.y);
      _lookGoal.lerp(_glance.set(p.x, 0.6, p.y), 0.2);
    } else {
      if (c.phase === 'walk') c.back = { x: -dir.x, y: -dir.y };
      else if (!c.snap) {
        const dx = cam.position.x - p.x, dz = cam.position.z - p.y;
        const l = Math.hypot(dx, dz);
        if (l > 0.1) c.back = { x: dx / l, y: dz / l };
      }
      const prevX = c.snap ? null : _camGoal.x, prevZ = _camGoal.z;
      let behind: { x: number; y: number } | null = null;
      let bestScore = -Infinity;
      const consider = (q: { x: number; y: number }) => {
        const ex = q.x - p.x, ey = q.y - p.y;
        const e = Math.hypot(ex, ey);
        if (e < 0.5) return;
        const backness = (ex * c.back.x + ey * c.back.y) / e;
        const jump = prevX === null ? 0 : Math.hypot(q.x - prevX, q.y - prevZ);
        const score = Math.min(e, FOLLOW) + 0.8 * backness - 0.25 * jump;
        if (score > bestScore) {
          bestScore = score;
          behind = q;
        }
      };
      if (c.phase === 'walk') {
        for (let d = Math.min(FOLLOW + 0.4, c.s); d >= 0.6; d -= 0.3) {
          const q = pointAt(plan, c.s - d).p;
          if (plan.viewFree(p, q)) consider(q);
        }
      }
      const spot = cameraSpot(plan, p, c.back);
      if (spot) consider(spot);
      const chosen = behind as { x: number; y: number } | null;
      // nowhere clear (a cramped corner): stay where the camera is
      if (chosen) _camGoal.set(chosen.x, 0, chosen.y);
      else if (c.snap) _camGoal.set(p.x + c.back.x * FOLLOW_MIN, 0, p.y + c.back.y * FOLLOW_MIN);
      else _camGoal.set(cam.position.x, 0, cam.position.z);
      // the closer the camera has to be, the higher it rises to look down over the guide
      const near = Math.hypot(_camGoal.x - p.x, _camGoal.z - p.y);
      _camGoal.y = CAM_HEIGHT + Math.min(0.6, Math.max(0, 1.8 - near) * 0.6);
      // walking: look a little ahead of the guide; talking: at the guide, so its words are in view
      const ahead = c.phase === 'walk' ? 0.8 : 0;
      _lookGoal.set(p.x + dir.x * ahead, c.phase === 'walk' ? 0.6 : 0.75, p.y + dir.y * ahead);
      // and the camera glances the same way
      const sight = shown ?? eye.current.sight;
      if (sight) _lookGoal.lerp(_glance.set(sight.point.x, Math.min(sight.height, 1.2) * 0.55, sight.point.y), shown ? 0.55 : 0.35);
    }
    if (c.snap) {
      cam.position.copy(_camGoal);
      look.current.copy(_lookGoal);
      c.snap = false;
    } else {
      const k = 1 - Math.exp(-dt * 3);
      cam.position.lerp(_camGoal, k);
      look.current.lerp(_lookGoal, k);
      // gliding across a corner put a wall between camera and guide: cut straight to the clear spot
      if (!plan.viewFree(p, { x: cam.position.x, y: cam.position.z })) {
        cam.position.copy(_camGoal);
        look.current.copy(_lookGoal);
      }
    }
    cam.lookAt(look.current);
    invalidate();
  });

  return (
    <>
      {/* near 0.15: the camera never comes that close to anything, and the depth precision this buys stops flush surfaces (frames on a wall, rugs) flickering */}
      <PerspectiveCamera ref={camRef} makeDefault fov={62} near={0.15} far={80} position={[0, CAM_HEIGHT, 0]} />
      {plan && (
        <group ref={guideRoot} userData={NO_EXPORT}>
          <group scale={GUIDE_SCALE}>
            <Guide handle={guide} />
          </group>
          {speech && (
            <Html position={[0, 1.4 * GUIDE_SCALE + 0.12, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
              <div className="tour-bubble">{speech}</div>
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
}

const BODY = '#f6a23c';
const HEAD = '#f8b357';
const CREAM = '#fde7c3';
const ROOF = '#d94f45';
const LEGS = '#3b4a6b';
const FLAG = '#2bb3a3';

function mat(color: string) {
  return <meshStandardMaterial color={color} roughness={0.55} />;
}

/** 豆豆: round orange body, big head, roof hat with a chimney, and a guide's flag */
function Guide({ handle }: { handle: React.MutableRefObject<GuideHandle> }) {
  const root = useRef<THREE.Group>(null);
  const bob = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const flag = useRef<THREE.Mesh>(null);
  const phase = useRef(0);
  const flagShape = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(0.2, -0.06);
    s.lineTo(0, -0.13);
    s.closePath();
    return s;
  }, []);

  // decoration only: never picked by clicks, never casts into the cached shadow map
  useLayoutEffect(() => {
    root.current?.traverse((o) => {
      o.raycast = () => {};
      o.userData = { ...o.userData, ...NO_EXPORT };
    });
  }, []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const time = clock.elapsedTime;
    const { walking, waving, lookYaw, lookDown, pointing } = handle.current;
    if (walking) phase.current += dt * 8;
    const swing = walking ? Math.sin(phase.current) : 0;
    const ease = (o: THREE.Object3D | null, axis: 'x' | 'y' | 'z', goal: number, rate = 10) => {
      if (o) o.rotation[axis] += (goal - o.rotation[axis]) * (1 - Math.exp(-dt * rate));
    };
    ease(legL.current, 'x', swing * 0.6);
    ease(legR.current, 'x', -swing * 0.6);
    // left hand holds the flag up; right arm swings, or waves while talking
    ease(armL.current, 'x', -0.9 + swing * 0.15);
    // pointing: arm out towards the piece (its head is turned the same way)
    ease(armR.current, 'x', pointing ? -1.35 : waving ? 0 : swing * 0.5);
    ease(armR.current, 'y', pointing ? lookYaw * 0.6 : 0, 8);
    ease(armR.current, 'z', pointing ? -0.25 + Math.sin(time * 3) * 0.05 : waving ? -2.5 + Math.sin(time * 7) * 0.35 : -0.1, 8);
    if (bob.current) bob.current.position.y = walking ? Math.abs(Math.sin(phase.current)) * 0.045 : Math.sin(time * 2) * 0.008;
    if (head.current) {
      head.current.rotation.z = walking ? Math.sin(phase.current) * 0.05 : Math.sin(time * 1.3) * 0.06;
      ease(head.current, 'y', lookYaw, 5);
      ease(head.current, 'x', lookDown, 5);
    }
    if (flag.current) flag.current.rotation.y = Math.sin(time * 4) * 0.35;
  });

  return (
    <group ref={root}>
      {/* soft contact shadow (the real shadow map is cached and would not follow) */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.012, 0]} renderOrder={2}>
        <circleGeometry args={[0.28, 24]} />
        <meshBasicMaterial color="#000" transparent opacity={0.22} depthWrite={false} />
      </mesh>
      <group ref={bob}>
        {[legL, legR].map((ref, i) => (
          <group key={i} ref={ref} position={[i ? -0.085 : 0.085, 0.34, 0]}>
            <mesh position={[0, -0.14, 0]}>
              <capsuleGeometry args={[0.052, 0.16, 4, 10]} />
              {mat(LEGS)}
            </mesh>
            <mesh position={[0, -0.3, 0.035]} scale={[0.075, 0.045, 0.11]}>
              <sphereGeometry args={[1, 14, 10]} />
              {mat('#2a2f3d')}
            </mesh>
          </group>
        ))}
        <mesh position={[0, 0.53, 0]}>
          <capsuleGeometry args={[0.2, 0.2, 6, 16]} />
          {mat(BODY)}
        </mesh>
        <mesh position={[0, 0.5, 0.15]} scale={[0.13, 0.15, 0.06]}>
          <sphereGeometry args={[1, 16, 12]} />
          {mat(CREAM)}
        </mesh>
        {/* left arm (+X) holds the flag */}
        <group ref={armL} position={[0.22, 0.68, 0]} rotation={[-0.9, 0, 0.15]}>
          <mesh position={[0, -0.12, 0]}>
            <capsuleGeometry args={[0.045, 0.17, 4, 10]} />
            {mat(BODY)}
          </mesh>
          <mesh position={[0, -0.25, 0]}>
            <sphereGeometry args={[0.055, 14, 10]} />
            {mat(CREAM)}
          </mesh>
          <group position={[0, -0.25, 0]} rotation={[0.9, 0, -0.15]}>
            <mesh position={[0, 0.2, 0]}>
              <cylinderGeometry args={[0.008, 0.008, 0.55, 6]} />
              {mat('#7a5a3a')}
            </mesh>
            <mesh ref={flag} position={[0, 0.47, 0]}>
              <shapeGeometry args={[flagShape]} />
              <meshStandardMaterial color={FLAG} side={THREE.DoubleSide} roughness={0.6} />
            </mesh>
          </group>
        </group>
        {/* right arm (−X) waves */}
        <group ref={armR} position={[-0.22, 0.68, 0]} rotation={[0, 0, -0.1]}>
          <mesh position={[0, -0.12, 0]}>
            <capsuleGeometry args={[0.045, 0.17, 4, 10]} />
            {mat(BODY)}
          </mesh>
          <mesh position={[0, -0.25, 0]}>
            <sphereGeometry args={[0.055, 14, 10]} />
            {mat(CREAM)}
          </mesh>
        </group>
        <group ref={head} position={[0, 0.98, 0]}>
          <mesh>
            <sphereGeometry args={[0.25, 28, 20]} />
            {mat(HEAD)}
          </mesh>
          {[1, -1].map((sx) => (
            <group key={sx} position={[sx * 0.088, 0.03, 0.218]}>
              <mesh scale={[1, 1.2, 0.6]}>
                <sphereGeometry args={[0.04, 14, 10]} />
                <meshStandardMaterial color="#1d1d24" roughness={0.3} />
              </mesh>
              <mesh position={[0.013, 0.018, 0.022]}>
                <sphereGeometry args={[0.013, 8, 6]} />
                <meshBasicMaterial color="#fff" />
              </mesh>
              <mesh position={[sx * 0.065, -0.075, -0.03]} scale={[0.045, 0.028, 0.02]}>
                <sphereGeometry args={[1, 12, 8]} />
                <meshStandardMaterial color="#ff8fa3" roughness={0.8} />
              </mesh>
            </group>
          ))}
          {/* smile */}
          <mesh position={[0, -0.05, 0.232]} rotation={[0.25, 0, Math.PI]}>
            <torusGeometry args={[0.045, 0.011, 6, 16, Math.PI]} />
            <meshStandardMaterial color="#7a2e2e" roughness={0.6} />
          </mesh>
          {/* roof hat with a chimney */}
          <mesh position={[0, 0.27, 0]} rotation-y={Math.PI / 4}>
            <coneGeometry args={[0.27, 0.2, 4]} />
            {mat(ROOF)}
          </mesh>
          <mesh position={[0.09, 0.33, -0.02]}>
            <boxGeometry args={[0.055, 0.1, 0.055]} />
            {mat('#8a5a44')}
          </mesh>
        </group>
      </group>
    </group>
  );
}

/** Tour controls over the 3D view: where the guide is, pause, next stop, start again, edit the route. */
export function TourOverlay() {
  const t = useT();
  const { playing, stop, total, room, empty, editing, muted, setPlaying, restart, skip, setEditing, setMuted } = useTour();
  const [voiceOpen, setVoiceOpen] = useState(false);
  if (empty) return <div className="walk-hint">{t('tour.empty')}</div>;
  const done = stop >= total;
  return (
    <>
      <div className="tour-bar" onPointerDown={(e) => e.stopPropagation()}>
        <span className="tour-where">{done ? t('tour.finished') : `${t('tour.stop', { n: stop + 1, total })}${room ? ` · ${room}` : ''}`}</span>
        {done ? (
          <button className="tour-again" onClick={restart}>
            ↺ {t('tour.again')}
          </button>
        ) : (
          <>
            <button onClick={() => setPlaying(!playing)} title={playing ? t('tour.pause') : t('tour.play')} aria-label={playing ? t('tour.pause') : t('tour.play')}>
              {playing ? '❚❚' : '▶'}
            </button>
            <button onClick={skip} title={t('tour.next')} aria-label={t('tour.next')}>
              ⏭
            </button>
            <button onClick={restart} title={t('tour.restart')} aria-label={t('tour.restart')}>
              ↺
            </button>
          </>
        )}
        {voiceSupported && (
          <button onClick={() => setMuted(!muted)} title={muted ? t('tour.unmute') : t('tour.mute')} aria-label={muted ? t('tour.unmute') : t('tour.mute')}>
            {muted ? '🔇' : '🔊'}
          </button>
        )}
        {voiceSupported && (
          <button className={voiceOpen ? 'active' : ''} onClick={() => setVoiceOpen(!voiceOpen)} title={t('tour.voice')}>
            {t('tour.voice')}
          </button>
        )}
        <button className={editing ? 'active' : ''} onClick={() => setEditing(!editing)} title={t('tour.route')}>
          {t('tour.route')}
        </button>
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
  const [voices, setVoices] = useState(() => listVoices(lang));
  const [choice, setChoice] = useState(() => voiceChoice() ?? '');
  useEffect(() => {
    setVoices(listVoices(lang));
    return onVoicesChanged(() => setVoices(listVoices(lang)));
  }, [lang]);
  const pick = (name: string) => {
    setChoice(name);
    setVoiceChoice(name || null);
    speak(t('tour.voiceSample'), lang);
  };
  return (
    <div className="tour-voice" onPointerDown={(e) => e.stopPropagation()}>
      <div className="tour-route-head">
        <strong>{t('tour.voiceTitle')}</strong>
        <button className="icon-btn" onClick={onClose} aria-label={t('tour.close')} title={t('tour.close')}>
          ✕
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
          <button onClick={() => speak(t('tour.voiceSample'), lang)}>▶ {t('tour.voiceTry')}</button>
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
  return (
    <div className="tour-route" onPointerDown={(e) => e.stopPropagation()}>
      <div className="tour-route-head">
        <strong>{t('tour.routeTitle')}</strong>
        <span className="muted small">{isCustom ? t('tour.routeCustom') : t('tour.routeAuto')}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('tour.close')} title={t('tour.close')}>
          ✕
        </button>
      </div>
      <ol>
        {list.map((p, i) => (
          <li key={i}>
            <span>{nameAt(p, i)}</span>
            <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} title={t('tour.up')} aria-label={t('tour.up')}>
              ↑
            </button>
            <button className="icon-btn" disabled={i === list.length - 1} onClick={() => move(i, 1)} title={t('tour.down')} aria-label={t('tour.down')}>
              ↓
            </button>
            <button className="icon-btn" disabled={list.length <= 1} onClick={() => remove(i)} title={t('tour.remove')} aria-label={t('tour.remove')}>
              ✕
            </button>
          </li>
        ))}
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
          ↺ {t('tour.reset')}
        </button>
      )}
    </div>
  );
}
