import * as THREE from 'three';
import { MeshBuilder, boxAt, limb } from '../world/builder';
import type { DecalName, MatKey } from '../world/materials';
import { at, decal, headlamp, pad, pipe, profile, skin, wiper } from './parts';
import type { Design, Wheel } from './vehicles';

/** Cars drawn as pressed panels: one shell wraps the car at every height, and lamps, grille, bumpers and glass all lie on it. */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface Spec {
  name: DecalName;
  /** Metres: overall length, width, height, wheelbase, front overhang, wheel radius. */
  size: [number, number, number, number, number, number];
  /** Height of the shoulder along the car, keys by share of its length (-1 tail .. 1 nose). */
  belt: Array<[number, number]>;
  /** Cabin along z: foot and head of the windscreen, head and foot of the rear glass. */
  cabin: [number, number, number, number];
  /** Squareness of the plan at nose and tail. */
  corner: [number, number];
  /** How far the top of the nose and tail lean back. */
  rake: [number, number];
  roof: number;
  sill: number;
  doors: [number, number, number];
  colors: string[];
  tail: 'hatch' | 'boot' | 'van';
}

const smooth = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b);

function build(o: Spec): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const [len, wide, high, base, front, wr] = o.size;
  const L = len / 2;
  const W = wide / 2;
  const fz = L - front;
  const rz = fz - base;
  const R = wr + 0.055;
  const belt = profile(o.belt.map(([z, y]) => [z * L, y]));

  // Plan outline of half the car, tail centre (t = 0) to nose centre (t = 1), by arc length.
  const plan = (() => {
    const raw: Array<[number, number, number]> = [];
    let run = 0;
    for (let i = 0; i <= 900; i++) {
      const a = -Math.PI / 2 + (i / 900) * Math.PI;
      const s = Math.sin(a);
      const n = s > 0 ? o.corner[0] : o.corner[1];
      const p: [number, number] = [W * Math.max(0, Math.cos(a)) ** (2 / n), L * Math.sign(s) * Math.abs(s) ** (2 / n)];
      if (i) run += Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]);
      raw.push([p[0], p[1], run]);
    }
    return (t: number): [number, number] => {
      const want = THREE.MathUtils.clamp(t, 0, 1) * run;
      let [lo, hi] = [0, 900];
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (raw[m][2] <= want) lo = m;
        else hi = m;
      }
      const k = (want - raw[lo][2]) / (raw[hi][2] - raw[lo][2] || 1);
      return [raw[lo][0] + (raw[hi][0] - raw[lo][0]) * k, raw[lo][1] + (raw[hi][1] - raw[lo][1]) * k];
    };
  })();
  /** t at which the outline passes a given z. */
  const tz = (z: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 26; i++) {
      const m = (lo + hi) / 2;
      if (plan(m)[1] < z) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const low = (z: number, open: boolean) => {
    let y = o.sill + 0.05 * smooth(Math.abs(z), L - 0.5, L);
    if (open) for (const a of [fz, rz]) if (Math.abs(z - a) < R) y = Math.max(y, wr + Math.sqrt(R * R - (z - a) ** 2));
    return y;
  };
  /** A point of the shell: side, place round the outline, height in metres, distance off the panel. */
  const shell = (s: number, t: number, y: number) => {
    const [x, z] = plan(t);
    const top = belt(z);
    const q = (y - o.sill) / (top - o.sill);
    const kx = 1 - 0.055 * smooth(q, 0.62, 1.02) - 0.035 * (1 - smooth(q, 0, 0.35)) + 0.007 * Math.exp(-(((y - top + 0.17) / 0.022) ** 2));
    const kz = 1 - (z > 0 ? o.rake[0] : o.rake[1]) * smooth(q, 0.42, 1.05) - 0.022 * (1 - smooth(q, 0, 0.3));
    return V(s * x * kx, y, z * kz);
  };
  const lifted = (s: number, t: number, y: number, off: number) => {
    const p = shell(s, t, y);
    if (!off) return p;
    const e = 0.004;
    const a = shell(s, Math.min(1, t + e), y).sub(shell(s, Math.max(0, t - e), y));
    const b = shell(s, t, y + e).sub(shell(s, t, y - e));
    const n = a.cross(b).normalize();
    const [x, z] = plan(t);
    if (n.x * s * x + n.z * z < 0) n.negate();
    return p.addScaledVector(n, off);
  };
  /** A piece of the shell between two places and two heights, both sides unless told otherwise. */
  const patch = (b: MeshBuilder, t0: number, t1: number, y0: number | ((t: number) => number), y1: number | ((t: number) => number), off: number, color: string, key: MatKey, nu = 10, nv = 3) => {
    const f = (y: number | ((t: number) => number), t: number) => (typeof y === 'number' ? y : y(t));
    for (const s of [-1, 1]) b.add(skin(nu, nv, (u, v) => {
      const t = t0 + (t1 - t0) * u;
      return lifted(s, t, f(y0, t) + (f(y1, t) - f(y0, t)) * v, off);
    }, s > 0), color, key);
  };

  // Painted shell, open over the wheels. Samples fall exactly on the edges of the arches.
  const ts = [...Array.from({ length: 90 }, (_, i) => i / 89), ...[fz, rz].flatMap((a) => [-1, -0.97, -0.9, -0.75, -0.5, 0.5, 0.75, 0.9, 0.97, 1].map((k) => tz(a + k * R)))].sort((a, b) => a - b);
  for (const s of [-1, 1]) tint.add(skin(ts.length - 1, 16, (u, v) => {
    const t = ts[Math.round(u * (ts.length - 1))];
    const [x, z] = plan(t);
    const y0 = low(z, x > W * 0.7);
    return shell(s, t, y0 + (belt(z) - y0) * v);
  }, s > 0), '#ffffff', 'paint');
  // Bonnet, cowl and boot lid in one sheet between the shoulders.
  tint.add(skin(14, 110, (u, v) => {
    const p = shell(1, v, belt(plan(v)[1]));
    const q = u * 2 - 1;
    const crown = 0.05 * (1 - q ** 4) * smooth(p.x, 0, W * 0.8) + 0.012 * Math.exp(-(((Math.abs(q) - 0.62) / 0.05) ** 2)) * smooth(p.z, fz - 0.5, fz) * smooth(p.x, W * 0.6, W * 0.9);
    return V(q * p.x, p.y + crown, p.z);
  }, true), '#ffffff', 'paint');
  body.add(boxAt(wide - 0.34, 0.5, len - 0.7, 0, o.sill - 0.02, 0), '#0b0c0d', 'rubber');

  // Cabin: glass all round, with the pillars and roof laid over it.
  const [z0, z1, z2, z3] = o.cabin;
  const top = high - 0.045;
  const ring = (t: number, h: number) => {
    const [px, pz] = plan(t);
    const [u, w] = [px / W, pz / L];
    const lower = V(u * W * 0.915, 0, (z0 + z3) / 2 + (w * (z0 - z3)) / 2);
    lower.y = belt(lower.z) + 0.012 + 0.045 * (1 - u ** 4) * smooth(lower.z, 0, z0);
    const upper = V(u * W * o.roof, top - 0.03 * smooth(Math.abs(w), 0.55, 1), (z1 + z2) / 2 + (w * (z1 - z2)) / 2);
    const p = lower.lerp(upper, h);
    p.x += Math.sign(u || 1) * u * 0.035 * Math.sin(h * Math.PI);
    p.z += w * Math.abs(w) ** 5 * 0.05 * Math.sin(h * Math.PI);
    return p;
  };
  const glass = (b: MeshBuilder, t0: number, t1: number, h0: number, h1: number, off: number, color: string, key: MatKey, nu = 24, nv = 8) => {
    for (const s of [-1, 1]) b.add(skin(nu, nv, (u, v) => {
      const t = t0 + (t1 - t0) * u;
      const h = h0 + (h1 - h0) * v;
      const p = ring(t, h);
      const c = ring(t, h).multiply(V(1, 0, 1)).sub(V(0, 0, (z1 + z2) / 2));
      p.addScaledVector(c.normalize(), off);
      return V(s * p.x, p.y, p.z);
    }, s > 0), color, key);
  };
  glass(body, 0, 1, 0, 1, 0, '#18242a', 'tint', 70, 8);
  tint.add(skin(12, 50, (u, v) => {
    const p = ring(v, 1);
    const q = u * 2 - 1;
    return V(q * p.x * 1.012, p.y + 0.052 * (1 - q ** 4) * smooth(p.x, 0, W * 0.5) + 0.004, p.z);
  }, true), '#ffffff', 'paint');
  glass(tint, 0, 1, 0.93, 1.005, 0.006, '#ffffff', 'paint', 70, 2);
  const corner = (z: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (ring(m, 0).z < z) lo = m;
      else hi = m;
    }
    return lo;
  };
  const nose = tz(L * 0.955);
  const tail = tz(-L * 0.955);
  glass(tint, nose - 0.028, nose + 0.014, 0, 1, 0.007, '#ffffff', 'paint', 4);
  glass(tint, tail - 0.012, tail + (o.tail === 'boot' ? 0.05 : 0.042), 0, 1, 0.007, '#ffffff', 'paint', 4);
  const mid = corner(o.doors[1]);
  glass(body, mid - 0.013, mid + 0.013, 0, 1, 0.006, '#0e0f10', 'rubber', 3);
  if (o.tail === 'van') glass(body, corner(o.doors[2]) - 0.02, corner(o.doors[2]) + 0.012, 0, 1, 0.006, '#0e0f10', 'rubber', 3);
  glass(body, tail, nose, -0.012, 0.028, 0.009, '#101112', 'rubber', 40, 1);

  // Inside.
  const sit = o.tail === 'van' ? 0.66 : 0.56;
  const dash = belt(z0) + 0.0;
  body.add(boxAt(wide - 0.3, 0.02, z0 - z3 - 0.5, 0, dash - 0.18, (z0 + z3) / 2 - 0.1), '#141517', 'smooth');
  pad(body, wide - 0.36, 0.14, 0.34, at(0, dash - 0.02, z0 - 0.42), '#1d1f21', 'smooth', 0.05);
  {
    const m = at(-0.36, dash + 0.02, z0 - 0.66, 0.42);
    body.add(new THREE.TorusGeometry(0.18, 0.0145, 10, 36), '#232527', 'smooth', m);
    for (const a of [Math.PI / 2 + 2.1, Math.PI / 2 - 2.1, -Math.PI / 2]) body.add(limb(V(0, 0, 0.012), V(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0), 0.016, 0.011, 8), '#5b5f63', 'metal', m);
    body.add(new THREE.CylinderGeometry(0.055, 0.06, 0.035, 18).rotateX(Math.PI / 2), '#2a2c2f', 'smooth', m);
    pad(body, 0.36, 0.1, 0.1, at(-0.36, dash + 0.05, z0 - 0.5), '#26282b', 'smooth', 0.035);
    for (const x of [-0.44, -0.28]) decal(body, 'dial', 0.075, 0.075, at(x, dash + 0.055, z0 - 0.552, 0, Math.PI));
    pad(body, 0.26, 0.15, 0.02, at(0.02, dash + 0.06, z0 - 0.6, -0.2, Math.PI), '#0a0f16', 'window', 0.01);
  }
  const chair = z0 - 1.32;
  for (const row of o.tail === 'van' ? [0, -0.92, -1.72] : [0, -0.92]) for (const x of [-0.37, 0.37]) {
    pad(body, 0.48, 0.5, 0.13, at(x, sit + 0.3, chair + row, -0.2), '#6b665d', 'smooth', 0.05);
    pad(body, 0.25, 0.15, 0.08, at(x, sit + 0.66, chair + row - 0.07, -0.14), '#6b665d', 'smooth', 0.035);
  }

  // Face.
  const nt = belt(L);
  const lamps = [tz(L * 0.8), tz(L * 0.985)] as const;
  const face = nt - 0.06;
  patch(body, tz(L * 0.99), 1, face - 0.2, face - 0.03, 0.006, '#0c0d0e', 'rubber', 14);
  patch(body, tz(L * 0.99), 1, face - 0.035, face - 0.018, 0.013, '#dfe2e5', 'chrome', 14, 1);
  patch(body, tz(L * 0.97), 1, o.sill + 0.05, o.sill + 0.2, 0.008, '#121315', 'rubber', 14);
  patch(body, 0, 1, o.sill - 0.005, (t) => Math.max(o.sill + 0.045, low(plan(t)[1], plan(t)[0] > W * 0.7) + 0.002), 0.01, '#141517', 'rubber', 120, 1);
  for (const x of [-0.24, 0, 0.24]) decal(body, 'grille', 0.24, 0.13, at(x, face - 0.115, lifted(1, 1 - Math.abs(x) * 0.12, face - 0.115, 0.012).z, -0.08));
  const slant = (a: number, b: number) => (t: number) => a + (b - a) * smooth(t, lamps[0], lamps[1]);
  patch(body, lamps[0], lamps[1], slant(face - 0.03, face - 0.17), slant(face + 0.035, face - 0.015), 0.005, '#15171a', 'smooth', 14, 4);
  patch(body, lamps[0] + 0.006, lamps[1], slant(face + 0.012, face - 0.04), slant(face + 0.026, face - 0.024), 0.012, '#ffffff', 'glow', 14, 1);
  patch(body, lamps[0] + 0.002, lamps[1] - 0.001, slant(face - 0.026, face - 0.166), slant(face + 0.03, face - 0.02), 0.03, '#dfe9ee', 'clear', 14, 4);
  for (const s of [-1, 1]) for (const [k, r] of [[0.8, 0.048], [0.48, 0.04]] as const) {
    const t = lamps[0] + (lamps[1] - lamps[0]) * k;
    const y = face - 0.05 - 0.035 * k;
    const p = lifted(s, t, y, 0.004);
    const q = lifted(s, t, y, 1).sub(p);
    headlamp(body, r, at(p.x, p.y, p.z, 0, Math.atan2(q.x, q.z)), { shell: null });
  }
  for (const s of [-1, 1]) {
    const p = lifted(s, tz(L * 0.965), o.sill + 0.14, 0.006);
    headlamp(body, 0.036, at(p.x, p.y, p.z, 0, s * 0.35), { shell: null, bezel: '#1a1b1d', bezelKey: 'rubber' });
  }
  const zn = lifted(1, 1, o.sill + 0.27, 0.02).z;
  plateAt(body, o.sill + 0.275, zn, false);

  // Tail.
  const tt = belt(-L);
  const [r0, r1] = o.tail === 'boot' ? [tz(-L * 0.985), tz(-L * 0.86)] : [tz(-L * 0.975), tz(-L * 0.9)];
  const [ly0, ly1] = o.tail === 'boot' ? [tt - 0.2, tt - 0.045] : o.tail === 'van' ? [tt - 0.36, tt - 0.04] : [tt - 0.26, tt - 0.035];
  patch(body, r0, r1, ly0, ly1, 0.012, '#7d0d0b', 'chrome', 12, 5);
  patch(body, r0 + 0.004, r1 - 0.006, ly0 + (ly1 - ly0) * 0.62, ly0 + (ly1 - ly0) * 0.8, 0.018, '#d01a14', 'glow', 12, 1);
  patch(body, r0 + 0.004, r1 - 0.014, ly0 + (ly1 - ly0) * 0.18, ly0 + (ly1 - ly0) * 0.36, 0.018, '#e08a1e', 'chrome', 12, 1);
  patch(body, 0, tz(-L * 0.93), o.sill + 0.02, o.sill + 0.17, 0.01, '#141517', 'rubber', 16);
  const zt = lifted(1, 0, tt - 0.3, 0.014).z;
  plateAt(body, o.tail === 'boot' ? o.sill + 0.32 : tt - 0.33, zt - 0.006, true);
  patch(body, 0, tz(-L * 0.995), tt - 0.225, tt - 0.205, 0.016, '#dfe2e5', 'chrome', 8, 1);
  decal(body, o.name, 0.27, 0.09, at(0.42, tt - 0.12, lifted(1, 0.03, tt - 0.12, 0.016).z - 0.008, 0, Math.PI));

  // Doors, handles, mirrors, arches.
  for (const z of o.doors) patch(body, tz(z) - 0.0011, tz(z) + 0.0011, Math.max(o.sill + 0.05, low(z, true) + 0.01), belt(z) - 0.004, 0.0025, '#07080a', 'rubber', 1, 10);
  for (const [z, d] of [[o.doors[0] - 0.92, 1], [o.doors[1] - 0.72, 1]] as const) {
    if (d) patch(body, tz(z - 0.09), tz(z + 0.09), belt(z) - 0.155, belt(z) - 0.125, 0.02, '#e3e5e7', 'chrome', 6, 2);
  }
  for (const s of [-1, 1]) {
    const m = V(s * (W + 0.085), belt(z0 - 0.35) + 0.09, z0 - 0.42);
    tint.add(new THREE.SphereGeometry(1, 20, 14).scale(0.115, 0.078, 0.07).translate(m.x, m.y, m.z), '#ffffff', 'paint');
    body.add(new THREE.CircleGeometry(1, 24).scale(0.092, 0.06, 1).rotateY(Math.PI).translate(m.x, m.y, m.z - 0.068), '#e6edf2', 'chrome');
    body.add(limb(V(s * W * 0.9, m.y - 0.07, m.z + 0.03), V(m.x - s * 0.05, m.y - 0.03, m.z), 0.022, 0.018, 8), '#17181a', 'rubber');
    pad(body, 0.03, 0.02, 0.05, at(m.x + s * 0.07, m.y, m.z + 0.05, 0, s * 0.6), '#f08a12', 'smooth', 0.008);
    for (const z of [fz, rz]) {
      const x = shell(1, tz(z), wr + R).x;
      body.add(new THREE.TorusGeometry(R, 0.013, 6, 34, Math.PI + 0.25).rotateZ(-0.125).rotateY(Math.PI / 2).translate(s * (x - 0.008), wr, z), '#101112', 'rubber');
      body.add(new THREE.CylinderGeometry(R + 0.01, R + 0.01, 0.3, 26, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).translate(s * (x - 0.17), wr, z), '#08090a', 'rubber');
    }
  }
  if (o.tail === 'van') for (const s of [-1, 1]) pipe(body, [V(s * W * 0.62, high + 0.012, z1 - 0.2), V(s * W * 0.63, high + 0.045, 0), V(s * W * 0.61, high + 0.01, z2 + 0.2)], 0.013, '#b9bdc1', 'metal');
  else if (o.tail === 'hatch') tint.add(skin(12, 3, (u, v) => { const q = u * 2 - 1; const p = ring(0, 1); return V(q * W * 0.62, p.y + 0.025 - v * 0.035, p.z + 0.06 - v * 0.17 + q * q * 0.05); }), '#ffffff', 'paint').add(skin(12, 3, (u, v) => { const q = u * 2 - 1; const p = ring(0, 1); return V(q * W * 0.62, p.y + 0.012 - v * 0.03, p.z + 0.06 - v * 0.17 + q * q * 0.05); }, true), '#ffffff', 'paint');
  const wy = belt(z0) + 0.06;
  wiper(body, V(-0.42, wy, z0 + 0.02), V(0.05, wy + 0.17, z0 - 0.26));
  wiper(body, V(0.16, wy, z0 + 0.02), V(0.6, wy + 0.16, z0 - 0.24));
  body.add(limb(V(0.45, 0.24, -L + 0.2), V(0.46, 0.235, -L - 0.005), 0.024, 0.024, 12), '#9da1a5', 'chrome');
  body.add(limb(V(0, high + 0.01, z2 + 0.25), V(0, high + 0.13, z2 + 0.08), 0.006, 0.003, 5), '#1a1b1d', 'rubber');

  const wheels: Wheel[] = [fz, rz].flatMap((z) => [1, -1].map((s) => ({ at: V(s * (W - 0.115), wr, z), r: wr, w: 0.2, steers: z > 0 })));
  const eye = chair + 0.13;
  return {
    body, tint, length: len, wheels, colors: o.colors,
    seats: [{ hips: V(-0.37, sit + 0.05, eye), lean: -0.1, feet: [V(-0.25, 0.42, eye + 0.72), V(-0.49, 0.42, eye + 0.72)], hands: [V(-0.18, dash + 0.05, z0 - 0.71), V(-0.56, dash + 0.05, z0 - 0.71)], grip: 0.8, spread: 0.2 }],
  };
}

