import versions from './thumbnailVersions.json';
import { APPLIANCES } from './appliances';
import { FLOOR_MATERIALS } from './floorMaterials';
import { OPENING_STYLES } from './openingStyles';

/**
 * Registry mapping catalogue IDs (furniture, appliances, doors & windows,
 * and floor finishes) to their pre-generated static WebP studio thumbnails.
 *
 * All assets live under `public/thumbnails/{furniture,openings,floors}/` and
 * are rendered directly from the real 3D models & PBR materials via the
 * standalone Thumbnail Renderer (`/?generate-thumbnails`).
 */

export const UPGRADED_SOFA_IDS = ['sofa-3', 'sofa-2', 'corner-sofa', 'armchair'] as const;

export const FURNITURE_THUMBNAIL_IDS: ReadonlySet<string> = new Set(APPLIANCES.map((a) => a.id));
export const OPENING_THUMBNAIL_IDS: ReadonlySet<string> = new Set(OPENING_STYLES.map((o) => o.style));
export const FLOOR_THUMBNAIL_IDS: ReadonlySet<string> = new Set(FLOOR_MATERIALS.map((f) => f.id));

function versioned(key: string) {
  const digest = versions[key as keyof typeof versions];
  return `/thumbnails/${key}.webp${digest ? '?v=' + digest : ''}`;
}

/** Static 512×512 WebP studio thumbnail URL for any furniture or appliance ID. */
export function furnitureThumbnailUrl(id: string): string | null {
  return FURNITURE_THUMBNAIL_IDS.has(id) ? versioned(`furniture/${id}`) : null;
}

/** Static 512×512 WebP studio thumbnail URL for a door or window style. */
export function openingThumbnailUrl(style: string): string | null {
  return OPENING_THUMBNAIL_IDS.has(style) ? versioned(`openings/${style}`) : null;
}

/** Static 256×256 WebP 3D material sample thumbnail URL for a floor finish. */
export function floorThumbnailUrl(id: string): string | null {
  return FLOOR_THUMBNAIL_IDS.has(id) ? versioned(`floors/${id}`) : null;
}
