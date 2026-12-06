import type { FurnitureItem, OpeningStyle, Vec2 } from '../types/scene';
import type { CatalogItem } from '../lib/catalog';
import { furnitureFromCatalog } from '../lib/furnitureFactory';

/** builds the item that a library drag would drop at a plan point */
export type FurnitureMaker = (position: Vec2) => Omit<FurnitureItem, 'id'>;

/** What is being dragged from the library (HTML5 DnD can only carry strings). */
let dragged: FurnitureMaker | null = null;
const MIME = 'application/x-irp-catalog';

export function startFurnitureDrag(e: React.DragEvent, id: string, make: FurnitureMaker) {
  dragged = make;
  e.dataTransfer.setData(MIME, id);
  e.dataTransfer.effectAllowed = 'copy';
}

export function startCatalogDrag(e: React.DragEvent, item: CatalogItem) {
  startFurnitureDrag(e, item.id, (p) => furnitureFromCatalog(item, p));
}

export function getDraggedFurniture(e: React.DragEvent): FurnitureMaker | null {
  return e.dataTransfer.types.includes(MIME) ? dragged : null;
}

/** A door / window style being dragged from the openings palette. */
const OPENING_MIME = 'application/x-irp-opening';
let draggedStyle: OpeningStyle | null = null;

export function startOpeningDrag(e: React.DragEvent, style: OpeningStyle) {
  draggedStyle = style;
  e.dataTransfer.setData(OPENING_MIME, style);
  e.dataTransfer.effectAllowed = 'copy';
}

export function getDraggedOpeningStyle(e: React.DragEvent): OpeningStyle | null {
  return e.dataTransfer.types.includes(OPENING_MIME) ? draggedStyle : null;
}

export function endOpeningDrag() {
  draggedStyle = null;
}
