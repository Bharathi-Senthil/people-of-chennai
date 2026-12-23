import * as THREE from 'three';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt, limb } from './builder';
import type { Colliders } from './colliders';
import { floors } from './floors';
import { glass, lettering, sheet, walls, type Part, type Site, type Wall } from './towers';

/** The check-in hall: x along the front, z out towards the road (0 at the glass), and its size. */
export interface Hall {
  m: THREE.Matrix4;
  w: number;
  d: number;
  /** Where sightseers board. */
  gate: THREE.Vector3;
}
export let hall: Hall | null = null;

const H = 15;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* --------------------------------------------------------------------------------------------------- flight boards */

const boards = (['Departures', 'Arrivals'] as const).map((title) => {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 576;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return { title, canvas, map, material: new THREE.MeshStandardMaterial({ map, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.75, roughness: 0.3 }) };
});

export interface Row {
  airline: string;
  city: string;
  time: string;
  gate: string;
  note: string;
}

export function showFlights(rows: [Row[], Row[]]) {
  boards.forEach((b, k) => {
    const g = b.canvas.getContext('2d')!;
    g.fillStyle = '#0b1420';
    g.fillRect(0, 0, 1024, 576);
    g.fillStyle = '#ffb52e';
    g.font = '700 44px "DM Sans Variable", system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(b.title, 28, 42);
    g.fillStyle = '#8fa6bd';
    g.font = '500 24px "DM Sans Variable", system-ui, sans-serif';
    for (const [t, x] of [['Time', 28], [k ? 'From' : 'To', 150], ['Airline', 450], [k ? 'Belt' : 'Gate', 720], ['Status', 820]] as const) g.fillText(t, x, 92);
    rows[k].slice(0, 8).forEach((r, i) => {
      const y = 140 + i * 54;
      if (i % 2 === 0) {
        g.fillStyle = 'rgba(255,255,255,0.05)';
        g.fillRect(14, y - 26, 996, 52);
      }
      g.font = '600 31px "DM Sans Variable", system-ui, sans-serif';
      g.fillStyle = '#f3f6f9';
      g.fillText(r.time, 28, y);
      g.fillText(r.city, 150, y, 285);
      g.fillStyle = '#c3d2e0';
      g.fillText(r.airline, 450, y, 255);
      g.fillStyle = '#ffb52e';
      g.fillText(r.gate, 720, y);
      g.fillStyle = /Boarding|Landed|Last/.test(r.note) ? '#6fe08a' : '#f3f6f9';
      g.fillText(r.note, 820, y, 190);
    });
    b.map.needsUpdate = true;
  });
}

/* -------------------------------------------------------------------------------------------------------- terminals */

/** The three terminals on their mapped outlines: glass under a long curved roof on the town side, plain cladding towards the apron, and in Terminal 1 a hall one can walk into. */
export function terminals(b: MeshBuilder, c: Colliders, s: Site & { names?: string[] }, extras: THREE.Object3D[]) {
  s.parts.forEach((p, i) => {
    const name = s.names?.[i] ?? '';
    const ws = walls(p, 1);
    // The road side looks south-south-east, away from the runways.
    const town = (w: Wall) => w.nx * 0.35 + w.nz * 0.94;
    const front = ws.filter((w) => town(w) > 0.8).reduce((a, w) => (!a || w.len > a.len ? w : a), null as Wall | null);
    const open = /Terminal 1/.test(name) && front && front.len > 60 ? front : null;
    for (const w of ws) {
      const L = w.len / 2;
      const f = town(w);
      if (w === open) continue;
      if (f > 0.2 || w.len < 9) {
        glass(b, w, -L, L, 0.4, H, '#bfe0ea', 0.05, 3.6, 3);
        b.add(boxAt(w.len, 0.5, 0.3, 0, 0, 0.1), '#8b8f92', 'concrete', w.m);
        for (let x = -L + 3; x < L; x += 9) b.add(boxAt(0.4, H, 0.5, x, 0, 0.3), '#e7eaeb', 'smooth', w.m);
      } else {
        b.add(boxAt(w.len, H, 0.3, 0, 0, 0), '#d9dcdc', 'flat', w.m);
        for (const y of [4.6, 9.8]) glass(b, w, -L + 0.5, L - 0.5, y, y + 2.6, '#9fc4d2', 0.2, 2.6, 3);
        for (let x = -L + 4; x < L; x += 8) b.add(boxAt(0.3, H, 0.24, x, 0, 0.25), '#b9bfc1', 'smooth', w.m);
      }
    }
    roof(b, p);
    if (front) {
      canopy(b, c, front, extras, /International/.test(name) ? 'Terminal 2 · International' : name.replace(' (Domestic)', ' · Domestic'));
      if (open) {
        const n = lettering('CHENNAI INTERNATIONAL AIRPORT', 62, 3.1, '#1d3f73');
        n.applyMatrix4(front.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, H + 3.4, 2)));
        extras.push(n);
        checkIn(b, front, extras);
      }
    }
    solid(c, p, open);
  });
}

