import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Rng } from '../core/rng';
import type { Colliders } from '../world/colliders';
import { Road, type Streets } from '../world/streets';
import { terrain } from '../world/terrain';
import { swing } from './ik';

/** Who shares the street: how fast they amble, length of a stride, how low they graze (radians), how many keep company. */
const KINDS = {
  cow: { pace: 0.65, stride: 1.15, graze: 0.55, scale: [0.9, 1.02] },
  bull: { pace: 0.6, stride: 1.15, graze: 0.4, scale: [0.88, 0.96] },
  goat: { pace: 0.7, stride: 0.6, graze: 0.6, scale: [0.85, 1.05] },
  dog: { pace: 1.1, stride: 0.62, graze: 0.35, scale: [0.88, 1.05] },
} as const;
type Beast = keyof typeof KINDS;
const HERD: Beast[] = ['cow', 'dog', 'cow', 'dog', 'goat', 'bull', 'goat', 'dog'];

interface Animal {
  kind: Beast;
  obj: THREE.Object3D;
  bones: Map<string, { b: THREE.Object3D; q: THREE.Quaternion }>;
  near: THREE.Object3D[];
  far: THREE.Object3D[];
  home: THREE.Vector2;
  goal: THREE.Vector2;
  wait: number;
  speed: number;
  step: number;
  down: number;
  placed: boolean;
}

/** Cows, goats and dogs of the neighbourhood, ambling at the roadside around the viewer. Models: Microsoft Rocketbox (MIT). */
export class Animals {
  readonly group = new THREE.Group();
  private all: Animal[] = [];
  private rng: Rng;

  constructor(seed: number, private streets: Streets, private colliders: Colliders) {
    this.rng = new Rng(seed);
    this.group.name = 'animals';
  }

  async load(count: number) {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const herd = HERD.slice(0, count);
    const files = new Map<Beast, GLTF>();
    await Promise.all([...new Set(herd)].map(async (k) => void files.set(k, await loader.loadAsync(`${import.meta.env.BASE_URL}models/animals/${k}.glb`))));
    for (const kind of herd) {
      const model = SkeletonUtils.clone(files.get(kind)!.scene);
      const a: Animal = { kind, obj: new THREE.Group(), bones: new Map(), near: [], far: [], home: new THREE.Vector2(1e6, 1e6), goal: new THREE.Vector2(), wait: this.rng.range(1, 6), speed: 0, step: this.rng.next() * 6, down: 0, placed: false };
      model.scale.setScalar(this.rng.range(...(KINDS[kind].scale as [number, number])));
      model.traverse((o) => {
        if ((o as THREE.Bone).isBone) a.bones.set(o.name.replace(/^[a-z]+[ _]/, '').replace(/[ _]/g, ''), { b: o, q: o.quaternion.clone() });
        const m = o as THREE.SkinnedMesh;
        if (!m.isSkinnedMesh) return;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        const far = /_far/.test(m.name) || /_far/.test(m.parent?.name ?? '');
        (far ? a.far : a.near).push(m);
      });
      a.obj.add(model);
      a.obj.visible = false;
      this.group.add(a.obj);
      this.all.push(a);
    }
  }

  /** For drivers to look out for. */
  get positions() {
    return this.all.filter((a) => a.placed).map((a) => ({ x: a.obj.position.x, z: a.obj.position.z }));
  }

  private free(x: number, z: number, r: number) {
    return terrain.open(x, z) && !this.colliders.blocked(x, z, r);
  }

  /** Finds a roadside between `from` and `to` metres away. */
  private place(a: Animal, x: number, z: number, from: number, to: number) {
    const st = this.streets;
    const list = [...st.within(x - to, z - to, x + to, z + to)].filter((e) => st.cls[e] >= Road.Secondary && st.cls[e] <= Road.Living && st.length[e] > 14);
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    a.placed = false;
    for (let k = 0; k < 16 && list.length; k++) {
      const e = this.rng.pick(list);
      st.sample(e * 2, this.rng.range(0.1, 0.9) * st.length[e], p);
      const off = (st.width[e] / 2 + this.rng.range(0.4, 1.4)) * (this.rng.chance(0.5) ? 1 : -1);
      const [px, pz] = [p.x + p.dz * off, p.z - p.dx * off];
      const d = Math.hypot(px - x, pz - z);
      if (d < from || d > to || !this.free(px, pz, 0.9)) continue;
      a.home.set(px, pz);
      a.goal.copy(a.home);
      a.obj.position.set(px, terrain.height(px, pz), pz);
      a.obj.rotation.y = Math.atan2(p.dx, p.dz) + (this.rng.chance(0.5) ? Math.PI : 0) + this.rng.range(-0.5, 0.5);
      a.placed = true;
      break;
    }
    a.obj.visible = a.placed;
  }

