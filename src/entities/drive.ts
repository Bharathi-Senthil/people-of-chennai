import * as THREE from 'three';
import type { Colliders } from '../world/colliders';
import { terrain } from '../world/terrain';
import type { Human } from './humans';
import { sit } from './seat';
import type { Pose, Traffic, Vehicle } from './traffic';
import { MeshBuilder } from '../world/builder';
import { helmet, type Kind, twoWheels } from './vehicles';

interface Handling {
  name: string;
  /** m/s forwards. */
  top: number;
  reverse: number;
  pull: number;
  brake: number;
  wheelbase: number;
  /** Tightest steering angle, radians. */
  lock: number;
  /** Sideways hold, m/s². */
  grip: number;
  /** Body roll per m/s² of cornering; negative leans in (two wheels). */
  roll: number;
  squat: number;
  /** Chase camera. */
  distance: number;
  height: number;
  /** Driver's eyes, vehicle space. */
  eye: THREE.Vector3;
  /** Where you step out, beside the vehicle. */
  out: number;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const HANDLING: Record<Kind, Handling> = {
  auto: { name: 'auto', top: 15, reverse: 3, pull: 3.4, brake: 8, wheelbase: 1.88, lock: 0.62, grip: 6.2, roll: 0.012, squat: 0.008, distance: 6.2, height: 1.5, eye: V(0, 1.47, 0.15), out: -1.15 },
  scooter: { name: 'scooter', top: 19, reverse: 1.5, pull: 4.6, brake: 9, wheelbase: 1.26, lock: 0.55, grip: 7.6, roll: -0.085, squat: 0.006, distance: 4.8, height: 1.35, eye: V(0, 1.5, -0.06), out: 0.85 },
  scooty: { name: 'scooty', top: 23, reverse: 1.5, pull: 5.4, brake: 10, wheelbase: 1.26, lock: 0.55, grip: 8, roll: -0.085, squat: 0.006, distance: 4.6, height: 1.35, eye: V(0, 1.55, -0.03), out: 0.85 },
  dio: { name: 'Dio', top: 24, reverse: 1.5, pull: 5.8, brake: 10, wheelbase: 1.26, lock: 0.55, grip: 8.2, roll: -0.09, squat: 0.006, distance: 4.6, height: 1.35, eye: V(0, 1.56, -0.05), out: 0.85 },
  bike: { name: 'motorbike', top: 27, reverse: 1.2, pull: 5.9, brake: 10.5, wheelbase: 1.236, lock: 0.5, grip: 8.6, roll: -0.095, squat: 0.007, distance: 4.9, height: 1.35, eye: V(0, 1.55, -0.03), out: 0.9 },
  fz: { name: 'Yamaha', top: 30, reverse: 1.2, pull: 6.8, brake: 11.5, wheelbase: 1.33, lock: 0.48, grip: 9.2, roll: -0.098, squat: 0.007, distance: 4.9, height: 1.35, eye: V(0, 1.55, 0.02), out: 0.9 },
  suv: { name: 'people carrier', top: 26, reverse: 6, pull: 4.6, brake: 10, wheelbase: 2.75, lock: 0.54, grip: 7.8, roll: 0.0095, squat: 0.0065, distance: 7.4, height: 1.6, eye: V(-0.37, 1.45, 0.16), out: -1.5 },
  car: { name: 'car', top: 27, reverse: 6, pull: 5.2, brake: 11, wheelbase: 2.45, lock: 0.56, grip: 8.6, roll: 0.0065, squat: 0.0055, distance: 6.6, height: 1.35, eye: V(-0.37, 1.24, -0.13), out: -1.4 },
  hatch: { name: 'hatchback', top: 24, reverse: 6, pull: 4.7, brake: 10, wheelbase: 2.45, lock: 0.58, grip: 8.2, roll: 0.0075, squat: 0.006, distance: 6.3, height: 1.4, eye: V(-0.37, 1.25, -0.17), out: -1.4 },
  bus: { name: 'bus', top: 17, reverse: 3, pull: 2.1, brake: 6.5, wheelbase: 5.8, lock: 0.6, grip: 5, roll: 0.012, squat: 0.004, distance: 14, height: 2.4, eye: V(-0.7, 2.15, 5.35), out: 1.9 },
};

/** Puts the player at the wheel of a vehicle taken out of the traffic. */
export class Drive {
  readonly pose: Pose;
  readonly h: Handling;
  readonly position = new THREE.Vector3();
  /** Carries the seated driver; follows the body, suspension included. */
  readonly carrier = new THREE.Group();
  /** Velocity over the ground. */
  private vx: number;
  private vz: number;
  private accel = 0;
  private sideways = 0;
  /** 0..1, set when it hits something; read and cleared by the app. */
  bump = 0;
  /** Hides the driver's head for the view from the seat. */
  headless = false;
  throttle = 0;
  /** Whoever is riding along on the back seat. */
  passenger: Human | null = null;

