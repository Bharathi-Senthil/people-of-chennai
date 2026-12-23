import * as THREE from 'three';
import { Rng } from '../core/rng';
import { MeshBuilder, cylAt, limb } from './builder';
import type { Colliders } from './colliders';
import type { Landmark } from './geo';
import { mapUrl } from './geo';
import { Site, archShape, church, deity, gopuram, stripes, vimana } from './landmarks';
import type { Materials } from './materials';
import { lettering } from './towers';

/** Kind, x, z, bearing of its front, width across the front, depth, name. */
type Place = ['temple' | 'church' | 'mosque' | 'fuel', number, number, number, number, number, string];

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const CLOTH: Array<[string, string, string]> = [['#a8523c', '#57788f', '#c39a4a'], ['#3f7a70', '#c2a17c', '#c39a4a'], ['#93362f', '#66896c', '#b8913c'], ['#c39a4a', '#b57f64', '#d9a93a']];

/** Steel grille gate, folded back. */
function grille(s: Site, x0: number, x1: number, z: number, h: number, color = '#6d2f26') {
  for (let x = x0; x <= x1 + 0.01; x += 0.13) s.add(limb(V(x, 0.05, z), V(x, h, z), 0.009, 0.009, 4), color, 'metal');
  for (const y of [0.1, h * 0.5, h]) s.add(limb(V(x0, y, z), V(x1, y, z), 0.014, 0.014, 4), color, 'metal');
}

/** Sheet roof on pipes over the people waiting outside, with a tube light under it. */
function porch(s: Site, w: number, d: number, z: number, h: number, color: string) {
  const g = new THREE.BoxGeometry(w, 0.04, d).rotateX(0.09).translate(0, h, z);
  s.add(g, color, 'metal');
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) s.add(cylAt(0.035, 0.035, h - 0.08, x, 0, z + d / 2 - 0.1, 8), '#8b9094', 'metal').solid(0.12, 0.12, x, z + d / 2 - 0.1, h);
  s.add(new THREE.CylinderGeometry(0.018, 0.018, 1.1, 6).rotateZ(Math.PI / 2).translate(0, h - 0.12, z), '#e8f2ff', 'lamp');
}

/** The god within, garlanded, a lamp on either side. */
function sanctum(s: Site, rng: Rng, w: number, h: number, z: number, y = 0.45) {
  s.box(w, h, 0.05, 0, y, z - 0.35, '#1e1712').box(w * 0.9, 0.06, 0.4, 0, y, z - 0.12, '#4c4438', 'concrete');
  const c = rng.pick(CLOTH);
  s.add(deity(rng.int(0, 4), h * 0.72, ['#2b2724', '#1f1c1a', c[2]], 0.9), null, 'statue', new THREE.Matrix4().makeTranslation(0, y + 0.06, z - 0.1));
  s.add(new THREE.TorusGeometry(h * 0.16, 0.035, 6, 16).scale(1, 1.5, 1).translate(0, y + h * 0.42, z + 0.04), rng.pick(['#d9862a', '#c9b23a', '#d8d2c0']), 'canvas');
  for (const x of [-w * 0.36, w * 0.36]) s.add(cylAt(0.018, 0.05, 0.5, x, y, z, 8), '#b8913c', 'chrome').add(new THREE.SphereGeometry(0.03, 8, 6).scale(1, 1.6, 1).translate(x, y + 0.55, z), '#ffb24a', 'glow');
}

/** Small storeys of painted figures over the sanctum, a dome and a brass finial. */
function tower(s: Site, rng: Rng, z: number, y: number, size: number, tiers: number) {
  const wall = ['#c9b894', '#b9c0ae', '#a9b6bd', '#c7a88f'];
  for (let i = 0; i < tiers; i++) {
    const w = size * (1 - (i * 0.5) / tiers);
    const h = size * 0.3;
    s.box(w - 0.25, h, w - 0.25, 0, y, z, wall[(i + rng.int(0, 3)) % 4]).box(w + 0.08, 0.09, w + 0.08, 0, y, z, rng.pick(['#a8523c', '#3f7a70', '#c39a4a', '#456a86'])).box(w + 0.05, 0.08, w + 0.05, 0, y + h - 0.09, z, '#cfc4a8');
    for (let q = 0; q < 4; q++) {
      const n = i === 0 ? 3 : i === tiers - 1 ? 1 : 2;
      for (let k = 0; k < n; k++) {
        const m = new THREE.Matrix4().makeTranslation(0, 0, z).multiply(new THREE.Matrix4().makeRotationY((q * Math.PI) / 2)).multiply(new THREE.Matrix4().makeTranslation(-w / 2 + ((k + 0.5) * w) / n, y + 0.09, w / 2 - 0.06));
        s.add(deity(rng.int(0, 4), h * 0.86, rng.pick(CLOTH), 0.95, rng.chance(0.5)), null, 'statue', m);
      }
    }
    y += h;
  }
  s.dome(0, y, z, size * 0.24, rng.pick(['#a8523c', '#3f7a70', '#c39a4a']), { drum: 0.15, onion: 0.25 });
}

