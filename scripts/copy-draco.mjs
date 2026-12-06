// Copies the three.js Draco decoder (MIT) into public/draco so GLBs using
// KHR_draco_mesh_compression decode offline, without a CDN.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
const src = 'node_modules/three/examples/jsm/libs/draco/gltf';
const dst = 'public/draco';
if (existsSync(src)) {
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, { recursive: true });
  console.log('[copy-draco] decoder copied to', dst);
}
