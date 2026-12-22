import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rng } from '../core/rng';
import { MeshBuilder, boxAt, limb, loft } from '../world/builder';
import type { Materials } from '../world/materials';
import { freeze, sit, type Seat } from './seat';
import type { HumanLibrary, HumanLook } from './humans';

/** Everything with an engine. All models face +Z, wheels on y = 0, left side is +X. */
export type Kind = 'auto' | 'bus' | 'car' | 'hatch' | 'scooter';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
type P2 = [number, number];

/** A closed outline (z forward, y up) extruded across the vehicle with rounded edges. */
function hull(points: P2[], width: number, bevel: number, round = 0.12) {
  const s = new THREE.Shape();
  // Rounded polygon: cut every corner and bridge it with a curve.
  const n = points.length;
  const cut = (a: P2, b: P2) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    const k = Math.min(round, l * 0.45) / l;
    return [a[0] + dx * k, a[1] + dy * k] as P2;
  };
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const from = cut(p, points[(i + n - 1) % n]);
    const to = cut(p, points[(i + 1) % n]);
    if (i === 0) s.moveTo(...from);
    else s.lineTo(...from);
    s.quadraticCurveTo(p[0], p[1], to[0], to[1]);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelSize: bevel, bevelOffset: -bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 14 });
  // Shape x -> vehicle z, extrusion -> x.
  return smoothed(g.rotateY(-Math.PI / 2).translate(width / 2 - bevel, 0, 0));
}

/** Pressed-metal look: smooth over gentle bends, crisp at real edges. */
const smoothed = (g: THREE.BufferGeometry) => toCreasedNormals(g, 0.62);

/** Outline points of a wheel arch cut into a sill at height `sill`, from front to back. */
function arch(z: number, axle: number, r: number, sill: number): P2[] {
  const a0 = Math.asin((sill - axle) / r);
  return Array.from({ length: 17 }, (_, i) => {
    const a = a0 + ((Math.PI - 2 * a0) * i) / 16;
    return [z + Math.cos(a) * r, axle + Math.sin(a) * r] as P2;
  });
}

/** Narrows a body towards the roof (tumblehome) and rounds the plan view at the nose and tail. */
function taper(g: THREE.BufferGeometry, from: number, to: number, amount: number, nose = 0, half = 2) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = THREE.MathUtils.clamp((p.getY(i) - from) / (to - from), 0, 1);
    const e = Math.max(0, Math.abs(p.getZ(i)) / half - 0.72) / 0.28;
    p.setX(i, p.getX(i) * (1 - amount * t) * (1 - nose * Math.min(1, e) ** 2));
  }
  return smoothed(g);
}

export interface Wheel {
  at: THREE.Vector3;
  r: number;
  w: number;
}

export interface Design {
  body: MeshBuilder;
  /** Parts that take each vehicle's own colour. */
  tint: MeshBuilder;
  wheels: Wheel[];
  length: number;
  colors: string[];
  seats: Seat[];
}

function wheelsAt(z: number[], x: number, r: number, w: number): Wheel[] {
  return z.flatMap((zz) => [{ at: V(x, r, zz), r, w }, { at: V(-x, r, zz), r, w }]);
}

export function wheelGeometry(b: MeshBuilder, style: 'alloy' | 'steel' | 'bus') {
  // Unit wheel: radius 1, width 1, axle along x.
  const tyre = new THREE.LatheGeometry([[0.62, -0.42], [0.93, -0.5], [1, -0.32], [1, 0.32], [0.93, 0.5], [0.62, 0.42]].map(([r, y]) => new THREE.Vector2(r, y)), 28).rotateZ(Math.PI / 2);
  b.add(tyre, '#161718', 'rubber');
  const rim = style === 'steel' ? '#b9bcbf' : style === 'bus' ? '#8f9396' : '#c5c9cd';
  for (const s of [-1, 1]) {
    b.add(new THREE.CylinderGeometry(0.64, 0.64, 0.04, 28).rotateZ(Math.PI / 2).translate(s * 0.3, 0, 0), style === 'alloy' ? '#26282b' : rim, 'metal');
    b.add(new THREE.TorusGeometry(0.62, 0.035, 6, 28).rotateY(Math.PI / 2).translate(s * 0.4, 0, 0), rim, 'metal');
    if (style === 'alloy') for (let i = 0; i < 5; i++) b.add(new THREE.BoxGeometry(0.07, 0.6, 0.15).translate(0, 0.31, 0).rotateX((i / 5) * Math.PI * 2).translate(s * 0.35, 0, 0), rim, 'metal');
    else for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.add(new THREE.CylinderGeometry(0.05, 0.05, 0.06, 8).rotateZ(Math.PI / 2).translate(s * 0.33, Math.sin(a) * 0.36, Math.cos(a) * 0.36), '#4a4d50', 'metal');
    }
    b.add(new THREE.CylinderGeometry(0.15, 0.18, 0.12, 12).rotateZ(Math.PI / 2).translate(s * 0.36, 0, 0), '#8b8f93', 'metal');
  }
}

