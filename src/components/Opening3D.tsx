import { OPENING_CASING as CASING } from './wallSegments';
import { NO_EXPORT } from '../lib/exportGlb';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Edges } from '@react-three/drei';
import { isInsideView, useScene } from '../store/sceneStore';
import { startPlaneDrag } from '../lib/planeDrag';
import type { Opening, Wall } from '../types/scene';
import { projectOnSegment, wallLength } from '../lib/geometry';
import { freeOffset, isDoubleLeaf, openingStyle, wallOpenings } from '../lib/openingStyles';
import { basicMaterial, brushedMetalMaterial, doorSatinMaterial, glassMaterial } from '../lib/sharedMaterials';
import { curtainFabricMaterial } from '../lib/furnitureMaterials';
import { buildCurtainPanelGeometry } from '../lib/curtainGeometry';
import { mergeAndDispose, milledBox, mergeBoxes, unitBox, unitCylinder, unitSphere, type BoxPart } from '../lib/sharedGeometries';
import { qmm, useCachedGeometry } from '../lib/resourceCache';

/*
 * Doors and windows in 3D, drawn in the wall's local frame: x along the wall
 * from wall.a, y up, z across the thickness (+z = the side a door swings to
 * when swing = 1, matching the 2D symbol).
 */

const LEAF_T = 0.04; // door leaf thickness, m
const OPEN = (75 * Math.PI) / 180; // how far hinged leaves stand open
const COLORS = { frame: '#f3f1ec', leaf: '#f8f6f2', glass: '#cfe0ec', handle: '#4b4e54', sel: '#0058a3' };

const noRaycast = () => null;

function Glass({ w, h, ghost }: { w: number; h: number; ghost?: boolean }) {
  return <mesh geometry={unitBox()} scale={[w, h, 0.01]} material={glassMaterial(COLORS.glass, ghost ? 0.22 : 0.3)} />;
}

/** box with its min-x edge at x0, centred in y on yc (wall-local) */
function Bar({ x0, w, yc, h, d, color }: { x0: number; w: number; yc: number; h: number; d: number; color: string }) {
  return <mesh position={[x0 + w / 2, yc, 0]} scale={[w, h, d]} geometry={unitBox()} castShadow receiveShadow material={doorSatinMaterial(color, 0.38)} />;
}

/** a door leaf extending along +x from its hinge at x=0, bottom at y=0 */
function Leaf({ w, h, kind, color }: { w: number; h: number; kind: 'solid' | 'glazed' | 'french' | 'panel'; color: string }) {
  const stile = Math.min(0.11, w * 0.18);
  const rail = stile;
  const gw = w - 2 * stile;
  const gh = h - rail - Math.min(0.25, h * 0.12);
  const gy = Math.min(0.25, h * 0.12) + gh / 2;

  // Merge frame stiles/rails (+ French mullions) into 1 cached draw call for glazed / french leaves
  const glazedKey = kind === 'glazed' || kind === 'french' ? `leaf-frame|${kind}|${qmm(w)}|${qmm(h)}` : null;
  const glazedFrameGeo = useCachedGeometry(glazedKey, () => {
    const parts: BoxPart[] = [
      { p: [stile / 2, h / 2, 0], s: [stile, h, LEAF_T] },
      { p: [w - stile / 2, h / 2, 0], s: [stile, h, LEAF_T] },
      { p: [stile + gw / 2, h - rail / 2, 0], s: [gw, rail, LEAF_T] },
      { p: [stile + gw / 2, (gy - gh / 2) / 2, 0], s: [gw, gy - gh / 2, LEAF_T] },
    ];
    if (kind === 'french') {
      for (const i of [1, 2]) {
        parts.push({ p: [stile + (gw / 3) * i, gy, 0], s: [0.024, gh, LEAF_T * 0.7] });
      }
      for (const i of [1, 2, 3, 4]) {
        parts.push({ p: [stile + gw / 2, gy - gh / 2 + (gh / 5) * i, 0], s: [gw, 0.024, LEAF_T * 0.7] });
      }
    }
    return mergeBoxes(parts);
  });

  const handleMat = brushedMetalMaterial('#c4beb4', 0.24, 0.88);
  const handle = (
    <group position={[w - 0.075, 1.0, 0]}>
      {/* circular rose plates on both faces */}
      {[-1, 1].map((sz) => (
        <group key={sz} position={[0, 0, sz * (LEAF_T / 2 + 0.004)]}>
          <mesh rotation-x={Math.PI / 2} scale={[0.024, 0.008, 0.024]} geometry={unitCylinder(16)} material={handleMat} />
          <mesh position={[0, 0, sz * 0.02]} rotation-x={Math.PI / 2} scale={[0.008, 0.036, 0.008]} geometry={unitCylinder(12)} material={handleMat} />
          <mesh position={[-0.048, 0, sz * 0.036]} rotation-z={Math.PI / 2} scale={[0.0085, 0.11, 0.0085]} geometry={unitCylinder(12)} castShadow material={handleMat} />
        </group>
      ))}
    </group>
  );
  if (kind === 'solid' || kind === 'panel') {
    const pw = w - 2 * stile;
    const panelMat = doorSatinMaterial(color, 0.42);
    return (
      <group>
        <Bar x0={0} w={w} yc={h / 2} h={h} d={LEAF_T} color={color} />
        {kind === 'panel' &&
          [h * 0.27, h * 0.7].map((yc, i) => (
            <mesh key={i} position={[w / 2, yc, 0]} castShadow receiveShadow material={panelMat}>
              <boxGeometry args={[pw, i ? h * 0.42 : h * 0.36, LEAF_T + 0.014]} />
              <Edges color="#d9d5cc" />
            </mesh>
          ))}
        {handle}
      </group>
    );
  }
  return (
    <group>
      {glazedFrameGeo && <mesh geometry={glazedFrameGeo} castShadow receiveShadow material={doorSatinMaterial(color, 0.38)} />}
      <group position={[w / 2, gy, 0]}>
        <Glass w={gw} h={gh} />
      </group>
      {handle}
    </group>
  );
}

