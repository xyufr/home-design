import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import { floralTexture, TILE_H, TILE_W } from '../lib/floralTexture';
import { BIRCH_TILE, birchTexture } from '../lib/birchTexture';
import { MOSAIC_TILE, mosaicTexture } from '../lib/mosaicTexture';
import { paintingTexture } from '../lib/paintingTexture';
import { mirrorTexture } from '../lib/mirrorTexture';
import { galleryPrint, macrameTexture, rattanTexture } from '../lib/decorTextures';
import { basicMaterial, stdMaterial } from '../lib/sharedMaterials';
import { mergeAndDispose, mergeBoxes, mergeTemplateParts, unitBox, unitCircle, unitCylinder, unitPlane, unitSphere, type BoxPart, type TransformedPart } from '../lib/sharedGeometries';
import type { ApplianceKind } from '../lib/appliances';
import { NO_EXPORT } from '../lib/exportGlb';
import type { Dimensions } from '../types/scene';

const noRaycast = () => null;

function Box({ s, p, c, rough = 0.45, metal = 0 }: { s: [number, number, number]; p: [number, number, number]; c: string; rough?: number; metal?: number }) {
  return <mesh position={p} scale={s} geometry={unitBox()} castShadow receiveShadow material={stdMaterial(c, rough, metal)} />;
}

/** flat dark panel on the front face */
function Panel({ s, p, front, c = GLASS }: { s: [number, number]; p: [number, number]; front: number; c?: string }) {
  return <mesh position={[p[0], p[1], front]} scale={[s[0], s[1], 1]} geometry={unitPlane()} material={stdMaterial(c, 0.15, 0.2)} />;
}

function Handle({ s, p, d }: { s: [number, number, number]; p: [number, number]; d: number }) {
  return <Box s={s} p={[p[0], p[1], d / 2 + s[2] / 2 + 0.01]} c={HANDLE} rough={0.3} metal={0.6} />;
}

function Porthole({ r, y, d }: { r: number; y: number; d: number }) {
  return (
    <group position={[0, y, d / 2]} rotation-x={Math.PI / 2}>
      <mesh position={[0, 0.012, 0]} scale={[r, 0.024, r]} geometry={unitCylinder(28)} material={stdMaterial('#d9dcde', 0.3, 0.5)} />
      <mesh position={[0, 0.026, 0]} scale={[r * 0.74, 0.006, r * 0.74]} geometry={unitCylinder(28)} material={stdMaterial(GLASS, 0.1, 0.3)} />
    </group>
  );
}

/**
 * Generic appliance models built from boxes and cylinders (original, no
 * downloaded assets). Local frame as for furniture: origin at the bottom
 * centre of the footprint, front facing +z.
 */
