import * as THREE from 'three';
import type { Rng } from '../core/rng';
import { cylAt, limb, type MeshBuilder } from './builder';

/**
 * The trees of Chennai's streets. Each is grown the same way: trunk, limbs, boughs, and on every bough a clump of leafy twigs
 * (cards cut from `leaves.webp`, see scripts/build-leaves.py). What differs is the crown they fill and the leaf they carry.
 */
export type Species = 'rain' | 'copperpod' | 'neem' | 'pungam' | 'mast' | 'gulmohar';

interface SpeciesDef {
  /** Metres, for a grown tree: total height, height of the lowest limbs, half-width of the crown. */
  tall: number;
  bole: number;
  wide: number;
  /** Trunk radius at the foot. */
  girth: number;
  limbs: number;
  clumps: number;
  /** Radius of a clump and length of a twig. */
  clump: number;
  twig: number;
  /** Crown shape: 0 = dome, 1 = flat umbrella. */
  flat: number;
  /** Cells of leaves.webp: leaves, and leaves with flowers. */
  leaf: number;
  bloom?: number;
  /** Share of twigs in flower, on the sunny side of the crown. */
  blooming?: number;
  bark: string;
  droop: number;
}

const SPECIES: Record<Species, SpeciesDef> = {
  // Thoongu moonji maram: a huge low umbrella.
  rain: { tall: 11.5, bole: 3.2, wide: 7.6, girth: 0.46, limbs: 6, clumps: 34, clump: 1.75, twig: 1.35, flat: 0.75, leaf: 1, bark: '#6d6258', droop: 0.1 },
  // Iyal vagai: a dense dome with rusty yellow flower candles on top.
  copperpod: { tall: 10, bole: 3, wide: 4.4, girth: 0.3, limbs: 5, clumps: 26, clump: 1.35, twig: 1.15, flat: 0.25, leaf: 2, bloom: 3, blooming: 0.5, bark: '#857a6c', droop: 0.15 },
  // Vembu: airy, rounded, long hanging feathers.
  neem: { tall: 9, bole: 2.6, wide: 4, girth: 0.28, limbs: 5, clumps: 25, clump: 1.25, twig: 1.1, flat: 0.1, leaf: 0, bark: '#6a5a4b', droop: 0.45 },
  // Pungam: short and thick with glossy leaves right down to head height.
  pungam: { tall: 7, bole: 1.9, wide: 3.5, girth: 0.24, limbs: 5, clumps: 24, clump: 1.15, twig: 0.95, flat: 0.15, leaf: 4, bark: '#7b7468', droop: 0.35 },
  // Nettilingam: a green pillar, every branch hanging.
  mast: { tall: 11, bole: 1.1, wide: 0.85, girth: 0.15, limbs: 0, clumps: 22, clump: 0.6, twig: 1.05, flat: 0, leaf: 5, bark: '#75695a', droop: 1 },
  // Mayil kondrai: a wide flat crown, scarlet in summer and mostly green the rest of the year.
  gulmohar: { tall: 8, bole: 2.4, wide: 5, girth: 0.28, limbs: 5, clumps: 24, clump: 1.35, twig: 1.2, flat: 0.8, leaf: 6, bloom: 7, blooming: 0.35, bark: '#8a7f73', droop: 0.2 },
};

/** Twigs of one clump. The clump is lit as part of the crown first and as a ball of its own second, which gives it depth. */
class Foliage {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];

  twig(from: THREE.Vector3, dir: THREE.Vector3, roll: number, size: number, cell: number, light: number, normal: (p: THREE.Vector3) => THREE.Vector3) {
    const side = new THREE.Vector3(0, 1, 0).cross(dir);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize().applyAxisAngle(dir, roll);
    const u0 = (cell % 4) / 4;
    const v0 = cell < 4 ? 0.5 : 0;
    const p = new THREE.Vector3();
    for (const [a, b] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 0], [0.5, 1], [-0.5, 1]]) {
      p.copy(from).addScaledVector(side, a * size).addScaledVector(dir, b * size);
      this.pos.push(p.x, p.y, p.z);
      const n = normal(p);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(u0 + (a + 0.5) / 4, v0 + b / 2);
      const k = light * (0.78 + 0.3 * b);
      this.col.push(k, k, k * 0.96);
    }
  }

  add(b: MeshBuilder) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    b.add(g, null, 'leaves');
  }
}

