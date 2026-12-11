import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ApplianceDef, ApplianceKind } from './appliances';
import { floorDef, floorDetailMaps, floorTexture } from './floorMaterials';
import { preloadFurnitureMaterials } from './furnitureMaterials';
import { buildSofaSceneGroup } from './sofaGeometry';

/**
 * Standalone 3D Studio Thumbnail Renderer & Framing Engine.
 *
 * Uses an isolated THREE.Scene, THREE.OrthographicCamera, RoomEnvironment IBL,
 * and unified 3-point photography studio lighting so every catalogue card
 * (furniture, appliances, doors & windows, and floor finishes) is rendered
 * directly from its real 3D model and PBR materials.
 */

export interface ThumbnailRenderOptions {
  /** Output resolution in pixels (square, default 512) */
  size?: number;
  /** WebP quality 0–1 (default 0.9) */
  quality?: number;
  /** Studio backdrop colour (default '#f4f3ef') */
  background?: string;
  /** Horizontal 3/4 angle in degrees (default -36°) */
  azimuthDeg?: number;
  /** Vertical elevation angle in degrees (default 23°) */
  elevationDeg?: number;
  /** Extra breathing margin around the projected bounding box (default 0.13) */
  padding?: number;
  /** Hide floor shadow catcher (used for wall-mounted items and floor slabs) */
  hideFloorShadow?: boolean;
}

export const STUDIO_BG = '#f4f3ef';

const WALL_MOUNTED_KINDS = new Set<ApplianceKind>([
  'pictureFrame',
  'wallMirror',
  'bathMirrorRound',
  'bathMirrorLed',
  'bathMirrorArch',
  'mirrorCabinet',
  'showerRail',
  'wallSpot',
  'wallClock',
  'galleryFrames',
  'macrame',
  'wallBaskets',
  'wallLamp',
  'decorShelf',
  'wallPlant',
  'wallCabinet',
  'wallShelves',
  'tvWall',
  'ac',
  'radiator',
  'hood',
  'pendantLamp',
]);

const FLAT_TOP_KINDS = new Set<ApplianceKind>(['rug', 'roundRug', 'cooktop', 'robot', 'kitchenSink', 'kitchenSinkDouble']);

const TALL_NARROW_KINDS = new Set<ApplianceKind>([
  'floorLamp',
  'arcLamp',
  'floorMirror',
  'acTower',
  'waterHeater',
  'snakePlant',
  'fiddleFig',
  'coatRack',
  'displayCabinet',
  'bunkBed',
  'bookcaseCube',
  'wineCabinet',
  'ladderShelf',
  'catTree',
  'loftBed',
  'canopyBed',
  'garmentRack',
  'roomDivider',
  'hangingChair',
  'plantStand',
  'cornerShelf',
  'playTent',
  'towerFan',
  'airPurifier',
  'blender',
  'soapDispenser',
  'pantryCabinet',
  'easelStand',
  'aquariumStand',
]);

/** Optimal 3/4 studio camera preset tailored to an appliance/furniture item's shape. */
export function cameraPresetForAppliance(def: ApplianceDef): ThumbnailRenderOptions {
  if (def.group === 'fBed' && !TALL_NARROW_KINDS.has(def.kind)) {
    return { azimuthDeg: -32, elevationDeg: 31, padding: 0.14 };
  }
  if (FLAT_TOP_KINDS.has(def.kind)) {
    return { azimuthDeg: -26, elevationDeg: 44, padding: 0.12 };
  }
  if (WALL_MOUNTED_KINDS.has(def.kind)) {
    return { azimuthDeg: -18, elevationDeg: 10, padding: 0.14, hideFloorShadow: true };
  }
  if (TALL_NARROW_KINDS.has(def.kind)) {
    return { azimuthDeg: -34, elevationDeg: 18, padding: 0.12 };
  }
  if (def.kind === 'sofa' || def.kind === 'cornerSofa' || def.kind === 'armchair') {
    return { azimuthDeg: -38, elevationDeg: 23, padding: 0.12 };
  }
  return { azimuthDeg: -35, elevationDeg: 22, padding: 0.13 };
}

/**
 * Fits an OrthographicCamera and key-light shadow frustum tightly around
 * `targetObj`'s exact 3D bounding box (excluding `noExport` decals) so the
 * model fills the square frame cleanly without clipping.
 */
