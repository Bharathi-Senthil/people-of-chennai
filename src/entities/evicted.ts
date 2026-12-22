import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Colliders } from '../world/colliders';
import { terrain } from '../world/terrain';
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

  constructor(private human: Human, x: number, z: number, aside: { x: number; z: number }, vehicle: string, private colliders: Colliders) {
    this.root = human.root;
    const p = this.root.position;
    p.set(x, terrain.height(x, z), z);
    this.heading = 0;
    // Off the road: straight away from the vehicle, where they got out.
    this.goal = new THREE.Vector2(x + aside.x * 3.5, z + aside.z * 3.5);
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
    p.y = THREE.MathUtils.damp(p.y, terrain.height(p.x, p.z), 14, dt);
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
