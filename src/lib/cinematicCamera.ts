import { Box3, MathUtils, Matrix4, PerspectiveCamera, Quaternion, Ray, Vector3 } from 'three';
import { OPENING_CASING, wallSegments } from '../components/wallSegments';
import type { Scene, Vec2 } from '../types/scene';
import { wallAngle, wallDir } from './geometry';
import { isIndoors, roomIndexAt, sceneRooms } from './rooms';
import type { TourPiece, TourStop } from './tourRoute';
import { wallStandoff } from './wallDecor';

type Layout = Pick<Scene, 'walls' | 'openings' | 'furniture' | 'settings' | 'rooms'>;
const LENS_MARGIN = 0.18;
// Bound both axes: a 62° vertical lens would otherwise exceed 110° on an ultrawide display.
const MAX_HORIZONTAL_TAN = Math.tan(MathUtils.degToRad(96 / 2));
function maxVerticalFov(aspect: number) {
  return Math.min(62, MathUtils.radToDeg(2 * Math.atan(MAX_HORIZONTAL_TAN / aspect)));
}
const GUIDE_MIDDLE = 0.50;
const GUIDE_TOP = 1.04; // includes the hat, chimney and walking bounce

interface Solid {
  id: string;
  x: number;
  z: number;
  cos: number;
  sin: number;
  box: Box3;
  bounds: Box3;
}

function solid(id: string, x: number, z: number, angle: number, width: number, depth: number, bottom: number, top: number): Solid {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const w = width / 2, d = depth / 2;
  const dx = Math.abs(cos) * w + Math.abs(sin) * d, dz = Math.abs(sin) * w + Math.abs(cos) * d;
  return { id, x, z, cos, sin,
    box: new Box3(new Vector3(-w, bottom, -d), new Vector3(w, top, d)),
    bounds: new Box3(new Vector3(x - dx, bottom, z - dz), new Vector3(x + dx, top, z + dz)),
  };
}

function toLocal(out: Vector3, p: Vector3, s: Solid) {
  const x = p.x - s.x, z = p.z - s.z;
  return out.set(s.cos * x + s.sin * z, p.y, s.cos * z - s.sin * x);
}

/** The same wall segments and rotated footprints as the planner, retaining their vertical extent. */
export function cameraSpace({ walls, openings, furniture, settings, rooms }: Layout) {
  const solids: Solid[] = [];
  for (const w of walls) {
    // The tour uses clear open doorways. Glass, closed doors, jambs and lintels still bound the lens.
    const doors = openings.filter(o => o.wallId === w.id && o.type === 'door' && !o.closed)
      .map(o => ({ ...o, width: Math.max(0, o.width - OPENING_CASING * 2), height: o.height - OPENING_CASING }));
    const dir = wallDir(w);
    for (const s of wallSegments(w, doors, w.height ?? settings.wallHeight)) {
      const along = (s.from + s.to) / 2;
      solids.push(solid(w.id, w.a.x + dir.x * along, w.a.y + dir.y * along, wallAngle(w),
        s.to - s.from, w.thickness, s.bottom, s.top));
    }
  }
  const subjects = new Map<string, { center: Vector3; corners: Vector3[] }>();
  for (const f of furniture) {
    const top = f.elevation + f.dims.height;
    if (top < 0.035) continue; // floor coverings
    const shift = wallStandoff(f, walls);
    const item = solid(f.id, f.position.x + (shift?.x ?? 0), f.position.y + (shift?.y ?? 0),
      f.rotation, f.dims.width, f.dims.depth, f.elevation, top);
    solids.push(item);
    const corners: Vector3[] = [];
    for (const x of [item.box.min.x, item.box.max.x]) {
      for (const z of [item.box.min.z, item.box.max.z]) {
        for (const y of [f.elevation, top]) {
          corners.push(new Vector3(item.x + x * item.cos - z * item.sin, y, item.z + x * item.sin + z * item.cos));
        }
      }
    }
    subjects.set(f.id, { center: item.bounds.getCenter(new Vector3()), corners });
  }
  const map = sceneRooms({ walls, rooms });
  const ray = new Ray(), end = new Vector3(), hit = new Vector3();
  const padded = new Box3(), segment = new Box3();
  function clear(a: Vector3, b: Vector3, margin = 0, ignore?: string) {
    const worldMargin = Math.SQRT2 * margin;
    segment.min.copy(a).min(b).addScalar(-worldMargin);
    segment.max.copy(a).max(b).addScalar(worldMargin);
    for (const s of solids) {
      // Only expand the oriented box for the narrow phase. Its world bounds can grow
      // by up to sqrt(2) * margin on a rotated plan axis.
      if (s.id === ignore || !segment.intersectsBox(s.bounds)) continue;
      toLocal(ray.origin, a, s);
      padded.copy(s.box).expandByScalar(margin);
      if (padded.containsPoint(ray.origin)) return false;
      toLocal(end, b, s);
      ray.direction.subVectors(end, ray.origin).normalize();
      if (ray.intersectBox(padded, hit) && hit.distanceToSquared(ray.origin) <= end.distanceToSquared(ray.origin)) return false;
    }
    return true;
  }
  const planPoint = (p: Vector3) => ({ x: p.x, y: p.z });
  function lensFree(p: Vector3, margin = LENS_MARGIN) {
    return p.y >= margin && p.y <= settings.wallHeight - margin && isIndoors(walls, planPoint(p)) && clear(p, p, margin);
  }
  return { clear, lensFree, subjects, ceiling: settings.wallHeight, roomAt: (p: Vector3) => map ? roomIndexAt(map, planPoint(p)) : -1 };
}

