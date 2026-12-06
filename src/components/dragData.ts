import type { FurnitureItem, OpeningStyle, Vec2 } from '../types/scene';
import type { CatalogItem } from '../lib/catalog';
import { furnitureFromCatalog } from '../lib/furnitureFactory';

/** builds the item that a library drag would drop at a plan point */
export type FurnitureMaker = (position: Vec2) => Omit<FurnitureItem, 'id'>;

/** What is being dragged from the library (HTML5 DnD can only carry strings). */
let dragged: FurnitureMaker | null = null;
const MIME = 'application/x-irp-catalog';

/**
 * Drag only the card's picture (line icon or product photo), not the whole
 * card with its text: a copy of it, without the + button and background, is
 * put off-screen for the browser to snapshot, then removed.
 */
function setIconDragImage(e: React.DragEvent, size = 64) {
  const card = e.currentTarget as HTMLElement;
  const src = card.querySelector<HTMLElement>('.product-img img, .product-img svg, svg');
  if (!src || !e.dataTransfer.setDragImage) return;
  const ghost = document.createElement('div');
  Object.assign(ghost.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    width: `${size}px`,
    height: `${size}px`,
    display: 'grid',
    placeItems: 'center',
    color: getComputedStyle(src).color, // line icons draw in currentColor
    pointerEvents: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  const copy = src.cloneNode(true) as HTMLElement | SVGElement;
  copy.removeAttribute('class');
  copy.setAttribute('width', String(size));
  copy.setAttribute('height', String(size));
  // keep the look the card's stylesheet gives it (catalogue icons are darkened by a filter)
  Object.assign(copy.style, { width: `${size}px`, height: `${size}px`, objectFit: 'contain', filter: getComputedStyle(src).filter });
  ghost.appendChild(copy);
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, size / 2, size / 2);
  setTimeout(() => ghost.remove(), 0);
}

export function startFurnitureDrag(e: React.DragEvent, id: string, make: FurnitureMaker) {
  dragged = make;
  e.dataTransfer.setData(MIME, id);
  e.dataTransfer.effectAllowed = 'copy';
  setIconDragImage(e);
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
  setIconDragImage(e, 56);
}

export function getDraggedOpeningStyle(e: React.DragEvent): OpeningStyle | null {
  return e.dataTransfer.types.includes(OPENING_MIME) ? draggedStyle : null;
}

export function endOpeningDrag() {
  draggedStyle = null;
}
