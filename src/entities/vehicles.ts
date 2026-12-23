import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rng } from '../core/rng';
import { MeshBuilder, boxAt, limb, loft } from '../world/builder';
import { DECALS, type MatKey, type Materials } from '../world/materials';
import { at, decal, headlamp, mirror, pad, pipe, profile, signalLamp, skin, spring, wiper } from './parts';
import { freeze, sit, type Seat } from './seat';
import type { HumanLibrary, HumanLook } from './humans';

/** Everything with an engine. All models face +Z, wheels on y = 0, left side is +X. */
export type Kind = 'auto' | 'bus' | 'car' | 'hatch' | 'scooter' | 'scooty';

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
  steers?: boolean;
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

/** Number plate with a made-up number, on a backing plate. */
function plate(b: MeshBuilder, y: number, z: number, yellow: boolean, w = 0.42) {
  const back = z < 0;
  pad(b, w + 0.03, w / 4 + 0.03, 0.02, at(0, y, z, 0, back ? Math.PI : 0), '#1a1b1d', 'rubber', 0.008);
  decal(b, yellow ? 'plateYellow' : 'plateWhite', w, w / 4, at(0, y, z + (back ? -0.0125 : 0.0125), 0, back ? Math.PI : 0));
}

/**
 * The yellow-and-black three-wheeler. The nose is one pressed panel: upright and nearly flat in
 * front, wrapping round to the sides and narrowing towards the wheel; trims lie on that surface.
 */
