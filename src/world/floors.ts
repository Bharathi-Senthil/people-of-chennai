import * as THREE from 'three';

/** A walkable surface above the ground: a rectangle in its own frame, level or rising along its x axis. */
interface Floor {
  back: THREE.Matrix4;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y0: number;
  y1: number;
}

const CELL = 16;

/** Station halls, stairs, bridges and platforms. Things on foot ask what is under them at the height they are at. */
export class Floors {
  private cells = new Map<string, Floor[]>();
  private p = new THREE.Vector3();

  /** `m` places the frame in the world; the surface is at y0 where x = x0 and y1 where x = x1. */
  add(m: THREE.Matrix4, x0: number, x1: number, z0: number, z1: number, y0: number, y1 = y0) {
    const f: Floor = { back: m.clone().invert(), x0, x1, z0, z1, y0, y1 };
    const seen = new Set<string>();
    const nx = Math.ceil((x1 - x0) / 6);
    const nz = Math.ceil((z1 - z0) / 6);
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      this.p.set(x0 + ((x1 - x0) * i) / nx, 0, z0 + ((z1 - z0) * j) / nz).applyMatrix4(m);
      const k = `${Math.floor(this.p.x / CELL)},${Math.floor(this.p.z / CELL)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const l = this.cells.get(k);
      if (l) l.push(f);
      else this.cells.set(k, [f]);
    }
  }

  /** The highest surface at a point that is no more than `reach` above the feet, or null. */
  at(x: number, z: number, feet: number, reach = 0.6): number | null {
    let best: number | null = null;
    for (const f of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      this.p.set(x, 0, z).applyMatrix4(f.back);
      if (this.p.x < f.x0 || this.p.x > f.x1 || this.p.z < f.z0 || this.p.z > f.z1) continue;
      const y = f.y0 + ((f.y1 - f.y0) * (this.p.x - f.x0)) / (f.x1 - f.x0);
      if (y <= feet + reach && (best === null || y > best)) best = y;
    }
    return best;
  }
}

export const floors = new Floors();
