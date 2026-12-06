import { memo, useMemo } from 'react';
import { floralTexture, TILE_H, TILE_W } from '../lib/floralTexture';
import type { ApplianceKind } from '../lib/appliances';
import type { Dimensions } from '../types/scene';

/**
 * Generic appliance models built from boxes and cylinders (original, no
 * downloaded assets). Local frame as for furniture: origin at the bottom
 * centre of the footprint, front facing +z.
 */
export const Appliance3D = memo(function Appliance3D({ kind, dims, color, doors = 1, shelves = 4 }: { kind: ApplianceKind; dims: Dimensions; color: string; doors?: number; shelves?: number }) {
  const { width: w, depth: d, height: h } = dims;
  const front = d / 2 + 0.003;

  const Box = ({ s, p, c = color, rough = 0.45, metal = 0 }: { s: [number, number, number]; p: [number, number, number]; c?: string; rough?: number; metal?: number }) => (
    <mesh position={p} castShadow receiveShadow>
      <boxGeometry args={s} />
      <meshStandardMaterial color={c} roughness={rough} metalness={metal} />
    </mesh>
  );
  /** flat dark panel on the front face */
  const Panel = ({ s, p, c = GLASS }: { s: [number, number]; p: [number, number]; c?: string }) => (
    <mesh position={[p[0], p[1], front]}>
      <planeGeometry args={s} />
      <meshStandardMaterial color={c} roughness={0.15} metalness={0.2} />
    </mesh>
  );
  const Handle = ({ s, p }: { s: [number, number, number]; p: [number, number] }) => (
    <Box s={s} p={[p[0], p[1], d / 2 + s[2] / 2 + 0.01]} c={HANDLE} rough={0.3} metal={0.6} />
  );
  const Porthole = ({ r, y }: { r: number; y: number }) => (
    <group position={[0, y, d / 2]} rotation-x={Math.PI / 2}>
      <mesh position={[0, 0.012, 0]}>
        <cylinderGeometry args={[r, r, 0.024, 40]} />
        <meshStandardMaterial color="#d9dcde" roughness={0.3} metalness={0.5} />
      </mesh>
      <mesh position={[0, 0.026, 0]}>
        <cylinderGeometry args={[r * 0.74, r * 0.74, 0.006, 40]} />
        <meshStandardMaterial color={GLASS} roughness={0.1} metalness={0.3} />
      </mesh>
    </group>
  );

  switch (kind) {
    case 'tv':
    case 'tvWall': {
      const legs = kind === 'tv' ? Math.min(0.08, h * 0.12) : 0;
      const ph = h - legs;
      const pd = Math.min(0.05, d);
      return (
        <group>
          <Box s={[w, ph, pd]} p={[0, legs + ph / 2, 0]} c={BLACK} rough={0.4} />
          <mesh position={[0, legs + ph / 2, pd / 2 + 0.002]}>
            <planeGeometry args={[w - 0.02, ph - 0.02]} />
            <meshStandardMaterial color="#0e1116" roughness={0.08} metalness={0.4} />
          </mesh>
          {kind === 'tv' &&
            [-1, 1].map((s) => <Box key={s} s={[0.05, legs, d * 0.9]} p={[s * w * 0.38, legs / 2, 0]} c={BLACK} rough={0.4} />)}
        </group>
      );
    }
    case 'fridge': {
      const split = h * 0.62;
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} />
          <Panel s={[w, 0.006]} p={[0, split]} c={SEAM} />
          <Handle s={[0.025, 0.35, 0.03]} p={[w / 2 - 0.06, split + 0.25]} />
          <Handle s={[0.025, 0.3, 0.03]} p={[w / 2 - 0.06, split - 0.22]} />
        </group>
      );
    }
    case 'fridgeSxs':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} rough={0.3} metal={0.5} />
          <Panel s={[0.006, h - 0.04]} p={[0, h / 2]} c={SEAM} />
          {[-1, 1].map((s) => <Handle key={s} s={[0.025, h * 0.55, 0.035]} p={[s * 0.05, h * 0.55]} />)}
          <Panel s={[0.12, 0.2]} p={[-w * 0.22, h * 0.7]} c="#3b4148" />
        </group>
      );
    case 'washer':
    case 'dryer':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} />
          <Panel s={[w, 0.006]} p={[0, h - 0.13]} c={SEAM} />
          <Panel s={[w * 0.32, 0.06]} p={[w * 0.18, h - 0.065]} c="#3b4148" />
          <mesh position={[-w * 0.3, h - 0.065, front + 0.01]} rotation-x={Math.PI / 2}>
            <cylinderGeometry args={[0.025, 0.025, 0.02, 24]} />
            <meshStandardMaterial color={STEEL} roughness={0.3} metalness={0.6} />
          </mesh>
          <Porthole r={Math.min(w, h) * 0.3} y={h * 0.47} />
          {kind === 'dryer' && <Panel s={[w * 0.5, 0.05]} p={[0, 0.07]} c={SEAM} />}
        </group>
      );
    case 'dishwasher':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} />
          <Panel s={[w, 0.08]} p={[0, h - 0.04]} c="#e4e5e6" />
          <Panel s={[w * 0.3, 0.025]} p={[w * 0.2, h - 0.04]} c="#3b4148" />
          <Handle s={[w * 0.5, 0.02, 0.025]} p={[0, h - 0.12]} />
          <Panel s={[w, 0.1]} p={[0, 0.05]} c="#cfd1d3" />
        </group>
      );
    case 'oven':
      return (
        <group>
          <Box s={[w, h - 0.02, d]} p={[0, (h - 0.02) / 2, 0]} rough={0.3} metal={0.5} />
          <Box s={[w, 0.02, d]} p={[0, h - 0.01, 0]} c={BLACK} rough={0.15} />
          <Hob w={w} d={d} y={h} />
          <Panel s={[w * 0.8, h * 0.45]} p={[0, h * 0.4]} />
          <Handle s={[w * 0.7, 0.02, 0.03]} p={[0, h * 0.7]} />
          {[-0.3, -0.1, 0.1, 0.3].map((x) => (
            <mesh key={x} position={[x * w, h - 0.07, front + 0.01]} rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[0.018, 0.018, 0.02, 20]} />
              <meshStandardMaterial color={BLACK} roughness={0.5} />
            </mesh>
          ))}
        </group>
      );
    case 'cooktop':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={BLACK} rough={0.12} />
          <Hob w={w} d={d} y={h} />
        </group>
      );
    case 'microwave':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} rough={0.3} metal={0.5} />
          <Panel s={[w * 0.66, h * 0.72]} p={[-w * 0.13, h / 2]} />
          <Panel s={[w * 0.18, h * 0.72]} p={[w * 0.35, h / 2]} c="#3b4148" />
        </group>
      );
    case 'hood': {
      const canopy = Math.min(0.12, h * 0.3);
      return (
        <group>
          <Box s={[w, canopy, d]} p={[0, canopy / 2, 0]} rough={0.3} metal={0.6} />
          <Box s={[w * 0.32, h - canopy, d * 0.5]} p={[0, canopy + (h - canopy) / 2, -d * 0.25]} rough={0.3} metal={0.6} />
          <mesh position={[0, -0.001, 0]} rotation-x={Math.PI / 2}>
            <planeGeometry args={[w * 0.85, d * 0.8]} />
            <meshStandardMaterial color="#6b7076" roughness={0.6} metalness={0.4} />
          </mesh>
        </group>
      );
    }
    case 'ac':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} rough={0.6} />
          <Box s={[w * 0.9, 0.035, 0.02]} p={[0, 0.04, d / 2 - 0.005]} c="#8a8f95" rough={0.6} />
          <Panel s={[0.06, 0.015]} p={[w * 0.35, h * 0.65]} c="#58c0e8" />
        </group>
      );
    case 'acTower':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} rough={0.6} />
          <Panel s={[w * 0.7, h * 0.35]} p={[0, h * 0.72]} c="#9aa0a6" />
          <Panel s={[w * 0.3, 0.05]} p={[0, h * 0.48]} c="#3b4148" />
        </group>
      );
    case 'waterHeater': {
      const r = Math.min(w, d) / 2;
      return (
        <group>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[r, r, h, 40]} />
            <meshStandardMaterial color={color} roughness={0.5} />
          </mesh>
          <mesh position={[0, h + 0.01, 0]}>
            <cylinderGeometry args={[r * 0.96, r, 0.02, 40]} />
            <meshStandardMaterial color="#d9dadb" roughness={0.5} />
          </mesh>
          <Box s={[0.1, 0.06, 0.02]} p={[0, h * 0.25, r]} c="#3b4148" />
        </group>
      );
    }
    case 'radiator': {
      const n = Math.max(4, Math.round(w / 0.06));
      const step = w / n;
      return (
        <group>
          {Array.from({ length: n }, (_, i) => (
            <Box key={i} s={[step * 0.7, h, d]} p={[-w / 2 + step * (i + 0.5), h / 2, 0]} rough={0.5} />
          ))}
          {[0.06, h - 0.06].map((y) => <Box key={y} s={[w, 0.03, d * 0.5]} p={[0, y, 0]} rough={0.5} />)}
        </group>
      );
    }
    case 'barCounter': {
      // half-height counter: dark worktop overhanging a flat white panel,
      // a white skirting board at the foot and a wooden end strip
      const top = 0.035;
      const over = Math.min(0.03, w * 0.05);
      const bw = w - over * 2;
      const bd = d - over * 2;
      const bh = h - top;
      const plinth = Math.min(0.08, bh * 0.15);
      return (
        <group>
          <Box s={[bw, bh, bd]} p={[0, bh / 2, 0]} rough={0.7} />
          <Box s={[bw + 0.006, plinth, bd + 0.012]} p={[0, plinth / 2, 0]} c="#f6f5f1" rough={0.6} />
          <Box s={[0.012, bh, bd]} p={[-bw / 2 - 0.006, bh / 2, 0]} c="#c79a5e" rough={0.6} />
          <Box s={[w, top, d]} p={[0, h - top / 2, 0]} c="#2a2b2e" rough={0.35} />
        </group>
      );
    }
    case 'wallCabinet': {
      // hollow carcass with two shelves, seen through frosted glass doors in
      // aluminium frames; handles meet at the seam of each pair of doors
      const t = 0.016; // board
      const fd = 0.02; // door thickness
      const cd = d - fd;
      const cz = -fd / 2;
      const carcass = '#eceae6';
      const n = doors;
      const colW = w / n;
      const dw = colW - 0.004;
      const f = Math.min(0.035, dw * 0.12); // frame width
      const z = d / 2 - fd / 2;
      return (
        <group>
          <Box s={[w, h, t]} p={[0, h / 2, cz - cd / 2 + t / 2]} c={carcass} rough={0.8} />
          {[-1, 1].map((sx) => <Box key={sx} s={[t, h, cd]} p={[sx * (w / 2 - t / 2), h / 2, cz]} c={carcass} rough={0.8} />)}
          {[t / 2, h - t / 2, h / 3, (2 * h) / 3].map((y) => <Box key={y} s={[w - 2 * t, t, cd - t]} p={[0, y, cz + t / 2]} c={carcass} rough={0.8} />)}
          {Array.from({ length: n }, (_, i) => {
            const x = -w / 2 + colW * (i + 0.5);
            const hx = x + handleSide(i, n) * (dw / 2 - Math.max(0.03, f + 0.01));
            return (
              <group key={i}>
                <Box s={[dw, f, fd]} p={[x, h - f / 2, z]} c={ALU} rough={0.45} metal={0.15} />
                <Box s={[dw, f, fd]} p={[x, f / 2, z]} c={ALU} rough={0.45} metal={0.15} />
                <Box s={[f, h - 2 * f, fd]} p={[x - dw / 2 + f / 2, h / 2, z]} c={ALU} rough={0.45} metal={0.15} />
                <Box s={[f, h - 2 * f, fd]} p={[x + dw / 2 - f / 2, h / 2, z]} c={ALU} rough={0.45} metal={0.15} />
                <mesh position={[x, h / 2, z]}>
                  <boxGeometry args={[dw - 2 * f, h - 2 * f, 0.005]} />
                  <meshStandardMaterial color="#e6ecef" roughness={0.9} transparent opacity={0.72} depthWrite={false} />
                </mesh>
                <Box s={[0.012, Math.min(0.09, h * 0.2), 0.02]} p={[hx, h / 2, d / 2 + 0.012]} c={HANDLE} rough={0.35} metal={0.25} />
              </group>
            );
          })}
        </group>
      );
    }
    case 'baseCabinet': {
      // recessed dark plinth, carcass, per door a wooden drawer above a
      // wooden door, bar handles, dark worktop overhanging the front
      const plinth = 0.1;
      const top = 0.035;
      const fd = 0.019;
      const bodyH = h - plinth - top;
      const cd = d - 0.02 - fd; // worktop overhang 2 cm
      const cz = -d / 2 + cd / 2;
      const fz = cz + cd / 2 + fd / 2;
      const hz = fz + fd / 2 + 0.012;
      const gap = 0.003;
      const drawerH = Math.min(0.18, bodyH * 0.24);
      const doorH = bodyH - drawerH - gap;
      const n = doors;
      const colW = w / n;
      const fw = colW - gap * 2;
      const barH = Math.min(0.2, doorH * 0.35);
      return (
        <group>
          <Box s={[w - 0.01, plinth, cd - 0.05]} p={[0, plinth / 2, cz - 0.025]} c="#2b2b2c" rough={0.8} />
          <Box s={[w, bodyH, cd]} p={[0, plinth + bodyH / 2, cz]} c="#ecebe7" rough={0.8} />
          {Array.from({ length: n }, (_, i) => {
            const x = -w / 2 + colW * (i + 0.5);
            const hx = x + handleSide(i, n) * (fw / 2 - Math.min(0.05, fw * 0.12));
            return (
              <group key={i}>
                <Box s={[fw, drawerH - gap, fd]} p={[x, plinth + doorH + gap + drawerH / 2, fz]} rough={0.55} />
                <Box s={[fw, doorH - gap, fd]} p={[x, plinth + doorH / 2, fz]} rough={0.55} />
                <Box s={[Math.min(0.3, fw * 0.5), 0.012, 0.02]} p={[x, plinth + doorH + gap + drawerH * 0.55, hz]} c={HANDLE} rough={0.35} metal={0.25} />
                <Box s={[0.012, barH, 0.02]} p={[hx, plinth + doorH - barH / 2 - 0.06, hz]} c={HANDLE} rough={0.35} metal={0.25} />
              </group>
            );
          })}
          <Box s={[w, top, d]} p={[0, h - top / 2, 0]} c="#232425" rough={0.35} />
        </group>
      );
    }
    case 'wallShelves': {
      // white boards on two metal wall rails, a bracket under each board at
      // each rail; boards evenly spaced, the top one at the full height
      const n = shelves;
      const board = 0.018;
      const railX = Math.max(0.05, Math.min(0.15, w * 0.15));
      const rails = [-(w / 2 - railX), w / 2 - railX];
      const railZ = -d / 2 + 0.008;
      const bd = d - 0.02;
      return (
        <group>
          {rails.map((x) => (
            <Box key={x} s={[0.025, h - 0.05, 0.016]} p={[x, 0.05 + (h - 0.05) / 2, railZ]} c={RAIL} rough={0.5} metal={0.2} />
          ))}
          {Array.from({ length: n }, (_, i) => {
            const y = (h * (i + 1)) / n - board / 2;
            return (
              <group key={i}>
                <Box s={[w, board, bd]} p={[0, y, -d / 2 + 0.016 + bd / 2]} rough={0.6} />
                {rails.map((x) => (
                  <Box key={x} s={[0.012, 0.035, bd - 0.03]} p={[x, y - board / 2 - 0.0175, -d / 2 + 0.016 + (bd - 0.03) / 2]} c={RAIL} rough={0.5} metal={0.2} />
                ))}
              </group>
            );
          })}
        </group>
      );
    }
    case 'slidingWardrobe': {
      // built-in wardrobe: white carcass, top and bottom tracks, patterned
      // sliding doors alternating between a front and a back track
      const topRail = 0.045;
      const botRail = 0.03;
      const dh = h - topRail - botRail;
      const n = doors;
      const overlap = 0.03;
      const dw = w / n + (n > 1 ? overlap : 0);
      const back = d - 0.09;
      return (
        <group>
          <Box s={[w, h, back]} p={[0, h / 2, -d / 2 + back / 2]} rough={0.8} />
          <Box s={[w, topRail, d - back]} p={[0, h - topRail / 2, d / 2 - (d - back) / 2]} c={TRACK} rough={0.5} />
          <Box s={[w, botRail, d - back]} p={[0, botRail / 2, d / 2 - (d - back) / 2]} c={TRACK} rough={0.5} />
          {Array.from({ length: n }, (_, i) => {
            const x = -w / 2 + (w / n) * (i + 0.5);
            const z = d / 2 - (i % 2 === 0 ? 0.022 : 0.058);
            return <SlidingDoor key={i} w={dw} h={dh} x={x} y={botRail + dh / 2} z={z} />;
          })}
        </group>
      );
    }
    case 'robot': {
      const r = Math.min(w, d) / 2;
      return (
        <group>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[r, r, h, 40]} />
            <meshStandardMaterial color={color} roughness={0.4} />
          </mesh>
          <mesh position={[0, h + 0.008, -r * 0.2]}>
            <cylinderGeometry args={[r * 0.25, r * 0.25, 0.016, 30]} />
            <meshStandardMaterial color="#5a5e64" roughness={0.4} />
          </mesh>
        </group>
      );
    }
  }
});

