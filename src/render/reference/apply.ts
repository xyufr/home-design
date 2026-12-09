import * as THREE from 'three';
import type { Binding, ReferenceChannels, ReferenceLook, ReferenceState, ResolvedBinding, ResolvedReference } from './types';

/**
 * The reference layer: a copy of a material with the photo's look blended in.
 * Colour is moved by a per-channel factor on the material colour, so the
 * texture's own pattern (seams, prints, wood figure: the product's details)
 * stays as it was; only its average moves towards the photo. Roughness and
 * metalness scale their factors the same way; sheen and clearcoat are set;
 * the normal map is scaled. Geometry, UVs and textures are shared, never changed.
 */

/** mean linear colour of an image source (48 × 48 sample), cached per image */
const meanCache = new WeakMap<object, [number, number, number, number]>();
export function textureMean(t: THREE.Texture | null | undefined): [number, number, number, number] | null {
  const img = t?.image as CanvasImageSource | undefined;
  if (!img) return null;
  const hit = meanCache.get(img as object);
  if (hit) return hit;
  const N = 48;
  try {
    const c = new OffscreenCanvas(N, N);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, N, N);
    const px = ctx.getImageData(0, 0, N, N).data;
    const lin = (v: number) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    let r = 0, g = 0, b = 0, gr = 0;
    for (let i = 0; i < N * N; i++) {
      r += lin(px[4 * i]);
      g += lin(px[4 * i + 1]);
      b += lin(px[4 * i + 2]);
      gr += px[4 * i + 1] / 255;
    }
    const n = N * N;
    const out: [number, number, number, number] = [r / n, g / n, b / n, gr / n];
    meanCache.set(img as object, out);
    return out;
  } catch {
    return null;
  }
}

