import * as THREE from 'three';
import { BEACH_HALF_Z, CELL, CITY_MAX, CITY_MIN, GRID, ROAD, roadCenter } from '../config';
import { Rng } from '../core/rng';
import { MeshBuilder, limb, loft } from '../world/builder';
import type { Materials } from '../world/materials';
import type { Signals } from '../world/signals';
import type { HumanLibrary, HumanLook, ModelId } from './humans';
import { Fleet, type Kind } from './vehicles';

const TOP: Record<Kind, number> = { auto: 7.5, bus: 7, car: 9.5, hatch: 9, scooter: 8.5 };
const PULL: Record<Kind, number> = { auto: 1.5, bus: 0.9, car: 1.9, hatch: 1.8, scooter: 2.2 };
/** How far a vehicle's nose stops before the middle of a junction: behind the zebra crossing. */
const STOP = ROAD / 2 + 3.3;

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
  axis: 'x' | 'z';
  dir: 1 | -1;
  /** Index of the road it is on. */
  road: number;
  lane: number;
  /** Distance travelled along its road in its own direction. */
  s: number;
  v: number;
  a: number;
  top: number;
  min: number;
  max: number;
  spin: number;
  pitch: number;
  phase: number;
  /** Set while it is out of the traffic. */
  free?: Pose;
}

/** Someone or something on the road that drivers must not hit. */
export interface Obstacle {
  x: number;
  z: number;
}

/**
 * Drivers keep left, hold a safe gap to whoever is ahead (the Intelligent Driver Model), stop at
 * red lights and brake for people. Bodies pitch on their springs as they speed up and slow down.
 */
export class Traffic {
  readonly group = new THREE.Group();
  /** Models the library must have loaded first. */
  static readonly models: ModelId[] = [...DRIVERS, ...PASSENGERS, ...RIDERS, ...PILLION, ...MOTORISTS].map((l) => l.model);
  readonly vehicles: Vehicle[] = [];
  private lanes = new Map<string, Vehicle[]>();
  private fleets = new Map<Kind, Fleet>();

  constructor(seed: number, materials: Materials, lib: HumanLibrary, private signals: Signals, density = 1) {
    const rng = new Rng(seed);
    this.group.name = 'traffic';
    const kinds: Kind[] = ['auto', 'auto', 'auto', 'car', 'hatch', 'hatch', 'scooter', 'scooter', 'scooter', 'bus'];
    const counts = new Map<Kind, number>();
    const spawn = (axis: 'x' | 'z', dir: 1 | -1, road: number, min: number, max: number, at: number) => {
      const kind = rng.pick(kinds);
      const index = counts.get(kind) ?? 0;
      counts.set(kind, index + 1);
      const offset = kind === 'scooter' ? 3.5 : 2.4;
      const lane = roadCenter(road) + (axis === 'x' ? -dir : dir) * offset;
      this.vehicles.push({
        kind, index, axis, dir, road, lane, s: at, v: 0, a: 0, top: TOP[kind] * rng.range(0.82, 1.1),
        min, max, spin: 0, pitch: 0, phase: rng.next() * 10,
      });
    };
    for (let i = 0; i <= GRID; i++) {
      for (const axis of ['x', 'z'] as const) {
        const beach = axis === 'z' && i === GRID;
        const lo = beach ? -BEACH_HALF_Z : CITY_MIN - 14;
        const hi = beach ? BEACH_HALF_Z : CITY_MAX + (axis === 'x' ? -4 : 14);
        for (const dir of [1, -1] as const) {
          const n = Math.max(1, Math.round((beach ? 5 : rng.range(1.2, 3.2)) * density));
          const span = hi - lo;
          for (let k = 0; k < n; k++) {
            const at = (dir > 0 ? lo : -hi) + ((k + rng.range(0.1, 0.6)) / n) * span;
            spawn(axis, dir, i, dir > 0 ? lo : -hi, dir > 0 ? hi : -lo, at);
          }
        }
      }
    }
    for (const v of this.vehicles) {
      const key = `${v.axis}${v.road}${v.dir}`;
      if (!this.lanes.has(key)) this.lanes.set(key, []);
      this.lanes.get(key)!.push(v);
    }
    for (const [kind, n] of counts) {
      const looks = kind === 'auto' ? [DRIVERS, PASSENGERS] : kind === 'scooter' ? [RIDERS, PILLION] : kind === 'bus' ? [] : [MOTORISTS];
      const f = new Fleet(kind, n, materials, rng, lib, looks);
      this.fleets.set(kind, f);
      this.group.add(f.group);
    }
    this.update(0, [], null);
  }

