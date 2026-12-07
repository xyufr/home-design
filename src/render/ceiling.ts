import type { FloorMask } from '../lib/floorMask';

/**
 * Ceiling geometry for the Studio: one quad per run of enclosed cells in each
 * mask row, at `height`, facing down. Covers exactly what the floor covers, so
 * it meets the walls the same way. Returns positions (triangles) and normals.
 */
export function ceilingTriangles(mask: FloorMask, height: number): { position: Float32Array; normal: Float32Array } {
  const { cols, rows, inside, res, x: x0, y: y0 } = mask;
  const quads: [number, number, number, number][] = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!inside[r * cols + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < cols && inside[r * cols + c]) c++;
      quads.push([x0 + start * res, y0 + r * res, x0 + c * res, y0 + (r + 1) * res]);
    }
  }
  const position = new Float32Array(quads.length * 18);
  const normal = new Float32Array(quads.length * 18);
  quads.forEach(([ax, az, bx, bz], q) => {
    // plan y is world z; wound so the face points down (−y)
    const v = [ax, height, az, bx, height, az, bx, height, bz, ax, height, az, bx, height, bz, ax, height, bz];
    position.set(v, q * 18);
    for (let k = 0; k < 6; k++) normal.set([0, -1, 0], q * 18 + k * 3);
  });
  return { position, normal };
}

/** whether a plan point (x, z) is over the enclosed floor */
export function overFloor(mask: FloorMask, x: number, z: number) {
  const c = Math.floor((x - mask.x) / mask.res);
  const r = Math.floor((z - mask.y) / mask.res);
  return c >= 0 && r >= 0 && c < mask.cols && r < mask.rows && mask.inside[r * mask.cols + c] === 1;
}
