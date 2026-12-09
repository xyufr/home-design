/**
 * ComfyUI "AI 实拍化" export: an API-format workflow (POST /prompt) that
 * re-renders the studio image photo-real while ControlNet Depth + Canny hold
 * the room's geometry and IP-Adapter carries the reference photos' materials
 * and light. ComfyUI is optional and runs on the user's own machine or a free
 * Colab GPU: nothing here uses a paid service.
 *
 * Layout safety: the workflow starts from the render itself (img2img, low
 * denoise), with strong structure control, a negative prompt against added /
 * removed furniture, and the run script checks the result's edges against the
 * Canny map. Results are separate files: they never replace the 3D scene.
 */
export type ComfyPreset = 'sd15' | 'sdxl';

export interface ComfyOptions {
  preset: ComfyPreset;
  prompt: string;
  negative: string;
  /** img2img denoise: 0.25 – 0.6; higher changes more */
  denoise: number;
  depthStrength: number;
  cannyStrength: number;
  ipAdapterWeight: number;
  steps: number;
  cfg: number;
  seed: number;
  width: number;
  height: number;
  /** file names of the reference photos in the bundle (input folder) */
  references: string[];
}

export const PRESETS: Record<ComfyPreset, { label: string; ckpt: string; depth: string; canny: string; ipPreset: string; weightType: string; size: [number, number] }> = {
  sd15: {
    get label() { return pick('SD 1.5 (works on a free Colab T4)', 'SD 1.5（Colab 免费 T4 可用）', 'SD 1.5 (fonctionne sur un T4 Colab gratuit)'); },
    ckpt: 'v1-5-pruned-emaonly.safetensors',
    depth: 'control_v11f1p_sd15_depth.pth',
    canny: 'control_v11p_sd15_canny.pth',
    ipPreset: 'PLUS (high strength)',
    weightType: 'linear',
    size: [1024, 576],
  },
  sdxl: {
    get label() { return pick('SDXL (needs ≥ 12 GB VRAM)', 'SDXL（需要 ≥ 12 GB 显存）', 'SDXL (nécessite ≥ 12 Go de VRAM)'); },
    ckpt: 'sd_xl_base_1.0.safetensors',
    depth: 'diffusers_xl_depth_full.safetensors',
    canny: 'diffusers_xl_canny_full.safetensors',
    ipPreset: 'PLUS (high strength)',
    weightType: 'style transfer',
    size: [1344, 768],
  },
};

export const DEFAULT_PROMPT = 'professional interior photograph, real photo, natural daylight, realistic materials, soft shadows, global illumination, 35mm lens, high detail, same room, same furniture, same layout';
export const DEFAULT_NEGATIVE = 'cartoon, 3d render, cgi, illustration, extra furniture, missing furniture, moved furniture, different layout, different room, people, text, watermark, blurry, distorted geometry, warped lines';

export function defaultComfyOptions(references: string[], preset: ComfyPreset = 'sd15'): ComfyOptions {
  const p = PRESETS[preset];
  return { preset, prompt: DEFAULT_PROMPT, negative: DEFAULT_NEGATIVE, denoise: 0.4, depthStrength: 0.9, cannyStrength: 0.7, ipAdapterWeight: 0.6, steps: 28, cfg: 5.5, seed: 20261207, width: p.size[0], height: p.size[1], references };
}

type Node = { class_type: string; inputs: Record<string, unknown>; _meta?: { title: string } };

