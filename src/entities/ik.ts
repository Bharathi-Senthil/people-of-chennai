import * as THREE from 'three';

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const t = new THREE.Vector3();
const dir = new THREE.Vector3();
const bend = new THREE.Vector3();
const goal = new THREE.Vector3();
const u = new THREE.Vector3();
const v = new THREE.Vector3();
const q = new THREE.Quaternion();
const w = new THREE.Quaternion();
const p = new THREE.Quaternion();

/** Gives a bone the world rotation `world`, whatever its parent is doing. */
export function setWorldRotation(bone: THREE.Object3D, world: THREE.Quaternion) {
  bone.parent!.getWorldQuaternion(p);
  bone.quaternion.copy(p.invert()).multiply(world);
  bone.updateMatrixWorld(true);
}

/** Swings a bone by a world-space rotation. */
export function swing(bone: THREE.Object3D, by: THREE.Quaternion) {
  bone.getWorldQuaternion(w);
  setWorldRotation(bone, w.premultiply(by));
}

/**
 * Two-bone reach (hip-knee-ankle or shoulder-elbow-wrist): places `end` at `target`, bending the
 * middle joint towards `pole` (a world direction). The limb never quite locks straight.
 */
export function reach(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3) {
  upper.getWorldPosition(a);
  lower.getWorldPosition(b);
  end.getWorldPosition(c);
  const l1 = a.distanceTo(b);
  const l2 = b.distanceTo(c);
  dir.subVectors(target, a);
  const d = THREE.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.995);
  dir.normalize();
  bend.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  goal.copy(a).addScaledVector(dir, along).addScaledVector(bend, out);
  swing(upper, q.setFromUnitVectors(u.subVectors(b, a).normalize(), v.subVectors(goal, a).normalize()));
  lower.getWorldPosition(b);
  end.getWorldPosition(c);
  t.copy(a).addScaledVector(dir, d);
  swing(lower, q.setFromUnitVectors(u.subVectors(c, b).normalize(), v.subVectors(t, b).normalize()));
}