function auto(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const yellow = '#f2b200';
  const black = '#17181a';
  const Y0 = 0.45;
  const Y1 = 1.07;
  const halfW = profile([[0.45, 0.33], [0.53, 0.42], [0.65, 0.53], [0.8, 0.595], [0.95, 0.625], [1.07, 0.63]]);
  const frontZ = profile([[0.45, 1.0], [0.53, 1.075], [0.65, 1.12], [0.8, 1.115], [0.95, 1.06], [1.07, 0.97]]);
  const bulge = profile([[0.45, 0], [0.58, 0.55], [0.8, 1], [0.95, 0.6], [1.07, 0]]);
  const BACK = 0.44;
  /** Point on the nose: u 0..1 from its right side round to the left, at height y, lifted off by `off`. */
  const nose = (u: number, y: number, off = 0) => {
    const t = Math.PI * (1 - u);
    const c = Math.cos(t);
    const sn = Math.max(0, Math.sin(t));
    const x = Math.sign(c) * Math.abs(c) ** 0.6 * (halfW(y) + off);
    const z = BACK + (frontZ(y) + off - BACK) * sn ** 0.42 + Math.exp(-((x / 0.2) ** 2)) * 0.055 * bulge(y) * sn;
    return V(x, y, z);
  };
  tint.add(skin(56, 26, (u, v) => nose(u, Y0 + (Y1 - Y0) * v)), '#ffffff', 'paint');
  body.add(skin(56, 1, (u, v) => nose(u, Y0 + (Y1 - Y0) * v, -0.012), true), '#2a2c2f', 'smooth'); // inside face
  // Dashboard shelf.
  body.add(skin(40, 5, (u, v) => { const p = nose(u, Y1, 0.004); return V(p.x, Y1 + 0.004 + v * 0.02, THREE.MathUtils.lerp(p.z, 0.5, v)); }), '#1d1f21', 'smooth');
  const strip = (y0: number, y1: number, u0: number, u1: number, off: number, color: string, key: MatKey = 'smooth') =>
    body.add(skin(48, 4, (u, v) => { const e = Math.min(1, Math.min(v, 1 - v) * 8, Math.min(u, 1 - u) * 30); return nose(u0 + (u1 - u0) * u, y0 + (y1 - y0) * v, off * e); }), color, key);
  strip(Y1 - 0.05, Y1 + 0.006, 0.0, 1, 0.012, black, 'rubber'); // windscreen gasket
  strip(0.985, 1.012, 0.3, 0.7, 0.007, '#0c0d0e', 'rubber'); // cowl vent
  strip(0.45, 0.475, 0.02, 0.98, 0.012, black, 'rubber'); // lower lip
  strip(0.565, 0.571, 0.03, 0.97, 0.003, '#6b4e02'); // pressed crease
  for (let i = 0; i < 3; i++) strip(0.905 + i * 0.02, 0.913 + i * 0.02, 0.4, 0.6, 0.006, '#0c0d0e', 'rubber'); // horn slots

  // Face: one big lamp in a chrome bezel on a dark plinth, badge above, indicators at the corners.
  const lampZ = nose(0.5, 0.765).z;
  body.add(new THREE.CylinderGeometry(0.128, 0.138, 0.05, 32).rotateX(Math.PI / 2 - 0.02).translate(0, 0.765, lampZ - 0.006), '#1b1c1e', 'smooth');
  headlamp(body, 0.094, at(0, 0.765, lampZ + 0.035), { shell: null });
  decal(body, 'roundel', 0.075, 0.075, at(0, 0.945, nose(0.5, 0.945).z + 0.016, -0.5));
  for (const s of [-1, 1]) {
    const p = nose(0.5 + s * 0.268, 0.79);
    signalLamp(body, 0.095, 0.06, at(p.x, p.y, p.z + 0.004, 0, s * 0.42), ['#f08a12'], 0.05);
    const q = nose(0.5 + s * 0.2, 0.665);
    body.add(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 16).rotateX(Math.PI / 2).translate(q.x, q.y, q.z), '#b3140f', 'lamp'); // reflector
  }
  decal(body, 'kolam', 0.12, 0.12, at(0, 0.6, nose(0.5, 0.6).z + 0.004, 0.32));

  // Sprung front wheel with its own deep mudguard.
  const fw = V(0, 0.21, 0.98);
  const guard = (r: number, dir: 1 | -1) => skin(12, 26, (u, v) => {
    const a = THREE.MathUtils.lerp(-0.12, Math.PI * 0.93, v);
    const x = (u - 0.5) * 2;
    const rr = r - Math.abs(x) ** 3 * 0.055 + (v < 0.06 ? 0.012 * (1 - v / 0.06) : 0);
    return V(x * 0.095 * dir, fw.y + Math.sin(a) * rr, fw.z + Math.cos(a) * rr);
  });
  tint.add(guard(0.262, -1), '#ffffff', 'paint');
  body.add(guard(0.256, 1), '#17181a', 'smooth');
  for (const s of [-1, 1]) {
    body.add(limb(V(s * 0.085, 0.21, 0.98), V(s * 0.075, 0.42, 0.78), 0.02, 0.026, 8), '#3a3d40', 'metal');
    spring(body, V(s * 0.1, 0.24, 0.95), V(s * 0.085, 0.5, 0.86), 0.027, 0.006, 6);
    body.add(new THREE.CylinderGeometry(0.028, 0.028, 0.03, 12).rotateZ(Math.PI / 2).translate(s * 0.1, 0.21, 0.98), '#b9bcbf', 'metal');
  }

  // Windscreen: slightly curved clear glass in a black rubber frame.
  const glass = (u: number, v: number, off = 0) => {
    const w = THREE.MathUtils.lerp(0.605, 0.56, v);
    const x = (u - 0.5) * 2 * w;
    return V(x, 1.085 + v * 0.6, THREE.MathUtils.lerp(0.93, 0.725, v) + 0.05 * (1 - (x / w) ** 2) + off);
  };
  body.add(skin(20, 4, (u, v) => glass(u, v)), '#d3e2e4', 'clear');
  const edge: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) edge.push(glass(i / 10, 0));
  for (let i = 1; i <= 5; i++) edge.push(glass(1, i / 5));
  for (let i = 9; i >= 0; i--) edge.push(glass(i / 10, 1));
  for (let i = 4; i >= 1; i--) edge.push(glass(0, i / 5));
  pipe(body, edge, 0.017, black, 'rubber', { closed: true, steps: 3 });
  wiper(body, glass(0.36, 0.02, 0.022), glass(0.7, 0.6, 0.016));
  // Sun strip with the owner's greeting, and the city permit in the corner.
  const bandUV = skin(20, 1, (u, v) => glass(0.03 + u * 0.94, 0.83 + v * 0.14, 0.004));
  {
    const uv = bandUV.attributes.uv as THREE.BufferAttribute;
    const [u0, v0, u1, v1] = DECALS.visor;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  body.add(bandUV, '#ffffff', 'decals');

  // Floor, tub and rear body.
  tint.add(taper(hull([[-1.27, 0.34], [-1.32, 0.6], [-1.28, 1.02], [-0.64, 1.04], [-0.57, 0.52], [-0.4, 0.42], [0.4, 0.4], [0.62, 0.46], [0.72, 0.4], [0.6, 0.31]], 1.3, 0.055), 0.3, 1.1, 0.03, 0.1, 1.3), '#ffffff', 'paint');
  body.add(boxAt(1.12, 0.012, 0.86, 0, 0.425, 0.0), '#232527', 'rubber'); // ribbed mat
  for (let i = 0; i < 9; i++) body.add(boxAt(1.08, 0.008, 0.018, 0, 0.435, -0.38 + i * 0.09), '#34373a', 'rubber');
  body.add(boxAt(1.1, 0.06, 1.9, 0, 0.27, -0.25), '#17181a', 'smooth');
  for (const s of [-1, 1]) {
    // Sill rail, rear wheel lip, grab rail, hood posts.
    body.add(limb(V(s * 0.655, 0.375, -0.5), V(s * 0.655, 0.375, 0.42), 0.018, 0.018, 8), black, 'rubber');
    body.add(new THREE.TorusGeometry(0.265, 0.022, 8, 24, Math.PI * 0.86).rotateZ(Math.PI * 0.07).rotateY(Math.PI / 2).translate(s * 0.645, 0.23, -0.9), black, 'rubber');
    body.add(new THREE.CircleGeometry(0.255, 24, 0.2, Math.PI - 0.4).rotateY((s * Math.PI) / 2).translate(s * 0.652, 0.23, -0.9), '#0b0c0d', 'rubber');
    pipe(body, [V(s * 0.63, 1.03, -0.62), V(s * 0.625, 1.2, -0.58), V(s * 0.61, 1.22, -0.1), V(s * 0.6, 1.2, 0.02)], 0.012, '#cfd2d5', 'chrome');
    pipe(body, [V(s * 0.625, 1.02, -0.62), V(s * 0.6, 1.4, -0.6), V(s * 0.575, 1.72, -0.56)], 0.016, black, 'metal');
    pipe(body, [V(s * 0.615, 1.05, 0.62), V(s * 0.6, 1.35, 0.7), V(s * 0.565, 1.7, 0.66)], 0.017, black, 'metal');
    mirror(body, V(s * 0.6, 1.16, 0.86), V(s * 0.76, 1.33, 0.86), 0.12, 0.17);
    // Mud flaps.
    body.add(boxAt(0.17, 0.2, 0.012, s * 0.55, 0.1, -1.16), '#101112', 'rubber');
    // Tail lamp clusters: stop, turn, reverse.
    signalLamp(body, 0.085, 0.24, at(s * 0.53, 0.86, -1.315, 0, Math.PI), ['#b3100c'], 0.045);
    signalLamp(body, 0.085, 0.07, at(s * 0.53, 0.695, -1.322, 0, Math.PI), ['#f08a12'], 0.045);
  }

  // Engine lid at the back with louvres, plate, bumper and lettering.
  pad(body, 0.84, 0.32, 0.03, at(0, 0.8, -1.312, 0, Math.PI), '#d99f00', 'paint', 0.014);
  for (const s of [-1, 1]) decal(body, 'louvres', 0.24, 0.22, at(s * 0.26, 0.82, -1.3295, 0, Math.PI));
  body.add(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 14).rotateX(Math.PI / 2).translate(0, 0.9, -1.335), '#c9ccd0', 'chrome');
  decal(body, 'autoRear', 0.98, 0.1, at(0, 1.0, -1.302, -0.06, Math.PI));
  plate(body, 0.53, -1.335, true, 0.36);
  pipe(body, [V(-0.62, 0.42, -1.2), V(-0.56, 0.4, -1.4), V(0, 0.4, -1.42), V(0.56, 0.4, -1.4), V(0.62, 0.42, -1.2)], 0.02, black, 'metal');
  body.add(limb(V(0.3, 0.27, -1.0), V(0.32, 0.25, -1.42), 0.022, 0.022, 10), '#8d9195', 'metal');

  // Canvas hood over hoops, with piping and a clear back window.
  const roofY = profile([[-1.3, 1.5], [-1.2, 1.7], [-1.0, 1.79], [-0.4, 1.84], [0.3, 1.825], [0.66, 1.77], [0.8, 1.73]]);
  const canopy = (u: number, v: number, off = 0) => {
    // v runs from the back hem, up over the top, to the front lip.
    const back = v < 0.28;
    const t = back ? v / 0.28 : (v - 0.28) / 0.72;
    const z = back ? THREE.MathUtils.lerp(-1.3, -1.2, t ** 3) : THREE.MathUtils.lerp(-1.2, 0.8, t);
    const top = back ? THREE.MathUtils.lerp(1.02, 1.7, Math.sin((t * Math.PI) / 2)) : roofY(z);
    const sag = back ? 0 : Math.sin(t * Math.PI * 4) ** 2 * 0.008; // cloth dips between hoops
    const x = (u - 0.5) * 2;
    const w = (back ? 0.64 - t * 0.02 : THREE.MathUtils.lerp(0.62, 0.6, t)) + off;
    return V(Math.sign(x) * Math.min(1, Math.abs(x) * 1.0) ** 0.9 * w, top - (back ? 0 : Math.abs(x) ** 5 * 0.09) - sag + off, z - (back ? off - Math.abs(x) ** 6 * 0.05 : 0));
  };
  body.add(skin(24, 44, (u, v) => canopy(u, v), true), '#1c1d1f', 'canvas');
  body.add(skin(24, 44, (u, v) => canopy(u, v, -0.014)), '#4a4640', 'canvas'); // lining
  for (const s of [0, 1]) {
    // Side curtain behind the passengers, piped edges.
    body.add(skin(8, 8, (u, v) => { const z = THREE.MathUtils.lerp(-1.26, -0.6, u); const lo = 1.02; const hi = canopy(s, 0.28 + 0.72 * Math.max(0, (z + 1.2) / 2)).y; return V((s ? 1 : -1) * THREE.MathUtils.lerp(0.632, 0.612, v), THREE.MathUtils.lerp(lo, Math.max(lo + 0.3, hi), v), z); }, !!s ), '#1c1d1f', 'canvas');
    body.add(skin(8, 8, (u, v) => { const z = THREE.MathUtils.lerp(-1.26, -0.6, u); const lo = 1.02; const hi = canopy(s, 0.28 + 0.72 * Math.max(0, (z + 1.2) / 2)).y; return V((s ? 1 : -1) * THREE.MathUtils.lerp(0.622, 0.602, v), THREE.MathUtils.lerp(lo, Math.max(lo + 0.3, hi), v), z); }, !s), '#4a4640', 'canvas');
    pipe(body, Array.from({ length: 12 }, (_, i) => canopy(s, 0.28 + (0.72 * i) / 11, 0.004)), 0.009, '#d9a400', 'rubber', { seg: 6, steps: 3 });
  }
  pipe(body, Array.from({ length: 9 }, (_, i) => canopy(i / 8, 1, 0)), 0.015, '#111213', 'rubber', { steps: 3 });
  pad(body, 0.66, 0.27, 0.02, at(0, 1.42, -1.288, -0.05, Math.PI), '#0d0e0f', 'rubber', 0.01);
  body.add(new THREE.PlaneGeometry(0.6, 0.21).rotateY(Math.PI).rotateX(-0.05).translate(0, 1.42, -1.301), '#7f9093', 'window');

  // Seats: ribbed vinyl bench, driver's perch and partition rail.
  for (let i = 0; i < 6; i++) {
    pad(body, 0.176, 0.13, 0.47, at(-0.45 + i * 0.18, 0.71, -0.84), '#6d1d1f', 'smooth', 0.035);
    pad(body, 0.176, 0.46, 0.1, at(-0.45 + i * 0.18, 1.0, -1.1, -0.14), '#6d1d1f', 'smooth', 0.035);
  }
  pad(body, 1.1, 0.24, 0.42, at(0, 0.54, -0.84), '#1a1b1d', 'smooth', 0.02);
  pad(body, 0.62, 0.11, 0.34, at(0, 0.72, 0.0), '#1f2123', 'smooth', 0.04);
  pad(body, 0.5, 0.28, 0.28, at(0, 0.54, 0.0), '#d99f00', 'paint', 0.03);
  pipe(body, [V(-0.5, 0.5, -0.2), V(-0.5, 0.98, -0.2), V(-0.3, 1.02, -0.2), V(0.3, 1.02, -0.2), V(0.5, 0.98, -0.2), V(0.5, 0.5, -0.2)], 0.014, '#cfd2d5', 'chrome');
  // Handlebar with levers, column, meter and speedometer.
  pipe(body, [V(-0.4, 1.04, 0.36), V(-0.2, 1.05, 0.46), V(0, 1.03, 0.5), V(0.2, 1.05, 0.46), V(0.4, 1.04, 0.36)], 0.013, '#2b2d30', 'metal');
  for (const s of [-1, 1]) {
    body.add(limb(V(s * 0.27, 1.046, 0.428), V(s * 0.41, 1.04, 0.353), 0.02, 0.02, 12), '#101112', 'rubber');
    body.add(limb(V(s * 0.24, 1.05, 0.47), V(s * 0.39, 1.045, 0.405), 0.006, 0.005, 6), '#cfd2d5', 'chrome');
  }
  body.add(limb(V(0, 0.45, 0.78), V(0, 1.04, 0.5), 0.024, 0.03, 10), '#2b2d30', 'metal');
  pad(body, 0.2, 0.13, 0.1, at(0, 1.13, 0.55, -0.35, Math.PI), '#1f2123', 'smooth', 0.03);
  decal(body, 'dial', 0.09, 0.09, at(0, 1.135, 0.497, -0.35, Math.PI));
  pad(body, 0.17, 0.1, 0.08, at(0.4, 1.15, 0.7, -0.1, Math.PI), '#2b2d30', 'smooth', 0.015);
  decal(body, 'meter', 0.15, 0.075, at(0.4, 1.15, 0.658, -0.1, Math.PI));
  return {
    body, tint, length: 2.75, colors: [yellow],
    wheels: [{ at: V(0.55, 0.21, -0.9), r: 0.21, w: 0.12 }, { at: V(-0.55, 0.21, -0.9), r: 0.21, w: 0.12 }, { at: V(0, 0.21, 0.98), r: 0.21, w: 0.11, steers: true }],
    seats: [
      { hips: V(0, 0.9, -0.02), lean: 0.1, feet: [V(0.19, 0.52, 0.42), V(-0.19, 0.52, 0.42)], hands: [V(0.34, 1.09, 0.33), V(-0.34, 1.09, 0.33)], grip: 0.8, spread: 0.35 },
      { hips: V(0.24, 0.9, -0.86), lean: -0.05, feet: [V(0.3, 0.52, -0.36), V(0.14, 0.52, -0.36)], hands: null, spread: 0.1, look: 0.4 },
    ],
  };
}

