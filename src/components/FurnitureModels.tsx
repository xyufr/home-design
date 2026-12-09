import { memo } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import { stdMaterial, basicMaterial } from '../lib/sharedMaterials';
import { mergeBoxes, unitBox, unitCylinder, unitSphere, type BoxPart } from '../lib/sharedGeometries';
import { qmm, useCachedGeometry } from '../lib/resourceCache';
import type { FurnitureKind } from '../lib/appliances';
import type { Dimensions } from '../types/scene';

/**
 * The house furniture range: original designs built from boxes, cylinders and
 * rounded cushions, sized from the item's dimensions. Local frame as for every
 * piece of furniture: origin at the bottom centre of the footprint, width
 * along x, front facing +z.
 */

type V3 = [number, number, number];

const LEG_WOOD = '#a5784c';
const METAL_BLACK = '#2a2b2e';
const LINEN_WHITE = '#f3f1ec';
const HANDLE = '#b9b4aa';
const INTERIOR = '#5b4f44';

/** a colour made lighter (f > 1) or darker (f < 1) */
function shade(color: string, f: number): string {
  const c = new THREE.Color(color);
  if (f >= 1) c.lerp(new THREE.Color('#ffffff'), Math.min(1, f - 1));
  else c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}

function Box({ s, p, c, rough = 0.6, metal = 0, rot }: { s: V3; p: V3; c: string; rough?: number; metal?: number; rot?: V3 }) {
  return <mesh position={p} rotation={rot} scale={s} geometry={unitBox()} castShadow receiveShadow material={stdMaterial(c, rough, metal)} />;
}

/** an upholstered block: rounded edges, matt fabric */
function Soft({ s, p, c, r = 0.04, rot }: { s: V3; p: V3; c: string; r?: number; rot?: V3 }) {
  const radius = Math.max(0.002, Math.min(r, s[0] / 2 - 0.001, s[1] / 2 - 0.001, s[2] / 2 - 0.001));
  return <RoundedBox args={s} radius={radius} smoothness={3} position={p} rotation={rot} castShadow receiveShadow material={stdMaterial(c, 0.92)} />;
}

function Cyl({ r, h, p, c, rough = 0.5, metal = 0, seg = 20, rz = r }: { r: number; h: number; p: V3; c: string; rough?: number; metal?: number; seg?: number; rz?: number }) {
  return <mesh position={p} scale={[r, h, rz]} geometry={unitCylinder(seg)} castShadow receiveShadow material={stdMaterial(c, rough, metal)} />;
}

/** same-material boxes merged into one cached geometry (one draw call) */
function Merged({ id, parts, c, rough = 0.6, metal = 0 }: { id: string; parts: BoxPart[]; c: string; rough?: number; metal?: number }) {
  const geo = useCachedGeometry(parts.length ? `furn|${id}` : null, () => mergeBoxes(parts));
  return geo ? <mesh geometry={geo} castShadow receiveShadow material={stdMaterial(c, rough, metal)} /> : null;
}

/** four round tapered wooden legs inset from the corners of a w × d footprint */
function Legs({ w, d, h, inset = 0.05, r = 0.02, c = LEG_WOOD, z = 0 }: { w: number; d: number; h: number; inset?: number; r?: number; c?: string; z?: number }) {
  const x = w / 2 - inset;
  const zz = d / 2 - inset;
  return (
    <>
      {[
        [-x, -zz],
        [x, -zz],
        [-x, zz],
        [x, zz],
      ].map(([lx, lz]) => (
        <mesh key={`${lx}|${lz}`} position={[lx, h / 2, lz + z]} scale={[r, h, r]} geometry={unitCylinder(12, false, 1, 0.7)} castShadow material={stdMaterial(c, 0.55)} />
      ))}
    </>
  );
}

/* ───────────── seating ───────────── */

function Sofa({ w, d, h, color, seats }: { w: number; d: number; h: number; color: string; seats: number }) {
  const legH = 0.1;
  const a = Math.min(0.17, w * 0.1); // arm width
  const baseH = 0.2;
  const bt = Math.min(0.22, d * 0.25); // back thickness
  const armTop = Math.min(h, legH + baseH + 0.32);
  const inner = w - 2 * a;
  const cushionH = 0.15;
  const seatTop = legH + baseH + cushionH;
  const sw = inner / seats;
  const sd = d - bt - 0.02;
  const backH = h - seatTop - 0.02;
  const fabric = color;
  const base = shade(color, 0.9);
  return (
    <group>
      <Legs w={w} d={d} h={legH} inset={0.07} r={0.022} />
      <Soft s={[inner, baseH, d]} p={[0, legH + baseH / 2, 0]} c={base} r={0.02} />
      {[-1, 1].map((sx) => (
        <Soft key={sx} s={[a, armTop - legH, d]} p={[sx * (w / 2 - a / 2), (armTop + legH) / 2, 0]} c={fabric} r={0.05} />
      ))}
      <Soft s={[inner, h - legH - baseH, bt]} p={[0, legH + baseH + (h - legH - baseH) / 2 - 0.04, -d / 2 + bt / 2]} c={base} r={0.04} />
      {Array.from({ length: seats }, (_, i) => {
        const x = -inner / 2 + sw * (i + 0.5);
        return (
          <group key={i}>
            <Soft s={[sw - 0.012, cushionH, sd]} p={[x, legH + baseH + cushionH / 2, d / 2 - sd / 2]} c={fabric} r={0.045} />
            <Soft s={[sw - 0.02, backH, 0.17]} p={[x, seatTop + backH / 2, -d / 2 + bt + 0.06]} c={fabric} r={0.06} rot={[-0.12, 0, 0]} />
          </group>
        );
      })}
    </group>
  );
}

