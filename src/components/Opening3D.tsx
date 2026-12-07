import { NO_EXPORT } from '../lib/exportGlb';
import { memo, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { Edges } from '@react-three/drei';
import { useScene } from '../store/sceneStore';
import { useRuntime } from '../store/runtimeStore';
import type { Opening, Wall } from '../types/scene';
import { projectOnSegment, wallLength } from '../lib/geometry';
import { freeOffset, isDoubleLeaf, openingStyle, wallOpenings } from '../lib/openingStyles';

/*
 * Doors and windows in 3D, drawn in the wall's local frame: x along the wall
 * from wall.a, y up, z across the thickness (+z = the side a door swings to
 * when swing = 1, matching the 2D symbol).
 */

const CASING = 0.06; // frame width, m
const LEAF_T = 0.04; // door leaf thickness, m
const OPEN = (75 * Math.PI) / 180; // how far hinged leaves stand open
const COLORS = { frame: '#f4f2ee', leaf: '#fbfaf7', glass: '#bcd6ea', handle: '#3a3d42', sel: '#0058a3' };

function Glass({ w, h, ghost }: { w: number; h: number; ghost?: boolean }) {
  return (
    <mesh>
      <boxGeometry args={[w, h, 0.01]} />
      <meshPhysicalMaterial name="glass" color={COLORS.glass} transparent opacity={ghost ? 0.25 : 0.35} roughness={0.05} metalness={0.1} />
    </mesh>
  );
}

/** box with its min-x edge at x0, centred in y on yc (wall-local) */
function Bar({ x0, w, yc, h, d, color }: { x0: number; w: number; yc: number; h: number; d: number; color: string }) {
  return (
    <mesh position={[x0 + w / 2, yc, 0]} castShadow>
      <boxGeometry args={[w, h, d]} />
      <meshStandardMaterial color={color} roughness={0.6} />
    </mesh>
  );
}

/** a door leaf extending along +x from its hinge at x=0, bottom at y=0 */
function Leaf({ w, h, kind, color }: { w: number; h: number; kind: 'solid' | 'glazed' | 'french' | 'panel'; color: string }) {
  const stile = Math.min(0.11, w * 0.18);
  const handle = (
    <mesh position={[w - 0.07, 1.0, 0]}>
      <boxGeometry args={[0.03, 0.12, LEAF_T + 0.05]} />
      <meshStandardMaterial color={COLORS.handle} metalness={0.6} roughness={0.35} />
    </mesh>
  );
  if (kind === 'solid' || kind === 'panel') {
    const pw = w - 2 * stile;
    return (
      <group>
        <Bar x0={0} w={w} yc={h / 2} h={h} d={LEAF_T} color={color} />
        {kind === 'panel' &&
          [h * 0.27, h * 0.7].map((yc, i) => (
            <mesh key={i} position={[w / 2, yc, 0]}>
              <boxGeometry args={[pw, i ? h * 0.42 : h * 0.36, LEAF_T + 0.012]} />
              <meshStandardMaterial color={color} roughness={0.75} />
              <Edges color="#d9d5cc" />
            </mesh>
          ))}
        {handle}
      </group>
    );
  }
  // glazed: a frame of stiles / rails around glass (+ glazing bars for French doors)
  const rail = stile;
  const gw = w - 2 * stile;
  const gh = h - rail - Math.min(0.25, h * 0.12);
  const gy = Math.min(0.25, h * 0.12) + gh / 2;
  return (
    <group>
      <Bar x0={0} w={stile} yc={h / 2} h={h} d={LEAF_T} color={color} />
      <Bar x0={w - stile} w={stile} yc={h / 2} h={h} d={LEAF_T} color={color} />
      <Bar x0={stile} w={gw} yc={h - rail / 2} h={rail} d={LEAF_T} color={color} />
      <Bar x0={stile} w={gw} yc={(gy - gh / 2) / 2} h={gy - gh / 2} d={LEAF_T} color={color} />
      <group position={[w / 2, gy, 0]}>
        <Glass w={gw} h={gh} />
      </group>
      {kind === 'french' && (
        <>
          {[1, 2].map((i) => (
            <Bar key={`v${i}`} x0={stile + (gw / 3) * i - 0.012} w={0.024} yc={gy} h={gh} d={LEAF_T * 0.7} color={color} />
          ))}
          {[1, 2, 3, 4].map((i) => (
            <Bar key={`h${i}`} x0={stile} w={gw} yc={gy - gh / 2 + (gh / 5) * i} h={0.024} d={LEAF_T * 0.7} color={color} />
          ))}
        </>
      )}
      {handle}
    </group>
  );
}

function DoorBody({ o, t, color }: { o: Opening; t: number; color: string }) {
  const style = openingStyle(o);
  const s = o.swing ?? 1;
  const w = o.width;
  const h = o.height;
  const inner = w - 2 * CASING * 0.5;
  const leafKind = style === 'glazed' ? 'glazed' : style === 'french' ? 'french' : style === 'double' ? 'panel' : 'solid';
  if (style === 'sliding') {
    // two glass panels on parallel tracks; one slid part-way open
    const pw = inner / 2 + 0.04;
    const z = t / 6;
    const panel = (x0: number, zz: number) => (
      <group position={[x0, 0, zz]}>
        <Bar x0={0} w={0.05} yc={h / 2} h={h} d={0.05} color={color} />
        <Bar x0={pw - 0.05} w={0.05} yc={h / 2} h={h} d={0.05} color={color} />
        <Bar x0={0.05} w={pw - 0.1} yc={h - 0.04} h={0.08} d={0.05} color={color} />
        <Bar x0={0.05} w={pw - 0.1} yc={0.05} h={0.1} d={0.05} color={color} />
        <group position={[pw / 2, h / 2, 0]}>
          <Glass w={pw - 0.1} h={h - 0.18} />
        </group>
      </group>
    );
    return (
      <group position={[-inner / 2, 0, 0]}>
        {panel(0, -z)}
        {panel(inner - pw - inner * 0.3, z)}
      </group>
    );
  }
  if (style === 'bifold') {
    // each half: two panels folded in a V beside its jamb
    const p = inner / 4;
    const a = (55 * Math.PI) / 180;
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
      <group rotation-y={-s * OPEN}>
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

function WindowBody({ o, t, color }: { o: Opening; t: number; color: string }) {
  const style = openingStyle(o);
  const w = o.width - CASING;
  const h = o.height - CASING;
  const bar = 0.05;
  const sashDepth = Math.min(0.06, t * 0.5);
  const sash = (sw: number, sh: number, key: string, z = 0, x = 0, y = 0) => (
    <group key={key} position={[x, y, z]}>
      <Bar x0={-sw / 2} w={bar} yc={0} h={sh} d={sashDepth} color={color} />
      <Bar x0={sw / 2 - bar} w={bar} yc={0} h={sh} d={sashDepth} color={color} />
      <Bar x0={-sw / 2 + bar} w={sw - 2 * bar} yc={sh / 2 - bar / 2} h={bar} d={sashDepth} color={color} />
      <Bar x0={-sw / 2 + bar} w={sw - 2 * bar} yc={-sh / 2 + bar / 2} h={bar} d={sashDepth} color={color} />
      <Glass w={sw - 2 * bar} h={sh - 2 * bar} />
    </group>
  );
  return (
    <group position={[0, o.sill + o.height / 2, 0]}>
      {/* single window: one sash, one pane; two-pane: two casements side by side */}
      {style === 'sash' ? sash(w, h, 'one') : [sash(w / 2, h, 'l', 0, -w / 4), sash(w / 2, h, 'r', 0, w / 4)]}
      {/* sill board, proud of both wall faces */}
      <mesh position={[0, -o.height / 2 - 0.015, 0]} castShadow>
        <boxGeometry args={[o.width + 0.08, 0.03, t + 0.06]} />
        <meshStandardMaterial color={COLORS.frame} roughness={0.6} />
      </mesh>
    </group>
  );
}

/** casing round the opening, through the full wall thickness */
function Casing({ o, t, color }: { o: Opening; t: number; color: string }) {
  const d = t + 0.02;
  const top = o.sill + o.height;
  const bottom = o.type === 'window' ? o.sill : 0;
  const ch = top - bottom;
  return (
    <>
      <mesh position={[-o.width / 2 + CASING / 2, bottom + ch / 2, 0]}>
        <boxGeometry args={[CASING, ch, d]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
      <mesh position={[o.width / 2 - CASING / 2, bottom + ch / 2, 0]}>
        <boxGeometry args={[CASING, ch, d]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
      <mesh position={[0, top - CASING / 2, 0]}>
        <boxGeometry args={[o.width, CASING, d]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
      {o.type === 'window' && (
        <mesh position={[0, bottom + CASING / 2, 0]}>
          <boxGeometry args={[o.width, CASING, d]} />
          <meshStandardMaterial color={color} roughness={0.6} />
        </mesh>
      )}
    </>
  );
}

const _openingDragHit = new THREE.Vector3();

/**
 * One door / window. In the select tool it can be dragged along its wall;
 * `ghost` draws a translucent preview (palette drag) that ignores the pointer.
 */
export const Opening3D = memo(function Opening3D({ opening: o, wall, selected, ghost }: { opening: Opening; wall: Wall; selected: boolean; ghost?: boolean }) {
  const t = wall.thickness;
  const frame = selected || ghost ? '#cfe0f1' : COLORS.frame;
  const leaf = selected || ghost ? '#dde9f5' : COLORS.leaf;
  const drag = useRef(false);
  // the wall's vertical plane, for dragging along it
  const plane = useMemo(() => {
    const n = new THREE.Vector3(-(wall.b.y - wall.a.y), 0, wall.b.x - wall.a.x).normalize();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(wall.a.x, 0, wall.a.y));
  }, [wall]);

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (ghost || e.button !== 0) return;
    e.stopPropagation();
    const st = useScene.getState();
    st.select({ kind: 'opening', id: o.id });
    if (st.viewMode === 'walk' || st.tool !== 'select') return;
    st.checkpoint();
    drag.current = true;
    useRuntime.getState().setDragging3D(true);
    (e.target as unknown as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    e.stopPropagation();
    const p = e.ray.intersectPlane(plane, _openingDragHit);
    if (!p) return;
    const { t: tt } = projectOnSegment({ x: p.x, y: p.z }, wall.a, wall.b);
    const st = useScene.getState();
    const offset = freeOffset(o.width, tt * wallLength(wall), wall, wallOpenings(st.scene, wall.id, o.id));
    if (offset !== null) st.updateOpening(o.id, { offset }, { history: false });
  };
  const onPointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!drag.current) return;
    drag.current = false;
    (e.target as unknown as Element).releasePointerCapture?.(e.pointerId);
    setTimeout(() => useRuntime.getState().setDragging3D(false), 0);
  };

  return (
    <group
      position={[o.offset, 0, 0]}
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      userData={ghost ? NO_EXPORT : { openingId: o.id }}
    >
      <Casing o={o} t={t} color={frame} />
      {o.type === 'door' ? <DoorBody o={o} t={t} color={leaf} /> : <WindowBody o={o} t={t} color={leaf} />}
      {(selected || ghost) && (
        <mesh position={[0, o.sill + o.height / 2, 0]} raycast={() => null} userData={NO_EXPORT}>
          <boxGeometry args={[o.width + 0.03, o.height + 0.03, t + 0.05]} />
          <meshBasicMaterial transparent opacity={ghost ? 0.12 : 0} color={COLORS.sel} depthWrite={false} />
          <Edges color={COLORS.sel} lineWidth={2} />
        </mesh>
      )}
    </group>
  );
});
