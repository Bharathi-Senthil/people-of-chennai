/** A solid thing seen from above: a closed outline and a height. */
export interface Solid {
  /** x, z, x, z ... */
  pts: Float32Array;
  h: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const CELL = 12;
const key = (x: number, z: number) => (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;

/** Everything you can bump into, in a hash grid so the size of the city doesn't matter. */
export class Colliders {
  private cells = new Map<number, Solid[]>();

  addShape(pts: Float32Array, h = Infinity): Solid {
    const s: Solid = { pts, h, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let i = 0; i < pts.length; i += 2) {
      s.minX = Math.min(s.minX, pts[i]);
      s.maxX = Math.max(s.maxX, pts[i]);
      s.minZ = Math.min(s.minZ, pts[i + 1]);
      s.maxZ = Math.max(s.maxZ, pts[i + 1]);
    }
    this.each(s, (k) => {
      const l = this.cells.get(k);
      if (l) l.push(s);
      else this.cells.set(k, [s]);
    });
    return s;
  }

  remove(s: Solid) {
    this.each(s, (k) => {
      const l = this.cells.get(k);
      if (!l) return;
      const i = l.indexOf(s);
      if (i >= 0) l.splice(i, 1);
      if (!l.length) this.cells.delete(k);
    });
  }

  private each(s: Solid, f: (k: number) => void) {
    for (let x = Math.floor(s.minX / CELL); x <= Math.floor(s.maxX / CELL); x++) {
      for (let z = Math.floor(s.minZ / CELL); z <= Math.floor(s.maxZ / CELL); z++) f((x + 4096) * 8192 + z + 4096);
    }
  }

  add(minX: number, maxX: number, minZ: number, maxZ: number, h = Infinity) {
    return this.addShape(new Float32Array([minX, minZ, maxX, minZ, maxX, maxZ, minX, maxZ]), h);
  }

  addCentered(x: number, z: number, w: number, d: number, h = Infinity) {
    return this.add(x - w / 2, x + w / 2, z - d / 2, z + d / 2, h);
  }

  private static inside(s: Solid, x: number, z: number) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) return false;
    const p = s.pts;
    let odd = false;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) odd = !odd;
    }
    return odd;
  }

  /** Solids that may touch a circle, each once. */
  private near(x: number, z: number, r: number) {
    const x0 = Math.floor((x - r) / CELL);
    const x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL);
    const z1 = Math.floor((z + r) / CELL);
    if (x0 === x1 && z0 === z1) return this.cells.get(key(x, z)) ?? [];
    const set = new Set<Solid>();
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) for (const s of this.cells.get((i + 4096) * 8192 + j + 4096) ?? []) set.add(s);
    return set;
  }

  /** Pushes a circle out of everything it overlaps. Mutates and returns pos. With `feet` well above a thing, one walks over it. */
  resolve(pos: { x: number; z: number }, r: number, feet = 0) {
    for (const s of this.near(pos.x, pos.z, r)) {
      if (feet > 1 && s.h < feet + 0.35) continue;
      if (pos.x < s.minX - r || pos.x > s.maxX + r || pos.z < s.minZ - r || pos.z > s.maxZ + r) continue;
      const p = s.pts;
      let best = Infinity;
      let bx = 0;
      let bz = 0;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const dx = p[i] - p[j];
        const dz = p[i + 1] - p[j + 1];
        const l2 = dx * dx + dz * dz;
        const t = l2 ? Math.min(1, Math.max(0, ((pos.x - p[j]) * dx + (pos.z - p[j + 1]) * dz) / l2)) : 0;
        const qx = p[j] + dx * t;
        const qz = p[j + 1] + dz * t;
        const d = (pos.x - qx) ** 2 + (pos.z - qz) ** 2;
        if (d < best) {
          best = d;
          bx = qx;
          bz = qz;
        }
      }
      const inside = Colliders.inside(s, pos.x, pos.z);
      const d = Math.sqrt(best);
      if (!inside && d >= r) continue;
      if (d < 1e-5) {
        pos.x += r;
        continue;
      }
      // Out through the nearest wall.
      const k = inside ? -(r + d) / d : (r - d) / d;
      pos.x += (pos.x - bx) * k;
      pos.z += (pos.z - bz) * k;
    }
    return pos;
  }

  blocked(x: number, z: number, r = 0) {
    for (const s of this.near(x, z, Math.max(0, r))) {
      if (Colliders.inside(s, x, z)) return true;
      if (r > 0) {
        const q = { x, z };
        const p = s.pts;
        for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
          const dx = p[i] - p[j];
          const dz = p[i + 1] - p[j + 1];
          const t = Math.min(1, Math.max(0, ((q.x - p[j]) * dx + (q.z - p[j + 1]) * dz) / (dx * dx + dz * dz || 1)));
          if ((q.x - p[j] - dx * t) ** 2 + (q.z - p[j + 1] - dz * t) ** 2 < r * r) return true;
        }
      }
    }
    return false;
  }

  /** True if a 3D point is inside something solid (keeps the camera out of buildings). Poles and trunks don't count. */
  occludes(x: number, y: number, z: number, r: number, minHeight = 0) {
    for (const s of this.near(x, z, r)) {
      if (s.h <= minHeight || y >= s.h + r || (s.maxX - s.minX < 1.2 && s.maxZ - s.minZ < 1.2)) continue;
      if (x < s.minX - r || x > s.maxX + r || z < s.minZ - r || z > s.maxZ + r) continue;
      if (Colliders.inside(s, x, z)) return true;
      const p = s.pts;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const dx = p[i] - p[j];
        const dz = p[i + 1] - p[j + 1];
        const t = Math.min(1, Math.max(0, ((x - p[j]) * dx + (z - p[j + 1]) * dz) / (dx * dx + dz * dz || 1)));
        if ((x - p[j] - dx * t) ** 2 + (z - p[j + 1] - dz * t) ** 2 < r * r) return true;
      }
    }
    return false;
  }
}
