import * as THREE from 'three';
import { MeshBuilder, boxAt, limb } from '../world/builder';
import type { MatKey, Materials } from '../world/materials';

/**
 * Airliners one sees at Meenambakkam, lofted from published dimensions (length, span, height, cabin width). Nose at +z, wheels on
 * y = 0, origin under the nosewheel. Airlines are told apart by colour and plain lettering; no emblems.
 */
export type PlaneKind = 'a320' | 'b737' | 'b787' | 'atr';

interface Shape {
  length: number;
  span: number;
  height: number;
  /** Radius of the cabin, and how high its middle is off the ground. */
  r: number;
  y: number;
  /** Nose to nosewheel, nosewheel to main wheels. */
  nose: number;
  base: number;
  wing: { at: number; root: number; tip: number; sweep: number; rise: number; high?: boolean };
  engine: { x: number; r: number; len: number; prop?: boolean };
  fin: { root: number; tip: number; h: number };
  stab: { span: number; root: number; tip: number; top?: boolean };
  /** Length of the tapering nose and tail. */
  taper: [number, number];
}

export const PLANES: Record<PlaneKind, Shape> = {
  a320: { length: 37.6, span: 35.8, height: 11.8, r: 1.98, y: 3.55, nose: 5.1, base: 12.6, wing: { at: 12.2, root: 7.4, tip: 1.6, sweep: 7.6, rise: 1.6 }, engine: { x: 5.75, r: 1.12, len: 4.2 }, fin: { root: 6.0, tip: 2.1, h: 6.2 }, stab: { span: 12.5, root: 3.9, tip: 1.4 }, taper: [5.2, 12.5] },
  b737: { length: 39.5, span: 35.9, height: 12.3, r: 1.9, y: 3.35, nose: 4.0, base: 15.6, wing: { at: 13.4, root: 7.6, tip: 1.6, sweep: 7.6, rise: 2.0 }, engine: { x: 4.85, r: 1.0, len: 4.0 }, fin: { root: 6.4, tip: 2.0, h: 6.6 }, stab: { span: 14.3, root: 3.9, tip: 1.3 }, taper: [4.6, 13] },
  b787: { length: 62.8, span: 60.1, height: 17, r: 2.92, y: 5.2, nose: 6.6, base: 25.8, wing: { at: 21, root: 12.4, tip: 1.5, sweep: 14.6, rise: 4.6 }, engine: { x: 9.8, r: 1.78, len: 6.2 }, fin: { root: 9.2, tip: 3.1, h: 9.2 }, stab: { span: 19.8, root: 6.4, tip: 2.0 }, taper: [8.4, 21] },
  atr: { length: 27.2, span: 27.05, height: 7.65, r: 1.42, y: 2.35, nose: 2.4, base: 10.8, wing: { at: 11.0, root: 2.9, tip: 1.6, sweep: 0.4, rise: 0.1, high: true }, engine: { x: 4.05, r: 0.62, len: 4.6, prop: true }, fin: { root: 4.6, tip: 2.0, h: 4.1 }, stab: { span: 7.3, root: 2.2, tip: 1.2, top: true }, taper: [3.8, 9.5] },
};

export interface Livery {
  name: string;
  body: string;
  belly: string;
  /** Where belly paint begins, as a share of the cabin's radius below its middle. */
  line: number;
  tail: string;
  tail2: string;
  ink: string;
}

/** Airlines that serve Chennai, by their colours. */
export const LIVERIES: Record<string, Livery> = {
  indigo: { name: 'IndiGo', body: '#eceef0', belly: '#1d2a6b', line: 0.34, tail: '#1d2a6b', tail2: '#3f63b5', ink: '#1d2a6b' },
  airindia: { name: 'Air India', body: '#eeebe4', belly: '#9d1c33', line: 0.72, tail: '#8c1a35', tail2: '#c0922f', ink: '#a3182f' },
  express: { name: 'Air India Express', body: '#f0eeea', belly: '#e2581f', line: 0.66, tail: '#e2581f', tail2: '#127d80', ink: '#c94612' },
  akasa: { name: 'Akasa Air', body: '#f1efec', belly: '#f1efec', line: 2, tail: '#ee6a1b', tail2: '#5a2d82', ink: '#5a2d82' },
  spicejet: { name: 'SpiceJet', body: '#f2f0ee', belly: '#b81f24', line: 0.7, tail: '#b81f24', tail2: '#e08a1d', ink: '#b81f24' },
};

