import * as THREE from 'three';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt, limb } from './builder';
import { decal } from '../entities/parts';

export { PROP, PROP_COUNT, PROP_SOLID } from './propkinds';

/** What the things standing on Chennai's streets look like; tiles.worker.ts decides where they stand. All face the road (+Z). */
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A bicycle wheel standing across the cart. */
function wheel(b: MeshBuilder, x: number, z: number, r = 0.33) {
  b.add(new THREE.TorusGeometry(r, 0.022, 6, 22).rotateY(Math.PI / 2).translate(x, r + 0.02, z), '#1d1d1f', 'smooth');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    b.add(limb(V(x, r + 0.02 + Math.sin(a) * r, z + Math.cos(a) * r), V(x, r + 0.02 - Math.sin(a) * r, z - Math.cos(a) * r), 0.004, 0.004, 3), '#9a9da0', 'metal');
  }
}

/** Push cart: plank bed on four cycle wheels, frame and handle. */
function cart(b: MeshBuilder, w: number, d: number, paint: string) {
  for (const x of [-w / 2 + 0.12, w / 2 - 0.12]) for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) wheel(b, x, z);
  b.add(boxAt(w, 0.05, d, 0, 0.74, 0), '#7a6146', 'smooth').add(boxAt(w, 0.16, 0.03, 0, 0.62, d / 2), paint, 'smooth').add(boxAt(w, 0.16, 0.03, 0, 0.62, -d / 2), paint, 'smooth');
  for (const x of [-w / 2, w / 2]) b.add(boxAt(0.03, 0.16, d, x, 0.62, 0), paint, 'smooth');
  for (const z of [-d / 2 + 0.05, d / 2 - 0.05]) b.add(limb(V(-w / 2 + 0.05, 0.36, z), V(w / 2 - 0.05, 0.36, z), 0.016, 0.016, 5), '#4c5054', 'metal');
}

/** Four posts and a sagging sheet of blue or grey tarpaulin. */
function awning(b: MeshBuilder, w: number, d: number, h: number, color: string, tilt = 0.12) {
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) b.add(cylAt(0.018, 0.02, h + (z < 0 ? tilt * d : 0), x, 0, z, 6), '#6b5a44', 'smooth');
  const g = new THREE.PlaneGeometry(w + 0.5, d + 0.6, 8, 5).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, h + 0.04 - (p.getZ(i) - d / 2) * tilt - 0.05 * Math.cos((p.getX(i) / w) * Math.PI) * Math.cos((p.getZ(i) / d) * Math.PI));
  g.computeVertexNormals();
  b.add(g, color, 'canvas');
}

/** A brass water pot or plastic kudam. */
function kudam(b: MeshBuilder, x: number, y: number, z: number, color: string, s = 1) {
  const pts = [[0, 0], [0.09, 0.005], [0.145, 0.06], [0.16, 0.14], [0.13, 0.22], [0.065, 0.265], [0.06, 0.29], [0.085, 0.315]].map(([r, h]) => new THREE.Vector2(r * s, h * s));
  b.add(new THREE.LatheGeometry(pts, 14).translate(x, y, z), color, 'smooth');
}

