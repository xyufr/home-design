import * as THREE from 'three';
import type { DeviceTier } from '../device';
import { Baker } from './bake';
import { classifyItem, classifySlot, choiceOf, type ItemInfo, type SlotInfo } from './classify';
import { analyse, boxProjected, longestAxis, withTangents } from './geometry';
import { loadLibrary, loadMaps, type LoadedMaps } from './library';
import type { Classification, EnhanceSettings, LibraryMaterial, MaterialChoice } from './types';
import { applyLook, meanColor } from '../reference/apply';
import { loadTextureSet, replacesMaterial, textureMaterial, tileOf } from '../enhance/textureSet';
import type { ResolvedBinding, ResolvedReference } from '../reference/types';
import { estimateTextureBytes, hasKtx2MaterialMap, loadKtx2Texture, type AnyRenderer } from '../../lib/ktx2';
import { t } from '../../i18n';

/**
 * Material enhancement engine. Works on Render Studio's copy of the room:
 * finds every furniture item (Viewer3D tags its group with `furnitureId`),
 * classifies each material slot, and builds an enhanced MeshPhysicalMaterial
 * next to the original. `apply()` switches between them; nothing of the
 * editor's scene, the model files or the item's geometry and size changes.
 *
 * Strategies per slot:
 *  - bake:   textured atlas (imported models): colour / normal / roughness-metalness
 *            baked on the GPU at the original UVs (materials/bake.ts)
 *  - tiled:  untextured parts without a usable UV layout (built-in cabinets,
 *            placeholder boxes, models without UVs): box-projected UVs in
 *            metres with the library maps, tinted to the original colour
 *  - params: everything else that is recognised (tiling textures, texture
 *            transforms, alpha): physical parameters only, maps kept
 *  - glass:  transmission, IOR and thickness; the original tint is kept
 * Results are shared by every instance of the same model and settings.
 */
export interface SlotReport {
  /** slot index within the item (order of first appearance) */
  index: number;
  materialName: string;
  auto: Classification;
  choice: MaterialChoice;
  override: MaterialChoice | undefined;
  strategy: 'bake' | 'tiled' | 'params' | 'glass' | 'original';
  /** baked texture size */
  size?: number;
  areaShare: number;
  /** parts treated as legs (kept original) */
  legs?: number;
  /** a thin slab on top of the item (worktop) */
  topSlab?: boolean;
  /** the Photo Reference Studio's look is applied to this slot */
  reference?: boolean;
}

export interface ItemReport {
  id: string;
  name: string;
  type: string;
  variant: string;
  slots: SlotReport[];
}

export interface EnhanceReport {
  items: ItemReport[];
  counts: Record<SlotReport['strategy'], number>;
  ms: number;
  bakeMs: number;
  /** GPU memory of the textures the engine made, MB (estimate) */
  textureMB: number;
  /** library materials used, and where their maps came from */
  library: { id: string; from: LoadedMaps['from'] }[];
  errors: string[];
}

export interface FurnitureMeta {
  id: string;
  name: string;
  type: string;
  variant?: string;
  source: ItemInfo['source'];
  kind?: string;
  /** user choices per slot index */
  materials?: Record<string, MaterialChoice>;
}

type Built = { material: THREE.Material; textures: THREE.Texture[]; strategy: SlotReport['strategy']; size?: number; legs?: number; used: boolean };

const TIER_MAX: Record<DeviceTier, number> = { high: 2048, medium: 1024, low: 512 };
/** target texel size, metres */
const TEXEL: Record<string, number> = { fabric: 0.0015, leather: 0.0018, wood: 0.0022, veneer: 0.0022 };
const TEXEL_OTHER = 0.0035;
const SHEEN_WHITE = new THREE.Color(0.95, 0.94, 0.92);

/** nearest power of two */
const pow2 = (n: number) => 2 ** Math.round(Math.log2(Math.max(1, n)));

