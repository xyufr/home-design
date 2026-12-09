import * as THREE from 'three';
import { loadLibrary, loadMaps } from '../materials/library';
import { applyLook } from './apply';
import { boxProjected } from '../materials/geometry';
import { loadTextureSet, replacesMaterial, textureMaterial, tileOf } from '../enhance/textureSet';
import type { ResolvedReference } from './types';

/**
 * The reference layer for the room's own surfaces: the floor (the mesh named
 * `room-floor`) and the walls (meshes under a group tagged `wallId`).
 * The floor keeps its plank / tile pattern; its colour, gloss and relief move
 * towards the photo, and when the matched CC0 material is a wood, stone or
 * ceramic its normal and roughness maps are laid over at real-world size.
 * Walls get the photo's paint colour and sheen. `apply(false)` puts every
 * original material back.
 */
export class ReferenceSurfaces {
  private originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private made: THREE.Material[] = [];
  private textures: THREE.Texture[] = [];
  private on = false;
  private refMaterials = new Map<THREE.Mesh, THREE.Material>();
  /** AI Enhance wall textures: world-space box UVs, swapped in with the layer */
  private geos = new Map<THREE.Mesh, { base: THREE.BufferGeometry; ref: THREE.BufferGeometry }>();

  /** builds the layer for `room` (call after the room changes or the reference does) */
  async prepare(room: THREE.Object3D | null, ref: ResolvedReference | null) {
    this.restore();
    this.clear();
    if (!room || !ref || (!ref.floor && !ref.walls)) return;
    const floors: THREE.Mesh[] = [];
    const walls: THREE.Mesh[] = [];
    room.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.name === 'room-floor') floors.push(mesh);
      else if (insideWall(mesh) && !isOpeningPart(mesh)) walls.push(mesh);
    });
    if (ref.floor && replacesMaterial(ref.floor)) {
      const set = ref.floor.texture ? await loadTextureSet(ref.floor.texture, 2048).catch(() => null) : null;
      for (const mesh of floors) {
        if (Array.isArray(mesh.material)) continue;
        // the floor plane's UVs span its mask once: repeat the tile over its size in metres
        const g = mesh.geometry as THREE.PlaneGeometry;
        const tile = ref.floor.texture ? tileOf(ref.floor.texture, ref.floor.adjust) : [1, 1];
        const out = textureMaterial(mesh.material, ref.floor, set, ref.floor.look.roughness ?? 0.5, [(g.parameters?.width ?? 1) / tile[0], (g.parameters?.height ?? 1) / tile[1]]);
        this.made.push(out);
        this.originals.set(mesh, mesh.material);
        this.refMaterials.set(mesh, out);
      }
    } else if (ref.floor) {
      const lib = (await loadLibrary()).materials.find((m) => m.id === ref.floor!.materialId);
      let maps: Awaited<ReturnType<typeof loadMaps>> | null = null;
      if (lib && ['wood', 'veneer', 'stone', 'ceramic'].includes(lib.class)) maps = await loadMaps(lib, 1024).catch(() => null);
      for (const mesh of floors) {
        const base = mesh.material as THREE.MeshStandardMaterial;
        if (Array.isArray(base)) continue;
        const out = applyLook(base, ref.floor.look, ref.floor.strength, ref.channels);
        if (!out) continue;
        if (maps && lib && ref.channels.normal) {
          // the floor plane spans its mask in metres: tile the library maps at their real size
          const g = mesh.geometry as THREE.PlaneGeometry;
          const w = g.parameters?.width ?? 1;
          const h = g.parameters?.height ?? 1;
          const tile = lib.size ?? [1, 1];
          const wrapTex = (img: ImageBitmap) => {
            const t = new THREE.Texture(img as unknown as HTMLImageElement);
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.repeat.set(w / tile[0], h / tile[1]);
            t.colorSpace = THREE.NoColorSpace;
            t.anisotropy = 8;
            t.needsUpdate = true;
            this.textures.push(t);
            return t;
          };
          out.normalMap = wrapTex(maps.normal);
          const ns = (lib.params.normalScale ?? 0.6) * (1 + ((ref.floor.look.normalBoost ?? 1) - 1) * ref.floor.strength);
          out.normalScale.set(ns, ns);
          if (ref.channels.roughness) {
            out.roughnessMap = wrapTex(maps.roughness);
            // the map's mean is about maps.roughMean: scale the factor so the average lands on the target
            const target = out.roughness * (base.roughnessMap ? 0.6 : 1);
            out.roughness = Math.min(1, Math.max(0.03, target / Math.max(0.05, maps.roughMean)));
          }
        }
        this.made.push(out);
        this.originals.set(mesh, mesh.material);
        this.refMaterials.set(mesh, out);
      }
    }
    if (ref.walls && replacesMaterial(ref.walls)) {
      const set = ref.walls.texture ? await loadTextureSet(ref.walls.texture, 2048).catch(() => null) : null;
      const tile = ref.walls.texture ? tileOf(ref.walls.texture, ref.walls.adjust) : null;
      const copies = new Map<THREE.Material, THREE.Material>();
      for (const mesh of walls) {
        const base = mesh.material as THREE.Material;
        if (Array.isArray(base)) continue;
        let out = copies.get(base);
        if (!out) {
          out = textureMaterial(base, { ...ref.walls, look: { ...ref.walls.look, metalness: 0 } }, set, ref.walls.look.roughness ?? 0.85);
          this.made.push(out);
          copies.set(base, out);
        }
        if (tile && set) {
          // walls are boxes in world space: UVs in tiles, u along the wall, v up
          mesh.updateWorldMatrix(true, false);
          const g = boxProjected(mesh.geometry, mesh.matrixWorld, tile, 1, ref.walls.texture!.grain === 'h' ? 'v' : 'h');
          this.geos.set(mesh, { base: mesh.geometry, ref: g });
        }
        this.originals.set(mesh, mesh.material);
        this.refMaterials.set(mesh, out);
      }
    } else if (ref.walls) {
      // walls share materials: one copy per original
      const copies = new Map<THREE.Material, THREE.Material>();
      for (const mesh of walls) {
        const base = mesh.material as THREE.Material;
        if (Array.isArray(base)) continue;
        let out = copies.get(base);
        if (!out) {
          const look = { ...ref.walls.look, metalness: 0, clearcoat: undefined, sheen: undefined, normalBoost: undefined };
          const m = applyLook(base, look, ref.walls.strength, ref.channels);
          if (!m) continue;
          this.made.push(m);
          copies.set(base, m);
          out = m;
        }
        this.originals.set(mesh, mesh.material);
        this.refMaterials.set(mesh, out);
      }
    }
    if (this.on) this.apply(true);
  }

  /** shows the reference look (true) or the originals (false); true when a geometry was swapped */
  apply(on: boolean): boolean {
    this.on = on;
    for (const [mesh, m] of this.refMaterials) mesh.material = on ? m : this.originals.get(mesh)!;
    let swapped = false;
    for (const [mesh, g] of this.geos) {
      const want = on ? g.ref : g.base;
      if (mesh.geometry !== want) {
        mesh.geometry = want;
        swapped = true;
      }
    }
    return swapped;
  }

  get count() {
    return this.refMaterials.size;
  }

  private restore() {
    for (const [mesh, m] of this.originals) mesh.material = m;
    for (const [mesh, g] of this.geos) mesh.geometry = g.base;
  }

  private clear() {
    for (const m of this.made) m.dispose();
    for (const t of this.textures) t.dispose();
    this.made = [];
    this.textures = [];
    this.originals.clear();
    this.refMaterials.clear();
    for (const g of this.geos.values()) g.ref.dispose();
    this.geos.clear();
  }

  dispose() {
    this.restore();
    this.clear();
  }
}

function insideWall(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.wallId) return true;
  return false;
}

/** doors and windows live in the wall group's second child (Viewer3D's wall component) */
function isOpeningPart(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p && p.parent; p = p.parent) {
    if (p.parent.userData.wallId) return p !== p.parent.children[0];
  }
  return false;
}
