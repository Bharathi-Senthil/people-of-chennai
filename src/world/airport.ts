import * as THREE from 'three';
import { Rng } from '../core/rng';
import { FLEET, LIVERIES, PLANES, Wing, type PlaneKind } from '../entities/planes';
import { MeshBuilder, boxAt, cylAt, limb } from './builder';
import type { Colliders } from './colliders';
import { mapUrl } from './geo';
import type { Materials } from './materials';
import { lettering } from './towers';

interface Layout {
  runways: Array<{ name: string; a: [number, number]; b: [number, number]; w: number }>;
  landing: string;
  taxi: number[][];
  aprons: number[][];
  bridges: number[][];
  stands: Array<{ bay: string; x: number; z: number; turn: number }>;
  flights: Array<{ bay: string; into: number[]; out: number[] }>;
  sock: number[][];
  tower: number[][];
}

/** Polyline one can walk along by distance. */
class Line {
  readonly run: Float32Array;
  readonly length: number;
  constructor(readonly p: number[]) {
    const n = p.length / 2;
    this.run = new Float32Array(n);
    for (let i = 1; i < n; i++) this.run[i] = this.run[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    this.length = this.run[n - 1];
  }
  at(s: number) {
    const { run, p } = this;
    let lo = 0;
    let hi = run.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (run[m] <= s) lo = m;
      else hi = m;
    }
    const d = run[hi] - run[lo] || 1;
    const k = (s - run[lo]) / d;
    const [dx, dz] = [p[hi * 2] - p[lo * 2], p[hi * 2 + 1] - p[lo * 2 + 1]];
    return { x: p[lo * 2] + dx * k, z: p[lo * 2 + 1] + dz * k, turn: Math.atan2(dx, dz) };
  }
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  speed: number;
  phase: 'approach' | 'landing' | 'taxi' | 'parked' | 'pushback' | 'takeoff' | 'climb' | 'tour' | 'gone';
}

interface Flight {
  no: number;
  kind: PlaneKind;
  livery: string;
  bay: string;
  into: Line;
  out: Line;
  turn: number;
  /** Metres from the runway's start to where it turns off. */
  exit: number;
  city: string;
}

/** Cities with flights to and from Chennai. */
export const CITIES = ['Bengaluru', 'Coimbatore', 'Mumbai', 'Madurai', 'Delhi', 'Hyderabad', 'Tiruchirappalli', 'Kochi', 'Kolkata', 'Colombo', 'Singapore', 'Dubai', 'Pune', 'Thoothukudi'];

const GAP = 82;
const APPROACH = 78;
const TOUCH = 320; // metres past the threshold
const VREF = 70;
const TAKEOFF = 113 + GAP * 7;
const TAXI = 11;
const ease = (u: number) => u * u * (3 - 2 * u);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Chennai airport on its real layout: runways and taxiways with their paint, aeroplanes at the numbered bays, and flights that land, taxi in, wait, push back and leave. */
export class Airport {
  readonly group = new THREE.Group();
  private l!: Layout;
  private wings: Wing[] = [];
  private still: Array<{ wing: number; m: THREE.Matrix4 }> = [];
  private flights: Flight[] = [];
  private t = 400;
  private built = false;
  private dir = new THREE.Vector2();
  private start = new THREE.Vector2();
  private turn = 0;
  centre = new THREE.Vector2(Infinity, Infinity);
  /** The plane someone is aboard, on its tour of the city. */
  private touring: { flight: number; from: number } | null = null;
  private tour!: THREE.CatmullRomCurve3;
  private tourLength = 1;

  constructor(private materials: Materials, private colliders: Colliders) {
    this.group.name = 'airport';
  }

