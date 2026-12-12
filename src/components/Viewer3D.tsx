import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { NO_EXPORT, setLiveView } from '../lib/exportGlb';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges, Html, OrbitControls, OrthographicCamera, PerspectiveCamera, PointerLockControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl, PointerLockControls as PointerLockControlsImpl } from 'three-stdlib';
import { pauseR3fEvents, startPlaneDrag } from '../lib/planeDrag';
import { fitInsideWalls, isInsideView, normaliseAngle, snapFurniture, useScene, type ViewMode } from '../store/sceneStore';
import { TourMode, TourOverlay } from './TourGuide';
import { useTour } from '../store/tourStore';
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
import { DEFAULT_FLOOR, floorDef, floorDetailMaps, floorTexture } from '../lib/floorMaterials';
import { onFurnitureTexturesLoaded, contactShadowMaterial, wallPlasterNormalMap } from '../lib/furnitureMaterials';
import { DEFAULT_WALL_COLOR } from '../lib/wallColors';
import { assignPictures, PAINTING_COUNT } from '../lib/paintingTexture';
import { Appliance3D } from './Appliance3D';
import { applianceDef, cabinetDoors, isFurnitureGroup, isFurnitureKind, shelfCount } from '../lib/appliances';
import { MATTRESS_TILE, mattressTexture } from '../lib/mattressTexture';
import { findBedDecks, hasLowerDeck, MATTRESS_THICKNESS, showsMattress, type BedDeck } from '../lib/bedMattress';
import { basicMaterial, doorSatinMaterial, stdMaterial, wallCreaseAoMaterial } from '../lib/sharedMaterials';
import { milledBox, mergeAndDispose, mergeBoxes, unitBox, unitCylinder, unitPlane } from '../lib/sharedGeometries';
import { editorBatches } from '../lib/editorBatches';
import { registerPerfTarget, shadowTelemetry } from '../lib/perfMonitor';
import { initKtx2Support } from '../lib/ktx2';
import { isFurnitureLocked, roomIndexAt, sceneRooms, type RoomMap } from '../lib/rooms';
import { roomShadowFit } from '../lib/roomShadow';
import { pointAt } from '../lib/tourRoute';
import { getDraggedFurniture, getDraggedOpeningStyle } from './dragData';
import { nearestWallHit, openingFromStyle, wallOpenings } from '../lib/openingStyles';
import { furnitureBlockers, resolveWalkPosition, walkBlockers } from '../lib/walkCollision';
import { doorLabel, walkEntryOf, walkStart, WALK_ENTRY_AUTO, WALK_RADIUS } from '../lib/walkStart';
import { DuplicateIcon, RotateCcwIcon, RotateCwIcon, TrashIcon } from './ActionIcons';
import { EditableDims, EditableElevation } from './EditableDims';
import { useT } from '../i18n';
import { useTheme, type Theme } from '../lib/theme';
import { FloorPlanContextMenu, type ContextMenuPos } from './FloorPlanContextMenu';
import { cacheDb } from '../lib/db';
import { buildFloorPbr, type FloorPbrSet } from '../render/floorPbr';
import { TourPass } from '../render/TourPass';
import { attachDaylight, bakeDaylight, daylightWindows, loadPaint, sunVector } from '../render/tourDaylight';
import { ceilingTriangles } from '../render/ceiling';
import {
  AdaptiveQualityGovernor,
  detectDeviceHints,
  resolveRenderQuality,
  stepDownQuality,
  type RenderQualityConfig,
  type ResolvedQualityTier,
} from '../lib/renderQuality';

const GROUND_COLOR = '#e3e0d8';
const FLOOR_NORMAL_SCALE = new THREE.Vector2(0.42, 0.42);
const WALL_NORMAL_SCALE = new THREE.Vector2(0.18, 0.18);
const EYE_HEIGHT = 1.6;
const EMPTY_OPENINGS: Opening[] = [];
const EMPTY_DECKS: BedDeck[] = [];
const noRaycast = () => null;
const bedDeckCache = new Map<string, BedDeck[]>();
const HDRI_URL = '/materials/hdri/overcast.hdr';
const NO_CONTACT_SHADOW_KINDS = new Set([
  'rug',
  'roundRug',
  'wallMirror',
  'bathMirrorRound',
  'bathMirrorLed',
  'bathMirrorArch',
  'mirrorCabinet',
  'pictureFrame',
  'galleryFrames',
  'wallClock',
  'wallSpot',
  'wallLamp',
  'wallPlant',
  'decorShelf',
  'macrame',
  'wallBaskets',
  'showerRail',
  'wallCabinet',
  'wallShelves',
  'ac',
  'hood',
  'tvWall',
  'cooktop',
  'kitchenSink',
  'kitchenSinkDouble',
  'kitchenFaucet',
]);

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
const CANVAS_GL = {
  antialias: true,
  powerPreference: 'high-performance' as const,
  toneMapping: THREE.ACESFilmicToneMapping,
  toneMappingExposure: 1,
  outputColorSpace: THREE.SRGBColorSpace,
};
const HIDDEN_HTML_STYLE: React.CSSProperties = { visibility: 'hidden', pointerEvents: 'none' };

const hdriCache = new Map<string, Promise<ArrayBuffer | null>>();
function fetchCachedHdri(url: string): Promise<ArrayBuffer | null> {
  if (typeof fetch === 'undefined') return Promise.resolve(null);
  let cachedHdriPromise = hdriCache.get(url);
  if (!cachedHdriPromise) {
    cachedHdriPromise = (async () => {
      try {
        const hit = await cacheDb.get(url).catch(() => undefined);
        if (hit && hit.data instanceof ArrayBuffer) return hit.data;
        const res = await fetch(url);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        cacheDb.put(url, buf).catch(() => undefined);
        return buf;
      } catch {
        return null;
      }
    })();
    hdriCache.set(url, cachedHdriPromise);
  }
  return cachedHdriPromise;
}

/**
 * Diffuse fill and reflections use one environment at a time.
 * Renders immediately with a fast procedural RoomEnvironment PMREM on frame 0,
 * then seamlessly upgrades to the bundled CC0 daylight overcast HDRI (cached in
 * IndexedDB) for photorealistic reflections on oak floors, glass, TVs & stone.
 */
function SceneEnvironment({ hdriEnabled, realistic, compact }: { hdriEnabled: boolean; realistic: boolean; compact: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    let cancelled = false;
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();

    const env = new RoomEnvironment();
    const prevShadows = gl.shadowMap.enabled;
    gl.shadowMap.enabled = false;
    let fallbackRt: THREE.WebGLRenderTarget;
    try {
      fallbackRt = pmrem.fromScene(env, 0.04);
    } finally {
      gl.shadowMap.enabled = prevShadows;
      env.dispose();
    }

    const prevEnv = scene.environment;
    const prevIntensity = scene.environmentIntensity;
    const prevRotY = scene.environmentRotation.y;

    const oldBackground = scene.background;
    const oldRotation = scene.backgroundRotation.y;
    const oldSky = scene.backgroundIntensity;
    let sky: THREE.Texture | null = null;
    scene.environment = fallbackRt.texture;
    scene.environmentIntensity = 0.23;
    scene.environmentRotation.y = Math.PI * 0.35;
    invalidate();

    let hdriRt: THREE.WebGLRenderTarget | null = null;
    if (hdriEnabled) {
      void fetchCachedHdri(realistic ? (compact ? '/tour/green_point_park_1k.hdr' : '/tour/sunny_vondelpark_2k.hdr') : HDRI_URL).then((buf) => {
        if (cancelled || !buf) return;
        try {
          const loader = new HDRLoader();
          const parsed = loader.parse(buf);
          const tex = new THREE.DataTexture(
            parsed.data,
            parsed.width,
            parsed.height,
            THREE.RGBAFormat,
            parsed.type,
          );
          tex.flipY = parsed.flipY ?? true;
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.colorSpace = THREE.LinearSRGBColorSpace;
          tex.magFilter = THREE.LinearFilter;
          tex.minFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          tex.needsUpdate = true;

          const shadowsBefore = gl.shadowMap.enabled;
          gl.shadowMap.enabled = false;
          try {
            hdriRt = pmrem.fromEquirectangular(tex);
          } finally {
            gl.shadowMap.enabled = shadowsBefore;
            if (!realistic || !hdriRt) tex.dispose();
          }
          scene.environment = hdriRt.texture;
          if (realistic) {
            sky = tex;
            scene.background = tex;
            scene.backgroundIntensity = compact ? 2.8 : 7.4;
            scene.backgroundRotation.y = -2.35;
            scene.environmentIntensity = 0.18;
          }
          fallbackRt.dispose();
          invalidate();
        } catch {
          /* keep procedural RoomEnvironment fallback */
        }
      });
    }

    return () => {
      cancelled = true;
      if (sky) {
        if (scene.background === sky) scene.background = oldBackground;
        scene.backgroundIntensity = oldSky;
        scene.backgroundRotation.y = oldRotation;
        sky.dispose();
      }
      scene.environment = prevEnv;
      scene.environmentIntensity = prevIntensity;
      scene.environmentRotation.y = prevRotY;
      if (!hdriRt) fallbackRt.dispose();
      hdriRt?.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, hdriEnabled, realistic, compact, invalidate]);

  return null;
}

