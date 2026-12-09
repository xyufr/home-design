import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIkeaAsset } from '../lib/useIkeaAsset';
import * as THREE from 'three';
import { NO_EXPORT, setLiveView } from '../lib/exportGlb';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges, Html, OrbitControls, OrthographicCamera, PerspectiveCamera, PointerLockControls } from '@react-three/drei';
import type { PointerLockControls as PointerLockControlsImpl } from 'three-stdlib';
import { fitInsideWalls, isInsideView, normaliseAngle, snapFurniture, useScene, type ViewMode } from '../store/sceneStore';
import { TourMode, TourOverlay } from './TourGuide';
import { wallStandoff } from '../lib/wallDecor';
import { FLASH_MS, flashLevel, useFlash } from '../store/flashStore';
import { usePrefs } from '../store/prefsStore';
import { useRuntime } from '../store/runtimeStore';
import type { BackgroundImage, FurnitureItem, Opening, Vec2, Wall } from '../types/scene';
import { sceneBounds, wallAngle } from '../lib/geometry';
import { getCachedModel, loadModel, measure, releaseModel, retainModel } from '../lib/models';
import { wallSegments } from './wallSegments';
import { Opening3D } from './Opening3D';
import { floorMask, wallOutward, type FloorMask } from '../lib/floorMask';
import { DEFAULT_FLOOR, floorDef, floorTexture } from '../lib/floorMaterials';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';
import { Appliance3D } from './Appliance3D';
import { applianceDef, cabinetDoors, isOtherGroup, shelfCount } from '../lib/appliances';
import { MATTRESS_TILE, mattressTexture } from '../lib/mattressTexture';
import { findBedDecks, hasLowerDeck, MATTRESS_THICKNESS, showsMattress, type BedDeck } from '../lib/bedMattress';
import { basicMaterial, stdMaterial } from '../lib/sharedMaterials';
import { mergeBoxes, unitBox, unitCylinder, unitPlane } from '../lib/sharedGeometries';
import { registerPerfTarget, shadowTelemetry } from '../lib/perfMonitor';
import { initKtx2Support } from '../lib/ktx2';
import { isFurnitureLocked, sceneRooms, type RoomMap } from '../lib/rooms';
import { getDraggedFurniture, getDraggedOpeningStyle } from './dragData';
import { nearestWallHit, openingFromStyle, wallOpenings } from '../lib/openingStyles';
import { furnitureBlockers, resolveWalkPosition, walkBlockers } from '../lib/walkCollision';
import { doorLabel, walkEntryOf, walkStart, WALK_ENTRY_AUTO, WALK_RADIUS } from '../lib/walkStart';
import { DuplicateIcon, RotateCcwIcon, RotateCwIcon, TrashIcon } from './ActionIcons';
import { EditableDims, EditableElevation } from './EditableDims';
import { useT } from '../i18n';
import { useTheme, type Theme } from '../lib/theme';
import { FloorPlanContextMenu, type ContextMenuPos } from './FloorPlanContextMenu';

const GROUND_COLOR = '#e3e0d8';
const EYE_HEIGHT = 1.6;
const EMPTY_OPENINGS: Opening[] = [];
const EMPTY_DECKS: BedDeck[] = [];
const noRaycast = () => null;
const bedDeckCache = new Map<string, BedDeck[]>();

// reusable scratch objects to avoid per-frame / per-event allocations
const _dragNdc = new THREE.Vector2();
const _dragRay = new THREE.Raycaster();
const _dragFloorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _dragHit = new THREE.Vector3();
const _wallToCam = new THREE.Vector3();
const _walkFwd = new THREE.Vector3();
const _walkRight = new THREE.Vector3();
const _walkMove = new THREE.Vector3();
const _pointerHit = new THREE.Vector3();
const _camDir = new THREE.Vector3();

const FLOOR_USER_DATA = { ...NO_EXPORT, perfKind: 'floor' };
const DECOR_NO_EXPORT = { ...NO_EXPORT, perfKind: 'helpers' };

/** The 3D view's surround; repaints when the theme changes (the canvas only renders on demand). */
const VIEW_BG: Record<Theme, string> = { light: '#eef1f4', dark: '#1a1e24', gold: '#f3e6c0' };
function ThemeBackground({ theme }: { theme: Theme }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [theme, invalidate]);
  return <color key={theme} attach="background" args={[VIEW_BG[theme]]} />;
}

