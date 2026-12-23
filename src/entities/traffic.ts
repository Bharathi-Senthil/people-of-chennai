import * as THREE from 'three';
import { Rng } from '../core/rng';
import { MeshBuilder, limb, loft } from '../world/builder';
import type { Materials } from '../world/materials';
import type { Signals } from '../world/signals';
import { night } from '../core/night';
import type { BusStop, BusStops } from '../world/busstops';
import { Road, type Streets } from '../world/streets';
import { terrain } from '../world/terrain';
import type { HumanLibrary, HumanLook, ModelId } from './humans';
import { Fleet, type Kind } from './vehicles';

const TOP: Record<Kind, number> = { auto: 9, bus: 8.5, car: 12, hatch: 11.5, scooter: 10.5, scooty: 10.5 };
const PULL: Record<Kind, number> = { auto: 1.5, bus: 0.9, car: 1.9, hatch: 1.8, scooter: 2.2, scooty: 2.2 };
/** How fast one goes on each class of street, as a share of top speed. */
const PACE = [1, 1, 1, 0.95, 0.85, 0.6, 0.6, 0.45, 0.4, 0.45, 0.3, 0.2];
/** Vehicles live between these distances from the viewer. */
const SPAWN_NEAR = 95;
const SPAWN_FAR = 270;
const GONE = 330;

const DRIVERS: HumanLook[] = [{ model: 'm-casual' }, { model: 'm-veshti', top: '#b9a071' }];
const PASSENGERS: HumanLook[] = [{ model: 'w-tee', top: '#7a3f8f' }, { model: 'm-shirt' }];
const MOTORISTS: HumanLook[] = [{ model: 'm-office' }, { model: 'w-formal' }, { model: 'm-shirt' }];
const RIDERS: HumanLook[] = [{ model: 'm-tee', top: '#2f6f8f' }, { model: 'm-shirt' }, { model: 'w-tee', top: '#b8433a' }];
const PILLION: HumanLook[] = [{ model: 'm-tee', top: '#c9c2ae' }];

/** Where a vehicle is once it has left its lane: someone is driving it, or it was left there. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  steer: number;
  roll: number;
  pitch: number;
}

export interface Vehicle {
  kind: Kind;
  index: number;
  /** Directed edge it is on (edge * 2 + direction), and distance along it. */
  d: number;
  s: number;
  /** Edges it will take next, and the one it came from. */
  plan: number[];
  prev: number;
  v: number;
  a: number;
  top: number;
  spin: number;
  pitch: number;
  phase: number;
  steer: number;
  /** Metres left of the centre line; drifts to suit each street. */
  off: number;
  /** Seconds spent waiting for a clear junction. */
  wait: number;
  /** Eases a newcomer in from nothing. */
  grown: number;
  x: number;
  z: number;
  heading: number;
  /** Set while it is out of the traffic. */
  free?: Pose;
  /** The player's own scooty: it never joins the traffic. */
  own?: boolean;
  /** Buses: the stop they are standing at, how long they have stood, and the one they last served. */
  stop?: BusStop | null;
  held?: number;
  served?: number;
  /** Someone aboard wants to get down here and now. */
  halt?: boolean;
  /** The viewer is riding in it. */
  boarded?: boolean;
  /** Left at the roadside by someone who lives here; anyone may borrow it. */
  parked?: boolean;
  /** Someone is at the wheel though it is out of the traffic. */
  driven?: boolean;
}

/** Someone or something on the road that drivers must not hit. */
export interface Obstacle {
  x: number;
  z: number;
}

/**
 * Traffic on the real street network, kept up around the viewer. Drivers keep left, hold a safe gap to whoever is
 * ahead (the Intelligent Driver Model), obey signals, take turns at other junctions and brake for people.
 */
export class Traffic {
  readonly group = new THREE.Group();
  /** Models the library must have loaded first. */
  static readonly models: ModelId[] = [...DRIVERS, ...PASSENGERS, ...RIDERS, ...PILLION, ...MOTORISTS].map((l) => l.model);
  readonly vehicles: Vehicle[] = [];
  readonly scooty: Vehicle;
  stops?: BusStops;
  private fleets = new Map<Kind, Fleet>();
  private rng: Rng;
  private lanes = new Map<number, Vehicle[]>();
  /** Junctions being crossed: node -> who, and from which edge. */
  private busy = new Map<number, { v: Vehicle; d: number }>();
  private eye = { x: 0, z: 0 };
  /** Tells whether a spot beside the road is free of walls. */
  spare?: (x: number, z: number, r: number) => boolean;
  private beams: THREE.InstancedMesh;

