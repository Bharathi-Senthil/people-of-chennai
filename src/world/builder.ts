import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Materials, MatKey } from './materials';

/**
 * Collects coloured primitives and merges them into one mesh per material, so a
 * whole city costs a handful of draw calls. Colour lives in vertex colours.
 */
export class MeshBuilder {
  private parts = new Map<MatKey, THREE.BufferGeometry[]>();

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, key: MatKey = 'flat', matrix?: THREE.Matrix4): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (matrix) g.applyMatrix4(matrix);

    const n = g.attributes.position.count;
    const c = new THREE.Color(color);
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    for (const name of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    }

    let list = this.parts.get(key);
    if (!list) this.parts.set(key, (list = []));
    list.push(g);
    return this;
  }

  build(materials: Materials, { shadows = true } = {}): THREE.Group {
    const group = new THREE.Group();
    for (const [key, list] of this.parts) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.name = key;
      group.add(mesh);
    }
    this.parts.clear();
    return group;
  }
}

/** Box whose base sits at y (not centred), optionally rotated about Y. */
export function boxAt(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

/**
 * Scales box UVs so a tiling texture repeats once per `bay` metres horizontally
 * and once per `floor` metres vertically. Top/bottom faces map to a plain texel.
 * Must be called on a fresh (indexed) BoxGeometry before translation matters.
 */
export function tileBoxUV(g: THREE.BufferGeometry, w: number, h: number, d: number, bay = 3, floor = 3): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z; 4 vertices each.
  const spans: Array<[number, number] | null> = [[d, h], [d, h], null, null, [w, h], [w, h]];
  spans.forEach((span, face) => {
    for (let v = face * 4; v < face * 4 + 4; v++) {
      if (!span) uv.setXY(v, 0.01, 0.01);
      else uv.setXY(v, uv.getX(v) * Math.max(1, Math.round(span[0] / bay)), uv.getY(v) * Math.max(1, Math.round(span[1] / floor)));
    }
  });
  uv.needsUpdate = true;
  return g;
}

/** A textured box with tiled UVs, base at y. */
export function tiledBoxAt(w: number, h: number, d: number, x: number, y: number, z: number, bay = 3, floor = 3, ry = 0) {
  const g = tileBoxUV(new THREE.BoxGeometry(w, h, d), w, h, d, bay, floor);
  g.translate(0, h / 2, 0);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

export function cylAt(rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 8): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y + h / 2, z);
  return g;
}
