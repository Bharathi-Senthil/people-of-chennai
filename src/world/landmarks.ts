import * as THREE from 'three';
import { COLORS, blockBounds } from '../config';
import type { Rng } from '../core/rng';
import { boxAt, cylAt, tiledBoxAt, type MeshBuilder } from './builder';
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
  b.add(boxAt(maxX - minX, 0.2, maxZ - minZ, (minX + maxX) / 2, 0, cz), '#E2D3B5');

  // Gopuram on the west wall, facing the road.
  const gx = wx1 + 3.5;
  const gw = 13; // along z
  const gd = 7; // along x
  const gap = 3.2;
  const pylon = (gw - gap) / 2;
  const baseH = 5.5;
  for (const s of [-1, 1]) {
    const pz = cz + s * (gap / 2 + pylon / 2);
    b.add(boxAt(gd, baseH, pylon, gx, 0, pz), GRANITE);
    b.add(boxAt(gd + 0.3, 0.5, pylon + 0.3, gx, 0, pz), GRANITE_DARK);
    col.addCentered(gx, pz, gd, pylon, 22);
  }
  b.add(boxAt(gd - 0.06, 1.2, gap + 0.1, gx, baseH - 1.2, cz), GRANITE_DARK); // lintel over the gate
  b.add(boxAt(gd + 0.4, 0.35, gw + 0.4, gx, baseH, cz), '#E9DFC9');

  let y = baseH + 0.35;
  const tiers = 7;
  for (let i = 0; i < tiers; i++) {
    const tw = gw - i * 1.35;
    const td = gd - i * 0.62;
    const th = 2.1;
    const color = COLORS.gopuram[i % COLORS.gopuram.length];
    b.add(boxAt(td, th, tw, gx, y, cz), color);
    b.add(boxAt(td + 0.25, 0.25, tw + 0.25, gx, y + th - 0.22, cz), '#F6F1E4'); // cornice, 3 cm proud
    // Rows of tiny sculptures on the west face.
    const n = Math.max(3, Math.floor(tw / 1.1));
    for (let k = 0; k < n; k++) {
      const z = cz - tw / 2 + (k + 0.5) * (tw / n);
      const sc = COLORS.gopuram[(i + k + 2) % COLORS.gopuram.length];
      b.add(boxAt(0.25, 0.9, 0.45, gx - td / 2 - 0.1, y + 0.45, z), sc);
      b.add(boxAt(0.25, 0.9, 0.45, gx + td / 2 + 0.1, y + 0.45, z), COLORS.gopuram[(i + k + 4) % 8]);
    }
    y += th;
  }
  // Barrel-vault crown with golden kalasams.
  const crownLen = gw - tiers * 1.35 + 1;
  const vault = new THREE.CylinderGeometry(1.4, 1.4, crownLen, 10, 1, false, 0, Math.PI);
  vault.rotateX(Math.PI / 2).rotateZ(Math.PI / 2); // axis along z, open side down
  vault.translate(gx, y, cz);
  b.add(vault, '#D62828');
  for (let k = 0; k < 5; k++) {
    const z = cz - crownLen / 2 + 0.6 + k * ((crownLen - 1.2) / 4);
    b.add(cylAt(0.05, 0.22, 0.9, gx, y + 1.3, z, 6), '#E8B83A');
    const ball = new THREE.IcosahedronGeometry(0.16, 0);
    ball.translate(gx, y + 2.25, z);
    b.add(ball, '#F2C94C');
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
  b.add(boxAt(6, 3.2, 6, vx, 0, cz), GRANITE);
  col.addCentered(vx, cz, 6, 6, 9);
  let vy = 3.2;
  for (let i = 0; i < 3; i++) {
    const s = 5.2 - i * 1.3;
    b.add(boxAt(s, 1.3, s, vx, vy, cz), i % 2 ? '#F4A261' : '#F1FAEE');
    vy += 1.3;
  }
  const dome = new THREE.IcosahedronGeometry(1.2, 1);
  dome.scale(1, 0.8, 1).translate(vx, vy + 0.7, cz);
  b.add(dome, '#E8B83A');

  // Mandapam: pillared hall between gate and sanctum.
  const mx = (gx + vx) / 2 + 1;
  for (const px of [-2.4, 0, 2.4]) {
    for (const pz of [-2.6, 2.6]) {
      b.add(boxAt(0.45, 3, 0.45, mx + px, 0.2, cz + pz), GRANITE);
      col.addCentered(mx + px, cz + pz, 0.45, 0.45, 3.6);
    }
  }
  b.add(boxAt(6.2, 0.4, 6.4, mx, 3.2, cz), GRANITE_DARK);
  // Flagstaff (dhwajasthambam) in gold.
  b.add(cylAt(0.12, 0.18, 7, gx + 6.5, 0.2, cz, 8), '#D9A62E');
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
  b.add(boxAt(S, 0.25, 2.2, cx, 0, minZ + 1.1), COLORS.sidewalk);
  b.add(boxAt(S, 0.25, 2.2, cx, 0, maxZ - 1.1), COLORS.sidewalk);
  b.add(boxAt(2.2, 0.25, S - 4.4, minX + 1.1, 0, cz), COLORS.sidewalk);
  b.add(boxAt(2.2, 0.25, S - 4.4, maxX - 1.1, 0, cz), COLORS.sidewalk);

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
    b.add(boxAt(size, top, stepW, cx, 0, cz - half), colr);
    b.add(boxAt(size, top, stepW, cx, 0, cz + half), colr);
    b.add(boxAt(stepW, top, size - stepW * 2, cx - half, 0, cz), colr);
    b.add(boxAt(stepW, top, size - stepW * 2, cx + half, 0, cz), colr);
  }
  const pool = outer - t - steps * stepW * 2;
  const wg = new THREE.PlaneGeometry(pool, pool, 8, 8).rotateX(-Math.PI / 2);
  const w = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: '#2E8C9E', roughness: 0.2, metalness: 0.1, flatShading: true }));
  w.position.set(cx, 0.08, cz);
  w.receiveShadow = true;
  water.push(w);

  // Neerazhi mandapam in the middle.
  b.add(boxAt(3, 0.5, 3, cx, 0, cz), GRANITE);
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
