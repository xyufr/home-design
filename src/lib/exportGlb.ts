import * as THREE from 'three';
import { t } from '../i18n';

/**
 * Export of the 3D view as a binary glTF (.glb): walls, floors, openings and
 * furniture, including loaded models and their textures. Viewer3D registers
 * its live three.js scene here while it is mounted.
 *
 * Left out: anything tagged `userData={NO_EXPORT}` (ground and grid, floor-plan
 * image, room highlight, selection boxes, gizmos, drag previews), lines (drei
 * <Edges>), lights and cameras. Walls are exported solid and full height,
 * whatever the on-screen 前方墙体 mode (transparent / lowered) shows.
 */
export const NO_EXPORT = { noExport: true };

let liveScene: THREE.Scene | null = null;
let liveCamera: THREE.Camera | null = null;

/** Viewer3D's scene and camera while it is mounted (also used by Render Studio) */
export function setLiveView(scene: THREE.Scene | null, camera: THREE.Camera | null = null) {
  liveScene = scene;
  liveCamera = camera;
}

export const getLiveView = () => (liveScene ? { scene: liveScene, camera: liveCamera } : null);

export const canExportGlb = () => liveScene != null;

function isHelper(o: THREE.Object3D): boolean {
  if (o.userData.noExport) return true;
  if ((o as THREE.Line).isLine || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) return true;
  if ((o as THREE.Light).isLight || (o as THREE.Camera).isCamera) return true;
  const mat = (o as THREE.Mesh).material;
  const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
  // drei <Edges> are LineSegments2 meshes drawn with a shader; invisible hit areas have opacity 0
  return mats.some((m) => (m as THREE.ShaderMaterial).isShaderMaterial || (m.transparent && m.opacity === 0));
}

/** undo the on-screen cutaway of a wall: full height, opaque, openings shown */
function solidWall(wall: THREE.Object3D) {
  wall.scale.y = 1;
  for (const part of wall.children) part.visible = true;
  wall.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || o.parent !== wall.children[0]) return;
    const m = (mesh.material as THREE.Material).clone();
    m.transparent = false;
    m.opacity = 1;
    m.depthWrite = true;
    mesh.material = m;
  });
}

/**
 * keep a wall as the 3D view shows it: a lowered wall stays low, a wall faded
 * out to look inside is left out; its material is copied, so the view's
 * per-frame fading no longer reaches it
 */
function wallAsShown(wall: THREE.Object3D): boolean {
  const [segs, openings] = wall.children;
  const lowered = wall.scale.y < 0.6;
  if (!lowered && openings && !openings.visible) return false; // auto-faded
  segs?.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) mesh.material = (mesh.material as THREE.Material).clone();
  });
  return true;
}

export interface CopyOptions {
  /** 'solid' (default): every wall full height and opaque; 'view': walls as the 3D view cuts them away */
  walls?: 'solid' | 'view';
}

/** a copy of the scene without on-screen helpers (geometry and textures are shared, not copied) */
export function exportableCopy(scene: THREE.Object3D, opts: CopyOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = 'room';
  for (const child of scene.children) if (!isHelper(child)) root.add(child.clone(true));
  const hidden: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (!o.userData.wallId) return;
    if (opts.walls === 'view') {
      if (!wallAsShown(o)) hidden.push(o);
    } else solidWall(o);
  });
  for (const o of hidden) o.removeFromParent();
  const drop: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o !== root && (isHelper(o) || !o.visible)) drop.push(o);
  });
  for (const o of drop) o.removeFromParent();
  return root;
}

export async function exportSceneGlb(name: string): Promise<void> {
  if (!liveScene) throw new Error(t('glb.open3d'));
  const root = exportableCopy(liveScene);
  // WebP textures (imported models) are written as PNG, so Blender and other tools
  // without EXT_texture_webp import them; restored afterwards
  const webp: THREE.Texture[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const v of Object.values(m)) {
        const t = v as THREE.Texture;
        if (t?.isTexture && t.userData.mimeType === 'image/webp') webp.push(t);
      }
    }
  });
  for (const t of webp) t.userData.mimeType = 'image/png';
  let glb: ArrayBuffer;
  try {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    glb = (await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true, maxTextureSize: 2048 })) as ArrayBuffer;
  } finally {
    for (const t of webp) t.userData.mimeType = 'image/webp';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
  a.download = `${name.replace(/[^\w\u00c0-\u024f一-鿿-]+/g, '_') || 'scene'}.glb`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
