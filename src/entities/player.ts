import * as THREE from 'three';
import { BEACH_HALF_Z, CITY_MAX, CITY_MIN, WATERLINE_X } from '../config';
import type { FollowCamera, Input } from '../core/controls';
import type { Colliders } from '../world/colliders';
import { groundHeight } from '../world/districts';
import { RUN_AT } from '../ui/joystick';
import type { Human } from './humans';

/** m/s. The walk/run clips are sped up or slowed down to match, so feet don't slide. */
const STROLL = 0.9;
const WALK = 2.2;
const RUN = 5.2;
const RADIUS = 0.35;

export class Player {
  readonly position: THREE.Vector3;
  private heading = Math.PI / 2;
  private walkTo: THREE.Vector3 | null = null;
  speed = 0;

  constructor(
    readonly character: Human,
    spawn: THREE.Vector3,
    private colliders: Colliders,
  ) {
    this.position = this.character.root.position.copy(spawn);
    this.character.root.rotation.y = this.heading;
  }

  get object() {
    return this.character.root;
  }

  setWalkTarget(p: THREE.Vector3 | null) {
    this.walkTo = p ? p.clone() : null;
  }

  teleport(x: number, z: number, heading: number) {
    this.position.set(x, groundHeight(x, z), z);
    this.heading = heading;
    this.character.root.rotation.y = heading;
    this.walkTo = null;
  }

  update(dt: number, input: Input, cam: FollowCamera) {
    const f = input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']);
    const r = input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    let running = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight');
    const stick = Math.hypot(input.stick.x, input.stick.y);
    const move = new THREE.Vector3();
    let pace = 1;

    if (f || r) {
      this.walkTo = null;
      const { forward, right } = cam.basis();
      move.addScaledVector(forward, f).addScaledVector(right, r).normalize();
    } else if (stick > 0) {
      // Thumb-stick: how far it's pushed sets the pace; the rim breaks into a run.
      this.walkTo = null;
      const { forward, right } = cam.basis();
      move.addScaledVector(forward, input.stick.y).addScaledVector(right, input.stick.x).normalize();
      running = stick >= RUN_AT;
      pace = running ? 1 : stick / RUN_AT;
    } else if (this.walkTo) {
      move.subVectors(this.walkTo, this.position).setY(0);
      if (move.length() < 0.4) {
        this.walkTo = null;
        move.set(0, 0, 0);
      } else move.normalize();
    }

    const target = !move.lengthSq() ? 0 : running ? RUN : STROLL + (WALK - STROLL) * pace;
    this.speed = THREE.MathUtils.damp(this.speed, target, 8, dt);
    if (move.lengthSq()) {
      const want = Math.atan2(move.x, move.z);
      this.heading += Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading)) * Math.min(1, dt * 12);
    }
    const dir = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    if (this.speed > 0.01) {
      const before = this.position.clone();
      this.position.addScaledVector(dir, this.speed * dt);
      this.colliders.resolve(this.position, RADIUS);
      this.position.x = THREE.MathUtils.clamp(this.position.x, CITY_MIN - 4, WATERLINE_X - 3);
      const zLimit = this.position.x > CITY_MAX ? BEACH_HALF_Z - 4 : -CITY_MIN + 4;
      this.position.z = THREE.MathUtils.clamp(this.position.z, -zLimit, zLimit);
      // Stuck against a wall while click-walking: give up rather than moonwalk.
      if (this.walkTo && before.distanceToSquared(this.position) < (this.speed * dt * 0.2) ** 2) this.walkTo = null;
    }
    this.position.y = THREE.MathUtils.damp(this.position.y, groundHeight(this.position.x, this.position.z), 18, dt);
    this.character.root.rotation.y = this.heading;
    this.character.update(dt, this.speed);
  }
}
