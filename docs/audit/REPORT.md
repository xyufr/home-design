# DIY Home · editor and catalogue audit

11 December 2026 · branch `codex/catalog-studio` · original revision `cff7a2db20859a89dab7e2b0f5a2f7b805d0e492` · local changes only

[Model inventory](INVENTORY.md) · [Test checklist, icons and screenshot pairs](CHECKLIST.md) · [Original editor](before/room.jpg) · [Revised editor](after/room.jpg) · [Sofas](sheets/fSofa.jpg) · [Beds](sheets/fBed.jpg)

## Findings

The largest measured gains came from serving material maps at their actual editor resolution, submitting repeated opaque parts together, and giving cached finishes an owner. In the original editor scenario the initial resource transfer fell **54.5%**. The first rendered sample appeared 66 ms earlier in one run and only 1 ms earlier in a second run. With the corrected automatic camera and 200 objects the renderer submitted **216 draws versus 571**, with a similar callback rate. This camera shows more of the scene. At identical camera coordinates, calls fell **822 → 234**, while average FPS fell **78.55 → 73.54**. In a separate whole-catalogue scan, summed default geometry fell **13.0%**. Small rooms incur some extra surface detail, and texture count increased.

![Revised sample room](after/room.jpg)

## Live inspection and source trace

I opened [DIY Home](https://diyhome.xyufr.com) before changing source. The sample had 11 walls, 5 openings and 21 pieces. I browsed furniture, appliances, doors and windows, wall paint and flooring, inspected project and placed-item controls, and exercised a reversible sofa edit. The original 214 cm sofa became 220 cm, was recoloured, rotated and nudged, then removed with undo and redo checks. I switched view and camera controls, inspected walk and tour entry, Render Studio and Photo Reference Studio. I kept project creation, file round trips and stress tests in disposable local browser profiles.

The English library took 548 px at 1440 px. At compact widths two persistent side panels left very narrow plan and 3D panes. The long navigation row clipped, the plan hint overlapped its label, and moving from split to full left the room small and off-centre. Several paths mixed pictograms, text glyphs and duplicate product drawings. In 3D, high-contrast ground lines competed with closed floors. The earlier product renders already came from real models. Weaknesses included rigid folded textiles, flat trim, uniform finish response, hard cast shadows and small or uneven framing. The [comparison sheets](INVENTORY.md) show which differences remain subtle.

- React 19, TypeScript, Vite 8 and Zustand drive the UI. `src/App.tsx` arranges panels and views. `src/store/sceneStore.ts` owns the editable scene, selection, snapping, collision rules and history. React Konva draws the plan in `Editor2D.tsx`. Three.js r187, React Three Fiber and Drei draw the demand-driven editor in `Viewer3D.tsx`. The separate lazy `src/render/RenderStudio.tsx` and `RenderEngine.ts` handle higher-quality rendering, path tracing and export. The Cloudflare Worker and Wrangler deployment path were left in place.
- `src/lib/appliances.ts` declares `APPLIANCES`. `LibraryPanel → ApplianceLibrary → ApplianceCard → FurnitureThumb` resolves a static image through `src/lib/furnitureThumbnails.ts`. Drag, add or double-click creates an item through `furnitureFromAppliance`, with catalogue prefix, dimensions in metres, position, elevation, colour and adjustable parts. The UI displays centimetres. The selected item is editable in the inspector, plan and 3D view.
- `Viewer3D → SceneContent → Furniture3D → Appliance3D` dispatches by kind to fixtures or `FurnitureModels.tsx`. The sofa path uses `buildSofaBundle`, `buildCornerSofaBundle` and `buildArmchairBundle`. Other pieces use `buildFurnitureBundle` and `resolveFurnitureMaterial`. Shared geometry and materials are cached. `src/lib/projectIO.ts` serializes the scene, migrates JSON with a new project ID and restores the last project from IndexedDB via `db.ts`. No schema, catalogue definition, unit, collision or pivot migration was introduced.
- User GLBs remain separate. `models.ts` loads assets by URL or local IndexedDB reference with GLTFLoader, Draco, optional KTX2 and BVH acceleration. `exportGlb.ts` copies the live scene without editor helpers. JSON preserves local asset references, so moving a JSON file alone to another browser cannot transfer local GLB blobs. The tested round trip used the same disposable profile.

## Geometry and finishes

All 193 definitions retained matching IDs, English names, kinds, groups, colours and width/depth/height values. The original catalogue and translation definitions remain the authority for descriptions. Default meshes for 133 entries changed triangle count. Some models received only shared surface work or changes that keep the same topology. **193 of 193** now use a colour, normal or roughness map somewhere, compared with 126 originally. A mapped component alone does not establish a model's visual quality.

| Families | Work in the placed model |
|---|---|
| Sofas, armchairs, upholstered seats | Rolled edge sampling, corner tension, seam recess shading, tucked pillows, textured piping, tuned linen, wool, bouclé and melange sheen. The four-sided welt keeps seam cost down. |
| Beds | Headboard rail, softened slab profiles, tuck and fold changes, edge drape and runner depth on applicable bundles. Existing mattress and frame toggles remain. |
| Desks, dining, storage | Indexed bevels with consistent normals, grain along stock, vertex occlusion, rounded rim profiles and merged return posts on pulls. |
| Kitchen, office, living, climate, laundry | Rolled shells, inset door split and fridge mounts, glass and brushed highlights, laundry trim and control surfaces. |
| Bath, entertainment and pets | Shared rounded bodies, milled stock, powder coating, glazed surfaces and cloth improvements where those parts are used. |
| Plants, decor and wall decor | Curled and twisted leaves, lighter repeated foliage and ribbon tinsel, planter lips, inset artwork and frame edges. |

The default model scan counted 655,494 → 570,370 triangles and 964 → 972 separate mesh/material submissions before batching. The largest change to any measured visual box face was **8.48 mm** on the snake plant. Rotated part boxes, curved cushions and leaf tips can shift by millimetres. Exact mesh bounds therefore differ on some items. The declared boxes used by plan editing, placement and collisions were preserved. The inventory flags protrusions and lists per-category **soft budgets** including exceptions. The Christmas tree, dense plants and multi-part appliances remain expensive.

The shared material budget is a 512² colour/normal pair for each woven fabric, 256² for the three woods and granite, and 256² roughness. Two 128² scalar grain maps and a stitched thread canvas are reused. The editor uses a small procedural fallback while maps decode into fixed-size canvases. Failed maps leave the fallback available in the editor and fail the thumbnail job. High-resolution Studio source maps remain available, including leather and velvet. No dedicated new leather, velvet or marble asset range was introduced. A raw DataTexture experiment failed binary GLB export because the exporter composites roughness using drawImage. Canvas textures fixed that failure.

## Asset workflow

The headless runner drives the existing dev-only renderer. The same `Appliance3D` component receives each default kind, size, colour, doors and shelves. Subsequent user changes, contextual wall art and room lighting naturally alter the placed result. Openings use `OpeningPreviewMesh` and floors use the material tile builder. The CLI intercepts the local save request, verifies the WebP payload and writes by temporary file and rename. There is no per-card WebGL context, AI imagery, photo substitution or postprocessing of old images.

`thumbnailRenderer.ts` projects mesh bounds into the orthographic camera, centres the silhouette and sets padding and shadow coverage. `thumbnailGeneratorPage.tsx` uses type-specific angles, a warm #f4f3ef background, RoomEnvironment, ACES at 1.01, 1024² PCF shadows, fill and rim lights, and eight deterministic key positions for soft shadows. Floor samples take one pass. Rasterization uses 1.5× linear resolution and antialiasing. Vertex occlusion and contact shading avoid an extra screen-space AO pass. WebP quality is 0.91. Furniture and openings use 512², floor swatches 256². Cards are typically 140–170 CSS px. Lazy, asynchronously decoded WebP covers high-DPI cards and avoids a second AVIF encoding path.

```sh
npm ci
npx playwright install chromium
npm run fetch:materials
npm run tiles
npm run thumbnails -- sofa-3 --force
npm run thumbnails -- fSofa --force
npm run thumbnails -- furniture
npm run thumbnails -- openings floors
npm run thumbnails
npm run thumbnails -- --force
npm run thumbnails -- --check
npm run build
```

The commands show alternatives. Fetch originals for the full Studio library. Rebuild tiles when changing source maps. Committed tiles and previews allow a normal build to skip the browser when current. Filters can also use paths such as `furniture/sofa-3`. The group keys are the sheet filenames in the inventory. Jobs run in groups of 32. The source fingerprint includes each serialized definition, shared geometry, material, texture and renderer files, tile bytes and Three.js version. A shared file change conservatively refreshes the whole set. New generator modules outside the matched file patterns must be added to `scripts/thumbnails.mjs`. Changed, missing or mismatched images invalidate the manifest. The prebuild step regenerates stale entries. Commit `scripts/thumbnail-manifest.json`, `src/lib/thumbnailVersions.json`, `src/lib/tileVersions.json` and their assets together. Content hashes in the URLs invalidate browser caches. Different graphics drivers may change output bytes.

## Rendering and frontend decisions

- The original editor already submitted zero idle frames. It retains demand rendering, shadow dirtiness, fitted sun frustum, RoomEnvironment fallback and the overcast HDR environment. Pause the canvas when hidden or covered by Studio, release the fallback target on upgrade, and invalidate after material loads. Preserve the existing automatic, low, medium and high tiers with DPR caps 1.25, 1.5 and 2, shadow maps 1024, 1536 and 2048, and adaptive tour quality.
- `editorBatches.ts` substitutes instance buffers only for the draw. At 32 or more pieces it groups four or more opaque leaves sharing geometry, material, shadow flags and render order. It retains original nodes for picking, editing and export. Transparent surfaces, helpers and custom GLBs are excluded. Matrix comparisons avoid re-uploading unchanged batches. The batch still scans the scene on commits, and coarse frustum culling can submit extra triangles. Permanent merging, new spatial indexes, atlases, baked shadows and distance LOD would complicate editable scenes. No evidence yet warrants those changes. Draco and KTX2 remain relevant to imported files. Compressing procedural geometry as Meshopt files would remove its main editing advantage.
- A [trial](iteration.json) with instancing enabled for small rooms included two startup stalls over a second. I limited it to larger scenes. Shader cache state can also affect stalls. This threshold is provisional. The first trial's 175 calls at 200 objects used the earlier camera. The corrected orbit target and split/full framing expose more of the room.
- `resourceCache.ts` tracks keys by object. The editor retains the current material set before releasing departed entries. Idle entries are bounded with a 30 s grace period and 64-slot pool. The finite map library lives for the application lifetime. Sofa metadata follows geometry lifetime, and other bundle metadata is bounded. GLB parsers and BVH initialization load on demand. The code keeps the existing worker boundaries. The library shows one group at a time outside search. Lazy images and 193 items did not justify virtualizing this list.
- The desktop library now takes roughly 374 px at 1440 px, returning about 174 px to the canvas. Resizable panel preferences still win. Compact screens use drawers below the toolbar. Category text, search, preview backgrounds, add affordances, active states and dimensions were aligned. The 2D room lock shares its path with the UI. One icon set covers the toolbar, category tabs, project menu, inspector, placed items, tour and Studio actions. Reusing the real previews removed a parallel library of product drawings. See the [icon inventory](CHECKLIST.md).

## Performance results

**Method.** Isolated local Vite production builds with a test-only probe, Playwright Chromium 151.0.7922.34, Apple M2 Pro via ANGLE Metal, English, 1440 × 900, DPR 1, same automatic quality, 548/280 px panels, no throttling. The screenshots use each revision's actual defaults. Fresh browser profiles do not guarantee cold OS or GPU caches. One run per scenario per revision is directional evidence. It does not establish a statistically significant FPS gain.

The startup trace runs through eight seconds after the sample has 21 pieces and a nonzero WebGL draw count. That event is a first-render proxy, not a standardized time to interactive or a guarantee that every map has decoded. Resource Timing totals exclude the navigation document. JS bytes sum decoded JS responses or all emitted JS chunks as indicated. Both audit builds include the same small test probe. CPU profiles and individual resources are archived with the raw timings.

| Startup | Original | Revised |
|---|---:|---:|
| Load event, ms | 108.4 | 101.9 |
| First rendered editor proxy, ms | 1,321.8 | 1,255.8 |
| Largest contentful paint, ms | 240 | 224 |
| Layout shift in this run | 0.12292 | 0.00006 |
| Resource transfer, bytes | 19,902,810 | 9,047,519 |
| Resource requests | 49 | 53 |
| Material originals + editor tiles, bytes | 18,943,665 | 8,023,450 |
| Thumbnail transfer, bytes | 155,318 | 256,576 |
| Initial decoded JS, bytes | 2,700,807 | 2,536,109 |
| All JS, bytes | 5,584,275 | 5,562,300 |
| Sum of gzipped JS, bytes | 1,571,596 | 1,579,147 |
| Long tasks, count / max ms | 6 / 491 | 6 / 486 |

Initial JS fell 6.1%. Total gzip grew about 0.5%, and this layout loaded four more preview images. The transfer saving came predominantly from the 21 material maps replaced by pre-sized tiles. Layout shift varied between runs. A second original capture also had little shift. Startup still includes a roughly half-second main-thread task.

**Original scenario, automatic camera.** [Before trace](before/bench.json) · [After trace](after/bench.json). The same ten kinds repeat on a square 3.4 m grid, with walls and openings removed. They are sofa, bed, dining chair, desk, wardrobe, TV, floor lamp, coffee table, armchair and fridge. After 1.6 s settling and one idle second, the probe times 61 renders over 0.36 radians. It uses each fitted radius and rotates about the grid centre. Controls and culling affect the visible set.

| Objects | FPS | Median / P95 ms | Main thread % | Calls | Triangles | Drag proxy ms |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 71.9 → 73.5 | 12.7 / 26.4 → 11.8 / 26.2 | 5.62 → 5.23 | 43 → 45 | 25,608 → 27,648 | 27.0 → 26.1 |
| 50 | 69.7 → 75.3 | 14.1 / 26.3 → 11.0 / 26.3 | 8.12 → 9.89 | 207 → 84 | 128,032 → 138,232 | 28.0 → 25.7 |
| 100 | 73.2 → 79.5 | 11.2 / 26.3 → 10.7 / 25.8 | 13.19 → 8.40 | 397 → 134 | 242,740 → 276,462 | 25.5 → 21.9 |
| 200 | 74.3 → 74.3 | 11.2 / 26.4 → 11.2 / 26.3 | 17.08 → 12.15 | 571 → 216 | 378,486 → 552,886 | 27.7 → 24.9 |

**Fixed-camera comparison.** [Before trace](before/fixed.json) · [After trace](after/fixed.json). The same grid and orbit use a dedicated camera at 2.6 times the grid span, a 45° vertical field of view, zoom 1, near/far 0.12/240 m and identical 612 × 852 drawing buffers. This intentionally frames the whole grid and bypasses the editor's fitted distance and zoom. This second run also checks projection matrices. The camera override is restricted to the orbit, so edits use the editor camera.

| Objects | FPS | Median / P95 ms | Main thread % | Calls | Triangles | Mean render submission ms | Drag proxy ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 76.94 → 70.45 | 10.7 / 26.1 → 12.6 / 26.2 | 8.42 → 8.69 | 43 → 45 | 25,608 → 27,648 | 0.77 → 0.88 | 26.3 → 24.5 |
| 50 | 81.72 → 80.30 | 10.7 / 26.2 → 10.4 / 26.1 | 12.21 → 11.54 | 207 → 84 | 128,032 → 138,232 | 1.20 → 1.06 | 26.6 → 24.9 |
| 100 | 74.51 → 77.32 | 11.2 / 26.2 → 10.5 / 25.8 | 12.42 → 9.13 | 412 → 134 | 256,062 → 276,462 | 1.36 → 0.86 | 26.8 → 26.2 |
| 200 | 78.55 → 73.54 | 10.9 / 26.2 → 11.4 / 26.2 | 16.61 → 13.29 | 822 → 234 | 512,122 → 552,922 | 1.83 → 1.39 | 24.1 → 25.7 |

| Objects | JS heap MiB | Geometries | Textures | Estimated GPU MiB | Idle main thread % |
|---:|---:|---:|---:|---:|---:|
| 10 | 13.58 → 13.38 | 70 → 74 | 30 → 32 | 32.97 → 33.54 | 0.07 → 0.07 |
| 50 | 14.91 → 14.85 | 74 → 78 | 30 → 32 | 32.97 → 33.54 | 0.06 → 0.05 |
| 100 | 16.46 → 16.49 | 79 → 83 | 30 → 32 | 32.97 → 33.54 | 0.05 → 0.08 |
| 200 | 18.98 → 19.06 | 89 → 93 | 30 → 32 | 32.97 → 33.55 | 0.04 → 0.07 |

At 200 objects the controlled run cut draws **71.5%** and main-thread occupancy **20%** relative. Mean render submission fell about 24%. The ten chosen models cost 8% more triangles in aggregate even though the entire catalogue became lighter. Average callback rate fell 6.4% at 200 and 8.4% at 10. P95 stayed near 26 ms. The second startup pair measured 1,292.4 → 1,291.3 ms to first rendered editor, so the first run's 66 ms gain did not repeat. Transfer remained lower at 19,883,250 → 9,047,519 bytes. The consistent gains are reduced transfer and fewer submissions in repeated scenes. FPS, time to first frame and heap did not consistently improve.

FPS is the renderer callback cadence over 60 intervals, independent of physical display refresh. Calls and triangles are WebGLRenderer.info values on the last orbit frame, excluding extra passes such as shadow maps. Main thread is CDP TaskDuration divided by elapsed time. The drag proxy takes the lower median of 24 scene-store position updates through two animation frames, including grid-snapped no-ops. It excludes pointer dispatch and is not INP. Heap is CDP JSHeapUsedSize after forced collection. GPU MiB is the app's geometry, texture, shadow and framebuffer estimate. It omits driver overhead, instance buffers and some temporary targets. Hardware GPU usage, exact VRAM, system-wide CPU, thermals and display presentation time were unavailable.

**Memory and idle.** Each scene recorded zero WebGL frames during its idle second, before and after. The original scenario measured 0.09–0.10% idle main-thread occupancy before and 0.08–0.10% after. No orbit long tasks were recorded. Five rounds of 20 unique chair sizes and colours ended with zero pieces after each round. The material cache grew 97 → 117 → 137 → 157 → 177 originally, versus 66 at all five checkpoints now. The last WebGL geometry/texture counts were 11/31 and 10/32. The browser's coarse used-heap counter rose 42.08 → 43.85 MB originally and 41.12 → 41.96 MB now. This supports bounded material retention in this exercise. It does not prove a leak-free editor over hours or for arbitrary imported models.

## Verification and reproducibility

```sh
npm test
npm run build
npm run thumbnails -- --check
npm run audit:editor -- docs/audit/local
SMOKE=1 npm run audit:editor -- docs/audit/local
BENCH_ONLY=1 npm run audit:editor -- docs/audit/local
FIXED_CAMERA=1 BENCH_ONLY=1 npm run audit:editor -- docs/audit/local
node scripts/catalogue-report.mjs cff7a2db20859a89dab7e2b0f5a2f7b805d0e492
```

The first audit mode records UI and meshes. SMOKE exercises the editing workflow in a temporary profile. BENCH_ONLY records the original scenario or fixed orbit. Use a separate output directory for each build. To reproduce the original run, invoke the updated audit script by absolute path with the original checkout as the working directory, its dependencies and the same public materials installed. Set ORIGINAL=1 on the original smoke run to skip new drawer checks. The catalogue report reads the two archived model lists in docs/audit/before and docs/audit/after and compares original Git images with current files. [Image checks](image-checks.json) store width, height and luminance range for both renders.

- **324 tests across 53 files passed** including new tests for editable instancing, shared resource release, milled part bounds, normals and versioned URLs. TypeScript and Vite production build passed. Vite warns twice about three-gpu-pathtracer probing Three's missing optional GPUTimer export. This remains unresolved and limits timer visibility.
- 193 unique model pairs, 8 openings and 19 floor images decoded. The manifest check queued 0 of 220. The scan verifies catalogue data and physical asset availability. It does not certify every viewing angle, material option or unusual resize.
- Both [original](before/smoke.json) and [revised](after/smoke.json) browser workflows ended without recorded page errors, console errors or HTTP errors. The revised test exported a roughly 20.5 MB binary GLB. The [coverage list](CHECKLIST.md) distinguishes exercised controls, inspections and open tests. No production changes, paid services or outbound AI submissions were made.

## Files and licensing

| Area | Main changed files |
|---|---|
| Parametric geometry and PBR | src/components/Appliance3D.tsx, FurnitureModels.tsx, Opening3D.tsx. src/lib/sofaGeometry.ts, furnitureGeometry.ts, sharedGeometries.ts, sharedMaterials.ts, furnitureMaterials.ts and finishGrain.ts |
| Rendering and memory | src/components/Viewer3D.tsx. src/lib/editorBatches.ts, models.ts and resourceCache.ts |
| Asset generation | scripts/material-tiles.mjs, thumbnails.mjs, thumbnail-manifest.json. src/lib/thumbnailRenderer.ts, thumbnailGeneratorPage.tsx, furnitureThumbnails.ts and both version registries. public/tiles and public/thumbnails |
| Interaction and layout | src/App.tsx, src/styles/app.css, src/components/Toolbar.tsx, ToolbarIcons.tsx, ActionIcons.tsx, LibraryPanel.tsx, ApplianceLibrary.tsx, PropertiesPanel.tsx, PlacedItems.tsx, PanelToggle.tsx, Editor2D.tsx, FloorPlanContextMenu.tsx, PerfMonitor.tsx and TourGuide.tsx |
| Studio and localization | src/render/ai/AiRenderPanel.tsx, enhance/AiEnhancePanel.tsx, reference/MissingFurniture.tsx and PhotoReferenceStudio.tsx. src/i18n/messages/props.ts and reference.ts |
| Tests, docs and tooling | scripts/audit.mjs, editor-smoke.mjs and catalogue-report.mjs, src/lib/editorBatches.test.ts and sofaGeometry.test.ts, package.json, package-lock.json, both READMEs and docs/audit |

Playwright 1.62.1 is the new development dependency, licensed Apache-2.0. Chromium is a local tool. No new runtime framework, icon dependency, purchased model or Blender dependency was introduced. Tiles derive from existing CC0 Poly Haven linen, melange, wool, bouclé, oak, ash and walnut, and ambientCG Granite005A. See the [source and license register](../../public/materials/SOURCES.md) and [test chair dedication](../../public/models/LICENSE.txt). Other added surface patterns and interface paths are procedural project work.

## Remaining priorities

1. Measure repeated cold and warm runs on Intel and AMD integrated GPUs, Safari and mobile devices. Trace the remaining startup stall and collect real pointer-to-paint timings. Average callback rates over 60 do not guarantee 16.7 ms tail latency.
2. Profile material-heavy mixed scenes and custom GLB collections. If distant instances dominate, partition large batches spatially and compare culling savings against added submissions. Test idle eviction after multi-hour sessions.
3. Art-review the flagged simple screens, narrow parts, over-budget foliage and decor, and the small visual bounds changes. Continue with specific cloth or leather variants only where the product identity calls for them. Recheck lighting parity after Studio overrides.
4. Complete physical input, accessibility, localization, recognition, photo and export coverage listed in the checklist. Resolve the optional GPU timer compatibility warning when aligning the path tracer and Three versions.
