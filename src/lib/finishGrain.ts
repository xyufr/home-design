import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from 'three';

const finishes = new Map<boolean, CanvasTexture>();

/** Two shared scalar microfinishes. Brushed stock has a directional lay,
 * powder coat and glaze have fine isotropic variation. No colour tint. */
export function finishGrain(brushed: boolean) {
  // The GLB exporter composites roughness with metalness using drawImage.
  if (typeof document === 'undefined') return null;
  const hit = finishes.get(brushed);
  if (hit) return hit;
  const n = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(n, n);
  const data = image.data;
  let seed = 7941;
  const noise = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) >>> 24) / 255;
  for (let y = 0; y < n; y++) {
    const row = noise();
    for (let x = 0; x < n; x++) {
      const v = brushed ? 204 + 38 * row + 13 * noise() : 229 + noise() * 26;
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new CanvasTexture(canvas);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.repeat.set(3, 4);
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.needsUpdate = true;
  finishes.set(brushed, map);
  return map;
}
