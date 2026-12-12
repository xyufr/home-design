import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

/** One shared planar pass, even across a row of separate mirror tiles.
 * Other planes get rough environment reflections. Don't re-enter the scene's
 * batching hooks mid-render or sample a mirror from its own render target. */
export function tourMirrors(scene: THREE.Scene, size: number) {
  const faces: { mesh: THREE.Mesh; original: THREE.Material; center: THREE.Vector3; normal: THREE.Vector3 }[] = [];
  const fallback = new THREE.MeshStandardMaterial({ color: '#bcc8cd', metalness: 0.88, roughness: 0.21 });
  scene.updateMatrixWorld();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.material.name !== 'mirror-face' || o instanceof THREE.InstancedMesh) return;
    faces.push({
      mesh: o,
      original: o.material,
      center: o.getWorldPosition(new THREE.Vector3()),
      normal: new THREE.Vector3(0, 0, 1).transformDirection(o.matrixWorld),
    });
  });
  const reflector =
    faces.length && size
      ? new Reflector(new THREE.PlaneGeometry(), {
          textureWidth: size,
          textureHeight: size,
          multisample: 0,
          color: 0xb5b9bc,
          clipBias: 0.001,
        })
      : null;
  const group = new THREE.Group();
  const mat = reflector?.material as THREE.ShaderMaterial | undefined;
  if (mat) {
    // Use a world-space projector so coplanar faces share the same reflection.
    mat.vertexShader = mat.vertexShader.replace('textureMatrix * vec4', 'textureMatrix * modelMatrix * vec4');
  }
  const frustum = new THREE.Frustum(),
    matrix = new THREE.Matrix4(),
    delta = new THREE.Vector3();
  return {
    bytes: reflector ? size * size * 12 : 0,
    render(gl: THREE.WebGLRenderer, camera: THREE.Camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      let nearest = 5.5;
      let active: (typeof faces)[number] | undefined;
      for (const face of faces) {
        face.mesh.material = fallback;
        delta.subVectors(camera.position, face.center);
        const distance = delta.length();
        if (distance < nearest && delta.dot(face.normal) > 0 && frustum.intersectsObject(face.mesh)) {
          active = face;
          nearest = distance;
        }
      }
      if (!active || !reflector || !mat) return;
      reflector.matrixWorld.copy(active.mesh.matrixWorld);
      reflector.onBeforeRender(gl, scene, camera, reflector.geometry, mat, group);
      mat.uniforms.textureMatrix.value.multiply(matrix.copy(reflector.matrixWorld).invert());
      for (const face of faces) {
        if (
          face.normal.dot(active.normal) > 0.9999 &&
          Math.abs(delta.subVectors(face.center, active.center).dot(face.normal)) < 0.01
        )
          face.mesh.material = mat;
      }
    },
    restore() {
      for (const face of faces) face.mesh.material = face.original;
    },
    dispose() {
      reflector?.dispose();
      reflector?.geometry.dispose();
      fallback.dispose();
    },
  };
}
