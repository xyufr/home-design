import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { APPLIANCES, isFurnitureKind } from './appliances';
import { buildFurnitureBundle, resolveFurnitureMaterial, type NonSofaFurnitureKind } from './furnitureGeometry';

describe('furnitureGeometry', () => {
  const nonSofaDefs = APPLIANCES.filter(
    (a) => isFurnitureKind(a.kind) && a.kind !== 'sofa' && a.kind !== 'cornerSofa' && a.kind !== 'armchair',
  );

  it('builds finite, NaN-free merged PBR geometry bundles for every house furniture piece', () => {
    expect(nonSofaDefs.length).toBeGreaterThanOrEqual(24);
    for (const def of nonSofaDefs) {
      const bundle = buildFurnitureBundle({
        kind: def.kind as NonSofaFurnitureKind,
        dims: def.dims,
        color: def.color,
        doors: def.doors,
        shelves: def.shelves,
      });
      expect(bundle.layers.length, `${def.id} has no layers`).toBeGreaterThanOrEqual(1);
      if (def.kind !== 'pendantLamp') {
        expect(bundle.shadows.length, `${def.id} has no contact shadow`).toBeGreaterThanOrEqual(1);
      }

      for (const layer of bundle.layers) {
        for (const attrName of ['position', 'normal', 'uv', 'color']) {
          const attr = layer.geometry.getAttribute(attrName);
          expect(attr, `${def.id}.${layer.slot} missing ${attrName}`).toBeDefined();
          const bad = Array.prototype.findIndex.call(attr.array, (v: number) => !Number.isFinite(v));
          expect(bad, `${def.id}.${layer.slot}.${attrName}[${bad}] is NaN/Inf`).toBe(-1);
        }
        layer.geometry.computeBoundingBox();
        expect(layer.geometry.boundingBox).not.toBeNull();
        expect(Number.isFinite(layer.geometry.boundingBox!.min.x)).toBe(true);
        expect(Number.isFinite(layer.geometry.boundingBox!.max.y)).toBe(true);
        const mat = resolveFurnitureMaterial(layer.role, def.color);
        expect(mat).toBeInstanceOf(THREE.Material);
        layer.geometry.dispose();
      }
    }
  });
});