function car(sedan: boolean): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const L = sedan ? 2.12 : 1.86;
  const fz = sedan ? 1.3 : 1.18;
  const rz = sedan ? -1.28 : -1.16;
  const w = 1.7;
  const wr = 0.31;
  // Lower shell with open wheel arches.
  const sill: P2[] = [...arch(fz, wr, wr + 0.065, 0.24), ...arch(rz, wr, wr + 0.065, 0.24), [-L + 0.2, 0.24]];
  const lower: P2[] = sedan
    ? [[-L, 0.34], [-L - 0.02, 0.72], [-L + 0.1, 0.98], [-1.35, 1.02], [0.85, 0.98], [1.75, 0.86], [L, 0.68], [L + 0.02, 0.34], [L - 0.2, 0.24], ...sill]
    : [[-L, 0.36], [-L - 0.02, 0.8], [-L + 0.06, 1.02], [-1.2, 1.04], [0.85, 1.0], [1.55, 0.9], [L, 0.72], [L + 0.02, 0.36], [L - 0.2, 0.24], ...sill];
  tint.add(taper(hull(lower, w, 0.09, 0.16), 0.75, 1.05, 0.05, 0.13, L), '#ffffff', 'paint');
  body.add(boxAt(w - 0.5, 0.5, L * 2 - 1.1, 0, 0.27, 0), '#0c0d0e', 'rubber'); // what you see behind the wheels
  /** Half width of the shell at a height and distance along the car. */
  const flank = (y: number, z: number) => (w / 2) * (1 - 0.05 * THREE.MathUtils.clamp((y - 0.75) / 0.3, 0, 1)) * (1 - 0.13 * Math.min(1, Math.max(0, Math.abs(z) / L - 0.72) / 0.28) ** 2);

  // Greenhouse: tinted glass you can see through, painted roof and pillars.
  const base = sedan ? 0.99 : 1.01;
  const cab: P2[] = sedan
    ? [[-1.5, 0.98], [-0.92, 1.42], [-0.3, 1.47], [0.32, 1.42], [1.0, 0.96]]
    : [[-1.72, 1.0], [-1.52, 1.46], [-0.4, 1.53], [0.35, 1.47], [1.0, 0.98]];
  body.add(taper(hull(cab, w - 0.12, 0.06, 0.14), 0.98, 1.5, 0.17), '#1c2a2c', 'tint');
  const roof: P2[] = sedan
    ? [[-0.98, 1.4], [-0.86, 1.455], [-0.3, 1.49], [0.3, 1.45], [0.4, 1.395], [-0.3, 1.43]]
    : [[-1.56, 1.44], [-1.46, 1.5], [-0.4, 1.555], [0.33, 1.5], [0.44, 1.44], [-0.4, 1.49]];
  tint.add(taper(hull(roof, w - 0.1, 0.03, 0.05), 0.98, 1.5, 0.17), '#ffffff', 'paint');
  const side = (y: number) => ((w - 0.12) / 2) * (1 - 0.17 * THREE.MathUtils.clamp((y - 0.98) / 0.52, 0, 1)) + 0.004;
  const pillar = (z0: number, y0: number, z1: number, y1: number, r: number, color: string | null = null) => {
    for (const s of [-1, 1]) {
      const g = limb(V(s * side(y0), y0, z0), V(s * side(y1), y1, z1), r, r, 8);
      if (color) body.add(g, color, 'rubber');
      else tint.add(g, '#ffffff', 'paint');
    }
  };
  if (sedan) {
    pillar(0.88, 0.99, 0.36, 1.42, 0.03);
    pillar(-0.12, 0.98, -0.18, 1.46, 0.032, '#121315');
    pillar(-1.38, 1.0, -0.94, 1.41, 0.045);
  } else {
    pillar(0.9, 1.0, 0.38, 1.47, 0.03);
    pillar(-0.12, 1.0, -0.18, 1.5, 0.032, '#121315');
    pillar(-1.62, 1.03, -1.5, 1.46, 0.05);
  }
  // Interior: dashboard, wheel, seats with headrests.
  body.add(boxAt(w - 0.3, 0.02, 2.2, 0, base + 0.02, -0.3), '#141517', 'smooth');
  pad(body, w - 0.34, 0.12, 0.3, at(0, base + 0.06, 0.62), '#1d1f21', 'smooth', 0.05);
  {
    // Steering wheel: stitched rim, three spokes, boss; instruments in a hooded binnacle behind it.
    const m = at(-0.36, base + 0.115, 0.4, 0.42);
    body.add(new THREE.TorusGeometry(0.172, 0.0145, 10, 40), '#5a4534', 'smooth', m);
    for (const a of [Math.PI / 2 + 2.1, Math.PI / 2 - 2.1, -Math.PI / 2]) body.add(limb(V(0, 0, 0.012), V(Math.cos(a) * 0.168, Math.sin(a) * 0.168, 0), 0.016, 0.011, 8), '#8b8f93', 'metal', m);
    body.add(new THREE.CylinderGeometry(0.05, 0.055, 0.035, 20).rotateX(Math.PI / 2), '#2a2c2f', 'smooth', m);
    decal(body, 'roundel', 0.04, 0.04, m.clone().multiply(at(0, 0, -0.0185, 0, Math.PI)));
    pad(body, 0.36, 0.1, 0.12, at(-0.36, base + 0.12, 0.56), '#26282b', 'smooth', 0.035);
    for (const x of [-0.44, -0.28]) decal(body, 'dial', 0.075, 0.075, at(x, base + 0.125, 0.498, 0, Math.PI));
    pad(body, 0.3, 0.13, 0.02, at(0.02, base + 0.1, 0.468, -0.2, Math.PI), '#0a0f16', 'window', 0.01); // screen
    for (const x of [-0.6, 0.24, 0.6]) pad(body, 0.12, 0.05, 0.02, at(x, base + 0.07, 0.468, 0, Math.PI), '#3a3d40', 'smooth', 0.01); // vents
  }
  for (const x of [-0.36, 0.36]) {
    pad(body, 0.46, 0.32, 0.13, at(x, base + 0.1, -0.24, -0.18), '#3c3a38', 'smooth', 0.05);
    pad(body, 0.24, 0.13, 0.08, at(x, base + 0.32, -0.29, -0.12), '#3c3a38', 'smooth', 0.035);
  }
  pad(body, 1.2, 0.3, 0.13, at(0, base + 0.09, -0.98, -0.25), '#3c3a38', 'smooth', 0.05);
  body.add(boxAt(0.2, 0.05, 0.03, 0, 1.37, 0.33), '#101112', 'rubber'); // inside mirror

  // Face: dark grille mesh between projector lamps, lower intake, bumper, fog lamps, badge.
  const fy = 0.66;
  pad(body, 0.72, 0.16, 0.05, at(0, fy, L + 0.004), '#0c0d0e', 'rubber', 0.03);
  for (const x of [-0.24, 0, 0.24]) decal(body, 'grille', 0.22, 0.13, at(x, fy, L + 0.0305));
  pipe(body, [V(-0.4, fy + 0.085, L - 0.004), V(0, fy + 0.095, L + 0.028), V(0.4, fy + 0.085, L - 0.004)], 0.009, '#e3e6e8', 'chrome');
  decal(body, 'roundel', 0.09, 0.09, at(0, fy + 0.005, L + 0.034));
  pad(body, 1.2, 0.13, 0.06, at(0, 0.37, L - 0.002), '#131416', 'rubber', 0.03);
  for (const x of [-0.2, 0.2]) decal(body, 'grille', 0.36, 0.08, at(x, 0.375, L + 0.0295));
  plate(body, 0.485, L + 0.035, false);
  for (const s of [-1, 1]) {
    const yaw = s * 0.36;
    const lx = s * 0.6;
    const lz = L - 0.075;
    const m = at(lx, fy + 0.03, lz, -0.1, yaw);
    pad(body, 0.34, 0.15, 0.12, m, '#101113', 'rubber', 0.05);
    headlamp(body, 0.052, m.clone().multiply(at(-s * 0.075, 0.002, 0.062)), { shell: null, bezelKey: 'chrome' });
    headlamp(body, 0.042, m.clone().multiply(at(s * 0.04, 0.0, 0.062)), { shell: null });
    pad(body, 0.05, 0.1, 0.02, m.clone().multiply(at(s * 0.125, 0, 0.055)), '#f08a12', 'lamp', 0.009);
    pad(body, 0.342, 0.152, 0.03, m.clone().multiply(at(0, 0, 0.062)), '#dfe9ee', 'clear', 0.014);
    headlamp(body, 0.034, at(s * 0.64, 0.37, L - 0.022, 0, s * 0.25), { shell: null, bezel: '#1a1b1d', bezelKey: 'rubber' });
    // Tail lamps wrap round the corner.
    const back = at(s * 0.63, sedan ? 0.8 : 0.86, -L + 0.012, 0, Math.PI - s * 0.22);
    signalLamp(body, 0.26, sedan ? 0.13 : 0.2, back, s > 0 ? ['#a80d0a', '#a80d0a', '#f08a12'] : ['#f08a12', '#a80d0a', '#a80d0a'], 0.05);
    // Doors: shut lines, handles in cups, waist trim, mirrors.
    for (const z of [-0.14, 0.86]) body.add(boxAt(0.006, 0.62, 0.008, s * (flank(0.6, z) - 0.001), 0.34, z), '#08090a', 'rubber');
    body.add(boxAt(0.006, 0.5, 0.008, s * (flank(0.6, -0.95) - 0.001), 0.46, -0.93), '#08090a', 'rubber');
    for (const z of [-0.72, 0.28]) {
      pad(body, 0.012, 0.045, 0.17, at(s * (flank(0.83, z) - 0.002), 0.835, z), '#101113', 'rubber', 0.005);
      pad(body, 0.03, 0.02, 0.16, at(s * (flank(0.83, z) + 0.008), 0.845, z), '#dfe2e4', 'chrome', 0.009);
    }
    pad(body, 0.02, 0.045, 1.7, at(s * (w / 2 - 0.004), 0.56, 0.02), '#17181a', 'rubber', 0.009);
    pad(body, 0.05, 0.08, 1.86, at(s * (w / 2 - 0.02), 0.27, 0), '#17181a', 'rubber', 0.02);
    pipe(body, [V(s * side(1.0), base + 0.012, 0.86), V(s * (side(1.0) + 0.004), base + 0.02, -0.2), V(s * side(1.0), base + 0.022, -1.3)], 0.008, '#cfd2d5', 'chrome', { seg: 6 });
    tint.add(new THREE.SphereGeometry(1, 20, 14).scale(0.105, 0.072, 0.062).translate(s * (w / 2 + 0.06), 1.05, 0.7), '#ffffff', 'paint');
    body.add(new THREE.CircleGeometry(1, 24).scale(0.085, 0.055, 1).rotateY(Math.PI).translate(s * (w / 2 + 0.06), 1.05, 0.634), '#e6edf2', 'chrome');
    body.add(limb(V(s * (w / 2 - 0.09), 1.0, 0.7), V(s * (w / 2 + 0.02), 1.03, 0.7), 0.02, 0.016, 8), '#17181a', 'rubber');
    // Black liner lips round the wheel arches.
    for (const z of [fz, rz]) body.add(new THREE.TorusGeometry(wr + 0.066, 0.012, 6, 30, Math.PI + 0.3).rotateZ(-0.15).rotateY(Math.PI / 2).translate(s * (flank(0.4, z) - 0.012), wr, z), '#131416', 'rubber');
  }
  wiper(body, V(-0.42, 1.0, 0.99), V(0.05, 1.2, 0.735));
  wiper(body, V(0.16, 1.0, 0.99), V(0.6, 1.2, 0.735));
  pad(body, 1.3, 0.12, 0.05, at(0, 0.36, -L + 0.0), '#17181a', 'rubber', 0.025);
  plate(body, sedan ? 0.76 : 0.72, -L - 0.03, false);
  decal(body, 'roundel', 0.09, 0.09, at(0, sedan ? 0.9 : 0.94, -L - 0.012 + (sedan ? 0.05 : 0.02), 0.2, Math.PI));
  body.add(limb(V(0.45, 0.24, -L + 0.2), V(0.46, 0.235, -L - 0.03), 0.026, 0.026, 12), '#9da1a5', 'chrome');
  body.add(limb(V(0.3, 1.46, -0.75), V(0.3, 1.66, -1.0), 0.004, 0.002, 5), '#1a1b1d', 'rubber'); // aerial
  const hipsY = sedan ? 0.52 : 0.56;
  return {
    body, tint, length: L * 2,
    wheels: wheelsAt([fz, rz], w / 2 - 0.1, wr, 0.2).map((q) => ({ ...q, steers: q.at.z > 0 })),
    seats: [{ hips: V(-0.36, hipsY + 0.05, -0.1), lean: -0.08, feet: [V(-0.24, 0.42, 0.62), V(-0.48, 0.42, 0.62)], hands: [V(-0.17, base + 0.15, 0.35), V(-0.55, base + 0.15, 0.35)], grip: 0.8, spread: 0.2 }],
    colors: sedan ? ['#f1f1ee', '#c3c6c9', '#7d8185', '#23262a', '#7a1518', '#1d2f4d'] : ['#f1f1ee', '#b51f1c', '#2f6fa3', '#c3c6c9', '#d8752a', '#54616b'],
  };
}

