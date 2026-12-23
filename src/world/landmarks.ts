import * as THREE from 'three';
import { COLORS } from '../config';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt, limb, tiledBoxAt } from './builder';
import type { Colliders } from './colliders';
import type { Geo, Landmark } from './geo';
import type { MatKey, Materials } from './materials';
import { addPalm, addShrub } from './nature';

/**
 * Chennai's landmarks, modelled by us and set on their real footprints: position, size and bearing
 * come from the map (scripts/map/landmarks.json says which outline belongs to which place).
 */

const GRANITE = '#BFAE93';
const GRANITE_DARK = '#9E8E76';
const WHITE = '#F3EFE4';
const BRICK = '#A8503A';
const STONE = '#D9C7A2';

/** Adds geometry in a landmark's own frame: +z towards its front, x across, y up. */
export class Site {
  readonly m = new THREE.Matrix4();
  /** Width across the front and depth. */
  readonly w: number;
  readonly d: number;
  readonly rng: Rng;
  constructor(readonly b: MeshBuilder, readonly col: Colliders, readonly mark: Landmark, front: [number, number], end = false) {
    const a = mark.angle ?? 0;
    // Bearing of the axis that points out of the front: across the long side, or along it for a church.
    let t = end ? a : a + Math.PI / 2;
    if (Math.cos(t) * front[0] + Math.sin(t) * front[1] < 0) t += Math.PI;
    this.m.makeRotationY(Math.PI / 2 - t).setPosition(mark.x, 0.02, mark.z);
    this.w = (end ? mark.short : mark.long) ?? mark.size ?? 20;
    this.d = (end ? mark.long : mark.short) ?? mark.size ?? 20;
    this.rng = new Rng(Math.round(Math.abs(mark.x * 7 + mark.z)));
  }

  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation | null, key: MatKey = 'flat', m?: THREE.Matrix4, shade?: [number, number]) {
    this.b.add(g, color, key, m ? this.m.clone().multiply(m) : this.m, shade);
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, key: MatKey = 'flat', shade?: [number, number]) {
    return this.add(boxAt(w, h, d, x, y, z), color, key, undefined, shade);
  }

  /** Something you can walk into: a box in the site's frame. */
  solid(w: number, d: number, x: number, z: number, h: number) {
    const p = new Float32Array(8);
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz], i) => {
      const v = new THREE.Vector3(x + (sx * w) / 2, 0, z + (sz * d) / 2).applyMatrix4(this.m);
      p[i * 2] = v.x;
      p[i * 2 + 1] = v.z;
    });
    this.col.addShape(p, h);
    return this;
  }

  /** The whole real outline as something solid. */
  outline(h: number) {
    this.col.addShape(new Float32Array(this.mark.shape!.flatMap(([x, z]) => [this.mark.x + x, this.mark.z + z])), h);
    return this;
  }

  /** Bulbous or half-round dome with ribs, drum and finial. */
  dome(x: number, y: number, z: number, r: number, color: string, { onion = 0, drum = 0.35, ribs = 0, trim = WHITE, gold = '#d9a93a' } = {}) {
    const s = 26;
    this.add(cylAt(r * 1.02, r * 1.06, r * drum, x, y, z, s), trim, 'smooth');
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const a = (t * Math.PI) / 2;
      const bulge = 1 + onion * Math.sin(t * Math.PI) * 0.45;
      pts.push(new THREE.Vector2(Math.max(0.001, Math.cos(a) ** (1 + onion * 0.35) * r * bulge), Math.sin(a) * r * (1 + onion * 0.45)));
    }
    this.add(new THREE.LatheGeometry(pts, s).translate(x, y + r * drum, z), color, 'smooth');
    for (let i = 0; i < ribs; i++) {
      const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x + 0.03, p.y, 0))), 14, r * 0.022, 5);
      this.add(g.rotateY((i / ribs) * Math.PI * 2).translate(x, y + r * drum, z), trim, 'smooth');
    }
    const top = y + r * drum + r * (1 + onion * 0.45);
    this.add(new THREE.LatheGeometry([[0, 0], [0.12, 0], [0.05, 0.12], [0.14, 0.26], [0.04, 0.42], [0, 0.85]].map(([a, b]) => new THREE.Vector2(a * r, b * r)), 12).translate(x, top - r * 0.03, z), gold, 'chrome');
    return this;
  }

  /** Small domed kiosk on columns. */
  chhatri(x: number, y: number, z: number, r: number, stone: string, dome: string, onion = 0.6) {
    this.add(cylAt(r * 1.15, r * 1.2, r * 0.25, x, y, z, 12), stone, 'smooth');
    for (let i = 0; i < 6; i++) this.add(cylAt(r * 0.1, r * 0.12, r * 1.35, x + Math.cos((i / 6) * 6.283) * r * 0.9, y + r * 0.25, z + Math.sin((i / 6) * 6.283) * r * 0.9, 8), stone, 'smooth');
    this.add(cylAt(r * 1.25, r * 1.1, r * 0.16, x, y + r * 1.6, z, 16), stone, 'smooth');
    return this.dome(x, y + r * 1.76, z, r * 0.92, dome, { onion, drum: 0.12, trim: stone });
  }

  /** Four round clock faces near the top of a square tower. */
  clock(x: number, y: number, z: number, half: number, r: number) {
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Matrix4().makeTranslation(x, y, z).multiply(new THREE.Matrix4().makeRotationY((i * Math.PI) / 2)).multiply(new THREE.Matrix4().makeTranslation(0, 0, half));
      this.add(new THREE.CylinderGeometry(r * 1.12, r * 1.12, 0.16, 28).rotateX(Math.PI / 2), '#3a3128', 'smooth', m);
      this.add(new THREE.CylinderGeometry(r, r, 0.2, 28).rotateX(Math.PI / 2), '#f6f1e2', 'smooth', m);
      for (let k = 0; k < 12; k++) this.add(new THREE.BoxGeometry(r * 0.06, r * 0.16, 0.03).translate(0, r * 0.82, 0.12).rotateZ((k * Math.PI) / 6), '#1b1815', 'smooth', m);
      this.add(new THREE.BoxGeometry(r * 0.09, r * 0.55, 0.03).translate(0, r * 0.24, 0.13).rotateZ(-1.05), '#1b1815', 'smooth', m);
      this.add(new THREE.BoxGeometry(r * 0.06, r * 0.75, 0.03).translate(0, r * 0.34, 0.14).rotateZ(-5.2), '#1b1815', 'smooth', m);
    }
    return this;
  }

  /** Gabled roof along z. */
  gable(w: number, h: number, d: number, x: number, y: number, z: number, color: string, key: MatKey = 'roofTiles') {
    const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
    return this.add(new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(x, y, z - d / 2), color, key);
  }

  /** Gabled roof along x. */
  ridge(len: number, w: number, h: number, y: number, color: string, z = 0) {
    const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
    return this.add(new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).translate(-z, y, -len / 2).rotateY(Math.PI / 2), color, 'roofTiles');
  }

  /** The outermost corners of the real outline, pulled `inset` metres in, in the site's frame. */
  corners(n: number, apart: number, inset: number) {
    const far = this.mark.shape!.map(([x, z]) => ({ x, z, r: Math.hypot(x, z) })).sort((p, q) => q.r - p.r);
    const chosen: typeof far = [];
    for (const p of far) if (chosen.length < n && chosen.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > apart)) chosen.push(p);
    const back = this.m.clone().invert();
    return chosen.map((p) => {
      const k = 1 - inset / p.r;
      const v = new THREE.Vector3(this.mark.x + p.x * k, 0, this.mark.z + p.z * k).applyMatrix4(back);
      return { x: v.x, z: v.z };
    });
  }

  spire(x: number, y: number, z: number, r: number, h: number, color: string, seg = 8) {
    this.add(new THREE.CylinderGeometry(0.02, r, h, seg).translate(x, y + h / 2, z), color);
    this.box(0.12, 1.5, 0.12, x, y + h - 0.2, z, '#d9a93a', 'chrome').box(0.8, 0.12, 0.12, x, y + h + 0.7, z, '#d9a93a', 'chrome');
    return this;
  }
}

/** Point of an arch outline: round, or pointed for Gothic. Panel 1 wide, 1 + rise tall, feet at y = 0. */
export function archShape(w: number, h: number, pointed: boolean, cusps = false) {
  const s = new THREE.Shape();
  const r = w / 2;
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h - r);
  const n = 12;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const a = t * Math.PI;
    let x = Math.cos(a) * r;
    let y = Math.sin(a) * r;
    if (pointed) y *= 1.25 + 0.2 * (1 - Math.abs(Math.cos(a)));
    if (cusps) {
      const k = 1 - 0.1 * Math.abs(Math.sin(a * 4.5));
      x *= k;
      y *= k;
    }
    s.lineTo(x, h - r + y);
  }
  s.closePath();
  return s;
}

interface Civic {
  h: number;
  floors: number;
  wall: string;
  trim: string;
  pointed?: boolean;
  cusps?: boolean;
  bay?: number;
  roof?: string;
  key?: MatKey;
  glass?: string;
  crenels?: boolean;
}

/** Raises the real outline as a grand building: arched bays on every side, string courses, cornice and parapet. */
function civic(s: Site, o: Civic, shape = s.mark.shape!) {
  const { b, mark } = s;
  const pts = shape.map(([x, z]) => new THREE.Vector2(mark.x + x, mark.z + z));
  if (THREE.ShapeUtils.area(pts) < 0) pts.reverse();
  const top = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.y)));
  b.add(new THREE.ShapeGeometry(top).rotateX(-Math.PI / 2).translate(0, o.h, 0), o.roof ?? '#b9a48c', 'roof');
  const fh = o.h / o.floors;
  const dark = o.glass ?? '#2a2f33';
  const ring = (w: number, h: number) => {
    const outer = archShape(w + 0.5, h + 0.28, !!o.pointed, o.cusps);
    outer.holes.push(archShape(w, h, !!o.pointed, o.cusps));
    return new THREE.ExtrudeGeometry(outer, { depth: 0.22, bevelEnabled: false, curveSegments: 1 });
  };
  const cache = new Map<string, [THREE.BufferGeometry, THREE.BufferGeometry]>();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const len = p.distanceTo(q);
    if (len < 0.4) continue;
    const ex = (q.x - p.x) / len;
    const ez = (q.y - p.y) / len;
    // Local frame of the wall: x from q to p, z outwards.
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(-ex, 0, -ez), new THREE.Vector3(0, 1, 0), new THREE.Vector3(ez, 0, -ex)).setPosition((p.x + q.x) / 2, 0, (p.y + q.y) / 2);
    b.add(new THREE.PlaneGeometry(len, o.h).translate(0, o.h / 2, 0), o.wall, o.key ?? 'flat', m, [0.82, 1]);
    b.add(boxAt(len + 0.1, 0.9, 0.3, 0, 0, 0.05), o.trim, 'concrete', m);
    for (let f = 1; f <= o.floors; f++) b.add(boxAt(len + 0.2, f === o.floors ? 0.5 : 0.28, f === o.floors ? 0.9 : 0.5, 0, f * fh - (f === o.floors ? 0.5 : 0.14), 0), o.trim, 'flat', m);
    b.add(boxAt(len, 1.0, 0.3, 0, o.h, -0.15), o.wall, 'flat', m);
    if (o.crenels) for (let x = -len / 2 + 0.6; x < len / 2; x += 1.5) b.add(boxAt(0.75, 0.55, 0.32, x, o.h + 1, -0.15), o.trim, 'flat', m);
    else b.add(boxAt(len + 0.1, 0.12, 0.42, 0, o.h + 1, -0.15), o.trim, 'flat', m);
    if (len < 2.6) continue;
    const n = Math.max(1, Math.round(len / (o.bay ?? 4)));
    const bw = len / n;
    const w = Math.min(2.3, bw * 0.56);
    const k = `${w.toFixed(1)}`;
    const ah = fh - 1.5;
    if (!cache.has(k)) cache.set(k, [new THREE.ShapeGeometry(archShape(w, ah, !!o.pointed, o.cusps), 1), ring(w, ah)]);
    const [pane, frame] = cache.get(k)!;
    for (let j = 0; j <= n; j++) {
      const x = -len / 2 + j * bw;
      if (j > 0 && j < n) b.add(boxAt(0.42, o.h - 0.9, 0.22, x, 0.9, 0.1), o.trim, 'flat', m);
      if (j === n) continue;
      for (let f = 0; f < o.floors; f++) {
        const at = m.clone().multiply(new THREE.Matrix4().makeTranslation(x + bw / 2, f * fh + (f ? 0.45 : 0.95), 0.03));
        b.add(pane.clone(), dark, 'window', at);
        b.add(frame.clone(), o.trim, 'flat', at);
        b.add(new THREE.BoxGeometry(0.07, ah - 0.3, 0.05).translate(0, (ah - 0.3) / 2, 0.04), o.trim, 'flat', at);
        b.add(new THREE.BoxGeometry(w, 0.07, 0.05).translate(0, ah * 0.55, 0.04), o.trim, 'flat', at);
      }
    }
  }
  s.outline(o.h + 1);
}