  /** Free road ahead of a vehicle (bumper to obstacle) and how fast that obstacle moves away. */
  private ahead(v: Vehicle, lane: Vehicle[], people: Obstacle[]): [number, number] {
    const nose = this.fleets.get(v.kind)!.length / 2;
    let gap = 200;
    let speed = v.top;
    for (const o of lane) {
      if (o === v || o.free) continue;
      // Scooters slip past on the left of wider vehicles, but not past each other.
      if ((v.kind === 'scooter') !== (o.kind === 'scooter') && o.kind !== 'bus' && v.kind !== 'bus') continue;
      const d = o.s - v.s;
      if (d <= 0) continue;
      const g = d - nose - this.fleets.get(o.kind)!.length / 2;
      if (g < gap) {
        gap = g;
        speed = o.v;
      }
    }
    // The next junction's signal. Coordinates along the road, in travel direction.
    const pos = v.s * v.dir;
    const first = roadCenter(0);
    for (let k = 0; k <= GRID; k++) {
      const c = first + k * CELL;
      const d = (c - pos) * v.dir - STOP - nose;
      if (d < -0.6 || d > 60) continue;
      const light = v.axis === 'x' ? this.signals.state(k, v.road, 'x') : this.signals.state(v.road, k, 'z');
      // On amber, stop only if there is room to do it gently.
      if (light === 'red' || (light === 'amber' && d > (v.v * v.v) / 6)) {
        if (d < gap) {
          gap = Math.max(d, 0.05);
          speed = 0;
        }
      }
    }
    for (const p of people) {
      const along = (v.axis === 'x' ? p.x : p.z) * v.dir - v.s;
      const across = Math.abs((v.axis === 'x' ? p.z : p.x) - v.lane);
      const g = along - nose - 0.8;
      if (across < (v.kind === 'bus' ? 1.9 : v.kind === 'scooter' ? 0.9 : 1.5) && along > 0 && g < gap) {
        gap = Math.max(g, 0.05);
        speed = 0;
      }
    }
    return [gap, speed];
  }

  private base = new THREE.Matrix4();
  private body = new THREE.Matrix4();
  private q = new THREE.Quaternion();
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

