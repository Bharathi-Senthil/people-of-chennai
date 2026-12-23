import * as THREE from 'three';
import { Rng } from '../core/rng';
import { MeshBuilder, cylAt, limb } from './builder';
import type { Colliders, Solid } from './colliders';
import type { Materials } from './materials';
import { PROP, PROP_COUNT, PROP_SOLID, makeProp } from './streetlife';
import { addPalm, addTree, type Species } from './nature';

/** Kinds of tree by number, as `planted` in tiles.worker.ts hands them out; palms follow. */
const SPECIES: Species[] = ['rain', 'rain', 'copperpod', 'copperpod', 'neem', 'neem', 'pungam', 'pungam', 'mast', 'gulmohar'];
/** Metres within which trees are drawn twig by twig. */
const CLOSE = 58;
const PALMS = 3;

interface Item {
  x: number;
  z: number;
  kind: number;
  scale: number;
  turn: number;
}

/** A thing drawn many times: one instanced mesh per material. */
class Stamp {
  meshes: THREE.InstancedMesh[];
  /** Metres from the ground to the top of the model. */
  tall = 0;
  constructor(b: MeshBuilder, materials: Materials, readonly max: number, group: THREE.Group) {
    this.meshes = (b.build(materials).children as THREE.Mesh[]).map((m) => {
      m.geometry.computeBoundingBox();
      this.tall = Math.max(this.tall, m.geometry.boundingBox!.max.y);
      const im = new THREE.InstancedMesh(m.geometry, m.material as THREE.Material, max);
      im.count = 0;
      im.castShadow = im.receiveShadow = true;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      let all = 0;
      im.onBeforeShadow = () => {
        all = im.count;
        im.count = Math.min(im.count, (im.userData.near as number) ?? im.count);
      };
      im.onAfterShadow = () => void (im.count = all);
      group.add(im);
      return im;
    });
  }

  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private static UP = new THREE.Vector3(0, 1, 0);

  /** items sorted near to far; the first `near` cast shadows. */
  fill(items: Item[], near: number, y: number) {
    const n = Math.min(items.length, this.max);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const t = items[i];
      this.m.compose(p.set(t.x, y, t.z), this.q.setFromAxisAngle(Stamp.UP, t.turn), s.setScalar(t.scale));
      for (const im of this.meshes) im.setMatrixAt(i, this.m);
    }
    for (const im of this.meshes) {
      im.count = n;
      im.userData.near = Math.min(n, near);
      im.visible = n > 0;
      im.instanceMatrix.needsUpdate = true;
    }
  }
}

/** Street trees, park trees, palms and lamp posts near the viewer. */
export class Greenery {
  readonly group = new THREE.Group();
  private stamps: Stamp[] = [];
  private light: Stamp[] = [];
  private lampStamp: Stamp;
  private props: Stamp[] = [];
  private items = new Map<string, { trees: Item[]; lamps: Item[]; props: Item[]; solids: Solid[] }>();
  private dirty = false;
  private at = new THREE.Vector2(Infinity, Infinity);

  constructor(materials: Materials) {
    this.group.name = 'greenery';
    SPECIES.forEach((s, i) => {
      for (const light of [false, true]) {
        const b = new MeshBuilder();
        addTree(b, new Rng(400 + i * 7), 0, 0, s, light);
        (light ? this.light : this.stamps).push(new Stamp(b, materials, light ? 260 : 60, this.group));
      }
    });
    for (let i = 0; i < PALMS; i++) {
      const b = new MeshBuilder();
      addPalm(b, new Rng(900 + i * 13), 0, 0);
      this.stamps.push(new Stamp(b, materials, 90, this.group));
    }
    const b = new MeshBuilder();
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    // A municipal street light: swaged pole, curved arm over the road (+x), LED head.
    b.add(cylAt(0.13, 0.15, 0.9, 0, 0, 0, 12), '#59606a', 'metal').add(cylAt(0.06, 0.09, 6.6, 0, 0.9, 0, 10), '#8b929b', 'metal');
    b.add(limb(V(0, 7.4, 0), V(0.35, 7.95, 0), 0.055, 0.05, 8), '#8b929b', 'metal').add(limb(V(0.35, 7.95, 0), V(1.7, 8.1, 0), 0.05, 0.04, 8), '#8b929b', 'metal');
    b.add(new THREE.BoxGeometry(0.75, 0.1, 0.26).translate(1.95, 8.12, 0), '#4a5058', 'metal').add(new THREE.BoxGeometry(0.6, 0.02, 0.2).translate(1.95, 8.06, 0), '#f7f3e4', 'lamp');
    this.lampStamp = new Stamp(b, materials, 220, this.group);
    for (let i = 0; i < PROP_COUNT; i++) this.props.push(new Stamp(makeProp(i), materials, i === PROP.pole ? 260 : i === PROP.kolam ? 90 : 26, this.group));
  }

