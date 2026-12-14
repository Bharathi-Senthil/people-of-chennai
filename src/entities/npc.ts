import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Person } from '../data/people';
import { spotPosition } from '../world/spots';
import { Character } from './character';

/** A person standing in the city: body, name tag and an invisible click target. */
export class Npc {
  readonly character: Character;
  readonly hit: THREE.Mesh;
  readonly label: CSS2DObject;
  readonly position: THREE.Vector3;
  readonly baseFacing: number;
  private tagEl: HTMLDivElement;

  constructor(readonly person: Person) {
    this.character = new Character(person.look);
    const spot = spotPosition(person.spot);
    this.position = this.character.root.position.set(spot.x, 0.25, spot.z);
    this.baseFacing = spot.facing;
    this.character.root.rotation.y = spot.facing;
    this.character.root.userData.npc = this;

    this.hit = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 2.2, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.position.y = 1.1;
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
    this.label = new CSS2DObject(this.tagEl);
    this.label.position.set(0, 2.55, 0);
    this.character.root.add(this.label);
  }

  get object() {
    return this.character.root;
  }

  setMet(met: boolean) {
    this.tagEl.classList.toggle('met', met);
  }

  update(dt: number, player: THREE.Vector3, camera: THREE.Camera) {
    const dx = player.x - this.position.x;
    const dz = player.z - this.position.z;
    const d = Math.hypot(dx, dz);
    const want = d < 9 ? Math.atan2(dx, dz) : this.baseFacing;
    const root = this.character.root;
    root.rotation.y += Math.atan2(Math.sin(want - root.rotation.y), Math.cos(want - root.rotation.y)) * Math.min(1, dt * 4);
    this.character.update(dt, 0);

    // Fade tags with distance from the camera so the skyline doesn't fill with text.
    const cd = camera.position.distanceTo(this.position);
    const o = THREE.MathUtils.clamp(1 - (cd - 45) / 40, 0, 1);
    this.tagEl.style.opacity = String(o);
    this.label.visible = o > 0.02;
    this.tagEl.classList.toggle('near', d < 4.5);
  }
}
