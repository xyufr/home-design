import { beforeEach, describe, expect, it, vi } from 'vitest';
import { roomIndexAt, sceneRooms } from './rooms';
import { useScene } from '../store/sceneStore';
import { demoScene } from './demoScene';
import type { Scene, Wall } from '../types/scene';
import { usePrefs } from '../store/prefsStore';

const w = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thickness: 0.1 });
/** 6 × 4 m box split by a wall at x = 4: a 4 × 4 room and a 2 × 4 room */
const walls = [w('n', 0, 0, 6, 0), w('e', 6, 0, 6, 4), w('s', 6, 4, 0, 4), w('w', 0, 4, 0, 0), w('mid', 4, 0, 4, 4)];

function scene(): Scene {
  const s = demoScene();
  return { ...s, walls, openings: [], furniture: [], rooms: [] };
}

describe('rooms', () => {
  it('finds each enclosed area, largest first', () => {
    const map = sceneRooms({ walls })!;
    expect(map.rooms).toHaveLength(2);
    expect(map.rooms[0].area).toBeGreaterThan(14);
    expect(map.rooms[0].area).toBeLessThan(16.5);
    expect(map.rooms[1].area).toBeGreaterThan(6.5);
    expect(map.rooms[1].area).toBeLessThan(8.5);
    expect(roomIndexAt(map, { x: 2, y: 2 })).toBe(0);
    expect(roomIndexAt(map, { x: 5, y: 2 })).toBe(1);
    expect(roomIndexAt(map, { x: 8, y: 2 })).toBe(-1);
    expect(map.rooms.map((r) => r.name)).toEqual(['Room 1', 'Room 2']);
  });

  it('names unnamed rooms in the UI language, following a switch', () => {
    try {
      usePrefs.getState().setLang('zh');
      expect(sceneRooms({ walls })!.rooms.map((r) => r.name)).toEqual(['房间 1', '房间 2']);
    } finally {
      usePrefs.getState().setLang('en');
    }
    expect(sceneRooms({ walls })!.rooms.map((r) => r.name)).toEqual(['Room 1', 'Room 2']);
  });

  it('keeps a name and lock with the room through its anchor', () => {
    const map = sceneRooms({ walls, rooms: [{ id: 'r', anchor: { x: 5, y: 1 }, name: '卧室', locked: true }] })!;
    expect(map.rooms[1]).toMatchObject({ name: '卧室', locked: true });
    expect(map.rooms[0].locked).toBe(false);
  });

  describe('locking', () => {
    beforeEach(() => useScene.getState().loadScene(scene()));
    const item = (x: number, y: number) =>
      useScene.getState().addFurniture({ catalogId: 't', name: 't', type: 'Chair', dims: { width: 0.5, depth: 0.5, height: 0.8 }, position: { x, y }, rotation: 0, elevation: 0, source: 'placeholder' });
    const pos = (id: string) => useScene.getState().scene.furniture.find((f) => f.id === id)!;

    it('stops furniture in a locked room from moving or rotating', () => {
      const id = item(2, 2);
      useScene.getState().updateRoom(0, { locked: true });
      useScene.getState().dragFurniture(id, { x: 2.5, y: 2 });
      useScene.getState().rotateFurniture(id, Math.PI / 2);
      useScene.getState().updateFurniture(id, { position: { x: 1, y: 1 }, color: '#123456' });
      expect(pos(id)).toMatchObject({ position: { x: 2, y: 2 }, rotation: 0, color: '#123456' });
      useScene.getState().updateRoom(0, { locked: false });
      useScene.getState().dragFurniture(id, { x: 2.5, y: 2 });
      expect(pos(id).position.x).toBeCloseTo(2.5);
    });

    it('keeps other furniture out of a locked room', () => {
      const id = item(5, 2);
      useScene.getState().updateRoom(0, { locked: true });
      useScene.getState().dragFurniture(id, { x: 2, y: 2 });
      expect(pos(id).position.x).toBe(5);
      useScene.getState().dragFurniture(id, { x: 5.2, y: 2.5 });
      expect(pos(id).position.x).toBeCloseTo(5.2);
    });

    it('takes no new furniture into a locked room, and says why', () => {
      useScene.getState().updateRoom(0, { locked: true });
      const messages: string[] = [];
      vi.stubGlobal('window', new EventTarget());
      window.addEventListener('irp:toast', (e) => messages.push((e as CustomEvent<string>).detail));
      const before = useScene.getState().scene.furniture.length;
      expect(item(2, 2)).toBe('');
      expect(useScene.getState().scene.furniture.length).toBe(before);
      expect(messages).toHaveLength(1);
      // the other room still takes it
      expect(item(5, 2)).not.toBe('');
      vi.unstubAllGlobals();
    });

    it('keeps dragged furniture inside the walls', () => {
      const id = item(2, 2);
      // into the north wall: stops flush against its inner face (y = 0.05 + 0.25)
      useScene.getState().dragFurniture(id, { x: 2, y: 0.1 });
      expect(pos(id).position.y).toBeCloseTo(0.3, 2);
      // right through the outer wall to the outside: refused
      useScene.getState().dragFurniture(id, { x: 2, y: -1 });
      expect(pos(id).position.y).toBeGreaterThan(0.29);
      // across the dividing wall into the other room: allowed
      useScene.getState().dragFurniture(id, { x: 5, y: 2 });
      expect(pos(id).position.x).toBeCloseTo(5);
      // with the setting off, it may cut into walls again
      useScene.getState().updateSettings({ keepInsideWalls: false, snapToWalls: false });
      useScene.getState().dragFurniture(id, { x: 5, y: 0.1 });
      expect(pos(id).position.y).toBeCloseTo(0.1);
    });

    it('nudges an item clear of a wall when it is turned', () => {
      const id = useScene.getState().addFurniture({ catalogId: 't', name: 't', type: 'Bed', dims: { width: 2, depth: 0.5, height: 0.5 }, position: { x: 2, y: 0.32 }, rotation: 0, elevation: 0, source: 'placeholder' });
      useScene.getState().rotateFurniture(id, Math.PI / 2);
      // now 2 m deep across the wall: pushed into the room
      expect(pos(id).position.y).toBeCloseTo(1.05, 2);
    });

    it('prevents selecting furniture in a locked room and clears selection on lock', () => {
      const lockedId = item(2, 2);
      const freeId = item(5, 2);
      useScene.getState().select({ kind: 'furniture', id: lockedId });
      expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: lockedId });

      // locking the room clears selection of furniture inside it
      useScene.getState().updateRoom(0, { locked: true });
      expect(useScene.getState().selection).toBeNull();

      // clicking/selecting locked furniture is refused
      useScene.getState().select({ kind: 'furniture', id: lockedId });
      expect(useScene.getState().selection).toBeNull();

      // furniture in unlocked room can still be selected, and clicking locked furniture keeps current selection
      useScene.getState().select({ kind: 'furniture', id: freeId });
      expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: freeId });
      useScene.getState().select({ kind: 'furniture', id: lockedId });
      expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: freeId });

      // unlocking restores selection
      useScene.getState().updateRoom(0, { locked: false });
      useScene.getState().select({ kind: 'furniture', id: lockedId });
      expect(useScene.getState().selection).toEqual({ kind: 'furniture', id: lockedId });
    });

    it('names a room once and edits the same entry after', () => {
      useScene.getState().updateRoom(1, { name: '书房' });
      useScene.getState().updateRoom(1, { locked: true });
      const rooms = useScene.getState().scene.rooms!;
      expect(rooms).toHaveLength(1);
      expect(rooms[0]).toMatchObject({ name: '书房', locked: true });
    });
  });
});