/** Red-and-white temple stripes along a compound wall, in the site's frame. */
export function stripes(s: Site, x1: number, z1: number, x2: number, z2: number, h: number, t = 0.7) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const alongX = Math.abs(x2 - x1) > Math.abs(z2 - z1);
  const [w, d] = alongX ? [len + t, t] : [t, len - t];
  s.add(tiledBoxAt(w, h, d, (x1 + x2) / 2, 0, (z1 + z2) / 2, 1.2, h), '#d8d2c6', 'stripes', undefined, [0.72, 1]);
  s.box(w + 0.12, 0.2, d + 0.12, (x1 + x2) / 2, h, (z1 + z2) / 2, WHITE).solid(w, d, (x1 + x2) / 2, (z1 + z2) / 2, h);
}

/**
 * A small stucco deity about `h` tall: legs, waist, chest, arms, head and tall crown.
 * colors = [cloth, skin, gold]. With a builder it is added facing `dir` along x; without, the parts
 * are returned at the origin facing +z.
 */
function figure(b: MeshBuilder | null, x: number, y: number, z: number, dir: number, h: number, [cloth, skin, gold]: [string, string, string]) {
  const V = (a: number, c: number, d: number) => new THREE.Vector3(a * h, c * h, d * h);
  const ball = (a: number, c: number, d: number, rx: number, ry: number, rz: number) => new THREE.SphereGeometry(h, 8, 6).scale(rx, ry, rz).translate(a * h, c * h, d * h);
  const parts: Array<[THREE.BufferGeometry, string]> = [
    [limb(V(0.02, 0.4, 0), V(0.07, 0, 0.02), 0.085 * h, 0.05 * h, 7), cloth],
    [limb(V(-0.02, 0.4, 0), V(-0.09, 0, 0.02), 0.085 * h, 0.05 * h, 7), cloth],
    [ball(0, 0.42, 0, 0.12, 0.08, 0.09), cloth],
    [ball(0, 0.57, 0, 0.115, 0.13, 0.08), skin],
    [ball(0, 0.76, 0.01, 0.065, 0.075, 0.065), skin],
    [new THREE.ConeGeometry(0.065 * h, 0.2 * h, 8).translate(0, 0.92 * h, 0), gold],
    [limb(V(0.11, 0.63, 0), V(0.2, 0.5, 0.06), 0.034 * h, 0.028 * h, 6), skin],
    [limb(V(0.2, 0.5, 0.06), V(0.19, 0.68, 0.11), 0.028 * h, 0.022 * h, 6), skin],
    [limb(V(-0.11, 0.63, 0), V(-0.2, 0.5, 0.06), 0.034 * h, 0.028 * h, 6), skin],
    [limb(V(-0.2, 0.5, 0.06), V(-0.13, 0.42, 0.11), 0.028 * h, 0.022 * h, 6), skin],
  ];
  if (b) {
    const m = new THREE.Matrix4().makeRotationY(dir > 0 ? Math.PI / 2 : -Math.PI / 2).setPosition(x, y, z);
    for (const [g, c] of parts) b.add(g, c, 'smooth', m);
  }
  return parts;
}


/** Temple figures sculpted from real bodies (scripts/people/build_cast.py): corners one unit tall, each cloth, skin or gold. */
interface Statue {
  p: number[];
  n: number[];
  k: number[];
}
let statues: Statue[] = [];
export async function loadStatues() {
  statues = Object.values((await (await fetch(`${import.meta.env.BASE_URL}models/statues.json`)).json()) as Record<string, Statue>);
}