/** A Chennai city bus: high steps, barred open windows, a painted waistband and a lit route board. */
function bus(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const w = 2.5;
  const L = 5.1;
  const F = L + 0.06;
  const shell = hull([[-L, 0.5], [-L - 0.02, 2.75], [-L + 0.25, 3.02], [L - 0.3, 3.02], [L + 0.05, 2.7], [L + 0.1, 1.4], [L, 0.5], ...arch(3.05, 0.49, 0.6, 0.5), ...arch(-2.75, 0.49, 0.6, 0.5)], w, 0.12, 0.2);
  tint.add(shell, '#ffffff', 'paint');
  body.add(boxAt(w - 0.66, 0.6, L * 2 - 0.4, 0, 0.45, 0), '#0c0d0e', 'rubber');
  const X = w / 2;
  // Waistband with a pinstripe, broken by the doors.
  const doors = [-3.13, 2.05];
  const band = (s: number, z0: number, z1: number) => {
    body.add(boxAt(0.012, 0.24, z1 - z0, s * (X + 0.002), 1.1, (z0 + z1) / 2), '#efe4c8', 'smooth');
    body.add(boxAt(0.012, 0.03, z1 - z0, s * (X + 0.002), 1.38, (z0 + z1) / 2), '#efe4c8', 'smooth');
    pad(body, 0.03, 0.06, z1 - z0, at(s * (X + 0.005), 0.74, (z0 + z1) / 2), '#1a1b1d', 'rubber', 0.012);
  };
  band(-1, -4.85, 4.8);
  band(1, -4.85, doors[0] - 0.54);
  band(1, doors[0] + 0.54, doors[1] - 0.54);
  band(1, doors[1] + 0.54, 4.8);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const z = -4.35 + i * 1.22;
      if (s > 0 && doors.some((d) => Math.abs(d - z) < 0.7)) continue;
      if (i === 7 && s > 0) continue;
      // Deep-set opening: dark inside, aluminium frame, sliding top light, bars.
      body.add(boxAt(0.02, 0.94, 1.06, s * (X + 0.0), 1.52, z), '#11181b', 'window');
      for (const k of [-1, 1]) {
        body.add(limb(V(s * (X + 0.014), 1.5, z + k * 0.53), V(s * (X + 0.014), 2.48, z + k * 0.53), 0.02, 0.02, 6), '#b9bdc0', 'metal');
        body.add(limb(V(s * (X + 0.014), k < 0 ? 1.52 : 2.46, z - 0.54), V(s * (X + 0.014), k < 0 ? 1.52 : 2.46, z + 0.54), 0.02, 0.02, 6), '#b9bdc0', 'metal');
      }
      body.add(boxAt(0.03, 0.028, 1.04, s * (X + 0.012), 2.1, z), '#b9bdc0', 'metal');
      for (const y of [1.66, 1.8, 1.94]) body.add(limb(V(s * (X + 0.03), y, z - 0.52), V(s * (X + 0.03), y, z + 0.52), 0.009, 0.009, 6), '#d5d8da', 'chrome');
      body.add(boxAt(0.02, 0.3, 0.46, s * (X - 0.004), 1.54, z - 0.2), '#275a7a', 'smooth'); // seat back just inside
    }
    for (const z of [3.05, -2.75]) body.add(new THREE.TorusGeometry(0.61, 0.025, 8, 36, Math.PI + 0.05).rotateY(Math.PI / 2).translate(s * (X - 0.01), 0.49, z), '#17181a', 'rubber');
    // Face lamps: two round units and an indicator in a dark bezel.
    pad(body, 0.52, 0.28, 0.05, at(s * 0.88, 0.86, F + 0.02), '#17181a', 'rubber', 0.05);
    headlamp(body, 0.092, at(s * 0.76, 0.86, F + 0.058), { shell: null });
    headlamp(body, 0.078, at(s * 0.98, 0.86, F + 0.058), { shell: null });
    signalLamp(body, 0.12, 0.07, at(s * 1.02, 1.08, F + 0.035), ['#f08a12'], 0.045);
    signalLamp(body, 0.15, 0.13, at(s * 1.03, 1.02, -L - 0.02, 0, Math.PI), ['#a80d0a'], 0.05);
    signalLamp(body, 0.15, 0.13, at(s * 1.03, 0.86, -L - 0.02, 0, Math.PI), ['#f08a12'], 0.05);
    pipe(body, [V(s * 1.16, 2.62, L + 0.02), V(s * 1.36, 2.6, L + 0.26), V(s * 1.42, 2.3, L + 0.3)], 0.014, '#17181a', 'metal');
    pad(body, 0.2, 0.42, 0.09, at(s * 1.42, 2.08, L + 0.3), '#17181a', 'rubber', 0.04);
    body.add(new THREE.PlaneGeometry(0.16, 0.36).rotateY(Math.PI).translate(s * 1.42, 2.08, L + 0.254), '#e6edf2', 'chrome');
    // Marker lamps on the roof line.
    for (const z of [-4.2, 0, 4.2]) signalLamp(body, 0.07, 0.035, at(s * (X + 0.004), 2.72, z, 0, (s * Math.PI) / 2), ['#f08a12'], 0.02);
    decal(body, 'busFleet', 1.7, 0.21, at(s * (X + 0.0095), 1.22, -0.9, 0, (s * Math.PI) / 2));
  }
  // Folding doors on the kerb side: glazed leaves, rubber edges, grab handles, step.
  for (const z of doors) {
    body.add(boxAt(0.02, 2.06, 1.04, X - 0.004, 0.52, z), '#0c0d0e', 'rubber');
    for (const k of [-1, 1]) {
      pad(body, 0.035, 2.0, 0.49, at(X + 0.006, 1.55, z + k * 0.252), '#8f1a1d', 'paint', 0.015);
      body.add(boxAt(0.006, 1.2, 0.36, X + 0.025, 1.2, z + k * 0.252), '#1b272c', 'window');
      body.add(boxAt(0.006, 0.36, 0.36, X + 0.025, 0.68, z + k * 0.252), '#1b272c', 'window');
      body.add(limb(V(X + 0.045, 1.25, z + k * 0.06), V(X + 0.045, 1.75, z + k * 0.06), 0.012, 0.012, 8), '#e0c23a', 'metal');
    }
    pad(body, 0.12, 0.04, 1.0, at(X - 0.01, 0.5, z), '#c9a227', 'metal', 0.015);
  }
  decal(body, 'busSide', 1.0, 0.25, at(X + 0.014, 2.66, doors[1] - 1.2, 0, Math.PI / 2));
  // Windscreen: two panes in rubber, visor, route board, wipers.
  const pane = (u: number, v: number, off = 0) => V((u - 0.5) * 2 * 1.13, 1.42 + v * 0.98, F + 0.066 - v * 0.03 + off);
  body.add(skin(20, 3, (u, v) => pane(u, v)), '#172227', 'window');
  for (const v of [0, 1]) pipe(body, Array.from({ length: 11 }, (_, i) => pane(i / 10, v)), 0.026, '#111213', 'rubber', { steps: 2 });
  for (const u of [0, 1]) pipe(body, [pane(u, 0), pane(u, 0.5), pane(u, 1)], 0.026, '#111213', 'rubber');
  pipe(body, [pane(0.5, 0), pane(0.5, 0.5), pane(0.5, 1)], 0.02, '#111213', 'rubber');
  wiper(body, pane(0.3, 0.0, 0.03), pane(0.12, 0.72, 0.02));
  wiper(body, pane(0.7, 0.0, 0.03), pane(0.54, 0.72, 0.02));
  pad(body, 1.96, 0.32, 0.08, at(0, 2.64, L - 0.0), '#0c0d0e', 'rubber', 0.03);
  decal(body, 'busBoard', 1.84, 0.23, at(0, 2.64, L + 0.0415));
  // Grille, bumper, tow eye.
  pad(body, 1.02, 0.36, 0.03, at(0, 0.9, F + 0.028), '#101113', 'rubber', 0.02);
  for (let i = 0; i < 6; i++) pad(body, 0.96, 0.022, 0.03, at(0, 0.77 + i * 0.054, F + 0.045), '#cfd2d5', 'chrome', 0.009);
  decal(body, 'roundel', 0.17, 0.17, at(0, 1.21, F + 0.052));
  pad(body, 2.46, 0.24, 0.16, at(0, 0.52, L + 0.09), '#d8c37a', 'smooth', 0.05);
  pad(body, 2.46, 0.24, 0.14, at(0, 0.52, -L - 0.03), '#26282b', 'rubber', 0.05);
  body.add(boxAt(1.9, 0.75, 0.03, 0, 1.75, -L - 0.012), '#1b272c', 'window');
  for (const s of [-1, 1]) decal(body, 'louvres', 0.6, 0.34, at(s * 0.42, 1.2, -L - 0.024, 0, Math.PI));
  pad(body, w - 0.4, 0.14, 6.5, at(0, 3.06, -0.6), '#d9d3c3', 'smooth', 0.05);
  plate(body, 0.54, L + 0.185, true, 0.5);
  plate(body, 0.8, -L - 0.035, true, 0.5);
  return {
    body, tint, length: L * 2 + 0.3, wheels: wheelsAt([3.05, -2.75], 1.08, 0.49, 0.28).map((q) => ({ ...q, steers: q.at.z > 0 })), colors: ['#a81e22', '#a81e22', '#1f5fa8', '#1f7a4f'],
    // The driver sits on the right, out of sight behind the dark glass.
    seats: [{ hips: V(-0.78, 1.3, 4.1), lean: 0, feet: [V(-0.62, 0.9, 4.6), V(-0.94, 0.9, 4.6)], hands: [V(-0.6, 1.75, 4.5), V(-0.96, 1.75, 4.5)], grip: 0.8 }],
  };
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
  headlamp(body, 0.068, at(0, 0.995, 0.548, 0.1), { shell: null });
  signalLamp(body, 0.17, 0.07, at(0, 0.625, -0.862, 0.15, Math.PI), ['#a80d0a'], 0.045);
  for (const s of [-1, 1]) {
    signalLamp(body, 0.07, 0.045, at(s * 0.155, 0.83, 0.485, -0.15, s * 0.5), ['#f08a12'], 0.035);
    signalLamp(body, 0.05, 0.05, at(s * 0.14, 0.62, -0.845, 0, Math.PI - s * 0.3), ['#f08a12'], 0.035);
    mirror(body, V(s * 0.2, 1.05, 0.37), V(s * 0.31, 1.27, 0.33), 0.13, 0.085, true);
    pipe(body, [V(s * 0.1, 0.77, -0.6), V(s * 0.12, 0.8, -0.82), V(0, 0.82, -0.88)], 0.011, '#cfd2d5', 'chrome');
    spring(body, V(s * 0.075, 0.27, 0.65), V(s * 0.06, 0.55, 0.53), 0.022, 0.004, 7);
    pipe(body, [V(s * 0.19, 0.4, 0.4), V(s * 0.195, 0.65, 0.36), V(s * 0.17, 0.86, 0.36)], 0.006, '#cfd2d5', 'chrome');
  }
  pad(body, 0.17, 0.05, 0.08, at(0, 1.05, 0.33, -0.5, Math.PI), '#1b1c1e', 'smooth', 0.02);
  decal(body, 'dial', 0.065, 0.065, at(0, 1.075, 0.305, -0.75, Math.PI));
  decal(body, 'roundel', 0.05, 0.05, at(0, 0.74, 0.487, 0.25));
  body.add(limb(V(0, 0.95, 0.4), V(0, 0.23, 0.62), 0.028, 0.028, 8), '#6d7074', 'metal');
  for (const s of [-1, 1]) {
    body.add(limb(V(s * 0.08, 1.03, 0.4), V(s * 0.34, 1.04, 0.3), 0.012, 0.012, 8), '#2a2c2f', 'metal');
    body.add(limb(V(s * 0.23, 1.04, 0.345), V(s * 0.35, 1.04, 0.297), 0.018, 0.018, 10), '#111', 'rubber');
  }
  body.add(limb(V(-0.15, 0.3, -0.25), V(-0.17, 0.36, -0.78), 0.035, 0.045, 10), '#8d9195', 'metal'); // silencer
  plate(body, 0.47, -0.885, false, 0.24);
  return {
    body, tint, length: 1.8, colors: ['#b21f24', '#1e4f8f', '#e9e7e0', '#2b2d30', '#0f7a6d', '#e0a21a'],
    wheels: [{ at: V(0, 0.23, 0.66), r: 0.23, w: 0.1, steers: true }, { at: V(0, 0.23, -0.6), r: 0.23, w: 0.1 }],
    seats: [
      { hips: V(0, 0.93, -0.28), lean: 0.08, feet: [V(0.12, 0.41, 0.12), V(-0.12, 0.41, 0.12)], hands: [V(0.3, 1.08, 0.25), V(-0.3, 1.08, 0.25)], grip: 0.85, spread: 0.3 },
      { hips: V(0, 0.95, -0.56), lean: 0.05, feet: [V(0.24, 0.42, -0.3), V(-0.24, 0.42, -0.3)], hands: null, spread: 0.6, look: -0.35 },
    ],
  };
}

