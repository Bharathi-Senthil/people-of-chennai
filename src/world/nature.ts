import * as THREE from 'three';
import type { Rng } from '../core/rng';
import { cylAt, limb, type MeshBuilder } from './builder';

/**
 * Trees are a trunk and branches (smooth cylinders) carrying canopy lobes. Each lobe is a dark
 * core blob plus a shell of alpha-tested leaf cards whose normals point out from the lobe
 * centre, so the canopy shades like a soft volume and has a ragged, leafy silhouette.
 */

export type Species = 'rain' | 'neem' | 'gulmohar' | 'konrai';

interface SpeciesDef {
  trunk: [number, number];
  lobes: [number, number];
  spread: [number, number];
  radius: [number, number];
  squash: number;
  dark: string;
  light: string;
  bloom?: { colors: string[]; share: number };
}

const SPECIES: Record<Species, SpeciesDef> = {
  // Rain tree: a wide, flat umbrella over the street.
  rain: { trunk: [2.6, 3.3], lobes: [3, 4], spread: [1.6, 2.4], radius: [1.7, 2.2], squash: 0.55, dark: '#2E5424', light: '#86AE4E' },
  // Neem: rounder and denser, darker leaves.
  neem: { trunk: [2.2, 2.8], lobes: [2, 3], spread: [0.8, 1.3], radius: [1.5, 1.9], squash: 0.8, dark: '#284C20', light: '#6F9E3E' },
  // Gulmohar: umbrella canopy shot through with flame-red flowers.
  gulmohar: {
    trunk: [2.4, 3.0], lobes: [3, 3], spread: [1.5, 2.0], radius: [1.6, 2.0], squash: 0.5, dark: '#36602A', light: '#93B957',
    bloom: { colors: ['#D63A22', '#EF5A2A', '#E2452B'], share: 0.45 },
  },
  // Konrai (golden shower, Tamil Nadu's state flower): hanging yellow bunches.
  konrai: {
    trunk: [2.3, 2.9], lobes: [2, 3], spread: [1.0, 1.5], radius: [1.4, 1.8], squash: 0.75, dark: '#365F27', light: '#8DB451',
    bloom: { colors: ['#F2C230', '#F7D451', '#E9B419'], share: 0.35 },
  },
};

const BARK = '#5C4A3B';

export function pickSpecies(rng: Rng): Species {
  const r = rng.next();
  return r < 0.35 ? 'rain' : r < 0.7 ? 'neem' : r < 0.85 ? 'gulmohar' : 'konrai';
}

/** A street or park tree. `scale` 1 is a mature street tree about 6-7 m tall. */
export function addShadeTree(b: MeshBuilder, rng: Rng, x: number, z: number, scale = 1, species: Species = pickSpecies(rng)) {
  const def = SPECIES[species];
  const h = rng.range(...def.trunk) * scale;
  const base = new THREE.Vector3(x, 0, z);
  const top = new THREE.Vector3(x + rng.range(-0.2, 0.2) * scale, h, z + rng.range(-0.2, 0.2) * scale);
  b.add(limb(base, top, 0.26 * scale, 0.17 * scale, 8), BARK, 'smooth', undefined, [0.75, 1]);
  // Root flare so the trunk doesn't look stuck in the ground.
  b.add(cylAt(0.26 * scale, 0.4 * scale, 0.35 * scale, x, 0, z, 8, true), BARK, 'smooth');

  const lobes = rng.int(...def.lobes);
  const turn = rng.next() * Math.PI * 2;
  // Centre lobe on top of the trunk, the rest on branches.
  addLobe(b, rng, top.clone().setY(h + def.radius[0] * def.squash * scale * 0.9), def, scale);
  for (let i = 0; i < lobes; i++) {
    const a = turn + (i / lobes) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const reach = rng.range(...def.spread) * scale;
    const end = new THREE.Vector3(top.x + Math.cos(a) * reach, h + rng.range(0.4, 1.2) * scale, top.z + Math.sin(a) * reach);
    const from = top.clone().setY(h - 0.5 * scale);
    b.add(limb(from, end, 0.13 * scale, 0.07 * scale, 6), BARK, 'smooth');
    addLobe(b, rng, end.clone().setY(end.y + 0.3 * scale), def, scale * rng.range(0.8, 1));
  }
}