export const Viewer3D = memo(function Viewer3D() {
  const viewMode = useScene((s) => s.viewMode);
  const select = useScene((s) => s.select);
  const [locked, setLocked] = useState(false);
  const t = useT();
  const three = useRef<ThreeHandles | null>(null);
  const [ghost, setGhost] = useState<Opening | null>(null);
  const [furnitureGhost, setFurnitureGhost] = useState<Omit<FurnitureItem, 'id'> | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuPos | null>(null);
  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);
  const rightDown = useRef<ContextMenuPos | null>(null);
  const studioOpen = useRuntime((s) => s.studioOpen);
  const theme = useTheme();

  const rayAt = (e: React.DragEvent) => {
    const h = three.current;
    if (!h) return null;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    _dragNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    _dragRay.setFromCamera(_dragNdc, h.camera);
    return _dragRay;
  };

  /** catalogue item under the cursor → where it would land on the floor (snapped) */
  const furnitureDrop = (e: React.DragEvent): Omit<FurnitureItem, 'id'> | null => {
    const make = getDraggedFurniture(e);
    const ray = make && rayAt(e);
    const p = ray?.ray.intersectPlane(_dragFloorPlane, _dragHit);
    if (!make || !p) return null;
    const scene = useScene.getState().scene;
    const f = snapFurniture(make({ x: p.x, y: p.z }), scene, { orient: true });
    return fitInsideWalls(f, scene) ?? f;
  };

  /** palette door / window under the cursor → an opening on the wall it points at */
  const dropTarget = (e: React.DragEvent): Opening | null => {
    const style = getDraggedOpeningStyle(e);
    const h = three.current;
    if (!style || !h) return null;
    const ray = rayAt(e);
    if (!ray) return null;
    const { walls } = useScene.getState().scene;
    // first wall hit (openings belong to their wall's group)…
    for (const hit of ray.intersectObjects(h.scene.children, true)) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && !obj.userData.wallId) obj = obj.parent;
      const wall = obj && walls.find((w) => w.id === obj!.userData.wallId);
      if (wall) {
        const r = nearestWallHit({ x: hit.point.x, y: hit.point.z }, [wall], Infinity)!;
        const o = openingFromStyle(style, wall, r.along, wallOpenings(useScene.getState().scene, wall.id));
        return o ? { ...o, id: 'ghost' } : null;
      }
    }
    // …else the wall nearest to where the ray meets the floor
    const p = ray.ray.intersectPlane(_dragFloorPlane, _dragHit);
    const near = p && nearestWallHit({ x: p.x, y: p.z }, walls, 0.6);
    const o = near && openingFromStyle(style, near.wall, near.along, wallOpenings(useScene.getState().scene, near.wall.id));
    return o ? { ...o, id: 'ghost' } : null;
  };

  return (
    <div
      className={`viewer3d${ghost || furnitureGhost ? ' drop-target' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button === 2 && !locked) {
          rightDown.current = { x: e.clientX, y: e.clientY };
        } else {
          rightDown.current = null;
        }
      }}
      onPointerUp={(e) => {
        if (e.button === 2 && rightDown.current && !locked) {
          const dx = e.clientX - rightDown.current.x;
          const dy = e.clientY - rightDown.current.y;
          rightDown.current = null;
          if (Math.hypot(dx, dy) < 5 && useScene.getState().scene.background) {
            setCtxMenu({ x: e.clientX, y: e.clientY });
          }
        }
      }}
      onPointerCancel={() => {
        rightDown.current = null;
      }}
      onDragOver={(e) => {
        if (getDraggedFurniture(e)) {
          e.preventDefault();
          const f = furnitureDrop(e);
          e.dataTransfer.dropEffect = f ? 'copy' : 'none';
          setFurnitureGhost((prev) =>
            prev && f && prev.catalogId === f.catalogId && Math.abs(prev.position.x - f.position.x) < 1e-3 && Math.abs(prev.position.y - f.position.y) < 1e-3 && Math.abs(prev.rotation - f.rotation) < 1e-3
              ? prev
              : f,
          );
          return;
        }
        if (!getDraggedOpeningStyle(e)) return;
        e.preventDefault();
        const g = dropTarget(e);
        e.dataTransfer.dropEffect = g ? 'copy' : 'none';
        setGhost((prev) => (prev && g && prev.wallId === g.wallId && Math.abs(prev.offset - g.offset) < 0.01 ? prev : g));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setGhost(null);
          setFurnitureGhost(null);
        }
      }}
      onDrop={(e) => {
        if (getDraggedFurniture(e)) {
          e.preventDefault();
          const f = furnitureDrop(e);
          setFurnitureGhost(null);
          if (f) useScene.getState().addFurniture(f); // selects it: ready to move / rotate
          return;
        }
        const g = getDraggedOpeningStyle(e) && dropTarget(e);
        setGhost(null);
        if (!g) return;
        e.preventDefault();
        const { id: _ghost, ...opening } = g;
        void _ghost;
        const st = useScene.getState();
        st.select({ kind: 'opening', id: st.addOpening(opening) });
      }}
    >
      <Canvas
        frameloop={studioOpen ? 'never' : 'demand'}
        shadows="percentage"
        dpr={[1, 2]}
        gl={{ antialias: true }}
        onPointerMissed={(e) => {
          if (e.button === 0 && !useRuntime.getState().dragging3D) select(null);
        }}
      >
        <ThemeBackground theme={theme} />
        <hemisphereLight args={['#ffffff', '#c9c2b5', 0.9]} />
        <ShadowRig />
        <ambientLight intensity={0.25} />
        <ThreeBridge target={three} />
        <SceneContent ghost={ghost} />
        {furnitureGhost && <FurnitureGhost item={furnitureGhost} />}
        <FlashBox />
        <PickedBoxes />
        <Cameras mode={viewMode} onLockChange={setLocked} />
      </Canvas>
      {viewMode === 'walk' && (
        <div className="walk-hint">{locked ? t('walk.hintLocked') : t('walk.hintClick')}</div>
      )}
      {viewMode === 'walk' && !locked && (
        <WalkEntryPicker />
      )}
      {viewMode === 'tour' && <TourOverlay />}
      {viewMode === 'tour' && <WalkEntryPicker />}
      {ctxMenu && <FloorPlanContextMenu pos={ctxMenu} onClose={closeCtxMenu} />}
    </div>
  );
});

/** the items of a box-selection in the 2D plan: a blue outline around each */
function PickedBoxes() {
  const picked = useScene((s) => s.picked);
  const furniture = useScene((s) => s.scene.furniture);
  const openings = useScene((s) => s.scene.openings);
  const walls = useScene((s) => s.scene.walls);
  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  if (!picked.length) return null;
  const pad = 0.04;
  const boxes: { key: string; pos: [number, number, number]; size: [number, number, number]; rot: number }[] = [];
  for (const p of picked) {
    if (p.kind === 'furniture') {
      const f = furniture.find((x) => x.id === p.id);
      if (f) boxes.push({ key: f.id, pos: [f.position.x, f.elevation + f.dims.height / 2, f.position.y], size: [f.dims.width + pad, f.dims.height + pad, f.dims.depth + pad], rot: -f.rotation });
    } else if (p.kind === 'wall') {
      const w = walls.find((x) => x.id === p.id);
      if (w) {
        const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        const h = w.height ?? wallHeight;
        boxes.push({ key: w.id, pos: [(w.a.x + w.b.x) / 2, h / 2, (w.a.y + w.b.y) / 2], size: [len + pad, h + pad, w.thickness + 2 * pad], rot: -wallAngle(w) });
      }
    } else {
      const o = openings.find((x) => x.id === p.id);
      const w = o && walls.find((x) => x.id === o.wallId);
      if (o && w) {
        const a = wallAngle(w);
        boxes.push({ key: o.id, pos: [w.a.x + Math.cos(a) * o.offset, o.sill + o.height / 2, w.a.y + Math.sin(a) * o.offset], size: [o.width + pad, o.height + pad, w.thickness + 2 * pad], rot: -a });
      }
    }
  }
  return (
    <>
      {boxes.map((b) => (
        <group key={b.key} position={b.pos} rotation-y={b.rot} userData={NO_EXPORT}>
          <mesh scale={b.size} raycast={noRaycast} renderOrder={998}>
            <boxGeometry />
            <meshBasicMaterial color="#0058a3" transparent opacity={0.12} depthWrite={false} />
            <Edges renderOrder={998}>
              <lineBasicMaterial color="#0058a3" />
            </Edges>
          </mesh>
        </group>
      ))}
    </>
  );
}

/**
 * The item just picked from the list blinks: a glowing box around it, drawn
 * over everything (walls included) so it can be found from any view.
 */
function FlashBox() {
  const { kind, id, seq } = useFlash();
  const item = useScene((s) => (kind === 'furniture' ? s.scene.furniture.find((f) => f.id === id) : undefined));
  const opening = useScene((s) => (kind === 'opening' ? s.scene.openings.find((o) => o.id === id) : undefined));
  const wall = useScene((s) => (opening ? s.scene.walls.find((w) => w.id === opening.wallId) : undefined));
  const invalidate = useThree((s) => s.invalidate);
  const fill = useRef<THREE.MeshBasicMaterial>(null);
  const edge = useRef<THREE.LineBasicMaterial>(null);
  const start = useRef(0);
  useEffect(() => {
    start.current = performance.now();
    invalidate();
  }, [id, seq, invalidate]);
  useFrame(() => {
    const t = performance.now() - start.current;
    const level = flashLevel(t);
    if (fill.current) fill.current.opacity = 0.35 * level;
    if (edge.current) edge.current.opacity = level;
    if (t < FLASH_MS + 100) invalidate();
  });
  let box: { pos: [number, number, number]; size: [number, number, number]; rot: number } | null = null;
  const pad = 0.06;
  if (item) {
    const d = item.dims;
    box = { pos: [item.position.x, item.elevation + d.height / 2, item.position.y], size: [d.width + pad, d.height + pad, d.depth + pad], rot: -item.rotation };
  } else if (opening && wall) {
    const a = wallAngle(wall);
    const x = wall.a.x + Math.cos(a) * opening.offset;
    const z = wall.a.y + Math.sin(a) * opening.offset;
    box = { pos: [x, opening.sill + opening.height / 2, z], size: [opening.width + pad, opening.height + pad, wall.thickness + 2 * pad], rot: -a };
  }
  if (!id || !box) return null;
  return (
    <group position={box.pos} rotation-y={box.rot} raycast={noRaycast} userData={NO_EXPORT} renderOrder={999}>
      <mesh scale={box.size} raycast={noRaycast} renderOrder={999}>
        <boxGeometry />
        <meshBasicMaterial ref={fill} color="#ff8a00" transparent opacity={0} depthTest={false} depthWrite={false} />
        <Edges renderOrder={1000}>
          <lineBasicMaterial ref={edge} color="#ff8a00" transparent opacity={0} depthTest={false} />
        </Edges>
      </mesh>
    </group>
  );
}

interface ThreeHandles {
  camera: THREE.Camera;
  scene: THREE.Scene;
}

/**
 * Directional sun with a scene-fitted shadow frustum and on-demand shadow map
 * caching: `gl.shadowMap.autoUpdate = false` skips the expensive 2048×2048
 * shadow render pass during pure camera orbit/pan/walk frames, rebuilding the
 * shadow map only when scene geometry, models, or wall cutaway states change.
 */
function ShadowRig() {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const lightRef = useRef<THREE.DirectionalLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);
  const { cx, cz, span } = useBounds();
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  const viewMode = useScene((s) => s.viewMode);
  const frontWalls = usePrefs((s) => s.frontWalls);

  // Enable on-demand shadow map caching
  useEffect(() => {
    const prev = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    shadowTelemetry.size = 2048;
    shadowTelemetry.reset();
    invalidate();
    return () => {
      gl.shadowMap.autoUpdate = prev;
    };
  }, [gl, invalidate]);

  // Fit the directional light & shadow frustum tightly around the room bounds
  useEffect(() => {
    const light = lightRef.current;
    const tgt = targetRef.current;
    if (!light || !tgt) return;
    tgt.position.set(cx, 0, cz);
    tgt.updateMatrixWorld();
    light.target = tgt;
    const half = Math.max(4, span * 0.72 + 1.5);
    light.position.set(cx + Math.max(6, span * 0.55), Math.max(10, span * 0.9), cz + Math.max(4, span * 0.4));
    const cam = light.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 0.5;
    cam.far = Math.max(40, span * 3.5);
    cam.updateProjectionMatrix();
    shadowTelemetry.markDirty(gl);
    invalidate();
  }, [cx, cz, span, gl, invalidate]);

  // Rebuild shadow map whenever scene geometry / layout / cutaway mode changes
  useEffect(() => {
    shadowTelemetry.markDirty(gl);
    invalidate();
  }, [walls, openings, furniture, wallHeight, viewMode, frontWalls, gl, invalidate]);

  return (
    <>
      <object3D ref={targetRef} position={[cx, 0, cz]} userData={NO_EXPORT} />
      <directionalLight
        ref={lightRef}
        position={[cx + 6, 10, cz + 4]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.015}
      />
    </>
  );
}

/** exposes the live camera / scene to DOM handlers outside the Canvas (HTML5 drop) and PerfMonitor */
function ThreeBridge({ target }: { target: React.MutableRefObject<ThreeHandles | null> }) {
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    target.current = { camera, scene };
    setLiveView(scene, camera);
    initKtx2Support(gl);
    const unregisterPerf = registerPerfTarget({ kind: 'webgl', gl, scene, invalidate });
    return () => {
      setLiveView(null);
      unregisterPerf();
    };
  }, [camera, scene, gl, invalidate, target]);
  return null;
}

/** translucent footprint box of a catalogue item being dragged in */
function FurnitureGhost({ item }: { item: Omit<FurnitureItem, 'id'> }) {
  const { width, depth, height } = item.dims;
  return (
    <group position={[item.position.x, item.elevation, item.position.y]} rotation-y={-item.rotation} raycast={noRaycast} userData={DECOR_NO_EXPORT}>
      <mesh
        position={[0, height / 2, 0]}
        raycast={noRaycast}
        material={stdMaterial('#0058a3', 0.5, 0, { transparent: true, opacity: 0.22, depthWrite: false })}
      >
        <boxGeometry args={[width, height, depth]} />
        <Edges color="#0058a3" lineWidth={2} />
      </mesh>
      {/* front marker */}
      <mesh position={[0, 0.01, depth / 2 + 0.06]} rotation-x={-Math.PI / 2} raycast={noRaycast} material={basicMaterial('#0058a3')}>
        <circleGeometry args={[0.05, 3]} />
      </mesh>
    </group>
  );
}

function SceneContent({ ghost }: { ghost: Opening | null }) {
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  const background = useScene((s) => s.scene.background);
  const height = useScene((s) => s.scene.settings.wallHeight);
  const selection = useScene((s) => s.selection);
  const collisions = useScene((s) => s.collisions);
  // the guided tour is for looking, not editing: no collision outlines (they flicker against the floor)
  const touring = useScene((s) => s.viewMode === 'tour');
  // which walls are on the outline (and which way is outdoors): only those
  // fade when they stand between the camera and the rooms
  const mask = useMemo(() => floorMask(walls), [walls]);
  const outwards = useMemo(() => {
    if (!mask || mask.fallback) return null;
    return new Map(walls.map((w) => [w.id, wallOutward(mask, w)]));
  }, [mask, walls]);
  // computed once for open sketches where wallOutward is unavailable
  const fallbackCentre = useMemo(() => {
    if (outwards) return undefined;
    const b = sceneBounds(walls, useScene.getState().scene.furniture);
    return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  }, [outwards, walls]);
  const openingsByWall = useMemo(() => {
    const map = new Map<string, Opening[]>();
    for (const o of openings) {
      let arr = map.get(o.wallId);
      if (!arr) map.set(o.wallId, (arr = []));
      arr.push(o);
    }
    return map;
  }, [openings]);
  const selectedOpeningWall = useMemo(() => {
    if (selection?.kind !== 'opening') return null;
    return openings.find((o) => o.id === selection.id)?.wallId ?? null;
  }, [selection, openings]);

  return (
    <group>
      <Floor />
      <RoomFloor mask={mask} />
      <RoomHighlight3D />
      {background?.visible && <FloorPlanImage bg={background} />}
      {walls.map((w) => (
        <Wall3D
          key={w.id}
          wall={w}
          height={w.height ?? height}
          openings={openingsByWall.get(w.id) ?? EMPTY_OPENINGS}
          selected={selection?.kind === 'wall' && selection.id === w.id}
          selectedOpening={selectedOpeningWall === w.id ? selection!.id : null}
          ghost={ghost?.wallId === w.id ? ghost : null}
          outdoors={outwards ? outwards.get(w.id) ?? null : undefined}
          planCentre={fallbackCentre}
        />
      ))}
      {furniture.map((f) => (
        <Furniture3D key={f.id} item={f} selected={selection?.kind === 'furniture' && selection.id === f.id} colliding={!touring && !!collisions[f.id]} />
      ))}
    </group>
  );
}

function useBounds() {
  const walls = useScene((s) => s.scene.walls);
  return useMemo(() => {
    const b = sceneBounds(walls, useScene.getState().scene.furniture);
    const cx = (b.min.x + b.max.x) / 2;
    const cz = (b.min.y + b.max.y) / 2;
    const span = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, 4);
    return { cx, cz, span, min: b.min, max: b.max };
  }, [walls]);
}

function boundsOf(walls: Wall[], furniture: FurnitureItem[]) {
  const b = sceneBounds(walls, furniture);
  return {
    cx: (b.min.x + b.max.x) / 2,
    cz: (b.min.y + b.max.y) / 2,
    span: Math.max(b.max.x - b.min.x, b.max.y - b.min.y, 4),
  };
}

/**
 * Camera framing: recomputed only when a project is loaded or the user asks
 * to fit (event "irp:fit"), so editing walls never yanks the camera around.
 */
function useFitBounds() {
  const sceneId = useScene((s) => s.scene.id);
  const [token, setToken] = useState(0);
  useEffect(() => {
    const h = () => setToken((t) => t + 1);
    window.addEventListener('irp:fit', h);
    return () => window.removeEventListener('irp:fit', h);
  }, []);
  return useMemo(() => {
    const { walls, furniture } = useScene.getState().scene;
    return { ...boundsOf(walls, furniture), key: `${sceneId}-${token}` };
  }, [sceneId, token]);
}

/** neutral ground around the building, with a metre grid */
const Floor = memo(function Floor() {
  const { cx, cz, span } = useBounds();
  const size = span + 6;
  return (
    <group userData={FLOOR_USER_DATA}>
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.001, cz]} scale={[size, size, 1]} geometry={unitPlane()} receiveShadow material={stdMaterial(GROUND_COLOR, 0.95)} />
      <gridHelper args={[size, Math.round(size * 2), '#c9c4b8', '#d6d2c8']} position={[cx, 0.001, cz]} />
    </group>
  );
});

/** the chosen floor finish, laid only where the walls enclose the plan */
const RoomFloor = memo(function RoomFloor({ mask }: { mask: FloorMask | null }) {
  const materialId = useScene((s) => s.scene.settings.floorMaterial ?? DEFAULT_FLOOR);
  const alpha = useMemo(() => {
    if (!mask) return null;
    const { cols, rows, inside } = mask;
    const data = new Uint8Array(cols * rows * 4);
    // texture row 0 is the plane's bottom edge = the plan's largest y
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = inside[r * cols + c] ? 255 : 0;
        const i = ((rows - 1 - r) * cols + c) * 4;
        data[i] = data[i + 1] = data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    const t = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }, [mask]);
  const map = useMemo(() => {
    if (!mask) return null;
    const def = floorDef(materialId);
    const t = floorTexture(def.id).clone();
    t.repeat.set((mask.cols * mask.res) / def.size, (mask.rows * mask.res) / def.size);
    t.needsUpdate = true;
    return t;
  }, [mask, materialId]);
  useEffect(() => () => alpha?.dispose(), [alpha]);
  useEffect(() => () => map?.dispose(), [map]);
  if (!mask || !alpha || !map) return null;
  const w = mask.cols * mask.res;
  const h = mask.rows * mask.res;
  return (
    <mesh name="room-floor" userData={{ floorMaterial: materialId }} rotation-x={-Math.PI / 2} position={[mask.x + w / 2, 0.002, mask.y + h / 2]} receiveShadow raycast={noRaycast}>
      <planeGeometry args={[w, h]} />
      <meshStandardMaterial map={map} alphaMap={alpha} alphaTest={0.5} roughness={floorDef(materialId).roughness} />
    </mesh>
  );
});

/** the highlighted room's floor tinted blue, just above the floor */
function RoomHighlight3D() {
  const index = useRuntime((s) => s.highlightRoom);
  const walls = useScene((s) => s.scene.walls);
  const meta = useScene((s) => s.scene.rooms);
  const map = useMemo(() => (index == null ? null : sceneRooms({ walls, rooms: meta })), [index, walls, meta]);
  const tex = useMemo(() => (map && index != null && index < map.rooms.length ? roomAlpha(map, index) : null), [map, index]);
  useEffect(() => () => tex?.dispose(), [tex]);
  if (!map || !tex) return null;
  const { mask } = map;
  const w = mask.cols * mask.res;
  const h = mask.rows * mask.res;
  return (
    <mesh rotation-x={-Math.PI / 2} position={[mask.x + w / 2, 0.006, mask.y + h / 2]} raycast={noRaycast} renderOrder={1} userData={NO_EXPORT}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial color="#2f86d6" alphaMap={tex} transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}

function roomAlpha(map: RoomMap, index: number) {
  const { cols, rows } = map.mask;
  const data = new Uint8Array(cols * rows * 4);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const v = map.labels[r * cols + c] === index ? 255 : 0;
      // texture row 0 is the plane's bottom edge = the plan's largest y
      const i = ((rows - 1 - r) * cols + c) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function FloorPlanImage({ bg }: { bg: BackgroundImage }) {
  const invalidate = useThree((s) => s.invalidate);
  const tex = useMemo(() => {
    const t = new THREE.TextureLoader().load(bg.src, () => invalidate());
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [bg.src, invalidate]);
  useEffect(() => () => tex.dispose(), [tex]);
  const w = bg.pixelWidth * bg.metersPerPixel;
  const h = bg.pixelHeight * bg.metersPerPixel;
  return (
    <mesh rotation-x={-Math.PI / 2} position={[bg.x + w / 2, 0.003, bg.y + h / 2]} raycast={noRaycast} userData={NO_EXPORT}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent opacity={bg.opacity * 0.6} depthWrite={false} />
    </mesh>
  );
}

const CUTAWAY_SCALE = 0.12;

const Wall3D = memo(function Wall3D({
  wall,
  height,
  openings,
  selected,
  selectedOpening,
  ghost,
  outdoors,
  planCentre,
}: {
  wall: Wall;
  height: number;
  openings: Opening[];
  selected: boolean;
  selectedOpening: string | null;
  ghost: Opening | null;
  /** outdoor-facing normal of an outline wall; null = interior wall (never fades); undefined = unknown (open sketch) */
  outdoors?: Vec2 | null;
  /** plan centre fallback for open sketches (computed once in SceneContent) */
  planCentre?: Vec2;
}) {
  const select = useScene((s) => s.select);
  const viewMode = useScene((s) => s.viewMode);
  const sceneWallColor = useScene((s) => s.scene.settings.wallColor ?? DEFAULT_WALL_COLOR);
  const wallColor = wall.color ?? sceneWallColor;
  const frontWalls = usePrefs((s) => s.frontWalls);
  const seeThrough = usePrefs((s) => s.frontWallOpacity);
  const allWallsOpacity = usePrefs((s) => s.allWallsOpacity);
  const invalidate = useThree((s) => s.invalidate);
  const gl = useThree((s) => s.gl);
  // a palette ghost already cuts its hole so the drop preview reads true
  const segs = useMemo(() => wallSegments(wall, ghost ? [...openings, ghost] : openings, height), [wall, openings, ghost, height]);
  // Merge all segments of this wall into 1 BufferGeometry (1 draw call per wall)
  const wallGeo = useMemo(
    () =>
      mergeBoxes(
        segs.map((s) => ({
          p: [(s.from + s.to) / 2, (s.bottom + s.top) / 2, 0] as [number, number, number],
          s: [s.to - s.from, s.top - s.bottom, wall.thickness] as [number, number, number],
        })),
      ),
    [segs, wall.thickness],
  );
  useEffect(() => () => wallGeo.dispose(), [wallGeo]);
  const angle = wallAngle(wall);
  const ref = useRef<THREE.Group>(null);
  const segsRef = useRef<THREE.Group>(null);
  const openingsRef = useRef<THREE.Group>(null);
  // one material per wall so it can fade as a whole
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.95 }), []);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    // keep the paint visible while selected; a blue glow marks the selection
    material.color.set(wallColor);
    material.emissive.set(selected ? '#1d6fc4' : '#000000');
    material.emissiveIntensity = selected ? 0.35 : 0;
    invalidate();
  }, [material, selected, wallColor, invalidate]);
  useEffect(() => {
    invalidate();
  }, [frontWalls, seeThrough, allWallsOpacity, wall.opacity, viewMode, invalidate]);

  // "dollhouse" view: in orbit views, walls whose outer face points at the
  // camera turn see-through at full height (or drop to a low stub) so the
  // interior stays visible.
  const mid = useMemo(() => new THREE.Vector3((wall.a.x + wall.b.x) / 2, 0, (wall.a.y + wall.b.y) / 2), [wall]);
  const cx = planCentre?.x ?? 0;
  const cz = planCentre?.y ?? 0;
  const outward = useMemo(() => {
    if (outdoors === null) return null; // room divider: always solid
    if (outdoors) return new THREE.Vector3(outdoors.x, 0, outdoors.y);
    // no closed outline (open sketch): face away from the plan centre
    const n = new THREE.Vector3(-(wall.b.y - wall.a.y), 0, wall.b.x - wall.a.x).normalize();
    if (n.x * (mid.x - cx) + n.z * (mid.z - cz) < 0) n.negate();
    return n;
  }, [wall, mid, cx, cz, outdoors]);
  /** 0 solid · 1 lowered · 2 auto-faded (click-through) · 3 user-translucent */
  const faded = useRef(0);
  useFrame(({ camera, invalidate: inv }) => {
    const grp = ref.current;
    if (!grp) return;
    let front = false;
    if (outward && !isInsideView(viewMode) && viewMode !== 'top' && frontWalls !== 'solid') {
      _wallToCam.copy(camera.position).sub(mid).setY(0);
      front = _wallToCam.dot(outward) > 0.2;
    }
    // lowered mode: shrink; otherwise full height
    const targetScale = front && frontWalls === 'lowered' ? CUTAWAY_SCALE : 1;
    // transparent mode: fade (a selected wall stays a little more visible)
    const fade = front && frontWalls === 'transparent' ? (selected ? Math.max(0.4, seeThrough) : seeThrough) : 1;
    // the wall's own opacity and the all-walls slider cap the automatic fade
    const targetOpacity = Math.min(fade, wall.opacity ?? 1, allWallsOpacity);

    const curScale = grp.scale.y;
    const curOpacity = material.opacity;
    const nextScale = Math.abs(curScale - targetScale) < 0.005 ? targetScale : curScale + (targetScale - curScale) * 0.2;
    const nextOpacity = Math.abs(curOpacity - targetOpacity) < 0.01 ? targetOpacity : curOpacity + (targetOpacity - curOpacity) * 0.2;
    const see = nextOpacity < 0.99;
    const segsVisible = nextOpacity > 0.005;
    // auto-faded front walls hide their openings and let clicks through; a wall
    // made translucent by the user keeps its doors / windows and stays clickable
    const autoFaded = see && fade < 0.99;
    const hidden = autoFaded || nextScale < 0.6;
    const state = hidden ? (autoFaded ? 2 : 1) : see ? 3 : 0;

    if (
      nextScale === curScale &&
      nextOpacity === curOpacity &&
      state === faded.current &&
      (!segsRef.current || segsRef.current.visible === segsVisible)
    ) return;

    if (nextScale !== curScale) grp.scale.y = nextScale;
    if (nextOpacity !== curOpacity) {
      material.opacity = nextOpacity;
      if (material.transparent !== see) {
        material.transparent = see;
        material.depthWrite = !see;
      }
    }
    if (segsRef.current && segsRef.current.visible !== segsVisible) segsRef.current.visible = segsVisible;
    if (openingsRef.current && openingsRef.current.visible !== !hidden) openingsRef.current.visible = !hidden;
    if (state !== faded.current && segsRef.current) {
      const prevCast = faded.current === 0;
      const nextCast = state === 0;
      faded.current = state;
      for (const m of segsRef.current.children as THREE.Mesh[]) {
        m.castShadow = nextCast;
        m.raycast = state === 2 ? noRaycast : THREE.Mesh.prototype.raycast;
      }
      if (prevCast !== nextCast) shadowTelemetry.markDirty(gl);
    }
    // keep requesting frames only while this wall is still easing
    if (nextScale !== targetScale || nextOpacity !== targetOpacity) inv();
  });

  return (
    <group ref={ref} position={[wall.a.x, 0, wall.a.y]} rotation-y={-angle} userData={{ wallId: wall.id }}>
      <group ref={segsRef}>
        {segs.length > 0 && (
          <mesh
            geometry={wallGeo}
            castShadow={faded.current === 0}
            receiveShadow
            material={material}
            raycast={faded.current === 2 ? noRaycast : undefined}
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'wall', id: wall.id });
            }}
          />
        )}
      </group>
      <group ref={openingsRef}>
        {openings.map((o) => (
          <Opening3D key={o.id} opening={o} wall={wall} selected={selectedOpening === o.id} />
        ))}
        {ghost && <Opening3D opening={ghost} wall={wall} selected={false} ghost />}
      </group>
    </group>
  );
});

/** generic quilted mattress resting on a bed deck (see lib/bedMattress) */
function Mattress({ deck, id }: { deck: { x: number; z: number; width: number; depth: number; y: number }; id: string }) {
  const t = MATTRESS_THICKNESS;
  const band = 0.035;
  const { width: w, depth: d } = deck;
  // box faces map UVs 0–1 each: one texture per face size keeps the pattern
  // at its real scale (order: +x, -x, +y, -y, +z, -z)
  const faces = useMemo(() => {
    const make = (u: number, v: number, top: boolean) => {
      const map = mattressTexture().clone();
      map.repeat.set(u / MATTRESS_TILE, v / MATTRESS_TILE);
      map.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map, roughness: 0.95, color: top ? '#ffffff' : '#f3f1ec' });
    };
    const side = make(d, t, false);
    const end = make(w, t, false);
    const top = make(w, d, true);
    return [side, side, top, top, end, end];
  }, [w, d, t]);
  useEffect(
    () => () => {
      for (const m of new Set(faces)) {
        m.map?.dispose();
        m.dispose();
      }
    },
    [faces],
  );
  const pipeMat = stdMaterial('#dcd8cf', 0.9);
  return (
    <group position={[deck.x, deck.y, deck.z]} userData={{ furnitureId: id }}>
      <mesh position={[0, t / 2, 0]} castShadow receiveShadow material={faces}>
        <boxGeometry args={[w, t, d]} />
      </mesh>
      {/* piped edges top and bottom */}
      {[band / 2, t - band / 2].map((y) => (
        <mesh key={y} position={[0, y, 0]} scale={[w + 0.006, 0.008, d + 0.006]} geometry={unitBox()} material={pipeMat} />
      ))}
    </group>
  );
}

const Furniture3D = memo(function Furniture3D({ item, selected, colliding }: { item: FurnitureItem; selected: boolean; colliding: boolean }) {
  const mayLoad = useIkeaAsset();
  const showDims = usePrefs((s) => s.showDimensions);
  const viewMode = useScene((s) => s.viewMode);
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const url = item.modelUrl && (item.source === 'custom' || (item.source === 'ikea' && mayLoad(item.modelUrl))) ? item.modelUrl : null;
  const initialCached = useMemo(() => (url ? getCachedModel(url) : null), [url]);
  const [model, setModel] = useState<THREE.Group | null>(() => initialCached?.group ?? null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; depth: number; height: number } | null>(() => initialCached?.size ?? null);
  const dragRef = useRef<{ dx: number; dz: number } | null>(null);
  const dragRaf = useRef(0);
  const dragPending = useRef<Vec2 | null>(null);
  useEffect(() => () => cancelAnimationFrame(dragRaf.current), []);
  // drag on the plane at the item's own height (wall units, worktop items)
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -item.elevation), [item.elevation]);

  useEffect(() => {
    let cancelled = false;
    let retained = false;
    if (!url) {
      setModel(null);
      setNaturalSize(null);
      return;
    }
    if (initialCached) {
      retainModel(url);
      retained = true;
      setModel(initialCached.group);
      setNaturalSize(initialCached.size);
      useRuntime.getState().setMeshSize(item.id, initialCached.size);
      fitDimsToModel(item.id, initialCached.size);
      useRuntime.getState().setModelError(item.id, null);
      shadowTelemetry.markDirty(gl);
      invalidate();
      return () => {
        if (retained) releaseModel(url);
      };
    }
    setModel(null);
    setNaturalSize(null);
    loadModel(url)
      .then((g) => {
        if (cancelled) return;
        retainModel(url);
        retained = true;
        setModel(g);
        const m = measure(g);
        setNaturalSize(m);
        useRuntime.getState().setMeshSize(item.id, m);
        fitDimsToModel(item.id, m);
        useRuntime.getState().setModelError(item.id, null);
        shadowTelemetry.markDirty(gl);
        invalidate();
      })
      .catch((err: Error) => !cancelled && useRuntime.getState().setModelError(item.id, err.message));
    return () => {
      cancelled = true;
      if (retained) releaseModel(url);
    };
  }, [url, initialCached, item.id, gl, invalidate]);

  const appliance = item.source === 'appliance' ? applianceDef(item.catalogId) : null;
  const perfKind = appliance ? (isOtherGroup(appliance) ? 'decor' : 'appliances') : 'furniture';
  const userData = useMemo(() => ({ furnitureId: item.id, perfKind }), [item.id, perfKind]);
  // a frame or clock hung flush on a wall is drawn a little off it, or the two surfaces flicker
  const walls = useScene((s) => s.scene.walls);
  const standoff = useMemo(() => wallStandoff(item, walls), [item, walls]);
  const { width, depth, height } = item.dims;
  const modelScale = useMemo<[number, number, number]>(() => {
    if (!item.scaleModel || !naturalSize) return [1, 1, 1];
    const sx = naturalSize.width > 1e-4 ? Math.max(0.05, width / naturalSize.width) : 1;
    const sy = naturalSize.height > 1e-4 ? Math.max(0.05, height / naturalSize.height) : 1;
    const sz = naturalSize.depth > 1e-4 ? Math.max(0.05, depth / naturalSize.depth) : 1;
    return [sx, sy, sz];
  }, [item.scaleModel, naturalSize, width, depth, height]);
  const wantMattress = showsMattress(item);
  const lowerDeck = hasLowerDeck(item);
  const decks = useMemo(() => {
    if (!model || !wantMattress) return EMPTY_DECKS;
    if (url) {
      const key = `${url}|${lowerDeck ? 1 : 0}`;
      let hit = bedDeckCache.get(key);
      if (!hit) {
        hit = findBedDecks(model, lowerDeck);
        bedDeckCache.set(key, hit);
      }
      return hit;
    }
    return findBedDecks(model, lowerDeck);
  }, [model, url, wantMattress, lowerDeck]);
  const hit = (e: ThreeEvent<PointerEvent>) => e.ray.intersectPlane(plane, _pointerHit);

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useScene.getState();
    if (isFurnitureLocked(st.scene, item)) return;
    st.select({ kind: 'furniture', id: item.id });
    if (isInsideView(viewMode) || st.tool !== 'select') return;
    const p = hit(e);
    if (!p) return;
    st.checkpoint();
    dragRef.current = { dx: item.position.x - p.x, dz: item.position.y - p.z };
    useRuntime.getState().setDragging3D(true);
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    const p = hit(e);
    if (!p) return;
    dragPending.current = { x: p.x + dragRef.current.dx, y: p.z + dragRef.current.dz };
    if (!dragRaf.current) {
      dragRaf.current = requestAnimationFrame(() => {
        dragRaf.current = 0;
        const next = dragPending.current;
        if (!next) return;
        dragPending.current = null;
        useScene.getState().dragFurniture(item.id, next);
      });
    }
  };
  const onPointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    cancelAnimationFrame(dragRaf.current);
    dragRaf.current = 0;
    if (dragPending.current) {
      useScene.getState().dragFurniture(item.id, dragPending.current);
      dragPending.current = null;
    }
    (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
    // defer so onPointerMissed of this same click sees dragging=true
    setTimeout(() => useRuntime.getState().setDragging3D(false), 0);
  };

  const outline = colliding ? '#e4572e' : '#0058a3';
  return (
    <group
      position={[item.position.x + (standoff?.x ?? 0), item.elevation, item.position.y + (standoff?.y ?? 0)]}
      rotation-y={-item.rotation}
      // Render Studio's material engine finds the item by this tag
      userData={userData}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      // walls select on click: keep this click from reaching a wall behind
      onClick={(e) => e.stopPropagation()}
    >
      {appliance ? (
        <Appliance3D kind={appliance.kind} dims={item.dims} color={item.color ?? appliance.color} doors={cabinetDoors(appliance, item.doors) ?? undefined} shelves={shelfCount(appliance, item.shelves) ?? undefined} />
      ) : model ? (
        <group scale={modelScale}>
          <primitive object={model} />
          {decks.map((d, i) => <Mattress key={i} deck={d} id={`${item.id}#mattress`} />)}
        </group>
      ) : (
        <mesh position={[0, height / 2, 0]} scale={[width, height, depth]} geometry={unitBox()} castShadow receiveShadow material={stdMaterial(item.color ?? '#c9b79c', 0.8)} />
      )}
      {!model && !appliance && (
        <mesh
          position={[0, height * 0.5, depth / 2 + 0.002]}
          scale={[width * 0.6, Math.min(0.04, height * 0.2), 1]}
          geometry={unitPlane()}
          userData={NO_EXPORT}
          material={basicMaterial('#ffffff', { opacity: 0.7, transparent: true })}
        />
      )}
      {(selected || colliding) && (
        <mesh
          position={[0, height / 2, 0]}
          raycast={noRaycast}
          userData={NO_EXPORT}
          material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false })}
        >
          <boxGeometry args={[width + 0.01, height + 0.01, depth + 0.01]} />
          <Edges color={outline} lineWidth={2} />
        </mesh>
      )}
      {selected && !isInsideView(viewMode) && <FurnitureGizmo item={item} showDims={showDims} />}
      {selected && showDims && isInsideView(viewMode) && (
        <Html position={[0, height + 0.1, 0]} center className="dim-label" pointerEvents="none">
          {`${Math.round(width * 100)} × ${Math.round(depth * 100)} × ${Math.round(height * 100)} cm`}
        </Html>
      )}
    </group>
  );
});