function nameBoard(s: Site, name: string, y: number, z: number, w: number, color: string, back: string) {
  if (!name || name.length < 4 || /^(temple|church|mosque)$/i.test(name)) return null;
  const h = Math.min(0.75, w / 5);
  const m = lettering(name.length > 40 ? `${name.slice(0, 38)}…` : name, w, h, color, back);
  m.applyMatrix4(s.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, y + h / 2, z)));
  return m;
}

function temple(s: Site, rng: Rng, name: string, extras: THREE.Object3D[]) {
  const [w, d] = [s.w, s.d];
  const least = Math.min(w, d);
  if (least > 15) {
    // A walled temple: painted gate tower on the street, hall, tower over the god.
    const k = THREE.MathUtils.clamp(w / 34, 0.38, 0.62);
    const gw = 6.6 * k;
    s.box(w, 0.1, d, 0, 0, 0, '#c2b49a', 'paving');
    gopuram(s, 0, d / 2 - 3.6 * k, k);
    const t = 0.35;
    for (const q of [-1, 1]) {
      stripes(s, q * (gw + 0.2), d / 2 - t, q * (w / 2 - t), d / 2 - t, 2.6, t);
      stripes(s, q * (w / 2 - t), -d / 2 + t, q * (w / 2 - t), d / 2 - t, 2.6, t);
    }
    stripes(s, -w / 2 + t, -d / 2 + t, w / 2 - t, -d / 2 + t, 2.6, t);
    const size = Math.min(6.5, w * 0.26);
    const cz = -d / 2 + size * 0.5 + 2.4;
    vimana(s, 0, cz, size, 3);
    const hall = Math.max(4, d / 2 - 7 * k - (cz + size / 2) - 1.5);
    const hz = cz + size / 2 + hall / 2;
    for (const x of [-1, -0.34, 0.34, 1]) for (const z of [-0.45, 0, 0.45]) s.box(0.34, 3.2, 0.34, x * w * 0.24, 0.1, hz + z * hall, '#8f8069', 'concrete').solid(0.34, 0.34, x * w * 0.24, hz + z * hall, 3);
    s.box(w * 0.56, 0.35, hall, 0, 3.3, hz, '#d8cfb8').box(w * 0.58, 0.14, hall + 0.3, 0, 3.64, hz, '#a8523c');
    s.add(cylAt(0.09, 0.14, 7 * k + 2.5, 0, 0.1, hz + hall / 2 + 1, 12), '#c39a4a', 'chrome');
    extras.push(nameBoard(s, name, 2.75, d / 2 + 0.05, Math.min(6, w * 0.3), '#7a1f18', '#f0d98a')!);
    return;
  }
  // A street temple: striped walls, a barred front, the god inside, a painted tower on the roof.
  const small = least < 4.6;
  const h = small ? 2.3 : 3.2;
  const wall = Math.min(w, small ? 3.2 : 11);
  const deep = Math.min(d, small ? 3 : 14);
  const z0 = d / 2 - deep; // back
  const front = d / 2 - (small ? 0.5 : 1.6);
  const open = Math.min(wall * 0.62, 4);
  const mid = (z0 + front) / 2;
  const t = 0.22;
  s.box(wall + 0.3, 0.35, front - z0 + 0.4, 0, 0, mid, '#8f8069', 'concrete');
  for (const q of [-1, 1]) {
    stripes(s, q * (wall / 2 - t / 2), z0 + t, q * (wall / 2 - t / 2), front, h, t);
    if ((wall - open) / 2 > 0.4) stripes(s, q * (open / 2 + 0.05), front, q * (wall / 2 - t), front, h, t);
  }
  stripes(s, -wall / 2 + t, z0, wall / 2 - t, z0, h, t);
  s.box(wall + 0.5, 0.2, front - z0 + 0.6, 0, h + 0.2, mid, '#d8cfb8').box(wall + 0.6, 0.12, 0.12, 0, h + 0.4, front + 0.3, '#a8523c');
  sanctum(s, rng, Math.min(1.5, open * 0.8), Math.min(1.9, h - 0.5), small ? front - 0.7 : Math.max(z0 + 1, front - 3.4));
  const side = open / 2;
  for (const q of [-1, 1]) grille(s, q > 0 ? side - side * 0.35 : -side, q > 0 ? side : -side + side * 0.35, front + 0.05, h - 0.1);
  tower(s, rng, Math.max(z0 + wall * 0.28, front - (small ? 1 : 3.4)), h + 0.4, small ? wall * 0.62 : Math.min(4.2, wall * 0.5), small ? 2 : 3);
  // Lions on the parapet corners would be plaster; here a row of little shrines and the trident.
  for (let x = -wall / 2 + 0.35; x < wall / 2; x += 0.9) s.add(new THREE.SphereGeometry(0.16, 8, 6).translate(x, h + 0.62, front + 0.3), rng.pick(['#3f7a70', '#c39a4a', '#a8523c', '#456a86']), 'smooth');
  if (!small) porch(s, Math.min(wall, 6), 2.2, front + 1.2, 2.9, '#7f8f98');
  // Trident with limes, oil-lamp stand, slippers left outside.
  const tx = wall / 2 - 0.4;
  s.add(limb(V(tx, 0, d / 2), V(tx, 1.9, d / 2), 0.02, 0.02, 6), '#5a5d60', 'metal');
  for (const q of [-0.13, 0, 0.13]) s.add(limb(V(tx + q, 1.85 + (q ? 0.06 : 0), d / 2), V(tx + q * 1.1, 2.25, d / 2), 0.016, 0.004, 5), '#8f9498', 'metal');
  s.add(limb(V(tx - 0.13, 1.88, d / 2), V(tx + 0.13, 1.88, d / 2), 0.014, 0.014, 5), '#8f9498', 'metal');
  for (let i = 0; i < 7; i++) s.box(0.09, 0.04, 0.24, -wall / 2 + 0.3 + (i % 4) * 0.15, 0, d / 2 + 0.3 + Math.floor(i / 4) * 0.32, rng.pick(['#5a3f2c', '#26282c', '#7a2f2a', '#33507a']), 'smooth');
  // Strings of little flags across the front.
  for (let i = 0; i < 16; i++) {
    const u = i / 15;
    s.add(new THREE.CircleGeometry(0.13, 3).rotateZ(-Math.PI / 2).translate(-wall / 2 + u * wall, h + 0.15 - Math.sin(u * Math.PI) * 0.35, front + 0.55), ['#d9862a', '#c9b23a', '#b0352a', '#3f7a52'][i % 4], 'canvas');
  }
  const board = nameBoard(s, name, h + 0.42, front + 0.56, Math.min(wall * 0.9, 5.2), '#7a1f18', '#f0d98a');
  if (board) extras.push(board);
}

