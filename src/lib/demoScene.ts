import type { Scene } from '../types/scene';
import { createEmptyScene } from '../store/sceneStore';
import { t as tr, translate } from '../i18n';

/** the starter room's name before it was translated: still how old saves are recognised */
const DEMO_NAME = '示例房间';

/**
 * Is this the starter room (possibly edited)? Projects saved before the
 * `demo` flag existed are recognised by name and the demo's fixed wall ids.
 */
export function isDemoScene(s: Scene) {
  return s.demo === true || ((s.name === DEMO_NAME || s.name === translate('en', 'project.demo') || s.name === translate('fr', 'project.demo')) && s.walls.some((w) => w.id === 'w0'));
}

/** A 5 × 4 m starter room so a first visit shows something in 3D. */
export function demoScene(): Scene {
  const s = createEmptyScene(tr('project.demo'));
  s.demo = true;
  const t = s.settings.defaultWallThickness;
  const P = [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    { x: 5, y: 4 },
    { x: 0, y: 4 },
  ];
  s.walls = P.map((a, i) => ({ id: `w${i}`, a, b: P[(i + 1) % 4], thickness: t }));
  s.openings = [
    { id: 'o1', wallId: 'w0', type: 'window', offset: 2.5, width: 1.6, height: 1.3, sill: 0.9 },
    { id: 'o2', wallId: 'w2', type: 'door', offset: 1.0, width: 0.9, height: 2.1, sill: 0, swing: 1 },
  ];
  return s;
}