/** Number plate with a made-up number. */
function plate(b: MeshBuilder, y: number, z: number, yellow: boolean) {
  b.add(boxAt(0.46, 0.12, 0.015, 0, y, z), yellow ? '#f0c419' : '#f2f2ee', 'smooth');
}

function auto(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const yellow = '#f2b705';
  const black = '#17181a';
  // Tub: low floor, high rear deck, open sides.
  tint.add(taper(hull([[-1.28, 0.32], [-1.3, 0.98], [-0.62, 1.0], [-0.55, 0.5], [0.35, 0.42], [0.62, 0.42], [0.62, 0.3]], 1.3, 0.05), 0.3, 1.1, 0.04, 0.12, 1.3), '#ffffff', 'paint');
  // Front cowl, narrowing to the single wheel.
  const cowl = hull([[0.55, 0.36], [0.6, 1.02], [0.82, 1.06], [1.16, 0.78], [1.3, 0.5], [1.22, 0.34]], 1.1, 0.12, 0.16);
  const p = cowl.attributes.position;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * THREE.MathUtils.lerp(1.08, 0.42, THREE.MathUtils.smoothstep(p.getZ(i), 0.6, 1.3)));
  tint.add(smoothed(cowl), '#ffffff', 'paint');
  tint.add(new THREE.TorusGeometry(0.27, 0.06, 8, 18, Math.PI).rotateY(Math.PI / 2).translate(0, 0.3, 1.18), '#ffffff', 'paint');
  // Windscreen and its frame.
  const screen = new THREE.BoxGeometry(1.06, 0.62, 0.02).rotateX(-0.27).translate(0, 1.36, 0.73);
  body.add(screen, '#9fb7bd', 'window');
  for (const s of [-1, 1]) {
    body.add(limb(V(s * 0.56, 1.0, 0.8), V(s * 0.55, 1.7, 0.62), 0.022, 0.022, 8), black, 'metal');
    body.add(limb(V(s * 0.6, 0.98, -0.6), V(s * 0.57, 1.72, -0.55), 0.02, 0.02, 8), black, 'metal');
    body.add(limb(V(s * 0.62, 1.12, -0.6), V(s * 0.6, 1.1, 0.0), 0.014, 0.014, 6), '#c9ccd0', 'chrome');
    body.add(limb(V(s * 0.5, 1.12, 0.86), V(s * 0.68, 1.3, 0.8), 0.008, 0.008, 6), black, 'metal');
    body.add(new THREE.SphereGeometry(0.06, 12, 8).scale(1, 1.25, 0.4).translate(s * 0.7, 1.32, 0.8), black, 'rubber');
    // Tail lamps, side reflectors.
    body.add(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 14).rotateX(Math.PI / 2).translate(s * 0.48, 0.78, -1.34), '#b3140f', 'lamp');
    body.add(boxAt(0.02, 0.05, 0.5, s * 0.655, 0.5, -0.9), '#1f7a3a', 'smooth');
  }
  // Canvas hood: a curved roof that wraps down at the back.
  const hood = hull([[-1.24, 0.98], [-1.27, 1.5], [-1.05, 1.76], [-0.2, 1.84], [0.55, 1.8], [0.74, 1.72], [0.72, 1.66], [-0.2, 1.74], [-0.6, 1.7], [-0.66, 1.0]], 1.24, 0.05, 0.1);
  body.add(taper(hood, 1.3, 1.85, 0.08), '#202224', 'smooth');
  body.add(boxAt(0.62, 0.24, 0.02, 0, 1.24, -1.3), '#55666b', 'window');
  // Seats.
  body.add(boxAt(1.1, 0.14, 0.46, 0, 0.62, -0.82), '#5d1f1f', 'smooth');
  body.add(new THREE.BoxGeometry(1.1, 0.5, 0.1).rotateX(-0.12).translate(0, 1.0, -1.08), '#5d1f1f', 'smooth');
  body.add(boxAt(0.62, 0.12, 0.34, 0, 0.66, 0.02), '#26282b', 'smooth');
  body.add(boxAt(0.56, 0.3, 0.3, 0, 0.36, 0.02), black, 'smooth');
  // Bars, headlamp, meter.
  body.add(limb(V(-0.33, 1.05, 0.5), V(0.33, 1.05, 0.5), 0.014, 0.014, 8), black, 'metal');
  body.add(limb(V(0, 0.5, 0.75), V(0, 1.05, 0.5), 0.022, 0.022, 8), black, 'metal');
  for (const s of [-1, 1]) body.add(limb(V(s * 0.24, 1.05, 0.5), V(s * 0.38, 1.05, 0.48), 0.02, 0.02, 10), '#111', 'rubber');
  body.add(new THREE.CylinderGeometry(0.095, 0.07, 0.07, 20).rotateX(Math.PI / 2).translate(0, 0.82, 1.18), '#c9ccd0', 'chrome');
  body.add(new THREE.CylinderGeometry(0.082, 0.082, 0.02, 20).rotateX(Math.PI / 2).translate(0, 0.82, 1.225), '#fdf5e2', 'lamp');
  body.add(boxAt(0.12, 0.14, 0.08, 0.4, 1.06, 0.66), '#2f3336', 'smooth');
  plate(body, 0.46, -1.33, true);
  body.add(boxAt(1.16, 0.05, 1.9, 0, 0.3, -0.25), '#1d1f21', 'smooth');
  return {
    body, tint, length: 2.7, colors: [yellow],
    wheels: [{ at: V(0.55, 0.21, -0.86), r: 0.21, w: 0.12 }, { at: V(-0.55, 0.21, -0.86), r: 0.21, w: 0.12 }, { at: V(0, 0.21, 1.18), r: 0.21, w: 0.12 }],
    seats: [
      { hips: V(0, 0.88, 0.0), lean: 0.12, feet: [V(0.2, 0.44, 0.42), V(-0.2, 0.44, 0.42)], hands: [V(0.3, 1.1, 0.42), V(-0.3, 1.1, 0.42)], grip: 0.8, spread: 0.35 },
      { hips: V(0.24, 0.86, -0.86), lean: -0.05, feet: [V(0.32, 0.44, -0.36), V(0.14, 0.44, -0.36)], hands: null, spread: 0.1, look: 0.5 },
    ],
  };
}