function plateAt(b: MeshBuilder, y: number, z: number, back: boolean) {
  pad(b, 0.45, 0.125, 0.02, at(0, y, z, 0, back ? Math.PI : 0), '#1a1b1d', 'rubber', 0.008);
  decal(b, 'plateWhite', 0.42, 0.105, at(0, y, z + (back ? -0.0125 : 0.0125), 0, back ? Math.PI : 0));
}

/** Small hatchback, the size and stance of a Maruti Suzuki Swift. */
export const swift = () => build({
  name: 'swift', size: [3.86, 1.735, 1.52, 2.45, 0.8, 0.305], sill: 0.215, roof: 0.71, corner: [4.2, 5.5], rake: [0.055, 0.035], tail: 'hatch',
  belt: [[-1, 1.0], [-0.85, 1.03], [-0.4, 1.0], [0.1, 0.965], [0.45, 0.955], [0.75, 0.9], [0.92, 0.82], [1, 0.755]],
  cabin: [0.98, 0.18, -1.36, -1.78], doors: [0.72, -0.2, -1.06], colors: ['#eceded', '#a8201c', '#8c9196', '#1f3f6e', '#3a3d41', '#c9ccce', '#b5561f'],
});

/** Compact saloon: the car half of Chennai's cabs are. */
export const dzire = () => build({
  name: 'dzire', size: [3.995, 1.735, 1.515, 2.45, 0.83, 0.3], sill: 0.215, roof: 0.7, corner: [4.4, 5.2], rake: [0.05, 0.03], tail: 'boot',
  belt: [[-1, 0.99], [-0.8, 1.02], [-0.5, 0.995], [0.1, 0.955], [0.42, 0.945], [0.72, 0.89], [0.92, 0.81], [1, 0.75]],
  cabin: [1.02, 0.24, -0.86, -1.5], doors: [0.76, -0.17, -1.02], colors: ['#eceded', '#eceded', '#c3c6c9', '#6f7478', '#26292d', '#5b1a1f', '#23395c'],
});

/** Seven-seat people carrier in the size of an Innova Crysta. */
export const innova = () => build({
  name: 'innova', size: [4.735, 1.83, 1.795, 2.75, 0.94, 0.35], sill: 0.26, roof: 0.76, corner: [4.6, 7], rake: [0.045, 0.03], tail: 'van',
  belt: [[-1, 1.14], [-0.6, 1.13], [0, 1.09], [0.4, 1.075], [0.7, 1.03], [0.92, 0.94], [1, 0.87]],
  cabin: [1.38, 0.5, -1.86, -2.2], doors: [1.06, 0.05, -1.0], colors: ['#eceded', '#c9ccce', '#8b8478', '#33363a', '#eceded', '#5a4a3f'],
});
