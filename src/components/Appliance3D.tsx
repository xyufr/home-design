import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import { floralTexture, TILE_H, TILE_W } from '../lib/floralTexture';
import { BIRCH_TILE, birchTexture } from '../lib/birchTexture';
import { MOSAIC_TILE, mosaicTexture } from '../lib/mosaicTexture';
import { paintingTexture } from '../lib/paintingTexture';
import { mirrorTexture } from '../lib/mirrorTexture';
import { galleryPrint, macrameTexture, rattanTexture, wickerTexture } from '../lib/decorTextures';
import { basicMaterial, brushedMetalMaterial, doorSatinMaterial, frostedGlassMaterial, glassMaterial, stdMaterial, tvGlassMaterial } from '../lib/sharedMaterials';
import { cabinetWoodMaterial, countertopStoneMaterial } from '../lib/furnitureMaterials';
import { milledBox, mergeAndDispose, mergeBoxes, mergeTemplateParts, unitBox, unitCircle, unitCylinder, unitPlane, unitSphere, type BoxPart, type TransformedPart } from '../lib/sharedGeometries';
import { qmm, useCachedGeometry } from '../lib/resourceCache';
import { isFurnitureKind, type ApplianceKind } from '../lib/appliances';
import { FurnitureModel } from './FurnitureModels';
import { NO_EXPORT } from '../lib/exportGlb';
import type { Dimensions } from '../types/scene';

const noRaycast = () => null;

type Triple = [number, number, number];

/** Rolled enamel and injection-moulded edges. Small trim keeps the unit cube. */
function Shell({ s, p, material }: { s: Triple; p: Triple; material: THREE.Material }) {
  const [w, h, d] = s;
  const r = Math.min(0.018, Math.min(...s) * 0.095);
  const geo = useCachedGeometry(r >= 0.001 ? 'shell|' + s.map(qmm).join('|') : null, () => milledBox(w, h, d, r));
  return <mesh position={p} scale={geo ? 1 : s} geometry={geo ?? unitBox()} castShadow receiveShadow material={material} />;
}

function Box({ s, p, c, rough = 0.45, metal = 0 }: { s: [number, number, number]; p: [number, number, number]; c: string; rough?: number; metal?: number }) {
  return <Shell p={p} s={s} material={stdMaterial(c, rough, metal)} />;
}

/** Static same-material boxes merged into 1 shared, ref-counted BufferGeometry (1 draw call). */
function MergedBoxes({
  cacheKey,
  parts,
  material,
  castShadow = true,
  receiveShadow = true,
}: {
  cacheKey: string;
  parts: readonly BoxPart[];
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const geo = useCachedGeometry(cacheKey, () => mergeAndDispose(parts.map(({ p, s, rot }) => {
    const part = Math.min(...s) >= 0.01 ? milledBox(...s, 0.0025) : new THREE.BoxGeometry(...s);
    if (rot) part.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)));
    return part.translate(...p);
  })));
  return geo ? <mesh geometry={geo} castShadow={castShadow} receiveShadow={receiveShadow} material={material} /> : null;
}

/** Static same-material cylinders merged into 1 shared, ref-counted BufferGeometry. */
function MergedCylinders({
  cacheKey,
  parts,
  segments = 16,
  material,
  castShadow = false,
  receiveShadow = false,
}: {
  cacheKey: string;
  parts: readonly TransformedPart[];
  segments?: number;
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}) {
  const geo = useCachedGeometry(cacheKey, () => mergeTemplateParts(unitCylinder(segments), parts));
  return geo ? <mesh geometry={geo} castShadow={castShadow} receiveShadow={receiveShadow} material={material} /> : null;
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
      <mesh position={[0, 0.018, 0]} rotation-x={Math.PI / 2} material={brushedMetalMaterial('#646970')}>
        <torusGeometry args={[r * 0.81, r * 0.065, 6, 32]} />
      </mesh>
      <mesh position={[0, 0.026, 0]} scale={[r * 0.74, 0.006, r * 0.74]} geometry={unitCylinder(28)} material={stdMaterial(GLASS, 0.1, 0.3)} />
    </group>
  );
}

/**
 * Generic appliance models built from boxes and cylinders (original, no
 * downloaded assets). Local frame as for furniture: origin at the bottom
 * centre of the footprint, front facing +z.
 */
