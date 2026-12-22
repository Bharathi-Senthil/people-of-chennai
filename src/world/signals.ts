import * as THREE from 'three';
import { MeshBuilder, boxAt, cylAt } from './builder';
import type { Colliders, Solid } from './colliders';
import type { Materials } from './materials';
import { Road, type Streets } from './streets';

export type Light = 'red' | 'amber' | 'green';

const GREEN = 11;
const AMBER = 2;
const CLEAR = 1.8; // everyone waits while the junction empties
const HALF = GREEN + AMBER + CLEAR;
const ON: Record<Light, THREE.Color> = { red: new THREE.Color(6, 0.35, 0.2), amber: new THREE.Color(5, 2.4, 0.2), green: new THREE.Color(0.3, 4.6, 1.6) };
const OFF: Record<Light, THREE.Color> = { red: new THREE.Color('#2a0a08'), amber: new THREE.Color('#2a1c06'), green: new THREE.Color('#07231a') };
const MAX = 90;

/** Traffic signals where the map has them. Poles are drawn near the viewer; the timing runs everywhere. */
export class Signals {
  readonly group = new THREE.Group();
  private poles: THREE.InstancedMesh[];
  private lamps: THREE.InstancedMesh;
  private heads: Array<{ d: number; shown: Light | null; solid: Solid }> = [];
  private at = new THREE.Vector2(Infinity, Infinity);
  private t = 0;

  constructor(materials: Materials, private colliders: Colliders, private streets: Streets) {
    this.group.name = 'signals';
    const b = new MeshBuilder();
    b.add(cylAt(0.05, 0.07, 3.3, 0, 0, 0, 10), '#c9a227', 'metal').add(cylAt(0.06, 0.085, 0.9, 0, 0, 0, 10), '#26282b', 'metal');
    b.add(new THREE.BoxGeometry(0.3, 0.92, 0.2).translate(0, 3.3, 0.12), '#17191b', 'rubber').add(boxAt(0.44, 1.06, 0.02, 0, 2.77, 0.03), '#17191b', 'rubber');
    for (let k = 0; k < 3; k++) b.add(new THREE.CylinderGeometry(0.125, 0.125, 0.14, 16, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(0, 3.6 - k * 0.3, 0.29), '#17191b', 'rubber');
    const inst = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const im = new THREE.InstancedMesh(g, m, n);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = true;
      this.group.add(im);
      return im;
    };
    this.poles = (b.build(materials).children as THREE.Mesh[]).map((m) => inst(m.geometry, m.material as THREE.Material, MAX));
    this.lamps = inst(new THREE.SphereGeometry(0.1, 10, 3, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.45), new THREE.MeshBasicMaterial({ toneMapped: false }), MAX * 3);
    this.lamps.castShadow = false;
    for (let i = 0; i < MAX * 3; i++) this.lamps.setColorAt(i, OFF.red);
  }

  /** What someone arriving along directed edge `d` sees at its end. */
  state(d: number): Light {
    const s = this.streets;
    const n = s.end(d);
    if (!s.signal[n]) return 'green';
    const e = d >> 1;
    // Direction of arrival: the last stretch of the edge.
    const i = d & 1 ? s.first[e] + 1 : s.first[e + 1] - 2;
    const dx = Math.abs(s.nodeX[n] - s.px[i]);
    const dz = Math.abs(s.nodeZ[n] - s.pz[i]);
    // Nodes of one big junction share a clock; clocks differ across town.
    const seed = Math.round(s.nodeX[n] / 90) * 3.7 + Math.round(s.nodeZ[n] / 90) * 5.3;
    const t = (((this.t + seed + (dx > dz ? HALF : 0)) % (HALF * 2)) + HALF * 2) % (HALF * 2);
    return t < GREEN ? 'green' : t < GREEN + AMBER ? 'amber' : 'red';
  }

  private place(x: number, z: number) {
    const s = this.streets;
    this.at.set(x, z);
    for (const h of this.heads) this.colliders.remove(h.solid);
    this.heads = [];
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    const near: Array<{ d: number; far: number }> = [];
    for (const e of s.within(x - 240, z - 240, x + 240, z + 240)) {
      if (s.cls[e] > Road.Tertiary || s.length[e] < 16) continue;
      for (const d of s.oneway[e] ? [e * 2] : [e * 2, e * 2 + 1]) {
        const n = s.end(d);
        if (!s.signal[n] || s.out[n].length < 2) continue;
        near.push({ d, far: Math.hypot(s.nodeX[n] - x, s.nodeZ[n] - z) });
      }
    }
    near.sort((a, b) => a.far - b.far);
    const o = new THREE.Object3D();
    const l = new THREE.Matrix4();
    const count = Math.min(MAX, near.length);
    for (let i = 0; i < count; i++) {
      const { d } = near[i];
      const w = s.width[d >> 1];
      s.sample(d, s.length[d >> 1] - w / 2 - 6.6, p);
      // On the near left corner (traffic keeps left), facing the drivers.
      const off = w / 2 + 0.55;
      o.position.set(p.x + p.dz * off, 0.1, p.z - p.dx * off);
      o.rotation.y = Math.atan2(-p.dx, -p.dz);
      o.updateMatrix();
      for (const im of this.poles) im.setMatrixAt(i, o.matrix);
      for (let k = 0; k < 3; k++) this.lamps.setMatrixAt(i * 3 + k, l.makeTranslation(0, 3.6 - k * 0.3, 0.225).premultiply(o.matrix));
      this.heads.push({ d, shown: null, solid: this.colliders.addCentered(o.position.x, o.position.z, 0.22, 0.22, 3.4) });
    }
    for (const im of [...this.poles, this.lamps]) {
      im.count = im === this.lamps ? count * 3 : count;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  update(dt: number, x: number, z: number) {
    this.t += dt;
    if (Math.hypot(x - this.at.x, z - this.at.y) > 45) this.place(x, z);
    let dirty = false;
    this.heads.forEach((h, n) => {
      const now = this.state(h.d);
      if (now === h.shown) return;
      h.shown = now;
      dirty = true;
      (['red', 'amber', 'green'] as const).forEach((c, k) => this.lamps.setColorAt(n * 3 + k, c === now ? ON[c] : OFF[c]));
    });
    if (dirty) this.lamps.instanceColor!.needsUpdate = true;
  }
}
