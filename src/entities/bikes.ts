import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshBuilder } from '../world/builder';
import type { DecalName, MatKey } from '../world/materials';
import { at, decal } from './parts';
import type { Seat } from './seat';
import type { Design } from './vehicles';

/**
 * Two-wheelers modelled in Blender from measured side, front and rear views (scripts/vehicles/). Each file holds the body, everything
 * that turns with the handlebars, and the two wheels, near and light for the distance; meshes are named "group.material".
 */
export type BikeId = 'activa' | 'dio' | 'splendor' | 'fz';
export type Group = 'body' | 'steer' | 'front' | 'rear';
export interface Piece {
  group: Group;
  key: MatKey;
  far: boolean;
  geometry: THREE.BufferGeometry;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const files = new Map<BikeId, Piece[]>();

export async function loadBikes() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all((['activa', 'dio', 'splendor', 'fz'] as const).map(async (id) => {
    const { scene } = await loader.loadAsync(`${import.meta.env.BASE_URL}models/vehicles/${id}.glb`);
    scene.updateMatrixWorld(true);
    const out: Piece[] = [];
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // Names lose their dots on loading: "body.paint_far" arrives as "bodypaint_far".
      const name = (/^(body|steer|front|rear)/.test(m.name) ? m.name : m.parent!.name).replace(/\./g, '');
      const [, group, mat, far] = /^(body|steer|front|rear)([a-z]+?)(_far)?(?:_\d+)?$/.exec(name)!;
      const g = new THREE.BufferGeometry();
      const src = m.geometry;
      const n = src.attributes.position.count;
      // Unpack the compressed numbers; instancing needs plain ones.
      for (const [k, size] of [['position', 3], ['normal', 3], ['color', 3]] as const) {
        const a = new Float32Array(n * size);
        const from = src.attributes[k];
        // Black plastic is never quite black out of doors.
        const lift = k === 'color' && mat !== 'paint' && mat !== 'rubber' ? 0.012 : 0;
        for (let i = 0; i < n; i++) a.set([from.getX(i) + lift, from.getY(i) + lift, from.getZ(i) + lift], i * 3);
        g.setAttribute(k, new THREE.BufferAttribute(a, size));
      }
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      g.setIndex(src.index);
      g.applyMatrix4(m.matrixWorld);
      out.push({ group: group as Group, key: (mat === 'seat' ? 'smooth' : mat) as MatKey, far: !!far, geometry: g });
    });
    files.set(id, out);
  }));
}

function plate(b: MeshBuilder, y: number, z: number, w: number, tilt: number) {
  decal(b, 'plateWhite', w, w * 0.32, at(0, y, z, tilt, z < 0 ? Math.PI : 0));
}

function name(b: MeshBuilder, n: DecalName, w: number, x: number, y: number, z: number, tilt = 0, lean = 0) {
  for (const s of [-1, 1]) decal(b, n, w, w / 3, new THREE.Matrix4().makeTranslation(s * x, y, z).multiply(new THREE.Matrix4().makeRotationY((s * Math.PI) / 2)).multiply(new THREE.Matrix4().makeRotationZ(s * tilt)).multiply(new THREE.Matrix4().makeRotationX(-lean)));
}

interface Spec {
  id: BikeId;
  length: number;
  colors: string[];
  /** Axles: z and radius, front then rear; tyre widths. */
  axles: [number, number, number, number];
  /** Steering axis: a point on it, and its lean back from upright in radians. */
  head: [number, number, number];
  seats: Seat[];
  extras: (b: MeshBuilder) => void;
}

const build = (s: Spec): Design => {
  const body = new MeshBuilder();
  s.extras(body);
  const [fz, fr, rz, rr] = s.axles;
  return {
    body, tint: new MeshBuilder(), length: s.length, colors: s.colors, seats: s.seats, pieces: files.get(s.id) ?? [],
    wheels: [{ at: V(0, fr, fz), r: fr, w: 1, steers: true }, { at: V(0, rr, rz), r: rr, w: 1 }],
    head: { at: V(0, s.head[0], s.head[1]), lean: s.head[2] },
  };
};

