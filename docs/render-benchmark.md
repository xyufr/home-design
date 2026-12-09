# Render Studio benchmark

Measured on 2026-12-07 with the real layout `plan.room.json`:

- 11 walls and 12 openings.
- 4 rooms (客厅, 客房, 主卧, 浴室), about 12 × 4.7 m.
- 26 furniture items: 10 textured GLB models, 16 appliances.

In the Studio the scene is 421 meshes, 126,514 triangles and 46 textures.

**Machine**

| | |
| --- | --- |
| Computer | Apple M2 Pro (10-core CPU, 16-core GPU), 16 GB |
| Browser | Chromium 156 (Claude desktop browser pane), WebGPU (`apple metal-3`) |
| Display | 100 Hz |
| Studio device tier | 高 (high) |
| Viewport | 1182 × 664 at device pixel ratio 1 |

**Method.** Each number comes from the Studio's **性能测试** button (设备与性能), except where noted:

- 实时 and Enhanced orbit the camera for 5 s after a 0.5 s warm-up and count the frames drawn.
- Photorealistic restarts the image and samples for 10 s.
- GPU memory is what three.js tracks (`renderer.info.memory.total`): geometry, textures and render targets. The path tracer's own storage buffers are only estimated; that estimate is shown in the panel.

## Interactive frame rate

| Mode | View | FPS | Slowest frame | GPU memory (tracked) |
| --- | --- | --- | --- | --- |
| 实时 | 当前视角 | 100 (display cap) | 13 ms | 361 MB |
| Enhanced (GTAO) | 当前视角 | 86–100 | 14–33 ms | 463–471 MB |
| Enhanced (GTAO) | 等距视角 | 44 | 14 ms | 463 MB |

- **First switch to Enhanced.** The first switch stalled for more than 5 s while the GTAO pipeline compiled its shaders, so that run measured 0 FPS. Later runs are as above. The Studio turns AO off on its own if frames stay under 20 FPS for 3 s, so a slower GPU falls back to shadows-only Enhanced.
- **Memory.** Enhanced adds about 100 MB for the AO pre-pass targets and the 4096 px shadow map.

## Path tracing (Photorealistic)

| | |
| --- | --- |
| BVH build and first sample after switching | ≈ 1.5 s |
| Preview, 当前视角 (outside, mostly sky) | 13.8 spp/s |
| Preview, 单个房间 客厅, 黄昏 | ≈ 11.8 spp/s |
| Preview, 室内漫游 客厅, 夜晚 (room lights on) | ≈ 9.2 spp/s |
| Time to 256 spp preview | 19–28 s |
| GPU memory, tracked | 797 MB |
| Path-tracer estimate | 234 MB (BVH, geometry, material and texture arrays) |
| Total estimate shown in the Studio | ≈ 500 MB |

- **Interior views are slower** than the outside view because more rays hit geometry and bounce.
- **Preview resolution.** The preview renders at the tier's preview scale (1 on 高, 0.75 on 中).

## Image export (Photorealistic, 室内漫游 客厅, 夜晚)

| Size | Samples | Tiles | Time | Notes |
| --- | --- | --- | --- | --- |
| 1080p (1920 × 1080) | 128 spp | 1 | 37.8 s | ≈ 7 Mpx·spp/s |
| 4K (3840 × 2160) | 128 spp | 1 | 163.0 s | ≈ 6.5 Mpx·spp/s |
| 8K (7680 × 4320) | 32 spp | 4 (2 × 2, 3840 × 2160 each) | 160.9 s | 66 MB PNG, no visible seams |

- **Throughput.** It stays near 6.5–7 Mpx·spp/s, so time grows linearly with pixels × samples:
  - At the default 512 spp, a 1080p export takes about 2.5 min and 4K about 11 min.
  - 8K at 128 spp takes about 11 min.
- **Cancel.** **取消渲染** stops an export within about 50 ms, and the preview carries on sampling.

## GLB export

导出完整场景 GLB took a few seconds and produced a 24.7 MB file:

- Contents: 611 nodes, 421 meshes, 40 images.
- Images: 31 PNG (converted from the GLB models' WebP) and 9 JPEG.
- Extensions used: `KHR_texture_transform` and `KHR_materials_emissive_strength`. Neither is required, so Blender's glTF importer opens the file without add-ons.

## Observations

- **Missing ceilings.** The editor scene has no ceilings, so indoor views show the sky overhead, and at night indoor light escapes upward. A ceiling slab per room, built only for the Studio, would make 室内漫游 renders and night lighting more realistic.
- **Not tested on other hardware.**
  - The 中 and 低 tiers are chosen by `detectDevice()` from the adapter limits, memory and cores.
  - 低 turns path tracing and AO off, caps textures at 1024 px and caps exports at 2560 px.
  - Their numbers will differ, and the 性能测试 button gives them on any machine.
- **Display cap.** 100 FPS is the display's refresh rate, not a GPU limit; the raster modes have headroom on this machine.

## Photorealistic update (denoiser, ceiling, area lights)

Measured on 2026-12-07 on the same machine and layout. Settings: 室内漫游 客厅, ceiling shown, preview at 1625 × 914.

| | Result |
| --- | --- |
| Preview speed, 白天 indoors | ≈ 2.8 spp/s (was ≈ 9 spp/s without the ceiling) |
| Preview speed, 单个房间 from above, 夜晚 | 64 spp in 10 s |
| 64 spp preview (BVH build included) | 22 s |
| 128 spp preview | 45–46 s |
| 256 spp preview | 1:33 |
| OIDN denoise, preview (1625 × 914, default network) | ≈ 1–2 s |
| OIDN denoise, 4K (3840 × 2160, one tile) | 2.6 s |
| Export 1080p, 64 spp, denoised | 28 s |
| Export 1080p, 256 spp, denoised | 110 s |
| Export 4K, 32 spp, denoised | 61.5 s: 4 s exposure settle, 55 s sampling, 2.6 s denoise |
| Samples actually reached | Every run reported min = target per pixel (GPU readback) |
| Denoised vs raw mean colour | 0.0574 / 0.0575 (red), so the denoiser keeps the energy |
| Restarts from clicking without dragging | 0 (was 1 per click, from the wall cutaway) |

- **Why indoors is slower:** with a ceiling, light no longer escapes through the top of the room, so paths bounce until `maxBounces`.
- **How to use it:** the denoiser makes low counts usable. Interiors look clean at 64–128 spp, so prefer more samples only for final images.