function car(sedan: boolean): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const L = sedan ? 2.12 : 1.86;
  const fz = sedan ? 1.3 : 1.18;
  const rz = sedan ? -1.28 : -1.16;
  const w = 1.68;
  const wr = 0.31;
  // Lower shell with open wheel arches.
  const sill: P2[] = [...arch(fz, wr, wr + 0.065, 0.24), ...arch(rz, wr, wr + 0.065, 0.24), [-L + 0.2, 0.24]];
  const lower: P2[] = sedan
    ? [[-L, 0.34], [-L - 0.02, 0.72], [-L + 0.1, 0.98], [-1.35, 1.02], [0.85, 0.98], [1.75, 0.86], [L, 0.68], [L + 0.02, 0.34], [L - 0.2, 0.24], ...sill]
    : [[-L, 0.36], [-L - 0.02, 0.8], [-L + 0.06, 1.02], [-1.2, 1.04], [0.85, 1.0], [1.55, 0.9], [L, 0.72], [L + 0.02, 0.36], [L - 0.2, 0.24], ...sill];
  tint.add(taper(hull(lower, w, 0.09, 0.16), 0.75, 1.05, 0.05, 0.1, L), '#ffffff', 'paint');
  body.add(boxAt(w - 0.46, 0.5, L * 2 - 0.5, 0, 0.27, 0), '#0c0d0e', 'rubber'); // what you see behind the wheels
  // Cabin: glass block with painted roof and pillars over it.
  const cab: P2[] = sedan
    ? [[-1.5, 0.98], [-0.92, 1.42], [-0.3, 1.47], [0.32, 1.42], [1.0, 0.96]]
    : [[-1.72, 1.0], [-1.52, 1.46], [-0.4, 1.53], [0.35, 1.47], [1.0, 0.98]];
  body.add(taper(hull(cab, w - 0.12, 0.06, 0.14), 0.98, 1.5, 0.17), '#1b2226', 'window');
  const roof: P2[] = sedan
    ? [[-0.98, 1.4], [-0.86, 1.455], [-0.3, 1.49], [0.3, 1.45], [0.4, 1.395], [-0.3, 1.43]]
    : [[-1.56, 1.44], [-1.46, 1.5], [-0.4, 1.555], [0.33, 1.5], [0.44, 1.44], [-0.4, 1.49]];
  tint.add(taper(hull(roof, w - 0.1, 0.03, 0.05), 0.98, 1.5, 0.17), '#ffffff', 'paint');
  const side = (y: number) => ((w - 0.12) / 2) * (1 - 0.17 * THREE.MathUtils.clamp((y - 0.98) / 0.52, 0, 1)) + 0.006;
  const pillar = (z0: number, y0: number, z1: number, y1: number, r: number) => {
    for (const s of [-1, 1]) tint.add(limb(V(s * side(y0), y0, z0), V(s * side(y1), y1, z1), r, r, 6), '#ffffff', 'paint');
  };
  if (sedan) {
    pillar(0.98, 0.97, 0.36, 1.42, 0.032);
    pillar(-0.12, 0.98, -0.18, 1.46, 0.035);
    pillar(-1.46, 0.99, -0.94, 1.42, 0.05);
  } else {
    pillar(0.98, 0.98, 0.38, 1.47, 0.032);
    pillar(-0.12, 1.0, -0.18, 1.5, 0.035);
    pillar(-1.68, 1.01, -1.52, 1.47, 0.06);
  }
  for (const s of [-1, 1]) {
    // Lamps, mirrors, handles, sill line.
    body.add(new THREE.SphereGeometry(0.15, 16, 10).scale(1.05, 0.52, 0.6).translate(s * 0.6, 0.74, L - 0.09), '#eef3f6', 'lamp');
    body.add(boxAt(0.3, 0.13, 0.05, s * 0.6, 0.78, -L - 0.01), '#a5120e', 'lamp');
    tint.add(new THREE.SphereGeometry(0.095, 12, 8).scale(1, 0.72, 0.6).translate(s * (w / 2 + 0.07), 1.03, 0.72), '#ffffff', 'paint');
    for (const z of [-0.75, 0.3]) body.add(boxAt(0.02, 0.025, 0.15, s * (w / 2 + 0.002), 0.83, z), '#d5d8da', 'chrome');
    for (const z of [-0.14, 0.88]) body.add(boxAt(0.008, 0.6, 0.012, s * (w / 2 - 0.004), 0.36, z), '#0d0e0f', 'rubber'); // door gaps
    body.add(boxAt(0.03, 0.08, 1.9, s * (w / 2 - 0.01), 0.24, 0), '#1a1b1d', 'rubber');
  }
  body.add(boxAt(0.86, 0.13, 0.03, 0, 0.6, L - 0.005), '#101112', 'rubber');
  body.add(boxAt(0.86, 0.018, 0.035, 0, 0.66, L), '#d5d8da', 'chrome');
  body.add(boxAt(1.3, 0.1, 0.05, 0, 0.32, L - 0.02), '#1a1b1d', 'rubber');
  body.add(boxAt(1.3, 0.1, 0.05, 0, 0.34, -L + 0.0), '#1a1b1d', 'rubber');
  plate(body, 0.42, L + 0.022, false);
  plate(body, 0.6, -L - 0.03, false);
  return {
    body, tint, length: L * 2, wheels: wheelsAt([fz, rz], w / 2 - 0.1, wr, 0.2), seats: [],
    colors: sedan ? ['#f1f1ee', '#c3c6c9', '#7d8185', '#23262a', '#7a1518', '#1d2f4d'] : ['#f1f1ee', '#b51f1c', '#2f6fa3', '#c3c6c9', '#d8752a', '#54616b'],
  };
}