export const Appliance3D = memo(function Appliance3D({ kind, dims, color, doors = 1, shelves = 4 }: { kind: ApplianceKind; dims: Dimensions; color: string; doors?: number; shelves?: number }) {
  const { width: w, depth: d, height: h } = dims;
  const front = d / 2 + 0.003;

  switch (kind) {
    case 'tv':
    case 'tvWall': {
      const legs = kind === 'tv' ? Math.min(0.08, h * 0.12) : 0;
      const ph = h - legs;
      const pd = Math.min(0.05, d);
      return (
        <group>
          <Box s={[w, ph, pd]} p={[0, legs + ph / 2, 0]} c={BLACK} rough={0.4} />
          <mesh position={[0, legs + ph / 2, pd / 2 + 0.002]} material={stdMaterial('#0e1116', 0.08, 0.4)}>
            <planeGeometry args={[w - 0.02, ph - 0.02]} />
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
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} />
          <Panel s={[w, 0.006]} p={[0, split]} front={front} c={SEAM} />
          <Handle s={[0.025, 0.35, 0.03]} p={[w / 2 - 0.06, split + 0.25]} d={d} />
          <Handle s={[0.025, 0.3, 0.03]} p={[w / 2 - 0.06, split - 0.22]} d={d} />
        </group>
      );
    }
    case 'fridgeSxs':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.3} metal={0.5} />
          <Panel s={[0.006, h - 0.04]} p={[0, h / 2]} front={front} c={SEAM} />
          {[-1, 1].map((s) => <Handle key={s} s={[0.025, h * 0.55, 0.035]} p={[s * 0.05, h * 0.55]} d={d} />)}
          <Panel s={[0.12, 0.2]} p={[-w * 0.22, h * 0.7]} front={front} c="#3b4148" />
        </group>
      );
    case 'washer':
    case 'dryer':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} />
          <Panel s={[w, 0.006]} p={[0, h - 0.13]} front={front} c={SEAM} />
          <Panel s={[w * 0.32, 0.06]} p={[w * 0.18, h - 0.065]} front={front} c="#3b4148" />
          <mesh position={[-w * 0.3, h - 0.065, front + 0.01]} rotation-x={Math.PI / 2} material={stdMaterial(STEEL, 0.3, 0.6)}>
            <cylinderGeometry args={[0.025, 0.025, 0.02, 24]} />
          </mesh>
          <Porthole r={Math.min(w, h) * 0.3} y={h * 0.47} d={d} />
          {kind === 'dryer' && <Panel s={[w * 0.5, 0.05]} p={[0, 0.07]} front={front} c={SEAM} />}
        </group>
      );
    case 'dishwasher':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} />
          <Panel s={[w, 0.08]} p={[0, h - 0.04]} front={front} c="#e4e5e6" />
          <Panel s={[w * 0.3, 0.025]} p={[w * 0.2, h - 0.04]} front={front} c="#3b4148" />
          <Handle s={[w * 0.5, 0.02, 0.025]} p={[0, h - 0.12]} d={d} />
          <Panel s={[w, 0.1]} p={[0, 0.05]} front={front} c="#cfd1d3" />
        </group>
      );
    case 'oven':
      return (
        <group>
          <Box s={[w, h - 0.02, d]} p={[0, (h - 0.02) / 2, 0]} c={color} rough={0.3} metal={0.5} />
          <Box s={[w, 0.02, d]} p={[0, h - 0.01, 0]} c={BLACK} rough={0.15} />
          <Hob w={w} d={d} y={h} />
          <Panel s={[w * 0.8, h * 0.45]} p={[0, h * 0.4]} front={front} />
          <Handle s={[w * 0.7, 0.02, 0.03]} p={[0, h * 0.7]} d={d} />
          {[-0.3, -0.1, 0.1, 0.3].map((x) => (
            <mesh key={x} position={[x * w, h - 0.07, front + 0.01]} rotation-x={Math.PI / 2} material={stdMaterial(BLACK, 0.5)}>
              <cylinderGeometry args={[0.018, 0.018, 0.02, 20]} />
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
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.3} metal={0.5} />
          <Panel s={[w * 0.66, h * 0.72]} p={[-w * 0.13, h / 2]} front={front} />
          <Panel s={[w * 0.18, h * 0.72]} p={[w * 0.35, h / 2]} front={front} c="#3b4148" />
        </group>
      );
    case 'hood': {
      const canopy = Math.min(0.12, h * 0.3);
      return (
        <group>
          <Box s={[w, canopy, d]} p={[0, canopy / 2, 0]} c={color} rough={0.3} metal={0.6} />
          <Box s={[w * 0.32, h - canopy, d * 0.5]} p={[0, canopy + (h - canopy) / 2, -d * 0.25]} c={color} rough={0.3} metal={0.6} />
          <mesh position={[0, -0.001, 0]} rotation-x={Math.PI / 2} material={stdMaterial('#6b7076', 0.6, 0.4)}>
            <planeGeometry args={[w * 0.85, d * 0.8]} />
          </mesh>
        </group>
      );
    }
    case 'ac':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.6} />
          <Box s={[w * 0.9, 0.035, 0.02]} p={[0, 0.04, d / 2 - 0.005]} c="#8a8f95" rough={0.6} />
          <Panel s={[0.06, 0.015]} p={[w * 0.35, h * 0.65]} front={front} c="#58c0e8" />
        </group>
      );
    case 'acTower':
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.6} />
          <Panel s={[w * 0.7, h * 0.35]} p={[0, h * 0.72]} front={front} c="#9aa0a6" />
          <Panel s={[w * 0.3, 0.05]} p={[0, h * 0.48]} front={front} c="#3b4148" />
        </group>
      );
    case 'waterHeater': {
      const r = Math.min(w, d) / 2;
      return (
        <group>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow material={stdMaterial(color, 0.5)}>
            <cylinderGeometry args={[r, r, h, 40]} />
          </mesh>
          <mesh position={[0, h + 0.01, 0]} material={stdMaterial('#d9dadb', 0.5)}>
            <cylinderGeometry args={[r * 0.96, r, 0.02, 40]} />
          </mesh>
          <Box s={[0.1, 0.06, 0.02]} p={[0, h * 0.25, r]} c="#3b4148" />
        </group>
      );
    }
    case 'radiator':
      return <Radiator w={w} d={d} h={h} color={color} />;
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
          <Box s={[bw, bh, bd]} p={[0, bh / 2, 0]} c={color} rough={0.7} />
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
                <mesh position={[x, h / 2, z]} material={stdMaterial('#e6ecef', 0.9, 0, { transparent: true, opacity: 0.72, depthWrite: false })}>
                  <boxGeometry args={[dw - 2 * f, h - 2 * f, 0.005]} />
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
                <Box s={[fw, drawerH - gap, fd]} p={[x, plinth + doorH + gap + drawerH / 2, fz]} c={color} rough={0.55} />
                <Box s={[fw, doorH - gap, fd]} p={[x, plinth + doorH / 2, fz]} c={color} rough={0.55} />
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
                <Box s={[w, board, bd]} p={[0, y, -d / 2 + 0.016 + bd / 2]} c={color} rough={0.6} />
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
          <Box s={[w, h, back]} p={[0, h / 2, -d / 2 + back / 2]} c={color} rough={0.8} />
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
    case 'gatelegCabinet': {
      // folded drop-leaf table: narrow fixed top on a recessed carcass, a
      // butcher-block birch leaf hanging from hinges on each long side, and
      // at each end the fixed leg beside the folded gate leg
      const top = 0.028;
      const leafT = 0.02;
      const cd = d - 2 * (leafT + 0.004);
      const foot = 0.07;
      const leafTop = h - top - 0.012;
      const leafH = leafTop - foot;
      const bodyH = h - top - 0.03;
      const lx = w / 2 - 0.035;
      return (
        <group>
          <Box s={[w - 0.06, bodyH, cd - 0.03]} p={[0, 0.03 + bodyH / 2, 0]} c="#d6c19e" rough={0.7} />
          {[-1, 1].map((sx) => [-0.05, 0].map((dx) => (
            <Box key={`${sx}${dx}`} s={[0.045, h - top, 0.045]} p={[sx * (lx + dx), (h - top) / 2, dx < 0 ? 0.03 : -0.03]} c="#dcc6a2" rough={0.65} />
          )))}
          <Birch s={[w, top, cd]} p={[0, h - top / 2, 0]} />
          {[-1, 1].map((sz) => (
            <group key={sz}>
              <Birch s={[w - 0.01, leafH, leafT]} p={[0, foot + leafH / 2, sz * (cd / 2 + 0.004 + leafT / 2)]} />
              {[-1, 1].map((sx) => (
                <Box key={sx} s={[0.07, 0.014, 0.004]} p={[sx * (w / 2 - 0.12), leafTop + 0.006, sz * (cd / 2 + 0.002)]} c="#2c2a28" rough={0.5} metal={0.4} />
              ))}
            </group>
          ))}
        </group>
      );
    }
    case 'shakerCabinet': {
      // painted cabinet: sides down to the floor as feet, a raised bottom rail,
      // two pairs of framed-panel doors (tall pair above, shorter pair below)
      // split by a fixed rail, block knobs at the centre seam, small dark
      // hinges on the outer edges, and a slightly overhanging top
      const cap = 0.025;
      const side = 0.035;
      const base = 0.07;
      const midRail = 0.03;
      const topRail = 0.035;
      const fd = 0.02;
      const cd = d - 0.012; // carcass depth under the top overhang
      const cz = -d / 2 + cd / 2;
      const fz = cz + cd / 2 - fd / 2; // doors flush-inset in the face frame
      const inner = w - side * 2;
      const bodyTop = h - cap;
      const openH = bodyTop - base - midRail - topRail;
      const upperH = openH * 0.56;
      const lowerH = openH - upperH;
      const lowerY = base + lowerH / 2;
      const upperY = base + lowerH + midRail + upperH / 2;
      const gap = 0.004;
      const dw = inner / 2 - gap * 1.5;
      const doorsAt = (y: number, dh: number, knobY: number) =>
        [-1, 1].map((s) => {
          const x = s * (gap / 2 + dw / 2);
          return (
            <group key={`${y}${s}`}>
              <ShakerDoor w={dw} h={dh - gap * 2} t={fd} p={[x, y, fz]} c={color} />
              <Box s={[0.022, 0.04, 0.02]} p={[s * (gap / 2 + 0.03), y + knobY, fz + fd / 2 + 0.01]} c="#c9c5bc" rough={0.35} metal={0.55} />
              {[-1, 1].map((v) => (
                <Box key={v} s={[0.006, 0.05, 0.004]} p={[s * (inner / 2 - 0.003), y + v * (dh / 2 - 0.12), fz + fd / 2 + 0.002]} c="#4a4744" rough={0.5} metal={0.4} />
              ))}
            </group>
          );
        });
      return (
        <group>
          {/* back and carcass interior */}
          <Box s={[inner, bodyTop - base, cd - fd]} p={[0, base + (bodyTop - base) / 2, cz - fd / 2]} c="#e7e4dd" rough={0.85} />
          {[-1, 1].map((s) => (
            <Box key={s} s={[side, bodyTop, cd]} p={[s * (w / 2 - side / 2), bodyTop / 2, cz]} c={color} rough={0.6} />
          ))}
          <Box s={[inner, 0.05, fd]} p={[0, base - 0.025, fz]} c={color} rough={0.6} />
          <Box s={[inner, midRail, fd + 0.004]} p={[0, base + lowerH + midRail / 2, fz + 0.002]} c={color} rough={0.6} />
          <Box s={[inner, topRail, fd]} p={[0, bodyTop - topRail / 2, fz]} c={color} rough={0.6} />
          <Box s={[w + 0.02, cap, d + 0.006]} p={[0, h - cap / 2, -0.003 + 0.006]} c={color} rough={0.6} />
          {doorsAt(upperY, upperH, -upperH * 0.22)}
          {doorsAt(lowerY, lowerH, lowerH * 0.28)}
        </group>
      );
    }
    case 'hallTree': {
      // black square-tube frame: a bench with a wooden seat and two mesh shoe
      // shelves; behind it a tall frame split by a post, a mirror in the narrow
      // left bay and a hook rail across the wider right bay
      const t = 0.025;
      const seatT = 0.03;
      const seatY = Math.min(0.48, h * 0.3);
      const legH = seatY - seatT;
      const bx = w / 2 - t / 2;
      const bz = d / 2 - t / 2;
      const backZ = -d / 2 + t / 2;
      const midX = -w / 2 + w * 0.35;
      const mirrorBot = h * 0.56;
      const mirrorTop = h - t - 0.015;
      const hookY = h * 0.88;
      const shelves = [0.06, legH * 0.52];
      const right0 = midX + t;
      const right1 = w / 2 - t;
      const hooks = 5;
      const metal = { c: FRAME_BLACK, rough: 0.55, metal: 0.4 };
      return (
        <group>
          {/* bench legs (back ones are the tall posts) */}
          {[-1, 1].map((sx) => (
            <Box key={sx} s={[t, legH, t]} p={[sx * bx, legH / 2, bz]} {...metal} />
          ))}
          {[-bx, bx].map((x) => (
            <Box key={x} s={[t, h, t]} p={[x, h / 2, backZ]} {...metal} />
          ))}
          <Box s={[t, h - seatY, t]} p={[midX, seatY + (h - seatY) / 2, backZ]} {...metal} />
          <Box s={[w, t, t]} p={[0, h - t / 2, backZ]} {...metal} />
          {/* rails under the seat and round each shelf */}
          {[legH - t / 2, ...shelves].map((y) => (
            <group key={y}>
              {[-1, 1].map((sz) => (
                <Box key={sz} s={[w - t * 2, t * 0.8, t * 0.8]} p={[0, y, sz * bz]} {...metal} />
              ))}
              {[-1, 1].map((sx) => (
                <Box key={sx} s={[t * 0.8, t * 0.8, d - t * 2]} p={[sx * bx, y, 0]} {...metal} />
              ))}
            </group>
          ))}
          {shelves.map((y) => (
            <mesh key={y} position={[0, y + t * 0.4, 0]} receiveShadow material={stdMaterial('#303133', 0.6, 0.3, { transparent: true, opacity: 0.75 })}>
              <boxGeometry args={[w - t * 2, 0.004, d - t * 2]} />
            </mesh>
          ))}
          <Box s={[w, seatT, d]} p={[0, seatY - seatT / 2, 0]} c={color} rough={0.65} />
          {/* mirror bay */}
          <Box s={[midX + w / 2 - t, t * 0.8, t]} p={[(-w / 2 + t + midX) / 2, mirrorBot - t / 2, backZ]} {...metal} />
          <mesh
            position={[(-w / 2 + t + midX) / 2, (mirrorBot + mirrorTop) / 2, backZ + t / 2 + 0.002]}
            material={stdMaterial('#d3dee3', 0.12, 0.15, { emissive: '#b8c6cc', emissiveIntensity: 0.25 })}
          >
            <boxGeometry args={[midX + w / 2 - t - 0.01, mirrorTop - mirrorBot - 0.01, 0.004]} />
          </mesh>
          {/* hook rail with hooks hanging forward */}
          <Box s={[right1 - right0, t * 0.8, t * 0.8]} p={[(right0 + right1) / 2, hookY, backZ]} {...metal} />
          {Array.from({ length: hooks }, (_, i) => {
            const x = right0 + ((right1 - right0) * (i + 0.5)) / hooks;
            return (
              <group key={i} position={[x, hookY, backZ + t / 2]}>
                <Box s={[0.006, 0.006, 0.07]} p={[0, 0.0, 0.035]} {...metal} />
                <Box s={[0.006, 0.05, 0.006]} p={[0, 0.025, 0.07]} {...metal} />
              </group>
            );
          })}
        </group>
      );
    }
    case 'pictureFrame':
      return <Painting w={w} d={d} h={h} color={color} />;
    case 'wallMirror': {
      // frameless mirror tiles stacked flush with a hairline gap, each held
      // off the wall by a dark mounting pad (see MirrorTile)
      const n = Math.max(1, Math.round(h / w));
      const gap = 0.003;
      const th = (h - gap * (n - 1)) / n;
      return (
        <group>
          {Array.from({ length: n }, (_, i) => (
            <MirrorTile key={i} w={w} h={th} d={d} y={th / 2 + i * (th + gap)} color={color} />
          ))}
        </group>
      );
    }
    case 'monstera':
      return <Monstera w={w} d={d} h={h} color={color} />;
    case 'snakePlant':
      return <SnakePlant w={w} d={d} h={h} color={color} />;
    case 'fiddleFig':
      return <FiddleFig w={w} d={d} h={h} color={color} />;
    case 'arecaPalm':
      return <ArecaPalm w={w} d={d} h={h} color={color} />;
    case 'bonsai':
      return <Bonsai w={w} d={d} h={h} color={color} />;
    case 'wallPlant':
      return <WallPlant w={w} d={d} h={h} color={color} />;
    case 'wallLamp':
      return <WallLamp w={w} d={d} h={h} color={color} />;
    case 'galleryFrames':
      return <GalleryFrames w={w} d={d} h={h} color={color} />;
    case 'decorShelf':
      return <DecorShelf w={w} d={d} h={h} color={color} />;
    case 'macrame':
      return <Macrame w={w} d={d} h={h} color={color} />;
    case 'wallBaskets':
      return <WallBaskets w={w} d={d} h={h} color={color} />;
    case 'wallClock':
      return <WallClock w={w} d={d} h={h} color={color} />;
    case 'toilet':
      return <Toilet w={w} d={d} h={h} color={color} />;
    case 'vanity':
      return <Vanity w={w} d={d} h={h} color={color} />;
    case 'bathtub':
      return <Bathtub w={w} d={d} h={h} color={color} />;
    case 'robot': {
      const r = Math.min(w, d) / 2;
      return (
        <group>
          <mesh position={[0, h / 2, 0]} scale={[r, h, r]} geometry={unitCylinder(32)} castShadow receiveShadow material={stdMaterial(color, 0.4)} />
          <mesh position={[0, h + 0.008, -r * 0.2]} scale={[r * 0.25, 0.016, r * 0.25]} geometry={unitCylinder(20)} material={stdMaterial('#5a5e64', 0.4)} />
        </group>
      );
    }
  }
});

