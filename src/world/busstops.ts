import * as THREE from 'three';
import { MeshBuilder, boxAt, cylAt } from './builder';
import type { BusRoutes } from './busroutes';
import type { Colliders } from './colliders';
import type { Materials } from './materials';
import type { Streets } from './streets';
import { lettering } from './towers';

export interface BusStop {
  id: number;
  name: string;
  /** Directed edge and distance along it where a bus halts. */
  d: number;
  s: number;
  /** Where people wait. */
  x: number;
  z: number;
  heading: number;
  /** Numbers that stop here. */
  lines: string[];
}

/** The city's real bus stops (OpenStreetMap): where they are, and shelters for those nearby. */
export class BusStops {
  readonly group = new THREE.Group();
  readonly all: BusStop[] = [];
  private on = new Map<number, BusStop[]>();
  private built = new Map<number, THREE.Group>();
  private at = new THREE.Vector2(Infinity, Infinity);

  constructor(private materials: Materials, private colliders: Colliders, private streets: Streets, list: Array<[number, number, string, string?]>, routes: BusRoutes) {
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    for (const [d, s, name, refs] of list) {
      streets.sample(d, s, p);
      const off = streets.width[d >> 1] / 2 + 1.7;
      const stop: BusStop = { id: this.all.length, name, d, s, x: p.x + p.dz * off, z: p.z - p.dx * off, heading: Math.atan2(p.dx, p.dz), lines: [...new Set([...(refs?.split(';') ?? []), ...routes.numbers(d)])].slice(0, 12) };
      this.all.push(stop);
      const l = this.on.get(d);
      if (l) l.push(stop);
      else this.on.set(d, [stop]);
    }
    this.group.name = 'bus stops';
  }

  /** Stops along a directed edge. */
  along(d: number) {
    return this.on.get(d);
  }

  nearest(x: number, z: number, reach: number) {
    let best: BusStop | null = null;
    for (const s of this.all) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < reach) {
        reach = d;
        best = s;
      }
    }
    return best;
  }

  /** Steel shelter: bench, curved roof, route board, name over the front. */
  private build(s: BusStop) {
    const b = new MeshBuilder();
    // Frame: x along the road, +z towards it. The shelter backs away from the kerb.
    const m = new THREE.Matrix4().makeRotationY(s.heading - Math.PI / 2).setPosition(s.x, 0.16, s.z);
    if (this.streets.offLane(s.x, s.z)) {
      for (const x of [-2.3, 2.3]) b.add(cylAt(0.05, 0.05, 2.6, x, 0, -0.75, 10), '#8b929b', 'metal', m).add(cylAt(0.05, 0.05, 2.5, x, 0, 0.35, 10), '#8b929b', 'metal', m);
      b.add(boxAt(4.6, 1.5, 0.05, 0, 0.7, -0.78), '#9fb7bd', 'clear', m).add(boxAt(5.2, 0.08, 1.9, 0, 2.6, -0.2), '#b3221c', 'canvas', m).add(boxAt(5.2, 0.3, 0.06, 0, 2.38, 0.72), '#b3221c', 'smooth', m);
      b.add(boxAt(3.6, 0.06, 0.38, 0, 0.45, -0.5), '#9aa1a6', 'metal', m);
      for (const x of [-1.5, 1.5]) b.add(boxAt(0.06, 0.45, 0.3, x, 0, -0.5), '#6d7278', 'metal', m);
      b.add(boxAt(0.9, 1.3, 0.06, 1.75, 0.95, -0.72), '#1f3f6b', 'smooth', m).add(boxAt(0.8, 0.9, 0.02, 1.75, 1.05, -0.68), '#f4f1e6', 'smooth', m);
      const c = new THREE.Vector3(0, 0, -0.78).applyMatrix4(m);
      const along = Math.abs(Math.sin(s.heading));
      this.colliders.addCentered(c.x, c.z, along > 0.7 ? 4.4 : 0.3, along > 0.7 ? 0.3 : 4.4, 2.4);
    }
    // The pole with the stop's name stands at the kerb even where there is no room for a shelter.
    b.add(cylAt(0.035, 0.035, 2.7, -3.2, 0, 0.6, 8), '#8b929b', 'metal', m).add(boxAt(0.62, 0.5, 0.04, -3.2, 2.2, 0.6), '#c62828', 'smooth', m);
    const g = b.build(this.materials);
    const sign = lettering(s.name, 4.9, 0.28, '#ffffff', '#b3221c');
    sign.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.53, 0.76)));
    g.add(sign);
    if (s.lines.length) {
      // The numbers, on the board in the shelter and on the pole.
      const list = numbers(s.lines);
      if (this.streets.offLane(s.x, s.z)) {
        const a = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 1.18), list);
        a.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(1.75, 1.6, -0.65)));
        g.add(a);
      }
      for (const f of [0, Math.PI]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.82), list);
        p.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeRotationY(f + Math.PI / 2).setPosition(-3.2 + (f ? -0.05 : 0.05), 1.72, 0.6)));
        g.add(p);
      }
    }
    return g;
  }

  update(x: number, z: number) {
    if (Math.hypot(x - this.at.x, z - this.at.y) < 40) return;
    this.at.set(x, z);
    let made = 0;
    for (const s of this.all) {
      const d = Math.hypot(s.x - x, s.z - z);
      const g = this.built.get(s.id);
      if (g) g.visible = d < 320;
      else if (d < 260 && made++ < 6) {
        const n = this.build(s);
        this.built.set(s.id, n);
        this.group.add(n);
      }
    }
    if (made >= 6) this.at.set(Infinity, Infinity);
  }
}

/** Route numbers in a grid, white on green, as on MTC's stop boards. */
function numbers(lines: string[]) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 360;
  const g = c.getContext('2d')!;
  g.fillStyle = '#14532f';
  g.fillRect(0, 0, 256, 360);
  g.fillStyle = '#f4f1e6';
  g.fillRect(8, 8, 240, 44);
  g.fillStyle = '#14532f';
  g.font = '800 32px "DM Sans Variable", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('Bus', 128, 31);
  g.fillStyle = '#ffffff';
  const two = lines.length > 6;
  g.font = `700 ${two ? 38 : 44}px "DM Sans Variable", system-ui, sans-serif`;
  lines.forEach((n, i) => g.fillText(n, two ? 68 + (i % 2) * 120 : 128, 82 + (two ? Math.floor(i / 2) : i) * 48, two ? 108 : 220));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.1 });
}
