import { useFrame, useThree } from '@react-three/fiber';
import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { useScene } from '../store/sceneStore';
import type { ResolvedQualityTier } from '../lib/renderQuality';
import { renderComposite, extraTargetBytes } from '../lib/perfMonitor';
import { tourMirrors } from './tourMirrors';

// Deterministic view-space SSAO. A fixed spiral in physical units avoids
// temporal noise. Reject depth discontinuities beyond the contact radius.
// Keep the radius to ~10 cm and the darkening shallow: a wider, stronger
// kernel paints grey halos under window sills and down wall corners.
const occlusionShader = `
  varying vec2 uv0;
  uniform sampler2D hdr, depth;
  uniform mat4 inverseLens;
  uniform vec2 texel;
  vec3 reconstruct(vec2 uv) {
    // Depth is nearest-filtered. Reconstruct the *sampled pixel centre*,
    // including the half-resolution pass, or flat walls self-occlude.
    uv = (floor(uv / texel) + 0.5) * texel;
    float z = texture2D(depth, uv).x;
    vec4 p = inverseLens * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  float contact(vec3 p) {
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    if (p.z < -10.0) return 1.0;
    vec2 scale = min(vec2(0.13), vec2(0.05) / (-p.z * vec2(inverseLens[0][0], inverseLens[1][1])));
    // Interleaved gradient noise is anchored to the sample grid, never time.
    float angle = 6.283185 * fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711,0.005838))));
    vec2 dir = vec2(cos(angle), sin(angle));
    float sum = 0.0;
    for (int i = 0; i < SAMPLES; i++) {
      float t = (float(i) + 0.5) / float(SAMPLES);
      vec3 v = reconstruct(uv0 + dir * scale * (0.04 + 0.96 * t*t)) - p;
      float d = length(v);
      float horizon = max(0.0, (dot(n,v) - 0.002) / max(d,0.001) - 0.045);
      sum += horizon * (1.0 - smoothstep(0.02,0.12,d));
      dir = mat2(-0.73737,0.67549,-0.67549,-0.73737) * dir;
    }
    return 1.0 - min(0.3, 2.2 * sum / float(SAMPLES));
  }
  void main() {
    vec3 c = texture2D(hdr, uv0).rgb;
    vec3 highlights = min(vec3(1.), max(c - 1.15, 0.0) * 0.4);
    gl_FragColor = vec4(highlights, contact(reconstruct(uv0 + 0.25 * texel)));
  }
`;