const ROTATE_STEP = Math.PI / 12; // 15°

let rotateBadgeIdle: THREE.CanvasTexture | null = null;
let rotateBadgeActive: THREE.CanvasTexture | null = null;

/** High-DPI circular rotate icon sprite texture (idle = white/blue, active = blue/white). */
function rotateBadgeTexture(active: boolean): THREE.CanvasTexture {
  const hit = active ? rotateBadgeActive : rotateBadgeIdle;
  if (hit) return hit;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const cx = S / 2;
  const cy = S / 2;

  // soft elevation shadow
  g.save();
  g.shadowColor = 'rgba(0, 0, 0, 0.28)';
  g.shadowBlur = 10;
  g.shadowOffsetY = 3;
  g.beginPath();
  g.arc(cx, cy, 46, 0, Math.PI * 2);
  g.fillStyle = active ? '#0058a3' : '#ffffff';
  g.fill();
  g.restore();

  // crisp border ring
  g.beginPath();
  g.arc(cx, cy, 46, 0, Math.PI * 2);
  g.lineWidth = 6;
  g.strokeStyle = active ? '#ffffff' : '#0058a3';
  g.stroke();

  // bold double curved rotation arrows
  const fg = active ? '#ffffff' : '#0058a3';
  const r = 22;
  g.strokeStyle = fg;
  g.lineWidth = 6.5;
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const drawArcArrow = (start: number, end: number) => {
    g.beginPath();
    g.arc(cx, cy, r, start, end);
    g.stroke();
    // arrowhead at `end` pointing clockwise along the tangent
    const px = cx + Math.cos(end) * r;
    const py = cy + Math.sin(end) * r;
    const tx = -Math.sin(end);
    const ty = Math.cos(end);
    const rx = Math.cos(end);
    const ry = Math.sin(end);
    g.beginPath();
    g.moveTo(px - tx * 11 + rx * 7, py - ty * 11 + ry * 7);
    g.lineTo(px + tx * 2, py + ty * 2);
    g.lineTo(px - tx * 10 - rx * 8, py - ty * 10 - ry * 8);
    g.stroke();
  };

  drawArcArrow((-145 * Math.PI) / 180, (-25 * Math.PI) / 180);
  drawArcArrow((35 * Math.PI) / 180, (155 * Math.PI) / 180);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  if (active) rotateBadgeActive = tex;
  else rotateBadgeIdle = tex;
  return tex;
}

