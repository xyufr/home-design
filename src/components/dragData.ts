import type { OpeningStyle } from '../types/scene';
import type { CatalogItem } from '../lib/catalog';

/** The catalog item being dragged from the library (HTML5 DnD can only carry strings). */
let dragged: CatalogItem | null = null;
const MIME = 'application/x-irp-catalog';

export function startCatalogDrag(e: React.DragEvent, item: CatalogItem) {
  dragged = item;
  e.dataTransfer.setData(MIME, item.id);
  e.dataTransfer.effectAllowed = 'copy';
}

export function getDraggedCatalogItem(e: React.DragEvent): CatalogItem | null {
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