/** ComfyUI API-format workflow (the body of POST /prompt under "prompt") */
export function buildWorkflow(o: ComfyOptions, files = { rgb: 'rgb.png', depth: 'depth.png', canny: 'canny.png' }): Record<string, Node> {
  const p = PRESETS[o.preset];
  const wf: Record<string, Node> = {};
  let n = 0;
  const add = (class_type: string, inputs: Record<string, unknown>, title: string) => {
    const id = String(++n);
    wf[id] = { class_type, inputs, _meta: { title } };
    return id;
  };
  const ckpt = add('CheckpointLoaderSimple', { ckpt_name: p.ckpt }, pick('Model', '模型', 'Modèle'));
  const pos = add('CLIPTextEncode', { text: o.prompt, clip: [ckpt, 1] }, pick('Positive prompt', '正向提示词', 'Prompt positif'));
  const neg = add('CLIPTextEncode', { text: o.negative, clip: [ckpt, 1] }, pick('Negative prompt (no layout changes)', '反向提示词（禁止改动布局）', 'Prompt négatif (aucun changement d’agencement)'));
  const rgb = add('LoadImage', { image: files.rgb }, 'Source Render（RGB）');
  const scaled = add('ImageScale', { image: [rgb, 0], upscale_method: 'lanczos', width: o.width, height: o.height, crop: 'disabled' }, pick('Scale to model size', '缩放到模型尺寸', 'Mise à l’échelle du modèle'));
  const depth = add('LoadImage', { image: files.depth }, 'Depth Map');
  const canny = add('LoadImage', { image: files.canny }, 'Canny Map');
  const cnDepth = add('ControlNetLoader', { control_net_name: p.depth }, 'ControlNet Depth');
  const cnCanny = add('ControlNetLoader', { control_net_name: p.canny }, 'ControlNet Canny');
  const apply1 = add('ControlNetApplyAdvanced', { positive: [pos, 0], negative: [neg, 0], control_net: [cnDepth, 0], image: [depth, 0], strength: o.depthStrength, start_percent: 0, end_percent: 1 }, pick('Lock room structure (Depth)', '锁定空间结构（Depth）', 'Verrouiller la structure de la pièce (Depth)'));
  const apply2 = add('ControlNetApplyAdvanced', { positive: [apply1, 0], negative: [apply1, 1], control_net: [cnCanny, 0], image: [canny, 0], strength: o.cannyStrength, start_percent: 0, end_percent: 0.85 }, pick('Lock furniture outlines (Canny)', '锁定家具轮廓（Canny）', 'Verrouiller les contours des meubles (Canny)'));
  let model: [string, number] = [ckpt, 0];
  if (o.references.length) {
    let refImage: [string, number] = [add('LoadImage', { image: o.references[0] }, pick('Reference photo 1', '参考照片 1', 'Photo de référence 1')), 0];
    o.references.slice(1, 4).forEach((r, i) => {
      const img = add('LoadImage', { image: r }, pick(`Reference photo ${i + 2}`, `参考照片 ${i + 2}`, `Photo de référence ${i + 2}`));
      refImage = [add('ImageBatch', { image1: refImage, image2: [img, 0] }, pick('Merge reference photos', '合并参考照片', 'Fusionner les photos de référence')), 0];
    });
    const loader = add('IPAdapterUnifiedLoader', { model: [ckpt, 0], preset: p.ipPreset }, 'IP-Adapter（ComfyUI_IPAdapter_plus）');
    const ip = add(
      'IPAdapterAdvanced',
      { model: [loader, 0], ipadapter: [loader, 1], image: refImage, weight: o.ipAdapterWeight, weight_type: p.weightType, combine_embeds: 'average', start_at: 0, end_at: 0.9, embeds_scaling: 'V only' },
      pick('Reference materials and light (IP-Adapter)', '参考照片材质与光照（IP-Adapter）', 'Matériaux et lumière de référence (IP-Adapter)'),
    );
    model = [ip, 0];
  }
  const latent = add('VAEEncode', { pixels: [scaled, 0], vae: [ckpt, 2] }, pick('Start from the render (img2img)', '从渲染图开始（img2img）', 'Partir du rendu (img2img)'));
  const sample = add(
    'KSampler',
    { model, seed: o.seed, steps: o.steps, cfg: o.cfg, sampler_name: 'dpmpp_2m', scheduler: 'karras', positive: [apply2, 0], negative: [apply2, 1], latent_image: [latent, 0], denoise: o.denoise },
    pick('Sample (low denoise, keeps the layout)', '采样（低重绘强度，保持布局）', 'Échantillonnage (débruitage faible, conserve l’agencement)'),
  );
  const decode = add('VAEDecode', { samples: [sample, 0], vae: [ckpt, 2] }, pick('Decode', '解码', 'Décodage'));
  add('SaveImage', { images: [decode, 0], filename_prefix: 'ai_photoreal' }, pick('Save the AI photo-real result (separate file)', '保存 AI 实拍化结果（独立文件）', 'Enregistrer le résultat photoréaliste IA (fichier séparé)'));
  return wf;
}

