import * as THREE from 'three';
import { MeshBuilder, boxAt, cylAt } from './builder';
import type { Colliders } from './colliders';
import type { MatKey, Materials } from './materials';
import type { Streets } from './streets';

export interface MetroLine {
  id: string;
  name: string;
  color: string;
  /** Running; the others are being built. */
  open: boolean;
  /** x, z, height of the track, every 12 m or so. Below zero is a tunnel. */
  pts: number[];
}

export interface MetroStation {
  name: string;
  line: string;
  open: boolean;
  x: number;
  z: number;
  h: number;
  angle: number;
  /** Line index and distance along it. */
  at: [number, number];
}

export interface MetroMap {
  lines: MetroLine[];
  stations: MetroStation[];
}

const HALF = 4.7; // half the width of the deck
const TRACK = 2.05; // each track from the centre line
const CAR = 21.6;
const CARS = 4;
const SPEED = 15;
const DWELL = 16;
const HEADWAY = 95; // seconds between trains
const REACH = 950;
const CHUNK = 20; // points per built piece

interface Track extends MetroLine {
  n: number;
  /** Distance along the line at each point. */
  run: Float32Array;
  length: number;
  /** Stops in order, metres. */
  stops: number[];
  /** Seconds from end to end. */
  time: number;
}

/**
 * Chennai's metro and MRTS on their real alignments: viaducts on piers, stations, and trains that call at each stop.
 * Lines still being built have their viaduct but no rails or trains.
 */
export class Metro {
  readonly group = new THREE.Group();
  private tracks: Track[];
  private pieces = new Map<string, THREE.Group>();
  private queue: Array<{ key: string; d: number; make: () => THREE.Group }> = [];
  private cars: THREE.InstancedMesh[] = [];
  private tint: THREE.InstancedMesh[] = [];
  private at = new THREE.Vector2(Infinity, Infinity);
  private t = 40;
  /** Pier positions built, and those with no room for one between the lanes. */
  supported = 0;
  unsupported = 0;

  constructor(private materials: Materials, private colliders: Colliders, private map: MetroMap, private streets: Streets) {
    this.group.name = 'metro';
    this.tracks = map.lines.map((l, i) => {
      const n = l.pts.length / 3;
      const run = new Float32Array(n);
      for (let k = 1; k < n; k++) run[k] = run[k - 1] + Math.hypot(l.pts[k * 3] - l.pts[k * 3 - 3], l.pts[k * 3 + 1] - l.pts[k * 3 - 2]);
      const stops = map.stations.filter((s) => s.at[0] === i).map((s) => s.at[1]).sort((a, b) => a - b);
      const ends = [0, ...stops, run[n - 1]];
      const time = ends.slice(1).reduce((t, s, k) => t + (s - ends[k]) / SPEED + 4 + DWELL, 0);
      return { ...l, n, run, length: run[n - 1], stops: ends, time };
    });
    this.makeCars();
  }