function SlidingDoorBody({ inner, h, t, color, shut }: { inner: number; h: number; t: number; color: string; shut: boolean }) {
  // two glass panels on parallel tracks; one slid part-way open — merged into 2 cached geometries (frame + glass)
  const pw = inner / 2 + 0.04;
  const z = t / 6;
  const x2 = inner - pw - (shut ? 0 : inner * 0.3);
  const frameGeo = useCachedGeometry(`door-slide-frame|${shut ? 1 : 0}|${qmm(inner)}|${qmm(h)}|${qmm(t)}`, () => {
    const parts: BoxPart[] = [];
    for (const [x0, zz] of [
      [0, -z],
      [x2, z],
    ] as const) {
      parts.push(
        { p: [x0 + 0.025, h / 2, zz], s: [0.05, h, 0.05] },
        { p: [x0 + pw - 0.025, h / 2, zz], s: [0.05, h, 0.05] },
        { p: [x0 + pw / 2, h - 0.04, zz], s: [pw - 0.1, 0.08, 0.05] },
        { p: [x0 + pw / 2, 0.05, zz], s: [pw - 0.1, 0.1, 0.05] },
      );
    }
    return mergeAndDispose(parts.map(({s,p}) => milledBox(...s, 0.002).translate(...p)));
  });
  const glassGeo = useCachedGeometry(`door-slide-glass|${shut ? 1 : 0}|${qmm(inner)}|${qmm(h)}|${qmm(t)}`, () =>
    mergeBoxes([
      { p: [pw / 2, h / 2, -z], s: [pw - 0.1, h - 0.18, 0.01] },
      { p: [x2 + pw / 2, h / 2, z], s: [pw - 0.1, h - 0.18, 0.01] },
    ]),
  );
  return (
    <group position={[-inner / 2, 0, 0]}>
      {frameGeo && <mesh geometry={frameGeo} castShadow material={doorSatinMaterial(color, 0.42)} />}
      {glassGeo && <mesh geometry={glassGeo} material={glassMaterial(COLORS.glass, 0.3)} />}
    </group>
  );
}

function DoorBody({ o, t, color }: { o: Opening; t: number; color: string }) {
  const style = openingStyle(o);
  const s = o.swing ?? 1;
  const shut = !!o.closed;
  const w = o.width;
  const h = o.height;
  const inner = w - 2 * CASING * 0.5;
  const leafKind = style === 'glazed' ? 'glazed' : style === 'french' ? 'french' : style === 'double' ? 'panel' : 'solid';
  if (style === 'sliding') {
    return <SlidingDoorBody inner={inner} h={h} t={t} color={color} shut={shut} />;
  }
  if (style === 'bifold') {
    // each half: two panels folded in a V beside its jamb
    const p = inner / 4;
    const a = shut ? 0 : (55 * Math.PI) / 180;
    const half = (mirror: boolean) => (
      <group position={[mirror ? inner / 2 : -inner / 2, 0, (s * t) / 2]} scale={[mirror ? -1 : 1, 1, 1]}>
        <group rotation-y={-s * a}>
          <Leaf w={p} h={h} kind="panel" color={color} />
          <group position={[p, 0, 0]} rotation-y={s * 2 * a}>
            <Leaf w={p} h={h} kind="panel" color={color} />
          </group>
        </group>
      </group>
    );
    return (
      <>
        {half(false)}
        {half(true)}
      </>
    );
  }
  const leaf = (hingeX: number, lw: number, mirror: boolean) => (
    <group position={[hingeX, 0, (s * t) / 2]} scale={[mirror ? -1 : 1, 1, 1]}>
      <group rotation-y={shut ? 0 : -s * OPEN}>
        <Leaf w={lw} h={h} kind={leafKind} color={color} />
      </group>
    </group>
  );
  return isDoubleLeaf(style) ? (
    <>
      {leaf(-inner / 2, inner / 2, false)}
      {leaf(inner / 2, inner / 2, true)}
    </>
  ) : (
    leaf(-inner / 2, inner, false)
  );
}