/** what the export promises about the scene: read by comfy_run.py and kept for the record */
export function constraints(o: ComfyOptions) {
  return {
    note: pick('The AI photo-real result is a separate image and is never written back to the 3D scene; by default the workflow does not move, remove or replace furniture or change the room layout.', 'AI 实拍化结果只是一张独立图片，不会写回 3D 场景；工作流默认不移动、删除、替换家具，也不改变房间布局。'),
    overwriteScene: false,
    allowMoveFurniture: false,
    allowRemoveFurniture: false,
    allowReplaceFurniture: false,
    allowLayoutChange: false,
    maxDenoise: 0.6,
    denoise: o.denoise,
    structureControl: { depth: o.depthStrength, canny: o.cannyStrength },
    edgeRecallWarning: 0.55,
  };
}

/** clamps options to the layout-safe range */
export function safeOptions(o: ComfyOptions): ComfyOptions {
  return { ...o, denoise: Math.min(0.6, Math.max(0.15, o.denoise)), depthStrength: Math.max(0.6, o.depthStrength), cannyStrength: Math.max(0.4, o.cannyStrength) };
}

const MODEL_URLS: Record<ComfyPreset, { dir: string; url: string; name: string }[]> = {
  sd15: [
    { dir: 'checkpoints', name: 'v1-5-pruned-emaonly.safetensors', url: 'https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5/resolve/main/v1-5-pruned-emaonly.safetensors' },
    { dir: 'controlnet', name: 'control_v11f1p_sd15_depth.pth', url: 'https://huggingface.co/lllyasviel/ControlNet-v1-1/resolve/main/control_v11f1p_sd15_depth.pth' },
    { dir: 'controlnet', name: 'control_v11p_sd15_canny.pth', url: 'https://huggingface.co/lllyasviel/ControlNet-v1-1/resolve/main/control_v11p_sd15_canny.pth' },
    { dir: 'ipadapter', name: 'ip-adapter-plus_sd15.safetensors', url: 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/ip-adapter-plus_sd15.safetensors' },
    { dir: 'clip_vision', name: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', url: 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors' },
  ],
  sdxl: [
    { dir: 'checkpoints', name: 'sd_xl_base_1.0.safetensors', url: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors' },
    { dir: 'controlnet', name: 'diffusers_xl_depth_full.safetensors', url: 'https://huggingface.co/lllyasviel/sd_control_collection/resolve/main/diffusers_xl_depth_full.safetensors' },
    { dir: 'controlnet', name: 'diffusers_xl_canny_full.safetensors', url: 'https://huggingface.co/lllyasviel/sd_control_collection/resolve/main/diffusers_xl_canny_full.safetensors' },
    { dir: 'ipadapter', name: 'ip-adapter-plus_sdxl_vit-h.safetensors', url: 'https://huggingface.co/h94/IP-Adapter/resolve/main/sdxl_models/ip-adapter-plus_sdxl_vit-h.safetensors' },
    { dir: 'clip_vision', name: 'CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors', url: 'https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors' },
  ],
};

export const RUN_SCRIPT = `#!/usr/bin/env python3
"""Runs workflow_api.json on a local (or Colab) ComfyUI and checks the layout.

    python comfy_run.py [--server http://127.0.0.1:8188]

Uploads the bundle's images, queues the workflow, downloads the result as
ai_result_<n>.png next to this script. The 3D project is never touched.
Then compares the result's edges with canny.png: a low score means furniture
or walls may have moved, and the result should not be used.
"""
import argparse, json, os, sys, time, urllib.parse, urllib.request, uuid

HERE = os.path.dirname(os.path.abspath(__file__))

def post(url, data, headers):
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())

def upload(server, name):
    boundary = uuid.uuid4().hex
    with open(os.path.join(HERE, name), "rb") as f:
        body = (f"--{boundary}\\r\\nContent-Disposition: form-data; name=\\"image\\"; filename=\\"{name}\\"\\r\\nContent-Type: image/png\\r\\n\\r\\n").encode() + f.read() + (
            f"\\r\\n--{boundary}\\r\\nContent-Disposition: form-data; name=\\"overwrite\\"\\r\\n\\r\\ntrue\\r\\n--{boundary}--\\r\\n").encode()
    return post(f"{server}/upload/image", body, {"Content-Type": f"multipart/form-data; boundary={boundary}"})

def edge_recall(result_path, canny_path):
    try:
        from PIL import Image, ImageFilter
        import numpy as np
    except ImportError:
        return None
    ref = np.array(Image.open(canny_path).convert("L")) > 127
    out = Image.open(result_path).convert("L").resize(ref.shape[::-1])
    edges = np.array(out.filter(ImageFilter.FIND_EDGES)) > 40
    near = np.array(Image.fromarray((edges * 255).astype("uint8")).filter(ImageFilter.MaxFilter(7))) > 0
    return float((ref & near).sum()) / max(1, int(ref.sum()))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default="http://127.0.0.1:8188")
    a = ap.parse_args()
    with open(os.path.join(HERE, "workflow_api.json")) as f:
        wf = json.load(f)
    with open(os.path.join(HERE, "constraints.json")) as f:
        rules = json.load(f)
    for node in wf.values():
        if node["class_type"] == "LoadImage":
            upload(a.server, node["inputs"]["image"])
        if node["class_type"] == "KSampler" and node["inputs"]["denoise"] > rules["maxDenoise"]:
            sys.exit(f"denoise {node['inputs']['denoise']} > {rules['maxDenoise']}: layout would not be kept")
    pid = post(f"{a.server}/prompt", json.dumps({"prompt": wf, "client_id": uuid.uuid4().hex}).encode(), {"Content-Type": "application/json"})["prompt_id"]
    print("queued", pid)
    while True:
        time.sleep(2)
        with urllib.request.urlopen(f"{a.server}/history/{pid}") as r:
            h = json.loads(r.read())
        if pid in h and h[pid].get("outputs"):
            break
    n = 0
    for out in h[pid]["outputs"].values():
        for img in out.get("images", []):
            n += 1
            q = urllib.parse.urlencode({"filename": img["filename"], "subfolder": img.get("subfolder", ""), "type": img.get("type", "output")})
            dst = os.path.join(HERE, f"ai_result_{n}.png")
            urllib.request.urlretrieve(f"{a.server}/view?{q}", dst)
            score = edge_recall(dst, os.path.join(HERE, "canny.png"))
            msg = "" if score is None else f" edge recall {score:.2f}"
            if score is not None and score < rules["edgeRecallWarning"]:
                msg += "  WARNING: structure differs from the render (furniture or walls may have moved); lower denoise or raise ControlNet strength"
            print("saved", dst, msg)

if __name__ == "__main__":
    main()
`;
import { pick } from '../../i18n';

/** Colab notebook: installs ComfyUI + IPAdapter_plus, downloads the open models, runs the bundle */
export function colabNotebook(preset: ComfyPreset): string {
  const models = MODEL_URLS[preset];
  const cell = (src: string[], kind: 'code' | 'markdown' = 'code') => ({ cell_type: kind, metadata: {}, source: src, ...(kind === 'code' ? { execution_count: null, outputs: [] } : {}) });
  const nb = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { accelerator: 'GPU', colab: { gpuType: 'T4' }, kernelspec: { name: 'python3', display_name: 'Python 3' } },
    cells: [
      cell(pick(
        ['# AI photo-real (ComfyUI on Colab)\n', '\n', '1. Runtime → Change runtime type → GPU (T4, free).\n', '2. Run the cells below in order. After you upload the exported zip, results are saved as ai_result_*.png: separate images that never change the 3D scene.\n'],
        ['# AI 实拍化（ComfyUI on Colab）\n', '\n', '1. 运行时 → 更改运行时类型 → GPU（T4 免费）。\n', '2. 依次运行下面的单元。上传导出的 zip 后，结果保存为 ai_result_*.png，只是独立图片，不会改动 3D 场景。\n'],
      ), 'markdown'),
      cell(['!git clone --depth 1 https://github.com/comfyanonymous/ComfyUI /content/ComfyUI\n', '!git clone --depth 1 https://github.com/cubiq/ComfyUI_IPAdapter_plus /content/ComfyUI/custom_nodes/ComfyUI_IPAdapter_plus\n', '%cd /content/ComfyUI\n', '!pip -q install -r requirements.txt\n']),
      cell(models.map((m) => `!mkdir -p models/${m.dir} && [ -f models/${m.dir}/${m.name} ] || wget -q -O models/${m.dir}/${m.name} "${m.url}"\n`)),
      cell(['import subprocess, time\n', "server = subprocess.Popen(['python', 'main.py', '--listen', '127.0.0.1', '--port', '8188'])\n", 'time.sleep(40)\n']),
      cell(['from google.colab import files\n', 'up = files.upload()  # the comfyui-*.zip exported by Photo Reference Studio\n', 'import zipfile, os\n', 'name = next(iter(up))\n', "zipfile.ZipFile(name).extractall('/content/bundle')\n", '%cd /content/bundle\n', '!python comfy_run.py --server http://127.0.0.1:8188\n']),
      cell(['from IPython.display import Image, display\n', 'import glob\n', "for f in sorted(glob.glob('/content/bundle/ai_result_*.png')): display(Image(f))\n"]),
    ],
  };
  return JSON.stringify(nb, null, 1);
}

export function comfyReadme(o: ComfyOptions, files: string[]): string {
  const p = PRESETS[o.preset];
  const models = MODEL_URLS[o.preset];
  const en = `# ComfyUI AI photo-real workflow

Exported by Photo Reference Studio. ComfyUI is an optional local / Colab render backend and does not depend on any paid cloud service.

## Files

${files.map((f) => `- \`${f}\``).join('\n')}

