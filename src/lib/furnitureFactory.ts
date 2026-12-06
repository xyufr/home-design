import type { FurnitureItem, Vec2 } from '../types/scene';
import { ikeaFranceUrl, modelUrl, thumbnailUrl, type CatalogItem } from './catalog';

const PALETTE = ['#c9b79c', '#9fb3c8', '#b5c9a8', '#d6a99a', '#b9a8d6', '#d8c98a', '#a8cbd1'];

export function colorFor(key: string) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

export function furnitureFromCatalog(item: CatalogItem, position: Vec2): Omit<FurnitureItem, 'id'> {
  return {
    catalogId: item.id,
    name: item.name,
    type: item.type,
    variant: item.variant,
    dims: { ...item.dims },
    position,
    rotation: 0,
    elevation: 0,
    source: 'ikea',
    modelUrl: modelUrl(item.id),
    productUrl: ikeaFranceUrl(item.productUrl, item.id),
    imageUrl: thumbnailUrl(item.imagePath) ?? undefined,
    color: colorFor(item.categoryPath[0] ?? item.type),
  };
}
