import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { limb, type MeshBuilder } from '../world/builder';
import { DECALS, type DecalName, type MatKey } from '../world/materials';

/** Close-up parts shared by the bicycle and everything with an engine. */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A smooth sheet: fn(u, v) for u, v in 0..1. Faces the way du x dv points. */
export function skin(nu: number, nv: number, fn: (u: number, v: number) => THREE.Vector3, flip = false): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const p = fn(i / nu, j / nv);
      pos.push(p.x, p.y, p.z);
      uv.push(i / nu, j / nv);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const [b, c, d] = [a + 1, a + nu + 1, a + nu + 2];
      if (flip) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Smooth curve through [t, value] keys (Catmull-Rom), clamped at the ends. */
export function profile(keys: Array<[number, number]>) {
  return (t: number) => {
    if (t <= keys[0][0]) return keys[0][1];
    const last = keys.length - 1;
    if (t >= keys[last][0]) return keys[last][1];
    let i = 0;
    while (t > keys[i + 1][0]) i++;
    const [t1, p1] = keys[i];
    const [t2, p2] = keys[i + 1];
    const [t0, p0] = keys[i - 1] ?? [t1 - (t2 - t1), p1 - (p2 - p1)];
    const [t3, p3] = keys[i + 2] ?? [t2 + (t2 - t1), p2 + (p2 - p1)];
    const h = t2 - t1;
    const m1 = ((p2 - p0) / (t2 - t0)) * h;
    const m2 = ((p3 - p1) / (t3 - t1)) * h;
    const s = (t - t1) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * p1 + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * p2 + (s3 - s2) * m2;
  };
}

export const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), V(1, 1, 1));

/** Tube through points. `closed` joins the ends. */
export function pipe(b: MeshBuilder, pts: THREE.Vector3[], r: number, color: string, key: MatKey, { seg = 8, closed = false, steps = 6 } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  b.add(new THREE.TubeGeometry(curve, Math.max(2, pts.length * steps), r, seg, closed), color, key);
}

/** A box with rounded edges, centred at (x, y, z). */
export function pad(b: MeshBuilder, w: number, h: number, d: number, m: THREE.Matrix4, color: string, key: MatKey = 'smooth', r = 0.03) {
  b.add(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)), color, key, m);
}

/** Printed lettering, plates, dials: a flat card facing +Z showing one cell of the decal sheet. */
export function decal(b: MeshBuilder, name: DecalName, w: number, h: number, m: THREE.Matrix4) {
  const g = new THREE.PlaneGeometry(w, h);
  const [u0, v0, u1, v1] = DECALS[name];
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < 4; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  b.add(g, '#ffffff', 'decals', m);
}

/**
 * A round lamp you can look into: polished bezel, deep silvered bowl, bulb, and a domed fluted
 * glass. Faces +Z with the glass at the origin.
 */
export function headlamp(b: MeshBuilder, r: number, m: THREE.Matrix4, { shell = '#d5d8da' as string | null, bezel = '#e6e8ea', bezelKey = 'chrome' as MatKey } = {}) {
  const lathe = (pts: Array<[number, number]>, seg = 32) => new THREE.LatheGeometry(pts.map(([x, z]) => new THREE.Vector2(x * r, z * r)), seg).rotateX(Math.PI / 2);
  // Bezel ring, rolled over the edge of the glass.
  b.add(lathe([[1.12, -0.34], [1.16, -0.2], [1.17, -0.02], [1.13, 0.08], [1.05, 0.12], [0.97, 0.08], [0.95, -0.02]]), bezel, bezelKey, m);
  // Reflector: a real paraboloid, seen from the front.
  b.add(lathe([[0.0, -0.78], [0.2, -0.76], [0.42, -0.65], [0.64, -0.46], [0.83, -0.22], [0.97, 0.0]].reverse() as Array<[number, number]>), '#f3f5f7', 'chrome', m);
  // Bulb and its shield.
  b.add(new THREE.SphereGeometry(r * 0.13, 14, 10).scale(1, 1, 1.4).translate(0, 0, -r * 0.5), '#fff3d6', 'glow', m);
  b.add(new THREE.CylinderGeometry(r * 0.09, r * 0.09, r * 0.05, 14).rotateX(Math.PI / 2).translate(0, 0, -r * 0.26), '#c9ccd0', 'chrome', m);
  // Fluted lens.
  const lens = lathe([[0.98, 0.03], [0.8, 0.12], [0.55, 0.19], [0.28, 0.235], [0.0, 0.25]]);
  const p = lens.attributes.position;
  const uv = lens.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * r), 0.5 + p.getY(i) / (2 * r));
  b.add(lens, '#ffffff', 'lens', m);
  // Bullet-shaped housing behind.
  if (shell) b.add(lathe([[0.0, -1.55], [0.26, -1.5], [0.6, -1.28], [0.88, -0.9], [1.05, -0.5], [1.13, -0.3]]), shell, 'chrome', m);
}