/** effective mean colour of a material: colour factor × colour map */
export function meanColor(m: THREE.MeshStandardMaterial): [number, number, number] {
  const t = textureMean(m.map);
  const c = m.color;
  return t ? [c.r * t[0], c.g * t[1], c.b * t[2]] : [c.r, c.g, c.b];
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/**
 * A MeshPhysicalMaterial copy of `base` with `look` blended in by `k` (0–1).
 * Returns null when nothing would change.
 */
export function applyLook(base: THREE.Material, look: ReferenceLook, k: number, ch: ReferenceChannels): THREE.MeshPhysicalMaterial | null {
  const std = base as THREE.MeshStandardMaterial;
  if (!std.isMeshStandardMaterial || k <= 0) return null;
  const out = (base as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial ? (base.clone() as THREE.MeshPhysicalMaterial) : toPhysical(std);
  out.name = `${base.name || 'material'} · reference`;
  out.userData = { ...base.userData, reference: true };
  if (ch.color && look.color) {
    const mean = meanColor(std);
    for (let i = 0; i < 3; i++) {
      const target = mean[i] + (look.color[i] - mean[i]) * k;
      const f = clamp(target / Math.max(1e-3, mean[i]), 0.05, 12);
      const key = (['r', 'g', 'b'] as const)[i];
      out.color[key] = std.color[key] * f;
    }
  }
  if (ch.roughness && look.roughness !== undefined) {
    const mapMean = std.roughnessMap ? textureMean(std.roughnessMap)?.[3] ?? 1 : 1;
    const eff = std.roughness * mapMean;
    const target = eff + (look.roughness - eff) * k;
    out.roughness = clamp(std.roughness * (target / Math.max(0.02, eff)), 0.02, std.roughnessMap ? 4 : 1);
  }
  // a metalness map marks metal parts (legs, handles): never pull them down
  if (ch.metalness && look.metalness !== undefined && !(std.metalnessMap && look.metalness < std.metalness)) {
    // with a metalness map the factor scales it: metal texels stay metal, the rest follows the photo
    out.metalness = clamp(std.metalness + (look.metalness - std.metalness) * k, 0, 1);
  }
  if (ch.sheen && look.sheen !== undefined) {
    out.sheen = clamp(out.sheen + (look.sheen - out.sheen) * k, 0, 1);
    const sc = look.color ?? meanColor(std);
    // grazing micro-fiber highlight: lighter and gently desaturated toward warm white
    out.sheenColor.setRGB(
      sc[0] + (0.95 - sc[0]) * 0.45,
      sc[1] + (0.94 - sc[1]) * 0.45,
      sc[2] + (0.92 - sc[2]) * 0.45,
    );
    out.sheenRoughness = out.sheenRoughness || 0.52;
  }
  if (ch.clearcoat && look.clearcoat !== undefined) {
    out.clearcoat = clamp(out.clearcoat + (look.clearcoat - out.clearcoat) * k, 0, 1);
    out.clearcoatRoughness = 0.08;
  }
  if (ch.normal && look.normalBoost !== undefined && out.normalMap) {
    const f = 1 + (look.normalBoost - 1) * k;
    out.normalScale.multiplyScalar(clamp(f, 0.2, 3));
  }
  out.needsUpdate = true;
  return out;
}

function toPhysical(m: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const out = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(out, m);
  return out;
}

/**
 * The look a binding asks for, from what the photo showed and the library
 * material it matched. Sheen for fabric, clearcoat for lacquer / glazed /
 * polished stone, metalness for metal; normals follow the photo's texture.
 */
export function lookOf(b: Binding, libraryParams?: { sheen?: number; clearcoat?: number; metalness?: number; normalScale?: number; class?: string }): ReferenceLook {
  const f = b.features;
  const cls = libraryParams?.class ?? b.guess.cls;
  const look: ReferenceLook = { roughness: f.roughness };
  if (b.transferColor) look.color = f.albedo;
  if (cls === 'fabric') look.sheen = clamp(Math.max(0.35, libraryParams?.sheen ?? 0.75) * 0.75, 0.25, 0.85);
  if (cls === 'painted' || cls === 'ceramic' || cls === 'stone' || cls === 'veneer') {
    const gloss = Math.min(1, f.highlights * 14);
    if (gloss > 0.2) look.clearcoat = Math.min(1, 0.3 + gloss * 0.7);
  }
  if (cls === 'metal' || cls === 'steel') look.metalness = Math.max(0.7, f.metalness);
  else look.metalness = 0;
  // the photo's texture against a mid value: more relief for coarse, visible weaves and grain
  look.normalBoost = clamp(0.6 + f.fineContrast * 6 + f.directionality * 0.5, 0.5, 2.2);
  return look;
}

/** the state as the engine needs it: enabled bindings only, by target */
export function resolveReference(s: ReferenceState, library: Map<string, { sheen?: number; clearcoat?: number; metalness?: number; normalScale?: number; class?: string }>): ResolvedReference | null {
  if (!s.enabled) return null;
  const out: ResolvedReference = { furniture: new Map(), floor: null, walls: null, channels: s.channels };
  for (const b of s.bindings) {
    if (!b.enabled) continue;
    const lib = library.get(b.materialId);
    const look = lookOf(b, lib);
    // AI Enhance has no strength slider: its materials are the photo's, in full (0 still turns them off)
    const k = b.aiObjectId ? (s.strength > 0 ? 1 : 0) : s.strength;
    const entry = { slots: b.target.kind === 'furniture' ? b.target.slots : ('main' as const), materialId: b.materialId, look, strength: k, texture: b.texture, adjust: b.adjust, cls: (lib?.class ?? b.guess.cls) as ResolvedBinding['cls'], ai: !!b.aiObjectId };
    if (b.target.kind === 'furniture') {
      const list = out.furniture.get(b.target.id) ?? [];
      list.push(entry);
      out.furniture.set(b.target.id, list);
    } else if (b.target.kind === 'floor') out.floor = entry;
    else out.walls = entry;
  }
  return out;
}