export const FLEET: Array<{ kind: PlaneKind; livery: keyof typeof LIVERIES; share: number }> = [
  { kind: 'a320', livery: 'indigo', share: 7 }, { kind: 'atr', livery: 'indigo', share: 3 }, { kind: 'a320', livery: 'airindia', share: 3 }, { kind: 'b787', livery: 'airindia', share: 1 },
  { kind: 'b737', livery: 'express', share: 2 }, { kind: 'b737', livery: 'akasa', share: 2 }, { kind: 'b737', livery: 'spicejet', share: 1 },
];

const C = new THREE.Color();

function grid(b: MeshBuilder, nu: number, nv: number, at: (u: number, v: number) => [number, number, number], color: string | ((u: number, v: number) => string), key: MatKey, flip = false) {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    pos.push(...at(i / nu, j / nv));
    C.set(typeof color === 'string' ? color : color(i / nu, j / nv));
    col.push(C.r, C.g, C.b);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const p = j * (nu + 1) + i;
    const q = p + nu + 1;
    if (!flip) idx.push(p, q, p + 1, p + 1, q, q + 1);
    else idx.push(p, p + 1, q, p + 1, q + 1, q);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, null, key);
}

/** Thickness of an aerofoil at a share of its chord. */
const foil = (t: number) => 5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1015 * t ** 4);

type Section = { x: number; y: number; z: number; chord: number; thick: number; up?: boolean };
/** A wing or fin through sections; each has its leading edge at (x, y, z). */
function blade(b: MeshBuilder, s: Section[], color: string | ((u: number, v: number) => string), key: MatKey = 'paint') {
  const n = 9;
  const around = (u: number): [number, number] => {
    // Round the section once: back along the top, forward underneath.
    const k = u * 2 * n;
    const t = k <= n ? (k / n) ** 1.7 : ((2 * n - k) / n) ** 1.7;
    return [t, k <= n ? 1 : -1];
  };
  const mirror = s[1].x < s[0].x;
  grid(b, 2 * n, s.length - 1, (u, v) => {
    const q = s[Math.round(v * (s.length - 1))];
    const [t, side] = around(u);
    const h = side * foil(t) * q.thick * q.chord * (side > 0 ? 1.15 : 0.85);
    return q.up ? [q.x + h, q.y, q.z - t * q.chord] : [q.x, q.y + h, q.z - t * q.chord];
  }, color, key, s[0].up ? true : mirror);
  const e = s[s.length - 1];
  grid(b, n, 1, (u, v) => {
    const h = (v ? 1 : -1) * foil(u) * e.thick * e.chord;
    return e.up ? [e.x + h, e.y, e.z - u * e.chord] : [e.x, e.y + h, e.z - u * e.chord];
  }, typeof color === 'string' ? color : color(0, 1), key, e.up ? false : !mirror);
}

