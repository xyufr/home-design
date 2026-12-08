import * as THREE from 'three';
import { materialCache } from './resourceCache';

/**
 * Shared immutable Three.js materials for procedural 3D meshes (openings,
 * appliances, mattresses, placeholders). Backed by the shared ref-counted
 * `materialCache` to reduce WebGL/WebGPU material allocations, shader state
 * switches, and duplicate slots in Render Studio's MaterialEnhancer.
 *
 * Callers must never mutate returned materials in place.
 */

export interface StdMaterialOptions {
  side?: THREE.Side;
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
  emissive?: string;
  emissiveIntensity?: number;
  name?: string;
}

export function stdMaterial(color: string, roughness = 0.5, metalness = 0, opts?: StdMaterialOptions): THREE.MeshStandardMaterial {
  const side = opts?.side ?? THREE.FrontSide;
  const transparent = opts?.transparent ?? false;
  const opacity = opts?.opacity ?? 1;
  const depthWrite = opts?.depthWrite ?? true;
  const emissive = opts?.emissive ?? '';
  const emissiveIntensity = opts?.emissiveIntensity ?? 1;
  const name = opts?.name ?? '';
  const key = `std|${color}|${roughness}|${metalness}|${side}|${transparent ? 1 : 0}|${opacity}|${depthWrite ? 1 : 0}|${emissive}|${emissiveIntensity}|${name}`;
  return materialCache.peekOrCreate(key, () => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      side,
      transparent,
      opacity,
      depthWrite,
      ...(emissive ? { emissive, emissiveIntensity } : {}),
    });
    if (name) mat.name = name;
    return mat;
  }) as THREE.MeshStandardMaterial;
}

export function glassMaterial(color: string, opacity: number): THREE.MeshPhysicalMaterial {
  const key = `glass|${color}|${opacity}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'glass',
        color,
        transparent: true,
        opacity,
        roughness: 0.05,
        metalness: 0.1,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

export function basicMaterial(color: string, opts?: { transparent?: boolean; opacity?: number; depthWrite?: boolean; depthTest?: boolean; side?: THREE.Side }): THREE.MeshBasicMaterial {
  const transparent = opts?.transparent ?? false;
  const opacity = opts?.opacity ?? 1;
  const depthWrite = opts?.depthWrite ?? true;
  const depthTest = opts?.depthTest ?? true;
  const side = opts?.side ?? THREE.FrontSide;
  const key = `basic|${color}|${transparent ? 1 : 0}|${opacity}|${depthWrite ? 1 : 0}|${depthTest ? 1 : 0}|${side}`;
  return materialCache.peekOrCreate(
    key,
    () => new THREE.MeshBasicMaterial({ color, transparent, opacity, depthWrite, depthTest, side }),
  ) as THREE.MeshBasicMaterial;
}