/**
 * The player's scooty: the family scooter every Indian street knows. Broad leg shield with a chrome smile and winkers set
 * in it, lamp in the handlebar cowl, flat floor, steel body flowing up to a grab rail, long seat for two. No maker's marks.
 */
function scooty(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const black = '#1a1b1d';
  const grey = '#3a3d41';
  // Leg shield: a wide shell, narrow at the floor, fullest at the knees, wrapping back at the sides.
  const wide = (y: number) => 0.16 + 0.1 * Math.sin(THREE.MathUtils.clamp((y - 0.24) / 0.68, 0, 1) * Math.PI * 0.78) - 0.06 * THREE.MathUtils.clamp((y - 0.84) / 0.1, 0, 1) ** 2;
  const front = (y: number) => 0.44 - 0.12 * (y - 0.3) - 0.05 * Math.max(0, y - 0.72);
  const shell = (off: number) => (u: number, v: number) => {
    const y = 0.27 + v * 0.67;
    const t = u * 2 - 1;
    return V(Math.sin(t * 1.35) * (wide(y) - off), y, front(y) - off - (1 - Math.cos(t * 1.35)) * 0.17);
  };
  tint.add(skin(30, 18, shell(0)), '#ffffff', 'paint');
  body.add(skin(30, 18, shell(0.022), true), grey, 'smooth');
  // Raised centre panel running from the lamp cowl to the mudguard.
  tint.add(skin(16, 16, (u, v) => {
    const y = 0.36 + v * 0.54;
    const t = u * 2 - 1;
    return V(t * (0.05 + 0.05 * v), y, front(y) + 0.036 * (1 - t * t) * Math.sin(Math.min(1, v * 1.2 + 0.25) * Math.PI * 0.55) - Math.abs(t) * 0.004);
  }), '#ffffff', 'paint');
  // Chrome V with the position lamps, winkers at its ends.
  for (const q of [-1, 1]) {
    const y = 0.8;
    pipe(body, [V(q * 0.012, y - 0.055, front(y) + 0.037), V(q * 0.075, y - 0.012, front(y) + 0.02), V(q * 0.168, y + 0.03, front(y) - 0.045)], 0.0075, '#eceff1', 'chrome');
    pad(body, 0.075, 0.034, 0.018, at(q * 0.137, y - 0.005, front(y) - 0.012, 0, q * 0.62, q * 0.2), '#f5930f', 'glow', 0.008);
    pad(body, 0.055, 0.012, 0.012, at(q * 0.07, y + 0.012, front(y) + 0.018, 0, q * 0.3, q * 0.45), '#ffffff', 'glow', 0.005);
    // Fork legs and their links.
    body.add(limb(V(q * 0.075, 0.22, 0.63), V(q * 0.07, 0.42, 0.5), 0.02, 0.022, 10), '#565a5f', 'metal');
    pad(body, 0.03, 0.05, 0.14, at(q * 0.075, 0.23, 0.6), '#565a5f', 'metal', 0.012);
  }
  // Mudguard close over the front wheel, coloured outside and black within, running up under the leg shield.
  const guard = (off: number) => (u: number, v: number) => {
    const a = -0.1 + u * 2.35;
    const t = (v * 2 - 1) * 1.5;
    const k = 0.232 + 0.05 * Math.cos(t) - off;
    return V(Math.sin(t) * (0.085 - off), 0.215 + Math.sin(a) * k, 0.63 + Math.cos(a) * k);
  };
  tint.add(skin(26, 12, guard(0), true), '#ffffff', 'paint');
  body.add(skin(26, 12, guard(0.006)), black, 'rubber');
  // Handlebar cowl with the lamp in it.
  tint.add(loft([[0.165, 1.0, 0.0, 0.0], [0.17, 1.0, 0.05, 0.025], [0.2, 1.0, 0.13, 0.05], [0.27, 1.005, 0.19, 0.075], [0.34, 1.0, 0.165, 0.085], [0.41, 0.985, 0.115, 0.08], [0.445, 0.98, 0.095, 0.066]], 24, 0.8), '#ffffff', 'paint');
  tint.add(new THREE.CylinderGeometry(0.075, 0.1, 0.1, 18).translate(0, 0.915, 0.33), '#ffffff', 'paint');
  pad(body, 0.176, 0.106, 0.03, at(0, 0.98, 0.445, -0.1), black, 'smooth', 0.045);
  pad(body, 0.158, 0.09, 0.014, at(0, 0.98, 0.463, -0.1), '#dfe8ec', 'chrome', 0.028);
  for (const y of [0.958, 1.0]) pad(body, 0.125, 0.026, 0.012, at(0, y, 0.471, -0.1), '#ffffff', 'glow', 0.01);
  pad(body, 0.166, 0.101, 0.004, at(0, 0.98, 0.479, -0.1), '#ffffff', 'clear', 0.028);
  // Clocks, bars, grips, brake levers, mirrors.
  pad(body, 0.17, 0.02, 0.08, at(0, 1.075, 0.245, 0.5), black, 'smooth', 0.015);
  decal(body, 'dial', 0.07, 0.07, at(0, 1.09, 0.24, -1.05, Math.PI));
  for (const q of [-1, 1]) {
    body.add(limb(V(q * 0.15, 1.01, 0.25), V(q * 0.35, 1.02, 0.2), 0.012, 0.012, 10), '#2a2c2f', 'metal');
    body.add(limb(V(q * 0.23, 1.014, 0.23), V(q * 0.35, 1.02, 0.2), 0.0185, 0.0185, 14), '#101112', 'rubber');
    pad(body, 0.05, 0.05, 0.05, at(q * 0.2, 1.012, 0.24), black, 'smooth', 0.015);
    pipe(body, [V(q * 0.2, 1.0, 0.275), V(q * 0.27, 0.99, 0.28), V(q * 0.35, 0.995, 0.25)], 0.0055, '#cfd2d5', 'metal');
    mirror(body, V(q * 0.17, 1.03, 0.26), V(q * 0.29, 1.24, 0.23), 0.13, 0.08);
  }
  // Floor and tunnel edge.
  pad(body, 0.31, 0.045, 0.46, at(0, 0.3, 0.17), black, 'rubber', 0.02);
  for (let i = 0; i < 6; i++) body.add(boxAt(0.27, 0.006, 0.018, 0, 0.322, 0.02 + i * 0.06), '#2b2d30', 'rubber');
  for (const q of [-1, 1]) tint.add(loft([[-0.12, 0.3, 0.012, 0.05], [0.0, 0.285, 0.02, 0.05], [0.3, 0.285, 0.02, 0.045], [0.42, 0.31, 0.01, 0.03]], 10, 0.7).translate(q * 0.16, 0, 0), '#ffffff', 'paint');
  // Rear body: rises from the floor, fullest over the engine, tapering up to the tail lamp.
  tint.add(loft([[-0.932, 0.735, 0.0, 0.0], [-0.93, 0.735, 0.03, 0.02], [-0.91, 0.73, 0.085, 0.05], [-0.8, 0.705, 0.135, 0.085], [-0.62, 0.655, 0.17, 0.13], [-0.42, 0.6, 0.19, 0.17], [-0.24, 0.555, 0.192, 0.195], [-0.1, 0.52, 0.175, 0.205], [-0.03, 0.5, 0.15, 0.19], [-0.008, 0.49, 0.11, 0.15], [0.0, 0.49, 0.0, 0.0]], 30, 0.68), '#ffffff', 'paint');
  for (const q of [-1, 1]) {
    // A crease along the flank and a small bright strip where a name would be.
    pipe(body, [V(q * 0.186, 0.6, -0.1), V(q * 0.2, 0.65, -0.36), V(q * 0.165, 0.7, -0.68), V(q * 0.105, 0.735, -0.86)], 0.006, '#dfe3e6', 'chrome');
    pad(body, 0.004, 0.02, 0.1, at(q * 0.199, 0.575, -0.36), '#e9ecee', 'chrome', 0.002);
    pad(body, 0.07, 0.016, 0.06, at(q * 0.2, 0.36, -0.2), black, 'rubber', 0.007);
    // Winkers beside the tail lamp.
    pad(body, 0.05, 0.036, 0.02, at(q * 0.095, 0.735, -0.892, 0, -q * 0.6), '#f08a12', 'glow', 0.01);
  }
  pad(body, 0.13, 0.045, 0.02, at(0, 0.738, -0.922, -0.1), '#c3130f', 'glow', 0.014);
  // Seat for two, stepped a little, with piping.
  body.add(loft([[-0.8, 0.808, 0.06, 0.02], [-0.76, 0.812, 0.115, 0.04], [-0.56, 0.815, 0.142, 0.05], [-0.36, 0.8, 0.152, 0.052], [-0.14, 0.785, 0.145, 0.05], [0.02, 0.775, 0.105, 0.042], [0.06, 0.77, 0.05, 0.025]], 26, 0.75), '#191a1c', 'smooth');
  // Grab rail.
  pipe(body, [V(0.135, 0.76, -0.6), V(0.16, 0.835, -0.72), V(0.12, 0.862, -0.9), V(0, 0.866, -0.93), V(-0.12, 0.862, -0.9), V(-0.16, 0.835, -0.72), V(-0.135, 0.76, -0.6)], 0.0125, '#b9bdc1', 'metal');
  // Engine and gear case on the left, silencer with its heat shield on the right, black mudguard, stand.
  body.add(loft([[-0.72, 0.24, 0.03, 0.05], [-0.66, 0.24, 0.045, 0.085], [-0.45, 0.27, 0.05, 0.095], [-0.2, 0.32, 0.045, 0.085], [-0.1, 0.34, 0.02, 0.04]], 16, 0.7).translate(0.115, 0, 0), '#4a4d51', 'metal');
  body.add(limb(V(-0.13, 0.3, -0.16), V(-0.155, 0.27, -0.34), 0.018, 0.024, 10), '#5b5e62', 'metal');
  body.add(limb(V(-0.155, 0.26, -0.32), V(-0.165, 0.32, -0.83), 0.038, 0.046, 18), '#2a2b2e', 'metal').add(new THREE.CylinderGeometry(0.047, 0.047, 0.02, 18).rotateX(1.44).translate(-0.165, 0.321, -0.835), '#8d9195', 'metal');
  pad(body, 0.012, 0.06, 0.3, at(-0.207, 0.3, -0.6, 0.12), '#d9dcdf', 'chrome', 0.005);
  body.add(skin(14, 8, (u, v) => { const a = 0.35 + u * 2.3; const t = (v * 2 - 1) * 1.3; return V(Math.sin(t) * 0.066, 0.215 + Math.sin(a) * 0.262, -0.61 + Math.cos(a) * 0.262); }), black, 'rubber');
  pad(body, 0.13, 0.2, 0.012, at(0, 0.5, -0.88, 0.24), black, 'rubber', 0.006);
  for (const q of [-1, 1]) body.add(limb(V(q * 0.09, 0.27, -0.25), V(q * 0.12, 0.09, -0.36), 0.011, 0.011, 8), '#3a3d41', 'metal');
  plate(body, 0.55, -0.9, false, 0.24);
  return {
    body, tint, length: 1.78, colors: ['#eef1f3'],
    wheels: [{ at: V(0, 0.215, 0.63), r: 0.215, w: 0.095, steers: true }, { at: V(0, 0.215, -0.61), r: 0.215, w: 0.095 }],
    seats: [
      { hips: V(0, 0.925, -0.2), lean: 0.06, feet: [V(0.105, 0.415, 0.17), V(-0.105, 0.415, 0.17)], hands: [V(0.3, 1.055, 0.165), V(-0.3, 1.055, 0.165)], grip: 0.85, spread: 0.24 },
      { hips: V(0, 0.95, -0.56), lean: 0.1, feet: [V(0.235, 0.455, -0.24), V(-0.235, 0.455, -0.24)], hands: null, spread: 0.55, look: -0.2 },
    ],
  };
}