function bus(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const w = 2.5;
  const L = 5.1;
  const shell = hull([[-L, 0.5], [-L - 0.02, 2.75], [-L + 0.25, 3.02], [L - 0.3, 3.02], [L + 0.05, 2.7], [L + 0.1, 1.4], [L, 0.5], ...arch(3.05, 0.49, 0.6, 0.5), ...arch(-2.75, 0.49, 0.6, 0.5)], w, 0.12, 0.2);
  body.add(boxAt(w - 0.66, 0.6, L * 2 - 0.4, 0, 0.45, 0), '#0c0d0e', 'rubber');
  tint.add(shell, '#ffffff', 'paint');
  // Cream band under the windows.
  body.add(boxAt(w + 0.02, 0.26, L * 2 - 0.5, 0, 1.16, 0), '#efe4c8', 'smooth');
  // Windows: dark glass set in, with frames and safety bars.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const z = -4.35 + i * 1.22;
      if (s > 0 && (i === 6 || i === 1)) continue; // doors on the kerb side
      body.add(boxAt(0.03, 0.92, 1.06, s * (w / 2 + 0.002), 1.55, z), '#1e282d', 'window');
      body.add(boxAt(0.035, 0.03, 1.06, s * (w / 2 + 0.012), 1.98, z), '#b9bdc0', 'metal');
      for (const y of [1.66, 1.78]) body.add(limb(V(s * (w / 2 + 0.03), y, z - 0.52), V(s * (w / 2 + 0.03), y, z + 0.52), 0.01, 0.01, 6), '#c9ccd0', 'chrome');
    }
    body.add(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 20).rotateX(Math.PI / 2).translate(s * 0.95, 0.82, L + 0.11), '#f4f3ea', 'lamp');
    body.add(boxAt(0.14, 0.3, 0.04, s * 1.05, 0.8, -L - 0.03), '#a5120e', 'lamp');
    body.add(limb(V(s * 1.2, 2.5, L), V(s * 1.42, 2.3, L + 0.25), 0.015, 0.015, 6), '#222', 'metal');
    body.add(boxAt(0.05, 0.36, 0.2, s * 1.44, 1.95, L + 0.25), '#17181a', 'rubber');
  }
  for (const z of [-3.13, 2.97]) {
    body.add(boxAt(0.05, 2.0, 0.98, w / 2 + 0.0, 0.55, z + (z > 0 ? 0.0 : 0)), '#23282b', 'window');
    body.add(boxAt(0.06, 1.98, 0.04, w / 2 + 0.005, 0.56, z), '#c9ccd0', 'metal');
  }
  // Windscreen, destination board, grille, bumper.
  body.add(new THREE.BoxGeometry(2.2, 1.1, 0.05).rotateX(-0.04).translate(0, 1.92, L + 0.085), '#1b262b', 'window');
  body.add(boxAt(0.05, 1.1, 0.07, 0, 1.38, L + 0.09), '#efe4c8', 'smooth');
  body.add(boxAt(1.7, 0.26, 0.06, 0, 2.56, L + 0.045), '#101112', 'rubber');
  body.add(boxAt(1.5, 0.15, 0.02, 0, 2.615, L + 0.08), '#ffa41c', 'lamp');
  for (let i = 0; i < 5; i++) body.add(boxAt(1.2, 0.03, 0.03, 0, 0.72 + i * 0.07, L + 0.1), '#c9ccd0', 'chrome');
  body.add(boxAt(2.44, 0.22, 0.14, 0, 0.42, L + 0.1), '#26282b', 'rubber');
  body.add(boxAt(2.44, 0.22, 0.12, 0, 0.42, -L - 0.03), '#26282b', 'rubber');
  body.add(boxAt(1.9, 0.75, 0.04, 0, 1.75, -L - 0.02), '#1e282d', 'window');
  body.add(boxAt(w - 0.3, 0.16, 6.5, 0, 3.0, -0.6), '#d9d3c3', 'smooth');
  plate(body, 0.6, L + 0.18, true);
  plate(body, 0.7, -L - 0.05, true);
  return { body, tint, length: L * 2 + 0.2, wheels: wheelsAt([3.05, -2.75], 1.08, 0.49, 0.28), colors: ['#a81e22', '#a81e22', '#1f5fa8', '#1f7a4f'], seats: [] };
}