export function deity(which: number, h: number, colors: [string, string, string], shade: number, mirrored = false) {
  const s = statues[which % statues.length];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(s.n, 3));
  const c = colors.map((v) => new THREE.Color(v));
  const col = new Float32Array(s.k.length * 3);
  for (let i = 0; i < s.k.length; i++) {
    const a = c[s.k[i]];
    // Soot gathers low and in the folds.
    const q = shade * (0.72 + 0.28 * s.p[i * 3 + 1]) * (0.8 + 0.2 * Math.max(0, s.n[i * 3 + 2]));
    col.set([a.r * q, a.g * q, a.b * q], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (mirrored) {
    // The other way round; corners swap places so that faces still look outwards.
    for (const name of ['position', 'normal', 'color']) {
      const a = g.attributes[name].array;
      for (let t = 0; t < a.length; t += 9) for (let i = 0; i < 3; i++) [a[t + 3 + i], a[t + 6 + i]] = [a[t + 6 + i], a[t + 3 + i]];
      if (name !== 'color') for (let i = 0; i < a.length; i += 3) a[i] = -a[i];
    }
  }
  return g.scale(h, h, h);
}

/** Enamel paint after a few monsoons. */
const AGED = ['#a8523c', '#3f7a70', '#c39a4a', '#b9794f', '#6f8f63', '#93362f', '#456a86', '#d5cdb8', '#a86a78', '#5c7f94'];

/**
 * A gopuram about 24.5 m tall at scale 1, its long side along local x and its gate along z: granite base with niches,
 * seven painted storeys crowded with figures, barrel-vault crown with golden finials.
 */
export function gopuram(s: Site, x: number, z: number, scale: number, turn = 0) {
  const { rng } = s;
  const place = s.m.clone().multiply(new THREE.Matrix4().makeTranslation(x, 0, z)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2 + turn)).multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
  const b = {
    add(g: THREE.BufferGeometry, c: THREE.ColorRepresentation | null, key: MatKey = 'flat', m?: THREE.Matrix4, shade?: [number, number]) {
      s.b.add(g, c, key, m ? place.clone().multiply(m) : place, shade);
      return this;
    },
  } as unknown as MeshBuilder;
  const gx = 0;
  const cz = 0;
  const gw = 13; // along z
  const gd = 7; // along x
  const gap = 3.2;
  const pylon = (gw - gap) / 2;
  const baseH = 5.5;
  for (const s of [-1, 1]) {
    const pz = cz + s * (gap / 2 + pylon / 2);
    b.add(boxAt(gd, baseH, pylon, gx, 0, pz), GRANITE, 'concrete');
    b.add(boxAt(gd + 0.3, 0.5, pylon + 0.3, gx, 0, pz), GRANITE_DARK, 'concrete');
  }
  b.add(boxAt(gd - 0.06, 1.2, gap + 0.1, gx, baseH - 1.2, cz), GRANITE_DARK, 'concrete'); // lintel over the gate
  b.add(boxAt(gd + 0.4, 0.35, gw + 0.4, gx, baseH, cz), '#cfc6b0');

  // Pilasters and a string course give the granite base its rhythm.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const z = cz + s * (gap / 2 + 0.3 + k * ((pylon - 0.6) / 3));
      for (const f of [-1, 1]) {
        const x = gx + f * (gd / 2 + 0.07);
        b.add(boxAt(0.2, baseH - 1.15, 0.34, x, 0.5, z), GRANITE, 'concrete');
        b.add(boxAt(0.3, 0.22, 0.52, x, baseH - 0.65, z), GRANITE_DARK, 'concrete');
        if (k < 3) {
          // Niche with a stone figure between pilasters.
          const nz = z + (s * (pylon - 0.6)) / 6;
          b.add(boxAt(0.1, 1.9, 0.62, x - f * 0.05, 1.5, nz), '#4c4438', 'concrete');
          figure(b, x + f * 0.02, 1.6, nz, f, 1.05, ['#8f8069', '#8f8069', '#8f8069']);
        }
      }
    }
    for (const f of [-1, 1]) b.add(boxAt(0.18, 0.2, pylon - 0.04, gx + f * (gd / 2 + 0.08), baseH - 0.32, cz + s * (gap / 2 + pylon / 2)), GRANITE_DARK, 'concrete');
  }

  let y = baseH + 0.35;
  const tiers = 7;
  const P = AGED;
  for (let i = 0; i < tiers; i++) {
    // The outline curves in as it climbs, as Dravidian towers do.
    const k = (i / tiers) ** 0.9;
    const tw = THREE.MathUtils.lerp(gw - 0.6, 4.6, k);
    const td = THREE.MathUtils.lerp(gd - 0.4, 2.5, k);
    const th = THREE.MathUtils.lerp(2.45, 1.75, k);
    const wall = ['#b9c0ae', '#c9b894', '#a9b6bd', '#c7a88f', '#b8b996', '#bda3a4', '#aebcb5'][i];
    const trim = P[i % P.length];
    b.add(boxAt(td - 0.5, th, tw - 0.5, gx, y, cz), wall, 'flat', undefined, [1, 0.55]);
    // Mouldings: plinth, cornice (kapota) and a dentil row.
    b.add(boxAt(td + 0.12, 0.2, tw + 0.12, gx, y, cz), trim);
    b.add(boxAt(td - 0.1, 0.1, tw - 0.1, gx, y + 0.2, cz), '#cfc4a8');
    const top = y + th - 0.55;
    b.add(boxAt(td + 0.05, 0.12, tw + 0.05, gx, top, cz), '#cfc4a8');
    b.add(boxAt(td + 0.34, 0.14, tw + 0.34, gx, top + 0.12, cz), trim);
    b.add(boxAt(td + 0.1, 0.1, tw + 0.1, gx, top + 0.26, cz), P[(i + 3) % P.length]);
    const place = (along: number, side: 0 | 1 | 2 | 3, out: number): [number, number, number, number] =>
      // side 0/1: west/east faces (run along z); 2/3: north/south faces (run along x). Returns x, z, facing dx, dz.
      side < 2 ? [gx + (side ? 1 : -1) * (td / 2 + out), cz + along, side ? 1 : -1, 0] : [gx + along, cz + (side === 3 ? 1 : -1) * (tw / 2 + out), 0, side === 3 ? 1 : -1];
    for (const side of [0, 1, 2, 3] as const) {
      const len = side < 2 ? tw : td;
      const n = Math.max(3, Math.round(len / 0.72) | 1);
      for (let j = 0; j < n; j++) {
        const at = -len / 2 + (j + 0.5) * (len / n);
        const [x, z, dx, dz] = place(at, side, -0.14);
        const mid = j === (n - 1) / 2;
        const face = dx ? dx : dz;
        const yaw = dx ? (dx > 0 ? Math.PI / 2 : -Math.PI / 2) : dz > 0 ? 0 : Math.PI;
        if (mid) {
          // Doorway through every storey, with guardians either side.
          b.add(boxAt(0.62, th * 0.52, 0.3, x, y + 0.3, z, yaw), '#cfc4a8');
          b.add(boxAt(0.4, th * 0.44, 0.34, x, y + 0.3, z, yaw), '#2b211b');
        } else {
          const big = Math.abs(j - (n - 1) / 2) === 1; // guardians beside the door
          const f = deity(rng.int(0, 4), (th - 0.82) * (big ? 1.08 : rng.range(0.86, 1)), [P[rng.int(0, P.length - 1)], rng.pick(['#b98a62', '#57788f', '#66896c', '#c2a17c', '#b57f64', '#a9764f']), '#b8913c'], rng.range(0.85, 1.05), rng.chance(0.5));
          const m = new THREE.Matrix4().makeRotationY(yaw + rng.range(-0.15, 0.15)).setPosition(x, y + 0.3, z);
          b.add(f, null, 'statue', m);
          // The arched halo behind each.
          b.add(new THREE.TorusGeometry(0.25, 0.035, 5, 12, Math.PI).translate(0, th - 1.05, -0.12), P[(j + i) % P.length], 'smooth', m);
        }
        // Slim pilaster between figures.
        if (j) {
          const [px, pz] = place(-len / 2 + j * (len / n), side, -0.2);
          b.add(boxAt(0.1, th - 0.85, 0.12, px, y + 0.3, pz, yaw), face > 0 ? '#cfc4a8' : '#c8bb9c');
        }
      }
      // Parapet of little shrines: domes at the corners, barrel roofs between.
      const m = Math.max(3, Math.round(len / 1.25) | 1);
      for (let j = 0; j < m; j++) {
        if (side >= 2 && (j === 0 || j === m - 1)) continue; // corners belong to the long sides
        const [x, z] = place(-len / 2 + (j + 0.5) * (len / m), side, -0.22);
        const c = P[(i + j + side) % P.length];
        const c2 = P[(i + j * 3 + 5) % P.length];
        const s = Math.min(1, len / m / 1.1) * 0.92;
        b.add(boxAt(0.62 * s, 0.3, 0.62 * s, x, top + 0.36, z), c2);
        if (j === 0 || j === m - 1) {
          b.add(new THREE.SphereGeometry(0.33 * s, 12, 8).scale(1, 0.9, 1).translate(x, top + 0.82, z), c, 'smooth');
          b.add(new THREE.ConeGeometry(0.06, 0.28, 8).translate(x, top + 1.22, z), '#b8913c', 'chrome');
        } else {
          const roof = new THREE.CylinderGeometry(0.32 * s, 0.32 * s, 0.78 * s, 12, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2);
          if (side >= 2) roof.rotateY(Math.PI / 2);
          b.add(roof.translate(x, top + 0.62, z), c, 'smooth');
          const [ax, az, , ] = place(-len / 2 + (j + 0.5) * (len / m), side, 0.02);
          b.add(new THREE.TorusGeometry(0.17 * s, 0.05, 6, 12, Math.PI * 1.3).rotateZ(-Math.PI * 0.15), '#b8913c', 'smooth', new THREE.Matrix4().makeRotationY(side < 2 ? Math.PI / 2 : 0).setPosition(ax, top + 0.74, az));
          b.add(new THREE.ConeGeometry(0.045, 0.2, 6).translate(x, top + 1.02, z), '#b8913c', 'chrome');
        }
      }
    }
    y += th;
  }
  // Barrel-vault crown (sala) with horseshoe gables and golden kalasams.
  const crownLen = 5.0;
  b.add(boxAt(2.3, 0.9, crownLen - 0.5, gx, y - 0.1, cz), '#c9b894');
  b.add(boxAt(2.7, 0.16, crownLen - 0.1, gx, y + 0.8, cz), P[1]);
  const vault = new THREE.CylinderGeometry(1.35, 1.35, crownLen, 28, 1, false, 0, Math.PI);
  vault.rotateX(Math.PI / 2).rotateZ(Math.PI / 2); // axis along z, open side down
  b.add(vault.scale(1, 1.12, 1).translate(gx, y + 0.94, cz), '#94402f', 'smooth');
  for (let k = -5; k <= 5; k++) b.add(new THREE.TorusGeometry(1.37, 0.045, 6, 20, Math.PI).scale(1, 1.12, 1).translate(gx, y + 0.94, cz + k * 0.44), k % 2 ? '#b8913c' : '#3f7a70', 'smooth');
  for (const s of [-1, 1]) {
    const gz = cz + s * (crownLen / 2 + 0.03);
    b.add(new THREE.TorusGeometry(1.2, 0.2, 10, 26, Math.PI * 1.15).rotateZ(-Math.PI * 0.075).scale(1, 1.12, 1).translate(gx, y + 1.0, gz), '#b8913c', 'smooth');
    b.add(new THREE.CircleGeometry(1.05, 24).rotateY(s > 0 ? 0 : Math.PI).translate(gx, y + 1.35, gz + s * 0.02), '#3f7a70');
    const f = figure(null, 0, 0, 0, 1, 1.5, ['#b98a62', '#b98a62', '#b8913c']);
    for (const [g, c] of f) b.add(g, c, 'smooth', new THREE.Matrix4().makeRotationY(s > 0 ? 0 : Math.PI).setPosition(gx, y + 0.75, gz + s * 0.08));
  }
  for (let k = 0; k < 7; k++) {
    const z = cz - crownLen / 2 + 0.45 + k * ((crownLen - 0.9) / 6);
    const pot = new THREE.LatheGeometry([[0.0, 0], [0.13, 0], [0.09, 0.1], [0.2, 0.26], [0.19, 0.38], [0.07, 0.5], [0.1, 0.56], [0.05, 0.66], [0.0, 1.05]].map(([r, h]) => new THREE.Vector2(r, h)), 14);
    b.add(pot.translate(gx, y + 2.42, z), '#d9a93a', 'chrome');
  }

  // The gate stays open: only the two pylons are solid.
  for (const k of [-1, 1]) {
    const o = k * (gap / 2 + pylon / 2) * scale;
    const c = Math.cos(turn);
    const n = Math.sin(turn);
    s.solid(Math.abs(c) > 0.5 ? pylon * scale : gd * scale, Math.abs(c) > 0.5 ? gd * scale : pylon * scale, x + o * c, z - o * n, 24 * scale);
  }
}

/** Tower over a shrine: stepped square storeys and a rounded cap. */
export function vimana(s: Site, x: number, z: number, size: number, tiers: number, cap = '#d9a02e') {
  s.box(size, 4, size, x, 0, z, GRANITE, 'concrete').solid(size, size, x, z, 10);
  let y = 4;
  for (let i = 0; i < tiers; i++) {
    const w = size * (0.86 - (i * 0.55) / tiers);
    s.box(w, 1.5, w, x, y, z, i % 2 ? '#e8d3b0' : '#e9e6da').box(w + 0.4, 0.2, w + 0.4, x, y + 1.15, z, COLORS.gopuram[(i + 2) % 8]);
    const n = Math.max(3, 6 - i);
    for (let j = 0; j < n; j++) {
      const o = -w / 2 + (j + 0.5) * (w / n);
      for (const f of [-1, 1]) {
        s.add(new THREE.SphereGeometry(0.3, 10, 7).translate(x + o, y + 1.55, z + f * (w / 2 - 0.1)), COLORS.gopuram[(i + j) % 8], 'smooth');
        s.add(new THREE.SphereGeometry(0.3, 10, 7).translate(x + f * (w / 2 - 0.1), y + 1.55, z + o), COLORS.gopuram[(i + j + 3) % 8], 'smooth');
      }
    }
    y += 1.5;
  }
  s.dome(x, y, z, size * 0.2, cap, { drum: 0.3, onion: 0.3 });
}

/** Pillared hall with a flat granite roof. */
function mandapam(s: Site, x: number, z: number, w: number, d: number) {
  s.box(w + 0.8, 0.5, d + 0.8, x, 0, z, GRANITE, 'concrete').box(w + 1.6, 0.5, d + 1.6, x, 4.3, z, GRANITE_DARK, 'concrete').box(w + 0.6, 0.5, d + 0.6, x, 4.8, z, '#e9e6da');
  const nx = Math.max(2, Math.round(w / 3.4));
  const nz = Math.max(2, Math.round(d / 3.4));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    const px = x - w / 2 + (i * w) / nx;
    const pz = z - d / 2 + (j * d) / nz;
    s.box(0.5, 3.8, 0.5, px, 0.5, pz, GRANITE, 'concrete').box(0.9, 0.35, 0.9, px, 3.95, pz, GRANITE_DARK, 'concrete');
    s.solid(0.5, 0.5, px, pz, 3.4);
  }
}

interface Church {
  /** Tower height to the base of the spire, and spire height. */
  tower: number;
  spire: number;
  two?: boolean;
  wall?: string;
  roof?: string;
  portico?: boolean;
  nave?: number;
}