/** Something to bump into: the whole outline, less the hall when there is one. */
function solid(c: Colliders, p: Part, open: Wall | null) {
  let pts = p.shape.map(([x, z]) => new THREE.Vector2(p.x + x, p.z + z));
  if (!open || !hall) {
    c.addShape(new Float32Array(pts.flatMap((q) => [q.x, q.y])), H + 2);
    return;
  }
  if (THREE.ShapeUtils.area(pts) < 0) pts = pts.reverse();
  const { w, d, m } = hall;
  const at = (x: number, z: number) => {
    const q = V(x, 0, z).applyMatrix4(m);
    return new THREE.Vector2(q.x, q.z);
  };
  const [a, e] = [at(w / 2, 0), at(-w / 2, 0)];
  // Cut a notch into the edge the hall's front lies on.
  let best = 0;
  let near = Infinity;
  pts.forEach((q, i) => {
    const r = pts[(i + 1) % pts.length];
    const mid = a.clone().add(e).multiplyScalar(0.5);
    const u = r.clone().sub(q);
    const t = THREE.MathUtils.clamp(mid.clone().sub(q).dot(u) / u.lengthSq(), 0, 1);
    const dist = mid.distanceTo(q.clone().addScaledVector(u, t));
    if (dist < near && u.length() > w * 0.6) [near, best] = [dist, i];
  });
  const first = pts[best].distanceTo(a) < pts[best].distanceTo(e) ? [a, at(w / 2, -d), at(-w / 2, -d), e] : [e, at(-w / 2, -d), at(w / 2, -d), a];
  pts.splice(best + 1, 0, ...first);
  c.addShape(new Float32Array(pts.flatMap((q) => [q.x, q.y])), H + 2);
  // Glass front with three ways in.
  const doors = [-w * 0.3, 0, w * 0.3];
  let x0 = -w / 2;
  for (const x1 of [...doors.map((x) => x - 2.6), w / 2]) {
    const [p0, p1, p2, p3] = [at(x0, 0.2), at(x1, 0.2), at(x1, -0.2), at(x0, -0.2)];
    c.addShape(new Float32Array([p0, p1, p2, p3].flatMap((q) => [q.x, q.y])), 4);
    x0 = x1 + 5.2;
  }
}

/** Long wave of white steel over the whole building. */
function roof(b: MeshBuilder, p: Part) {
  const m = new THREE.Matrix4().makeRotationY(-p.angle).setPosition(p.x, 0, p.z);
  const [l, w] = [p.long + 8, p.short + 14];
  const wave = (u: number, v: number) => H + 1.2 + Math.sin(v * Math.PI) * 3.6 + Math.sin(u * Math.PI * Math.max(2, Math.round(l / 34)) * 2) * 0.55;
  sheet(b, m, Math.max(12, Math.round(l / 3)), 14, (u, v) => [(u - 0.5) * l, wave(u, v), (v - 0.5) * w], '#e9ecec', 'metal');
  b.add(new THREE.ShapeGeometry(new THREE.Shape(p.shape.map(([x, z]) => new THREE.Vector2(p.x + x, -(p.z + z))))).rotateX(-Math.PI / 2).translate(0, H, 0), '#c9ccca', 'roof');
}

