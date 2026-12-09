/**
 * The AI Render prompt: a photoreal reconstruction and material transfer of
 * the 3D scene (Image 1) using real photos (Image 2…), never a redesign. The
 * text is English whatever the UI language: the model follows it best.
 * Lighting, material and geometry options swap or drop parts of it; the
 * visitor's own instructions are appended, or replace it all when edited.
 */

export type LightingOption = 'match' | 'daylight' | 'morning' | 'golden' | 'evening';
export type MaterialOption = 'match' | 'preserve' | 'enhance';
export type CameraMode = 'current' | 'eye' | 'dollhouse';

export const LIGHTING_OPTIONS: LightingOption[] = ['match', 'daylight', 'morning', 'golden', 'evening'];
export const MATERIAL_OPTIONS: MaterialOption[] = ['match', 'preserve', 'enhance'];

export interface GeometryLocks {
  layout: boolean;
  furniture: boolean;
  camera: boolean;
}

export interface PromptOptions {
  lighting: LightingOption;
  material: MaterialOption;
  geometry: GeometryLocks;
  camera: CameraMode;
  /** reference photos sent after Image 1 */
  references: number;
  /** extra instructions from the visitor, appended */
  custom: string;
}

export const DEFAULT_PROMPT_OPTIONS: PromptOptions = {
  lighting: 'match',
  material: 'match',
  geometry: { layout: true, furniture: true, camera: true },
  camera: 'current',
  references: 1,
  custom: '',
};

const bullets = (lines: (string | false | null | undefined)[]) =>
  lines
    .filter((l): l is string => !!l)
    .map((l) => `* ${l}`)
    .join('\n');

const LIGHTING_TEXT: Record<Exclude<LightingOption, 'match'>, string> = {
  daylight: 'Natural daylight: soft, neutral daylight (about 5500–6500 K) entering through the existing windows, with gentle shadows.',
  morning: 'Morning sunlight: low, crisp sunlight entering through the existing windows, slightly cool ambient light, long soft shadows.',
  golden: 'Golden hour: warm, low-angle sunlight streaming through the existing windows, long warm shadows and a soft glow.',
  evening: 'Warm evening lighting: dusk outside the windows, the interior lit by warm artificial light (about 2700–3000 K) from plausible ceiling lights and lamps.',
};

/** the caption sent just before each image */
export function imageCaption(index: number, total: number): string {
  if (index === 0) return 'Image 1 — the architectural 3D scene (controls room geometry, furniture layout, object dimensions and camera viewpoint):';
  if (index === 1) return 'Image 2 — real-world reference photograph (controls furniture appearance, materials, textures, colors and lighting):';
  return `Image ${index + 1} of ${total} — additional real-world reference photograph (more angles and details of the furniture and interior):`;
}