function isStandard(m: THREE.Material): m is THREE.MeshStandardMaterial {
  return (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
}

function texSize(t: THREE.Texture | null) {
  const img = t?.image as { width?: number; height?: number } | undefined;
  return img?.width && img.height ? Math.max(img.width, img.height) : 0;
}

/** mean and spread of a texture's luminance (linear), from a 48 × 48 copy */
const statsCache = new WeakMap<object, { mean: [number, number, number]; cv: number; metal: number; rough: number }>();
function textureStats(t: THREE.Texture | null, channel: 'rgb' | 'g' | 'b' = 'rgb') {
  if (!t?.image) return null;
  const key = t.image as object;
  const hit = statsCache.get(key);
  if (hit && channel === 'rgb') return hit;
  const N = 48;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  try {
    ctx.drawImage(t.image as CanvasImageSource, 0, 0, N, N);
  } catch {
    return null;
  }
  const px = ctx.getImageData(0, 0, N, N).data;
  const lin = (v: number) => {
    const c2 = v / 255;
    return c2 <= 0.04045 ? c2 / 12.92 : Math.pow((c2 + 0.055) / 1.055, 2.4);
  };
  let r = 0, g = 0, b = 0, l2 = 0, gg = 0, bb = 0;
  for (let i = 0; i < N * N; i++) {
    const R = lin(px[4 * i]), G = lin(px[4 * i + 1]), B = lin(px[4 * i + 2]);
    r += R; g += G; b += B;
    const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    l2 += l * l;
    gg += px[4 * i + 1] / 255;
    bb += px[4 * i + 2] / 255;
  }
  const n = N * N;
  const mean: [number, number, number] = [r / n, g / n, b / n];
  const ml = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
  const cv = Math.sqrt(Math.max(0, l2 / n - ml * ml)) / Math.max(0.02, ml);
  const out = { mean, cv, metal: bb / n, rough: gg / n };
  if (channel === 'rgb') statsCache.set(key, out);
  return out;
}

export class MaterialEnhancer {
  private baker: Baker | null = null;
  private built = new Map<string, Promise<Built>>();
  private done = new Map<string, Built>();
  /** library-wide tiled textures (variation only), shared by every slot that tiles that material */
  private shared = new Map<string, { texture: THREE.Texture; used: boolean }>();
  /** per mesh: the original material(s) and the enhanced ones */
  private swaps: { mesh: THREE.Mesh; original: THREE.Material | THREE.Material[]; enhanced: THREE.Material | THREE.Material[]; reference: THREE.Material | THREE.Material[] | null; baseGeo?: THREE.BufferGeometry; refGeo?: THREE.BufferGeometry }[] = [];
  /** AI Enhance: box-projected copies (UVs in tiles of the photo texture), shown with the reference layer only */
  private refBoxCopies = new Map<string, { geo: THREE.BufferGeometry; used: boolean }>();
  /** reference-layer copies made by the last prepare() (disposed on the next) */
  private referenceMade: THREE.Material[] = [];
  /** Photo Reference Studio bindings, resolved (null = layer off) */
  private reference: ResolvedReference | null = null;
  private tangentCopies = new Map<string, { geo: THREE.BufferGeometry; used: boolean }>();
  private boxCopies = new Map<string, { geo: THREE.BufferGeometry; used: boolean }>();
  private mode: EnhanceSettings['mode'] = 'original';
  private ktx2Renderer: AnyRenderer | null = null;

  constructor(private tier: DeviceTier) {}

  /** Registers the active WebGPU/WebGL renderer so tiled library maps use GPU-compressed KTX2 when available. */
  setRenderer(renderer: AnyRenderer | null) {
    this.ktx2Renderer = renderer;
  }

  get activeMode() {
    return this.mode;
  }

  /** the Photo Reference Studio's layer; takes effect on the next prepare() */
  setReference(r: ResolvedReference | null) {
    this.reference = r;
  }

  /**
   * Classifies and prepares every furniture item under `room`. Geometry may be
   * replaced (tangents, box UVs) with a copy that has the same shape; call
   * before the path tracer reads the scene. Returns what was done per slot.
   */
  async prepare(room: THREE.Object3D, items: Map<string, FurnitureMeta>, s: EnhanceSettings, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<EnhanceReport> {
    const t0 = performance.now();
    const lib = await loadLibrary();
    const byId = new Map(lib.materials.map((m) => [m.id, m]));
    const maxSize = s.textureSize === 'auto' ? TIER_MAX[this.tier] : s.textureSize;
    const detailSize = this.tier === 'low' ? 512 : 1024;
    for (const b of this.done.values()) b.used = false;
    for (const t of this.shared.values()) t.used = false;
    for (const g of this.tangentCopies.values()) g.used = false;
    for (const g of this.boxCopies.values()) g.used = false;
    for (const g of this.refBoxCopies.values()) g.used = false;
    this.restoreAll();
    this.swaps = [];
    for (const m of this.referenceMade) m.dispose();
    this.referenceMade = [];

    // furniture groups in the copy
    const groups: { root: THREE.Object3D; meta: FurnitureMeta }[] = [];
    room.traverse((o) => {
      const id = o.userData.furnitureId as string | undefined;
      const meta = id ? items.get(id) : undefined;
      if (meta) groups.push({ root: o, meta });
    });

    const report: EnhanceReport = { items: [], counts: { bake: 0, tiled: 0, params: 0, glass: 0, original: 0 }, ms: 0, bakeMs: 0, textureMB: 0, library: [], errors: [] };
    const libraryUsed = new Map<string, LoadedMaps['from']>();
    let step = 0;
    for (const { root, meta } of groups) {
      if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
      root.updateWorldMatrix(true, true);
      const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
      // slots: unique materials in order, with their meshes
      const slots: { material: THREE.Material; meshes: { mesh: THREE.Mesh; index: number }[] }[] = [];
      const slotOf = new Map<THREE.Material, number>();
      let total = 0;
      const areaOf = new Map<THREE.Material, number>();
      ownMeshes(root).forEach((mesh) => {
        if (!mesh.geometry?.getAttribute('position')) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const groupsOf = Array.isArray(mesh.material) && mesh.geometry.groups.length ? mesh.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
        const area = meshArea(mesh, inv);
        mats.forEach((m, i) => {
          let k = slotOf.get(m);
          if (k === undefined) {
            slotOf.set(m, (k = slots.length));
            slots.push({ material: m, meshes: [] });
          }
          slots[k].meshes.push({ mesh, index: i });
          const share = groupsOf.length > 1 ? 1 / mats.length : 1;
          areaOf.set(m, (areaOf.get(m) ?? 0) + area * share);
          total += area * share;
        });
      });
      const info: ItemInfo = { name: meta.name, type: meta.type, variant: meta.variant, source: meta.source, kind: meta.kind };
      const whole = classifyItem(info);
      // bounds in the item's own space (metres, origin at the bottom centre)
      const box = new THREE.Box3();
      for (const mesh of ownMeshes(root)) {
        mesh.geometry.computeBoundingBox();
        box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)));
      }
      const height = box.getSize(new THREE.Vector3()).y;
      const itemReport: ItemReport = { id: meta.id, name: meta.name, type: meta.type, variant: meta.variant ?? '', slots: [] };
      const refs = this.reference?.furniture.get(meta.id) ?? [];
      let largest = 0;
      for (let k = 1; k < slots.length; k++) if ((areaOf.get(slots[k].material) ?? 0) > (areaOf.get(slots[largest].material) ?? 0)) largest = k;

      // what each slot is, before any material is built: a photo binding is matched against all of them
      const slotInfo = slots.map((_, k) => {
        const { material: m, meshes } = slots[k];
        const std = isStandard(m) ? m : null;
        const st = std ? textureStats(std.map) : null;
        const color: [number, number, number] = std ? [std.color.r, std.color.g, std.color.b] : [0.5, 0.5, 0.5];
        if (st) for (let c = 0; c < 3; c++) color[c] *= st.mean[c];
        const metalStats = std?.metalnessMap ? textureStats(std.metalnessMap, 'b') : null;
        const roughStats = std?.roughnessMap ? textureStats(std.roughnessMap, 'g') : null;
        const slab = new THREE.Box3();
        for (const { mesh } of meshes) {
          mesh.geometry.computeBoundingBox();
          slab.union(mesh.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)));
        }
        const ss = slab.getSize(new THREE.Vector3());
        const is = box.getSize(new THREE.Vector3());
        const slot: SlotInfo = {
          materialName: m.name ?? '',
          opacity: m.opacity,
          transparent: m.transparent,
          transmission: (m as THREE.MeshPhysicalMaterial).transmission ?? 0,
          metalness: std ? std.metalness * (metalStats ? metalStats.metal : 1) : 0,
          roughness: std ? std.roughness * (roughStats ? roughStats.rough : 1) : 0.5,
          color,
          areaShare: total > 0 ? (areaOf.get(m) ?? 0) / total : 1,
          slots: slots.length,
          topSlab: ss.y < 0.07 && slab.max.y >= box.max.y - 0.02 && ss.x * ss.z >= 0.5 * is.x * is.z,
        };
        const auto = classifySlot(info, slot, whole);
        return { slot, auto, std, st, maxY: slab.max.y };
      });
      const refOf = refsBySlot(refs, slotInfo, largest, byId);

      for (let k = 0; k < slots.length; k++) {
        const { material: m, meshes } = slots[k];
        const { slot, auto, std, st } = slotInfo[k];
        const override = meta.materials?.[String(k)];
        // a photo binding for this slot: its matched material, unless the slot was set by hand
        const ref = refOf[k];
        // built for the enhanced look whatever the mode, so switching back and forth is instant
        const choice = override ?? (ref && byId.has(ref.materialId) ? ref.materialId : choiceOf(auto, undefined));
        const libMat = choice === 'original' ? undefined : byId.get(choice);
        const rep: SlotReport = { index: k, materialName: m.name ?? '', auto, choice, override, strategy: 'original', areaShare: slot.areaShare, topSlab: slot.topSlab };
        itemReport.slots.push(rep);
        const withReference = async (base: THREE.Material) => {
          if (!ref || !this.reference) return;
          if (replacesMaterial(ref) && ref.strength > 0 && (await this.withTexture(ref, base, meshes, inv, rep))) return;
          const look = applyLook(base, ref.look, ref.strength, this.reference.channels);
          if (!look) return;
          if (ref.ai && ref.look.color && this.reference.channels.color && isStandard(base)) {
            // AI Enhance names the colour of this object: a plain colour replaces the model's own
            // texture colour (scaling a black or dark-printed texture can never reach white)
            const mean = meanColor(base);
            const c = ref.look.color;
            look.map = null;
            look.color.setRGB(mean[0] + (c[0] - mean[0]) * ref.strength, mean[1] + (c[1] - mean[1]) * ref.strength, mean[2] + (c[2] - mean[2]) * ref.strength);
          }
          this.referenceMade.push(look);
          rep.reference = true;
          for (const { mesh, index } of meshes) this.assignReference(mesh, index, look);
        };
        if (!libMat || !std) {
          report.counts.original++;
          if (std) await withReference(std);
          continue;
        }
        try {
          const list = meshes.map((x) => x.mesh);
          const strategy = this.strategyFor(meta, std, list, libMat);
          let maps: LoadedMaps | null = null;
          if (strategy === 'tiled' || strategy === 'bake') {
            maps = await loadMaps(libMat, detailSize);
            libraryUsed.set(libMat.id, maps.from);
          }
          // same-shape geometry copies, shared by every instance: tangents for the bake, box UVs in metres for tiling
          const _s = new THREE.Vector3();
          for (const mesh of list) {
            const g = mesh.geometry;
            if (strategy === 'bake' && !g.getAttribute('tangent')) {
              let entry = this.tangentCopies.get(g.uuid);
              if (!entry) {
                const copy = withTangents(g);
                copy.userData.derivedTangents = true;
                entry = { geo: copy, used: true };
                this.tangentCopies.set(g.uuid, entry);
              }
              entry.used = true;
              mesh.geometry = entry.geo;
            }
            if (strategy === 'tiled' && maps) {
              const tile = libMat.size ?? [1, 1];
              const local = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
              _s.setFromMatrixScale(local);
              const sk = `${Math.round(_s.x * 1000)}x${Math.round(_s.y * 1000)}x${Math.round(_s.z * 1000)}`;
              const bkey = `${g.uuid}|${sk}|${tile.join('x')}|${maps.grain}`;
              let entry = this.boxCopies.get(bkey);
              if (!entry) {
                entry = { geo: boxProjected(g, local, tile, longestAxis(g, local), maps.grain), used: true };
                this.boxCopies.set(bkey, entry);
              }
              entry.used = true;
              mesh.geometry = entry.geo;
            }
          }
          const built = await this.build(strategy, maps, inv, std, list, libMat, s, maxSize, height, st?.cv ?? 0);
          built.used = true;
          rep.strategy = built.strategy;
          rep.size = built.size;
          rep.legs = built.legs;
          report.counts[built.strategy]++;
          for (const { mesh, index } of meshes) this.assign(mesh, index, built.material);
          await withReference(built.material);
        } catch (e) {
          if ((e as Error).name === 'AbortError') throw e;
          if (this.baker?.isLost()) {
            this.baker.dispose();
            this.baker = null;
          }
          console.warn('material enhancement failed', meta.name, e);
          report.errors.push(`${meta.name}：${(e as Error).message}`);
          rep.strategy = 'original';
          report.counts.original++;
          await withReference(std);
        }
      }
      report.items.push(itemReport);
      onProgress?.(++step / Math.max(1, groups.length));
    }

    // drop what the scene no longer uses
    for (const [key, b] of this.done) {
      if (b.used) continue;
      b.material.dispose();
      for (const t of b.textures) t.dispose();
      this.done.delete(key);
      this.built.delete(key);
    }
    for (const [key, t] of this.shared) {
      if (t.used) continue;
      t.texture.dispose();
      this.shared.delete(key);
    }
    for (const [key, g] of this.tangentCopies) {
      if (g.used) continue;
      g.geo.dispose();
      this.tangentCopies.delete(key);
    }
    for (const [key, g] of this.boxCopies) {
      if (g.used) continue;
      g.geo.dispose();
      this.boxCopies.delete(key);
    }
    for (const [key, g] of this.refBoxCopies) {
      if (g.used) continue;
      g.geo.dispose();
      this.refBoxCopies.delete(key);
    }
    const mb = (t: THREE.Texture) => estimateTextureBytes(t) / 2 ** 20;
    for (const t of this.shared.values()) report.textureMB += mb(t.texture);
    for (const b of this.done.values()) {
      for (const t of b.textures) report.textureMB += mb(t);
      report.bakeMs += (b as Built & { ms?: number }).ms ?? 0;
    }
    report.library = [...libraryUsed].map(([id, from]) => ({ id, from }));
    report.ms = performance.now() - t0;
    this.apply(s.mode);
    return report;
  }

  private record(mesh: THREE.Mesh) {
    let rec = this.swaps.find((r) => r.mesh === mesh);
    if (!rec) {
      const original = Array.isArray(mesh.material) ? [...mesh.material] : mesh.material;
      rec = { mesh, original, enhanced: Array.isArray(original) ? [...original] : original, reference: null };
      this.swaps.push(rec);
    }
    return rec;
  }

  private assign(mesh: THREE.Mesh, index: number, enhanced: THREE.Material) {
    const rec = this.record(mesh);
    if (Array.isArray(rec.enhanced)) rec.enhanced[index] = enhanced;
    else rec.enhanced = enhanced;
  }

  /**
   * AI Enhance: the slot gets the photo's texture set on box-projected UVs (in
   * tiles of the texture's real size, item space), or a glass / hand-set
   * material without maps. A mesh that carries several materials keeps its UVs
   * (they are shared with its other slots): it gets the colour look instead.
   */
  private async withTexture(ref: NonNullable<ResolvedReference['floor']>, base: THREE.Material, meshes: { mesh: THREE.Mesh; index: number }[], inv: THREE.Matrix4, rep: SlotReport): Promise<boolean> {
    const single = meshes.filter(({ mesh }) => !Array.isArray(mesh.material) || mesh.material.length === 1);
    if (ref.texture && !single.length) return false;
    let set = null;
    if (ref.texture) {
      try {
        set = await loadTextureSet(ref.texture, TIER_MAX[this.tier] >= 2048 ? 2048 : 1024);
      } catch (e) {
        console.warn('AI texture', e);
        return false;
      }
    }
    const material = textureMaterial(base, ref, set, ref.look.roughness ?? 0.6);
    this.referenceMade.push(material);
    rep.reference = true;
    const tile = ref.texture ? tileOf(ref.texture, ref.adjust) : null;
    for (const { mesh, index } of ref.texture ? single : meshes) {
      let geo: THREE.BufferGeometry | undefined;
      if (tile && ref.texture) {
        const local = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
        const sc = new THREE.Vector3().setFromMatrixScale(local);
        const g = mesh.geometry;
        const k = `${g.uuid}|${sc.toArray().map((v) => Math.round(v * 1000)).join('x')}|${tile.map((v) => v.toFixed(3)).join('x')}|${ref.texture.grain}`;
        let entry = this.refBoxCopies.get(k);
        if (!entry) {
          entry = { geo: boxProjected(g, local, tile, longestAxis(g, local), ref.texture.grain), used: true };
          this.refBoxCopies.set(k, entry);
        }
        entry.used = true;
        geo = entry.geo;
      }
      this.assignReference(mesh, index, material, geo);
    }
    return true;
  }

  /** the reference layer's copy for a slot, on top of the enhanced material (and its own UVs, for a photo texture) */
  private assignReference(mesh: THREE.Mesh, index: number, material: THREE.Material, geo?: THREE.BufferGeometry) {
    const rec = this.record(mesh);
    if (geo) {
      rec.baseGeo ??= mesh.geometry;
      rec.refGeo = geo;
    }
    rec.reference ??= Array.isArray(rec.enhanced) ? [...rec.enhanced] : rec.enhanced;
    if (Array.isArray(rec.reference)) rec.reference[index] = material;
    else rec.reference = material;
  }

  /**
   * Shows the enhanced (with the reference layer, when there is one) or the
   * original materials. Returns true when a mesh's geometry was swapped (photo
   * texture UVs), which a path tracer scene must be rebuilt for.
   */
  apply(mode: EnhanceSettings['mode']): boolean {
    this.mode = mode;
    let geometry = false;
    for (const r of this.swaps) {
      const ref = mode === 'enhanced' && !!r.reference;
      r.mesh.material = mode === 'enhanced' ? (r.reference ?? r.enhanced) : r.original;
      if (r.refGeo && r.baseGeo) {
        const g = ref ? r.refGeo : r.baseGeo;
        if (r.mesh.geometry !== g) {
          r.mesh.geometry = g;
          geometry = true;
        }
      }
    }
    return geometry;
  }

  private restoreAll() {
    for (const r of this.swaps) {
      r.mesh.material = r.original;
      if (r.baseGeo) r.mesh.geometry = r.baseGeo;
    }
  }

  /** meshes whose material the engine changes, with both versions (for AOVs and export) */
  get changed() {
    return this.swaps;
  }

  private async build(
    strategy: Built['strategy'],
    maps: LoadedMaps | null,
    inv: THREE.Matrix4,
    m: THREE.MeshStandardMaterial,
    meshes: THREE.Mesh[],
    lib: LibraryMaterial,
    s: EnhanceSettings,
    maxSize: number,
    itemHeight: number,
    patternCv: number,
  ): Promise<Built> {
    const p = lib.params;
    const geoKey = meshes.map((x) => x.geometry.uuid).join(',');
    const key = [lib.id, strategy, geoKey, m.map?.source.uuid, m.normalMap?.source.uuid, m.roughnessMap?.source.uuid, m.color.getHexString(), m.roughness, m.metalness, s.strength, s.normalStrength, s.roughnessOffset, s.bevel, maxSize].join('|');
    let promise = this.built.get(key);
    if (!promise) {
      promise = (async (): Promise<Built> => {
        const out = new THREE.MeshPhysicalMaterial();
        out.name = `${m.name || 'material'} · ${lib.id}`;
        out.side = m.side;
        out.userData.enhanced = lib.id;
        const textures: THREE.Texture[] = [];
        this.physical(out, m, lib, s);

        if (strategy === 'glass') {
          out.color.copy(m.color);
          out.map = m.map;
          out.normalMap = m.normalMap;
          out.normalScale.copy(m.normalScale);
          return { material: out, textures, strategy, used: true };
        }
        if (strategy === 'params') {
          // keep every map, change the physical response only
          out.color.copy(m.color);
          for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap'] as const) (out as unknown as Record<string, unknown>)[k] = m[k];
          out.normalScale.copy(m.normalScale);
          out.emissive.copy(m.emissive);
          out.emissiveIntensity = m.emissiveIntensity;
          out.transparent = m.transparent;
          out.opacity = m.opacity;
          out.alphaTest = m.alphaTest;
          out.roughness = m.roughnessMap ? m.roughness : THREE.MathUtils.clamp((p.roughness[0] + p.roughness[1]) / 2 + s.roughnessOffset, 0.02, 1) * s.strength + m.roughness * (1 - s.strength);
          out.metalness = p.metalness !== undefined ? THREE.MathUtils.lerp(m.metalness, p.metalness, s.strength) : m.metalness;
          return { material: out, textures, strategy, used: true };
        }

        if (!maps) throw new Error(t('engine.mapsMissing'));
        const grain = lib.class === 'wood' || lib.class === 'veneer' || (p.anisotropy ?? 0) > 0;

        if (strategy === 'tiled') {
          // the maps hold variation only, the same for every slot that tiles this
          // material: colour and roughness level come from the material factors
          const amount = (p.colorDetail ?? 0) * s.strength;
          const tint = this.sharedTexture(`${lib.id}|color|${amount}`, () => colorVariation(maps, amount), true);
          const rough = this.sharedTexture(`${lib.id}|rough|${s.strength}`, () => roughnessVariation(maps, p.roughness, s.strength), false);
          out.color.copy(m.color).multiplyScalar(COLOR_SCALE);
          out.map = tint;
          // Prefer GPU-compressed KTX2 normal map when pre-encoded asset exists; fall back to decoded bitmap
          let normalTex: THREE.Texture | null = null;
          if (this.ktx2Renderer && (await hasKtx2MaterialMap(lib.id, 'normal'))) {
            normalTex = await loadKtx2Texture(`/materials/${lib.id}/normal.ktx2`, this.ktx2Renderer, {
              srgb: false,
              repeat: true,
              anisotropy: 8,
            });
          }
          out.normalMap = normalTex ?? this.sharedTexture(`${lib.id}|normal`, () => maps.normal, false);
          const ns = (p.normalScale ?? 0.5) * s.normalStrength * s.strength;
          out.normalScale.set(ns, ns);
          out.roughnessMap = rough;
          // pull default flat glTF roughness into the material class's realistic range, then apply offset
          const pulls = pullsRoughness(lib);
          const level = pulls ? THREE.MathUtils.clamp(m.roughness, p.roughness[0], p.roughness[1]) : m.roughness;
          const target = THREE.MathUtils.lerp(m.roughness, level + s.roughnessOffset, s.strength);
          out.roughness = THREE.MathUtils.clamp(target, 0.02, 1) / ROUGH_MID;
          out.metalness = p.metalness !== undefined ? THREE.MathUtils.lerp(m.metalness, p.metalness, s.strength) : m.metalness;
          if (p.anisotropy) {
            out.anisotropy = p.anisotropy * s.strength;
            // grain along u: the tangent direction
            out.anisotropyRotation = 0;
          }
          return { material: out, textures, strategy, used: true };
        }

        // bake
        this.baker ??= new Baker();
        const parts = meshes.map((mesh) => ({ geometry: mesh.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld), derived: !!mesh.geometry.userData.derivedTangents }));
        const soft = isSoft(lib);
        const bg = analyse(parts, { softItem: soft, itemHeight });
        const texel = TEXEL[lib.class] ?? TEXEL_OTHER;
        const want = pow2(Math.sqrt(bg.area / 0.55) / texel);
        const origRes = Math.max(texSize(m.map), texSize(m.normalMap));
        // Smart per-channel resolution budget:
        //  - Never upscale a <=1024 source atlas to 2048 (wastes 4x VRAM with no extra detail)
        //  - Reserve 2048 for large hero furniture (>= 2.2 m²) with high-res source textures
        //  - Bake scalar ORM (AO/roughness/metalness) at half resolution (512–1024): 75% less VRAM, zero visual loss
        const heroCap = origRes > 1024 && bg.area >= 3.5 ? maxSize : Math.min(maxSize, 1024);
        const smallCap = bg.area < 0.4 ? 512 : heroCap;
        const colorSize = THREE.MathUtils.clamp(Math.min(Math.max(want, Math.min(origRes || 512, smallCap)), smallCap), 512, smallCap);
        const normalCap = bg.area >= 5.0 && maxSize >= 2048 ? 2048 : bg.area < 0.4 ? 512 : Math.min(colorSize, 1024);
        const normalSize = THREE.MathUtils.clamp(Math.min(want, normalCap), 512, normalCap);
        const ormSize = THREE.MathUtils.clamp(colorSize >> 1, 512, 1024);
        const res = await this.baker.bake(
          { geometry: bg.geometry, area: bg.area, material: m, derivedTangents: parts.some((x) => x.derived) && !!m.normalMap },
          {
            maps,
            params: p,
            strength: s.strength,
            normalStrength: s.normalStrength,
            roughnessOffset: s.roughnessOffset,
            pullRoughness: pullsRoughness(lib),
            grain,
            // the model's texture already shows grain / veining: use it for relief, add no second pattern
            originalPattern: (lib.class === 'wood' || lib.class === 'veneer' || lib.class === 'stone') ? THREE.MathUtils.clamp((patternCv - 0.05) / 0.1, 0, 1) : 0,
            bevel: s.bevel ? 0.0035 : 0,
            size: colorSize,
            colorSize,
            normalSize,
            ormSize,
            metalness: p.metalness !== undefined ? p.metalness : null,
          },
        );
        bg.geometry.dispose();
        const wrap = (img: ImageBitmap, srgb: boolean, like: THREE.Texture | null) => {
          const tex = new THREE.Texture(img as unknown as HTMLImageElement);
          tex.flipY = false;
          tex.wrapS = like?.wrapS ?? THREE.ClampToEdgeWrapping;
          tex.wrapT = like?.wrapT ?? THREE.ClampToEdgeWrapping;
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = 8;
          tex.userData.mimeType = 'image/png';
          tex.needsUpdate = true;
          textures.push(tex);
          return tex;
        };
        out.color.set(1, 1, 1);
        out.map = wrap(res.color, true, m.map);
        out.normalMap = wrap(res.normal, false, m.normalMap ?? m.map);
        out.normalScale.set(1, 1);
        const orm = wrap(res.orm, false, m.roughnessMap ?? m.map);
        out.roughnessMap = orm;
        out.metalnessMap = orm;
        out.aoMap = m.aoMap ? orm : null;
        out.aoMapIntensity = m.aoMapIntensity;
        out.roughness = 1;
        out.metalness = 1;
        out.emissive.copy(m.emissive);
        out.emissiveMap = m.emissiveMap;
        out.emissiveIntensity = m.emissiveIntensity;
        out.transparent = m.transparent;
        out.opacity = m.opacity;
        out.alphaTest = m.alphaTest;
        return Object.assign({ material: out, textures, strategy, size: res.size, legs: bg.legs, used: true }, { ms: res.ms });
      })();
      this.built.set(key, promise);
      promise.then((b) => this.done.set(key, b)).catch(() => this.built.delete(key));
    }
    return promise;
  }

  private strategyFor(_meta: FurnitureMeta, m: THREE.MeshStandardMaterial, meshes: THREE.Mesh[], lib: LibraryMaterial): Built['strategy'] {
    if (lib.class === 'glass') return 'glass';
    const textured = !!(m.map || m.normalMap || m.roughnessMap);
    // any untextured solid-colour mesh (built-in furniture, appliances, placeholders)
    // gets real-world box-projected CC0 PBR micro-texture, normal map and roughness variation
    if (!textured) return 'tiled';
    const hasUv = meshes.every((x) => !!x.geometry.getAttribute('uv'));
    if (!hasUv) return 'tiled';
    // Baker operates in glTF UV space (flipY = false); flipY = true textures (CanvasTextures) stay in params so they are never inverted or corrupted
    const flipped = [m.map, m.normalMap, m.roughnessMap, m.metalnessMap].some((t) => t && t.flipY);
    if (flipped) return 'params';
    const transform = [m.map, m.normalMap, m.roughnessMap].some((t) => t && (t.offset.x || t.offset.y || t.repeat.x !== 1 || t.repeat.y !== 1 || t.rotation));
    if (transform || (m.transparent && m.opacity < 1) || m.alphaTest > 0) return 'params';
    if (!atlasLayout(meshes)) return 'params';
    return 'bake';
  }

  /** physical parameters common to every strategy */
  private physical(out: THREE.MeshPhysicalMaterial, m: THREE.MeshStandardMaterial, lib: LibraryMaterial, s: EnhanceSettings) {
    const p = lib.params;
    const k = s.strength;
    if (p.sheen) {
      // fabric sheen: soft grazing micro-fiber halo, lighter & slightly desaturated relative to the cover colour
      out.sheen = Math.min(1, p.sheen * k * 0.72);
      out.sheenRoughness = p.sheenRoughness ?? 0.52;
      const c = m.color.clone();
      const st = textureStats(m.map);
      if (st) c.multiply(new THREE.Color(st.mean[0], st.mean[1], st.mean[2]));
      out.sheenColor.copy(c).lerp(SHEEN_WHITE, 0.45);
    }
    if (p.clearcoat) {
      out.clearcoat = p.clearcoat * k;
      out.clearcoatRoughness = p.clearcoatRoughness ?? 0.1;
    }
    if (p.transmission) {
      out.transmission = p.transmission;
      out.ior = p.ior ?? 1.5;
      out.thickness = p.thickness ?? 0.005;
      out.roughness = THREE.MathUtils.clamp((p.roughness[0] + p.roughness[1]) / 2 + s.roughnessOffset, 0, 1);
      out.metalness = 0;
      out.transparent = false;
      out.opacity = 1;
    } else if (p.ior) out.ior = p.ior;
  }

  /** a library-wide repeating texture, made once and shared */
  private sharedTexture(key: string, make: () => CanvasImageSource | ImageBitmap, srgb: boolean): THREE.Texture {
    let entry = this.shared.get(key);
    if (!entry) {
      const tex = new THREE.Texture(make() as HTMLCanvasElement);
      tex.flipY = false;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.anisotropy = 8;
      tex.needsUpdate = true;
      entry = { texture: tex, used: true };
      this.shared.set(key, entry);
    }
    entry.used = true;
    return entry.texture;
  }

  dispose() {
    for (const t of this.shared.values()) t.texture.dispose();
    this.shared.clear();
    this.restoreAll();
    for (const b of this.done.values()) {
      b.material.dispose();
      for (const t of b.textures) t.dispose();
    }
    this.done.clear();
    this.built.clear();
    for (const g of this.tangentCopies.values()) g.geo.dispose();
    for (const g of this.boxCopies.values()) g.geo.dispose();
    this.tangentCopies.clear();
    this.boxCopies.clear();
    this.baker?.dispose();
    this.baker = null;
    this.swaps = [];
    for (const m of this.referenceMade) m.dispose();
    this.referenceMade = [];
  }
}

