import type { FurnitureItem, Scene } from '../types/scene';
import { applianceDef, furnitureFromAppliance } from './appliances';
import { createEmptyScene } from '../store/sceneStore';
import { t as tr, translate } from '../i18n';

/** the starter room's name before it was translated: still how old saves are recognised */
const DEMO_NAME = '示例房间';

/**
 * Is this the starter room (possibly edited)? Projects saved before the
 * `demo` flag existed are recognised by name and the demo's fixed wall ids.
 */
export function isDemoScene(s: Scene) {
  return s.demo === true || ((s.name === DEMO_NAME || s.name === translate('en', 'project.demo') || s.name === translate('fr', 'project.demo')) && s.walls.some((w) => w.id === 'w0'));
}

// which way a piece faces (its front, +local y), as a plan rotation
const FACE = { down: 0, up: Math.PI, right: -Math.PI / 2, left: Math.PI / 2 };

/**
 * The starter flat a first visit opens on: a living room, a bedroom and a
 * small shower room (9 × 5 m), furnished from the house range (lib/appliances):
 * nothing to download.
 *
 *   (0,0) ──── living ──── (3.9,0) bath (5.5,0) ── bedroom 3.5 m ── (9,0)
 *     │  lamp   window      door  shower │ desk   window           │
 *     │                       │ vanity toilet chair                 │
 *     │  sofa rug coffee TV   └──(5.5,1.8)─┤               bed  ▐   │
 *     │                     dining       door                       │
 *     │door  armchair       table          │                        │
 *     └────────────────────────────────────┴──────── wardrobe ──────┘ (9,5)
 */
export function demoScene(): Scene {
  const s = createEmptyScene(tr('project.demo'));
  s.demo = true;
  const t = s.settings.defaultWallThickness;
  const h = t / 2;
  const wall = (id: string, ax: number, ay: number, bx: number, by: number) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: t });
  s.walls = [
    wall('w0', 0, 0, 3.9, 0), // living, top
    wall('w7', 3.9, 0, 5.5, 0), // bathroom, top
    wall('w1', 5.5, 0, 9, 0), // bedroom, top
    wall('w2', 9, 0, 9, 5), // bedroom, right
    wall('w3', 9, 5, 5.5, 5), // bedroom, bottom
    wall('w4', 5.5, 5, 0, 5), // living, bottom
    wall('w5', 0, 5, 0, 0), // living, left
    wall('w8', 5.5, 0, 5.5, 1.8), // bathroom | bedroom
    wall('w6', 5.5, 1.8, 5.5, 5), // living | bedroom
    wall('w9', 3.9, 1.8, 5.5, 1.8), // living | bathroom
    wall('w10', 3.9, 0, 3.9, 1.8), // living | bathroom
  ];
  s.openings = [
    { id: 'o1', wallId: 'w0', type: 'window', offset: 1.75, width: 1.6, height: 1.4, sill: 0.9 },
    { id: 'o2', wallId: 'w1', type: 'window', offset: 1.75, width: 1.4, height: 1.4, sill: 0.9 },
    { id: 'o3', wallId: 'w5', type: 'door', offset: 0.7, width: 0.9, height: 2.1, sill: 0, swing: 1 }, // entrance
    { id: 'o4', wallId: 'w6', type: 'door', offset: 0.8, width: 0.8, height: 2.1, sill: 0, swing: -1 }, // bedroom door, opening into the bedroom
    { id: 'o5', wallId: 'w10', type: 'door', offset: 0.6, width: 0.7, height: 2.1, sill: 0, swing: 1 }, // bathroom door on its side wall, opening into the living room
  ];
  s.rooms = [
    { id: 'demo-living', anchor: { x: 2.75, y: 2.5 }, name: tr('demo.living') },
    { id: 'demo-bedroom', anchor: { x: 7.25, y: 2.5 }, name: tr('demo.bedroom') },
    { id: 'demo-bathroom', anchor: { x: 4.7, y: 0.9 }, name: tr('demo.bathroom') },
  ];
  const piece = (key: string, id: string, x: number, y: number, rotation: number): FurnitureItem => ({ ...furnitureFromAppliance(applianceDef(id)!, { x, y }), id: `demo-${key}`, rotation });
  const depth = (id: string) => applianceDef(id)!.dims.depth;
  const gap = 0.02;
  const tvBench = applianceDef('tv-bench')!;
  const table = applianceDef('dining-table-4')!;
  const chairD = depth('dining-chair');
  const chairY = (side: -1 | 1) => 3.9 + side * (table.dims.depth / 2 + chairD / 2 + gap);
  const bed = applianceDef('bed-double')!;
  const bedX = 9 - h - gap - bed.dims.depth / 2;
  const bedsideX = 9 - h - gap - depth('bedside') / 2;
  const bedsideY = (side: -1 | 1) => 2.4 + side * (bed.dims.width / 2 + applianceDef('bedside')!.dims.width / 2 + gap);
  s.furniture = [
    // living room: sofa on the left wall facing the TV, a rug, coffee table and armchair between
    piece('rug', 'rug', 1.75, 2.3, FACE.right),
    piece('sofa', 'sofa-3', h + gap + depth('sofa-3') / 2, 2.3, FACE.right),
    piece('lamp', 'floor-lamp', 0.35, 0.95, 0),
    piece('coffee', 'coffee-table', 1.75, 2.3, FACE.right),
    piece('armchair', 'armchair', 1.9, 3.95, FACE.up),
    piece('tv', 'tv-bench', 3.2, 2.3, FACE.left),
    { ...piece('tv-set', 'tv-55', 3.2, 2.3, FACE.left), elevation: tvBench.dims.height }, // the TV on the bench
    // dining in the corner by the bedroom: a table and four chairs (pulled out just clear of it, or they count as collisions)
    piece('table', 'dining-table-4', 4.45, 3.9, 0),
    piece('chair1', 'dining-chair', 4.15, chairY(-1), FACE.down),
    piece('chair2', 'dining-chair', 4.75, chairY(-1), FACE.down),
    piece('chair3', 'dining-chair', 4.15, chairY(1), FACE.up),
    piece('chair4', 'dining-chair', 4.75, chairY(1), FACE.up),
    // bedroom: bed against the right wall, bedside tables, wardrobe, desk under the window
    piece('bed', 'bed-double', bedX, 2.4, FACE.left),
    piece('bedside1', 'bedside', bedsideX, bedsideY(-1), FACE.left),
    piece('bedside2', 'bedside', bedsideX, bedsideY(1), FACE.left),
    piece('wardrobe', 'wardrobe-3', 7.9, 5 - h - gap - depth('wardrobe-3') / 2, FACE.up),
    piece('desk', 'desk', 6.4, h + gap + depth('desk') / 2, FACE.down),
    piece('deskChair', 'office-chair', 6.4, h + gap + depth('desk') + gap + depth('office-chair') / 2, FACE.up),
    // shower room (1.6 × 1.8 m, door on its left side): shower in the far corner, toilet below it, vanity on the bottom wall
    piece('shower', 'shower', 5.5 - h - gap - 0.45, h + gap + 0.45, FACE.down),
    piece('toilet', 'toilet', 5.5 - h - gap - 0.33, 1.36, FACE.left),
    piece('vanity', 'vanity', 4.3, 1.8 - h - gap - 0.23, FACE.up),
  ];
  return s;
}
