# Photorealistic material enhancement engine

The engine lives in `src/render/materials/` and runs only in the browser (WebGL 2 / WebGPU). It uses no paid service, cloud GPU or AI API, and Cloudflare only serves static files. The original IKEA GLB files are never modified: every change is made on copies in GPU memory while Render Studio is open.

## 1. IKEA model analysis

Run it with `npm run analyze:materials -- --json out.json` (`scripts/analyze-ikea-materials.mjs`). The script reads each GLB's JSON chunk and image headers and joins them with the catalog. Results for the 2,498 local models:

| Finding | Consequence |
| --- | --- |
| 64% have one material: a texture atlas. Names are generic (`material_0`, `SimplygonCastMaterial`). | Material names are no use for classification; the catalog `variant` (for example "Gunnared medium grey", "ash veneer") is. |
| metallicRoughness texture on 3,011 of 4,158 materials; normal maps on 2,061; occlusion on 2,689 | The original maps are kept and combined with the detail, never replaced. |
| Mostly WebP (7,405), then JPEG (2,059) and PNG (17); many 1024 px, many 64×64 flat-colour textures | Detail is added at a texel density in metres, not in texture pixels. |
| No uv1 anywhere; 454 primitives without UVs; Draco everywhere | Detail is projected triplanar in item space and baked into the model's own UV layout. Parts without UVs get box UVs in metres. |
| 509 BLEND materials | See-through slots become glass only when the product text mentions glass. Lamp shades keep their material. |

## 2. Material library

`public/materials/library.json` lists 28 CC0 materials:

- Fabric: linen, wool, melange, velvet, bouclé.
- Leather: smooth, grain.
- Wood: oak, walnut, pine, ash, bamboo.
- Veneer: oak, fine, grey oak.
- Paint: matte, gloss.
- Plastic: matte, gloss.
- Metal: powder coat, brushed, chrome, stainless steel.
- Glass: clear, frosted.
- Stone: marble, granite, terrazzo.
- Ceramic: glazed, matte.

The file also lists 4 CC0 HDRIs: day, dusk, night and overcast.

Each material gives its real-world tile size in metres. Its parameters are a roughness range, sheen, clearcoat, transmission, IOR, thickness, anisotropy, normal strength and colour-detail amount.