/**
 * Does a photo binding cover this slot? 'main': the item's large slots (or its
 * largest), not metal legs or frames unless the photo is metal, not glass;
 * 'top': the worktop slab; or the slot indices chosen by hand.
 */
/**
 * The photo binding of each slot. A Photo Reference binding only takes the
 * slots it fits (no fabric on chrome legs, glass only on glass). An AI Enhance
 * binding names this object, so when none fits it still takes one part: the
 * top-most part for a worktop, else the largest part; glass with no glass
 * part is left out (painting the whole object as glass would be wrong).
 */
function refsBySlot(refs: ResolvedBinding[], info: { slot: SlotInfo; auto: Classification; maxY: number }[], largest: number, byId: Map<string, LibraryMaterial>): (ResolvedBinding | undefined)[] {
  const out: (ResolvedBinding | undefined)[] = info.map(({ slot, auto }, k) => refs.find((r) => refTargets(r.slots, k, slot, k === largest, auto, byId.get(r.materialId))));
  for (const r of refs) {
    if (!r.ai || out.includes(r) || Array.isArray(r.slots)) continue;
    if (r.cls === 'glass' || byId.get(r.materialId)?.class === 'glass') continue;
    let k = largest;
    if (r.slots === 'top') {
      // the highest part with a real share of the surface (the worktop, not a knob)
      let best = -Infinity;
      info.forEach((x, i) => {
        if (x.slot.areaShare >= 0.05 && x.maxY > best + 0.01) {
          best = x.maxY;
          k = i;
        }
      });
    }
    if (!out[k]) out[k] = r;
  }
  return out;
}

