import { describe, expect, it } from 'vitest';
import { demoScene, isDemoScene } from './demoScene';
import { computeAllCollisions } from './geometry';
import { roomIndexAt, sceneRooms } from './rooms';
import { applianceDef, isFurnitureGroup } from './appliances';

describe('starter flat (first visit)', () => {
  const s = demoScene();

  it('is a one-bedroom flat: a living room, a bedroom and a small shower room', () => {
    expect(isDemoScene(s)).toBe(true);
    const map = sceneRooms(s)!;
    expect(map.rooms).toHaveLength(3);
    expect(map.rooms.map((r) => r.meta?.id).sort()).toEqual(['demo-bathroom', 'demo-bedroom', 'demo-living']);
    expect(s.openings.filter((o) => o.type === 'door')).toHaveLength(3);
    expect(s.furniture.some((f) => f.catalogId === 'bathtub')).toBe(false);
    expect(map.rooms.find((r) => r.meta?.id === 'demo-bathroom')!.area).toBeLessThan(3);
  });

  it('has its basic furniture, none overlapping another or a wall', () => {
    expect(s.furniture.length).toBeGreaterThanOrEqual(12);
    expect(computeAllCollisions(s.furniture, s.walls)).toEqual({});
  });

  it('puts each piece in the right room', () => {
    const map = sceneRooms(s)!;
    const roomOf = (id: string) => map.rooms.find((r) => r.index === roomIndexAt(map, s.furniture.find((f) => f.id === id)!.position))?.meta?.id;
    for (const id of ['demo-sofa', 'demo-tv', 'demo-table', 'demo-chair1']) expect(roomOf(id)).toBe('demo-living');
    for (const id of ['demo-bed', 'demo-wardrobe', 'demo-desk']) expect(roomOf(id)).toBe('demo-bedroom');
    for (const id of ['demo-toilet', 'demo-vanity', 'demo-shower']) expect(roomOf(id)).toBe('demo-bathroom');
  });

  it('is furnished from the built-in range only: nothing to download', () => {
    for (const f of s.furniture) {
      expect(f.source, f.id).toBe('appliance');
      expect(applianceDef(f.catalogId), f.id).not.toBeNull();
      expect(f.modelUrl, f.id).toBeUndefined();
    }
    for (const id of ['demo-sofa', 'demo-bed', 'demo-wardrobe', 'demo-table', 'demo-rug']) {
      expect(isFurnitureGroup(applianceDef(s.furniture.find((f) => f.id === id)!.catalogId)), id).toBe(true);
    }
  });
});
