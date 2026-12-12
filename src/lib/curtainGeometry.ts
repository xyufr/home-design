import * as THREE from 'three';

/**
 * Procedural sculpted architectural curtain geometry with soft S-wave pleats,
 * top header pinch gather, natural gravity flare toward the hem, real-world
 * metre UVs (for linen PBR normal/roughness tiling), and baked fold-valley
 * vertex ambient occlusion.
 */

export interface CurtainPanelOptions {
  /** Panel width along wall X (metres) */
  width: number;
  /** Panel drop height along Y (metres) */
  height: number;
  /** Horizontal mesh subdivisions (adaptive by quality tier) */
  segX: number;
  /** Vertical mesh subdivisions */
  segY?: number;
  /** Number of full wave pleats across the panel width */
  pleats?: number;
  /** Peak-to-trough pleat depth along Z (metres) */
  depth?: number;
  /** Subtle horizontal fullness flare at the bottom hem (metres) */
  hemFlare?: number;
  /** Phase offset so left/right panels mirror naturally */
  phase?: number;
  /** UV tile size in metres (matched to fabric_linen library size ~0.26 m) */
  tileMeters?: number;
  /** Fold-valley vertex AO darkening strength (0..0.35) */
  foldAo?: number;
}

/**
 * Builds a single vertical pleated drape panel centered in X at 0,
 * hanging downward from y = 0 (rod header) to y = -height (hem),
 * projecting softly outward along +Z (flip via parent scale-z = -1 if needed).
 */
export function buildCurtainPanelGeometry(opts: CurtainPanelOptions): THREE.BufferGeometry {
  const {
    width,
    height,
    segX,
    segY = 10,
    pleats = Math.max(3, Math.round(width / 0.085)),
    depth = 0.048,
    hemFlare = 0.018,
    phase = 0,
    tileMeters = 0.28,
    foldAo = 0.22,
  } = opts;

  const cols = Math.max(8, Math.round(segX));
  const rows = Math.max(4, Math.round(segY));
  const vertCount = (cols + 1) * (rows + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  const twoPiPleats = Math.PI * 2 * pleats;
  // Approximate real cloth width accounting for sinusoidal fold arc length (~1.45×)
  const clothU = (width * 1.45) / tileMeters;
  const clothV = height / tileMeters;

  let vi = 0;
  let ui = 0;
  let ci = 0;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 = top header at rod, 1 = bottom hem
    const y = -v * height;
    // Soft catenary relaxation: tight structured pinch pleats at top, gentler billowing waves near hem
    const topTight = 1 - Math.exp(-v * 7.5);
    const hemRelax = 0.72 + 0.36 * Math.sin(v * Math.PI * 0.75);
    const widthScale = 1 + (hemFlare / Math.max(0.15, width)) * Math.pow(v, 1.35);
    // Subtle vertical gravity sag outward near middle-bottom
    const bellyZ = Math.sin(v * Math.PI) * 0.008;

    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const baseX = (u - 0.5) * width * widthScale;
      const angle = u * twoPiPleats + phase
        + 0.44 * Math.sin(8 * u + phase) * v + 0.27 * Math.sin(3.2 * v + 5 * u);
      // Primary S-fold + soft secondary harmonic so pleats look organic rather than pure sine waves
      const wave = Math.sin(angle) + 0.16 * Math.sin(angle * 2 + 0.45);
      // Slight lateral gather compression along pleat peaks
      const pinchX = Math.cos(angle) * depth * 0.14 * (1 - v * 0.45);
      const z = (wave * 0.5 + 0.5) * depth * (0.55 + 0.45 * topTight * hemRelax) + bellyZ;

      positions[vi++] = baseX + pinchX;
      positions[vi++] = y + v ** 4 * (0.005 * wave + 0.004 * Math.sin(9 * u + phase));
      positions[vi++] = z;

      uvs[ui++] = u * clothU;
      uvs[ui++] = (1 - v) * clothV;

      // Baked vertex AO: inner fold valleys (wave < 0) and top rod header crease are subtly shaded
      const valley = Math.max(0, -wave * 0.5 + 0.5); // 0 on crest, 1 in deep valley
      const topShade = Math.max(0, 1 - v * 5) * 0.08;
      const ao = Math.max(0.68, 1 - valley * foldAo - topShade);
      // Subtle warm sunlight lift on outer crests
      colors[ci++] = Math.min(1, ao * 1.01);
      colors[ci++] = Math.min(1, ao * 1.0);
      colors[ci++] = Math.min(1, ao * 0.985);
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = a + (cols + 1);
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