/** L-shaped sofa: seats along the back, a chaise reaching forward on the right */
/**
 * A boxy sofa-bed with a storage chaise on the right: square arms, the
 * whole thing sits on a low recessed plinth (no legs). The chaise is one
 * box with a lift-up lid, a little lower than the seat cushions, reaching
 * past the right arm, which only covers the back of the chaise.
 */
function CornerSofa({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const plinth = 0.03;
  const a = Math.min(0.2, w * 0.09); // arm width
  const md = Math.min(d, 0.95); // depth of the main run
  const cw = Math.min(0.9, w * 0.38); // chaise width
  const bt = Math.min(0.2, md * 0.22); // back frame
  const baseTop = Math.min(0.36, h * 0.42);
  const cushionH = 0.11;
  const seatTop = baseTop + cushionH;
  const chaiseTop = seatTop - 0.01;
  const lid = 0.06;
  const armTop = Math.max(seatTop + 0.08, Math.min(h - 0.14, 0.64));
  const armD = md - 0.05;
  const frameTop = h - 0.12;
  const backH = h - seatTop - 0.01;
  const body = shade(color, 0.94);
  const mainL = -w / 2 + a;
  const mainR = w / 2 - cw;
  const mainW = mainR - mainL;
  const seats = Math.max(1, Math.round(mainW / 0.75));
  const sw = mainW / seats;
  const chaiseX = (mainR + w / 2) / 2;
  const mainZ = -d / 2 + (bt + md) / 2;
  const backZ = -d / 2 + bt + 0.09;
  const chaiseBackW = cw - a;
  return (
    <group>
      {/* recessed plinth */}
      <Box s={[w - 0.06, plinth, md - 0.06]} p={[0, plinth / 2, -d / 2 + md / 2]} c={shade(color, 0.35)} rough={0.8} />
      <Box s={[cw - 0.06, plinth, d - 0.06]} p={[chaiseX, plinth / 2, 0]} c={shade(color, 0.35)} rough={0.8} />
      {/* back frame and left arm */}
      <Soft s={[w - 2 * a, frameTop - plinth, bt]} p={[0, (frameTop + plinth) / 2, -d / 2 + bt / 2]} c={body} r={0.025} />
      <Soft s={[a, armTop - plinth, md]} p={[-w / 2 + a / 2, (armTop + plinth) / 2, -d / 2 + md / 2]} c={color} r={0.02} />
      {/* seat base of the main run (the pull-out bed) */}
      <Soft s={[mainW - 0.006, baseTop - plinth - 0.004, md - bt - 0.012]} p={[(mainL + mainR) / 2, (baseTop + plinth) / 2 - 0.002, mainZ]} c={body} r={0.015} />
      {/* storage chaise: box and lid */}
      <Soft s={[cw - 0.012, chaiseTop - lid - plinth, d - 0.012]} p={[chaiseX, (chaiseTop - lid + plinth) / 2 - 0.002, 0]} c={body} r={0.015} />
      <Soft s={[cw, lid, d]} p={[chaiseX, chaiseTop - lid / 2, 0]} c={color} r={0.02} />
      {/* right arm on the back of the chaise */}
      <Soft s={[a, armTop - chaiseTop, armD]} p={[w / 2 - a / 2, (armTop + chaiseTop) / 2, -d / 2 + armD / 2]} c={color} r={0.02} />
      {/* seat and back cushions of the main run */}
      {Array.from({ length: seats }, (_, i) => {
        const x = mainL + sw * (i + 0.5);
        return (
          <group key={i}>
            <Soft s={[sw - 0.012, cushionH, md - bt - 0.01]} p={[x, baseTop + cushionH / 2, mainZ]} c={color} r={0.03} />
            <Soft s={[sw - 0.02, backH, 0.2]} p={[x, seatTop + backH / 2, backZ]} c={color} r={0.07} rot={[-0.1, 0, 0]} />
          </group>
        );
      })}
      {/* back cushion of the chaise, between the main run and the right arm */}
      {chaiseBackW > 0.2 && (
        <Soft s={[chaiseBackW - 0.02, h - chaiseTop - 0.01, 0.2]} p={[mainR + chaiseBackW / 2, chaiseTop + (h - chaiseTop) / 2, backZ]} c={color} r={0.07} rot={[-0.1, 0, 0]} />
      )}
    </group>
  );
}

function Armchair({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const legH = 0.12;
  const a = Math.min(0.14, w * 0.17);
  const baseH = 0.18;
  const bt = Math.min(0.18, d * 0.22);
  const armTop = Math.min(h, legH + baseH + 0.3);
  const inner = w - 2 * a;
  const cushionH = 0.14;
  const seatTop = legH + baseH + cushionH;
  const backH = h - seatTop;
  const base = shade(color, 0.9);
  return (
    <group>
      <Legs w={w} d={d} h={legH} inset={0.06} r={0.02} />
      <Soft s={[inner, baseH, d]} p={[0, legH + baseH / 2, 0]} c={base} r={0.02} />
      {[-1, 1].map((sx) => (
        <Soft key={sx} s={[a, armTop - legH, d]} p={[sx * (w / 2 - a / 2), (armTop + legH) / 2, 0]} c={color} r={0.05} />
      ))}
      <Soft s={[w, h - legH - baseH, bt]} p={[0, legH + baseH + (h - legH - baseH) / 2, -d / 2 + bt / 2]} c={color} r={0.05} rot={[-0.06, 0, 0]} />
      <Soft s={[inner - 0.01, cushionH, d - bt - 0.02]} p={[0, legH + baseH + cushionH / 2, d / 2 - (d - bt - 0.02) / 2]} c={color} r={0.045} />
      <Soft s={[inner - 0.02, backH * 0.85, 0.14]} p={[0, seatTop + backH * 0.42, -d / 2 + bt + 0.05]} c={shade(color, 1.08)} r={0.05} rot={[-0.14, 0, 0]} />
    </group>
  );
}

function Ottoman({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const legH = Math.min(0.08, h * 0.2);
  return (
    <group>
      <Legs w={w} d={d} h={legH} inset={0.06} r={0.018} />
      <Soft s={[w, h - legH, d]} p={[0, legH + (h - legH) / 2, 0]} c={color} r={0.06} />
    </group>
  );
}

function DiningChair({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const seatY = Math.min(0.46, h * 0.53);
  const st = 0.035;
  const post = 0.035;
  const key = `chair|${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  const x = w / 2 - post / 2 - 0.01;
  const zf = d / 2 - post / 2 - 0.02;
  const zb = -d / 2 + post / 2 + 0.02;
  const backTop = h;
  const wood: BoxPart[] = [
    // seat
    { p: [0, seatY - st / 2, 0.01], s: [w, st, d - 0.02] },
    // front legs
    { p: [-x, (seatY - st) / 2, zf], s: [post, seatY - st, post] },
    { p: [x, (seatY - st) / 2, zf], s: [post, seatY - st, post] },
    // back legs run up into the back posts, raked a little
    { p: [-x, backTop / 2, zb], s: [post, backTop, post], rot: [-0.05, 0, 0] },
    { p: [x, backTop / 2, zb], s: [post, backTop, post], rot: [-0.05, 0, 0] },
    // stretchers
    { p: [0, 0.16, zf], s: [w - 2 * post, 0.025, 0.02] },
    { p: [-x, 0.16, 0], s: [0.02, 0.025, zf - zb] },
    { p: [x, 0.16, 0], s: [0.02, 0.025, zf - zb] },
  ];
  // slatted back: a top rail and three slats
  const backZ = zb - Math.sin(0.05) * (backTop * 0.75 - backTop / 2);
  wood.push({ p: [0, backTop - 0.05, backZ], s: [w - 2 * post + 0.01, 0.07, 0.022] });
  for (let i = 0; i < 3; i++) wood.push({ p: [0, seatY + 0.09 + i * 0.075, backZ + 0.008], s: [w - 2 * post + 0.01, 0.03, 0.016] });
  return <Merged id={key} parts={wood} c={color} rough={0.55} />;
}

function OfficeChair({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = Math.min(w, d) / 2 - 0.03;
  const seatY = Math.min(0.48, h * 0.46);
  const seatT = 0.07;
  const arms: BoxPart[] = [];
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2;
    arms.push({ p: [Math.cos(ang) * r * 0.5, 0.07, Math.sin(ang) * r * 0.5], s: [r, 0.03, 0.04], rot: [0, -ang, 0] });
  }
  const steel = stdMaterial('#9da1a6', 0.3, 0.8);
  const backH = h - seatY - 0.12;
  return (
    <group>
      <Merged id={`ochair-base|${qmm(r)}`} parts={arms} c={METAL_BLACK} rough={0.35} metal={0.3} />
      {Array.from({ length: 5 }, (_, i) => {
        const ang = (i / 5) * Math.PI * 2;
        return <mesh key={i} position={[Math.cos(ang) * r, 0.025, Math.sin(ang) * r]} scale={[0.025, 0.025, 0.025]} geometry={unitSphere(10, 8)} material={stdMaterial('#1b1c1e', 0.4)} />;
      })}
      <mesh position={[0, (seatY - seatT) / 2 + 0.04, 0]} scale={[0.025, seatY - seatT - 0.05, 0.025]} geometry={unitCylinder(14)} castShadow material={steel} />
      <Soft s={[w * 0.82, seatT, d * 0.78]} p={[0, seatY - seatT / 2, 0.02]} c={color} r={0.03} />
      {/* mesh back on a curved spine */}
      <Box s={[0.05, backH * 0.4, 0.03]} p={[0, seatY + 0.02, -d * 0.36]} c={METAL_BLACK} rough={0.4} />
      <Soft s={[w * 0.72, backH, 0.05]} p={[0, seatY + 0.1 + backH / 2, -d * 0.38]} c={shade(color, 1.15)} r={0.025} rot={[-0.1, 0, 0]} />
      {/* armrests */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <Box s={[0.025, 0.2, 0.025]} p={[sx * w * 0.4, seatY + 0.1, -0.02]} c={METAL_BLACK} rough={0.4} />
          <Box s={[0.05, 0.025, d * 0.42]} p={[sx * w * 0.4, seatY + 0.21, 0]} c={METAL_BLACK} rough={0.5} />
        </group>
      ))}
    </group>
  );
}

function BarStool({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const r = Math.min(w, d) / 2;
  const seatT = 0.035;
  const legX = r * 0.7;
  const parts: BoxPart[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ p: [sx * legX * 0.92, (h - seatT) / 2, sz * legX * 0.92], s: [0.022, h - seatT, 0.022], rot: [sz * 0.06, 0, -sx * 0.06] });
  // foot ring as four rails
  const fy = h * 0.32;
  for (const s of [-1, 1]) {
    parts.push({ p: [0, fy, s * legX * 0.95], s: [legX * 1.9, 0.018, 0.018] });
    parts.push({ p: [s * legX * 0.95, fy, 0], s: [0.018, 0.018, legX * 1.9] });
  }
  return (
    <group>
      <Merged id={`stool|${qmm(r)}|${qmm(h)}`} parts={parts} c={METAL_BLACK} rough={0.35} metal={0.4} />
      <Cyl r={r * 0.85} h={seatT} p={[0, h - seatT / 2, 0]} c={color} rough={0.5} seg={28} />
    </group>
  );
}

function Bench({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.04;
  const leg = 0.045;
  const x = w / 2 - 0.06;
  const z = d / 2 - 0.05;
  const parts: BoxPart[] = [{ p: [0, h - t / 2, 0], s: [w, t, d] }];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) parts.push({ p: [sx * x, (h - t) / 2, sz * z], s: [leg, h - t, leg] });
    parts.push({ p: [sx * x, 0.12, 0], s: [leg * 0.7, 0.03, 2 * z] });
  }
  parts.push({ p: [0, 0.12, 0], s: [2 * x, 0.03, leg * 0.7] });
  return <Merged id={`bench|${qmm(w)}|${qmm(d)}|${qmm(h)}`} parts={parts} c={color} rough={0.55} />;
}

/* ───────────── beds ───────────── */

function Bed({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const legH = 0.1;
  const hb = 0.08; // headboard thickness
  const railH = 0.2;
  const frameTop = legH + railH;
  const mattH = 0.2;
  const mw = w - 0.08;
  const ml = d - hb - 0.06;
  const mz = -d / 2 + hb + 0.01 + ml / 2;
  const mattTop = frameTop - 0.04 + mattH;
  const duvetL = ml * 0.7;
  const pillows = w > 1.2 ? 2 : 1;
  const pw = Math.min(0.62, (mw - 0.08) / pillows - 0.04);
  const headH = Math.max(mattTop + 0.15, h);
  return (
    <group>
      <Legs w={w} d={d - hb} h={legH} inset={0.06} r={0.025} z={hb / 2} c={shade(color, 0.85)} />
      {/* frame rails and headboard */}
      <Box s={[w, railH, d - hb]} p={[0, legH + railH / 2, hb / 2]} c={color} rough={0.6} />
      <Soft s={[w, headH, hb]} p={[0, headH / 2, -d / 2 + hb / 2]} c={color} r={0.025} />
      {/* mattress, duvet and pillows */}
      <Soft s={[mw, mattH, ml]} p={[0, mattTop - mattH / 2, mz]} c={LINEN_WHITE} r={0.04} />
      <Soft s={[mw + 0.04, mattH * 0.55, duvetL]} p={[0, mattTop - mattH * 0.55 / 2 + 0.035, mz + ml / 2 - duvetL / 2 + 0.02]} c="#e4ded2" r={0.04} />
      <Soft s={[mw + 0.03, 0.025, duvetL * 0.22]} p={[0, mattTop + 0.05, mz + ml / 2 - duvetL + duvetL * 0.11 + 0.02]} c="#d9d2c4" r={0.012} />
      {Array.from({ length: pillows }, (_, i) => {
        const x = pillows === 1 ? 0 : (i === 0 ? -1 : 1) * (pw / 2 + 0.03);
        return <Soft key={i} s={[pw, 0.12, 0.36]} p={[x, mattTop + 0.05, -d / 2 + hb + 0.24]} c="#fbfaf7" r={0.05} rot={[0.25, 0, 0]} />;
      })}
    </group>
  );
}

/* ───────────── tables ───────────── */

function DiningTable({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.035;
  const leg = 0.055;
  const x = w / 2 - 0.05 - leg / 2;
  const z = d / 2 - 0.05 - leg / 2;
  const parts: BoxPart[] = [{ p: [0, h - t / 2, 0], s: [w, t, d] }];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ p: [sx * x, (h - t) / 2, sz * z], s: [leg, h - t, leg] });
  // aprons
  parts.push({ p: [0, h - t - 0.04, z], s: [2 * x, 0.08, 0.022] }, { p: [0, h - t - 0.04, -z], s: [2 * x, 0.08, 0.022] });
  parts.push({ p: [x, h - t - 0.04, 0], s: [0.022, 0.08, 2 * z] }, { p: [-x, h - t - 0.04, 0], s: [0.022, 0.08, 2 * z] });
  return <Merged id={`dtable|${qmm(w)}|${qmm(d)}|${qmm(h)}`} parts={parts} c={color} rough={0.5} />;
}

function RoundTable({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.03;
  return (
    <group>
      <Cyl r={w / 2} rz={d / 2} h={t} p={[0, h - t / 2, 0]} c={color} rough={0.4} seg={48} />
      <Cyl r={0.06} h={h - t - 0.03} p={[0, (h - t - 0.03) / 2 + 0.03, 0]} c={shade(color, 0.92)} rough={0.45} />
      <Cyl r={Math.min(w, d) * 0.24} h={0.03} p={[0, 0.015, 0]} c={shade(color, 0.92)} rough={0.45} seg={36} />
    </group>
  );
}

function CoffeeTable({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.03;
  const leg = 0.045;
  const x = w / 2 - 0.04 - leg / 2;
  const z = d / 2 - 0.04 - leg / 2;
  const parts: BoxPart[] = [
    { p: [0, h - t / 2, 0], s: [w, t, d] },
    { p: [0, 0.12, 0], s: [2 * x, 0.02, 2 * z] },
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push({ p: [sx * x, (h - t) / 2, sz * z], s: [leg, h - t, leg] });
  return <Merged id={`ctable|${qmm(w)}|${qmm(d)}|${qmm(h)}`} parts={parts} c={color} rough={0.45} />;
}

function SideTable({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  return (
    <group>
      <Cyl r={w / 2} rz={d / 2} h={0.02} p={[0, h - 0.01, 0]} c={color} rough={0.35} metal={0.3} seg={36} />
      <Cyl r={w / 2 - 0.004} rz={d / 2 - 0.004} h={0.03} p={[0, h - 0.035, 0]} c={color} rough={0.35} metal={0.3} seg={36} />
      <Cyl r={0.014} h={h - 0.04} p={[0, (h - 0.04) / 2, 0]} c={color} rough={0.35} metal={0.5} />
      <Cyl r={Math.min(w, d) * 0.34} h={0.016} p={[0, 0.008, 0]} c={color} rough={0.35} metal={0.5} seg={32} />
    </group>
  );
}

function Desk({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const t = 0.03;
  const pw = Math.min(0.42, w * 0.32); // drawer pedestal width
  const ph = h - t;
  const px = w / 2 - pw / 2 - 0.01;
  const leg = 0.045;
  const dh = (ph - 0.06) / 3;
  const parts: BoxPart[] = [
    { p: [0, h - t / 2, 0], s: [w, t, d] },
    // pedestal carcass
    { p: [px, ph / 2, -0.01], s: [pw, ph, d - 0.04] },
    // modesty panel
    { p: [(-w / 2 + px - pw / 2) / 2, h - t - 0.18, -d / 2 + 0.06], s: [w - pw - 0.08, 0.3, 0.018] },
  ];
  // two legs on the open side
  for (const sz of [-1, 1]) parts.push({ p: [-w / 2 + 0.04 + leg / 2, ph / 2, sz * (d / 2 - 0.04 - leg / 2)], s: [leg, ph, leg] });
  const fronts: BoxPart[] = [];
  const handles: BoxPart[] = [];
  for (let i = 0; i < 3; i++) {
    const y = 0.04 + dh * (i + 0.5);
    fronts.push({ p: [px, y, d / 2 - 0.03 + 0.009], s: [pw - 0.02, dh - 0.008, 0.018] });
    handles.push({ p: [px, y + dh * 0.25, d / 2 - 0.03 + 0.024], s: [pw * 0.4, 0.012, 0.014] });
  }
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  return (
    <group>
      <Merged id={`desk|${k}`} parts={parts} c={color} rough={0.5} />
      <Merged id={`desk-f|${k}`} parts={fronts} c={shade(color, 1.05)} rough={0.5} />
      <Merged id={`desk-h|${k}`} parts={handles} c={HANDLE} rough={0.35} metal={0.6} />
    </group>
  );
}

/* ───────────── storage ───────────── */

/** a cabinet body standing on `base` (legs or a plinth), with fronts drawn by the caller */
function Carcass({ w, d, h, base, color, legs }: { w: number; d: number; h: number; base: number; color: string; legs: boolean }) {
  return (
    <group>
      {legs ? <Legs w={w} d={d} h={base} inset={0.05} r={0.018} /> : <Box s={[w - 0.04, base, d - 0.05]} p={[0, base / 2, -0.02]} c={shade(color, 0.8)} />}
      <Box s={[w, h - base, d - 0.02]} p={[0, base + (h - base) / 2, -0.01]} c={color} rough={0.6} />
    </group>
  );
}

function Wardrobe({ w, d, h, color, doors }: { w: number; d: number; h: number; color: string; doors: number }) {
  const base = 0.08;
  const gap = 0.004;
  const dw = (w - 0.02) / doors;
  const fz = d / 2 - 0.01;
  const fronts: BoxPart[] = [];
  const handles: BoxPart[] = [];
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + 0.01 + dw * (i + 0.5);
    fronts.push({ p: [x, base + (h - base) / 2, fz], s: [dw - gap, h - base - 0.02, 0.02] });
    // handles next to the meeting edges of door pairs
    const side = doors === 1 ? 1 : i % 2 === 0 ? 1 : -1;
    handles.push({ p: [x + side * (dw / 2 - 0.05), base + (h - base) * 0.5, fz + 0.022], s: [0.014, 0.32, 0.018] });
  }
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${doors}`;
  return (
    <group>
      <Carcass w={w} d={d} h={h} base={base} color={color} legs={false} />
      <Merged id={`ward-f|${k}`} parts={fronts} c={shade(color, 1.02)} rough={0.5} />
      <Merged id={`ward-h|${k}`} parts={handles} c={HANDLE} rough={0.3} metal={0.7} />
    </group>
  );
}

function Drawers({ w, d, h, color, base = 0.1, cols = 1 }: { w: number; d: number; h: number; color: string; base?: number; cols?: number }) {
  const rows = Math.max(1, Math.min(6, Math.round((h - base) / 0.19)));
  const top = 0.02;
  const dh = (h - base - top - 0.01) / rows;
  const cw = (w - 0.02) / cols;
  const fz = d / 2 - 0.01;
  const fronts: BoxPart[] = [];
  const handles: BoxPart[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = -w / 2 + 0.01 + cw * (c + 0.5);
      const y = base + 0.005 + dh * (r + 0.5);
      fronts.push({ p: [x, y, fz], s: [cw - 0.006, dh - 0.006, 0.018] });
      handles.push({ p: [x, y + dh * 0.2, fz + 0.016], s: [Math.min(0.16, cw * 0.35), 0.012, 0.014] });
    }
  }
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${cols}|${qmm(base)}`;
  return (
    <group>
      <Carcass w={w} d={d} h={h - top} base={base} color={color} legs />
      <Box s={[w + 0.01, top, d + 0.005]} p={[0, h - top / 2, 0]} c={shade(color, 0.95)} rough={0.5} />
      <Merged id={`drw-f|${k}`} parts={fronts} c={shade(color, 1.04)} rough={0.5} />
      <Merged id={`drw-h|${k}`} parts={handles} c={HANDLE} rough={0.3} metal={0.7} />
    </group>
  );
}

function Sideboard({ w, d, h, color, doors }: { w: number; d: number; h: number; color: string; doors: number }) {
  const base = 0.16;
  const top = 0.025;
  const dw = (w - 0.03) / doors;
  const fz = d / 2 - 0.01;
  const fronts: BoxPart[] = [];
  const knobs: BoxPart[] = [];
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + 0.015 + dw * (i + 0.5);
    fronts.push({ p: [x, base + (h - top - base) / 2, fz], s: [dw - 0.006, h - top - base - 0.02, 0.018] });
    // vertical grooves give the fronts a fluted look
    for (let g = 1; g < 6; g++) fronts.push({ p: [x - dw / 2 + (dw / 6) * g, base + (h - top - base) / 2, fz + 0.01], s: [0.006, h - top - base - 0.06, 0.004] });
    knobs.push({ p: [x + (i % 2 === 0 ? 1 : -1) * (dw / 2 - 0.04), base + (h - top - base) * 0.62, fz + 0.02], s: [0.018, 0.05, 0.02] });
  }
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${doors}`;
  return (
    <group>
      <Carcass w={w} d={d} h={h - top} base={base} color={color} legs />
      <Box s={[w + 0.02, top, d + 0.01]} p={[0, h - top / 2, 0]} c={shade(color, 0.92)} rough={0.45} />
      <Merged id={`sdb-f|${k}`} parts={fronts} c={shade(color, 1.05)} rough={0.5} />
      <Merged id={`sdb-k|${k}`} parts={knobs} c="#c2a46a" rough={0.3} metal={0.8} />
    </group>
  );
}

function TvBench({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const base = 0.1;
  const top = 0.025;
  const sw = w / 3;
  const fz = d / 2 - 0.01;
  const inner = h - base - top;
  const fronts: BoxPart[] = [];
  const handles: BoxPart[] = [];
  for (const sx of [-1, 1]) {
    const x = sx * sw;
    for (let r = 0; r < 2; r++) {
      const y = base + inner * (r + 0.5) / 2;
      fronts.push({ p: [x, y, fz], s: [sw - 0.012, inner / 2 - 0.008, 0.018] });
      handles.push({ p: [x, y, fz + 0.016], s: [sw * 0.3, 0.01, 0.012] });
    }
  }
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}`;
  return (
    <group>
      <Carcass w={w} d={d} h={h - top} base={base} color={color} legs />
      <Box s={[w + 0.01, top, d + 0.005]} p={[0, h - top / 2, 0]} c={shade(color, 0.92)} rough={0.45} />
      {/* open middle niche */}
      <Box s={[sw - 0.03, inner - 0.03, 0.02]} p={[0, base + inner / 2, fz - 0.004]} c={INTERIOR} rough={0.85} />
      <Box s={[sw - 0.03, 0.018, d - 0.06]} p={[0, base + inner / 2, 0]} c={color} rough={0.6} />
      <Merged id={`tvb-f|${k}`} parts={fronts} c={shade(color, 1.05)} rough={0.5} />
      <Merged id={`tvb-h|${k}`} parts={handles} c={METAL_BLACK} rough={0.4} metal={0.3} />
    </group>
  );
}

const BOOK_COLOURS = ['#8c3b32', '#2f4b6e', '#c9a64a', '#3f5d45', '#d9d3c7', '#5a4a6b'];

function Bookcase({ w, d, h, color, shelves }: { w: number; d: number; h: number; color: string; shelves: number }) {
  const t = 0.022;
  const plinth = 0.06;
  const k = `${qmm(w)}|${qmm(d)}|${qmm(h)}|${shelves}`;
  const body: BoxPart[] = [
    { p: [-w / 2 + t / 2, h / 2, 0], s: [t, h, d] },
    { p: [w / 2 - t / 2, h / 2, 0], s: [t, h, d] },
    { p: [0, h - t / 2, 0], s: [w - 2 * t, t, d] },
    { p: [0, plinth / 2, 0.01], s: [w - 2 * t, plinth, d - 0.02] },
    { p: [0, h / 2, -d / 2 + 0.004], s: [w - 2 * t, h, 0.008] },
  ];
  const bays = shelves + 1;
  const bay = (h - plinth - t) / bays;
  for (let i = 1; i < bays; i++) body.push({ p: [0, plinth + bay * i, 0.005], s: [w - 2 * t, t, d - 0.01] });
  // books on every other bay, in a few colours, deterministic per bay
  const books: BoxPart[][] = BOOK_COLOURS.map(() => []);
  const inner = w - 2 * t - 0.02;
  for (let b = 0; b < bays; b++) {
    if (b % 2 === 1 && b !== bays - 1) continue;
    const y0 = plinth + bay * b + (b ? t / 2 : 0);
    let x = -inner / 2;
    const end = inner * (b % 4 === 0 ? 0.65 : 0.95) - inner / 2;
    let n = b * 7;
    while (x < end) {
      const bw = 0.022 + ((n * 37) % 11) * 0.003;
      const bh = Math.min(bay - t - 0.02, 0.2 + ((n * 53) % 7) * 0.012);
      books[n % BOOK_COLOURS.length].push({ p: [x + bw / 2, y0 + bh / 2, 0], s: [bw, bh, Math.min(d - 0.04, 0.2)] });
      x += bw + 0.002;
      n++;
    }
  }
  return (
    <group>
      <Merged id={`bkc|${k}`} parts={body} c={color} rough={0.6} />
      {books.map((parts, i) => (
        <Merged key={i} id={`bkc-b${i}|${k}`} parts={parts} c={BOOK_COLOURS[i]} rough={0.75} />
      ))}
    </group>
  );
}

/* ───────────── lighting, mirror, rugs ───────────── */

function FloorLamp({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const rb = Math.min(w, d) / 2;
  const rt = rb * 0.78;
  const sh = Math.min(0.34, h * 0.22);
  const shadeY = h - sh / 2;
  const shadeMat = stdMaterial(color, 0.9, 0, { side: THREE.DoubleSide, emissive: '#ffc98a', emissiveIntensity: 0.5 });
  return (
    <group>
      <Cyl r={rb * 0.7} h={0.025} p={[0, 0.0125, 0]} c={METAL_BLACK} rough={0.35} metal={0.5} seg={32} />
      <Cyl r={0.011} h={h - sh * 0.6} p={[0, (h - sh * 0.6) / 2, 0]} c={METAL_BLACK} rough={0.35} metal={0.5} seg={10} />
      <mesh position={[0, shadeY - sh * 0.15, 0]} scale={[0.035, 0.035, 0.035]} geometry={unitSphere(14, 10)} material={basicMaterial('#fff4dc')} />
      <mesh position={[0, shadeY, 0]} castShadow material={shadeMat}>
        <cylinderGeometry args={[rt, rb, sh, 36, 1, true]} />
      </mesh>
    </group>
  );
}

function FloorMirror({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  // a framed mirror leaning back on a stand: its foot at the front of the footprint
  const lean = Math.atan2(Math.max(0.02, d - 0.06), h);
  const len = h / Math.cos(lean);
  const f = 0.045;
  const t = 0.03;
  const k = `${qmm(w)}|${qmm(len)}`;
  const frame: BoxPart[] = [
    { p: [-w / 2 + f / 2, len / 2, 0], s: [f, len, t] },
    { p: [w / 2 - f / 2, len / 2, 0], s: [f, len, t] },
    { p: [0, len - f / 2, 0], s: [w - 2 * f, f, t] },
    { p: [0, f / 2, 0], s: [w - 2 * f, f, t] },
  ];
  return (
    <group position={[0, 0, d / 2 - t / 2 - 0.005]} rotation-x={-lean}>
      <Merged id={`fmir|${k}`} parts={frame} c={color} rough={0.5} />
      <mesh position={[0, len / 2, 0.004]} scale={[w - 2 * f + 0.004, len - 2 * f + 0.004, 0.006]} geometry={unitBox()} material={stdMaterial('#dfe7ea', 0.04, 1)} />
      <Box s={[w - 0.06, len - 0.06, 0.01]} p={[0, len / 2, -t / 2 + 0.003]} c={shade(color, 0.7)} rough={0.8} />
    </group>
  );
}

function Rug({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  const b = Math.min(0.12, Math.min(w, d) * 0.08);
  return (
    <group>
      <Box s={[w, h, d]} p={[0, h / 2, 0]} c={shade(color, 0.78)} rough={0.98} />
      <Box s={[w - 2 * b, h, d - 2 * b]} p={[0, h / 2 + 0.0008, 0]} c={color} rough={0.98} />
      <Box s={[w - 4 * b, h, d - 4 * b]} p={[0, h / 2 + 0.0016, 0]} c={shade(color, 1.12)} rough={0.98} />
    </group>
  );
}

function RoundRug({ w, d, h, color }: { w: number; d: number; h: number; color: string }) {
  return (
    <group>
      <Cyl r={w / 2} rz={d / 2} h={h} p={[0, h / 2, 0]} c={shade(color, 0.8)} rough={0.98} seg={56} />
      <Cyl r={w / 2 - 0.08} rz={d / 2 - 0.08} h={h} p={[0, h / 2 + 0.0008, 0]} c={color} rough={0.98} seg={56} />
      <Cyl r={w * 0.18} rz={d * 0.18} h={h} p={[0, h / 2 + 0.0016, 0]} c={shade(color, 1.15)} rough={0.98} seg={40} />
    </group>
  );
}

/** the model of one piece of the house furniture range */
export const FurnitureModel = memo(function FurnitureModel({ kind, dims, color, doors, shelves }: { kind: FurnitureKind; dims: Dimensions; color: string; doors: number; shelves: number }) {
  const { width: w, depth: d, height: h } = dims;
  const p = { w, d, h, color };
  switch (kind) {
    case 'sofa':
      return <Sofa {...p} seats={w >= 1.9 ? 3 : w >= 1.2 ? 2 : 1} />;
    case 'cornerSofa':
      return <CornerSofa {...p} />;
    case 'armchair':
      return <Armchair {...p} />;
    case 'ottoman':
      return <Ottoman {...p} />;
    case 'bed':
      return <Bed {...p} />;
    case 'bedside':
      return <Drawers {...p} base={0.12} />;
    case 'diningTable':
      return <DiningTable {...p} />;
    case 'roundTable':
      return <RoundTable {...p} />;
    case 'coffeeTable':
      return <CoffeeTable {...p} />;
    case 'sideTable':
      return <SideTable {...p} />;
    case 'desk':
      return <Desk {...p} />;
    case 'diningChair':
      return <DiningChair {...p} />;
    case 'officeChair':
      return <OfficeChair {...p} />;
    case 'barStool':
      return <BarStool {...p} />;
    case 'bench':
      return <Bench {...p} />;
    case 'wardrobe':
      return <Wardrobe {...p} doors={doors} />;
    case 'drawers':
      return <Drawers {...p} cols={w > 1.1 ? 2 : 1} />;
    case 'sideboard':
      return <Sideboard {...p} doors={doors} />;
    case 'tvBench':
      return <TvBench {...p} />;
    case 'bookcase':
      return <Bookcase {...p} shelves={shelves} />;
    case 'floorLamp':
      return <FloorLamp {...p} />;
    case 'floorMirror':
      return <FloorMirror {...p} />;
    case 'rug':
      return <Rug {...p} />;
    case 'roundRug':
      return <RoundRug {...p} />;
  }
});