function addLobe(b: MeshBuilder, rng: Rng, c: THREE.Vector3, def: SpeciesDef, scale: number) {
  const rx = rng.range(...def.radius) * scale;
  const ry = rx * def.squash;
  const rz = rx * rng.range(0.85, 1.1);
  // Inner shell: a 20-sided blob whose every face is a leafy triangle cut from the same leaf
  // texture, darker than the outer cards. It fills the gaps without reading as a solid ball.
  const core = new THREE.IcosahedronGeometry(1, 0);
  core.setAttribute('normal', core.attributes.position.clone());
  const coreUV = core.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < coreUV.count; i += 3) {
    coreUV.setXY(i, 0.12, 0.15);
    coreUV.setXY(i + 1, 0.88, 0.15);
    coreUV.setXY(i + 2, 0.5, 0.9);
  }
  core.scale(rx * 0.8, ry * 0.8, rz * 0.8);
  core.translate(c.x, c.y, c.z);
  b.add(core, def.dark, 'leaves');

  const cards = Math.round(11 + rx * 6);
  const dark = new THREE.Color(def.dark);
  const light = new THREE.Color(def.light);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < cards; i++) {
    // A point in the outer shell of the lobe (more cards near the top, where the light is).
    const u = rng.next() * 2 - 1;
    const phi = rng.next() * Math.PI * 2;
    const up = Math.abs(u) ** 0.7 * Math.sign(u);
    const ring = Math.sqrt(1 - up * up);
    const shell = rng.range(0.72, 1.02);
    const centre = new THREE.Vector3(c.x + Math.cos(phi) * ring * rx * shell, c.y + Math.max(-0.7, up) * ry * shell, c.z + Math.sin(phi) * ring * rz * shell);
    const size = rng.range(1.1, 1.6) * scale;
    q.setFromEuler(e.set(rng.next() * Math.PI, rng.next() * Math.PI, rng.next() * Math.PI));
    const bloom = def.bloom && rng.chance(def.bloom.share) ? new THREE.Color(rng.pick(def.bloom.colors)) : null;
    const jitter = rng.range(0.85, 1.12);
    for (const [cx, cy] of corners) {
      p.set((cx * size) / 2, (cy * size) / 2, 0).applyQuaternion(q).add(centre);
      pos.push(p.x, p.y, p.z);
      // Normal: out from the lobe centre, nudged up (sky light). Both faces of the card use it
      // (the material doesn't flip normals for back faces), so the canopy shades as one volume.
      n.set((p.x - c.x) / rx, (p.y - c.y) / ry + 0.35, (p.z - c.z) / rz).normalize();
      nor.push(n.x, n.y, n.z);
      uv.push((cx + 1) / 2, (cy + 1) / 2);
      const t = THREE.MathUtils.clamp((p.y - (c.y - ry)) / (2 * ry), 0, 1);
      tint.copy(dark).lerp(light, t * 0.85 + 0.1);
      if (bloom) tint.lerp(bloom, 0.85);
      col.push(tint.r * jitter, tint.g * jitter, tint.b * jitter);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  b.add(g, null, 'leaves');
}

/** Small shrub or potted plant: a few leaf cards round a core. */
export function addShrub(b: MeshBuilder, rng: Rng, x: number, y: number, z: number, r = 0.5) {
  addLobe(b, rng, new THREE.Vector3(x, y + r * 0.6, z), { ...SPECIES.neem, radius: [r, r * 1.1], squash: 0.75 }, 1);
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
    b.add(limb(pts[i], pts[i + 1], r0, r1, 8), i % 2 ? '#8E7356' : '#7D6448', 'smooth');
  }
  const crown = pts[segs];

  const fronds = rng.int(11, 14);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const steps = 7;
  const base = new THREE.Color('#4F8A35');
  const old = new THREE.Color('#8A9A3E');
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng.range(-0.15, 0.15);
    const len = rng.range(3.4, 4.4);
    const width = rng.range(1.5, 1.9);
    const rise = rng.range(-0.1, 0.9); // young fronds point up, old ones hang
    const droop = rng.range(1.3, 2.4);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const shade = base.clone().lerp(old, rise < 0.2 ? 0.6 : rng.range(0, 0.3));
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