const DESIGNS: Record<Kind, () => Design> = { auto, bus, car: () => car(true), hatch: () => car(false), scooter: () => scooter(), scooty };
const WHEEL_STYLE: Record<Kind, 'alloy' | 'steel' | 'bus'> = { auto: 'steel', bus: 'bus', car: 'alloy', hatch: 'steel', scooter: 'steel', scooty: 'steel' };

/** Hidden scene graph used to pose people before freezing them. Helmeted riders lose their hair under it. */
function rider(lib: HumanLibrary, look: HumanLook, seat: Seat, helmetColor: string | null, materials: Materials) {
  const space = new THREE.Group();
  const h = lib.create(look);
  h.setDetail(1000); // the light mesh is plenty at driving distance
  space.add(h.root);
  h.pose = () => sit(h, space, seat);
  h.update(0, 0);
  const parts = freeze(h, space);
  if (!helmetColor) return parts;
  const head = space.worldToLocal(h.bone('head').getWorldPosition(new THREE.Vector3()));
  const b = new MeshBuilder();
  helmet(b, head, helmetColor);
  return [
    ...parts.filter((p) => p.material.name !== 'hair'),
    ...(b.build(materials).children as THREE.Mesh[]).map((m) => ({ geometry: m.geometry as THREE.BufferGeometry, material: m.material as THREE.Material })),
  ];
}