  /** Position, height and direction at a distance along a line. */
  private sample(t: Track, s: number, out: { x: number; y: number; z: number; dx: number; dz: number }) {
    let lo = 0;
    let hi = t.n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (t.run[m] <= s) lo = m;
      else hi = m;
    }
    const d = t.run[hi] - t.run[lo] || 1;
    const k = (s - t.run[lo]) / d;
    const p = t.pts;
    out.x = p[lo * 3] + (p[hi * 3] - p[lo * 3]) * k;
    out.z = p[lo * 3 + 1] + (p[hi * 3 + 1] - p[lo * 3 + 1]) * k;
    out.y = p[lo * 3 + 2] + (p[hi * 3 + 2] - p[lo * 3 + 2]) * k;
    out.dx = (p[hi * 3] - p[lo * 3]) / d;
    out.dz = (p[hi * 3 + 1] - p[lo * 3 + 1]) / d;
    return out;
  }

  /** Where a train is `time` seconds after leaving the first end: eases away from and into every stop. */
  private place(t: Track, time: number) {
    for (let k = 1; k < t.stops.length; k++) {
      const gap = t.stops[k] - t.stops[k - 1];
      const run = gap / SPEED + 4;
      if (time < run) {
        // Constant speed in the middle, smooth at both ends.
        const u = time / run;
        const r = Math.min(0.3, 8 / run);
        const v = 1 / (1 - r);
        const f = u < r ? (v * u * u) / (2 * r) : u > 1 - r ? 1 - (v * (1 - u) ** 2) / (2 * r) : v * (u - r / 2);
        return t.stops[k - 1] + gap * f;
      }
      time -= run;
      if (time < DWELL) return t.stops[k];
      time -= DWELL;
    }
    return t.length;
  }

  private makeCars() {
    const b = new MeshBuilder();
    const c = new MeshBuilder();
    const L = CAR - 0.7;
    // Stainless body with a rounded roof, dark window band, doors; the coloured band is its own mesh.
    const s = new THREE.Shape();
    s.moveTo(-1.42, 0);
    s.lineTo(1.42, 0);
    s.lineTo(1.46, 2.3);
    s.quadraticCurveTo(1.42, 2.95, 0.7, 3.05);
    s.lineTo(-0.7, 3.05);
    s.quadraticCurveTo(-1.42, 2.95, -1.46, 2.3);
    s.closePath();
    b.add(new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false, curveSegments: 6 }).translate(0, 0.75, -L / 2), '#cfd4d8', 'metal');
    for (const k of [-1, 1]) {
      b.add(boxAt(0.03, 0.95, L - 1.2, k * 1.452, 2.05, 0), '#12181d', 'window');
      for (let i = 0; i < 4; i++) {
        const z = -L / 2 + (L * (i + 0.5)) / 4;
        b.add(boxAt(0.035, 1.95, 1.36, k * 1.458, 0.95, z), '#aeb6bc', 'metal').add(boxAt(0.036, 0.8, 0.5, k * 1.462, 1.98, z - 0.34), '#12181d', 'window').add(boxAt(0.036, 0.8, 0.5, k * 1.462, 1.98, z + 0.34), '#12181d', 'window');
      }
      c.add(boxAt(0.03, 0.34, L - 0.1, k * 1.456, 1.36, 0), '#ffffff', 'paint').add(boxAt(0.03, 0.16, L - 0.1, k * 1.462, 3.12, 0), '#ffffff', 'paint');
      b.add(boxAt(2.5, 1.35, 0.05, 0, 1.75, k * (L / 2 + 0.01)), '#12181d', 'window');
      b.add(boxAt(0.32, 0.14, 0.05, -0.95, 1.1, k * (L / 2 + 0.03)), '#fff7dd', 'lamp').add(boxAt(0.32, 0.14, 0.05, 0.95, 1.1, k * (L / 2 + 0.03)), '#fff7dd', 'lamp');
      for (const w of [-7, 7]) b.add(new THREE.CylinderGeometry(0.42, 0.42, 0.14, 16).rotateZ(Math.PI / 2).translate(k * 0.75, 0.42, w + 1), '#2b2d30', 'metal').add(new THREE.CylinderGeometry(0.42, 0.42, 0.14, 16).rotateZ(Math.PI / 2).translate(k * 0.75, 0.42, w - 1), '#2b2d30', 'metal');
    }
    b.add(boxAt(2.3, 0.45, L - 1, 0, 0.32, 0), '#3a3d40', 'metal').add(boxAt(1.7, 0.35, 4, 0, 3.78, 4), '#9aa1a6', 'metal').add(boxAt(1.7, 0.35, 4, 0, 3.78, -4), '#9aa1a6', 'metal');
    const inst = (m: THREE.Mesh) => {
      const im = new THREE.InstancedMesh(m.geometry, m.material as THREE.Material, 120);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = true;
      this.group.add(im);
      return im;
    };
    this.cars = (b.build(this.materials).children as THREE.Mesh[]).map(inst);
    this.tint = (c.build(this.materials).children as THREE.Mesh[]).map(inst);
    for (const im of this.tint) for (let i = 0; i < 120; i++) im.setColorAt(i, new THREE.Color('#fff'));
  }

  private frame(x: number, y: number, z: number, angle: number) {
    // Local +x runs along the line.
    return new THREE.Matrix4().makeRotationY(-angle).setPosition(x, y, z);
  }

  /** A stretch of viaduct: trough deck on tapered piers, with rails where trains run. */
  private span(t: Track, i0: number, i1: number) {
    const b = new MeshBuilder();
    const ring: Array<[number, number]> = [[-HALF, 1.15], [-HALF, -0.15], [-2.3, -1.9], [2.3, -1.9], [HALF, -0.15], [HALF, 1.15], [HALF - 0.28, 1.15], [HALF - 0.28, 0], [-HALF + 0.28, 0], [-HALF + 0.28, 1.15]];
    const strip = (profile: Array<[number, number]>, color: string, key: MatKey, closed: boolean) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const m = profile.length;
      for (let k = i0; k <= i1; k++) {
        const a = Math.max(0, k - 1);
        const c = Math.min(t.n - 1, k + 1);
        const dx = t.pts[c * 3] - t.pts[a * 3];
        const dz = t.pts[c * 3 + 1] - t.pts[a * 3 + 1];
        const l = Math.hypot(dx, dz) || 1;
        const [nx, nz] = [-dz / l, dx / l];
        for (const [u, v] of profile) pos.push(t.pts[k * 3] + nx * u, t.pts[k * 3 + 2] + v, t.pts[k * 3 + 1] + nz * u);
        if (k > i0) for (let q = 0; q < (closed ? m : m - 1); q++) {
          const p0 = (k - 1 - i0) * m + q;
          const p1 = (k - 1 - i0) * m + ((q + 1) % m);
          idx.push(p0, p0 + m, p1, p1, p0 + m, p1 + m);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const f = g.toNonIndexed();
      f.computeVertexNormals();
      b.add(f, color, key);
    };
    strip(ring, t.id === 'mrts' ? '#b3ab9d' : '#cfcac0', 'concrete', true);
    if (t.open) {
      for (const k of [-1, 1]) for (const r of [-0.76, 0.76]) {
        const u = k * TRACK + r;
        strip([[u + 0.05, 0.02], [u + 0.05, 0.2], [u - 0.05, 0.2], [u - 0.05, 0.02]], '#8a8f94', 'metal', false);
      }
      // A line of its colour along the parapet.
      for (const k of [-1, 1]) strip(k > 0 ? [[HALF + 0.02, 0.86], [HALF + 0.02, 1.06]] : [[-HALF - 0.02, 1.06], [-HALF - 0.02, 0.86]], t.color, 'smooth', false);
    }
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    const S0 = Math.ceil(t.run[i0] / 27) * 27;
    const leg = (m: THREE.Matrix4, u: number, h: number, r: number) => {
      b.add(cylAt(r - 0.1, r, h, 0, 0, u, 16), '#c6c0b5', 'concrete', m);
      b.add(cylAt(r + 0.03, r + 0.03, 0.9, 0, 0.35, u, 16), '#f0c419', 'smooth', m).add(cylAt(r + 0.04, r + 0.04, 0.3, 0, 0.65, u, 16), '#1b1c1e', 'smooth', m);
      const q = new THREE.Vector3(0, 0, u).applyMatrix4(m);
      this.colliders.addCentered(q.x, q.z, 1.8, 1.8, h);
    };
    for (let s0 = S0; s0 < t.run[i1]; s0 += 27) {
      // Keep out of the traffic: slide a pier along or a little sideways, else straddle the road with a two-legged frame.
      const free = (s: number, u: number) => {
        this.sample(t, Math.min(t.length, Math.max(0, s)), p);
        return this.streets.offLane(p.x - p.dz * u, p.z + p.dx * u);
      };
      let s = s0;
      let legs: number[] = [];
      for (const [ds, u] of [[0, 0], [3, 0], [-3, 0], [6, 0], [-6, 0], [9, 0], [-9, 0], [0, 1.6], [0, -1.6], [5, 1.6], [-5, 1.6], [5, -1.6], [-5, -1.6]]) if (free(s0 + ds, u)) {
        s = s0 + ds;
        legs = [u];
        break;
      }
      for (const ds of [0, 5, -5, 9, -9]) {
        if (legs.length) break;
        const side = (k: number) => Array.from({ length: 13 }, (_, i) => k * (4 + i)).find((u) => free(s0 + ds, u));
        const a = side(-1);
        const c = side(1);
        if (a !== undefined && c !== undefined) {
          s = s0 + ds;
          legs = [a, c];
        }
      }
      this.sample(t, Math.min(t.length, Math.max(0, s)), p);
      if (p.y < 5) continue;
      if (!legs.length) {
        this.unsupported++;
        continue;
      }
      this.supported++;
      const m = this.frame(p.x, 0, p.z, Math.atan2(p.dz, p.dx));
      const h = p.y - 1.9;
      if (legs.length === 1) {
        leg(m, legs[0], h - 1.5, 1.05);
        const cap = new THREE.Shape([new THREE.Vector2(-1, 0), new THREE.Vector2(1, 0), new THREE.Vector2(3.1, 1.1), new THREE.Vector2(3.1, 1.6), new THREE.Vector2(-3.1, 1.6), new THREE.Vector2(-3.1, 1.1)]);
        b.add(new THREE.ExtrudeGeometry(cap, { depth: 1.9, bevelEnabled: false }).translate(0, h - 1.6, -0.95).rotateY(Math.PI / 2), '#bdb7ab', 'concrete', m);
      } else {
        for (const u of legs) leg(m, u, h - 1.5, 0.95);
        b.add(boxAt(2, 1.6, legs[1] - legs[0] + 2.2, 0, h - 1.55, (legs[0] + legs[1]) / 2), '#bdb7ab', 'concrete', m);
      }
    }
    return b.build(this.materials);
  }

  private sign(text: string, color: string, open: boolean) {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = color;
    g.fillRect(0, 0, 1024, 128);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(72, 64, 44, 0, 7);
    g.fill();
    g.fillStyle = color;
    g.font = '800 64px "Big Shoulders Display", Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('M', 72, 68);
    g.fillStyle = '#ffffff';
    g.font = '700 58px "DM Sans Variable", system-ui, sans-serif';
    g.fillText(open ? text : `${text} (coming soon)`, 570, 68, 860);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.25 });
  }

  /** An elevated station with platforms and a curved roof, or the entrance to an underground one. */
  private station(s: MetroStation) {
    const line = this.map.lines[s.at[0]];
    const b = new MeshBuilder();
    const m = this.frame(s.x, 0, s.z, s.angle);
    const name = this.sign(s.name, line.color, s.open);
    const group = new THREE.Group();
    const board = (w: number, h: number, x: number, y: number, z: number, back: boolean) => {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(w, h), name);
      q.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeRotationY(back ? Math.PI : 0).setPosition(x, y, z)));
      group.add(q);
    };
    if (s.h > 5) {
      const L = 128;
      const y = s.h;
      for (const k of [-1, 1]) {
        b.add(boxAt(L, 1.0, 3.8, 0, y + 0.05, k * 6.7), '#d9d4c9', 'concrete', m).add(boxAt(L, 0.03, 0.4, 0, y + 1.05, k * 5.05), '#f0c419', 'smooth', m);
        b.add(boxAt(L, 1.3, 0.2, 0, y + 1.05, k * 8.6), '#e9e6de', 'flat', m).add(boxAt(L, 2.2, 0.06, 0, y + 2.4, k * 8.62), '#9fb7bd', 'clear', m).add(boxAt(L, 0.5, 0.3, 0, y + 4.5, k * 8.62), line.color, 'smooth', m);
        for (let i = -6; i <= 6; i++) b.add(boxAt(0.35, 5, 0.35, i * 10, y + 1, k * 8.3), '#aab1b6', 'metal', m);
      }
      // Roof: a shallow vault in standing-seam sheet over the tracks.
      const g = new THREE.CylinderGeometry(14, 14, L + 6, 28, 1, true, Math.PI / 2 - 0.72, 1.44).rotateZ(Math.PI / 2).rotateX(Math.PI / 2 * 0);
      g.translate(0, 0, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getZ(i), Math.abs(p.getY(i)) + 1e-6);
        p.setXYZ(i, p.getX(i), y + 6 + Math.cos(a * 1.25) * 3 - 1.4, Math.sin(a) * 14.6);
      }
      g.computeVertexNormals();
      b.add(g, '#dfe4e7', 'canvas', m);
      b.add(g.clone().translate(0, -0.15, 0), '#8f979c', 'canvas', m);
      // Concourse below, on portal columns, with stairs to the street.
      if (y > 8.5) b.add(boxAt(58, 3.4, 17, 0, y - 5.6, 0), '#e4dfd3', 'flat', m).add(boxAt(58.2, 1.5, 17.2, 0, y - 4.7, 0), '#1b272c', 'window', m).add(boxAt(58.4, 0.45, 17.4, 0, y - 2.4, 0), line.color, 'smooth', m);
      for (let i = -4; i <= 4; i++) for (const k of [-1, 1]) {
        const q = new THREE.Vector3(i * 14, 0, k * 7).applyMatrix4(m);
        if (!this.streets.offLane(q.x, q.z)) continue;
        b.add(cylAt(0.7, 0.75, y - 0.6, i * 14, 0, k * 7, 14), '#c6c0b5', 'concrete', m);
        this.colliders.addCentered(q.x, q.z, 1.3, 1.3, y);
      }
      for (const k of [-1, 1]) {
        const run = 11;
        b.add(new THREE.BoxGeometry(run + 2, 0.5, 3).rotateZ(Math.atan2(y - 5.6, run)).translate(k * 34, (y - 5.6) / 2, k * 11), '#cfcac0', 'concrete', m).add(new THREE.BoxGeometry(run + 3, 0.12, 3.8).rotateZ(Math.atan2(y - 5.6, run)).translate(k * 34, (y - 5.6) / 2 + 3.2, k * 11), line.color, 'canvas', m);
        board(16, 2, 0, y - 3.95 + 0.4, k * 8.75, k < 0);
        board(20, 2.4, 40, y + 3.3, k * 8.95, k < 0);
        board(20, 2.4, -40, y + 3.3, k * 8.95, k < 0);
      }
    } else {
      // Glass canopy over the stairs, with a lit pylon.
      for (const k of [-1, 1]) {
        const x = k * 26;
        const z = k * 13;
        b.add(boxAt(12, 1.0, 0.25, x, 0, z - 2.4), '#cfcac0', 'concrete', m).add(boxAt(12, 1.0, 0.25, x, 0, z + 2.4), '#cfcac0', 'concrete', m).add(boxAt(0.25, 1.0, 4.6, x - 6, 0, z), '#cfcac0', 'concrete', m);
        b.add(boxAt(12, 2.1, 0.06, x, 1, z - 2.4), '#9fb7bd', 'clear', m).add(boxAt(12, 2.1, 0.06, x, 1, z + 2.4), '#9fb7bd', 'clear', m);
        b.add(new THREE.BoxGeometry(13.4, 0.16, 6).rotateZ(0.07).translate(x, 3.5, z), line.color, 'canvas', m).add(boxAt(11.6, 0.06, 4.5, x, 0.03, z), '#1b1c1e', 'rubber', m);
        for (let i = 0; i < 4; i++) for (const e of [-1, 1]) b.add(boxAt(0.14, 3.4, 0.14, x - 5.8 + i * 3.87, 0, z + e * 2.4), '#8b929b', 'metal', m);
        b.add(boxAt(0.5, 5.4, 1.5, x + 8.4, 0, z), line.color, 'smooth', m).add(boxAt(0.54, 0.9, 1.1, x + 8.4, 4.1, z), '#ffffff', 'lamp', m);
        board(8, 1, x, 3.05, z + 2.52, false);
        board(8, 1, x, 3.05, z - 2.52, true);
        const q = new THREE.Vector3(x, 0, z).applyMatrix4(m);
        this.colliders.addCentered(q.x, q.z, 5, 5, 3.4);
      }
    }
    group.add(b.build(this.materials));
    return group;
  }

  private plan(x: number, z: number) {
    this.at.set(x, z);
    this.queue = [];
    this.tracks.forEach((t, k) => {
      for (let i = 0; i < t.n - 1; i += CHUNK) {
        const j = Math.min(t.n - 1, i + CHUNK);
        const c = Math.floor((i + j) / 2);
        const d = Math.hypot(t.pts[c * 3] - x, t.pts[c * 3 + 1] - z);
        if (Math.max(t.pts[i * 3 + 2], t.pts[c * 3 + 2], t.pts[j * 3 + 2]) < 1.2) continue;
        this.want(`${k}:${i}`, d, () => this.span(t, i, j));
      }
    });
    this.map.stations.forEach((s, k) => this.want(`s${k}`, Math.hypot(s.x - x, s.z - z), () => this.station(s)));
    this.queue.sort((a, b) => a.d - b.d);
  }

  private want(key: string, d: number, make: () => THREE.Group) {
    const g = this.pieces.get(key);
    if (g) g.visible = d < REACH + 350;
    else if (d < REACH) this.queue.push({ key, d, make });
  }

  /** Builds what is near at once; for arriving somewhere. */
  settle(x: number, z: number, reach = 500) {
    this.plan(x, z);
    while (this.queue.length && this.queue[0].d < reach) this.build();
  }

  private build() {
    const q = this.queue.shift()!;
    const g = q.make();
    this.pieces.set(q.key, g);
    this.group.add(g);
  }

  update(dt: number, x: number, z: number) {
    this.t += dt;
    if (Math.hypot(x - this.at.x, z - this.at.y) > 90) this.plan(x, z);
    if (this.queue.length) this.build();
    // Trains.
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    let n = 0;
    const trainLength = CARS * CAR;
    for (const t of this.tracks) {
      if (!t.open || t.length < 3000) continue;
      const trains = Math.ceil(t.time / HEADWAY);
      for (const way of [1, -1]) {
        for (let k = 0; k < trains; k++) {
          const time = (((this.t + k * (t.time / trains) + (way < 0 ? 37 : 0)) % t.time) + t.time) % t.time;
          const s = this.place(t, time);
          for (let q = 0; q < CARS && n < 120; q++) {
            let at = s + trainLength / 2 - (q + 0.5) * CAR;
            if (at < 2 || at > t.length - 2) continue;
            if (way < 0) at = t.length - at;
            this.sample(t, at, p);
            if (p.y < -5 || Math.abs(p.x - x) + Math.abs(p.z - z) > 1500) continue;
            // Left-hand running, like the roads.
            m.makeRotationY(Math.atan2(p.dx, p.dz)).setPosition(p.x + p.dz * TRACK * way, p.y + 0.2, p.z - p.dx * TRACK * way);
            for (const im of this.cars) im.setMatrixAt(n, m);
            for (const im of this.tint) {
              im.setMatrixAt(n, m);
              im.setColorAt(n, c.set(t.color));
            }
            n++;
          }
        }
      }
    }
    for (const im of [...this.cars, ...this.tint]) {
      im.count = n;
      im.visible = n > 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