function scooter(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  tint.add(loft([[-0.86, 0.62, 0.02, 0.02], [-0.82, 0.62, 0.1, 0.09], [-0.6, 0.6, 0.17, 0.15], [-0.3, 0.56, 0.18, 0.17], [-0.1, 0.48, 0.14, 0.16], [-0.06, 0.46, 0.05, 0.05]]), '#ffffff', 'paint');
  // Front apron.
  const apron = new THREE.CylinderGeometry(0.2, 0.17, 0.62, 18, 4, true, -1.25, 2.5).scale(1, 1, 0.5).rotateX(-0.28).translate(0, 0.62, 0.42);
  const back = apron.clone().scale(-1, 1, 1);
  tint.add(apron, '#ffffff', 'paint');
  body.add(back, '#2a2c2f', 'smooth');
  tint.add(new THREE.SphereGeometry(0.15, 18, 12).scale(1.05, 0.72, 0.85).translate(0, 1.0, 0.42), '#ffffff', 'paint');
  tint.add(new THREE.TorusGeometry(0.245, 0.055, 8, 18, Math.PI * 0.8).rotateY(Math.PI / 2).rotateX(-0.45).translate(0, 0.23, 0.62), '#ffffff', 'paint');
  body.add(boxAt(0.3, 0.06, 0.46, 0, 0.28, 0.14), '#2a2c2f', 'rubber');
  body.add(new THREE.SphereGeometry(1, 18, 10).scale(0.14, 0.06, 0.36).translate(0, 0.76, -0.36), '#1b1c1e', 'smooth');
  body.add(new THREE.CylinderGeometry(0.075, 0.075, 0.02, 18).rotateX(Math.PI / 2 - 0.15).translate(0, 0.99, 0.545), '#fbf6e8', 'lamp');
  body.add(boxAt(0.18, 0.06, 0.03, 0, 0.62, -0.86), '#a5120e', 'lamp');
  body.add(limb(V(0, 0.95, 0.4), V(0, 0.23, 0.62), 0.028, 0.028, 8), '#6d7074', 'metal');
  for (const s of [-1, 1]) {
    body.add(limb(V(s * 0.08, 1.03, 0.4), V(s * 0.34, 1.04, 0.3), 0.012, 0.012, 8), '#2a2c2f', 'metal');
    body.add(limb(V(s * 0.23, 1.04, 0.345), V(s * 0.35, 1.04, 0.297), 0.018, 0.018, 10), '#111', 'rubber');
    body.add(limb(V(s * 0.17, 1.05, 0.38), V(s * 0.27, 1.25, 0.36), 0.006, 0.006, 6), '#222', 'metal');
    body.add(new THREE.SphereGeometry(0.05, 12, 8).scale(1.2, 0.8, 0.3).translate(s * 0.28, 1.28, 0.36), '#222', 'rubber');
  }
  body.add(limb(V(-0.15, 0.3, -0.25), V(-0.17, 0.36, -0.78), 0.035, 0.045, 10), '#8d9195', 'metal'); // silencer
  plate(body, 0.42, -0.87, false);
  return {
    body, tint, length: 1.8, colors: ['#b21f24', '#1e4f8f', '#e9e7e0', '#2b2d30', '#0f7a6d', '#e0a21a'],
    wheels: [{ at: V(0, 0.23, 0.66), r: 0.23, w: 0.1 }, { at: V(0, 0.23, -0.6), r: 0.23, w: 0.1 }],
    seats: [
      { hips: V(0, 0.93, -0.28), lean: 0.08, feet: [V(0.12, 0.41, 0.12), V(-0.12, 0.41, 0.12)], hands: [V(0.3, 1.08, 0.25), V(-0.3, 1.08, 0.25)], grip: 0.85, spread: 0.3 },
      { hips: V(0, 0.95, -0.56), lean: 0.05, feet: [V(0.24, 0.42, -0.3), V(-0.24, 0.42, -0.3)], hands: null, spread: 0.6, look: -0.35 },
    ],
  };
}

