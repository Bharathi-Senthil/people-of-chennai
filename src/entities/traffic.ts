import * as THREE from 'three';
import { BEACH_HALF_Z, CITY_MAX, CITY_MIN, GRID, roadCenter } from '../config';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt } from '../world/builder';
import type { Materials } from '../world/materials';

type Kind = 'auto' | 'bus' | 'car' | 'scooter';

/** Builds one vehicle facing +Z as a single merged mesh. */
function buildVehicle(kind: Kind, rng: Rng, materials: Materials): THREE.Group {
  const b = new MeshBuilder();
  const wheel = (x: number, z: number, r = 0.32) => {
    const g = new THREE.CylinderGeometry(r, r, 0.22, 10).rotateZ(Math.PI / 2).translate(x, r, z);
    b.add(g, '#1A1A1A');
  };
  switch (kind) {
    case 'auto': {
      // Chennai auto: yellow body, black canvas hood, three wheels.
      b.add(boxAt(1.35, 0.75, 2.3, 0, 0.3, -0.1), '#F7C600');
      b.add(boxAt(1.0, 0.55, 0.5, 0, 0.3, 1.2), '#F7C600');
      b.add(boxAt(1.4, 0.95, 1.9, 0, 1.05, -0.25), '#1D1D1D');
      b.add(boxAt(1.25, 0.6, 0.06, 0, 1.15, 0.72), '#9CC9E0');
      b.add(boxAt(1.42, 0.08, 2.0, 0, 2.0, -0.25), '#1D1D1D');
      b.add(boxAt(1.36, 0.14, 2.32, 0, 0.62, -0.1), '#2E7D32'); // stripe
      wheel(-0.62, -0.8);
      wheel(0.62, -0.8);
      wheel(0, 1.25, 0.28);
      break;
    }
    case 'bus': {
      const body = rng.pick(['#C0392B', '#2364AA', '#1B998B']);
      b.add(boxAt(2.5, 2.7, 10.5, 0, 0.45, 0), body);
      b.add(boxAt(2.52, 0.9, 9.6, 0, 1.75, -0.2), '#2C3E50');
      b.add(boxAt(2.4, 1.0, 0.06, 0, 1.6, 5.26), '#9CC9E0');
      b.add(boxAt(2.52, 0.25, 10.52, 0, 2.95, 0), '#F1E9DA');
      b.add(boxAt(2.3, 0.2, 9.5, 0, 3.15, 0), '#DDD5C5');
      for (const z of [-3.6, 3.6]) {
        wheel(-1.2, z, 0.5);
        wheel(1.2, z, 0.5);
      }
      break;
    }
    case 'car': {
      const paint = rng.pick(['#FFFFFF', '#C0C0C0', '#B22222', '#1E3A5F', '#2F2F2F', '#D9D2C5']);
      b.add(boxAt(1.7, 0.7, 3.9, 0, 0.3, 0), paint);
      b.add(boxAt(1.5, 0.6, 2.0, 0, 1.0, -0.25), paint);
      b.add(boxAt(1.52, 0.45, 1.6, 0, 1.05, -0.2), '#33475B');
      for (const z of [-1.25, 1.25]) {
        wheel(-0.82, z);
        wheel(0.82, z);
      }
      break;
    }
    case 'scooter': {
      b.add(boxAt(0.4, 0.5, 1.5, 0, 0.3, 0), rng.pick(['#E63946', '#3A86FF', '#F1FAEE', '#FFBE0B']));
      b.add(boxAt(0.12, 0.7, 0.12, 0, 0.7, 0.6), '#444');
      b.add(boxAt(0.6, 0.06, 0.06, 0, 1.4, 0.6), '#444');
      // Rider.
      b.add(boxAt(0.42, 0.62, 0.28, 0, 0.95, -0.15), rng.pick(['#2A9D8F', '#F4A261', '#264653', '#F1FAEE']));
      b.add(boxAt(0.34, 0.36, 0.34, 0, 1.6, -0.12), '#8D5524');
      b.add(boxAt(0.4, 0.22, 0.4, 0, 1.86, -0.12), rng.pick(['#111', '#E63946', '#F5F5F5']));
      wheel(0, -0.6, 0.25);
      wheel(0, 0.6, 0.25);
      break;
    }
  }
  const g = b.build(materials);
  g.name = kind;
  return g;
}

interface Vehicle {
  obj: THREE.Group;
  axis: 'x' | 'z';
  dir: 1 | -1;
  lane: number;
  s: number;
  speed: number;
  min: number;
  max: number;
}

/**
 * Vehicles drive on the left (as in India) along every road, wrapping at the
 * city edge. No intersection logic yet: it is ambient life, not a simulation.
 */
export class Traffic {
  readonly group = new THREE.Group();
  private vehicles: Vehicle[] = [];

