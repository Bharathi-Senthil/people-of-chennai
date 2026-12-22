import * as THREE from 'three';
import { CITY_MAX, GRID, WATERLINE_X, blockBounds } from '../config';
import { Rng } from '../core/rng';
import { SKIN } from '../data/people';
import { blockKind, groundHeight } from '../world/districts';
import { MODELS, type Gait, type Human, type HumanLibrary, type ModelId } from './humans';

/** Distance from the kerb that walkers keep: between the tree line and where profile people stand. */
const LANE = 1.5;

/** Cloth dyes seen on any Chennai street. */
const TOPS = ['#A3123A', '#0F6B5C', '#D9961A', '#2B4C9B', '#7B2C8F', '#C2477A', '#2F7D3B', '#B5522B', '#E6DFCF', '#3A3F47', '#5FA3B8'];
const BOTTOMS = ['#1E5B3A', '#7A1636', '#C08A1E', '#28304A', '#6B4A2E'];

interface Walker {
  human: Human;
  path: THREE.Vector2[];
  /** Cumulative distance at each path corner; the last entry is the loop length. */
  marks: number[];
  s: number;
  dir: 1 | -1;
  speed: number;
  current: number;
  /** Frame offset for reduced-rate animation when far away. */
  phase: number;
  pending: number;
}

/** Background people strolling around blocks and along the beach. They aren't clickable. */
export class Pedestrians {
  readonly group = new THREE.Group();
  private walkers: Walker[] = [];
  private frame = 0;

  /** Models this module will ask the library for. */
  static readonly models: readonly ModelId[] = MODELS;

  constructor(lib: HumanLibrary, seed: number, crowd: number, avoid: Array<[number, number]> = []) {
    const rng = new Rng(seed);
    this.group.name = 'pedestrians';
    const blocks: Array<[number, number]> = [];
    for (let bx = 0; bx < GRID; bx++) {
      for (let bz = 0; bz < GRID; bz++) {
        const kind = blockKind(bx, bz);
        if (kind === 'temple' || kind === 'tank') continue;
        if (avoid.some(([x, z]) => x === bx && z === bz)) continue;
        blocks.push([bx, bz]);
      }
    }
    // Shuffle and take a handful of blocks.
    for (let i = blocks.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
    }
    for (const [bx, bz] of blocks.slice(0, crowd)) {
      const b = blockBounds(bx, bz);
      const path = [
        new THREE.Vector2(b.minX + LANE, b.minZ + LANE),
        new THREE.Vector2(b.maxX - LANE, b.minZ + LANE),
        new THREE.Vector2(b.maxX - LANE, b.maxZ - LANE),
        new THREE.Vector2(b.minX + LANE, b.maxZ - LANE),
      ];
      this.add(lib, rng, path);
    }
    // Evening-walk crowd on the sand, strolling up and down the shore.
    for (let i = 0; i < Math.ceil(crowd / 3); i++) {
      const x = rng.range(CITY_MAX + 12, WATERLINE_X - 10);
      const z0 = rng.range(-170, 0);
      this.add(lib, rng, [new THREE.Vector2(x, z0), new THREE.Vector2(x + rng.range(-3, 3), z0 + rng.range(80, 160))]);
    }
  }

  private add(lib: HumanLibrary, rng: Rng, path: THREE.Vector2[]) {
    const human = lib.create({ model: rng.pick(MODELS), skin: rng.pick(SKIN), top: rng.pick(TOPS), bottom: rng.pick(BOTTOMS) });
    human.gait = rng.pick<Gait>(['Walk', 'Walk', 'Walk', 'Pockets', 'Phone']);
    const marks = [0];
    for (let i = 0; i < path.length; i++) marks.push(marks[i] + path[i].distanceTo(path[(i + 1) % path.length]));
    const speed = rng.range(0.9, 1.35);
    this.walkers.push({ human, path, marks, s: rng.range(0, marks[marks.length - 1]), dir: rng.chance(0.5) ? 1 : -1, speed, current: speed, phase: this.walkers.length % 4, pending: 0 });
    this.group.add(human.root);
  }

  private pointAt(w: Walker, s: number, out: THREE.Vector2) {
    const len = w.marks[w.marks.length - 1];
    s = ((s % len) + len) % len;
    let i = 0;
    while (s > w.marks[i + 1]) i++;
    const a = w.path[i];
    const b = w.path[(i + 1) % w.path.length];
    const t = (s - w.marks[i]) / (w.marks[i + 1] - w.marks[i] || 1);
    return out.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
  }

  update(dt: number, player: THREE.Vector3 | null, camera: THREE.Camera) {
    this.frame++;
    const p = new THREE.Vector2();
    const ahead = new THREE.Vector2();
    for (const w of this.walkers) {
      // Stop politely if the player is in the way.
      this.pointAt(w, w.s + w.dir * 1.2, ahead);
      const blocked = player && (ahead.x - player.x) ** 2 + (ahead.y - player.z) ** 2 < 1.1;
      w.current = THREE.MathUtils.damp(w.current, blocked ? 0 : w.speed, 6, dt);
      w.s += w.dir * w.current * dt;
      this.pointAt(w, w.s, p);
      this.pointAt(w, w.s + w.dir * 0.6, ahead);
      const root = w.human.root;
      root.position.set(p.x, groundHeight(p.x, p.y), p.y);
      const want = Math.atan2(ahead.x - p.x, ahead.y - p.y);
      root.rotation.y += Math.atan2(Math.sin(want - root.rotation.y), Math.cos(want - root.rotation.y)) * (1 - Math.exp(-dt * 4));

      // Far-away walkers animate at a lower rate; nobody can tell from 100 m.
      const cd = root.position.distanceTo(camera.position);
      w.human.setDetail(cd);
      root.visible = cd < 220;
      const far = cd > 60;
      w.pending += dt;
      if (!far || (this.frame + w.phase) % (cd > 120 ? 4 : 2) === 0) {
        w.human.update(w.pending, w.current);
        w.pending = 0;
      }
    }
  }
}
