import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

/**
 * Lighting for Render Studio: 白天 / 黄昏 / 夜晚, or any .hdr / .exr file.
 * The skies are equirectangular float textures generated here (no download,
 * no licence question).
 *
 * The sun is a directional light in the raster modes. For path tracing it is
 * also painted into the sky as a disc a few times the real sun's size, so the
 * tracer samples it as an area light and shadows get soft edges.
 */
export type LightingPreset = 'day' | 'dusk' | 'night';

export interface Lighting {
  label: string;
  sky: SkyParams;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  sunColor: string;
  envIntensity: number;
  exposure: number;
  /**
   * auto exposure (path tracing): the average scene luminance is exposed to
   * this value, so day reads bright, dusk lower, night dark
   */
  exposureKey: number;
  /** warm ceiling lights in every room */
  roomLights: boolean;
}

export const LIGHTING: Record<LightingPreset, Lighting> = {
  day: {
    label: '白天',
    sky: { zenith: [0.18, 0.36, 0.85], horizon: [0.8, 0.88, 1.0], ground: [0.16, 0.15, 0.13], gradient: 0.45, glow: [1.6, 1.4, 1.1], glowWidth: 0.08 },
    sunAzimuth: 35,
    sunElevation: 55,
    sunIntensity: 3,
    sunColor: '#fff4e5',
    envIntensity: 1,
    exposure: 1,
    exposureKey: 0.18,
    roomLights: false,
  },
  dusk: {
    label: '黄昏',
    sky: { zenith: [0.12, 0.18, 0.42], horizon: [1.3, 0.62, 0.32], ground: [0.12, 0.09, 0.08], gradient: 0.3, glow: [3.0, 1.4, 0.6], glowWidth: 0.12 },
    sunAzimuth: 250,
    sunElevation: 8,
    sunIntensity: 2.2,
    sunColor: '#ffb070',
    envIntensity: 0.9,
    exposure: 1.15,
    exposureKey: 0.12,
    roomLights: true,
  },
  night: {
    label: '夜晚',
    sky: { zenith: [0.006, 0.01, 0.03], horizon: [0.025, 0.035, 0.07], ground: [0.005, 0.005, 0.006], gradient: 0.5, glow: [0.03, 0.04, 0.06], glowWidth: 0.05 },
    sunAzimuth: 120,
    sunElevation: 40,
    // moonlight
    sunIntensity: 0.12,
    sunColor: '#a9c0ff',
    envIntensity: 1,
    exposure: 1.4,
    exposureKey: 0.06,
    roomLights: true,
  },
};

type RGB = [number, number, number];
export interface SkyParams {
  zenith: RGB;
  horizon: RGB;
  ground: RGB;
  /** how quickly the sky turns from horizon to zenith colour */
  gradient: number;
  /** soft glow around the sun direction */
  glow: RGB;
  glowWidth: number;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** unit vector for an azimuth / elevation in degrees, in three.js' equirect convention */
export function directionFromAngles(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  return new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
}

/** angular radius of the painted sun: ~5× the real one, for soft shadow edges */
export const SUN_DISC_RADIUS = THREE.MathUtils.degToRad(1.4);

export interface SunDisc {
  direction: THREE.Vector3;
  /** irradiance it should give, like a DirectionalLight's intensity */
  intensity: number;
  color: THREE.Color;
}

/**
 * Builds a sky. With `disc`, the sun is painted in at the radiance that gives
 * the same light as a DirectionalLight of that intensity.
 */
export function proceduralSky(sky: SkyParams, sunDir: THREE.Vector3, disc: SunDisc | null = null, width = 2048): THREE.DataTexture {
  const height = width / 2;
  const data = new Float32Array(width * height * 4);
  const dir = new THREE.Vector3();
  const cosDisc = Math.cos(SUN_DISC_RADIUS);
  const solidAngle = 2 * Math.PI * (1 - cosDisc);
  // a DirectionalLight of intensity E lights a facing surface with E (three.js' physical units, ×π for Lambert)
  const discRadiance = disc ? (disc.intensity * Math.PI) / solidAngle / Math.PI : 0;
  for (let r = 0; r < height; r++) {
    // row 0 is v = 0, the bottom of the sphere (DataTextures are not flipped)
    const el = ((r + 0.5) / height - 0.5) * Math.PI;
    for (let c = 0; c < width; c++) {
      const az = ((c + 0.5) / width - 0.5) * 2 * Math.PI;
      dir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      let col: RGB = dir.y >= 0 ? mix(sky.horizon, sky.zenith, Math.pow(dir.y, sky.gradient)) : mix(sky.horizon, sky.ground, Math.min(1, -dir.y * 8));
      const d = dir.dot(sunDir);
      if (dir.y > -0.05) {
        const glow = Math.exp((d - 1) / sky.glowWidth);
        col = [col[0] + sky.glow[0] * glow, col[1] + sky.glow[1] * glow, col[2] + sky.glow[2] * glow];
      }
      if (disc && d > cosDisc) col = [disc.color.r * discRadiance, disc.color.g * discRadiance, disc.color.b * discRadiance];
      const i = (r * width + c) * 4;
      data[i] = col[0];
      data[i + 1] = col[1];
      data[i + 2] = col[2];
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** loads an equirectangular .hdr or .exr file chosen by the user */
export async function loadHdriFile(file: File): Promise<THREE.DataTexture> {
  const url = URL.createObjectURL(file);
  try {
    const loader = /\.exr$/i.test(file.name) ? new EXRLoader() : new HDRLoader();
    const tex = (await loader.loadAsync(url)) as THREE.DataTexture;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
  } finally {
    URL.revokeObjectURL(url);
  }
}
