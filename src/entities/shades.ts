import * as THREE from 'three';
import { MeshBuilder, limb } from '../world/builder';
import type { Materials } from '../world/materials';
import type { Human } from './humans';
import { at, pipe, skin } from './parts';

/** Wayfarer-style sunglasses, fitted to the wearer's own eyes: lenses just clear of the lashes, bridge on the nose, arms to the ears. */
export function shades(materials: Materials) {
  return (_head: THREE.Vector3, human: Human) => {
    const b = new MeshBuilder();
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const e = human.eyes();
    const x = (e.left.x + e.right.x) / 2;
    const y = (e.left.y + e.right.y) / 2 - 0.0015;
    const z = e.front + 0.0125;
    const half = (e.left.x - e.right.x) / 2;
    const black = '#101114';
    for (const s of [-1, 1]) {
      const m = at(x + s * (half + 0.0005), y, z, 0.07, s * 0.12);
      // Rounded trapezoid, wider at the brow.
      const edge = (t: number, k: number) => {
        const a = t * Math.PI * 2;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const px = Math.sign(c) * Math.abs(c) ** 0.55 * 0.0258 * k * (1 + n * 0.1);
        return V(px, Math.sign(n) * Math.abs(n) ** 0.6 * 0.0195 * k, -(px * px) * 4);
      };
      b.add(skin(28, 3, (u, v) => edge(u, v)), '#1c2430', 'window', m).add(skin(28, 3, (u, v) => edge(u, v).add(V(0, 0, -0.001)), true), '#1c2430', 'window', m);
      const ring = Array.from({ length: 24 }, (_, i) => edge(i / 24, 1.03).applyMatrix4(m));
      pipe(b, ring, 0.0024, black, 'paint', { closed: true, seg: 6, steps: 2 });
      // Arms hug the temples and drop behind the ears.
      const hinge = V(x + s * (half + 0.028), y + 0.0105, z - 0.006);
      const temple = V(x + s * (half + 0.0405), y + 0.008, z - 0.05);
      const ear = V(x + s * (half + 0.0425), y + 0.004, z - 0.1);
      b.add(limb(hinge, temple, 0.0024, 0.0022, 6), black, 'paint').add(limb(temple, ear, 0.0022, 0.002, 6), black, 'paint').add(limb(ear, V(ear.x - s * 0.002, ear.y - 0.022, ear.z - 0.016), 0.002, 0.0016, 6), black, 'paint');
    }
    pipe(b, [V(x - 0.0085, y + 0.0055, z - 0.001), V(x, y + 0.0085, z + 0.002), V(x + 0.0085, y + 0.0055, z - 0.001)], 0.0023, black, 'paint', { seg: 6 });
    return b.build(materials);
  };
}
