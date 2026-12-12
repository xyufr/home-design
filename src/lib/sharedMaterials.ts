import { finishGrain } from './finishGrain';
import * as THREE from 'three';
import { materialCache, textureCache } from './resourceCache';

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
      roughnessMap: finishGrain(metalness > 0.45),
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

/** Architectural window & glazed-door glass with physical fresnel specular reflection. */
export function glassMaterial(color: string, opacity: number): THREE.MeshPhysicalMaterial {
  const key = `glass|${color}|${opacity}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'glass',
        color,
        transparent: true,
        opacity: Math.min(opacity, 0.34),
        roughness: 0.04,
        metalness: 0.04,
        ior: 1.5,
        reflectivity: 0.95,
        clearcoat: 0.9,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.5,
        depthWrite: false,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Frosted architectural glass (e.g. kitchen wall cabinet doors) with soft diffuse specular highlight. */
export function frostedGlassMaterial(color = '#e6ecef', opacity = 0.68): THREE.MeshPhysicalMaterial {
  const key = `frosted-glass|${color}|${opacity}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'frosted_glass',
        color,
        transparent: true,
        opacity,
        roughness: 0.34,
        metalness: 0.02,
        ior: 1.52,
        reflectivity: 0.78,
        clearcoat: 0.35,
        clearcoatRoughness: 0.22,
        envMapIntensity: 1.1,
        depthWrite: false,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Deep obsidian OLED / anti-reflective television & monitor glass catching soft room reflections. */
export function tvGlassMaterial(baseColor = '#0a0d12'): THREE.MeshPhysicalMaterial {
  const key = `tv-glass|${baseColor}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'tv_glass',
        roughnessMap: finishGrain(false),
        color: baseColor,
        roughness: 0.05,
        metalness: 0.12,
        ior: 1.52,
        reflectivity: 1.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.85,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Architectural satin-lacquered timber / enamel finish for interior doors, casings and window sashes. */
export function doorSatinMaterial(color: string, roughness = 0.38): THREE.MeshPhysicalMaterial {
  const r = Math.round(roughness * 100);
  const key = `door-satin|${color.toLowerCase()}|${r}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'door_satin',
        color,
        roughness,
        roughnessMap: finishGrain(false),
        metalness: 0.02,
        clearcoat: 0.22,
        clearcoatRoughness: 0.32,
        envMapIntensity: 0.9,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

/** Brushed satin stainless steel / hardware finish for handles, sinks, faucets and hoods. */
export function brushedMetalMaterial(color = '#cfd4d8', roughness = 0.24, metalness = 0.88): THREE.MeshPhysicalMaterial {
  const key = `brushed-metal|${color.toLowerCase()}|${Math.round(roughness * 100)}|${Math.round(metalness * 100)}`;
  return materialCache.peekOrCreate(
    key,
    () =>
      new THREE.MeshPhysicalMaterial({
        name: 'brushed_metal',
        color,
        roughness,
        metalness,
        roughnessMap: finishGrain(metalness > 0.45),
        metalnessMap: finishGrain(true),
        clearcoat: 0.12,
        clearcoatRoughness: 0.24,
        envMapIntensity: 1.35,
      }),
  ) as THREE.MeshPhysicalMaterial;
}

let wallAoTex: THREE.CanvasTexture | null = null;

function getWallFloorAoTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (wallAoTex) return wallAoTex;
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  // v=0 (bottom of canvas, near wall) = darkest contact crease; v=1 (top, into room) = fully transparent
  const grad = ctx.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, 'rgba(18, 14, 10, 0)');
  grad.addColorStop(0.55, 'rgba(18, 14, 10, 0.08)');
  grad.addColorStop(0.84, 'rgba(18, 14, 10, 0.22)');
  grad.addColorStop(1, 'rgba(18, 14, 10, 0.42)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);
  wallAoTex = new THREE.CanvasTexture(c);
  wallAoTex.colorSpace = THREE.SRGBColorSpace;
  wallAoTex.wrapS = THREE.ClampToEdgeWrapping;
  wallAoTex.wrapT = THREE.ClampToEdgeWrapping;
  wallAoTex.needsUpdate = true;
  textureCache.acquire('arch-tex|wall-floor-ao', () => wallAoTex!);
  return wallAoTex;
}

/** Lightweight baked architectural ambient occlusion gradient strip for wall-floor & wall-ceiling junctions. */
export function wallCreaseAoMaterial(opacity = 0.72): THREE.MeshBasicMaterial {
  const key = `wall-crease-ao|${Math.round(opacity * 100)}`;
  return materialCache.peekOrCreate(key, () => {
    const map = getWallFloorAoTexture();
    return new THREE.MeshBasicMaterial({
      name: 'wall_crease_ao',
      ...(map ? { map } : {}),
      color: '#ffffff',
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }) as THREE.MeshBasicMaterial;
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
