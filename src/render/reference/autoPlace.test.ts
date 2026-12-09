import { describe, expect, it } from 'vitest';
import { demoScene } from '../../lib/demoScene';
import { furnitureCorners, polygonsOverlap } from '../../lib/geometry';
import { roomIndexAt, sceneRooms } from '../../lib/rooms';
import type { FurnitureItem, Scene, Wall } from '../../types/scene';
import { itemsInRoom, photoRoom, placePieces, roomOfPhoto, type PlaceRequest } from './autoPlace';
import { missingGroups } from './catalogMatch';
import { suggestTargets } from './targets';

const w = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.1 });
/** 6 × 4 m box split at x = 4: a 4 × 4 room (0) and a 2 × 4 room (1) */
const walls = [w('n', 0, 0, 6, 0), w('e', 6, 0, 6, 4), w('s', 6, 4, 0, 4), w('w', 0, 4, 0, 0), w('mid', 4, 0, 4, 4)];
const piece = (id: string, type: string, x: number, y: number, width: number, depth: number, rotation = 0): FurnitureItem =>
  ({ id, catalogId: id, name: id.toUpperCase(), type, dims: { width, depth, height: 1 }, position: { x, y }, rotation, elevation: 0, source: 'placeholder' }) as FurnitureItem;
const v2 = (x: number, y: number) => ({ x, y });
const scene = (furniture: FurnitureItem[]): Scene => ({ ...demoScene(), walls, openings: [], furniture, rooms: [] });
const stool: PlaceRequest['piece'] = { catalogId: 's', name: 'NORDVIKEN', type: 'Bar stool', dims: { width: 0.4, depth: 0.45, height: 1 }, elevation: 0, source: 'custom' };

describe('placing pieces from a photo', () => {
  it('lines bar stools up along the free side of the bar counter, facing it', () => {
    // a counter against the north wall: its front (+y) faces the room
    const counter = piece('bar', 'Bar counter', 2, 0.6, 1.6, 0.6);
    const s = scene([counter]);
    const out = placePieces(s, [{ kind: 'barStool', piece: stool, count: 2 }], 0);
    expect(out).toHaveLength(2);
    for (const f of out) {
      expect(f.position.y).toBeGreaterThan(0.9);
      expect(f.position.y).toBeLessThan(1.3);
      // facing the counter (-y): front (+local y) rotated by π
      expect(Math.abs(Math.cos(f.rotation) + 1)).toBeLessThan(1e-6);
      expect(polygonsOverlap(furnitureCorners(f), furnitureCorners(counter))).toBe(false);
    }
    expect(Math.abs(out[0].position.x - out[1].position.x)).toBeGreaterThan(0.4);
  });

  it('puts other pieces in a free spot of the photo room, clear of walls and furniture', () => {
    const sofa = piece('sofa', '3-seat sofa', 2, 2, 2, 0.9);
    const s = scene([sofa]);
    const shelf: PlaceRequest['piece'] = { catalogId: 'k', name: 'KALLAX', type: 'Shelving unit', dims: { width: 0.8, depth: 0.4, height: 1.5 }, elevation: 0, source: 'custom' };
    const [f] = placePieces(s, [{ kind: 'other', piece: shelf, count: 1 }], 0);
    const map = sceneRooms(s)!;
    expect(furnitureCorners(f).every((p) => roomIndexAt(map, p) === 0)).toBe(true);
    expect(polygonsOverlap(furnitureCorners(f), furnitureCorners(sofa))).toBe(false);
  });

  it('stands shelves with their back to a wall of the room, facing in', () => {
    const s = scene([piece('sofa', '3-seat sofa', 2, 2, 2, 0.9)]);
    const shelf: PlaceRequest['piece'] = { catalogId: 'k', name: 'KALLAX', type: 'Shelving unit', dims: { width: 0.8, depth: 0.4, height: 1.5 }, elevation: 0, source: 'custom' };
    const [f] = placePieces(s, [{ kind: 'wall', piece: shelf, count: 1 }], 0);
    const map = sceneRooms(s)!;
    expect(furnitureCorners(f).every((p) => roomIndexAt(map, p) === 0)).toBe(true);
    // back flush with a wall face (walls are 0.1 thick at x = 0, 4 and y = 0, 4)
    const back = v2(f.position.x + Math.sin(f.rotation) * 0.2, f.position.y - Math.cos(f.rotation) * 0.2);
    const toWall = Math.min(Math.abs(back.x - 0.05), Math.abs(back.x - 3.95), Math.abs(back.y - 0.05), Math.abs(back.y - 3.95));
    expect(toWall).toBeLessThan(0.03);
  });

  it('lets a rug lie under furniture', () => {
    const table = piece('t', 'Coffee table', 2, 2, 1, 0.6);
    const rug: PlaceRequest['piece'] = { catalogId: 'r', name: 'VOLLERSLEV', type: 'Rug, high pile', dims: { width: 2, depth: 1.33, height: 0.02 }, elevation: 0, source: 'custom' };
    const [f] = placePieces(scene([table]), [{ kind: 'rug', piece: rug, count: 1 }], 0);
    expect(Math.hypot(f.position.x - 2, f.position.y - 2)).toBeLessThan(0.5);
  });

  it('finds the room the photo shows from the items it binds', () => {
    const s = scene([piece('a', 'Sofa', 5, 1, 1, 1), piece('b', 'Table', 5, 3, 0.5, 0.5), piece('c', 'Bed', 2, 2, 1, 2)]);
    expect(photoRoom(s, [{ kind: 'furniture', id: 'a', slots: 'main' }, { kind: 'furniture', id: 'b', slots: 'main' }])).toBe(1);
    expect(photoRoom(s, [])).toBe(0);
  });

  it('preserves wall decor elevation and lets high wall items mount above low furniture while avoiding windows', () => {
    // surround room 0 walls with low furniture (height 0.9 m)
    const lowBench = (id: string, x: number, y: number, bw: number, bd: number): FurnitureItem =>
      ({ ...piece(id, 'TV bench', x, y, bw, bd), dims: { width: bw, depth: bd, height: 0.9 } });
    const s: Scene = {
      ...scene([
        lowBench('n1', 2, 0.35, 3.6, 0.5),
        lowBench('s1', 2, 3.65, 3.6, 0.5),
        lowBench('w1', 0.35, 2, 0.5, 3.6),
        lowBench('e1', 3.65, 2, 0.5, 3.6),
      ]),
      openings: [{ id: 'win', wallId: 'n', type: 'window', offset: 2, width: 3.4, height: 1.4, sill: 0.9 }],
    };
    const clock: PlaceRequest['piece'] = {
      catalogId: 'appliance:wall-clock',
      name: '挂钟 (圆形)',
      type: 'Round wall clock',
      dims: { width: 0.3, depth: 0.045, height: 0.3 },
      elevation: 1.75,
      source: 'appliance',
    };
    const [f] = placePieces(s, [{ kind: 'wall', piece: clock, count: 1 }], 0);
    expect(f).toBeDefined();
    expect(f.elevation).toBeCloseTo(1.75);
    // should not be placed across the north window (y near 0.08 with x in [0.3, 3.7])
    expect(f.position.y < 0.2 && f.position.x > 0.2 && f.position.x < 3.8).toBe(false);
  });
});

