import * as THREE from 'three';
import { MeshBuilder, limb } from '../world/builder';
import type { Materials } from '../world/materials';
import { at, pipe, skin } from './parts';

/** Wayfarer-style sunglasses for a head whose bone (base of the skull) is at `head`; faces +z. */
export function shades(materials: Materials) {
  return (head: THREE.Vector3) => {
    const b = new MeshBuilder();
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const [x, y, z] = [head.x, head.y + 0.034, head.z + 0.117];
    const black = '#101114';
    for (const s of [-1, 1]) {
      const m = at(x + s * 0.0335, y, z, 0.05, s * 0.13);
      // Rounded trapezoid, wider at the brow.
      const edge = (t: number, k: number) => {
        const a = t * Math.PI * 2;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const px = Math.sign(c) * Math.abs(c) ** 0.55 * 0.0265 * k * (1 + n * 0.09);
        return V(px, Math.sign(n) * Math.abs(n) ** 0.6 * 0.0205 * k, -(px * px) * 3);
      };
      b.add(skin(28, 3, (u, v) => edge(u, v)), '#1c2430', 'window', m).add(skin(28, 3, (u, v) => edge(u, v).add(V(0, 0, -0.001)), true), '#1c2430', 'window', m);
      const ring = Array.from({ length: 24 }, (_, i) => edge(i / 24, 1.03).applyMatrix4(m));
      pipe(b, ring, 0.0026, black, 'paint', { closed: true, seg: 6, steps: 2 });
      b.add(limb(V(x + s * 0.061, y + 0.012, z - 0.004), V(x + s * 0.077, y + 0.01, z - 0.1), 0.0028, 0.0024, 6), black, 'paint');
      b.add(limb(V(x + s * 0.077, y + 0.01, z - 0.1), V(x + s * 0.077, y - 0.012, z - 0.125), 0.0024, 0.002, 6), black, 'paint');
    }
    pipe(b, [V(x - 0.008, y + 0.006, z + 0.001), V(x, y + 0.0095, z + 0.004), V(x + 0.008, y + 0.006, z + 0.001)], 0.0025, black, 'paint', { seg: 6 });
    return b.build(materials);
  };
}
