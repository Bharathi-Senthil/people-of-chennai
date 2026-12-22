import * as THREE from 'three';
import { BEACH_HALF_Z, CITY_MAX, CITY_MIN, WATERLINE_X } from '../config';
import { MeshBuilder, limb } from '../world/builder';
import type { Colliders } from '../world/colliders';
import { groundHeight } from '../world/districts';
import type { Materials } from '../world/materials';
import type { Human } from './humans';
import { at, decal, headlamp, pad, signalLamp } from './parts';
import { sit, type Seat } from './seat';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const WHEEL_R = 0.345;
const REAR = V(0, WHEEL_R, -0.54);
const FRONT = V(0, WHEEL_R, 0.58);
const CRANK = V(0, 0.29, -0.06);
const CRANK_LEN = 0.165;
const SADDLE = V(0, 0.93, -0.27);
/** Steering axis: from the fork crown up to the stem. */
const HEAD_LOW = V(0, 0.68, 0.455);
const HEAD_TOP = V(0, 0.93, 0.375);
const WHEELBASE = FRONT.z - REAR.z;

const CRUISE = 6;
const SPRINT = 9;

/** Tube along a list of points. */
function pipe(b: MeshBuilder, pts: THREE.Vector3[], r: number, color: string, key: 'paint' | 'chrome' | 'rubber' | 'metal', seg = 10) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  b.add(new THREE.TubeGeometry(curve, Math.max(2, (pts.length - 1) * 6), r, seg), color, key);
}

function wheel(materials: Materials) {
  const b = new MeshBuilder();
  const flat = (g: THREE.BufferGeometry) => g.rotateY(Math.PI / 2);
  b.add(flat(new THREE.TorusGeometry(WHEEL_R - 0.02, 0.02, 10, 48)), '#17181a', 'rubber');
  b.add(flat(new THREE.TorusGeometry(WHEEL_R - 0.045, 0.011, 8, 48)), '#d9dcdf', 'chrome');
  b.add(new THREE.CylinderGeometry(0.022, 0.022, 0.1, 12).rotateZ(Math.PI / 2), '#c9ccd0', 'chrome');
  const spokes = 28;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const off = i % 4 < 2 ? 0.45 : -0.45; // laced: spokes leave the hub at an angle
    const side = i % 2 ? 0.035 : -0.035;
    b.add(
      limb(V(side, Math.sin(a + off) * 0.022, Math.cos(a + off) * 0.022), V(0, Math.sin(a) * (WHEEL_R - 0.05), Math.cos(a) * (WHEEL_R - 0.05)), 0.0013, 0.0013, 4),
      '#d5d8da', 'chrome',
    );
  }
  return b.build(materials);
}

/** A mudguard: an arc of thin sheet over a wheel. */
function guard(b: MeshBuilder, axle: THREE.Vector3, from: number, to: number, color: string) {
  const r = WHEEL_R + 0.028;
  const n = 30;
  const up = 1;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    for (const [x, dr] of [[-0.032, -0.012], [-0.018, 0.004], [0, 0.008], [0.018, 0.004], [0.032, -0.012]]) {
      pos.push(axle.x + x, axle.y + Math.sin(a) * (r + dr), axle.z + Math.cos(a) * (r + dr));
    }
  }
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
    const p = i * 5 + k;
    idx.push(p, p + 1, p + 5, p + 1, p + 6, p + 5);
    idx.push(p, p + 5, p + 1, p + 1, p + 5, p + 6); // seen from below too
  }
  // Smooth both faces separately (sharing vertices would cancel their normals out).
  for (const side of [0, 1]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx.filter((_, i) => Math.floor(i / 6) % 2 === side));
    g.computeVertexNormals();
    b.add(g, side === up ? color : '#1a1b1d', 'paint');
  }
  // Gold lines along the edges, and a stay's worth of rolled lip.
  for (const x of [-0.021, 0.021]) {
    const pts = Array.from({ length: 13 }, (_, i) => {
      const a = from + ((to - from) * i) / 12;
      return V(axle.x + x, axle.y + Math.sin(a) * (r + 0.0045), axle.z + Math.cos(a) * (r + 0.0045));
    });
    pipe(b, pts, 0.0013, '#d9ab3c', 'metal', 4);
  }
}