/**
 * Handles on the selected item: a clean floor ring + camera-facing rotate icon
 * handle to drag-rotate (15° steps, Shift = free), a side height handle, and a
 * floating action bar.
 */
function FurnitureGizmo({ item, showDims }: { item: FurnitureItem; showDims: boolean }) {
  const t = useT();
  // size the handles to what is drawn: a loaded model may be larger than the
  // catalogue size (estimated sizes are often too small)
  const mesh = useRuntime((s) => s.meshSizes[item.id]);
  const width = item.scaleModel ? item.dims.width : Math.max(item.dims.width, mesh?.width ?? 0);
  const depth = item.scaleModel ? item.dims.depth : Math.max(item.dims.depth, mesh?.depth ?? 0);
  const height = item.scaleModel ? item.dims.height : Math.max(item.dims.height, mesh?.height ?? 0);
  const radius = Math.hypot(width, depth) / 2 + 0.18;
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -item.elevation), [item.elevation]);
  const drag = useRef<{ a0: number; r0: number } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const active = hover || dragging;
  const badgeTex = useMemo(() => rotateBadgeTexture(active), [active]);

  useEffect(() => {
    if (!dragging && !hover) return;
    document.body.style.cursor = dragging ? 'grabbing' : 'grab';
    return () => {
      document.body.style.cursor = '';
    };
  }, [dragging, hover]);

  const angleAt = (e: ThreeEvent<PointerEvent>) => {
    const p = e.ray.intersectPlane(plane, _pointerHit);
    // plan angle (clockwise on the y-down plan = atan2 in plan coordinates)
    return p ? Math.atan2(p.z - item.position.y, p.x - item.position.x) : null;
  };
  const down = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const a = angleAt(e);
    if (a === null) return;
    useScene.getState().checkpoint();
    drag.current = { a0: a, r0: item.rotation };
    setDragging(true);
    useRuntime.getState().setDragging3D(true);
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    const a = angleAt(e);
    if (a === null) return;
    let r = drag.current.r0 + (a - drag.current.a0);
    if (!e.shiftKey) r = Math.round(r / ROTATE_STEP) * ROTATE_STEP;
    const normR = normaliseAngle(r);
    if (Math.abs(normR - item.rotation) < 1e-6) return;
    useScene.getState().updateFurniture(item.id, { rotation: normR }, { history: false });
  };
  const up = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    drag.current = null;
    setDragging(false);
    (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
    setTimeout(() => useRuntime.getState().setDragging3D(false), 0);
  };
  const st = useScene.getState();
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  const badgeScale = active ? 0.28 : 0.24;
  const deg = Math.round((normaliseAngle(item.rotation) * 180) / Math.PI) % 360;
  return (
    <>
      {/* beside the right side: clear of the front rotate icon handle */}
      <HeightHandle item={item} at={[width / 2 + 0.22, height / 2, 0]} maxElevation={Math.max(0, wallHeight - item.dims.height)} />
      <group position={[0, 0.02, 0]} userData={NO_EXPORT}>
        {/* invisible ring band: grab anywhere along the ring without blocking the furniture body */}
        <mesh
          rotation-x={-Math.PI / 2}
          material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerOver={() => setHover(true)}
          onPointerOut={() => setHover(false)}
        >
          <ringGeometry args={[Math.max(0.12, radius - 0.14), radius + 0.14, 48]} />
        </mesh>
        {/* sleek guide ring on the floor */}
        <mesh
          rotation-x={-Math.PI / 2}
          renderOrder={10}
          raycast={noRaycast}
          material={basicMaterial('#0058a3', { transparent: true, opacity: active ? 0.85 : 0.45, side: THREE.DoubleSide, depthTest: false, depthWrite: false })}
        >
          <ringGeometry args={[radius - (active ? 0.022 : 0.014), radius + (active ? 0.022 : 0.014), 64]} />
        </mesh>
        {/* camera-facing circular rotate icon handle at the item's front */}
        <sprite
          position={[0, 0.06, radius]}
          scale={[badgeScale, badgeScale, 1]}
          renderOrder={12}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerOver={() => setHover(true)}
          onPointerOut={() => setHover(false)}
        >
          <spriteMaterial map={badgeTex} transparent depthTest={false} depthWrite={false} />
        </sprite>
        {dragging && (
          <Html position={[0, 0.28, radius]} center pointerEvents="none" zIndexRange={[25, 0]}>
            <div className="rotate-angle-badge">{deg}°</div>
          </Html>
        )}
      </group>
      <Html position={[0, height + 0.3, 0]} center zIndexRange={[20, 0]}>
        <div className="item-actions" onPointerDown={stop} onClick={stop}>
          {showDims && (
            <EditableDims
              dims={item.dims}
              onCommit={(dims) => st.updateFurniture(item.id, { dims, scaleModel: true, fittedToModel: true })}
            />
          )}
          <EditableElevation
            elevation={item.elevation}
            maxElevation={Math.max(0, wallHeight - item.dims.height)}
            onCommit={(elevation) => st.updateFurniture(item.id, { elevation })}
          />
          <button title={t('item.rotateCcw')} aria-label={t('item.rotateCcw')} onClick={() => st.rotateFurniture(item.id, -Math.PI / 2)}>
            <RotateCcwIcon />
          </button>
          <button title={t('item.rotateCwKey')} aria-label={t('item.rotateCw')} onClick={() => st.rotateFurniture(item.id, Math.PI / 2)}>
            <RotateCwIcon />
          </button>
          <button title={t('item.duplicateKey')} aria-label={t('item.duplicate')} onClick={() => st.duplicateSelection()}>
            <DuplicateIcon />
          </button>
          <button title={t('item.deleteKey')} aria-label={t('item.delete')} className="danger" onClick={() => st.deleteSelection()}>
            <TrashIcon />
          </button>
        </div>
      </Html>
    </>
  );
}