  constructor(seed: number, readonly materials: Materials, lib: HumanLibrary, private signals: Signals, private streets: Streets, density = 1) {
    this.rng = new Rng(seed);
    this.group.name = 'traffic';
    const n = (k: number) => Math.max(1, Math.round(k * density));
    const counts: Array<[Kind, number]> = [['auto', n(15)], ['scooter', n(19) + n(16)], ['hatch', n(11) + n(6)], ['car', n(9) + n(5)], ['bus', n(4)]];
    counts.push(['scooty', 1]);
    for (const [kind, count] of counts) {
      const looks = kind === 'auto' ? [DRIVERS, PASSENGERS] : kind === 'scooter' ? [RIDERS, PILLION] : kind === 'bus' || kind === 'scooty' ? [] : [MOTORISTS];
      const f = new Fleet(kind, count, materials, this.rng, lib, looks);
      this.fleets.set(kind, f);
      this.group.add(f.group);
      for (let index = 0; index < count; index++) {
        this.vehicles.push({
          kind, index, d: -1, s: 0, plan: [], prev: -1, v: 0, a: 0, top: TOP[kind] * this.rng.range(0.82, 1.1), spin: 0, pitch: 0, phase: this.rng.next() * 10,
          steer: 0, off: 2, wait: 0, grown: 0, x: 1e6, z: 1e6, heading: 0,
        });
      }
    }
    this.scooty = this.vehicles[this.vehicles.length - 1];
    // Those standing at the kerb: every third scooter and every second car or so.
    for (const v of this.vehicles) if ((v.kind === 'scooter' && v.index >= n(19)) || (v.kind === 'hatch' && v.index >= n(11)) || (v.kind === 'car' && v.index >= n(9))) v.parked = true;
    // Headlamps on the road: one soft patch of light in front of each vehicle.
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const g = c.getContext('2d')!;
    for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x += 2) {
      const t = y / 127;
      const half = 5 + t * 17;
      const a = Math.max(0, 1 - Math.abs(x + 1 - 32) / half) ** 1.4 * Math.min(1, t * 9) * (1 - t) ** 1.5;
      g.fillStyle = `rgba(255,244,220,${a})`;
      g.fillRect(x, 127 - y, 2, 1);
    }
    const beam = new THREE.PlaneGeometry(7, 17).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.075, 8.6);
    this.beams = new THREE.InstancedMesh(beam, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), 100);
    this.beams.frustumCulled = false;
    this.beams.count = 0;
    this.group.add(this.beams);
    this.scooty.own = true;
    this.park(0, 0, 0);
  }

  /** Leaves the player's scooty on its stand somewhere. */
  park(x: number, z: number, heading: number) {
    const s = this.scooty;
    s.free = { x, y: terrain.height(x, z), z, heading, steer: 0.3, roll: 0.1, pitch: 0 };
    s.v = 0;
    this.fleet(s).empty.add(s.index);
  }

  /** Puts everyone on the streets around a new place at once. */
  scatter(x: number, z: number) {
    this.eye = { x, z };
    this.busy.clear();
    for (const v of this.vehicles) {
      if (v.own) continue;
      v.driven = false;
      v.free = undefined;
      this.fleet(v).empty.delete(v.index);
      v.d = -1;
    }
    this.sort();
    for (const v of this.vehicles) {
      if (v.own) continue;
      if (v.parked) {
        this.leave(v, 6);
        continue;
      }
      this.spawn(v, 22);
      v.grown = 1;
    }
  }

  /** Parks one of the locals' vehicles beside a street nearby, off the carriageway. */
  private leave(v: Vehicle, near: number) {
    const s = this.streets;
    const { x, z } = this.eye;
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    const list = [...s.within(x - 95, z - 95, x + 95, z + 95)].filter((e) => s.cls[e] >= Road.Secondary && s.cls[e] <= Road.Living && s.length[e] > 8);
    const bike = v.kind === 'scooter';
    v.d = -1;
    this.fleet(v).empty.add(v.index);
    v.free = { x: 1e6, y: 0, z: 1e6, heading: 0, steer: bike ? 0.35 : 0, roll: bike ? 0.11 : 0, pitch: 0 };
    for (let k = 0; k < 14 && list.length; k++) {
      const e = this.rng.pick(list);
      const side = this.rng.chance(0.5) ? 1 : -1;
      s.sample(e * 2, this.rng.range(0.1, 0.9) * s.length[e], p);
      // Scooters stand nose out in a row, cars along the edge.
      const off = (s.width[e] / 2 + (bike ? 1.15 : 1.05)) * side;
      const [a, b] = [p.x + p.dz * off, p.z - p.dx * off];
      const d = Math.hypot(a - x, b - z);
      if (d < near || d > 105 || !terrain.open(a, b) || !this.spare?.(a, b, bike ? 0.95 : 1.9)) continue;
      if (this.vehicles.some((o) => o !== v && o.free && Math.hypot(o.free.x - a, o.free.z - b) < (bike && o.kind === 'scooter' ? 0.95 : 4.2))) continue;
      const along = Math.atan2(p.dx, p.dz);
      v.free = { x: a, y: terrain.height(a, b), z: b, heading: bike ? along - side * (Math.PI / 2) + this.rng.range(-0.25, 0.25) : along + (side < 0 ? Math.PI : 0) + this.rng.range(-0.03, 0.03), steer: bike ? 0.35 : 0, roll: bike ? 0.11 : 0, pitch: 0 };
      v.v = 0;
      return;
    }
  }

  private allowed(kind: Kind, e: number) {
    const c = this.streets.cls[e];
    const w = this.streets.width[e];
    if (kind === 'bus') return c <= Road.Tertiary && w >= 6;
    if (kind === 'car' || kind === 'hatch') return c <= Road.Residential && w >= 4.8;
    return c <= Road.Living;
  }

  private spawn(v: Vehicle, near = SPAWN_NEAR) {
    const s = this.streets;
    const { x, z } = this.eye;
    v.d = -1;
    const options: number[] = [];
    let total = 0;
    for (const e of s.within(x - SPAWN_FAR, z - SPAWN_FAR, x + SPAWN_FAR, z + SPAWN_FAR)) {
      if (!this.allowed(v.kind, e) || s.length[e] < 9) continue;
      total += s.length[e] * [9, 9, 8, 6, 4, 1.2, 1.2, 0.6][s.cls[e]];
      options.push(e, total);
    }
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    for (let k = 0; k < 12 && options.length; k++) {
      const r = this.rng.next() * total;
      let i = 0;
      while (options[i + 1] < r) i += 2;
      const e = options[i];
      const d = e * 2 + (s.oneway[e] || this.rng.chance(0.5) ? 0 : 1);
      const at = this.rng.range(0.15, 0.85) * s.length[e];
      s.sample(d, at, p);
      const dist = Math.hypot(p.x - x, p.z - z);
      if (dist < near || dist > SPAWN_FAR) continue;
      if (this.vehicles.some((o) => o !== v && o.d >= 0 && Math.hypot(o.x - p.x, o.z - p.z) < 6 + (this.length(o) + this.length(v)) / 2)) continue;
      Object.assign(v, { d, s: at, plan: [], prev: -1, v: v.top * 0.5, a: 0, wait: 0, grown: 0, x: p.x, z: p.z, heading: Math.atan2(p.dx, p.dz), off: this.offset(v.kind, v.index, e) });
      this.think(v);
      this.pose(v, Infinity);
      return;
    }
    v.x = v.z = 1e6;
  }

  private length(v: Vehicle) {
    return this.fleets.get(v.kind)!.length;
  }

  /** Chooses the next few edges: mostly straight on, along the bigger road. */
  private think(v: Vehicle) {
    const s = this.streets;
    let ahead = s.length[v.d >> 1] - v.s;
    for (const d of v.plan) ahead += s.length[d >> 1];
    const a = { x: 0, z: 0, dx: 0, dz: 0 };
    const b = { x: 0, z: 0, dx: 0, dz: 0 };
    while (ahead < (v.boarded ? 420 : 45) && v.plan.length < (v.boarded ? 40 : 9)) {
      const last = v.plan[v.plan.length - 1] ?? v.d;
      s.sample(last, s.length[last >> 1], a);
      let best = -1;
      let score = -Infinity;
      for (const d of s.out[s.end(last)]) {
        if (d >> 1 === last >> 1 || !this.allowed(v.kind, d >> 1)) continue;
        s.sample(d, 0, b);
        const straight = a.dx * b.dx + a.dz * b.dz;
        if (straight < -0.75) continue;
        const k = straight * 1.3 - s.cls[d >> 1] * 0.22 + this.rng.next() * 1.5;
        if (k > score) {
          score = k;
          best = d;
        }
      }
      if (best < 0) break; // a dead end: it will turn back or leave
      v.plan.push(best);
      ahead += s.length[best >> 1];
    }
  }

  /** How far left of the centre line a kind of vehicle keeps. */
  private offset(kind: Kind, index: number, e: number) {
    const w = this.streets.width[e];
    const two = kind === 'scooter';
    if (this.streets.oneway[e]) return w < 7 ? (two ? w * 0.22 : 0) : two ? w / 2 - 0.55 : index % 2 ? w / 4 - 0.25 : -w / 4;
    const lane = Math.min(3.1, w / 4);
    return two && w >= 7 ? Math.min(w / 2 - 0.45, lane + 1.4) : lane;
  }

  private q = { x: 0, z: 0, dx: 0, dz: 0 };
  private lanePoint(v: Vehicle, d: number, s: number, out: { x: number; z: number; dx: number; dz: number }) {
    this.streets.sample(d, s, out);
    out.x += out.dz * v.off;
    out.z -= out.dx * v.off;
    return out;
  }

  private pa = { x: 0, z: 0, dx: 0, dz: 0 };
  private pb = { x: 0, z: 0, dx: 0, dz: 0 };
  /** A point on the path, `s` metres along the current edge; runs smoothly round corners into the next and previous ones. */
  private path(v: Vehicle, s: number, out: { x: number; z: number }) {
    const st = this.streets;
    const L = st.length[v.d >> 1];
    let from = -1;
    let to = -1;
    let t = 0;
    let r = 0;
    const next = v.plan[0] ?? -1;
    if (next >= 0) {
      r = Math.min(7, L * 0.45, st.length[next >> 1] * 0.45);
      if (s > L - r) [from, to, t] = [v.d, next, (s - (L - r)) / (2 * r)];
    }
    if (from < 0 && v.prev >= 0) {
      r = Math.min(7, L * 0.45, st.length[v.prev >> 1] * 0.45);
      if (s < r) [from, to, t] = [v.prev, v.d, (s + r) / (2 * r)];
    }
    if (from < 0) {
      this.lanePoint(v, v.d, s, this.q);
      out.x = this.q.x;
      out.z = this.q.z;
      return;
    }
    const a = this.lanePoint(v, from, st.length[from >> 1] - r, this.pa);
    const b = this.lanePoint(v, to, r, this.pb);
    if (t > 1) {
      this.lanePoint(v, to, r + (t - 1) * 2 * r, this.q);
      out.x = this.q.x;
      out.z = this.q.z;
      return;
    }
    // Control point where the two lanes would meet.
    const cross = a.dx * b.dz - a.dz * b.dx;
    let k = Math.abs(cross) > 0.15 ? ((b.x - a.x) * b.dz - (b.z - a.z) * b.dx) / cross : Math.hypot(b.x - a.x, b.z - a.z) / 2;
    k = Math.min(2.2 * r + 3, Math.max(0, k));
    const cx = a.x + a.dx * k;
    const cz = a.z + a.dz * k;
    const u = 1 - t;
    out.x = u * u * a.x + 2 * u * t * cx + t * t * b.x;
    out.z = u * u * a.z + 2 * u * t * cz + t * t * b.z;
  }

  private f = { x: 0, z: 0 };
  private r = { x: 0, z: 0 };
  /** Puts the vehicle on its path. `step` is how far it has just rolled: position and heading ease in with distance, like a real wheelbase. */
  private pose(v: Vehicle, step: number) {
    v.off += (this.offset(v.kind, v.index, v.d >> 1) - v.off) * (1 - Math.exp(-Math.min(step, 50) * 0.12));
    const h = v.kind === 'bus' ? 2.9 : v.kind === 'scooter' ? 0.63 : v.kind === 'auto' ? 0.95 : 1.25;
    this.path(v, v.s + h, this.f);
    this.path(v, v.s - h, this.r);
    const near = 1 - Math.exp(-step * 0.9);
    v.x += ((this.f.x + this.r.x) / 2 - v.x) * near;
    v.z += ((this.f.z + this.r.z) / 2 - v.z) * near;
    const dx = this.f.x - this.r.x;
    const dz = this.f.z - this.r.z;
    if (dx * dx + dz * dz > 0.01) {
      const was = v.heading;
      const want = Math.atan2(dx, dz);
      const turn = Math.atan2(Math.sin(want - was), Math.cos(want - was)) * (1 - Math.exp(-step * 0.7));
      v.heading = was + turn;
      v.steer += (THREE.MathUtils.clamp((turn / Math.max(step, 0.02)) * h * 2, -0.5, 0.5) - v.steer) * (1 - Math.exp(-step * 1.5));
    }
  }

  private sort() {
    this.lanes.clear();
    for (const v of this.vehicles) {
      if (v.free || v.d < 0) continue;
      const l = this.lanes.get(v.d);
      if (l) l.push(v);
      else this.lanes.set(v.d, [v]);
    }
  }

  /** A bus pulls up at each stop on its way, stands a while with its doors open, and goes on. */
  private call(v: Vehicle, chain: number[], see: (g: number, s: number) => void, dt: number) {
    if (v.halt) {
      see(0.05, 0);
      return;
    }
    let base = -v.s;
    for (const d of chain) {
      for (const stop of this.stops?.along(d) ?? []) {
        if (stop.id === v.served) continue;
        const g = base + stop.s;
        if (g < -4) continue;
        if (g > 60) return;
        see(Math.max(g + 0.9, 0.05), 0);
        if (g < 2.6 && v.v < 0.25) {
          v.stop = stop;
          v.held = (v.held ?? 0) + dt;
          if (v.held > (v.boarded ? 9 : 11)) {
            v.served = stop.id;
            v.stop = null;
            v.held = 0;
          }
        }
        return;
      }
      base += this.streets.length[d >> 1];
    }
  }

  /** The next stop a bus will call at, if it is on the part of the route already decided. */
  nextStop(v: Vehicle) {
    if (v.stop) return v.stop;
    for (const [i, d] of [v.d, ...v.plan].entries()) for (const s of this.stops?.along(d) ?? []) if (s.id !== v.served && (i || s.s > v.s - 2)) return s;
    return null;
  }

  /** Sends a bus that nobody is looking at to a stop where someone is waiting. Returns whether one is on its way. */
  summon(stop: BusStop) {
    const st = this.streets;
    const coming = (v: Vehicle) => v.kind === 'bus' && !v.free && v.d >= 0 && this.nextStop(v)?.id === stop.id;
    if (this.vehicles.some(coming)) return true;
    // Walk back up the road from the stop.
    const path = [stop.d];
    let back = stop.s;
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    const q = { x: 0, z: 0, dx: 0, dz: 0 };
    while (back < 85 && path.length < 14) {
      const e = path[0];
      const start = st.end(e ^ 1);
      st.sample(e, 0, p);
      let best = -1;
      let score = 0.3;
      for (const o of st.out[start]) st.oneway[o >> 1] || this.weigh(o ^ 1, e, p, q, (d, k) => k > score && ((best = d), (score = k)));
      for (const f of st.within(p.x - 1, p.z - 1, p.x + 1, p.z + 1)) if (st.oneway[f] && st.end(f * 2) === start) this.weigh(f * 2, e, p, q, (d, k) => k > score && ((best = d), (score = k)));
      if (best < 0) break;
      path.unshift(best);
      back += st.length[best >> 1];
    }
    if (back < 25) return false;
    const spare = this.vehicles.filter((v) => v.kind === 'bus' && !v.free && !v.boarded).sort((a, b) => Math.hypot(b.x - stop.x, b.z - stop.z) - Math.hypot(a.x - stop.x, a.z - stop.z))[0];
    if (!spare) return false;
    const s = Math.max(1, back - 85);
    st.sample(path[0], s, p);
    Object.assign(spare, { d: path[0], s, plan: path.slice(1), prev: -1, v: 7, a: 0, wait: 0, grown: 0, x: p.x, z: p.z, heading: Math.atan2(p.dx, p.dz), off: this.offset('bus', spare.index, path[0] >> 1), served: -1, stop: null, held: 0 });
    this.pose(spare, Infinity);
    return true;
  }

  private weigh(d: number, onto: number, p: { dx: number; dz: number }, q: { x: number; z: number; dx: number; dz: number }, take: (d: number, k: number) => void) {
    if (d >> 1 === onto >> 1 || !this.allowed('bus', d >> 1)) return;
    this.streets.sample(d, this.streets.length[d >> 1], q);
    take(d, q.dx * p.dx + q.dz * p.dz);
  }

  /** Free road ahead of a vehicle (bumper to obstacle) and how fast that obstacle moves away. */
  private ahead(v: Vehicle, people: Obstacle[], dt: number): [number, number] {
    const st = this.streets;
    const nose = this.length(v) / 2;
    let gap = 200;
    let speed = v.top;
    const see = (g: number, s: number) => {
      if (g < gap) {
        gap = g;
        speed = s;
      }
    };
    const same = (o: Vehicle, e: number) => {
      // Scooters slip past wider vehicles; on wide one-way roads there are two lanes.
      if ((v.kind === 'scooter') !== (o.kind === 'scooter') && o.kind !== 'bus' && v.kind !== 'bus' && st.width[e] >= 7) return false;
      return !(st.oneway[e] && st.width[e] >= 7 && v.index % 2 !== o.index % 2);
    };
    let base = -v.s;
    const chain = [v.d, ...v.plan];
    if (v.kind === 'bus') this.call(v, chain, see, dt);
    for (let i = 0; i < chain.length && base < 60; i++) {
      const d = chain[i];
      const e = d >> 1;
      for (const o of this.lanes.get(d) ?? []) {
        const g = base + o.s;
        if (o === v || g <= 0 || !same(o, e)) continue;
        see(g - nose - this.length(o) / 2, o.v);
      }
      const end = base + st.length[e];
      const n = st.end(d);
      const next = chain[i + 1];
      if (next === undefined) see(end - nose - 2, 0); // nowhere to go
      else if (st.signalled(d)) {
        const line = end - st.width[e] / 2 - 6.8 - nose;
        const light = line > -1.2 ? this.signals.state(d) : 'green';
        if (light === 'red' || (light === 'amber' && line > (v.v * v.v) / 6)) see(Math.max(line, 0.05), 0);
      } else if (st.out[n].length > 2 || st.signal[n]) {
        // Take turns: one stream at a time through the junction.
        const line = end - Math.min(5.5, st.length[e] * 0.4) - nose;
        const owner = this.busy.get(n);
        const mine = !owner || owner.v === v || owner.d === d || owner.v.free;
        if (line > -1 && line < 9) {
          if (mine) {
            if (!owner || owner.v.free) this.busy.set(n, { v, d });
          } else {
            see(Math.max(line, 0.05), 0);
            if (v.v < 0.3 && i === 0) v.wait += dt;
            if (v.wait > 3.5) {
              this.busy.set(n, { v, d });
              v.wait = 0;
            }
          }
        }
      }
      base = end;
    }
    // Anything else in the way: people, cows, stray vehicles, and those cutting across a junction.
    const sin = Math.sin(v.heading);
    const cos = Math.cos(v.heading);
    const half = this.halfWidth(v);
    const look = (x: number, z: number, wide: number, long: number, s: number) => {
      const dx = x - v.x;
      const dz = z - v.z;
      const along = dx * sin + dz * cos;
      if (along < 0 || along > 26) return;
      if (Math.abs(dx * cos - dz * sin) > half + wide) return;
      const g = along - nose - long;
      if (g > -1.5) see(Math.max(g, 0.05), s);
    };
    for (const p of people) look(p.x, p.z, 0.7, 0.8, 0);
    for (const o of this.vehicles) {
      if (o === v || o.free || o.d === v.d || o.d < 0 || Math.abs(o.x - v.x) + Math.abs(o.z - v.z) > 16) continue;
      const facing = Math.cos(o.heading - v.heading);
      if (facing < -0.6 || (o.v < 0.2 && v.wait > 2)) continue; // oncoming, or a standoff
      if (o.v < 0.5 && o.index + o.kind.length > v.index + v.kind.length) {
        v.wait += dt;
        if (v.wait > 2) continue;
      }
      look(o.x, o.z, this.halfWidth(o) * 0.8 + 0.15, facing > 0.6 ? this.length(o) / 2 : 1.2, Math.max(0, o.v * facing));
    }
    return [gap, speed];
  }

  private base = new THREE.Matrix4();
  private body = new THREE.Matrix4();
  private qt = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3();
  private view = new THREE.Matrix4();
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere(new THREE.Vector3(), 9);

  /** Would the camera notice a vehicle here? Nearby ones always count: their shadows may show. */
  private seen(camera: THREE.Camera | null) {
    if (!camera) return true;
    const d = this.p.distanceTo(camera.position);
    if (d < 35) return true;
    this.ball.center.copy(this.p);
    return d < 230 && this.frustum.intersectsSphere(this.ball);
  }

  update(dt: number, people: Obstacle[], camera: THREE.Camera | null, at = this.eye) {
    this.eye = { x: at.x, z: at.z };
    if (camera) this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const f of this.fleets.values()) f.begin();
    this.beams.count = 0;
    const dark = night.lamps.value;
    this.beams.visible = dark > 0.05;
    (this.beams.material as THREE.MeshBasicMaterial).color.setScalar(dark * 0.2);
    this.sort();
    const st = this.streets;
    if (dt > 0) {
      for (const v of this.vehicles) {
        if (v.free || v.d < 0) continue;
        const [gap, lead] = this.ahead(v, people, dt);
        const pull = PULL[v.kind];
        // Slow for bends as well as for the class of street.
        const next = v.plan[0];
        const L = st.length[v.d >> 1];
        let top = v.top * PACE[st.cls[v.d >> 1]];
        if (next !== undefined && L - v.s < 16) {
          st.sample(v.d, L, this.pa);
          st.sample(next, 0, this.pb);
          const c = this.pa.dx * this.pb.dx + this.pa.dz * this.pb.dz;
          if (c < 0.9) top = Math.min(top, 3.2 + Math.max(0, c) * 5);
        }
        const want = 1.6 + Math.max(0, v.v * 1.0 + (v.v * (v.v - lead)) / (2 * Math.sqrt(pull * 2.6)));
        const a = THREE.MathUtils.clamp(pull * (1 - (v.v / top) ** 4 - (want / Math.max(gap, 0.1)) ** 2), -7, pull);
        // Nobody stamps on a pedal instantly: ease the acceleration itself.
        v.a = THREE.MathUtils.damp(v.a, a, a < -3 ? 14 : 6, dt);
        v.v = Math.max(0, v.v + v.a * dt);
        if (v.v < 0.02 && a < 0) v.a = v.v = 0;
        if (v.v > 1) v.wait = 0;
      }
      for (const v of this.vehicles) {
        if (v.free) continue;
        const gone = v.d < 0 || Math.hypot(v.x - at.x, v.z - at.z) > GONE;
        if (gone) {
          this.spawn(v);
          continue;
        }
        const step = v.v * dt;
        v.s += step;
        v.spin += step;
        v.phase += dt;
        v.grown = Math.min(1, v.grown + dt * 1.5);
        const soft = v.kind === 'bus' ? 0.006 : v.kind === 'scooter' ? 0.004 : 0.011;
        v.pitch = THREE.MathUtils.damp(v.pitch, -v.a * soft, 5, dt);
        while (v.s > st.length[v.d >> 1] && v.plan.length) {
          v.s -= st.length[v.d >> 1];
          v.prev = v.d;
          v.d = v.plan.shift()!;
        }
        this.think(v);
        if (!v.plan.length && v.v < 0.2) {
          // Dead end: turn round, or slip away when nobody is near.
          if (!st.oneway[v.d >> 1] && Math.hypot(v.x - at.x, v.z - at.z) < 60) {
            v.s = st.length[v.d >> 1] - v.s;
            v.d ^= 1;
            v.prev = -1;
            this.think(v);
          } else if (Math.hypot(v.x - at.x, v.z - at.z) >= 60) v.d = -1;
        }
        if (v.d >= 0) this.pose(v, step);
      }
      // Junctions are free again once their user has left.
      for (const [n, o] of this.busy) {
        if (o.v.free || o.v.d < 0 || (Math.hypot(st.nodeX[n] - o.v.x, st.nodeZ[n] - o.v.z) > 6.5 + this.length(o.v) / 2 && o.v.d !== o.d)) this.busy.delete(n);
        else if (o.v.v < 0.1 && (o.v.wait += dt * 0.5) > 5) this.busy.delete(n);
      }
    }
    const eye = camera?.position;
    const near = (v: Vehicle) => !eye || Math.hypot((v.free?.x ?? v.x) - eye.x, (v.free?.z ?? v.z) - eye.z) < 48;
    for (const v of this.vehicles) if (near(v)) this.draw(v, camera);
    for (const f of this.fleets.values()) f.endNear();
    for (const v of this.vehicles) if (!near(v)) this.draw(v, camera);
    for (const f of this.fleets.values()) f.commit();
    this.beams.instanceMatrix.needsUpdate = true;
  }

  private spot = { x: 0, z: 0, heading: 0 };
  /** Position and heading on the ground. The result is reused by the next call. */
  place(v: Vehicle) {
    const from = v.free ?? v;
    this.spot.x = from.x;
    this.spot.z = from.z;
    this.spot.heading = from.heading;
    return this.spot;
  }

  fleet(v: Vehicle) {
    return this.fleets.get(v.kind)!;
  }

  lookOfDriver(v: Vehicle): HumanLook {
    const options = v.kind === 'auto' || v.kind === 'bus' ? DRIVERS : v.kind === 'scooter' ? RIDERS : MOTORISTS;
    return options[v.index % options.length];
  }

  halfWidth(v: Vehicle) {
    return v.kind === 'bus' ? 1.25 : v.kind === 'scooter' || v.own ? 0.32 : v.kind === 'auto' ? 0.66 : 0.85;
  }

  /** The nearest vehicle you could climb into from here: beside you and not going fast. */
  within(pos: { x: number; z: number }, reach: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bestD = reach;
    for (const v of this.vehicles) {
      if (v.v > 4 || (!v.free && v.d < 0)) continue;
      const p = this.place(v);
      const dx = pos.x - p.x;
      const dz = pos.z - p.z;
      const along = Math.abs(dx * Math.sin(p.heading) + dz * Math.cos(p.heading)) - this.fleet(v).length / 2;
      const across = Math.abs(dx * Math.cos(p.heading) - dz * Math.sin(p.heading)) - this.halfWidth(v);
      const d = Math.hypot(Math.max(0, along), Math.max(0, across));
      if (d < bestD) {
        best = v;
        bestD = d;
      }
    }
    return best;
  }

  /** Takes a vehicle out of the traffic; its people get out. */
  take(v: Vehicle) {
    const p = this.place(v);
    v.free ??= { x: p.x, y: 0, z: p.z, heading: p.heading, steer: 0, roll: 0, pitch: 0 };
    this.fleet(v).empty.add(v.index);
    return v.free;
  }

  /** Vehicles left behind go back to work once you are far away. */
  reclaim(pos: { x: number; z: number }, except: Vehicle | null) {
    for (const v of this.vehicles) {
      if (v.parked && v !== except && v.free && !v.driven) {
        if (Math.hypot(v.free.x - pos.x, v.free.z - pos.z) > 125) this.leave(v, 45);
        continue;
      }
      if (!v.free || v.own || v === except || Math.hypot(v.free.x - pos.x, v.free.z - pos.z) < 140) continue;
      v.free = undefined;
      v.d = -1;
      v.v = v.a = v.pitch = 0;
      this.fleet(v).empty.delete(v.index);
    }
  }

  /** Points along vehicles that are out of their lanes, for the other drivers to avoid. */
  strays(): Obstacle[] {
    const list: Obstacle[] = [];
    for (const v of this.vehicles) {
      if (!v.free || (v.parked && !v.driven)) continue;
      const h = this.fleet(v).length / 2 - 0.4;
      for (const k of h > 2.5 ? [-1, -0.33, 0.33, 1] : h > 1 ? [-1, 0, 1] : [0]) list.push({ x: v.free.x + Math.sin(v.free.heading) * h * k, z: v.free.z + Math.cos(v.free.heading) * h * k });
    }
    return list;
  }

  private draw(v: Vehicle, camera: THREE.Camera | null) {
    if (v.free) {
      const f = v.free;
      this.p.set(f.x, f.y, f.z);
      if (!this.seen(camera)) return;
      this.one.setScalar(1);
      this.base.compose(this.p, this.qt.setFromEuler(this.e.set(0, f.heading, v.kind === 'scooter' || v.own ? f.roll : 0, 'YXZ')), this.one);
      this.body.compose(this.p, this.qt.setFromEuler(this.e.set(f.pitch, f.heading, f.roll, 'YXZ')), this.one);
      this.fleet(v).add(v.index, this.base, this.body, v.spin, f.steer);
      if (v.driven) this.shine(v);
      return;
    }
    if (v.d < 0) return;
    const shake = Math.min(1, v.v / 5);
    // Road roughness, and an auto's engine at idle.
    const bounce = (Math.sin(v.spin * 1.9 + v.phase) * 0.006 + Math.sin(v.spin * 0.7) * 0.008) * shake + (v.kind === 'auto' && v.v < 0.5 ? Math.sin(v.phase * 60) * 0.0012 : 0);
    this.p.set(v.x, 0.03, v.z);
    if (!this.seen(camera)) return;
    this.one.setScalar(Math.max(0.001, v.grown));
    const lean = v.kind === 'scooter' ? -v.steer * Math.min(1, v.v / 6) * 0.7 : v.steer * shake * 0.03;
    this.base.compose(this.p, this.qt.setFromEuler(this.e.set(0, v.heading, v.kind === 'scooter' ? lean : 0, 'YXZ')), this.one);
    this.p.y += bounce;
    this.body.compose(this.p, this.qt.setFromEuler(this.e.set(v.pitch, v.heading, lean + Math.sin(v.spin * 0.9 + v.phase) * 0.006 * shake, 'YXZ')), this.one);
    this.fleet(v).add(v.index, this.base, this.body, v.spin, v.steer);
    this.shine(v);
  }

  private ahead2 = new THREE.Matrix4();
  /** Light of its headlamps on the road. */
  private shine(v: Vehicle) {
    if (!this.beams.visible || this.beams.count >= 100) return;
    this.ahead2.makeTranslation(0, 0, this.length(v) / 2 - 0.6);
    this.beams.setMatrixAt(this.beams.count++, this.ahead2.premultiply(this.base));
  }

  /** Pushes a walker, cyclist or another vehicle's bumper out of vehicles. Returns how deep it was. */
  resolve(pos: { x: number; z: number }, r: number, except: Vehicle | null = null) {
    let deep = 0;
    for (const v of this.vehicles) {
      if (v === except) continue;
      const p = this.place(v);
      const dx = pos.x - p.x;
      const dz = pos.z - p.z;
      const hl = this.fleet(v).length / 2 + r;
      if (Math.abs(dx) > hl + 2 || Math.abs(dz) > hl + 2) continue;
      const hw = this.halfWidth(v) + r;
      const sin = Math.sin(p.heading);
      const cos = Math.cos(p.heading);
      const along = dx * sin + dz * cos;
      const across = dx * cos - dz * sin;
      if (Math.abs(along) >= hl || Math.abs(across) >= hw) continue;
      const da = hl - Math.abs(along);
      const dc = hw - Math.abs(across);
      deep = Math.max(deep, Math.min(da, dc));
      if (dc <= da) {
        const k = Math.sign(across || 1) * dc;
        pos.x += cos * k;
        pos.z -= sin * k;
      } else {
        const k = Math.sign(along) * da;
        pos.x += sin * k;
        pos.z += cos * k;
      }
    }
    return deep;
  }
}