/** Builds one airliner. `gear` holds the wheels, which go up after take-off. */
export function airliner(kind: PlaneKind, l: Livery) {
  const s = PLANES[kind];
  const b = new MeshBuilder();
  const gear = new MeshBuilder();
  const L = s.length;
  const z0 = s.nose; // tip of the nose, ahead of the nosewheel
  const [nt, tt] = s.taper;
  /** Radius and height of the hull's middle, `d` metres behind the nose. */
  const hull = (d: number): [number, number] => {
    if (d < nt) {
      const t = d / nt;
      return [s.r * Math.max(0.02, Math.sin((Math.min(1, t) * Math.PI) / 2) ** (s.engine.prop ? 0.6 : 0.52)), s.y - s.r * (s.engine.prop ? 0.3 : 0.24) * (1 - t) ** 1.6];
    }
    if (d > L - tt) {
      const t = (d - (L - tt)) / tt;
      return [s.r * Math.max(0.07, 1 - t ** 1.75 * 0.94), s.y + s.r * 0.72 * t ** 1.8];
    }
    return [s.r, s.y];
  };
  const at = (d: number, a: number, lift = 0): [number, number, number] => {
    const [r, y] = hull(d);
    return [Math.sin(a) * (r + lift), y + Math.cos(a) * (r + lift), z0 - d];
  };
  // Two rings of corners a hair apart where the belly's paint begins, so that its edge is sharp.
  const edge = l.line < 1 ? Math.acos(-l.line) : null;
  const angles = [...Array.from({ length: 33 }, (_, i) => (i / 32) * Math.PI * 2), ...(edge ? [edge - 0.003, edge + 0.003, Math.PI * 2 - edge - 0.003, Math.PI * 2 - edge + 0.003] : [])].sort((a, b) => a - b);
  const seg = angles.length - 1;
  const angle = (u: number) => angles[Math.round(u * seg)];
  const rings = 46;
  const along = (v: number) => {
    // More rings where the hull curves.
    const n = 0.36;
    const t = 0.36;
    return v < n ? nt * (v / n) ** 1.8 : v > 1 - t ? L - tt * (1 - (v - 1 + t) / t) : nt + ((L - tt - nt) * (v - n)) / (1 - n - t);
  };
  grid(b, seg, rings, (u, v) => at(along(v), angle(u)), (u, v) => {
    const d = along(v);
    const low = -Math.cos(angle(u));
    if (d > L - tt * 0.5 && l.belly !== l.body && l.name === 'IndiGo') return l.belly;
    return low > l.line ? l.belly : l.body;
  }, 'paint', true);
  /** A piece of the skin, slightly raised. Angles from the top, + to the left. */
  const patch = (d0: number, d1: number, a0: number, a1: number, color: string, key: MatKey, lift = 0.02, nu = Math.max(3, Math.ceil(Math.abs(a1 - a0) / 0.07))) => grid(b, nu, 2, (u, v) => at(d0 + (d1 - d0) * v, a0 + (a1 - a0) * u, lift), color, key, true);
  // Cockpit: six panes round the nose.
  const cw = nt * (s.engine.prop ? 0.42 : 0.4);
  for (const q of [-1, 1]) for (const [i, [a0, a1]] of ([[0.03, 0.52], [0.57, 0.95], [1.0, 1.28]] as const).entries()) {
    const d0 = cw + i * nt * 0.022;
    const [p, r] = q > 0 ? [a0, a1] : [-a1, -a0];
    patch(d0, d0 + nt * (0.155 - i * 0.012), p, r, '#10161b', 'window', 0.024);
  }
  // Cabin windows and doors.
  const wy = Math.PI / 2 - 0.2;
  const gap = s.engine.prop ? 0.78 : 0.533 * (kind === 'b787' ? 1.1 : 1);
  const [wa, wh] = kind === 'b787' ? [0.29, 0.5] : [0.24, 0.35];
  for (let d = nt + 1.6; d < L - tt * 0.72; d += gap) for (const q of [-1, 1]) {
    const [r] = hull(d);
    const g = new THREE.PlaneGeometry(wa, wh).rotateY((q * Math.PI) / 2).rotateZ(q * 0.2);
    const p = at(d, q * wy, 0.012 + (s.r - r) * 0);
    b.add(g.translate(...p), '#1a2229', 'window');
  }
  const dw = 0.84 / s.r;
  for (const d of s.engine.prop ? [nt + 0.2, L - tt * 0.72] : [nt + 0.35, L - tt * 0.68]) for (const q of [-1, 1]) {
    const c = q * (Math.PI / 2 - 0.1);
    for (const [d0, d1, a0, a1] of [[d, d + 0.05, c - dw, c + dw], [d + 0.85, d + 0.9, c - dw, c + dw], [d, d + 0.9, c - dw, c - dw + 0.05 / s.r], [d, d + 0.9, c + dw - 0.05 / s.r, c + dw]] as const) patch(d0, d1, a0, a1, '#8f969b', 'smooth', 0.02);
  }
  // Wings.
  const w = s.wing;
  const wz = z0 - w.at;
  const wyy = w.high ? s.y + s.r * 0.86 : s.y - s.r * 0.62;
  const half = s.span / 2;
  for (const q of [-1, 1]) {
    const kink = half * 0.36;
    const sec = (x: number): Section => {
      const t = x / half;
      const le = wz - w.sweep * t;
      const chord = w.high ? (t < 0.38 ? w.root : THREE.MathUtils.lerp(w.root, w.tip, (t - 0.38) / 0.62)) : x < kink ? THREE.MathUtils.lerp(w.root, w.root * 0.56, x / kink) : THREE.MathUtils.lerp(w.root * 0.56, w.tip, (x - kink) / (half - kink));
      return { x: q * x, y: wyy + w.rise * t ** 1.4, z: le, chord, thick: w.high ? 0.15 : 0.135 - 0.04 * t };
    };
    const list = [0.4, s.r * 0.98, kink, half * 0.55, half * 0.75, half * 0.93].map(sec);
    if (w.high) list.push(sec(half));
    else if (kind === 'b787') {
      // Raked tip.
      list.push({ x: q * half, y: wyy + w.rise * 1.18, z: wz - w.sweep * 1.22, chord: w.tip * 0.4, thick: 0.08 });
    } else {
      // Upturned tip.
      const e = sec(half * 0.965);
      list.push(e, { ...e, x: q * half * 0.99, y: e.y + 0.8, z: e.z - 0.7, chord: e.chord * 0.82 }, { ...e, x: q * half, y: e.y + 2.3, z: e.z - 2.0, chord: e.chord * 0.42 });
    }
    blade(b, list, (_, v) => (!w.high && kind !== 'b787' && v > 0.86 ? l.tail : '#c9cdd0'));
    // Flap tracks and a lamp at the tip.
    if (!w.high) for (const t of [0.3, 0.5, 0.7]) {
      const p = sec(half * t);
      b.add(new THREE.SphereGeometry(0.2, 8, 6).scale(1, 1.2, 7).translate(p.x, p.y - 0.28, p.z - p.chord * 0.92), '#b9bec2', 'smooth');
    }
    b.add(new THREE.SphereGeometry(0.09, 8, 6).translate(q * (half - 0.05), wyy + w.rise + 0.1, wz - w.sweep - 0.3), q > 0 ? '#ff3a2e' : '#38e06a', 'lamp');
    // Engine.
    const e = s.engine;
    const p = sec(e.x);
    if (e.prop) {
      const y = p.y - 0.35;
      const f = p.z + 1.9;
      b.add(new THREE.LatheGeometry([[0, -e.len], [0.3, -e.len + 0.3], [e.r, -e.len * 0.5], [e.r, -0.6], [0.36, 0], [0.3, 0.25], [0, 0.62]].map(([r, h]) => new THREE.Vector2(r, h)), 18).rotateX(Math.PI / 2).translate(p.x, y, f), l.body, 'paint');
      for (let i = 0; i < 6; i++) b.add(new THREE.BoxGeometry(0.26, 1.7, 0.05).rotateY(0.5).translate(0, 1.05, 0).rotateZ((i / 6) * Math.PI * 2).translate(p.x, y, f + 0.22), '#2a2d30', 'smooth');
      b.add(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 6).translate(p.x, y, f), '#2a2d30', 'smooth');
      // The main gear stands in a bulge on the hull.
      b.add(new THREE.SphereGeometry(1, 14, 10).scale(0.55, 0.62, 2.6).translate(q * s.r * 0.98, s.y - s.r * 0.78, wz - 1.6), l.belly, 'paint');
    } else {
      const y = p.y - e.r * 0.95 - 0.1;
      const f = p.z + e.len * 0.52;
      const outer: Array<[number, number]> = [[e.r * 0.86, 0], [e.r * 0.98, -0.12], [e.r * 1.06, -e.len * 0.28], [e.r * 1.02, -e.len * 0.6], [e.r * 0.8, -e.len * 0.86]];
      b.add(new THREE.LatheGeometry(outer.map(([r, h]) => new THREE.Vector2(r, h)), 24).rotateX(Math.PI / 2).translate(p.x, y, f), l.name === 'IndiGo' ? l.belly : l.body, 'paint');
      b.add(new THREE.TorusGeometry(e.r * 0.92, e.r * 0.08, 8, 28).translate(p.x, y, f), '#d5d9dc', 'chrome');
      // Inside: the duct, the fan and its spinner.
      const duct = new THREE.CylinderGeometry(e.r * 0.86, e.r * 0.82, 0.9, 24, 1, true).rotateX(Math.PI / 2).translate(p.x, y, f - 0.45);
      duct.setIndex(Array.from(duct.index!.array).reverse());
      b.add(duct, '#6d7276', 'metal').add(new THREE.CircleGeometry(e.r * 0.84, 24).translate(p.x, y, f - 0.88), '#17191c', 'metal');
      for (let i = 0; i < 18; i++) b.add(new THREE.BoxGeometry(e.r * 0.1, e.r * 0.6, 0.03).rotateY(0.6).translate(0, e.r * 0.5, 0).rotateZ((i / 18) * Math.PI * 2).translate(p.x, y, f - 0.8), '#54595d', 'metal');
      b.add(new THREE.ConeGeometry(e.r * 0.26, e.r * 0.5, 16).rotateX(Math.PI / 2).translate(p.x, y, f - 0.62), '#24272a', 'smooth');
      b.add(new THREE.LatheGeometry([[e.r * 0.66, 0], [e.r * 0.56, -e.len * 0.2], [e.r * 0.42, -e.len * 0.36]].map(([r, h]) => new THREE.Vector2(r, h)), 20).rotateX(Math.PI / 2).translate(p.x, y, f - e.len * 0.78), '#8b9094', 'metal').add(new THREE.ConeGeometry(e.r * 0.34, e.len * 0.3, 16).rotateX(-Math.PI / 2).translate(p.x, y, f - e.len * 1.14), '#5d6266', 'metal');
      blade(b, [{ x: p.x, y: y + e.r * 0.8, z: f - e.len * 0.2, chord: e.len * 0.95, thick: 0.07, up: true }, { x: p.x, y: p.y + 0.05, z: f - e.len * 0.42, chord: e.len * 0.9, thick: 0.07, up: true }], l.body);
    }
  }
  // Fairing where the wing meets the belly.
  if (!w.high) b.add(new THREE.SphereGeometry(1, 20, 12).scale(s.r * 0.94, s.r * 0.44, w.root * 0.86).translate(0, s.y - s.r * 0.7, wz - w.root * 0.45), l.belly === l.body ? '#d5d8da' : l.belly, 'paint');
  // Fin and tailplane.
  const tz = z0 - L + (kind === 'atr' ? 6.1 : s.fin.root * 1.32);
  const [, fy] = hull(L - s.fin.root * 0.9);
  const base = fy + s.r * 0.35;
  const top = s.height;
  const back = s.fin.root - s.fin.tip + (kind === 'atr' ? -0.6 : 1.1);
  const n = 8;
  blade(b, Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return { x: 0, y: base + (top - base) * t, z: tz - back * t, chord: THREE.MathUtils.lerp(s.fin.root, s.fin.tip, t), thick: 0.1, up: true };
  }), (u, v) => (l.name === 'Akasa Air' || l.name === 'SpiceJet' || l.name === 'Air India Express' || l.name === 'Air India' ? (v * 1.1 + Math.abs(u - 0.5) * 0.9 > 0.86 ? l.tail2 : l.tail) : v > 0.72 && u > 0.3 && u < 0.7 ? l.tail2 : l.tail));
  const st = s.stab;
  for (const q of [-1, 1]) {
    const sy = st.top ? top - 0.1 : hull(L - st.root)[1] + 0.1;
    const sz = st.top ? tz - back + 0.4 : z0 - L + st.root * 1.32;
    blade(b, [{ x: q * 0.1, y: sy, z: sz, chord: st.root, thick: 0.1 }, { x: (q * st.span) / 2, y: sy + (st.top ? 0 : 0.55), z: sz - (st.root - st.tip) - (st.top ? 0 : 1.6), chord: st.tip, thick: 0.09 }], '#cfd3d6');
  }
  b.add(new THREE.SphereGeometry(0.09, 8, 6).translate(0, hull(L - 0.1)[1], z0 - L), '#fff6e0', 'lamp');
  // Wheels.
  const wheel = (x: number, y: number, z: number, r: number, t: number) => gear.add(new THREE.CylinderGeometry(r, r, t, 20).rotateZ(Math.PI / 2).translate(x, y, z), '#1b1c1e', 'rubber').add(new THREE.CylinderGeometry(r * 0.5, r * 0.5, t + 0.02, 14).rotateZ(Math.PI / 2).translate(x, y, z), '#b9bec1', 'metal');
  const nr = s.r * 0.19;
  for (const q of [-1, 1]) wheel(q * nr * 0.75, nr, 0, nr, nr * 0.6);
  gear.add(limb(new THREE.Vector3(0, nr, 0), new THREE.Vector3(0, s.y - s.r * 0.8, -0.15), s.r * 0.05, s.r * 0.06, 8), '#c9cdd0', 'metal');
  for (const q of [-1, 1]) gear.add(boxAt(0.03, s.r * 0.42, 1.3, q * s.r * 0.2, s.y - s.r * 1.38, 0.2), l.belly === l.body ? '#d5d8da' : l.belly, 'paint');
  const mr = kind === 'b787' ? 0.68 : s.engine.prop ? 0.43 : 0.57;
  const mx = kind === 'b787' ? 4.9 : s.engine.prop ? 2.05 : 3.7;
  for (const q of [-1, 1]) {
    for (const z of kind === 'b787' ? [-0.75, 0.75] : [0]) for (const k of [-1, 1]) wheel(q * mx + k * mr * 0.62, mr, -s.base + z, mr, mr * 0.7);
    if (kind === 'b787') gear.add(limb(new THREE.Vector3(q * mx, mr, -s.base - 0.75), new THREE.Vector3(q * mx, mr, -s.base + 0.75), 0.13, 0.13, 8), '#c9cdd0', 'metal');
    const topY = s.engine.prop ? s.y - s.r * 0.7 : wyy - 0.05;
    gear.add(limb(new THREE.Vector3(q * mx, mr, -s.base), new THREE.Vector3(q * (mx + (s.engine.prop ? -0.7 : 0.1)), topY, -s.base + 0.1), 0.11, 0.14, 8), '#c9cdd0', 'metal').add(limb(new THREE.Vector3(q * mx, mr + 0.5, -s.base), new THREE.Vector3(q * mx * 0.5, topY, -s.base + 0.1), 0.06, 0.06, 6), '#b9bec1', 'metal');
  }
  return { body: b, gear, letters: lettersAt(kind, l) };
}

