import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Person } from '../data/people';
import { terrain } from '../world/terrain';
import type { Colliders, Solid } from '../world/colliders';
import type { Human } from './humans';

/** A person standing in the city: body, name tag and an invisible click target. */
export class Npc {
  readonly hit: THREE.Mesh;
  readonly label: CSS2DObject;
  /** On the ground, wherever the body is drawn. */
  readonly position: THREE.Vector3;
  /** Away on somebody's back seat. */
  riding = false;
  solid?: Solid;
  baseFacing: number;
  /** Already said vanakkam. */
  met = false;
  private tagEl: HTMLDivElement;

  constructor(
    readonly person: Person,
    readonly character: Human,
    spot: { x: number; z: number; facing: number },
  ) {
    this.position = new THREE.Vector3(spot.x, 0.1, spot.z);
    this.character.root.position.copy(this.position);
    this.baseFacing = spot.facing;
    this.character.root.rotation.y = spot.facing;
    this.character.root.userData.npc = this;

    this.hit = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 2, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.position.y = 1;
    this.hit.userData.npc = this;
    this.character.root.add(this.hit);

    this.tagEl = document.createElement('div');
    this.tagEl.className = 'tag';
    this.tagEl.innerHTML = `
      ${person.openToWork ? '<span class="tag-otw">Open to work</span>' : ''}
      <span class="tag-name"></span>
      <span class="tag-role"></span>`;
    this.tagEl.querySelector('.tag-name')!.textContent = person.name;
    this.tagEl.querySelector('.tag-role')!.textContent = person.company ? `${person.role} · ${person.company}` : person.role;
    // CSS2DRenderer rewrites the anchor's transform every frame, so the tag's own
    // scale/opacity effects live on an inner element (otherwise they fight and flicker).
    const anchor = document.createElement('div');
    anchor.append(this.tagEl);
    this.label = new CSS2DObject(anchor);
    this.label.position.set(0, 2.15, 0);
    this.character.root.add(this.label);
  }

  get object() {
    return this.character.root;
  }

  turnTo(facing: number) {
    this.baseFacing = facing;
    this.character.root.rotation.y = facing;
  }

  ride(colliders: Colliders) {
    this.riding = true;
    if (this.solid) colliders.remove(this.solid);
    this.solid = undefined;
  }

  /** Back on their own feet somewhere new. */
  stand(x: number, z: number, facing: number, colliders: Colliders) {
    this.riding = false;
    this.position.set(x, terrain.height(x, z), z);
    this.character.root.position.copy(this.position);
    this.turnTo(facing);
    this.solid = colliders.addCentered(x, z, 0.5, 0.5, 2);
  }

  setMet(met: boolean) {
    this.met = met;
    this.tagEl.classList.toggle('met', met);
  }

  update(dt: number, player: THREE.Vector3, camera: THREE.Camera) {
    if (this.riding) {
      this.position.copy(player);
      this.character.root.visible = true;
      this.label.visible = false;
      this.character.update(dt, 0);
      this.character.setDetail(camera.position.distanceTo(player));
      return;
    }
    const dx = player.x - this.position.x;
    const dz = player.z - this.position.z;
    const d = Math.hypot(dx, dz);
    this.character.root.visible = d < 220;
    if (d > 220) {
      this.label.visible = false;
      return;
    }
    this.position.y = terrain.height(this.position.x, this.position.z);
    this.character.root.position.copy(this.position);
    const want = d < 9 ? Math.atan2(dx, dz) : this.baseFacing;
    const root = this.character.root;
    root.rotation.y += Math.atan2(Math.sin(want - root.rotation.y), Math.cos(want - root.rotation.y)) * (1 - Math.exp(-dt * 3));
    this.character.update(dt, 0);

    // Fade tags with distance from the camera so the skyline doesn't fill with text.
    const cd = camera.position.distanceTo(this.position);
    this.character.setDetail(cd);
    const o = THREE.MathUtils.clamp(1 - (cd - 16) / 14, 0, 1);
    this.tagEl.style.opacity = String(o);
    this.label.visible = o > 0.02;
    this.tagEl.classList.toggle('near', d < 4.5);
  }
}