type Space = ReturnType<typeof cameraSpace>;

const sample = new Vector3();
/** Test both edges of the silhouette so a chair leg or a jamb cannot cover half of Bean. */
function guideVisibility(space: Space, lens: Vector3, p: Vec2, countPartial = false) {
  let visible = 0;
  const dx = lens.x - p.x, dz = lens.z - p.y;
  const length = Math.hypot(dx, dz) || 1;
  for (const height of [0.045, 0.41, 0.72, 0.94]) {
    const width = height < 0.1 ? 0.085 : 0.16;
    for (const side of [0, -width, width]) {
      sample.set(p.x + dz / length * side, height, p.y - dx / length * side);
      if (space.clear(lens, sample)) visible++;
      else if (!countPartial) return 0;
    }
  }
  return visible;
}

function canSeeGuide(space: Space, lens: Vector3, p: Vec2) {
  return guideVisibility(space, lens, p) === 12;
}

const forward = new Vector3(), right = new Vector3(), up = new Vector3(), relative = new Vector3();
function setFrame(lens: Vector3, aim: Vector3) {
  forward.subVectors(aim, lens).normalize();
  right.set(-forward.z, 0, forward.x).normalize();
  if (right.lengthSq() === 0) right.set(1, 0, 0);
  up.crossVectors(right, forward);
}

/** Required tangent of half the vertical FOV, including the horizontal frame on narrow displays. */
function frameExtent(lens: Vector3, point: Vector3, aspect: number, radius = 0) {
  relative.subVectors(point, lens);
  const depth = relative.dot(forward) - radius;
  if (depth <= 0.06) return Infinity;
  return Math.max((Math.abs(relative.dot(right)) + radius) / aspect, Math.abs(relative.dot(up)) + radius) / depth;
}

function guideFov(lens: Vector3, aim: Vector3, p: Vec2, aspect: number) {
  setFrame(lens, aim);
  const feet = frameExtent(lens, sample.set(p.x, 0.07, p.y), aspect, 0.09);
  const head = frameExtent(lens, sample.set(p.x, GUIDE_TOP - 0.14, p.y), aspect, 0.14);
  const arms = frameExtent(lens, sample.set(p.x, 0.50, p.y), aspect, 0.24);
  // Leave room for the tour controls at the foot of the screen.
  return MathUtils.radToDeg(2 * Math.atan(Math.max(feet, head, arms) / 0.83));
}

interface ShotContext {
  p: Vec2;
  back: Vec2;
  room?: TourStop;
  piece: TourPiece | null;
  aspect: number;
  ahead?: Vec2;
  nextTurn?: Vec2;
  trail?: Vec2;
}

interface Shot {
  lens: Vector3;
  aim: Vector3;
  fov: number;
  complete: boolean;
}

