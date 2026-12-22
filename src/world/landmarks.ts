import * as THREE from 'three';
import { COLORS, blockBounds } from '../config';
import type { Rng } from '../core/rng';
import { boxAt, cylAt, limb, tiledBoxAt, type MeshBuilder } from './builder';
import type { Colliders } from './colliders';
import { TANK_BLOCK, TEMPLE_BLOCK } from './districts';
import { addShadeTree } from './nature';

const GRANITE = '#BFAE93';
const GRANITE_DARK = '#9E8E76';

/** A wall segment of red-and-white temple stripes, from (x1,z1) to (x2,z2). Axis-aligned only. */
function stripedWall(b: MeshBuilder, col: Colliders, x1: number, z1: number, x2: number, z2: number, h: number, t = 0.6) {
  const alongX = Math.abs(x2 - x1) > Math.abs(z2 - z1);
  // E-W walls run through the corners; N-S walls stop at them. No overlapping faces.
  const len = alongX ? Math.abs(x2 - x1) + t : Math.abs(z2 - z1) - t;
  const cx = (x1 + x2) / 2;
  const cz = (z1 + z2) / 2;
  const w = alongX ? len : t;
  const d = alongX ? t : len;
  b.add(tiledBoxAt(w, h, d, cx, 0, cz, 1.2, h), '#ffffff', 'stripes');
  b.add(boxAt(w + 0.1, alongX ? 0.18 : 0.21, d + 0.1, cx, h, cz), '#F4EFE6');
  col.addCentered(cx, cz, w, d, h + 0.2);
}

/**
 * A small stucco deity about `h` tall: legs, waist, chest, arms, head and tall crown.
 * colors = [cloth, skin, gold]. With a builder it is added facing `dir` along x; without, the parts
 * are returned at the origin facing +z.
 */
function figure(b: MeshBuilder | null, x: number, y: number, z: number, dir: number, h: number, [cloth, skin, gold]: [string, string, string]) {
  const V = (a: number, c: number, d: number) => new THREE.Vector3(a * h, c * h, d * h);
  const ball = (a: number, c: number, d: number, rx: number, ry: number, rz: number) => new THREE.SphereGeometry(h, 8, 6).scale(rx, ry, rz).translate(a * h, c * h, d * h);
  const parts: Array<[THREE.BufferGeometry, string]> = [
    [limb(V(0.02, 0.4, 0), V(0.07, 0, 0.02), 0.085 * h, 0.05 * h, 7), cloth],
    [limb(V(-0.02, 0.4, 0), V(-0.09, 0, 0.02), 0.085 * h, 0.05 * h, 7), cloth],
    [ball(0, 0.42, 0, 0.12, 0.08, 0.09), cloth],
    [ball(0, 0.57, 0, 0.115, 0.13, 0.08), skin],
    [ball(0, 0.76, 0.01, 0.065, 0.075, 0.065), skin],
    [new THREE.ConeGeometry(0.065 * h, 0.2 * h, 8).translate(0, 0.92 * h, 0), gold],
    [limb(V(0.11, 0.63, 0), V(0.2, 0.5, 0.06), 0.034 * h, 0.028 * h, 6), skin],
    [limb(V(0.2, 0.5, 0.06), V(0.19, 0.68, 0.11), 0.028 * h, 0.022 * h, 6), skin],
    [limb(V(-0.11, 0.63, 0), V(-0.2, 0.5, 0.06), 0.034 * h, 0.028 * h, 6), skin],
    [limb(V(-0.2, 0.5, 0.06), V(-0.13, 0.42, 0.11), 0.028 * h, 0.022 * h, 6), skin],
  ];
  if (b) {
    const m = new THREE.Matrix4().makeRotationY(dir > 0 ? Math.PI / 2 : -Math.PI / 2).setPosition(x, y, z);
    for (const [g, c] of parts) b.add(g, c, 'smooth', m);
  }
  return parts;
}

/**
 * Mylapore-style temple: a stepped, painted gopuram over the west gate, striped
 * compound wall, a sanctum tower (vimana) and a pillared mandapam.
 */
