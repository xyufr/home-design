// Copies the three.js Basis Universal KTX2 transcoder (Apache-2.0) into
// public/basis so .ktx2 compressed textures decode offline, without a CDN.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
const src = 'node_modules/three/examples/jsm/libs/basis';
const dst = 'public/basis';
if (existsSync(src)) {
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, { recursive: true });
  console.log('[copy-basis] transcoder copied to', dst);
}