function chapel(s: Site, rng: Rng, name: string, extras: THREE.Object3D[]) {
  const [w, d] = [s.w, s.d];
  if (w > 13 && d > 20) {
    church(s, { tower: Math.min(17, d * 0.55), spire: 6, wall: rng.pick(['#e9e4d6', '#dfe3e6', '#e6d9bd']), nave: 7.5 });
    return;
  }
  // Parish church in a street: tall white front with a cross, pointed windows, tiled roof.
  const wall = rng.pick(['#e9e4d6', '#dbe3e8', '#ead9b8', '#e3cfc4']);
  const trim = rng.pick(['#3f6f94', '#a8523c', '#fffdf6']);
  const [bw, bd] = [Math.min(w, 13), Math.min(d, 24)];
  const h = THREE.MathUtils.clamp(bw * 0.62, 3.6, 7);
  const z = d / 2 - bd / 2 - 0.5;
  const f = d / 2 - 0.5;
  s.box(bw, h, bd - 1, 0, 0, z - 0.4, wall, 'flat', [0.86, 1]).gable(bw + 0.7, bw * 0.36, bd - 0.6, 0, h, z - 0.4, '#a4553b').solid(bw, bd, 0, z, h + 2);
  // Stepped front, higher than the roof.
  const top = h + bw * 0.5;
  s.box(bw + 0.3, h + 0.5, 0.45, 0, 0, f - 0.25, wall).box(bw * 0.62, top - h, 0.45, 0, h + 0.4, f - 0.25, wall).box(bw * 0.3, bw * 0.24, 0.45, 0, top + 0.3, f - 0.25, wall);
  for (const [y, k] of [[h + 0.45, 1.06], [top + 0.3, 0.68], [top + 0.3 + bw * 0.24, 0.36]] as const) s.box(bw * k, 0.16, 0.62, 0, y, f - 0.25, trim);
  for (const x of [-bw / 2, bw / 2]) s.box(0.5, h + 1.6, 0.6, x, 0, f - 0.25, trim).add(new THREE.ConeGeometry(0.36, 1.1, 4).rotateY(Math.PI / 4).translate(x, h + 2.1, f - 0.25), trim);
  const cy = top + 0.4 + bw * 0.24;
  s.box(0.14, 1.7, 0.12, 0, cy, f - 0.25, '#f4f1e6', 'smooth').box(0.9, 0.14, 0.12, 0, cy + 1.05, f - 0.25, '#f4f1e6', 'smooth');
  s.add(new THREE.ShapeGeometry(archShape(Math.min(2.2, bw * 0.26), Math.min(3.4, h * 0.72), true), 1).translate(0, 0.1, f + 0.03), '#4a2f1f', 'window');
  s.add(new THREE.CircleGeometry(bw * 0.09, 24).translate(0, h + bw * 0.12, f + 0.04), '#6a3f63', 'window').add(new THREE.TorusGeometry(bw * 0.09, 0.07, 8, 26).translate(0, h + bw * 0.12, f + 0.04), trim, 'smooth');
  for (const x of [-bw * 0.32, bw * 0.32]) s.add(new THREE.ShapeGeometry(archShape(0.8, h * 0.5, true), 1).translate(x, h * 0.22, f + 0.03), '#33506b', 'window');
  const n = Math.max(1, Math.floor(bd / 3.4));
  for (let i = 0; i < n; i++) for (const k of [-1, 1]) s.add(new THREE.ShapeGeometry(archShape(0.9, h * 0.55, true), 1), '#33506b', 'window', new THREE.Matrix4().makeRotationY((k * Math.PI) / 2).setPosition(k * (bw / 2 + 0.04), h * 0.2, z - bd / 2 + 1.6 + i * 3.3));
  // Our Lady in a glass case by the door.
  const px = bw / 2 - 0.9;
  s.box(0.7, 0.9, 0.6, px, 0, f + 0.55, '#d8cfb8', 'concrete').add(deity(1, 0.95, ['#dfe6ee', '#4f7fae', '#e9dcc0'], 1), null, 'statue', new THREE.Matrix4().makeTranslation(px, 0.9, f + 0.55)).box(0.62, 1.05, 0.5, px, 0.9, f + 0.55, '#cfdde2', 'clear').solid(0.7, 0.6, px, f + 0.55, 1.8);
  const board = nameBoard(s, name, h * 0.8, f + 0.08, Math.min(bw * 0.8, 6), '#1f3f6a', '#f4f1e6');
  if (board) extras.push(board);
}

