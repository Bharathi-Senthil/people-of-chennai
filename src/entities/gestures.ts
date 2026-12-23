import * as THREE from 'three';
import type { BoneName, Human } from './humans';
import { reach, swing } from './ik';

const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const to = new THREE.Vector3();
const pole = new THREE.Vector3();
const q = new THREE.Quaternion();
const ARMS: BoneName[] = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'head'] as BoneName[];
const before = ARMS.map(() => new THREE.Quaternion());

/** Palms together before the chest, head a little bowed: vanakkam. `k` 0..1 brings the hands up from wherever they were. */
export function vanakkam(h: Human, k = 1) {
  if (k <= 0) return;
  if (k < 1) ARMS.forEach((b, i) => before[i].copy(h.bone(b).quaternion));
  h.root.updateWorldMatrix(true, true);
  h.root.matrixWorld.extractBasis(X, Y, Z);
  const chest = h.bone('spine_03').getWorldPosition(new THREE.Vector3());
  for (const side of ['l', 'r'] as const) {
    const out = side === 'l' ? 1 : -1;
    to.copy(chest).addScaledVector(Z, 0.25).addScaledVector(X, out * 0.03);
    pole.copy(Y).multiplyScalar(-1).addScaledVector(X, out * 0.9);
    const hand = h.bone(`hand_${side}`);
    reach(h.bone(`upperarm_${side}`), h.bone(`lowerarm_${side}`), hand, to, pole);
    // Fingers up.
    const tip = h.bone(`middle_01_${side}` as BoneName).getWorldPosition(new THREE.Vector3()).sub(hand.getWorldPosition(to)).normalize();
    swing(hand, q.setFromUnitVectors(tip, pole.copy(Y).addScaledVector(Z, 0.25).normalize()));
  }
  swing(h.bone('head'), q.setFromAxisAngle(X, 0.22));
  if (k < 1) ARMS.forEach((b, i) => {
    const bone = h.bone(b);
    bone.quaternion.copy(before[i].slerp(bone.quaternion, k));
    bone.updateMatrixWorld(true);
  });
}

/** Turns the head (and a little of the neck) towards a point; nobody looks over their own shoulder. `k` 0..1. */
export function look(h: Human, at: THREE.Vector3, k: number, nod: number) {
  h.root.updateWorldMatrix(true, true);
  h.root.matrixWorld.extractBasis(X, Y, Z);
  const head = h.bone('head');
  head.getWorldPosition(to);
  const [dx, dy, dz] = [at.x - to.x, at.y - to.y, at.z - to.z];
  const yaw = Math.atan2(dx * X.x + dz * X.z, dx * Z.x + dz * Z.z);
  const fade = THREE.MathUtils.smoothstep(2.3 - Math.abs(yaw), 0, 0.6);
  const turn = THREE.MathUtils.clamp(yaw, -1.15, 1.15) * k * fade;
  const up = THREE.MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.4, 0.4) * k * fade;
  swing(h.bone('neck_01'), q.setFromAxisAngle(Y, turn * 0.4));
  swing(head, q.setFromAxisAngle(Y, turn * 0.6));
  if (up || nod) swing(head, q.setFromAxisAngle(X, -up + nod));
}