/** one patterned sliding door with white aluminium edge profiles */
function roundedRect(w: number, h: number, r: number, cx = 0, cy = 0) {
  const s = new THREE.Shape();
  const x0 = cx - w / 2, y0 = cy - h / 2;
  s.moveTo(x0 + r, y0);
  s.lineTo(x0 + w - r, y0);
  s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
  s.lineTo(x0 + w, y0 + h - r);
  s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
  s.lineTo(x0 + r, y0 + h);
  s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

/**
 * Built-in bathtub: white rim with a rounded basin cut into it, the basin
 * seen from inside (walls and floor), a drain and overflow at the tap end,
 * and a front panel of small white mosaic. Ends and back are plain panels
 * that sit against the walls; there is no top, so the basin shows.
 */
function Bathtub({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rimT = 0.03;
  const side = Math.min(0.07, d * 0.1);
  const end = Math.min(0.11, w * 0.07);
  const bw = w - end * 2;
  const bd = d - side * 2;
  const r = Math.min(0.16, bd * 0.35);
  const basinD = Math.max(0.15, h - rimT - 0.08);
  const geo = useMemo(() => {
    const rimShape = roundedRect(w, d, 0.01);
    rimShape.holes.push(roundedRect(bw, bd, r));
    const rim = new THREE.ExtrudeGeometry(rimShape, { depth: rimT, bevelEnabled: false, curveSegments: 10 });
    const basin = new THREE.ExtrudeGeometry(roundedRect(bw, bd, r), { depth: basinD, bevelEnabled: false, curveSegments: 10 });
    return { rim, basin };
  }, [w, d, bw, bd, r, rimT, basinD]);
  useEffect(
    () => () => {
      geo.rim.dispose();
      geo.basin.dispose();
    },
    [geo],
  );
  const tiles = useMemo(() => {
    const t = mosaicTexture().clone();
    t.repeat.set(w / MOSAIC_TILE, (h - rimT) / MOSAIC_TILE);
    t.needsUpdate = true;
    return t;
  }, [w, h]);
  useEffect(() => () => tiles.dispose(), [tiles]);
  const panelT = 0.015;
  const panelH = h - rimT;
  const chrome = stdMaterial('#e3e6e9', 0.22, 0.35);
  const enamel = stdMaterial(color, 0.25);
  const enamelBack = stdMaterial(color, 0.25, 0, { side: THREE.BackSide });
  const sideMat = stdMaterial('#e9e8e4', 0.6);
  const drainX = -bw / 2 + 0.13;
  return (
    <group>
      {/* rim: shape lies in x/y, turned flat so the extrusion goes up */}
      <mesh geometry={geo.rim} rotation-x={-Math.PI / 2} position={[0, h - rimT, 0]} castShadow receiveShadow material={enamel} />
      {/* basin, drawn from inside */}
      <mesh geometry={geo.basin} rotation-x={-Math.PI / 2} position={[0, h - basinD, 0]} receiveShadow material={enamelBack} />
      {/* tiled front panel, plain back and ends */}
      <mesh position={[0, panelH / 2, d / 2 - panelT / 2]} castShadow receiveShadow>
        <boxGeometry args={[w, panelH, panelT]} />
        <meshStandardMaterial map={tiles} roughness={0.35} />
      </mesh>
      <mesh position={[0, panelH / 2, -d / 2 + panelT / 2]} material={sideMat}>
        <boxGeometry args={[w, panelH, panelT]} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (w / 2 - panelT / 2), panelH / 2, 0]} material={sideMat}>
          <boxGeometry args={[panelT, panelH, d - panelT * 2]} />
        </mesh>
      ))}
      {/* drain in the floor, overflow on the end wall */}
      <mesh position={[drainX, h - basinD + 0.003, 0]} material={chrome}>
        <cylinderGeometry args={[0.035, 0.035, 0.006, 28]} />
      </mesh>
      <mesh position={[-bw / 2 + 0.004, h - rimT - 0.08, 0]} rotation-z={Math.PI / 2} material={chrome}>
        <cylinderGeometry args={[0.03, 0.03, 0.008, 28]} />
      </mesh>
    </group>
  );
}

/**
 * Close-coupled toilet: cistern against the wall with a push button on its
 * lid, a short neck down to an oval bowl on a tapered pedestal, and a closed
 * seat and lid. Bowl and seat are scaled cylinders (elliptical in plan).
 */
function Toilet({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const china = stdMaterial(color, 0.22);
  const lidMat = stdMaterial('#efe9df', 0.35);
  const tankD = Math.min(0.18, d * 0.27);
  const lidT = 0.025;
  const seatY = Math.min(0.42, h * 0.52);
  const tankBot = seatY + 0.01;
  const tankH = h - lidT - tankBot;
  const tankZ = -d / 2 + tankD / 2;
  const bowlR = { x: w * 0.48, z: Math.min(0.25, (d - tankD) * 0.52) };
  const bowlZ = d / 2 - bowlR.z;
  const bowlTop = seatY - 0.03;
  const bowlH = 0.16;
  const footR = { x: w * 0.3, z: bowlR.z * 0.62 };
  const ellipse = (rx: number, rz: number, y: number, hgt: number, top = 1, bottom = 1, key?: string, mat = china) => (
    <mesh key={key} position={[0, y, 0]} scale={[rx, 1, rz]} castShadow receiveShadow material={mat}>
      <cylinderGeometry args={[top, bottom, hgt, 40]} />
    </mesh>
  );
  return (
    <group>
      {/* cistern and its lid */}
      <RoundedBox args={[w * 0.97, tankH, tankD]} radius={0.02} smoothness={3} position={[0, tankBot + tankH / 2, tankZ]} castShadow receiveShadow material={china} />
      <RoundedBox args={[w, lidT, tankD + 0.01]} radius={0.01} smoothness={3} position={[0, h - lidT / 2, tankZ + 0.003]} castShadow material={china} />
      <mesh position={[0, h + 0.004, tankZ]} material={stdMaterial('#e3e6e9', 0.22, 0.35)}>
        <cylinderGeometry args={[0.026, 0.026, 0.01, 28]} />
      </mesh>
      {/* neck joining cistern and bowl */}
      <mesh position={[0, bowlTop - 0.01, -d / 2 + tankD + 0.035]} castShadow material={china}>
        <boxGeometry args={[w * 0.5, 0.07, 0.08]} />
      </mesh>
      <group position={[0, 0, bowlZ]}>
        {/* pedestal flaring slightly at the floor, then the bowl */}
        {ellipse(footR.x, footR.z, (bowlTop - bowlH) / 2, bowlTop - bowlH, 0.85, 1, 'foot')}
        {ellipse(bowlR.x, bowlR.z, bowlTop - bowlH / 2, bowlH, 1, 0.62, 'bowl')}
        {/* seat ring and closed lid, the lid a shade warmer like plastic */}
        {ellipse(bowlR.x * 1.01, bowlR.z * 1.01, bowlTop + 0.008, 0.016, 1, 1, 'seat')}
        {ellipse(bowlR.x * 0.98, bowlR.z * 0.99, bowlTop + 0.027, 0.022, 0.97, 1, 'lid', lidMat)}
      </group>
    </group>
  );
}

/**
 * Bathroom vanity: wall-hung gloss cabinet with two equal drawers and long
 * bar handles, a ceramic top with a rounded basin cut in (seen from inside),
 * a mixer tap at the back, and the trap visible in the gap below. The carcass
 * stops under the basin so the basin shows from above.
 */
function Vanity({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const topT = 0.035;
  const basinD = 0.13;
  const bodyBot = Math.min(0.22, h * 0.25);
  const bodyTop = h - topT;
  const side = 0.016;
  const fd = 0.018;
  const bw = w - 0.12;
  const bdp = d - 0.17;
  const bz = 0.02; // basin a little forward of centre, tap behind it
  const r = Math.min(0.08, bdp * 0.3);
  const geo = useMemo(() => {
    const topShape = roundedRect(w + 0.01, d + 0.01, 0.012);
    // shape y becomes −z once turned flat, so the basin centre goes in at −bz
    topShape.holes.push(roundedRect(bw, bdp, r, 0, -bz));
    const top = new THREE.ExtrudeGeometry(topShape, { depth: topT, bevelEnabled: false, curveSegments: 10 });
    const basin = new THREE.ExtrudeGeometry(roundedRect(bw, bdp, r, 0, -bz), { depth: basinD, bevelEnabled: false, curveSegments: 10 });
    return { top, basin };
  }, [w, d, bw, bdp, r]);
  useEffect(
    () => () => {
      geo.top.dispose();
      geo.basin.dispose();
    },
    [geo],
  );
  const gloss = stdMaterial(color, 0.18);
  const ceramic = stdMaterial('#fbfbf9', 0.2);
  const ceramicBack = stdMaterial('#fbfbf9', 0.2, 0, { side: THREE.BackSide });
  const chrome = stdMaterial('#e3e6e9', 0.22, 0.35);
  const barMat = stdMaterial('#eeeeec', 0.3, 0.2);
  const postMat = stdMaterial('#eeeeec', 0.3);
  const pipeMat = stdMaterial('#e4e4e2', 0.5);
  const gap = 0.004;
  const fh = (bodyTop - bodyBot - gap) / 2;
  const fz = d / 2 - fd / 2;
  const interiorTop = h - basinD - 0.01;
  return (
    <group>
      {/* carcass: sides full height, back, bottom, and a closed box only below the basin */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (w / 2 - side / 2), (bodyBot + bodyTop) / 2, -fd / 2]} castShadow receiveShadow material={gloss}>
          <boxGeometry args={[side, bodyTop - bodyBot, d - fd]} />
        </mesh>
      ))}
      <mesh position={[0, (bodyBot + bodyTop) / 2, -d / 2 + side / 2]} material={gloss}>
        <boxGeometry args={[w - side * 2, bodyTop - bodyBot, side]} />
      </mesh>
      <mesh position={[0, (bodyBot + interiorTop) / 2, -fd / 2]} castShadow material={stdMaterial('#ecebe8', 0.6)}>
        <boxGeometry args={[w - side * 2, interiorTop - bodyBot, d - fd - side * 2]} />
      </mesh>
      {/* two drawer fronts with long bar handles near their top edge */}
      {[0, 1].map((i) => {
        const y = bodyBot + fh / 2 + i * (fh + gap);
        return (
          <group key={i}>
            <mesh position={[0, y, fz]} castShadow receiveShadow material={gloss}>
              <boxGeometry args={[w - 0.004, fh, fd]} />
            </mesh>
            <mesh position={[0, y + fh / 2 - 0.045, fz + fd / 2 + 0.012]} material={barMat}>
              <boxGeometry args={[w * 0.8, 0.012, 0.012]} />
            </mesh>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * (w * 0.4 - 0.01), y + fh / 2 - 0.045, fz + fd / 2 + 0.006]} material={postMat}>
                <boxGeometry args={[0.01, 0.01, 0.012]} />
              </mesh>
            ))}
          </group>
        );
      })}
      {/* ceramic top and basin */}
      <mesh geometry={geo.top} rotation-x={-Math.PI / 2} position={[0, h - topT, 0]} castShadow receiveShadow material={ceramic} />
      <mesh geometry={geo.basin} rotation-x={-Math.PI / 2} position={[0, h - basinD, 0]} receiveShadow material={ceramicBack} />
      <mesh position={[0, h - basinD + 0.003, bz]} material={chrome}>
        <cylinderGeometry args={[0.02, 0.02, 0.005, 24]} />
      </mesh>
      {/* mixer tap: body, spout reaching over the basin, lever */}
      <group position={[0, h, -d / 2 + 0.05]}>
        <mesh position={[0, 0.07, 0]} material={chrome}>
          <cylinderGeometry args={[0.02, 0.022, 0.14, 24]} />
        </mesh>
        <mesh position={[0, 0.125, 0.05]} material={chrome}>
          <boxGeometry args={[0.024, 0.018, 0.1]} />
        </mesh>
        <mesh position={[0, 0.155, -0.02]} rotation-x={-0.4} material={chrome}>
          <boxGeometry args={[0.012, 0.012, 0.07]} />
        </mesh>
      </group>
      {/* trap and wall pipes in the gap below */}
      <mesh position={[0, (bodyBot + 0.06) / 2 + 0.03, -d / 2 + 0.12]} material={pipeMat}>
        <cylinderGeometry args={[0.018, 0.018, bodyBot - 0.03, 16]} />
      </mesh>
      <mesh position={[0, 0.06, -d / 2 + 0.06]} rotation-x={Math.PI / 2} material={pipeMat}>
        <cylinderGeometry args={[0.018, 0.018, 0.12, 16]} />
      </mesh>
    </group>
  );
}

