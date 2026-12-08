import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mergeAndDispose, mergeBoxes, mergeTemplateParts, unitBox, unitCylinder, unitPlane, unitSphere } from './sharedGeometries';

describe('sharedGeometries', () => {
  it('returns cached singleton unit geometries', () => {
    expect(unitBox()).toBe(unitBox());
    expect(unitPlane()).toBe(unitPlane());
    expect(unitCylinder(24)).toBe(unitCylinder(24));
    expect(unitCylinder(24)).not.toBe(unitCylinder(36));
    expect(unitSphere(8, 5)).toBe(unitSphere(8, 5));
  });

  it('merges multiple boxes into one BufferGeometry preserving bounds and triangle count', () => {
    const g = mergeBoxes([
      { p: [0, 0.5, 0], s: [2, 1, 0.2] },
      { p: [3, 1, 0], s: [1, 2, 0.2] },
    ]);
    const tris = (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    expect(tris).toBe(24);
    expect(g.boundingBox!.min.x).toBeCloseTo(-1, 5);
    expect(g.boundingBox!.max.x).toBeCloseTo(3.5, 5);
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 5);
    expect(g.boundingBox!.max.y).toBeCloseTo(2, 5);
    g.dispose();
  });

  it('merges rotated template parts and disposes sources via mergeAndDispose', () => {
    const merged = mergeTemplateParts(unitPlane(), [
      { p: [0, 1, 0], s: [0.5, 0.5, 1], rot: [0, 0, Math.PI / 4] },
      { p: [1, 0, 0], s: [0.5, 0.5, 1] },
    ]);
    const tris = (merged.index ? merged.index.count : merged.getAttribute('position').count) / 3;
    expect(tris).toBe(4);
    merged.dispose();

    const a = new THREE.BoxGeometry(1, 1, 1);
    const b = new THREE.BoxGeometry(1, 1, 1);
    const combined = mergeAndDispose([a, b]);
    const cTris = (combined.index ? combined.index.count : combined.getAttribute('position').count) / 3;
    expect(cTris).toBe(24);
    combined.dispose();
  });
});
