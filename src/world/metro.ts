import * as THREE from 'three';
import { MeshBuilder, boxAt, cylAt } from './builder';
import type { Colliders } from './colliders';
import { floors } from './floors';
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
const SPEED = 21;
const DWELL = 16;
const HEADWAY = 95; // seconds between trains
const REACH = 950;
const CHUNK = 20; // points per built piece

/** A train someone may ride: which line, direction and place in the timetable. */
export interface Train {
  track: number;
  way: 1 | -1;
  k: number;
}

/** Where a train is right now. */
export interface TrainState {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  line: MetroLine;
  /** Standing with its doors open here. */
  at: MetroStation | null;
  next: MetroStation | null;
}

interface Track extends MetroLine {
  n: number;
  /** Distance along the line at each point. */
  run: Float32Array;
  length: number;
  /** Stops in order, metres. */
  stops: number[];
  /** The station at each stop; the ends of the line may have none. */
  names: Array<MetroStation | null>;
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

  /** Ways up into each station: foot of the stairs, for prompts and for coming out of underground ones. */
  private doors = new Map<MetroStation, Array<{ x: number; z: number; turn?: number }>>();

  /** `solid` tells whether the ground at a point is loaded and free of buildings and carriageway. */
  constructor(private materials: Materials, private colliders: Colliders, private map: MetroMap, private streets: Streets, private solid: (x: number, z: number) => 'free' | 'taken' | 'unknown') {
    this.group.name = 'metro';
    this.tracks = map.lines.map((l, i) => {
      const n = l.pts.length / 3;
      const run = new Float32Array(n);
      for (let k = 1; k < n; k++) run[k] = run[k - 1] + Math.hypot(l.pts[k * 3] - l.pts[k * 3 - 3], l.pts[k * 3 + 1] - l.pts[k * 3 - 2]);
      const here = map.stations.filter((s) => s.at[0] === i).sort((a, b) => a.at[1] - b.at[1]);
      const ends = [0, ...here.map((s) => s.at[1]), run[n - 1]];
      const time = ends.slice(1).reduce((t, s, k) => t + (s - ends[k]) / SPEED + 4 + DWELL, 0);
      return { ...l, n, run, length: run[n - 1], stops: ends, names: [null, ...here, null], time };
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

  private clock(t: Track, way: number, k: number) {
    const trains = Math.ceil(t.time / HEADWAY);
    return (((this.t + k * (t.time / trains) + (way < 0 ? 37 : 0)) % t.time) + t.time) % t.time;
  }

  /** Which stop a train stands at (or -1) and which comes next, `time` seconds after leaving the first end. */
  private leg(t: Track, time: number): [number, number] {
    for (let k = 1; k < t.stops.length; k++) {
      time -= (t.stops[k] - t.stops[k - 1]) / SPEED + 4;
      if (time < 0) return [-1, k];
      time -= DWELL;
      if (time < 0) return [k, k];
    }
    return [-1, t.stops.length - 1];
  }

  /** A train running against the line's direction sees the stops the other way round. */
  private mirror(t: Track, way: number): Track {
    return way > 0 ? t : (this.mirrored.get(t) ?? this.reflect(t));
  }

  private mirrored = new Map<Track, Track>();
  private reflect(t: Track) {
    const m = { ...t, stops: t.stops.map((s) => t.length - s).reverse(), names: [...t.names].reverse() };
    this.mirrored.set(t, m);
    return m;
  }

  state(r: Train): TrainState {
    const t = this.tracks[r.track];
    const m = this.mirror(t, r.way);
    const time = this.clock(t, r.way, r.k);
    const s = this.place(m, time);
    const [at, next] = this.leg(m, time);
    const p = { x: 0, y: 0, z: 0, dx: 0, dz: 0 };
    this.sample(t, r.way > 0 ? s : t.length - s, p);
    return {
      x: p.x + p.dz * TRACK * r.way, y: p.y, z: p.z - p.dx * TRACK * r.way, heading: Math.atan2(p.dx * r.way, p.dz * r.way), line: t,
      speed: at >= 0 ? 0 : Math.abs(this.place(m, Math.min(t.time - 0.01, time + 0.5)) - s) * 2, at: at >= 0 ? m.names[at] : null, next: m.names[next] ?? null,
    };
  }

  /** The closest running train above ground, for its sound. */
  nearestTrain(x: number, z: number) {
    let best: { d: number; v: number } | null = null;
    for (let i = 0; i < this.tracks.length; i++) {
      const t = this.tracks[i];
      if (!t.open || t.length < 3000) continue;
      for (const way of [1, -1] as const) for (let k = 0; k < Math.ceil(t.time / HEADWAY); k++) {
        const s = this.state({ track: i, way, k });
        const d = Math.hypot(s.x - x, s.z - z);
        if (s.y > -2 && d < 140 && (!best || d < best.d)) best = { d, v: s.speed };
      }
    }
    return best;
  }

  /** A train with its doors open beside someone on a platform. */
  boardable(x: number, y: number, z: number): Train | null {
    for (let i = 0; i < this.tracks.length; i++) {
      const t = this.tracks[i];
      if (!t.open || t.length < 3000 || !t.names.some((s) => s && s.h > 5 && Math.abs(s.h + 1.05 - y) < 0.8 && Math.hypot(s.x - x, s.z - z) < 70)) continue;
      for (const way of [1, -1] as const) for (let k = 0; k < Math.ceil(t.time / HEADWAY); k++) {
        const s = this.state({ track: i, way, k });
        if (!s.at) continue;
        const dx = x - s.x;
        const dz = z - s.z;
        const along = dx * Math.sin(s.heading) + dz * Math.cos(s.heading);
        const across = dx * Math.cos(s.heading) - dz * Math.sin(s.heading);
        if (Math.abs(along) < (CARS * CAR) / 2 && Math.abs(across) < 6.5) return { track: i, way, k };
      }
    }
    return null;
  }

  /** Foot of the stairs of a station, facing up them. */
  way(s: MetroStation) {
    return this.doors.get(s)?.[0] ?? null;
  }

  /** Underground stations have no hall of ours to wait in: from the entrance one goes straight to the next train. */
  entrance(x: number, z: number) {
    for (const [s, list] of this.doors) if (s.open && s.h < 5 && this.tracks[s.at[0]].length > 3000 && list.some((d) => Math.hypot(d.x - x, d.z - z) < 7)) return s;
    return null;
  }

  /** Moves the timetable on (nobody can see it from the street) until a train stands at this station; returns that train. */
  hail(s: MetroStation): Train | null {
    for (let j = 0; j < 400; j++, this.t += 1) for (const way of [1, -1] as const) for (let k = 0; k < Math.ceil(this.tracks[s.at[0]].time / HEADWAY); k++) {
      const r: Train = { track: s.at[0], way, k };
      if (this.state(r).at === s) {
        // Early in its stop, so there is time to look round.
        return r;
      }
    }
    return null;
  }

  /** Where someone stands after getting off here: on the platform beside the train, or in the street by an underground entrance. */
  exit(s: MetroStation, r: Train) {
    const st = this.state(r);
    if (s.h < 5) return { ...(this.doors.get(s)?.[0] ?? { x: s.x, z: s.z }), y: null, heading: st.heading };
    // Platforms are on the outer side of each track: to the left of a train that keeps left.
    const m = this.frame(s.x, 0, s.z, s.angle);
    const side = Math.sign(new THREE.Vector3(st.x, 0, st.z).applyMatrix4(m.clone().invert()).z) || 1;
    const p = new THREE.Vector3(-6, 0, side * 6).applyMatrix4(m);
    return { x: p.x, z: p.z, y: s.h + 1.05, heading: Math.atan2(p.x - st.x, p.z - st.z) };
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
      const top = y + 1.05; // platforms
      const hall = y - 5.6; // floor of the ticket hall
      // Stairs from the hall come up through a gap in each platform.
      const [g0, g1] = [14.2, 26.4];
      for (const k of [-1, 1]) {
        const slab = (x0: number, x1: number, z0: number, z1: number) => b.add(boxAt(x1 - x0, 1.0, z1 - z0, (x0 + x1) / 2, y + 0.05, (k * (z0 + z1)) / 2), '#d9d4c9', 'concrete', m);
        slab(-L / 2, g0, 4.8, 8.6);
        slab(g1, L / 2, 4.8, 8.6);
        slab(g0, g1, 4.8, 6.55);
        b.add(boxAt(L, 0.03, 0.4, 0, top, k * 5.05), '#f0c419', 'smooth', m);
        for (const [x0, x1, z0, z1] of [[-L / 2 + 0.4, g0, 5.0, 8.25], [g1, L / 2 - 0.4, 5.0, 8.25], [g0, g1, 5.0, 6.4]]) floors.add(m, x0, x1, k > 0 ? z0 : -z1, k > 0 ? z1 : -z0, top);
        b.add(boxAt(L, 1.3, 0.2, 0, top, k * 8.6), '#e9e6de', 'flat', m).add(boxAt(L, 2.2, 0.06, 0, y + 2.4, k * 8.62), '#9fb7bd', 'clear', m).add(boxAt(L, 0.5, 0.3, 0, y + 4.5, k * 8.62), line.color, 'smooth', m);
        for (let i = -6; i <= 6; i++) b.add(boxAt(0.35, 5, 0.35, i * 10, y + 1, k * 8.3), '#aab1b6', 'metal', m);
        // Benches, name boards and lamps along the platform.
        for (const x of [-48, -28, -8, 40, 54]) b.add(boxAt(2.4, 0.08, 0.5, x, top + 0.45, k * 7.7), '#7a4a2a', 'canvas', m).add(boxAt(2.2, 0.45, 0.1, x, top, k * 7.7), '#5b6167', 'metal', m);
        for (let i = -5; i <= 5; i++) b.add(boxAt(3, 0.08, 0.2, i * 11, y + 5.6, k * 6.6), '#fff7e0', 'lamp', m);
        for (const x of [-36, 0, 46]) for (const f of [false, true]) board(4.4, 0.55, x, top + 2.75, k * 7.05 + (f ? -0.04 : 0.04), f);
        // The flight up from the hall.
        const n = Math.round((top - hall) / 0.17);
        for (let i = 0; i < n; i++) b.add(boxAt((g1 - g0 - 0.4) / n + 0.03, 0.17, 1.75, g0 + 0.4 + ((g1 - g0 - 0.4) * (i + 0.5)) / n, hall + ((top - hall) * i) / n, k * 7.5), i % 2 ? '#c9c3b7' : '#bdb7aa', 'concrete', m);
        b.add(new THREE.BoxGeometry(Math.hypot(g1 - g0 - 0.4, top - hall), 0.3, 1.8).rotateZ(Math.atan2(top - hall, g1 - g0 - 0.4)).translate((g0 + 0.4 + g1) / 2, (hall + top) / 2 - 0.3, k * 7.5), '#b0a99c', 'concrete', m);
        floors.add(m, g0 + 0.2, g1 + 0.05, k > 0 ? 6.75 : -8.3, k > 0 ? 8.3 : -6.75, hall, top);
        b.add(boxAt(g1 - g0, 1.0, 0.06, (g0 + g1) / 2, top, k * 6.58), '#aab1b6', 'metal', m).add(boxAt(0.06, 1.0, 1.9, g0, top, k * 7.55), '#aab1b6', 'metal', m);
      }
      // Roof: a shallow vault in standing-seam sheet over the tracks.
      const g = new THREE.CylinderGeometry(14, 14, L + 6, 28, 1, true, Math.PI / 2 - 0.72, 1.44).rotateZ(Math.PI / 2);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getZ(i), Math.abs(p.getY(i)) + 1e-6);
        p.setXYZ(i, p.getX(i), y + 6 + Math.cos(a * 1.25) * 3 - 1.4, Math.sin(a) * 14.6);
      }
      g.computeVertexNormals();
      // Seen from the platform: the same vault facing down, with ribs.
      const under = g.clone().translate(0, -0.15, 0);
      under.setIndex(Array.from(under.index!.array).reverse());
      under.computeVertexNormals();
      b.add(g, '#dfe4e7', 'canvas', m).add(under, '#b9c0c4', 'canvas', m);
      // Ways up: on each side of the road, stairs that land on the pavement, and a footbridge from their head to the hall.
      const up = hall / 0.58; // length of the flight
      const ways: Array<{ k: number; x: number; u: number; dir: number }> = [];
      const v = new THREE.Vector3();
      const free = (x: number, z: number) => this.solid(v.set(x, 0, z).applyMatrix4(m).x, v.z) === 'free' && this.streets.offLane(v.x, v.z);
      for (const k of [-1, 1]) {
        let done = false;
        for (let u = 11.5; u < 46 && !done; u += 1.5) for (const x of [-20, -8, 8, 20, -26, 26]) {
          for (const dir of x < 0 ? [-1, 1] : [1, -1]) {
            let ok = true;
            // Clear ground at the foot and under the whole flight, with room to walk up to it.
            for (let q = -1.6; q <= up + 3.4 && ok; q += 1.2) for (const w of [-1.9, 0, 1.9]) if (!free(x + dir * (1.6 + q), k * u + w)) {
              ok = false;
              break;
            }
            if (!ok) continue;
            ways.push({ k, x, u, dir });
            done = true;
            break;
          }
          if (done) break;
        }
      }
      // Ticket hall: floor, glass walls with openings for the bridges, gates, counters, lights.
      const H = 28.8;
      b.add(boxAt(H * 2, 0.55, 17, 0, hall - 0.55, 0), '#cfc9bd', 'concrete', m).add(boxAt(H * 2 - 0.4, 0.02, 16.6, 0, hall, 0), '#e6e1d6', 'paving', m);
      b.add(boxAt(H * 2 + 0.3, 0.42, 17.3, 0, hall - 0.5, 0), line.color, 'smooth', m).add(boxAt(H * 2 - 0.6, 0.1, 16.4, 0, hall - 0.62, 0), '#cfc9bd', 'concrete', m);
      floors.add(m, -H + 0.4, H - 0.4, -8.1, 8.1, hall);
      const ceiling = y - 2.05;
      for (const k of [-1, 1]) {
        const gap = ways.find((w) => w.k === k);
        const spans = gap ? [[-H, gap.x - 1.7], [gap.x + 1.7, H]] : [[-H, H]];
        for (const [x0, x1] of spans) {
          if (x1 - x0 < 0.2) continue;
          b.add(boxAt(x1 - x0, 0.9, 0.16, (x0 + x1) / 2, hall, k * 8.45), '#e9e6de', 'flat', m).add(boxAt(x1 - x0, ceiling - hall - 1.3, 0.05, (x0 + x1) / 2, hall + 0.9, k * 8.45), '#9fb7bd', 'clear', m);
          for (let x = x0; x <= x1; x += 3.2) b.add(boxAt(0.09, ceiling - hall - 0.4, 0.12, x, hall + 0.4, k * 8.45), '#7d868d', 'metal', m);
        }
        b.add(boxAt(H * 2, 0.45, 0.3, 0, ceiling - 0.45, k * 8.45), line.color, 'smooth', m);
        b.add(boxAt(0.05, ceiling - hall - 0.9, 16.8, k * H, hall + 0.9, 0), '#9fb7bd', 'clear', m).add(boxAt(0.16, 0.9, 17, k * H, hall, 0), '#e9e6de', 'flat', m);
        board(16, 1.5, 0, hall - 1.0, k * 8.72, k < 0);
        for (const x of [-40, 40]) board(20, 2.4, x, y + 3.3, k * 8.95, k < 0);
        // Lamps under the deck.
        for (let i = -4; i <= 4; i++) b.add(boxAt(0.25, 0.07, 3.4, i * 6.2, ceiling - 0.1, k * 5.2), '#fff7e0', 'lamp', m);
        // Counter, ticket machines, route map.
        b.add(boxAt(0.8, 2.1, 0.7, k * 24, hall, -k * 7.6), '#2b6cb0', 'smooth', m).add(boxAt(0.6, 0.6, 0.06, k * 24, hall + 1.2, -k * 7.22), '#bfe9ff', 'lamp', m).add(boxAt(0.8, 2.1, 0.7, k * 22.6, hall, -k * 7.6), '#2b6cb0', 'smooth', m).add(boxAt(0.6, 0.6, 0.06, k * 22.6, hall + 1.2, -k * 7.22), '#bfe9ff', 'lamp', m);
      }
      b.add(boxAt(5, 1.1, 0.7, 0, hall, -6.4), '#d9d4c9', 'concrete', m).add(boxAt(5.2, 0.08, 0.9, 0, hall + 1.1, -6.4), '#5b3a22', 'canvas', m).add(boxAt(5, 0.5, 0.1, 0, hall + 2.5, -6.7), line.color, 'smooth', m);
      // Gates across the way to the stairs: slim posts with lit tops, wide enough apart to walk between.
      for (let i = -5; i <= 5; i++) b.add(boxAt(1.5, 1.0, 0.16, 10.5, hall, i * 1.35), '#c9ced1', 'metal', m).add(boxAt(1.4, 0.04, 0.12, 10.5, hall + 1.0, i * 1.35), i % 2 ? '#6fe08a' : '#fff7e0', 'lamp', m);
      for (let i = -4; i <= 4; i++) for (const k of [-1, 1]) {
        // Columns keep clear of the stairs inside and the lanes outside.
        const cz = k * (i === 1 || i === 2 ? 5.3 : 7);
        const q = new THREE.Vector3(i * 14, 0, cz).applyMatrix4(m);
        if (!this.streets.offLane(q.x, q.z)) continue;
        b.add(cylAt(0.6, 0.7, y - 0.6, i * 14, 0, cz, 14), '#c6c0b5', 'concrete', m);
        this.colliders.addCentered(q.x, q.z, 1.3, 1.3, y);
      }
      const doors: Array<{ x: number; z: number; turn: number }> = [];
      for (const w of ways) {
        const z = w.k * w.u;
        // Bridge.
        const z0 = w.k * 8.3;
        const mid = (z0 + z + w.k * 1.7) / 2;
        const len = Math.abs(z + w.k * 1.7 - z0);
        b.add(boxAt(3.4, 0.4, len, w.x, hall - 0.4, mid), '#cfc9bd', 'concrete', m).add(boxAt(3.8, 0.12, len + 0.4, w.x, hall + 2.9, mid), line.color, 'canvas', m);
        for (const q of [-1, 1]) {
          const near = w.dir === q ? len - 3.4 : len; // open where the stairs leave it
          const c = z0 + (w.k * near) / 2;
          b.add(boxAt(0.08, 1.1, near, w.x + q * 1.66, hall, c), '#e9e6de', 'flat', m).add(boxAt(0.05, 1.7, near, w.x + q * 1.66, hall + 1.1, c), '#9fb7bd', 'clear', m);
          for (let d = 0; d <= len; d += 3) b.add(boxAt(0.1, 2.9, 0.1, w.x + q * 1.68, hall, z0 + w.k * d), '#7d868d', 'metal', m);
        }
        b.add(boxAt(3.4, 2.9, 0.08, w.x, hall, z + w.k * 1.7), '#9fb7bd', 'clear', m);
        floors.add(m, w.x - 1.5, w.x + 1.5, Math.min(w.k * 7.9, z + w.k * 1.5), Math.max(w.k * 7.9, z + w.k * 1.5), hall);
        // Flight: a frame whose x runs from the foot up to the bridge.
        const f = m.clone().multiply(new THREE.Matrix4().makeRotationY(w.dir > 0 ? Math.PI : 0).setPosition(w.x + w.dir * (1.5 + up), 0, z));
        const n = Math.round(hall / 0.165);
        for (let i = 0; i < n; i++) b.add(boxAt(up / n + 0.03, 0.18, 1.75, (up * (i + 0.5)) / n, (hall * i) / n, -0.75), i % 2 ? '#c9c3b7' : '#b9b3a6', 'concrete', f);
        // Escalator beside the steps.
        const tilt = Math.atan2(hall, up);
        const sl = Math.hypot(hall, up);
        const along = (h: number, t: number, wd: number, dz: number, color: string, key: MatKey) => b.add(new THREE.BoxGeometry(sl, t, wd).rotateZ(tilt).translate(up / 2, hall / 2 + h, dz), color, key, f);
        along(0.03, 0.16, 1.0, 0.85, '#2b2d30', 'metal');
        for (let i = 0; i < n; i += 1) b.add(boxAt(0.05, 0.1, 0.96, (up * i) / n, (hall * i) / n + 0.06, 0.85), '#8b9196', 'metal', f);
        for (const dz of [0.28, 1.42]) {
          along(0.55, 0.85, 0.07, dz, '#9fb7bd', 'clear');
          along(1.0, 0.09, 0.12, dz, '#141517', 'rubber');
        }
        along(-0.28, 0.35, 3.3, 0, '#c6c0b5', 'concrete');
        for (const q of [-1, 1]) {
          along(0.5, 1.0, 0.07, q * 1.68, '#e9e6de', 'flat');
          for (let i = 0; i <= 4; i++) b.add(boxAt(0.12, 4.4, 0.12, (up * i) / 4, (hall * i) / 4, q * 1.7), '#7d868d', 'metal', f);
        }
        along(4.4, 0.1, 3.9, 0, line.color, 'canvas');
        floors.add(f, -0.4, up + 0.3, -1.55, 1.55, 0.02 - (0.4 * hall) / up, hall + (0.3 * hall) / up);
        for (const q of [0.45, 0.75]) b.add(cylAt(0.4, 0.45, hall * q - 0.5, up * q, 0, 0, 12), '#c6c0b5', 'concrete', f);
        // Side walls, low where one could walk into them from the street.
        for (const q of [-1, 1]) for (let i = 0; i < 6; i++) {
          const a = v.set((up * i) / 6, 0, q * 1.75).applyMatrix4(f).clone();
          const c = v.set((up * (i + 1)) / 6, 0, q * 1.75).applyMatrix4(f).clone();
          const e = v.set((up * (i + 1)) / 6, 0, q * 1.9).applyMatrix4(f).clone();
          const o = v.set((up * i) / 6, 0, q * 1.9).applyMatrix4(f).clone();
          // Only as tall as the flight there, so those on the stairs pass over it.
          this.colliders.addShape(new Float32Array([a.x, a.z, c.x, c.z, e.x, e.z, o.x, o.z]), Math.max(0.9, (hall * i) / 6));
        }
        // Portal with the line's M.
        b.add(boxAt(0.4, 3.2, 0.4, -0.5, 0, -1.9), line.color, 'smooth', f).add(boxAt(0.4, 3.2, 0.4, -0.5, 0, 1.9), line.color, 'smooth', f).add(boxAt(0.5, 0.9, 4.4, -0.5, 3.0, 0), line.color, 'smooth', f);
        const s0 = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.53), name);
        s0.applyMatrix4(f.clone().multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2).setPosition(-0.78, 3.45, 0)));
        group.add(s0);
        // `turn`: the way up, for anyone put down here.
        const ahead = v.set(1, 0, 0).transformDirection(f).clone();
        const foot = v.set(-1.8, 0, 0).applyMatrix4(f);
        doors.push({ x: foot.x, z: foot.z, turn: Math.atan2(ahead.x, ahead.z) });
      }
      this.doors.set(s, doors);
    } else {
      // Glass canopy over the stairs, with a lit pylon.
      const spot = (k: number) => {
        const v = new THREE.Vector3();
        const ok = (x: number, z: number) => this.solid(v.set(x, 0, z).applyMatrix4(m).x, v.z) === 'free' && this.streets.offLane(v.x, v.z);
        for (let u = 10; u < 44; u += 1.5) for (const x of [k * 26, k * 12, 0, -k * 12, k * 40]) if ([-7, -3, 1, 5, 9.4].every((dx) => [-3, 0, 3].every((dz) => ok(x + dx, k * u + dz)))) return [x, k * u];
        return null;
      };
      for (const k of [-1, 1]) {
        const place = spot(k);
        if (!place) continue;
        const [x, z] = place;
        b.add(boxAt(12, 1.0, 0.25, x, 0, z - 2.4), '#cfcac0', 'concrete', m).add(boxAt(12, 1.0, 0.25, x, 0, z + 2.4), '#cfcac0', 'concrete', m).add(boxAt(0.25, 1.0, 4.6, x - 6, 0, z), '#cfcac0', 'concrete', m);
        b.add(boxAt(12, 2.1, 0.06, x, 1, z - 2.4), '#9fb7bd', 'clear', m).add(boxAt(12, 2.1, 0.06, x, 1, z + 2.4), '#9fb7bd', 'clear', m);
        b.add(new THREE.BoxGeometry(13.4, 0.16, 6).rotateZ(0.07).translate(x, 3.5, z), line.color, 'canvas', m).add(boxAt(11.6, 0.06, 4.5, x, 0.03, z), '#1b1c1e', 'rubber', m);
        for (let i = 0; i < 4; i++) for (const e of [-1, 1]) b.add(boxAt(0.14, 3.4, 0.14, x - 5.8 + i * 3.87, 0, z + e * 2.4), '#8b929b', 'metal', m);
        b.add(boxAt(0.5, 5.4, 1.5, x + 8.4, 0, z), line.color, 'smooth', m).add(boxAt(0.54, 0.9, 1.1, x + 8.4, 4.1, z), '#ffffff', 'lamp', m);
        board(8, 1, x, 3.05, z + 2.52, false);
        board(8, 1, x, 3.05, z - 2.52, true);
        const q = new THREE.Vector3(x, 0, z).applyMatrix4(m);
        this.colliders.addCentered(q.x, q.z, 5, 5, 3.4);
        const d = new THREE.Vector3(x + 7.4, 0, z).applyMatrix4(m);
        (this.doors.get(s) ?? this.doors.set(s, []).get(s)!).push({ x: d.x, z: d.z });
      }
    }
    group.add(b.build(this.materials));
    return group;
  }

  private waiting = false;
  private plan(x: number, z: number) {
    this.waiting = false;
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
    this.map.stations.forEach((s, k) => {
      const d = Math.hypot(s.x - x, s.z - z);
      // Its stairs need to know where the pavement is: wait for the ground around it.
      const known = [[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]].every(([u, v]) => this.solid(s.x + u, s.z + v) !== 'unknown');
      if (known || this.pieces.has(`s${k}`)) this.want(`s${k}`, d, () => this.station(s));
      else if (d < 700) this.waiting = true;
    });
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
    if (Math.hypot(x - this.at.x, z - this.at.y) > 90 || (this.waiting && !this.queue.length && Math.floor(this.t) !== Math.floor(this.t - dt))) this.plan(x, z);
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
          const s = this.place(this.mirror(t, way), this.clock(t, way, k));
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