  add(key: string, trees: Float32Array, lamps: Float32Array, colliders: Colliders, walls: Float32Array, props: Float32Array) {
    const t: Item[] = [];
    const l: Item[] = [];
    const solids: Solid[] = [];
    for (let i = 0; i < trees.length; i += 5) {
      t.push({ x: trees[i], z: trees[i + 1], kind: trees[i + 2], scale: THREE.MathUtils.clamp(trees[i + 3] / this.stamps[trees[i + 2]].tall, 0.4, 2.4), turn: trees[i + 4] });
      solids.push(colliders.addCentered(trees[i], trees[i + 1], 0.5, 0.5, 3));
    }
    for (let i = 0; i < lamps.length; i += 3) {
      l.push({ x: lamps[i], z: lamps[i + 1], kind: 0, scale: 1, turn: lamps[i + 2] });
      solids.push(colliders.addCentered(lamps[i], lamps[i + 1], 0.26, 0.26, 8));
    }
    for (let i = 0; i < walls.length; i += 8) solids.push(colliders.addShape(walls.slice(i, i + 8), 1.6));
    const p: Item[] = [];
    for (let i = 0; i < props.length; i += 4) {
      p.push({ x: props[i + 1], z: props[i + 2], kind: props[i], scale: 1, turn: props[i + 3] });
      const r = PROP_SOLID[props[i]];
      if (r) solids.push(colliders.addCentered(props[i + 1], props[i + 2], r * 2, r * 2, props[i] === PROP.pole ? 8 : 1.5));
    }
    this.version++;
    this.items.set(key, { trees: t, lamps: l, props: p, solids });
    this.dirty = true;
  }

  remove(key: string, colliders: Colliders) {
    const k = this.items.get(key);
    if (!k) return;
    for (const s of k.solids) colliders.remove(s);
    this.items.delete(key);
    this.version++;
    this.dirty = true;
  }

  /** Street lamps standing around the viewer: where their light falls. */
  *lampLights() {
    for (const { lamps } of this.items.values()) for (const l of lamps) yield { x: l.x + Math.cos(l.turn) * 1.9, z: l.z - Math.sin(l.turn) * 1.9 };
  }

  /** Stalls, carts and benches near a point: where people stop. */
  *stands(x: number, z: number, reach: number) {
    for (const { props } of this.items.values()) for (const p of props) if (Math.hypot(p.x - x, p.z - z) < reach) yield p;
  }

  /** Counts up whenever lamps have come or gone. */
  version = 0;

  refresh(x: number, z: number, reach: number) {
    if (!this.dirty && Math.hypot(x - this.at.x, z - this.at.y) < 25) return;
    this.dirty = false;
    this.at.set(x, z);
    const bins: Array<Array<Item & { d: number }>> = Array.from({ length: SPECIES.length + PALMS + 1 }, () => []);
    for (const { trees, lamps } of this.items.values()) {
      for (const t of trees) {
        const d = Math.hypot(t.x - x, t.z - z);
        if (d < reach) bins[t.kind].push({ ...t, d });
      }
      for (const t of lamps) {
        const d = Math.hypot(t.x - x, t.z - z);
        if (d < reach) bins[SPECIES.length + PALMS].push({ ...t, d });
      }
    }
    const near: Array<Array<Item & { d: number }>> = Array.from({ length: PROP_COUNT }, () => []);
    for (const { props } of this.items.values()) for (const p of props) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < (p.kind <= PROP.transformer ? reach : 130)) near[p.kind].push({ ...p, d });
    }
    near.forEach((b, i) => {
      b.sort((p, q) => p.d - q.d);
      const k = b.findIndex((t) => t.d > 60);
      this.props[i].fill(b, k < 0 ? b.length : k, 0.035);
    });
    bins.forEach((b, i) => {
      b.sort((p, q) => p.d - q.d);
      const split = (m: number) => {
        const k = b.findIndex((t) => t.d > m);
        return k < 0 ? b.length : k;
      };
      if (i < SPECIES.length) {
        const k = Math.min(split(CLOSE), 60);
        this.stamps[i].fill(b.slice(0, k), k, 0.03);
        this.light[i].fill(b.slice(k), Math.max(0, split(90) - k), 0.03);
      } else (this.stamps[i] ?? this.lampStamp).fill(b, split(75), 0.03);
    });
  }
}
