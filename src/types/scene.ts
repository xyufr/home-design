/**
 * Scene JSON — the single source of truth shared by the 2D and 3D editors.
 *
 * Coordinate system (all lengths in metres):
 *  - Plan space (2D): x → right, y → down (screen convention).
 *  - World space (3D, Three.js): Y up. Plan (x, y) maps to world (x, 0, y).
 *  - Furniture rotation `rotation` is in radians, clockwise on the plan
 *    (matches Konva). In Three.js it becomes `rotation.y = -rotation`.
 *  - Furniture local axes: width along local x, depth along local y (plan)
 *    / local z (3D). The "front" of an item faces local +y / +z.
 */

export const SCENE_VERSION = 1;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Wall {
  id: string;
  a: Vec2;
  b: Vec2;
  /** metres */
  thickness: number;
  /** metres; falls back to scene.settings.wallHeight when undefined */
  height?: number;
  /** 3D opacity, 0–1; undefined = solid */
  opacity?: number;
  /** paint colour (#rrggbb); falls back to scene.settings.wallColor when undefined */
  color?: string;
}

export type OpeningType = 'door' | 'window';

/**
 * Visual style. Doors: single leaf, glazed leaf, French (two glazed leaves),
 * double panel, bi-fold, sliding glass. Windows: single sash, two casements.
 */
export type OpeningStyle = 'single' | 'glazed' | 'french' | 'double' | 'bifold' | 'sliding' | 'sash' | 'casement2';

export interface Opening {
  id: string;
  wallId: string;
  type: OpeningType;
  /** distance in metres from wall.a to the opening centre */
  offset: number;
  width: number;
  height: number;
  /** height of the bottom edge above the floor (0 for doors) */
  sill: number;
  /** door swing side: 1 or -1 (which side of the wall the leaf opens to) */
  swing?: 1 | -1;
  /** doors: shut (leaves closed in 3D and blocking walk mode); undefined = open */
  closed?: boolean;
  /** undefined = the type's default style */
  style?: OpeningStyle;
}

export interface Dimensions {
  /** metres, along local x */
  width: number;
  /** metres, along local y/z */
  depth: number;
  /** metres, vertical */
  height: number;
}

/** appliance = built-in generic model (lib/appliances), drawn from primitives */
export type FurnitureSource = 'custom' | 'placeholder' | 'appliance';

/** a point of the user's own tour route: a stop, or (via) a point the route passes through */
export interface TourPoint extends Vec2 {
  via?: boolean;
}

export interface FurnitureItem {
  id: string;
  /** built-in piece ("appliance:<id>", lib/appliances) or custom model id */
  catalogId: string;
  name: string;
  /** the user's own name for this piece (shown instead of the product name); unset = the product name */
  label?: string;
  type: string;
  variant?: string;
  dims: Dimensions;
  /** plan position of the footprint centre */
  position: Vec2;
  /** radians, clockwise on plan */
  rotation: number;
  /** metres above floor */
  elevation: number;
  /** locked by the user in the 已添加 list: it can't be selected, moved, edited or deleted; undefined = unlocked */
  locked?: boolean;
  source: FurnitureSource;
  /** custom model asset key "asset:<id>" (the GLB stays in IndexedDB) */
  modelUrl?: string;
  productUrl?: string;
  imageUrl?: string;
  color?: string;
  /** number of doors of a built-in cabinet (lib/appliances); undefined = its default */
  doors?: number;
  /** number of shelf boards of a shelving item (lib/appliances); undefined = its default */
  shelves?: number;
  /** side of a corner sofa's chaise, seen facing the sofa (lib/appliances); undefined = right */
  chaise?: 'left' | 'right';
  /** fridge door hinge side, seen facing the fridge (lib/appliances); undefined = right */
  hinge?: 'left' | 'right';
  /** draw a mattress on the bed deck in 3D; undefined = on for bare bed frames (lib/bedMattress) */
  mattress?: boolean;
  /** dims were enlarged once to match the loaded 3D model (catalogue size was too small) */
  fittedToModel?: boolean;
  /** user manually edited dims: scale the loaded 3D model to match item.dims */
  scaleModel?: boolean;
  /**
   * Render Studio material choices per material slot of the model (slot index →
   * library material id, or "original"); unset slots are matched automatically
   */
  materials?: Record<string, string>;
}

export interface BackgroundImage {
  /** data URL of the plan image (kept inline so exported JSON is self-contained) */
  src: string;
  /** pixel size of the source image */
  pixelWidth: number;
  pixelHeight: number;
  /** plan position of the image top-left corner, metres */
  x: number;
  y: number;
  /** metres per image pixel (set by calibration) */
  metersPerPixel: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

export interface SceneSettings {
  /** default storey height, metres */
  wallHeight: number;
  defaultWallThickness: number;
  gridSize: number;
  snapToGrid: boolean;
  snapToWalls: boolean;
  /** if true, a drag that would collide is rejected */
  preventCollisions: boolean;
  /** if true, collisions are neither shown (no red outlines or warnings) nor blocked; undefined = off */
  ignoreCollisions?: boolean;
  /** 锁定墙体: walls, doors and windows can't be selected, moved, added or changed; undefined = off */
  lockWalls?: boolean;
  /** furniture may not cut into walls or leave the indoors; undefined = on */
  keepInsideWalls?: boolean;
  /**
   * Where first-person walking starts: an opening id (door), "auto" for the
   * first door, or undefined / "centre" for the plan centre (the default).
   */
  walkEntry?: string;
  /**
   * The guided tour's stops, in order, as plan points (usually room centres).
   * Unset or empty: the tour visits every room, nearest first. A point with
   * `via` is passed through without stopping (it bends the route).
   */
  tourStops?: TourPoint[];
  /** wall paint, CSS hex; undefined = default warm white */
  wallColor?: string;
  /** floor material id (see lib/floorMaterials); undefined = default oak */
  floorMaterial?: string;
}

/**
 * What the user set for a room. Rooms themselves are not stored: they are the
 * floor areas the walls enclose (lib/rooms). A room keeps its settings through
 * wall edits by owning the entry whose anchor lies inside it.
 */
export interface RoomMeta {
  id: string;
  /** a plan point inside the room */
  anchor: Vec2;
  name?: string;
  /** furniture in a locked room cannot be moved or rotated, nor moved in */
  locked?: boolean;
  /** place in the 已添加 list, set by dragging; rooms without one follow, by name */
  order?: number;
}

export interface Scene {
  version: number;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  settings: SceneSettings;
  background: BackgroundImage | null;
  walls: Wall[];
  openings: Opening[];
  furniture: FurnitureItem[];
  rooms?: RoomMeta[];
  /** true for the built-in starter room; it is replaced when a floor plan is uploaded */
  demo?: boolean;
  /** Render Studio settings (lighting, materials, tone, sampling), restored when the studio opens */
  render?: {
    studio?: Record<string, unknown>;
    /** Photo Reference Studio: photos (ids; the images stay in IndexedDB), region bindings, light estimate, layer settings */
    reference?: Record<string, unknown>;
  };
}

export type Selection =
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | { kind: 'furniture'; id: string }
  | null;
