import type { FurnitureItem, Scene } from '../types/scene';
import { ikeaFranceUrl, modelUrl, thumbnailUrl } from './catalog';
import { colorFor } from './furnitureFactory';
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

/** an IKEA piece the site hosts itself (public/ikea/), so the first visit loads its model and photo without Hugging Face */
interface DemoPiece {
  id: string;
  name: string;
  type: string;
  variant: string;
  /** metres; set by hand where the catalogue only has an estimate */
  dims: [number, number, number];
  image: string;
  url: string;
  cat: string;
}

const P = {
  sofa: { id: '09305704', name: 'SÖDERHAMN', type: '3-seat sofa', variant: 'Viarp beige/brown', dims: [1.98, 0.99, 0.83], image: '/thumbnails/de/de4d5fdfd31135b14c0a20f1.jpg', url: 'https://www.ikea.com/ie/en/p/soederhamn-3-seat-sofa-viarp-beige-brown-s09305704/', cat: '700640' },
  armchair: { id: '29430504', name: 'EKTORP', type: 'Armchair', variant: 'Tallmyra dark green', dims: [1.04, 0.88, 0.88], image: '/thumbnails/c8/c896685244a66b50e2e2cfb4.jpg', url: 'https://www.ikea.com/de/en/p/ektorp-armchair-tallmyra-dark-green-s29430504/', cat: 'fu002' },
  coffee: { id: '00541418', name: 'HOLMERUD', type: 'Coffee table', variant: 'dark-brown', dims: [0.9, 0.55, 0.4], image: '/thumbnails/bb/bb1e605983b0cea4b9b967f5.jpg', url: 'https://www.ikea.com/us/en/p/holmerud-coffee-table-dark-brown-00541418/', cat: 'fu002' },
  tv: { id: '50507025', name: 'BOASTAD', type: 'TV bench', variant: 'black/oak veneer', dims: [1.214, 0.421, 0.451], image: '/thumbnails/ce/ce4c17ce37a4a137e3b5382e.jpg', url: 'https://www.ikea.com/kr/en/p/boastad-tv-bench-black-oak-veneer-50507025/', cat: 'st001' },
  lamp: { id: '30540016', name: 'KLÖVING', type: 'Floor lamp', variant: 'anthracite', dims: [0.35, 0.35, 1.47], image: '/thumbnails/d8/d80c872d35eba63fabc52ebf.jpg', url: 'https://www.ikea.com/fi/en/p/kloeving-floor-lamp-anthracite-30540016/', cat: 'li001' },
  table: { id: '30428982', name: 'NORRÅKER', type: 'Table', variant: 'birch', dims: [1.25, 0.74, 0.74], image: '/thumbnails/82/8270ba8b665b29b9b1a476a2.jpg', url: 'https://www.ikea.com/ae/en/p/norraker-table-birch-30428982/', cat: 'fu002' },
  chair: { id: '00211088', name: 'STEFAN', type: 'Chair', variant: 'brown-black', dims: [0.42, 0.49, 0.9], image: '/thumbnails/85/85c42eda93de675f0c5a0e1c.jpg', url: 'https://www.ikea.com/us/en/p/stefan-chair-brown-black-00211088/', cat: 'fu002' },
  bed: { id: '09006936', name: 'BRIMNES', type: 'Bed frame with storage', variant: 'white/Luröy', dims: [1.56, 2.06, 0.47], image: '/thumbnails/ae/ae6db770d78bdebf56386ac6.jpg', url: 'https://www.ikea.com/ie/en/p/brimnes-bed-frame-with-storage-white-luroey-s09006936/', cat: 'bm001' },
  bedside: { id: '30378680', name: 'MUSKEN', type: 'Bedside table', variant: 'brown', dims: [0.45, 0.38, 0.58], image: '/thumbnails/e6/e659533832d7e1d5f7890244.jpg', url: 'https://www.ikea.cn/cn/en/p/musken-bedside-table-brown-30378680/', cat: 'bm001' },
  wardrobe: { id: '09429728', name: 'PAX / GRIMO', type: 'Wardrobe combination', variant: 'white/white', dims: [1.5, 0.6, 2.012], image: '/thumbnails/39/39dd7bd71f53560fa4895632.jpg', url: 'https://www.ikea.com/fi/en/p/pax-grimo-wardrobe-combination-white-white-s09429728/', cat: 'st001' },
  desk: { id: '00485224', name: 'RIDSPÖ', type: 'Desk', variant: 'oak', dims: [1.4, 0.7, 0.77], image: '/thumbnails/e4/e4d13f1ae3dd7e7c98995ce8.jpg', url: 'https://www.ikea.com/us/en/p/ridspoe-desk-oak-00485224/', cat: 'fu004' },
  deskChair: { id: '00570000', name: 'ROSENTORP', type: 'Chair', variant: 'black', dims: [0.44, 0.53, 0.91], image: '/thumbnails/68/685baac4f0932153f85a23a1.jpg', url: 'https://www.ikea.com/us/en/p/rosentorp-chair-black-00570000/', cat: 'fu002' },
} satisfies Record<string, DemoPiece>;