export function church(s: Site, o: Church) {
  const wall = o.wall ?? WHITE;
  const w = s.w * 0.62;
  const d = s.d;
  const h = o.nave ?? 11;
  const trim = '#fffdf6';
  s.box(w, h, d - 8, 0, 0, -3, wall, 'flat', [0.86, 1]).gable(w + 1.2, w * 0.42, d - 7, 0, h, -3, o.roof ?? '#a4553b').solid(w, d - 8, 0, -3, h + 3);
  // Transept.
  s.box(s.w, h * 0.92, w * 0.62, 0, 0, -d * 0.16, wall).solid(s.w, w * 0.62, 0, -d * 0.16, h);
  const cross = new THREE.Matrix4().makeRotationY(Math.PI / 2);
  s.add(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w * 0.34, 0), new THREE.Vector2(w * 0.34, 0), new THREE.Vector2(0, w * 0.3)]), { depth: s.w + 0.8, bevelEnabled: false }).translate(d * 0.16, h * 0.92, -s.w / 2 - 0.4), o.roof ?? '#a4553b', 'roofTiles', cross);
  // Pointed windows, buttresses and pinnacles down both sides.
  const n = Math.round((d - 12) / 5);
  const pane = new THREE.ShapeGeometry(archShape(1.5, h * 0.6, true), 1);
  for (let i = 0; i < n; i++) {
    const z = -d / 2 + 5 + (i * (d - 14)) / Math.max(1, n - 1);
    for (const k of [-1, 1]) {
      const m = new THREE.Matrix4().makeRotationY((k * Math.PI) / 2).setPosition((k * w) / 2 + k * 0.04, h * 0.2, z);
      if (Math.abs(z + d * 0.16) > w * 0.4) {
        s.add(pane.clone(), '#33506b', 'window', m);
        s.add(new THREE.BoxGeometry(0.08, h * 0.6, 0.06).translate(0, h * 0.3, 0.03), trim, 'flat', m);
      }
      s.box(0.7, h * 0.95, 0.7, k * (w / 2 + 0.3), 0, z + 2.3, trim).add(new THREE.ConeGeometry(0.42, 1.8, 4).rotateY(Math.PI / 4).translate(k * (w / 2 + 0.3), h * 0.95 + 0.9, z + 2.3), trim);
    }
  }
  const tw = o.two ? w * 0.34 : Math.min(9, w * 0.55);
  for (const x of o.two ? [-w / 2 + tw * 0.2, w / 2 - tw * 0.2] : [0]) {
    const z = d / 2 - tw / 2 - (o.portico ? 5 : 0.5);
    s.box(tw, o.tower, tw, x, 0, z, wall, 'flat', [0.88, 1]).solid(tw, tw, x, z, o.tower);
    for (const [y, k] of [[o.tower * 0.42, 1], [o.tower * 0.72, 0.8], [o.tower - 0.4, 1.1]] as const) s.box(tw + 0.7 * k, 0.45, tw + 0.7 * k, x, y, z, trim);
    const win = new THREE.ShapeGeometry(archShape(tw * 0.34, o.tower * 0.2, true), 1);
    for (let i = 0; i < 4; i++) {
      const r = new THREE.Matrix4().makeRotationY((i * Math.PI) / 2);
      const at = new THREE.Matrix4().makeTranslation(x, 0, z).multiply(r);
      for (const y of [o.tower * 0.48, o.tower * 0.76]) s.add(win.clone().translate(0, y, tw / 2 + 0.03), y > o.tower * 0.6 ? '#3a4148' : '#33506b', 'window', at);
      s.add(new THREE.BoxGeometry(0.9, 2.2, 0.9).translate(tw / 2, o.tower + 1.1, tw / 2), trim, 'flat', at);
      s.add(new THREE.ConeGeometry(0.7, 3.2, 4).rotateY(Math.PI / 4).translate(tw / 2, o.tower + 3.8, tw / 2), trim, 'flat', at);
    }
    s.spire(x, o.tower, z, tw * 0.5, o.spire, wall === WHITE ? '#e9e6dc' : trim);
  }
  // West front: rose window, door, portico.
  const f = d / 2 - (o.portico ? 5 : 0.4);
  s.add(new THREE.ShapeGeometry(archShape(2.8, o.portico ? 5 : Math.min(5, o.tower * 0.36 - 2.3), true), 1).translate(0, 0.2, f + 0.12), '#4a2f1f', 'window');
  if (o.portico) {
    s.box(w * 0.95, 0.6, 7, 0, 0, d / 2 - 2.6, trim, 'concrete').box(w, 1, 6.4, 0, 7.6, d / 2 - 2.6, trim).gable(w + 0.4, 2.8, 6.6, 0, 8.6, d / 2 - 2.6, trim, 'flat');
    for (let i = 0; i < 6; i++) s.add(cylAt(0.48, 0.55, 7, -w * 0.42 + (i * w * 0.84) / 5, 0.6, d / 2 - 0.2, 16), trim, 'smooth');
  } else s.add(new THREE.TorusGeometry(1.7, 0.2, 8, 28).translate(0, o.tower * 0.36, f + 0.15), trim, 'smooth').add(new THREE.CircleGeometry(1.6, 24).translate(0, o.tower * 0.36, f + 0.12), '#7a3f63', 'window');
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const E: [number, number] = [1, 0];
const W: [number, number] = [-1, 0];
const N: [number, number] = [0, -1];
const S: [number, number] = [0, 1];

/** Which way each place faces: where to stand to see it. */
export const FRONT: Record<string, [number, number]> = {
  kapali: E, tank: E, parthasarathy: E, santhome: W, lighthouse: E, cathedral: W, stmarys: W, velankanni: E, vivekananda: E, senate: E, chepaukpalace: E, ripon: S, victoriahall: S,
  central: S, egmore: S, highcourt: S, fort: E, napier: [0.6, 0.8], valluvar: E, lic: S, museum: S, annamemorial: W, mgrmemorial: W, labour: W, gandhi: W, warmemorial: N, schmidt: E, stadium: E,
  // Modern buildings, from their best-known side.
  ambattur: [0.9, 0.44], tidel: S, airport: [0.35, 0.94], olympia: [1, 0.12], wtc: [0.55, -0.83], dlf: [0.3, 1], tcs: [0.9, 0.45], veltech: [-0.35, 0.94],
};

