import * as THREE from 'three';

/**
 * Shared immutable Three.js materials for procedural 3D meshes (openings,
 * appliances, mattresses, placeholders). Sharing identical materials reduces
 * WebGL material allocations, shader state switches, and duplicate slots in
 * Render Studio's MaterialEnhancer.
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

const stdCache = new Map<string, THREE.MeshStandardMaterial>();
const glassCache = new Map<string, THREE.MeshPhysicalMaterial>();
const basicCache = new Map<string, THREE.MeshBasicMaterial>();

export function stdMaterial(color: string, roughness = 0.5, metalness = 0, opts?: StdMaterialOptions): THREE.MeshStandardMaterial {
  const side = opts?.side ?? THREE.FrontSide;
  const transparent = opts?.transparent ?? false;
  const opacity = opts?.opacity ?? 1;
  const depthWrite = opts?.depthWrite ?? true;
  const emissive = opts?.emissive ?? '';
  const emissiveIntensity = opts?.emissiveIntensity ?? 1;
  const name = opts?.name ?? '';
  const key = `${color}|${roughness}|${metalness}|${side}|${transparent ? 1 : 0}|${opacity}|${depthWrite ? 1 : 0}|${emissive}|${emissiveIntensity}|${name}`;
  let mat = stdCache.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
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
    stdCache.set(key, mat);
  }
  return mat;
}

export function glassMaterial(color: string, opacity: number): THREE.MeshPhysicalMaterial {
  const key = `${color}|${opacity}`;
  let mat = glassCache.get(key);
  if (!mat) {
    mat = new THREE.MeshPhysicalMaterial({
      name: 'glass',
      color,
      transparent: true,
      opacity,
      roughness: 0.05,
      metalness: 0.1,
    });
    glassCache.set(key, mat);
  }
  return mat;
}

export function basicMaterial(color: string, opts?: { transparent?: boolean; opacity?: number; depthWrite?: boolean; depthTest?: boolean; side?: THREE.Side }): THREE.MeshBasicMaterial {
  const transparent = opts?.transparent ?? false;
  const opacity = opts?.opacity ?? 1;
  const depthWrite = opts?.depthWrite ?? true;
  const depthTest = opts?.depthTest ?? true;
  const side = opts?.side ?? THREE.FrontSide;
  const key = `${color}|${transparent ? 1 : 0}|${opacity}|${depthWrite ? 1 : 0}|${depthTest ? 1 : 0}|${side}`;
  let mat = basicCache.get(key);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color, transparent, opacity, depthWrite, depthTest, side });
    basicCache.set(key, mat);
  }
  return mat;
}
