import * as THREE from 'three';
import { Rng } from '../core/rng';
import { SKIN } from '../data/people';
import type { Colliders } from '../world/colliders';
import { Road, type Streets } from '../world/streets';
import { terrain } from '../world/terrain';
import { MODELS, type Gait, type Human, type HumanLibrary, type HumanLook, type ModelId } from './humans';

/** Everyday clothes by who wears them. Office shirts are pale, sarees deep, kurtis bright, tees faded. */
const SHIRTS = ['#dfe3e6', '#a9bccb', '#c9b98f', '#8d9aa5', '#b7a6a0', '#7f95a8', '#cfc9ba', '#93836b', '#6f7f74'];
const SAREES = ['#8f1f3c', '#1f5f55', '#a8641c', '#2d3f73', '#66325f', '#94483a', '#3f6640', '#b08a34', '#8c3f5f', '#4e6b7a'];
const KURTIS = ['#6d3a78', '#2f6e74', '#b06a34', '#93354f', '#4f7a4a', '#3c5487', '#b89a3e', '#a05a6c', '#4a4550'];
const TEES = ['#5f6b74', '#7a4a42', '#48604f', '#a89a7d', '#39404a', '#7d8fa0', '#8a6f4c', '#c4bfb2'];
const PLAIN = ['#e0d4b4', '#c98f3f', '#2f5a4a', '#d9d2c4', '#7a2f45', '#2b3350', '#c9a4a0'];

/** Someone dressed at random, but believably. */
export function dressed(rng: Rng, model: ModelId): HumanLook {
  const list = /saree/.test(model) ? SAREES : /kurti|hijab/.test(model) ? KURTIS : /tee|lungi|w-shirt/.test(model) ? TEES : model === 'm-veshti' ? ['#f1ece0', '#f1ece0', '#dfe0dc', '#d9cfae'] : SHIRTS;
  return { model, skin: rng.pick(SKIN), top: rng.pick(list), bottom: rng.pick(PLAIN) };
}
/** How much of the town is out of doors at an hour, 0..1: the morning rush, a slack afternoon, the evening's shopping. */
const BUSY = [0.08, 0.06, 0.05, 0.05, 0.12, 0.3, 0.55, 0.75, 1, 1, 0.85, 0.75, 0.75, 0.65, 0.55, 0.6, 0.8, 1, 1, 1, 0.9, 0.65, 0.4, 0.18, 0.08];
export const outdoors = (hour: number) => {
  const i = Math.floor(hour) % 24;
  return BUSY[i] + (BUSY[i + 1] - BUSY[i]) * (hour % 1);
};
const NEAR = 38;
const FAR = 120;

export interface Walker {
  human: Human;
  /** Directed edge, distance along it and which side of the street (+1 left, -1 right). */
  d: number;
  s: number;
  side: number;
  speed: number;
  current: number;
  /** Frame offset for reduced-rate animation when far away. */
  phase: number;
  pending: number;
  stuck: number;
  /** Stopped to greet someone, seconds left. */
  pause?: number;
  /** Not out at this hour. */
  home?: boolean;
  /** Gone for a ride. */
  away?: boolean;
}

/** Background people walking the real streets around you. They aren't clickable. */
export class Pedestrians {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private frame = 0;
  private rng: Rng;
  static readonly models: readonly ModelId[] = MODELS;

  constructor(lib: HumanLibrary, seed: number, crowd: number, private streets: Streets, private colliders: Colliders) {
    const rng = (this.rng = new Rng(seed));
    this.group.name = 'pedestrians';
    for (let i = 0; i < crowd; i++) {
      const human = lib.create(dressed(rng, rng.pick(MODELS.filter((m) => lib.has(m)))));
      human.gait = rng.pick<Gait>(['Walk', 'Walk', 'Walk', 'Pockets', 'Phone']);
      const speed = rng.range(0.9, 1.35);
      this.walkers.push({ human, d: -1, s: 0, side: 1, speed, current: speed, phase: i % 4, pending: 0, stuck: 0 });
      this.group.add(human.root);
      human.root.visible = false;
    }
  }

  private p = { x: 0, z: 0, dx: 0, dz: 0 };

  /** The line someone keeps to: the footpath where there is one, else the edge of the street. */
  private lane(w: Walker, s: number) {
    const e = w.d >> 1;
    this.streets.sample(w.d, s, this.p);
    const width = this.streets.width[e];
    const c = this.streets.cls[e];
    const off = (width / 2 + (c <= Road.Tertiary ? 1.35 : -0.65)) * w.side;
    this.p.x += this.p.dz * off;
    this.p.z -= this.p.dx * off;
    return this.p;
  }

  /** 0..1, see `outdoors`. */
  share = 1;

  private hailed: Walker | null = null;
  /** Someone on a scooty has stopped beside this person: they stop too and look round. */
  hail(w: Walker | null) {
    this.hailed = w;
  }

  /** Everyone in the street now. */
  *out() {
    for (const w of this.walkers) if (w.d >= 0 && !w.away) yield w;
  }

  near(x: number, z: number, reach: number) {
    let best: Walker | null = null;
    for (const w of this.walkers) {
      if (w.d < 0 || w.away) continue;
      const d = Math.hypot(w.human.root.position.x - x, w.human.root.position.z - z);
      if (d < reach) {
        reach = d;
        best = w;
      }
    }
    return best;
  }

  borrow(w: Walker) {
    w.away = true;
    this.group.remove(w.human.root);
  }