const BUILD: Record<string, (b: MeshBuilder, c: Colliders, m: Landmark, geo: Geo) => void> = {
  /** Compound, great east gopuram, smaller west one towards the tank, shrines and halls. */
  kapali(b, c, m) {
    const s = new Site(b, c, m, E);
    const w = s.w / 2 - 2;
    const d = s.d / 2 - 2;
    s.box(s.w - 2, 0.12, s.d - 2, 0, 0, 0, '#cdbfa5', 'paving');
    gopuram(s, 0, d - 4, 1.52);
    gopuram(s, 0, -d + 3, 0.86);
    const g = 10.5;
    stripes(s, -w, d, -g, d, 3.6);
    stripes(s, g, d, w, d, 3.6);
    stripes(s, -w, -d, -6.2, -d, 3.6);
    stripes(s, 6.2, -d, w, -d, 3.6);
    stripes(s, -w, -d, -w, d, 3.6);
    stripes(s, w, -d, w, d, 3.6);
    vimana(s, 0, -8, 11, 4);
    vimana(s, 20, -10, 7.5, 3, '#c98f2e');
    vimana(s, -22, -16, 6, 2, '#c98f2e');
    mandapam(s, 0, 8, 14, 16);
    mandapam(s, 24, 14, 9, 18);
    mandapam(s, -25, 10, 8, 22);
    s.add(cylAt(0.16, 0.24, 13, 0, 0.1, 21, 16), '#D9A62E', 'chrome').solid(0.6, 0.6, 0, 21, 13);
  },
  /** Kapali theertham: stepped granite tank with a pavilion in the middle. */
  tank(b, c, m) {
    const s = new Site(b, c, m, E);
    const w = s.w / 2;
    const d = s.d / 2;
    for (let i = 0; i < 7; i++) {
      const o = i * 0.9;
      const h = 1.0 - i * 0.14;
      const col = i % 2 ? GRANITE : '#D8CBB2';
      for (const k of [-1, 1]) {
        s.box(s.w - o * 2, h, 0.9, 0, 0, k * (d - o - 0.45), col, 'concrete');
        s.box(0.9, h, s.d - o * 2 - 1.8, k * (w - o - 0.45), 0, 0, col, 'concrete');
      }
    }
    stripes(s, -w - 1, d + 1, w + 1, d + 1, 1.3, 0.5);
    stripes(s, -w - 1, -d - 1, w + 1, -d - 1, 1.3, 0.5);
    stripes(s, -w - 1, -d - 1, -w - 1, d + 1, 1.3, 0.5);
    stripes(s, w + 1, -d - 1, w + 1, d + 1, 1.3, 0.5);
    s.box(12, 0.9, 12, 0, 0, 0, GRANITE, 'concrete');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i % 3 === 0 || j % 3 === 0) s.box(0.45, 4, 0.45, -4.5 + i * 3, 0.9, -4.5 + j * 3, '#e9e6da', 'concrete');
    s.box(11, 0.5, 11, 0, 4.9, 0, GRANITE_DARK, 'concrete');
    for (let i = 0; i < 4; i++) s.box(8 - i * 1.8, 1.1, 8 - i * 1.8, 0, 5.4 + i * 1.1, 0, i % 2 ? '#e8d3b0' : '#e9e6da').box(8.4 - i * 1.8, 0.16, 8.4 - i * 1.8, 0, 6.3 + i * 1.1, 0, COLORS.gopuram[i]);
    s.dome(0, 9.8, 0, 1.3, '#d9a02e', { onion: 0.3 });
  },
  parthasarathy(b, c, m) {
    const s = new Site(b, c, m, E);
    s.box(56, 0.12, 60, 0, 0, 0, '#cdbfa5', 'paving');
    gopuram(s, 0, 26, 1.12);
    stripes(s, -27, 29, -7.8, 29, 3.2);
    stripes(s, 7.8, 29, 27, 29, 3.2);
    stripes(s, -27, -29, 27, -29, 3.2);
    stripes(s, -27, -29, -27, 29, 3.2);
    stripes(s, 27, -29, 27, 29, 3.2);
    vimana(s, 0, -12, 10, 4);
    vimana(s, 16, -14, 6, 2, '#c98f2e');
    mandapam(s, 0, 6, 16, 14);
  },
  /**
   * The lighthouse: a slim three-sided tower, five broad bands of red and white on the two faces towards the sea and plain
   * ochre behind, pierced lattice up the middle of each face, a railed gallery, and the light on its iron stand. A round
   * three-storey office leans against its foot. Corners are as mapped, relative to the outline's centre.
   */
  lighthouse(b, c, m) {
    const s = new Site(b, c, m, E);
    s.outline(5);
    const at = (x: number, z: number) => new THREE.Vector2(m.x - 0.55 + x, m.z + 0.7 - z);
    // Mapped triangle: west corner, east corner, north corner (metres east and north).
    const tri = [at(1.0, -0.2), at(9.6, 2.1), at(3.2, 8.4)];
    const mid = tri.reduce((a, p) => a.add(p), new THREE.Vector2()).divideScalar(3);
    const H = 41;
    for (let i = 0; i < 3; i++) {
      const p = tri[i];
      const q = tri[(i + 1) % 3];
      const len = p.distanceTo(q);
      const c0 = p.clone().add(q).divideScalar(2);
      let n = new THREE.Vector2(q.y - p.y, p.x - q.x).normalize();
      if (n.dot(c0.clone().sub(mid)) < 0) n = n.negate();
      const w = new THREE.Matrix4().makeBasis(new THREE.Vector3(n.y, 0, -n.x), new THREE.Vector3(0, 1, 0), new THREE.Vector3(n.x, 0, n.y)).setPosition(c0.x, 0, c0.y);
      const sea = n.x > -0.5; // the landward face is left plain
      for (let k = 0; k < 5; k++) {
        const [y0, y1] = [(H * k) / 5, (H * (k + 1)) / 5];
        const col = !sea ? '#d99a62' : k % 2 ? '#f3efe8' : '#a5161c';
        b.add(new THREE.PlaneGeometry(len + 0.02, y1 - y0).translate(0, (y0 + y1) / 2, 0), col, 'flat', w);
        if (!sea) continue;
        // Raised strips either side of the lattice.
        for (const x of [-0.95, 0.95]) b.add(boxAt(0.22, y1 - y0, 0.24, x, y0, 0.05), col, 'flat', w);
        for (let r = 0; r < 9; r++) for (const x of [-0.42, 0, 0.42]) {
          const y = y0 + 0.35 + (r * (y1 - y0 - 0.5)) / 9;
          b.add(boxAt(0.3, 0.55, 0.05, x, y, 0.03), '#2d2422', 'window', w);
          b.add(boxAt(0.05, 0.56, 0.06, x, y, 0.05), col, 'flat', w).add(boxAt(0.3, 0.05, 0.06, x, y + 0.25, 0.05), col, 'flat', w);
        }
      }
      // Corner posts.
      b.add(boxAt(0.5, H, 0.5, p.x, 0, p.y), sea ? '#efe6dc' : '#d99a62', 'flat');
      // Two galleries: the lower red and closed in with mesh, the upper white and open.
      for (const [y, out, h, col] of [[H, 1.5, 1.4, '#8f1a1d'], [H + 3.1, 1.9, 0.35, '#f1f1ee']] as const) {
        b.add(boxAt(len + out * 3.2, h, 0.35, 0, y, out), col, 'flat', w);
        for (let x = -len / 2 - out * 1.5; x <= len / 2 + out * 1.5; x += 1.05) b.add(boxAt(0.06, 1.15, 0.06, x, y + h, out), '#e8eaea', 'metal', w);
        for (const r of [0.4, 0.8, 1.15]) b.add(boxAt(len + out * 3.1, 0.05, 0.05, 0, y + h + r, out), '#e8eaea', 'metal', w);
      }
      b.add(boxAt(len, 3.1, 0.2, 0, H, -0.1), '#c9b8a6', 'flat', w).add(boxAt(len * 0.6, 1.4, 0.1, 0, H + 1.6, 0.05), '#26313a', 'window', w);
    }
    for (const [y, grow] of [[H + 0.02, 2.4], [H + 3.12, 2.9]]) {
      const g = tri.map((p) => p.clone().sub(mid).multiplyScalar(1 + grow / 4.6).add(mid));
      b.add(new THREE.ExtrudeGeometry(new THREE.Shape(g.map((p) => new THREE.Vector2(p.x, -p.y))), { depth: 0.3, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y, 0), '#d9d3c8', 'concrete');
    }
    // The light: an iron stand narrowing to the lantern, with the radar bar on top.
    const top = H + 3.4;
    const P = (r: number, a: number, y: number) => new THREE.Vector3(mid.x + Math.cos(a) * r, y, mid.y + Math.sin(a) * r);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const n = ((i + 1) / 6) * Math.PI * 2;
      for (const [r0, y0, r1, y1] of [[1.7, 0, 1.25, 2.2], [1.25, 2.2, 0.95, 4.2]]) {
        b.add(limb(P(r0, a, top + y0), P(r1, a, top + y1), 0.07, 0.07, 6), '#e6e8e8', 'metal').add(limb(P(r0, a, top + y0), P(r1, n, top + y1), 0.045, 0.045, 5), '#e6e8e8', 'metal');
        b.add(limb(P(r1, a, top + y1), P(r1, n, top + y1), 0.05, 0.05, 5), '#e6e8e8', 'metal');
      }
    }
    b.add(cylAt(0.85, 0.85, 1.9, mid.x, top + 1.6, mid.y, 20), '#cfe4ea', 'window').add(cylAt(0.4, 0.4, 1.4, mid.x, top + 1.8, mid.y, 14), '#fff3c4', 'glow').add(cylAt(1.0, 1.05, 0.25, mid.x, top + 4.2, mid.y, 20), '#f1f1ee', 'smooth');
    b.add(boxAt(3.4, 0.22, 0.3, mid.x, top + 5.1, mid.y), '#9a3b32', 'smooth').add(cylAt(0.06, 0.08, 1, mid.x, top + 4.4, mid.y, 8), '#8b929b', 'metal').add(cylAt(0.04, 0.05, 5.5, mid.x + 1.4, top, mid.y + 1.2, 6), '#c9ced1', 'metal');
    // The round office, three floors, cream with white sun-breakers.
    const o = at(-0.6, -0.9);
    b.add(cylAt(7.3, 7.3, 12, o.x, 0, o.y, 40), '#e6cda4', 'flat');
    for (let f = 0; f < 3; f++) {
      b.add(cylAt(7.36, 7.36, 1.7, o.x, 1.2 + f * 3.9, o.y, 40), '#2b3b46', 'window').add(cylAt(7.75, 7.75, 0.3, o.x, 3.5 + f * 3.9, o.y, 40), '#f4f1ea', 'smooth');
      for (let i = 0; i < 18; i++) b.add(boxAt(0.35, 2.3, 0.3, o.x + Math.cos(i * 0.349) * 7.4, 1 + f * 3.9, o.y + Math.sin(i * 0.349) * 7.4), '#f4f1ea', 'smooth');
    }
    b.add(new THREE.TorusGeometry(7.3, 0.05, 6, 48).rotateX(Math.PI / 2).translate(o.x, 13, o.y), '#e8eaea', 'metal');
    for (let i = 0; i < 24; i++) b.add(cylAt(0.03, 0.03, 1.1, o.x + Math.cos(i * 0.2618) * 7.3, 12, o.y + Math.sin(i * 0.2618) * 7.3, 5), '#e8eaea', 'metal');
    c.addShape(new Float32Array(tri.flatMap((p) => [p.x, p.y])), 46);
  },
  santhome: (b, c, m) => church(new Site(b, c, m, W, true), { tower: 27, spire: 20, nave: 13 }),
  cathedral: (b, c, m) => church(new Site(b, c, m, W, true), { tower: 24, spire: 18, portico: true, nave: 11 }),
  stmarys: (b, c, m) => church(new Site(b, c, m, W, true), { tower: 17, spire: 14, nave: 9, roof: '#8f8a80' }),
  velankanni: (b, c, m) => church(new Site(b, c, m, E, true), { tower: 19, spire: 11, two: true, nave: 11, roof: '#2f6fa3' }),
  /** Ice House: the round, tiered seafront building where Swami Vivekananda stayed. */
  vivekananda(b, c, m) {
    const s = new Site(b, c, m, E);
    civic(s, { h: 11.5, floors: 3, wall: '#d98f73', trim: WHITE, bay: 3.2 });
    for (let i = 0; i < 3; i++) {
      s.add(cylAt(9 - i * 0.4, 9 - i * 0.4, 3.9, 0, i * 3.9, s.d / 2 - 7, 36), i % 2 ? '#e0a086' : '#d98f73', 'smooth').add(cylAt(9.5 - i * 0.4, 9.5 - i * 0.4, 0.35, 0, i * 3.9 + 3.6, s.d / 2 - 7, 36), WHITE, 'smooth');
      for (let k = -4; k <= 4; k++) s.add(new THREE.ShapeGeometry(archShape(1.3, 2.5, false), 1).translate(0, i * 3.9 + 0.6, 9.06 - i * 0.4).rotateY(k * 0.36).translate(0, 0, s.d / 2 - 7), '#2a3a44', 'window');
    }
    s.solid(16, 16, 0, s.d / 2 - 7, 12).dome(0, 12.5, s.d / 2 - 7, 4.6, '#d98f73', { onion: 0.25, drum: 0.5, ribs: 12 });
    s.chhatri(-s.w / 2 + 3, 12.4, 0, 1.6, WHITE, '#d98f73').chhatri(s.w / 2 - 3, 12.4, 0, 1.6, WHITE, '#d98f73');
  },
  /** Senate House: Chisholm's Indo-Saracenic hall with four domed corner towers. */
  senate(b, c, m) {
    const s = new Site(b, c, m, E);
    civic(s, { h: 15, floors: 2, wall: '#b4654a', trim: STONE, pointed: true, cusps: true, bay: 5.2, crenels: true });
    s.box(s.w * 0.62, 7, s.d * 0.5, 0, 15, 0, '#b4654a').box(s.w * 0.64, 0.6, s.d * 0.54, 0, 21.6, 0, STONE).ridge(s.w * 0.62, s.d * 0.52, 5, 22.2, '#9d4a34');
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      const px = x * (s.w / 2 - 3.2);
      const pz = z * (s.d / 2 - 3.2);
      s.box(7.4, 25, 7.4, px, 0, pz, '#b4654a', 'flat', [0.85, 1]).solid(7.4, 7.4, px, pz, 25);
      for (const y of [8, 15.6, 22, 24.6]) s.box(8.2, 0.55, 8.2, px, y, pz, STONE);
      for (let i = 0; i < 4; i++) for (const y of [9.4, 16.8]) s.add(new THREE.ShapeGeometry(archShape(2.6, 4.6, true, true), 1).translate(0, y, 3.74).rotateY((i * Math.PI) / 2).translate(px, 0, pz), '#2a2f33', 'window');
      s.dome(px, 25.2, pz, 3.5, '#5f8f86', { onion: 0.75, drum: 0.45, ribs: 10, trim: STONE });
      for (const a of [-1, 1]) for (const e of [-1, 1]) s.chhatri(px + a * 3.2, 25.1, pz + e * 3.2, 0.62, STONE, '#5f8f86');
    }
  },
  /** Chepauk Palace: Khalsa Mahal with its great domed tower. */
  chepaukpalace(b, c, m) {
    const s = new Site(b, c, m, E);
    civic(s, { h: 12, floors: 2, wall: '#b9684c', trim: STONE, pointed: true, cusps: true, bay: 4.6, crenels: true });
    s.box(11, 32, 11, 0, 0, 0, '#b9684c', 'flat', [0.88, 1]);
    for (const y of [13, 20, 27, 31.5]) s.box(12, 0.7, 12, 0, y, 0, STONE);
    for (let i = 0; i < 4; i++) for (const y of [14.4, 21.2]) for (const x of [-2.6, 2.6]) s.add(new THREE.ShapeGeometry(archShape(2.4, 4.6, true, true), 1).translate(x, y, 5.54).rotateY((i * Math.PI) / 2), '#2a2f33', 'window');
    s.dome(0, 32.2, 0, 5, '#d9d2c0', { onion: 0.7, drum: 0.5, ribs: 14, trim: STONE });
    for (const x of [-1, 1]) for (const z of [-1, 1]) s.chhatri(x * 5, 32.1, z * 5, 1.1, STONE, '#d9d2c0').chhatri(x * (s.w / 2 - 3), 13, z * (s.d / 2 - 3), 1.9, STONE, '#d9d2c0');
  },
  /** Ripon Building: gleaming white, three storeys, clock tower 43 m high. */
  ripon(b, c, m) {
    const s = new Site(b, c, m, S);
    civic(s, { h: 15.5, floors: 3, wall: '#f4f1e8', trim: '#ffffff', bay: 4.2, roof: '#d9d4c7' });
    const z = s.d / 2 - 8;
    s.box(10, 31, 10, 0, 0, z, '#f4f1e8', 'flat', [0.92, 1]).solid(10, 10, 0, z, 30);
    for (const y of [16.5, 23, 30.4]) s.box(11, 0.7, 11, 0, y, z, '#ffffff');
    for (let i = 0; i < 4; i++) for (const x of [-2.2, 2.2]) s.add(new THREE.ShapeGeometry(archShape(2, 4.4, false), 1).translate(x, 17.8, 5.04).rotateY((i * Math.PI) / 2).translate(0, 0, z), '#39434a', 'window');
    s.clock(0, 27, z, 5.02, 1.9).box(7.4, 4.5, 7.4, 0, 31.1, z, '#f4f1e8').box(8.2, 0.5, 8.2, 0, 35.4, z, '#ffffff').dome(0, 35.9, z, 3.3, '#e9e4d6', { onion: 0.2, drum: 0.3, ribs: 12, trim: '#ffffff' });
    for (const x of [-1, 1]) for (const k of [-1, 1]) s.chhatri(x * 4.4, 31.1, z + k * 4.4, 0.95, '#ffffff', '#e9e4d6', 0.3);
    for (const p of s.corners(4, 26, 5.5)) s.box(6.4, 3, 6.4, p.x, 15.5, p.z, '#f4f1e8').dome(p.x, 18.5, p.z, 2.8, '#e9e4d6', { drum: 0.5, trim: '#ffffff' });
    for (let i = -3; i <= 3; i++) s.add(cylAt(0.45, 0.5, 6, i * 2.6, 0, s.d / 2 + 2.6, 16), '#ffffff', 'smooth');
    s.box(20, 0.8, 5, 0, 6, s.d / 2 + 1.6, '#ffffff');
  },
  victoriahall(b, c, m) {
    const s = new Site(b, c, m, S, true);
    civic(s, { h: 12, floors: 2, wall: BRICK, trim: STONE, bay: 4.4 });
    s.gable(s.w * 0.7, 7, s.d - 6, 0, 13, 0, '#8f4a34');
    const z = s.d / 2 - 5;
    s.box(8, 24, 8, s.w / 2 - 5, 0, z, BRICK, 'flat', [0.86, 1]).solid(8, 8, s.w / 2 - 5, z, 24);
    for (const y of [12.6, 18, 23.6]) s.box(8.8, 0.6, 8.8, s.w / 2 - 5, y, z, STONE);
    s.add(new THREE.ConeGeometry(6.6, 8, 4).rotateY(Math.PI / 4).translate(s.w / 2 - 5, 28.2, z), '#8f4a34', 'roofTiles');
  },
  /** Central: red Gothic front with a tall clock tower. Trains stand behind it. */
  central(b, c, m) {
    const s = new Site(b, c, m, S);
    const w = s.w;
    const d = s.d;
    const rect: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => {
      const p = new THREE.Vector3((x * w) / 2, 0, (z * d) / 2).applyMatrix4(s.m);
      return [p.x - m.x, p.z - m.z];
    });
    civic({ ...s, mark: { ...m, shape: rect }, outline: (h: number) => s.solid(w, d, 0, 0, h) } as unknown as Site, { h: 13, floors: 2, wall: '#a6402f', trim: WHITE, pointed: true, bay: 4.4 }, rect);
    s.ridge(w - 8, d * 0.86, 5, 14, '#7f3a2b');
    const z = d / 2 - 5;
    s.box(9, 32, 9, 0, 0, z, '#a6402f', 'flat', [0.86, 1]).solid(9, 9, 0, z, 32);
    for (const y of [13.6, 20, 26, 31.6]) s.box(9.9, 0.6, 9.9, 0, y, z, WHITE);
    for (let i = 0; i < 4; i++) for (const x of [-2, 2]) s.add(new THREE.ShapeGeometry(archShape(1.8, 4.4, true), 1).translate(x, 14.8, 4.54).rotateY((i * Math.PI) / 2).translate(0, 0, z), '#2a2f33', 'window');
    s.clock(0, 28.8, z, 4.52, 1.8).add(new THREE.ConeGeometry(6, 9, 4).rotateY(Math.PI / 4).translate(0, 36.7, z), '#7f3a2b', 'roofTiles');
    for (const x of [-1, 1]) for (const k of [-1, 1]) s.box(1.5, 4, 1.5, x * 4.2, 32.2, z + k * 4.2, WHITE).add(new THREE.ConeGeometry(1.1, 2.6, 4).rotateY(Math.PI / 4).translate(x * 4.2, 37.5, z + k * 4.2), '#7f3a2b');
    for (const x of [-1, -0.45, 0.45, 1]) {
      const px = x * (w / 2 - 4);
      s.box(7, 19, 7, px, 0, z + 1, '#a6402f', 'flat', [0.86, 1]).solid(7, 7, px, z + 1, 19).box(7.8, 0.6, 7.8, px, 18.6, z + 1, WHITE).add(new THREE.ConeGeometry(4.9, 6, 4).rotateY(Math.PI / 4).translate(px, 22.2, z + 1), '#7f3a2b', 'roofTiles');
    }
  },
  /** Egmore: Indo-Saracenic station in brick and white, long arcade under domes. */
  egmore(b, c, m) {
    const s = new Site(b, c, m, S);
    civic(s, { h: 12.5, floors: 2, wall: '#b2553d', trim: WHITE, cusps: true, bay: 5, crenels: true });
    s.box(26, 9, 22, 0, 12.5, 6, '#b2553d').box(27, 0.7, 23, 0, 21, 6, WHITE).dome(0, 21.7, 6, 8, '#e8e2d2', { drum: 0.35, onion: 0.25, ribs: 16 });
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) s.chhatri(x * 11.5, 21.7, 6 + z * 9.5, 1.9, WHITE, '#e8e2d2');
      s.box(13, 5, 14, x * (s.w / 2 - 9), 12.5, 0, '#b2553d').dome(x * (s.w / 2 - 9), 17.5, 0, 5, '#e8e2d2', { drum: 0.35, onion: 0.25, ribs: 12 });
      s.chhatri(x * s.w * 0.25, 13.5, s.d / 2 - 3, 1.8, WHITE, '#e8e2d2');
    }
  },
  /** High Court: red domes around the old lighthouse minaret. */
  highcourt(b, c, m) {
    const s = new Site(b, c, m, S);
    civic(s, { h: 15, floors: 3, wall: '#a5482f', trim: STONE, pointed: true, cusps: true, bay: 4.6, crenels: true });
    for (const p of s.corners(8, 34, 5.5)) {
      s.box(9, 6, 9, p.x, 15, p.z, '#a5482f').box(9.8, 0.6, 9.8, p.x, 20.6, p.z, STONE).dome(p.x, 21.2, p.z, 3.9, '#b5472e', { onion: 0.7, drum: 0.45, ribs: 12, trim: STONE });
      for (const a of [-1, 1]) for (const e of [-1, 1]) s.chhatri(p.x + a * 3.9, 21.1, p.z + e * 3.9, 0.8, STONE, '#b5472e');
    }
    // The minaret that carried the city's second lighthouse, 57 m.
    s.box(12, 24, 12, 0, 0, 0, '#a5482f', 'flat', [0.86, 1]).box(13, 0.8, 13, 0, 23.6, 0, STONE);
    s.add(cylAt(3.6, 4.6, 20, 0, 24.4, 0, 16), '#a5482f', 'smooth').add(cylAt(5, 4, 1, 0, 44.4, 0, 20), STONE, 'smooth').add(cylAt(2.8, 2.8, 4, 0, 45.4, 0, 16), '#cfe4ea', 'window').dome(0, 49.4, 0, 3.6, '#b5472e', { onion: 0.75, drum: 0.2, ribs: 12, trim: STONE });
    for (const a of [-1, 1]) for (const e of [-1, 1]) s.chhatri(a * 5, 24.4, e * 5, 1.5, STONE, '#b5472e');
  },
  /** Fort St. George: the white colonnaded assembly building and the tall flag mast. */
  fort(b, c, m) {
    const s = new Site(b, c, m, E);
    civic(s, { h: 14.5, floors: 3, wall: '#efe9da', trim: '#ffffff', bay: 4.4, roof: '#cfc6b4' });
    for (let i = -6; i <= 6; i++) s.add(cylAt(0.55, 0.65, 11, i * 3.4, 0.8, s.d / 2 + 4, 18), '#ffffff', 'smooth');
    s.box(46, 0.8, 7, 0, 0, s.d / 2 + 2.4, '#ddd6c6', 'concrete').box(46, 1.6, 7, 0, 11.8, s.d / 2 + 2.4, '#ffffff').gable(46, 4.4, 7, 0, 13.4, s.d / 2 + 2.4, '#ffffff', 'flat').solid(46, 7, 0, s.d / 2 + 2.4, 14);
    const z = s.d / 2 + 34;
    s.add(cylAt(0.18, 0.42, 45, 0, 0, z, 12), '#e8e6e0', 'metal').solid(1, 1, 0, z, 45).box(4, 0.8, 4, 0, 0, z, '#ddd6c6', 'concrete');
    ['#f08a24', '#f7f5ef', '#1c8a4a'].forEach((k, i) => s.box(6, 1.33, 0.06, 3.2, 43.4 - i * 1.33, z, k, 'canvas'));
  },
  /** Napier Bridge: rows of white bowstring arches either side of the road. */
  napier(b, c, m) {
    const s = new Site(b, c, m, E); // local x runs along the bridge
    const n = 6;
    const span = (s.w - 6) / n;
    for (const side of [-1, 1]) {
      const z = side * Math.min(13.5, s.d / 2 - 1.4);
      for (let i = 0; i < n; i++) {
        const x0 = -s.w / 2 + 3 + i * span;
        const pts = Array.from({ length: 15 }, (_, k) => V(x0 + (span * k) / 14, 0.3 + Math.sin((k / 14) * Math.PI) * 6.4, z));
        s.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.55, 8).translate(0, 0, 0), '#f7f5ef', 'smooth');
        for (let k = 2; k <= 12; k += 1.43) {
          const y = 0.3 + Math.sin((k / 14) * Math.PI) * 6.4;
          s.box(0.32, y, 0.4, x0 + (span * k) / 14, 0, z, '#f7f5ef');
        }
        s.box(1.6, 2.4, 1.6, x0, 0, z, '#ffffff').box(1.9, 0.3, 1.9, x0, 2.4, z, '#e6e2d6');
      }
      s.box(1.6, 2.4, 1.6, s.w / 2 - 3, 0, z, '#ffffff').box(s.w - 6, 0.9, 0.35, 0, 0.1, z, '#f7f5ef').solid(s.w - 4, 1.1, 0, z, 6);
    }
  },
  /** Valluvar Kottam: the hall, and the stone temple chariot 39 m tall. */
  valluvar(b, c, m) {
    const s = new Site(b, c, m, E, true);
    civic(s, { h: 9, floors: 1, wall: '#cdbfa3', trim: '#e6dcc4', bay: 5 });
    const z = s.d / 2 + 14;
    const G = '#b7a88c';
    s.box(15, 1.2, 17, 0, 0, z, GRANITE_DARK, 'concrete').box(12, 5, 14, 0, 1.6, z, G, 'concrete').solid(15, 17, 0, z, 38);
    for (const x of [-1, 1]) for (const k of [-1, 1]) {
      const at = new THREE.Matrix4().makeTranslation(x * 7, 3.2, z + k * 4.4);
      s.add(new THREE.TorusGeometry(2.6, 0.45, 10, 36).rotateY(Math.PI / 2), G, 'concrete', at).add(new THREE.CylinderGeometry(0.7, 0.7, 1.2, 18).rotateZ(Math.PI / 2), GRANITE_DARK, 'concrete', at);
      for (let i = 0; i < 12; i++) s.add(new THREE.BoxGeometry(0.4, 2.4, 0.26).translate(0, 1.3, 0).rotateX((i * Math.PI) / 6), G, 'concrete', at);
    }
    let y = 6.6;
    for (let i = 0; i < 7; i++) {
      const w = 11.5 - i * 1.25;
      s.box(w, 2.9, w, 0, y, z, i % 2 ? '#c2b498' : G, 'concrete').box(w + 1, 0.35, w + 1, 0, y + 2.5, z, GRANITE_DARK, 'concrete');
      const n = 7 - Math.floor(i / 2);
      for (let j = 0; j < n; j++) for (let k = 0; k < 4; k++) s.add(new THREE.SphereGeometry(0.42, 8, 6).translate(-w / 2 + ((j + 0.5) * w) / n, y + 3.15, w / 2 + 0.1).rotateY((k * Math.PI) / 2).translate(0, 0, z), '#c2b498', 'smooth');
      y += 3.1;
    }
    s.add(new THREE.SphereGeometry(3, 28, 18).scale(1, 0.9, 1).translate(0, y + 1.6, z), G, 'smooth').add(new THREE.LatheGeometry([[0, 0], [0.8, 0], [0.4, 0.5], [1, 1.3], [0.3, 2.2], [0, 4]].map(([r, h]) => new THREE.Vector2(r, h)), 18).translate(0, y + 4, z), '#d9a93a', 'chrome');
    for (const x of [-1, 1]) s.add(limb(V(x * 3, 2.6, z + 8), V(x * 3, 2.2, z + 17), 0.22, 0.18, 8), GRANITE_DARK, 'concrete');
  },
  /** LIC: the slab that was once India's tallest building. */
  lic(b, c, m) {
    const s = new Site(b, c, m, S);
    const h = 44;
    s.add(tiledBoxAt(s.w * 0.92, h, s.d * 0.62, 0, 4, 0, 3, 3.1, 0, { variants: 4 }), '#cfd6da', 'glass').box(s.w, 4.2, s.d, 0, 0, 0, '#b9b3a6').box(s.w + 1, 0.5, s.d + 1, 0, 4.1, 0, '#e4e0d6').solid(s.w, s.d, 0, 0, h);
    const n = Math.round((s.w * 0.92) / 3);
    for (let i = 0; i <= n; i++) for (const k of [-1, 1]) s.box(0.35, h, 0.9, -s.w * 0.46 + (i * s.w * 0.92) / n, 4, k * s.d * 0.33, '#dcd7cb');
    for (const k of [-1, 1]) s.box(1.2, h + 1.5, s.d * 0.7, k * s.w * 0.465, 4, 0, '#c9b79b');
    s.box(s.w * 0.94, 1.4, s.d * 0.7, 0, h + 4, 0, '#dcd7cb').box(12, 5, s.d * 0.4, 0, h + 5.4, 0, '#b9b3a6').box(14, 3.4, 0.4, 0, h + 6, s.d * 0.24, '#12407a', 'lamp');
  },
  museum(b, c, m) {
    const s = new Site(b, c, m, S);
    civic(s, { h: 11, floors: 2, wall: '#b0573f', trim: STONE, bay: 4.6 }, m.shape!.filter((_, i, a) => i % 2 === 0 || a.length < 60));
    s.dome(0, 12, 0, 5.4, '#c9bda4', { drum: 0.6, ribs: 14, trim: STONE });
  },
  annamemorial(b, c, m) {
    const s = new Site(b, c, m, W);
    s.box(24, 0.5, 24, 0, 0, 0, '#d9d3c6', 'paving').box(5, 0.9, 3, 0, 0.5, 0, '#1b1c1f', 'chrome').solid(5, 3, 0, 0, 1.4);
    for (const x of [-1, 1]) s.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(x * 9, 0, 11), V(x * 7, 8, 11), V(0, 13, 11)]), 24, 0.6, 10), WHITE, 'smooth');
    s.add(cylAt(0.5, 1.3, 2.4, 0, 0.5, -7, 16), '#b9ad96', 'smooth').add(new THREE.ConeGeometry(0.45, 1.4, 10).translate(0, 3.6, -7), '#ff9a2e', 'glow');
  },
  mgrmemorial(b, c, m) {
    const s = new Site(b, c, m, W);
    s.box(26, 0.5, 26, 0, 0, 0, '#e2ddd2', 'paving').box(5, 0.9, 3, 0, 0.5, 0, '#1b1c1f', 'chrome').solid(5, 3, 0, 0, 1.4);
    // An opening lotus.
    for (const [n, r, h, t] of [[10, 4.2, 5.4, 0.55], [10, 3.1, 6.6, 0.3]] as const) {
      for (let i = 0; i < n; i++) s.add(new THREE.SphereGeometry(1, 14, 10).scale(1.15, h / 2, 0.22).translate(0, h / 2, 0).rotateX(t).translate(0, 0.9, r * 0.45).rotateY(((i + (t < 0.5 ? 0.5 : 0)) / n) * Math.PI * 2).translate(0, 0, -9), '#f8f3ee', 'smooth');
    }
    for (const x of [-10, 10]) s.add(new THREE.TorusGeometry(4, 0.45, 10, 28, Math.PI).translate(x * 0.6, 0.4, 12), WHITE, 'smooth');
  },
  /** Triumph of Labour: four men heaving a rock. */
  labour(b, c, m) {
    const s = new Site(b, c, m, W);
    s.box(8, 1.8, 4.4, 0, 0, 0, '#a89d8a', 'concrete').box(7, 0.5, 3.6, 0, 1.8, 0, '#8b8172', 'concrete').solid(8, 4.4, 0, 0, 5);
    const bronze: [string, string, string] = ['#2c2a26', '#35322c', '#2c2a26'];
    for (const [x, z, t] of [[-2.4, -0.4, 0.5], [-1.2, 0.6, 0.42], [0, -0.5, 0.36], [0.9, 0.7, 0.3]] as const) {
      const at = new THREE.Matrix4().makeTranslation(x, 2.3, z).multiply(new THREE.Matrix4().makeRotationZ(-t)).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      for (const [g, k] of figure(null, 0, 0, 0, 1, 2.7, bronze)) s.add(g, k, 'metal', at);
    }
    s.add(new THREE.DodecahedronGeometry(1.35, 0).scale(1, 0.9, 1).translate(2.5, 3.4, 0), '#4a4640', 'concrete');
  },
  gandhi(b, c, m) {
    const s = new Site(b, c, m, W);
    s.box(9, 0.5, 9, 0, 0, 0, '#d9d3c6', 'paving').box(3.4, 2.6, 3.4, 0, 0.5, 0, '#a89d8a', 'concrete').solid(3.4, 3.4, 0, 0, 7);
    for (const [g, k] of figure(null, 0, 0, 0, 1, 3.8, ['#2f3a34', '#2f3a34', '#2f3a34'])) s.add(g, k, 'metal', new THREE.Matrix4().makeTranslation(0, 3.1, 0));
    s.add(limb(V(0.75, 3.1, 0.7), V(0.7, 5.4, 0.4), 0.05, 0.05, 6), '#2f3a34', 'metal');
    for (const x of [-1, 1]) for (const z of [-1, 1]) s.box(0.8, 9, 0.8, x * 4, 0.5, z * 4, '#b9ab93', 'concrete').box(1.2, 0.4, 1.2, x * 4, 9.5, z * 4, '#d9d3c6', 'concrete').solid(0.8, 0.8, x * 4, z * 4, 9);
  },
  warmemorial(b, c, m) {
    const s = new Site(b, c, m, N);
    s.add(cylAt(20, 20.4, 0.5, 0, 0, 0, 48), '#d9d3c6', 'paving');
    s.add(cylAt(1.6, 3.4, 15, 0, 0.5, 0, 6), '#e9e2d0', 'flat').add(cylAt(2.3, 1.7, 0.9, 0, 15.5, 0, 6), '#c9bda4').add(new THREE.ConeGeometry(1.3, 2.4, 6).translate(0, 17.6, 0), '#c9bda4').solid(6, 6, 0, 0, 17);
    for (let i = 0; i < 26; i++) {
      const a = (i / 30) * Math.PI * 2 + 0.55;
      s.add(boxAt(4.1, 2.3, 0.7, 0, 0.5, 19), '#e2d9c4', 'concrete', new THREE.Matrix4().makeRotationY(a));
    }
  },
  /** Karl Schmidt memorial: a small white arched pavilion on Elliot's Beach. */
  schmidt(b, c, m) {
    const s = new Site(b, c, m, E);
    const [w, d] = [s.w, Math.max(6, s.d)];
    const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, 6), new THREE.Vector2(w * 0.2, 6), new THREE.Vector2(w * 0.14, 7.6), new THREE.Vector2(-w * 0.14, 7.6), new THREE.Vector2(-w * 0.2, 6), new THREE.Vector2(-w / 2, 6)]);
    for (const x of [-w * 0.3, 0, w * 0.3]) shape.holes.push(new THREE.Path(archShape(w * 0.2, 4.4, false).getPoints().map((p) => new THREE.Vector2(p.x + x, p.y + 0.01))));
    for (const k of [-1, 1]) s.add(new THREE.ExtrudeGeometry(shape, { depth: 0.6, bevelEnabled: false }).translate(0, 0, k * (d / 2 - 0.3) - 0.3), '#f2efe6');
    s.box(w, 0.4, d, 0, 6, 0, '#f2efe6').box(w + 1, 0.4, d + 1, 0, 0, 0, '#d9d3c6', 'concrete');
    for (const x of [-1, 1]) s.solid(1.4, d, x * (w / 2 - 0.7), 0, 6).box(0.6, 6, d - 1, x * (w / 2 - 0.3), 0, 0, '#f2efe6');
  },
  /** Chepauk: ring of stands around the real ground, white canopies, floodlights. */
  stadium(b, c, m) {
    const s = new Site(b, c, m, E);
    const R = s.w / 2;
    const field = 70;
    s.add(new THREE.CircleGeometry(field + 3, 64).rotateX(-Math.PI / 2).translate(0, 0.06, 0), '#7fc45c', 'grass').add(boxAt(3.2, 0.03, 22, 0, 0.07, 0), '#c9ae7c', 'sand');
    s.add(new THREE.RingGeometry(field - 1.2, field - 0.9, 72).rotateX(-Math.PI / 2).translate(0, 0.09, 0), '#ffffff');
    const seg = 40;
    const seats = ['#f2c21a', '#f2c21a', '#1f5fa8', '#f2c21a', '#e9e6da'];
    for (let i = 0; i < seg; i++) {
      const at = new THREE.Matrix4().makeRotationY(((i + 0.5) / seg) * Math.PI * 2);
      const gap = i % 10 === 0;
      const arc = (r: number) => 2 * r * Math.tan(Math.PI / seg) + 0.05;
      const rows = 9;
      for (let k = 0; k < rows; k++) {
        const r = field + 5 + k * 3;
        if (gap && k < 3) continue;
        s.add(boxAt(arc(r + 1.5), 1.4 + k * 1.75, 3, 0, 0, r), k % 2 ? '#c9c3b6' : '#bdb6a8', 'concrete', at);
        s.add(boxAt(arc(r + 1) - 0.7, 0.45, 1.7, 0, 1.4 + k * 1.75, r + 0.3), seats[Math.floor(i / 4) % seats.length], 'smooth', at);
      }
      const w = arc(R - 2);
      s.add(boxAt(w, 19, 1.2, 0, 0, R - 4), '#ddd8cc', 'flat', at).add(boxAt(0.8, 24, 0.8, 0, 0, R - 3), '#8b929b', 'metal', at);
      if (i % 2 === 0) {
        // Tensile canopy, swooping up towards the pitch.
        const g = new THREE.PlaneGeometry(w * 2.02, 32, 6, 8).rotateX(-Math.PI / 2);
        const p = g.attributes.position;
        for (let j = 0; j < p.count; j++) {
          const u = p.getX(j) / w;
          const v = (p.getZ(j) + 16) / 32;
          p.setXYZ(j, p.getX(j) * (0.76 + v * 0.24), 22 + (1 - v) ** 2 * 6 + Math.abs(u) ** 2 * 2.4 * (0.4 + v * 0.6), R - 34 + v * 32);
        }
        g.computeVertexNormals();
        s.add(g, '#fbfaf5', 'canvas', at.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / seg)));
        s.add(g.clone().scale(1, 1, 1).translate(0, -0.12, 0), '#d9d6cc', 'canvas', at.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / seg)));
      }
      const p0 = V(0, 0, R - 4).applyMatrix4(at);
      s.solid(6, 6, p0.x, p0.z, 20);
    }
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * Math.PI * 2;
      const [x, z] = [Math.cos(a) * (R - 1), Math.sin(a) * (R - 1)];
      s.add(cylAt(0.6, 1.2, 46, x, 0, z, 10), '#8b929b', 'metal');
      const at = new THREE.Matrix4().makeRotationY(-a - Math.PI / 2).setPosition(x, 46, z);
      s.add(new THREE.BoxGeometry(9, 6, 0.6), '#4a5058', 'metal', at);
      for (let q = 0; q < 24; q++) s.add(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 12).rotateX(Math.PI / 2).translate(-3.6 + (q % 6) * 1.44, -2.1 + Math.floor(q / 6) * 1.4, 0.4), '#fbf6e2', 'lamp', at);
    }
  },
  marina: (b, c, m, geo) => beach(b, c, m, geo, 62, 520),
  elliots: (b, c, m, geo) => beach(b, c, m, geo, 45, 260),
};