| File | Contents |
| --- | --- |
| rgb.png | Render of the current view (Source Render) |
| depth.png | Depth map (near white, far black, normalized disparity) for ControlNet Depth |
| canny.png | Canny edge map for ControlNet Canny |
| normal.png | Camera-space normals (OpenGL: x right, y up, z toward the camera) |
| albedo.png | Albedo (unlit color) |
| object_id.png / object_id.json | One flat color per furniture item, and the color → furniture table |
| reference_*.jpg | Reference photos (style and material source for IP-Adapter) |
| workflow_api.json | Workflow in ComfyUI API format |
| constraints.json | Layout constraints (no moving / removing / replacing furniture, no layout changes) |
| comfy_run.py | Uploads the images, runs the workflow, downloads the result and checks its structure |
| colab.ipynb | One-click run on a free Google Colab GPU |

## Run locally

1. Install [ComfyUI](https://github.com/comfyanonymous/ComfyUI) and the custom node [ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus).
2. Download the models (${p.label}):
${models.map((m) => `   - \`models/${m.dir}/${m.name}\` ← ${m.url}`).join('\n')}
3. Start ComfyUI, then: \`python comfy_run.py --server http://127.0.0.1:8188\`
   Or, in the ComfyUI web page, "Load" → pick workflow_api.json and put the images in \`ComfyUI/input/\`.
4. To send straight from Photo Reference Studio, start ComfyUI with \`python main.py --enable-cors-header '*'\`.

## Layout protection

- img2img starts from the render, denoise ${o.denoise} (at most 0.6).
- ControlNet Depth ${o.depthStrength} + Canny ${o.cannyStrength} lock the walls, doors, windows and furniture outlines.
- The negative prompt forbids adding, removing or moving furniture or changing the room.
- comfy_run.py compares the result's edges with canny.png and warns below ${constraints(o).edgeRecallWarning}.
- The result is a separate image \`ai_result_*.png\` and is never written back to the 3D scene.

## Model licenses

All are freely downloadable open models: Stable Diffusion (CreativeML OpenRAIL-M / OpenRAIL++-M), ControlNet 1.1 and sd_control_collection, IP-Adapter (Apache-2.0), OpenCLIP ViT-H (MIT). Read each model's license before use.
`;
  const zh = `# ComfyUI AI 实拍化工作流

由 Photo Reference Studio 导出。ComfyUI 是可选的本地 / Colab 渲染后端，不依赖任何付费云服务。

## 文件

${files.map((f) => `- \`${f}\``).join('\n')}

