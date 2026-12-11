import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { APPLIANCES, type ApplianceDef } from './appliances';
import { FLOOR_MATERIALS, type FloorMaterialDef } from './floorMaterials';
import { OPENING_STYLES, type OpeningStyleDef } from './openingStyles';
import { preloadFurnitureMaterials } from './furnitureMaterials';
import {
  buildFloorSampleTile,
  cameraPresetForAppliance,
  fitStudioCameraAndShadow,
  STUDIO_BG,
  type ThumbnailRenderOptions,
} from './thumbnailRenderer';
import { Appliance3D } from '../components/Appliance3D';
import { OpeningPreviewMesh } from '../components/Opening3D';
import type { Opening } from '../types/scene';

type BatchJob =
  | { category: 'furniture'; id: string; label: string; def: ApplianceDef; opts: ThumbnailRenderOptions }
  | { category: 'openings'; id: string; label: string; def: OpeningStyleDef; opts: ThumbnailRenderOptions }
  | { category: 'floors'; id: string; label: string; def: FloorMaterialDef; opts: ThumbnailRenderOptions };

interface GeneratedThumb {
  category: string;
  id: string;
  label: string;
  dataUrl: string;
  bytes: number;
  saved: boolean;
  error?: string;
}

export function buildJobList(filter?: string | null): BatchJob[] {
  const jobs: BatchJob[] = [];
  if (filter?.startsWith('jobs:')) {
    const wanted = new Set(filter.slice(5).split(','));
    return buildJobList().filter(j => wanted.has(j.category + '/' + j.id));
  }
  if (filter?.startsWith('ids:')) {
    const wanted = new Set(filter.slice(4).split(',').map((s) => s.trim()).filter(Boolean));
    for (const def of APPLIANCES) {
      if (wanted.has(def.id)) {
        jobs.push({ category: 'furniture', id: def.id, label: def.name, def, opts: cameraPresetForAppliance(def) });
      }
    }
    return jobs;
  }
  if (!filter || filter === 'furniture') {
    for (const def of APPLIANCES) {
      jobs.push({
        category: 'furniture',
        id: def.id,
        label: def.name,
        def,
        opts: cameraPresetForAppliance(def),
      });
    }
  }
  if (!filter || filter === 'openings') {
    for (const def of OPENING_STYLES) {
      jobs.push({
        category: 'openings',
        id: def.style,
        label: def.label,
        def,
        opts: { azimuthDeg: -26, elevationDeg: 11, padding: 0.1, hideFloorShadow: def.type === 'window' },
      });
    }
  }
  if (!filter || filter === 'floors') {
    for (const def of FLOOR_MATERIALS) {
      jobs.push({
        category: 'floors',
        id: def.id,
        label: def.label,
        def,
        opts: { azimuthDeg: -20, elevationDeg: 60, padding: 0.05, size: 256 },
      });
    }
  }
  return jobs;
}