/** Watchdog that steps down auto quality one tier if sustained interactive FPS drops below 26 FPS. */
function AdaptiveQualityMonitor({
  active,
  tier,
  onStepDown,
  onScale,
}: {
  active: boolean;
  tier: ResolvedQualityTier;
  onStepDown: (next: ResolvedQualityTier) => void;
  onScale?: React.Dispatch<React.SetStateAction<number>>;
}) {
  const samples = useRef({ time: 0, count: 0 });
  const gov = useMemo(() => new AdaptiveQualityGovernor(26, 3500), []);
  useEffect(() => {
    gov.reset();
    samples.current = { time: 0, count: 0 };
  }, [active, tier, onScale, gov]);
  useFrame((_, dt) => {
    if (onScale && dt > 0 && dt < 0.25) {
      const window = samples.current;
      window.time += dt;
      window.count++;
      if (window.time >= 2.5) {
        const fps = window.count / window.time;
        if (fps < 32) onScale(s => Math.max(0.65, s - 0.12));
        if (fps > 52) onScale(s => Math.min(1, s + 0.06));
        window.time = window.count = 0;
      }
    }
    if (!active || tier === 'low') return;
    if (gov.record(performance.now())) {
      onStepDown(stepDownQuality(tier));
    }
  });
  return null;
}

let skyDomeTex: THREE.CanvasTexture | null = null;
function getExteriorSkyTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (skyDomeTex) return skyDomeTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g) return null;
  // Soft Scandinavian daylight sky gradient (zenith soft blue → luminous warm horizon → soft ground)
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0.0, '#78a8dc');
  grad.addColorStop(0.28, '#b6d2ee');
  grad.addColorStop(0.46, '#edf3f8');
  grad.addColorStop(0.51, '#fff8ed');
  grad.addColorStop(0.56, '#e7e1d6');
  grad.addColorStop(1.0, '#d2cbc0');
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  skyDomeTex = new THREE.CanvasTexture(c);
  skyDomeTex.colorSpace = THREE.SRGBColorSpace;
  skyDomeTex.needsUpdate = true;
  return skyDomeTex;
}

/** Soft natural daylight sky backdrop outside windows during interior Walk / Tour views. */
const ExteriorSkyDome = memo(function ExteriorSkyDome() {
  const { cx, cz, span } = useBounds();
  const radius = Math.max(36, span * 3.2);
  const mat = useMemo(() => {
    const map = getExteriorSkyTexture();
    return new THREE.MeshBasicMaterial({
      ...(map ? { map } : { color: '#dce9f7' }),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
  }, []);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh position={[cx, 0, cz]} material={mat} raycast={noRaycast} userData={DECOR_NO_EXPORT}>
      <sphereGeometry args={[radius, 24, 16]} />
    </mesh>
  );
});

/** Matte-white architectural ceiling & subtle recessed ceiling downlights shown only in indoor Walk / Tour views. */
const InteriorCeiling = memo(function InteriorCeiling({ mask, realistic }: { mask: FloorMask | null; realistic: boolean }) {
  const height = useScene((s) => s.scene.settings.wallHeight);
  const walls = useScene((s) => s.scene.walls);
  const roomsMeta = useScene((s) => s.scene.rooms);
  const rooms = useMemo(() => sceneRooms({ walls, rooms: roomsMeta })?.rooms ?? [], [walls, roomsMeta]);

  const ceilingGeo = useMemo(() => {
    if (!mask) return null;
    const { position, normal } = ceilingTriangles(mask, height);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    return geo;
  }, [mask, height]);
  useEffect(() => () => ceilingGeo?.dispose(), [ceilingGeo]);

  if (!ceilingGeo) return null;
  const ceilMat = stdMaterial('#f6f4ef', 0.92, 0);
  const bezelMat = stdMaterial('#e5e3de', 0.45, 0.15);
  const glowMat = stdMaterial('#fffbf2', 0.25, 0, { emissive: '#fff4df', emissiveIntensity: 0.9 });

  return (
    <group userData={DECOR_NO_EXPORT}>
      <mesh geometry={ceilingGeo} castShadow={realistic} receiveShadow material={ceilMat} raycast={noRaycast} />
      {rooms.map((r) => (
        <group key={r.index} position={[r.centre.x, height - 0.005, r.centre.y]}>
          <mesh scale={[0.11, 0.006, 0.11]} geometry={unitCylinder(20)} material={bezelMat} raycast={noRaycast} />
          <mesh position={[0, -0.003, 0]} scale={[0.085, 0.004, 0.085]} geometry={unitCylinder(20)} material={glowMat} raycast={noRaycast} />
        </group>
      ))}
    </group>
  );
});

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
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const change = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);
  const immersiveTour = useTour((s) => s.immersive);
  const theme = useTheme();
  const qualityPref = usePrefs((s) => s.renderQuality);
  const [runtimeStepDown, setRuntimeStepDown] = useState<ResolvedQualityTier | null>(null);
  const deviceHints = useMemo(() => detectDeviceHints(), []);
  useEffect(() => {
    setRuntimeStepDown(null);
  }, [qualityPref, viewMode]);
  const quality = useMemo<RenderQualityConfig>(
    () => resolveRenderQuality(qualityPref, deviceHints, viewMode === 'tour' ? runtimeStepDown : null),
    [qualityPref, deviceHints, runtimeStepDown, viewMode],
  );
  const insideView = isInsideView(viewMode);
  const [override, setOverride] = useState<boolean | null>(null);
  useEffect(() => { if (viewMode !== 'tour') setOverride(null); }, [viewMode]);
  const realistic = viewMode === 'tour' && (override ?? (quality.tier !== 'low' && !deviceHints.mobile));

  const [scale, setScale] = useState(1);
  useEffect(() => { setScale(1); }, [realistic, qualityPref]);
  const dpr = realistic ? Math.min(window.devicePixelRatio || 1, quality.tier === 'high' ? 1.4 : 1) * scale : quality.dpr;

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
        frameloop={studioOpen || hidden ? 'never' : 'demand'}
        shadows="percentage"
        dpr={dpr}
        gl={CANVAS_GL}
        onPointerMissed={(e) => {
          if (e.button === 0 && !useRuntime.getState().dragging3D) select(null);
        }}
      >
        <ThemeBackground theme={theme} />
        <SceneEnvironment compact={realistic && quality.tier !== 'high'} realistic={realistic} hdriEnabled={quality.hdriEnvironment} />
        <hemisphereLight args={[insideView ? '#fff2dc' : '#fbfcff', '#cfc6b8', realistic ? 0.38 : insideView ? 0.59 : 0.48]} />
        <ShadowRig realistic={realistic} shadowMapSize={quality.shadowMapSize} shadowRadius={quality.shadowRadius} />
        <AdaptiveQualityMonitor onScale={realistic ? setScale : undefined} active={qualityPref === 'auto' && viewMode === 'tour'} tier={quality.tier} onStepDown={setRuntimeStepDown} />
        <ThreeBridge target={three} />
        <SceneContent realistic={realistic} ghost={ghost} quality={quality} insideView={insideView} />
        {furnitureGhost && <FurnitureGhost item={furnitureGhost} />}
        {realistic && <TourPass tier={quality.tier} />}
        <FlashBox />
        <PickedBoxes />
        <Cameras realistic={realistic} mode={viewMode} onLockChange={setLocked} />
      </Canvas>
      {viewMode === 'walk' && (
        <div className="walk-hint">{locked ? t('walk.hintLocked') : t('walk.hintClick')}</div>
      )}
      {viewMode === 'walk' && !locked && (
        <WalkEntryPicker />
      )}
      {viewMode === 'tour' && <TourOverlay realistic={realistic} toggleRendering={() => setOverride(!realistic)} />}
      {viewMode === 'tour' && !immersiveTour && <WalkEntryPicker />}
      {ctxMenu && <FloorPlanContextMenu pos={ctxMenu} onClose={closeCtxMenu} />}
    </div>
  );
});