/** The airline's name along both sides, above the windows. */
function lettersAt(kind: PlaneKind, l: Livery) {
  const s = PLANES[kind];
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = l.ink;
  g.font = '700 128px "DM Sans Variable", system-ui, sans-serif';
  g.textBaseline = 'middle';
  const w = Math.min(1000, g.measureText(l.name).width);
  g.fillText(l.name, 8, 86, 1000);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const h = s.r * 0.62;
  const full = (h * 1024) / 160;
  const b: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const len = (full * (w + 16)) / 1024;
  const a0 = Math.PI / 2 - 0.36;
  const z1 = s.nose - s.taper[0] - 1.9;
  for (const q of [-1, 1]) {
    const o = b.length / 3;
    for (const [i, v] of [0, 0.5, 1].entries()) {
      const a = q * (a0 - (v * h) / s.r);
      const r = s.r + 0.02;
      for (const u of [0, 1]) {
        // Reads from the nose on the left side and towards it on the right.
        b.push(Math.sin(a) * r, s.y + Math.cos(a) * r, z1 - u * len);
        uv.push((q > 0 ? u : 1 - u) * ((w + 16) / 1024), v);
      }
      if (i) {
        const p = o + i * 2;
        idx.push(...(q > 0 ? [p - 2, p - 1, p, p - 1, p + 1, p] : [p - 2, p, p - 1, p - 1, p, p + 1]));
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.4, roughness: 0.4, side: THREE.DoubleSide }));
}

/** All the airliners of one airline and type, drawn together. */
export class Wing {
  private hull: THREE.InstancedMesh[];
  private gear: THREE.InstancedMesh[];
  readonly group = new THREE.Group();
  constructor(kind: PlaneKind, l: Livery, materials: Materials, count: number) {
    const a = airliner(kind, l);
    const make = (o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      const im = new THREE.InstancedMesh(m.geometry, m.material as THREE.Material, count);
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      im.count = 0;
      this.group.add(im);
      return im;
    };
    this.hull = [...a.body.build(materials).children, a.letters].map(make);
    this.gear = a.gear.build(materials).children.map(make);
  }

  begin() {
    for (const m of [...this.hull, ...this.gear]) m.count = 0;
  }

  add(m: THREE.Matrix4, wheels: boolean) {
    for (const im of this.hull) im.setMatrixAt(im.count++, m);
    if (wheels) for (const im of this.gear) im.setMatrixAt(im.count++, m);
  }

  commit() {
    for (const m of [...this.hull, ...this.gear]) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
    }
  }
}