  async load() {
    this.l = (await (await fetch(mapUrl('airport.json'))).json()) as Layout;
    const r = this.l.runways.find((q) => q.name === this.l.landing)!;
    // Everything lands towards the west, coming in over the city.
    this.start.set(...r.b);
    this.dir.set(r.a[0] - r.b[0], r.a[1] - r.b[1]).normalize();
    this.turn = Math.atan2(this.dir.x, this.dir.y);
    this.centre.set((r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2 + 500);
  }

  /** Works out who flies from where: the bays beside the terminals, the shortest way in first. */
  private roster() {
    const rng = new Rng(77);
    const at = new Map(this.l.stands.map((s) => [s.bay, s]));
    const taken: Array<{ x: number; z: number }> = [];
    const pool = FLEET.flatMap((f, i) => Array<number>(f.share).fill(i));
    const list = this.l.flights.map((f) => ({ f, into: new Line(f.into), out: new Line(f.out) })).sort((a, b) => a.into.length + a.out.length * 0.4 - b.into.length - b.out.length * 0.4);
    for (const { f, into, out } of list) {
      if (this.flights.length === 10) break;
      const s = at.get(f.bay)!;
      if (taken.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 62)) continue;
      taken.push(s);
      const w = this.flights.length === 4 ? 3 : pool[Math.floor(rng.next() * pool.length)];
      const p0 = into.at(0);
      this.flights.push({
        no: this.flights.length, kind: FLEET[w].kind, livery: FLEET[w].livery, bay: f.bay, into, out, turn: s.turn, city: CITIES[this.flights.length % CITIES.length],
        exit: (p0.x - this.start.x) * this.dir.x + (p0.z - this.start.y) * this.dir.y,
      });
    }
    // Others spend the day on the far aprons.
    for (const s of this.l.stands) {
      if (rng.next() < 0.3 || taken.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < 44)) continue;
      const w = pool[Math.floor(rng.next() * pool.length)];
      if (FLEET[w].kind === 'b787') continue;
      taken.push(s);
      this.still.push({ wing: w, m: new THREE.Matrix4().makeRotationY(s.turn).setPosition(s.x, 0.09, s.z) });
      const c = PLANES[FLEET[w].kind];
      for (const d of [0, -c.length * 0.34, -c.length * 0.62]) this.colliders.addCentered(s.x + Math.sin(s.turn) * d, s.z + Math.cos(s.turn) * d, 3.2, 3.2, 5);
    }
    this.wings = FLEET.map((f, i) => new Wing(f.kind, LIVERIES[f.livery], this.materials, this.still.filter((s) => s.wing === i).length + this.flights.filter((q) => q.kind === f.kind && q.livery === f.livery).length));
    for (const w of this.wings) this.group.add(w.group);
    // A round trip for sightseers over what one knows from the ground: Porur, Ekkatuthangal, T. Nagar, Egmore, George Town, down the Marina to Besant Nagar, and in over Adyar.
    const end = this.along(3600);
    const back = this.along(TOUCH - APPROACH * VREF);
    const pts = [[end.x, 210, end.z], [end.x - 900, 290, end.z - 1300], [-12600, 320, -300], [-9600, 320, -300], [-6900, 310, 1300], [-3700, 300, -700], [-1200, 300, -3900], [900, 290, -5700], [2100, 270, -4300], [1950, 250, -1500], [1500, 260, 1500], [700, 290, 3300], [-900, 300, 3100], [back.x + 900, 296, back.z - 300], [back.x, this.glide(APPROACH * VREF), back.z]];
    this.tour = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'centripetal');
    this.tour.arcLengthDivisions = 600;
    this.tourLength = this.tour.getLength();
  }

  /** A point on the runway's line, metres from where landing planes cross its end. */
  private along(s: number) {
    return { x: this.start.x + this.dir.x * s, z: this.start.y + this.dir.y * s };
  }

  /** Height on a three-degree path with a flare. */
  private glide(before: number) {
    const h = Math.max(0, before) * Math.tan(THREE.MathUtils.degToRad(3));
    return h < 9 ? (h * h) / 18 + h * 0.5 * (h / 9) : h;
  }

  /** Where a flight is `c` seconds into its round. The nosewheel is the point that moves. */
  private pose(f: Flight, c: number): Pose {
    const nose = PLANES[f.kind].base;
    const on = (x: number, z: number, heading: number, rest: Partial<Pose>): Pose => ({ x, y: 0.09, z, heading, pitch: 0, roll: 0, speed: 0, phase: 'taxi', ...rest });
    if (c < APPROACH) {
      const d = -VREF * (APPROACH - c) + TOUCH;
      const p = this.along(d);
      const y = this.glide(TOUCH - d);
      return on(p.x, p.z, this.turn, { y: y + 0.09, pitch: -0.045 - 0.05 * Math.max(0, 1 - y / 25), roll: Math.sin(c * 0.7) * 0.012 * Math.min(1, y / 40), speed: VREF, phase: 'approach' });
    }
    c -= APPROACH;
    // Slows to walking pace-and-a-half for the turn-off.
    const roll = f.exit - TOUCH;
    const T = (2 * roll) / (VREF + TAXI + 3);
    if (c < T) {
      const v = VREF + ((TAXI + 3 - VREF) * c) / T;
      const p = this.along(TOUCH + ((VREF + v) / 2) * c);
      return on(p.x, p.z, this.turn, { pitch: -0.06 * Math.max(0, 1 - c / 3.5), speed: v, phase: 'landing' });
    }
    c -= T;
    const Tin = f.into.length / TAXI + 9;
    if (c < Tin) {
      const u = c / Tin;
      // Eases to a stop at the bay.
      const s = u < 0.9 ? (u / 0.95) * f.into.length : f.into.length * (0.9 / 0.95 + (1 - 0.9 / 0.95) * (1 - (1 - (u - 0.9) / 0.1) ** 2));
      const p = f.into.at(s);
      const q = f.into.at(Math.max(0, s - nose));
      const heading = s < nose ? this.turn + wrap(p.turn - this.turn) * (s / nose) : Math.atan2(p.x - q.x, p.z - q.z);
      return on(p.x, p.z, heading, { speed: u < 0.9 ? TAXI : TAXI * (1 - (u - 0.9) / 0.1) });
    }
    c += APPROACH + T;
    // Backwards from the take-off.
    const PUSH = 24;
    const back = Math.min(120, this.lead(f));
    const taxi = (f.out.length - back) / TAXI + 8;
    const off = TAKEOFF - taxi - PUSH - 4;
    const s0 = f.out.at(0);
    if (c < off) return on(s0.x, s0.z, f.turn, { phase: 'parked' });
    if (c < off + PUSH) {
      const u = ease((c - off) / PUSH);
      const p = f.out.at(u * back);
      const onward = f.out.at(Math.min(f.out.length, back + 6)).turn;
      return on(p.x, p.z, f.turn + wrap(onward - f.turn) * ease(Math.max(0, (u - 0.62) / 0.38)), { speed: 2, phase: 'pushback' });
    }
    if (c < TAKEOFF - 4) {
      const u = Math.max(0, c - off - PUSH) / taxi;
      const s = back + (f.out.length - back) * (u < 0.05 ? (u * u) / 0.1 / 0.95 + 0 : u > 0.96 ? 1 - ((1 - u) ** 2 / 0.08) / 0.95 : (u - 0.025) / 0.95);
      const p = f.out.at(Math.min(f.out.length, s));
      const q = f.out.at(Math.max(0, Math.min(f.out.length, s) - Math.min(nose, 2 + (s - back))));
      return on(p.x, p.z, Math.atan2(p.x - q.x, p.z - q.z), { speed: TAXI * Math.min(1, u * 20, (1 - u) * 25) });
    }
    const e = f.out.at(f.out.length);
    const s1 = (e.x - this.start.x) * this.dir.x + (e.z - this.start.y) * this.dir.y;
    const last = f.out.at(f.out.length - 1).turn;
    if (c < TAKEOFF) {
      // Swings onto the runway.
      const u = ease((c - TAKEOFF + 4) / 4);
      const p = this.along(s1 + u * 14);
      return on(e.x + (p.x - e.x) * u, e.z + (p.z - e.z) * u, last + wrap(this.turn - last) * u, { speed: 3, phase: 'taxi' });
    }
    c -= TAKEOFF;
    const A = 2.35;
    const up = 33; // seconds to lift-off
    const vr = A * up;
    if (c < up) {
      const p = this.along(s1 + 14 + (A * c * c) / 2);
      return on(p.x, p.z, this.turn, { speed: A * c, pitch: -0.12 * ease(Math.max(0, (c - up + 3) / 3)), phase: 'takeoff' });
    }
    c -= up;
    if (c < 48) {
      const v = vr + Math.min(8, c * 0.4);
      const p = this.along(s1 + 14 + (A * up * up) / 2 + v * c);
      return on(p.x, p.z, this.turn, { y: 0.09 + (c < 5 ? 0.9 * c * c * 0.55 : 12.4 + 8.4 * (c - 5)), pitch: -0.12 - 0.09 * Math.min(1, c / 4), speed: v, phase: 'climb' });
    }
    return on(0, 0, 0, { phase: 'gone' });
  }

  /** How far the way out runs straight back from the bay. */
  private lead(f: Flight) {
    const a = f.out.at(1).turn;
    let s = 5;
    while (s < f.out.length && Math.abs(wrap(f.out.at(s).turn - a)) < 1.25) s += 4;
    return s + 14;
  }

  private round = GAP * 10;
  private clock(f: Flight) {
    return (this.t + f.no * GAP) % this.round;
  }

  state(i: number): Pose {
    const f = this.flights[i];
    if (this.touring?.flight === i) {
      const c = this.t - this.touring.from;
      const T = this.tourLength / 92;
      if (c >= 0 && c < T) {
        const u = c / T;
        const p = this.tour.getPointAt(u);
        const d = this.tour.getTangentAt(u);
        const d2 = this.tour.getTangentAt(Math.min(1, u + 0.008));
        const h = Math.atan2(d.x, d.z);
        return { x: p.x, y: p.y, z: p.z, heading: h, pitch: -Math.asin(d.y) - 0.03, roll: THREE.MathUtils.clamp(wrap(h - Math.atan2(d2.x, d2.z)) * 2.4, -0.42, 0.42), speed: 92, phase: 'tour' };
      }
      if (c >= T) {
        // Joins the queue again for the landing.
        this.t = this.touring.from + T;
        this.t += (((this.round - this.clock(f)) % this.round) + this.round) % this.round;
        this.touring = null;
      }
    }
    return this.pose(f, this.clock(f));
  }

  /** Someone takes a seat: brings one flight to the head of the runway. Returns its number. */
  board(): number {
    const i = this.flights.findIndex((f) => f.kind === 'a320') < 0 ? 0 : this.flights.findIndex((f) => f.kind === 'a320');
    const f = this.flights[i];
    this.t += (((TAKEOFF - 7 - this.clock(f)) % this.round) + this.round) % this.round;
    // The climb ends where the tour begins.
    this.touring = { flight: i, from: this.t + 7 + 33 + 30 };
    const p = this.pose(f, TAKEOFF + 33 + 30);
    this.tour.points[0].set(p.x, p.y, p.z);
    this.tour.updateArcLengths();
    this.tourLength = this.tour.getLength();
    return i;
  }

  /** Straight to the last few miles. */
  shorten() {
    if (this.touring) this.t = Math.max(this.t, this.touring.from + this.tourLength / 92 - 14);
  }

  /** For checks: this flight has just left the ground. */
  liftOff(i: number) {
    this.t += Math.max(0, TAKEOFF + 33 + 4 - this.clock(this.flights[i]));
  }

  /** For checks: this flight has landed and is taxiing in. */
  finish(i: number) {
    this.touring = null;
    this.t += (((APPROACH + 80 - this.clock(this.flights[i])) % this.round) + this.round) % this.round;
  }

  flight(i: number) {
    return this.flights[i];
  }

  /** What the boards show: who is boarding, leaving and arriving, soonest first. */
  departures() {
    return this.flights
      .map((f) => ({ f, left: (((TAKEOFF - this.clock(f)) % this.round) + this.round) % this.round, phase: this.pose(f, this.clock(f)).phase }))
      .sort((a, b) => a.left - b.left);
  }

  arrivals() {
    return this.flights.map((f) => ({ f, left: (((APPROACH - this.clock(f)) % this.round) + this.round) % this.round })).sort((a, b) => a.left - b.left);
  }

  /** The loudest plane, for its sound. */
  nearest(x: number, y: number, z: number) {
    if (!this.built) return null;
    let best: { d: number; loud: number; high: number } | null = null;
    for (const f of this.flights) {
      const p = this.state(f.no);
      if (p.phase === 'gone' || p.phase === 'parked') continue;
      const d = Math.hypot(p.x - x, p.y - y, p.z - z);
      const power = p.phase === 'takeoff' || p.phase === 'climb' ? 1 : p.phase === 'landing' ? 0.65 : p.phase === 'approach' ? 0.5 : p.phase === 'tour' ? 0.4 : 0.14;
      const loud = power * Math.max(0, 1 - d / (power * 1900)) ** 2;
      if (!best || loud > best.loud) best = { d, loud, high: p.y };
    }
    return best;
  }

  private build() {
    this.built = true;
    this.roster();
    const b = new MeshBuilder();
    const flat = (p: number[], y: number, color: string, key: 'concrete' | 'asphalt') => {
      const s = new THREE.Shape(Array.from({ length: p.length / 2 }, (_, i) => new THREE.Vector2(p[i * 2], -p[i * 2 + 1])));
      b.add(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2).translate(0, y, 0), color, key);
    };
    for (const a of this.l.aprons) if (a.length > 6) {
      flat(a, 0.05, '#a3a097', 'concrete');
      this.joints(b, a);
    }
    /** A strip along a line, `w` wide, cut into short pieces so that depth stays exact. */
    const strip = (l: Line, w: number, y: number, color: string, key: 'asphalt' | 'smooth', off = 0, s0 = 0, s1 = l.length, step = 14) => {
      const pos: number[] = [];
      const idx: number[] = [];
      const n = Math.max(1, Math.ceil((s1 - s0) / step));
      for (let i = 0; i <= n; i++) {
        const p = l.at(s0 + ((s1 - s0) * i) / n);
        const [cx, cz] = [Math.cos(p.turn), -Math.sin(p.turn)];
        pos.push(p.x + cx * (off + w / 2), y, p.z + cz * (off + w / 2), p.x + cx * (off - w / 2), y, p.z + cz * (off - w / 2));
        if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx.reverse());
      g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) {
        g.setIndex(idx.reverse());
        g.computeVertexNormals();
      }
      b.add(g, color, key);
    };
    for (const t of this.l.taxi) {
      const l = new Line(t);
      if (l.length < 4) continue;
      strip(l, 21, 0.065, '#6f7072', 'asphalt');
      strip(l, 0.32, 0.105, '#d9a81c', 'smooth', 0, 0, l.length, 6);
      for (let s = 20; s < l.length; s += 45) {
        const p = l.at(s);
        for (const q of [-1, 1]) b.add(cylAt(0.09, 0.12, 0.34, p.x + Math.cos(p.turn) * q * 11.6, 0, p.z - Math.sin(p.turn) * q * 11.6, 7), '#3b7bff', 'lamp');
      }
    }
    for (const r of this.l.runways) {
      const l = new Line([...r.b, ...r.a]);
      strip(l, r.w + 15, 0.055, '#77756f', 'asphalt');
      strip(l, r.w, 0.085, '#4b4c4e', 'asphalt');
      const white = '#e9e8e2';
      const mark = (s0: number, s1: number, off: number, w: number) => strip(l, w, 0.115, white, 'smooth', off, s0, s1);
      for (const q of [-1, 1]) mark(6, l.length - 6, q * (r.w / 2 - 0.6), 0.9);
      for (let s = 130; s < l.length - 130; s += 50) mark(s, s + 30, 0, 0.9);
      for (const end of [0, 1]) {
        const at = (s: number, len: number, off: number, w: number) => (end ? mark(l.length - s - len, l.length - s, off, w) : mark(s, s + len, off, w));
        for (let i = 0; i < 6; i++) for (const q of [-1, 1]) at(8, 30, q * (2.6 + i * 3.4), 1.8);
        for (const [s, k] of [[150, 3], [450, 2], [600, 1]] as const) for (let i = 0; i < k; i++) for (const q of [-1, 1]) at(s, 22.5, q * (10 + i * 2.6), 1.8);
        for (const q of [-1, 1]) at(300, 45, q * 12, 6);
        // The number, readable from the cockpit.
        const no = r.name.split('/')[end ? 0 : 1];
        const p = l.at(end ? l.length - 58 : 58);
        const m = lettering(no, 15, 18, white);
        (m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
        m.applyMatrix4(new THREE.Matrix4().makeRotationY(p.turn + (end ? 0 : Math.PI)).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(p.x, 0.12, p.z));
        this.group.add(m);
        // Approach lights.
        const o = l.at(end ? l.length : 0);
        const back = end ? 1 : -1;
        for (let i = 1; i < 10; i++) for (const q of [-3, -1.5, 0, 1.5, 3]) {
          const [dx, dz] = [Math.sin(o.turn) * back * i * 30, Math.cos(o.turn) * back * i * 30];
          b.add(cylAt(0.08, 0.1, 0.5, o.x + dx + Math.cos(o.turn) * q, 0, o.z + dz - Math.sin(o.turn) * q, 6), '#fff4d8', 'lamp');
        }
      }
      for (let s = 0; s <= l.length; s += 60) {
        const p = l.at(s);
        for (const q of [-1, 1]) b.add(cylAt(0.1, 0.13, 0.36, p.x + Math.cos(p.turn) * q * (r.w / 2 + 1.5), 0, p.z - Math.sin(p.turn) * q * (r.w / 2 + 1.5), 7), s === 0 || s + 60 > l.length ? '#3fe07a' : '#fff4d8', 'lamp');
      }
      // Precision approach lights beside the touchdown zone.
      const p = l.at(TOUCH);
      for (let i = 0; i < 4; i++) b.add(boxAt(1.1, 0.5, 0.7, 0, 0, 0), i < 2 ? '#fff6e6' : '#ff3b30', 'lamp', new THREE.Matrix4().makeRotationY(p.turn).setPosition(p.x + Math.cos(p.turn) * (r.w / 2 + 10 + i * 6), 0, p.z - Math.sin(p.turn) * (r.w / 2 + 10 + i * 6)));
    }
    // Lead-in lines and bay numbers.
    for (const s of this.l.stands) {
      const m = new THREE.Matrix4().makeRotationY(s.turn).setPosition(s.x, 0, s.z);
      b.add(boxAt(0.2, 0.012, 46, 0, 0.1, -21), '#d9a81c', 'smooth', m).add(boxAt(3, 0.012, 0.25, 0, 0.1, 0), '#d9a81c', 'smooth', m);
      for (const q of [-1, 1]) b.add(boxAt(0.16, 0.012, 40, q * 18.4, 0.1, -20), '#b8322a', 'smooth', m);
      b.add(cylAt(0.05, 0.05, 2.4, 3.6, 0, 4.4, 7), '#8d9296', 'metal', m).add(boxAt(1.3, 0.9, 0.08, 3.6, 2.2, 4.4), '#16181a', 'smooth', m);
      const n = lettering(s.bay, 1.1, 0.72, '#f2c230', '#16181a');
      n.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(3.6, 2.65, 4.34)));
      this.group.add(n);
    }
    this.service(b);
    // Jet bridges: glazed corridors from the terminal to the aeroplane's door.
    for (const p of this.l.bridges) {
      const l = new Line(p);
      for (let i = 0; i < p.length / 2 - 1; i++) {
        const a = V(p[i * 2], 0, p[i * 2 + 1]);
        const c = V(p[i * 2 + 2], 0, p[i * 2 + 3]);
        const len = a.distanceTo(c);
        const m = new THREE.Matrix4().makeRotationY(Math.atan2(c.x - a.x, c.z - a.z)).setPosition(a.x, 0, a.z);
        b.add(boxAt(2.9, 0.3, len + 1, 0, 3.9, len / 2), '#aeb4b8', 'metal', m).add(boxAt(2.7, 2.3, len + 0.9, 0, 4.2, len / 2), '#dfe3e5', 'smooth', m).add(boxAt(2.76, 1.1, len - 0.4, 0, 4.9, len / 2), '#22303a', 'window', m);
        for (let s = 1.5; s < len; s += 3) b.add(boxAt(2.84, 1.16, 0.14, 0, 4.87, s), '#dfe3e5', 'smooth', m);
        b.add(boxAt(2.95, 0.14, len + 1, 0, 6.5, len / 2), '#c3c9cc', 'metal', m);
      }
      const e = l.at(l.length * 0.86);
      b.add(cylAt(0.45, 0.5, 3.9, e.x, 0, e.z, 12), '#8d9499', 'metal');
      const h = l.at(l.length);
      b.add(boxAt(3.5, 2.8, 2.6, 0, 3.8, 0), '#5c6469', 'canvas', new THREE.Matrix4().makeRotationY(h.turn).setPosition(h.x, 0, h.z));
      this.colliders.addCentered(e.x, e.z, 1.2, 1.2, 4);
    }
    // Control tower.
    for (const p of this.l.tower.slice(0, 1)) {
      const [x, z] = p;
      b.add(cylAt(3.1, 3.9, 38, x, 0, z, 20), '#e4e0d6', 'concrete');
      for (let y = 6; y < 36; y += 5) b.add(cylAt(3.9, 3.9, 0.35, x, y, z, 20), '#b9b3a6', 'concrete');
      b.add(cylAt(6.6, 4, 3, x, 38, z, 20), '#d9d5ca', 'concrete').add(cylAt(7.4, 6.2, 4, x, 41, z, 16), '#1d2c35', 'window').add(cylAt(7.8, 7.8, 0.7, x, 45, z, 16), '#eceae4', 'smooth').add(limb(V(x, 45.7, z), V(x, 54, z), 0.16, 0.05, 6), '#c4352c', 'metal').add(new THREE.SphereGeometry(0.3, 10, 8).translate(x, 54, z), '#ff3b30', 'lamp');
      this.colliders.addCentered(x, z, 8, 8, 46);
    }
    for (const [x, z] of this.l.sock.slice(0, 4)) b.add(cylAt(0.08, 0.1, 6, x, 0, z, 8), '#d8d8d4', 'metal').add(new THREE.CylinderGeometry(0.45, 0.2, 3, 10, 1, true).rotateZ(Math.PI / 2 - 0.2).translate(x + 1.6, 5.7, z), '#e2662a', 'canvas');
    this.group.add(b.build(this.materials));
  }

  /** The apron is poured in bays: tarred joints every fifteen metres. */
  private joints(b: MeshBuilder, p: number[]) {
    const n = p.length / 2;
    let [cx, cz] = [0, 0];
    for (let i = 0; i < n; i++) [cx, cz] = [cx + p[i * 2] / n, cz + p[i * 2 + 1] / n];
    const [c, s] = [Math.cos(this.turn), Math.sin(this.turn)];
    for (const [ax, az] of [[c, -s], [s, c]]) {
      for (let k = -60; k <= 60; k++) {
        // Where a line across the apron enters and leaves its outline.
        const [ox, oz] = [cx - az * k * 15, cz + ax * k * 15];
        const hits: number[] = [];
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const [x0, z0, x1, z1] = [p[j * 2] - ox, p[j * 2 + 1] - oz, p[i * 2] - ox, p[i * 2 + 1] - oz];
          const [d0, d1] = [x0 * -az + z0 * ax, x1 * -az + z1 * ax];
          if (d0 > 0 !== d1 > 0) hits.push(((x0 + ((x1 - x0) * d0) / (d0 - d1)) * ax + (z0 + ((z1 - z0) * d0) / (d0 - d1)) * az));
        }
        hits.sort((u, v) => u - v);
        for (let i = 0; i + 1 < hits.length; i += 2) {
          const len = hits[i + 1] - hits[i];
          const m = (hits[i] + hits[i + 1]) / 2;
          b.add(boxAt(0.09, 0.006, len, 0, 0.056, 0), '#4c4a46', 'smooth', new THREE.Matrix4().makeRotationY(Math.atan2(ax, az)).setPosition(ox + ax * m, 0, oz + az * m));
        }
      }
    }
  }

  /** Tugs, baggage trains, buses and stairs at the bays. */
  private service(b: MeshBuilder) {
    const rng = new Rng(12);
    for (const s of this.l.stands) {
      if (rng.next() < 0.35) continue;
      const m = new THREE.Matrix4().makeRotationY(s.turn).setPosition(s.x, 0.09, s.z);
      const wheels = (x: number, z: number, w: number, l: number, r = 0.32) => {
        for (const a of [-1, 1]) for (const c of [-1, 1]) b.add(new THREE.CylinderGeometry(r, r, 0.24, 12).rotateZ(Math.PI / 2).translate(x + (a * w) / 2, r, z + (c * l) / 2), '#1b1c1e', 'rubber', m);
      };
      // Tug and three carts with covers.
      const x = 9 + rng.next() * 3;
      const z = -9 - rng.next() * 6;
      b.add(boxAt(1.5, 0.8, 2.6, x, 0.35, z), '#e0b21f', 'smooth', m).add(boxAt(1.3, 0.8, 0.9, x, 1.15, z - 0.5), '#1f2a31', 'window', m).add(boxAt(1.4, 0.08, 1.1, x, 1.95, z - 0.5), '#e0b21f', 'smooth', m);
      wheels(x, z, 1.4, 1.7);
      for (let i = 1; i < 4; i++) {
        const cz = z - 0.6 - i * 3.3;
        b.add(boxAt(1.6, 0.16, 2.7, x, 0.5, cz), '#6d7378', 'metal', m).add(boxAt(1.7, 0.08, 2.8, x, 2.0, cz), '#3f6d94', 'canvas', m);
        for (const a of [-0.75, 0.75]) for (const c of [-1.2, 1.2]) b.add(boxAt(0.07, 1.4, 0.07, x + a, 0.62, cz + c), '#8d9296', 'metal', m);
        for (let k = 0; k < 7; k++) b.add(boxAt(0.5 + rng.next() * 0.25, 0.36, 0.7, x - 0.4 + (k % 2) * 0.75, 0.66 + Math.floor(k / 4) * 0.38, cz - 0.9 + (k % 4) * 0.55), rng.pick(['#2b2d33', '#7a2f2a', '#33507a', '#5a5f46', '#8a7a5a', '#3a3f44']), 'canvas', m);
        wheels(x, cz, 1.4, 1.9, 0.24);
      }
      // Cones.
      for (const [cx, cz] of [[6, 4], [-6, 4], [18, -14], [-18, -14]]) b.add(new THREE.ConeGeometry(0.17, 0.6, 10).translate(cx, 0.3, cz), '#e2561f', 'smooth', m).add(boxAt(0.4, 0.04, 0.4, cx, 0, cz), '#1c1d1f', 'rubber', m);
    }
  }

  /** Puts a new round of the timetable on; nothing exists until someone is within a few miles. */
  update(dt: number, x: number, z: number) {
    this.t += dt;
    const d = Math.hypot(x - this.centre.x, z - this.centre.y);
    if (!this.built && d < 5200) this.build();
    this.group.visible = this.built && (d < 11000 || !!this.touring);
    if (!this.group.visible) return;
    for (const w of this.wings) w.begin();
    for (const s of this.still) this.wings[s.wing].add(s.m, true);
    const m = new THREE.Matrix4();
    const e = new THREE.Euler();
    for (const f of this.flights) {
      const p = this.state(f.no);
      if (p.phase === 'gone') continue;
      e.set(p.pitch, p.heading, p.roll, 'YXZ');
      m.makeRotationFromEuler(e).setPosition(p.x, p.y, p.z);
      // The path is the nosewheel's; in the air a plane turns about its main wheels.
      const s = PLANES[f.kind];
      if (p.pitch) m.premultiply(new THREE.Matrix4().makeTranslation(0, Math.max(0, -Math.sin(p.pitch) * s.base), 0));
      this.wings[FLEET.findIndex((q) => q.kind === f.kind && q.livery === f.livery)].add(m, p.y < 160);
    }
    for (const w of this.wings) w.commit();
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