  constructor(seed: number, materials: Materials) {
    const rng = new Rng(seed);
    this.group.name = 'traffic';
    const kinds: Kind[] = ['auto', 'auto', 'auto', 'car', 'car', 'scooter', 'scooter', 'bus'];
    for (let i = 0; i <= GRID; i++) {
      for (const axis of ['x', 'z'] as const) {
        const count = rng.int(1, 3);
        for (let k = 0; k < count; k++) {
          const kind = rng.pick(kinds);
          const dir: 1 | -1 = rng.chance(0.5) ? 1 : -1;
          this.spawn(kind, axis, dir, roadCenter(i), CITY_MIN - 10, CITY_MAX + 10, rng, materials);
        }
      }
    }
    // Beach road is busier.
    for (let k = 0; k < 6; k++) {
      this.spawn(rng.pick(kinds), 'z', rng.chance(0.5) ? 1 : -1, roadCenter(GRID), -BEACH_HALF_Z, BEACH_HALF_Z, rng, materials);
    }
  }

  private spawn(kind: Kind, axis: 'x' | 'z', dir: 1 | -1, center: number, min: number, max: number, rng: Rng, materials: Materials) {
    const obj = buildVehicle(kind, rng, materials);
    // Driving on the left: offset to the left of the travel direction.
    const laneOffset = kind === 'scooter' ? 3.6 : 2.4;
    const lane = center + (axis === 'x' ? -dir * laneOffset : dir * laneOffset);
    const speed = { auto: 7, bus: 6, car: 9, scooter: 8 }[kind] * rng.range(0.8, 1.2);
    obj.rotation.y = axis === 'x' ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : dir > 0 ? 0 : Math.PI;
    this.vehicles.push({ obj, axis, dir, lane, s: rng.range(min, max), speed, min, max });
    this.group.add(obj);
  }

  update(dt: number) {
    for (const v of this.vehicles) {
      v.s += v.dir * v.speed * dt;
      if (v.s > v.max) v.s = v.min;
      if (v.s < v.min) v.s = v.max;
      if (v.axis === 'x') v.obj.position.set(v.s, 0, v.lane);
      else v.obj.position.set(v.lane, 0, v.s);
    }
  }
}

/** Cows that amble about and stop to think, as cows on Chennai streets do. */
export class Cows {
  readonly group = new THREE.Group();
  private cows: Array<{ obj: THREE.Group; target: THREE.Vector2; wait: number; home: THREE.Vector2 }> = [];
  private rng: Rng;

  constructor(seed: number, materials: Materials, homes: Array<[number, number]>) {
    this.rng = new Rng(seed);
    for (const [x, z] of homes) {
      const b = new MeshBuilder();
      const coat = this.rng.pick(['#F2EEE6', '#E8E1D3', '#CBB89A']);
      b.add(boxAt(0.8, 0.8, 1.7, 0, 0.75, 0), coat);
      b.add(boxAt(0.5, 0.5, 0.6, 0, 1.25, 1.05), coat);
      b.add(boxAt(0.3, 0.24, 0.2, 0, 1.2, 1.42), '#D9A5A0');
      b.add(cylAt(0.03, 0.06, 0.4, -0.2, 1.65, 0.95, 5), '#6B5B4B');
      b.add(cylAt(0.03, 0.06, 0.4, 0.2, 1.65, 0.95, 5), '#6B5B4B');
      b.add(boxAt(0.32, 0.3, 0.4, 0, 1.45, 0.5), coat); // hump
      for (const [lx, lz] of [[-0.28, -0.6], [0.28, -0.6], [-0.28, 0.6], [0.28, 0.6]]) b.add(boxAt(0.16, 0.75, 0.16, lx, 0, lz), coat);
      const obj = b.build(materials);
      obj.position.set(x, 0.25, z);
      this.group.add(obj);
      const home = new THREE.Vector2(x, z);
      this.cows.push({ obj, target: home.clone(), wait: this.rng.range(1, 6), home });
    }
  }

  update(dt: number) {
    for (const c of this.cows) {
      if (c.wait > 0) {
        c.wait -= dt;
        if (c.wait <= 0) c.target.set(c.home.x + this.rng.range(-6, 6), c.home.y + this.rng.range(-6, 6));
        continue;
      }
      const p = c.obj.position;
      const dx = c.target.x - p.x;
      const dz = c.target.y - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.2) {
        c.wait = this.rng.range(4, 12);
        continue;
      }
      const step = Math.min(d, 0.7 * dt);
      p.x += (dx / d) * step;
      p.z += (dz / d) * step;
      const want = Math.atan2(dx, dz);
      c.obj.rotation.y += Math.atan2(Math.sin(want - c.obj.rotation.y), Math.cos(want - c.obj.rotation.y)) * Math.min(1, dt * 2);
    }
  }
}