`npm run fetch:materials` downloads the maps (1K colour, OpenGL normal, roughness) and the 2K HDRIs from Poly Haven and ambientCG into `public/materials/` (71 MB, 90 files, each under Cloudflare's 25 MiB asset limit). `npm run deploy` runs it first. Sources are listed in `public/materials/SOURCES.md`.

The maps are cached in IndexedDB. You can replace any material with your own maps under 导入本地 PBR 贴图; they are stored only in IndexedDB.

## 3. Matching (`classify.ts`)

An item's IKEA cover names (Gunnared, Tallmyra, Grann…), variant text, type and source give a material and a confidence. Each slot then adds its own evidence: metalness, transparency, colour, and whether it is a worktop slab.

- Low confidence → the original material is kept.
- Every slot can be set by hand (自动 / 保留原始 / any library material). The choice is saved in the project.
- Catalog run, 36,447 rows: 14,131 high, 13,086 medium, 9,230 low (kept original).

## 4. How a material is enhanced (`enhancer.ts`, `bake.ts`)

| Strategy | When | What |
| --- | --- | --- |
| bake | Textured IKEA models | Library detail is rasterised in UV space on a separate WebGL 2 canvas and combined with the original maps. Colour keeps its mean; relief is added to the original normal map; roughness keeps its level, plus variation; metalness and AO are kept. Grain follows each part's longest axis, with a random offset per part. Legs of upholstered items are masked out. Optional bevel normals on sharp edges. |
| tiled | Untextured or box-built parts, parts without UVs | Box UVs in metres. The library maps hold only variation and are shared by every slot using that material; colour and gloss come from the original factors. |
| glass | See-through slots of glass products | Transmission, IOR 1.5, thickness; the original tint is kept. |
| params | Other recognised slots | Physical response only (sheen, clearcoat…); every map is kept. |
| original | Uncertain slots | Untouched. |

**Preserving the design.** Geometry, dimensions, position and colour are not changed:

- The baked colour averages to the original.
- Fabric sheen was tuned so a grey VIMLE stays within 2% of its original brightness in raster mode and within 1 level in path tracing.
- Glossy finishes stay glossy. For example, the ÄSPERÖD glass top keeps its reflection. Only fabric and leather are pulled out of a plastic-like gloss.

**Performance:**

- Bake size follows texel density (fabric 2 mm, wood 2.5 mm, others 4 mm) and is capped by device tier (2048 / 1024 / 512) or the 贴图尺寸 setting.
- Results are shared by every instance of the same model and settings. Textures no longer used are released.
- Weak devices get smaller bakes, and Photorealistic mode is off on the low tier.
- KTX2 / Basis is not used: bakes happen at run time and stay as GPU textures.

## 5. Path tracing compatibility

three-gpu-pathtracer (WebGPU) reads the enhanced `MeshPhysicalMaterial`s directly:

- Supported: sheen, clearcoat, transmission, IOR, thickness and anisotropy.
- The baked AO is not used by the tracer, which computes its own occlusion.
- A material-only change calls `updateMaterials`; a geometry copy (tangents, box UVs) rebuilds the BVH.
- Denoising (OIDN on WebGPU) uses the tracer's albedo and normal buffers, which include the enhanced detail.

## 6. Blender bundle

**导出 Blender 场景包** (`blenderBundle.ts`, `RenderEngine.exportBundle`) builds one .zip in the browser:

| File | Contents |
| --- | --- |
| `render.png` | The Studio image (same path as PNG export) |
| `albedo.png`, `normal.png` | Raster passes from the same camera. Normals are world-space in Blender's Z-up coordinates. |
| `depth.hdr` (metres, float), `depth.png` (preview) | Raster depth pass from the same camera |
| `scene.glb` | Walls as cut, ceiling when shown, the materials in use. Factors above 1 are multiplied into the textures. Extensions: sheen, clearcoat, transmission, volume, IOR. |
| `scene.json` | Camera (three.js and Blender matrices), sun, ceiling lights (W), environment, metered exposure, tone mapping, white balance |
| `environment.hdr` | The library HDRI, or the generated / loaded sky encoded as RGBE |
| `render_cycles.py` | Rebuilds the scene and renders with Cycles: `blender --background --python render_cycles.py [-- --gpu --samples N]` |

Tested with Blender 5.4: same framing, materials and brightness as the browser (image below).

Known difference: two small dark squares at the window corners in Cycles.

## Test results

Test scene: 材质测试房间, 14 items. Apple M2 Pro, Chromium WebGPU, device tier 高, viewport 1278×718.

| Measure | Original materials | Enhanced materials |
| --- | --- | --- |
| Enhanced (raster) FPS, 5 s orbit | 100 (display cap), slowest frame 26 ms | 100, slowest frame 24 ms |
| GPU memory tracked by three.js | 1218 MB | 1218 MB |
| Textures made by the engine | 0 | 292 MB (was 423 MB before tiled maps were shared) |
| Enhancement, first run (maps loaded, 12 bakes, 11 tiled, 1 glass, 5 kept) | — | ≈1.3 s |
| Re-bake after a settings change | — | 0.56 s (bake 90 ms) |
| Mode switch (original ↔ enhanced) | — | material swap only (34 ms with cached results) |
| Photorealistic, 64 spp, preview, denoised | 28.5 s | 27.8 s |
| Blender bundle 1080p, Enhanced mode | — | 15.8 s, 101 MB |
| Cycles, 64 spp, 1080p (same machine, GPU) | — | 31 s |

The GPU memory row is the same in both columns because the enhanced textures are built once, when the studio opens, and stay resident in both modes.

### Images (left: original, right: enhanced)

Path traced, 64 spp: fabric fibre, no plastic sheen; the coffee table keeps its reflection.

![](material-engine/pathtraced-sofa.jpg)

Enhanced raster:

![](material-engine/raster-sofa.jpg)

![](material-engine/raster-trolley.jpg)

![](material-engine/raster-kitchen.jpg)

![](material-engine/raster-table.jpg)

Browser (left) vs Blender Cycles from the bundle (right):

![](material-engine/browser-vs-cycles.jpg)

Bundle passes: render, albedo, normal, depth.

![](material-engine/bundle-passes.jpg)
