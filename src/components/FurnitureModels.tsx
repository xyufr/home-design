import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { unitPlane } from '../lib/sharedGeometries';
import { geometryCache, qmm } from '../lib/resourceCache';
import { NO_EXPORT } from '../lib/exportGlb';
import {
  contactShadowMaterial,
  onFurnitureTexturesLoaded,
  sofaAccentMaterial,
  sofaFabricMaterial,
  sofaOakMaterial,
  sofaPipingMaterial,
  sofaPlinthMaterial,
} from '../lib/furnitureMaterials';
import {
  buildArmchairBundle,
  buildCornerSofaBundle,
  buildSofaBundle,
  fabricPresetForSofa,
  type ContactShadowRect,
  type SofaMeshBundle,
} from '../lib/sofaGeometry';
import {
  buildFurnitureBundle,
  resolveFurnitureMaterial,
  type FurnitureMeshBundle,
  type MaterialRole,
  type NonSofaFurnitureKind,
} from '../lib/furnitureGeometry';
import type { FurnitureKind } from '../lib/appliances';
import type { Dimensions } from '../types/scene';

/**
 * The house furniture range: sculpted PBR procedural models built from shared,
 * ref-counted BufferGeometries & PBR Materials (wood, fabric, matte lacquer,
 * brushed/powder metal, ceramic, mirror) with soft contact shadows.
 *
 * Local frame for every piece: origin at the bottom centre of the footprint,
 * width along x, front facing +z.
 */

const noRaycast = () => null;
const SHADOW_USER_DATA = { ...NO_EXPORT, perfKind: 'helpers' };

/* ────────────────────── cached sofa renderer ────────────────────── */

interface CachedSofaParts {
  fabric: THREE.BufferGeometry;
  piping: THREE.BufferGeometry;
  accent: THREE.BufferGeometry | null;
  base: THREE.BufferGeometry;
  baseKind: 'oak' | 'plinth';
  shadows: ContactShadowRect[];
  keys: string[];
}

const sofaMetaCache = new Map<string, { baseKind: 'oak' | 'plinth'; shadows: ContactShadowRect[]; hasAccent: boolean }>();

