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

function hsl(h: number, s: number, l: number) {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}

const DEPTHS = ['极浅', '浅', '中', '深', '极深'];

/** rows = depth (light → dark), columns = tones of the family */
function family(id: string, label: string, tones: { name: string; h: number; s: number }[], lights: number[]): PaintFamily {
  const colors: PaintColor[] = [];
  lights.forEach((l, row) => {
    for (const t of tones) {
      // greys/neutrals keep low saturation; colours lose some as they darken
      const s = Math.max(0, t.s - row * (t.s > 20 ? 6 : 0));
      colors.push({ hex: hsl(t.h, s, l), name: `${DEPTHS[row]}${t.name}` });
    }
  });
  const mid = colors.slice(6, 12).map((c) => c.hex);
  return { id, label, preview: `linear-gradient(90deg, ${mid.join(', ')})`, colors };
}

export const PAINT_FAMILIES: PaintFamily[] = [
  family(
    'neutral',
    '中性色',
    [
      { name: '暖白', h: 40, s: 18 },
      { name: '冷灰', h: 205, s: 8 },
      { name: '灰', h: 0, s: 0 },
      { name: '石灰', h: 60, s: 6 },
      { name: '灰褐', h: 28, s: 10 },
      { name: '米色', h: 45, s: 28 },
    ],
    [94, 82, 64, 42, 18],
  ),
  family(
    'warm',
    '暖色',
    [
      { name: '奶黄', h: 48, s: 85 },
      { name: '杏', h: 32, s: 85 },
      { name: '珊瑚', h: 14, s: 75 },
      { name: '砖红', h: 4, s: 62 },
      { name: '赭', h: 24, s: 55 },
      { name: '芥末', h: 44, s: 60 },
    ],
    [90, 78, 64, 48, 32],
  ),
  family(
    'rose',
    '粉紫',
    [
      { name: '粉', h: 345, s: 60 },
      { name: '玫瑰', h: 332, s: 45 },
      { name: '藕', h: 300, s: 18 },
      { name: '薰衣草', h: 268, s: 35 },
      { name: '紫', h: 250, s: 30 },
      { name: '雾蓝', h: 225, s: 35 },
    ],
    [90, 78, 64, 48, 32],
  ),
  family(
    'cool',
    '蓝绿',
    [
      { name: '天蓝', h: 200, s: 50 },
      { name: '湖蓝', h: 188, s: 40 },
      { name: '青', h: 170, s: 32 },
      { name: '鼠尾草', h: 130, s: 16 },
      { name: '橄榄', h: 85, s: 24 },
      { name: '森林', h: 145, s: 30 },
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
