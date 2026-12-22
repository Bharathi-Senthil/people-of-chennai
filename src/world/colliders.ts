import type { Rect } from '../config';

/** Axis-aligned 2D obstacles on the ground plane, resolved against a walking circle. */
export class Colliders {
  readonly rects: Rect[] = [];

  add(minX: number, maxX: number, minZ: number, maxZ: number, h = Infinity) {
    this.rects.push({ minX, maxX, minZ, maxZ, h });
  }

  addCentered(x: number, z: number, w: number, d: number, h = Infinity) {
    this.add(x - w / 2, x + w / 2, z - d / 2, z + d / 2, h);
  }

  /** Pushes (x, z) out of every rect it overlaps. Mutates and returns pos. */
  resolve(pos: { x: number; z: number }, r: number) {
    for (const b of this.rects) {
      if (pos.x < b.minX - r || pos.x > b.maxX + r || pos.z < b.minZ - r || pos.z > b.maxZ + r) continue;
      const cx = Math.min(Math.max(pos.x, b.minX), b.maxX);
      const cz = Math.min(Math.max(pos.z, b.minZ), b.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        if (d < r) {
          pos.x += (dx / d) * (r - d);
          pos.z += (dz / d) * (r - d);
        }
      } else {
        // Centre is inside the rect: leave by the nearest edge.
        const exits = [pos.x - b.minX, b.maxX - pos.x, pos.z - b.minZ, b.maxZ - pos.z];
        const i = exits.indexOf(Math.min(...exits));
        if (i === 0) pos.x = b.minX - r;
        else if (i === 1) pos.x = b.maxX + r;
        else if (i === 2) pos.z = b.minZ - r;
        else pos.z = b.maxZ + r;
      }
    }
    return pos;
  }

  blocked(x: number, z: number, r: number) {
    return this.rects.some((b) => x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r);
  }

  /** True if a 3D point is inside any obstacle (used to keep the camera out of buildings). Poles and trunks don't count. */
  occludes(x: number, y: number, z: number, r: number, minHeight = 0) {
    return this.rects.some((b) => b.h > minHeight && (b.maxX - b.minX > 1.2 || b.maxZ - b.minZ > 1.2) && y < b.h + r && x > b.minX - r && x < b.maxX + r && z > b.minZ - r && z < b.maxZ + r);
  }
}