/** Life on the sand: snack stalls in rows, umbrellas, boats by the water. */
function beach(b: MeshBuilder, c: Colliders, m: Landmark, geo: Geo, deep: number, long: number) {
  const rng = new Rng(77);
  const canopy = ['#46698c', '#5f7f9a', '#8f3d38', '#b08a3c', '#4c6f58', '#8a8478'];
  for (let i = 0; i < long / 7; i++) {
    const z = m.z - long / 2 + i * 7 + rng.range(-1, 1);
    for (const row of [0, 1]) {
      if (rng.chance(0.3)) continue;
      const x = geo.coast(z) - deep - row * 9 + rng.range(-1, 1);
      const at = new THREE.Matrix4().makeRotationY(Math.PI / 2 + (row ? Math.PI : 0) + rng.range(-0.1, 0.1)).setPosition(x, 0, z);
      const k = rng.pick(canopy);
      b.add(boxAt(2.6, 0.95, 1.1, 0, 0, 0.3), rng.pick(['#4c6657', '#4a5f7d', '#8f5140', '#a38346', '#77675a']), 'flat', at).add(boxAt(2.8, 0.07, 1.3, 0, 0.95, 0.3), '#cfd2d5', 'metal', at);
      for (const [px, pz] of [[-1.35, -0.8], [1.35, -0.8], [-1.35, 1.0], [1.35, 1.0]]) b.add(cylAt(0.03, 0.03, 2.3, px, 0, pz, 6), '#6d7074', 'metal', at);
      b.add(new THREE.BoxGeometry(3.3, 0.05, 2.6).rotateX(-0.12).translate(0, 2.38, 0.1), k, 'canvas', at);
      for (let j = 0; j < 6; j++) b.add(boxAt(3.3 / 6 - 0.03, 0.26, 0.03, -1.65 + (3.3 / 6) * (j + 0.5), 2.0, 1.38), j % 2 ? '#ffffff' : k, 'canvas', at);
      for (let j = 0; j < 5; j++) b.add(cylAt(0.12, 0.12, 0.3, -1 + j * 0.5, 1.02, 0.4, 8), rng.pick(['#e9c46a', '#e76f51', '#f4f1ea', '#8ab17d']), 'smooth', at);
      c.addCentered(x, z, 1.8, 2.8, 3);
    }
    if (rng.chance(0.5)) {
      const x = geo.coast(z) - rng.range(22, deep - 14);
      b.add(cylAt(0.03, 0.03, 2.3, x, 0, z, 6), '#eee', 'smooth');
      const cone = new THREE.ConeGeometry(1.5, 0.55, 10, 1, true);
      b.add(cone.translate(x, 2.4, z), rng.pick(canopy), 'canvas');
    }
    if (i % 5 === 2) {
      // Fibre fishing boats, bow to the sea.
      const x = geo.coast(z) - rng.range(15, 19);
      const at = new THREE.Matrix4().makeRotationY(Math.PI / 2 + rng.range(-0.3, 0.3)).setPosition(x, 0, z);
      const n = 14;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= n; j++) {
        const t = j / n;
        const half = 1.05 * Math.sin(Math.min(1, 0.25 + t * 1.0) * Math.PI * 0.5) * (t > 0.6 ? 1 - ((t - 0.6) / 0.4) ** 2.2 : 1);
        const zz = -4 + t * 8;
        const sheer = 0.95 + t * t * 0.75;
        for (const [px, py] of [[-half, sheer], [-half * 0.75, 0.35], [0, 0.08], [half * 0.75, 0.35], [half, sheer]]) pos.push(px, py, zz);
        if (j) for (let q = 0; q < 4; q++) {
          const a = (j - 1) * 5 + q;
          idx.push(a, a + 5, a + 1, a + 1, a + 5, a + 6, a, a + 1, a + 5, a + 1, a + 6, a + 5);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const flat = g.toNonIndexed();
      flat.computeVertexNormals();
      b.add(flat, rng.pick(['#1D70A2', '#2A9D8F', '#C0392B', '#E9C46A']), 'smooth', at);
      for (const k of [-2, 0, 1.8]) b.add(boxAt(1.7, 0.08, 0.35, 0, 0.8, k), '#e9e4d6', 'smooth', at);
      c.addCentered(x, z, 7, 2.4, 2);
    }
    if (rng.chance(0.25)) addPalm(b, rng, geo.coast(z) - deep - 24, z + 3);
  }
}

/** A granite name wall in a bed of plants, set in front of an IT campus where visitors arrive. */
export function nameWall(b: MeshBuilder, name: string, area: string, x: number, z: number, heading: number) {
  const m = new THREE.Matrix4().makeRotationY(heading).setPosition(x, 0, z);
  b.add(boxAt(11, 0.45, 2.6, 0, 0, 0), '#9a9184', 'concrete', m).add(boxAt(10.4, 0.1, 2.0, 0, 0.42, 0), '#4f7d3a', 'grass', m);
  b.add(boxAt(9.4, 2.7, 0.5, 0, 0.4, -0.2), '#2f3338', 'chrome', m).add(boxAt(9.6, 0.12, 0.62, 0, 3.1, -0.2), '#d9a93a', 'chrome', m);
  const rng = new Rng(Math.round(Math.abs(x + z)));
  for (let i = 0; i < 9; i++) addShrub(b, rng, new THREE.Vector3(-4.8 + i * 1.2, 0, 0.8).applyMatrix4(m).x, 0.45, new THREE.Vector3(-4.8 + i * 1.2, 0, 0.8).applyMatrix4(m).z, 0.2);
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 224;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#f3e3bd';
  g.font = '800 104px "Big Shoulders Display", Impact, sans-serif';
  g.fillText(name, 512, 92, 980);
  g.font = '600 44px "DM Sans Variable", system-ui, sans-serif';
  g.fillText(area, 512, 178, 980);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.97), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.4, metalness: 0.4, emissive: '#f3e3bd', emissiveMap: t, emissiveIntensity: 0.25 }));
  board.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.05, 0.06)));
  return board;
}

