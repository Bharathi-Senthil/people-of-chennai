import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { CELL, CITY_MIN, ROAD } from '../config';
import type { Colliders } from '../world/colliders';
import { groundHeight } from '../world/districts';
import type { Human } from './humans';

const LINES = (v: string) => ['Dei! Enna panra?', `Ayyo! En ${v}!`, 'Hello boss, that is mine!', 'Meter podunga first!', `Bring the ${v} back, okay va?`];

/** A driver who has just lost their vehicle: protests, waves, then walks off along the pavement. */
export class Evicted {
  readonly root: THREE.Object3D;
  private t = 0;
  private speed = 0;
  private heading: number;
  private goal: THREE.Vector2;
  private bubble: CSS2DObject;

  constructor(private human: Human, x: number, z: number, vehicle: string, private colliders: Colliders) {
    this.root = human.root;
    const p = this.root.position;
    p.set(x, groundHeight(x, z), z);
    this.heading = 0;
    // The pavement of the nearest block.
    const near = (v: number) => {
      const local = (((v - CITY_MIN) % CELL) + CELL) % CELL;
      return local < ROAD / 2 ? v - local - 1.4 : local < ROAD ? v - local + ROAD + 1.4 : v;
    };
    const gx = near(x);
    const gz = near(z);
    this.goal = Math.abs(gx - x) > 0.1 && (Math.abs(gx - x) < Math.abs(gz - z) || gz === z) ? new THREE.Vector2(gx, z) : new THREE.Vector2(x, gz);
    const el = document.createElement('div');
    const say = document.createElement('div');
    say.className = 'tag say';
    const lines = LINES(vehicle);
    say.textContent = lines[Math.floor(Math.random() * lines.length)];
    el.append(say);
    this.bubble = new CSS2DObject(el);
    this.bubble.position.set(0, 2.05, 0);
    this.root.add(this.bubble);
    human.wave();
  }

  /** Returns false once they can be forgotten. */
  update(dt: number, player: THREE.Vector3, camera: THREE.Camera) {
    this.t += dt;
    const p = this.root.position;
    const away = Math.hypot(player.x - p.x, player.z - p.z);
    let want = Math.atan2(player.x - p.x, player.z - p.z);
    let pace = 0;
    if (this.t > 2.6) {
      const dx = this.goal.x - p.x;
      const dz = this.goal.y - p.z;
      if (Math.hypot(dx, dz) > 0.5) {
        want = Math.atan2(dx, dz);
        pace = 2.9; // off the road, quickly
      }
    }
    if (this.t > 5) this.bubble.visible = false;
    this.speed = THREE.MathUtils.damp(this.speed, pace, 5, dt);
    this.heading += Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading)) * (1 - Math.exp(-dt * 7));
    p.x += Math.sin(this.heading) * this.speed * dt;
    p.z += Math.cos(this.heading) * this.speed * dt;
    this.colliders.resolve(p, 0.3);
    p.y = THREE.MathUtils.damp(p.y, groundHeight(p.x, p.z), 14, dt);
    this.root.rotation.y = this.heading;
    this.human.setDetail(camera.position.distanceTo(p));
    this.human.update(dt, this.speed);
    if (this.t > 20 && away > 70) {
      this.bubble.removeFromParent();
      return false;
    }
    return true;
  }
}