function useCachedSofaBundle(cacheKey: string, build: () => SofaMeshBundle): CachedSofaParts {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => onFurnitureTexturesLoaded(invalidate), [invalidate]);

  const parts = useMemo<CachedSofaParts>(() => {
    const kFabric = `${cacheKey}|fabric`;
    const kPiping = `${cacheKey}|piping`;
    const kAccent = `${cacheKey}|accent`;
    const kBase = `${cacheKey}|base`;

    const existingFabric = geometryCache.get(kFabric);
    const existingMeta = sofaMetaCache.get(cacheKey);
    if (existingFabric && existingMeta) {
      const piping = geometryCache.get(kPiping);
      const base = geometryCache.get(kBase);
      const accent = existingMeta.hasAccent ? geometryCache.get(kAccent) ?? null : null;
      if (piping && base && (!existingMeta.hasAccent || accent)) {
        const keys = accent ? [kFabric, kPiping, kAccent, kBase] : [kFabric, kPiping, kBase];
        return {
          fabric: existingFabric,
          piping,
          accent,
          base,
          baseKind: existingMeta.baseKind,
          shadows: existingMeta.shadows,
          keys,
        };
      }
    }

    const built = build();
    sofaMetaCache.set(cacheKey, {
      baseKind: built.baseKind,
      shadows: built.shadows,
      hasAccent: built.accent !== null,
    });
    const fabric = geometryCache.peekOrCreate(kFabric, () => built.fabric);
    if (fabric !== built.fabric) built.fabric.dispose();
    const piping = geometryCache.peekOrCreate(kPiping, () => built.piping);
    if (piping !== built.piping) built.piping.dispose();
    const base = geometryCache.peekOrCreate(kBase, () => built.base);
    if (base !== built.base) built.base.dispose();
    let accent: THREE.BufferGeometry | null = null;
    if (built.accent) {
      const builtAccent = built.accent;
      accent = geometryCache.peekOrCreate(kAccent, () => builtAccent);
      if (accent !== builtAccent) builtAccent.dispose();
    }
    const keys = accent ? [kFabric, kPiping, kAccent, kBase] : [kFabric, kPiping, kBase];
    return { fabric, piping, accent, base, baseKind: built.baseKind, shadows: built.shadows, keys };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  useEffect(() => {
    for (const k of parts.keys) geometryCache.retain(k);
    return () => {
      for (const k of parts.keys) geometryCache.release(k);
    };
  }, [parts]);

  return parts;
}

function UpgradedSofaView({
  parts,
  color,
  preset,
}: {
  parts: CachedSofaParts;
  color: string;
  preset: ReturnType<typeof fabricPresetForSofa>;
}) {
  return (
    <group>
      <mesh geometry={parts.fabric} castShadow receiveShadow material={sofaFabricMaterial(color, preset)} />
      <mesh geometry={parts.piping} castShadow receiveShadow material={sofaPipingMaterial(color, preset)} />
      {parts.accent && <mesh geometry={parts.accent} castShadow receiveShadow material={sofaAccentMaterial(color, preset)} />}
      <mesh
        geometry={parts.base}
        castShadow
        receiveShadow
        material={parts.baseKind === 'oak' ? sofaOakMaterial() : sofaPlinthMaterial()}
      />
      {parts.shadows.map((s, idx) => (
        <mesh
          key={idx}
          position={[s.x, 0.004, s.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[s.w, s.d, 1]}
          geometry={unitPlane()}
          material={contactShadowMaterial(s.opacity)}
          raycast={noRaycast}
          userData={SHADOW_USER_DATA}
        />
      ))}
    </group>
  );
}

/* ────────────────────── cached generic PBR furniture renderer ────────────────────── */

interface CachedLayerMeta {
  slot: string;
  role: MaterialRole;
  castShadow: boolean;
  receiveShadow: boolean;
}

interface CachedFurnitureParts {
  layers: (CachedLayerMeta & { geometry: THREE.BufferGeometry })[];
  shadows: ContactShadowRect[];
  keys: string[];
}

const furnMetaCache = new Map<string, { layers: CachedLayerMeta[]; shadows: ContactShadowRect[] }>();

function finishBucket(color: string): string {
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  if (hsl.l > 0.84 && hsl.s < 0.16) return 'chalk';
  if (hsl.l < 0.42) return 'dark';
  if (hsl.l > 0.68) return 'light';
  return 'mid';
}

function useCachedFurnitureBundle(cacheKey: string, build: () => FurnitureMeshBundle): CachedFurnitureParts {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => onFurnitureTexturesLoaded(invalidate), [invalidate]);

  const parts = useMemo<CachedFurnitureParts>(() => {
    const meta = furnMetaCache.get(cacheKey);
    if (meta) {
      const resolved: (CachedLayerMeta & { geometry: THREE.BufferGeometry })[] = [];
      const keys: string[] = [];
      let allHit = true;
      for (const l of meta.layers) {
        const k = `${cacheKey}|${l.slot}`;
        const g = geometryCache.get(k);
        if (!g) {
          allHit = false;
          break;
        }
        resolved.push({ ...l, geometry: g });
        keys.push(k);
      }
      if (allHit) {
        return { layers: resolved, shadows: meta.shadows, keys };
      }
    }

    const built = build();
    const layersMeta: CachedLayerMeta[] = [];
    const resolved: (CachedLayerMeta & { geometry: THREE.BufferGeometry })[] = [];
    const keys: string[] = [];

    for (const l of built.layers) {
      const k = `${cacheKey}|${l.slot}`;
      const geo = geometryCache.peekOrCreate(k, () => l.geometry);
      if (geo !== l.geometry) l.geometry.dispose();
      const lm: CachedLayerMeta = {
        slot: l.slot,
        role: l.role,
        castShadow: l.castShadow ?? true,
        receiveShadow: l.receiveShadow ?? true,
      };
      layersMeta.push(lm);
      resolved.push({ ...lm, geometry: geo });
      keys.push(k);
    }

    furnMetaCache.set(cacheKey, { layers: layersMeta, shadows: built.shadows });
    return { layers: resolved, shadows: built.shadows, keys };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  useEffect(() => {
    for (const k of parts.keys) geometryCache.retain(k);
    return () => {
      for (const k of parts.keys) geometryCache.release(k);
    };
  }, [parts]);

  return parts;
}

function GenericPbrFurniture({
  kind,
  dims,
  color,
  doors,
  shelves,
}: {
  kind: NonSofaFurnitureKind;
  dims: Dimensions;
  color: string;
  doors: number;
  shelves: number;
}) {
  const { width: w, depth: d, height: h } = dims;
  const key = `furn-pbr|${kind}|${qmm(w)}|${qmm(d)}|${qmm(h)}|${doors}|${shelves}|${finishBucket(color)}`;
  const parts = useCachedFurnitureBundle(key, () => buildFurnitureBundle({ kind, dims, color, doors, shelves }));
  return (
    <group>
      {parts.layers.map((l) => (
        <mesh
          key={l.slot}
          geometry={l.geometry}
          castShadow={l.castShadow}
          receiveShadow={l.receiveShadow}
          material={resolveFurnitureMaterial(l.role, color)}
        />
      ))}
      {parts.shadows.map((s, idx) => (
        <mesh
          key={idx}
          position={[s.x, 0.004, s.z]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[s.w, s.d, 1]}
          geometry={unitPlane()}
          material={contactShadowMaterial(s.opacity)}
          raycast={noRaycast}
          userData={SHADOW_USER_DATA}
        />
      ))}
    </group>
  );
}

/* ────────────────────── exported entry point ────────────────────── */

function Sofa({ w, d, h, color, seats }: { w: number; d: number; h: number; color: string; seats: number }) {
  const key = `sofa-pbr|${seats}|${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const parts = useCachedSofaBundle(key, () => buildSofaBundle(w, d, h, seats));
  return <UpgradedSofaView parts={parts} color={color} preset={fabricPresetForSofa('sofa', seats)} />;
}

function CornerSofa({ w, d, h, color, chaise = 'right' }: { w: number; d: number; h: number; color: string; chaise?: 'left' | 'right' }) {
  const key = `corner-sofa-pbr|${chaise}|${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const parts = useCachedSofaBundle(key, () => buildCornerSofaBundle(w, d, h, chaise));
  return <UpgradedSofaView parts={parts} color={color} preset={fabricPresetForSofa('cornerSofa')} />;
}

function Armchair({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const key = `armchair-pbr|${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const parts = useCachedSofaBundle(key, () => buildArmchairBundle(w, d, h));
  return <UpgradedSofaView parts={parts} color={color} preset={fabricPresetForSofa('armchair')} />;
}

/** the model of one piece of the house furniture range */
export const FurnitureModel = memo(function FurnitureModel({
  kind,
  dims,
  color,
  doors,
  shelves,
  chaise = 'right',
}: {
  kind: FurnitureKind;
  dims: Dimensions;
  color: string;
  doors: number;
  shelves: number;
  chaise?: 'left' | 'right';
}) {
  const { width: w, depth: d, height: h } = dims;
  if (kind === 'sofa') {
    return <Sofa w={w} d={d} h={h} color={color} seats={w >= 1.9 ? 3 : w >= 1.2 ? 2 : 1} />;
  }
  if (kind === 'cornerSofa') {
    return <CornerSofa w={w} d={d} h={h} color={color} chaise={chaise} />;
  }
  if (kind === 'armchair') {
    return <Armchair w={w} d={d} h={h} color={color} />;
  }
  return <GenericPbrFurniture kind={kind} dims={dims} color={color} doors={doors} shelves={shelves} />;
});