export function fitStudioCameraAndShadow(
  camera: THREE.OrthographicCamera,
  keyLight: THREE.DirectionalLight,
  shadowPlane: THREE.Mesh | null,
  targetObj: THREE.Object3D,
  opts: ThumbnailRenderOptions = {},
) {
  const azimuthDeg = opts.azimuthDeg ?? -36;
  const elevationDeg = opts.elevationDeg ?? 23;
  const padding = opts.padding ?? 0.13;

  const box = new THREE.Box3();
  targetObj.updateWorldMatrix(true, true);
  targetObj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible || m.userData.noExport) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    if (m.geometry.boundingBox && Number.isFinite(m.geometry.boundingBox.min.x)) {
      const mb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld);
      box.union(mb);
    }
  });
  if (box.isEmpty()) box.setFromObject(targetObj);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  }

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(0.35, size.length() * 0.5);

  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  ).normalize();

  const dist = radius * 4.5 + 2;
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.up.set(0, 1, 0);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);

  // Project the actual vertex cloud. Projecting the corners of a single
  // enclosing world box wastes much of the frame on slender and L-shaped pieces.
  const projected = new THREE.Box3();
  const point = new THREE.Vector3();
  const modelView = new THREE.Matrix4();
  targetObj.traverseVisible((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.noExport) return;
    modelView.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const positions = mesh.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      projected.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(modelView));
    }
  });
  if (projected.isEmpty()) projected.copy(box).applyMatrix4(camera.matrixWorldInverse);
  const { x: minU, y: minV } = projected.min;
  const { x: maxU, y: maxV } = projected.max;

  const spanU = Math.max(0.05, maxU - minU);
  const spanV = Math.max(0.05, maxV - minV);
  const half = Math.max(spanU, spanV) * 0.5 * (1 + padding);
  const midU = (minU + maxU) * 0.5;
  const midV = (minV + maxV) * 0.5 - (opts.hideFloorShadow ? 0 : half * 0.035);

  camera.left = midU - half;
  camera.right = midU + half;
  camera.top = midV + half;
  camera.bottom = midV - half;
  camera.near = 0.05;
  camera.far = dist + radius * 4;
  camera.updateProjectionMatrix();

  if (shadowPlane) {
    shadowPlane.visible = !opts.hideFloorShadow;
    shadowPlane.position.y = box.min.y - 0.001;
  }

  const sHalf = Math.max(size.x, size.z, size.y) * 1.15 + 0.5;
  keyLight.target.position.copy(center);
  keyLight.target.updateMatrixWorld();
  keyLight.position.set(center.x + sHalf * 0.94, center.y + sHalf * 2.15, center.z + sHalf * 0.74);
  const sc = keyLight.shadow.camera;
  sc.left = -sHalf;
  sc.right = sHalf;
  sc.top = sHalf;
  sc.bottom = -sHalf;
  sc.near = 0.2;
  sc.far = sHalf * 8;
  sc.updateProjectionMatrix();
}

/**
 * Builds a 3D beveled architectural floor sample slab using the exact PBR
 * colour, normal, and roughness maps from `floorMaterials.ts`.
 */
export function buildFloorSampleTile(id: string): { group: THREE.Group; dispose: () => void } {
  const def = floorDef(id);
  const slabW = 0.85;
  const slabH = 0.045;
  const rep = Math.max(0.45, Math.min(1.6, 0.85 / def.size));

  const colorMap = floorTexture(def.id).clone();
  colorMap.repeat.set(rep, rep);
  colorMap.needsUpdate = true;

  const detail = floorDetailMaps(def.id);
  const normalMap = detail.normalMap.clone();
  normalMap.repeat.set(rep, rep);
  normalMap.needsUpdate = true;

  const roughnessMap = detail.roughnessMap.clone();
  roughnessMap.repeat.set(rep, rep);
  roughnessMap.needsUpdate = true;

  const topMat = new THREE.MeshStandardMaterial({
    map: colorMap,
    normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap,
    roughness: 1,
    metalness: 0.02,
  });
  const sideMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(def.color).multiplyScalar(0.68),
    roughness: 0.72,
    metalness: 0.0,
  });

  const geo = new THREE.BoxGeometry(slabW, slabH, slabW);
  const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  mesh.position.y = slabH / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  const group = new THREE.Group();
  group.add(mesh);

  const dispose = () => {
    geo.dispose();
    topMat.dispose();
    sideMat.dispose();
    colorMap.dispose();
    normalMap.dispose();
    roughnessMap.dispose();
  };
  return { group, dispose };
}

/**
 * Standalone offscreen WebGL FurnitureThumbnailRenderer (for programmatic / headless rendering).
 */
export class FurnitureThumbnailRenderer {
  private readonly size: number;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly shadowPlane: THREE.Mesh;
  private readonly envRT: THREE.WebGLRenderTarget;

  constructor(opts: Pick<ThumbnailRenderOptions, 'size' | 'background'> = {}) {
    this.size = opts.size ?? 512;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.size, this.size, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(opts.background ?? STUDIO_BG);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRT = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.34;
    roomEnv.dispose();
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#dcd6cc', 0.88));

    this.keyLight = new THREE.DirectionalLight('#fffaf2', 1.65);
    this.keyLight.position.set(2.2, 6.2, 2.8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.015;
    this.keyLight.shadow.radius = 6;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    const fillLight = new THREE.DirectionalLight('#edf2fa', 0.62);
    fillLight.position.set(-4.0, 3.2, 2.8);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight('#ffffff', 0.48);
    rimLight.position.set(-1.5, 3.8, -4.5);
    this.scene.add(rimLight);

    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.ShadowMaterial({ opacity: 0.1 }),
    );
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = 0;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 40);
  }

  async prepare(): Promise<void> {
    await preloadFurnitureMaterials();
  }

  renderObjectDataUrl(obj: THREE.Object3D, opts: ThumbnailRenderOptions = {}): string {
    if (opts.background) {
      this.scene.background = new THREE.Color(opts.background);
    }
    this.scene.add(obj);
    try {
      fitStudioCameraAndShadow(this.camera, this.keyLight, this.shadowPlane, obj, opts);
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL('image/webp', opts.quality ?? 0.9);
    } finally {
      this.scene.remove(obj);
    }
  }

  renderFurnitureDataUrl(def: ApplianceDef, opts: ThumbnailRenderOptions = {}): string {
    if (def.kind !== 'sofa' && def.kind !== 'cornerSofa' && def.kind !== 'armchair') {
      throw new Error(`Direct renderFurnitureDataUrl supports sofas; use the R3F batch renderer for ${def.kind}`);
    }
    const { group, dispose } = buildSofaSceneGroup({
      kind: def.kind,
      dims: def.dims,
      color: def.color,
      chaise: 'right',
      includeContactShadow: true,
    });
    try {
      return this.renderObjectDataUrl(group, { ...cameraPresetForAppliance(def), ...opts });
    } finally {
      dispose();
    }
  }

  dispose() {
    this.shadowPlane.geometry.dispose();
    (this.shadowPlane.material as THREE.Material).dispose();
    this.envRT.dispose();
    this.renderer.dispose();
  }
}
