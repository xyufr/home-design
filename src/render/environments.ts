import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { t } from '../i18n';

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
    get label() {
      return t('studio.light.day');
    },
    sky: { zenith: [0.22, 0.42, 0.88], horizon: [0.85, 0.91, 1.0], ground: [0.22, 0.21, 0.19], gradient: 0.42, glow: [1.8, 1.55, 1.2], glowWidth: 0.09 },
    sunAzimuth: 42,
    sunElevation: 48,
    sunIntensity: 2.6,
    sunColor: '#fff6ea',
    envIntensity: 1.05,
    exposure: 1,
    exposureKey: 0.20,
    roomLights: false,
  },
  dusk: {
    get label() {
      return t('studio.light.dusk');
    },
    sky: { zenith: [0.12, 0.18, 0.42], horizon: [1.3, 0.62, 0.32], ground: [0.12, 0.09, 0.08], gradient: 0.3, glow: [3.0, 1.4, 0.6], glowWidth: 0.12 },
    sunAzimuth: 250,
    sunElevation: 10,
    sunIntensity: 2.2,
    sunColor: '#ffb070',
    envIntensity: 0.9,
    exposure: 1.15,
    exposureKey: 0.13,
    roomLights: true,
  },
  night: {
    get label() {
      return t('studio.light.night');
    },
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

/**
 * Independent lighting profiles for the two main architectural render modes:
 *  - iso:      open-top isometric floorplan (even daylight, soft grounding shadows, no ceiling)
 *  - interior: eye-level catalogue-style interior photography (real ceiling, natural daylight streaming
 *              through windows + soft indirect bounce + subtle warm interior fill)
 */
export type LightingProfile = 'iso' | 'interior';

export interface SceneLightingProfile {
  id: LightingProfile;
  label: string;
  description: string;
  lighting: LightingPreset;
  environment: string;
  envIntensity: number;
  sun: boolean;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  sunColor: string;
  sunSoftness: number;
  roomLights: boolean;
  roomLightIntensity: number;
  cutaway: 'lower' | 'hide' | 'none';
  ceiling: 'auto' | 'show' | 'hide';
  toneMapping: 'aces' | 'agx' | 'neutral';
  autoExposure: boolean;
  exposureComp: number;
  whiteBalance: number;
  tint: number;
}

export const SCENE_LIGHTING_PROFILES: Record<LightingProfile, SceneLightingProfile> = {
  iso: {
    id: 'iso',
    get label() {
      return t('studio.profile.iso');
    },
    get description() {
      return t('studio.profile.isoDesc');
    },
    lighting: 'day',
    environment: 'overcast',
    envIntensity: 1.05,
    sun: true,
    sunAzimuth: 42,
    sunElevation: 48,
    sunIntensity: 2.5,
    sunColor: '#fff6ea',
    sunSoftness: 2.8,
    roomLights: false,
    roomLightIntensity: 0.4,
    cutaway: 'lower',
    ceiling: 'auto',
    toneMapping: 'agx',
    autoExposure: true,
    exposureComp: 0.1,
    whiteBalance: 6300,
    tint: 0,
  },
  interior: {
    id: 'interior',
    get label() {
      return t('studio.profile.interior');
    },
    get description() {
      return t('studio.profile.interiorDesc');
    },
    lighting: 'day',
    environment: 'overcast',
    envIntensity: 1.45,
    sun: true,
    sunAzimuth: 35,
    sunElevation: 28,
    sunIntensity: 4.0,
    sunColor: '#fff5e6',
    sunSoftness: 3.4,
    roomLights: true,
    roomLightIntensity: 0.45,
    cutaway: 'none',
    ceiling: 'auto',
    toneMapping: 'agx',
    autoExposure: true,
    exposureComp: 0.15,
    whiteBalance: 6100,
    tint: 0,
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
  const cosDisc = Math.cos(SUN_DISC_RADIUS);
  const solidAngle = 2 * Math.PI * (1 - cosDisc);
  // a DirectionalLight of intensity E lights a facing surface with E (three.js' physical units, ×π for Lambert)
  const discRadiance = disc ? (disc.intensity * Math.PI) / solidAngle / Math.PI : 0;
  const discR = disc ? disc.color.r * discRadiance : 0;
  const discG = disc ? disc.color.g * discRadiance : 0;
  const discB = disc ? disc.color.b * discRadiance : 0;
  const sunX = sunDir.x, sunY = sunDir.y, sunZ = sunDir.z;
  const invGlowW = 1 / sky.glowWidth;
  const [hr, hg, hb] = sky.horizon;
  const [zr, zg, zb] = sky.zenith;
  const [gr, gg, gb] = sky.ground;
  const [glr, glg, glb] = sky.glow;

  // precompute azimuth trig once instead of width * height times
  const cosAz = new Float32Array(width);
  const sinAz = new Float32Array(width);
  for (let c = 0; c < width; c++) {
    const az = ((c + 0.5) / width - 0.5) * 2 * Math.PI;
    cosAz[c] = Math.cos(az);
    sinAz[c] = Math.sin(az);
  }

  for (let r = 0; r < height; r++) {
    // row 0 is v = 0, the bottom of the sphere (DataTextures are not flipped)
    const el = ((r + 0.5) / height - 0.5) * Math.PI;
    const sinEl = Math.sin(el);
    const cosEl = Math.cos(el);
    const hasGlow = sinEl > -0.05;
    // base sky colour depends only on elevation (constant across the whole row)
    let baseR: number, baseG: number, baseB: number;
    if (sinEl >= 0) {
      const t = Math.pow(sinEl, sky.gradient);
      baseR = hr + (zr - hr) * t;
      baseG = hg + (zg - hg) * t;
      baseB = hb + (zb - hb) * t;
    } else {
      const t = Math.min(1, -sinEl * 8);
      baseR = hr + (gr - hr) * t;
      baseG = hg + (gg - hg) * t;
      baseB = hb + (gb - hb) * t;
    }
    const sunYSinEl = sinEl * sunY;
    const sunXCosEl = cosEl * sunX;
    const sunZCosEl = cosEl * sunZ;
    let i = r * width * 4;
    for (let c = 0; c < width; c++, i += 4) {
      const d = cosAz[c] * sunXCosEl + sunYSinEl + sinAz[c] * sunZCosEl;
      if (disc && d > cosDisc) {
        data[i] = discR;
        data[i + 1] = discG;
        data[i + 2] = discB;
      } else if (hasGlow) {
        const glow = Math.exp((d - 1) * invGlowW);
        data[i] = baseR + glr * glow;
        data[i + 1] = baseG + glg * glow;
        data[i + 2] = baseB + glb * glow;
      } else {
        data[i] = baseR;
        data[i + 1] = baseG;
        data[i + 2] = baseB;
      }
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
    const loader = /\.exr$/i.test(file.name)
      ? new (await import('three/examples/jsm/loaders/EXRLoader.js')).EXRLoader()
      : new HDRLoader();
    const tex = (await loader.loadAsync(url)) as THREE.DataTexture;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    return tex;
  } finally {
    URL.revokeObjectURL(url);
  }
}