export const Appliance3D = memo(function Appliance3D({ kind, dims, color, doors = 1, shelves = 4, chaise = 'right', hinge = 'right', picture = 0 }: { kind: ApplianceKind; dims: Dimensions; color: string; doors?: number; shelves?: number; chaise?: 'left' | 'right'; hinge?: 'left' | 'right'; /** which painting a canvas print shows (see paintingTexture) */ picture?: number }) {
  const { width: w, depth: d, height: h } = dims;
  const front = d / 2 + 0.003;
  if (isFurnitureKind(kind)) return <FurnitureModel kind={kind} dims={dims} color={color} doors={doors} shelves={shelves} chaise={chaise} />;

  switch (kind) {
    case 'tv':
    case 'tvWall': {
      const legs = kind === 'tv' ? Math.min(0.08, h * 0.12) : 0;
      const ph = h - legs;
      const pd = Math.min(0.045, d);
      const bezelMat = brushedMetalMaterial('#202328', 0.28, 0.72);
      return (
        <group>
          {/* slim anodized TV chassis & metallic trim */}
          <Shell p={[0, legs + ph / 2, 0]} s={[w, ph, pd]} material={bezelMat} />
          {/* deep OLED anti-reflective glass panel catching room HDRI reflections */}
          <mesh position={[0, legs + ph / 2, pd / 2 + 0.002]} material={tvGlassMaterial('#090c11')}>
            <planeGeometry args={[w - 0.018, ph - 0.022]} />
          </mesh>
          {/* subtle bottom brushed aluminum chin accent */}
          <mesh position={[0, legs + 0.006, pd / 2 + 0.0025]} scale={[w - 0.006, 0.01, 0.003]} geometry={unitBox()} material={brushedMetalMaterial('#585d66', 0.24, 0.85)} />
          {kind === 'tv' &&
            [-1, 1].map((s) => (
              <mesh key={s} position={[s * w * 0.36, legs / 2, 0]} scale={[0.036, legs, d * 0.88]} geometry={unitBox()} castShadow material={bezelMat} />
            ))}
        </group>
      );
    }
    case 'monitor': {
      // a flat panel on a neck and a foot plate; the height includes the stand
      const panelT = 0.022;
      const ph = Math.min(h - 0.08, w * 0.6);
      const baseD = Math.min(d, 0.2);
      const neckZ = -baseD * 0.25;
      const standMat = brushedMetalMaterial(STEEL, 0.26, 0.84);
      return (
        <group>
          <Shell p={[0, 0.006, 0]} s={[Math.min(w * 0.38, 0.26), 0.012, baseD]} material={standMat} />
          <mesh position={[0, (h - ph * 0.55) / 2, neckZ]} scale={[0.045, h - ph * 0.55, 0.025]} geometry={unitBox()} castShadow material={standMat} />
          <Box s={[w, ph, panelT]} p={[0, h - ph / 2, neckZ + 0.025]} c={color} rough={0.32} metal={0.25} />
          <mesh position={[0, h - ph / 2 + 0.004, neckZ + 0.025 + panelT / 2 + 0.001]} material={tvGlassMaterial('#0b0f16')}>
            <planeGeometry args={[w - 0.016, ph - 0.028]} />
          </mesh>
        </group>
      );
    }
    case 'laptop': {
      // base on the desk, lid hinged at the back and tilted back a little
      const baseT = 0.016;
      const tilt = 0.26;
      const lid = Math.max(0.05, (h - baseT) / Math.cos(tilt));
      const aluMat = brushedMetalMaterial(color, 0.26, 0.85);
      return (
        <group>
          <Shell p={[0, baseT / 2, 0]} s={[w, baseT, d]} material={aluMat} />
          <Box s={[w * 0.86, 0.001, d * 0.46]} p={[0, baseT + 0.0005, -d * 0.12]} c="#2b2d31" rough={0.6} />
          <Box s={[w * 0.32, 0.001, d * 0.26]} p={[0, baseT + 0.0005, d * 0.3]} c="#b4b7bb" rough={0.28} metal={0.5} />
          <group position={[0, baseT, -d / 2 + 0.004]} rotation={[-tilt, 0, 0]}>
            <mesh position={[0, lid / 2, 0]} scale={[w, lid, 0.007]} geometry={unitBox()} castShadow material={aluMat} />
            <mesh position={[0, lid / 2 + 0.005, 0.0036]} material={tvGlassMaterial('#0d1118')}>
              <planeGeometry args={[w - 0.02, lid - 0.03]} />
            </mesh>
          </group>
        </group>
      );
    }
    case 'fridge': {
      const split = h * 0.62;
      const doorDepth = Math.min(0.05, d * 0.4);
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${hinge}`;
      // handles sit on the side opposite the hinge
      const hx = (hinge === 'right' ? -1 : 1) * (w / 2 - 0.06);
      const handles: BoxPart[] = [
        { p: [hx, split + 0.25, d / 2 + 0.025], s: [0.025, 0.35, 0.03] },
        { p: [hx, split - 0.22, d / 2 + 0.025], s: [0.025, 0.3, 0.03] },
      ];
      for (const handle of handles.slice()) {
        for (const end of [-1, 1]) handles.push({ p: [hx, handle.p[1] + end * handle.s[1] * 0.41, d / 2 + 0.005], s: [0.018, 0.018, 0.022] });
      }
      return (
        <group>
          <Shell p={[0, h / 2, -doorDepth * 0.48]} s={[w, h, d - doorDepth * 0.96]} material={doorSatinMaterial(color, 0.32)} />
          <Shell p={[0, split / 2, (d - doorDepth) / 2]} s={[w - 0.006, split - 0.007, doorDepth]} material={doorSatinMaterial(color, 0.32)} />
          <Shell p={[0, (h + split) / 2, (d - doorDepth) / 2]} s={[w - 0.006, h - split - 0.007, doorDepth]} material={doorSatinMaterial(color, 0.32)} />
          <Panel s={[w - 0.01, 0.006]} p={[0, split]} front={front} c={SEAM} />
          <MergedBoxes cacheKey={`frdg-hdl|${dimKey}`} parts={handles} material={brushedMetalMaterial(HANDLE, 0.22, 0.88)} />
        </group>
      );
    }
    case 'fridgeSxs': {
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
      const handles: BoxPart[] = [-1, 1].map((s) => ({ p: [s * 0.05, h * 0.55, d / 2 + 0.0275], s: [0.025, h * 0.55, 0.035] }));
      return (
        <group>
          <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.3} metal={0.5} />
          <Panel s={[0.006, h - 0.04]} p={[0, h / 2]} front={front} c={SEAM} />
          <MergedBoxes cacheKey={`fsxs-hdl|${dimKey}`} parts={handles} material={stdMaterial(HANDLE, 0.3, 0.6)} />
          <Panel s={[0.12, 0.2]} p={[-w * 0.22, h * 0.7]} front={front} c="#3b4148" />
        </group>
      );
    }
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
    case 'oven': {
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
      const knobs = [-0.3, -0.1, 0.1, 0.3].map((x): TransformedPart => ({
        p: [x * w, h - 0.07, front + 0.01],
        s: [0.018, 0.02, 0.018],
        rot: [Math.PI / 2, 0, 0],
      }));
      return (
        <group>
          <Box s={[w, h - 0.02, d]} p={[0, (h - 0.02) / 2, 0]} c={color} rough={0.3} metal={0.5} />
          <Box s={[w, 0.02, d]} p={[0, h - 0.01, 0]} c={BLACK} rough={0.15} />
          <Hob w={w} d={d} y={h} />
          <Panel s={[w * 0.8, h * 0.45]} p={[0, h * 0.4]} front={front} />
          <Handle s={[w * 0.7, 0.02, 0.03]} p={[0, h * 0.7]} d={d} />
          <MergedCylinders cacheKey={`oven-knobs|${dimKey}`} parts={knobs} segments={16} material={stdMaterial(BLACK, 0.5)} />
        </group>
      );
    }
    case 'cooktop':
      return (
        <group>
          <Shell p={[0, h / 2, 0]} s={[w, h, d]} material={tvGlassMaterial('#121418')} />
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
      const hoodMat = brushedMetalMaterial(color, 0.26, 0.85);
      return (
        <group>
          <Shell p={[0, canopy / 2, 0]} s={[w, canopy, d]} material={hoodMat} />
          <Shell p={[0, canopy + (h - canopy) / 2, -d * 0.25]} s={[w * 0.32, h - canopy, d * 0.5]} material={hoodMat} />
          <mesh position={[0, -0.001, 0]} rotation-x={Math.PI / 2} material={brushedMetalMaterial('#6b7076', 0.45, 0.65)}>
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
    case 'coffeeMachine':
      return <CoffeeMachine w={w} d={d} h={h} color={color} />;
    case 'electricKettle':
      return <ElectricKettle w={w} d={d} h={h} color={color} />;
    case 'toaster':
      return <Toaster w={w} d={d} h={h} color={color} />;
    case 'riceCooker':
      return <RiceCooker w={w} d={d} h={h} color={color} />;
    case 'airFryer':
      return <AirFryer w={w} d={d} h={h} color={color} />;
    case 'blender':
      return <Blender w={w} d={d} h={h} color={color} />;
    case 'waterDispenser':
      return <WaterDispenser w={w} d={d} h={h} color={color} />;
    case 'airPurifier':
      return <AirPurifier w={w} d={d} h={h} color={color} />;
    case 'humidifier':
      return <Humidifier w={w} d={d} h={h} color={color} />;
    case 'towerFan':
      return <TowerFan w={w} d={d} h={h} color={color} />;
    case 'smartSpeaker':
      return <SmartSpeaker w={w} d={d} h={h} color={color} />;
    case 'printer':
      return <Printer w={w} d={d} h={h} color={color} />;
    case 'kitchenSink':
      return <KitchenSink w={w} d={d} h={h} color={color} bowls={1} />;
    case 'kitchenSinkDouble':
      return <KitchenSink w={w} d={d} h={h} color={color} bowls={2} />;
    case 'kitchenFaucet':
      return <KitchenFaucet w={w} d={d} h={h} color={color} />;
    case 'soapDispenser':
      return <SoapDispenser w={w} d={d} h={h} color={color} />;
    case 'dishRack':
      return <DishRack w={w} d={d} h={h} color={color} />;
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
          <Shell p={[0, bh / 2, 0]} s={[bw, bh, bd]} material={doorSatinMaterial(color, 0.46)} />
          <Shell p={[0, plinth / 2, 0]} s={[bw + 0.006, plinth, bd + 0.012]} material={doorSatinMaterial('#f6f5f1', 0.42)} />
          <Shell p={[-bw / 2 - 0.006, bh / 2, 0]} s={[0.012, bh, bd]} material={cabinetWoodMaterial('#c79a5e', 'oak')} />
          {/* honed dark granite / quartz countertop */}
          <Shell p={[0, h - top / 2, 0]} s={[w, top, d]} material={countertopStoneMaterial('#2c2e32')} />
        </group>
      );
    }
    case 'wallCabinet': {
      // hollow carcass with two shelves, seen through frosted glass doors in
      // aluminium frames; handles meet at the seam of each pair of doors — merged by material (19 → 4 draw calls)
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
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${n}`;
      const carcassParts: BoxPart[] = [
        { p: [0, h / 2, cz - cd / 2 + t / 2], s: [w, h, t] },
        { p: [-(w / 2 - t / 2), h / 2, cz], s: [t, h, cd] },
        { p: [w / 2 - t / 2, h / 2, cz], s: [t, h, cd] },
        ...[t / 2, h - t / 2, h / 3, (2 * h) / 3].map((y): BoxPart => ({ p: [0, y, cz + t / 2], s: [w - 2 * t, t, cd - t] })),
      ];
      const frameParts: BoxPart[] = [];
      const glassParts: BoxPart[] = [];
      const handleParts: BoxPart[] = [];
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + colW * (i + 0.5);
        const hx = x + handleSide(i, n) * (dw / 2 - Math.max(0.03, f + 0.01));
        frameParts.push(
          { p: [x, h - f / 2, z], s: [dw, f, fd] },
          { p: [x, f / 2, z], s: [dw, f, fd] },
          { p: [x - dw / 2 + f / 2, h / 2, z], s: [f, h - 2 * f, fd] },
          { p: [x + dw / 2 - f / 2, h / 2, z], s: [f, h - 2 * f, fd] },
        );
        glassParts.push({ p: [x, h / 2, z], s: [dw - 2 * f, h - 2 * f, 0.005] });
        handleParts.push({ p: [hx, h / 2, d / 2 + 0.012], s: [0.012, Math.min(0.09, h * 0.2), 0.02] });
      }
      return (
        <group>
          <MergedBoxes cacheKey={`wcab-carc|${dimKey}`} parts={carcassParts} material={doorSatinMaterial(carcass, 0.55)} />
          <MergedBoxes cacheKey={`wcab-frm|${dimKey}`} parts={frameParts} material={brushedMetalMaterial(ALU, 0.32, 0.65)} />
          <MergedBoxes
            cacheKey={`wcab-gls|${dimKey}`}
            parts={glassParts}
            material={frostedGlassMaterial('#e8eef2', 0.64)}
            castShadow={false}
            receiveShadow={false}
          />
          <MergedBoxes cacheKey={`wcab-hdl|${dimKey}`} parts={handleParts} material={brushedMetalMaterial(HANDLE, 0.24, 0.85)} />
        </group>
      );
    }
    case 'baseCabinet': {
      // recessed dark plinth, carcass, per door a wooden drawer above a
      // wooden door, bar handles, dark worktop overhanging the front — merged by material (11 → 5 draw calls)
      const plinth = 0.1;
      const top = 0.035;
      const fd = 0.019;
      const bodyH = h - plinth - top;
      const cd = d - 0.02 - fd; // worktop overhang 2 cm
      const cz = -d / 2 + cd / 2;
      const fz = cz + cd / 2 + fd / 2;
      const hz = fz + fd / 2 + 0.014;
      const gap = 0.003;
      const drawerH = Math.min(0.18, bodyH * 0.24);
      const doorH = bodyH - drawerH - gap;
      const n = doors;
      const colW = w / n;
      const fw = colW - gap * 2;
      const barH = Math.min(0.2, doorH * 0.35);
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${n}`;
      const frontParts: BoxPart[] = [];
      const handleParts: BoxPart[] = [];
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + colW * (i + 0.5);
        const hx = x + handleSide(i, n) * (fw / 2 - Math.min(0.05, fw * 0.12));
        frontParts.push(
          { p: [x, plinth + doorH + gap + drawerH / 2, fz], s: [fw, drawerH - gap, fd] },
          { p: [x, plinth + doorH / 2, fz], s: [fw, doorH - gap, fd] },
        );
        handleParts.push(
          { p: [x, plinth + doorH + gap + drawerH * 0.55, hz], s: [Math.min(0.3, fw * 0.5), 0.012, 0.02] },
          { p: [hx, plinth + doorH - barH / 2 - 0.06, hz], s: [0.012, barH, 0.012] },
          ...[-1, 1].flatMap((side): BoxPart[] => [
            { p: [hx, plinth + doorH - barH / 2 - 0.06 + side * barH * 0.38, hz - 0.008], s: [0.009, 0.009, 0.014] },
            { p: [x + side * Math.min(0.3, fw * 0.5) * 0.4, plinth + doorH + gap + drawerH * 0.55, hz - 0.008], s: [0.009, 0.009, 0.014] },
          ]),
        );
      }
      return (
        <group>
          <Box s={[w - 0.01, plinth, cd - 0.05]} p={[0, plinth / 2, cz - 0.025]} c="#242527" rough={0.82} />
          <Shell p={[0, plinth + bodyH / 2, cz]} s={[w, bodyH, cd]} material={doorSatinMaterial('#ecebe7', 0.55)} />
          {/* dark backer seen only through the 6 mm reveals between fronts: the
              white carcass there made a bright 1–2 px seam that broke into
              stair steps. A shadowed reveal is also what a real cabinet shows. */}
          <Box s={[w - gap, bodyH - 0.002, 0.002]} p={[0, plinth + bodyH / 2, fz - fd / 2 + 0.001]} c="#2b2622" rough={0.9} />
          <MergedBoxes cacheKey={`bcab-frt|${dimKey}`} parts={frontParts} material={cabinetWoodMaterial(color, 'oak')} />
          <MergedBoxes cacheKey={`bcab-hdl|${dimKey}`} parts={handleParts} material={brushedMetalMaterial(HANDLE, 0.24, 0.86)} />
          {/* honed dark granite / quartz countertop */}
          <Shell p={[0, h - top / 2, 0]} s={[w, top, d]} material={countertopStoneMaterial('#27292d')} />
        </group>
      );
    }
    case 'wallShelves': {
      // white boards on two metal wall rails, a bracket under each board at
      // each rail — merged into 2 cached geometries (14 → 2 draw calls)
      const n = shelves;
      const board = 0.018;
      const railX = Math.max(0.05, Math.min(0.15, w * 0.15));
      const rails = [-(w / 2 - railX), w / 2 - railX];
      const railZ = -d / 2 + 0.008;
      const bd = d - 0.02;
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${n}`;
      const metalParts: BoxPart[] = rails.map((x) => ({ p: [x, 0.05 + (h - 0.05) / 2, railZ], s: [0.025, h - 0.05, 0.016] }));
      const boardParts: BoxPart[] = [];
      for (let i = 0; i < n; i++) {
        const y = (h * (i + 1)) / n - board / 2;
        boardParts.push({ p: [0, y, -d / 2 + 0.016 + bd / 2], s: [w, board, bd] });
        for (const x of rails) {
          metalParts.push({ p: [x, y - board / 2 - 0.0175, -d / 2 + 0.016 + (bd - 0.03) / 2], s: [0.012, 0.035, bd - 0.03] });
        }
      }
      return (
        <group>
          <MergedBoxes cacheKey={`wshlf-mtl|${dimKey}`} parts={metalParts} material={stdMaterial(RAIL, 0.5, 0.2)} />
          <MergedBoxes cacheKey={`wshlf-brd|${dimKey}`} parts={boardParts} material={stdMaterial(color, 0.6)} />
        </group>
      );
    }
    case 'slidingWardrobe': {
      // built-in wardrobe: white carcass, merged tracks & door edge trims, patterned sliding doors
      const topRail = 0.045;
      const botRail = 0.03;
      const dh = h - topRail - botRail;
      const n = doors;
      const overlap = 0.03;
      const dw = w / n + (n > 1 ? overlap : 0);
      const back = d - 0.09;
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${n}`;
      const trackParts: BoxPart[] = [
        { p: [0, h - topRail / 2, d / 2 - (d - back) / 2], s: [w, topRail, d - back] },
        { p: [0, botRail / 2, d / 2 - (d - back) / 2], s: [w, botRail, d - back] },
      ];
      const edge = 0.022;
      const dt = 0.012;
      const trimParts: BoxPart[] = [];
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + (w / n) * (i + 0.5);
        const z = d / 2 - (i % 2 === 0 ? 0.022 : 0.058);
        for (const s of [-1, 1]) {
          trimParts.push({ p: [x + s * (dw / 2 - edge / 2), botRail + dh / 2, z + 0.002], s: [edge, dh, dt + 0.008] });
        }
      }
      return (
        <group>
          <Box s={[w, h, back]} p={[0, h / 2, -d / 2 + back / 2]} c={color} rough={0.8} />
          <MergedBoxes cacheKey={`sw-track|${dimKey}`} parts={trackParts} material={stdMaterial(TRACK, 0.5)} />
          <MergedBoxes cacheKey={`sw-trim|${dimKey}`} parts={trimParts} material={stdMaterial(TRACK, 0.45, 0.1)} receiveShadow={false} />
          {Array.from({ length: n }, (_, i) => {
            const x = -w / 2 + (w / n) * (i + 0.5);
            const z = d / 2 - (i % 2 === 0 ? 0.022 : 0.058);
            return <SlidingDoorPanel key={i} w={dw - edge * 2} h={dh} t={dt} x={x} y={botRail + dh / 2} z={z} />;
          })}
        </group>
      );
    }
    case 'gatelegCabinet': {
      // folded drop-leaf table — merged legs & hinges (12 → 6 draw calls)
      const top = 0.028;
      const leafT = 0.02;
      const cd = d - 2 * (leafT + 0.004);
      const foot = 0.07;
      const leafTop = h - top - 0.012;
      const leafH = leafTop - foot;
      const bodyH = h - top - 0.03;
      const lx = w / 2 - 0.035;
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
      const legParts: BoxPart[] = [];
      for (const sx of [-1, 1]) {
        for (const dx of [-0.05, 0]) {
          legParts.push({ p: [sx * (lx + dx), (h - top) / 2, dx < 0 ? 0.03 : -0.03], s: [0.045, h - top, 0.045] });
        }
      }
      const hingeParts: BoxPart[] = [];
      for (const sz of [-1, 1]) {
        for (const sx of [-1, 1]) {
          hingeParts.push({ p: [sx * (w / 2 - 0.12), leafTop + 0.006, sz * (cd / 2 + 0.002)], s: [0.07, 0.014, 0.004] });
        }
      }
      return (
        <group>
          <Box s={[w - 0.06, bodyH, cd - 0.03]} p={[0, 0.03 + bodyH / 2, 0]} c="#d6c19e" rough={0.7} />
          <MergedBoxes cacheKey={`gate-legs|${dimKey}`} parts={legParts} material={stdMaterial('#dcc6a2', 0.65)} />
          <Birch s={[w, top, cd]} p={[0, h - top / 2, 0]} />
          {[-1, 1].map((sz) => (
            <Birch key={sz} s={[w - 0.01, leafH, leafT]} p={[0, foot + leafH / 2, sz * (cd / 2 + 0.004 + leafT / 2)]} />
          ))}
          <MergedBoxes cacheKey={`gate-hng|${dimKey}`} parts={hingeParts} material={stdMaterial('#2c2a28', 0.5, 0.4)} />
        </group>
      );
    }
    case 'shakerCabinet': {
      // painted cabinet: merged by material (23 → 5 draw calls)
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
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
      const bodyParts: BoxPart[] = [
        { p: [-(w / 2 - side / 2), bodyTop / 2, cz], s: [side, bodyTop, cd] },
        { p: [w / 2 - side / 2, bodyTop / 2, cz], s: [side, bodyTop, cd] },
        { p: [0, base - 0.025, fz], s: [inner, 0.05, fd] },
        { p: [0, base + lowerH + midRail / 2, fz + 0.002], s: [inner, midRail, fd + 0.004] },
        { p: [0, bodyTop - topRail / 2, fz], s: [inner, topRail, fd] },
        { p: [0, h - cap / 2, -0.003 + 0.006], s: [w + 0.02, cap, d + 0.006] },
      ];
      const doorParts: BoxPart[] = [];
      const knobParts: BoxPart[] = [];
      const hingeParts: BoxPart[] = [];
      const addDoorRow = (y: number, dh: number, knobY: number) => {
        const dH = dh - gap * 2;
        const f = Math.min(0.06, dw * 0.16);
        const panelT = fd * 0.45;
        for (const s of [-1, 1]) {
          const x = s * (gap / 2 + dw / 2);
          doorParts.push(
            { p: [x, y, fz - fd / 2 + panelT / 2], s: [dw - f * 2, dH - f * 2, panelT] },
            { p: [x - dw / 2 + f / 2, y, fz], s: [f, dH, fd] },
            { p: [x + dw / 2 - f / 2, y, fz], s: [f, dH, fd] },
            { p: [x, y + dH / 2 - f / 2, fz], s: [dw - f * 2, f, fd] },
            { p: [x, y - dH / 2 + f / 2, fz], s: [dw - f * 2, f, fd] },
          );
          knobParts.push({ p: [s * (gap / 2 + 0.03), y + knobY, fz + fd / 2 + 0.01], s: [0.022, 0.04, 0.02] });
          for (const v of [-1, 1]) {
            hingeParts.push({ p: [s * (inner / 2 - 0.003), y + v * (dh / 2 - 0.12), fz + fd / 2 + 0.002], s: [0.006, 0.05, 0.004] });
          }
        }
      };
      addDoorRow(upperY, upperH, -upperH * 0.22);
      addDoorRow(lowerY, lowerH, lowerH * 0.28);
      return (
        <group>
          {/* back and carcass interior */}
          <Box s={[inner, bodyTop - base, cd - fd]} p={[0, base + (bodyTop - base) / 2, cz - fd / 2]} c="#e7e4dd" rough={0.85} />
          <MergedBoxes cacheKey={`shkr-body|${dimKey}`} parts={bodyParts} material={stdMaterial(color, 0.6)} />
          <MergedBoxes cacheKey={`shkr-door|${dimKey}`} parts={doorParts} material={stdMaterial(color, 0.55)} />
          <MergedBoxes cacheKey={`shkr-knob|${dimKey}`} parts={knobParts} material={stdMaterial('#c9c5bc', 0.35, 0.55)} />
          <MergedBoxes cacheKey={`shkr-hng|${dimKey}`} parts={hingeParts} material={stdMaterial('#4a4744', 0.5, 0.4)} />
        </group>
      );
    }
    case 'hallTree': {
      // black square-tube frame + shoe shelves + seat + mirror — merged by material (32 → 4 draw calls)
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
      const shelfYs = [0.06, legH * 0.52];
      const right0 = midX + t;
      const right1 = w / 2 - t;
      const hooks = 5;
      const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
      const metalParts: BoxPart[] = [
        { p: [-bx, legH / 2, bz], s: [t, legH, t] },
        { p: [bx, legH / 2, bz], s: [t, legH, t] },
        { p: [-bx, h / 2, backZ], s: [t, h, t] },
        { p: [bx, h / 2, backZ], s: [t, h, t] },
        { p: [midX, seatY + (h - seatY) / 2, backZ], s: [t, h - seatY, t] },
        { p: [0, h - t / 2, backZ], s: [w, t, t] },
        { p: [(-w / 2 + t + midX) / 2, mirrorBot - t / 2, backZ], s: [midX + w / 2 - t, t * 0.8, t] },
        { p: [(right0 + right1) / 2, hookY, backZ], s: [right1 - right0, t * 0.8, t * 0.8] },
      ];
      for (const y of [legH - t / 2, ...shelfYs]) {
        metalParts.push(
          { p: [0, y, -bz], s: [w - t * 2, t * 0.8, t * 0.8] },
          { p: [0, y, bz], s: [w - t * 2, t * 0.8, t * 0.8] },
          { p: [-bx, y, 0], s: [t * 0.8, t * 0.8, d - t * 2] },
          { p: [bx, y, 0], s: [t * 0.8, t * 0.8, d - t * 2] },
        );
      }
      for (let i = 0; i < hooks; i++) {
        const x = right0 + ((right1 - right0) * (i + 0.5)) / hooks;
        metalParts.push(
          { p: [x, hookY, backZ + t / 2 + 0.035], s: [0.006, 0.006, 0.07] },
          { p: [x, hookY + 0.025, backZ + t / 2 + 0.07], s: [0.006, 0.05, 0.006] },
        );
      }
      const shelfParts: BoxPart[] = shelfYs.map((y) => ({ p: [0, y + t * 0.4, 0], s: [w - t * 2, 0.004, d - t * 2] }));
      return (
        <group>
          <MergedBoxes cacheKey={`htree-mtl|${dimKey}`} parts={metalParts} material={stdMaterial(FRAME_BLACK, 0.55, 0.4)} />
          <MergedBoxes
            cacheKey={`htree-shlf|${dimKey}`}
            parts={shelfParts}
            material={stdMaterial('#303133', 0.6, 0.3, { transparent: true, opacity: 0.75 })}
            castShadow={false}
          />
          <Box s={[w, seatT, d]} p={[0, seatY - seatT / 2, 0]} c={color} rough={0.65} />
          <mesh
            position={[(-w / 2 + t + midX) / 2, (mirrorBot + mirrorTop) / 2, backZ + t / 2 + 0.002]}
            scale={[midX + w / 2 - t - 0.01, mirrorTop - mirrorBot - 0.01, 0.004]}
            geometry={unitBox()}
            material={stdMaterial('#d3dee3', 0.12, 0.15, { emissive: '#b8c6cc', emissiveIntensity: 0.25 })}
          />
        </group>
      );
    }
    case 'pictureFrame':
      return <Painting w={w} d={d} h={h} color={color} picture={picture} />;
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
    case 'bathMirrorRound':
      return <RoundLedMirror w={w} d={d} h={h} color={color} />;
    case 'bathMirrorLed':
      return <LedBandMirror w={w} d={d} h={h} color={color} />;
    case 'bathMirrorArch':
      return <ArchMirror w={w} d={d} h={h} color={color} />;
    case 'mirrorCabinet':
      return <MirrorCabinet w={w} d={d} h={h} color={color} />;
    case 'wallSpot':
      return <WallSpot w={w} d={d} h={h} color={color} />;
    case 'showerRail':
      return <ShowerRail w={w} d={d} h={h} color={color} />;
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
    case 'pedalBin':
      return <PedalBin w={w} d={d} h={h} color={color} />;
    case 'sortingBin':
      return <SortingBin w={w} d={d} h={h} color={color} />;
    case 'bathroomBin':
      return <BathroomBin w={w} d={d} h={h} color={color} />;
    case 'wastebasket':
      return <Wastebasket w={w} d={d} h={h} color={color} />;
    case 'christmasTree':
      return <ChristmasTree w={w} d={d} h={h} color={color} />;
    case 'capsuleCoffee':
      return <CapsuleCoffeeMachine w={w} d={d} h={h} color={color} />;
    case 'wickerDrawers':
      return <WickerDrawers w={w} d={d} h={h} color={color} />;
    case 'vanity':
      return <Vanity w={w} d={d} h={h} color={color} />;
    case 'bathtub':
      return <Bathtub w={w} d={d} h={h} color={color} />;
    case 'shower':
      return <Shower w={w} d={d} h={h} color={color} />;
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
    const rim = new THREE.ExtrudeGeometry(rimShape, { depth: rimT - 0.004, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, 0.002);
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
  const chrome = brushedMetalMaterial('#e3e6e9', 0.16, 0.86);
  const enamel = doorSatinMaterial(color, 0.16);
  const enamelBack = stdMaterial(color, 0.18, 0, { side: THREE.BackSide });
  const sideMat = stdMaterial('#e9e8e4', 0.6);
  const drainX = -bw / 2 + 0.13;
  const sideParts: BoxPart[] = [
    { p: [0, panelH / 2, -d / 2 + panelT / 2], s: [w, panelH, panelT] },
    { p: [-(w / 2 - panelT / 2), panelH / 2, 0], s: [panelT, panelH, d - panelT * 2] },
    { p: [w / 2 - panelT / 2, panelH / 2, 0], s: [panelT, panelH, d - panelT * 2] },
  ];
  return (
    <group>
      {/* rim: shape lies in x/y, turned flat so the extrusion goes up */}
      <mesh geometry={geo.rim} rotation-x={-Math.PI / 2} position={[0, h - rimT, 0]} castShadow receiveShadow material={enamel} />
      {/* basin, drawn from inside */}
      <mesh geometry={geo.basin} rotation-x={-Math.PI / 2} position={[0, h - basinD, 0]} receiveShadow material={enamelBack} />
      {/* tiled front panel, plain back and ends (merged into 1 draw call) */}
      <mesh position={[0, panelH / 2, d / 2 - panelT / 2]} castShadow receiveShadow>
        <boxGeometry args={[w, panelH, panelT]} />
        <meshStandardMaterial map={tiles} roughness={0.35} />
      </mesh>
      <MergedBoxes cacheKey={`tub-sides|${qmm(w)}|${qmm(d)}|${qmm(h)}`} parts={sideParts} material={sideMat} castShadow={false} receiveShadow={false} />
      {/* drain in the floor, overflow on the end wall */}
      <mesh position={[drainX, h - basinD + 0.003, 0]} scale={[0.035, 0.006, 0.035]} geometry={unitCylinder(24)} material={chrome} />
      <mesh position={[-bw / 2 + 0.004, h - rimT - 0.08, 0]} rotation-z={Math.PI / 2} scale={[0.03, 0.008, 0.03]} geometry={unitCylinder(24)} material={chrome} />
    </group>
  );
}

/**
 * Corner shower: a low tray with a round drain, clear glass screens on the
 * open front and left side (the front one leaves a doorway at the left),
 * thin chrome edge profiles, and a riser rail with a rain head and a mixer on
 * the back wall. Back and right sit against the walls, so they are open.
 */
function Shower({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const trayH = 0.04;
  const glassT = 0.008;
  const glassH = Math.min(h - trayH, 1.95);
  const door = Math.min(0.6, w * 0.6);
  const chrome = stdMaterial('#e3e6e9', 0.2, 0.6);
  const glass = glassMaterial('#dfeceb', 0.22);
  const front = w - door;
  const y = trayH + glassH / 2;
  const profile = 0.012;
  return (
    <group>
      {/* tray and drain */}
      <RoundedBox args={[w, trayH, d]} radius={0.01} smoothness={3} position={[0, trayH / 2, 0]} castShadow receiveShadow material={stdMaterial(color, 0.3)} />
      <mesh position={[0, trayH + 0.002, 0]} scale={[0.05, 0.004, 0.05]} geometry={unitCylinder(24)} material={chrome} />
      {/* glass: fixed front panel on the right (the doorway is at the left), side panel on the left */}
      <mesh position={[w / 2 - front / 2, y, d / 2 - glassT / 2]} raycast={noRaycast} material={glass}>
        <boxGeometry args={[front, glassH, glassT]} />
      </mesh>
      <mesh position={[-w / 2 + glassT / 2, y, 0]} raycast={noRaycast} material={glass}>
        <boxGeometry args={[glassT, glassH, d]} />
      </mesh>
      {/* chrome profiles: the doorway edge, the front-left corner, and a top rail over the front */}
      <mesh position={[w / 2 - front, y, d / 2 - glassT / 2]} scale={[profile, glassH, profile]} geometry={unitBox()} material={chrome} />
      <mesh position={[-w / 2 + profile / 2, y, d / 2 - profile / 2]} scale={[profile, glassH, profile]} geometry={unitBox()} material={chrome} />
      <mesh position={[0, trayH + glassH, d / 2 - glassT / 2]} scale={[w, profile, profile]} geometry={unitBox()} material={chrome} />
      {/* riser rail, rain head on its arm, and the mixer, on the back wall */}
      <mesh position={[0, trayH + 1.05, -d / 2 + 0.03]} scale={[0.012, 1.0, 0.012]} geometry={unitCylinder(12)} material={chrome} />
      <mesh position={[0, trayH + 1.58, -d / 2 + 0.03 + 0.15]} scale={[0.012, 0.012, 0.3]} geometry={unitBox()} material={chrome} />
      <mesh position={[0, trayH + 1.57, -d / 2 + 0.33]} scale={[0.11, 0.012, 0.11]} geometry={unitCylinder(28)} material={chrome} />
      <mesh position={[0, trayH + 1.0, -d / 2 + 0.03]} scale={[0.16, 0.05, 0.05]} geometry={unitBox()} material={chrome} />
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
    const top = new THREE.ExtrudeGeometry(topShape, { depth: topT - 0.004, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 3, curveSegments: 10 }).translate(0, 0, 0.002);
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
  const ceramic = doorSatinMaterial('#fbfbf9', 0.14);
  const ceramicBack = stdMaterial('#fbfbf9', 0.2, 0, { side: THREE.BackSide });
  const chrome = brushedMetalMaterial('#e3e6e9', 0.16, 0.86);
  const barMat = brushedMetalMaterial('#eeeeec', 0.22, 0.82);
  const postMat = stdMaterial('#eeeeec', 0.3);
  const pipeMat = stdMaterial('#e4e4e2', 0.5);
  const gap = 0.004;
  const fh = (bodyTop - bodyBot - gap) / 2;
  const fz = d / 2 - fd / 2;
  const interiorTop = h - basinD - 0.01;
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const glossParts: BoxPart[] = [
    { p: [-(w / 2 - side / 2), (bodyBot + bodyTop) / 2, -fd / 2], s: [side, bodyTop - bodyBot, d - fd] },
    { p: [w / 2 - side / 2, (bodyBot + bodyTop) / 2, -fd / 2], s: [side, bodyTop - bodyBot, d - fd] },
    { p: [0, (bodyBot + bodyTop) / 2, -d / 2 + side / 2], s: [w - side * 2, bodyTop - bodyBot, side] },
  ];
  const barParts: BoxPart[] = [];
  const postParts: BoxPart[] = [];
  for (const i of [0, 1]) {
    const y = bodyBot + fh / 2 + i * (fh + gap);
    glossParts.push({ p: [0, y, fz], s: [w - 0.004, fh, fd] });
    barParts.push({ p: [0, y + fh / 2 - 0.045, fz + fd / 2 + 0.012], s: [w * 0.8, 0.012, 0.012] });
    for (const s of [-1, 1]) {
      postParts.push({ p: [s * (w * 0.4 - 0.01), y + fh / 2 - 0.045, fz + fd / 2 + 0.006], s: [0.01, 0.01, 0.012] });
    }
  }
  const tapBoxParts: BoxPart[] = [
    { p: [0, h + 0.125, -d / 2 + 0.1], s: [0.024, 0.018, 0.1] },
    { p: [0, h + 0.155, -d / 2 + 0.03], s: [0.012, 0.012, 0.07], rot: [-0.4, 0, 0] },
  ];
  return (
    <group>
      {/* merged carcass sides, back, and drawer fronts */}
      <MergedBoxes cacheKey={`van-gloss|${dimKey}`} parts={glossParts} material={gloss} />
      <mesh position={[0, (bodyBot + interiorTop) / 2, -fd / 2]} scale={[w - side * 2, interiorTop - bodyBot, d - fd - side * 2]} geometry={unitBox()} castShadow material={stdMaterial('#ecebe8', 0.6)} />
      <MergedBoxes cacheKey={`van-bar|${dimKey}`} parts={barParts} material={barMat} castShadow={false} receiveShadow={false} />
      <MergedBoxes cacheKey={`van-post|${dimKey}`} parts={postParts} material={postMat} castShadow={false} receiveShadow={false} />
      {/* ceramic top and basin */}
      <mesh geometry={geo.top} rotation-x={-Math.PI / 2} position={[0, h - topT, 0]} castShadow receiveShadow material={ceramic} />
      <mesh geometry={geo.basin} rotation-x={-Math.PI / 2} position={[0, h - basinD, 0]} receiveShadow material={ceramicBack} />
      <mesh position={[0, h - basinD + 0.003, bz]} scale={[0.02, 0.005, 0.02]} geometry={unitCylinder(24)} material={chrome} />
      {/* mixer tap: body + merged spout & lever */}
      <mesh position={[0, h + 0.07, -d / 2 + 0.05]} scale={[0.021, 0.14, 0.021]} geometry={unitCylinder(24)} material={chrome} />
      <MergedBoxes cacheKey={`van-tap|${dimKey}`} parts={tapBoxParts} material={chrome} castShadow={false} receiveShadow={false} />
      {/* trap and wall pipes in the gap below */}
      <mesh position={[0, (bodyBot + 0.06) / 2 + 0.03, -d / 2 + 0.12]} scale={[0.018, bodyBot - 0.03, 0.018]} geometry={unitCylinder(16)} material={pipeMat} />
      <mesh position={[0, 0.06, -d / 2 + 0.06]} rotation-x={Math.PI / 2} scale={[0.018, 0.12, 0.018]} geometry={unitCylinder(16)} material={pipeMat} />
    </group>
  );
}

/** Radiator with all vertical fins and horizontal bars merged into 1 cached draw call. */
function Radiator({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const geo = useCachedGeometry(`rad|${qmm(w)}|${qmm(d)}|${qmm(h)}`, () => {
    const n = Math.max(4, Math.round(w / 0.06));
    const step = w / n;
    const parts: BoxPart[] = [];
    for (let i = 0; i < n; i++) {
      parts.push({ p: [-w / 2 + step * (i + 0.5), h / 2, 0], s: [step * 0.7, h, d] });
    }
    parts.push({ p: [0, 0.06, 0], s: [w, 0.03, d * 0.5] });
    parts.push({ p: [0, h - 0.06, 0], s: [w, 0.03, d * 0.5] });
    return mergeBoxes(parts);
  });
  return geo ? <mesh geometry={geo} castShadow receiveShadow material={stdMaterial(color, 0.5)} /> : null;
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

const paintingMats = new Map<number, THREE.MeshStandardMaterial>();
function getPaintingMaterial(picture: number) {
  let mat = paintingMats.get(picture);
  if (!mat) {
    const map = paintingTexture(picture);
    mat = new THREE.MeshStandardMaterial({ map, roughness: 0.8, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.1 });
    paintingMats.set(picture, mat);
  }
  return mat;
}

/**
 * Gallery-wrapped canvas print: a stretcher box hung flat on the wall (back
 * at -d/2), the painting on its front face and the item colour on its edges.
 */
function Painting({ w, d, h, color, picture }: { w: number; d: number; h: number; color: string; picture: number }) {
  return (
    <group>
      <Box s={[w, h, d]} p={[0, h / 2, 0]} c={color} rough={0.85} />
      <mesh position={[0, h / 2, d / 2 + 0.001]} scale={[w * 0.952, h * 0.952, 1]} geometry={unitPlane()} receiveShadow material={getPaintingMaterial(picture)} />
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
      {/* hands at 10:10 (hour, minute) and a red second hand. Lengths are
          fractions of the diameter: the dial's inner radius is 0.5 - rimT, so
          every hand stays inside it, the second hand reaching the tick ring. */}
      {hand(0.25, 0.03, (-55 / 360) * Math.PI * 2, faceZ + 0.003)}
      {hand(0.36, 0.022, (60 / 360) * Math.PI * 2, faceZ + 0.005)}
      {hand(0.4, 0.008, (200 / 360) * Math.PI * 2, faceZ + 0.007, '#c0392b')}
      <mesh position={[0, 0, faceZ + 0.009]} rotation-x={Math.PI / 2} scale={[pinR, 0.004, pinR]} geometry={unitCylinder(16)} material={ink} />
    </group>
  );
}

const mirrorFaceMatCache = new Map<string, THREE.MeshStandardMaterial>();
function getMirrorFaceMaterial(color: string) {
  let mat = mirrorFaceMatCache.get(color);
  if (!mat) {
    const map = mirrorTexture();
    mat = new THREE.MeshStandardMaterial({ name: 'mirror-face', map, color, roughness: 0.06, metalness: 0.3, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.28 });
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
  const rimGeo = useCachedGeometry(`mirror-rim|${qmm(w)}|${qmm(h)}|${qmm(d)}`, () =>
    mergeTemplateParts(unitPlane(), [
      { p: [0, h / 2 - bevel / 2, d / 2 + 0.0004], s: [w, bevel, 1] },
      { p: [0, -(h / 2 - bevel / 2), d / 2 + 0.0004], s: [w, bevel, 1] },
      { p: [w / 2 - bevel / 2, 0, d / 2 + 0.0004], s: [bevel, h - bevel * 2, 1] },
      { p: [-(w / 2 - bevel / 2), 0, d / 2 + 0.0004], s: [bevel, h - bevel * 2, 1] },
    ]),
  );
  return (
    <group position={[0, y, 0]}>
      {/* glass body: its sides show the green glass edge */}
      <Shell p={[0, 0, z]} s={[w, h, glassT]} material={edge} />
      {/* silvered face */}
      <mesh position={[0, 0, d / 2 + 0.0006]} scale={[w - bevel * 2, h - bevel * 2, 1]} geometry={unitPlane()} material={getMirrorFaceMaterial(color)} />
      {/* polished bevel: merged into 1 draw call */}
      {rimGeo && <mesh geometry={rimGeo} material={rim} />}
      <Box s={[w * 0.8, h * 0.8, d - glassT]} p={[0, 0, -glassT / 2]} c="#3b3f42" rough={0.7} />
    </group>
  );
}

/** flat shape geometry with UVs stretched 0..1 over its bounding box, so the mirror texture covers it once */
function shapeFace(shape: THREE.Shape, segs = 48): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shape, segs);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  const sx = bb.max.x - bb.min.x || 1, sy = bb.max.y - bb.min.y || 1;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - bb.min.x) / sx, (pos.getY(i) - bb.min.y) / sy);
  uv.needsUpdate = true;
  return g;
}

function archShape(w: number, h: number) {
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-w / 2, -h / 2);
  s.lineTo(w / 2, -h / 2);
  s.lineTo(w / 2, h / 2 - r);
  s.absarc(0, h / 2 - r, r, 0, Math.PI, false);
  s.lineTo(-w / 2, -h / 2);
  return s;
}

let ledHaloTex: THREE.CanvasTexture | null = null;
let ledHaloMat: THREE.MeshBasicMaterial | null = null;
/** cool white glow ring cast on the wall by a backlit mirror: clear in the middle, brightest just past the mirror's edge */
function ledHaloMaterial(): THREE.MeshBasicMaterial {
  if (ledHaloMat) return ledHaloMat;
  if (!ledHaloTex) {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S;
    c.height = S;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grad.addColorStop(0, 'rgba(255,250,240,0)');
    grad.addColorStop(0.72, 'rgba(255,250,240,0)');
    grad.addColorStop(0.78, 'rgba(255,248,235,0.5)');
    grad.addColorStop(0.88, 'rgba(255,245,230,0.12)');
    grad.addColorStop(1, 'rgba(255,245,230,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    ledHaloTex = new THREE.CanvasTexture(c);
    ledHaloTex.colorSpace = THREE.SRGBColorSpace;
  }
  ledHaloMat = new THREE.MeshBasicMaterial({ map: ledHaloTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  return ledHaloMat;
}

/**
 * Round frameless bathroom mirror, backlit: a glass disc held off the wall by
 * a dark mounting plate, its silvered face, and a soft white glow ring on the
 * wall round its edge (view-only, like the wall lamp's light pool).
 */
function RoundLedMirror({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = Math.min(w, h) / 2;
  const glassT = Math.min(0.006, d / 2);
  const cy = h / 2;
  const faceGeo = useCachedGeometry(`bm-round-face|${qmm(r)}`, () => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r - 0.006, 0, Math.PI * 2, false);
    return shapeFace(s, 64);
  });
  const edge = stdMaterial('#b9d0c6', 0.15, 0.1);
  const haloS = r * 2 * 1.3;
  return (
    <group>
      {/* glass disc */}
      <mesh position={[0, cy, d / 2 - glassT / 2]} rotation-x={Math.PI / 2} scale={[r, glassT, r]} geometry={unitCylinder(64)} castShadow receiveShadow material={edge} />
      {faceGeo && <mesh position={[0, cy, d / 2 + 0.0006]} geometry={faceGeo} material={getMirrorFaceMaterial(color)} />}
      {/* mounting plate with the LED strip round its rim */}
      <mesh position={[0, cy, -glassT / 2]} rotation-x={Math.PI / 2} scale={[r * 0.82, d - glassT, r * 0.82]} geometry={unitCylinder(48)} material={stdMaterial('#3b3f42', 0.7)} />
      <mesh position={[0, cy, -d / 2 + 0.002]} scale={[haloS, haloS, 1]} geometry={unitPlane()} renderOrder={1} userData={NO_EXPORT} raycast={noRaycast} material={ledHaloMaterial()} />
    </group>
  );
}

/**
 * Rectangular anti-fog mirror with rounded corners: a frosted LED band set in
 * a little from the edge glows white, a small touch switch in the lower
 * right corner. Off the wall on a dark mounting frame.
 */
function LedBandMirror({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const glassT = Math.min(0.006, d / 2);
  const rad = Math.min(0.03, w * 0.06, h * 0.06);
  const inset = Math.min(0.04, w * 0.07, h * 0.07);
  const band = Math.min(0.012, inset * 0.45);
  const key = `${qmm(w)}|${qmm(h)}`;
  const faceGeo = useCachedGeometry(`bm-led-face|${key}`, () => shapeFace(roundedRect(w - 0.004, h - 0.004, rad), 12));
  const bandGeo = useCachedGeometry(`bm-led-band|${key}`, () => {
    const ow = w - inset * 2, oh = h - inset * 2;
    const s = roundedRect(ow, oh, rad * 0.7);
    s.holes.push(roundedRect(ow - band * 2, oh - band * 2, Math.max(0.002, rad * 0.7 - band)));
    return new THREE.ShapeGeometry(s, 12);
  });
  const bodyGeo = useCachedGeometry(`bm-led-body|${key}|${qmm(glassT)}`, () => {
    const g = new THREE.ExtrudeGeometry(roundedRect(w, h, rad), { depth: glassT, bevelEnabled: false, curveSegments: 12 });
    g.translate(0, 0, -glassT / 2);
    return g;
  });
  const lit = stdMaterial('#fffdf7', 0.5, 0, { emissive: '#fff6e6', emissiveIntensity: 0.9 });
  return (
    <group position={[0, h / 2, 0]}>
      {bodyGeo && <mesh position={[0, 0, d / 2 - glassT / 2]} geometry={bodyGeo} castShadow receiveShadow material={stdMaterial('#b9d0c6', 0.15, 0.1)} />}
      {faceGeo && <mesh position={[0, 0, d / 2 + 0.0006]} geometry={faceGeo} material={getMirrorFaceMaterial(color)} />}
      {bandGeo && <mesh position={[0, 0, d / 2 + 0.0012]} geometry={bandGeo} material={lit} />}
      {/* touch switch */}
      <mesh position={[w / 2 - inset - 0.03, -h / 2 + inset + 0.03, d / 2 + 0.0014]} scale={[0.007, 0.007, 1]} geometry={unitCircle(20)} material={lit} />
      <Box s={[w * 0.86, h * 0.86, d - glassT]} p={[0, 0, -glassT / 2]} c="#3b3f42" rough={0.7} />
    </group>
  );
}

/** Arched mirror in a slim black metal frame, standing off the wall on a dark backing. */
function ArchMirror({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const f = Math.min(0.016, w * 0.05);
  const frameD = Math.min(0.022, d);
  const key = `${qmm(w)}|${qmm(h)}|${qmm(frameD)}`;
  const frameGeo = useCachedGeometry(`bm-arch-frame|${key}`, () => {
    const s = archShape(w, h);
    s.holes.push(archShape(w - f * 2, h - f * 2));
    const g = new THREE.ExtrudeGeometry(s, { depth: frameD, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.0015, bevelSegments: 2, curveSegments: 40 });
    g.translate(0, 0, -frameD / 2);
    return g;
  });
  const faceGeo = useCachedGeometry(`bm-arch-face|${key}`, () => shapeFace(archShape(w - f * 2 + 0.004, h - f * 2 + 0.004), 40));
  return (
    <group position={[0, h / 2, 0]}>
      {frameGeo && <mesh position={[0, 0, d / 2 - frameD / 2]} geometry={frameGeo} castShadow receiveShadow material={stdMaterial(color, 0.38, 0.6)} />}
      {faceGeo && <mesh position={[0, 0, d / 2 - 0.006]} geometry={faceGeo} material={getMirrorFaceMaterial('#ffffff')} />}
      <Box s={[w * 0.7, h * 0.6, d - frameD]} p={[0, -h * 0.1, -frameD / 2]} c="#3b3f42" rough={0.7} />
    </group>
  );
}

/**
 * Wall-hung mirror cabinet: a painted box, two mirrored doors over the upper
 * part with a hairline gap between them, and an open shelf below with a
 * glowing light strip under the doors.
 */
function MirrorCabinet({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.016;
  const shelfH = Math.min(0.12, h * 0.17);
  const doorH = h - shelfH - 0.004;
  const doorW = (w - 0.006) / 2;
  const doorT = 0.018;
  const front = d / 2;
  const body = stdMaterial(color, 0.5);
  const parts: BoxPart[] = [
    { p: [0, h - t / 2, -doorT / 2], s: [w, t, d - doorT] },
    { p: [0, t / 2, 0], s: [w, t, d] },
    { p: [-w / 2 + t / 2, h / 2, -doorT / 2], s: [t, h, d - doorT] },
    { p: [w / 2 - t / 2, h / 2, -doorT / 2], s: [t, h, d - doorT] },
    { p: [0, h / 2, -d / 2 + 0.004], s: [w, h, 0.008] },
    { p: [0, shelfH, -doorT / 2], s: [w - t * 2, t, d - doorT] },
  ];
  return (
    <group>
      <MergedBoxes cacheKey={`mirror-cab|${qmm(w)}|${qmm(d)}|${qmm(h)}`} parts={parts} material={body} />
      {/* back of the open shelf, a shade darker */}
      <Box s={[w - t * 2, shelfH - t, 0.004]} p={[0, (shelfH + t) / 2, -d / 2 + 0.01]} c="#d8d6d0" rough={0.6} />
      {/* light strip under the doors */}
      <mesh position={[0, shelfH - t / 2 - 0.0006, front - doorT - 0.03]} rotation-x={Math.PI / 2} scale={[w - t * 3, 0.012, 1]} geometry={unitPlane()} material={basicMaterial('#fff6e6')} />
      {[-1, 1].map((sx) => (
        <group key={sx} position={[(sx * (doorW + 0.006)) / 2, shelfH + 0.004, front - doorT / 2]}>
          <Box s={[doorW, doorH, doorT]} p={[0, doorH / 2, 0]} c={color} rough={0.45} />
          <mesh position={[0, doorH / 2, doorT / 2 + 0.0006]} scale={[doorW - 0.008, doorH - 0.008, 1]} geometry={unitPlane()} material={getMirrorFaceMaterial('#ffffff')} />
        </group>
      ))}
    </group>
  );
}

/**
 * Wall spotlight with three heads: a round white plate on the wall (back at
 * -d/2) with a shallow dome, and three spot heads round it on chrome swivel
 * knuckles, one pointing up and two down to the left and right, each a white
 * cylinder angled out from the wall with a GU10 bulb whose lens glows warm
 * white.
 */
function WallSpot({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const R = Math.min(w, h) * 0.3;
  const back = -d / 2;
  const cy = h / 2;
  const domeD = Math.min(0.04, d * 0.25);
  const headR = Math.min(0.03, R * 0.22);
  const headL = Math.min(0.075, d * 0.42);
  const tilt = (55 * Math.PI) / 180; // heads turned out from straight ahead
  const paint = stdMaterial(color, 0.3, 0.05);
  const chrome = stdMaterial('#dfe3e6', 0.15, 0.8);
  const glass = stdMaterial('#e8eef0', 0.08, 0.2, { transparent: true, opacity: 0.55 });
  const lens = basicMaterial('#fff4dc');
  const heads = [Math.PI / 2, Math.PI / 2 + (2 * Math.PI) / 3, Math.PI / 2 - (2 * Math.PI) / 3].map((a) => {
    const radial = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    const dir = radial.clone().multiplyScalar(Math.sin(tilt)).add(new THREE.Vector3(0, 0, Math.cos(tilt))).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    const knuckle = radial.clone().multiplyScalar(R * 0.62).add(new THREE.Vector3(0, cy, back + domeD * 0.85));
    return { knuckle, q, key: a };
  });
  return (
    <group>
      {/* wall plate: flat back, shallow dome in front */}
      <mesh position={[0, cy, back + 0.003]} rotation-x={Math.PI / 2} scale={[R, 0.006, R]} geometry={unitCylinder(48)} material={paint} />
      <mesh position={[0, cy, back + 0.006]} rotation-x={Math.PI / 2} scale={[R, domeD, R]} castShadow material={paint}>
        <sphereGeometry args={[1, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </mesh>
      {heads.map(({ knuckle, q, key }) => (
        <group key={key} position={knuckle} quaternion={q}>
          {/* swivel knuckle and short stem */}
          <mesh scale={[0.011, 0.011, 0.011]} geometry={unitSphere(14, 10)} material={chrome} />
          <mesh position={[0, -0.014, 0]} scale={[0.006, 0.022, 0.006]} geometry={unitCylinder(12)} material={chrome} />
          {/* spot housing */}
          <mesh position={[0, -0.024 - headL / 2, 0]} scale={[headR, headL, headR]} geometry={unitCylinder(28)} castShadow material={paint} />
          {/* GU10 bulb: chrome reflector inside a glass cup, glowing lens */}
          <mesh position={[0, -0.024 - headL - 0.009, 0]} scale={[headR * 0.84, 0.018, headR * 0.84]} geometry={unitCylinder(28)} material={chrome} />
          <mesh position={[0, -0.024 - headL - 0.011, 0]} scale={[headR * 0.92, 0.022, headR * 0.92]} geometry={unitCylinder(28)} material={glass} />
          <mesh position={[0, -0.024 - headL - 0.0225, 0]} rotation-x={Math.PI / 2} scale={[headR * 0.78, headR * 0.78, 1]} geometry={unitCircle(28)} material={lens} />
        </group>
      ))}
    </group>
  );
}

/** a round bar from a to b, as position / rotation / scale for unitCylinder (axis +y, unit height and radius) */
function barBetween(a: THREE.Vector3, b: THREE.Vector3, r: number) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return { position: a.clone().add(b).multiplyScalar(0.5), quaternion: q, scale: new THREE.Vector3(r, len, r) };
}

/**
 * Shower slide rail kit: a chrome riser rail held off the wall by a round
 * bracket at the top and an oval soap dish at the bottom, a sliding holder
 * with a handheld shower head (round, dark nozzle face, tilted up), and a
 * braided metal hose hanging from the handle down past the dish to the mixer
 * below. Back against the wall at -d/2.
 */
function ShowerRail({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const back = -d / 2;
  const railR = 0.011;
  const railX = -w * 0.12;
  const railZ = back + 0.045;
  const dishY = 0.06;
  const dishT = 0.022;
  const railTop = h - 0.01;
  const headR = Math.min(0.06, w * 0.24, d * 0.45);
  const headZ = Math.min(d / 2 - headR * 0.35, railZ + 0.06);
  const headC = new THREE.Vector3(railX + w * 0.3, h * 0.74, headZ);
  // the holder sits just under the head: a short handle, as on a real kit
  const holderY = headC.y - headR - 0.11;
  const tilt = 0.25; // nozzle face turned down from vertical
  const chrome = stdMaterial(color, 0.16, 0.8);
  const brushed = stdMaterial(color, 0.36, 0.6);
  const nozzle = stdMaterial('#26282b', 0.6, 0.1);

  const handleBase = new THREE.Vector3(railX + 0.055, holderY + 0.01, railZ + 0.03);
  // the nozzle face points forward and a little down; the handle meets the head's lower rim from behind
  const faceN = new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const headDown = new THREE.Vector3(0, -Math.cos(tilt), -Math.sin(tilt));
  const handleTop = headC.clone().add(headDown.multiplyScalar(headR * 0.7)).add(faceN.clone().multiplyScalar(-0.02));
  const handle = barBetween(handleBase, handleTop, 0.015);
  const bracketArm = barBetween(new THREE.Vector3(railX, railTop - 0.06, back + 0.004), new THREE.Vector3(railX, railTop - 0.06, railZ), 0.008);
  const holderArm = barBetween(new THREE.Vector3(railX, holderY, railZ), handleBase, 0.012);
  const headQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), faceN);

  const dishGeo = useCachedGeometry(`shower-dish|${qmm(w)}|${qmm(d)}`, () => {
    const tw = w * 0.92, td = Math.min(d * 0.8, 0.11);
    const s = roundedRect(tw, td, td / 2 - 0.001);
    const g = new THREE.ExtrudeGeometry(s, { depth: dishT, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 16 });
    g.rotateX(-Math.PI / 2);
    g.translate(w * 0.04, 0, back + td / 2 + 0.006);
    return g;
  });
  const recessGeo = useCachedGeometry(`shower-dish-in|${qmm(w)}|${qmm(d)}`, () => {
    const tw = w * 0.92 - 0.02, td = Math.min(d * 0.8, 0.11) - 0.02;
    const g = new THREE.ShapeGeometry(roundedRect(tw, td, td / 2 - 0.001), 16);
    g.rotateX(-Math.PI / 2);
    g.translate(w * 0.04, 0, back + Math.min(d * 0.8, 0.11) / 2 + 0.006);
    return g;
  });
  const hose = useMemo(() => {
    const p0 = handleBase.clone().add(new THREE.Vector3(0.004, -0.01, 0.004));
    const curve = new THREE.CatmullRomCurve3([
      p0,
      new THREE.Vector3(p0.x - 0.004, holderY * 0.6, railZ + 0.03),
      new THREE.Vector3(railX + 0.03, dishY + dishT + 0.05, railZ + 0.035),
      new THREE.Vector3(railX + 0.035, dishY - 0.02, railZ + 0.045),
      new THREE.Vector3(railX + 0.02, 0.002, railZ + 0.03),
    ]);
    return new THREE.TubeGeometry(curve, 48, 0.0065, 8, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, d, h]);
  useEffect(() => () => hose.dispose(), [hose]);

  return (
    <group>
      {/* riser rail with end caps */}
      <mesh position={[railX, (dishY + railTop) / 2, railZ]} scale={[railR, railTop - dishY, railR]} geometry={unitCylinder(20)} castShadow material={chrome} />
      <mesh position={[railX, railTop, railZ]} scale={[railR, railR, railR]} geometry={unitSphere(14, 8)} material={chrome} />
      {/* top wall bracket: round rosette, short arm */}
      <mesh position={[railX, railTop - 0.06, back + 0.004]} rotation-x={Math.PI / 2} scale={[0.026, 0.008, 0.026]} geometry={unitCylinder(28)} castShadow material={chrome} />
      <mesh {...bracketArm} geometry={unitCylinder(14)} material={chrome} />
      {/* soap dish at the foot of the rail, its inside a shade darker */}
      {dishGeo && <mesh position={[0, dishY, 0]} geometry={dishGeo} castShadow receiveShadow material={brushed} />}
      {recessGeo && <mesh position={[0, dishY + dishT + 0.0035, 0]} geometry={recessGeo} material={stdMaterial('#5c5f63', 0.5, 0.6)} />}
      {/* sliding holder: collar round the rail, arm out to the cradle */}
      <mesh position={[railX, holderY, railZ]} scale={[railR + 0.008, 0.034, railR + 0.008]} geometry={unitCylinder(20)} castShadow material={chrome} />
      <mesh position={[railX - railR - 0.008, holderY - 0.004, railZ]} rotation-z={Math.PI / 2} scale={[0.005, 0.014, 0.005]} geometry={unitCylinder(10)} material={chrome} />
      <mesh {...holderArm} geometry={unitCylinder(14)} material={chrome} />
      <mesh position={handleBase} scale={[0.02, 0.026, 0.02]} geometry={unitCylinder(18)} castShadow material={chrome} />
      {/* handheld shower: tapered handle up to the round head */}
      <mesh {...handle} geometry={unitCylinder(18)} castShadow material={chrome} />
      <group position={headC} quaternion={headQ}>
        <mesh position={[0, -0.012, 0]} scale={[headR, 0.026, headR]} geometry={unitCylinder(40)} castShadow material={chrome} />
        <mesh position={[0, 0.0015, 0]} scale={[headR * 0.93, 0.004, headR * 0.93]} geometry={unitCylinder(40)} material={nozzle} />
      </group>
      {/* braided hose */}
      <mesh geometry={hose} castShadow material={brushed} />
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
    const tpl = unitSphere(8, 4);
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

// ── Potted plants (家具 > 绿植) ──────────────────────────────────────────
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
  const n = kind === 'frond' ? 13 : 36;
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
    // A restrained twist and a curled margin break up the planar highlights.
    pos.setZ(i, -arch * y * y - fold * Math.abs(x) + 0.055 * x * Math.sin(5 * y) + 0.012 * Math.sin(21 * y) * x * x);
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
      <mesh position={[0, h - 0.006, 0]} rotation-x={Math.PI / 2} material={mat} castShadow>
        <torusGeometry args={[r * 0.968, r * 0.032, 6, 32]} />
      </mesh>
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
  const bandsGeo = useCachedGeometry(`fig-bands|${qmm(potR)}|${qmm(potH)}`, () =>
    mergeTemplateParts(
      unitCylinder(36, true),
      [0.25, 0.5, 0.75].map((f): TransformedPart => {
        const rr = potR * (0.84 + 0.16 * f) + 0.002;
        return { p: [0, potH * f, 0], s: [rr, 0.012, rr] };
      }),
    ),
  );
  return (
    <group>
      <PlantPot r={potR} h={potH} color={color} rough={0.9} drop={0.03} />
      {/* woven basket: merged darker bands (1 draw call) */}
      {bandsGeo && <mesh geometry={bandsGeo} material={stdMaterial('#9c7c50', 0.95, 0, { side: THREE.DoubleSide })} />}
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
  const frameGeo = useCachedGeometry(`frame|${qmm(fw)}|${qmm(fh)}|${qmm(d)}`, () =>
    mergeBoxes([
      { p: [0, fh / 2 - bar / 2, 0], s: [fw, bar, d] },
      { p: [0, -(fh / 2 - bar / 2), 0], s: [fw, bar, d] },
      { p: [fw / 2 - bar / 2, 0, 0], s: [bar, fh - bar * 2, d] },
      { p: [-(fw / 2 - bar / 2), 0, 0], s: [bar, fh - bar * 2, d] },
    ]),
  );
  return (
    <group position={p}>
      <Box s={[fw, fh, d * 0.6]} p={[0, 0, -d * 0.2]} c="#f6f4ef" rough={0.9} />
      {frameGeo && <mesh geometry={frameGeo} castShadow material={frameMat} />}
      <mesh position={[0, 0, z * 0.2 + 0.001]} scale={[fw - (bar + mat) * 2, fh - (bar + mat) * 2, 1]} geometry={unitPlane()} material={getGalleryPrintMaterial(print)} />
    </group>
  );
}

/** three framed prints in a row, frames & backings merged by material (9 → 5 draw calls) */
function GalleryFrames({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const gap = Math.min(0.06, w * 0.05);
  const inner = w - gap * 2;
  const side = inner * 0.3;
  const mid = inner * 0.4;
  const sideH = h * 0.74;
  const specs: { x: number; fw: number; fh: number; print: number }[] = [
    { x: -w / 2 + side / 2, fw: side, fh: sideH, print: 0 },
    { x: 0, fw: mid, fh: h, print: 1 },
    { x: w / 2 - side / 2, fw: side, fh: sideH, print: 2 },
  ];
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const frameParts: BoxPart[] = [];
  const matFaces: TransformedPart[] = [];
  for (const s of specs) {
    const bar = Math.min(0.02, s.fw * 0.08, s.fh * 0.45);
    // Both faces sit under the inner lip. The rails enclose the edges, so omit those hidden faces.
    const inset = bar - Math.min(0.001, bar / 4);
    const size: [number, number, number] = [s.fw - 2 * inset, s.fh - 2 * inset, 1];
    matFaces.push(
      { p: [s.x, h / 2, d * 0.1], s: size },
      { p: [s.x, h / 2, -d * 0.45], s: size, rot: [0, Math.PI, 0] },
    );
    frameParts.push(
      { p: [s.x, h / 2 + s.fh / 2 - bar / 2, 0], s: [s.fw, bar, d] },
      { p: [s.x, h / 2 - (s.fh / 2 - bar / 2), 0], s: [s.fw, bar, d] },
      { p: [s.x + s.fw / 2 - bar / 2, h / 2, 0], s: [bar, s.fh - bar * 2, d] },
      { p: [s.x - (s.fw / 2 - bar / 2), h / 2, 0], s: [bar, s.fh - bar * 2, d] },
    );
  }
  const matGeo = useCachedGeometry(`gal-mat|${dimKey}`, () => mergeTemplateParts(unitPlane(), matFaces));
  const z = d / 2;
  return (
    <group>
      {matGeo && <mesh geometry={matGeo} castShadow receiveShadow material={stdMaterial('#f6f4ef', 0.9)} />}
      <MergedBoxes cacheKey={`gal-frm|${dimKey}`} parts={frameParts} material={stdMaterial(color, 0.5, 0.1)} receiveShadow={false} />
      {specs.map((s) => {
        const bar = Math.min(0.02, s.fw * 0.08, s.fh * 0.45);
        const mat = Math.min(0.05, s.fw * 0.14, (s.fh - 2 * bar) * 0.45);
        return (
          <mesh
            key={s.print}
            position={[s.x, h / 2, z * 0.2 + 0.001]}
            scale={[s.fw - (bar + mat) * 2, s.fh - (bar + mat) * 2, 1]}
            geometry={unitPlane()}
            material={getGalleryPrintMaterial(s.print)}
          />
        );
      })}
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
  const vaseGeo = useCachedGeometry(`dshelf-vase|${qmm(vaseR)}|${qmm(room)}`, () => {
    const body = unitSphere(16, 10).clone().scale(vaseR, vaseR, vaseR).translate(0, room * 0.28, 0);
    const neck = new THREE.CylinderGeometry(vaseR * 0.32, vaseR * 0.42, room * 0.24, 16);
    neck.translate(0, room * 0.28 + vaseR * 0.9 + room * 0.12, 0);
    const base = new THREE.CylinderGeometry(vaseR * 0.7, vaseR * 0.6, room * 0.12, 16);
    base.translate(0, room * 0.06, 0);
    return mergeAndDispose([body, neck, base]);
  });
  return (
    <group>
      <Shell p={[0, t / 2, 0]} s={[w, t, d]} material={stdMaterial(color, 0.6)} />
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
      {/* vase (merged into 1 draw call) */}
      {vaseGeo && <mesh position={[w * 0.08, t, 0]} geometry={vaseGeo} castShadow material={stdMaterial('#f2efe8', 0.3)} />}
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

function SlidingDoorPanel({ w, h, t, x, y, z }: { w: number; h: number; t: number; x: number; y: number; z: number }) {
  const map = useMemo(() => {
    const tex = floralTexture().clone();
    tex.repeat.set(w / TILE_W, h / TILE_H);
    tex.needsUpdate = true;
    return tex;
  }, [w, h]);
  useEffect(() => () => map.dispose(), [map]);
  return (
    <mesh position={[x, y, z]} scale={[w, h, t]} geometry={unitBox()} castShadow receiveShadow>
      {/* faint self-light keeps the cream background cream on a wall in shade */}
      <meshStandardMaterial map={map} roughness={0.75} emissive="#ffffff" emissiveMap={map} emissiveIntensity={0.14} />
    </mesh>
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

/** four rings on a hob surface at height y, merged into 1 cached draw call */
function Hob({ w, d, y }: { w: number; d: number; y: number }) {
  const r = Math.min(w, d) * 0.15;
  const mat = basicMaterial('#8d9196');
  const geo = useCachedGeometry(`hob|${qmm(w)}|${qmm(d)}`, () => {
    const ring = new THREE.RingGeometry(r * 0.82, r, 32);
    ring.rotateX(-Math.PI / 2);
    const parts: THREE.BufferGeometry[] = [];
    for (const [x, z] of [
      [-0.24, -0.2],
      [0.24, -0.2],
      [-0.24, 0.2],
      [0.24, 0.2],
    ] as const) {
      parts.push(ring.clone().translate(x * w, 0, z * d));
    }
    ring.dispose();
    return mergeAndDispose(parts);
  });
  return geo ? <mesh position={[0, y + 0.002, 0]} geometry={geo} material={mat} /> : null;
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

/* ────────────────────── small household appliances (sculpted PBR) ────────────────────── */

/** Breville/De'Longhi-inspired countertop espresso machine with bean hopper, pressure dial, walnut portafilter, steam wand & ceramic espresso cup. */
function CoffeeMachine({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const bodyH = h * 0.78;
  const hopperH = h * 0.22;
  const trayH = Math.min(0.045, h * 0.12);
  const rearD = d * 0.56;
  const rearZ = -d / 2 + rearD / 2;
  const headH = bodyH * 0.34;
  const headY = bodyH - headH / 2;
  const headZ = rearZ + rearD * 0.34;
  const brewZ = d * 0.16;

  // Curved chrome milk-frother steam wand on right side (+X)
  const wandGeo = useCachedGeometry(`coffee-wand|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(w * 0.33, bodyH - headH + 0.01, brewZ - 0.02),
      new THREE.Vector3(w * 0.36, bodyH * 0.5, brewZ + 0.01),
      new THREE.Vector3(w * 0.39, trayH + 0.045, brewZ + 0.055),
    ]);
    return new THREE.TubeGeometry(curve, 16, 0.0045, 8, false);
  });

  const bodyMat = stdMaterial(color, 0.28, 0.52);
  const chromeMat = stdMaterial('#e0e4e8', 0.16, 0.82);
  const darkMat = stdMaterial('#232529', 0.45, 0.15);
  const walnutMat = stdMaterial('#6e482c', 0.48, 0.05);
  const ceramicMat = stdMaterial('#f6f3ec', 0.22, 0.02);

  return (
    <group>
      {/* Rear stainless chassis tower */}
      <RoundedBox args={[w, bodyH, rearD]} radius={0.016} smoothness={4} position={[0, bodyH / 2, rearZ]} castShadow receiveShadow material={bodyMat} />
      {/* Overhanging upper brew head fascia */}
      <RoundedBox args={[w - 0.006, headH, d * 0.62]} radius={0.014} smoothness={4} position={[0, headY, headZ]} castShadow receiveShadow material={bodyMat} />
      {/* Dark matte recessed splash plate behind espresso cup */}
      <mesh position={[0, trayH + (bodyH - headH - trayH) / 2, rearZ + rearD / 2 + 0.002]} scale={[w * 0.84, bodyH - headH - trayH, 0.006]} geometry={unitBox()} material={darkMat} />
      {/* Lower drip tray base & brushed stainless slotted grate */}
      <RoundedBox args={[w - 0.006, trayH, d * 0.96]} radius={0.01} smoothness={3} position={[0, trayH / 2, 0]} castShadow receiveShadow material={darkMat} />
      <RoundedBox args={[w * 0.88, 0.008, d * 0.42]} radius={0.003} smoothness={2} position={[0, trayH + 0.003, brewZ + 0.03]} receiveShadow material={chromeMat} />
      {/* Tinted top conical coffee bean hopper + dark lid */}
      <mesh position={[0, bodyH + hopperH * 0.46, rearZ]} castShadow material={glassMaterial('#3f352d', 0.48)}>
        <cylinderGeometry args={[w * 0.34, w * 0.21, hopperH * 0.88, 24]} />
      </mesh>
      <mesh position={[0, bodyH + hopperH * 0.92, rearZ]} castShadow material={darkMat}>
        <cylinderGeometry args={[w * 0.35, w * 0.35, 0.014, 24]} />
      </mesh>
      {/* Analog pressure gauge dial + glowing white dial face + 3 tactile buttons */}
      <group position={[0, headY + 0.006, headZ + d * 0.31 + 0.002]}>
        <mesh rotation-x={Math.PI / 2} material={chromeMat}>
          <cylinderGeometry args={[0.028, 0.028, 0.008, 24]} />
        </mesh>
        <mesh position={[0, 0, 0.0045]} rotation-x={Math.PI / 2} material={ceramicMat}>
          <cylinderGeometry args={[0.023, 0.023, 0.002, 24]} />
        </mesh>
        <mesh position={[0.005, 0.006, 0.006]} rotation-z={-0.65} scale={[0.0022, 0.016, 0.001]} geometry={unitBox()} material={darkMat} />
        {[-0.082, -0.054, 0.068].map((bx, i) => (
          <mesh key={i} position={[bx, 0, 0.003]} rotation-x={Math.PI / 2} material={i === 0 ? stdMaterial('#4ad48a', 0.3, 0, { emissive: '#38c97a', emissiveIntensity: 0.65 }) : chromeMat}>
            <cylinderGeometry args={[0.009, 0.009, 0.006, 16]} />
          </mesh>
        ))}
      </group>
      {/* Chrome group head + lock-in portafilter basket + angled warm walnut handle */}
      <mesh position={[-0.01, bodyH - headH - 0.014, brewZ]} castShadow material={chromeMat}>
        <cylinderGeometry args={[0.036, 0.032, 0.028, 22]} />
      </mesh>
      <mesh position={[-0.01, bodyH - headH - 0.032, brewZ]} castShadow material={darkMat}>
        <cylinderGeometry args={[0.033, 0.027, 0.026, 22]} />
      </mesh>
      <mesh position={[-0.028, bodyH - headH - 0.032, brewZ + 0.088]} rotation={[Math.PI / 2, 0, 0.22]} castShadow material={walnutMat}>
        <cylinderGeometry args={[0.011, 0.015, 0.135, 16]} />
      </mesh>
      {/* Steam wand + heat grip sleeve */}
      {wandGeo && <mesh geometry={wandGeo} castShadow material={chromeMat} />}
      <mesh position={[w * 0.355, bodyH * 0.54, brewZ + 0.005]} rotation={[0.28, 0, -0.14]} material={darkMat}>
        <cylinderGeometry args={[0.0075, 0.0075, 0.036, 12]} />
      </mesh>
      {/* White ceramic espresso cup + saucer + espresso crema sitting on drip tray */}
      <group position={[-0.01, trayH + 0.007, brewZ + 0.015]}>
        <mesh position={[0, 0.004, 0]} castShadow receiveShadow material={ceramicMat}>
          <cylinderGeometry args={[0.044, 0.032, 0.007, 22]} />
        </mesh>
        <mesh position={[0, 0.034, 0]} castShadow receiveShadow material={ceramicMat}>
          <cylinderGeometry args={[0.03, 0.022, 0.056, 22]} />
        </mesh>
        <mesh position={[0, 0.058, 0]} material={stdMaterial('#4a2d1b', 0.22)}>
          <cylinderGeometry args={[0.026, 0.026, 0.004, 20]} />
        </mesh>
        <mesh position={[0.03, 0.036, 0]} material={ceramicMat}>
          <torusGeometry args={[0.013, 0.0036, 8, 16, Math.PI * 1.3]} />
        </mesh>
      </group>
    </group>
  );
}

