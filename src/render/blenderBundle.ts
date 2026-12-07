import * as THREE from 'three/webgpu';
import { pick } from '../i18n';

/**
 * The Blender bundle: everything needed to re-render a Render Studio view in
 * Blender Cycles on the visitor's own computer. Made entirely in the browser:
 *  - scene.glb        the rendered scene (walls as cut, ceiling when shown,
 *                     furniture with the materials in use: enhanced or original)
 *  - scene.json       camera, sun, ceiling lights, environment, exposure, settings
 *  - render.png       the Render Studio image
 *  - albedo.png, normal.png, depth.png / depth.hdr: raster passes of the same view
 *  - environment.hdr  the HDRI or the generated sky
 *  - render_cycles.py builds the scene in Blender and renders it with Cycles
 * Coordinates: three.js is Y-up, Blender Z-up; the glTF importer maps
 * (x, y, z) → (x, −z, y), and scene.json gives both.
 */

export interface BundleCamera {
  /** three.js world matrix, column-major */
  matrix: number[];
  /** Blender world matrix, row-major 4×4 */
  blenderMatrix: number[][];
  /** vertical field of view, degrees */
  fovY: number;
  aspect: number;
  near: number;
  far: number;
}

export interface BundleSceneJson {
  generator: string;
  version: 1;
  units: 'metres';
  resolution: { width: number; height: number };
  camera: BundleCamera;
  sun: {
    enabled: boolean;
    /** unit vector towards the sun, Blender coordinates */
    direction: [number, number, number];
    /** irradiance, W/m² in Blender terms (three.js DirectionalLight intensity) */
    strength: number;
    /** linear RGB */
    color: [number, number, number];
    /** apparent diameter, degrees */
    angle: number;
  };
  lights: {
    /** Blender coordinates, metres */
    position: [number, number, number];
    /** disc diameter, metres */
    size: number;
    /** watts (Blender area light power) */
    power: number;
    color: [number, number, number];
  }[];
  environment: {
    kind: 'hdri' | 'sky' | 'custom' | 'none';
    id: string;
    file: string | null;
    strength: number;
    /** rotation about the up axis, degrees (three.js convention: +Y) */
    rotation: number;
    showBackground: boolean;
  };
  exposure: {
    /** linear multiplier in use (metered in photo mode) */
    multiplier: number;
    /** Blender view exposure, stops */
    stops: number;
  };
  toneMapping: string;
  whiteBalance: { kelvin: number; tint: number };
  cycles: { samples: number; bounces: number; denoise: boolean };
  ground: boolean;
  passes: Record<string, string>;
  materials: { mode: string; strength: number; normalStrength: number; roughnessOffset: number };
}

/** three.js Y-up → Blender Z-up (what the glTF importer does) */
export const toBlender = (v: THREE.Vector3): [number, number, number] => [v.x, -v.z, v.y];

