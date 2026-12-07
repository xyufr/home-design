import { t as tr, type MessageKey } from '../i18n';

/** Wall paint palettes: four families of 30 swatches (5 depths × 6 tones). */

export interface PaintColor {
  hex: string;
  name: string;
}

export interface PaintFamily {
  id: string;
  label: string;
  /** CSS gradient for the family tab */
  preview: string;
  colors: PaintColor[];
}

type Tone = MessageKey extends `paint.tone.${infer T}` ? T : never;

function hsl(h: number, s: number, l: number) {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

/** rows = depth (light → dark), columns = tones of the family */
function family(id: string, tones: { tone: string; h: number; s: number }[], lights: number[]): PaintFamily {
  const colors: PaintColor[] = [];
  lights.forEach((l, row) => {
    for (const t of tones) {
      // greys/neutrals keep low saturation; colours lose some as they darken
      const s = Math.max(0, t.s - row * (t.s > 20 ? 6 : 0));
      const tone = t.tone as Tone;
      colors.push({
        hex: hsl(t.h, s, l),
        get name() {
          return tr('paint.name', { depth: tr(`paint.depth.${row as 0 | 1 | 2 | 3 | 4}`), tone: tr(`paint.tone.${tone}`) });
        },
      });
    }
  });
  const mid = colors.slice(6, 12).map((c) => c.hex);
  return {
    id,
    get label() {
      return tr(`paint.family.${id as 'neutral' | 'warm' | 'rose' | 'cool'}`);
    },
    preview: `linear-gradient(90deg, ${mid.join(', ')})`, colors };
}

export const PAINT_FAMILIES: PaintFamily[] = [
  family(
    'neutral',
    [
      { tone: 'warmWhite', h: 40, s: 18 },
      { tone: 'coolGrey', h: 205, s: 8 },
      { tone: 'grey', h: 0, s: 0 },
      { tone: 'stone', h: 60, s: 6 },
      { tone: 'greige', h: 28, s: 10 },
      { tone: 'beige', h: 45, s: 28 },
    ],
    [94, 82, 64, 42, 18],
  ),
  family(
    'warm',
    [
      { tone: 'cream', h: 48, s: 85 },
      { tone: 'apricot', h: 32, s: 85 },
      { tone: 'coral', h: 14, s: 75 },
      { tone: 'brick', h: 4, s: 62 },
      { tone: 'ochre', h: 24, s: 55 },
      { tone: 'mustard', h: 44, s: 60 },
    ],
    [90, 78, 64, 48, 32],
  ),
  family(
    'rose',
    [
      { tone: 'pink', h: 345, s: 60 },
      { tone: 'rose', h: 332, s: 45 },
      { tone: 'mauve', h: 300, s: 18 },
      { tone: 'lavender', h: 268, s: 35 },
      { tone: 'purple', h: 250, s: 30 },
      { tone: 'mistBlue', h: 225, s: 35 },
    ],
    [90, 78, 64, 48, 32],
  ),
  family(
    'cool',
    [
      { tone: 'sky', h: 200, s: 50 },
      { tone: 'lake', h: 188, s: 40 },
      { tone: 'teal', h: 170, s: 32 },
      { tone: 'sage', h: 130, s: 16 },
      { tone: 'olive', h: 85, s: 24 },
      { tone: 'forest', h: 145, s: 30 },
    ],
    [90, 78, 64, 48, 32],
  ),
];

/** the very lightest warm white */
export const DEFAULT_WALL_COLOR = PAINT_FAMILIES[0].colors[0].hex;

/** the family + swatch a hex belongs to, if it is one of ours */
export function findPaint(hex: string | undefined) {
  const h = (hex ?? DEFAULT_WALL_COLOR).toLowerCase();
  for (const f of PAINT_FAMILIES) {
    const c = f.colors.find((x) => x.hex === h);
    if (c) return { family: f, color: c };
  }
  return null;
}