export function buildPrompt(o: PromptOptions): string {
  const refs = o.references > 0;
  const g = o.geometry;
  const refWords = o.references > 1 ? 'Image 2 and the additional reference photographs' : 'Image 2';
  const intro = refs
    ? `Transform Image 1, the architectural 3D scene, into an ultra-photorealistic interior photograph using ${refWords} as real-world appearance ${o.references > 1 ? 'references' : 'reference'}.`
    : 'Transform Image 1, the architectural 3D scene, into an ultra-photorealistic interior photograph. No reference photograph is given: derive realistic materials from the colors and material types visible in Image 1.';

  const priority = refs
    ? `REFERENCE PRIORITY:\n${bullets([
        'Image 1 is the primary reference for room geometry, furniture placement, dimensions, orientation, camera position, perspective and composition.',
        `${o.references > 1 ? 'Image 2 and additional photographs define' : 'Image 2 defines'} real-world materials, furniture appearance, textures, colors, lighting and decorative details.`,
        'When references conflict, prioritize Image 1 for geometry and spatial layout, and prioritize the real photographs for material appearance.',
      ])}`
    : '';

  const geometry = `GEOMETRY PRESERVATION:\n${bullets([
    g.layout && 'Preserve the original architectural structure.',
    g.furniture && 'Preserve all furniture positions, dimensions and orientations.',
    g.layout && 'Preserve walls, doors, windows and openings.',
    g.camera && 'Preserve the original camera perspective and framing.',
    g.furniture && 'Do not add, remove, resize or relocate furniture.',
    (g.layout || g.furniture) && 'Do not redesign the room.',
    g.camera && refs && 'Do not copy the camera angle from the reference photographs.',
    !g.layout && !g.furniture && !g.camera && 'Keep the room recognisably the same as Image 1.',
  ])}`;

  const camera =
    o.camera === 'dollhouse'
      ? `VIEW TYPE:\n${bullets([
          'Image 1 is a dollhouse cutaway: an elevated view into the rooms with the ceiling removed and the walls nearest the camera cut away or lowered.',
          'Keep the cutaway exactly as shown: do not add a ceiling, do not close the cut walls, keep the cut wall tops clean like an architectural section model.',
          'Render it as a real photograph of a full-size apartment cutaway (not a miniature or scale model), with real materials and natural light.',
        ])}`
      : o.camera === 'eye'
        ? `VIEW TYPE:\n${bullets(['Image 1 is taken standing inside the room at eye level (about 1.6 m): keep the full walls and the ceiling, keep vertical lines vertical.'])}`
        : '';

  const material =
    o.material === 'preserve'
      ? `MATERIALS (PRESERVE ORIGINAL):\n${bullets([
          'Keep the colors, material types and finishes of each surface exactly as in Image 1, made photorealistic.',
          refs && 'Use the reference photographs only as cues for realism (texture detail, sheen, imperfections, lighting), not to change colors or materials.',
          'Generate realistic fabric fibers, natural wrinkles and cushions.',
          'Reproduce authentic wood grain, flooring and cabinet finishes matching the colors of Image 1.',
          'Add physically plausible roughness, reflections and subtle surface imperfections.',
        ])}`
      : o.material === 'enhance'
        ? `MATERIALS (ENHANCE EXISTING):\n${bullets([
            'Keep the color palette and material type of each surface in Image 1, upgraded to rich, high-quality real-world materials.',
            refs && 'Take finish quality, texture detail and styling cues from the reference photographs.',
            'Generate realistic fabric fibers, natural wrinkles and cushions.',
            'Reproduce authentic wood grain, natural stone, flooring and cabinet finishes with fine detail.',
            'Reproduce wallpaper patterns, painted walls, glass and metal surfaces.',
            'Add physically plausible roughness, reflections and subtle surface imperfections.',
          ])}`
        : `REALISTIC MATERIAL TRANSFER:\n${bullets([
            refs ? 'Replace simplified 3D materials with realistic materials extracted from the reference photographs.' : 'Replace simplified 3D materials with realistic real-world materials matching the colors of Image 1.',
            refs && 'Reproduce the actual furniture designs and colors.',
            'Generate realistic fabric fibers, natural wrinkles and cushions.',
            'Reproduce authentic wood grain, flooring and cabinet finishes.',
            'Reproduce wallpaper patterns, painted walls, glass and metal surfaces.',
            refs && 'Replace temporary modeling colors with the corresponding real-world materials when supported by the reference photographs.',
            'Add physically plausible roughness, reflections and subtle surface imperfections.',
          ])}`;

  const lighting = `PHOTOREALISTIC LIGHTING:\n${bullets([
    o.lighting === 'match' ? (refs ? 'Reproduce the lighting atmosphere of the reference photographs.' : 'Natural daylight entering through the existing windows.') : LIGHTING_TEXT[o.lighting],
    'Realistic global illumination.',
    'Natural indirect lighting.',
    'Physically plausible ambient occlusion.',
    'Accurate contact shadows.',
    'Realistic reflections on wood, glass and stone.',
    'Balanced exposure and natural white balance.',
    'Avoid excessive brightness and artificial HDR effects.',
  ])}`;

  const quality = `IMAGE QUALITY:\n${bullets([
    'Professional architectural interior photography.',
    'DSLR photographic realism.',
    'Natural lived-in residential atmosphere.',
    'Fine material details.',
    'Realistic depth and shadows.',
    'High-resolution output.',
    'Clean, sharp and natural image.',
  ])}`;

  const avoid = `STRICTLY AVOID:\n${bullets([
    'White clay appearance.',
    'Plastic-looking furniture.',
    'CGI appearance.',
    'Cartoon or illustration style.',
    'Artificial grain and rendering noise.',
    'Distorted furniture.',
    g.layout && 'Incorrect room geometry.',
    'Floating objects.',
    g.furniture && 'Invented furniture.',
    'Excessive decoration.',
    'Software interface elements.',
  ])}`;

  const custom = o.custom.trim() ? `ADDITIONAL INSTRUCTIONS (they never override geometry preservation):\n${o.custom.trim()}` : '';

  const closing = [
    refs
      ? 'The final result must look like a real photograph of the exact apartment represented in Image 1, with the realistic materials and appearance of the reference photographs.'
      : 'The final result must look like a real photograph of the exact apartment represented in Image 1.',
    'Generate a single photorealistic image, maintaining the aspect ratio and camera composition of Image 1.',
  ].join('\n');

  return [intro, 'This is a photorealistic reconstruction and material transfer task, NOT an interior redesign.', priority, geometry, camera, material, lighting, quality, avoid, custom, closing].filter(Boolean).join('\n\n');
}