/**
 * An upright Indian roadster: double top tube, rod-style bars swept back, full mudguards, chain
 * case, carrier, stand, bell and a wicker basket. Rides on simple bicycle physics.
 */
export class Bicycle {
  readonly root = new THREE.Group();
  readonly position = this.root.position;
  /** Everything that leans together, rolling about the tyre contact line. */
  private body = new THREE.Group();
  private fork = new THREE.Group();
  private front: THREE.Group;
  private rear: THREE.Group;
  private crank = new THREE.Group();
  private pedals: THREE.Object3D[] = [];
  private stand: THREE.Object3D;
  heading = 0;
  speed = 0;
  /** Radians. */
  steer = 0;
  lean = 0;
  private pitch = 0;
  private crankAngle = 0.6;
  private roll = 0;
  private effort = 0;
  private rider: Human | null = null;
  private grips = [V(0.285, 1.0, 0.11), V(-0.285, 1.0, 0.11)];

  constructor(materials: Materials, private colliders: Colliders) {
    this.root.add(this.body);
    const green = '#14523f';
    const b = new MeshBuilder();
    const seatTop = V(0, 0.80, -0.225);
    pipe(b, [CRANK, seatTop], 0.016, green, 'paint');
    pipe(b, [V(0, 0.86, 0.395), V(0, 0.775, -0.215)], 0.014, green, 'paint');
    pipe(b, [V(0, 0.72, 0.44), V(0, 0.64, -0.17)], 0.014, green, 'paint');
    pipe(b, [V(0, 0.70, 0.445), CRANK], 0.017, green, 'paint');
    pipe(b, [HEAD_LOW, HEAD_TOP], 0.022, green, 'paint');
    for (const s of [-1, 1]) {
      const axle = V(s * 0.062, REAR.y, REAR.z);
      pipe(b, [V(s * 0.03, CRANK.y, CRANK.z - 0.03), axle], 0.009, green, 'paint', 8);
      pipe(b, [V(s * 0.022, seatTop.y - 0.02, seatTop.z), V(s * 0.05, 0.6, -0.36), axle], 0.008, green, 'paint', 8);
      // Carrier stays and rails.
      pipe(b, [V(s * 0.055, 0.755, -0.32), V(s * 0.07, 0.755, -0.72)], 0.006, '#c9ccd0', 'chrome', 6);
      pipe(b, [V(s * 0.068, 0.755, -0.68), axle], 0.005, '#c9ccd0', 'chrome', 6);
    }
    for (let i = 0; i < 6; i++) b.add(limb(V(-0.066, 0.757, -0.34 - i * 0.072), V(0.066, 0.757, -0.34 - i * 0.072), 0.005, 0.005, 6), '#c9ccd0', 'chrome');
    guard(b, REAR, 0.55, 3.3, green);
    // Chain case.
    const caseShape = new THREE.Shape();
    caseShape.absarc(CRANK.z, CRANK.y, 0.105, -Math.PI / 2, Math.PI / 2, false);
    caseShape.absarc(REAR.z, REAR.y - 0.01, 0.06, Math.PI / 2, (Math.PI * 3) / 2, false);
    b.add(new THREE.ExtrudeGeometry(caseShape, { depth: 0.012, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2, curveSegments: 20 }).rotateY(-Math.PI / 2).translate(-0.048, 0, 0), green, 'paint');
    // Saddle: sprung leather, wide at the back.
    pipe(b, [seatTop, V(0, 0.90, -0.255)], 0.012, '#d5d8da', 'chrome');
    const saddle = new THREE.SphereGeometry(1, 20, 12);
    const sp = saddle.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const z = sp.getZ(i);
      const wide = THREE.MathUtils.lerp(0.105, 0.028, THREE.MathUtils.smoothstep(z, -0.7, 0.6));
      sp.setXYZ(i, sp.getX(i) * wide, sp.getY(i) * (sp.getY(i) > 0 ? 0.028 : 0.05), z * 0.15);
    }
    saddle.computeVertexNormals();
    b.add(saddle.translate(0, SADDLE.y - 0.01, SADDLE.z), '#4a2c1a', 'smooth');
    for (const s of [-1, 1]) b.add(new THREE.TorusGeometry(0.018, 0.004, 6, 12).rotateX(Math.PI / 2).translate(s * 0.05, SADDLE.y - 0.055, SADDLE.z - 0.09), '#c9ccd0', 'chrome');
    // Tail lamp on the mudguard, white blaze, frame pinstripes and the maker's transfer.
    const tail = V(0, REAR.y + Math.sin(2.72) * (WHEEL_R + 0.05), REAR.z + Math.cos(2.72) * (WHEEL_R + 0.05));
    signalLamp(b, 0.05, 0.06, at(0, tail.y, tail.z - 0.012, 0.35, Math.PI), ['#b3100c'], 0.05);
    pad(b, 0.05, 0.11, 0.006, at(0, REAR.y + 0.03, REAR.z - WHEEL_R - 0.036, -0.08), '#eceae2', 'smooth', 0.002);
    for (const [p, q] of [[V(0, 0.86, 0.395), V(0, 0.775, -0.215)], [V(0, 0.72, 0.44), V(0, 0.64, -0.17)]] as const) {
      for (const s of [-1, 1]) for (const [k0, k1] of [[0.06, 0.3], [0.7, 0.94]]) b.add(limb(p.clone().lerp(q, k0).add(V(s * 0.0142, 0, 0)), p.clone().lerp(q, k1).add(V(s * 0.0142, 0, 0)), 0.0016, 0.0016, 4), '#d9ab3c', 'metal');
    }
    // Rod brakes run down to the back wheel; a frame pump clips under the bar.
    for (const s of [-1, 1]) pipe(b, [V(s * 0.03, 0.66, 0.44), V(s * 0.03, 0.27, -0.02), V(s * 0.035, 0.31, -0.2)], 0.003, '#cfd2d5', 'chrome', 5);
    b.add(limb(V(0.026, 0.62, 0.1), V(0.026, 0.59, -0.14), 0.011, 0.011, 10), '#cfd2d5', 'chrome');
    this.body.add(b.build(materials));

