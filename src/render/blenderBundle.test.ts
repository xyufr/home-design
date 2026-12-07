import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { blenderMatrix, encodeRgbe, toBlender } from './blenderBundle';

describe('Blender bundle', () => {
  it('maps three.js Y-up to Blender Z-up like the glTF importer', () => {
    expect(toBlender(new THREE.Vector3(1, 2, 3))).toEqual([1, -3, 2]);
  });

  it('converts a camera matrix: position and viewing direction', () => {
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(1, 1.5, 4);
    cam.lookAt(1, 1.5, 0); // looking along three.js −Z = Blender +Y
    cam.updateMatrixWorld();
    const m = blenderMatrix(cam.matrixWorld);
    expect(m[0][3]).toBeCloseTo(1);
    expect(m[1][3]).toBeCloseTo(-4);
    expect(m[2][3]).toBeCloseTo(1.5);
    // a camera looks along its local −Z: third column negated
    expect(-m[0][2]).toBeCloseTo(0);
    expect(-m[1][2]).toBeCloseTo(1);
    expect(-m[2][2]).toBeCloseTo(0);
    // up stays up (Blender +Z)
    expect(m[2][1]).toBeCloseTo(1);
  });

  it('encodes Radiance RGBE scanlines, top row first', () => {
    // 1×2 image, bottom-up input: row 0 is the bottom pixel
    const data = new Float32Array([0.5, 0.25, 0, 1, 3, 3, 3, 1]);
    const out = encodeRgbe(data, 1, 2, true);
    const text = new TextDecoder().decode(out);
    expect(text.startsWith('#?RADIANCE')).toBe(true);
    expect(text).toContain('-Y 2 +X 1\n');
    const px = out.subarray(out.length - 8);
    // top pixel = (3,3,3): exponent 2 → mantissa 3·256/4 = 192
    expect([...px.subarray(0, 4)]).toEqual([192, 192, 192, 130]);
    // bottom pixel = (0.5, 0.25, 0): exponent 0 → 128, 64, 0
    expect([...px.subarray(4, 8)]).toEqual([128, 64, 0, 128]);
  });
});