/** the items of a box-selection in the 2D plan: a blue outline around each */
function PickedBoxes() {
  const hasPicked = useScene((s) => s.picked.length > 0);
  if (!hasPicked) return null;
  return <PickedBoxesInner />;
}

function PickedBoxesInner() {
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
  const active = useFlash((s) => s.id !== null);
  if (!active) return null;
  return <FlashBoxInner />;
}

function FlashBoxInner() {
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
function ShadowRig({ shadowMapSize, shadowRadius, realistic }: { shadowMapSize: number; shadowRadius: number; realistic: boolean }) {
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
  // On a realistic tour, fit the shadow to the room the guide is in: a frustum
  // over the whole home leaves ~1 cm shadow texels that stair-step up close.
  // The selector returns the room index, so a re-fit happens only on a change.
  const tourRoom = useTour((s) => {
    if (!realistic || viewMode !== 'tour' || !s.plan) return -1;
    const map = sceneRooms(useScene.getState().scene);
    return map ? roomIndexAt(map, pointAt(s.plan, s.progress * s.plan.length).p) : -1;
  });
  const fit = useMemo(() => {
    const map = tourRoom >= 0 ? sceneRooms(useScene.getState().scene) : null;
    const room = map ? roomShadowFit(map, tourRoom, wallHeight) : null;
    const home = { cx, cz, half: Math.max(4, span * 0.68 + 1.2) };
    return room && room.half < home.half ? room : home;
  }, [tourRoom, walls, wallHeight, cx, cz, span]);

  const sun = useMemo(() => realistic ? sunVector(daylightWindows({ walls, openings })) : null, [walls, openings, realistic]);
  // Enable on-demand shadow map caching
  useEffect(() => {
    const prev = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    shadowTelemetry.size = shadowMapSize;
    shadowTelemetry.reset();
    invalidate();
    return () => {
      gl.shadowMap.autoUpdate = prev;
    };
  }, [gl, shadowMapSize, invalidate]);

  // Fit the directional light & shadow frustum tightly around the room bounds
  useLayoutEffect(() => {
    const light = lightRef.current;
    const tgt = targetRef.current;
    if (!light || !tgt) return;
    tgt.position.set(fit.cx, 0, fit.cz);
    tgt.updateMatrixWorld();
    light.target = tgt;
    const half = fit.half;
    // Warm architectural sunlight angled so daylight streams across floors & walls
    if (sun) light.position.copy(tgt.position).addScaledVector(sun, Math.max(12, span * 1.25));
    else light.position.set(fit.cx + Math.max(6, span * 0.6), Math.max(8.5, span * 0.76), fit.cz - Math.max(5.5, span * 0.55));
    const cam = light.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 0.5;
    cam.far = Math.max(40, span * 3.5);
    cam.updateProjectionMatrix();
    if (light.shadow.mapSize.width !== shadowMapSize) {
      light.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    light.shadow.radius = shadowRadius;
    shadowTelemetry.size = shadowMapSize;
    shadowTelemetry.markDirty(gl);
    invalidate();
  }, [fit, span, shadowMapSize, shadowRadius, gl, invalidate, sun]);

  // Rebuild shadow map synchronously before paint whenever geometry / layout / cutaway changes
  // so shadows stay locked to dragged items with zero 1-frame lag flicker.
  useLayoutEffect(() => {
    shadowTelemetry.markDirty(gl);
    invalidate();
  }, [walls, openings, furniture, wallHeight, viewMode, frontWalls, gl, invalidate]);

  return (
    <>
      <object3D ref={targetRef} position={[cx, 0, cz]} userData={NO_EXPORT} />
      <directionalLight
        ref={lightRef}
        position={[cx + 6, 9, cz - 5.5]}
        intensity={realistic ? 4.7 : 1.65}
        color={realistic ? '#fff0d6' : '#fffaf2'}
        castShadow
        shadow-radius={shadowRadius}
        shadow-bias={-0.00025}
        shadow-normalBias={realistic ? 0.008 : 0.018}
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

function SceneContent({
  realistic,
  ghost,
  quality,
  insideView,
}: {
  realistic: boolean;
  ghost: Opening | null;
  quality: RenderQualityConfig;
  insideView: boolean;
}) {
  const walls = useScene((s) => s.scene.walls);
  const openings = useScene((s) => s.scene.openings);
  const furniture = useScene((s) => s.scene.furniture);
  const background = useScene((s) => s.scene.background);
  const height = useScene((s) => s.scene.settings.wallHeight);
  const selection = useScene((s) => s.selection);
  const collisions = useScene((s) => s.collisions);
  // the guided tour is for looking, not editing: no collision outlines (they flicker against the floor)
  const touring = useScene((s) => s.viewMode === 'tour');
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const renderer = useThree(s => s.gl);
  useEffect(() => {
    if (realistic) return loadPaint(scene, renderer, invalidate);
  }, [scene, renderer, walls, realistic, invalidate]);
  const batches = useRef<ReturnType<typeof editorBatches> | null>(null);
  useLayoutEffect(() => {
    const current = editorBatches(scene);
    batches.current = current;
    const unsubscribe = onFurnitureTexturesLoaded(invalidate);
    return () => {
      unsubscribe();
      current.dispose();
      batches.current = null;
    };
  }, [scene, invalidate]);
  useLayoutEffect(() => {
    // Avoid compiling a second set of instanced shaders for small rooms.
    batches.current?.update(furniture.length >= 32);
  });
  useLayoutEffect(() => {
    if (!realistic) return;
    const release = attachDaylight(scene, bakeDaylight(useScene.getState().scene));
    invalidate();
    return release;
  }, [realistic, scene, walls, height, openings, furniture, quality, invalidate]);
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
      {(!realistic || !mask) && <Floor showGrid={!insideView && !mask} />}
      {insideView && !realistic && <ExteriorSkyDome />}
      <RoomFloor realistic={realistic} mask={mask} pbrSize={quality.floorPbrSize} anisotropy={quality.anisotropy} />
      {insideView && <InteriorCeiling realistic={realistic} mask={mask} />}
      <RoomHighlight3D />
      <LockedRooms3D />
      {background?.visible && !insideView && <FloorPlanImage bg={background} />}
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
          curtainSegments={quality.curtainSegments}
          realistic={realistic}
          showWallAo={!realistic && quality.contactShadows}
        />
      ))}
      {furniture.map((f) => (
        <Furniture3D
          key={f.id}
          item={f}
          selected={selection?.kind === 'furniture' && selection.id === f.id}
          colliding={!touring && !!collisions[f.id]}
          contactShadow={!realistic && quality.contactShadows}
        />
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

/** neutral ground around the building, with a metre grid in editing views */
const Floor = memo(function Floor({ showGrid = true }: { showGrid?: boolean }) {
  const { cx, cz, span } = useBounds();
  const size = span + 18;
  return (
    <group userData={FLOOR_USER_DATA}>
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.006, cz]} scale={[size, size, 1]} geometry={unitPlane()} receiveShadow material={stdMaterial(GROUND_COLOR, 0.95)} />
      {showGrid && <gridHelper args={[span + 6, Math.round((span + 6) * 2), '#c9c4b8', '#d6d2c8']} position={[cx, -0.002, cz]} />}
    </group>
  );
});

/**
 * The chosen floor finish, laid only where the walls enclose the plan.
 * Renders immediately with procedural maps, then upgrades in place to true-scale
 * CC0 European oak plank / stone PBR maps (`render/floorPbr.ts`, 19 cm wide planks
 * over a 3.8 m seamless tile) with realistic clearcoat reflections and bevel seams.
 */
const RoomFloor = memo(function RoomFloor({
  realistic,
  mask,
  pbrSize,
  anisotropy,
}: {
  mask: FloorMask | null;
  realistic: boolean;
  pbrSize: 1024 | 2048;
  anisotropy: number;
}) {
  const materialId = useScene((s) => s.scene.settings.floorMaterial ?? DEFAULT_FLOOR);
  const invalidate = useThree((s) => s.invalidate);
  const [pbrSet, setPbrSet] = useState<{ id: string; size: number; data: FloorPbrSet | null }>({ id: '', size: 0, data: null });

  useEffect(() => {
    let cancelled = false;
    void buildFloorPbr(materialId, pbrSize).then((data) => {
      if (cancelled) return;
      setPbrSet({ id: materialId, size: pbrSize, data });
      invalidate();
    });
    return () => {
      cancelled = true;
    };
  }, [materialId, pbrSize, invalidate]);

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

  const activePbr = pbrSet.id === materialId && pbrSet.size === pbrSize ? pbrSet.data : null;

  const maps = useMemo(() => {
    if (!mask) return null;
    const w = mask.cols * mask.res;
    const h = mask.rows * mask.res;
    if (activePbr) {
      const rx = w / activePbr.tileSize;
      const ry = h / activePbr.tileSize;
      const map = activePbr.map.clone();
      map.repeat.set(rx, ry);
      map.anisotropy = anisotropy;
      map.needsUpdate = true;
      const normalMap = activePbr.normalMap.clone();
      normalMap.repeat.set(rx, ry);
      normalMap.anisotropy = anisotropy;
      normalMap.needsUpdate = true;
      const roughnessMap = activePbr.roughnessMap.clone();
      roughnessMap.repeat.set(rx, ry);
      roughnessMap.anisotropy = anisotropy;
      roughnessMap.needsUpdate = true;
      return {
        map,
        normalMap,
        roughnessMap,
        normalScale: new THREE.Vector2(activePbr.normalScale * 0.72, activePbr.normalScale * 0.72),
        clearcoat: activePbr.clearcoat,
        clearcoatRoughness: activePbr.clearcoatRoughness,
      };
    }
    const def = floorDef(materialId);
    const rx = w / def.size;
    const ry = h / def.size;
    const map = floorTexture(def.id).clone();
    map.repeat.set(rx, ry);
    map.anisotropy = anisotropy;
    map.needsUpdate = true;
    const detail = floorDetailMaps(def.id);
    const normalMap = detail.normalMap.clone();
    normalMap.repeat.set(rx, ry);
    normalMap.anisotropy = anisotropy;
    normalMap.needsUpdate = true;
    const roughnessMap = detail.roughnessMap.clone();
    roughnessMap.repeat.set(rx, ry);
    roughnessMap.anisotropy = anisotropy;
    roughnessMap.needsUpdate = true;
    return {
      map,
      normalMap,
      roughnessMap,
      normalScale: FLOOR_NORMAL_SCALE,
      clearcoat: 0.12,
      clearcoatRoughness: 0.34,
    };
  }, [mask, materialId, activePbr, anisotropy]);

  useEffect(() => () => alpha?.dispose(), [alpha]);
  useEffect(
    () => () => {
      maps?.map.dispose();
      maps?.normalMap.dispose();
      maps?.roughnessMap.dispose();
    },
    [maps],
  );
  if (!mask || !alpha || !maps) return null;
  const w = mask.cols * mask.res;
  const h = mask.rows * mask.res;
  return (
    <mesh name="room-floor" userData={{ floorMaterial: materialId }} rotation-x={-Math.PI / 2} position={[mask.x + w / 2, 0.002, mask.y + h / 2]} receiveShadow raycast={noRaycast}>
      <planeGeometry args={[w, h]} />
      <meshPhysicalMaterial
        map={maps.map}
        normalMap={maps.normalMap}
        normalScale={maps.normalScale}
        roughnessMap={maps.roughnessMap}
        aoMap={realistic && activePbr ? maps.roughnessMap : null}
        aoMapIntensity={0.55}
        roughness={1}
        metalness={0}
        clearcoat={realistic ? maps.clearcoat * 0.62 : maps.clearcoat}
        clearcoatRoughness={maps.clearcoatRoughness}
        envMapIntensity={1.08}
        alphaMap={alpha}
        alphaTest={0.5}
      />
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
    <mesh rotation-x={-Math.PI / 2} position={[mask.x + w / 2, 0.009, mask.y + h / 2]} raycast={noRaycast} renderOrder={1} userData={NO_EXPORT}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial color="#2f86d6" alphaMap={tex} transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}

/** a lock badge flat on the floor in the middle of every locked room (never hidden by what stands there) */
function LockedRooms3D() {
  const editingView = useScene((s) => s.viewMode !== 'tour' && s.viewMode !== 'walk');
  const walls = useScene((s) => s.scene.walls);
  const meta = useScene((s) => s.scene.rooms);
  const rooms = useMemo(() => (meta?.some((m) => m.locked) ? sceneRooms({ walls, rooms: meta })?.rooms.filter((r) => r.locked) ?? [] : []), [walls, meta]);
  if (!editingView || !rooms.length) return null;
  const tex = lockTexture();
  return (
    <>
      {rooms.map((r) => {
        const size = Math.max(0.3, Math.min(0.5, Math.sqrt(r.area) * 0.1));
        return (
          // drawn over the rug and furniture standing on that spot, so it always shows
          <mesh key={r.index} rotation-x={-Math.PI / 2} position={[r.centre.x, 0.02, r.centre.y]} raycast={noRaycast} renderOrder={10} userData={NO_EXPORT}>
            <planeGeometry args={[size, size]} />
            <meshBasicMaterial map={tex} transparent opacity={0.85} depthWrite={false} depthTest={false} toneMapped={false} />
          </mesh>
        );
      })}
    </>
  );
}

let lockTex: THREE.CanvasTexture | null = null;
/** an amber padlock with a light rim, on a transparent ground */
function lockTexture() {
  if (lockTex) return lockTex;
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  // just the padlock, no backing square; a thin light rim keeps it readable on
  // dark floors as well as pale ones, and the keyhole is cut through
  const lock = (col: string, grow: number) => {
    g.strokeStyle = col;
    g.fillStyle = col;
    g.lineWidth = 12 + grow * 2;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.arc(64, 50, 20, Math.PI, 0);
    g.lineTo(84, 60);
    g.moveTo(44, 50);
    g.lineTo(44, 60);
    g.stroke();
    g.beginPath();
    g.roundRect(30 - grow, 58 - grow, 68 + grow * 2, 50 + grow * 2, 9 + grow);
    g.fill();
  };
  lock('#ffffff', 5);
  lock('#e8961c', 0);
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(64, 79, 7, 0, Math.PI * 2);
  g.fill();
  g.fillRect(61, 79, 6, 15);
  g.globalCompositeOperation = 'source-over';
  lockTex = new THREE.CanvasTexture(c);
  lockTex.colorSpace = THREE.SRGBColorSpace;
  lockTex.anisotropy = 4;
  return lockTex;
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
    <mesh rotation-x={-Math.PI / 2} position={[bg.x + w / 2, 0.005, bg.y + h / 2]} raycast={noRaycast} userData={NO_EXPORT}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={tex} transparent opacity={bg.opacity * 0.6} depthWrite={false} />
    </mesh>
  );
}

const CUTAWAY_SCALE = 0.12;

function buildWallFloorAoGeometry(segs: readonly { from: number; to: number; bottom: number; top: number }[], wallThickness: number): THREE.BufferGeometry | null {
  const floorSegs = segs.filter((s) => s.bottom <= 0.01 && s.top >= 0.2 && s.to - s.from > 0.04);
  if (!floorSegs.length) return null;
  const aoW = 0.22;
  const y = 0.0045;
  const halfT = wallThickness / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (const s of floorSegs) {
    const x0 = s.from;
    const x1 = s.to;
    // +Z side strip
    positions.push(x0, y, halfT, x1, y, halfT, x1, y, halfT + aoW, x0, y, halfT + aoW);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    base += 4;
    // -Z side strip
    positions.push(x0, y, -halfT, x1, y, -halfT, x1, y, -halfT - aoW, x0, y, -halfT - aoW);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWallCeilingAoGeometry(
  segs: readonly { from: number; to: number; bottom: number; top: number }[],
  wallHeight: number,
  wallThickness: number,
): THREE.BufferGeometry | null {
  const topSegs = segs.filter((s) => Math.abs(s.top - wallHeight) < 0.02 && s.to - s.from > 0.04);
  if (!topSegs.length) return null;
  const aoH = 0.24;
  const zOff = wallThickness / 2 + 0.002;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (const s of topSegs) {
    const x0 = s.from;
    const x1 = s.to;
    const yTop = s.top;
    const yBot = Math.max(s.bottom, yTop - aoH);
    // +Z wall face (facing +Z)
    positions.push(x0, yTop, zOff, x1, yTop, zOff, x1, yBot, zOff, x0, yBot, zOff);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    base += 4;
    // -Z wall face (facing -Z)
    positions.push(x0, yTop, -zOff, x1, yTop, -zOff, x1, yBot, -zOff, x0, yBot, -zOff);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const Wall3D = memo(function Wall3D({
  wall,
  height,
  openings,
  selected,
  selectedOpening,
  ghost,
  outdoors,
  planCentre,
  curtainSegments = 20,
  realistic,
  showWallAo = true,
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
  curtainSegments?: number;
  realistic: boolean;
  showWallAo?: boolean;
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
    [segs, wall.thickness, realistic],
  );
  useLayoutEffect(() => {
    if (!realistic) return;
    const { position, normal, uv } = wallGeo.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, normal.getX(i) ? position.getZ(i) : position.getX(i),
        normal.getY(i) ? position.getZ(i) : position.getY(i));
    }
    uv.needsUpdate = true;
  }, [wallGeo, realistic]);
  // Architectural baseboard / skirting along floor-touching segments (1 merged draw call per wall)
  const baseboardGeo = useMemo(() => {
    const floorSegs = segs.filter((s) => s.bottom <= 0.01 && s.top >= 0.15 && s.to - s.from > 0.03);
    if (!floorSegs.length) return null;
    if (realistic) return mergeAndDispose(floorSegs.map(s =>
      milledBox(s.to - s.from, 0.08, wall.thickness + 0.018, 0.003)
        .translate((s.from + s.to) / 2, 0.04, 0)));
    return mergeBoxes(
      floorSegs.map((s) => ({
        p: [(s.from + s.to) / 2, 0.04, 0] as [number, number, number],
        s: [s.to - s.from, 0.08, wall.thickness + 0.014] as [number, number, number],
      })),
    );
  }, [segs, wall.thickness, realistic]);
  // Soft floor-wall ambient occlusion crease along both faces of solid walls
  const wallAoGeo = useMemo(
    () => (showWallAo ? buildWallFloorAoGeometry(segs, wall.thickness) : null),
    [segs, wall.thickness, showWallAo],
  );
  // Subtle wall-ceiling ambient occlusion crease shown during interior views
  const ceilAoGeo = useMemo(
    () => (showWallAo && isInsideView(viewMode) ? buildWallCeilingAoGeometry(segs, height, wall.thickness) : null),
    [segs, height, wall.thickness, showWallAo, viewMode],
  );
  useEffect(() => () => wallGeo.dispose(), [wallGeo]);
  useEffect(() => () => baseboardGeo?.dispose(), [baseboardGeo]);
  useEffect(() => () => wallAoGeo?.dispose(), [wallAoGeo]);
  useEffect(() => () => ceilAoGeo?.dispose(), [ceilAoGeo]);
  const angle = wallAngle(wall);
  const ref = useRef<THREE.Group>(null);
  const segsRef = useRef<THREE.Group>(null);
  const trimRef = useRef<THREE.Group>(null);
  const openingsRef = useRef<THREE.Group>(null);
  // one material per wall so it can fade as a whole (shares 1 subtle plaster micro-normal map)
  const material = useMemo(() => {
    const nMap = wallPlasterNormalMap();
    return new THREE.MeshStandardMaterial({
      name: 'wall-paint',
      roughness: 0.88,
      metalness: 0,
      envMapIntensity: 0.65,
      ...(nMap ? { normalMap: nMap, normalScale: WALL_NORMAL_SCALE } : {}),
    });
  }, []);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    // keep the paint visible while selected; a blue glow marks the selection
    material.color.set(wallColor);
    if (realistic) material.color.multiply(new THREE.Color('#fffaf3'));
    material.emissive.set(selected ? '#1d6fc4' : '#000000');
    material.emissiveIntensity = selected ? 0.35 : 0;
    invalidate();
  }, [material, selected, wallColor, invalidate, realistic]);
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
  const frontRef = useRef(false);
  useFrame(({ camera, invalidate: inv }, delta) => {
    const grp = ref.current;
    if (!grp) return;
    let front = false;
    if (outward && !isInsideView(viewMode) && viewMode !== 'top' && frontWalls !== 'solid') {
      _wallToCam.copy(camera.position).sub(mid).setY(0);
      const d = _wallToCam.dot(outward);
      // Hysteresis band prevents rapid wall/opening pop-flicker when orbiting near grazing angles
      front = frontRef.current ? d > 0.12 : d > 0.28;
    }
    frontRef.current = front;
    // lowered mode: shrink; otherwise full height
    const targetScale = front && frontWalls === 'lowered' ? CUTAWAY_SCALE : 1;
    // transparent mode: fade (a selected wall stays a little more visible)
    const fade = front && frontWalls === 'transparent' ? (selected ? Math.max(0.4, seeThrough) : seeThrough) : 1;
    // the wall's own opacity and the all-walls slider cap the automatic fade
    const targetOpacity = realistic ? 1 : Math.min(fade, wall.opacity ?? 1, allWallsOpacity);

    const curScale = grp.scale.y;
    const curOpacity = material.opacity;
    const ease = realistic ? 1 : delta > 0 ? 1 - Math.exp(-14 * Math.min(delta, 0.05)) : 0.2;
    const nextScale = Math.abs(curScale - targetScale) < 0.005 ? targetScale : curScale + (targetScale - curScale) * ease;
    const nextOpacity = Math.abs(curOpacity - targetOpacity) < 0.01 ? targetOpacity : curOpacity + (targetOpacity - curOpacity) * ease;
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
    if (trimRef.current && trimRef.current.visible !== (!hidden && !see)) trimRef.current.visible = !hidden && !see;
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

  // Determine which wall-local Z face points indoors so curtains mount cleanly inside rooms
  const inwardZ: -1 | 0 | 1 = useMemo(() => {
    if (!outward) return 0;
    const localZx = -Math.sin(angle);
    const localZz = Math.cos(angle);
    const dot = outward.x * localZx + outward.z * localZz;
    if (Math.abs(dot) < 1e-3) return 0;
    return dot > 0 ? -1 : 1;
  }, [outward, angle]);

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
      <group ref={trimRef} userData={DECOR_NO_EXPORT}>
        {baseboardGeo && (
          <mesh geometry={baseboardGeo} receiveShadow material={doorSatinMaterial('#f2efe9', 0.42)} raycast={noRaycast} />
        )}
        {wallAoGeo && (
          <mesh geometry={wallAoGeo} material={wallCreaseAoMaterial(0.76)} renderOrder={1} raycast={noRaycast} />
        )}
        {ceilAoGeo && (
          <mesh geometry={ceilAoGeo} material={wallCreaseAoMaterial(0.42)} renderOrder={1} raycast={noRaycast} />
        )}
      </group>
      <group ref={openingsRef}>
        {openings.map((o) => (
          <Opening3D
            key={o.id}
            opening={o}
            wall={wall}
            selected={selectedOpening === o.id}
            inwardZ={inwardZ}
            curtainSegments={curtainSegments}
          />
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

const SelectionOutline = memo(function SelectionOutline({
  width,
  height,
  depth,
  color,
}: {
  width: number;
  height: number;
  depth: number;
  color: string;
}) {
  // Lift bottom 6 mm above the floor so the outline never z-fights with RoomFloor / Floor
  const h = Math.max(0.02, height);
  const args = useMemo<[number, number, number]>(() => [width + 0.012, h, depth + 0.012], [width, h, depth]);
  return (
    <mesh
      position={[0, h / 2 + 0.006, 0]}
      raycast={noRaycast}
      userData={NO_EXPORT}
      material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false })}
    >
      <boxGeometry args={args} />
      <Edges color={color} lineWidth={2} />
    </mesh>
  );
});

/** the painting a canvas print shows: frames in the room are dealt different paintings in a stable, random-looking order */
let pictureCache: { furniture: FurnitureItem[]; map: Map<string, number> } | null = null;
function pictureFor(furniture: FurnitureItem[], id: string): number {
  if (pictureCache?.furniture !== furniture) {
    const ids = furniture.filter((f) => f.source === 'appliance' && applianceDef(f.catalogId)?.kind === 'pictureFrame').map((f) => f.id);
    pictureCache = { furniture, map: assignPictures(ids, PAINTING_COUNT) };
  }
  return pictureCache.map.get(id) ?? 0;
}

const Furniture3D = memo(function Furniture3D({
  item,
  selected,
  colliding,
  contactShadow = true,
}: {
  item: FurnitureItem;
  selected: boolean;
  colliding: boolean;
  contactShadow?: boolean;
}) {
  const showDims = usePrefs((s) => s.showDimensions);
  const viewMode = useScene((s) => s.viewMode);
  const gl = useThree((s) => s.gl);
  const getThree = useThree((s) => s.get);
  const setEvents = useThree((s) => s.setEvents);
  const invalidate = useThree((s) => s.invalidate);
  const url = item.modelUrl && item.source === 'custom' ? item.modelUrl : null;
  const initialCached = useMemo(() => (url ? getCachedModel(url) : null), [url]);
  const [model, setModel] = useState<THREE.Group | null>(() => initialCached?.group ?? null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; depth: number; height: number } | null>(() => initialCached?.size ?? null);
  const cancelDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDragRef.current?.(), []);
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
  const picture = useScene((s) => (appliance?.kind === 'pictureFrame' ? pictureFor(s.scene.furniture, item.id) : 0));
  const perfKind = appliance?.group === 'plants' || appliance?.group === 'wallDecor' ? 'decor' : appliance && !isFurnitureGroup(appliance) ? 'appliances' : 'furniture';
  const userData = useMemo(() => ({ furnitureId: item.id, perfKind, catalogue: !!appliance }), [item.id, perfKind, appliance]);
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

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const st = useScene.getState();
    if (isFurnitureLocked(st.scene, item)) return;
    st.select({ kind: 'furniture', id: item.id });
    if (isInsideView(viewMode) || st.tool !== 'select') return;
    const p = e.ray.intersectPlane(plane, _pointerHit);
    if (!p) return;
    st.checkpoint();
    const dx = item.position.x - p.x;
    const dz = item.position.y - p.z;
    const itemId = item.id;
    const { camera } = getThree();
    cancelDragRef.current?.();
    cancelDragRef.current = startPlaneDrag({
      domElement: gl.domElement,
      camera,
      plane,
      setEvents,
      pointerId: e.pointerId,
      onMove: (hitPt) => {
        useScene.getState().dragFurniture(itemId, { x: hitPt.x + dx, y: hitPt.z + dz });
      },
      onEnd: () => {
        cancelDragRef.current = null;
      },
    });
  };

  const outline = colliding ? '#e4572e' : '#0058a3';
  // Floor-resting appliances, built-ins and custom models without FurnitureModels' own sculpted shadow get a soft grounded contact shadow
  const needsContactShadow =
    contactShadow &&
    item.elevation < 0.025 &&
    (!appliance || (!isFurnitureKind(appliance.kind) && !NO_CONTACT_SHADOW_KINDS.has(appliance.kind)));
  return (
    <group
      position={[item.position.x + (standoff?.x ?? 0), item.elevation, item.position.y + (standoff?.y ?? 0)]}
      rotation-y={-item.rotation}
      // Render Studio's material engine finds the item by this tag
      userData={userData}
      onPointerDown={onPointerDown}
      // walls select on click: keep this click from reaching a wall behind
      onClick={(e) => e.stopPropagation()}
    >
      {appliance ? (
        <Appliance3D kind={appliance.kind} dims={item.dims} color={item.color ?? appliance.color} doors={cabinetDoors(appliance, item.doors) ?? undefined} shelves={shelfCount(appliance, item.shelves) ?? undefined} chaise={item.chaise} hinge={item.hinge} picture={picture} />
      ) : model ? (
        <group scale={modelScale}>
          <primitive object={model} />
          {decks.map((d, i) => <Mattress key={i} deck={d} id={`${item.id}#mattress`} />)}
        </group>
      ) : (
        <mesh position={[0, height / 2, 0]} scale={[width, height, depth]} geometry={unitBox()} castShadow receiveShadow material={stdMaterial(item.color ?? '#c9b79c', 0.8)} />
      )}
      {needsContactShadow && (
        <mesh
          position={[0, 0.004, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[width + 0.22, depth + 0.22, 1]}
          geometry={unitPlane()}
          material={contactShadowMaterial(0.64)}
          raycast={noRaycast}
          userData={DECOR_NO_EXPORT}
        />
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
      {(selected || colliding) && <SelectionOutline width={width} height={height} depth={depth} color={outline} />}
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
 * Floating HTML action bar above the selected furniture item.
 * Memoized independently of `position` / `rotation` so dragging in 3D never
 * triggers synchronous ReactDOM root re-renders inside drei's `<Html>`, and
 * hidden while dragging so it never flickers or intercepts pointer movement.
 */
const FurnitureActionBar = memo(function FurnitureActionBar({
  itemId,
  dims,
  elevation,
  maxElevation,
  showDims,
  barY,
}: {
  itemId: string;
  dims: FurnitureItem['dims'];
  elevation: number;
  maxElevation: number;
  showDims: boolean;
  barY: number;
}) {
  const t = useT();
  const dragging3D = useRuntime((s) => s.dragging3D);
  const stop = useCallback((e: React.SyntheticEvent) => e.stopPropagation(), []);
  const pos = useMemo<[number, number, number]>(() => [0, barY, 0], [barY]);
  return (
    <Html position={pos} center zIndexRange={[20, 0]} style={dragging3D ? HIDDEN_HTML_STYLE : undefined}>
      <div className="item-actions" onPointerDown={stop} onClick={stop}>
        {showDims && (
          <EditableDims
            dims={dims}
            onCommit={(nextDims) => useScene.getState().updateFurniture(itemId, { dims: nextDims, scaleModel: true, fittedToModel: true })}
          />
        )}
        <EditableElevation
          elevation={elevation}
          maxElevation={maxElevation}
          onCommit={(nextEl) => useScene.getState().updateFurniture(itemId, { elevation: nextEl })}
        />
        <button title={t('item.rotateCcw')} aria-label={t('item.rotateCcw')} onClick={() => useScene.getState().rotateFurniture(itemId, -Math.PI / 2)}>
          <RotateCcwIcon />
        </button>
        <button title={t('item.rotateCwKey')} aria-label={t('item.rotateCw')} onClick={() => useScene.getState().rotateFurniture(itemId, Math.PI / 2)}>
          <RotateCwIcon />
        </button>
        <button title={t('item.duplicateKey')} aria-label={t('item.duplicate')} onClick={() => useScene.getState().duplicateSelection()}>
          <DuplicateIcon />
        </button>
        <button title={t('item.deleteKey')} aria-label={t('item.delete')} className="danger" onClick={() => useScene.getState().deleteSelection()}>
          <TrashIcon />
        </button>
      </div>
    </Html>
  );
});

/**
 * Handles on the selected item: a clean floor ring + camera-facing rotate icon
 * handle to drag-rotate (15° steps, Shift = free), a side height handle, and a
 * floating action bar.
 */
function FurnitureGizmo({ item, showDims }: { item: FurnitureItem; showDims: boolean }) {
  // size the handles to what is drawn: a loaded model may be larger than the
  // catalogue size (estimated sizes are often too small)
  const gl = useThree((s) => s.gl);
  const getThree = useThree((s) => s.get);
  const setEvents = useThree((s) => s.setEvents);
  const mesh = useRuntime((s) => s.meshSizes[item.id]);
  const width = item.scaleModel ? item.dims.width : Math.max(item.dims.width, mesh?.width ?? 0);
  const depth = item.scaleModel ? item.dims.depth : Math.max(item.dims.depth, mesh?.depth ?? 0);
  const height = item.scaleModel ? item.dims.height : Math.max(item.dims.height, mesh?.height ?? 0);
  const radius = Math.hypot(width, depth) / 2 + 0.18;
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -item.elevation), [item.elevation]);
  const cancelDragRef = useRef<(() => void) | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);
  const active = hover || dragging;
  const badgeTex = useMemo(() => rotateBadgeTexture(active), [active]);

  useEffect(() => () => cancelDragRef.current?.(), []);

  useEffect(() => {
    if (!dragging && !hover) return;
    document.body.style.cursor = dragging ? 'grabbing' : 'grab';
    return () => {
      document.body.style.cursor = '';
    };
  }, [dragging, hover]);

  const down = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = e.ray.intersectPlane(plane, _pointerHit);
    if (!p) return;
    const cx = item.position.x;
    const cz = item.position.y;
    const a0 = Math.atan2(p.z - cz, p.x - cx);
    const r0 = item.rotation;
    let lastRot = item.rotation;
    const itemId = item.id;
    useScene.getState().checkpoint();
    setDragging(true);
    const { camera } = getThree();
    cancelDragRef.current?.();
    cancelDragRef.current = startPlaneDrag({
      domElement: gl.domElement,
      camera,
      plane,
      setEvents,
      pointerId: e.pointerId,
      onMove: (hitPt, ev) => {
        const a = Math.atan2(hitPt.z - cz, hitPt.x - cx);
        let r = r0 + (a - a0);
        if (!ev.shiftKey) r = Math.round(r / ROTATE_STEP) * ROTATE_STEP;
        const normR = normaliseAngle(r);
        if (Math.abs(normR - lastRot) < 1e-6) return;
        lastRot = normR;
        useScene.getState().updateFurniture(itemId, { rotation: normR }, { history: false });
      },
      onEnd: () => {
        cancelDragRef.current = null;
        setDragging(false);
      },
    });
  };

  const wallHeight = useScene((s) => s.scene.settings.wallHeight);
  const maxElevation = Math.max(0, wallHeight - item.dims.height);
  const badgeScale = active ? 0.28 : 0.24;
  const deg = Math.round((normaliseAngle(item.rotation) * 180) / Math.PI) % 360;
  return (
    <>
      {/* beside the right side: clear of the front rotate icon handle */}
      <HeightHandle itemId={item.id} elevation={item.elevation} x={width / 2 + 0.22} y={height / 2} z={0} maxElevation={maxElevation} />
      <group position={[0, 0.02, 0]} userData={NO_EXPORT}>
        {/* invisible ring band: grab anywhere along the ring without blocking the furniture body */}
        <mesh
          rotation-x={-Math.PI / 2}
          material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide })}
          onPointerDown={down}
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
      <FurnitureActionBar
        itemId={item.id}
        dims={item.dims}
        elevation={item.elevation}
        maxElevation={maxElevation}
        showDims={showDims}
        barY={height + 0.3}
      />
    </>
  );
}

const HEIGHT_STEP = 0.01; // 1 cm; Shift = free

/**
 * Up/down arrow beside the selected item: drag it to change the height above
 * the floor (wall cabinets, shelves, a TV on the wall…). Moves on a vertical
 * plane facing the camera through the item.
 */
const HeightHandle = memo(function HeightHandle({
  itemId,
  elevation,
  x,
  y,
  z,
  maxElevation,
}: {
  itemId: string;
  elevation: number;
  x: number;
  y: number;
  z: number;
  maxElevation: number;
}) {
  const gl = useThree((s) => s.gl);
  const getThree = useThree((s) => s.get);
  const setEvents = useThree((s) => s.setEvents);
  const cancelDragRef = useRef<(() => void) | null>(null);
  const [hover, setHover] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => () => cancelDragRef.current?.(), []);

  useEffect(() => {
    if (!hover && !dragging) return;
    document.body.style.cursor = 'ns-resize';
    return () => {
      document.body.style.cursor = '';
    };
  }, [hover, dragging]);

  const down = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // vertical plane through the item, turned towards the camera
    const n = new THREE.Vector3().subVectors(e.camera.position, e.point).setY(0);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), e.point);
    const hit0 = e.ray.intersectPlane(plane, _pointerHit);
    if (!hit0) return;
    const y0 = hit0.y;
    const e0 = elevation;
    let lastEl = elevation;
    const maxEl = Math.max(maxElevation, e0);
    useScene.getState().checkpoint();
    setDragging(true);
    const { camera } = getThree();
    cancelDragRef.current?.();
    cancelDragRef.current = startPlaneDrag({
      domElement: gl.domElement,
      camera,
      plane,
      setEvents,
      pointerId: e.pointerId,
      onMove: (hitPt, ev) => {
        let el = e0 + (hitPt.y - y0);
        if (!ev.shiftKey) el = Math.round(el / HEIGHT_STEP) * HEIGHT_STEP;
        el = Math.min(Math.max(0, el), maxEl);
        const rounded = Number(el.toFixed(3));
        if (rounded === lastEl) return;
        lastEl = rounded;
        useScene.getState().updateFurniture(itemId, { elevation: rounded }, { history: false });
      },
      onEnd: () => {
        cancelDragRef.current = null;
        setDragging(false);
      },
    });
  };
  const on = hover || dragging;
  const color = on ? '#0a6fd1' : '#0058a3';
  const L = 0.34; // shaft length
  const shaftMat = basicMaterial(color, { depthTest: false });
  return (
    <group position={[x, y, z]} userData={NO_EXPORT}>
      {/* generous invisible grab volume */}
      <mesh
        scale={[0.09, L + 0.2, 0.09]}
        geometry={unitCylinder(12)}
        material={basicMaterial('#ffffff', { transparent: true, opacity: 0, depthWrite: false })}
        onPointerDown={down}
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
});

/**
 * OrbitControls wrapper that:
 *  1. Syncs `controls.enabled` synchronously from `useRuntime.dragging3D`
 *     without re-rendering `Cameras` (preventing camera/target resets and
 *     ensuring OrbitControls never captures pointerdown on a furniture drag).
 *  2. Pauses R3F full-scene mesh raycasting while actively orbiting/panning.
 *  3. Sets the initial target once on mount / fit instead of via inline props.
 */
const ManagedOrbitControls = memo(function ManagedOrbitControls({
  initialTarget,
  enableRotate = true,
  screenSpacePanning,
  maxPolarAngle,
  minDistance,
  maxDistance,
}: {
  initialTarget: [number, number, number];
  enableRotate?: boolean;
  screenSpacePanning?: boolean;
  maxPolarAngle?: number;
  minDistance?: number;
  maxDistance?: number;
}) {
  const ctlRef = useRef<OrbitControlsImpl>(null);
  // Drei replaces its controls when makeDefault installs the fitted camera.
  // Initialise that instance too, or it will orbit the world origin.
  const camera = useThree((s) => s.camera);
  const setEvents = useThree((s) => s.setEvents);
  const invalidate = useThree((s) => s.invalidate);
  const resumeEventsRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl) return;
    ctl.target.set(initialTarget[0], initialTarget[1], initialTarget[2]);
    ctl.enabled = !useRuntime.getState().dragging3D;
    ctl.update();
    invalidate();
  }, [camera, initialTarget, invalidate]);

  useEffect(() => {
    const sync = (dragging: boolean) => {
      const ctl = ctlRef.current;
      if (ctl) ctl.enabled = !dragging;
    };
    sync(useRuntime.getState().dragging3D);
    const unsub = useRuntime.subscribe((st, prev) => {
      if (st.dragging3D !== prev.dragging3D) sync(st.dragging3D);
    });
    return () => {
      unsub();
      resumeEventsRef.current?.();
      resumeEventsRef.current = null;
    };
  }, []);

  const handleStart = useCallback(() => {
    resumeEventsRef.current?.();
    resumeEventsRef.current = pauseR3fEvents(setEvents);
  }, [setEvents]);

  const handleEnd = useCallback(() => {
    resumeEventsRef.current?.();
    resumeEventsRef.current = null;
  }, []);

  return (
    <OrbitControls
      ref={ctlRef}
      makeDefault
      enableRotate={enableRotate}
      screenSpacePanning={screenSpacePanning}
      maxPolarAngle={maxPolarAngle}
      minDistance={minDistance}
      maxDistance={maxDistance}
      onStart={handleStart}
      onEnd={handleEnd}
    />
  );
});