export function buildTemple(b: MeshBuilder, col: Colliders, rng: Rng) {
  const { minX, maxX, minZ, maxZ, cz } = blockBounds(...TEMPLE_BLOCK);
  const wallIn = 1;
  const wx1 = minX + wallIn;
  const wx2 = maxX - wallIn;
  const wz1 = minZ + wallIn;
  const wz2 = maxZ - wallIn;

  // Courtyard floor.
  b.add(boxAt(maxX - minX, 0.2, maxZ - minZ, (minX + maxX) / 2, 0, cz), '#D3C5AA', 'paving');

  // Gopuram on the west wall, facing the road.
  const gx = wx1 + 3.5;
  const gw = 13; // along z
  const gd = 7; // along x
  const gap = 3.2;
  const pylon = (gw - gap) / 2;
  const baseH = 5.5;
  for (const s of [-1, 1]) {
    const pz = cz + s * (gap / 2 + pylon / 2);
    b.add(boxAt(gd, baseH, pylon, gx, 0, pz), GRANITE, 'concrete');
    b.add(boxAt(gd + 0.3, 0.5, pylon + 0.3, gx, 0, pz), GRANITE_DARK, 'concrete');
    col.addCentered(gx, pz, gd, pylon, 22);
  }
  b.add(boxAt(gd - 0.06, 1.2, gap + 0.1, gx, baseH - 1.2, cz), GRANITE_DARK, 'concrete'); // lintel over the gate
  b.add(boxAt(gd + 0.4, 0.35, gw + 0.4, gx, baseH, cz), '#E9DFC9');

  // Pilasters and a string course give the granite base its rhythm.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const z = cz + s * (gap / 2 + 0.3 + k * ((pylon - 0.6) / 3));
      for (const f of [-1, 1]) {
        const x = gx + f * (gd / 2 + 0.07);
        b.add(boxAt(0.2, baseH - 1.15, 0.34, x, 0.5, z), GRANITE, 'concrete');
        b.add(boxAt(0.3, 0.22, 0.52, x, baseH - 0.65, z), GRANITE_DARK, 'concrete');
        if (k < 3) {
          // Niche with a stone figure between pilasters.
          const nz = z + (s * (pylon - 0.6)) / 6;
          b.add(boxAt(0.1, 1.9, 0.62, x - f * 0.05, 1.5, nz), '#4c4438', 'concrete');
          figure(b, x + f * 0.02, 1.6, nz, f, 1.05, ['#8f8069', '#8f8069', '#8f8069']);
        }
      }
    }
    for (const f of [-1, 1]) b.add(boxAt(0.18, 0.2, pylon - 0.04, gx + f * (gd / 2 + 0.08), baseH - 0.32, cz + s * (gap / 2 + pylon / 2)), GRANITE_DARK, 'concrete');
  }

  let y = baseH + 0.35;
  const tiers = 7;
  const P = COLORS.gopuram;
  for (let i = 0; i < tiers; i++) {
    // The outline curves in as it climbs, as Dravidian towers do.
    const k = (i / tiers) ** 0.9;
    const tw = THREE.MathUtils.lerp(gw - 0.6, 4.6, k);
    const td = THREE.MathUtils.lerp(gd - 0.4, 2.5, k);
    const th = THREE.MathUtils.lerp(2.45, 1.75, k);
    const wall = ['#cfe0d2', '#e8d3b0', '#c5d6e4', '#ecc9b4', '#d7dfb8', '#e3c6cf', '#cbe0dd'][i];
    const trim = P[i % P.length];
    b.add(boxAt(td - 0.5, th, tw - 0.5, gx, y, cz), wall);
    // Mouldings: plinth, cornice (kapota) and a dentil row.
    b.add(boxAt(td + 0.12, 0.2, tw + 0.12, gx, y, cz), trim);
    b.add(boxAt(td - 0.1, 0.1, tw - 0.1, gx, y + 0.2, cz), '#f3ead6');
    const top = y + th - 0.55;
    b.add(boxAt(td + 0.05, 0.12, tw + 0.05, gx, top, cz), '#f3ead6');
    b.add(boxAt(td + 0.34, 0.14, tw + 0.34, gx, top + 0.12, cz), trim);
    b.add(boxAt(td + 0.1, 0.1, tw + 0.1, gx, top + 0.26, cz), P[(i + 3) % P.length]);
    const place = (along: number, side: 0 | 1 | 2 | 3, out: number): [number, number, number, number] =>
      // side 0/1: west/east faces (run along z); 2/3: north/south faces (run along x). Returns x, z, facing dx, dz.
      side < 2 ? [gx + (side ? 1 : -1) * (td / 2 + out), cz + along, side ? 1 : -1, 0] : [gx + along, cz + (side === 3 ? 1 : -1) * (tw / 2 + out), 0, side === 3 ? 1 : -1];
    for (const side of [0, 1, 2, 3] as const) {
      const len = side < 2 ? tw : td;
      const n = Math.max(3, Math.round(len / 0.78) | 1);
      for (let j = 0; j < n; j++) {
        const at = -len / 2 + (j + 0.5) * (len / n);
        const [x, z, dx, dz] = place(at, side, -0.14);
        const mid = j === (n - 1) / 2;
        const face = dx ? dx : dz;
        const yaw = dx ? (dx > 0 ? Math.PI / 2 : -Math.PI / 2) : dz > 0 ? 0 : Math.PI;
        if (mid) {
          // Doorway through every storey, with guardians either side.
          b.add(boxAt(0.62, th * 0.52, 0.3, x, y + 0.3, z, yaw), '#f3ead6');
          b.add(boxAt(0.4, th * 0.44, 0.34, x, y + 0.3, z, yaw), '#2b211b');
        } else {
          const f = figure(null, 0, 0, 0, 1, (th - 0.95) * rng.range(0.86, 1), [P[rng.int(0, P.length - 1)], rng.pick(['#d9a066', '#4f8fc0', '#5fae7a', '#e6c79b', '#d98a6a']), '#e8b93c']);
          const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y + 0.3, z);
          for (const [g, c] of f) b.add(g, c, 'smooth', m);
        }
        // Slim pilaster between figures.
        if (j) {
          const [px, pz] = place(-len / 2 + j * (len / n), side, -0.2);
          b.add(boxAt(0.1, th - 0.85, 0.12, px, y + 0.3, pz, yaw), face > 0 ? '#f3ead6' : '#efe2c6');
        }
      }
      // Parapet of little shrines: domes at the corners, barrel roofs between.
      const m = Math.max(3, Math.round(len / 1.25) | 1);
      for (let j = 0; j < m; j++) {
        if (side >= 2 && (j === 0 || j === m - 1)) continue; // corners belong to the long sides
        const [x, z] = place(-len / 2 + (j + 0.5) * (len / m), side, -0.22);
        const c = P[(i + j + side) % P.length];
        const c2 = P[(i + j * 3 + 5) % P.length];
        const s = Math.min(1, len / m / 1.1) * 0.92;
        b.add(boxAt(0.62 * s, 0.3, 0.62 * s, x, top + 0.36, z), c2);
        if (j === 0 || j === m - 1) {
          b.add(new THREE.SphereGeometry(0.33 * s, 12, 8).scale(1, 0.9, 1).translate(x, top + 0.82, z), c, 'smooth');
          b.add(new THREE.ConeGeometry(0.06, 0.28, 8).translate(x, top + 1.22, z), '#e8b93c', 'chrome');
        } else {
          const roof = new THREE.CylinderGeometry(0.32 * s, 0.32 * s, 0.78 * s, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
          if (side >= 2) roof.rotateY(Math.PI / 2);
          b.add(roof.translate(x, top + 0.62, z), c, 'smooth');
          b.add(new THREE.ConeGeometry(0.045, 0.2, 6).translate(x, top + 1.02, z), '#e8b93c', 'chrome');
        }
      }
    }
    y += th;
  }
  // Barrel-vault crown (sala) with horseshoe gables and golden kalasams.
  const crownLen = 5.0;
  b.add(boxAt(2.3, 0.9, crownLen - 0.5, gx, y - 0.1, cz), '#e8d3b0');
  b.add(boxAt(2.7, 0.16, crownLen - 0.1, gx, y + 0.8, cz), P[1]);
  const vault = new THREE.CylinderGeometry(1.35, 1.35, crownLen, 28, 1, false, 0, Math.PI);
  vault.rotateX(Math.PI / 2).rotateZ(Math.PI / 2); // axis along z, open side down
  b.add(vault.scale(1, 1.12, 1).translate(gx, y + 0.94, cz), '#b8402c', 'smooth');
  for (let k = -5; k <= 5; k++) b.add(new THREE.TorusGeometry(1.37, 0.045, 6, 20, Math.PI).scale(1, 1.12, 1).translate(gx, y + 0.94, cz + k * 0.44), k % 2 ? '#e8b93c' : '#2f7f79', 'smooth');
  for (const s of [-1, 1]) {
    const gz = cz + s * (crownLen / 2 + 0.03);
    b.add(new THREE.TorusGeometry(1.2, 0.2, 10, 26, Math.PI * 1.15).rotateZ(-Math.PI * 0.075).scale(1, 1.12, 1).translate(gx, y + 1.0, gz), '#e8b93c', 'smooth');
    b.add(new THREE.CircleGeometry(1.05, 24).rotateY(s > 0 ? 0 : Math.PI).translate(gx, y + 1.35, gz + s * 0.02), '#2f7f79');
    const f = figure(null, 0, 0, 0, 1, 1.5, ['#d9a066', '#d9a066', '#e8b93c']);
    for (const [g, c] of f) b.add(g, c, 'smooth', new THREE.Matrix4().makeRotationY(s > 0 ? 0 : Math.PI).setPosition(gx, y + 0.75, gz + s * 0.08));
  }
  for (let k = 0; k < 7; k++) {
    const z = cz - crownLen / 2 + 0.45 + k * ((crownLen - 0.9) / 6);
    const pot = new THREE.LatheGeometry([[0.0, 0], [0.13, 0], [0.09, 0.1], [0.2, 0.26], [0.19, 0.38], [0.07, 0.5], [0.1, 0.56], [0.05, 0.66], [0.0, 1.05]].map(([r, h]) => new THREE.Vector2(r, h)), 14);
    b.add(pot.translate(gx, y + 2.42, z), '#f0bb3f', 'chrome');
  }

  // Compound wall with a gap for the gopuram.
  const h = 2.4;
  stripedWall(b, col, wx1, wz1, wx2, wz1, h);
  stripedWall(b, col, wx1, wz2, wx2, wz2, h);
  stripedWall(b, col, wx2, wz1, wx2, wz2, h);
  stripedWall(b, col, wx1, wz1, wx1, cz - gw / 2, h);
  stripedWall(b, col, wx1, cz + gw / 2, wx1, wz2, h);

  // Vimana over the sanctum, east of the courtyard.
  const vx = wx2 - 5;
  b.add(boxAt(6, 3.2, 6, vx, 0, cz), GRANITE, 'concrete');
  col.addCentered(vx, cz, 6, 6, 9);
  let vy = 3.2;
  for (let i = 0; i < 3; i++) {
    const s = 5.2 - i * 1.3;
    b.add(boxAt(s, 1.3, s, vx, vy, cz), i % 2 ? '#e8d3b0' : '#e9e6da');
    b.add(boxAt(s + 0.3, 0.16, s + 0.3, vx, vy + 1.0, cz), COLORS.gopuram[(i + 2) % 8]);
    const n = 5 - i;
    for (let j = 0; j < n; j++) {
      const o = -s / 2 + (j + 0.5) * (s / n);
      for (const f of [-1, 1]) {
        b.add(new THREE.SphereGeometry(0.26, 10, 7).translate(vx + o, vy + 1.38, cz + f * (s / 2 - 0.15)), COLORS.gopuram[(i + j) % 8], 'smooth');
        if (j && j < n - 1) b.add(new THREE.SphereGeometry(0.26, 10, 7).translate(vx + f * (s / 2 - 0.15), vy + 1.38, cz + o), COLORS.gopuram[(i + j + 3) % 8], 'smooth');
      }
    }
    vy += 1.3;
  }
  const dome = new THREE.SphereGeometry(1.2, 32, 20).scale(1, 0.85, 1).translate(vx, vy + 0.75, cz);
  b.add(dome, '#d9a02e', 'metal');
  b.add(new THREE.LatheGeometry([[0.0, 0], [0.2, 0], [0.12, 0.12], [0.26, 0.34], [0.09, 0.56], [0.0, 1.2]].map(([r, h]) => new THREE.Vector2(r, h)), 16).translate(vx, vy + 1.7, cz), '#f0bb3f', 'chrome');

  // Mandapam: pillared hall between gate and sanctum.
  const mx = (gx + vx) / 2 + 1;
  for (const px of [-2.4, 0, 2.4]) {
    for (const pz of [-2.6, 2.6]) {
      b.add(boxAt(0.45, 3, 0.45, mx + px, 0.2, cz + pz), GRANITE, 'concrete');
      col.addCentered(mx + px, cz + pz, 0.45, 0.45, 3.6);
    }
  }
  b.add(boxAt(6.2, 0.4, 6.4, mx, 3.2, cz), GRANITE_DARK, 'concrete');
  // Flagstaff (dhwajasthambam) in gold.
  b.add(cylAt(0.12, 0.18, 7, gx + 6.5, 0.2, cz, 16), '#D9A62E', 'chrome');
  col.addCentered(gx + 6.5, cz, 0.6, 0.6, 7);

  // Two trees inside the walls.
  addShadeTree(b, rng, wx1 + 2.5, wz1 + 2.5, 0.9);
  addShadeTree(b, rng, wx1 + 2.5, wz2 - 2.5, 0.9);
}

