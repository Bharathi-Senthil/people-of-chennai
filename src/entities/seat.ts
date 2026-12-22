import * as THREE from 'three';
import type { BoneName, Human } from './humans';
import { reach, setWorldRotation, swing } from './ik';

/** Where a seated person's body parts go, in the space of the vehicle (faces +Z). */
export interface Seat {
  /** Hips. */
  hips: THREE.Vector3;
  /** Forward lean of the back, radians. */
  lean: number;
  /** Ankles, left then right. Left is +X. */
  feet: [THREE.Vector3, THREE.Vector3];
  /** Wrists, left then right, or null to rest them on the thighs. */
  hands: [THREE.Vector3, THREE.Vector3] | null;
  /** Toe-down angle of each foot. */
  ankle?: [number, number];
  /** 0..1: how tightly the hands grip. */
  grip?: number;
  /** Knees apart. */
  spread?: number;
  /** Sideways weight shift and head turn, for life. */
  sway?: number;
  look?: number;
}

const m = new THREE.Matrix4();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const target = new THREE.Vector3();
const pole = new THREE.Vector3();
const q = new THREE.Quaternion();
const qv = new THREE.Quaternion();
const p0 = new THREE.Vector3();
const p1 = new THREE.Vector3();
const p2 = new THREE.Vector3();

/** Rest rotation of the feet relative to the body, captured once per person. */
const footRest = new WeakMap<Human, [THREE.Quaternion, THREE.Quaternion]>();

/** Poses someone on a seat. `vehicle` is the object whose space the seat is described in. */
export function sit(h: Human, vehicle: THREE.Object3D, s: Seat) {
  vehicle.updateWorldMatrix(true, false);
  m.copy(vehicle.matrixWorld);
  m.extractBasis(X, Y, Z);
  X.normalize();
  Y.normalize();
  Z.normalize();
  h.root.updateWorldMatrix(true, true);
  vehicle.getWorldQuaternion(qv);

  if (!footRest.has(h)) {
    const inv = h.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    footRest.set(h, [
      inv.clone().multiply(h.bone('foot_l').getWorldQuaternion(new THREE.Quaternion())),
      inv.clone().multiply(h.bone('foot_r').getWorldQuaternion(new THREE.Quaternion())),
    ]);
  }

  // Hips onto the seat.
  const pelvis = h.bone('pelvis');
  target.copy(s.hips).applyMatrix4(m).addScaledVector(X, s.sway ?? 0);
  pelvis.position.copy(pelvis.parent!.worldToLocal(target));
  pelvis.updateMatrixWorld(true);
  // Roll the pelvis and curl the back forward, then lift the eyes to the road.
  swing(pelvis, q.setFromAxisAngle(X, s.lean * 0.45));
  swing(h.bone('spine_01'), q.setFromAxisAngle(X, s.lean * 0.35));
  swing(h.bone('spine_03'), q.setFromAxisAngle(X, s.lean * 0.3));
  swing(h.bone('neck_01'), q.setFromAxisAngle(X, -s.lean * 0.55));
  swing(h.bone('head'), q.setFromAxisAngle(X, -s.lean * 0.35));
  if (s.look) swing(h.bone('head'), q.setFromAxisAngle(Y, s.look));

  (['l', 'r'] as const).forEach((side, i) => {
    const out = i ? -1 : 1;
    const B = (n: string) => h.bone(`${n}_${side}` as BoneName);
    target.copy(s.feet[i]).applyMatrix4(m);
    pole.copy(Z).addScaledVector(Y, 0.6).addScaledVector(X, out * (s.spread ?? 0.12));
    reach(B('thigh'), B('calf'), B('foot'), target, pole);
    q.setFromAxisAngle(X, s.ankle?.[i] ?? 0).multiply(qv).multiply(footRest.get(h)![i]);
    setWorldRotation(B('foot'), q);
    if (s.hands) target.copy(s.hands[i]).applyMatrix4(m);
    else {
      B('calf').getWorldPosition(target);
      target.addScaledVector(Y, 0.09).addScaledVector(Z, -0.14);
    }
    pole.copy(Y).multiplyScalar(-1).addScaledVector(X, out * 0.55).addScaledVector(Z, -0.35);
    reach(B('upperarm'), B('lowerarm'), B('hand'), target, pole);
    if (s.grip) curl(h, side, s.grip);
  });
}

/** Closes the fingers around a handlebar, about the axis they are already slightly bent on. */
function curl(h: Human, side: 'l' | 'r', amount: number) {
  for (const f of ['index', 'middle', 'ring', 'pinky']) {
    const [one, two, three] = ['01', '02', '03'].map((n) => h.bone(`${f}_${n}_${side}` as BoneName));
    one.getWorldPosition(p0);
    two.getWorldPosition(p1);
    three.getWorldPosition(p2);
    const axis = p1.clone().sub(p0).cross(p2.clone().sub(p1));
    if (axis.lengthSq() < 1e-12) continue;
    axis.normalize();
    swing(one, q.setFromAxisAngle(axis, amount * 0.75));
    swing(two, q.setFromAxisAngle(axis, amount * 0.9));
    swing(three, q.setFromAxisAngle(axis, amount * 0.6));
  }
}

/** Freezes a posed person into plain geometry (in `space`), for riders drawn by the dozen. */
export function freeze(h: Human, space: THREE.Object3D): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
  h.root.updateWorldMatrix(true, true);
  space.updateWorldMatrix(true, false);
  const toSpace = space.matrixWorld.clone().invert();
  const out: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
  h.root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.visible) return;
    mesh.skeleton.update();
    const src = mesh.geometry;
    const n = src.attributes.position.count;
    const pos = new Float32Array(n * 3);
    const v = new THREE.Vector3();
    const full = toSpace.clone().multiply(mesh.matrixWorld);
    for (let i = 0; i < n; i++) {
      mesh.getVertexPosition(i, v).applyMatrix4(full);
      pos.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    for (const name of ['uv', 'color']) if (src.attributes[name]) g.setAttribute(name, src.attributes[name]);
    g.setIndex(src.index);
    g.computeVertexNormals();
    out.push({ geometry: g, material: mesh.material as THREE.Material });
  });
  return out;
}
