import * as THREE from 'three';
import type { FollowCamera, Input } from '../core/controls';
import type { Colliders } from '../world/colliders';
import { floors } from '../world/floors';
import { terrain } from '../world/terrain';
import { RUN_AT } from '../ui/joystick';
import type { Human } from './humans';

/** m/s. `Human` steps in time with the ground covered. The scooty is for going fast. */
const STROLL = 0.95;
const WALK = 1.45;
const RUN = 3.75;
const RADIUS = 0.35;

export class Player {
  position: THREE.Vector3;
  private heading = Math.PI / 2;
  private walkTo: THREE.Vector3 | null = null;
  speed = 0;
  /** Standing on a floor above the ground: a station hall, stairs, a platform. */
  raised = false;
  /** Sideways lean into a turn, radians. */
  private lean = 0;

  constructor(
    public character: Human,
    spawn: THREE.Vector3,
    private colliders: Colliders,
  ) {
    this.position = this.character.root.position.copy(spawn);
    this.character.root.rotation.y = this.heading;
  }

  /** Changes into another body on the spot. */
  become(h: Human) {
    h.root.position.copy(this.position);
    h.root.rotation.set(0, this.heading, 0, 'YXZ');
    this.character = h;
    this.position = h.root.position;
  }

  get object() {
    return this.character.root;
  }

  setWalkTarget(p: THREE.Vector3 | null) {
    this.walkTo = p ? p.clone() : null;
  }

  teleport(x: number, z: number, heading: number, y: number | null = null) {
    this.position.set(x, y ?? terrain.height(x, z), z);
    this.raised = y !== null;
    this.heading = heading;
    this.character.root.rotation.set(0, heading, 0, 'YXZ');
    this.walkTo = null;
    this.speed = 0;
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
    this.speed = THREE.MathUtils.damp(this.speed, target, target > this.speed ? 3.2 : 6, dt);
    if (target === 0 && this.speed < 0.02) this.speed = 0;
    const headingWas = this.heading;
    if (move.lengthSq()) {
      const want = Math.atan2(move.x, move.z);
      this.heading += Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading)) * (1 - Math.exp(-dt * 8));
    }
    // Tip slightly into turns, more at a run.
    const turn = dt > 0 ? THREE.MathUtils.clamp((this.heading - headingWas) / dt, -4, 4) : 0;
    this.lean = THREE.MathUtils.damp(this.lean, -turn * this.speed * 0.012, 6, dt);
    const dir = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    if (this.speed > 0.01) {
      const before = this.position.clone();
      this.position.addScaledVector(dir, this.speed * dt);
      this.colliders.resolve(this.position, RADIUS, this.position.y);
      if (this.raised) {
        // Railings all round: rather than stepping off, slide along the edge.
        const safe = (x: number, z: number) => floors.at(x, z, before.y) !== null || (before.y < 0.8 && terrain.open(x, z));
        const { x, z } = this.position;
        if (!safe(x, z)) {
          if (safe(x, before.z)) this.position.z = before.z;
          else if (safe(before.x, z)) this.position.x = before.x;
          else this.position.copy(before);
        }
      } else if (!terrain.open(this.position.x, this.position.z)) this.position.copy(before);
      // Stuck against a wall while click-walking: give up rather than moonwalk.
      if (this.walkTo && before.distanceToSquared(this.position) < (this.speed * dt * 0.2) ** 2) this.walkTo = null;
    }
    const floor = floors.at(this.position.x, this.position.z, this.position.y);
    const ground = terrain.height(this.position.x, this.position.z);
    this.raised = floor !== null && floor > ground;
    this.position.y = THREE.MathUtils.damp(this.position.y, this.raised ? floor! : ground, 18, dt);
    this.character.root.rotation.set(0, this.heading, this.lean, 'YXZ');
    this.character.update(dt, this.speed);
  }
}