function mosque(s: Site, rng: Rng, name: string, extras: THREE.Object3D[]) {
  const [w, d] = [Math.min(s.w, 22), Math.min(s.d, 22)];
  const wall = rng.pick(['#e6e8df', '#dfe8df', '#ece6d4']);
  const green = rng.pick(['#2f7a55', '#3d8a6a', '#2b6a5a']);
  const h = w > 9 ? 7.2 : 4.2;
  const z = s.d / 2 - d / 2;
  const f = s.d / 2 - 0.3;
  s.box(w, h, d - 0.6, 0, 0, z - 0.3, wall, 'flat', [0.86, 1]).solid(w, d - 0.6, 0, z - 0.3, h);
  const floors = h > 5 ? 2 : 1;
  const n = Math.max(3, Math.round(w / 2.6) | 1);
  const bay = w / n;
  for (let k = 0; k < floors; k++) {
    const y = k * 3.5;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * bay;
      s.add(new THREE.ShapeGeometry(archShape(bay * 0.62, 2.7, true), 1).translate(x, y + 0.25, f + 0.03 - 0.3), k || i !== (n - 1) / 2 ? '#33564c' : '#3a2a1c', 'window');
      s.box(0.22, 3.2, 0.3, x - bay / 2, y, f - 0.18, green);
    }
    s.box(w + 0.5, 0.22, 0.9, 0, y + 3.3, f - 0.2, '#f6f5ee');
  }
  // Parapet of pointed merlons.
  for (let x = -w / 2 + 0.3; x < w / 2; x += 0.62) s.add(new THREE.ConeGeometry(0.26, 0.6, 4).rotateY(Math.PI / 4).scale(1, 1, 0.5).translate(x, h + 0.3, f - 0.35), wall);
  const r = Math.min(3.4, w * 0.2);
  s.dome(0, h, z, r, green, { onion: 0.55, drum: 0.5, gold: '#d9a93a' });
  const high = h + (w > 9 ? 9 : 4.5);
  for (const q of [-1, 1]) {
    const x = q * (w / 2 - 0.5);
    s.add(cylAt(0.42, 0.55, high, x, 0, f - 0.5, 12), wall, 'smooth', undefined, [0.85, 1]);
    for (const y of [h + 0.4, high * 0.8]) s.add(cylAt(0.85, 0.5, 0.35, x, y, f - 0.5, 12), '#f6f5ee', 'smooth').add(cylAt(0.85, 0.85, 0.5, x, y + 0.35, f - 0.5, 12), green, 'smooth');
    s.dome(x, high, f - 0.5, 0.6, green, { onion: 0.6, drum: 0.3, gold: '#d9a93a' });
    // Horns for the call to prayer.
    s.add(new THREE.ConeGeometry(0.2, 0.45, 12, 1, true).rotateX(-Math.PI / 2).translate(x, high * 0.8 + 1.1, f + 0.15), '#c9ccce', 'metal');
  }
  const board = nameBoard(s, name, floors === 2 ? 3.38 : 3.4, f + 0.3, Math.min(w * 0.7, 6), '#f6f1d8', '#1f5a42');
  if (board) extras.push(board);
}