/** A grown tree at the origin of (x, z). `light` draws the copy for a distance: the same shape from fewer, larger twigs. */
export function addTree(b: MeshBuilder, rng: Rng, x: number, z: number, species: Species, light = false) {
  const d = SPECIES[species];
  const V = (a: number, h: number, c: number) => new THREE.Vector3(a, h, c);
  const foot = V(x, 0, z);
  const leaves = new Foliage();
  const seg = light ? 4 : 8;
  if (species === 'mast') {
    const top = V(x + rng.range(-0.15, 0.15), d.tall - 0.3, z + rng.range(-0.15, 0.15));
    b.add(limb(foot, top, d.girth, 0.03, seg), d.bark, 'bark', undefined, [0.75, 1]);
    const n = light ? 26 : 120;
    for (let i = 0; i < n; i++) {
      const t = (i + rng.next()) / n;
      const y = d.bole + (d.tall - d.bole) * t;
      const r = d.wide * Math.min(1, (1 - t) * 3.2 + 0.12) * (0.8 + 0.2 * Math.sin(t * 19));
      const a = i * 2.4 + rng.range(-0.3, 0.3);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const from = foot.clone().setY(y + 0.35).addScaledVector(out, r * rng.range(0.35, 0.8));
      const dir = V(out.x * 0.45, -1, out.z * 0.45).normalize();
      leaves.twig(from, dir, rng.range(-0.7, 0.7) + Math.PI / 2 * (i % 2), (light ? 1.9 : 1) * d.twig * rng.range(0.85, 1.15), d.leaf, rng.range(0.85, 1.15), (p) => V(p.x - x, 0.25, p.z - z).normalize());
    }
    leaves.add(b);
    return;
  }
  const lean = V(x + rng.range(-0.35, 0.35), d.bole, z + rng.range(-0.35, 0.35));
  b.add(limb(foot, lean, d.girth, d.girth * 0.72, seg), d.bark, 'bark', undefined, [0.75, 1]);
  if (!light) b.add(cylAt(d.girth, d.girth * 1.6, 0.4, x, -0.02, z, 9, true), d.bark, 'bark');
  // Clumps spread evenly over the crown (golden angle), most of them near its surface.
  const mid = V(lean.x, d.bole + (d.tall - d.bole) * 0.42, lean.z);
  const up = d.tall - mid.y - d.clump * 0.6;
  const turn = rng.next() * 6.28;
  const spots: THREE.Vector3[] = [];
  for (let i = 0; i < d.clumps; i++) {
    const q = (i + 0.5) / d.clumps;
    const h = 1 - q * 1.32; // from the top down to a little under the middle
    const ring = Math.sqrt(Math.max(0, 1 - h * h));
    const a = turn + i * 2.39996 + rng.range(-0.25, 0.25);
    const r = (d.wide - d.clump * 0.55) * ring * rng.range(0.8, 1.04) * (i % 5 === 4 ? 0.55 : 1);
    const y = Math.sign(h) * Math.abs(h) ** (1 + d.flat * 1.4) * up * (h < 0 ? 0.85 : 1) + (d.flat * up * 0.25);
    spots.push(V(mid.x + Math.cos(a) * r, mid.y + y + rng.range(-0.3, 0.3), mid.z + Math.sin(a) * r));
  }
  // Limbs, each forking to the clumps nearest it.
  const limbs: Array<{ tip: THREE.Vector3; r: number }> = [];
  for (let i = 0; i < d.limbs; i++) {
    const a = turn + (i / d.limbs) * 6.283 + rng.range(-0.3, 0.3);
    const reach = d.wide * rng.range(0.36, 0.5);
    const elbow = V(lean.x + Math.cos(a) * reach * 0.4, d.bole + (mid.y - d.bole) * 0.6 + 0.35, lean.z + Math.sin(a) * reach * 0.4);
    const tip = V(lean.x + Math.cos(a) * reach, mid.y + rng.range(-0.3, 0.6), lean.z + Math.sin(a) * reach);
    const w = d.girth * rng.range(0.42, 0.55);
    b.add(limb(lean.clone().setY(d.bole - 0.12), elbow, w * 1.15, w * 0.85, light ? 3 : 6), d.bark, 'bark');
    b.add(limb(elbow, tip, w * 0.85, w * 0.5, light ? 3 : 6), d.bark, 'bark');
    limbs.push({ tip, r: w * 0.5 });
  }
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const s of spots) {
    if (!light) {
      const near = limbs.reduce((p, q) => (q.tip.distanceTo(s) < p.tip.distanceTo(s) ? q : p));
      b.add(limb(near.tip, s, near.r * 0.8, 0.025, 4), d.bark, 'bark');
    }
    const outer = c.subVectors(s, mid).divide(V(d.wide, up, d.wide)).length();
    const high = THREE.MathUtils.clamp((s.y - mid.y) / up, -0.4, 1);
    const twigs = light ? 3 : 11;
    for (let k = 0; k < twigs; k++) {
      const v = 1 - ((k + 0.5) / twigs) * 1.75;
      const a = k * 2.39996 + rng.next() * 0.8;
      const ring = Math.sqrt(Math.max(0, 1 - v * v));
      const dir = V(Math.cos(a) * ring, v * (1 - d.droop * 0.4) - d.droop * 0.35, Math.sin(a) * ring);
      dir.addScaledVector(n.subVectors(s, mid).normalize(), 0.35).normalize();
      const size = d.twig * rng.range(0.85, 1.2) * (light ? 2.1 : 1);
      const from = s.clone().addScaledVector(dir, d.clump * (light ? -0.25 : 0.08));
      const bloom = d.bloom !== undefined && high > 0.15 && v > -0.2 && rng.chance(d.blooming!);
      const shade = (0.62 + 0.3 * Math.min(1, outer) + 0.22 * Math.max(0, high)) * rng.range(0.88, 1.1);
      leaves.twig(from, dir, rng.range(0, 3.14), size, bloom ? d.bloom! : d.leaf, shade, (p) => {
        n.subVectors(p, mid).divide(V(d.wide, up * 1.1, d.wide)).normalize();
        return c.subVectors(p, s).normalize().multiplyScalar(0.55).add(n).add(V(0, 0.3, 0)).normalize().clone();
      });
    }
  }
  leaves.add(b);
}