    // Fork, bars and everything that turns with them. Built in bike space, then hung on the steering axis.
    const f = new MeshBuilder();
    pipe(f, [HEAD_TOP, V(0, 1.0, 0.352)], 0.014, '#d5d8da', 'chrome');
    for (const s of [-1, 1]) {
      pipe(f, [V(s * 0.012, HEAD_LOW.y + 0.005, HEAD_LOW.z), V(s * 0.05, 0.655, 0.462), V(s * 0.055, 0.5, 0.507), V(s * 0.055, FRONT.y, FRONT.z)], 0.011, green, 'paint', 8);
      pipe(f, [V(0, 1.0, 0.352), V(s * 0.12, 1.005, 0.385), V(s * 0.24, 1.0, 0.315), V(s * 0.285, 0.995, 0.17), V(s * 0.285, 0.992, 0.06)], 0.011, '#d5d8da', 'chrome');
      f.add(limb(V(s * 0.285, 0.994, 0.165), V(s * 0.285, 0.992, 0.045), 0.0165, 0.0165, 12), '#1c1c1e', 'rubber');
      pipe(f, [V(s * 0.25, 0.975, 0.3), V(s * 0.275, 0.955, 0.2), V(s * 0.28, 0.95, 0.1)], 0.005, '#d5d8da', 'chrome', 6); // brake lever
      pipe(f, [V(s * 0.057, FRONT.y, FRONT.z), V(s * 0.045, 0.6, 0.72)], 0.004, '#c9ccd0', 'chrome', 6);
    }
    guard(f, FRONT, 0.35, 2.75, green);
    f.add(new THREE.SphereGeometry(0.032, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).translate(0.15, 1.018, 0.372), '#e3e5e8', 'chrome'); // bell
    // Headlamp: a chrome bullet on its own bracket above the basket, fed by a bottle dynamo on the tyre.
    pipe(f, [V(0, 0.995, 0.36), V(0, 1.0, 0.43), V(0, 1.02, 0.475)], 0.0085, '#d5d8da', 'chrome');
    headlamp(f, 0.056, at(0, 1.075, 0.545, 0.05));
    pad(f, 0.018, 0.03, 0.03, at(0, 1.02, 0.485), '#cfd2d5', 'chrome', 0.006);
    f.add(new THREE.CylinderGeometry(0.004, 0.004, 0.014, 8).translate(0, 1.141, 0.505), '#1a1b1d', 'rubber'); // switch
    f.add(limb(V(-0.078, 0.5, 0.5), V(-0.07, 0.6, 0.485), 0.02, 0.018, 14), '#d5d8da', 'chrome');
    f.add(limb(V(-0.07, 0.6, 0.485), V(-0.062, 0.635, 0.48), 0.011, 0.01, 12), '#2a2c2f', 'rubber');
    pipe(f, [V(-0.078, 0.5, 0.5), V(-0.06, 0.72, 0.44), V(-0.03, 0.95, 0.4), V(-0.01, 1.03, 0.47)], 0.0024, '#141517', 'rubber', 5);
    // Head badge.
    decal(f, 'headBadge', 0.036, 0.036, at(0, 0.815, 0.437, -0.31));
    // Wicker basket.
    const cane = '#a08254';
    const lo = 0.115;
    const hi = 0.155;
    for (let k = 0; k <= 7; k++) {
      const t = k / 7;
      const w = THREE.MathUtils.lerp(lo, hi, t);
      const y = 0.74 + t * 0.2;
      const zc = 0.665;
      const ring = [V(-w, y, zc - w * 0.72), V(w, y, zc - w * 0.72), V(w, y, zc + w * 0.72), V(-w, y, zc + w * 0.72)];
      const thick = k === 7 ? 0.009 : 0.0055;
      for (let i = 0; i < 4; i++) f.add(limb(ring[i], ring[(i + 1) % 4], thick, thick, 5), cane, 'smooth');
    }
    for (let i = 0; i < 4; i++) for (let k = 0; k < 9; k++) {
      const s = (k / 8) * 2 - 1;
      const at = (w: number, y: number) => (i === 0 ? V(s * w, y, 0.665 - w * 0.72) : i === 1 ? V(s * w, y, 0.665 + w * 0.72) : i === 2 ? V(-w, y, 0.665 + s * w * 0.72) : V(w, y, 0.665 + s * w * 0.72));
      f.add(limb(at(lo, 0.74), at(hi, 0.94), 0.0035, 0.0035, 4), k % 2 ? '#8a6c42' : '#9b7c4e', 'smooth');
    }
    for (let k = 0; k < 6; k++) f.add(limb(V(-lo, 0.74, 0.6 + k * 0.026), V(lo, 0.74, 0.6 + k * 0.026), 0.004, 0.004, 4), cane, 'smooth');
    const axis = V(0, 1, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), HEAD_TOP.clone().sub(HEAD_LOW).normalize()));
    const tilt = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), axis);
    const hang = new THREE.Matrix4().compose(HEAD_LOW, tilt, V(1, 1, 1));
    const unhang = hang.clone().invert();
    const pivot = new THREE.Group();
    pivot.applyMatrix4(hang);
    const turning = f.build(materials);
    turning.applyMatrix4(unhang);
    this.fork.add(turning);
    pivot.add(this.fork);
    this.body.add(pivot);

    this.front = wheel(materials);
    const frontHub = new THREE.Group();
    frontHub.applyMatrix4(unhang.clone().multiply(new THREE.Matrix4().setPosition(FRONT)));
    frontHub.add(this.front);
    this.fork.add(frontHub);
    this.rear = wheel(materials);
    this.rear.position.copy(REAR);
    this.body.add(this.rear);

    const c = new MeshBuilder();
    c.add(new THREE.CylinderGeometry(0.018, 0.018, 0.13, 12).rotateZ(Math.PI / 2), '#c9ccd0', 'chrome');
    c.add(new THREE.TorusGeometry(0.075, 0.006, 6, 30).rotateY(Math.PI / 2).translate(-0.055, 0, 0), '#c9ccd0', 'chrome');
    for (const s of [1, -1]) c.add(limb(V(s * 0.068, 0, 0), V(s * 0.078, s * CRANK_LEN, 0), 0.011, 0.008, 8), '#c9ccd0', 'chrome');
    this.crank.add(c.build(materials));
    this.crank.position.copy(CRANK);
    for (const s of [1, -1]) {
      const p = new MeshBuilder();
      for (const z of [-0.036, 0.036]) p.add(new THREE.BoxGeometry(0.085, 0.022, 0.024).translate(s * 0.05, 0, z), '#1c1c1e', 'rubber');
      p.add(limb(V(0, 0, 0), V(s * 0.095, 0, 0), 0.006, 0.006, 6), '#c9ccd0', 'chrome');
      const g = p.build(materials);
      g.position.set(s * 0.082, s * CRANK_LEN, 0);
      this.crank.add(g);
      this.pedals.push(g);
    }
    this.body.add(this.crank);

    const st = new MeshBuilder();
    st.add(limb(V(0.06, 0.3, -0.4), V(0.17, 0.005, -0.33), 0.008, 0.008, 6), '#c9ccd0', 'chrome');
    this.stand = st.build(materials);
    this.body.add(this.stand);
  }

  /** Someone gets on, or everyone gets off (null). */
  setRider(h: Human | null) {
    if (this.rider) {
      this.rider.pose = undefined;
      this.rider.bone('head').scale.setScalar(1);
      this.rider.bone('neck_01').scale.setScalar(1);
    }
    this.rider = h;
    this.stand.visible = !h;
    if (!h) {
      this.speed = 0;
      this.steer = 0.25;
      this.lean = 0;
      this.apply(0);
      this.body.rotation.z = -0.13; // resting on its stand
      return;
    }
    h.pose = () => this.poseRider(h);
  }

  place(x: number, z: number, heading: number) {
    this.position.set(x, groundHeight(x, z), z);
    this.heading = heading;
    this.root.rotation.y = heading;
  }

  /** go: -1 brake .. 1 pedal; turn: -1 left .. 1 right. */
  update(dt: number, go: number, turn: number, sprint: boolean) {
    const top = sprint ? SPRINT : CRUISE;
    const before = this.speed;
    if (go > 0.05) {
      const want = top * Math.min(1, 0.25 + go * 0.75);
      // Strong push from rest, tapering as air drag takes over.
      const push = want > this.speed ? 2.6 * (1 - (this.speed / (want + 0.8)) ** 2) + 0.15 : -0.6;
      this.speed = want > this.speed ? Math.min(want, this.speed + push * dt) : Math.max(want, this.speed + push * dt);
    } else if (go < -0.05) this.speed = Math.max(0, this.speed + go * 6 * dt);
    else this.speed = Math.max(0, this.speed - (0.35 + this.speed * 0.06) * dt);
    this.effort = THREE.MathUtils.damp(this.effort, go > 0.05 ? 1 : 0, 5, dt);

    // The faster you go the less you can turn the bars: about 0.42 g of cornering.
    const v = Math.max(this.speed, 0.6);
    const maxSteer = Math.min(0.62, Math.atan((4.1 * WHEELBASE) / (v * v)));
    this.steer = THREE.MathUtils.damp(this.steer, -turn * maxSteer, 5.5, dt);
    const yawRate = (this.speed * Math.tan(this.steer)) / WHEELBASE;
    this.heading += yawRate * dt;
    // Lean into the turn to balance it.
    this.lean = THREE.MathUtils.damp(this.lean, Math.atan((this.speed * yawRate) / 9.81), 7, dt);

    const p = this.position;
    const step = this.speed * dt;
    p.x += Math.sin(this.heading) * step;
    p.z += Math.cos(this.heading) * step;
    const px = p.x;
    const pz = p.z;
    this.colliders.resolve(p, 0.42);
    p.x = THREE.MathUtils.clamp(p.x, CITY_MIN - 4, WATERLINE_X - 3);
    const zLimit = p.x > CITY_MAX ? BEACH_HALF_Z - 4 : -CITY_MIN + 4;
    p.z = THREE.MathUtils.clamp(p.z, -zLimit, zLimit);
    const pushed = Math.hypot(p.x - px, p.z - pz);
    if (pushed > 1e-4 && step > 0) this.speed *= Math.max(0, 1 - Math.min(1, pushed / step) * Math.min(1, dt * 14));

    // Each wheel finds the ground, so the bike pitches up kerbs instead of jumping.
    const s = Math.sin(this.heading);
    const c = Math.cos(this.heading);
    const hf = groundHeight(p.x + s * FRONT.z, p.z + c * FRONT.z);
    const hr = groundHeight(p.x + s * REAR.z, p.z + c * REAR.z);
    p.y = THREE.MathUtils.damp(p.y, (hf + hr) / 2, 16, dt);
    const accel = dt > 0 ? (this.speed - before) / dt : 0;
    this.pitch = THREE.MathUtils.damp(this.pitch, Math.atan((hr - hf) / WHEELBASE) - THREE.MathUtils.clamp(accel, -5, 3) * 0.003, 14, dt);
    this.apply(dt);
  }

  private apply(dt: number) {
    const spin = (this.speed * dt) / WHEEL_R;
    this.roll = (this.roll + spin) % (Math.PI * 2);
    // Freewheel: the cranks only turn while pedalling. 2.4:1 gearing.
    this.crankAngle += (spin / 2.4) * THREE.MathUtils.smoothstep(this.effort, 0.1, 0.6);
    this.root.rotation.y = this.heading;
    this.body.rotation.set(this.pitch, 0, -this.lean + Math.sin(this.crankAngle) * 0.012 * this.effort * (1 - Math.min(1, this.speed / 12)));
    this.fork.rotation.y = this.steer;
    this.front.rotation.x = this.rear.rotation.x = this.roll;
    this.crank.rotation.x = this.crankAngle;
    for (const g of this.pedals) g.rotation.x = -this.crankAngle;
  }

  private poseRider(h: Human) {
    const foot = (i: number): THREE.Vector3 => {
      const s = i ? -1 : 1;
      const a = this.crankAngle;
      // Pedal centre, then up and back to the ankle.
      return V(s * 0.125, CRANK.y + Math.cos(a) * s * CRANK_LEN + 0.115, CRANK.z + Math.sin(a) * s * CRANK_LEN - 0.105);
    };
    const hand = (i: number) => {
      const s = i ? -1 : 1;
      const p = this.grips[i].clone().add(V(s * 0.03, 0.045, -0.06));
      return this.body.worldToLocal(this.fork.localToWorld(this.toFork(p)));
    };
    this.root.updateWorldMatrix(true, true);
    const ankle = (i: number) => 0.22 + Math.sin(this.crankAngle + (i ? Math.PI : 0)) * 0.2;
    const seat: Seat = {
      hips: V(0, SADDLE.y + 0.115, SADDLE.z - 0.02),
      lean: 0.2 + this.effort * 0.06 + this.speed * 0.008,
      feet: [foot(0), foot(1)],
      hands: [hand(0), hand(1)],
      ankle: [ankle(0), ankle(1)],
      grip: 0.85,
      spread: 0.1,
      sway: Math.sin(this.crankAngle) * 0.008 * this.effort,
      look: this.steer * 0.7,
    };
    sit(h, this.body, seat);
    h.bone('head').scale.setScalar(this.headless ? 0.001 : 1);
    h.bone('neck_01').scale.setScalar(this.headless ? 0.35 : 1);
  }

  private forkInverse?: THREE.Matrix4;
  /** Bike-space point (bars straight) to fork space. */
  private toFork(p: THREE.Vector3) {
    if (!this.forkInverse) {
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), HEAD_TOP.clone().sub(HEAD_LOW).normalize());
      this.forkInverse = new THREE.Matrix4().compose(HEAD_LOW, q, V(1, 1, 1)).invert();
    }
    return p.applyMatrix4(this.forkInverse);
  }

  /** Hides the rider's head while the camera is looking out of it. */
  headless = false;

  /** The object that carries the rider. */
  get carrier() {
    return this.body;
  }
}