export const activa = () => build({
  id: 'activa', length: 1.833, axles: [0.63, 0.233, -0.63, 0.226], head: [0.86, 0.3, 0.46],
  colors: ['#123a7a', '#7d1f26', '#e9ebec', '#26292d', '#5a6066', '#9a9ea1'],
  seats: [
    { hips: V(0, 0.9, -0.2), lean: 0.05, feet: [V(0.1, 0.395, 0.13), V(-0.1, 0.395, 0.13)], hands: [V(0.285, 0.985, 0.135), V(-0.285, 0.985, 0.135)], grip: 0.85, spread: 0.22 },
    { hips: V(0, 0.95, -0.54), lean: 0.1, feet: [V(0.21, 0.4, -0.27), V(-0.21, 0.4, -0.27)], hands: null, spread: 0.5, look: -0.2 },
  ],
  extras: (b) => {
    plate(b, 0.365, -0.945, 0.2, 0.52);
    name(b, 'activa', 0.17, 0.2105, 0.555, -0.6, 0.1, 0.12);
  },
});

export const dio = () => build({
  id: 'dio', length: 1.83, axles: [0.63, 0.233, -0.63, 0.226], head: [0.86, 0.3, 0.46],
  colors: ['#c4531f', '#a9acae', '#24508f', '#a31f1c', '#2a2d31', '#d9a51f'],
  seats: [
    { hips: V(0, 0.893, -0.2), lean: 0.08, feet: [V(0.105, 0.4, 0.14), V(-0.105, 0.4, 0.14)], hands: [V(0.285, 0.985, 0.13), V(-0.285, 0.985, 0.13)], grip: 0.85, spread: 0.22 },
    { hips: V(0, 0.945, -0.55), lean: 0.12, feet: [V(0.215, 0.4, -0.28), V(-0.215, 0.4, -0.28)], hands: null, spread: 0.5, look: -0.2 },
  ],
  extras: (b) => {
    plate(b, 0.39, -0.955, 0.2, 0.5);
    name(b, 'dio', 0.12, 0.2075, 0.62, -0.6, 0.12, 0.2);
  },
});

export const splendor = () => build({
  id: 'splendor', length: 2.0, axles: [0.618, 0.3, -0.618, 0.3], head: [0.8, 0.36, 0.48],
  colors: ['#17181a', '#17181a', '#17181a', '#3a3d42', '#5b1418', '#1b2c4e'],
  seats: [
    { hips: V(0, 0.905, -0.3), lean: 0.1, feet: [V(0.2, 0.37, -0.12), V(-0.2, 0.37, -0.12)], hands: [V(0.3, 1.035, 0.195), V(-0.3, 1.035, 0.195)], grip: 0.85, spread: 0.45 },
    { hips: V(0, 0.95, -0.65), lean: 0.08, feet: [V(0.19, 0.45, -0.47), V(-0.19, 0.45, -0.47)], hands: null, spread: 0.55, look: -0.25 },
  ],
  extras: (b) => {
    plate(b, 0.52, -1.0, 0.18, 0.4);
    plate(b, 0.71, 0.545, 0.17, 0);
    name(b, 'splendor', 0.17, 0.1325, 0.565, -0.28, 0.06);
  },
});

export const fz = () => build({
  id: 'fz', length: 1.99, axles: [0.665, 0.297, -0.665, 0.3], head: [0.9, 0.39, 0.43],
  colors: ['#c9cccd', '#26282b', '#26282b', '#33405a', '#5f6b4f', '#7c1d1a'],
  seats: [
    { hips: V(0, 0.94, -0.26), lean: 0.24, feet: [V(0.215, 0.46, -0.25), V(-0.215, 0.46, -0.25)], hands: [V(0.325, 1.075, 0.235), V(-0.325, 1.075, 0.235)], grip: 0.85, spread: 0.4 },
    { hips: V(0, 1.02, -0.6), lean: 0.16, feet: [V(0.2, 0.57, -0.47), V(-0.2, 0.57, -0.47)], hands: null, spread: 0.55, look: -0.25 },
  ],
  extras: (b) => {
    plate(b, 0.6, -0.905, 0.2, 0.42);
    name(b, 'fz', 0.09, 0.187, 0.9, 0.12, 0.05, 0.25);
  },
});