/** Mini studio wall surround framing a door or window so its 3D depth reads cleanly. */
function OpeningStudioSubject({ def }: { def: OpeningStyleDef }) {
  const opening: Opening = useMemo(
    () => ({
      id: `thumb-${def.style}`,
      wallId: 'thumb-wall',
      type: def.type,
      style: def.style,
      offset: 0,
      width: def.width,
      height: def.height,
      sill: def.type === 'window' ? 0.25 : 0,
      swing: 1,
    }),
    [def],
  );
  const t = 0.14;
  const padX = 0.22;
  const padTop = 0.2;
  const sill = opening.sill;
  const totalH = sill + def.height + padTop;
  // Warm architectural plaster wall tone so crisp white casings, doors & window sashes pop clearly
  const wallColor = '#cfc9be';

  return (
    <group>
      {/* Left & right jamb wall piers */}
      <mesh position={[-(def.width / 2 + padX / 2), totalH / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[padX, totalH, t]} />
        <meshStandardMaterial color={wallColor} roughness={0.92} />
      </mesh>
      <mesh position={[def.width / 2 + padX / 2, totalH / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[padX, totalH, t]} />
        <meshStandardMaterial color={wallColor} roughness={0.92} />
      </mesh>
      {/* Header wall lintel */}
      <mesh position={[0, sill + def.height + padTop / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[def.width, padTop, t]} />
        <meshStandardMaterial color={wallColor} roughness={0.92} />
      </mesh>
      {/* Sill wall apron for windows */}
      {sill > 0.01 && (
        <mesh position={[0, sill / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[def.width, sill, t]} />
          <meshStandardMaterial color={wallColor} roughness={0.92} />
        </mesh>
      )}
      {/* Subtle sky-tinted daylight backing behind window glass so glazed panes read crisply */}
      {def.type === 'window' && (
        <mesh position={[0, sill + def.height / 2, -t / 2 + 0.004]}>
          <planeGeometry args={[def.width - 0.04, def.height - 0.04]} />
          <meshBasicMaterial color="#c8dceb" />
        </mesh>
      )}
      <OpeningPreviewMesh opening={opening} wallThickness={t} />
    </group>
  );
}

/** 3D beveled architectural sample tile for a floor finish. */
function FloorStudioSubject({ id }: { id: string }) {
  const built = useMemo(() => buildFloorSampleTile(id), [id]);
  useEffect(() => () => built.dispose(), [built]);
  return <primitive object={built.group} />;
}

function StudioStage({
  job,
  onCaptured,
}: {
  job: BatchJob | null;
  onCaptured: (job: BatchJob, dataUrl: string) => void;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const subjectRef = useRef<THREE.Group>(null);
  const keyLightRef = useRef<THREE.DirectionalLight>(null);
  const shadowRef = useRef<THREE.Mesh>(null);
  const orthoCam = useMemo(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 40), []);

  // Configure unified studio environment once
  useEffect(() => {
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.01;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    scene.background = new THREE.Color(STUDIO_BG);

    const pmrem = new THREE.PMREMGenerator(gl);
    const env = new RoomEnvironment();
    const rt = pmrem.fromScene(env, 0.04);
    scene.environment = rt.texture;
    scene.environmentIntensity = 0.33;
    env.dispose();
    pmrem.dispose();
    return () => {
      scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene]);

  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    // Wait two animation frames so React + Three.js finish committing geometries & textures
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        if (cancelled) return;
        const subject = subjectRef.current;
        const keyLight = keyLightRef.current;
        if (!subject || !keyLight) return;

        const targetSize = job.opts.size ?? 512;
        gl.setPixelRatio(1);
        gl.setSize(targetSize * 1.5, targetSize * 1.5, false);
        fitStudioCameraAndShadow(orthoCam, keyLight, shadowRef.current, subject, job.opts);
        // Integrate an area key over a fixed disk. All samples use the same
        // live subject, materials and camera. Accumulate at the output size.
        const output = document.createElement('canvas');
        output.width = output.height = targetSize;
        const ctx = output.getContext('2d', { alpha: false })!;
        ctx.imageSmoothingQuality = 'high';
        const origin = keyLight.position.clone();
        const radius = origin.distanceTo(keyLight.target.position) * 0.16;
        const samples = job.category === 'floors' ? 1 : 8;
        for (let i = 0; i < samples; i++) {
          const angle = i * 2.39996323;
          const r = radius * Math.sqrt(i / samples);
          keyLight.position.copy(origin);
          keyLight.position.x += Math.cos(angle) * r;
          keyLight.position.z += Math.sin(angle) * r;
          gl.shadowMap.needsUpdate = true;
          gl.render(scene, orthoCam);
          ctx.globalAlpha = 1 / (i + 1);
          ctx.drawImage(gl.domElement, 0, 0, targetSize, targetSize);
        }
        const dataUrl = output.toDataURL('image/webp', job.opts.quality ?? 0.91);
        onCaptured(job, dataUrl);
      });

    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, [job, gl, scene, orthoCam, onCaptured]);

  return (
    <>
      <hemisphereLight args={['#ffffff', '#dcd6cc', 0.68]} />
      <directionalLight
        ref={keyLightRef}
        position={[2.2, 6.2, 2.8]}
        intensity={1.92}
        color="#fffaf2"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.003}
        shadow-radius={6}
      />
      <directionalLight position={[-4.0, 3.2, 2.8]} intensity={0.48} color="#edf2fa" />
      <directionalLight position={[-1.5, 3.8, -4.5]} intensity={0.48} color="#ffffff" />
      <mesh ref={shadowRef} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[20, 20]} />
        <shadowMaterial opacity={0.17} />
      </mesh>
      <group ref={subjectRef}>
        {job?.category === 'furniture' && (
          <Appliance3D
            key={job.id}
            kind={job.def.kind}
            dims={job.def.dims}
            color={job.def.color}
            doors={job.def.doors}
            shelves={job.def.shelves}
          />
        )}
        {job?.category === 'openings' && <OpeningStudioSubject key={job.id} def={job.def} />}
        {job?.category === 'floors' && <FloorStudioSubject key={job.id} id={job.id} />}
      </group>
    </>
  );
}