/** one patterned sliding door with white aluminium edge profiles */
function SlidingDoor({ w, h, x, y, z }: { w: number; h: number; x: number; y: number; z: number }) {
  const map = useMemo(() => {
    const t = floralTexture().clone();
    t.repeat.set(w / TILE_W, h / TILE_H);
    t.needsUpdate = true;
    return t;
  }, [w, h]);
  const t = 0.012;
  const edge = 0.022;
  return (
    <group position={[x, y, z]}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[w - edge * 2, h, t]} />
        {/* faint self-light keeps the cream background cream on a wall in shade */}
        <meshStandardMaterial map={map} roughness={0.75} emissive="#ffffff" emissiveMap={map} emissiveIntensity={0.14} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (w / 2 - edge / 2), 0, 0.002]} castShadow>
          <boxGeometry args={[edge, h, t + 0.008]} />
          <meshStandardMaterial color={TRACK} roughness={0.45} metalness={0.1} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Which edge of door i (of n, left to right) carries the handle: +1 right,
 * -1 left. Doors pair up so their handles meet at the shared seam; a lone
 * last door opens from the left.
 */
function handleSide(i: number, n: number): 1 | -1 {
  if (n === 1) return 1;
  if (i === n - 1 && n % 2 === 1) return -1;
  return i % 2 === 0 ? 1 : -1;
}

/** four rings on a hob surface at height y */
function Hob({ w, d, y }: { w: number; d: number; y: number }) {
  const r = Math.min(w, d) * 0.15;
  return (
    <>
      {[
        [-0.24, -0.2],
        [0.24, -0.2],
        [-0.24, 0.2],
        [0.24, 0.2],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x * w, y + 0.002, z * d]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[r * 0.82, r, 36]} />
          <meshBasicMaterial color="#8d9196" />
        </mesh>
      ))}
    </>
  );
}

const GLASS = '#1d232b';
const SEAM = '#b9bcbf';
const HANDLE = '#d4d7da';
/** light anodised aluminium (kept low-metal: the scene has no environment map to reflect) */
const ALU = '#dfe2e5';
const RAIL = '#c9ccce';
const TRACK = '#eeeeec';
const STEEL = '#c4c7ca';
const BLACK = '#25272b';
