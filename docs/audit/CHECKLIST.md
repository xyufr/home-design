# Verification and visual index

[Audit](REPORT.md) · [Per-model measurements and 16 comparison sheets](INVENTORY.md)

## Coverage

A check marks a performed action or inspection at the stated depth. The screenshots use local production builds from the original revision and the working branch. The live site was inspected separately before any source edits. No real user project or supplied photo was needed.

- [x] Browse all 12 furniture groups, 4 appliance groups, openings, wall colours and floor finishes. Compare every product pair and measure all default models programmatically. See the [inventory](INVENTORY.md) for individual review flags.
- [x] Inspect Project, recent projects, properties, placed room groups, toolbar and Settings. On the live sample, add, resize, recolour, rotate, nudge, delete, undo and redo a sofa. Restore the original item count.
- [x] In isolated local profiles, preview a multi-room layout and create a 6 × 5 m single room. Change the floor and wall finish. Draw a fifth wall on the plan and set a wall to 18 cm. Select walls through the test probe, add a door and window using the palette and verify four openings including the two template openings.
- [x] Exercise empty search, sofa search, double-click placement, 220 cm width, green fabric, keyboard rotation, nudge, duplicate, delete, undo and redo. Place a bed and the bundled CC0 GLB. Exercise the drag handler to position all three separately.
- [x] Export JSON and binary GLB. Check the GLB header and declared byte length. Import JSON with a fresh ID, compare openings and furniture, save and reload the project from IndexedDB. Test project migration and export filtering in Vitest.
- [x] Exercise plan, split, full 3D, top, isometric, perspective, walk entry and tour overlay. Switch languages, four themes, four quality choices, front-wall options and the performance monitor. Test routes and walk collision in Vitest.
- [x] Enter Real-time, Enhanced and Photorealistic modes, then Photo Reference Studio. Inspect the lighting, materials, output and AI panels. The images document mode entry and can include in-progress rendering.
- [x] View desktop and compact split, open and close both phone drawers. Validate all 220 WebPs, the three URL registries, geometry extents, instance movement, picking, export exclusion, material ownership and release.
- [x] Compare startup, idle, orbit, drag updates and repeated deletion. Record costs including the cases where metrics became worse. Check console, page errors and HTTP status codes in the scripted sessions.
- [ ] Physical touch and pen testing, assistive-technology review, individual user comprehension of every icon and complete French and Chinese layout review.
- [ ] Full pointer-lock walk, narrated tour playback, floor-plan recognition/calibration with real scans, photo segmentation and manual bindings with user data, paid or remote AI requests, high-resolution convergence and denoising, long video exports and independent GLB viewer validation.
- [ ] Exhaustive legacy-project and third-party GLB corpus, whole-day soak, discrete and integrated PC GPUs, low-end phones, Safari and Firefox, hardware counters and field latency. No production deployment.

## Icon inventory

All entries below are original paths in [ToolbarIcons.tsx](../../src/components/ToolbarIcons.tsx). The SVG uses a 24-unit view box, 1.8-unit round strokes and current text colour. [ActionIcons.tsx](../../src/components/ActionIcons.tsx) wraps common actions. Text and translated control names provide meaning. A Konva path renders the same lock on the plan.

- [x] Project and history — project, upload, undo, redo, save, saved, settings.
- [x] Drawing and measurement — select, pan, wall, calibrate, fit.
- [x] Canvas and Studio — layout2d, layoutSplit, layout3d, viewTop, viewIso, viewPerspective, viewWalk, viewTour, render, photoRef.
- [x] Editing, menus and properties — rotateLeft, rotateRight, duplicate, trash, edit, pin, lock, unlock, expand, collapse, down, right, up, moveUp, moveDown, close, plus, minus, search.
- [x] Tour and visibility — play, pause, previous, next, sound, mute, fullscreen, exit, show, hide, warning.
- [x] Library — furniture, appliances, openings, style, fBed, fChair, fStorage, kitchen, fTable, fBath, fDecor, plants, fFun, fPet. Sofas reuse furniture and wall decor uses photoRef. The appliance divisions are text headings.

The brand, measurement graphics, room layout preview, performance plot and 3D manipulation handles belong to their respective renderers. Custom models can use the existing generic ProductIcon. Openings retain a line drawing for failed downloads. Catalogue items use the real WebP, with accessible text on failure.

## Screenshot pairs

| Area | Original | Revised |
|---|---|---|
| Split | [Before](before/split.jpg) | [After](after/split.jpg) |
| Full 3D | [Before](before/room.jpg) | [After](after/room.jpg) |
| Plan | [Before](before/plan.jpg) | [After](after/plan.jpg) |
| Compact | [Before](before/compact.jpg) | [After](after/compact.jpg) |
| Project | [Before](before/project.jpg) | [After](after/project.jpg) |
| New | [Before](before/new.jpg) | [After](after/new.jpg) |
| Settings | [Before](before/settings.jpg) | [After](after/settings.jpg) |
| Monitor | [Before](before/monitor.jpg) | [After](after/monitor.jpg) |
| Placed | [Before](before/placed.jpg) | [After](after/placed.jpg) |
| Properties | [Before](before/properties.jpg) | [After](after/properties.jpg) |
| Opening | [Before](before/opening.jpg) | [After](after/opening.jpg) |
| Edited | [Before](before/edited.jpg) | [After](after/edited.jpg) |
| Top | [Before](before/top.jpg) | [After](after/top.jpg) |
| Isometric | [Before](before/iso.jpg) | [After](after/iso.jpg) |
| Perspective | [Before](before/perspective.jpg) | [After](after/perspective.jpg) |
| Walk | [Before](before/walk.jpg) | [After](after/walk.jpg) |
| Tour | [Before](before/tour.jpg) | [After](after/tour.jpg) |
| Studio | [Before](before/studio.jpg) | [After](after/studio.jpg) |
| Real-time | [Before](before/render-0.jpg) | [After](after/render-0.jpg) |
| Enhanced | [Before](before/render-1.jpg) | [After](after/render-1.jpg) |
| Photorealistic | [Before](before/render-2.jpg) | [After](after/render-2.jpg) |
| Reference | [Before](before/reference.jpg) | [After](after/reference.jpg) |
| Sofas | [Before](before/Sofas.jpg) | [After](after/Sofas.jpg) |
| Beds | [Before](before/Beds.jpg) | [After](after/Beds.jpg) |
| Desks and chairs | [Before](before/Desks.jpg) | [After](after/Desks.jpg) |
| Storage | [Before](before/Storage.jpg) | [After](after/Storage.jpg) |
| Kitchen | [Before](before/Kitchen.jpg) | [After](after/Kitchen.jpg) |
| Dining | [Before](before/Dining.jpg) | [After](after/Dining.jpg) |
| Bath | [Before](before/Bath.jpg) | [After](after/Bath.jpg) |
| Decor | [Before](before/Decor.jpg) | [After](after/Decor.jpg) |
| Plants | [Before](before/Plants.jpg) | [After](after/Plants.jpg) |
| Wall decor | [Before](before/Wall.jpg) | [After](after/Wall.jpg) |
| Entertainment | [Before](before/Entertainment.jpg) | [After](after/Entertainment.jpg) |
| Pets | [Before](before/Pets.jpg) | [After](after/Pets.jpg) |
| Appliances | [Before](before/Appliances.jpg) | [After](after/Appliances.jpg) |
| Doors and windows | [Before](before/Doors.jpg) | [After](after/Doors.jpg) |
| Walls and floor | [Before](before/Walls.jpg) | [After](after/Walls.jpg) |

[Additional 390 px phone capture](after/phone.jpg)