/** Open-face helmet that sits on the crown and stops above the brows, with a raised visor and chin strap. */
export function helmet(b: MeshBuilder, head: THREE.Vector3, color: string) {
  // The head bone is at the base of the skull; the middle of the skull is a hand's breadth above and forward.
  const c = V(head.x, head.y + 0.105, head.z + 0.018);
  const shell = (grow: number, flip: boolean) => skin(36, 16, (u, v) => {
    const a = u * Math.PI * 2; // 0 = front
    const front = Math.max(0, Math.cos(a));
    // How far down the shell comes: brow line in front, over the ears at the sides, nape behind.
    const low = THREE.MathUtils.lerp(-0.62, 0.3, front ** 0.55);
    const el = THREE.MathUtils.lerp(Math.asin(low), Math.PI / 2, v);
    return V(c.x + Math.sin(a) * Math.cos(el) * (0.108 + grow), c.y + Math.sin(el) * (0.128 + grow), c.z + Math.cos(a) * Math.cos(el) * (0.132 + grow));
  }, flip);
  b.add(shell(0.012, false), color, 'paint');
  b.add(shell(0.002, true), '#121314', 'rubber');
  const rim = Array.from({ length: 28 }, (_, i) => {
    const a = (i / 28) * Math.PI * 2;
    const el = Math.asin(THREE.MathUtils.lerp(-0.62, 0.3, Math.max(0, Math.cos(a)) ** 0.55));
    return V(c.x + Math.sin(a) * Math.cos(el) * 0.119, c.y + Math.sin(el) * 0.139, c.z + Math.cos(a) * Math.cos(el) * 0.143);
  });
  pipe(b, rim, 0.006, '#0c0d0e', 'rubber', { closed: true, seg: 6, steps: 3 });
  // Clear visor, flipped up.
  b.add(skin(20, 6, (u, v) => { const a = (u - 0.5) * 2.5; const el = 0.52 + v * 0.5; return V(c.x + Math.sin(a) * Math.cos(el) * 0.135, c.y + Math.sin(el) * 0.152, c.z + Math.cos(a) * Math.cos(el) * 0.162); }), '#4b5a62', 'tint');
  for (const s of [-1, 1]) {
    b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 14).rotateZ(Math.PI / 2).translate(c.x + s * 0.119, c.y + 0.035, c.z + 0.03), '#c9ccd0', 'chrome');
    pipe(b, [V(c.x + s * 0.095, c.y - 0.075, c.z + 0.0), V(c.x + s * 0.066, c.y - 0.15, c.z + 0.035), V(c.x, c.y - 0.183, c.z + 0.05)], 0.004, '#141517', 'rubber', { seg: 5 });
  }
}