/** a three.js world matrix as Blender's (row-major), axis-converted */
export function blenderMatrix(m: THREE.Matrix4): number[][] {
  const c = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  const b = c.multiply(m);
  const e = b.elements;
  return [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((col) => round(e[col * 4 + r])));
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * Radiance .hdr (RGBE, uncompressed scanlines) from linear RGBA floats.
 * `bottomUp`: row 0 of `data` is the bottom of the image (WebGL, DataTextures).
 */
export function encodeRgbe(data: Float32Array | Uint16Array, width: number, height: number, bottomUp: boolean, half = false): Uint8Array {
  const header = new TextEncoder().encode(`#?RADIANCE\n# DIY Room Planner\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);
  const out = new Uint8Array(header.length + width * height * 4);
  out.set(header);
  const read = half ? (i: number) => THREE.DataUtils.fromHalfFloat((data as Uint16Array)[i]) : (i: number) => (data as Float32Array)[i];
  let o = header.length;
  for (let y = 0; y < height; y++) {
    const row = bottomUp ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const i = (row * width + x) * 4;
      const r = Math.max(0, read(i)), g = Math.max(0, read(i + 1)), b = Math.max(0, read(i + 2));
      const v = Math.max(r, g, b);
      if (!(v > 1e-32) || !Number.isFinite(v)) {
        out[o++] = 0; out[o++] = 0; out[o++] = 0; out[o++] = 0;
        continue;
      }
      const e = Math.ceil(Math.log2(v) + 1e-9);
      const s = 256 / 2 ** e;
      out[o++] = Math.min(255, Math.floor(r * s));
      out[o++] = Math.min(255, Math.floor(g * s));
      out[o++] = Math.min(255, Math.floor(b * s));
      out[o++] = e + 128;
    }
  }
  return out;
}

/** 8-bit PNG from RGBA floats through `map` (value → 0..1 per channel) */
export async function floatToPng(data: Float32Array, width: number, height: number, bottomUp: boolean, map: (r: number, g: number, b: number, a: number) => [number, number, number, number]): Promise<Uint8Array> {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const px = img.data;
  for (let y = 0; y < height; y++) {
    const row = bottomUp ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const i = (row * width + x) * 4;
      const o = (y * width + x) * 4;
      const v = map(data[i], data[i + 1], data[i + 2], data[i + 3]);
      px[o] = Math.round(255 * Math.min(1, Math.max(0, v[0])));
      px[o + 1] = Math.round(255 * Math.min(1, Math.max(0, v[1])));
      px[o + 2] = Math.round(255 * Math.min(1, Math.max(0, v[2])));
      px[o + 3] = Math.round(255 * Math.min(1, Math.max(0, v[3])));
    }
  }
  ctx.putImageData(img, 0, 0);
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
}

export const linearToSrgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/**
 * glTF limits material factors to 0..1. The engine's shared tiling maps carry
 * variation around a mid value and put the level in the factor (colour and
 * roughness factors above 1): for export, the factor is multiplied into a copy
 * of the map instead. Returns the material to export (`m` itself when fine).
 */
export function flattenFactors(m: THREE.Material, cache: Map<string, THREE.Texture>): THREE.Material {
  const s = m as THREE.MeshStandardMaterial;
  if (!s.isMeshStandardMaterial) return m;
  const colorOver = s.map && Math.max(s.color.r, s.color.g, s.color.b) > 1;
  const roughOver = s.roughnessMap && s.roughness > 1;
  if (!colorOver && !roughOver) return m;
  const out = s.clone();
  if (colorOver) {
    const key = `${s.map!.uuid}|c|${s.color.getHexString()}|${s.color.r},${s.color.g},${s.color.b}`;
    out.map = cache.get(key) ?? scaled(s.map!, [s.color.r, s.color.g, s.color.b], true, cache, key);
    out.color.set(1, 1, 1);
  }
  if (roughOver) {
    const key = `${s.roughnessMap!.uuid}|r|${s.roughness}`;
    out.roughnessMap = cache.get(key) ?? scaled(s.roughnessMap!, [s.roughness, s.roughness, s.roughness], false, cache, key);
    // metalness shares the ORM texture in glTF: the scaled copy keeps blue as it was
    if (out.metalnessMap === s.roughnessMap) out.metalnessMap = out.roughnessMap;
    out.roughness = 1;
  }
  return out;
}

function scaled(t: THREE.Texture, k: [number, number, number], srgb: boolean, cache: Map<string, THREE.Texture>, key: string): THREE.Texture {
  const img = t.image as CanvasImageSource & { width: number; height: number };
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const px = d.data;
  const dec = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const lut = [0, 1, 2].map((ch) => {
    const l = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const v = srgb ? linearToSrgb(Math.min(1, dec(i / 255) * k[ch])) : Math.min(1, (i / 255) * k[ch]);
      l[i] = Math.round(255 * v);
    }
    return l;
  });
  for (let i = 0; i < px.length; i += 4) {
    if (srgb) {
      px[i] = lut[0][px[i]];
      px[i + 1] = lut[1][px[i + 1]];
      px[i + 2] = lut[2][px[i + 2]];
    } else px[i + 1] = lut[1][px[i + 1]];
  }
  ctx.putImageData(d, 0, 0);
  const out = t.clone();
  out.source = new THREE.Source(c);
  out.userData = { ...t.userData, mimeType: 'image/png' };
  out.needsUpdate = true;
  cache.set(key, out);
  return out;
}

export function readme(json: BundleSceneJson): string {
  const en = `# Blender scene bundle

Generated in the browser by the DIY Room Planner Render Studio, without any cloud service.

## Files

| File | Contents |
| --- | --- |
| scene.glb | The rendered scene: walls (as cut), doors and windows, floor, furniture with ${json.materials.mode === 'original' ? 'original' : 'enhanced'} materials, and the ceiling when shown |
| scene.json | Camera, sun, ceiling lights, environment map, exposure and render settings (in both three.js and Blender coordinates) |
| render.png | The image output by the Render Studio |
| albedo.png | Albedo (unlit surface color, sRGB) |
| normal.png | World-space normals in Blender coordinates (Z up), encoded as 0.5 + 0.5·n |
| depth.hdr / depth.png | Camera depth (distance along the view direction, meters); the PNG is a preview, near white and far black |
| ${json.environment.file ?? '(none)'} | Environment light (HDRI or generated sky) |
| render_cycles.py | Builds this scene in Blender and renders it with Cycles |

## Render with Blender Cycles

Needs Blender 3.6 or newer (4.2+ recommended). In this folder, run:

\`\`\`
blender --background --python render_cycles.py
\`\`\`

The result is written to \`render_cycles.png\`. To open it in the Blender UI: Scripting workspace → open render_cycles.py → Run Script.
Add \`-- --no-render\` to build the scene without rendering:

\`\`\`
blender --python render_cycles.py -- --no-render
\`\`\`

Other options: \`--samples N\`, \`--gpu\` (render on the GPU), \`--output path\`.

## Notes

- Coordinates: three.js is Y-up, Blender is Z-up; the glTF importer converts (x, y, z) → (x, −z, y).
- Units: meters. Resolution ${json.resolution.width}×${json.resolution.height}.
- Light intensity: sun strength = DirectionalLight intensity (W/m²); ceiling lights are disk area lights with power = π·L·A.
- Tone mapping: Blender has no ACES, so AgX / Filmic is used and the image looks slightly different from the browser render.
- Material textures come from Poly Haven and ambientCG (CC0); the original IKEA model files are not modified.
`;
  const zh = `# Blender 场景包 · Blender scene bundle

由 DIY Room Planner 的渲染工作室在浏览器中生成，未经过任何云端服务。

## 文件

| 文件 | 内容 |
| --- | --- |
| scene.glb | 渲染的场景：墙体（按剖切）、门窗、地板、${json.materials.mode === 'original' ? '原始' : '增强'}材质的家具、显示时的天花板 |
| scene.json | 相机、太阳、吸顶灯、环境贴图、曝光、渲染设置（同时给出 three.js 与 Blender 坐标） |
| render.png | 渲染工作室输出的图片 |
| albedo.png | 反照率（无光照的表面颜色，sRGB） |
| normal.png | 世界空间法线，Blender 坐标（Z 向上），编码为 0.5 + 0.5·n |
| depth.hdr / depth.png | 相机深度（沿视线方向的距离，米）；PNG 为预览，近处白、远处黑 |
| ${json.environment.file ?? '（无）'} | 环境光（HDRI 或生成的天空） |
| render_cycles.py | 在 Blender 中搭建并用 Cycles 渲染这个场景 |

## 用 Blender Cycles 渲染

需要 Blender 3.6 或更新版本（推荐 4.2+）。在本文件夹中运行：

\`\`\`
blender --background --python render_cycles.py
\`\`\`

结果写入 \`render_cycles.png\`。在 Blender 界面中打开：Scripting 工作区 → 打开 render_cycles.py → 运行脚本；
加上参数 \`-- --no-render\` 只搭建场景不渲染：

\`\`\`
blender --python render_cycles.py -- --no-render
\`\`\`

其他参数：\`--samples N\`、\`--gpu\`（使用 GPU 渲染）、\`--output 路径\`。

## 说明

- 坐标：three.js 为 Y 向上，Blender 为 Z 向上；glTF 导入器自动转换 (x, y, z) → (x, −z, y)。
- 单位：米。分辨率 ${json.resolution.width}×${json.resolution.height}。
- 灯光强度换算：太阳强度 = DirectionalLight 强度（W/m²）；吸顶灯为圆形面光源，功率 = π·L·A。
- 色调映射：Blender 没有 ACES 时使用 AgX / Filmic，画面会与浏览器中的渲染略有不同。
- 材质贴图来自 Poly Haven 与 ambientCG（CC0），IKEA 模型原始文件未被修改。
`;
  return pick(en, zh);
}

/**
 * Builds the scene in Blender from scene.json and renders it with Cycles.
 * Written for Blender 3.6 – 4.x; anything a version lacks is skipped.
 */
export const CYCLES_SCRIPT = String.raw`"""Render a DIY Room Planner scene bundle with Blender Cycles.

    blender --background --python render_cycles.py [-- --samples 512 --gpu --output out.png --no-render]
"""
import json, math, os, sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None):
    if name in argv:
        i = argv.index(name)
        return argv[i + 1] if i + 1 < len(argv) and not argv[i + 1].startswith("--") else True
    return default


with open(os.path.join(HERE, "scene.json"), encoding="utf-8") as f:
    S = json.load(f)

# ------------------------------------------------------------------ clean start
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ------------------------------------------------------------------ geometry
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, "scene.glb"))
for o in bpy.context.selected_objects:
    o.select_set(False)

if S.get("ground"):
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, -0.002))
    ground = bpy.context.active_object
    ground.name = "ground"
    mat = bpy.data.materials.new("ground")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.32, 0.30, 0.27, 1)
    bsdf.inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(mat)

# ------------------------------------------------------------------ camera
cam_data = bpy.data.cameras.new("camera")
cam_data.sensor_fit = "VERTICAL"
cam_data.angle_y = math.radians(S["camera"]["fovY"])
cam_data.clip_start = S["camera"]["near"]
cam_data.clip_end = max(S["camera"]["far"], 100)
cam = bpy.data.objects.new("camera", cam_data)
scene.collection.objects.link(cam)
cam.matrix_world = Matrix(S["camera"]["blenderMatrix"])
scene.camera = cam
scene.render.resolution_x = S["resolution"]["width"]
scene.render.resolution_y = S["resolution"]["height"]
scene.render.resolution_percentage = 100

# ------------------------------------------------------------------ lights
sun = S["sun"]
if sun["enabled"]:
    data = bpy.data.lights.new("sun", "SUN")
    data.energy = sun["strength"]
    data.color = sun["color"]
    data.angle = math.radians(sun["angle"])
    obj = bpy.data.objects.new("sun", data)
    scene.collection.objects.link(obj)
    # a sun light shines along its local -Z
    obj.rotation_euler = Vector(sun["direction"]).to_track_quat("Z", "Y").to_euler()

for i, l in enumerate(S["lights"]):
    data = bpy.data.lights.new(f"ceiling_light_{i}", "AREA")
    data.shape = "DISK"
    data.size = l["size"]
    data.energy = l["power"]
    data.color = l["color"]
    obj = bpy.data.objects.new(f"ceiling_light_{i}", data)
    obj.location = l["position"]  # facing down: the default orientation
    scene.collection.objects.link(obj)

# ------------------------------------------------------------------ world
env = S["environment"]
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
nodes.clear()
out = nodes.new("ShaderNodeOutputWorld")
bg = nodes.new("ShaderNodeBackground")
bg.inputs["Strength"].default_value = env["strength"]
links.new(bg.outputs["Background"], out.inputs["Surface"])
if env["file"] and os.path.exists(os.path.join(HERE, env["file"])):
    tex = nodes.new("ShaderNodeTexEnvironment")
    tex.image = bpy.data.images.load(os.path.join(HERE, env["file"]))
    coord = nodes.new("ShaderNodeTexCoord")
    mapping = nodes.new("ShaderNodeMapping")
    # three.js rotates the environment about +Y; that is +Z in Blender
    mapping.inputs["Rotation"].default_value = (0, 0, math.radians(env["rotation"]))
    links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
    links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    links.new(tex.outputs["Color"], bg.inputs["Color"])
else:
    bg.inputs["Color"].default_value = (0.6, 0.7, 0.85, 1)
if not env.get("showBackground", True):
    # light from the environment, a neutral backdrop for the camera
    mix = nodes.new("ShaderNodeMixShader")
    path = nodes.new("ShaderNodeLightPath")
    flat = nodes.new("ShaderNodeBackground")
    flat.inputs["Color"].default_value = (0.9, 0.9, 0.9, 1)
    links.new(path.outputs["Is Camera Ray"], mix.inputs["Fac"])
    links.new(bg.outputs["Background"], mix.inputs[1])
    links.new(flat.outputs["Background"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])

# ------------------------------------------------------------------ Cycles
scene.render.engine = "CYCLES"
cy = scene.cycles
cy.samples = int(arg("--samples", S["cycles"]["samples"]))
cy.max_bounces = S["cycles"]["bounces"]
cy.use_denoising = bool(S["cycles"]["denoise"])
if arg("--gpu"):
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try:
                prefs.compute_device_type = kind
                break
            except TypeError:
                continue
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        cy.device = "GPU"
    except Exception as e:  # no GPU: stay on the CPU
        print("GPU rendering not available:", e)

view = scene.view_settings
wanted = {"aces": ["AgX", "Filmic"], "agx": ["AgX", "Filmic"], "neutral": ["Khronos PBR Neutral", "AgX", "Standard"]}
for name in wanted.get(S["toneMapping"], ["AgX", "Filmic"]):
    try:
        view.view_transform = name
        break
    except TypeError:
        continue
view.exposure = S["exposure"]["stops"]
wb = S["whiteBalance"]
if hasattr(view, "use_white_balance") and (wb["kelvin"] != 6500 or wb["tint"] != 0):
    view.use_white_balance = True
    view.white_balance_temperature = wb["kelvin"]
    view.white_balance_tint = wb["tint"]

scene.render.image_settings.file_format = "PNG"
scene.render.filepath = arg("--output", os.path.join(HERE, "render_cycles.png"))

if not arg("--no-render"):
    bpy.ops.render.render(write_still=True)
    print("written", scene.render.filepath)
`;