/** Petrol station: a flat lit canopy on four columns, pumps on their islands, air and water, the price board by the kerb. */
function fuel(s: Site, _rng: Rng, name: string, extras: THREE.Object3D[]) {
  const [band, ink] = /shell/i.test(name) ? ['#c9a11f', '#a3241c'] : /ioc|indian/i.test(name) ? ['#c4551c', '#ffffff'] : /bharat|bp/i.test(name) ? ['#1f4f94', '#f2d34a'] : ['#1f3f86', '#ffffff'];
  const [w, d] = [s.w, s.d];
  s.box(w + 6, 0.07, d + 5, 0, 0, 0, '#a9a498', 'concrete');
  s.box(w, 0.75, d, 0, 4.9, 0, '#eceeec', 'smooth').box(w + 0.06, 0.34, d + 0.06, 0, 5.1, 0, band, 'smooth').box(w - 0.4, 0.03, d - 0.4, 0, 4.86, 0, '#dfe2e2', 'smooth');
  for (const x of [-w * 0.3, 0, w * 0.3]) for (const z of [-d * 0.22, d * 0.22]) s.box(1.1, 0.03, 0.5, x, 4.83, z, '#f2f6ff', 'lamp');
  for (const x of [-w * 0.27, w * 0.27]) {
    s.box(1.1, 0.2, d * 0.72, x, 0.05, 0, '#d8d4c8', 'concrete');
    for (const z of [-d * 0.3, d * 0.3]) s.box(0.42, 4.7, 0.42, x, 0.2, z, '#eceeec', 'smooth').box(0.45, 0.8, 0.45, x, 0.7, z, band, 'smooth').solid(0.5, 0.5, x, z, 4.9);
    for (const z of [-1.1, 1.1]) {
      s.box(0.55, 1.75, 0.95, x, 0.25, z, '#e9ebea', 'smooth').box(0.57, 0.35, 0.97, x, 1.66, z, band, 'smooth').solid(0.6, 1, x, z, 2);
      for (const q of [-1, 1]) {
        s.box(0.02, 0.32, 0.6, x + q * 0.285, 1.2, z, '#1b2226', 'window');
        s.add(limb(V(x + q * 0.3, 1.0, z - 0.35), V(x + q * 0.42, 0.5, z - 0.1), 0.016, 0.016, 6), '#17181a', 'rubber').add(limb(V(x + q * 0.42, 0.5, z - 0.1), V(x + q * 0.31, 1.1, z + 0.32), 0.016, 0.016, 6), '#17181a', 'rubber').box(0.07, 0.2, 0.06, x + q * 0.31, 1.0, z + 0.34, band, 'smooth');
      }
    }
    s.box(0.24, 0.5, 0.24, x, 0.25, 2.5, '#a8281f', 'smooth');
  }
  // Price board.
  s.box(0.16, 5.4, 0.16, w / 2 + 2, 0, d / 2 + 1, '#8d9296', 'metal').box(1.7, 2.9, 0.2, w / 2 + 2, 2.6, d / 2 + 1, band, 'smooth').solid(0.4, 0.4, w / 2 + 2, d / 2 + 1, 5);
  for (let i = 0; i < 3; i++) s.box(1.3, 0.42, 0.24, w / 2 + 2, 2.85 + i * 0.6, d / 2 + 1, '#f2f3ef', 'smooth');
  const board = nameBoard(s, name.length < 4 ? `${name} Petrol` : name, 5.02, d / 2 + 0.05, 5, ink, band);
  if (board) extras.push(board);
}