/** Cows that amble about and stop to think, as cows on Chennai streets do. */
export class Cows {
  readonly group = new THREE.Group();
  private cows: Array<{ obj: THREE.Group; legs: THREE.Object3D[]; head: THREE.Object3D; target: THREE.Vector2; wait: number; home: THREE.Vector2; speed: number; step: number }> = [];
  private rng: Rng;

  constructor(seed: number, materials: Materials, homes: Array<[number, number]>) {
    this.rng = new Rng(seed);
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const blob = (x: number, y: number, z: number, rx: number, ry: number, rz: number) => new THREE.SphereGeometry(1, 20, 14).scale(rx, ry, rz).translate(x, y, z);
    for (const [x, z] of homes) {
      const coat = this.rng.pick(['#e9e2d4', '#d8cbb4', '#8a5a3a', '#b98f66']);
      const dark = new THREE.Color(coat).multiplyScalar(0.72).getStyle();
      const obj = new THREE.Group();
      const b = new MeshBuilder();
      // One skin from rump to throat: high hips, deep belly, hump over the shoulders.
      b.add(loft([
        [-0.86, 1.12, 0.02, 0.03], [-0.83, 1.12, 0.12, 0.17], [-0.74, 1.1, 0.22, 0.27], [-0.55, 1.07, 0.27, 0.31], [-0.3, 1.02, 0.29, 0.33],
        [0.0, 1.0, 0.31, 0.35], [0.25, 1.02, 0.29, 0.35], [0.42, 1.08, 0.26, 0.38], [0.55, 1.11, 0.23, 0.36], [0.68, 1.13, 0.17, 0.29],
        [0.82, 1.22, 0.125, 0.21], [0.95, 1.34, 0.105, 0.165], [1.06, 1.42, 0.1, 0.14], [1.1, 1.43, 0.04, 0.05],
      ], 24, 0.92), coat, 'smooth');
      b.add(blob(0, 1.42, 0.44, 0.1, 0.16, 0.2), coat, 'smooth'); // hump
      b.add(blob(0, 0.95, 0.76, 0.03, 0.22, 0.17), coat, 'smooth'); // dewlap
      for (const s of [-1, 1]) b.add(blob(s * 0.17, 1.0, 0.45, 0.13, 0.26, 0.17), coat, 'smooth').add(blob(s * 0.17, 1.02, -0.58, 0.15, 0.28, 0.21), coat, 'smooth');
      b.add(limb(V(0, 1.22, -0.8), V(0, 0.6, -0.9), 0.025, 0.016, 8), dark, 'smooth').add(blob(0, 0.52, -0.9, 0.04, 0.1, 0.04), '#2a211b', 'smooth');
      obj.add(b.build(materials));
      const head = new THREE.Group();
      head.position.set(0, 1.44, 1.0);
      const h = new MeshBuilder();
      h.add(blob(0, 0, 0.08, 0.12, 0.13, 0.16), coat, 'smooth').add(limb(V(0, -0.01, 0.12), V(0, -0.15, 0.38), 0.105, 0.075, 14), coat, 'smooth');
      h.add(blob(0, -0.16, 0.39, 0.08, 0.07, 0.06), '#4a3a33', 'smooth');
      for (const s of [-1, 1]) {
        h.add(limb(V(s * 0.07, 0.1, 0.03), V(s * 0.13, 0.27, 0.0), 0.028, 0.02, 8), '#5b4c3e', 'smooth').add(limb(V(s * 0.13, 0.27, 0), V(s * 0.09, 0.42, 0.04), 0.02, 0.006, 8), '#4a3d31', 'smooth');
        h.add(blob(s * 0.2, 0.02, 0.02, 0.1, 0.035, 0.05), dark, 'smooth').add(blob(s * 0.1, 0.02, 0.17, 0.02, 0.022, 0.022), '#100c0a', 'chrome');
      }
      head.add(h.build(materials));
      obj.add(head);
      const legs = ([[0.19, 0.5], [-0.19, 0.5], [0.19, -0.55], [-0.19, -0.55]] as const).map(([lx, lz]) => {
        const g = new THREE.Group();
        g.position.set(lx, 0.88, lz);
        const l = new MeshBuilder();
        l.add(limb(V(0, 0.06, 0), V(0, -0.4, lz > 0 ? 0.0 : -0.05), 0.12, 0.06, 12), coat, 'smooth').add(limb(V(0, -0.4, lz > 0 ? 0 : -0.05), V(0, -0.8, 0), 0.055, 0.045, 10), coat, 'smooth');
        l.add(limb(V(0, -0.79, 0), V(0, -0.88, 0.02), 0.05, 0.065, 10), '#2b231d', 'smooth');
        g.add(l.build(materials));
        obj.add(g);
        return g;
      });
      obj.position.set(x, 0.03, z);
      this.group.add(obj);
      const home = new THREE.Vector2(x, z);
      this.cows.push({ obj, legs, head, target: home.clone(), wait: this.rng.range(1, 6), home, speed: 0, step: 0 });
    }
  }