/** Radiator with all vertical fins and horizontal bars merged into 1 draw call. */
function Radiator({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const geo = useMemo(() => {
    const n = Math.max(4, Math.round(w / 0.06));
    const step = w / n;
    const parts: BoxPart[] = [];
    for (let i = 0; i < n; i++) {
      parts.push({ p: [-w / 2 + step * (i + 0.5), h / 2, 0], s: [step * 0.7, h, d] });
    }
    parts.push({ p: [0, 0.06, 0], s: [w, 0.03, d * 0.5] });
    parts.push({ p: [0, h - 0.06, 0], s: [w, 0.03, d * 0.5] });
    return mergeBoxes(parts);
  }, [w, d, h]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} castShadow receiveShadow material={stdMaterial(color, 0.5)} />;
}

/** framed-panel (shaker) door: stiles and rails around a recessed flat panel */
function ShakerDoor({ w, h, t, p, c }: { w: number; h: number; t: number; p: [number, number, number]; c: string }) {
  const f = Math.min(0.06, w * 0.16);
  const panelT = t * 0.45;
  const mat = stdMaterial(c, 0.55);
  const geo = useMemo(
    () =>
      mergeBoxes([
        { p: [0, 0, -t / 2 + panelT / 2], s: [w - f * 2, h - f * 2, panelT] },
        { p: [-w / 2 + f / 2, 0, 0], s: [f, h, t] },
        { p: [w / 2 - f / 2, 0, 0], s: [f, h, t] },
        { p: [0, h / 2 - f / 2, 0], s: [w - f * 2, f, t] },
        { p: [0, -h / 2 + f / 2, 0], s: [w - f * 2, f, t] },
      ]),
    [w, h, t, f, panelT],
  );
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh position={p} geometry={geo} castShadow receiveShadow material={mat} />;
}

/** box faced with the birch stave texture, the staves running along its longest side */
function Birch({ s, p }: { s: [number, number, number]; p: [number, number, number] }) {
  const [sx, sy, sz] = s;
  const map = useMemo(() => {
    const t = birchTexture().clone();
    // box UVs map each face 0–1; scale to the larger face dimension so staves keep their size
    const along = Math.max(sx, sz);
    const across = sy > 0.1 ? sy : Math.min(sx, sz);
    t.repeat.set(along / BIRCH_TILE, across / BIRCH_TILE);
    t.needsUpdate = true;
    return t;
  }, [sx, sy, sz]);
  useEffect(() => () => map.dispose(), [map]);
  return (
    <mesh position={p} castShadow receiveShadow>
      <boxGeometry args={s} />
      <meshStandardMaterial map={map} roughness={0.6} />
    </mesh>
  );
}

let paintingMat: THREE.MeshStandardMaterial | null = null;
function getPaintingMaterial() {
  if (!paintingMat) {
    const map = paintingTexture();
    paintingMat = new THREE.MeshStandardMaterial({ map, roughness: 0.8, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.1 });
  }
  return paintingMat;
}

/**
 * Gallery-wrapped canvas print: a stretcher box hung flat on the wall (back
 * at -d/2), the painting on its front face and the item colour on its edges.
 */
function Painting({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  return (
    <group>
      <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.85} />
      <mesh position={[0, h / 2, d / 2 + 0.001]} scale={[w, h, 1]} geometry={unitPlane()} receiveShadow material={getPaintingMaterial()} />
    </group>
  );
}

let clockTicksGeo: THREE.BufferGeometry | null = null;
function getClockTicksGeometry(): THREE.BufferGeometry {
  if (!clockTicksGeo) {
    const r = 0.5;
    const rimT = 0.045;
    const parts: TransformedPart[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const big = i % 3 === 0;
      const len = big ? 0.09 : 0.05;
      const rr = r - rimT - 0.03 - len / 2;
      parts.push({ p: [Math.sin(a) * rr, Math.cos(a) * rr, 0], s: [big ? 0.024 : 0.012, len, 1], rot: [0, 0, -a] });
    }
    clockTicksGeo = mergeTemplateParts(unitPlane(), parts);
  }
  return clockTicksGeo;
}

/**
 * Round wall clock: a rim in the item colour round a white face with hour
 * marks and hands at ten past ten. Width and height set the two diameters
 * (equal for a round clock); depth is its thickness off the wall.
 */
function WallClock({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = 0.5;
  const rimT = 0.045;
  const faceZ = d / 2 + 0.001;
  const ink = basicMaterial('#26282b');
  const hand = (len: number, wid: number, angle: number, z: number, c = '#26282b') => (
    <mesh position={[(Math.sin(angle) * len * w) / 2, (Math.cos(angle) * len * h) / 2, z]} rotation-z={-angle} scale={[wid * w, len * h, 0.002]} geometry={unitBox()} material={basicMaterial(c)} />
  );
  const pinR = Math.min(w, h) * 0.025;
  return (
    <group position={[0, h / 2, 0]}>
      <group scale={[w, h, 1]}>
        {/* rim, axis turned to face +z */}
        <mesh rotation-x={Math.PI / 2} scale={[r, d, r]} geometry={unitCylinder(36)} castShadow receiveShadow material={stdMaterial(color, 0.4, 0.3)} />
        <mesh position={[0, 0, faceZ]} scale={[r - rimT, r - rimT, 1]} geometry={unitCircle(36)} material={stdMaterial('#f7f6f2', 0.6, 0, { emissive: '#ffffff', emissiveIntensity: 0.08 })} />
        <mesh position={[0, 0, faceZ + 0.001]} geometry={getClockTicksGeometry()} material={ink} />
      </group>
      {/* hands at 10:10 (hour, minute) and a red second hand */}
      {hand(0.42, 0.03, (-55 / 360) * Math.PI * 2, faceZ + 0.003)}
      {hand(0.66, 0.022, (60 / 360) * Math.PI * 2, faceZ + 0.005)}
      {hand(0.72, 0.008, (200 / 360) * Math.PI * 2, faceZ + 0.007, '#c0392b')}
      <mesh position={[0, 0, faceZ + 0.009]} rotation-x={Math.PI / 2} scale={[pinR, 0.004, pinR]} geometry={unitCylinder(16)} material={ink} />
    </group>
  );
}

const mirrorFaceMatCache = new Map<string, THREE.MeshStandardMaterial>();
function getMirrorFaceMaterial(color: string) {
  let mat = mirrorFaceMatCache.get(color);
  if (!mat) {
    const map = mirrorTexture();
    mat = new THREE.MeshStandardMaterial({ map, color, roughness: 0.06, metalness: 0.3, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.28 });
    mirrorFaceMatCache.set(color, mat);
  }
  return mat;
}

/**
 * One mirror tile: 6 mm glass with a polished bevel round its face (a thin
 * light rim and the faint green of the glass edge), its face a silver sheen
 * with soft glare and no reflected content. Low metalness and a little
 * self-light, as the live view has no environment map to reflect; the
 * photoreal renderer reads the item's 'mirror' type as chrome.
 */
function MirrorTile({ w, h, d, y, color }: { w: number; h: number; d: number; y: number; color: string }) {
  const glassT = Math.min(0.006, d / 2);
  const bevel = Math.min(0.012, w * 0.03, h * 0.03);
  const z = d / 2 - glassT / 2;
  const edge = stdMaterial('#b9d0c6', 0.15, 0.1);
  const rim = stdMaterial('#f4f8f9', 0.12, 0.2, { emissive: '#ffffff', emissiveIntensity: 0.12 });
  return (
    <group position={[0, y, 0]}>
      {/* glass body: its sides show the green glass edge */}
      <mesh position={[0, 0, z]} scale={[w, h, glassT]} geometry={unitBox()} castShadow receiveShadow material={edge} />
      {/* silvered face */}
      <mesh position={[0, 0, d / 2 + 0.0006]} scale={[w - bevel * 2, h - bevel * 2, 1]} geometry={unitPlane()} material={getMirrorFaceMaterial(color)} />
      {/* polished bevel: four light strips round the face */}
      {[-1, 1].map((sy) => (
        <mesh key={`h${sy}`} position={[0, sy * (h / 2 - bevel / 2), d / 2 + 0.0004]} scale={[w, bevel, 1]} geometry={unitPlane()} material={rim} />
      ))}
      {[-1, 1].map((sx) => (
        <mesh key={`v${sx}`} position={[sx * (w / 2 - bevel / 2), 0, d / 2 + 0.0004]} scale={[bevel, h - bevel * 2, 1]} geometry={unitPlane()} material={rim} />
      ))}
      <Box s={[w * 0.8, h * 0.8, d - glassT]} p={[0, 0, -glassT / 2]} c="#3b3f42" rough={0.7} />
    </group>
  );
}

const LEAF_GREENS = ['#3f7a3a', '#4f8f43', '#2f6630', '#6aa451', '#86b85f'];

function seeded(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/**
 * Wall planter with a trailing plant (original, fixed seed so it looks the
 * same every time): a half-round ceramic pot fixed to the wall near the top,
 * a mound of leaves over it and vines with leaves hanging down to the bottom
 * of the item. Everything stays inside w × d × h; back against the wall at -d/2.
 */
function WallPlant({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const parts = useMemo(() => {
    const r = seeded(20261207);
    const mound = Math.min(0.12, h * 0.18);
    const potH = Math.min(0.15, h * 0.22);
    const potTop = h - mound;
    const potW = Math.min(w * 0.7, 0.3);
    const potD = d * 0.9;
    const back = -d / 2;
    type Leaf = { p: [number, number, number]; rot: [number, number, number]; s: number; c: number };
    const leaves: Leaf[] = [];
    const leaf = (x: number, y: number, z: number, s: number) =>
      leaves.push({ p: [x, y, z], rot: [(r() - 0.5) * 1.6, r() * Math.PI * 2, (r() - 0.5) * 1.6], s, c: Math.floor(r() * LEAF_GREENS.length) });
    // mound: leaves on a half-dome over the pot
    for (let i = 0; i < 46; i++) {
      const a = r() * Math.PI;
      const rr = Math.sqrt(r());
      const x = Math.cos(a) * rr * (potW / 2) * 1.15;
      const z = back + Math.sin(a) * rr * potD * 1.05;
      const y = potTop + (1 - rr * rr) * mound * 0.75 + r() * mound * 0.2;
      leaf(Math.max(-w / 2 + 0.03, Math.min(w / 2 - 0.03, x)), Math.min(h - 0.02, y), Math.min(d / 2 - 0.02, z), 0.9 + r() * 0.4);
    }
    // vines: from the pot's front rim down towards the floor of the item
    const vines: THREE.CatmullRomCurve3[] = [];
    const nVines = 6;
    for (let i = 0; i < nVines; i++) {
      const t = (i + 0.5) / nVines;
      const a = Math.PI * (0.12 + t * 0.76);
      const x0 = Math.cos(a) * potW * 0.45;
      const z0 = back + Math.sin(a) * potD * 0.95;
      const len = (potTop - potH * 0.3) * (0.45 + r() * 0.55);
      const sway = (r() - 0.5) * w * 0.35;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 6; k++) {
        const f = k / 6;
        const x = Math.max(-w / 2 + 0.02, Math.min(w / 2 - 0.02, x0 * (1 + f * 0.3) + sway * f * f + Math.sin(f * 5 + i) * 0.015));
        const z = Math.max(back + 0.02, Math.min(d / 2 - 0.02, z0 + 0.02 * Math.sin(f * 3 + i) - f * 0.02));
        pts.push(new THREE.Vector3(x, potTop - potH * 0.3 - f * len, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      vines.push(curve);
      const nl = Math.round(len / 0.045);
      for (let k = 1; k <= nl; k++) {
        const p = curve.getPoint(k / nl);
        const side = k % 2 === 0 ? 1 : -1;
        leaf(p.x + side * 0.018, p.y, Math.min(d / 2 - 0.015, p.z + 0.01), 0.85 - (k / nl) * 0.35 + r() * 0.15);
      }
    }
    return { leaves, vines, potH, potTop, potW, potD, back };
  }, [w, d, h]);
  const stemsGeo = useMemo(() => mergeAndDispose(parts.vines.map((c) => new THREE.TubeGeometry(c, 20, 0.0025, 5, false))), [parts]);
  const leafBatches = useMemo(() => {
    const byColor: TransformedPart[][] = LEAF_GREENS.map(() => []);
    for (const l of parts.leaves) {
      byColor[l.c].push({ p: l.p, rot: l.rot, s: [0.026 * l.s, 0.006 * l.s, 0.04 * l.s] });
    }
    const tpl = unitSphere(8, 5);
    return byColor
      .map((list, ci) => (list.length ? { color: LEAF_GREENS[ci], geo: mergeTemplateParts(tpl, list) } : null))
      .filter((x): x is { color: string; geo: THREE.BufferGeometry } => x !== null);
  }, [parts]);
  useEffect(() => () => stemsGeo.dispose(), [stemsGeo]);
  useEffect(() => () => leafBatches.forEach((b) => b.geo.dispose()), [leafBatches]);
  const { potH, potTop, potW, potD, back } = parts;
  const potMat = stdMaterial(color, 0.45, 0, { side: THREE.DoubleSide });
  const stemMat = stdMaterial('#4d6b33', 0.7);
  return (
    <group>
      {/* wall plate and half-round pot */}
      <Box s={[potW * 0.6, potH * 0.9, 0.008]} p={[0, potTop - potH / 2, back + 0.004]} c={color} rough={0.5} />
      <mesh position={[0, potTop - potH / 2, back]} scale={[potW / 2, 1, potD]} castShadow receiveShadow material={potMat}>
        <cylinderGeometry args={[1, 0.8, potH, 24, 1, true, -Math.PI / 2, Math.PI]} />
      </mesh>
      <mesh position={[0, potTop - 0.012, back]} rotation-x={-Math.PI / 2} scale={[potW / 2 - 0.006, potD - 0.006, 1]} geometry={unitCircle(24, Math.PI, Math.PI)} material={stdMaterial('#3b2d22', 0.95)} />
      <mesh position={[0, potTop - potH, back]} rotation-x={Math.PI / 2} scale={[(potW / 2) * 0.8, potD * 0.8, 1]} geometry={unitCircle(24, 0, Math.PI)} material={potMat} />
      <mesh geometry={stemsGeo} material={stemMat} castShadow />
      {leafBatches.map((b) => (
        <mesh key={b.color} geometry={b.geo} castShadow material={stdMaterial(b.color, 0.55)} />
      ))}
    </group>
  );
}

const FICUS_GREENS = ['#1d3a1c', '#244723', '#2c5329', '#355f2e', '#41702f'];

/** a tube along `curve` whose radius goes from r0 at the start to r1 at the end */
function taperedTube(curve: THREE.Curve<THREE.Vector3>, r0: number, r1: number, segs = 16, radial = 8): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const c = curve.getPointAt(t);
    const r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      v.copy(frames.normals[i]).multiplyScalar(-Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      nrm.push(v.x, v.y, v.z);
      pos.push(c.x + v.x * r, c.y + v.y * r, c.z + v.z * r);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** ficus "ginseng" bonsai: swollen pale root-trunk, a slim leaning stem and a flat dome of glossy leaves, in a black pot on a saucer */
function Bonsai({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const parts = useMemo(() => {
    const r = seeded(20261208);
    const potR = Math.min(0.075, Math.min(w, d) * 0.24);
    const potH = Math.min(0.16, h * 0.34);
    const soil = potH - 0.012;
    const k = potR / 0.075;
    // the swollen root-trunk, turned on a lathe
    const profile = [[0, 0], [0.031, 0], [0.037, 0.012], [0.035, 0.034], [0.028, 0.058], [0.019, 0.082], [0.013, 0.102], [0.011, 0.118]].map(
      ([x, y]) => new THREE.Vector2(x * k, y * k),
    );
    const lean = 0.08;
    const bulbTop = soil + 0.118 * k;
    const bulbTopX = -Math.sin(lean) * 0.118 * k;
    const trunkTop = Math.max(bulbTop + 0.04, h * 0.55);
    const tl = trunkTop - bulbTop;
    const trunk = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bulbTopX, bulbTop - 0.006, 0),
      new THREE.Vector3(bulbTopX - 0.004, bulbTop + tl * 0.4, 0.003),
      new THREE.Vector3(bulbTopX + 0.004, bulbTop + tl * 0.75, -0.002),
      new THREE.Vector3(bulbTopX + 0.008, trunkTop, 0),
    ]);
    const cx = w / 2 - 0.03;
    const cz = d / 2 - 0.03;
    const clamp = (x: number, y: number, z: number): [number, number, number] => [
      Math.max(-cx, Math.min(cx, x)),
      Math.min(h - 0.015, y),
      Math.max(-cz, Math.min(cz, z)),
    ];
    type Leaf = { p: [number, number, number]; rot: [number, number, number]; s: number; c: number };
    const leaves: Leaf[] = [];
    const leaf = (x: number, y: number, z: number, s: number) =>
      leaves.push({ p: clamp(x, y, z), rot: [(r() - 0.5) * 1.1, r() * Math.PI * 2, (r() - 0.5) * 1.1], s, c: Math.floor(r() * FICUS_GREENS.length) });
    // branches fan out from the top of the trunk; leaf clusters at their tips
    const branches: THREE.CatmullRomCurve3[] = [];
    const nb = 7;
    const canopyLow = trunkTop + (h - trunkTop) * 0.15;
    // height of the crown's dome at a fraction rr (0 centre … 1 rim) of its radius
    const dome = (rr: number) => canopyLow + (h - canopyLow) * Math.sqrt(Math.max(0, 1 - rr * rr * 0.92));
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2 + r() * 0.5;
      const reach = 0.55 + r() * 0.3;
      const ex = Math.cos(a) * (w / 2) * reach;
      const ez = Math.sin(a) * (d / 2) * reach;
      const ey = dome(reach) - 0.035;
      const start = trunk.getPointAt(0.82 + r() * 0.18);
      const end = new THREE.Vector3(...clamp(ex, ey, ez));
      const mid = start.clone().lerp(end, 0.5);
      mid.y += 0.02;
      branches.push(new THREE.CatmullRomCurve3([start, mid, end]));
      for (let j = 0; j < 14; j++) {
        const rr = 0.06 * Math.sqrt(r());
        const t = r() * Math.PI * 2;
        leaf(end.x + Math.cos(t) * rr, end.y + (r() - 0.5) * 0.04, end.z + Math.sin(t) * rr, 0.85 + r() * 0.3);
      }
      for (let j = 0; j < 4; j++) {
        const p = branches[i].getPointAt(0.45 + r() * 0.4);
        leaf(p.x, p.y + 0.01, p.z, 0.8 + r() * 0.3);
      }
    }
    // fill the crown so it reads as one dome
    // leaves on the dome's surface, a little depth below it, and under the rim
    for (let i = 0; i < 150; i++) {
      const t = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * 0.98;
      const y = dome(rr) - r() * r() * 0.06;
      leaf(Math.cos(t) * rr * (w / 2 - 0.02), y, Math.sin(t) * rr * (d / 2 - 0.02), 0.8 + r() * 0.35);
    }
    for (let i = 0; i < 30; i++) {
      const t = r() * Math.PI * 2;
      const rr = 0.45 + r() * 0.45;
      leaf(Math.cos(t) * rr * (w / 2 - 0.02), canopyLow - r() * 0.03, Math.sin(t) * rr * (d / 2 - 0.02), 0.8 + r() * 0.3);
    }
    return { potR, potH, soil, profile, trunk, branches, leaves, k, lean };
  }, [w, d, h]);
  const trunkGeo = useMemo(() => taperedTube(parts.trunk, 0.011 * parts.k, 0.006, 20, 10), [parts]);
  const branchGeo = useMemo(() => mergeAndDispose(parts.branches.map((c) => taperedTube(c, 0.005, 0.0022, 10, 6))), [parts]);
  const leafBatches = useMemo(() => {
    const byColor: TransformedPart[][] = FICUS_GREENS.map(() => []);
    for (const l of parts.leaves) byColor[l.c].push({ p: l.p, rot: l.rot, s: [0.012 * l.s, 0.0035 * l.s, 0.022 * l.s] });
    const tpl = unitSphere(10, 6);
    return byColor
      .map((list, ci) => (list.length ? { color: FICUS_GREENS[ci], geo: mergeTemplateParts(tpl, list) } : null))
      .filter((x): x is { color: string; geo: THREE.BufferGeometry } => x !== null);
  }, [parts]);
  useEffect(() => () => trunkGeo.dispose(), [trunkGeo]);
  useEffect(() => () => branchGeo.dispose(), [branchGeo]);
  useEffect(() => () => leafBatches.forEach((b) => b.geo.dispose()), [leafBatches]);
  const { potR, potH, soil, profile, k, lean } = parts;
  const bark = stdMaterial('#bfa780', 0.85);
  const potMat = stdMaterial(color, 0.28, 0.05, { side: THREE.DoubleSide });
  return (
    <group>
      {/* saucer, pot (open at the top so the rim shows) and soil */}
      <mesh position={[0, 0.007, 0]} scale={[potR * 1.03, 0.014, potR * 1.03]} geometry={unitCylinder(32)} castShadow receiveShadow material={stdMaterial(color, 0.3, 0.05)} />
      <mesh position={[0, 0.014 + (potH - 0.014) / 2, 0]} scale={[potR, potH - 0.014, potR]} geometry={unitCylinder(32, true)} castShadow receiveShadow material={potMat} />
      <mesh position={[0, soil, 0]} rotation-x={-Math.PI / 2} scale={[potR - 0.004, potR - 0.004, 1]} geometry={unitCircle(32)} receiveShadow material={stdMaterial('#3e2e20', 0.95)} />
      {/* swollen root-trunk with a second root lobe, then the slim stem */}
      <mesh position={[0, soil, 0]} rotation-z={lean} castShadow receiveShadow material={stdMaterial('#c8b28b', 0.85)}>
        <latheGeometry args={[profile, 20]} />
      </mesh>
      <mesh position={[-0.02 * k, soil + 0.02 * k, 0.012 * k]} scale={[0.022 * k, 0.03 * k, 0.02 * k]} geometry={unitSphere(14, 10)} castShadow material={stdMaterial('#c8b28b', 0.85)} />
      <mesh geometry={trunkGeo} material={bark} castShadow />
      <mesh geometry={branchGeo} material={stdMaterial('#8c7552', 0.8)} castShadow />
      {leafBatches.map((b) => (
        <mesh key={b.color} geometry={b.geo} castShadow material={stdMaterial(b.color, 0.32)} />
      ))}
    </group>
  );
}

// ── Potted plants (其他 > 植物) ──────────────────────────────────────────
// Leaves are flat outlines bent into a gentle arch and a centre fold, then
// placed by a base point, a midrib direction and a facing direction; one
// merged mesh per green keeps each plant to a handful of draw calls.

type Pt = [number, number];
const UP = new THREE.Vector3(0, 1, 0);

/** right half of a leaf outline, base (0,0) to tip (0,1), x ≥ 0; mirrored for the left half */
const LEAF_OUTLINES = {
  monstera: [[0.06, 0.02], [0.2, -0.1], [0.36, -0.06], [0.46, 0.1], [0.49, 0.32], [0.45, 0.56], [0.33, 0.8], [0.16, 0.95]] as Pt[],
  sword: [[0.32, 0.03], [0.46, 0.25], [0.5, 0.55], [0.42, 0.8], [0.22, 0.95]] as Pt[],
  fiddle: [[0.08, 0.03], [0.24, 0.16], [0.3, 0.32], [0.27, 0.45], [0.33, 0.6], [0.38, 0.76], [0.3, 0.91], [0.14, 0.99]] as Pt[],
  frond: [[0.35, 0.05], [0.5, 0.3], [0.42, 0.65], [0.2, 0.92]] as Pt[],
};
type LeafKind = keyof typeof LEAF_OUTLINES;

const leafTemplates = new Map<string, THREE.BufferGeometry>();
/** a unit leaf in the XY plane (tip +y, face +z), arched back along its length and folded along the midrib */
function leafTemplate(kind: LeafKind, arch: number, fold: number, slits = 0): THREE.BufferGeometry {
  const key = `${kind}|${arch}|${fold}|${slits}`;
  const cached = leafTemplates.get(key);
  if (cached) return cached;
  const ctrl = new THREE.SplineCurve([new THREE.Vector2(0, 0), ...LEAF_OUTLINES[kind].map(([x, y]) => new THREE.Vector2(x, y)), new THREE.Vector2(0, 1)]);
  const n = 36;
  const right: THREE.Vector2[] = ctrl.getPoints(n).slice(1, n);
  // monstera: slits cut in from the edge towards the midrib
  if (slits > 0) {
    const out: THREE.Vector2[] = [];
    const at = new Set(Array.from({ length: slits }, (_, i) => Math.round(((i + 1) / (slits + 1)) * (n - 8)) + 3));
    right.forEach((p, i) => {
      out.push(p);
      if (at.has(i) && i + 1 < right.length) {
        const q = right[i + 1];
        const mid = p.clone().lerp(q, 0.5);
        out.push(new THREE.Vector2(Math.max(0.09, mid.x * 0.3), mid.y + 0.04));
      }
    });
    right.splice(0, right.length, ...out);
  }
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  for (const p of right) shape.lineTo(p.x, p.y);
  shape.lineTo(0, 1);
  for (let i = right.length - 1; i >= 0; i--) shape.lineTo(-right[i].x, right[i].y);
  shape.closePath();
  const g = new THREE.ShapeGeometry(shape);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    pos.setZ(i, -arch * y * y - fold * Math.abs(x));
  }
  g.computeVertexNormals();
  leafTemplates.set(key, g);
  return g;
}

const _lx = new THREE.Vector3(), _ly = new THREE.Vector3(), _lz = new THREE.Vector3();
/** places a unit leaf: base point, midrib direction, the way its face looks, length and width */
function leafMatrix(base: THREE.Vector3, dir: THREE.Vector3, face: THREE.Vector3, len: number, wid: number): THREE.Matrix4 {
  _ly.copy(dir).normalize();
  _lz.copy(face).addScaledVector(_ly, -face.dot(_ly)).normalize();
  _lx.crossVectors(_ly, _lz);
  const m = new THREE.Matrix4().makeBasis(_lx.multiplyScalar(wid), _ly.multiplyScalar(len), _lz.multiplyScalar(len));
  return m.setPosition(base);
}

type LeafBatch = { color: string; geo: THREE.BufferGeometry };
/** merges placed leaves into one geometry per colour */
function leafBatches(tpl: THREE.BufferGeometry, colors: string[], leaves: { m: THREE.Matrix4; c: number }[]): LeafBatch[] {
  return colors
    .map((color, ci) => {
      const geos = leaves.filter((l) => l.c === ci).map((l) => tpl.clone().applyMatrix4(l.m));
      return geos.length ? { color, geo: mergeAndDispose(geos) } : null;
    })
    .filter((b): b is LeafBatch => b !== null);
}

/** geometry the component owns: disposed when it changes or unmounts */
function useOwnedGeometry<T>(make: () => T, deps: unknown[], dispose: (v: T) => void): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const v = useMemo(make, deps);
  useEffect(() => () => dispose(v), [v, dispose]);
  return v;
}
const disposeBatches = (bs: LeafBatch[]) => bs.forEach((b) => b.geo.dispose());
const disposeGeo = (g: THREE.BufferGeometry) => g.dispose();

/** a slightly tapered pot, open at the top so its rim shows, with soil `drop` below the rim */
function PlantPot({ r, h, color, rough = 0.4, drop = 0.02 }: { r: number; h: number; color: string; rough?: number; drop?: number }) {
  const mat = stdMaterial(color, rough, 0, { side: THREE.DoubleSide });
  return (
    <group>
      <mesh position={[0, h / 2, 0]} scale={[r, h, r]} geometry={unitCylinder(36, true, 1, 0.84)} castShadow receiveShadow material={mat} />
      <mesh position={[0, 0.002, 0]} rotation-x={Math.PI / 2} scale={[r * 0.84, r * 0.84, 1]} geometry={unitCircle(36)} material={mat} />
      <mesh position={[0, h - drop, 0]} rotation-x={-Math.PI / 2} scale={[r * (1 - (0.16 * drop) / h) - 0.003, r * (1 - (0.16 * drop) / h) - 0.003, 1]} geometry={unitCircle(36)} receiveShadow material={stdMaterial('#3b2c1f', 0.95)} />
    </group>
  );
}

function PlantMeshes({ stems, stemColor, leaves, rough }: { stems?: THREE.BufferGeometry; stemColor?: string; leaves: LeafBatch[]; rough: number }) {
  return (
    <>
      {stems && <mesh geometry={stems} material={stdMaterial(stemColor ?? '#5f7f3a', 0.7)} castShadow />}
      {leaves.map((b) => (
        <mesh key={b.color} geometry={b.geo} castShadow receiveShadow material={stdMaterial(b.color, rough, 0, { side: THREE.DoubleSide })} />
      ))}
    </>
  );
}

const MONSTERA_GREENS = ['#1d4a22', '#245626', '#2c632c', '#336f31'];
/** monstera: big split heart-shaped leaves on long arching stalks */
function Monstera({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const m = Math.min(w, d);
  const potR = Math.min(0.15, m * 0.22);
  const potH = Math.min(0.27, h * 0.3);
  const soil = potH - 0.025;
  const parts = useMemo(() => {
    const r = seeded(20261209);
    const stalks: THREE.CatmullRomCurve3[] = [];
    const leaves: { m: THREE.Matrix4; c: number }[] = [];
    const n = 11;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4 + r() * 0.4;
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const half = Math.abs(u.x) * (w / 2) + Math.abs(u.z) * (d / 2) - 0.03;
      const len = Math.min(0.36, m * 0.42) * (0.75 + r() * 0.3);
      const droop = 0.25 + r() * 0.55;
      const reach = Math.max(0.04, half - len * Math.cos(droop)) * (0.55 + r() * 0.45);
      const top = soil + (h - soil - 0.06) * (0.45 + r() * 0.5);
      const start = new THREE.Vector3(u.x * 0.02, soil, u.z * 0.02);
      const end = u.clone().multiplyScalar(reach).setY(Math.min(top, h - 0.04 - len * 0.1));
      const mid = start.clone().lerp(end, 0.45).setY(start.y + (end.y - start.y) * 0.85);
      stalks.push(new THREE.CatmullRomCurve3([start, mid, end]));
      const dir = u.clone().multiplyScalar(Math.cos(droop)).addScaledVector(UP, -Math.sin(droop));
      const face = UP.clone().multiplyScalar(Math.cos(droop)).addScaledVector(u, Math.sin(droop));
      leaves.push({ m: leafMatrix(end, dir, face, len, len * 1.05), c: Math.floor(r() * MONSTERA_GREENS.length) });
    }
    return { stalks, leaves };
  }, [w, d, h, m, soil]);
  const stems = useOwnedGeometry(() => mergeAndDispose(parts.stalks.map((c) => taperedTube(c, 0.007, 0.0045, 14, 6))), [parts], disposeGeo);
  const leaves = useOwnedGeometry(() => leafBatches(leafTemplate('monstera', 0.12, 0.06, 4), MONSTERA_GREENS, parts.leaves), [parts], disposeBatches);
  return (
    <group>
      <PlantPot r={potR} h={potH} color={color} rough={0.3} drop={0.025} />
      <PlantMeshes stems={stems} stemColor="#56773a" leaves={leaves} rough={0.4} />
    </group>
  );
}

const SNAKE_GREENS = ['#253f22', '#2f4d29', '#3a5b2f', '#5f7a35'];
/** snake plant: stiff upright sword leaves, slightly channelled, fanning out of the pot */
function SnakePlant({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const m = Math.min(w, d);
  const potR = Math.min(0.14, m * 0.4);
  const potH = Math.min(0.24, h * 0.28);
  const soil = potH - 0.02;
  const parts = useMemo(() => {
    const r = seeded(20261210);
    const leaves: { m: THREE.Matrix4; c: number }[] = [];
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const rr = potR * 0.55 * Math.sqrt(r());
      const base = new THREE.Vector3(Math.cos(a) * rr, soil - 0.01, Math.sin(a) * rr);
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const room = Math.max(0.02, Math.min(w, d) / 2 - 0.02 - rr);
      const len = (h - soil) * (0.6 + r() * 0.4);
      const lean = Math.min(0.06 + (rr / potR) * 0.25 + r() * 0.08, Math.asin(Math.min(1, room / len)));
      const dir = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(u, Math.sin(lean));
      const t = r() * Math.PI * 2;
      const face = new THREE.Vector3(Math.cos(t), 0, Math.sin(t));
      leaves.push({ m: leafMatrix(base, dir, face, len * Math.cos(lean) > h - soil ? (h - soil) / Math.cos(lean) : len, 0.05 + r() * 0.025), c: Math.floor(r() * SNAKE_GREENS.length) });
    }
    return { leaves };
  }, [w, d, h, potR, soil]);
  const leaves = useOwnedGeometry(() => leafBatches(leafTemplate('sword', 0.03, 0.18), SNAKE_GREENS, parts.leaves), [parts], disposeBatches);
  return (
    <group>
      <PlantPot r={potR} h={potH} color={color} rough={0.75} />
      <PlantMeshes leaves={leaves} rough={0.45} />
    </group>
  );
}

const FIDDLE_GREENS = ['#24502a', '#2d5d2d', '#386a33', '#44783a'];
/** fiddle-leaf fig: a slim tree with big violin-shaped leaves crowding its upper half */
function FiddleFig({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const m = Math.min(w, d);
  const potR = Math.min(0.19, m * 0.36);
  const potH = Math.min(0.32, h * 0.2);
  const soil = potH - 0.03;
  const parts = useMemo(() => {
    const r = seeded(20261211);
    const top = h - 0.08;
    const trunk = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, soil, 0),
      new THREE.Vector3(0.012, soil + (top - soil) * 0.35, 0.006),
      new THREE.Vector3(-0.01, soil + (top - soil) * 0.7, -0.004),
      new THREE.Vector3(0.006, top, 0),
    ]);
    const leaves: { m: THREE.Matrix4; c: number }[] = [];
    const n = 36;
    for (let i = 0; i < n; i++) {
      const t = 0.32 + 0.68 * Math.pow(i / (n - 1), 0.8);
      const p = trunk.getPointAt(t);
      const a = i * 2.4;
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const half = Math.abs(u.x) * (w / 2) + Math.abs(u.z) * (d / 2) - 0.02;
      const elev = 0.1 + t * 0.45 + r() * 0.3;
      let len = Math.min(0.3, m * 0.48) * (0.75 + r() * 0.3) * (1 - (t - 0.3) * 0.3);
      len = Math.min(len, (half - 0.02) / Math.max(0.2, Math.cos(elev)), (h - 0.01 - p.y) / Math.max(0.05, Math.sin(elev)));
      const base = p.clone().addScaledVector(u, 0.015);
      const dir = u.clone().multiplyScalar(Math.cos(elev)).addScaledVector(UP, Math.sin(elev));
      const face = UP.clone().multiplyScalar(Math.cos(elev)).addScaledVector(u, -Math.sin(elev));
      leaves.push({ m: leafMatrix(base, dir, face, len, len * 0.62), c: Math.floor(r() * FIDDLE_GREENS.length) });
    }
    return { trunk, leaves };
  }, [w, d, h, m, soil]);
  const stems = useOwnedGeometry(() => taperedTube(parts.trunk, 0.02, 0.008, 24, 10), [parts], disposeGeo);
  const leaves = useOwnedGeometry(() => leafBatches(leafTemplate('fiddle', 0.1, 0.08), FIDDLE_GREENS, parts.leaves), [parts], disposeBatches);
  return (
    <group>
      <PlantPot r={potR} h={potH} color={color} rough={0.9} drop={0.03} />
      {/* woven basket: a few darker bands */}
      {[0.25, 0.5, 0.75].map((f) => (
        <mesh key={f} position={[0, potH * f, 0]} scale={[potR * (0.84 + 0.16 * f) + 0.002, 0.012, potR * (0.84 + 0.16 * f) + 0.002]} geometry={unitCylinder(36, true)} material={stdMaterial('#9c7c50', 0.95, 0, { side: THREE.DoubleSide })} />
      ))}
      <PlantMeshes stems={stems} stemColor="#7a6a55" leaves={leaves} rough={0.35} />
    </group>
  );
}