/** A moulded lamp unit: dark base, coloured faceted lens. Faces +Z. */
export function signalLamp(b: MeshBuilder, w: number, h: number, m: THREE.Matrix4, colors: string[], depth = 0.035) {
  pad(b, w + 0.02, h + 0.02, 0.03, m.clone().multiply(at(0, 0, 0.0)), '#141517', 'rubber', 0.012);
  const each = w / colors.length;
  colors.forEach((c, i) => {
    pad(b, each - 0.005, h - 0.004, depth, m.clone().multiply(at(-w / 2 + each * (i + 0.5), 0, 0.02)), c, 'lamp', 0.014);
  });
}

/** Coil spring from a to b. */
export function spring(b: MeshBuilder, a: THREE.Vector3, c: THREE.Vector3, r: number, wire: number, turns: number, color = '#2b2d30') {
  const axis = c.clone().sub(a);
  const n = axis.clone().normalize();
  const s = V(1, 0, 0).addScaledVector(n, -n.x).normalize();
  const t = n.clone().cross(s);
  const pts = Array.from({ length: turns * 10 + 1 }, (_, i) => {
    const k = i / (turns * 10);
    const q = k * turns * Math.PI * 2;
    return a.clone().addScaledVector(axis, k).addScaledVector(s, Math.cos(q) * r).addScaledVector(t, Math.sin(q) * r);
  });
  b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 12, wire, 5), color, 'metal');
  b.add(limb(a, c, r * 0.45, r * 0.45, 8), '#b9bcbf', 'metal');
}

/** Mirror on a stalk: black shell, silvered face looking back (-Z). */
export function mirror(b: MeshBuilder, from: THREE.Vector3, to: THREE.Vector3, w: number, h: number, round = false) {
  const mid = from.clone().lerp(to, 0.55).add(V(0, 0.015, 0.02));
  pipe(b, [from, mid, to], 0.0065, '#1a1b1d', 'metal', { seg: 6 });
  if (round) {
    b.add(new THREE.SphereGeometry(1, 20, 12).scale(w / 2, h / 2, 0.028).translate(to.x, to.y, to.z), '#17181a', 'rubber');
    b.add(new THREE.CircleGeometry(1, 24).scale(w * 0.44, h * 0.44, 1).rotateY(Math.PI).translate(to.x, to.y, to.z - 0.029), '#e6edf2', 'chrome');
  } else {
    pad(b, w, h, 0.05, at(to.x, to.y, to.z), '#17181a', 'rubber', 0.022);
    b.add(new THREE.PlaneGeometry(w * 0.86, h * 0.86).rotateY(Math.PI).translate(to.x, to.y, to.z - 0.0265), '#e6edf2', 'chrome');
  }
}

/** Wiper lying on a windscreen, from pivot to tip, with its blade. */
export function wiper(b: MeshBuilder, pivot: THREE.Vector3, tip: THREE.Vector3) {
  b.add(limb(pivot, tip, 0.007, 0.004, 6), '#1b1c1e', 'metal');
  const d = tip.clone().sub(pivot);
  b.add(limb(pivot.clone().addScaledVector(d, 0.32).add(V(0.012, 0, -0.006)), tip.clone().addScaledVector(d, 0.12).add(V(0.012, 0, -0.006)), 0.005, 0.005, 5), '#0d0e0f', 'rubber');
  b.add(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 10).rotateX(Math.PI / 2).translate(pivot.x, pivot.y, pivot.z), '#1b1c1e', 'metal');
}
