# DIY Room Planner

**English** · [简体中文](README.zh-CN.md)

A browser-only 3D interior planner: upload a floor plan, calibrate its scale, draw walls, doors and windows, and furnish the room from the planner's own furniture range. The 2D plan and 3D view edit the same Scene JSON live.

Everything runs in the browser: no account, no server-side storage, and the optional AI features use the visitor's own Google API key. The UI is in English by default and can be switched to 简体中文 or Français (see [Language](#language)).

Open `/?demo` for a furnished showcase flat that starts the [guided tour](#guided-tour) straight away.

```bash
npm install          # also copies the Draco and Basis decoders to public/
npm run dev
npm test             # geometry, furniture, tour and JSON round-trip tests
npm run build
npm run deploy       # fetch PBR materials, build, and deploy the Cloudflare Worker
```

## Stack

React 19 + TypeScript + Vite · Konva / react-konva (2D) · Three.js + React Three Fiber + Drei (3D) · Zustand (state) · IndexedDB via `idb` (projects, cache, uploaded models).

## Furniture

The **Furniture** tab is the planner's own range: 177 original pieces in 12 sub-tabs, including built-in cabinets, bathroom fixtures, kitchen appliances and fittings, bins, plants, wall decor and a Christmas tree. The **Appliances** tab holds 16 more (TVs, office, laundry and climate). All are drawn from procedural shapes at real sizes with PBR materials (`src/lib/appliances.ts` for the list, `src/lib/furnitureGeometry.ts` and `src/components/Appliance3D.tsx` for the 3D models). Each 512×512 WebP uses that model. The catalogue, placed list and reference picker reuse the same preview. The editor uses [CC0 material tiles](public/materials/SOURCES.md).

| Sub-tab | Pieces |
|---|---|
| Sofas (18) | 3-seat and 2-seat sofa, click-clack sofa bed, corner sofa-bed, U-shaped sectional, modular cloud sofa, armchair, swivel barrel armchair, hanging egg chair, recliner, rocking chair, footstool, storage ottoman, knit pouffe, lounge chair, beanbag, chaise longue, upholstered bench |
| Beds (16) | double, king, four-poster, single, trundle guest bed, storage bed with side drawers, tatami platform, bunk bed, loft bed, crib, playpen, changing table, daybed, bedside table, dressing table, vanity stool |
| Desks & chairs (17) | desk, corner desk, study desk with hutch, trestle desk, standing desk, dining chair, upholstered dining chair, high chair, kids table with 2 chairs, office chair, gaming chair, bar stool, folding bar chair, round stool, folding chair, two-step stool, bench |
| Storage (35) | wardrobes (2/3-door, open, built-in sliding), garment rack, chest of drawers, sideboard, record console, pantry hutch, 4-door cabinet, TV benches (low, open shelf), TV wall unit, bookcases (open, cube, ladder, corner), wall and base cabinets, wall shelving, hall tree, entryway shoe bench, shoe cabinet, open shoe rack, drying rack, ironing board, laundry hamper, toy storage, kitchen island, display cabinet, rolling cart, file cabinet, bar cabinet, wicker drawer tower, coat rack |
| Kitchen (22) | fridge (top/bottom and side-by-side), dishwasher, oven, induction hob, microwave, extractor hood, espresso machine, capsule coffee machine, kettle, toaster, rice cooker, air fryer, blender, hot water dispenser, single and double bowl sinks, pull-down faucet, soap dispenser, dish rack, stainless steel pedal bin, twin recycling bin |
| Dining (17) | dining tables (4-seat, extendable, oval, round, bistro), coffee tables (rectangular, round marble, glass), nesting tables, tea table with tea tray, bar cart, dining banquette, side tables (round, C-shaped), console table, bar counter, gateleg table |
| Bath (10) | bathtub, vanity, shower, shower slide rail, toilet, push-top bathroom bin, round LED mirror, LED anti-fog mirror, arched mirror, mirror cabinet |
| Decor (12) | floor, arc, table, desk and pendant lamps, mesh wastebasket, floor mirror, room divider, fireplace mantel, rectangular and round rugs, decorated Christmas tree |
| Plants (7) | bonsai, monstera, snake plant, fiddle-leaf fig, areca palm, ladder plant stand, wall planter |
| Wall decor (9) | picture frame, gallery frames, wall mirror, wall clock, wall lamp, 3-head wall spotlight, decor shelf, macramé, rattan wall baskets |
| Entertainment (8) | upright piano, pool table, rocking horse, art easel, treadmill, kids play tent, exercise bike, mahjong table |
| Pets (6) | cat tree, pet bed, dog crate, litter box cabinet, raised pet feeder, aquarium on cabinet |

Names and descriptions are shown in the UI language (English, 简体中文 or Français). The Chinese and French descriptions live in `src/lib/applianceTypes.ts`; a test fails if a piece has none.

Every piece can be resized; models follow the new size (a wider sofa gets more seats, a taller chest more drawers). Wardrobes and the sideboard have a door count, the bookcase a shelf count, and the fridge opens left or right. Rugs lie under furniture without counting as a collision. Picture frames each show one of seven original paintings (`src/lib/paintingTexture.ts`), dealt to the frames in a room in a stable order, so no two repeat until there are more than seven.

To add a piece, register it in `APPLIANCES` and the kind lists in `src/lib/appliances.ts`, implement the builder in `src/lib/furnitureGeometry.ts` or `src/components/Appliance3D.tsx` and add translations to `src/lib/applianceTypes.ts`. Install the browser once with `npx playwright install chromium`. Run `npm run thumbnails -- sofa-3` with the new ID. Use a group such as `fSofa` for one category or omit the filter for all stale images. Commit the WebPs and both generated manifests. `npm run build` refreshes stale images automatically. See the [editor audit](docs/audit/REPORT.md) for asset, test and profiling commands.

- To test the GLB pipeline, use `public/models/test-chair.glb`, generated by `scripts/gen-test-model.mjs` (CC0), or your own GLB via **Import your own GLB model**.

## Scene JSON

The 2D and 3D editors share one Scene JSON (`src/types/scene.ts`). Coordinates:

- **Plan:** metres, x to the right, y downward.
- **World:** plan `(x, y)` maps to `(x, 0, y)`, with Y up.
- **Rotation:** furniture `rotation` is clockwise on the plan in radians. In three.js it becomes `rotation.y = -rotation`.
- **Front:** a furniture item's front faces local +y on the plan (+z in 3D); origin at the bottom centre of the footprint.

## Features

1. Upload a PNG/JPG floor plan as the 2D background, with opacity and visibility controls.
2. **Calibrate** tool: click two points and enter the real distance; the image rescales around the first point.
3. Walls:
   - Draw chained segments. Clicks snap to endpoints, 15° angles and the grid; hold **Alt** to disable snapping.
   - Drag endpoints; connected corners move together.
   - Edit length, thickness and height.
   - Delete.
4. Doors and windows: click a wall to place one, drag it along the wall, edit its size and sill, flip door swing, or delete it. Ticking **Door closed** shuts the door in 3D and makes it block walk mode; doors are open by default.
5. 3D room built from wall coordinates (default storey height 2.5 m), with openings cut out and curtains on the windows. In orbit views, walls between the camera and the room drop to a low "dollhouse" height. See [3D view](#3d-view) for lighting and quality.
6. Furniture library in 12 sub-tabs plus an Appliances tab (see [Furniture](#furniture)), with search by name or description in any UI language.
7. Furniture:
   - Drag in 2D or 3D, or drag from the library onto the plan.
   - Rotate with a handle (15° steps, Shift for 1°) or the R key.
   - Duplicate (Ctrl+D) and delete.
   - Wall snapping puts the item's back against the wall, facing into the room.
   - SAT collision against other furniture and walls highlights in red, or blocks the move when that setting is on.
8. 2D and 3D sync live through a single Zustand store, with undo/redo (Ctrl+Z / Ctrl+Shift+Z).
9. Camera modes: top (orthographic), isometric, perspective (orbit), and first-person walk (pointer lock + arrow keys, eye height 1.6 m), which stops at walls, closed doors and furniture. A [guided tour](#guided-tour) walks through every room with Bean.
10. Projects autosave to IndexedDB (Ctrl+S saves too). The project menu lists, opens and deletes saved projects, and imports/exports `.room.json`.
11. Properties panel: real size, and the door count, shelf count or door opening side where a piece has one.
12. Side panels fold away with the pushpin at their top right, leaving a thin rail that opens them again; the editor's library and properties panel, Render Studio's settings panel and Photo Reference Studio's photo list and settings panel all have one. Drag a panel's inner edge to change its width (arrow keys work too when the edge has focus), double-click the edge for the default width. Each panel's folded state and width are remembered in the browser.

Keyboard shortcuts: `V` select, `H` pan, `W` wall, `D` door, `N` window, `C` calibrate, `R` rotate, `Del` delete, `Esc` cancel.

## 3D view

- **Lighting:** an overcast HDRI environment (a procedural room environment is shown until it loads), a sun with soft shadows and ACES Filmic tone mapping. Furniture uses PBR materials (wood, stone, fabric, metal).
- **Curtains:** every window gets a rod, a sheer voile and pleated linen side panels (`src/lib/curtainGeometry.ts`). They stop above the sill of a high window and reach the floor on a tall one.
- **Contact shadows:** soft shadows under furniture standing on the floor, so pieces do not look like they float.
- **Quality:** **Settings → 3D rendering quality** offers Auto (the default), High, Medium and Low (`src/lib/renderQuality.ts`). Each level sets the pixel ratio, shadow map size, floor texture size, curtain detail, HDRI and contact shadows. Auto picks a level from the device (mobile or desktop, cores, memory) and steps down one level if the frame rate stays under 26 FPS for 3.5 s during a tour or in walk mode.

## Guided tour

**Guided tour** in the toolbar starts a walk-through led by Bean (豆豆 in Chinese, Haricot in French), a small cartoon guide in a cottage-roof hat (`src/components/TourGuide.tsx`).

- **Route:** Bean starts at the walk entrance and visits every room, nearest first, on a path that keeps clear of walls and furniture (`src/lib/tourRoute.ts`), then walks back to the entrance and says goodbye. Very small rooms (under 3 m²) are passed, not toured. Door leaves are hidden during the tour.
- **What Bean says:** a greeting, then each room's name and area, then its largest pieces (up to 4) one by one, with their type and size. On the way Bean glances at furniture it passes. The camera turns to show each piece whole.
- **Voice:** the browser's own speech synthesis (Web Speech API, `src/lib/guideVoice.ts`), so no server or key is needed. The best voice for the UI language is picked automatically, or chosen and previewed in the **Voice** menu; Bean can be muted. Speech bubbles show the same text. Browsers only allow speech after the page has been tapped, so a tour that starts on its own shows **Tap anywhere to hear Bean** until then, and Bean reads the current line after the tap.
- **Camera:** **Cinematic** (the default: framed shots that keep each piece and Bean in view, `src/lib/cinematicCamera.ts`), **Follow** or **Wide**. **Fullscreen** (F) hides the editor for an immersive tour.
- **Controls:** pause / continue (Space), previous / next stop (← / →), jump to a room, start again, speed 0.75× / 1× / 1.2× / 1.5× / 2×. Drag the view to look around.
- **Your own route:** the **Route** panel reorders, removes or adds stops. In the 2D plan (select tool) a numbered stop can be dragged, the dashed line dragged to bend the route, and a pass-through point double-clicked to remove it. A custom route is saved with the project; **Reset route** goes back to the automatic one (Ctrl+Z undoes it).
- Bean is also drawn in the 2D plan during the tour, facing where it walks.
- **Showcase:** `/?demo` opens a furnished flat (`public/demo/home.room.json`) in the 3D view with both side panels folded, and starts the tour once models and textures have loaded. The folded panels apply to that visit only.

## Language

**Settings ▾ → Language** switches the UI between English (the default), 简体中文 and Français. The choice is saved with the other preferences in the browser (`irp-prefs` in localStorage); the browser's language is not used. `<html lang>` follows it (`en` / `zh-CN` / `fr`).

- Strings live in `src/i18n/messages/`, one file per area. Each file exports `en`, `zh` and `fr`; `zh` and `fr` are typed `Record<keyof typeof en, string>`, so a key missing from any language fails the type check, and `src/i18n/i18n.test.ts` also checks that all three have the same keys and `{placeholders}`.
- To add a string: add the key to `en`, `zh` and `fr` in the right file, then use `const t = useT()` in a component (it re-renders on a switch) or `t('key', { name })` elsewhere. `pick(en, zh, fr)` chooses between inline strings, for data that carries its own text (French falls back to English when not given).
- Scenes store no translated text. Built-in items (appliances, wall decor…) keep their Chinese `name` in the scene and have a `nameEn` and `nameFr`; `itemName()` shows the name in the UI language until the user renames the item. Saved explanations (material classification, photo guesses) are stored as keys and turned into text when shown.
- Product types are stored in English (used for search and materials); built-in pieces show them translated from `src/lib/applianceTypes.ts` while the stored type is unchanged. User-entered names and code comments are not translated. Exported READMEs (Blender bundle, ComfyUI workflow) follow the UI language.

## Render Studio

**Render** (between **Walk** and **Settings**) opens Render Studio (`src/render/`), loaded as its own chunk on first use. It renders a copy of the 3D view with its own `WebGPURenderer` (WebGL 2 fallback); the editor canvas stops drawing while it is open. Models keep their geometry, size, position and materials. Selection boxes, gizmos, the ground grid, the floor plan image and other editor objects are left out.

- **Modes**:
  - **Real-time**: the 3D view's own look: the same hemisphere fill (warmer indoors), sun, dim environment and ACES Filmic at exposure 1, so it matches the editor and the guided tour.
  - **Enhanced**: still rasterised at interactive speed, but with more than Real-time:
    - **Light you can set:** an HDRI or procedural sky as the environment, and the lighting presets (day, dusk, night), sun direction and strength, and environment strength all apply (Real-time ignores them). Room lights are on only in this mode, so dusk and night presets light the rooms.
    - **Ambient occlusion:** screen-space GTAO darkens corners, the gaps between furniture and the floor, and cabinet seams, so pieces sit on the floor. It is the clearest difference, most visible close up indoors. AO switches itself off if frames stay under 20 FPS for 3 s.
    - **Shadows:** a shadow map of up to 4096² as the GPU allows (Real-time: 2048²) and a blur radius of 4 (Real-time: 1.5), for crisper, softer-edged shadows.
    - **Sharpness:** a pixel ratio of up to 2 (Real-time: 1.5) and material textures at the GPU's full size (Real-time: 1024 px).
    - **Brightness:** the presets are tuned for the path tracer, where walls and ceilings shadow the sky. Rasterised, nothing blocks the sky, so Enhanced scales the environment by 0.3 and the sun by 0.8 and uses ACES Filmic. Its overall brightness and contrast match Real-time; the gain is in detail, which shows best in the **Single room** and **Interior photo** views.
  - **Photorealistic**: [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) 0.0.30 with three-mesh-bvh, on WebGPU (Chrome, Edge, Safari 26+).
    - **Light:** global illumination; glass reflection and refraction (windows become transmissive glass). The sun is a distant disc-shaped area light, and each room gets a round ceiling downlight; both are sampled directly with multiple importance sampling, and **Shadow softness** sets the sun's size.
    - **Sampling:** 64 / 128 / 256 / 512 / 1024 / 2048 samples per pixel, used for both the preview and exports. Samples accumulate progressively, with elapsed time and remaining time shown. On completion the Studio measures the real per-pixel minimum on the GPU.
    - **Bounces:** 1–16.
    - **Denoising:** [Open Image Denoise](https://github.com/pissang/oidn-webgpu) on WebGPU, guided by the albedo and normal buffers the tracer accumulates. It runs once the samples are done (about 2 s at 4K on an M2 Pro). Weights are served from `public/oidn/` (Apache 2.0): the default network on the **High** tier, the small one on **Medium**.
    - **Compare before / after denoising:** a draggable split between the raw samples and the denoised image.
    - **Sample resets:** counts every restart of the image and its reason, so accidental restarts show up.
- **Tone**:
  - Tone mapping in Photorealistic: AgX (default), ACES Filmic or Neutral. Real-time and Enhanced always use ACES Filmic.
  - Photorealistic:
    - Auto exposure meters the image's log-average luminance; each preset has its own target, so night stays dark. **Exposure compensation** adds EV on top.
    - White balance (2500–10000 K) and tint. These are applied in the display pass, so changing them keeps the finished image.
- **Ceiling**: built from the enclosed floor. **Auto** shows it when the camera is indoors and hides it from above; **Show** and **Hide** force it.
- **Floor**: the Studio adds a normal map (seams only, so the grain stays flat) and a roughness map derived from the floor's texture. It also pre-filters the colour map, because the tracer has no mipmaps.
- **Lighting**: **Day** / **Dusk** / **Night** presets (sky, sun or moon, exposure; **Night** turns on one warm light per room), or any `.hdr` / `.exr`. Every value can be adjusted afterwards.
- **Views**: **Current view**, **Isometric plan**, **Single room** (any detected room), **Interior photo** (eye height 1.6 m). Walls between the camera and the room are lowered or hidden (**Front walls**), then recomputed when the camera stops.
- **Export**:
  - PNG at 1080p, 2K, 4K or 8K. Large images render in tiles (`camera.setViewOffset`), overlapping by 32 px and cropped, so the denoiser never sees a seam. Exports can be cancelled.
  - Every tile is sampled to the full count and denoised, then captured through the same display pass as the preview, never an intermediate frame. With auto exposure, the exposure is metered once before the first tile and kept for all of them.
  - **Export full scene GLB**: walls at full height, openings, floors, furniture and textures. WebP textures are written as PNG so Blender opens the file.
- **Device tiers** (`src/render/device.ts`): from the WebGPU adapter, memory and core count.

  | Tier | Max texture | Max export | Preview scale | Path tracing / AO |
  | --- | --- | --- | --- | --- |
  | High | 4096 | 8K | 1 | yes |
  | Medium | 2048 | 4K | 0.75 | yes |
  | Low | 1024 | 2560 px | 0.5 | no |

  Larger textures are scaled down on copies of the materials.
- **Material enhancement** (`src/render/materials/`, details in [docs/material-engine.md](docs/material-engine.md)): **Original Material** / **Enhanced Material**, applied in Enhanced and Photorealistic. 28 CC0 PBR materials (Poly Haven, ambientCG) are matched to each item from its name, finish and type. The engine adds detail (fibre, grain, relief, gloss variation) without changing an item's geometry, size, colour or design. Uncertain items keep their original material, and every slot can be set by hand.
  - Controls: strength, normal-map strength, roughness offset, bevel, texture size.
  - **Environment**: 4 CC0 HDRIs (day, dusk, night, overcast).
  - **Original vs enhanced materials** comparison with a drag handle.
  - Settings are saved with the project.
- **Export Blender scene bundle**: one .zip made in the browser:
  - `render.png`.
  - `albedo.png`, `normal.png` and `depth.hdr` / `depth.png` from the same camera.
  - `scene.glb` with the materials in use.
  - `scene.json`: camera, sun, lights, environment, exposure.
  - The HDRI or generated sky.
  - `render_cycles.py`. Run `blender --background --python render_cycles.py` to re-render the view with Cycles on your own computer.
- **Benchmark**: in **Device & performance**. It measures the current mode: FPS while orbiting, or spp/s while sampling, plus the GPU memory three.js tracks. Results are in [docs/render-benchmark.md](docs/render-benchmark.md).
- Everything runs on the visitor's GPU; the Cloudflare Worker only serves files.

### Photo Reference Studio

**Open Photo Reference Studio** in the Render Studio panel (`src/render/reference/`). It uses real interior photos to tune materials and light. It never moves, deletes or replaces furniture, and never changes an item's geometry, size or position.

- **Reference photos**: one or more photos, kept in IndexedDB (`refphoto:*`) with their masks, segmentations and the Source Render. Analysis runs on a copy at most 1024 px wide.
- **Source Render**: **Generate from the current 3D view** renders the current view with an Object ID pass. Click a colour to pick the item it belongs to.
- **Regions**: **Rectangle**, **Polygon**, **Brush**, **Magic wand** (Lab colour distance), **Smart cut-out** (OpenCV.js GrabCut, loaded from docs.opencv.org on first use). Bind each region to an item (whole item, top, or one material slot), the floor or the walls.
- **Features**: white balance (shades of grey), trimmed-mean colour, 3-colour palette, texture contrast and direction, highlights. These give the material type (fabric, leather, solid wood, stone…) and the 5 nearest of the 28 CC0 PBR materials.
- **Reference material layer**: copies of the materials with the photo's colour (the texture pattern is kept), plus roughness, metalness, sheen, clearcoat and normal strength. Set the strength and each channel. **Original Material** / **Enhanced Material** and **Original vs reference** still work. **Restore original materials and lighting** removes everything.
- **Natural light estimate**: sun direction from the brightest window and the shadows, colour temperature, exposure and shadow softness. You can click the light source yourself. **Apply to render** points the sun at the nearest window and switches to the neutral overcast HDRI. **Restore original lighting** puts the old light back.
- **AI recognition (optional, in the browser)**: Transformers.js 4.3 in a Web Worker, loaded from jsDelivr (the ONNX Runtime WASM is over the 25 MiB Cloudflare asset limit). WebGPU first, then WASM.
  - `Xenova/detr-resnet-50-panoptic` (Apache-2.0, default) or `Xenova/segformer-b0-finetuned-ade-512-512` (NVIDIA licence, non-commercial use only) finds sofas, floor, walls, cabinets, countertops, glass and other furniture.
  - `Xenova/clip-vit-base-patch32` (MIT) checks the material type (**AI material check**).
  - **Bind the whole photo’s furniture after recognition** (on by default): every recognised region (sofa, floor, walls, cabinets…) is bound to the scene items that fit it, in one undo step. Targets the photo is already bound to are left as they are. Turn it off to tick suggestions by hand. Only materials change: no item is moved, deleted or replaced.
  - **Apply the photo’s lighting after recognition** (on by default): the same run estimates the photo's light and applies it, in the same undo step. **Restore original lighting** still brings back the light from before.
  - **In the photo, not in the scene**: recognised sofas, beds, tables, chairs, rugs, cabinets and shelves that no scene item stands for, each with up to four pieces from the planner's furniture range, ranked by the photo's colour. Nothing is added until the user clicks **＋ Add**; the item goes to the middle of the plan as one editor undo step, and **Remove** takes it out again.
  - **Add furniture missing from the scene after recognition** (on by default, at the user's request; untick it to keep the scene as it is): the same run adds the best-matching product for each missing kind, as many bar stools / chairs as the photo shows (up to 4), in one editor undo step. Bar stools line up in front of a bar counter (or another counter) facing it, chairs at a table, shelves / cabinets / sofas / beds with their back to a wall, rugs and the rest in a free spot of the room the photo shows; never in a wall, another piece or a locked room. The new pieces are bound to the photo, and the studio reloads the room once their models are in.
  - Bar stools: the models have one chair class, so a chair standing at a recognised counter in the photo is taken as a bar stool. When no counter is recognised behind it, CLIP zero-shot looks at the chair with its surroundings (bar stool / dining chair / office chair / armchair); the verdict is saved with the segmentation. It binds to the scene's bar stools only (never a desk or dining chair), and **In the photo, not in the scene** suggests bar stools for it.
- **Undo**: **Undo** / **Redo** (Ctrl+Z / Ctrl+Shift+Z) covers bindings, strength, channels and light. Settings are saved with the project, outside the editor's undo history.
- **Export RGB / Depth / Canny / Normal / Albedo / Object ID**: one zip from the same camera, plus `object_id.json` (colour → item).
- **ComfyUI workflow bundle**: `workflow_api.json` (ControlNet Depth + Canny, IP-Adapter from the reference photo, img2img with denoise ≤ 0.6), the control maps, `constraints.json`, `comfy_run.py`, a Colab notebook (`colab.ipynb`, free T4) and a README. SD 1.5 and SDXL presets.
  - **Send to local ComfyUI** sends it to your own ComfyUI. Start it with `--enable-cors-header`.
  - An AI result only opens in the comparison view. It never changes the 3D scene.
- No Cloudflare service is used. Models, OpenCV and textures come from public CDNs, and ComfyUI runs on your own computer or in Colab.

#### How to use

Use real interior photos to tune the materials and natural light of the 3D scene. Everything happens in the browser; furniture is never moved, deleted or replaced.

**1. Open it**

1. Click **Render** in the top toolbar to open Render Studio.
2. Set the view to **Single room** and pick the room to render, such as the living room or the open kitchen.
3. In the **Photo Reference Studio** section of the right-hand panel, click **Open Photo Reference Studio**.

The studio's right-hand panel has four tabs at the bottom: **Materials** (region binding, the binding list, enhancement), **Light** (natural light), **AI recognition** (AI segmentation, automatic binding / lighting / adding furniture, in the photo but not in the scene) and **Export** (control maps, ComfyUI). Each step below says which tab it is in.

**2. Upload reference photos**

- Click **Upload photos…** at the top left; you can pick several at once. Photos are kept only in this browser (IndexedDB) and are never uploaded.
- You can also click **Generate from the current 3D view** to turn the current 3D view into a Source Render. Click an item in that image to select it.

**3. Select regions and bind materials**

1. Use the tools at the top to select a region of the photo:
   - **Rectangle** / **Polygon** / **Brush**: box or paint by hand.
   - **Magic wand**: one click selects an area of similar colour; good for floors and walls.
   - **Smart cut-out**: box an object and its outline is cut out for you. The first use loads OpenCV.
2. In the **Materials** tab, set:
   - **Region type**: sofa, floor, walls, cabinets…
   - **Bind to**: which item in the scene, or the floor or walls.
   - **Part**: the main body, the top, or one material slot.
3. Click **Extract features and bind**. The material type (fabric, solid wood…) is recognised and the closest CC0 PBR material is suggested; you can change it in the drop-down.

Or switch to the **AI recognition** tab at the bottom right and click **Recognise sofa, floor, walls, cabinets…** to let AI segment the photo. The first use downloads the models, so it is slower.

- With **Bind the whole photo’s furniture after recognition** ticked (the default), every sofa, floor, wall, cabinet and so on recognised in the photo is bound to the matching scene items in one go. One **Undo** takes it all back.
- Targets that are already bound stay as they are, so bindings you made by hand are not overwritten and recognising again does not bind twice.
- Only materials change; no furniture is moved, deleted or replaced.
- When it is unticked, the results are only listed as suggestions; tick the ones you want and click **Bind selected**.
- With **Apply the photo’s lighting after recognition** ticked (the default), the same run also estimates the photo's lighting and applies it to the render, which does step 5 for you. It is the same undo step as the automatic binding; **Restore original lighting** still brings back the earlier light.
- Objects in the photo with no matching item in the scene (sofas, beds, tables, chairs, rugs, cabinets, shelves) are listed under **In the photo, not in the scene**, each with pieces of a similar colour from the furniture range. Only **＋ Add** puts one in the middle of the scene (undoable, or click **Remove**). Then place it on the 2D plan, click **Refresh scene** and then **Regenerate binding suggestions**, and the new item gets the photo's material.
- With **Add furniture missing from the scene after recognition** ticked (the default), those missing items are added straight to the scene and bound to the photo's materials: bar stools in a row in front of the bar counter, facing it; chairs at a table; shelves / cabinets / sofas / beds against a wall; rugs and the rest in a free spot of the room the photo shows. Undo it with one Ctrl+Z in the editor, or **Remove** items one by one under **In the photo, not in the scene**. Untick it to leave the scene as it is.
- Clicking **Recognise again** replaces the bindings AI made automatically for this photo last time (one undo step); bindings from hand-drawn regions or with materials you changed are kept. Hall trees, footstools and step stools do not count as chairs.
- A chair standing in front of a counter / bar counter in the photo is taken as a **Bar stool** (when no counter is recognised, CLIP looks at the chair and its surroundings to decide between bar stool, dining chair, office chair and armchair; the first use downloads the CLIP model). It binds only to the scene's bar stools, never to a desk or dining chair; if the scene has no bar stool, **In the photo, not in the scene** suggests one.

**4. Tune the result** (**Materials** tab)

- **Strength** and each channel (colour, roughness, normal…) can be set separately.
- Each binding has an **Enabled** and a **Transfer colour** switch. Turn off **Transfer colour** to use only the photo's texture, not its colour.
- Click **Original vs enhanced** and drag the divider to compare before and after.

**5. Natural light** (**Light** tab)

1. Click **Estimate lighting** to work out the sun direction, colour temperature, exposure and shadow softness from the photo. If the estimate is off, use **Pick light source** to click the window or patch of light yourself.
2. Click **Apply to render**: the sun points at the nearest window and the neutral overcast environment light is used.
3. Click **Restore original lighting** to take it back.

**6. Undo and restore**

- **Undo / Redo** (Ctrl+Z / Ctrl+Shift+Z) covers bindings, strength and lighting.
- **Restore original materials and lighting** clears every reference effect at once.
- The 3D scene itself (furniture positions, sizes, geometry) is never changed.

**7. Export (optional, for AI images)** (**Export** tab)

- **Export RGB / Depth / Canny / Normal / Albedo / Object ID**: exports this set of control maps from the same camera, packed into a zip.
- **Export the ComfyUI workflow bundle**: the workflow (ControlNet Depth + Canny, IP-Adapter), the control maps, a run script and a Colab notebook. Run it on a free Google Colab T4, or load it into ComfyUI on your own computer.
- **Send to local ComfyUI**: start your local ComfyUI with `--enable-cors-header`. The generated image only shows in the comparison view and never changes the 3D scene.

**Tip**: the closer the photo's angle is to the 3D view, and the more natural its light (no heavy filters), the more accurate the extracted colours and lighting.

### AI Render (Nano Banana)

**AI Render** (Render Studio's *AI Render* tab) turns the current studio view into a photorealistic interior photo with Google's Nano Banana image model. It is a material transfer, not a redesign: the 3D scene (Image 1) fixes the geometry, furniture layout and camera, and your real interior photos (Image 2, 3, …) set the materials, colours and light.

- **Camera**: *Current View* (the 3D view's camera), *Eye Level* (1.6 m, 70°, full walls and ceiling; position, height, direction, tilt and FOV adjustable) or *Dollhouse* (from above, ceiling and front walls removed, one room or the whole home).
- **Image 1** is exported by the render engine itself at 2048 × 1152 (no grid, gizmos, labels or editor UI), in the studio's current mode.
- **Reference photos**: drag and drop or pick up to 13; they are resized to 1536 px JPEG before upload. Photos already in Photo Reference Studio can be added with one click.
- **Settings**: Lighting, Material and Geometry options and your own instructions build the prompt (`src/render/ai/prompt.ts`), which can also be edited by hand. Output 1K / 2K / 4K.
- **Gallery**: AI render, Original 3D Render, reference photos, before / after slider, full screen, PNG / WebP download, regenerate, history (IndexedDB, last 40). Results never change the scene.
- Generations run in the background (cancel, retry, elapsed time, errors); they keep going with the studio closed.

**API key: bring your own.** No API key is configured on Cloudflare. Each user pastes their own Google API key (from [Google AI Studio](https://aistudio.google.com/apikey)) into the panel; it is kept only in that browser's localStorage together with the prompts. On each generation the page sends it in a header to this site's Worker (`site/worker.ts`, `/api/ai-render`), which writes in the configured model and relays the request to Google, streaming the answer back. The Worker stores and logs none of it. Settings in `wrangler.jsonc` `vars`:

| Variable | Default | |
| --- | --- | --- |
| `NANO_BANANA_MODEL` | `gemini-nano-banana-3` | model id |
| `NANO_BANANA_ENDPOINT` | `https://generativelanguage.googleapis.com/v1beta` | API base |
| `NANO_BANANA_API_STYLE` | `interactions` | `interactions` (Nano Banana 3) or `generateContent` (earlier Nano Banana models) |
| `NANO_BANANA_API_REVISION` | `2026-05-20` | `Api-Revision` header of the Interactions API |
| `AI_RENDER_MOCK` | `0` | `1` returns Image 1 instead of calling the API (free, for testing) |
| `VISION_MODEL` | `gemini-3.8-flash` | AI Enhance photo analysis (vision, JSON answer) |
| `VISION_MODELS` | `gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite,gemini-4-hydrogen` | vision models a visitor may pick in the AI Enhance panel (the Worker refuses any other) |

No secrets are needed. Anyone can use the relay with their own key, which costs the site only Cloudflare requests. Locally run `npx wrangler dev --port 8787` beside `npm run dev` (Vite proxies `/api`) and enter your key in the panel, or start the `worker-mock` launch config to try the whole flow without any API call.

**Cost.** `gemini-nano-banana-3` has **no free tier**: every generation, retry and regenerate is billed by Google to the project of the key the user entered, about $0.034 (1K), $0.050 (2K) or $0.113 (4K) per image plus input tokens (pricing page, checked 2026-12-09). The panel shows the price and asks for an explicit acknowledgement before the first paid generation. Nothing turns on paid services by itself. The Worker itself stays within Cloudflare's free plan.

Reserved for later (`src/render/ai/extensions.ts`): depth / normal / segmentation map export (already backed by the Photo Reference control maps), and interfaces for interactive scenes (PlayBanana3) and walkthrough videos (Google Flow), with no API assumed.

### AI Enhance (photo → 3D materials)

**AI Enhance** (the studio's *AI Enhance* tab) puts the materials and light of real room photos onto the live 3D scene. It produces no 2D image: the room stays an interactive 3D scene you can orbit, walk through, re-light and rearrange, and it is still rendered by the studio's own engine (real-time, Enhanced or path traced).

1. **Analyse** (`src/render/enhance/analysis.ts`): the photo (1536 px JPEG) and the scene's object list (ids, types, sizes, positions, rotations) go to a Gemini vision model with a JSON schema (structured output). It answers with each visible object and surface: category, box, a flat sample patch (four corners), the patch's real size, material class, pattern, colour, roughness, metalness, opacity, the matched scene id with a confidence, and the light (sources, colour temperature, direct sun, softness). The answer is checked: unknown ids become *not matched*, two claims on the same part keep the surer one, values are clamped. Matches under 50 % are marked *please confirm*; any match can be changed by hand.
2. **Extract** (`src/render/enhance/texture.ts`, browser only): the sample patch is cut from the full-size photo with a homography (perspective correction), shading and highlights are removed, the colour is set to the patch's white-balanced albedo, and the patch is made seamless by an offset blend. From it come Base Color, Normal (Sobel on a detail height map), Roughness, Ambient Occlusion and Height maps at 1024² or 2048², stored in IndexedDB (`aitex:<id>:<map>`). Glass gets transmission and roughness only; plain paint only its colour. Optionally, **Refine with Nano Banana 3** (paid, ~$0.034 per 1K texture, asks for confirmation first) sends the patch to Nano Banana 3 for a clean, shadow-free, seamless texture, then derives the same maps.
3. **Apply** (`src/render/materials/enhancer.ts`, `src/render/reference/surfaces.ts`): each matched object becomes a Photo Reference binding (one undo step, saved with the project). Its slots get a `MeshPhysicalMaterial` with the extracted maps on box-projected UVs in metres of the patch's real size, so the texture's scale is right whatever the model's own UVs; fabric gets sheen, glass transmission. The floor tiles the texture over its plane; walls get world-space box UVs. Geometry, size, position and rotation never change.

The **render modes** *Standard* (the models' own materials), *PBR* (the CC0 library materials) and *AI Enhanced* (the photo materials) switch materials only. **Apply Photo Lighting** sets the studio's sun, sky and white balance from the analysis and the photo's measured exposure (restorable). Per object you can preview the maps, set roughness, metalness, opacity, relief, pattern scale and colour, extract again, or restore the original. *Apply All Materials*, *Restore Original Materials*, undo / redo and *Save Project* are at the bottom.

AI is only called by *AI Analyze Room* and *Refine*. Orbiting, walking, moving furniture, changing light and reopening the project read the stored textures. Decoded textures are shared, mipmapped and freed when no binding uses them.

**API.** The analysis goes through the same Worker relay with the user's own key, on `/api/ai-vision`, with the model in `VISION_MODEL` (default `gemini-3.8-flash`, which has a free tier on the Gemini API; Google may use free-tier requests to improve its products). In mock mode (`AI_RENDER_MOCK=1`) the panel lays out a sample analysis from the scene, so the whole flow can be tried without any API call.

## Extension points

- `src/services/recognition/`: the `FloorplanRecognizer` interface. Recognizers return walls and openings in image pixels, and `applyRecognition()` converts them with the calibration.
  - `opencv.ts`: a stub for a client-side OpenCV.js pipeline; floor plans are not recognised automatically yet.

## Deploy

`npm run deploy` downloads the CC0 PBR materials (`scripts/fetch-materials.mjs`), builds the app and deploys it with Wrangler as the Cloudflare Worker `diyhome` (`wrangler.jsonc`), which serves `dist/` and relays the AI requests (`site/worker.ts`).

## No user data on the server

The site keeps nothing about its visitors. Projects, photos, settings and the Google API key stay in the visitor's own browser (IndexedDB and localStorage). The Worker (`site/worker.ts`) has no storage bindings (no KV, R2, D1, Durable Objects or cache writes) and no logging: it serves the static files and passes each AI request, with the key in its header, straight on to Google, keeping nothing. `site/privacy.test.ts` checks this, so a storage binding, a log call or a cloud-save route cannot be added by accident.

## Known limitations

- The Draco decode path (for compressed GLBs) is wired and its decoder is served from `/draco/`. It has not been checked end-to-end with a Draco file in this repo, because the CC0 test chair is uncompressed.
- Walk mode's pointer lock needs a top-level browser tab, not an embedded preview.
- Walls are joined by extending each segment by half its thickness, which is fine for right angles. Mitred joints are not implemented.