  scatter(x: number, z: number) {
    for (const a of this.all) this.place(a, x, z, 9, 85);
  }

  private ax = new THREE.Vector3();
  private q = new THREE.Quaternion();
  update(dt: number, t: number, camera: THREE.Camera, at: { x: number; z: number }) {
    this.all.forEach((a, i) => {
      const p = a.obj.position;
      if (!a.placed || Math.hypot(p.x - at.x, p.z - at.z) > 130) {
        this.place(a, at.x, at.z, 60, 115);
        if (!a.placed) return;
      }
      const k = KINDS[a.kind];
      const dx = a.goal.x - p.x;
      const dz = a.goal.y - p.z;
      if (a.wait > 0) {
        a.wait -= dt;
        if (a.wait <= 0) {
          const [gx, gz] = [a.home.x + this.rng.range(-7, 7), a.home.y + this.rng.range(-7, 7)];
          if (this.free(gx, gz, 0.8)) a.goal.set(gx, gz);
          else a.wait = 1.5;
        }
      } else if (Math.hypot(dx, dz) < 0.6) a.wait = this.rng.range(4, 15);
      a.speed = THREE.MathUtils.damp(a.speed, a.wait > 0 ? 0 : k.pace, 2.5, dt);
      if (a.speed > 0.01) {
        const want = Math.atan2(dx, dz);
        a.obj.rotation.y += THREE.MathUtils.clamp(Math.atan2(Math.sin(want - a.obj.rotation.y), Math.cos(want - a.obj.rotation.y)), -1.2 * dt, 1.2 * dt);
        const [ox, oz] = [p.x, p.z];
        p.x += Math.sin(a.obj.rotation.y) * a.speed * dt;
        p.z += Math.cos(a.obj.rotation.y) * a.speed * dt;
        if (!this.free(p.x, p.z, 0.5)) {
          p.set(ox, p.y, oz);
          a.wait = 2;
          a.goal.copy(a.home);
        }
        a.step += (a.speed * dt * Math.PI * 2) / k.stride;
      }
      p.y = THREE.MathUtils.damp(p.y, terrain.height(p.x, p.z), 10, dt);
      const cd = p.distanceTo(camera.position);
      for (const m of a.near) m.visible = cd < 16;
      for (const m of a.far) m.visible = cd >= 16;
      if (cd > 90) return;

      // Pose: rest, then legs in a walk (hind foot falls just after the fore foot on the same side), head and tail.
      for (const { b, q } of a.bones.values()) b.quaternion.copy(q);
      a.obj.updateMatrixWorld(true);
      const go = Math.min(1, a.speed / (k.pace * 0.8));
      this.ax.set(1, 0, 0).applyQuaternion(a.obj.quaternion);
      const turn = (name: string, angle: number, axis = this.ax) => {
        const j = a.bones.get(name);
        if (j) swing(j.b, this.q.setFromAxisAngle(axis, angle));
      };
      const legs = [['LUpperArm', 'LForearm', 0], ['RUpperArm', 'RForearm', Math.PI], ['LThigh', 'LCalf', -Math.PI * 0.45], ['RThigh', 'RCalf', Math.PI * 0.55]] as const;
      for (const [upper, lower, o] of legs) {
        const s = a.step + o;
        turn(upper, -Math.sin(s) * 0.33 * go);
        turn(lower, Math.max(0, Math.cos(s)) * 0.42 * go * (upper.includes('Thigh') ? 1 : 1.1));
      }
      const grazing = a.wait > 0 && Math.sin(t * 0.13 + i * 2.1) > 0 ? 1 : 0;
      a.down = THREE.MathUtils.damp(a.down, grazing, 1.3, dt);
      const nod = Math.sin(a.step * 2) * 0.04 * go + Math.sin(t * 0.8 + i) * 0.02;
      for (const n of ['Neck', 'Neck1']) turn(n, a.down * k.graze + nod);
      turn('Head', -a.down * k.graze * 0.5);
      const up = new THREE.Vector3(0, 1, 0);
      turn('Neck1', Math.sin(t * 0.31 + i) * 0.35 * (1 - go * 0.6) * (1 - a.down * 0.6), up);
      const wag = a.kind === 'dog' ? Math.sin(t * 9 + i) * 0.35 * (a.wait > 0 ? 1 : 0.4) : Math.sin(t * 1.7 + i) * 0.22 + Math.max(0, Math.sin(t * 0.4 + i * 3)) * Math.sin(t * 6) * 0.3;
      for (const n of ['Tail1', 'Tail2']) turn(n, wag, up);
      for (const s of ['EarL', 'EarR']) turn(s, Math.max(0, Math.sin(t * 2.3 + i * 4) - 0.8) * 2);
    });
  }
}