/** The kerb: a deep canopy on forked columns, its sign, kerb lane markings, trolleys. */
function canopy(b: MeshBuilder, c: Colliders, w: Wall, extras: THREE.Object3D[], text: string) {
  const L = Math.min(w.len / 2, 95);
  const rng = new Rng(Math.round(w.len * 10));
  b.add(boxAt(L * 2, 0.16, 15, 0, 0, 7.5), '#b9b4a8', 'paving', w.m);
  sheet(b, w.m, Math.round(L / 2), 6, (u, v) => [(u - 0.5) * L * 2, 7.2 + v * 2.1 + Math.sin(u * Math.PI * Math.round(L / 8)) * 0.35, v * 17], '#e4e8e9', 'metal');
  for (let x = -L + 8; x <= L - 7; x += 15) {
    b.add(cylAt(0.28, 0.34, 4.6, x, 0.1, 11.4, 14), '#dfe3e4', 'smooth', w.m);
    for (const q of [-3.4, 3.4]) for (const z of [7.4, 15]) b.add(limb(V(x, 4.6, 11.4), V(x + q, z > 10 ? 8.7 : 7.9, z), 0.17, 0.09, 8), '#dfe3e4', 'smooth', w.m);
    const q = V(x, 0, 11.4).applyMatrix4(w.m);
    c.addCentered(q.x, q.z, 0.7, 0.7, 7);
    b.add(boxAt(1.6, 0.07, 0.3, x + 7.5, 7.7, 6), '#fff4dc', 'lamp', w.m).add(boxAt(1.6, 0.07, 0.3, x + 7.5, 8.2, 12), '#fff4dc', 'lamp', w.m);
    if (rng.next() < 0.6) for (let i = 0; i < 7; i++) trolley(b, w.m, x + 3.4 + i * 0.32, 1.6, 0.16);
    b.add(boxAt(2.4, 0.09, 0.6, x + 8, 0.6, 2.2), '#7d868c', 'metal', w.m).add(boxAt(0.12, 0.44, 0.5, x + 7.1, 0.16, 2.2), '#5b6167', 'metal', w.m).add(boxAt(0.12, 0.44, 0.5, x + 8.9, 0.16, 2.2), '#5b6167', 'metal', w.m);
  }
  const s = lettering(text, Math.min(26, text.length * 0.95), 1.5, '#ffffff', '#1d3f73');
  s.applyMatrix4(w.m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 8.3, 17.1)));
  extras.push(s);
}

function trolley(b: MeshBuilder, m: THREE.Matrix4, x: number, z: number, y: number) {
  b.add(boxAt(0.05, 0.05, 0.95, x - 0.24, y + 0.22, z), '#b9bfc3', 'metal', m).add(boxAt(0.05, 0.05, 0.95, x + 0.24, y + 0.22, z), '#b9bfc3', 'metal', m).add(boxAt(0.52, 0.04, 0.05, x, y + 0.98, z - 0.5), '#2b6cb0', 'smooth', m);
  for (const q of [-0.24, 0.24]) b.add(limb(V(x + q, y + 0.24, z - 0.45), V(x + q, y + 1, z - 0.5), 0.016, 0.016, 5), '#b9bfc3', 'metal', m);
}