/**
 * Dev-only unified batch thumbnail generator (`/?generate-thumbnails`).
 * Supports optional `?generate-thumbnails=furniture|openings|floors` filtering.
 * Renders every furniture, appliance, door/window, and floor finish from its
 * exact live 3D model and saves WebP files into `public/thumbnails/<category>/`.
 */
export function ThumbnailGeneratorPage() {
  const filter = useMemo(() => {
    const v = new URLSearchParams(location.search).get('generate-thumbnails');
    return v && (['furniture', 'openings', 'floors'].includes(v) || v.startsWith('ids:') || v.startsWith('jobs:')) ? v : null;
  }, []);
  const jobs = useMemo(() => buildJobList(filter), [filter]);
  const [ready, setReady] = useState(false);
  const [idx, setIdx] = useState(0);
  const [items, setItems] = useState<GeneratedThumb[]>([]);
  const [status, setStatus] = useState(`Preloading PBR textures for ${jobs.length} studio thumbnails…`);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void preloadFurnitureMaterials().then(() => {
      if (!cancelled) {
        setReady(true);
        setStatus(`Rendering 0 / ${jobs.length} thumbnails…`);
      }
    }).catch((err) => setStatus('Error: ' + String(err)));
    return () => {
      cancelled = true;
    };
  }, [jobs.length]);

  const currentJob = ready && idx < jobs.length ? jobs[idx] : null;

  const handleCaptured = useMemo(
    () => (job: BatchJob, dataUrl: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      void (async () => {
        const base64 = dataUrl.split(',')[1] ?? '';
        const bytes = Math.floor((base64.length * 3) / 4);
        let saved = false;
        let error: string | undefined;
        try {
          const res = await fetch('/__dev/save-thumbnail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ category: job.category, id: job.id, dataUrl }),
          });
          saved = res.ok;
          if (!res.ok) error = await res.text();
        } catch (e) {
          error = (e as Error).message;
        }
        setItems((prev) => {
          const next = [...prev, { category: job.category, id: job.id, label: job.label, dataUrl, bytes, saved, error }];
          const savedCount = next.filter((r) => r.saved).length;
          if (next.length >= jobs.length) {
            setStatus(`Done: generated ${next.length} thumbnails (${savedCount} saved to public/thumbnails/).`);
          } else {
            setStatus(`Rendering ${next.length} / ${jobs.length} thumbnails…`);
          }
          return next;
        });
        busyRef.current = false;
        setIdx((n) => n + 1);
      })();
    },
    [jobs.length],
  );

  return (
    <div style={{ padding: 20, fontFamily: 'system-ui, sans-serif', background: '#fafaf7', minHeight: '100vh' }}>
      <h1 style={{ margin: '0 0 6px', fontSize: 18 }}>Unified 3D Studio Thumbnail Generator ({jobs.length} items)</h1>
      <p id="thumb-status" style={{ margin: '0 0 16px', color: '#444', fontWeight: 600 }}>{status}</p>

      {/* Single isolated offscreen WebGL studio canvas */}
      <div style={{ position: 'fixed', left: -2000, top: 0, width: 512, height: 512, pointerEvents: 'none' }}>
        <Canvas
          frameloop="demand"
          dpr={1}
          shadows
          gl={{ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }}
        >
          <StudioStage job={currentJob} onCaptured={handleCaptured} />
        </Canvas>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
        {items.map((it) => (
          <div
            key={`${it.category}:${it.id}`}
            style={{
              background: '#fff',
              border: '1px solid #e2e0da',
              borderRadius: 8,
              padding: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <img
              src={it.dataUrl}
              alt={it.label}
              style={{ width: '100%', aspectRatio: '1', borderRadius: 4, display: 'block', objectFit: 'cover' }}
            />
            <div style={{ fontWeight: 700, fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {it.id}
            </div>
            <div style={{ fontSize: 10.5, color: it.saved ? '#1f7a3e' : '#c0392b' }}>
              {it.category} · {(it.bytes / 1024).toFixed(1)} KB {it.saved ? '✓' : '✗'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