// which way a piece faces (its front, +local y), as a plan rotation
const FACE = { down: 0, up: Math.PI, right: -Math.PI / 2, left: Math.PI / 2 };

function piece(key: string, p: DemoPiece, x: number, y: number, rotation: number): FurnitureItem {
  const [width, depth, height] = p.dims;
  return {
    id: `demo-${key}`,
    catalogId: p.id,
    name: p.name,
    type: p.type,
    variant: p.variant,
    dims: { width, depth, height },
    position: { x, y },
    rotation,
    elevation: 0,
    source: 'ikea',
    modelUrl: modelUrl(p.id),
    productUrl: ikeaFranceUrl(p.url, p.id),
    imageUrl: thumbnailUrl(p.image) ?? undefined,
    color: colorFor(p.cat),
  };
}

/**
 * The starter flat a first visit opens on: a living room, a bedroom and a
 * small shower room (9 × 5 m), with basic IKEA furniture from the site's own copy.
 *
 *   (0,0) ──── living ──── (3.9,0) bath (5.5,0) ── bedroom 3.5 m ── (9,0)
 *     │  lamp   window      door  shower │ desk   window           │
 *     │                       │ vanity toilet chair                 │
 *     │  sofa coffee TV       └──(5.5,1.8)─┤               bed  ▐   │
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
  const builtIn = (key: string, catalogId: string, x: number, y: number, rotation: number): FurnitureItem => ({ ...furnitureFromAppliance(applianceDef(catalogId)!, { x, y }), id: `demo-${key}`, rotation });
  const gap = 0.02;
  s.furniture = [
    // living room: sofa on the left wall facing the TV, coffee table and armchair between
    piece('sofa', P.sofa, h + gap + 0.495, 2.3, FACE.right),
    piece('lamp', P.lamp, 0.35, 0.95, 0),
    piece('coffee', P.coffee, 1.75, 2.3, FACE.right),
    piece('armchair', P.armchair, 1.9, 3.95, FACE.up),
    piece('tv', P.tv, 3.2, 2.3, FACE.left),
    { ...builtIn('tv-set', 'tv-55', 3.2, 2.3, FACE.left), elevation: P.tv.dims[2] }, // the TV on the bench
    // dining in the corner by the bedroom: a table and four chairs (pulled out just clear of it, or they count as collisions)
    piece('table', P.table, 4.45, 3.9, 0),
    piece('chair1', P.chair, 4.15, 3.275, FACE.down),
    piece('chair2', P.chair, 4.75, 3.275, FACE.down),
    piece('chair3', P.chair, 4.15, 4.525, FACE.up),
    piece('chair4', P.chair, 4.75, 4.525, FACE.up),
    // bedroom: bed against the right wall, bedside tables, wardrobe, desk under the window
    piece('bed', P.bed, 9 - h - gap - 1.03, 2.4, FACE.left),
    piece('bedside1', P.bedside, 9 - h - gap - 0.19, 1.37, FACE.left),
    piece('bedside2', P.bedside, 9 - h - gap - 0.19, 3.43, FACE.left),
    piece('wardrobe', P.wardrobe, 7.9, 5 - h - gap - 0.3, FACE.up),
    piece('desk', P.desk, 6.4, h + gap + 0.35, FACE.down),
    piece('deskChair', P.deskChair, 6.4, 1.08, FACE.up),
    // shower room (1.6 × 1.8 m, door on its left side): shower in the far corner, toilet below it, vanity on the bottom wall
    builtIn('shower', 'shower', 5.5 - h - gap - 0.45, h + gap + 0.45, FACE.down),
    builtIn('toilet', 'toilet', 5.5 - h - gap - 0.33, 1.36, FACE.left),
    builtIn('vanity', 'vanity', 4.3, 1.8 - h - gap - 0.23, FACE.up),
  ];
  return s;
}