| 文件 | 内容 |
| --- | --- |
| rgb.png | 当前视角的渲染图（Source Render） |
| depth.png | 深度图（近白远黑，归一化视差），用于 ControlNet Depth |
| canny.png | Canny 边缘图，用于 ControlNet Canny |
| normal.png | 相机空间法线（OpenGL：x 右、y 上、z 朝向相机） |
| albedo.png | 反照率（无光照颜色） |
| object_id.png / object_id.json | 每件家具一种纯色，及颜色 → 家具对照表 |
| reference_*.jpg | 参考照片（IP-Adapter 风格与材质来源） |
| workflow_api.json | ComfyUI API 格式工作流 |
| constraints.json | 布局约束（不移动 / 删除 / 替换家具，不改变布局） |
| comfy_run.py | 上传图片、运行工作流、下载结果并检查结构 |
| colab.ipynb | Google Colab 免费 GPU 一键运行 |

## 本地运行

1. 安装 [ComfyUI](https://github.com/comfyanonymous/ComfyUI) 与自定义节点 [ComfyUI_IPAdapter_plus](https://github.com/cubiq/ComfyUI_IPAdapter_plus)。
2. 下载模型（${p.label}）：
${models.map((m) => `   - \`models/${m.dir}/${m.name}\` ← ${m.url}`).join('\n')}
3. 启动 ComfyUI，然后：\`python comfy_run.py --server http://127.0.0.1:8188\`
   也可以在 ComfyUI 网页中「Load」→ 选 workflow_api.json，并把图片放进 \`ComfyUI/input/\`。
4. 若要从 Photo Reference Studio 直接发送：用 \`python main.py --enable-cors-header '*'\` 启动 ComfyUI。

## 布局保护

- img2img 从渲染图开始，重绘强度 ${o.denoise}（上限 0.6）。
- ControlNet Depth ${o.depthStrength} + Canny ${o.cannyStrength} 锁定墙体、门窗与家具轮廓。
- 反向提示词禁止增加、删除、移动家具或改变房间。
- comfy_run.py 比较结果与 canny.png 的边缘，低于 ${constraints(o).edgeRecallWarning} 时警告。
- 结果是独立图片 \`ai_result_*.png\`，不会写回 3D 场景。

## 模型许可

均为可免费下载的开放模型：Stable Diffusion（CreativeML OpenRAIL-M / OpenRAIL++-M）、ControlNet 1.1 与 sd_control_collection、IP-Adapter（Apache-2.0）、OpenCLIP ViT-H（MIT）。使用前请阅读各模型许可。
`;
  return pick(en, zh);
}