const compositeShader = `
  varying vec2 uv0;
  uniform sampler2D hdr, depth, indirect;
  uniform vec2 texel;
  uniform mat4 inverseLens;
  float distanceAt(vec2 uv) {
    return 1.0 / (inverseLens[2][3] * (texture2D(depth,uv).r * 2.0 - 1.0) + inverseLens[3][3]);
  }
  void main() {
    float z = distanceAt(uv0);
    float weight = 0.0, sum = 0.0;
    vec3 glow = vec3(0.);
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 off = vec2(float(i),float(j)) * texel;
      vec2 uv = uv0 + off * 2.0;
      float w = 1.0 / (1.0 + 55.0 * abs(distanceAt(uv) - z));
      sum += w * texture2D(indirect,uv).a;
      weight += w;
      glow += texture2D(indirect,uv0 + off * 6.5).rgb;
    }
    vec3 c = texture2D(hdr,uv0).rgb;
    #ifdef EDGE_AA
      vec3 a = texture2D(hdr,uv0 - vec2(texel.x,0.)).rgb;
      vec3 b = texture2D(hdr,uv0 + vec2(texel.x,0.)).rgb;
      vec3 d = texture2D(hdr,uv0 - vec2(0.,texel.y)).rgb;
      vec3 e = texture2D(hdr,uv0 + vec2(0.,texel.y)).rgb;
      float edge = smoothstep(0.12,0.6,length(a-b)+length(d-e));
      c = mix(c,(a+b+d+e)*0.25,edge*0.32);
    #endif
    gl_FragColor = vec4(c * (sum / weight) + glow * 0.007, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createPass(gl: THREE.WebGLRenderer, scene: THREE.Scene, tier: ResolvedQualityTier) {
  const half = gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float');
  const high = tier === 'high';
  const mirrors = tourMirrors(scene, !half || tier === 'low' ? 0 : high ? 1024 : 512);
  // Drop the 5 mm welt cords when they become subpixel. Keep structural
  // meshes, selection objects and shadow geometry independent of camera LOD.
  const welts: { mesh: THREE.Mesh; center: THREE.Vector3; near: boolean }[] = [];
  scene.traverseVisible((mesh) => {
    if (
      mesh instanceof THREE.Mesh &&
      !(mesh instanceof THREE.InstancedMesh) &&
      mesh.material.name?.startsWith('sofa_piping_')
    ) {
      welts.push({ mesh, center: mesh.getWorldPosition(new THREE.Vector3()), near: true });
    }
  });
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: half ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthTexture: new THREE.DepthTexture(1, 1),
    samples: high ? Math.min(2, gl.capabilities.maxSamples) : 0,
  });
  const indirect = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const material = new THREE.ShaderMaterial({
    uniforms: {
      hdr: { value: target.texture },
      depth: { value: target.depthTexture },
      inverseLens: { value: new THREE.Matrix4() },
      texel: { value: new THREE.Vector2() },
    },
    defines: { SAMPLES: high ? 16 : tier === 'medium' ? 10 : 6 },
    depthWrite: false,
    depthTest: false,
    vertexShader: 'varying vec2 uv0; void main(){ uv0 = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: occlusionShader,
  });
  const finish = new THREE.ShaderMaterial({
    uniforms: { ...material.uniforms, indirect: { value: indirect.texture } },
    vertexShader: material.vertexShader,
    fragmentShader: compositeShader,
    defines: high ? {} : { EDGE_AA: 1 },
    depthWrite: false,
    depthTest: false,
  });
  const quad = new FullScreenQuad(material);
  const resolution = new THREE.Vector2();
  return {
    draw(camera: THREE.Camera) {
      gl.getDrawingBufferSize(resolution);
      const resized = target.width !== resolution.x || target.height !== resolution.y;
      target.setSize(resolution.x, resolution.y);
      indirect.setSize(Math.ceil(resolution.x / 2), Math.ceil(resolution.y / 2));
      material.uniforms.texel.value.set(1 / resolution.x, 1 / resolution.y);
      material.uniforms.inverseLens.value.copy(camera.projectionMatrixInverse);
      const reset = gl.info.autoReset;
      if (reset) gl.info.reset();
      gl.info.autoReset = false;
      const previous = gl.getRenderTarget();
      try {
        mirrors.render(gl, camera);
        const projected = resolution.y * camera.projectionMatrix.elements[5] * 0.0025;
        for (const welt of welts) {
          const limit = projected * (welt.near ? 1.12 : 0.95);
          welt.mesh.visible = welt.near = camera.position.distanceToSquared(welt.center) < limit * limit;
        }
        gl.setRenderTarget(target);
        if (resized) {
          // A driver may allocate 4 samples for a request of 2. Query once at resize.
          const ctx = gl.getContext();
          const samples = target.samples ? ctx.getParameter(ctx.SAMPLES) : 0;
          extraTargetBytes.set(
            scene,
            target.width * target.height * (half ? 12 : 8) * (1 + samples) +
              indirect.width * indirect.height * 4 +
              mirrors.bytes,
          );
        }
        gl.render(scene, camera);
        gl.setRenderTarget(indirect);
        quad.material = material;
        quad.render(gl);
        gl.setRenderTarget(previous);
        quad.material = finish;
        quad.render(gl);
      } finally {
        gl.setRenderTarget(previous);
        gl.info.autoReset = reset;
        mirrors.restore();
        for (const welt of welts) welt.mesh.visible = true;
      }
    },
    dispose() {
      extraTargetBytes.delete(scene);
      mirrors.dispose();
      target.dispose();
      indirect.dispose();
      finish.dispose();
      material.dispose();
      quad.dispose();
    },
  };
}

export function TourPass({ tier }: { tier: ResolvedQualityTier }) {
  const { gl, scene, invalidate } = useThree();
  const furniture = useScene((s) => s.scene.furniture);
  const pass = useRef<ReturnType<typeof createPass> | null>(null);
  useLayoutEffect(() => {
    const current = createPass(gl, scene, tier);
    pass.current = current;
    invalidate();
    return () => {
      current.dispose();
      pass.current = null;
    };
  }, [gl, scene, tier, furniture, invalidate]);
  useFrame(({ camera }) => {
    if (pass.current) renderComposite(gl, pass.current.draw, camera);
  }, 1);
  return null;
}
