import { describe, expect, it } from 'vitest';
import { parseSceneJson } from './projectIO';
import { demoScene, isDemoScene } from './demoScene';

describe('scene JSON', () => {
  it('round-trips through export/import with a fresh id', () => {
    const s = demoScene();
    const back = parseSceneJson(JSON.stringify(s));
    expect(back.walls).toEqual(s.walls);
    expect(back.openings).toEqual(s.openings);
    expect(back.settings.wallHeight).toBe(2.5);
    expect(back.id).not.toBe(s.id);
  });
  it('rejects malformed files', () => {
    expect(() => parseSceneJson('{"foo":1}')).toThrow();
    expect(() => parseSceneJson(JSON.stringify({ ...demoScene(), version: 99 }))).toThrow();
  });

  it('recognises the demo room but not other projects', () => {
    const d = demoScene();
    expect(isDemoScene(d)).toBe(true);
    const { demo: _flag, ...legacy } = d; // saved before the flag existed
    void _flag;
    expect(isDemoScene(legacy)).toBe(true);
    expect(isDemoScene({ ...legacy, name: '我的公寓' })).toBe(false);
  });
});