function refTargets(slots: 'main' | 'top' | number[], k: number, slot: SlotInfo, largest: boolean, auto: Classification, lib: LibraryMaterial | undefined): boolean {
  if (Array.isArray(slots)) return slots.includes(k);
  if (slots === 'top') return !!slot.topSlab;
  // a fabric / leather sofa whose raw texture atlas carries stray metalness is still a soft main slot
  const isSoftAuto = /^fabric|^leather/.test(auto.choice);
  const metalSlot = !isSoftAuto && (slot.metalness >= 0.5 || /metal|steel|chrome/.test(auto.choice));
  const metalRef = lib?.class === 'metal' || lib?.class === 'steel';
  if (metalSlot && !metalRef) return false;
  const glassSlot = slot.transmission > 0.3 || (slot.transparent && slot.opacity < 0.75);
  if (glassSlot !== (lib?.class === 'glass')) return false;
  return largest || slot.areaShare >= 0.2;
}

/** the meshes of an item, without nested items (a bed's mattress is its own item) */
function ownMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const walk = (o: THREE.Object3D) => {
    if (o !== root && o.userData.furnitureId) return;
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
    for (const c of o.children) walk(c);
  };
  walk(root);
  return out;
}

/** surface area of a mesh in item space */
function meshArea(mesh: THREE.Mesh, inv: THREE.Matrix4): number {
  const g = mesh.geometry;
  const p = g.getAttribute('position');
  const idx = g.index;
  const m = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const count = idx ? idx.count : p.count;
  let area = 0;
  // every 4th triangle is plenty for a share
  const stride = count > 30000 ? 12 : 3;
  for (let i = 0; i + 2 < count; i += stride) {
    a.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(m);
    b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(m);
    c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(m);
    area += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return area * (stride / 3);
}

/**
 * Is this a texture atlas (each surface its own place in 0..1), so a bake can
 * write object space detail into it? Tiling textures (UVs far outside 0..1)
 * and heavily overlapping layouts are not.
 */
export function atlasLayout(meshes: THREE.Mesh[]): boolean {
  let uvArea = 0;
  let outside = 0;
  let n = 0;
  for (const mesh of meshes) {
    const uv = mesh.geometry.getAttribute('uv');
    if (!uv) return false;
    const idx = mesh.geometry.index;
    const count = idx ? idx.count : uv.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = idx ? idx.getX(i) : i;
      const ib = idx ? idx.getX(i + 1) : i + 1;
      const ic = idx ? idx.getX(i + 2) : i + 2;
      const ax = uv.getX(ia), ay = uv.getY(ia), bx = uv.getX(ib), by = uv.getY(ib), cx = uv.getX(ic), cy = uv.getY(ic);
      uvArea += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
      for (const v of [ax, ay, bx, by, cx, cy]) if (v < -0.02 || v > 1.02) outside++;
      n += 6;
    }
  }
  return n > 0 && outside / n < 0.02 && uvArea < 1.6;
}

