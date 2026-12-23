import * as THREE from 'three';
import { night } from '../core/night';
import { SHOP_NAMES } from './materials';
import type { Materials } from './materials';
import type { Colliders, Solid } from './colliders';
import type { Geo } from './geo';
import { Greenery } from './greenery';
import type { Mesh, Reply, Request } from './tiles.worker';

/** Ground kinds in the walkable grid. */
export const enum Ground {
  Dirt, Road, Walk, Park, Sand, Water, Pitch, Ocean,
}

interface Tile {
  key: string;
  pack: string;
  x: number;
  z: number;
  base: THREE.Group;
  detail: THREE.Group | null;
  wanted: boolean;
  grid: Uint8Array;
  solids: Solid[];
  fronts?: Float32Array;
}

const T = 256;

/**
 * The real city around the viewer: packs of tiles are fetched and turned into meshes by a worker as
 * you approach, dressed with street-level detail when close, and dropped when far behind.
 */
export class City {
  readonly group = new THREE.Group();
  readonly greenery: Greenery;
  private worker = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' });
  private tiles = new Map<string, Tile>();
  private packs = new Map<string, 'loading' | 'ready'>();
  private available: Set<string>;
  private inbox: Reply[] = [];
  private ready: Promise<void>;
  /** How far buildings and street detail reach, metres. */
  far = 1250;
  near = 190;
  private from = new THREE.Vector2(Infinity, Infinity);