const DESIGNS: Record<Kind, () => Design> = { auto, bus, car: () => car(true), hatch: () => car(false), scooter };
const WHEEL_STYLE: Record<Kind, 'alloy' | 'steel' | 'bus'> = { auto: 'steel', bus: 'bus', car: 'alloy', hatch: 'steel', scooter: 'steel' };

/** Hidden scene graph used to pose people before freezing them. */
function rider(lib: HumanLibrary, look: HumanLook, seat: Seat) {
  const space = new THREE.Group();
  const h = lib.create(look);
  h.setDetail(1000); // the light mesh is plenty at driving distance
  space.add(h.root);
  h.pose = () => sit(h, space, seat);
  h.update(0, 0);
  return freeze(h, space);
}

function helmet(b: MeshBuilder, seat: Seat, color: string) {
  // Over where the head of a 1.7 m person sits above those hips.
  b.add(new THREE.SphereGeometry(0.145, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(0.95, 1.05, 1.12).translate(seat.hips.x, seat.hips.y + 0.7, seat.hips.z + 0.06), color, 'paint');
}

/**
 * All vehicles of one kind, drawn as instanced meshes: one draw call per material however many
 * there are on the road.
 */
export class Fleet {
  readonly group = new THREE.Group();
  readonly length: number;
  private meshes: THREE.InstancedMesh[] = [];
  private wheelMeshes: THREE.InstancedMesh[] = [];
  private wheels: Wheel[];
  private m = new THREE.Matrix4();
  private mw = new THREE.Matrix4();
  private sc = new THREE.Vector3();

  constructor(kind: Kind, count: number, materials: Materials, rng: Rng, lib: HumanLibrary, looks: HumanLook[][]) {
    const d = DESIGNS[kind]();
    this.length = d.length;
    this.wheels = d.wheels;
    const instanced = (g: THREE.BufferGeometry, mat: THREE.Material, n: number) => {
      const im = new THREE.InstancedMesh(g, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      im.count = 0;
      // Only vehicles near the camera are worth a second pass for their shadows.
      let all = 0;
      im.onBeforeShadow = () => {
        all = im.count;
        im.count = im.userData.near as number;
      };
      im.onAfterShadow = () => void (im.count = all);
      this.group.add(im);
      return im;
    };
    if (kind === 'scooter') helmet(d.body, d.seats[0], '#1d1f22');
    const parts = (b: MeshBuilder) => b.build(materials).children as THREE.Mesh[];
    for (const p of parts(d.body)) this.meshes.push(instanced(p.geometry, p.material as THREE.Material, count));
    const c = new THREE.Color();
    for (const p of parts(d.tint)) {
      const im = instanced(p.geometry, p.material as THREE.Material, count);
      const own = Array.from({ length: count }, (_, i) => c.set(d.colors[i % d.colors.length]).offsetHSL(0, 0, rng.range(-0.02, 0.02)).clone());
      own.forEach((o, i) => im.setColorAt(i, o));
      im.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      im.userData.colors = own;
      this.meshes.push(im);
    }
    d.seats.forEach((seat, i) => {
      const options = looks[i];
      if (!options?.length) return;
      // A few different people, shared out among the vehicles.
      options.forEach((look, k) => {
        const mine = Array.from({ length: count }, (_, v) => v).filter((v) => v % options.length === k && (i === 0 || v % 3 !== 0));
        if (!mine.length) return;
        for (const f of rider(lib, look, seat)) {
          const im = instanced(f.geometry, f.material, mine.length);
          im.userData.only = new Set(mine);
          this.meshes.push(im);
        }
      });
    });
    const wb = new MeshBuilder();
    wheelGeometry(wb, WHEEL_STYLE[kind]);
    for (const p of parts(wb)) this.wheelMeshes.push(instanced(p.geometry, p.material as THREE.Material, count * d.wheels.length));
  }

  /** Starts a frame: nothing is drawn until `add`. */
  begin() {
    for (const im of this.meshes) im.count = 0;
    for (const im of this.wheelMeshes) im.count = 0;
  }

  /** Everything added so far is near enough to cast shadows; add those first. */
  endNear() {
    for (const im of [...this.meshes, ...this.wheelMeshes]) im.userData.near = im.count;
  }

  /** Draws vehicle `i` this frame. `body` includes suspension movement; wheels stay on the road in `base`. */
  add(i: number, base: THREE.Matrix4, body: THREE.Matrix4, spin: number) {
    for (const im of this.meshes) {
      const only = im.userData.only as Set<number> | undefined;
      if (only && !only.has(i)) continue;
      const slot = im.count++;
      im.setMatrixAt(slot, body);
      const colors = im.userData.colors as THREE.Color[] | undefined;
      if (colors) im.setColorAt(slot, colors[i]);
    }
    for (const w of this.wheels) {
      this.m.makeRotationX(spin / w.r).scale(this.sc.set(w.w, w.r, w.r)).setPosition(w.at);
      this.mw.multiplyMatrices(base, this.m);
      for (const im of this.wheelMeshes) im.setMatrixAt(im.count++, this.mw);
    }
  }

  commit() {
    for (const im of [...this.meshes, ...this.wheelMeshes]) {
      im.visible = im.count > 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
