import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Materials, MatKey } from './materials';

/**
 * Collects coloured primitives and merges them into one mesh per material, so a
 * whole city costs a handful of draw calls. Colour lives in vertex colours.
 */
export class MeshBuilder {
  private parts = new Map<MatKey, THREE.BufferGeometry[]>();

  /**
   * `color` null keeps the geometry's own colour attribute. `shade` = [bottom, top] darkens
   * towards the base of the piece (a cheap ambient-occlusion wash for walls and trunks).
   */
  add(
    geo: THREE.BufferGeometry,
    color: THREE.ColorRepresentation | null,
    key: MatKey = 'flat',
    matrix?: THREE.Matrix4,
    shade?: [number, number],
  ): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (matrix) g.applyMatrix4(matrix);

    const n = g.attributes.position.count;
    if (color !== null || !g.attributes.color) {
      const c = new THREE.Color(color ?? '#ffffff');
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    if (shade) {
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      const pos = g.attributes.position;
      const col = g.attributes.color as THREE.BufferAttribute;
      const span = Math.max(1e-6, max.y - min.y);
      for (let i = 0; i < n; i++) {
        const k = THREE.MathUtils.lerp(shade[0], shade[1], (pos.getY(i) - min.y) / span);
        col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
      }
    }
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
      mesh.castShadow = shadows && !(materials[key] as THREE.Material).transparent;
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
export function tileBoxUV(g: THREE.BufferGeometry, w: number, h: number, d: number, bay = 3, floor = 3, atlas?: Atlas): THREE.BufferGeometry {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const variants = atlas?.variants ?? 1;
  const offset = (atlas?.offset ?? 0) / variants;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z; 4 vertices each.
  const spans: Array<[number, number] | null> = [[d, h], [d, h], null, null, [w, h], [w, h]];
  spans.forEach((span, face) => {
    for (let v = face * 4; v < face * 4 + 4; v++) {
      if (!span) uv.setXY(v, 0.01, 0.01);
      else uv.setXY(v, offset + (uv.getX(v) * Math.max(1, Math.round(span[0] / bay))) / variants, uv.getY(v) * Math.max(1, Math.round(span[1] / floor)));
    }
  });
  uv.needsUpdate = true;
  return g;
}

/**
 * A texture holding `variants` bays side by side (e.g. four different windows). Each bay
 * of a face then shows the next variant; `offset` (in bays) shifts where the run starts.
 */
export interface Atlas {
  variants: number;
  offset?: number;
}

/** A textured box with tiled UVs, base at y. */
export function tiledBoxAt(w: number, h: number, d: number, x: number, y: number, z: number, bay = 3, floor = 3, ry = 0, atlas?: Atlas) {
  const g = tileBoxUV(new THREE.BoxGeometry(w, h, d), w, h, d, bay, floor, atlas);
  g.translate(0, h / 2, 0);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

export function cylAt(rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 8, open = false): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  g.translate(x, y + h / 2, z);
  return g;
}

/**
 * Box-projected UVs in world metres (one texture repeat per `tile` metres) for ground
 * textures such as paving and asphalt. Call after the geometry is in place.
 */
export function worldUV(g: THREE.BufferGeometry, tile: number): THREE.BufferGeometry {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const ax = Math.abs(nor.getX(i));
    const ay = Math.abs(nor.getY(i));
    const az = Math.abs(nor.getZ(i));
    const x = pos.getX(i) / tile;
    const y = pos.getY(i) / tile;
    const z = pos.getZ(i) / tile;
    if (ay >= ax && ay >= az) uv.setXY(i, x, -z);
    else if (ax >= az) uv.setXY(i, z, y);
    else uv.setXY(i, x, y);
  }
  uv.needsUpdate = true;
  return g;
}

/** Box whose +z face shows one cell (u0,v0)-(u1,v1) of an atlas; other faces show the cell's corner. */
export function atlasBoxAt(w: number, h: number, d: number, x: number, y: number, z: number, ry: number, cell: [number, number, number, number]) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const [u0, v0, u1, v1] = cell;
  for (let v = 0; v < uv.count; v++) {
    if (v >= 16 && v < 20) uv.setXY(v, u0 + uv.getX(v) * (u1 - u0), v0 + uv.getY(v) * (v1 - v0));
    else uv.setXY(v, u0 + 0.002, v0 + 0.002);
  }
  g.translate(0, h / 2, 0);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

/** A cylinder from point a to point b (for branches). */
export function limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, seg = 6): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(rb, ra, len, seg, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** A smooth skin over elliptical rings [z, y, half width, half height]; `square` < 1 makes them boxier. */
export function loft(rings: Array<[z: number, y: number, rx: number, ry: number]>, seg = 18, square = 0.75): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [z, y, rx, ry] of rings) {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(Math.sign(c) * Math.abs(c) ** square * rx, y + Math.sign(s) * Math.abs(s) ** square * ry, z);
    }
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < seg; i++) {
      const p = r * seg + i;
      const q = r * seg + ((i + 1) % seg);
      idx.push(p, q, p + seg, q, q + seg, p + seg);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