/** Small shrub or potted plant. */
export function addShrub(b: MeshBuilder, rng: Rng, x: number, y: number, z: number, r = 0.5) {
  const leaves = new Foliage();
  const c = new THREE.Vector3(x, y + r * 0.35, z);
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4;
    const v = 1 - (i / 16) * 1.1;
    const dir = new THREE.Vector3(Math.cos(a) * Math.sqrt(1 - Math.min(1, v * v)), v + 0.15, Math.sin(a) * Math.sqrt(1 - Math.min(1, v * v))).normalize();
    leaves.twig(c, dir, rng.next() * 3, r * rng.range(1.1, 1.5), 4, 0.85 + 0.25 * v, (p) => p.clone().sub(c).add(new THREE.Vector3(0, r * 0.4, 0)).normalize());
  }
  leaves.add(b);
}

/** Coconut palm: curving ringed trunk, arching two-sided fronds, a bunch of coconuts. */
export function addPalm(b: MeshBuilder, rng: Rng, x: number, z: number) {
  const segs = 9;
  const height = rng.range(7, 9.5);
  const lean = rng.range(0.8, 2.2);
  const dir = rng.range(0, Math.PI * 2);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const off = lean * t * t;
    pts.push(new THREE.Vector3(x + Math.cos(dir) * off, t * height, z + Math.sin(dir) * off));
  }
  for (let i = 0; i < segs; i++) {
    const r0 = 0.2 - i * 0.008;
    const r1 = 0.2 - (i + 1) * 0.008;
    b.add(limb(pts[i], pts[i + 1], r0, r1, 8), i % 2 ? '#9A8468' : '#87705A', 'bark');
  }
  const crown = pts[segs];

  const fronds = 24;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const steps = 7;
  const base = new THREE.Color('#4d7431');
  const old = new THREE.Color('#8d8a48');
  for (let f = 0; f < fronds; f++) {
    // From the spear in the middle to the old fronds hanging against the trunk.
    const age = f / (fronds - 1);
    const a = f * 2.39996 + rng.range(-0.15, 0.15);
    const len = rng.range(3.6, 4.5) * (0.8 + 0.2 * Math.min(1, age * 3));
    const width = rng.range(1.15, 1.45);
    const rise = 1.5 - age * 2.1;
    const droop = 0.75 + age * 0.55;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const shade = base.clone().lerp(old, age > 0.85 ? 0.8 : rng.range(0, 0.3));
    const ring: Array<[THREE.Vector3, THREE.Vector3]> = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const along = t * len;
      const y = crown.y + rise * along - droop * t * t * len * 0.5;
      const half = (width / 2) * (1 - 0.65 * t);
      // Leaflets fold up slightly from the midrib (a shallow V).
      const cx = crown.x + ca * along;
      const cz = crown.z + sa * along;
      ring.push([
        new THREE.Vector3(cx - sa * half, y + half * 0.25, cz + ca * half),
        new THREE.Vector3(cx + sa * half, y + half * 0.25, cz - ca * half),
      ]);
    }
    for (let s = 0; s < steps; s++) {
      const [l0, r0] = ring[s];
      const [l1, r1] = ring[s + 1];
      const v0 = 1 - s / steps;
      const v1 = 1 - (s + 1) / steps;
      const quad: Array<[THREE.Vector3, number, number]> = [
        [l0, 0, v0], [r0, 1, v0], [r1, 1, v1],
        [l0, 0, v0], [r1, 1, v1], [l1, 0, v1],
      ];
      for (const [p, u, v] of quad) {
        pos.push(p.x, p.y, p.z);
        nor.push(ca * 0.3, 0.9, sa * 0.3);
        uv.push(u, v);
        const k = 0.8 + 0.25 * (1 - v);
        col.push(shade.r * k, shade.g * k, shade.b * k);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  b.add(g, null, 'fronds');

  for (let i = 0; i < 5; i++) {
    const c = new THREE.IcosahedronGeometry(0.16, 0);
    const a = (i / 5) * Math.PI * 2;
    c.translate(crown.x + Math.cos(a) * 0.24, crown.y - 0.25 - (i % 2) * 0.15, crown.z + Math.sin(a) * 0.24);
    b.add(c, i % 3 ? '#6B8A2A' : '#8C6B2E', 'smooth');
  }
  b.add(new THREE.IcosahedronGeometry(0.28, 1).translate(crown.x, crown.y, crown.z), '#6B5A3A', 'smooth');
}

export function addBench(b: MeshBuilder, x: number, z: number, ry = 0) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z);
  const seat = new THREE.BoxGeometry(1.8, 0.08, 0.5).translate(0, 0.45, 0);
  const back = new THREE.BoxGeometry(1.8, 0.4, 0.06).translate(0, 0.72, -0.24);
  const l1 = new THREE.BoxGeometry(0.08, 0.45, 0.5).translate(-0.8, 0.22, 0);
  const l2 = new THREE.BoxGeometry(0.08, 0.45, 0.5).translate(0.8, 0.22, 0);
  b.add(seat, '#2E7D5B', 'flat', m).add(back, '#2E7D5B', 'flat', m).add(l1, '#333', 'flat', m).add(l2, '#333', 'flat', m);
}