const PALM_GREENS = ['#4c7a2c', '#5a8a34', '#689a3c', '#78a745'];
/** areca palm: clustered yellow-green canes with arching feathery fronds */
function ArecaPalm({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const m = Math.min(w, d);
  const potR = Math.min(0.2, m * 0.24);
  const potH = Math.min(0.34, h * 0.24);
  const soil = potH - 0.025;
  const parts = useMemo(() => {
    const r = seeded(20261212);
    const canes: THREE.CatmullRomCurve3[] = [];
    const rachises: THREE.CatmullRomCurve3[] = [];
    const leaves: { m: THREE.Matrix4; c: number }[] = [];
    const nCanes = 9;
    const frond = (from: THREE.Vector3, a: number, scale: number) => {
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const half = Math.abs(u.x) * (w / 2) + Math.abs(u.z) * (d / 2) - 0.04;
      const radial = from.x * u.x + from.z * u.z;
      const F = Math.max(0.12, Math.min(scale, (half - radial) / 0.55, (h - 0.02 - from.y) / 0.2));
      const pts = [
        from.clone(),
        from.clone().addScaledVector(u, 0.15 * F).addScaledVector(UP, 0.18 * F),
        from.clone().addScaledVector(u, 0.38 * F).addScaledVector(UP, 0.16 * F),
        from.clone().addScaledVector(u, 0.55 * F).addScaledVector(UP, -0.02 * F),
      ];
      const c = new THREE.CatmullRomCurve3(pts);
      rachises.push(c);
      const per = 17;
      for (let k = 1; k <= per; k++) {
        const t = 0.12 + (k / per) * 0.88;
        const p = c.getPointAt(t);
        const T = c.getTangentAt(t);
        const S = new THREE.Vector3().crossVectors(T, UP).normalize();
        for (const side of [-1, 1]) {
          const dir = S.clone().multiplyScalar(side * 0.75).addScaledVector(T, 0.6).addScaledVector(UP, -0.3 - t * 0.3);
          const len = (0.2 * F * (1 - 0.55 * t) + 0.04) * (0.9 + r() * 0.2);
          leaves.push({ m: leafMatrix(p, dir, UP, len, 0.022 + r() * 0.006), c: Math.floor(r() * PALM_GREENS.length) });
        }
      }
    };
    for (let i = 0; i < nCanes; i++) {
      const a = i * 2.4 + r() * 0.5;
      const u = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const rr = potR * 0.45 * Math.sqrt(r());
      const base = u.clone().multiplyScalar(rr).setY(soil);
      const topY = soil + (h - soil) * (0.3 + r() * 0.42);
      const top = u.clone().multiplyScalar(rr + 0.04 + r() * 0.1).setY(topY);
      const mid = base.clone().lerp(top, 0.5).addScaledVector(u, -0.015);
      const cane = new THREE.CatmullRomCurve3([base, mid, top]);
      canes.push(cane);
      const scale = 0.75 + r() * 0.35;
      frond(top, a + (r() - 0.5) * 0.5, scale);
      frond(cane.getPointAt(0.65), a + (r() < 0.5 ? -1 : 1) * (0.9 + r() * 0.6), scale * 0.8);
    }
    return { canes, rachises, leaves };
  }, [w, d, h, potR, soil]);
  const stems = useOwnedGeometry(
    () => mergeAndDispose([...parts.canes.map((c) => taperedTube(c, 0.009, 0.006, 12, 7)), ...parts.rachises.map((c) => taperedTube(c, 0.004, 0.0015, 14, 5))]),
    [parts],
    disposeGeo,
  );
  const leaves = useOwnedGeometry(() => leafBatches(leafTemplate('frond', 0.25, 0.2), PALM_GREENS, parts.leaves), [parts], disposeBatches);
  return (
    <group>
      <PlantPot r={potR} h={potH} color={color} rough={0.5} drop={0.025} />
      <PlantMeshes stems={stems} stemColor="#9aa04f" leaves={leaves} rough={0.5} />
    </group>
  );
}

let haloTex: THREE.CanvasTexture | null = null;
let haloMat: THREE.MeshBasicMaterial | null = null;
/** soft warm pool of light, transparent at the edge (shared by all wall lamps) */
function lampHaloMaterial(): THREE.MeshBasicMaterial {
  if (haloMat) return haloMat;
  if (!haloTex) {
    const S = 128;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grad.addColorStop(0, 'rgba(255,214,150,0.75)');
    grad.addColorStop(0.35, 'rgba(255,200,130,0.32)');
    grad.addColorStop(1, 'rgba(255,190,120,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    haloTex = new THREE.CanvasTexture(c);
    haloTex.colorSpace = THREE.SRGBColorSpace;
  }
  haloMat = new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  return haloMat;
}

/**
 * Wall lamp: a round brass plate on the wall, a curved arm reaching out and
 * up to a fabric cone shade (open top and bottom) that glows warm round a lit
 * bulb, and a soft light pool on the wall above and below. No real light
 * source in the live view (the glow is emissive; the path tracer lights from
 * emissive surfaces). Back against the wall at -d/2.
 */
function WallLamp({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const back = -d / 2;
  const rb = Math.min(w / 2, d * 0.42);
  const rt = rb * 0.62;
  const sh = h * 0.55;
  const shadeZ = d / 2 - rb;
  const shadeY = h - sh / 2;
  const bulbY = shadeY - sh * 0.1;
  const plateY = h * 0.3;
  const plateR = Math.min(0.045, w * 0.22);
  const bulbR = Math.min(0.028, rt * 0.6);
  const arm = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, plateY, back + 0.012),
      new THREE.Vector3(0, plateY + 0.01, back + (shadeZ - back) * 0.45),
      new THREE.Vector3(0, plateY + (bulbY - plateY) * 0.55, shadeZ - 0.005),
      new THREE.Vector3(0, bulbY - 0.03, shadeZ),
    ]);
    return new THREE.TubeGeometry(curve, 20, 0.006, 8, false);
  }, [plateY, back, shadeZ, bulbY]);
  useEffect(() => () => arm.dispose(), [arm]);
  const brass = stdMaterial('#b08d57', 0.3, 0.75, { emissive: '#3a2a14', emissiveIntensity: 0.25 });
  const shadeMat = stdMaterial(color, 0.9, 0, { side: THREE.DoubleSide, emissive: '#ffc98a', emissiveIntensity: 0.55 });
  const haloS = Math.min(0.9, Math.max(w, h) * 2.2);
  return (
    <group>
      {/* wall plate */}
      <mesh position={[0, plateY, back + 0.006]} rotation-x={Math.PI / 2} scale={[plateR, 0.012, plateR]} geometry={unitCylinder(24)} castShadow material={brass} />
      <mesh geometry={arm} material={brass} castShadow />
      {/* bulb holder and lit bulb */}
      <mesh position={[0, bulbY - 0.03, shadeZ]} scale={[0.014, 0.035, 0.014]} geometry={unitCylinder(14)} material={brass} />
      <mesh position={[0, bulbY + 0.012, shadeZ]} scale={[bulbR, bulbR, bulbR]} geometry={unitSphere(16, 10)} material={basicMaterial('#fff4dc')} />
      {/* fabric shade glowing from inside */}
      <mesh position={[0, shadeY, shadeZ]} castShadow material={shadeMat}>
        <cylinderGeometry args={[rt, rb, sh, 32, 1, true]} />
      </mesh>
      {/* thin brass rims top and bottom */}
      {[
        [shadeY + sh / 2, rt],
        [shadeY - sh / 2, rb],
      ].map(([y, r]) => (
        <mesh key={y} position={[0, y, shadeZ]} rotation-x={Math.PI / 2} material={brass}>
          <torusGeometry args={[r, 0.0025, 6, 32]} />
        </mesh>
      ))}
      {/* light pool on the wall */}
      {/* a view-only effect: not exported, not clickable */}
      <mesh position={[0, bulbY, back + 0.002]} scale={[haloS, haloS * 1.3, 1]} geometry={unitPlane()} renderOrder={1} userData={NO_EXPORT} raycast={noRaycast} material={lampHaloMaterial()} />
    </group>
  );
}