/** Builds landmarks as you come near them and keeps them. */
export class Landmarks {
  readonly group = new THREE.Group();
  private todo: Landmark[];
  private built: Array<{ m: Landmark; g: THREE.Group }> = [];

  constructor(private materials: Materials, private colliders: Colliders, private geo: Geo) {
    this.group.name = 'landmarks';
    this.todo = geo.meta.landmarks.filter((m) => BUILD[m.id]);
  }

  private walls = new Set<string>();
  /** Puts up a campus's name wall `ahead` metres in front of someone standing at a point and facing `heading`. */
  welcome(m: Landmark, x: number, z: number, heading: number, ahead = 11) {
    if (this.walls.has(m.id)) return;
    this.walls.add(m.id);
    const px = x + Math.sin(heading) * ahead - Math.cos(heading) * 5.5;
    const pz = z + Math.cos(heading) * ahead + Math.sin(heading) * 5.5;
    if (this.colliders.blocked(px, pz, 5)) return;
    const b = new MeshBuilder();
    const board = nameWall(b, m.name, m.area ?? 'Chennai', px, pz, heading + Math.PI - 0.25);
    const g = b.build(this.materials);
    g.add(board);
    this.group.add(g);
    this.built.push({ m, g });
    this.colliders.addCentered(px, pz, 6, 6, 2.6);
  }

  /** Builds at most `limit` landmarks within reach of a point. */
  update(x: number, z: number, limit = 1, reach = 1500) {
    for (const { m, g } of this.built) g.visible = Math.hypot(m.x - x, m.z - z) < 2600;
    for (let i = 0; i < this.todo.length && limit > 0; i++) {
      const m = this.todo[i];
      if (Math.hypot(m.x - x, m.z - z) > reach) continue;
      this.todo.splice(i--, 1);
      limit--;
      const b = new MeshBuilder();
      BUILD[m.id](b, this.colliders, m, this.geo);
      const g = b.build(this.materials);
      g.name = m.id;
      this.group.add(g);
      this.built.push({ m, g });
    }
  }
}