const Cameras = memo(function Cameras({ mode, realistic, onLockChange }: { mode: ViewMode; realistic: boolean; onLockChange: (v: boolean) => void }) {
  const { cx, cz, span, key } = useFitBounds();
  const getThree = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  const perspRef = useRef<THREE.PerspectiveCamera>(null);
  const orthoRef = useRef<THREE.OrthographicCamera>(null);

  // Position & aim camera imperatively ONLY when mode or fit key changes —
  // never via re-evaluated JSX array props, so dragging or resizing the pane
  // can never snap/teleport the camera back to its initial framing.
  useLayoutEffect(() => {
    if (mode === 'walk' || mode === 'tour') return;
    const { size } = getThree();
    const zoom = Math.min(size.width, size.height) / (span * 1.3);
    if (mode === 'top') {
      const cam = orthoRef.current;
      if (!cam) return;
      cam.position.set(cx, 40, cz);
      cam.up.set(0, 0, -1);
      cam.zoom = zoom;
      cam.lookAt(cx, 0, cz);
      cam.updateProjectionMatrix();
      invalidate();
      return;
    }
    if (mode === 'iso') {
      const cam = orthoRef.current;
      if (!cam) return;
      const d = span * 2;
      cam.position.set(cx + d, d * 0.8165, cz + d);
      cam.up.set(0, 1, 0);
      cam.zoom = zoom * 0.85;
      cam.lookAt(cx, 0, cz);
      cam.updateProjectionMatrix();
      invalidate();
      return;
    }
    const cam = perspRef.current;
    if (!cam) return;
    const fov = 45;
    const aspect = size.width / Math.max(1, size.height);
    const dist = ((span * 0.75) / Math.tan((fov * Math.PI) / 360)) / Math.min(1, aspect);
    _camDir.set(0.55, 0.8, 1).normalize().multiplyScalar(dist);
    cam.position.set(cx + _camDir.x, _camDir.y, cz + _camDir.z);
    cam.lookAt(cx, 0.6, cz);
    cam.updateProjectionMatrix();
    invalidate();
  }, [mode, cx, cz, span, key, getThree, invalidate]);

  // Keep the relative framing on split/full transitions, preserving the
  // user's pan, orbit and zoom. A new scene or camera has just been fitted.
  const extent = useThree((s) => mode === 'perspective'
    ? Math.min(1, s.size.width / Math.max(1, s.size.height))
    : Math.min(s.size.width, s.size.height));
  const previous = useRef({ extent, mode, key });
  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { extent, mode, key };
    if (!prev.extent || !extent || prev.mode !== mode || prev.key !== key || prev.extent === extent) return;
    if (mode === 'walk' || mode === 'tour') return;
    const cam = mode === 'perspective' ? perspRef.current : orthoRef.current;
    if (cam) {
      cam.zoom *= extent / prev.extent;
      cam.updateProjectionMatrix();
      invalidate();
    }
  }, [extent, mode, key, invalidate]);

  const groundTarget = useMemo<[number, number, number]>(() => [cx, 0, cz], [cx, cz]);
  const perspTarget = useMemo<[number, number, number]>(() => [cx, 0.6, cz], [cx, cz]);

  if (mode === 'top') {
    return (
      <>
        <OrthographicCamera ref={orthoRef} key={`top-${key}`} makeDefault near={0.1} far={200} />
        <ManagedOrbitControls key={`top-c-${key}`} initialTarget={groundTarget} enableRotate={false} screenSpacePanning />
      </>
    );
  }
  if (mode === 'iso') {
    return (
      <>
        <OrthographicCamera ref={orthoRef} key={`iso-${key}`} makeDefault near={-100} far={500} />
        <ManagedOrbitControls key={`iso-c-${key}`} initialTarget={groundTarget} maxPolarAngle={Math.PI / 2.05} />
      </>
    );
  }
  if (mode === 'walk') {
    return <WalkControls key={key} onLockChange={onLockChange} />;
  }
  if (mode === 'tour') return <TourMode realistic={realistic} />;
  return (
    <>
      {/* near 0.12 / far 120: ~2.5× better depth precision than 0.05/300 to stop flush surfaces flickering */}
      <PerspectiveCamera ref={perspRef} key={`persp-${key}`} makeDefault fov={45} near={0.12} far={120} />
      <ManagedOrbitControls key={`persp-c-${key}`} initialTarget={perspTarget} maxPolarAngle={Math.PI / 2.02} minDistance={0.5} maxDistance={80} />
    </>
  );
});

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
      if (/^Arrow\w+$/.test(e.code)) invalidate();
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
    // the arrow keys walk: up / down forward and back, left / right sideways
    const w = !!k.ArrowUp;
    const s = !!k.ArrowDown;
    const d = !!k.ArrowRight;
    const a = !!k.ArrowLeft;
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