const galleryPrintMatCache = new Map<number, THREE.MeshStandardMaterial>();
function getGalleryPrintMaterial(print: number) {
  let mat = galleryPrintMatCache.get(print);
  if (!mat) {
    const map = galleryPrint(print);
    mat = new THREE.MeshStandardMaterial({ map, roughness: 0.85, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.1 });
    galleryPrintMatCache.set(print, mat);
  }
  return mat;
}

/** a thin frame (item colour) with a white mat round a print; centred at p, back on the wall */
function FramedPrint({ fw, fh, d, p, print, color }: { fw: number; fh: number; d: number; p: [number, number, number]; print: number; color: string }) {
  const bar = Math.min(0.02, fw * 0.08);
  const mat = Math.min(0.05, fw * 0.14);
  const frameMat = stdMaterial(color, 0.5, 0.1);
  const z = d / 2;
  const frameGeo = useMemo(
    () =>
      mergeBoxes([
        { p: [0, fh / 2 - bar / 2, 0], s: [fw, bar, d] },
        { p: [0, -(fh / 2 - bar / 2), 0], s: [fw, bar, d] },
        { p: [fw / 2 - bar / 2, 0, 0], s: [bar, fh - bar * 2, d] },
        { p: [-(fw / 2 - bar / 2), 0, 0], s: [bar, fh - bar * 2, d] },
      ]),
    [fw, fh, d, bar],
  );
  useEffect(() => () => frameGeo.dispose(), [frameGeo]);
  return (
    <group position={p}>
      <Box s={[fw, fh, d * 0.6]} p={[0, 0, -d * 0.2]} c="#f6f4ef" rough={0.9} />
      <mesh geometry={frameGeo} castShadow material={frameMat} />
      <mesh position={[0, 0, z * 0.2 + 0.001]} scale={[fw - (bar + mat) * 2, fh - (bar + mat) * 2, 1]} geometry={unitPlane()} material={getGalleryPrintMaterial(print)} />
    </group>
  );
}

