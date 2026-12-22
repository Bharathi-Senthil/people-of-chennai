import * as THREE from 'three';
import { GRID, ROAD, roadCenter } from '../config';
import { MeshBuilder, boxAt, cylAt } from './builder';
import type { Colliders } from './colliders';
import type { Materials } from './materials';

export type Light = 'red' | 'amber' | 'green';

const GREEN = 9;
const AMBER = 2;
const CLEAR = 1.6; // everyone waits while the junction empties
const HALF = GREEN + AMBER + CLEAR;

const ON: Record<Light, THREE.Color> = { red: new THREE.Color(6, 0.35, 0.2), amber: new THREE.Color(5, 2.4, 0.2), green: new THREE.Color(0.3, 4.6, 1.6) };
const OFF: Record<Light, THREE.Color> = { red: new THREE.Color('#2a0a08'), amber: new THREE.Color('#2a1c06'), green: new THREE.Color('#07231a') };

/** Traffic signals at every junction. Green waves roll across the city with a small offset. */
export class Signals {
  readonly group = new THREE.Group();
  private lamps: THREE.InstancedMesh;
  private heads: Array<{ i: number; j: number; axis: 'x' | 'z'; shown: Light | null }> = [];
  private t = 0;

  constructor(materials: Materials, colliders: Colliders) {
    this.group.name = 'signals';
    const spots: THREE.Matrix4[] = [];
    const facing = new THREE.Object3D();
    for (let i = 0; i <= GRID; i++) {
      const b = new MeshBuilder();
      for (let j = 0; j <= GRID; j++) {
        const x = roadCenter(i);
        const z = roadCenter(j);
        // Traffic keeps left: each approach has its pole on the near left corner, facing it.
        for (const [axis, dir] of [['x', 1], ['x', -1], ['z', 1], ['z', -1]] as const) {
          const e = ROAD / 2 + 0.55;
          const px = axis === 'x' ? x - dir * e : x + dir * e;
          const pz = axis === 'x' ? z - dir * e : z - dir * e;
          const face = axis === 'x' ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : dir > 0 ? Math.PI : 0;
          b.add(cylAt(0.05, 0.07, 3.3, px, 0.25, pz, 10), '#c9a227', 'metal');
          b.add(cylAt(0.06, 0.08, 0.9, px, 0.25, pz, 10), '#26282b', 'metal');
          facing.position.set(px, 0, pz);
          facing.rotation.y = face;
          facing.updateMatrix();
          b.add(new THREE.BoxGeometry(0.3, 0.92, 0.2).translate(0, 3.3, 0.12), '#17191b', 'rubber', facing.matrix);
          b.add(boxAt(0.44, 1.06, 0.02, 0, 2.77, 0.03), '#17191b', 'rubber', facing.matrix);
          for (let k = 0; k < 3; k++) {
            b.add(new THREE.CylinderGeometry(0.125, 0.125, 0.14, 16, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, 3.6 - k * 0.3, 0.29), '#17191b', 'rubber', facing.matrix);
            spots.push(facing.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 3.6 - k * 0.3, 0.225)));
          }
          colliders.addCentered(px, pz, 0.25, 0.25, 3.8);
          this.heads.push({ i, j, axis, shown: null });
        }
      }
      this.group.add(b.build(materials));
    }
    const lens = new THREE.SphereGeometry(0.1, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.45);
    this.lamps = new THREE.InstancedMesh(lens, new THREE.MeshBasicMaterial({ toneMapped: false }), spots.length);
    spots.forEach((m, n) => {
      this.lamps.setMatrixAt(n, m);
      this.lamps.setColorAt(n, OFF.red);
    });
    this.lamps.frustumCulled = false;
    this.group.add(this.lamps);
    this.update(0);
  }

  /** What traffic moving along `axis` sees at the junction of N-S road i and E-W road j. */
  state(i: number, j: number, axis: 'x' | 'z'): Light {
    const t = (this.t + (i + j) * 3.1 + (axis === 'z' ? 0 : HALF)) % (HALF * 2);
    return t < GREEN ? 'green' : t < GREEN + AMBER ? 'amber' : 'red';
  }

  update(dt: number) {
    this.t += dt;
    let dirty = false;
    this.heads.forEach((h, n) => {
      const now = this.state(h.i, h.j, h.axis);
      if (now === h.shown) return;
      h.shown = now;
      dirty = true;
      (['red', 'amber', 'green'] as const).forEach((c, k) => this.lamps.setColorAt(n * 3 + k, c === now ? ON[c] : OFF[c]));
    });
    if (dirty) this.lamps.instanceColor!.needsUpdate = true;
  }
}