  constructor(private materials: Materials, private geo: Geo, private colliders: Colliders) {
    this.group.name = 'city';
    this.available = new Set(geo.meta.packs);
    this.greenery = new Greenery(materials);
    this.group.add(this.greenery.group);
    let up: () => void;
    this.ready = new Promise((r) => (up = r));
    this.worker.onmessage = (e: MessageEvent<Reply>) => {
      if (e.data.type === 'ready') up();
      else this.inbox.push(e.data);
    };
    this.worker.onerror = (e) => console.error('Map worker:', e.message);
    this.post({ type: 'init', meta: geo.meta, base: import.meta.env.BASE_URL, shops: SHOP_NAMES.length });
    // Under everything, so the seams between surfaces never show sky.
    const { bounds: [x0, z0, x1, z1], coast } = geo.meta;
    const edge = new THREE.Shape([new THREE.Vector2(x0 - 3000, -(z0 - 3000)), ...coast.x.map((x, i) => new THREE.Vector2(x + 4, -(coast.z0 + i * coast.step))), new THREE.Vector2(x0 - 3000, -(z1 + 3000))]);
    const under = new THREE.Mesh(new THREE.ShapeGeometry(edge).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8d8272', roughness: 1, side: THREE.DoubleSide }));
    under.position.y = -0.12;
    // Triangles this large (50 km) are imprecise in depth and could cover the road: draw them first and let everything else win.
    under.renderOrder = -0.5;
    under.material.depthWrite = false;
    this.group.add(under);
    // The colour of the land from space, for every open surface.
    const W = Math.floor((x1 - x0) / 16);
    const H = Math.floor((z1 - z0) / 16);
    const earth = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}map/ground.webp`);
    earth.colorSpace = THREE.SRGBColorSpace;
    earth.flipY = false;
    night.earth.value = earth;
    night.earthAt.value.set(x0, z0, W * 16, H * 16);
  }

  private post(m: Request) {
    this.worker.postMessage(m);
  }

  private wantPacks(x: number, z: number, reach: number) {
    const P = T * this.geo.meta.pack;
    const list: Array<{ id: string; d: number }> = [];
    for (let px = Math.floor((x - reach) / P); px <= Math.floor((x + reach) / P); px++) {
      for (let pz = Math.floor((z - reach) / P); pz <= Math.floor((z + reach) / P); pz++) {
        const id = `${px}_${pz}`;
        if (!this.available.has(id)) continue;
        const dx = Math.max(px * P - x, 0, x - (px + 1) * P);
        const dz = Math.max(pz * P - z, 0, z - (pz + 1) * P);
        const d = Math.hypot(dx, dz);
        if (d < reach) list.push({ id, d });
      }
    }
    return list.sort((a, b) => a.d - b.d);
  }

  /** Loads what is needed to stand at a point. onProgress gets 0..1. */
  async prepare(x: number, z: number, onProgress?: (f: number) => void) {
    await this.ready;
    this.update(x, z);
    const need = this.wantPacks(x, z, 420).map((p) => p.id);
    const done = () => need.filter((id) => this.packs.get(id) === 'ready').length;
    for (let i = 0; i < 1200; i++) {
      this.drain(1000);
      onProgress?.(done() / Math.max(1, need.length + 1));
      if (done() === need.length) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    this.from.set(Infinity, Infinity);
    this.update(x, z);
    for (let i = 0; i < 400; i++) {
      this.drain(1000);
      if (![...this.tiles.values()].some((t) => t.wanted && !t.detail)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    this.greenery.refresh(x, z, this.near + 260);
  }

  private build(meshes: Mesh[], ground: boolean) {
    const g = new THREE.Group();
    for (const m of meshes) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(m.normal, 4, true));
      geo.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(m.color, 4, true));
      geo.setIndex(new THREE.BufferAttribute(m.index, 1));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(m.ball[0], m.ball[1], m.ball[2]), m.ball[3]);
      const mesh = new THREE.Mesh(geo, this.materials[m.key]);
      mesh.name = m.key;
      mesh.receiveShadow = true;
      mesh.castShadow = m.key === 'facade' || m.key === 'glass' || m.key === 'roof' || (m.key === 'flat' && ground) || (!ground && (m.key === 'flat' || m.key === 'smooth' || m.key === 'rail' || m.key === 'concrete' || m.key === 'metal'));
      mesh.matrixAutoUpdate = false;
      g.add(mesh);
    }
    g.matrixAutoUpdate = false;
    return g;
  }

  private static free(g: THREE.Object3D) {
    g.removeFromParent();
    g.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }

  /** Turns finished work into meshes, for at most `ms` milliseconds. */
  private drain(ms: number) {
    const t0 = performance.now();
    while (this.inbox.length && performance.now() - t0 < ms) {
      const m = this.inbox.shift()!;
      if (m.type === 'tile') {
        if (!this.packs.has(m.pack)) continue; // left behind meanwhile
        const base = this.build(m.meshes, true);
        this.group.add(base);
        const solids: Solid[] = [];
        let at = 0;
        m.solids.count.forEach((n, i) => {
          solids.push(this.colliders.addShape(m.solids.pts.slice(at, at + n * 2), m.solids.h[i]));
          at += n * 2;
        });
        this.tiles.set(m.key, { key: m.key, pack: m.pack, x: m.x, z: m.z, base, detail: null, wanted: false, grid: m.grid, solids });
        this.from.x = Infinity; // a new tile may need dressing
      } else if (m.type === 'packDone') this.packs.set(m.pack, 'ready');
      else if (m.type === 'detail') {
        const t = this.tiles.get(m.key);
        if (!t || !t.wanted || t.detail) continue;
        t.detail = this.build(m.meshes, false);
        this.group.add(t.detail);
        this.greenery.add(m.key, m.trees, m.lamps, this.colliders, m.walls, m.props);
        t.fronts = m.fronts;
        this.dressed++;
        for (const o of t.base.children) if (o.name === 'canopy') o.visible = false;
      }
    }
  }

  /** Call every frame with the viewer's position. */
  update(x: number, z: number) {
    this.drain(3);
    if (Math.hypot(x - this.from.x, z - this.from.y) < 18) return;
    this.from.set(x, z);
    for (const { id } of this.wantPacks(x, z, this.far)) {
      if (this.packs.has(id)) continue;
      this.packs.set(id, 'loading');
      this.post({ type: 'pack', id });
    }
    const keep = new Set(this.wantPacks(x, z, this.far + 500).map((p) => p.id));
    for (const [id, s] of this.packs) {
      if (keep.has(id) || s === 'loading') continue;
      this.packs.delete(id);
      const gone = [...this.tiles.values()].filter((t) => t.pack === id);
      for (const t of gone) {
        this.undress(t);
        City.free(t.base);
        for (const o of t.solids) this.colliders.remove(o);
        this.tiles.delete(t.key);
      }
      this.post({ type: 'drop', keys: gone.map((t) => t.key) });
    }
    const near: Array<{ t: Tile; d: number }> = [];
    for (const t of this.tiles.values()) {
      const d = Math.hypot(Math.max(t.x - x, 0, x - t.x - T), Math.max(t.z - z, 0, z - t.z - T));
      t.base.visible = d < this.far + 200;
      if (d < this.near) near.push({ t, d });
      else if (d > this.near + 90 && t.wanted) this.undress(t);
    }
    for (const { t } of near.sort((a, b) => a.d - b.d)) {
      if (t.wanted) continue;
      t.wanted = true;
      this.post({ type: 'detail', key: t.key });
    }
    this.greenery.refresh(x, z, this.near + 260);
  }

  private undress(t: Tile) {
    if (t.detail) City.free(t.detail);
    for (const o of t.base.children) if (o.name === 'canopy') o.visible = true;
    t.detail = null;
    t.fronts = undefined;
    t.wanted = false;
    this.greenery.remove(t.key, this.colliders);
  }

  /** Has the ground at a point loaded? */
  has(x: number, z: number) {
    return this.tiles.has(`${Math.floor(x / T)},${Math.floor(z / T)}`);
  }

  ground(x: number, z: number): Ground {
    const t = this.tiles.get(`${Math.floor(x / T)},${Math.floor(z / T)}`);
    if (!t) return x > this.geo.coast(z) ? Ground.Ocean : Ground.Dirt;
    return t.grid[Math.floor((z - t.z) / 2) * (T / 2) + Math.floor((x - t.x) / 2)];
  }

  /** Height of the walkable surface. */
  height(x: number, z: number) {
    const g = this.ground(x, z);
    if (g === Ground.Walk) return 0.16;
    if (g === Ground.Sand) return 0.04 - Math.max(0, 14 - (this.geo.coast(z) - x)) * 0.04;
    return 0.03;
  }

  /** Can someone stand or drive here? Rivers, the sea and the edge of the map say no. */
  open(x: number, z: number) {
    const [x0, z0, x1, z1] = this.geo.meta.bounds;
    if (x < x0 + 20 || x > x1 - 20 || z < z0 + 20 || z > z1 - 20) return false;
    const g = this.ground(x, z);
    return g !== Ground.Water && g !== Ground.Ocean;
  }

  /** Counts tiles as they get their detail, so others know when to look again. */
  dressed = 0;

  /** Shop walls round a point: x, z, bearing, width, row of the made-up name, open ground before it. */
  *fronts(x: number, z: number, reach: number): Generator<number[]> {
    for (const t of this.tiles.values()) {
      if (!t.fronts || t.x > x + reach || t.x + T < x - reach || t.z > z + reach || t.z + T < z - reach) continue;
      for (let i = 0; i < t.fronts.length; i += 6) if (Math.hypot(t.fronts[i] - x, t.fronts[i + 1] - z) < reach) yield Array.from(t.fronts.subarray(i, i + 6));
    }
  }

  /** Loaded tiles, for the map. */
  get loaded() {
    return this.tiles.values();
  }
}
