import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { findBedDeck, findBedDecks, isBedFrame, showsMattress } from './bedMattress';

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d));
  m.position.set(x, y, z);
  return m;
};

/** 160×200 bed: side rails up to 0.35 m, slats at 0.25 m with gaps, headboard 1 m */
function bed() {
  const g = new THREE.Group();
  g.add(box(0.04, 0.35, 2.1, -0.82, 0.175, 0)); // left rail
  g.add(box(0.04, 0.35, 2.1, 0.82, 0.175, 0)); // right rail
  g.add(box(1.68, 1, 0.04, 0, 0.5, -1.03)); // headboard
  g.add(box(1.68, 0.35, 0.04, 0, 0.175, 1.03)); // footboard
  for (let z = -0.98; z <= 0.98; z += 0.1) g.add(box(1.6, 0.02, 0.06, 0, 0.24, z)); // slats
  return g;
}

describe('bed mattress', () => {
  it('recognises bare bed frames only', () => {
    const f = (type: string) => ({ type, source: 'custom' as const });
    expect(isBedFrame(f('Bed frame'))).toBe(true);
    expect(isBedFrame(f('Bed frame, high, w 2 storage boxes'))).toBe(true);
    expect(isBedFrame(f('Upholstered bed frame'))).toBe(true);
    expect(isBedFrame(f('Bed frame with mattress'))).toBe(false);
    expect(isBedFrame(f('Bunk bed frame'))).toBe(true);
    expect(isBedFrame(f('Day-bed frame with 2 drawers'))).toBe(true);
    expect(isBedFrame(f('Loft bed frame'))).toBe(true);
    expect(isBedFrame(f('Bed frame w storage and headboard'))).toBe(true);
    expect(isBedFrame(f('Ext bed frame with slatted bed base'))).toBe(true);
    expect(isBedFrame(f('Divan bed'))).toBe(true);
    expect(isBedFrame(f('Day-bed w 2 drawers/2 mattresses'))).toBe(false);
    expect(isBedFrame(f('Slatted bed base'))).toBe(false);
    expect(isBedFrame(f('Bedside table'))).toBe(false);
    expect(isBedFrame(f('Dog bed'))).toBe(false);
    expect(isBedFrame(f('Underbed storage box'))).toBe(false);
    expect(isBedFrame(f('Cover for bed frame'))).toBe(false);
    expect(isBedFrame(f('3-seat sofa-bed'))).toBe(false);
    expect(isBedFrame(f('Wardrobe'))).toBe(false);
    expect(showsMattress({ ...f('Bed frame'), mattress: false })).toBe(false);
    expect(showsMattress({ ...f('Wardrobe'), mattress: true })).toBe(true);
  });

  it('finds the slatted deck between rails, headboard and footboard', () => {
    const d = findBedDeck(bed())!;
    expect(d.y).toBeCloseTo(0.25, 2);
    expect(d.width).toBeGreaterThan(1.5);
    expect(d.width).toBeLessThan(1.66);
    expect(d.depth).toBeGreaterThan(1.9);
    expect(d.depth).toBeLessThan(2.08);
    expect(Math.abs(d.x)).toBeLessThan(0.05);
    expect(Math.abs(d.z)).toBeLessThan(0.08);
  });

  it('measures in the model frame even when the model is placed in a scene', () => {
    const parent = new THREE.Group();
    parent.position.set(3, 0, 2);
    parent.rotation.y = 1;
    const g = bed();
    parent.add(g);
    const d = findBedDeck(g)!;
    expect(Math.abs(d.x)).toBeLessThan(0.05);
    expect(Math.abs(d.z)).toBeLessThan(0.08);
    expect(d.width).toBeCloseTo(1.59, 1);
  });

  it('gives up on something without a deck', () => {
    expect(findBedDeck(box(0.5, 1.8, 0.5, 0, 0.9, 0))).toBeNull();
  });

  it('finds both decks of a bunk bed', () => {
    const g = bed(); // lower deck at 0.25
    for (const x of [-0.82, 0.82]) for (const z of [-1.03, 1.03]) g.add(box(0.05, 1.8, 0.05, x, 0.9, z)); // posts
    for (let z = -0.98; z <= 0.98; z += 0.1) g.add(box(1.6, 0.02, 0.06, 0, 1.4, z)); // upper slats
    g.add(box(0.04, 0.3, 2.1, -0.82, 1.55, 0)); // upper rails
    g.add(box(0.04, 0.3, 2.1, 0.82, 1.55, 0));
    const decks = findBedDecks(g, true);
    expect(decks.map((d) => +d.y.toFixed(2))).toEqual([1.41, 0.25]);
    expect(decks[1].width).toBeGreaterThan(1.5);
    expect(findBedDecks(g, false)).toHaveLength(1);
  });
});
