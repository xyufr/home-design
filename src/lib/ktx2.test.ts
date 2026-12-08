import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { estimateTextureBytes } from './ktx2';

describe('ktx2 texture memory estimation', () => {
  it('computes exact compressed mipmap byte size for KTX2 CompressedTexture', () => {
    // 1024x1024 BC7/ASTC 4x4 (1 byte/texel) + 512x512 mip
    const mip0 = { data: new Uint8Array(1024 * 1024), width: 1024, height: 1024 };
    const mip1 = { data: new Uint8Array(512 * 512), width: 512, height: 512 };
    const tex = new THREE.CompressedTexture([mip0, mip1], 1024, 1024, THREE.RGBA_ASTC_4x4_Format);
    expect(estimateTextureBytes(tex)).toBe(1024 * 1024 + 512 * 512);
    tex.dispose();
  });

  it('computes uncompressed RGBA8 and FloatType sizes with mipmap factor', () => {
    const rgba = new THREE.DataTexture(new Uint8Array(512 * 512 * 4), 512, 512, THREE.RGBAFormat, THREE.UnsignedByteType);
    rgba.generateMipmaps = true;
    expect(estimateTextureBytes(rgba)).toBeCloseTo((512 * 512 * 4 * 4) / 3, 0);

    const flt = new THREE.DataTexture(new Float32Array(256 * 128 * 4), 256, 128, THREE.RGBAFormat, THREE.FloatType);
    flt.generateMipmaps = false;
    expect(estimateTextureBytes(flt)).toBe(256 * 128 * 16);

    rgba.dispose();
    flt.dispose();
  });
});