  constructor(
    readonly vehicle: Vehicle,
    private traffic: Traffic,
    private colliders: Colliders,
    readonly driver: Human,
  ) {
    this.h = HANDLING[vehicle.kind];
    this.pose = traffic.take(vehicle);
    vehicle.driven = true;
    this.vx = Math.sin(this.pose.heading) * vehicle.v;
    this.vz = Math.cos(this.pose.heading) * vehicle.v;
    this.carrier.rotation.order = 'YXZ';
    this.carrier.add(driver.root);
    driver.root.position.set(0, 0, 0);
    driver.root.rotation.set(0, 0, 0);
    const seat = traffic.fleet(vehicle).seats[0];
    const hands = seat.hands!;
    const rest = hands.map((p) => p.clone());
    const mid = rest[0].clone().add(rest[1]).multiplyScalar(0.5);
    driver.pose = () => {
      // Hands turn with the bars or the wheel.
      const bars = vehicle.kind === 'auto' || this.twoWheels;
      hands.forEach((p, i) => p.copy(rest[i]).sub(mid).applyAxisAngle(bars ? UP : WHEEL, bars ? this.pose.steer * 0.9 : -this.pose.steer * 1.6).add(mid));
      seat.look = this.pose.steer * 0.7;
      sit(driver, this.carrier, seat);
      driver.bone('head').scale.setScalar(this.headless ? 0.001 : 1);
      driver.bone('neck_01').scale.setScalar(this.headless ? 0.35 : 1);
    };
    if (this.twoWheels) {
      driver.wear('helmet', (head) => {
        const b = new MeshBuilder();
        helmet(b, head, '#f3ead8');
        return b.build(traffic.materials);
      });
    }
    this.sync();
  }

  get twoWheels() {
    return twoWheels(this.vehicle.kind);
  }

  get speed() {
    return this.vx * Math.sin(this.pose.heading) + this.vz * Math.cos(this.pose.heading);
  }

  private sync() {
    const p = this.pose;
    this.position.set(p.x, p.y, p.z);
    this.carrier.position.copy(this.position);
    this.carrier.rotation.set(p.pitch, p.heading, p.roll);
    this.carrier.updateMatrixWorld(true);
  }

  /** Someone sits down on the back seat. */
  board(h: Human) {
    const seat = this.traffic.fleet(this.vehicle).seats[1];
    if (!seat) return false;
    this.passenger = h;
    this.carrier.add(h.root);
    h.root.position.set(0, 0, 0);
    h.root.rotation.set(0, 0, 0);
    const back = { ...seat };
    h.pose = () => {
      // Leans with the rider and looks past a shoulder into the bend.
      back.look = -0.15 + this.pose.steer * 0.8;
      sit(h, this.carrier, back);
    };
    h.wear('helmet', (head) => {
      const b = new MeshBuilder();
      helmet(b, head, '#2f5fa3');
      return b.build(this.traffic.materials);
    });
    return true;
  }

  /** The passenger gets down on the left. Returns them and where they stand. */
  alight() {
    const h = this.passenger;
    if (!h) return null;
    this.passenger = null;
    h.pose = undefined;
    h.wear('helmet', null);
    this.carrier.remove(h.root);
    const p = this.pose;
    const spot = { x: p.x + Math.cos(p.heading) * 1.1 - Math.sin(p.heading) * 0.5, z: p.z - Math.sin(p.heading) * 1.1 - Math.cos(p.heading) * 0.5 };
    this.colliders.resolve(spot, 0.4);
    return { human: h, ...spot, heading: p.heading };
  }