/**
 * Shared tiled maps store variation around a mid value, so that the material
 * factor sets the level: colour = factor × map, roughness = factor × map.g.
 * The colour map is linear k / COLOR_SCALE (k = 1 is the original colour), the
 * roughness map is ROUGH_MID × the relative variation.
 */
const COLOR_SCALE = 2;

const isSoft = (lib: LibraryMaterial) => lib.class === 'fabric' || lib.class === 'leather';
const pullsRoughness = (lib: LibraryMaterial) =>
  isSoft(lib) || lib.class === 'painted' || lib.class === 'plastic' || lib.class === 'wood' || lib.class === 'veneer' || lib.class === 'ceramic' || lib.class === 'stone';
const ROUGH_MID = 0.5;

/** the library colour map as light / dark variation (k around 1, linear), capped at 512 px */
function colorVariation(maps: LoadedMaps, amount: number): HTMLCanvasElement {
  const img = maps.color;
  const c = document.createElement('canvas');
  c.width = Math.min(img.width, 512);
  c.height = Math.min(img.height, 512);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    lut[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  const enc = (v: number) => {
    v = Math.min(1, Math.max(0, v));
    return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  };
  for (let i = 0; i < px.length; i += 4) {
    const l = 0.2126 * lut[px[i]] + 0.7152 * lut[px[i + 1]] + 0.0722 * lut[px[i + 2]];
    const k = 1 + (Math.min(COLOR_SCALE, Math.max(0.3, l / maps.colorMean)) - 1) * amount;
    px[i] = px[i + 1] = px[i + 2] = enc(k / COLOR_SCALE);
    px[i + 3] = 255;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

/** the library roughness map as relative variation around ROUGH_MID (green channel), capped at 512 px */
function roughnessVariation(maps: LoadedMaps, range: [number, number], amount: number): HTMLCanvasElement {
  const img = maps.roughness;
  const c = document.createElement('canvas');
  c.width = Math.min(img.width, 512);
  c.height = Math.min(img.height, 512);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  const mid = (range[0] + range[1]) / 2;
  const half = (range[1] - range[0]) / 2;
  for (let i = 0; i < px.length; i += 4) {
    const rn = Math.min(1, Math.max(0, 0.5 + (px[i + 1] / 255 - maps.roughMean) / (4 * maps.roughStd)));
    const rel = 1 + ((rn - 0.5) * 2 * half * amount) / Math.max(mid, 0.05);
    const v = Math.round(255 * Math.min(1, Math.max(0, ROUGH_MID * rel)));
    px[i] = px[i + 1] = px[i + 2] = v;
    px[i + 3] = 255;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}