/**
 * Sends the bundle to a ComfyUI server from the browser (needs ComfyUI
 * started with --enable-cors-header), waits, and returns the result image.
 */
export async function runOnComfy(server: string, files: Record<string, Blob>, workflow: Record<string, Node>, onStatus: (s: string) => void, signal: AbortSignal): Promise<Blob> {
  const base = server.replace(/\/+$/, '');
  for (const node of Object.values(workflow)) {
    if (node.class_type !== 'LoadImage') continue;
    const name = node.inputs.image as string;
    const blob = files[name];
    if (!blob) throw new Error(pick(`Missing image ${name}`, `缺少图片 ${name}`, `Image manquante ${name}`));
    onStatus(pick(`Uploading ${name}`, `上传 ${name}`, `Envoi de ${name}`));
    const form = new FormData();
    form.append('image', blob, name);
    form.append('overwrite', 'true');
    const r = await fetch(`${base}/upload/image`, { method: 'POST', body: form, signal });
    if (!r.ok) throw new Error(pick(`Upload failed ${r.status}`, `上传失败 ${r.status}`, `Échec de l’envoi ${r.status}`));
  }
  onStatus(pick('Queued', '排队中', 'En file d’attente'));
  const res = await fetch(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: crypto.randomUUID() }), signal });
  const body = await res.json().catch(() => ({}));
  const detail = JSON.stringify(body.error ?? body).slice(0, 300);
  if (!res.ok) throw new Error(pick(`ComfyUI rejected the workflow: ${detail}`, `ComfyUI 拒绝了工作流：${detail}`, `ComfyUI a refusé le workflow : ${detail}`));
  const id = body.prompt_id as string;
  const t0 = performance.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    if (signal.aborted) throw new DOMException(pick('Cancelled', '已取消', 'Annulé'), 'AbortError');
    const secs = Math.round((performance.now() - t0) / 1000);
    onStatus(pick(`Generating ${secs} s`, `生成中 ${secs} s`, `Génération ${secs} s`));
    const h = await (await fetch(`${base}/history/${id}`, { signal })).json();
    const entry = h[id];
    if (entry?.status?.status_str === 'error') throw new Error(pick('ComfyUI run failed (see the ComfyUI console)', 'ComfyUI 运行出错（查看 ComfyUI 控制台）', 'Échec de l’exécution ComfyUI (voir la console ComfyUI)'));
    const outputs = entry?.outputs as Record<string, { images?: { filename: string; subfolder: string; type: string }[] }> | undefined;
    const img = outputs && Object.values(outputs).flatMap((o) => o.images ?? [])[0];
    if (img) {
      const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'output' });
      return (await fetch(`${base}/view?${q}`, { signal })).blob();
    }
  }
}