const SILL_LIFT = 0.004;

function WindowBody({ o, t, color }: { o: Opening; t: number; color: string }) {
  const style = openingStyle(o);
  const w = o.width - CASING;
  const h = o.height - CASING;
  const bar = 0.05;
  const sashDepth = Math.min(0.06, t * 0.5);
  const single = style === 'sash';
  const sashGeo = useCachedGeometry(`win-sash|${single ? 1 : 0}|${qmm(w)}|${qmm(h)}|${qmm(sashDepth)}`, () => {
    const parts: BoxPart[] = [];
    const addSash = (sw: number, sh: number, cx: number) => {
      parts.push(
        { p: [cx - sw / 2 + bar / 2, 0, 0], s: [bar, sh, sashDepth] },
        { p: [cx + sw / 2 - bar / 2, 0, 0], s: [bar, sh, sashDepth] },
        { p: [cx, sh / 2 - bar / 2, 0], s: [sw - 2 * bar, bar, sashDepth] },
        { p: [cx, -sh / 2 + bar / 2, 0], s: [sw - 2 * bar, bar, sashDepth] },
      );
    };
    if (single) addSash(w, h, 0);
    else {
      addSash(w / 2, h, -w / 4);
      addSash(w / 2, h, w / 4);
    }
    return mergeAndDispose(parts.map(({s,p}) => milledBox(...s, 0.002).translate(...p)));
  });
  const glassGeo = useCachedGeometry(`win-glass|${single ? 1 : 0}|${qmm(w)}|${qmm(h)}`, () =>
    single
      ? mergeBoxes([{ p: [0, 0, 0], s: [w - 2 * bar, h - 2 * bar, 0.01] }])
      : mergeBoxes([
          { p: [-w / 4, 0, 0], s: [w / 2 - 2 * bar, h - 2 * bar, 0.01] },
          { p: [w / 4, 0, 0], s: [w / 2 - 2 * bar, h - 2 * bar, 0.01] },
        ]),
  );
  return (
    <group position={[0, o.sill + o.height / 2, 0]}>
      {sashGeo && <mesh geometry={sashGeo} castShadow receiveShadow material={doorSatinMaterial(color, 0.36)} />}
      {glassGeo && <mesh geometry={glassGeo} material={glassMaterial(COLORS.glass, 0.28)} />}
      {/* sill board, proud of both wall faces. Its top sits SILL_LIFT above the
          sill line: worktops are usually built to the sill height, and a shared
          plane z-fights along the counter's back edge. */}
      <mesh position={[0, -o.height / 2 - 0.015 + SILL_LIFT, 0]} scale={[o.width + 0.08, 0.03, t + 0.06]} geometry={unitBox()} castShadow receiveShadow material={doorSatinMaterial(COLORS.frame, 0.34)} />
    </group>
  );
}

/**
 * Dual-layer architectural curtains mounted on the interior face of a window:
 * brushed metal rod + finials + translucent backlit sheer voile + sculpted
 * S-fold linen side drapery panels with woven PBR maps & fold-valley AO.
 */