  update(dt: number, people: Obstacle[], camera: THREE.Camera | null) {
    if (camera) this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const f of this.fleets.values()) f.begin();
    for (const lane of this.lanes.values()) {
      for (const v of lane) {
        if (v.free) continue;
        const [gap, lead] = this.ahead(v, lane, people);
        const pull = PULL[v.kind];
        const want = 1.6 + Math.max(0, v.v * 1.0 + (v.v * (v.v - lead)) / (2 * Math.sqrt(pull * 2.6)));
        const a = THREE.MathUtils.clamp(pull * (1 - (v.v / v.top) ** 4 - (want / Math.max(gap, 0.1)) ** 2), -7, pull);
        // Nobody stamps on a pedal instantly: ease the acceleration itself.
        v.a = THREE.MathUtils.damp(v.a, a, a < -3 ? 14 : 6, dt);
        v.v = Math.max(0, v.v + v.a * dt);
        if (v.v < 0.02 && a < 0) v.a = v.v = 0;
      }
    }
    for (const v of this.vehicles) {
      if (v.free) continue;
      const step = v.v * dt;
      v.s += step;
      v.spin += step;
      if (v.s > v.max) {
        // Back to the start of the road, once there is room; until then it waits out of sight.
        const lane = this.lanes.get(`${v.axis}${v.road}${v.dir}`)!;
        if (lane.some((o) => o !== v && !o.free && o.s < v.min + 16)) {
          v.s = v.max;
          v.v = 0;
        } else v.s = v.min;
      }
      const soft = v.kind === 'bus' ? 0.006 : v.kind === 'scooter' ? 0.004 : 0.011;
      v.pitch = THREE.MathUtils.damp(v.pitch, -v.a * soft, 5, dt);
      v.phase += dt;
    }
    const eye = camera?.position;
    const near = (v: Vehicle) => {
      if (!eye) return true;
      const p = this.place(v);
      return Math.hypot(p.x - eye.x, p.z - eye.z) < 48;
    };
    for (const v of this.vehicles) if (near(v)) this.draw(v, camera);
    for (const f of this.fleets.values()) f.endNear();
    for (const v of this.vehicles) if (!near(v)) this.draw(v, camera);
    for (const f of this.fleets.values()) f.commit();
  }

  private spot = { x: 0, z: 0, heading: 0 };
  /** Position and heading on the ground. The result is reused by the next call. */
  place(v: Vehicle) {
    const p = this.spot;
    if (v.free) {
      p.x = v.free.x;
      p.z = v.free.z;
      p.heading = v.free.heading;
    } else {
      const at = v.s * v.dir;
      p.x = v.axis === 'x' ? at : v.lane;
      p.z = v.axis === 'x' ? v.lane : at;
      p.heading = v.axis === 'x' ? (v.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : v.dir > 0 ? 0 : Math.PI;
    }
    return p;
  }

  fleet(v: Vehicle) {
    return this.fleets.get(v.kind)!;
  }

  lookOfDriver(v: Vehicle): HumanLook {
    const options = v.kind === 'auto' || v.kind === 'bus' ? DRIVERS : v.kind === 'scooter' ? RIDERS : MOTORISTS;
    return options[v.index % options.length];
  }

  halfWidth(v: Vehicle) {
    return v.kind === 'bus' ? 1.25 : v.kind === 'scooter' ? 0.32 : v.kind === 'auto' ? 0.66 : 0.85;
  }

  /** The nearest vehicle you could climb into from here: beside you and not going fast. */
  within(pos: { x: number; z: number }, reach: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bestD = reach;
    for (const v of this.vehicles) {
      if (v.v > 4) continue;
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
      if (!v.free || v === except || Math.hypot(v.free.x - pos.x, v.free.z - pos.z) < 130) continue;
      v.free = undefined;
      v.s = v.max;
      v.v = v.a = v.pitch = 0;
      this.fleet(v).empty.delete(v.index);
    }
  }

  /** Points along vehicles that are out of their lanes, for the other drivers to avoid. */
  strays(): Obstacle[] {
    const list: Obstacle[] = [];
    for (const v of this.vehicles) {
      if (!v.free) continue;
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
      this.base.compose(this.p, this.q.setFromEuler(this.e.set(0, f.heading, v.kind === 'scooter' ? f.roll : 0, 'YXZ')), this.one);
      this.body.compose(this.p, this.q.setFromEuler(this.e.set(f.pitch, f.heading, f.roll, 'YXZ')), this.one);
      this.fleet(v).add(v.index, this.base, this.body, v.spin, f.steer);
      return;
    }
    const shake = Math.min(1, v.v / 5);
    // Road roughness, and an auto's engine at idle.
    const bounce = (Math.sin(v.s * 1.9 + v.phase) * 0.006 + Math.sin(v.s * 0.7) * 0.008) * shake + (v.kind === 'auto' && v.v < 0.5 ? Math.sin(v.phase * 60) * 0.0012 : 0);
    const at = v.s * v.dir;
    const yaw = v.axis === 'x' ? (v.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : v.dir > 0 ? 0 : Math.PI;
    this.p.set(v.axis === 'x' ? at : v.lane, 0, v.axis === 'x' ? v.lane : at);
    if (!this.seen(camera)) return;
    // Vehicles grow out of the haze at the edge of town rather than popping in.
    this.one.setScalar(THREE.MathUtils.clamp(Math.min(v.s - v.min, v.max - v.s) / 5, 0.001, 1));
    this.base.compose(this.p, this.q.setFromEuler(this.e.set(0, yaw, 0, 'YXZ')), this.one);
    this.p.y = bounce;
    this.body.compose(this.p, this.q.setFromEuler(this.e.set(v.pitch, yaw, Math.sin(v.s * 0.9 + v.phase) * 0.006 * shake, 'YXZ')), this.one);
    this.fleets.get(v.kind)!.add(v.index, this.base, this.body, v.spin);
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
      obj.position.set(x, 0.25, z);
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