/** Nordic gooseneck electric kettle resting on a slim circular power base with curved pouring spout & ergonomic C-handle. */
function ElectricKettle({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const r = Math.min(w * 0.36, d * 0.44);
  const baseH = 0.022;
  const bodyH = h - baseH - 0.028;

  const spoutGeo = useCachedGeometry(`kettle-spout|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-r * 0.85, baseH + bodyH * 0.16, 0),
      new THREE.Vector3(-r * 1.24, baseH + bodyH * 0.34, 0),
      new THREE.Vector3(-r * 1.28, baseH + bodyH * 0.78, 0),
      new THREE.Vector3(-r * 1.48, baseH + bodyH * 0.98, 0),
    ]);
    return new THREE.TubeGeometry(curve, 22, 0.0085, 10, false);
  });

  const handleGeo = useCachedGeometry(`kettle-hdl|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(r * 0.8, baseH + bodyH * 0.86, 0),
      new THREE.Vector3(r * 1.38, baseH + bodyH * 0.82, 0),
      new THREE.Vector3(r * 1.44, baseH + bodyH * 0.45, 0),
      new THREE.Vector3(r * 1.24, baseH + bodyH * 0.18, 0),
    ]);
    return new THREE.TubeGeometry(curve, 18, 0.0095, 10, false);
  });

  const bodyMat = stdMaterial(color, 0.38, 0.08);
  const darkMat = stdMaterial('#25272b', 0.42, 0.12);
  const steelMat = stdMaterial('#d5d8dc', 0.22, 0.72);
  const walnutMat = stdMaterial('#8a6240', 0.52, 0.04);

  return (
    <group>
      {/* Slim circular power base with warm indicator dot */}
      <mesh position={[0, baseH / 2, 0]} castShadow receiveShadow material={darkMat}>
        <cylinderGeometry args={[r * 1.08, r * 1.12, baseH, 32]} />
      </mesh>
      <mesh position={[0, baseH * 0.55, r * 1.1]} material={stdMaterial('#f09d42', 0.2, 0, { emissive: '#f09d42', emissiveIntensity: 0.9 })}>
        <sphereGeometry args={[0.0045, 10, 8]} />
      </mesh>
      {/* Brushed steel bottom collar + gently tapered matte body */}
      <mesh position={[0, baseH + 0.008, 0]} castShadow material={steelMat}>
        <cylinderGeometry args={[r * 0.98, r * 1.0, 0.016, 32]} />
      </mesh>
      <mesh position={[0, baseH + 0.014 + bodyH / 2, 0]} castShadow receiveShadow material={bodyMat}>
        <cylinderGeometry args={[r * 0.78, r * 0.98, bodyH, 32]} />
      </mesh>
      {/* Inset domed lid + solid walnut finial knob */}
      <mesh position={[0, baseH + 0.014 + bodyH + 0.006, 0]} castShadow material={bodyMat}>
        <cylinderGeometry args={[r * 0.68, r * 0.76, 0.012, 28]} />
      </mesh>
      <mesh position={[0, baseH + 0.014 + bodyH + 0.022, 0]} castShadow material={walnutMat}>
        <cylinderGeometry args={[0.018, 0.014, 0.022, 18]} />
      </mesh>
      {/* Gooseneck pouring spout & ergonomic counterbalanced handle */}
      {spoutGeo && <mesh geometry={spoutGeo} castShadow material={bodyMat} />}
      {handleGeo && <mesh geometry={handleGeo} castShadow material={darkMat} />}
    </group>
  );
}