/** Inside Terminal 1: polished floor, check-in islands, flight boards, seats, a coffee counter and the security gates. */
function checkIn(b: MeshBuilder, w: Wall, extras: THREE.Object3D[]) {
  const W = Math.min(w.len - 12, 92);
  const D = 27;
  const m = w.m;
  hall = { m, w: W, d: D, gate: V(-W * 0.36, 0, -D + 3.2) };
  floors.add(m, -W / 2, W / 2, -D, 15, 0.16);
  const flat = (x0: number, x1: number, y: number, z0: number, z1: number, color: string, key: 'smooth' | 'lamp', up = true) => {
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(up ? -Math.PI / 2 : Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
    b.add(g, color, key, m);
  };
  // Granite in two greys with a dark border.
  const nx = Math.round(W / 1.8);
  for (let i = 0; i < nx; i++) for (let k = 0; k < 15; k++) {
    const [x, z] = [-W / 2 + ((i + 0.5) * W) / nx, -D + ((k + 0.5) * D) / 15];
    const edge = k === 0 || k === 14 || i % 12 === 0;
    b.add(new THREE.PlaneGeometry(W / nx - 0.015, D / 15 - 0.015).rotateX(-Math.PI / 2).translate(x, 0.155, z), edge ? '#6d655a' : (i * 7 + k * 5) % 11 < 6 ? '#b8ae9b' : '#aca290', 'polished', m);
  }
  flat(-W / 2, W / 2, 0.15, -D, 0.2, '#7d776c', 'smooth');
  const top = 9.4;
  // Lit from below by a bright floor, so it glows a little itself.
  flat(-W / 2, W / 2, top, -D, 0, '#85837c', 'lamp', false);
  for (let x = -W / 2 + 4; x < W / 2; x += 8) for (let z = -D + 4; z < -1; z += 6.5) b.add(boxAt(3.4, 0.05, 0.5, x, top - 0.08, z), '#fff6e4', 'lamp', m);
  // Walls inside, and the glass front between its doors.
  b.add(boxAt(W, top, 0.2, 0, 0, -D - 0.1), '#e4e0d4', 'smooth', m);
  for (const q of [-1, 1]) b.add(boxAt(0.2, top, D, q * (W / 2 + 0.1), 0, -D / 2), '#dcd8cc', 'smooth', m);
  for (const [x0, x1] of [[-w.len / 2, -W / 2], [W / 2, w.len / 2]]) glass(b, w, x0, x1, 0.4, H, '#bfe0ea', 0.05, 3.6, 3);
  glass(b, w, -W / 2, W / 2, top, H, '#bfe0ea', 0.05, 3.6, 3);
  const doors = [-W * 0.3, 0, W * 0.3];
  let x0 = -W / 2;
  for (const x1 of [...doors.map((x) => x - 2.6), W / 2]) {
    b.add(boxAt(x1 - x0, top - 0.1, 0.04, (x0 + x1) / 2, 0.1, 0), '#a9c4cc', 'clear', m);
    for (let x = x0; x <= x1 + 0.01; x += (x1 - x0) / Math.max(1, Math.round((x1 - x0) / 3))) b.add(boxAt(0.14, top, 0.22, x, 0, 0), '#cfd4d6', 'smooth', m);
    x0 = x1 + 5.2;
  }
  doors.forEach((x, i) => {
    b.add(boxAt(5.4, 0.5, 0.5, x, 3.4, 0), '#cfd4d6', 'smooth', m).add(boxAt(5.2, top - 4, 0.04, x, 3.9, 0), '#a9c4cc', 'clear', m);
    for (const q of [-1, 1]) b.add(boxAt(1.2, 3.1, 0.03, x + q * 1.95, 0.2, -0.12), '#a9c4cc', 'clear', m);
    const n = lettering(`Gate ${i + 1}`, 2.4, 0.46, '#17181a', '#ffc61a');
    n.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(x, 3.66, 0.28)));
    extras.push(n);
  });
  // Check-in islands, each counter with its desk, belt and lit header.
  const rng = new Rng(5);
  const airlines: Array<[string, string]> = [['IndiGo', '#1d2a6b'], ['Air India', '#8c1a35'], ['Akasa Air', '#5a2d82'], ['Air India Express', '#c94612']];
  airlines.forEach(([name, color], k) => {
    const cx = -W / 2 + (W * (k + 1.25)) / 5.4 + 4;
    const cz = -D + 5.6;
    for (let i = 0; i < 4; i++) {
      const x = cx - 5.4 + i * 3.6;
      b.add(boxAt(1.7, 1.12, 0.7, x, 0.15, cz), '#c9b48c', 'smooth', m).add(boxAt(1.8, 0.05, 0.85, x, 1.27, cz), '#3a3d40', 'smooth', m).add(boxAt(1.72, 0.5, 0.02, x, 0.35, cz + 0.36), color, 'smooth', m);
      b.add(boxAt(0.46, 0.34, 0.05, x - 0.3, 1.42, cz - 0.1), '#17181a', 'smooth', m);
      b.add(boxAt(1.0, 0.42, 3.0, x + 1.45, 0.15, cz - 1), '#8d9499', 'metal', m).add(boxAt(0.86, 0.02, 2.9, x + 1.45, 0.575, cz - 1), '#1c1d1f', 'rubber', m);
      if (rng.next() < 0.6) b.add(boxAt(0.46, 0.68, 0.3, x + 1.45, 0.6, cz - 0.4), rng.pick(['#2b2d33', '#7a2f2a', '#33507a', '#8a7a5a']), 'canvas', m);
    }
    b.add(boxAt(15, 0.9, 0.3, cx, 3.1, cz - 0.4), color, 'smooth', m);
    for (const q of [-7, 7]) b.add(boxAt(0.12, top - 4, 0.12, cx + q, 4, cz - 0.4), '#cfd4d6', 'metal', m);
    const n = lettering(name, 7, 0.72, '#ffffff', color);
    n.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(cx, 3.55, cz - 0.23)));
    extras.push(n);
    // Queue tapes.
    for (let i = 0; i < 5; i++) for (const z of [cz + 2.2, cz + 4]) {
      const x = cx - 5.4 + i * 2.7;
      b.add(cylAt(0.03, 0.03, 0.95, x, 0.15, z, 8), '#8d9499', 'chrome', m).add(cylAt(0.16, 0.17, 0.03, x, 0.15, z, 12), '#8d9499', 'metal', m);
      if (i) b.add(boxAt(2.7, 0.05, 0.01, x - 1.35, 1.0, z), color, 'smooth', m);
    }
  });
  // Rows of seats near the glass.
  for (let k = -3; k <= 3; k++) {
    if (Math.abs(k * 11 % (W * 0.3)) < 2) continue;
    for (const q of [-1, 1]) for (let i = 0; i < 5; i++) {
      const [x, z] = [k * 11 - 1.4 + i * 0.62, -7.5 + q * 0.42];
      b.add(boxAt(0.54, 0.05, 0.48, x, 0.56, z), '#24384d', 'canvas', m).add(boxAt(0.54, 0.5, 0.05, x, 0.6, -7.5 + q * 0.16), '#24384d', 'canvas', m);
    }
    b.add(boxAt(3.2, 0.08, 0.12, k * 11 - 0.15, 0.46, -7.5), '#a9afb3', 'metal', m);
    for (const q of [-1.3, 1.1]) b.add(boxAt(0.08, 0.34, 0.9, k * 11 + q, 0.15, -7.5), '#a9afb3', 'metal', m);
  }
  // Flight boards hang over the middle.
  for (const [i, x] of [-7.6, 7.6].entries()) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.6), boards[i].material);
    q.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(x, 5.5, -11.8)));
    const r = q.clone();
    r.applyMatrix4(new THREE.Matrix4());
    b.add(boxAt(6.7, 3.9, 0.2, x, 3.55, -11.94), '#17181a', 'smooth', m);
    for (const p of [-2.6, 2.6]) b.add(boxAt(0.08, top - 7.4, 0.08, x + p, 7.4, -11.94), '#8d9499', 'metal', m);
    extras.push(q);
  }
  // Coffee and snacks.
  const kx = W / 2 - 7;
  b.add(boxAt(7, 1.1, 1, kx, 0.15, -10), '#5a3a26', 'smooth', m).add(boxAt(7.2, 0.06, 1.15, kx, 1.25, -10), '#d8cfbd', 'smooth', m).add(boxAt(7.4, 0.8, 0.3, kx, 2.9, -11.4), '#3a2418', 'smooth', m).add(boxAt(7, 2.6, 0.15, kx, 0.15, -12.6), '#6b4a33', 'smooth', m);
  for (let i = 0; i < 12; i++) b.add(cylAt(0.045, 0.034, 0.12, kx - 2.8 + i * 0.16, 1.31, -9.8, 9), '#efe9dc', 'smooth', m);
  for (let i = 0; i < 16; i++) b.add(boxAt(0.22, 0.3, 0.16, kx - 3 + (i % 8) * 0.8, 1.3 + Math.floor(i / 8) * 0.55, -12.4), rng.pick(['#a63a2c', '#c08a2e', '#3d6a4c', '#c9c2b0']), 'smooth', m);
  const coffee = lettering('Degree Coffee', 4.4, 0.6, '#ffdf9e', '#3a2418');
  coffee.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(kx, 3.3, -11.23)));
  extras.push(coffee);
  // Security: arches one walks up to.
  const g = hall.gate;
  for (let i = 0; i < 3; i++) {
    const x = g.x - 2.6 + i * 2.6;
    for (const q of [-0.5, 0.5]) b.add(boxAt(0.14, 2.2, 0.6, x + q, 0.15, -D + 1.6), '#c3c8ca', 'smooth', m);
    b.add(boxAt(1.14, 0.2, 0.6, x, 2.3, -D + 1.6), '#c3c8ca', 'smooth', m).add(boxAt(0.5, 0.07, 0.02, x, 2.37, -D + 1.92), '#5fe08a', 'lamp', m);
  }
  const sec = lettering('Security · All gates', 6.4, 0.62, '#17181a', '#ffc61a');
  sec.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(g.x, 3.3, -D + 1.7)));
  extras.push(sec);
}

/** Where travellers stand about, for the people in the hall and at the kerb. */
export function* travellers(x: number, z: number, reach: number) {
  if (!hall) return;
  const { m, w, d } = hall;
  const p = new THREE.Vector3();
  const t = Math.atan2(m.elements[8], m.elements[10]);
  const spots: Array<[number, number, number, string]> = [];
  for (let k = 0; k < 4; k++) for (const i of [0, 2]) spots.push([-w / 2 + (w * (k + 1.25)) / 5.4 + 4 - 5.4 + i * 3.6, -d + 5.6, 0, 'checkin']);
  for (let k = -3; k <= 3; k += 2) spots.push([k * 11, -7.5, 0, 'seats']);
  for (const q of [-0.42, -0.14, 0.14, 0.42]) spots.push([q * w, 5.2, 0, 'kerb']);
  spots.push([w / 2 - 7, -10, 0, 'counter'], [0, -8.2, Math.PI, 'reading']);
  for (const [a, c, turn, kind] of spots) {
    p.set(a, 0, c).applyMatrix4(m);
    if (Math.hypot(p.x - x, p.z - z) < reach) yield { id: `air${a.toFixed(0)}:${c.toFixed(0)}`, x: p.x, z: p.z, turn: t + turn, kind };
  }
}