const MAKE = { temple, church: chapel, mosque, fuel };

/** Every temple, church, mosque and petrol station the map knows, on its own plot and facing its own street. They come up as one gets near. */
export class Worship {
  readonly group = new THREE.Group();
  private all: Place[] = [];
  private built = new Map<Place, THREE.Group>();
  private at = new THREE.Vector2(Infinity, Infinity);
  private queue: Place[] = [];

  constructor(private materials: Materials, private colliders: Colliders) {
    this.group.name = 'worship';
  }

  async load() {
    try {
      this.all = (await (await fetch(mapUrl('worship.json'))).json()) as Place[];
    } catch {
      this.all = [];
    }
  }

  get count() {
    return this.built.size;
  }

  private raise(p: Place) {
    const [kind, x, z, turn, w, d, name] = p;
    const b = new MeshBuilder();
    const s = new Site(b, this.colliders, { id: kind, name, icon: '', x, z, long: w, short: d, angle: -turn } as Landmark, [Math.sin(turn), Math.cos(turn)]);
    const extras: THREE.Object3D[] = [];
    MAKE[kind](s, s.rng, name, extras);
    const g = b.build(this.materials);
    for (const e of extras) if (e) g.add(e);
    this.group.add(g);
    this.built.set(p, g);
  }

  /** Builds at most `limit` places within reach. */
  update(x: number, z: number, limit = 1, reach = 330) {
    if (Math.hypot(x - this.at.x, z - this.at.y) > 25) {
      this.at.set(x, z);
      const d = (p: Place) => Math.hypot(p[1] - x, p[2] - z);
      this.queue = this.all.filter((p) => !this.built.has(p) && d(p) < reach).sort((a, b) => d(a) - d(b));
      for (const [p, g] of this.built) g.visible = d(p) < 700;
    }
    while (limit-- > 0 && this.queue.length) this.raise(this.queue.shift()!);
  }

  /** Where people come to pray, busiest at the hours each faith keeps. */
  *stands(x: number, z: number, reach: number, hour: number) {
    for (const p of this.built.keys()) {
      const [kind, px, pz, turn, , d] = p;
      if (Math.hypot(px - x, pz - z) > reach) continue;
      if (kind === 'fuel') {
        if (hour > 5.5 && hour < 23) yield { id: `fuel${px}:${pz}`, x: px, z: pz, turn, kind: 'pump' };
        continue;
      }
      const busy = kind === 'temple' ? (hour > 5.8 && hour < 11.5) || (hour > 16.5 && hour < 20.8) : kind === 'church' ? (hour > 6 && hour < 9.5) || (hour > 17 && hour < 20) : [5.3, 12.7, 15.7, 18.2, 19.6].some((h) => Math.abs(hour - h) < 0.7);
      if (busy) yield { id: `${kind}${px}:${pz}`, x: px + Math.sin(turn) * (d / 2), z: pz + Math.cos(turn) * (d / 2), turn, kind: 'worship' };
    }
  }
}
