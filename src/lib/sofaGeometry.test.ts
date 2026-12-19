import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { APPLIANCES } from './appliances';
import {
  buildArmchairBundle, buildCornerSofaBundle, buildSofaBundle, buildSofaSceneGroup,
  createSculptedCushion, createSeatPiping,
} from './sofaGeometry';
import { floorThumbnailUrl, furnitureThumbnailUrl, openingThumbnailUrl, UPGRADED_SOFA_IDS } from './furnitureThumbnails';

function assertFiniteGeometry(geo: THREE.BufferGeometry, label: string) {
  for (const attrName of ['position', 'normal', 'uv', 'color']) {
    const attr = geo.getAttribute(attrName);
    expect(attr, `${label} missing ${attrName}`).toBeDefined();
    for (let i = 0; i < attr.array.length; i++) {
      expect(Number.isFinite(attr.array[i]), `${label}.${attrName}[${i}] is not finite`).toBe(true);
    }
  }
  geo.computeBoundingBox();
  expect(geo.boundingBox).not.toBeNull();
  expect(Number.isFinite(geo.boundingBox!.min.x)).toBe(true);
  expect(Number.isFinite(geo.boundingBox!.max.x)).toBe(true);
}

describe('sofaGeometry', () => {
  it.each([[0.63, 0.75, 16], [0.91, 1.5, 26]])('keeps the welt attached to a %s × %s m seat', (w, d, rows) => {
    const seat = createSculptedCushion({
      w, h: 0.115, d, r: 0.042, frontDrop: 0.014, seamPinch: 0.0012, wrinkleAmp: 0.0007, seg: [18, 10, rows],
    });
    seat.translate(0.7, 0.4, -0.2);
    const cord = createSeatPiping(seat, 0.26);
    const top = seat.groups[2];
    const faces: THREE.Triangle[] = [];
    for (let i = top.start; i < top.start + top.count; i += 3) {
      const triangle = new THREE.Triangle();
      [triangle.a, triangle.b, triangle.c].forEach((p, j) =>
        p.fromBufferAttribute(seat.attributes.position, seat.index!.getX(i + j)));
      faces.push(triangle);
    }
    // Sample the tube centreline and the spans between rings. A flat rectangle
    // floats several millimetres above the front corners after the cushion drops.
    const rings: THREE.Vector3[] = [];
    const pos = cord.attributes.position;
    for (let i = 0; i < pos.count; i += 6) {
      rings.push(new THREE.Vector3().fromBufferAttribute(pos, i)
        .lerp(new THREE.Vector3().fromBufferAttribute(pos, i + 3), 0.5));
    }
    const nearest = new THREE.Vector3();
    for (const [i, p] of rings.entries()) {
      const mid = p.clone().lerp(rings[(i + 1) % rings.length], 0.5);
      for (const point of [p, mid]) {
        expect(faces.some(f => f.closestPointToPoint(point, nearest).distanceTo(point) < 0.0005)).toBe(true);
      }
    }
    expect(new THREE.Box3().setFromPoints(rings).getSize(new THREE.Vector3()).y).toBeGreaterThan(0.01);
    seat.dispose();
    cord.dispose();
  });

  it('builds finite, watertight merged geometries for 3-seat and 2-seat sofas', () => {
    for (const [w, d, h, seats] of [
      [2.14, 0.92, 0.82, 3],
      [1.66, 0.9, 0.82, 2],
      [2.6, 1.05, 0.9, 3], // resized
    ]) {
      const b = buildSofaBundle(w, d, h, seats);
      assertFiniteGeometry(b.fabric, `sofa-${seats}.fabric`);
      assertFiniteGeometry(b.piping, `sofa-${seats}.piping`);
      assertFiniteGeometry(b.base, `sofa-${seats}.base`);
      expect(b.accent).not.toBeNull();
      assertFiniteGeometry(b.accent!, `sofa-${seats}.accent`);
      expect(b.baseKind).toBe('oak');
      expect(b.shadows.length).toBe(1);
      b.fabric.dispose();
      b.piping.dispose();
      b.accent?.dispose();
      b.base.dispose();
    }
  });

  it('builds corner sofa natively for both right and left chaise with mirrored X bounds', () => {
    const right = buildCornerSofaBundle(2.4, 1.51, 0.85, 'right');
    const left = buildCornerSofaBundle(2.4, 1.51, 0.85, 'left');
    for (const [name, b] of [['right', right], ['left', left]] as const) {
      assertFiniteGeometry(b.fabric, `corner-${name}.fabric`);
      assertFiniteGeometry(b.piping, `corner-${name}.piping`);
      assertFiniteGeometry(b.base, `corner-${name}.base`);
      assertFiniteGeometry(b.accent!, `corner-${name}.accent`);
      expect(b.baseKind).toBe('plinth');
      expect(b.shadows.length).toBe(2);
    }
    // Chaise contact shadow x coordinate flips sign between right and left
    expect(right.shadows[1].x).toBeGreaterThan(0.3);
    expect(left.shadows[1].x).toBeLessThan(-0.3);
    expect(right.shadows[1].x).toBeCloseTo(-left.shadows[1].x, 4);

    for (const b of [right, left]) {
      b.fabric.dispose();
      b.piping.dispose();
      b.accent?.dispose();
      b.base.dispose();
    }
  });

  it('builds finite armchair geometry within its catalog footprint', () => {
    const b = buildArmchairBundle(0.84, 0.82, 0.84);
    assertFiniteGeometry(b.fabric, 'armchair.fabric');
    assertFiniteGeometry(b.piping, 'armchair.piping');
    assertFiniteGeometry(b.accent!, 'armchair.accent');
    assertFiniteGeometry(b.base, 'armchair.base');
    const box = new THREE.Box3().union(b.fabric.boundingBox!).union(b.base.boundingBox!);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(0.75);
    expect(size.x).toBeLessThan(0.95);
    expect(size.y).toBeGreaterThan(0.75);
    expect(size.y).toBeLessThan(0.95);
    b.fabric.dispose();
    b.piping.dispose();
    b.accent?.dispose();
    b.base.dispose();
  });

  it('links all 4 upgraded sofa IDs to static WebP thumbnails and builds scene groups cleanly', () => {
    for (const id of UPGRADED_SOFA_IDS) {
      expect(furnitureThumbnailUrl(id)?.split('?')[0]).toBe(`/thumbnails/furniture/${id}.webp`);
      const def = APPLIANCES.find((a) => a.id === id);
      expect(def).toBeDefined();
      const { group, dispose } = buildSofaSceneGroup({
        kind: def!.kind as 'sofa' | 'cornerSofa' | 'armchair',
        dims: def!.dims,
        color: def!.color,
      });
      expect(group.children.length).toBeGreaterThanOrEqual(4);
      dispose();
    }
    expect(furnitureThumbnailUrl('dining-table-4')?.split('?')[0]).toBe('/thumbnails/furniture/dining-table-4.webp');
    expect(furnitureThumbnailUrl('fridge')?.split('?')[0]).toBe('/thumbnails/furniture/fridge.webp');
    expect(openingThumbnailUrl('french')?.split('?')[0]).toBe('/thumbnails/openings/french.webp');
    expect(floorThumbnailUrl('herringbone')?.split('?')[0]).toBe('/thumbnails/floors/herringbone.webp');
    expect(furnitureThumbnailUrl('non-existent-item')).toBeNull();
  });
});