/** three framed prints in a row, the middle one larger, all centred on one line */
function GalleryFrames({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const gap = Math.min(0.06, w * 0.05);
  const inner = w - gap * 2;
  const side = inner * 0.3;
  const mid = inner * 0.4;
  const sideH = h * 0.74;
  return (
    <group>
      <FramedPrint fw={side} fh={sideH} d={d} p={[-w / 2 + side / 2, h / 2, 0]} print={0} color={color} />
      <FramedPrint fw={mid} fh={h} d={d} p={[0, h / 2, 0]} print={1} color={color} />
      <FramedPrint fw={side} fh={sideH} d={d} p={[w / 2 - side / 2, h / 2, 0]} print={2} color={color} />
    </group>
  );
}

/**
 * Floating wooden shelf (item colour) with ornaments standing on it: a row
 * of books with one leaning, a white vase, a small potted plant and a framed
 * photo leaning on the wall. Back against the wall at -d/2.
 */
function DecorShelf({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = Math.min(0.03, h * 0.12);
  const room = h - t;
  const back = -d / 2;
  const books = [
    { c: '#3e5c76', hh: 0.85, ww: 0.03 },
    { c: '#c9b79c', hh: 0.75, ww: 0.025 },
    { c: '#8a4f3d', hh: 0.92, ww: 0.035 },
    { c: '#e8e2d6', hh: 0.7, ww: 0.028 },
  ];
  const bookD = Math.min(0.15, d * 0.75);
  let x = -w / 2 + 0.04;
  const vaseR = Math.min(0.045, d * 0.25);
  const potR = Math.min(0.05, d * 0.25);
  const leafBatches = useMemo(() => {
    const r = seeded(77);
    const byColor: TransformedPart[][] = LEAF_GREENS.map(() => []);
    for (let i = 0; i < 14; i++) {
      byColor[i % LEAF_GREENS.length].push({
        p: [(r() - 0.5) * potR * 2.2, room * 0.45 + r() * room * 0.25, (r() - 0.5) * potR * 1.6],
        rot: [(r() - 0.5) * 1.5, r() * Math.PI * 2, (r() - 0.5) * 1.5],
        s: [0.02, 0.005, 0.035],
      });
    }
    const tpl = unitSphere(8, 5);
    return byColor
      .map((list, ci) => (list.length ? { color: LEAF_GREENS[ci], geo: mergeTemplateParts(tpl, list) } : null))
      .filter((x): x is { color: string; geo: THREE.BufferGeometry } => x !== null);
  }, [potR, room]);
  useEffect(() => () => leafBatches.forEach((b) => b.geo.dispose()), [leafBatches]);
  return (
    <group>
      <mesh position={[0, t / 2, 0]} scale={[w, t, d]} geometry={unitBox()} castShadow receiveShadow material={stdMaterial(color, 0.6)} />
      {books.map((b, i) => {
        const bh = Math.min(0.24, room) * b.hh;
        const bx = x + b.ww / 2;
        x += b.ww + 0.002;
        return <Box key={i} s={[b.ww, bh, bookD]} p={[bx, t + bh / 2, back + bookD / 2 + 0.01]} c={b.c} rough={0.7} />;
      })}
      {/* a book leaning on the row */}
      <group position={[x + 0.035, t, back + bookD / 2 + 0.01]} rotation-z={-0.38}>
        <Box s={[0.028, Math.min(0.22, room) * 0.85, bookD]} p={[0.014, (Math.min(0.22, room) * 0.85) / 2, 0]} c="#6f7f5b" rough={0.7} />
      </group>
      {/* vase */}
      <group position={[w * 0.08, t, 0]}>
        <mesh position={[0, room * 0.28, 0]} scale={[vaseR, vaseR, vaseR]} geometry={unitSphere(18, 12)} castShadow material={stdMaterial('#f2efe8', 0.3)} />
        <mesh position={[0, room * 0.28 + vaseR * 0.9 + room * 0.12, 0]} castShadow material={stdMaterial('#f2efe8', 0.3)}>
          <cylinderGeometry args={[vaseR * 0.32, vaseR * 0.42, room * 0.24, 16]} />
        </mesh>
        <mesh position={[0, room * 0.06, 0]} material={stdMaterial('#f2efe8', 0.3)}>
          <cylinderGeometry args={[vaseR * 0.7, vaseR * 0.6, room * 0.12, 16]} />
        </mesh>
      </group>
      {/* potted plant */}
      <group position={[w * 0.28, t, d * 0.05]}>
        <mesh position={[0, room * 0.17, 0]} castShadow material={stdMaterial('#c96f4a', 0.75)}>
          <cylinderGeometry args={[potR, potR * 0.78, room * 0.34, 16]} />
        </mesh>
        {leafBatches.map((b) => (
          <mesh key={b.color} geometry={b.geo} castShadow material={stdMaterial(b.color, 0.55)} />
        ))}
      </group>
      {/* small framed photo leaning on the wall */}
      <group position={[w / 2 - 0.09, t, back + 0.03]} rotation-x={-0.12}>
        <FramedPrint fw={0.13} fh={Math.min(0.17, room * 0.9)} d={0.012} p={[0, Math.min(0.17, room * 0.9) / 2, 0]} print={2} color="#d8c3a0" />
      </group>
    </group>
  );
}

let macrameMat: THREE.MeshStandardMaterial | null = null;
function getMacrameMaterial() {
  if (!macrameMat) {
    macrameMat = new THREE.MeshStandardMaterial({ map: macrameTexture(), alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, roughness: 0.95 });
  }
  return macrameMat;
}

/** macramé hanging: a wooden rod (item colour) and a cut-out cord texture below it */
function Macrame({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rodR = Math.min(0.012, d * 0.4);
  const rodY = h - rodR * 2;
  const clothW = w * 0.82;
  const clothH = rodY - 0.005;
  return (
    <group>
      <mesh position={[0, rodY, 0]} rotation-z={Math.PI / 2} scale={[rodR, w, rodR]} geometry={unitCylinder(14)} castShadow material={stdMaterial(color, 0.6)} />
      {/* string the rod hangs from */}
      <mesh position={[0, rodY + rodR, -d / 4]} rotation-z={Math.PI / 2} material={stdMaterial('#e8dfcc', 0.9)}>
        <torusGeometry args={[Math.min(w * 0.3, h - rodY), 0.0015, 4, 20, Math.PI]} />
      </mesh>
      <mesh position={[0, rodY - clothH / 2, 0.004]} scale={[clothW, clothH, 1]} geometry={unitPlane()} castShadow material={getMacrameMaterial()} />
    </group>
  );
}

let rattanMat: THREE.MeshStandardMaterial | null = null;
function getRattanMaterial() {
  if (!rattanMat) {
    rattanMat = new THREE.MeshStandardMaterial({ map: rattanTexture(), roughness: 0.9 });
  }
  return rattanMat;
}

/** three round woven rattan baskets of different sizes hung flat on the wall */
function WallBaskets({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r1 = Math.min(h / 2, w * 0.28);
  const r2 = r1 * 0.62;
  const r3 = r1 * 0.45;
  const discs: [number, number, number][] = [
    [-w / 2 + r1, h / 2, r1],
    [w / 2 - r2, h - r2, r2],
    [w / 2 - r2 - (r3 * 0.2), r3, r3],
  ];
  const depth = d * 0.8;
  const wall = stdMaterial(color, 0.85, 0, { side: THREE.DoubleSide });
  return (
    <group>
      {discs.map(([x, y, r], i) => (
        <group key={i} position={[x, y, -d / 2]}>
          {/* woven base against the wall */}
          <mesh position={[0, 0, 0.003]} scale={[r * 0.86, r * 0.86, 1]} geometry={unitCircle(28)} receiveShadow material={getRattanMaterial()} />
          {/* shallow flared side */}
          <mesh position={[0, 0, depth / 2]} rotation-x={Math.PI / 2} castShadow material={wall}>
            <cylinderGeometry args={[r, r * 0.86, depth, 28, 1, true]} />
          </mesh>
          {/* rolled rim */}
          <mesh position={[0, 0, depth]} material={stdMaterial('#a97c46', 0.8)}>
            <torusGeometry args={[r, Math.min(0.008, r * 0.06), 6, 32]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function SlidingDoor({ w, h, x, y, z }: { w: number; h: number; x: number; y: number; z: number }) {
  const map = useMemo(() => {
    const t = floralTexture().clone();
    t.repeat.set(w / TILE_W, h / TILE_H);
    t.needsUpdate = true;
    return t;
  }, [w, h]);
  useEffect(() => () => map.dispose(), [map]);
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
        <mesh key={s} position={[s * (w / 2 - edge / 2), 0, 0.002]} castShadow material={stdMaterial(TRACK, 0.45, 0.1)}>
          <boxGeometry args={[edge, h, t + 0.008]} />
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
  const mat = basicMaterial('#8d9196');
  return (
    <>
      {[
        [-0.24, -0.2],
        [0.24, -0.2],
        [-0.24, 0.2],
        [0.24, 0.2],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x * w, y + 0.002, z * d]} rotation-x={-Math.PI / 2} material={mat}>
          <ringGeometry args={[r * 0.82, r, 36]} />
        </mesh>
      ))}
    </>
  );
}

const GLASS = '#1d232b';
const FRAME_BLACK = '#1f2022';
const SEAM = '#b9bcbf';
const HANDLE = '#d4d7da';
/** light anodised aluminium (kept low-metal: the scene has no environment map to reflect) */
const ALU = '#dfe2e5';
const RAIL = '#c9ccce';
const TRACK = '#eeeeec';
const STEEL = '#c4c7ca';
const BLACK = '#25272b';