  /** For drivers to look out for. */
  get positions() {
    return this.cows.map((c) => ({ x: c.obj.position.x, z: c.obj.position.z }));
  }

  update(dt: number, t: number) {
    this.cows.forEach((c, i) => {
      const p = c.obj.position;
      const dx = c.target.x - p.x;
      const dz = c.target.y - p.z;
      const d = Math.hypot(dx, dz);
      if (c.wait > 0) {
        c.wait -= dt;
        if (c.wait <= 0) c.target.set(c.home.x + this.rng.range(-6, 6), c.home.y + this.rng.range(-6, 6));
      } else if (d < 0.5) c.wait = this.rng.range(4, 12);
      c.speed = THREE.MathUtils.damp(c.speed, c.wait > 0 ? 0 : 0.7, 2.5, dt);
      if (c.speed > 0.01) {
        const want = Math.atan2(dx, dz);
        c.obj.rotation.y += THREE.MathUtils.clamp(Math.atan2(Math.sin(want - c.obj.rotation.y), Math.cos(want - c.obj.rotation.y)), -0.9 * dt, 0.9 * dt);
        p.x += Math.sin(c.obj.rotation.y) * c.speed * dt;
        p.z += Math.cos(c.obj.rotation.y) * c.speed * dt;
        c.step += (c.speed * dt * Math.PI * 2) / 1.1;
      }
      const k = Math.min(1, c.speed / 0.6);
      [0, Math.PI, Math.PI * 1.45, Math.PI * 0.45].forEach((o, n) => (c.legs[n].rotation.x = Math.sin(c.step + o) * 0.32 * k));
      c.head.rotation.x = 0.15 + Math.sin(t * 0.5 + i * 2) * 0.12 + Math.sin(c.step * 2) * 0.04 * k;
      c.head.rotation.y = Math.sin(t * 0.31 + i) * 0.3 * (1 - k * 0.6);
    });
  }
}