const candidate = new Vector3(), aim = new Vector3(), middle = new Vector3();
function chooseShot(space: Space, ctx: ShotContext, current: Vector3 | null, margin: number, allowPartial = false): Shot | null {
  const { p, back, room, piece, aspect, ahead, nextTurn, trail } = ctx;
  const maxFov = maxVerticalFov(aspect);
  const baseFov = Math.min(maxFov, room && !piece ? 56 : 49);
  const distance = room ? MathUtils.clamp(Math.sqrt(room.area) * 0.8, 2.5, 4.5) : 2.25;
  const preferred = piece ? Math.atan2(p.y - piece.point.y, p.x - piece.point.x) + 0.35 : Math.atan2(back.y, back.x);
  const subjects = piece ? [piece] : room?.pieces ?? [];
  const featured = piece && space.subjects.get(piece.id);
  const center = new Vector3(p.x, GUIDE_MIDDLE, p.y);
  let best: Shot | null = null, bestScore = -Infinity;
  const centeredAim = new Vector3();
  function trackable(lens: Vector3, guide: Vec2) {
    centeredAim.set(guide.x, GUIDE_MIDDLE, guide.y);
    return guideFov(lens, centeredAim, guide, aspect) < maxFov - 3 && canSeeGuide(space, lens, guide);
  }
  function consider(lens: Vector3) {
    if (!space.lensFree(lens, margin)) return;
    const visible = guideVisibility(space, lens, p, allowPartial);
    if (!allowPartial && visible < 12) return;
    const dx = lens.x - p.x, dz = lens.z - p.y;
    const dist = Math.hypot(dx, dz);
    aim.copy(center);
    if (featured) {
      aim.lerp(featured.center, 0.64);
    } else {
      // Aim slightly into the room, retaining floor and wall context above the guide.
      aim.y += room ? 0.39 : 0.23;
    }
    let required = guideFov(lens, aim, p, aspect);
    while (required > maxFov && aim.distanceToSquared(center) > 0.0001) {
      aim.lerp(center, 0.5);
      required = guideFov(lens, aim, p, aspect);
    }
    if (required > maxFov && !allowPartial) return;
    let fov = MathUtils.clamp(required, baseFov, maxFov);
    let contextScore = (visible - 12) * 50 - Math.max(0, required - maxFov);
    for (const item of subjects) {
      const bounds = space.subjects.get(item.id);
      if (!bounds || !space.clear(lens, bounds.center, 0, item.id)) continue;
      const extent = frameExtent(lens, bounds.center, aspect);
      if (extent > Math.tan(MathUtils.degToRad(maxFov / 2))) continue;
      // Reward including the piece's width and height in the frame.
      let full = 0;
      for (const corner of bounds.corners) full = Math.max(full, frameExtent(lens, corner, aspect));
      const wanted = MathUtils.radToDeg(2 * Math.atan(full / 0.9));
      if (piece) {
        fov = Math.max(fov, Math.min(maxFov, wanted));
        // A visible centre alone can still leave half a bed behind a jamb.
        for (const corner of bounds.corners) {
          sample.lerpVectors(bounds.center, corner, 0.83);
          if (space.clear(lens, sample, 0, item.id)) contextScore += 0.44;
        }
        if (wanted <= maxFov) contextScore += 2.4;
      }
      contextScore += (piece ? 3 : 0.8) * (0.25 + 0.75 * Math.min(1, Math.tan(MathUtils.degToRad(fov / 2)) / full));
    }
    // Check side foreground in the first metre of the shot, where a cabinet or screen can dominate the room.
    const foreground = Math.min(1.0, dist * 0.65);
    const halfWidth = foreground * Math.tan(MathUtils.degToRad(fov / 2)) * aspect;
    for (const side of [-0.72, 0.72]) {
      sample.copy(lens).addScaledVector(forward, foreground).addScaledVector(right, halfWidth * side);
      if (!space.clear(lens, sample)) contextScore -= 2.3;
    }
    const turn = Math.atan2(dz, dx) - preferred;
    const distanceWeight = room && !piece ? 2 : 1.1;
    let score = contextScore - distanceWeight * Math.abs(dist - distance) + (ahead ? 1.8 : 0.6) * Math.cos(turn)
      - Math.abs(lens.y - 1.56) * 1.6 - (fov - baseFov) * 0.03;
    if (space.lensFree(lens, margin + 0.22)) score += 0.65;
    // Start repositioning before Bean rounds a counter or walks through a doorway.
    if (ahead && !trackable(lens, ahead)) score -= 9;
    if (nextTurn && !trackable(lens, nextTurn)) score -= 5;
    if (room && room.roomIndex >= 0 && space.roomAt(lens) !== room.roomIndex) score -= piece ? 12 : 6;
    if (current) {
      score -= 0.32 * current.distanceTo(lens);
      if (!space.clear(current, lens, margin)) score -= piece ? 9 : 24;
      else if (![0.25, 0.5, 0.75].every(t => trackable(middle.lerpVectors(current, lens, t), p))) score -= 8;
    }
    if (score > bestScore) {
      bestScore = score;
      best ??= { lens: new Vector3(), aim: new Vector3(), fov, complete: false };
      best.complete = visible === 12 && required <= maxFov;
      best.lens.copy(lens);
      best.aim.copy(aim);
      best.fov = fov;
    }
  }
  if (current) consider(current);
  if (trail) {
    for (const height of [1.55, 1.25, 1.85]) consider(candidate.set(trail.x, Math.min(space.ceiling - margin, height), trail.y));
  }
  for (const d of [distance, distance * 0.82, distance * 0.64, distance * 0.45, 0.80]) {
    for (let i = 0; i < 24; i++) {
      const angle = preferred + i * Math.PI / 12;
      for (const h of [1.55, 1.82, 1.15]) {
        consider(candidate.set(p.x + d * Math.cos(angle), Math.min(space.ceiling - margin, h), p.y + d * Math.sin(angle)));
      }
    }
  }
  // A high angle close to the route can see around a tight bend before a trailing lens loses the guide.
  if (!best || ahead) {
    for (const d of [1.15, 0.55, 0.18]) {
      for (let i = 0; i < 12; i++) {
        const angle = preferred + i * Math.PI / 6;
        consider(candidate.set(p.x + d * Math.cos(angle), space.ceiling - margin, p.y + d * Math.sin(angle)));
      }
    }
  }
  // A custom route may cross a low object that covers the shoes from every angle.
  return best ?? (allowPartial ? null : chooseShot(space, ctx, current, margin, true));
}

