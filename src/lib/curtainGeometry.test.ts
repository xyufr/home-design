import { describe, expect, it } from 'vitest';
import { buildCurtainPanelGeometry } from './curtainGeometry';

describe('curtainGeometry', () => {
  it('builds finite, valid pleated curtain BufferGeometry with UVs, normals and fold AO vertex colors', () => {
    const geo = buildCurtainPanelGeometry({ width: 0.28, height: 1.35, segX: 20, segY: 10 });
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    const col = geo.getAttribute('color');
    const norm = geo.getAttribute('normal');

    expect(pos).toBeTruthy();
    expect(uv).toBeTruthy();
    expect(col).toBeTruthy();
    expect(norm).toBeTruthy();
    expect(geo.index).toBeTruthy();
    expect(pos.count).toBe((20 + 1) * (10 + 1));

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      expect(col.getX(i)).toBeGreaterThanOrEqual(0.65);
      expect(col.getX(i)).toBeLessThanOrEqual(1.0);
    }
    // Verify genuine 3D fold depth along Z
    expect(maxZ - minZ).toBeGreaterThan(0.02);
    geo.dispose();
  });
});