  /** go: -1..1 (brake, then reverse), turn: -1 left..1 right. */
  update(dt: number, go: number, turn: number, handbrake: boolean) {
    if (dt <= 0) return;
    const { h, pose: p, vehicle: v } = this;
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    let along = this.speed;
    let across = this.vx * cos - this.vz * sin;
    const before = along;

    // Engine and brakes.
    this.throttle = THREE.MathUtils.damp(this.throttle, Math.max(0, go), 6, dt);
    if (go > 0.03) {
      if (along < -0.3) along = Math.min(0, along + h.brake * dt);
      else along += h.pull * go * Math.max(0, 1 - (along / h.top) ** 2) * dt;
    } else if (go < -0.03) {
      if (along > 0.3) along = Math.max(0, along + h.brake * go * dt);
      else along = Math.max(-h.reverse, along + h.pull * 0.6 * go * dt);
    } else along -= Math.sign(along) * Math.min(Math.abs(along), (0.5 + Math.abs(along) * 0.09) * dt);
    if (handbrake) along -= Math.sign(along) * Math.min(Math.abs(along), h.brake * 0.55 * dt);

    // Steering tightens up with speed so it never asks for more than the tyres can give.
    const speed = Math.abs(along);
    const limit = Math.min(h.lock, Math.atan((h.grip * h.wheelbase) / Math.max(speed * speed, 0.5)) * (handbrake ? 1.7 : 1));
    p.steer = THREE.MathUtils.damp(p.steer, -turn * limit, Math.abs(turn) > 0.05 ? 5 : 8, dt);
    const yaw = (along * Math.tan(p.steer)) / h.wheelbase;
    p.heading += yaw * dt;

    // Tyres scrub off sideways motion; with the handbrake on they let go and it slides.
    const hold = handbrake ? 1.6 : 9;
    across *= Math.exp(-hold * dt);
    const s2 = Math.sin(p.heading);
    const c2 = Math.cos(p.heading);
    // Momentum keeps pointing where it was; the part no longer along the vehicle becomes slip.
    const ox = sin * along + cos * across;
    const oz = cos * along - sin * across;
    const slip = ox * c2 - oz * s2;
    const kept = slip * Math.exp(-hold * dt);
    along = ox * s2 + oz * c2 + Math.sign(along || 1) * Math.abs(slip - kept) * 0.15;
    this.vx = s2 * along + c2 * kept;
    this.vz = c2 * along - s2 * kept;
    p.x += this.vx * dt;
    p.z += this.vz * dt;

    // Bumpers: circles along the length find walls and other vehicles.
    const hw = this.traffic.halfWidth(v);
    const hl = this.traffic.fleet(v).length / 2 - hw;
    let hit = 0;
    for (const k of hl > 2.5 ? [1, -1, 0.33, -0.33] : [1, -1]) {
      const q = { x: p.x + s2 * hl * k, z: p.z + c2 * hl * k };
      const [x0, z0] = [q.x, q.z];
      this.colliders.resolve(q, hw * 0.96);
      const deep = this.traffic.resolve(q, hw * 0.9, v);
      const mx = q.x - x0;
      const mz = q.z - z0;
      const m = Math.hypot(mx, mz);
      if (m < 1e-5) continue;
      p.x += mx;
      p.z += mz;
      // Lose the speed that points into the obstacle, keep what slides along it; glancing blows turn the nose.
      const nx = mx / m;
      const nz = mz / m;
      const into = this.vx * nx + this.vz * nz;
      if (into < 0) {
        this.vx -= nx * into * 1.15;
        this.vz -= nz * into * 1.15;
        hit = Math.max(hit, -into);
        p.heading += THREE.MathUtils.clamp((nx * c2 - nz * s2) * k * -into * 0.02, -0.05, 0.05);
      }
      if (deep) hit = Math.max(hit, 0.5);
    }
    if (hit > 1) this.bump = Math.max(this.bump, Math.min(1, hit / 9));

    if (!terrain.open(p.x + s2 * hl, p.z + c2 * hl) || !terrain.open(p.x, p.z)) {
      // Water's edge or the end of the map.
      p.x -= this.vx * dt * 1.02;
      p.z -= this.vz * dt * 1.02;
      this.vx *= -0.15;
      this.vz *= -0.15;
    }

    // Body: wheels find the kerb, springs lag behind.
    const reach = h.wheelbase / 2;
    const f = terrain.height(p.x + s2 * reach, p.z + c2 * reach);
    const b = terrain.height(p.x - s2 * reach, p.z - c2 * reach);
    p.y = THREE.MathUtils.damp(p.y, (f + b) / 2, 14, dt);
    this.accel = THREE.MathUtils.damp(this.accel, (this.speed - before) / dt, 7, dt);
    this.sideways = THREE.MathUtils.damp(this.sideways, yaw * along, 6, dt);
    p.pitch = THREE.MathUtils.damp(p.pitch, Math.atan((b - f) / h.wheelbase) - THREE.MathUtils.clamp(this.accel, -11, 6) * h.squat, 10, dt);
    p.roll = this.twoWheels ? -Math.atan(this.sideways / 9.81) : this.sideways * h.roll;
    v.spin += this.speed * dt;
    v.v = Math.abs(this.speed);
    this.sync();
  }

  /** Steps out; the vehicle stays where it is. Returns where the driver stands. */
  leave() {
    const p = this.pose;
    this.driver.pose = undefined;
    this.driver.wear('helmet', null);
    this.driver.bone('head').scale.setScalar(1);
    this.driver.bone('neck_01').scale.setScalar(1);
    this.vehicle.v = 0;
    this.vehicle.driven = false;
    p.steer *= 0.4;
    p.roll = this.twoWheels ? 0.1 : 0;
    p.pitch = 0;
    const out = { x: p.x + Math.cos(p.heading) * this.h.out, z: p.z - Math.sin(p.heading) * this.h.out };
    this.colliders.resolve(out, 0.4);
    return out;
  }
}

const UP = V(0, 1, 0);
/** Axis of a car's steering wheel, tipped towards the driver. */
const WHEEL = V(0, 0.42, -0.91).normalize();