const guideCenter = new Vector3();
function fitsGuide(lens: Vector3, p: Vec2, aspect: number) {
  return guideFov(lens, guideCenter.set(p.x, GUIDE_MIDDLE, p.y), p, aspect) <= maxVerticalFov(aspect);
}

/** Slide along an obstacle or rise over it if the direct camera move loses the subject. */
function steer(space: Space, from: Vector3, goal: Vector3, ctx: ShotContext, margin: number, dt: number, out: Vector3) {
  const step = Math.min(3.2 * dt, from.distanceTo(goal));
  const bearing = Math.atan2(goal.z - from.z, goal.x - from.x);
  let best = Infinity;
  for (let i = 0; i < 12; i++) {
    const angle = bearing + i * Math.PI / 6;
    for (const lift of [0, 0.65, -0.65]) {
      candidate.set(from.x + Math.cos(angle) * step, from.y + lift * step, from.z + Math.sin(angle) * step);
      if (!space.lensFree(candidate, margin) || !space.clear(from, candidate, margin) ||
          !fitsGuide(candidate, ctx.p, ctx.aspect) || !canSeeGuide(space, candidate, ctx.p)) continue;
      let cost = candidate.distanceTo(goal);
      if (ctx.ahead && !canSeeGuide(space, candidate, ctx.ahead)) cost += step * 2;
      if (cost < best) {
        best = cost;
        out.copy(candidate);
      }
    }
  }
  return Number.isFinite(best);
}

/** Holds a shot until the guide moves, the composition changes, or the sightlines close. */
export class CinematicCamera {
  private shot: Shot | null = null;
  private key = '';
  private anchor: Vec2 = { x: 0, y: 0 };
  private aspect = 0;
  private next = new Vector3();
  private velocity = new Vector3();
  private orientation = new Quaternion();
  private targetRotation = new Quaternion();
  private frame = new Matrix4();
  private step = new Vector3();

  constructor(private space: Space) {}