describe('the room a photo shows', () => {
  // living room + kitchen bar in room 0, a desk chair in room 1
  const sofa = piece('sofa', 'Sofa', 1, 3, 2, 0.9);
  const bar = piece('bar', 'Bar counter', 2, 0.6, 1.6, 0.6);
  const desk = piece('chair', 'Chair', 5, 2, 0.5, 0.5);
  const s = scene([sofa, bar, desk]);
  const segs = [
    { region: 'sofa' as const, label: 'sofa' },
    { region: 'countertop' as const, label: 'counter' },
    { region: 'chair' as const, label: 'chair' },
  ];
  const map = sceneRooms(s)!;

  it('is the room most recognised kinds stand in, not the one with a matching chair', () => {
    expect(roomOfPhoto(s, segs)).toBe(roomIndexAt(map, sofa.position));
  });

  it('binds the chair region only to chairs in that room, and reports it missing', () => {
    const items = itemsInRoom(s, roomOfPhoto(s, segs));
    expect(items.map((f) => f.id).sort()).toEqual(['bar', 'sofa']);
    expect(suggestTargets('chair', items, 'chair')).toEqual([]);
    const px = { data: new Uint8ClampedArray(10 * 10 * 4), width: 10, height: 10 };
    const mask = new Uint8Array(100).fill(1);
    const groups = missingGroups([{ label: 'chair', region: 'chair', mask, area: 100 }], px, items);
    expect(groups.map((g) => g.kind.key)).toEqual(['chair']);
  });

  it('is unknown (no filtering) when nothing in the photo points at a room', () => {
    expect(roomOfPhoto(s, [{ region: 'floor', label: 'floor' }])).toBeNull();
    expect(itemsInRoom(s, null)).toHaveLength(3);
  });
});