/** Retro 2-slice countertop toaster with rounded enamelled shell, chrome plinth, side lift lever, dial & 2 peeking toasted slices. */
function Toaster({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const baseH = 0.024;
  const bodyH = h * 0.82;
  const bodyMat = stdMaterial(color, 0.26, 0.16);
  const chromeMat = stdMaterial('#e0e4e8', 0.15, 0.85);
  const darkMat = stdMaterial('#1f2125', 0.5);
  const crustMat = stdMaterial('#b87b3e', 0.82);
  const crumbMat = stdMaterial('#e7c78d', 0.86);

  return (
    <group>
      {/* Brushed chrome stepped plinth base */}
      <RoundedBox args={[w + 0.006, baseH, d + 0.006]} radius={0.008} smoothness={3} position={[0, baseH / 2, 0]} castShadow receiveShadow material={chromeMat} />
      {/* Softly rounded retro enamelled body */}
      <RoundedBox args={[w, bodyH, d]} radius={Math.min(0.032, d * 0.2)} smoothness={5} position={[0, baseH + bodyH / 2 - 0.004, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Top brushed chrome surround plate */}
      <RoundedBox args={[w * 0.84, 0.008, d * 0.78]} radius={0.004} smoothness={2} position={[0, baseH + bodyH - 0.002, 0]} material={chromeMat} />
      {/* 2 recessed bread slots + 2 warm golden toast slices peeking out */}
      {[-d * 0.19, d * 0.19].map((sz, i) => (
        <group key={i} position={[0, baseH + bodyH, sz]}>
          <mesh position={[0, 0.002, 0]} scale={[w * 0.64, 0.006, 0.028]} geometry={unitBox()} material={darkMat} />
          <RoundedBox args={[w * 0.48, h * 0.22, 0.018]} radius={0.006} smoothness={3} position={[0, h * 0.09, 0]} castShadow material={crustMat} />
          <RoundedBox args={[w * 0.43, h * 0.18, 0.02]} radius={0.004} smoothness={2} position={[0, h * 0.085, 0]} material={crumbMat} />
        </group>
      ))}
      {/* Right-side chrome carriage lift lever + ball knob + rotary browning dial */}
      <mesh position={[w / 2 + 0.012, baseH + bodyH * 0.54, 0]} rotation-z={Math.PI / 2} material={chromeMat}>
        <cylinderGeometry args={[0.004, 0.004, 0.024, 10]} />
      </mesh>
      <mesh position={[w / 2 + 0.024, baseH + bodyH * 0.54, 0]} castShadow material={chromeMat}>
        <sphereGeometry args={[0.012, 14, 12]} />
      </mesh>
      <mesh position={[w / 2 + 0.006, baseH + bodyH * 0.24, d * 0.18]} rotation-z={Math.PI / 2} material={chromeMat}>
        <cylinderGeometry args={[0.016, 0.018, 0.012, 18]} />
      </mesh>
    </group>
  );
}

/** Minimalist rounded smart rice cooker with glossy top OLED display strip, chrome steam vent & front lid-release button. */
function RiceCooker({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const footH = 0.01;
  const lowerH = (h - footH) * 0.66;
  const lidH = (h - footH) * 0.34;
  const bodyMat = stdMaterial(color, 0.34, 0.04);
  const darkMat = stdMaterial('#1b1e23', 0.14, 0.28);
  const silverMat = stdMaterial('#d2d6da', 0.24, 0.72);

  return (
    <group>
      {/* Main rounded lower body */}
      <RoundedBox args={[w, lowerH, d]} radius={0.028} smoothness={5} position={[0, footH + lowerH / 2, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Clean recessed dark gasket seam between body & lid */}
      <RoundedBox args={[w - 0.016, 0.014, d - 0.016]} radius={0.005} smoothness={3} position={[0, footH + lowerH, 0]} material={darkMat} />
      {/* Softly domed top hinged lid */}
      <RoundedBox args={[w - 0.004, lidH, d - 0.004]} radius={0.024} smoothness={5} position={[0, footH + lowerH + lidH / 2 + 0.002, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Flush dark glossy top touch control display strip */}
      <RoundedBox args={[w * 0.56, 0.006, d * 0.24]} radius={0.002} smoothness={2} position={[0, h + 0.002, d * 0.2]} material={darkMat} />
      {/* Tiny crisp white LED indicator dots on display */}
      {[-0.035, 0, 0.035].map((x, i) => (
        <mesh key={i} position={[x, h + 0.006, d * 0.2]} scale={[0.012, 0.002, 0.006]} geometry={unitBox()} material={stdMaterial('#ffffff', 0.2, 0, { emissive: '#d8eeff', emissiveIntensity: 0.75 })} />
      ))}
      {/* Brushed silver circular steam vent cap at rear of lid */}
      <mesh position={[0, h + 0.003, -d * 0.2]} material={silverMat}>
        <cylinderGeometry args={[0.028, 0.032, 0.008, 24]} />
      </mesh>
      <mesh position={[0, h + 0.007, -d * 0.2]} material={darkMat}>
        <cylinderGeometry args={[0.014, 0.014, 0.004, 20]} />
      </mesh>
      {/* Front center chrome lid-release press button */}
      <RoundedBox args={[0.044, 0.018, 0.01]} radius={0.004} smoothness={2} position={[0, footH + lowerH - 0.014, d / 2 + 0.002]} material={silverMat} />
    </group>
  );
}

/** Sleek matte-charcoal countertop air fryer with pull-out crisper basket, curved vertical chrome/black handle & sloped digital panel. */
function AirFryer({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const basketH = h * 0.44;
  const upperH = h - basketH;

  const handleGeo = useCachedGeometry(`af-hdl|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, basketH * 0.84, d / 2 - 0.01),
      new THREE.Vector3(0, basketH * 0.76, d / 2 + 0.038),
      new THREE.Vector3(0, basketH * 0.26, d / 2 + 0.036),
      new THREE.Vector3(0, basketH * 0.18, d / 2 - 0.01),
    ]);
    return new THREE.TubeGeometry(curve, 16, 0.01, 10, false);
  });

  const bodyMat = stdMaterial(color, 0.36, 0.14);
  const trimMat = stdMaterial('#c8cdd3', 0.22, 0.76);
  const screenMat = stdMaterial('#12151a', 0.1, 0.32);

  return (
    <group>
      {/* Lower pull-out crisper basket */}
      <RoundedBox args={[w, basketH, d]} radius={0.038} smoothness={5} position={[0, basketH / 2 + 0.004, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Brushed silver waist accent ring between basket & upper housing */}
      <RoundedBox args={[w - 0.008, 0.012, d - 0.008]} radius={0.004} smoothness={3} position={[0, basketH + 0.006, 0]} material={trimMat} />
      {/* Upper motor/heater housing */}
      <RoundedBox args={[w - 0.004, upperH, d - 0.006]} radius={0.04} smoothness={5} position={[0, basketH + upperH / 2 + 0.008, -0.002]} castShadow receiveShadow material={bodyMat} />
      {/* Clean glossy black digital touch control fascia mounted flush on upper front */}
      <RoundedBox args={[w * 0.66, upperH * 0.42, 0.012]} radius={0.004} smoothness={3} position={[0, basketH + upperH * 0.56, d / 2 - 0.004]} material={screenMat} />
      {/* Glowing crisp cyan & warm digital readout indicators */}
      <mesh position={[0, basketH + upperH * 0.62, d / 2 + 0.003]} scale={[w * 0.26, 0.014, 0.002]} geometry={unitBox()} material={stdMaterial('#7ad8ff', 0.2, 0, { emissive: '#5ac8f8', emissiveIntensity: 0.75 })} />
      {[-0.04, 0, 0.04].map((bx, i) => (
        <mesh key={i} position={[bx, basketH + upperH * 0.48, d / 2 + 0.003]} scale={[0.012, 0.012, 0.002]} geometry={unitBox()} material={stdMaterial('#e8ecf2', 0.2, 0, { emissive: '#cde6ff', emissiveIntensity: 0.55 })} />
      ))}
      {/* Pull-out basket handle */}
      {handleGeo && <mesh geometry={handleGeo} castShadow material={trimMat} />}
    </group>
  );
}

/** High-speed countertop blender with sculpted charcoal motor base, rotary chrome speed dial, clear borosilicate glass pitcher & sealed lid. */
function Blender({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const baseH = h * 0.36;
  const jarH = h * 0.54;
  const lidH = h * 0.1;
  const jarRBot = Math.min(w, d) * 0.36;
  const jarRTop = Math.min(w, d) * 0.46;

  const handleGeo = useCachedGeometry(`blnd-hdl|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(jarRTop * 0.9, baseH + jarH * 0.86, 0),
      new THREE.Vector3(jarRTop * 1.44, baseH + jarH * 0.82, 0),
      new THREE.Vector3(jarRTop * 1.4, baseH + jarH * 0.26, 0),
      new THREE.Vector3(jarRBot * 0.94, baseH + jarH * 0.18, 0),
    ]);
    return new THREE.TubeGeometry(curve, 18, 0.0095, 10, false);
  });

  const baseMat = stdMaterial(color, 0.35, 0.18);
  const chromeMat = stdMaterial('#d8dce0', 0.18, 0.82);
  const darkMat = stdMaterial('#202226', 0.48, 0.1);

  return (
    <group>
      {/* Heavy rounded motor base */}
      <RoundedBox args={[w, baseH, d]} radius={0.024} smoothness={4} position={[0, baseH / 2, 0]} castShadow receiveShadow material={baseMat} />
      {/* Front brushed metal fascia + central chrome speed dial & 2 toggle switches */}
      <RoundedBox args={[w * 0.78, baseH * 0.62, 0.01]} radius={0.005} smoothness={2} position={[0, baseH * 0.5, d / 2 - 0.002]} material={chromeMat} />
      <mesh position={[0, baseH * 0.5, d / 2 + 0.012]} rotation-x={Math.PI / 2} castShadow material={darkMat}>
        <cylinderGeometry args={[0.024, 0.027, 0.02, 22]} />
      </mesh>
      <mesh position={[0, baseH * 0.5, d / 2 + 0.022]} rotation-x={Math.PI / 2} material={chromeMat}>
        <cylinderGeometry args={[0.017, 0.017, 0.004, 20]} />
      </mesh>
      {[-0.052, 0.052].map((x, i) => (
        <mesh key={i} position={[x, baseH * 0.5, d / 2 + 0.008]} rotation-x={Math.PI / 2} material={darkMat}>
          <cylinderGeometry args={[0.007, 0.007, 0.014, 12]} />
        </mesh>
      ))}
      {/* Rubber drive coupler & internal stainless blade hub */}
      <mesh position={[0, baseH + 0.012, 0]} material={darkMat}>
        <cylinderGeometry args={[jarRBot * 0.94, jarRBot * 1.02, 0.024, 24]} />
      </mesh>
      <mesh position={[0, baseH + 0.036, 0]} material={chromeMat}>
        <cylinderGeometry args={[0.014, 0.02, 0.036, 14]} />
      </mesh>
      {/* Translucent flared glass blender pitcher */}
      <mesh position={[0, baseH + 0.018 + jarH / 2, 0]} castShadow material={glassMaterial('#d8e6ee', 0.34)}>
        <cylinderGeometry args={[jarRTop, jarRBot, jarH, 24]} />
      </mesh>
      {/* Sealed matte-black rubber lid + clear center measuring cap */}
      <mesh position={[0, baseH + 0.018 + jarH + lidH * 0.35, 0]} castShadow material={darkMat}>
        <cylinderGeometry args={[jarRTop * 1.03, jarRTop * 1.05, lidH * 0.65, 24]} />
      </mesh>
      <mesh position={[0, baseH + 0.018 + jarH + lidH * 0.85, 0]} material={glassMaterial('#e6eff4', 0.42)}>
        <cylinderGeometry args={[0.026, 0.024, lidH * 0.55, 18]} />
      </mesh>
      {/* Curved pitcher handle */}
      {handleGeo && <mesh geometry={handleGeo} castShadow material={darkMat} />}
    </group>
  );
}

/** Compact countertop instant hot-water dispenser with removable tinted rear tank, dark touch fascia, spout & glass tumbler. */
function WaterDispenser({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const tankD = d * 0.38;
  const mainD = d * 0.44;
  const trayD = d * 0.24;
  const tankZ = -d / 2 + tankD / 2;
  const mainZ = tankZ + tankD / 2 + mainD / 2 - 0.01;
  const trayZ = d / 2 - trayD / 2;
  const headH = h * 0.3;
  const trayH = 0.032;

  const bodyMat = stdMaterial(color, 0.36, 0.04);
  const darkMat = stdMaterial('#1c1f24', 0.16, 0.26);
  const chromeMat = stdMaterial('#d7dbe0', 0.18, 0.78);

  return (
    <group>
      {/* Removable translucent sky-tinted rear water tank + white flip top */}
      <RoundedBox args={[w - 0.012, h * 0.92, tankD]} radius={0.016} smoothness={4} position={[0, h * 0.46, tankZ]} castShadow material={glassMaterial('#c5dfee', 0.44)} />
      <RoundedBox args={[w - 0.008, 0.022, tankD + 0.004]} radius={0.008} smoothness={3} position={[0, h * 0.94, tankZ]} castShadow material={bodyMat} />
      {/* Main white dispenser body + overhanging upper dispensing head */}
      <RoundedBox args={[w, h, mainD]} radius={0.018} smoothness={4} position={[0, h / 2, mainZ]} castShadow receiveShadow material={bodyMat} />
      <RoundedBox args={[w - 0.006, headH, trayD + 0.02]} radius={0.014} smoothness={4} position={[0, h - headH / 2, trayZ - 0.01]} castShadow material={bodyMat} />
      {/* Glossy black front touch fascia mounted cleanly on front of overhanging head */}
      <RoundedBox args={[w * 0.82, headH * 0.7, 0.008]} radius={0.003} smoothness={2} position={[0, h - headH / 2, d / 2 + 0.002]} material={darkMat} />
      <mesh position={[-0.036, h - headH * 0.48, d / 2 + 0.007]} material={stdMaterial('#5bc4f5', 0.2, 0, { emissive: '#48b8f0', emissiveIntensity: 0.85 })}>
        <sphereGeometry args={[0.0055, 10, 8]} />
      </mesh>
      <mesh position={[0.036, h - headH * 0.48, d / 2 + 0.007]} material={stdMaterial('#f07842', 0.2, 0, { emissive: '#e86830', emissiveIntensity: 0.85 })}>
        <sphereGeometry args={[0.0055, 10, 8]} />
      </mesh>
      {/* Chrome dispensing nozzle beneath head */}
      <mesh position={[0, h - headH - 0.014, trayZ + 0.01]} material={chromeMat}>
        <cylinderGeometry args={[0.01, 0.008, 0.028, 16]} />
      </mesh>
      {/* Magnetic drip tray & brushed steel slotted grate */}
      <RoundedBox args={[w - 0.01, trayH, trayD + 0.03]} radius={0.008} smoothness={3} position={[0, trayH / 2, trayZ - 0.005]} castShadow receiveShadow material={darkMat} />
      <RoundedBox args={[w * 0.78, 0.006, trayD * 0.78]} radius={0.003} smoothness={2} position={[0, trayH + 0.002, trayZ + 0.004]} material={chromeMat} />
      {/* Clean drinking glass sitting beneath spout */}
      <mesh position={[0, trayH + 0.052, trayZ + 0.008]} castShadow material={glassMaterial('#e4f0f6', 0.36)}>
        <cylinderGeometry args={[0.032, 0.025, 0.096, 20]} />
      </mesh>
    </group>
  );
}

/** Minimalist floor-standing air purifier with lower 360° intake grille, front circular OLED display with emerald air-quality ring & top louvers. */
function AirPurifier({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const intakeH = h * 0.34;
  const bodyMat = stdMaterial(color, 0.4, 0.03);
  const darkMat = stdMaterial('#1f2226', 0.38, 0.14);
  const grilleMat = stdMaterial('#34383e', 0.55, 0.1);
  const ringMat = stdMaterial('#42d487', 0.2, 0, { emissive: '#34c97a', emissiveIntensity: 0.75 });

  return (
    <group>
      {/* Lower recessed 360° air intake grille band */}
      <RoundedBox args={[w - 0.008, intakeH, d - 0.008]} radius={0.032} smoothness={4} position={[0, intakeH / 2 + 0.016, 0]} castShadow receiveShadow material={grilleMat} />
      {/* Bottom white plinth foot & upper matte-white tower */}
      <RoundedBox args={[w, 0.024, d]} radius={0.01} smoothness={3} position={[0, 0.012, 0]} castShadow receiveShadow material={bodyMat} />
      <RoundedBox args={[w, h - intakeH - 0.012, d]} radius={0.036} smoothness={5} position={[0, intakeH + (h - intakeH) / 2, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Iconic front circular OLED screen + glowing green air-quality LED ring */}
      <mesh position={[0, h * 0.74, d / 2 + 0.001]} rotation-x={Math.PI / 2} material={darkMat}>
        <cylinderGeometry args={[0.044, 0.044, 0.004, 28]} />
      </mesh>
      <mesh position={[0, h * 0.74, d / 2 + 0.0035]} material={ringMat}>
        <torusGeometry args={[0.034, 0.0036, 10, 28]} />
      </mesh>
      {/* Top recessed outlet grille with sleek horizontal louvers */}
      <RoundedBox args={[w * 0.76, 0.012, d * 0.76]} radius={0.004} smoothness={3} position={[0, h - 0.002, 0]} material={grilleMat} />
      {[-0.22, -0.11, 0, 0.11, 0.22].map((fz, i) => (
        <mesh key={i} position={[0, h + 0.004, fz * d]} scale={[w * 0.7, 0.004, 0.008]} geometry={unitBox()} material={bodyMat} />
      ))}
    </group>
  );
}

/** Minimalist cylindrical floor humidifier with brushed silver waist collar, translucent water-level window & recessed top mist disc. */
function Humidifier({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = Math.min(w, d) / 2;
  const bodyMat = stdMaterial(color, 0.36, 0.04);
  const collarMat = stdMaterial('#cfd4da', 0.24, 0.72);
  const darkMat = stdMaterial('#262a30', 0.3, 0.18);

  return (
    <group>
      {/* Lower cylindrical tank body */}
      <mesh position={[0, h * 0.32, 0]} castShadow receiveShadow material={bodyMat}>
        <cylinderGeometry args={[r, r * 0.96, h * 0.64, 36]} />
      </mesh>
      {/* Brushed silver waist collar accent */}
      <mesh position={[0, h * 0.65, 0]} castShadow material={collarMat}>
        <cylinderGeometry args={[r * 1.005, r * 1.005, 0.016, 36]} />
      </mesh>
      {/* Upper tapered matte drum + softly beveled top rim */}
      <mesh position={[0, h * 0.82, 0]} castShadow receiveShadow material={bodyMat}>
        <cylinderGeometry args={[r * 0.96, r, h * 0.32, 36]} />
      </mesh>
      <mesh position={[0, h - 0.012, 0]} rotation-x={Math.PI / 2} material={bodyMat}>
        <torusGeometry args={[r * 0.92, 0.012, 10, 32]} />
      </mesh>
      {/* Recessed dark top mist/evaporation louver disc */}
      <mesh position={[0, h - 0.008, 0]} material={darkMat}>
        <cylinderGeometry args={[r * 0.78, r * 0.78, 0.006, 28]} />
      </mesh>
      {/* Front vertical water-level sight window + subtle cyan indicator LED */}
      <RoundedBox args={[0.014, h * 0.34, 0.006]} radius={0.003} smoothness={2} position={[0, h * 0.36, r - 0.001]} material={glassMaterial('#4a6e86', 0.55)} />
      <mesh position={[0, h * 0.78, r - 0.001]} material={stdMaterial('#5fd0f5', 0.2, 0, { emissive: '#4ec4ee', emissiveIntensity: 0.8 })}>
        <sphereGeometry args={[0.0045, 10, 8]} />
      </mesh>
    </group>
  );
}

/** Dyson-inspired tall bladeless air-multiplier tower fan with weighted plinth, cylindrical intake motor & sculpted hollow oval loop. */
function TowerFan({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const baseR = Math.min(w, d) / 2;
  const motorR = baseR * 0.62;
  const motorH = h * 0.28;
  const loopCenterY = motorH + (h - motorH) * 0.5;
  const loopRx = w * 0.37;
  const loopRy = (h - motorH) * 0.46;

  // Sculpted hollow oval air-multiplier ring (elongated along Z for airfoil depth)
  const loopGeo = useCachedGeometry(`tfan-loop|${dimKey}`, () => {
    const pts: THREE.Vector3[] = [];
    const n = 36;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * loopRx, loopCenterY + Math.sin(a) * loopRy, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    const geo = new THREE.TubeGeometry(curve, 64, 0.022, 14, true);
    geo.scale(1, 1, 2.35);
    return geo;
  });

  const bodyMat = stdMaterial(color, 0.24, 0.56);
  const darkMat = stdMaterial('#282b30', 0.42, 0.22);

  return (
    <group>
      {/* Weighted circular floor base plinth */}
      <mesh position={[0, 0.015, 0]} castShadow receiveShadow material={darkMat}>
        <cylinderGeometry args={[baseR * 0.94, baseR, 0.03, 36]} />
      </mesh>
      {/* Cylindrical lower motor & perforated air-intake barrel */}
      <mesh position={[0, 0.03 + motorH / 2, 0]} castShadow receiveShadow material={darkMat}>
        <cylinderGeometry args={[motorR, motorR * 1.04, motorH, 32]} />
      </mesh>
      {/* Satin silver collar transition ring + front glowing blue speed indicator */}
      <mesh position={[0, 0.03 + motorH, 0]} castShadow material={bodyMat}>
        <cylinderGeometry args={[motorR * 0.95, motorR * 1.02, 0.03, 32]} />
      </mesh>
      <mesh position={[0, 0.03 + motorH * 0.8, motorR + 0.002]} material={stdMaterial('#58c4f8', 0.2, 0, { emissive: '#44b8f0', emissiveIntensity: 0.85 })}>
        <sphereGeometry args={[0.005, 10, 8]} />
      </mesh>
      {/* Sculpted hollow oval bladeless amplifier loop */}
      {loopGeo && <mesh geometry={loopGeo} castShadow receiveShadow material={bodyMat} />}
    </group>
  );
}

/** Retro Marshall-inspired tabletop Bluetooth speaker with rounded leatherette cabinet, woven grille, brass bezel & top brass control plate. */
function SmartSpeaker({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const footH = 0.01;
  const cabH = h - footH;
  const bodyMat = stdMaterial(color, 0.68, 0.04);
  const grilleMat = stdMaterial('#3d3832', 0.85, 0.06);
  const brassMat = stdMaterial('#c9a85c', 0.24, 0.82);

  return (
    <group>
      {/* 4 subtle rubber feet */}
      {[-1, 1].map((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (w / 2 - 0.03), footH / 2, sz * (d / 2 - 0.025)]} material={stdMaterial('#1a1b1d', 0.8)}>
            <cylinderGeometry args={[0.012, 0.012, footH, 12]} />
          </mesh>
        )),
      )}
      {/* Rounded textured leatherette speaker cabinet */}
      <RoundedBox args={[w, cabH, d]} radius={0.016} smoothness={4} position={[0, footH + cabH / 2, 0]} castShadow receiveShadow material={bodyMat} />
      {/* Recessed woven acoustic front grille + brushed brass perimeter bezel */}
      <RoundedBox args={[w - 0.034, cabH - 0.034, 0.008]} radius={0.005} smoothness={2} position={[0, footH + cabH / 2, d / 2 - 0.002]} material={grilleMat} />
      {/* Thin brushed-brass bezel strips framing front grille + signature horizontal brass stripe */}
      <mesh position={[0, footH + cabH - 0.015, d / 2 + 0.002]} scale={[w - 0.026, 0.005, 0.004]} geometry={unitBox()} material={brassMat} />
      <mesh position={[0, footH + 0.015, d / 2 + 0.002]} scale={[w - 0.026, 0.005, 0.004]} geometry={unitBox()} material={brassMat} />
      <mesh position={[-(w - 0.03) / 2, footH + cabH / 2, d / 2 + 0.002]} scale={[0.005, cabH - 0.026, 0.004]} geometry={unitBox()} material={brassMat} />
      <mesh position={[(w - 0.03) / 2, footH + cabH / 2, d / 2 + 0.002]} scale={[0.005, cabH - 0.026, 0.004]} geometry={unitBox()} material={brassMat} />
      {/* Center decorative signature badge bar */}
      <RoundedBox args={[w * 0.28, 0.016, 0.005]} radius={0.003} smoothness={2} position={[0, footH + cabH * 0.56, d / 2 + 0.003]} material={brassMat} />
      {/* Inset top brushed brass control plate + 3 knurled brass rotary knobs + toggle */}
      <RoundedBox args={[w * 0.72, 0.004, d * 0.28]} radius={0.002} smoothness={2} position={[0, h + 0.001, -d * 0.14]} material={brassMat} />
      {[-0.055, -0.005, 0.045].map((kx, i) => (
        <mesh key={i} position={[kx, h + 0.012, -d * 0.14]} castShadow material={brassMat}>
          <cylinderGeometry args={[0.012, 0.013, 0.02, 18]} />
        </mesh>
      ))}
      <mesh position={[0.088, h + 0.01, -d * 0.14]} rotation-z={0.28} material={brassMat}>
        <cylinderGeometry args={[0.0035, 0.0035, 0.016, 8]} />
      </mesh>
    </group>
  );
}

/** Sleek compact all-in-one wireless desktop printer with flat scanner lid, rear upright paper stack & front printed output sheet. */
function Printer({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const bodyH = h * 0.76;
  const bodyD = d * 0.78;
  const bodyZ = -d * 0.04;
  const bodyMat = stdMaterial(color, 0.36, 0.04);
  const darkMat = stdMaterial('#282b30', 0.44, 0.12);
  const paperMat = stdMaterial('#faf9f6', 0.85);

  return (
    <group>
      {/* Main rounded white printer body */}
      <RoundedBox args={[w, bodyH, bodyD]} radius={0.014} smoothness={4} position={[0, bodyH / 2, bodyZ]} castShadow receiveShadow material={bodyMat} />
      {/* Recessed dark middle band & hinged flat scanner lid on top */}
      <RoundedBox args={[w * 0.94, 0.016, bodyD * 0.94]} radius={0.006} smoothness={2} position={[0, bodyH - 0.024, bodyZ]} material={darkMat} />
      <RoundedBox args={[w - 0.006, 0.022, bodyD - 0.006]} radius={0.008} smoothness={3} position={[0, bodyH + 0.006, bodyZ]} castShadow receiveShadow material={bodyMat} />
      {/* Rear angled paper input flap + crisp upright A4 paper stack */}
      <RoundedBox args={[w * 0.56, h * 0.62, 0.01]} radius={0.003} smoothness={2} position={[0, bodyH * 0.96, bodyZ - bodyD / 2 + 0.02]} rotation={[-0.28, 0, 0]} castShadow material={darkMat} />
      <RoundedBox args={[w * 0.48, h * 0.56, 0.012]} radius={0.002} smoothness={2} position={[0, bodyH * 0.94, bodyZ - bodyD / 2 + 0.032]} rotation={[-0.28, 0, 0]} castShadow material={paperMat} />
      {/* Recessed front dark paper output slot + extended output tray + printed sheet */}
      <mesh position={[0, bodyH * 0.36, bodyZ + bodyD / 2 + 0.001]} scale={[w * 0.62, bodyH * 0.38, 0.006]} geometry={unitBox()} material={darkMat} />
      <RoundedBox args={[w * 0.58, 0.012, d * 0.24]} radius={0.004} smoothness={2} position={[0, 0.022, bodyZ + bodyD / 2 + d * 0.1]} castShadow receiveShadow material={darkMat} />
      <mesh position={[0, 0.031, bodyZ + bodyD / 2 + d * 0.095]} scale={[w * 0.48, 0.002, d * 0.2]} geometry={unitBox()} material={paperMat} />
      {/* Front-right angled mini OLED status panel + green power LED */}
      <RoundedBox args={[w * 0.24, 0.032, 0.012]} radius={0.004} smoothness={2} position={[w * 0.33, bodyH * 0.72, bodyZ + bodyD / 2 + 0.003]} rotation={[-0.3, 0, 0]} material={darkMat} />
      <mesh position={[w * 0.4, bodyH * 0.72, bodyZ + bodyD / 2 + 0.01]} material={stdMaterial('#46d686', 0.2, 0, { emissive: '#38cc78', emissiveIntensity: 0.85 })}>
        <sphereGeometry args={[0.004, 8, 8]} />
      </mesh>
    </group>
  );
}

/** rounded rectangle path (centred at cx, cy) for Shape / Path outlines */
function roundedRectPath<T extends THREE.Path>(path: T, cx: number, cy: number, w: number, h: number, r: number): T {
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const rr = Math.min(r, w / 2, h / 2);
  path.moveTo(x0 + rr, y0);
  path.lineTo(x0 + w - rr, y0);
  path.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + rr);
  path.lineTo(x0 + w, y0 + h - rr);
  path.quadraticCurveTo(x0 + w, y0 + h, x0 + w - rr, y0 + h);
  path.lineTo(x0 + rr, y0 + h);
  path.quadraticCurveTo(x0, y0 + h, x0, y0 + h - rr);
  path.lineTo(x0, y0 + rr);
  path.quadraticCurveTo(x0, y0, x0 + rr, y0);
  return path;
}

/**
 * Drop-in kitchen sink sitting on the worktop: a brushed stainless deck with
 * 1 or 2 bowls (the second one smaller) and a rear tap ledge. Every bowl is a
 * hole through the deck so its walls come from the extrusion, with a darker
 * satin floor and a chrome basket strainer.
 */
function KitchenSink({ w, d, h, color, bowls }: { w: number; d: number; h: number; color: string; bowls: 1 | 2 }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${bowls}`;
  const bevel = 0.0025;
  const rim = 0.03;
  const ledge = Math.min(0.09, d * 0.2); // tap ledge at the back
  const bowlD = d - rim * 2 - ledge;
  const gap = 0.035;
  const inner = w - rim * 2 - (bowls === 2 ? gap : 0);
  const widths = bowls === 2 ? [inner * 0.56, inner * 0.44] : [inner];
  const centres = bowls === 2 ? [-w / 2 + rim + widths[0] / 2, w / 2 - rim - widths[1] / 2] : [0];
  // world z of the bowls' centre: from the front rim to the ledge
  const zc = d / 2 - rim - bowlD / 2;

  const deckGeo = useCachedGeometry(`sink-deck|${dimKey}`, () => {
    // shape lies in XY with y = -world z, extruded along +z = world up
    const shape = roundedRectPath(new THREE.Shape(), 0, 0, w - bevel * 2, d - bevel * 2, 0.02);
    widths.forEach((bw, i) => shape.holes.push(roundedRectPath(new THREE.Path(), centres[i], -zc, bw + bevel * 2, bowlD + bevel * 2, 0.035)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: h - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, bevel, 0);
    return g;
  });
  const floorGeo = useCachedGeometry(`sink-floor|${dimKey}`, () => {
    const parts = widths.map((bw, i) => {
      const g = new THREE.ShapeGeometry(roundedRectPath(new THREE.Shape(), centres[i], -zc, bw, bowlD, 0.035), 6);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    return mergeAndDispose(parts);
  });

  const steelMat = brushedMetalMaterial(color, 0.24, 0.88);
  const floorMat = brushedMetalMaterial('#a4a9ae', 0.32, 0.84);
  const chromeMat = brushedMetalMaterial('#eaedf0', 0.12, 0.94);
  const darkMat = stdMaterial('#2a2d31', 0.5, 0.3);

  return (
    <group>
      {deckGeo && <mesh geometry={deckGeo} castShadow receiveShadow material={steelMat} />}
      {floorGeo && <mesh geometry={floorGeo} position={[0, 0.004, 0]} receiveShadow material={floorMat} />}
      {centres.map((x, i) => (
        <group key={i} position={[x, 0.004, zc + bowlD * 0.12]}>
          <mesh position={[0, 0.002, 0]} scale={[0.042, 0.004, 0.042]} geometry={unitCylinder(28)} material={chromeMat} />
          <mesh position={[0, 0.0045, 0]} scale={[0.03, 0.002, 0.03]} geometry={unitCylinder(24)} material={darkMat} />
        </group>
      ))}
      {/* tap hole on the rear ledge, behind the main bowl */}
      <mesh position={[centres[0], h + 0.0005, -d / 2 + ledge / 2 + 0.006]} scale={[0.018, 0.001, 0.018]} geometry={unitCylinder(24)} material={darkMat} />
      {/* overflow slot on the rear wall of the main bowl */}
      <mesh position={[centres[0], h * 0.62, zc - bowlD / 2 + 0.001]} scale={[0.04, 0.008, 1]} geometry={unitPlane()} material={darkMat} />
    </group>
  );
}

/** Pull-down gooseneck kitchen mixer tap: round escutcheon, slim body, side lever and an arched spout over the bowl (+z). */
function KitchenFaucet({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const r = 0.0135;
  const baseZ = -d / 2 + 0.03;
  const bodyTop = h * 0.36;
  const reach = d - 0.03 - 0.022; // spout head centre from the body axis
  const headLen = 0.065;

  const spoutGeo = useCachedGeometry(`faucet-spout|${dimKey}`, () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, bodyTop - 0.01, baseZ),
      new THREE.Vector3(0, h * 0.72, baseZ),
      new THREE.Vector3(0, h - r, baseZ + reach * 0.42),
      new THREE.Vector3(0, h * 0.86, baseZ + reach * 0.9),
      new THREE.Vector3(0, h * 0.74, baseZ + reach),
    ]);
    return new THREE.TubeGeometry(curve, 48, r * 0.82, 16, false);
  });

  const chromeMat = brushedMetalMaterial(color, 0.12, 0.94);
  const darkMat = stdMaterial('#2a2d31', 0.45, 0.2);
  const headY = h * 0.74 - headLen / 2 + 0.004;

  return (
    <group>
      {/* escutcheon + body */}
      <mesh position={[0, 0.004, baseZ]} scale={[0.029, 0.008, 0.029]} geometry={unitCylinder(28)} castShadow receiveShadow material={chromeMat} />
      <mesh position={[0, bodyTop / 2 + 0.006, baseZ]} scale={[r * 1.35, bodyTop, r * 1.35]} geometry={unitCylinder(24, false, 0.92, 1)} castShadow material={chromeMat} />
      {/* single lever on the right */}
      <group position={[r * 1.35, bodyTop * 0.72, baseZ]} rotation-z={-Math.PI / 2 + 0.25}>
        <mesh position={[0, 0.006, 0]} scale={[0.011, 0.014, 0.011]} geometry={unitCylinder(18)} material={chromeMat} />
        <mesh position={[0, 0.045, 0]} scale={[0.0055, 0.07, 0.0055]} geometry={unitCylinder(14, false, 0.75, 1)} castShadow material={chromeMat} />
      </group>
      {spoutGeo && <mesh geometry={spoutGeo} castShadow material={chromeMat} />}
      {/* pull-down spray head with a dark aerator face */}
      <mesh position={[0, headY, baseZ + reach]} scale={[r * 1.25, headLen, r * 1.25]} geometry={unitCylinder(20, false, 0.95, 1.05)} castShadow material={chromeMat} />
      <mesh position={[0, headY - headLen / 2 - 0.001, baseZ + reach]} scale={[r * 1.0, 0.003, r * 1.0]} geometry={unitCylinder(20)} material={darkMat} />
    </group>
  );
}

/** Ceramic pump soap dispenser with a brushed metal collar and a pump head pointing forward. */
function SoapDispenser({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rad = Math.min(w, d) / 2;
  const bodyH = h * 0.68;
  const bodyMat = stdMaterial(color, 0.3, 0.02);
  const metalMat = stdMaterial('#cfd2d5', 0.25, 0.85);

  return (
    <group>
      <mesh position={[0, bodyH / 2, 0]} scale={[rad * 0.96, bodyH, rad * 0.96]} geometry={unitCylinder(32, false, 0.86, 1)} castShadow receiveShadow material={bodyMat} />
      <mesh position={[0, bodyH + 0.004, 0]} scale={[rad * 0.82, 0.008, rad * 0.82]} geometry={unitSphere(24, 8)} material={bodyMat} />
      <mesh position={[0, bodyH + 0.012, 0]} scale={[rad * 0.5, 0.016, rad * 0.5]} geometry={unitCylinder(24)} castShadow material={metalMat} />
      <mesh position={[0, bodyH + 0.035, 0]} scale={[0.005, 0.034, 0.005]} geometry={unitCylinder(12)} material={metalMat} />
      <mesh position={[0, h - 0.008, 0.006]} scale={[0.018, 0.014, 0.034]} geometry={unitBox()} castShadow material={metalMat} />
      <mesh position={[0, h - 0.012, d / 2 - 0.004]} rotation-x={Math.PI / 2} scale={[0.0035, 0.016, 0.0035]} geometry={unitCylinder(10)} material={metalMat} />
    </group>
  );
}

/** Chrome wire dish rack on a drip tray: plate tines, two plates, a cutlery cup and a mug. */
function DishRack({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const dimKey = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const trayH = 0.016;
  const wire = 0.0022;
  const railY = [trayH + 0.012, h * 0.62];

  const frame = useMemo(() => {
    const parts: TransformedPart[] = [];
    const halfPi = Math.PI / 2;
    // two horizontal rings (front/back + sides) at the base and top rail
    for (const y of railY) {
      for (const z of [-d / 2 + 0.012, d / 2 - 0.012]) parts.push({ p: [0, y, z], s: [wire, w - 0.024, wire], rot: [0, 0, halfPi] });
      for (const x of [-w / 2 + 0.012, w / 2 - 0.012]) parts.push({ p: [x, y, 0], s: [wire, d - 0.024, wire], rot: [halfPi, 0, 0] });
    }
    // corner posts
    for (const x of [-w / 2 + 0.012, w / 2 - 0.012]) for (const z of [-d / 2 + 0.012, d / 2 - 0.012]) parts.push({ p: [x, (railY[0] + railY[1]) / 2, z], s: [wire, railY[1] - railY[0], wire] });
    // base wires running front to back
    for (let i = 1; i < 9; i++) parts.push({ p: [-w / 2 + 0.012 + ((w - 0.024) * i) / 9, railY[0], 0], s: [wire * 0.8, d - 0.024, wire * 0.8], rot: [halfPi, 0, 0] });
    // plate tines: 2 rows across the left 60 %
    const tineH = h * 0.42;
    for (const z of [-d * 0.18, d * 0.18]) {
      for (let i = 0; i < 9; i++) {
        const x = -w / 2 + 0.03 + i * ((w * 0.6 - 0.03) / 8);
        parts.push({ p: [x, railY[0] + tineH / 2, z], s: [wire * 0.9, tineH, wire * 0.9] });
      }
    }
    return parts;
  }, [w, d, h, railY[0], railY[1]]);

  const wireMat = stdMaterial(color, 0.2, 0.9);
  const trayMat = stdMaterial('#e9eaea', 0.35, 0.02);
  const plateMat = stdMaterial('#f6f4ee', 0.22, 0.02);
  const cupMat = stdMaterial('#dfe3e5', 0.3, 0.6);
  const mugMat = stdMaterial('#7c9a8e', 0.35, 0.02);
  const plateR = Math.min(h * 0.42, d * 0.42);
  const cupX = w / 2 - 0.06;

  return (
    <group>
      <RoundedBox args={[w, trayH, d]} radius={0.006} smoothness={3} position={[0, trayH / 2, 0]} castShadow receiveShadow material={trayMat} />
      <MergedCylinders cacheKey={`dishrack-wire|${dimKey}`} parts={frame} segments={8} material={wireMat} castShadow />
      {/* plates standing between the tines */}
      {[-w / 2 + 0.08, -w / 2 + 0.14].map((x, i) => (
        <mesh key={i} position={[x, railY[0] + plateR + 0.004, 0]} rotation-z={Math.PI / 2 + (i ? 0.06 : -0.04)} scale={[plateR, 0.008, plateR]} geometry={unitCylinder(36)} castShadow material={plateMat} />
      ))}
      {/* cutlery cup with handles sticking out */}
      <mesh position={[cupX, railY[0] + 0.05, -d * 0.18]} scale={[0.04, 0.1, 0.04]} geometry={unitCylinder(20, true)} castShadow material={cupMat} />
      {[-0.012, 0.008, 0.016].map((x, i) => (
        <mesh key={i} position={[cupX + x, railY[0] + 0.115, -d * 0.18 + (i - 1) * 0.01]} rotation-z={(i - 1) * 0.15} scale={[0.004, 0.07, 0.004]} geometry={unitCylinder(8)} material={cupMat} />
      ))}
      {/* upturned mug */}
      <mesh position={[cupX, railY[0] + 0.045, d * 0.2]} scale={[0.038, 0.09, 0.038]} geometry={unitCylinder(24)} castShadow material={mugMat} />
    </group>
  );
}

/**
 * Round pedal bin: a brushed steel drum on a black plastic foot ring, a
 * shallow domed lid hinged at the back and a foot pedal sticking out in front.
 * The drum sits at the back of the footprint; the pedal fills the rest.
 */
function PedalBin({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = Math.min(w, d) / 2;
  const cz = -d / 2 + r;
  const steel = brushedMetalMaterial(color, 0.3, 0.85);
  const black = stdMaterial('#1f2124', 0.55, 0.05);
  const footH = Math.min(0.03, h * 0.06);
  const lidH = Math.min(0.045, h * 0.08);
  const bodyH = h - footH - lidH;
  const pedalL = Math.max(0.02, d - r * 2 + 0.03);
  return (
    <group>
      <mesh position={[0, footH / 2, cz]} scale={[r * 0.97, footH, r * 0.97]} geometry={unitCylinder(40)} castShadow receiveShadow material={black} />
      <mesh position={[0, footH + bodyH / 2, cz]} castShadow receiveShadow material={steel}>
        <cylinderGeometry args={[r, r * 0.97, bodyH, 48]} />
      </mesh>
      {/* rolled rim and black lid seal */}
      <mesh position={[0, footH + bodyH, cz]} rotation-x={Math.PI / 2} material={steel}>
        <torusGeometry args={[r * 0.995, 0.004, 8, 48]} />
      </mesh>
      <mesh position={[0, footH + bodyH + 0.003, cz]} scale={[r * 0.99, 0.006, r * 0.99]} geometry={unitCylinder(40)} material={black} />
      {/* domed lid: a flattened half sphere */}
      <mesh position={[0, footH + bodyH + 0.006, cz]} scale={[r * 0.985, lidH - 0.006, r * 0.985]} castShadow material={steel}>
        <sphereGeometry args={[1, 40, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </mesh>
      {/* hinge block at the back */}
      <mesh position={[0, footH + bodyH - 0.01, cz - r + 0.006]} scale={[r * 0.5, 0.03, 0.02]} geometry={unitBox()} castShadow material={black} />
      {/* foot pedal */}
      <mesh position={[0, footH * 0.75, cz + r - 0.03 + pedalL / 2]} rotation-x={-0.12} scale={[r * 0.8, 0.012, pedalL]} geometry={unitBox()} castShadow material={steel} />
      <mesh position={[0, footH * 0.75 + 0.007, cz + r - 0.03 + pedalL / 2 + 0.004]} rotation-x={-0.12} scale={[r * 0.72, 0.003, pedalL * 0.8]} geometry={unitBox()} material={black} />
    </group>
  );
}

/**
 * Twin recycling bin: one rectangular body with a seam down the middle, two
 * lids with finger pulls and a coloured sorting label on each front half
 * (grey for general waste, green for recyclables).
 */
function SortingBin({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const lidH = Math.min(0.035, h * 0.07);
  const bodyH = h - lidH;
  const body = stdMaterial(color, 0.4, 0.05);
  const dark = stdMaterial('#3a3d42', 0.5, 0.05);
  const half = w / 2;
  const lidCols = ['#6b7078', '#4f8a5b'];
  return (
    <group>
      <RoundedBox args={[w, bodyH, d]} radius={Math.min(0.02, d * 0.1)} smoothness={3} position={[0, bodyH / 2, 0]} castShadow receiveShadow material={body} />
      {/* toe recess at the foot */}
      <mesh position={[0, 0.012, d / 2 - 0.004]} scale={[w * 0.92, 0.024, 0.012]} geometry={unitBox()} material={dark} />
      {/* centre seam between the two bins */}
      <mesh position={[0, bodyH / 2, d / 2 + 0.0005]} scale={[0.004, bodyH * 0.9, 0.002]} geometry={unitBox()} material={dark} />
      {[-1, 1].map((side, i) => {
        const x = (side * half) / 2;
        const lw = half - 0.012;
        return (
          <group key={side}>
            <RoundedBox args={[lw, lidH, d - 0.01]} radius={Math.min(0.012, lidH * 0.4)} smoothness={3} position={[x, bodyH + lidH / 2, 0]} castShadow material={stdMaterial(lidCols[i], 0.42, 0.05)} />
            {/* finger pull on the lid front */}
            <mesh position={[x, bodyH + lidH * 0.5, d / 2 - 0.004]} scale={[lw * 0.45, lidH * 0.35, 0.012]} geometry={unitBox()} material={dark} />
            {/* sorting label */}
            <mesh position={[x, bodyH * 0.72, d / 2 + 0.001]} scale={[lw * 0.42, lw * 0.42, 1]} geometry={unitPlane()} material={stdMaterial(lidCols[i], 0.6)} />
            <mesh position={[x, bodyH * 0.72, d / 2 + 0.0015]} scale={[lw * 0.24, lw * 0.24, 1]} geometry={unitPlane()} material={stdMaterial('#f6f6f3', 0.6)} />
          </group>
        );
      })}
    </group>
  );
}

/** slim bathroom bin: a softly rounded body, a push-to-open lid of the same footprint and a chrome button on top */
function BathroomBin({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const lidH = Math.min(0.03, h * 0.1);
  const bodyH = h - lidH;
  const body = stdMaterial(color, 0.32, 0.02);
  const chrome = brushedMetalMaterial('#d9dde0', 0.18, 0.9);
  // one corner radius for body and lid, so their outlines meet
  const rad = Math.min(w, d, lidH) * 0.49;
  const gap = 0.003;
  return (
    <group>
      <RoundedBox args={[w, bodyH - gap, d]} radius={rad} smoothness={4} position={[0, (bodyH - gap) / 2, 0]} castShadow receiveShadow material={body} />
      {/* the dark seam where the lid sits on the body */}
      <RoundedBox args={[w - 0.006, gap * 2, d - 0.006]} radius={Math.min(rad, gap * 0.99)} smoothness={2} position={[0, bodyH - gap, 0]} material={stdMaterial('#8d9094', 0.5)} />
      <RoundedBox args={[w, lidH, d]} radius={rad} smoothness={4} position={[0, bodyH + lidH / 2, 0]} castShadow material={body} />
      <mesh position={[0, h + 0.002, d * 0.2]} scale={[Math.min(w, d) * 0.14, 0.004, Math.min(w, d) * 0.14]} geometry={unitCylinder(24)} material={chrome} />
    </group>
  );
}

/** open wastepaper basket: tapered black wire mesh between two rims, with a crumpled paper ball inside */
function Wastebasket({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rTop = Math.min(w, d) / 2;
  const rBot = rTop * 0.78;
  const dimKey = `${qmm(rTop)}|${qmm(h)}`;
  const wire = stdMaterial(color, 0.45, 0.6, { side: THREE.DoubleSide });
  const n = 40;
  const tilt = Math.atan2(rTop - rBot, h);
  const len = Math.hypot(rTop - rBot, h);
  const rods: TransformedPart[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rm = (rTop + rBot) / 2;
    // each rod leans outwards along its own radius
    rods.push({ p: [Math.sin(a) * rm, h / 2, Math.cos(a) * rm], s: [0.0016, len, 0.0016], rot: [tilt * Math.cos(a), 0, -tilt * Math.sin(a)] });
  }
  // horizontal hoops: open bands, so the basket stays see-through
  const rings = [1, 2, 3, 4, 5, 6, 7].map((k) => k / 8);
  return (
    <group>
      <MergedCylinders cacheKey={`wbask-rods|${dimKey}`} parts={rods} segments={4} material={wire} castShadow />
      {rings.map((t) => (
        <mesh key={t} position={[0, h * t, 0]} rotation-x={Math.PI / 2} material={wire}>
          <torusGeometry args={[rBot + (rTop - rBot) * t, 0.0012, 4, 40]} />
        </mesh>
      ))}
      <mesh position={[0, 0.004, 0]} scale={[rBot, 0.008, rBot]} geometry={unitCylinder(36)} castShadow receiveShadow material={stdMaterial(color, 0.5, 0.5)} />
      <mesh position={[0, h, 0]} rotation-x={Math.PI / 2} castShadow material={stdMaterial(color, 0.4, 0.6)}>
        <torusGeometry args={[rTop, 0.005, 8, 48]} />
      </mesh>
      <mesh position={[0, 0.012, 0]} rotation-x={Math.PI / 2} material={stdMaterial(color, 0.4, 0.6)}>
        <torusGeometry args={[rBot, 0.005, 8, 40]} />
      </mesh>
      {/* crumpled paper balls */}
      <mesh position={[rBot * 0.25, 0.05, -rBot * 0.15]} rotation={[0.4, 0.8, 0.2]} castShadow material={stdMaterial('#f4f2ec', 0.95)}>
        <icosahedronGeometry args={[0.042, 1]} />
      </mesh>
      <mesh position={[-rBot * 0.3, 0.04, rBot * 0.2]} rotation={[1.1, 0.3, 0.6]} castShadow material={stdMaterial('#eae6da', 0.95)}>
        <icosahedronGeometry args={[0.034, 1]} />
      </mesh>
    </group>
  );
}

/** points of a five-pointed star, `inner` the ratio of the inner radius */
function starPath(path: THREE.Path, r: number, inner: number) {
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * inner : r;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  path.closePath();
}

/**
 * A decorated artificial Christmas tree: tiers of needle tufts, red and white
 * tinsel spiralling round it, red, gold and silver baubles, warm fairy lights,
 * a red outline star on top and a knitted tree skirt. `color` is the needles.
 */
function ChristmasTree({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rMax = (Math.min(w, d) / 2) * 0.96;
  const skirtR = rMax * 0.42;
  const skirtH = Math.min(0.42, h * 0.17);
  const starR = Math.min(rMax * 0.3, h * 0.075);
  const y0 = skirtH + 0.12;
  const yTop = h - starR * 1.75;
  const span = yTop - y0;
  /** the tree's outline: its radius at height y */
  const R = (y: number) => rMax * Math.pow(Math.max(0, (yTop - y) / span), 0.95);
  const dimKey = `${qmm(rMax)}|${qmm(h)}`;

  const built = useMemo(() => {
    const rnd = seeded(20261224);
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    /** a part whose +y axis points along `dir` */
    const along = (p: [number, number, number], s: [number, number, number], dir: THREE.Vector3): TransformedPart => {
      q.setFromUnitVectors(up, dir.clone().normalize());
      e.setFromQuaternion(q);
      return { p, s, rot: [e.x, e.y, e.z] };
    };
    // stacked cones give the tiered silhouette
    const tiers: TransformedPart[] = [];
    const n = 7;
    for (let k = 0; k < n; k++) {
      const yb = y0 + span * (k / n) * 0.9;
      const th = k === n - 1 ? yTop - yb : span * (1.85 / n);
      tiers.push({ p: [0, yb + th / 2, 0], s: [R(yb), th, R(yb)], rot: [0, rnd() * Math.PI, 0] });
    }
    // needle tufts poking out and down all over the outline, in two greens
    const dark: TransformedPart[] = [];
    const light: TransformedPart[] = [];
    for (let i = 0; i < 620; i++) {
      const y = yTop - span * Math.sqrt(rnd()) * 0.98;
      const a = rnd() * Math.PI * 2;
      const scale = THREE.MathUtils.clamp(R(y) / rMax, 0.3, 1);
      const len = (0.16 + rnd() * 0.12) * scale * (rMax / 0.6);
      const dir = new THREE.Vector3(Math.cos(a), -0.15 - rnd() * 0.35, Math.sin(a));
      const r = R(y) * (0.86 + rnd() * 0.16);
      const base = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r).addScaledVector(dir.clone().normalize(), -len * 0.25);
      const part = along([base.x, base.y + len * 0.1, base.z], [len * 0.22, len, len * 0.22], dir);
      (rnd() < 0.55 ? dark : light).push(part);
    }
    // baubles sit in the outline, lights a little further out
    const red: TransformedPart[] = [];
    const gold: TransformedPart[] = [];
    const silver: TransformedPart[] = [];
    for (let i = 0; i < 52; i++) {
      const y = yTop - span * Math.sqrt(0.02 + rnd() * 0.98) * 0.97;
      const a = rnd() * Math.PI * 2;
      const br = (0.028 + rnd() * 0.02) * (rMax / 0.6);
      const r = R(y) * 0.93 + br * 0.4;
      const part: TransformedPart = { p: [Math.cos(a) * r, y, Math.sin(a) * r], s: [br, br, br] };
      const c = rnd();
      (c < 0.48 ? red : c < 0.85 ? gold : silver).push(part);
    }
    const bulbs: TransformedPart[] = [];
    for (let i = 0; i < 190; i++) {
      const y = yTop - span * Math.sqrt(rnd()) * 0.99;
      const a = rnd() * Math.PI * 2;
      const r = R(y) * (0.97 + rnd() * 0.08);
      bulbs.push({ p: [Math.cos(a) * r, y, Math.sin(a) * r], s: [0.009, 0.009, 0.009] });
    }
    /** a tinsel spiral from height fraction f0 to f1 */
    const spiral = (f0: number, f1: number, turns: number, phase: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 160; i++) {
        const u = i / 160;
        const y = y0 + span * (f0 + (f1 - f0) * u);
        const a = phase + turns * Math.PI * 2 * u;
        const r = R(y) * 0.98 + 0.015;
        // garlands droop a little between the branches
        pts.push(new THREE.Vector3(Math.cos(a) * r, y - Math.abs(Math.sin(a * 2.5)) * 0.025, Math.sin(a) * r));
      }
      return new THREE.CatmullRomCurve3(pts);
    };
    /** fluffy tinsel: short strands pointing every way along a spiral */
    const tinsel = (curve: THREE.CatmullRomCurve3, count: number, fluff: number) => {
      const out: TransformedPart[] = [];
      for (let i = 0; i < count; i++) {
        const pt = curve.getPoint(rnd());
        const dir = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
        out.push(along([pt.x, pt.y, pt.z], [0.004, fluff * (0.7 + rnd() * 0.6), 0.004], dir.lengthSq() > 1e-6 ? dir : new THREE.Vector3(0, 1, 0)));
      }
      return out;
    };
    const k = rMax / 0.6;
    const redStrands = [...tinsel(spiral(0.03, 0.95, 3.3, 0), 2600, 0.06 * k), ...tinsel(spiral(0.0, 0.4, 1.4, Math.PI * 0.8), 1100, 0.065 * k)];
    const whiteStrands = tinsel(spiral(0.14, 0.62, 1.8, Math.PI * 1.6), 1500, 0.07 * k);
    return { tiers, dark, light, red, gold, silver, bulbs, redStrands, whiteStrands };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimKey]);

  /** merged copies of a template made for the purpose, which is then freed */
  const copies = (template: THREE.BufferGeometry, parts: readonly TransformedPart[]) => {
    const g = mergeTemplateParts(template, parts);
    template.dispose();
    return g;
  };
  const cone = () => new THREE.ConeGeometry(1, 1, 11, 1);
  const tuft = () => new THREE.ConeGeometry(1, 1, 5, 1);
  const ball = () => new THREE.SphereGeometry(1, 14, 10);
  const tierGeo = useCachedGeometry(`xtree-tiers|${dimKey}`, () => copies(cone(), built.tiers));
  const darkGeo = useCachedGeometry(`xtree-dark|${dimKey}`, () => copies(tuft(), built.dark));
  const lightGeo = useCachedGeometry(`xtree-light|${dimKey}`, () => copies(tuft(), built.light));
  const redGeo = useCachedGeometry(`xtree-red|${dimKey}`, () => copies(ball(), built.red));
  const goldGeo = useCachedGeometry(`xtree-gold|${dimKey}`, () => copies(ball(), built.gold));
  const silverGeo = useCachedGeometry(`xtree-silver|${dimKey}`, () => copies(ball(), built.silver));
  const bulbGeo = useCachedGeometry(`xtree-bulbs|${dimKey}`, () => copies(new THREE.SphereGeometry(1, 6, 4), built.bulbs));
  // Ribbon tinsel has two visible sides. Keep every strand and its position.
  const strand = () => new THREE.PlaneGeometry(1.25, 1);
  const redTinsel = useCachedGeometry(`xtree-tinsel-red|${dimKey}`, () => copies(strand(), built.redStrands));
  const whiteTinsel = useCachedGeometry(`xtree-tinsel-white|${dimKey}`, () => copies(strand(), built.whiteStrands));
  const starGeo = useCachedGeometry(`xtree-star|${qmm(starR)}`, () => {
    const shape = new THREE.Shape();
    starPath(shape, starR, 0.42);
    const hole = new THREE.Path();
    starPath(hole, starR * 0.66, 0.42);
    shape.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1 });
    g.translate(0, 0, -0.007);
    return g;
  });

  const needles = stdMaterial(color, 0.85);
  const needlesLight = stdMaterial('#3d7a3a', 0.85);
  const skirt = stdMaterial('#d9a7a2', 0.98);
  return (
    <group>
      {/* knitted tree skirt */}
      <mesh position={[0, skirtH / 2, 0]} scale={[skirtR, skirtH, skirtR]} geometry={unitCylinder(40)} castShadow receiveShadow material={skirt} />
      {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((t) => (
        <mesh key={t} position={[0, skirtH * t, 0]} rotation-x={Math.PI / 2} material={stdMaterial('#c98f8b', 1)}>
          <torusGeometry args={[skirtR, 0.006, 4, 48]} />
        </mesh>
      ))}
      <mesh position={[0, skirtH + 0.08, 0]} scale={[0.04, 0.18, 0.04]} geometry={unitCylinder(10)} material={stdMaterial('#4a3424', 0.9)} />
      {tierGeo && <mesh geometry={tierGeo} castShadow receiveShadow material={needles} />}
      {darkGeo && <mesh geometry={darkGeo} castShadow material={needles} />}
      {lightGeo && <mesh geometry={lightGeo} castShadow material={needlesLight} />}
      {redTinsel && <mesh geometry={redTinsel} material={stdMaterial('#c4161c', 0.35, 0.55, { side: THREE.DoubleSide })} />}
      {whiteTinsel && <mesh geometry={whiteTinsel} material={stdMaterial('#f6f6f4', 0.6, 0, { side: THREE.DoubleSide })} />}
      {redGeo && <mesh geometry={redGeo} castShadow material={stdMaterial('#c8102e', 0.22, 0.35)} />}
      {goldGeo && <mesh geometry={goldGeo} castShadow material={stdMaterial('#d6b25a', 0.28, 0.85)} />}
      {silverGeo && <mesh geometry={silverGeo} castShadow material={stdMaterial('#dcdcdc', 0.2, 0.85)} />}
      {bulbGeo && <mesh geometry={bulbGeo} material={stdMaterial('#fff1c4', 0.4, 0, { emissive: '#ffcf6a', emissiveIntensity: 2.2 })} />}
      {/* red outline star on a short stem */}
      <mesh position={[0, yTop + starR * 0.35, 0]} scale={[0.012, starR * 0.7, 0.012]} geometry={unitCylinder(8)} material={stdMaterial('#c4161c', 0.4)} />
      {starGeo && <mesh geometry={starGeo} position={[0, yTop + starR * 0.95, 0]} castShadow material={stdMaterial('#d01822', 0.35, 0.1, { emissive: '#7a0a0e', emissiveIntensity: 0.35 })} />}
    </group>
  );
}

/**
 * A capsule coffee machine: a silver body with a black front, a big round
 * silver head on top with three cup buttons, a black lever across it, a
 * fold-down chrome cup grid and a black drip tray with a chrome grate.
 */
function CapsuleCoffeeMachine({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const silver = brushedMetalMaterial(color, 0.32, 0.8);
  const black = stdMaterial('#141516', 0.35, 0.1);
  const chrome = stdMaterial('#e4e6e8', 0.12, 1);
  const bodyH = h * 0.74;
  const bodyD = d * 0.72;
  const bodyZ = -d / 2 + bodyD / 2;
  const front = bodyZ + bodyD / 2;
  const headR = Math.min(w * 0.4, h * 0.26);
  const headY = h - headR;
  const headZ = front - 0.02;
  const trayD = d - bodyD + 0.03;
  const grate = (y: number, z: number, r: number) =>
    [1, 0.72, 0.46, 0.22].map((k) => (
      <mesh key={k} position={[0, y, z]} rotation-x={Math.PI / 2} material={chrome}>
        <torusGeometry args={[r * k, 0.0025, 6, 32]} />
      </mesh>
    ));
  return (
    <group>
      {/* body: silver shell, black front */}
      <RoundedBox args={[w, bodyH, bodyD]} radius={Math.min(0.03, w * 0.14)} smoothness={4} position={[0, bodyH / 2, bodyZ]} castShadow receiveShadow material={silver} />
      <mesh position={[0, bodyH * 0.56, front + 0.002]} scale={[w * 0.74, bodyH * 0.72, 1]} geometry={unitPlane()} material={black} />
      {/* round head with its buttons and lever */}
      <mesh position={[0, headY, headZ]} rotation-x={Math.PI / 2} scale={[headR, 0.07, headR]} geometry={unitCylinder(48)} castShadow material={silver} />
      {[-1, 0, 1].map((k) => (
        <mesh key={k} position={[k * headR * 0.38, headY + headR * 0.62 - Math.abs(k) * headR * 0.08, headZ + 0.036]} rotation-x={Math.PI / 2} scale={[headR * 0.13, 0.006, headR * 0.13]} geometry={unitCylinder(20)} material={black} />
      ))}
      <mesh position={[0, headY - headR * 0.62, headZ + 0.036]} rotation-x={Math.PI / 2} scale={[headR * 0.13, 0.006, headR * 0.13]} geometry={unitCylinder(20)} material={black} />
      <mesh position={[0, headY + headR * 0.2, headZ + 0.05]} rotation-z={Math.PI / 2} scale={[0.014, w * 0.95, 0.014]} geometry={unitCylinder(16)} castShadow material={black} />
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * w * 0.5, headY + headR * 0.2, headZ + 0.05]} rotation-z={Math.PI / 2} scale={[0.017, 0.03, 0.017]} geometry={unitCylinder(16)} material={chrome} />
      ))}
      {/* spout */}
      <mesh position={[0, headY - headR - 0.012, headZ]} scale={[0.008, 0.02, 0.008]} geometry={unitCylinder(12)} material={stdMaterial('#b89a5a', 0.3, 0.9)} />
      {/* fold-down cup grid */}
      <mesh position={[0, h * 0.33, front + 0.055]} rotation-x={Math.PI / 2} material={chrome}>
        <torusGeometry args={[0.066, 0.006, 8, 40]} />
      </mesh>
      {grate(h * 0.334, front + 0.055, 0.06)}
      {[0, 1].map((k) => (
        <mesh key={k} position={[0, h * 0.334, front + 0.055]} rotation-y={k * Math.PI / 2} scale={[0.13, 0.004, 0.004]} geometry={unitBox()} material={chrome} />
      ))}
      {/* drip tray with grate */}
      <RoundedBox args={[w * 0.8, h * 0.13, trayD]} radius={0.012} smoothness={3} position={[0, h * 0.065, front + trayD / 2 - 0.03]} castShadow receiveShadow material={black} />
      {grate(h * 0.132, front + trayD / 2 - 0.03, Math.min(w * 0.36, trayD * 0.45))}
      {[0, 1].map((k) => (
        <mesh key={k} position={[0, h * 0.132, front + trayD / 2 - 0.03]} rotation-y={k * Math.PI / 2} scale={[Math.min(w * 0.72, trayD * 0.9), 0.004, 0.004]} geometry={unitBox()} material={chrome} />
      ))}
    </group>
  );
}

const wickerMats = new Map<string, THREE.MeshStandardMaterial>();
/** black (or any colour of) plastic wicker; repeats so strands stay about 1 cm wide */
function wickerMaterial(color: string, repeatX: number, repeatY: number) {
  const key = `${color}|${repeatX.toFixed(2)}|${repeatY.toFixed(2)}`;
  let m = wickerMats.get(key);
  if (!m) {
    const map = wickerTexture().clone();
    map.needsUpdate = true;
    map.repeat.set(repeatX, repeatY);
    m = new THREE.MeshStandardMaterial({ map, color, roughness: 0.38, metalness: 0.05 });
    wickerMats.set(key, m);
  }
  return m;
}

/**
 * A small tower of three wicker basket drawers in a thin black wire frame,
 * each drawer with a cut-out handle, under a woven top.
 */
function WickerDrawers({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rod = stdMaterial('#1b1b1c', 0.45, 0.6);
  const r = 0.0035;
  const n = 3;
  const topT = 0.02;
  const gap = 0.012;
  const dh = (h - topT - gap * (n + 1)) / n;
  const bw = w - 0.03;
  const weaveFront = wickerMaterial(color, bw / 0.16, dh / 0.11);
  const weaveTop = wickerMaterial(color, bw / 0.16, d / 0.16);
  const dark = stdMaterial('#050505', 0.9);
  const posts: TransformedPart[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push({ p: [sx * (w / 2 - r), h / 2, sz * (d / 2 - r)], s: [r, h, r] });
  const rails: BoxPart[] = [];
  for (let k = 0; k <= n; k++) {
    const y = k * (dh + gap) + gap / 2;
    for (const sz of [-1, 1]) rails.push({ s: [w, r * 2, r * 2], p: [0, y, sz * (d / 2 - r)] });
    for (const sx of [-1, 1]) rails.push({ s: [r * 2, r * 2, d], p: [sx * (w / 2 - r), y, 0] });
  }
  const key = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  return (
    <group>
      <MergedCylinders cacheKey={`wdraw-posts|${key}`} parts={posts} segments={6} material={rod} castShadow />
      <MergedBoxes cacheKey={`wdraw-rails|${key}`} parts={rails} material={rod} />
      {/* woven top */}
      <Shell p={[0, h - topT / 2, 0]} s={[w, topT, d]} material={weaveTop} />
      {Array.from({ length: n }, (_, k) => {
        const y = gap + k * (dh + gap) + dh / 2;
        const hw = bw * 0.3;
        const hh = dh * 0.32;
        return (
          <group key={k} position={[0, y, 0.004]}>
            <mesh scale={[bw, dh, d - 0.012]} geometry={unitBox()} castShadow receiveShadow material={weaveFront} />
            {/* cut-out handle: a dark opening with a wrapped rim */}
            <mesh position={[0, dh * 0.22, (d - 0.012) / 2 + 0.001]} scale={[hw, hh, 1]} geometry={unitPlane()} material={dark} />
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * hw / 2, dh * 0.22, (d - 0.012) / 2 + 0.003]} scale={[0.006, hh + 0.008, 0.006]} geometry={unitBox()} material={rod} />
            ))}
            {[-1, 1].map((s) => (
              <mesh key={s} position={[0, dh * 0.22 + s * hh / 2, (d - 0.012) / 2 + 0.003]} scale={[hw + 0.008, 0.006, 0.006]} geometry={unitBox()} material={rod} />
            ))}
          </group>
        );
      })}
    </group>
  );
}