/**
 * All vehicles of one kind, drawn as instanced meshes: one draw call per material however many
 * there are on the road.
 */
export class Fleet {
  readonly group = new THREE.Group();
  readonly length: number;
  readonly seats: Seat[];
  /** Vehicles nobody is sitting in (or whose driver is a full person, not an instance). */
  readonly empty = new Set<number>();
  private meshes: THREE.InstancedMesh[] = [];
  private wheelMeshes: THREE.InstancedMesh[] = [];
  private wheels: Wheel[];
  private m = new THREE.Matrix4();
  private mw = new THREE.Matrix4();
  private turn = new THREE.Matrix4();
  private sc = new THREE.Vector3();

  constructor(kind: Kind, count: number, materials: Materials, rng: Rng, lib: HumanLibrary, looks: HumanLook[][]) {
    const d = DESIGNS[kind]();
    this.length = d.length;
    this.seats = d.seats;
    this.wheels = d.wheels;
    const instanced = (g: THREE.BufferGeometry, mat: THREE.Material, n: number) => {
      const im = new THREE.InstancedMesh(g, mat, n);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = !mat.transparent;
      im.receiveShadow = true;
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
        for (const f of rider(lib, look, seat, kind === 'scooter' && i === 0 ? ['#1d1f22', '#a11d22', '#d9d9d4'][k % 3] : null, materials)) {
          const im = instanced(f.geometry, f.material, mine.length);
          if (f.material.transparent) im.castShadow = false;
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
  add(i: number, base: THREE.Matrix4, body: THREE.Matrix4, spin: number, steer = 0) {
    for (const im of this.meshes) {
      const only = im.userData.only as Set<number> | undefined;
      if (only && (!only.has(i) || this.empty.has(i))) continue;
      const slot = im.count++;
      im.setMatrixAt(slot, body);
      const colors = im.userData.colors as THREE.Color[] | undefined;
      if (colors) im.setColorAt(slot, colors[i]);
    }
    for (const w of this.wheels) {
      this.m.makeRotationX(spin / w.r);
      if (w.steers && steer) this.m.premultiply(this.turn.makeRotationY(steer));
      this.m.scale(this.sc.set(w.w, w.r, w.r)).setPosition(w.at);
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