  /** Sets them walking again from here. */
  giveBack(w: Walker, x: number, z: number, heading: number) {
    const st = this.streets;
    w.away = false;
    w.stuck = 0;
    w.current = 0;
    this.group.add(w.human.root);
    w.human.root.position.set(x, terrain.height(x, z), z);
    w.human.root.rotation.set(0, heading, 0);
    const n = st.nearest(x, z, 60, (e) => st.cls[e] >= Road.Primary);
    if (n.edge < 0) return;
    w.d = n.edge * 2;
    w.s = n.s;
    st.sample(w.d, w.s, this.p);
    w.side = Math.sign((x - this.p.x) * this.p.dz - (z - this.p.z) * this.p.dx) || 1;
  }

  scatter(x: number, z: number) {
    this.walkers.forEach((w, i) => {
      if (w.away) return;
      if (i < this.share * this.walkers.length) this.spawn(w, x, z, 7);
      else this.goIn(w);
    });
  }

  private goIn(w: Walker) {
    w.d = -1;
    w.human.root.visible = false;
  }

  private spawn(w: Walker, x: number, z: number, near = NEAR) {
    const st = this.streets;
    const edges = [...st.within(x - FAR, z - FAR, x + FAR, z + FAR)].filter((e) => st.cls[e] >= Road.Primary && st.length[e] > 8);
    for (let k = 0; k < 14 && edges.length; k++) {
      const e = this.rng.pick(edges);
      w.d = e * 2 + (this.rng.chance(0.5) ? 1 : 0);
      w.side = this.rng.chance(0.5) ? 1 : -1;
      w.s = this.rng.next() * st.length[e];
      const p = this.lane(w, w.s);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < near || d > FAR || !terrain.open(p.x, p.z) || this.colliders.blocked(p.x, p.z, 0.3)) continue;
      w.human.root.position.set(p.x, terrain.height(p.x, p.z), p.z);
      w.human.root.rotation.y = Math.atan2(p.dx, p.dz);
      w.human.root.visible = true;
      w.stuck = 0;
      return;
    }
    w.d = -1;
    w.human.root.visible = false;
  }

  update(dt: number, player: THREE.Vector3 | null, camera: THREE.Camera, at: { x: number; z: number }) {
    this.frame++;
    const st = this.streets;
    this.walkers.forEach((w, i) => (w.home = i >= this.share * this.walkers.length));
    for (const w of this.walkers) {
      const root = w.human.root;
      const pos = root.position;
      if (w.away) {
        w.human.setDetail(camera.position.distanceTo(new THREE.Vector3(at.x, 1, at.z)));
        w.human.update(dt, 0);
        continue;
      }
      if (w.home) {
        // Late, or early: at home, once out of sight.
        if (w.d < 0 || pos.distanceTo(camera.position) > 45) {
          this.goIn(w);
          continue;
        }
      }
      if (w.d < 0 || Math.hypot(pos.x - at.x, pos.z - at.z) > FAR + 25 || w.stuck > 2.5) {
        this.spawn(w, at.x, at.z);
        continue;
      }
      // Walk towards a point a little way along the path; corners round themselves.
      const goal = this.lane(w, w.s + 1.3);
      if (w.pause) w.pause = Math.max(0, w.pause - dt);
      const stopped = w === this.hailed || !!w.pause;
      const want = stopped ? Math.atan2(at.x - pos.x, at.z - pos.z) : Math.atan2(goal.x - pos.x, goal.z - pos.z);
      root.rotation.y += Math.atan2(Math.sin(want - root.rotation.y), Math.cos(want - root.rotation.y)) * (1 - Math.exp(-dt * 5));
      const blocked = player && (pos.x + Math.sin(root.rotation.y) * 0.9 - player.x) ** 2 + (pos.z + Math.cos(root.rotation.y) * 0.9 - player.z) ** 2 < 0.8;
      w.current = THREE.MathUtils.damp(w.current, blocked || stopped ? 0 : w.speed, 6, dt);
      const step = w.current * dt;
      const [x0, z0] = [pos.x, pos.z];
      pos.x += Math.sin(root.rotation.y) * step;
      pos.z += Math.cos(root.rotation.y) * step;
      this.colliders.resolve(pos, 0.28);
      const moved = Math.hypot(pos.x - x0, pos.z - z0);
      w.stuck = !blocked && !stopped && step > 0 && moved < step * 0.4 ? w.stuck + dt : Math.max(0, w.stuck - dt);
      if (Math.hypot(goal.x - pos.x, goal.z - pos.z) < 3) w.s += step;
      if (w.s > st.length[w.d >> 1]) {
        const options = st.out[st.end(w.d)].filter((d) => d >> 1 !== w.d >> 1 && st.cls[d >> 1] >= Road.Primary);
        const rest = w.s - st.length[w.d >> 1];
        if (options.length) {
          w.d = this.rng.pick(options);
          w.s = rest;
        } else {
          w.d ^= 1;
          w.side *= -1;
          w.s = 0;
        }
      }
      pos.y = THREE.MathUtils.damp(pos.y, terrain.height(pos.x, pos.z), 12, dt);

      // Far-away walkers animate at a lower rate; nobody can tell from there.
      const cd = pos.distanceTo(camera.position);
      w.human.setDetail(cd);
      w.pending += dt;
      if (cd < 45 || (this.frame + w.phase) % (cd > 90 ? 4 : 2) === 0) {
        w.human.update(w.pending, w.current);
        w.pending = 0;
      }
    }
  }
}