const WindowCurtains = memo(function WindowCurtains({
  o,
  t,
  inwardZ,
  segX = 20,
}: {
  o: Opening;
  t: number;
  inwardZ: 1 | -1;
  segX?: number;
}) {


  const topY = o.sill + o.height + 0.065;
  // Tailored above sill when sill >= 0.45m so curtains never clip counters/desks; floor-length on tall windows
  const bottomY = o.sill >= 0.45 ? o.sill + 0.015 : 0.035;
  const dropH = Math.max(0.35, topY - bottomY);
  const rodW = o.width + 0.04;
  const panelW = Math.min(0.28, Math.max(0.16, o.width * 0.23));
  const sheerW = Math.max(0.2, o.width - 0.04);
  const panelX = o.width * 0.5 + 0.01 - panelW * 0.5;

  const leftGeo = useCachedGeometry(`curt-l|${qmm(panelW)}|${qmm(dropH)}|${segX}`, () =>
    buildCurtainPanelGeometry({
      width: panelW,
      height: dropH,
      segX,
      segY: 10,
      pleats: Math.max(3, Math.round(panelW / 0.072)),
      depth: 0.042,
      hemFlare: 0.014,
      phase: 0.35,
      foldAo: 0.3,
    }),
  );
  const rightGeo = useCachedGeometry(`curt-r|${qmm(panelW)}|${qmm(dropH)}|${segX}`, () =>
    buildCurtainPanelGeometry({
      width: panelW,
      height: dropH,
      segX,
      segY: 10,
      pleats: Math.max(3, Math.round(panelW / 0.072)),
      depth: 0.042,
      hemFlare: 0.014,
      phase: Math.PI + 0.35,
      foldAo: 0.3,
    }),
  );
  const sheerGeo = useCachedGeometry(`curt-s|${qmm(sheerW)}|${qmm(dropH)}|${segX}`, () =>
    buildCurtainPanelGeometry({
      width: sheerW,
      height: dropH - 0.01,
      segX: Math.max(24, Math.round(segX * 2.5)),
      segY: 8,
      pleats: Math.max(6, Math.round(sheerW / 0.12)),
      depth: 0.018,
      hemFlare: 0.004,
      phase: 0.9,
      foldAo: 0.09,
    }),
  );

  const drapeMat = curtainFabricMaterial('#ede6da', false);
  const sheerMat = curtainFabricMaterial('#fcf9f2', true);
  const rodMat = brushedMetalMaterial('#4a4640', 0.3, 0.85);
  const wallFaceZ = t / 2;

  return (
    // scale-z flips everything cleanly to the interior side (+1 or -1)
    <group scale={[1, 1, inwardZ]} userData={{ perfKind: 'decor' }}>
      {/* curtain rod + finials + brackets */}
      <mesh
        position={[0, topY + 0.012, wallFaceZ + 0.068]}
        rotation-z={Math.PI / 2}
        scale={[0.009, rodW, 0.009]}
        geometry={unitCylinder(14)}
        castShadow
        material={rodMat}
        raycast={noRaycast}
      />
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <mesh
            position={[sx * (rodW / 2 + 0.012), topY + 0.012, wallFaceZ + 0.068]}
            scale={[0.015, 0.015, 0.015]}
            geometry={unitSphere(12, 10)}
            material={rodMat}
            raycast={noRaycast}
          />
          <mesh
            position={[sx * (o.width * 0.46), topY + 0.012, wallFaceZ + 0.034]}
            scale={[0.01, 0.012, 0.068]}
            geometry={unitBox()}
            material={rodMat}
            raycast={noRaycast}
          />
        </group>
      ))}
      {/* backlit translucent sheer inner voile */}
      {sheerGeo && (
        <mesh
          position={[0, topY, wallFaceZ + 0.026]}
          geometry={sheerGeo}
          material={sheerMat}
          renderOrder={2}
          raycast={noRaycast}
        />
      )}
      {/* left & right sculpted pleated linen drape panels */}
      {leftGeo && (
        <mesh
          position={[-panelX, topY, wallFaceZ + 0.048]}
          geometry={leftGeo}
          castShadow
          receiveShadow
          material={drapeMat}
          raycast={noRaycast}
        />
      )}
      {rightGeo && (
        <mesh
          position={[panelX, topY, wallFaceZ + 0.048]}
          geometry={rightGeo}
          castShadow
          receiveShadow
          material={drapeMat}
          raycast={noRaycast}
        />
      )}
    </group>
  );
});

/** casing round the opening, merged into a single cached draw call through the full wall thickness */
function Casing({ o, t, color }: { o: Opening; t: number; color: string }) {
  const d = t + 0.02;
  const top = o.sill + o.height;
  const bottom = o.type === 'window' ? o.sill : 0;
  const ch = top - bottom;
  const geo = useCachedGeometry(`casing|${o.type}|${qmm(o.width)}|${qmm(bottom)}|${qmm(top)}|${qmm(d)}`, () => {
    const parts: BoxPart[] = [
      { p: [-o.width / 2 + CASING / 2, bottom + ch / 2, 0], s: [CASING, ch, d] },
      { p: [o.width / 2 - CASING / 2, bottom + ch / 2, 0], s: [CASING, ch, d] },
      { p: [0, top - CASING / 2, 0], s: [o.width, CASING, d] },
    ];
    if (o.type === 'window') parts.push({ p: [0, bottom + CASING / 2, 0], s: [o.width, CASING, d] });
    return mergeBoxes(parts);
  });
  return geo ? <mesh geometry={geo} castShadow receiveShadow material={doorSatinMaterial(color, 0.4)} /> : null;
}

