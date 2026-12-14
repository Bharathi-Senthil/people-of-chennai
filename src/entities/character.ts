import * as THREE from 'three';
import type { Appearance } from '../data/people';

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string) {
  let m = matCache.get(color);
  if (!m) matCache.set(color, (m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85 })));
  return m;
}

function part(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

/**
 * A procedural low-poly person, ~1.75 m tall, facing +Z. Limbs hang from pivot
 * groups so walking is a matter of swinging them.
 */
export class Character {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private skirt?: THREE.Object3D;
  private phase = Math.random() * 10;
  private waveT = 0;

  constructor(look: Appearance) {
    const { skin, hair, top, bottom, outfit, accessory } = look;
    const legColor = outfit === 'veshti' ? '#F8F4E3' : bottom;
    this.root.add(this.body);

    for (const [leg, x] of [[this.legL, -0.12], [this.legR, 0.12]] as const) {
      leg.position.set(x, 0.92, 0);
      leg.add(part(0.2, 0.86, 0.22, legColor, 0, -0.43, 0));
      leg.add(part(0.22, 0.1, 0.32, outfit === 'veshti' || outfit === 'saree' ? skin : '#2B2B2B', 0, -0.88, 0.05));
      this.body.add(leg);
    }

    if (outfit === 'saree' || outfit === 'veshti' || outfit === 'kurta') {
      const long = outfit !== 'kurta';
      const h = long ? 0.86 : 0.45;
      const color = outfit === 'saree' ? bottom : outfit === 'veshti' ? '#F8F4E3' : top;
      const g = new THREE.CylinderGeometry(0.27, outfit === 'veshti' ? 0.3 : 0.36, h, 8);
      const s = new THREE.Mesh(g, mat(color));
      s.position.y = 0.94 - h / 2 + (long ? 0 : 0.05);
      s.castShadow = true;
      this.body.add(s);
      this.skirt = s;
      if (long) {
        const border = new THREE.Mesh(new THREE.CylinderGeometry(0.365, 0.37, 0.08, 8), mat(outfit === 'saree' ? '#E8B83A' : '#D4A23A'));
        border.position.y = 0.94 - h + 0.04;
        this.body.add(border);
        this.legL.visible = this.legR.visible = false;
      }
    }

    // Torso, neck, head.
    this.body.add(part(0.5, 0.62, 0.28, top, 0, 1.24, 0));
    if (outfit === 'saree') {
      // Pallu draped over the left shoulder.
      const pallu = part(0.16, 0.8, 0.31, bottom, -0.12, 1.25, 0);
      pallu.rotation.z = -0.5;
      this.body.add(pallu);
    }
    this.body.add(part(0.14, 0.1, 0.14, skin, 0, 1.6, 0));
    const head = new THREE.Group();
    head.position.y = 1.83;
    head.add(part(0.36, 0.4, 0.36, skin));
    head.add(part(0.05, 0.05, 0.02, '#141414', -0.08, 0.03, 0.185));
    head.add(part(0.05, 0.05, 0.02, '#141414', 0.08, 0.03, 0.185));
    head.add(part(0.38, 0.12, 0.38, hair, 0, 0.18, 0));
    head.add(part(0.38, look.longHair ? 0.55 : 0.28, 0.08, hair, 0, look.longHair ? -0.08 : 0.04, -0.17));
    if (outfit === 'veshti') head.add(part(0.2, 0.05, 0.02, hair, 0, -0.08, 0.185)); // moustache

    switch (accessory) {
      case 'headphones':
        head.add(part(0.42, 0.05, 0.08, '#202020', 0, 0.26, 0));
        head.add(part(0.06, 0.16, 0.14, '#202020', -0.21, 0.02, 0));
        head.add(part(0.06, 0.16, 0.14, '#202020', 0.21, 0.02, 0));
        break;
      case 'glasses':
        head.add(part(0.3, 0.04, 0.02, '#111', 0, 0.05, 0.19));
        break;
      case 'cap':
        head.add(part(0.4, 0.1, 0.4, top === '#F5A524' ? '#0F1E33' : '#F5A524', 0, 0.24, 0));
        head.add(part(0.34, 0.04, 0.18, top === '#F5A524' ? '#0F1E33' : '#F5A524', 0, 0.2, 0.26));
        break;
      case 'jasmine':
        head.add(part(0.3, 0.07, 0.07, '#FFFFF4', 0, 0.12, -0.22));
        break;
      case 'lanyard':
        this.body.add(part(0.12, 0.16, 0.02, '#FFFFFF', 0, 1.1, 0.15));
        break;
      default:
        break;
    }
    this.body.add(head);

    for (const [arm, x] of [[this.armL, -0.32], [this.armR, 0.32]] as const) {
      arm.position.set(x, 1.52, 0);
      arm.add(part(0.13, 0.58, 0.15, outfit === 'saree' ? skin : top, 0, -0.29, 0));
      arm.add(part(0.12, 0.12, 0.12, skin, 0, -0.62, 0));
      this.body.add(arm);
    }
    this.root.scale.setScalar(0.92);
  }

  /** speed: metres/second, 0 when idle. */
  update(dt: number, speed: number) {
    const moving = speed > 0.1;
    this.phase += dt * (moving ? 2.2 + speed * 0.9 : 1.2);
    const swing = moving ? Math.min(0.75, 0.25 + speed * 0.12) : 0;
    const s = Math.sin(this.phase * 2);
    this.legL.rotation.x = s * swing;
    this.legR.rotation.x = -s * swing;
    this.armL.rotation.x = -s * swing * 0.8;
    this.armR.rotation.x = s * swing * 0.8;
    this.body.position.y = moving ? Math.abs(Math.cos(this.phase * 2)) * 0.06 : Math.sin(this.phase) * 0.012;
    if (this.skirt) this.skirt.rotation.z = moving ? s * 0.05 : 0;

    if (this.waveT > 0) {
      this.waveT -= dt;
      this.armR.rotation.x = 0;
      this.armR.rotation.z = 2.6 + Math.sin(this.waveT * 14) * 0.35;
    } else {
      this.armR.rotation.z = 0;
    }
  }

  wave(seconds = 2.2) {
    this.waveT = seconds;
  }
}