/** Temple tank: striped parapet, granite steps down to water, a small central mandapam. */
export function buildTank(b: MeshBuilder, col: Colliders, water: THREE.Mesh[]) {
  const { minX, maxX, minZ, maxZ, cx, cz } = blockBounds(...TANK_BLOCK);
  // Sidewalk ring.
  const S = maxX - minX;
  b.add(boxAt(S, 0.25, 2.2, cx, 0, minZ + 1.1), COLORS.sidewalk, 'paving');
  b.add(boxAt(S, 0.25, 2.2, cx, 0, maxZ - 1.1), COLORS.sidewalk, 'paving');
  b.add(boxAt(2.2, 0.25, S - 4.4, minX + 1.1, 0, cz), COLORS.sidewalk, 'paving');
  b.add(boxAt(2.2, 0.25, S - 4.4, maxX - 1.1, 0, cz), COLORS.sidewalk, 'paving');

  const inset = 2.4;
  const outer = S - inset * 2;
  // Parapet.
  const ph = 1.1;
  const t = 0.6;
  const e = outer / 2;
  for (const [x, z, w, d] of [
    [cx, cz - e, outer + t, t],
    [cx, cz + e, outer + t, t],
    [cx - e, cz, t, outer - t],
    [cx + e, cz, t, outer - t],
  ] as const) {
    b.add(tiledBoxAt(w, ph, d, x, 0, z, 1.2, ph), '#ffffff', 'stripes');
  }
  col.addCentered(cx, cz, outer + t, outer + t, 1.2);

  // Steps: concentric frames descending inward.
  const steps = 6;
  const stepW = 1.1;
  for (let i = 0; i < steps; i++) {
    const size = outer - t - i * stepW * 2;
    const top = 0.95 - i * 0.15;
    const colr = i % 2 ? GRANITE : '#D8CBB2';
    const half = size / 2 - stepW / 2;
    b.add(boxAt(size, top, stepW, cx, 0, cz - half), colr, 'concrete');
    b.add(boxAt(size, top, stepW, cx, 0, cz + half), colr, 'concrete');
    b.add(boxAt(stepW, top, size - stepW * 2, cx - half, 0, cz), colr, 'concrete');
    b.add(boxAt(stepW, top, size - stepW * 2, cx + half, 0, cz), colr, 'concrete');
  }
  const pool = outer - t - steps * stepW * 2;
  const wg = new THREE.PlaneGeometry(pool, pool, 8, 8).rotateX(-Math.PI / 2);
  const w = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: '#2E8C9E', roughness: 0.2, metalness: 0.1, flatShading: true }));
  w.position.set(cx, 0.08, cz);
  w.receiveShadow = true;
  water.push(w);

  // Neerazhi mandapam in the middle.
  b.add(boxAt(3, 0.5, 3, cx, 0, cz), GRANITE, 'concrete');
  for (const [px, pz] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) b.add(boxAt(0.3, 2.2, 0.3, cx + px, 0.5, cz + pz), '#F1FAEE');
  const roof = new THREE.ConeGeometry(2.4, 1.6, 4).rotateY(Math.PI / 4).translate(cx, 3.5, cz);
  b.add(roof, '#E76F51');
  b.add(cylAt(0.05, 0.15, 0.6, cx, 4.3, cz, 6), '#E8B83A');
}