const MAKE: Array<(b: MeshBuilder, r: Rng) => void> = [
  // EB pole: square concrete, two steel cross-arms with pin insulators, a fuse box, a bent bracket lamp left from older days.
  (b) => {
    const post = new THREE.CylinderGeometry(0.105, 0.17, 8.4, 4).rotateY(Math.PI / 4).translate(0, 4.2, 0);
    b.add(post, '#a7a196', 'concrete', undefined, [0.75, 1]);
    for (const [y, w] of [[7.95, 1.5], [7.35, 1.1]]) {
      b.add(boxAt(0.07, 0.07, w, 0, y, 0), '#5a5d5f', 'metal');
      for (const k of [-0.46, 0, 0.46]) b.add(cylAt(0.018, 0.045, 0.13, 0, y + 0.07, w * k, 7), '#e7e2d5', 'smooth');
    }
    b.add(boxAt(0.26, 0.38, 0.16, 0, 1.75, 0.2), '#7f8a86', 'metal').add(limb(V(0.06, 2.1, 0.16), V(0.06, 7.2, 0.12), 0.014, 0.014, 4), '#1c1c1e', 'smooth');
    b.add(boxAt(0.2, 0.13, 0.02, 0, 2.6, 0.155), '#d8b13a', 'smooth');
  },
  // Pole-mounted transformer behind its danger board.
  (b) => {
    for (const x of [-1, 1]) b.add(new THREE.CylinderGeometry(0.12, 0.18, 9, 4).rotateY(Math.PI / 4).translate(x, 4.5, 0), '#a7a196', 'concrete', undefined, [0.75, 1]);
    b.add(boxAt(2.5, 0.12, 0.14, 0, 3.1, 0.2), '#55595c', 'metal').add(boxAt(2.5, 0.12, 0.14, 0, 3.1, -0.2), '#55595c', 'metal').add(boxAt(2.7, 0.08, 0.1, 0, 7.6, 0), '#55595c', 'metal').add(boxAt(2.7, 0.08, 0.1, 0, 8.5, 0), '#55595c', 'metal');
    b.add(boxAt(1.05, 1.05, 0.6, 0, 3.22, 0), '#6f7a78', 'metal').add(cylAt(0.13, 0.13, 0.75, 0, 4.42, -0.16, 10), '#6f7a78', 'metal');
    for (let i = 0; i < 9; i++) for (const z of [-0.42, 0.42]) b.add(boxAt(0.02, 0.8, 0.22, -0.44 + i * 0.11, 3.32, z), '#5f6a68', 'metal');
    for (const x of [-0.3, 0, 0.3]) b.add(cylAt(0.03, 0.06, 0.32, x, 4.27, 0.1, 8), '#7a4a34', 'smooth').add(limb(V(x, 4.55, 0.1), V(x * 2.6, 7.6, 0), 0.011, 0.011, 3), '#1c1c1e', 'smooth').add(cylAt(0.02, 0.05, 0.16, x * 2.6, 8.58, 0, 7), '#e7e2d5', 'smooth');
    b.add(boxAt(0.9, 1.3, 0.42, 1, 0.35, 0.36), '#8b9490', 'metal').add(boxAt(0.34, 0.26, 0.02, -1, 2, 0.17), '#d8b13a', 'smooth');
    for (const x of [-1.5, -0.5, 0.5]) b.add(boxAt(0.05, 1.5, 0.05, x, 0, 0.95), '#4f6b57', 'metal');
    for (let i = 0; i < 4; i++) b.add(boxAt(2.1, 0.04, 0.04, -0.5, 0.25 + i * 0.36, 0.95), '#4f6b57', 'metal');
  },
  // Feeder pillar box.
  (b) => {
    b.add(boxAt(0.72, 0.25, 0.4, 0, 0, 0), '#98928a', 'concrete').add(boxAt(0.7, 1.05, 0.36, 0, 0.25, 0), '#8d9a94', 'metal').add(boxAt(0.78, 0.05, 0.46, 0, 1.3, 0), '#7c8983', 'metal');
    b.add(boxAt(0.01, 0.95, 0.01, 0, 0.3, 0.185), '#3d4541', 'smooth').add(boxAt(0.16, 0.16, 0.01, -0.18, 0.85, 0.186), '#d8b13a', 'smooth').add(boxAt(0.03, 0.1, 0.03, 0.06, 0.72, 0.19), '#33393a', 'metal');
  },
  // Corporation bins, green and blue.
  (b) => {
    for (const [x, c] of [[-0.42, '#3c6f47'], [0.42, '#33598a']] as const) {
      b.add(new THREE.CylinderGeometry(0.4, 0.31, 0.95, 4).rotateY(Math.PI / 4).scale(1, 1, 1.15).translate(x, 0.62, 0), c, 'smooth').add(boxAt(0.62, 0.07, 0.74, x, 1.09, 0), c, 'smooth').add(boxAt(0.5, 0.05, 0.1, x, 1.0, 0.36), '#22262a', 'smooth');
      for (const q of [-0.2, 0.2]) b.add(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 10).rotateZ(Math.PI / 2).translate(x + q, 0.09, -0.24), '#1b1b1d', 'smooth');
    }
    b.add(new THREE.IcosahedronGeometry(0.24, 1).scale(1, 0.7, 1).translate(0.98, 0.14, 0.12), '#26272b', 'smooth').add(new THREE.IcosahedronGeometry(0.17, 1).translate(-1.0, 0.13, 0.2), '#b9b4a6', 'smooth');
  },
  // Water: a drum and the pots waiting to be filled.
  (b, r) => {
    b.add(cylAt(0.29, 0.29, 0.88, 0, 0, -0.05, 18), '#2d5c8f', 'smooth').add(cylAt(0.3, 0.3, 0.03, 0, 0.28, -0.05, 18), '#28527f', 'smooth').add(cylAt(0.3, 0.3, 0.03, 0, 0.58, -0.05, 18), '#28527f', 'smooth').add(cylAt(0.31, 0.31, 0.04, 0, 0.88, -0.05, 18), '#1f3f63', 'smooth');
    kudam(b, 0.52, 0, 0.1, r.pick(['#b8443c', '#c98f2c']), 1.05);
    kudam(b, 0.82, 0, -0.14, '#4f8a5b', 1);
    kudam(b, -0.5, 0, 0.05, '#a8752f', 0.95);
  },
  // Tender coconuts: a cart heaped green, the knife block, husks below.
  (b, r) => {
    cart(b, 1.5, 0.95, '#3f6b57');
    for (let i = 0; i < 46; i++) {
      const row = i < 24 ? 0 : i < 38 ? 1 : 2;
      const k = row === 0 ? i : row === 1 ? i - 24 : i - 38;
      const cols = [6, 5, 4][row];
      const x = (k % cols) * 0.215 - (cols - 1) * 0.1075;
      const z = Math.floor(k / cols) * 0.2 - [0.3, 0.2, 0.1][row];
      b.add(new THREE.IcosahedronGeometry(0.112, 2).scale(1, 1.12, 1).rotateX(r.range(-0.5, 0.5)).translate(x + r.range(-0.015, 0.015), 0.89 + row * 0.15, z), r.pick(['#6f8f3a', '#7d9a44', '#5f7f33', '#8a9a48']), 'smooth');
    }
    for (let i = 0; i < 9; i++) b.add(new THREE.IcosahedronGeometry(0.11, 1).scale(1, 0.6, 1).translate(r.range(-0.6, 0.6), 0.07, r.range(-0.3, 0.35)), r.pick(['#8c7a4d', '#6f8f3a', '#a08a5a']), 'smooth');
    b.add(cylAt(0.02, 0.02, 2.2, -0.68, 0, -0.42, 6), '#5d5f61', 'metal').add(new THREE.ConeGeometry(1.25, 0.42, 8, 1, true).translate(-0.3, 2.3, -0.1), '#8f3d38', 'canvas');
  },
  // Istri vandi: the ironing man's cart, charcoal iron, folded clothes in piles.
  (b, r) => {
    cart(b, 1.7, 0.9, '#45618a');
    b.add(boxAt(1.62, 0.05, 0.84, 0, 0.79, 0), '#b9ae98', 'canvas');
    awning(b, 1.75, 0.95, 1.95, '#5f7f9a', 0.1);
    for (let i = 0; i < 4; i++) for (let k = 0; k < 7; k++) b.add(boxAt(0.26, 0.032, 0.3, -0.62 + i * 0.29 + r.range(-0.01, 0.01), 0.84 + k * 0.034, -0.2 + r.range(-0.015, 0.015)), r.pick(['#d9d6cd', '#8fa3b5', '#b58c84', '#c9bb94', '#6d7f8f', '#a3b094', '#e6e2d8']), 'canvas');
    b.add(boxAt(0.13, 0.12, 0.26, 0.55, 0.84, 0.12), '#2a2a2c', 'metal').add(limb(V(0.55, 1.05, 0.02), V(0.55, 1.05, 0.22), 0.016, 0.016, 6), '#6b4a30', 'smooth');
    for (const z of [0.02, 0.22]) b.add(limb(V(0.55, 0.95, z), V(0.55, 1.05, z), 0.008, 0.008, 4), '#2a2a2c', 'metal');
    b.add(boxAt(0.5, 0.02, 0.5, 0.45, 0.835, 0.1), '#8d8472', 'canvas');
  },
  // Tea kadai: counter with a boiler, glasses, jars of biscuits, bananas and packets hanging, a bench in front.
  (b, r) => {
    b.add(boxAt(2.1, 0.92, 0.6, 0, 0, 0), '#77675a', 'smooth').add(boxAt(2.16, 0.04, 0.68, 0, 0.92, 0), '#b9bcbd', 'metal').add(boxAt(2.0, 0.5, 0.01, 0, 0.3, 0.306), '#8b4a3a', 'smooth');
    awning(b, 2.5, 2.1, 2.15, '#46698c', 0.13);
    b.add(boxAt(2.4, 1.9, 0.05, 0, 0.1, -1.02), '#5e5346', 'smooth');
    for (const y of [1.15, 1.55]) b.add(boxAt(2.1, 0.03, 0.24, 0, y, -0.86), '#8a7558', 'smooth');
    for (let i = 0; i < 16; i++) b.add(boxAt(0.1, 0.17, 0.09, -0.95 + (i % 8) * 0.27 + r.range(-0.02, 0.02), i < 8 ? 1.18 : 1.58, -0.86), r.pick(['#a3483d', '#c3a24a', '#4f6f58', '#5a6d8a', '#d3cdbd', '#7d5a44']), 'smooth');
    // Boiler: brass drum with a tap and a steaming milk pan.
    b.add(cylAt(0.17, 0.17, 0.46, -0.72, 0.96, 0, 18), '#a97c3a', 'chrome').add(new THREE.SphereGeometry(0.17, 16, 6, 0, 6.3, 0, 1.57).translate(-0.72, 1.42, 0), '#a97c3a', 'chrome').add(limb(V(-0.72, 1.05, 0.17), V(-0.72, 1.05, 0.27), 0.013, 0.013, 6), '#c9ccd0', 'chrome');
    b.add(cylAt(0.2, 0.16, 0.13, -0.24, 0.96, -0.05, 18), '#c4c7ca', 'chrome').add(cylAt(0.185, 0.185, 0.005, -0.24, 1.07, -0.05, 18), '#e6d8bf', 'smooth');
    for (let i = 0; i < 8; i++) b.add(cylAt(0.026, 0.02, 0.085, 0.1 + (i % 4) * 0.065, 0.96, 0.12 + Math.floor(i / 4) * 0.07, 9), i % 3 ? '#a9682f' : '#c9d2d4', 'smooth');
    for (let i = 0; i < 4; i++) b.add(cylAt(0.075, 0.075, 0.19, 0.48 + i * 0.165, 0.96, -0.08, 12), r.pick(['#c79a55', '#b97a3b', '#d9c08a']), 'smooth').add(cylAt(0.078, 0.078, 0.03, 0.48 + i * 0.165, 1.15, -0.08, 12), '#a33a30', 'smooth');
    for (let i = 0; i < 9; i++) b.add(limb(V(0.95 + Math.cos(i) * 0.03, 1.8 - i * 0.035, 0.55 + Math.sin(i) * 0.03), V(0.95 + Math.cos(i * 0.7) * 0.1, 1.68 - i * 0.035, 0.55 + Math.sin(i * 0.7) * 0.1), 0.019, 0.012, 6), '#c9a83a', 'smooth');
    b.add(limb(V(0.95, 2.1, 0.55), V(0.95, 1.5, 0.55), 0.006, 0.006, 4), '#4d4030', 'smooth');
    for (let i = 0; i < 6; i++) b.add(boxAt(0.1, 0.42, 0.015, -0.55 + i * 0.2, 1.68, 0.92), r.pick(['#b04a3e', '#c9a03a', '#4e7a5c', '#55709a']), 'smooth');
    b.add(boxAt(1.3, 0.05, 0.28, -0.7, 0.42, 1.5), '#6d5640', 'smooth');
    for (const x of [-1.25, -0.15]) for (const z of [1.4, 1.6]) b.add(boxAt(0.05, 0.42, 0.05, x, 0, z), '#5c4835', 'smooth');
  },
  // Kolam at the threshold, drawn each morning.
  (b) => void decal(b, 'kolam', 1.35, 1.35, new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.025, 0)),
  // Fruit and vegetable cart.
  (b, r) => {
    cart(b, 1.9, 1.05, '#8a5a34');
    const heap = (x: number, z: number, c: string[], s: number) => {
      for (let i = 0; i < 24; i++) {
        const k = i < 13 ? 0 : i < 21 ? 1 : 2;
        const a = i * 2.4;
        const q = (k === 0 ? 0.17 : k === 1 ? 0.1 : 0.03) * Math.sqrt((i % 13) / 9 + 0.15);
        b.add(new THREE.IcosahedronGeometry(s, 1).translate(x + Math.cos(a) * q, 0.79 + s + k * s * 1.35, z + Math.sin(a) * q), r.pick(c), 'smooth');
      }
    };
    heap(-0.68, 0.2, ['#b5402f', '#a83a2c'], 0.04);
    heap(-0.22, 0.2, ['#c9782a', '#d08a35'], 0.043);
    heap(0.24, 0.2, ['#7f9a3f', '#94a848'], 0.045);
    heap(0.7, 0.2, ['#c4a23a', '#cfae4a'], 0.045);
    heap(-0.45, -0.25, ['#a98a5a', '#9a7c4e'], 0.04);
    heap(0.02, -0.25, ['#8a3f55', '#7a364a'], 0.034);
    heap(0.48, -0.25, ['#5d7f3c', '#6f8f48'], 0.05);
    b.add(cylAt(0.018, 0.018, 2.15, 0.88, 0, -0.45, 6), '#6b5a44', 'smooth').add(new THREE.ConeGeometry(1.35, 0.45, 8, 1, true).translate(0.35, 2.25, -0.1), '#6f7f5c', 'canvas');
    b.add(boxAt(0.2, 0.05, 0.2, -0.88, 0.8, -0.3), '#6d7378', 'metal').add(boxAt(0.24, 0.02, 0.24, -0.88, 0.93, -0.3), '#b9bcbd', 'metal');
  },
  // Granite bench.
  (b) => {
    b.add(boxAt(1.7, 0.09, 0.45, 0, 0.36, 0), '#8b867f', 'concrete');
    for (const x of [-0.6, 0.6]) b.add(boxAt(0.14, 0.36, 0.38, x, 0, 0), '#7d7871', 'concrete');
  },
];

export function makeProp(kind: number) {
  const b = new MeshBuilder();
  MAKE[kind](b, new Rng(50 + kind));
  return b;
}