/** Standalone presentational door / window mesh used by the studio Thumbnail Renderer. */
export function OpeningPreviewMesh({ opening: o, wallThickness = 0.15 }: { opening: Opening; wallThickness?: number }) {
  return (
    <group>
      <Casing o={o} t={wallThickness} color={COLORS.frame} />
      {o.type === 'door' ? <DoorBody o={o} t={wallThickness} color={COLORS.leaf} /> : <WindowBody o={o} t={wallThickness} color={COLORS.leaf} />}
    </group>
  );
}

/**
 * One door / window. In the select tool it can be dragged along its wall;
 * `ghost` draws a translucent preview (palette drag) that ignores the pointer.
 */
export const Opening3D = memo(function Opening3D({
  opening: o,
  wall,
  selected,
  ghost,
  inwardZ = 0,
  curtainSegments = 20,
}: {
  opening: Opening;
  wall: Wall;
  selected: boolean;
  ghost?: boolean;
  /** Wall-local Z side facing indoors (+1 or -1); 0 disables interior curtains */
  inwardZ?: -1 | 0 | 1;
  curtainSegments?: number;
}) {
  const touring = useScene((s) => s.viewMode === 'tour') && !ghost;
  const gl = useThree((s) => s.gl);
  const getThree = useThree((s) => s.get);
  const setEvents = useThree((s) => s.setEvents);
  const t = wall.thickness;
  const frame = selected || ghost ? '#cfe0f1' : COLORS.frame;
  const leaf = selected || ghost ? '#dde9f5' : COLORS.leaf;
  const cancelDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDragRef.current?.(), []);
  // the wall's vertical plane, for dragging along it
  const plane = useMemo(() => {
    const n = new THREE.Vector3(-(wall.b.y - wall.a.y), 0, wall.b.x - wall.a.x).normalize();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(wall.a.x, 0, wall.a.y));
  }, [wall]);

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    const st = useScene.getState();
    if (ghost || e.button !== 0 || st.scene.settings.lockWalls) return;
    e.stopPropagation();
    st.select({ kind: 'opening', id: o.id });
    if (isInsideView(st.viewMode) || st.tool !== 'select') return;
    st.checkpoint();
    const openingId = o.id;
    const openingWidth = o.width;
    const wallLen = wallLength(wall);
    let lastOffset = o.offset;
    const { camera } = getThree();
    cancelDragRef.current?.();
    cancelDragRef.current = startPlaneDrag({
      domElement: gl.domElement,
      camera,
      plane,
      setEvents,
      pointerId: e.pointerId,
      onMove: (p) => {
        const { t: tt } = projectOnSegment({ x: p.x, y: p.z }, wall.a, wall.b);
        const cur = useScene.getState();
        const offset = freeOffset(openingWidth, tt * wallLen, wall, wallOpenings(cur.scene, wall.id, openingId));
        if (offset !== null && Math.abs(offset - lastOffset) > 1e-5) {
          lastOffset = offset;
          cur.updateOpening(openingId, { offset }, { history: false });
        }
      },
      onEnd: () => {
        cancelDragRef.current = null;
      },
    });
  };

  return (
    <group
      position={[o.offset, 0, 0]}
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      userData={ghost ? NO_EXPORT : { openingId: o.id }}
    >
      <Casing o={o} t={t} color={frame} />
      {/* Open doorways admit the guide. Closed doors remain solid in the tour. */}
      {o.type === 'door' ? (
        (!touring || o.closed) && <DoorBody o={o} t={t} color={leaf} />
      ) : (
        <>
          <WindowBody o={o} t={t} color={leaf} />
          {!ghost && inwardZ !== 0 && <WindowCurtains o={o} t={t} inwardZ={inwardZ} segX={curtainSegments} />}
        </>
      )}
      {(selected || ghost) && (
        <mesh
          position={[0, o.sill + o.height / 2, 0]}
          raycast={noRaycast}
          userData={NO_EXPORT}
          material={basicMaterial(COLORS.sel, { transparent: true, opacity: ghost ? 0.12 : 0, depthWrite: false })}
        >
          <boxGeometry args={[o.width + 0.03, o.height + 0.03, t + 0.05]} />
          <Edges color={COLORS.sel} lineWidth={2} />
        </mesh>
      )}
    </group>
  );
});