/** Red-and-white banded lighthouse with a lantern room. */
export function buildLighthouse(b: MeshBuilder, col: Colliders, x: number, z: number) {
  const bands = 9;
  const bh = 3.4;
  for (let i = 0; i < bands; i++) {
    const r0 = 2.6 - i * 0.12;
    const r1 = 2.6 - (i + 1) * 0.12;
    b.add(cylAt(r1, r0, bh, x, i * bh, z, 10), i % 2 ? '#F4F1EA' : '#C8102E');
  }
  const top = bands * bh;
  b.add(cylAt(2.1, 2.1, 0.3, x, top, z, 12), '#2B2B2B');
  b.add(cylAt(1.0, 1.0, 1.8, x, top + 0.3, z, 10), '#FFE9A8');
  b.add(cylAt(0.2, 1.3, 1.0, x, top + 2.1, z, 10), '#2B2B2B');
  b.add(boxAt(4, 2.4, 3, x - 3.5, 0, z), '#F4F1EA');
  col.addCentered(x, z, 5.2, 5.2, top + 3);
  col.addCentered(x - 3.5, z, 4, 3, 2.6);
}

/** Corner kaapi stall: tin roof, counter, brass coffee boiler. Returns sign position. */
export function buildKaapiStall(b: MeshBuilder, col: Colliders, x: number, z: number, ry: number) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0.25, z);
  b.add(new THREE.BoxGeometry(3.2, 1.1, 1.0).translate(0, 0.55, 0.3), '#2F6F4F', 'flat', m);
  b.add(new THREE.BoxGeometry(3.2, 2.6, 0.2).translate(0, 1.3, -0.9), '#E9C46A', 'flat', m);
  b.add(new THREE.BoxGeometry(0.12, 2.6, 0.12).translate(-1.5, 1.3, 0.9), '#555', 'flat', m);
  b.add(new THREE.BoxGeometry(0.12, 2.6, 0.12).translate(1.5, 1.3, 0.9), '#555', 'flat', m);
  b.add(new THREE.BoxGeometry(3.8, 0.1, 2.6).rotateX(-0.12).translate(0, 2.7, 0), '#5E7C8A', 'flat', m);
  b.add(new THREE.CylinderGeometry(0.28, 0.32, 0.7, 10).translate(-0.9, 1.45, 0.3), '#D4A23A', 'flat', m);
  b.add(new THREE.CylinderGeometry(0.08, 0.28, 0.3, 10).translate(-0.9, 1.95, 0.3), '#D4A23A', 'flat', m);
  const p = new THREE.Vector3(0, 0, 0.3).applyMatrix4(m);
  col.addCentered(p.x, p.z, 3.4, 2.4, 3);
  return new THREE.Vector3(0, 3.2, 0).applyMatrix4(m);
}

export function makeSign(text: string, bg = '#0F1E33', fg = '#F5A524'): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 80;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 80);
  ctx.fillStyle = fg;
  ctx.font = '800 44px "Big Shoulders Display", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 44);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
}