const HEIGHT_STEP = 0.01; // 1 cm; Shift = free

/**
 * Up/down arrow beside the selected item: drag it to change the height above
 * the floor (wall cabinets, shelves, a TV on the wall…). Moves on a vertical
 * plane facing the camera through the item.
 */
function HeightHandle({ item, at, maxElevation }: { item: FurnitureItem; at: [number, number, number]; maxElevation: number }) {
  const drag = useRef<{ plane: THREE.Plane; y0: number; e0: number } | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!hover && !dragging) return;
    document.body.style.cursor = 'ns-resize';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover, dragging]);
  const hitY = (e: ThreeEvent<PointerEvent>, plane: THREE.Plane) => e.ray.intersectPlane(plane, _pointerHit)?.y ?? null;
  const down = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // vertical plane through the item, turned towards the camera
    const n = new THREE.Vector3().subVectors(e.camera.position, e.point).setY(0);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), e.point);
    const y0 = hitY(e, plane);
    if (y0 === null) return;
    useScene.getState().checkpoint();
    drag.current = { plane, y0, e0: item.elevation };
    setDragging(true);
    useRuntime.getState().setDragging3D(true);
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const y = hitY(e, d.plane);
    if (y === null) return;
    let el = d.e0 + (y - d.y0);
    if (!e.shiftKey) el = Math.round(el / HEIGHT_STEP) * HEIGHT_STEP;
    el = Math.min(Math.max(0, el), Math.max(maxElevation, d.e0));
    const rounded = Number(el.toFixed(3));
    if (rounded === item.elevation) return;
    useScene.getState().updateFurniture(item.id, { elevation: rounded }, { history: false });
  };
  const up = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    drag.current = null;
    setDragging(false);
    (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
    setTimeout(() => useRuntime.getState().setDragging3D(false), 0);
  };
  const on = hover || dragging;
  const color = on ? '#0a6fd1' : '#0058a3';
  const L = 0.34; // shaft length
  const shaftMat = basicMaterial(color, { depthTest: false });
  return (
    <group position={at} userData={NO_EXPORT}>
      {/* generous invisible grab volume */}
      <mesh
        scale={[0.09, L + 0.2, 0.09]}
        geometry={unitCylinder(12)}
        material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false })}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerOver={() => setHover(true)}
        onPointerOut={() => setHover(false)}
        onClick={(e) => e.stopPropagation()}
      />
      <group raycast={noRaycast} scale={on ? 1.15 : 1}>
        <mesh scale={[0.016, L, 0.016]} geometry={unitCylinder(12)} renderOrder={11} raycast={noRaycast} material={shaftMat} />
        {[1, -1].map((s) => (
          <mesh key={s} position={[0, (s * L) / 2, 0]} rotation-x={s > 0 ? 0 : Math.PI} renderOrder={11} raycast={noRaycast} material={shaftMat}>
            <coneGeometry args={[0.05, 0.1, 14]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function Cameras({ mode, onLockChange }: { mode: ViewMode; onLockChange: (v: boolean) => void }) {
  const { cx, cz, span, key } = useFitBounds();
  const dragging = useRuntime((s) => s.dragging3D);
  const size = useThree((s) => s.size);
  const zoom = Math.min(size.width, size.height) / (span * 1.3);

  if (mode === 'top') {
    return (
      <>
        <OrthographicCamera key={`top-${key}`} makeDefault position={[cx, 40, cz]} up={[0, 0, -1]} zoom={zoom} near={0.1} far={200} onUpdate={(c) => c.lookAt(cx, 0, cz)} />
        <OrbitControls key={`top-c-${key}`} makeDefault target={[cx, 0, cz]} enableRotate={false} enabled={!dragging} screenSpacePanning />
      </>
    );
  }
  if (mode === 'iso') {
    const d = span * 2;
    return (
      <>
        <OrthographicCamera key={`iso-${key}`} makeDefault position={[cx + d, d * 0.8165, cz + d]} zoom={zoom * 0.85} near={-100} far={500} onUpdate={(c) => c.lookAt(cx, 0, cz)} />
        <OrbitControls key={`iso-c-${key}`} makeDefault target={[cx, 0, cz]} enabled={!dragging} maxPolarAngle={Math.PI / 2.05} />
      </>
    );
  }
  if (mode === 'walk') {
    return <WalkControls key={key} onLockChange={onLockChange} />;
  }
  if (mode === 'tour') return <TourMode />;
  // distance that fits `span` in the narrower screen dimension
  const fov = 45;
  const aspect = size.width / Math.max(1, size.height);
  const dist = ((span * 0.75) / Math.tan((fov * Math.PI) / 360)) / Math.min(1, aspect);
  _camDir.set(0.55, 0.8, 1).normalize().multiplyScalar(dist);
  return (
    <>
      <PerspectiveCamera key={`persp-${key}`} makeDefault position={[cx + _camDir.x, _camDir.y, cz + _camDir.z]} fov={fov} near={0.05} far={300} />
      <OrbitControls key={`persp-c-${key}`} makeDefault target={[cx, 0.6, cz]} enabled={!dragging} maxPolarAngle={Math.PI / 2.02} minDistance={0.5} maxDistance={80} />
    </>
  );
}

/**
 * Catalogue sizes are sometimes wrong (a 205 cm day-bed listed as 87×50), so
 * the plan footprint is smaller than the model and the model pokes through
 * walls. The first time a model loads noticeably larger than its item, grow
 * the item to the model's size; the wall check then moves it clear. Done once
 * per item, so a size the user sets afterwards is kept.
 */
const MODEL_FIT_TOLERANCE = 0.05;
function fitDimsToModel(id: string, m: { width: number; depth: number; height: number }) {
  const f = useScene.getState().scene.furniture.find((x) => x.id === id);
  if (!f || f.fittedToModel || f.source !== 'ikea') return;
  const { dims } = f;
  if (m.width <= dims.width + MODEL_FIT_TOLERANCE && m.depth <= dims.depth + MODEL_FIT_TOLERANCE) return;
  const round = (v: number) => Math.round(v * 100) / 100;
  useScene.getState().updateFurniture(
    id,
    { dims: { width: round(Math.max(dims.width, m.width)), depth: round(Math.max(dims.depth, m.depth)), height: round(Math.max(dims.height, m.height)) }, fittedToModel: true },
    { history: false },
  );
}

/** Chrome blocks re-locking the pointer for ~1 s after the user presses Esc. */
const RELOCK_COOLDOWN_MS = 1300;

function WalkControls({ onLockChange }: { onLockChange: (v: boolean) => void }) {
  const keys = useRef<Record<string, boolean>>({});
  const camRef = useRef<THREE.PerspectiveCamera>(null);
  const invalidate = useThree((s) => s.invalidate);

  const walkEntry = useScene((s) => s.scene.settings.walkEntry);
  // enter through the chosen door, looking into the room. Placed on mount and
  // when the entry changes — not via a position prop, so editing the scene
  // never teleports the walker.
  useEffect(() => {
    const cam = camRef.current;
    if (!cam) return;
    const { walls, openings, furniture, settings } = useScene.getState().scene;
    const { position: p, facing: f } = walkStart(walls, openings, furniture, settings.wallHeight, WALK_RADIUS, walkEntryOf(walkEntry));
    cam.position.set(p.x, EYE_HEIGHT, p.y);
    cam.lookAt(p.x + f.x, EYE_HEIGHT, p.y + f.y);
    invalidate();
  }, [walkEntry, invalidate]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, select, textarea')) return;
      keys.current[e.code] = true;
      if (/^(Key[WASD]|Arrow\w+)$/.test(e.code)) invalidate();
    };
    const up = (e: KeyboardEvent) => (keys.current[e.code] = false);
    const clear = () => (keys.current = {});
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    };
  }, [invalidate]);
  useEffect(() => () => onLockChange(false), [onLockChange]);

  // Click the view to look around. After Esc, Chrome refuses a new lock for
  // about a second; asking anyway logs an error and rejects the promise
  // uncaught, so clicks in that window are skipped and any refusal is caught.
  const ctlRef = useRef<PointerLockControlsImpl>(null);
  const canvas = useThree((s) => s.gl.domElement);
  // drei rebuilds its controls when the default camera changes (our walk camera
  // mounting), so re-run with it to reach the current instance
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    // the element drei locks (r3f's event target, which wraps the canvas)
    const ctl = ctlRef.current;
    const target = ctl?.domElement ?? canvas;
    // three-stdlib logs every refusal as an error; a refused lock just leaves
    // the "click to look" hint up, so drop that listener
    if (ctl) document.removeEventListener('pointerlockerror', (ctl as unknown as { onPointerlockError: () => void }).onPointerlockError);
    let unlockedAt = -Infinity;
    const onChange = () => {
      if (!document.pointerLockElement) unlockedAt = performance.now();
    };
    const onClick = () => {
      const el = ctlRef.current?.domElement;
      if (!el || document.pointerLockElement === el) return;
      if (performance.now() - unlockedAt < RELOCK_COOLDOWN_MS) return;
      try {
        const req = el.requestPointerLock() as unknown as Promise<void> | undefined;
        req?.catch?.(() => {});
      } catch {
        /* refused: the hint still says to click, so the next click retries */
      }
    };
    document.addEventListener('pointerlockchange', onChange);
    target.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('pointerlockchange', onChange);
      target.removeEventListener('click', onClick);
    };
  }, [canvas, camera]);

  // wall pieces and furniture that block walking; doors leave a gap, window sills block
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  const furniture = useScene((s) => s.scene.furniture);
  const blockers = useMemo(
    () => [...walkBlockers(walls, openings, wallHeight), ...furnitureBlockers(furniture)],
    [walls, openings, wallHeight, furniture],
  );

  useFrame(({ invalidate: inv }, rawDt) => {
    const cam = camRef.current;
    if (!cam) return;
    const k = keys.current;
    const w = !!(k.KeyW || k.ArrowUp);
    const s = !!(k.KeyS || k.ArrowDown);
    const d = !!(k.KeyD || k.ArrowRight);
    const a = !!(k.KeyA || k.ArrowLeft);
    if (!w && !s && !d && !a) return;
    const dt = Math.min(rawDt, 0.05); // avoid huge jumps after a frame hitch
    const speed = k.ShiftLeft || k.ShiftRight ? 3 : 1.4;
    cam.getWorldDirection(_walkFwd);
    _walkFwd.y = 0;
    _walkFwd.normalize();
    _walkRight.crossVectors(_walkFwd, cam.up).normalize();
    _walkMove.set(0, 0, 0);
    if (w) _walkMove.add(_walkFwd);
    if (s) _walkMove.sub(_walkFwd);
    if (d) _walkMove.add(_walkRight);
    if (a) _walkMove.sub(_walkRight);
    if (_walkMove.lengthSq() > 0) {
      _walkMove.normalize().multiplyScalar(speed * dt);
      // sub-step so a fast step can never tunnel through a thin wall
      const steps = Math.max(1, Math.ceil(_walkMove.length() / (WALK_RADIUS / 2)));
      let p = { x: cam.position.x, y: cam.position.z };
      for (let i = 0; i < steps; i++) {
        p = resolveWalkPosition({ x: p.x + _walkMove.x / steps, y: p.y + _walkMove.z / steps }, WALK_RADIUS, blockers);
      }
      cam.position.set(p.x, EYE_HEIGHT, p.y);
    }
    inv();
  });
  return (
    <>
      <PerspectiveCamera key="walk" ref={camRef} makeDefault fov={70} near={0.05} far={200} />
      {/* no selector match: drei's own document-wide click → lock() is off; the
          canvas click below locks instead, safely */}
      <PointerLockControls
        ref={ctlRef}
        selector="#walk-no-auto-lock"
        onLock={() => onLockChange(true)}
        onUnlock={() => onLockChange(false)}
        onChange={() => invalidate()}
      />
    </>
  );
}

/** Lets the user choose which door first-person walking starts from. */
function WalkEntryPicker() {
  const t = useT();
  const openings = useScene((s) => s.scene.openings);
  const entry = useScene((s) => s.scene.settings.walkEntry);
  const doors = useMemo(() => openings.filter((o) => o.type === 'door'), [openings]);
  // unset (or a stale door) shows as the room centre, the default
  const value = entry === WALK_ENTRY_AUTO || doors.some((d) => d.id === entry) ? entry! : '';
  return (
    <label className="walk-entry" onPointerDown={(e) => e.stopPropagation()}>
      <span>{t('walk.entry')}</span>
      <select
        value={value}
        onChange={(e) => {
          useScene.getState().updateSettings({ walkEntry: e.target.value || undefined });
          e.target.blur();
        }}
      >
        <option value="">{t('walk.entryCentre')}</option>
        <option value={WALK_ENTRY_AUTO}>{t('walk.entryAuto')}</option>
        {doors.map((d, i) => (
          <option key={d.id} value={d.id}>{doorLabel(d, i)}</option>
        ))}
      </select>
    </label>
  );
}
