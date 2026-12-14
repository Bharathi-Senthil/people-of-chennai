import * as THREE from 'three';
import { COLORS } from '../config';
import type { Rng } from '../core/rng';
import { cylAt, type MeshBuilder } from './builder';

/** Rain-tree / neem style: a trunk and a cluster of chunky low-poly blobs. */
export function addShadeTree(b: MeshBuilder, rng: Rng, x: number, z: number, scale = 1) {
  const h = rng.range(2.6, 3.6) * scale;
  b.add(cylAt(0.18 * scale, 0.28 * scale, h, x, 0, z, 6), COLORS.trunk);
  const blobs = rng.int(4, 6);
  const leaf = rng.pick(COLORS.leaves);
  const flowering = rng.chance(0.2); // gulmohar red or laburnum yellow
  for (let i = 0; i < blobs; i++) {
    const r = rng.range(1.1, 1.7) * scale;
    const a = (i / blobs) * Math.PI * 2 + rng.next();
    const off = i === 0 ? 0 : rng.range(0.8, 1.5) * scale;
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(1, 0.75, 1);
    g.translate(x + Math.cos(a) * off, h + rng.range(0.2, 1.3) * scale, z + Math.sin(a) * off);
    b.add(g, leaf);
    if (flowering && rng.chance(0.7)) {
      const f = new THREE.IcosahedronGeometry(r * 0.35, 0);
      f.translate(x + Math.cos(a) * (off + r * 0.6), h + 0.9 * scale, z + Math.sin(a) * (off + r * 0.6));
      b.add(f, rng.chance(0.5) ? '#E0452B' : '#F2C230');
    }
  }
}

/** Coconut palm: segmented leaning trunk, drooping fronds and a few coconuts. */
export function addPalm(b: MeshBuilder, rng: Rng, x: number, z: number) {
  const segs = 6;
  const lean = rng.range(0.04, 0.12);
  const dir = rng.range(0, Math.PI * 2);
  let px = x;
  let pz = z;
  let y = 0;
  for (let i = 0; i < segs; i++) {
    const h = 1.25;
    const g = cylAt(0.16 - i * 0.012, 0.2 - i * 0.012, h, px, y, pz, 6);
    b.add(g, i % 2 ? '#8A6A48' : '#7A5C3D');
    px += Math.cos(dir) * lean * (i + 1) * 0.5;
    pz += Math.sin(dir) * lean * (i + 1) * 0.5;
    y += h;
  }
  const fronds = 7;
  const m = new THREE.Matrix4();
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rng.next() * 0.3;
    const g = new THREE.BoxGeometry(0.5, 0.06, 2.8);
    g.translate(0, 0, 1.4);
    m.makeRotationY(a).multiply(new THREE.Matrix4().makeRotationX(rng.range(0.35, 0.6)));
    g.applyMatrix4(m);
    g.translate(px, y, pz);
    b.add(g, rng.pick(['#4E9A3A', '#5FAE46', '#3F8A33']));
  }
  for (let i = 0; i < 3; i++) {
    const c = new THREE.IcosahedronGeometry(0.17, 0);
    const a = (i / 3) * Math.PI * 2;
    c.translate(px + Math.cos(a) * 0.25, y - 0.2, pz + Math.sin(a) * 0.25);
    b.add(c, '#5B7F2A');
  }
}

export function addBench(b: MeshBuilder, x: number, z: number, ry = 0) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z);
  const seat = new THREE.BoxGeometry(1.8, 0.08, 0.5).translate(0, 0.45, 0);
  const back = new THREE.BoxGeometry(1.8, 0.4, 0.06).translate(0, 0.72, -0.24);
  const l1 = new THREE.BoxGeometry(0.08, 0.45, 0.5).translate(-0.8, 0.22, 0);
  const l2 = new THREE.BoxGeometry(0.08, 0.45, 0.5).translate(0.8, 0.22, 0);
  b.add(seat, '#2E7D5B', 'flat', m).add(back, '#2E7D5B', 'flat', m).add(l1, '#333', 'flat', m).add(l2, '#333', 'flat', m);
}