  update(cam: PerspectiveCamera, look: Vector3, ctx: ShotContext, key: string, snap: boolean, dt: number) {
    const { p, aspect } = ctx;
    const maxFov = maxVerticalFov(aspect);
    // Enclose the entire near plane, including wide windows and wider transitional FOVs.
    const halfHeight = cam.near * Math.tan(MathUtils.degToRad(Math.max(maxFov, cam.fov) / 2));
    const margin = Math.max(LENS_MARGIN, Math.hypot(cam.near, halfHeight, aspect * halfHeight));
    const visible = (lens: Vector3) => this.space.lensFree(lens, margin) && canSeeGuide(this.space, lens, p) && fitsGuide(lens, p, aspect);
    const changed = snap || this.key !== key || this.aspect !== aspect || Math.hypot(this.anchor.x - p.x, this.anchor.y - p.y) > 0.13;
    if (changed || !this.shot || (this.shot.complete && !visible(this.shot.lens))) {
      this.shot = chooseShot(this.space, ctx, snap ? null : cam.position, margin);
      this.anchor = { ...p };
      this.aspect = aspect;
      this.key = key;
    }
    const shot = this.shot;
    if (!shot) return;
    // Dampen the velocity, and collision-test the actual swept segment.
    this.step.subVectors(shot.lens, cam.position).multiplyScalar(3.1).clampLength(0, 2.65);
    this.velocity.lerp(this.step, 1 - Math.exp(-dt * 11));
    this.next.copy(cam.position).addScaledVector(this.velocity, dt);
    const swept = this.space.clear(cam.position, this.next, margin);
    // A doorway can frame Bean but completely hide the piece behind a jamb.
    // Cut to the verified composition only when the two shots are disconnected.
    const reframe = changed && ctx.piece && shot.complete && ctx.room && ctx.room.roomIndex >= 0
      && this.space.roomAt(cam.position) !== ctx.room.roomIndex && this.space.roomAt(shot.lens) === ctx.room.roomIndex
      && !this.space.clear(cam.position, shot.lens, margin);
    if (snap || reframe || (!shot.complete && !this.space.lensFree(cam.position, margin))) {
      this.velocity.set(0, 0, 0);
      cam.position.copy(shot.lens);
      look.copy(shot.aim);
    } else {
      let cut = false;
      if (swept && (visible(this.next) || (!shot.complete && this.space.lensFree(this.next, margin)))) {
        cam.position.copy(this.next);
      } else if (steer(this.space, cam.position, shot.lens, ctx, margin, dt, this.next)) {
        cam.position.copy(this.next);
        this.shot = null;
      } else if (visible(cam.position)) {
        // Keep the last clear frame and replan from it instead of gliding through the obstacle.
        this.shot = null;
      } else {
        // Recover at the first clear point along a safe segment. A disconnected shot requires a cut.
        this.next.copy(shot.lens);
        if (this.space.clear(cam.position, shot.lens, margin)) {
          for (let t = 0.05; t < 1; t += 0.05) {
            if (visible(this.step.lerpVectors(cam.position, shot.lens, t))) {
              this.next.copy(this.step);
              break;
            }
          }
        }
        cut = this.next.distanceToSquared(cam.position) > 0.25;
        this.velocity.set(0, 0, 0);
        cam.position.copy(this.next);
      }
      this.step.copy(shot.aim);
      this.step.x += p.x - this.anchor.x;
      this.step.z += p.y - this.anchor.y;
      this.targetRotation.setFromRotationMatrix(this.frame.lookAt(cam.position, this.step, cam.up));
      const distance = this.step.distanceTo(cam.position);
      if (cut) this.orientation.copy(this.targetRotation);
      this.orientation.slerp(this.targetRotation, 1 - Math.exp(-dt * 8));
      // Reconstruct an upright aim point. Manual drag is applied later, outside the servo.
      look.set(0, 0, -distance).applyQuaternion(this.orientation).add(cam.position);
    }
    let required = guideFov(cam.position, look, p, aspect);
    if (required > maxFov) {
      look.set(p.x, GUIDE_MIDDLE, p.y);
      required = guideFov(cam.position, look, p, aspect);
      if (required > maxFov && shot.complete) {
        this.velocity.set(0, 0, 0);
        cam.position.copy(shot.lens);
        look.copy(shot.aim);
        required = guideFov(cam.position, look, p, aspect);
      }
    }
    this.orientation.setFromRotationMatrix(this.frame.lookAt(cam.position, look, cam.up));
    const fov = Math.min(maxFov, Math.max(required, snap ? shot.fov : MathUtils.lerp(cam.fov, shot.fov, 1 - Math.exp(-dt * 4))));
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
