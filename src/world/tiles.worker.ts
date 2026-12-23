import { Color, ShapeUtils, Vector2 } from 'three';
import { COLORS } from '../config';
import { coastAt, inflate, type MapMeta } from './geo';
import { FLOOR, T, hash, parse, type Building, type Tile } from './pack';
import { Streets, Road } from './streets';
import { PROP } from './propkinds';

/**
 * Turns map tiles into geometry, off the main thread.
 *   base    ground, roads and every building as painted walls and a roof: seen from far away
 *   detail  what you only see from the street: shops, balconies, sunshades, parapets, tanks, kerbs, markings
 */
type Mat = 'canopy' | 'concrete' | 'window' | 'facade' | 'glass' | 'flat' | 'shop' | 'signs' | 'rail' | 'smooth' | 'kerb' | 'asphalt' | 'paving' | 'ground' | 'grass' | 'sand' | 'canal' | 'court' | 'ballast' | 'metal' | 'roof';

export interface Mesh {
  key: Mat;
  position: Float32Array;
  normal: Int8Array;
  uv: Float32Array;
  color: Uint8Array;
  index: Uint32Array;
  /** Bounding sphere. */
  ball: [number, number, number, number];
}

export type Request =
  | { type: 'init'; meta: MapMeta; base: string; shops: number }
  | { type: 'pack'; id: string }
  | { type: 'detail'; key: string }
  | { type: 'drop'; keys: string[] };

export interface Solids {
  /** Outlines end to end, with the number of points and height of each. */
  pts: Float32Array;
  count: Uint16Array;
  h: Float32Array;
}
export type Reply =
  | { type: 'ready' }
  | { type: 'tile'; pack: string; key: string; x: number; z: number; meshes: Mesh[]; solids: Solids; grid: Uint8Array }
  | { type: 'packDone'; pack: string }
  | { type: 'detail'; key: string; meshes: Mesh[]; trees: Float32Array; lamps: Float32Array; walls: Float32Array; props: Float32Array; fronts: Float32Array };

const cache = new Map<string, Tile>();
let meta: MapMeta;
let streets: Streets;
let shops = 16;
let base = '/';

const linear = new Map<string, [number, number, number]>();
function rgb(c: string): [number, number, number] {
  let v = linear.get(c);
  if (!v) {
    const k = new Color(c);
    linear.set(c, (v = [k.r * 255, k.g * 255, k.b * 255]));
  }
  return v;
}

/** Growing arrays for one material. */
class Buf {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: [number, number, number], k = 1, a = 255) {
    this.pos.push(x, y, z);
    this.nor.push(nx * 127, ny * 127, nz * 127, 0);
    this.uv.push(u, v);
    this.col.push(Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k), a);
    return this.pos.length / 3 - 1;
  }
}

class Out {
  bufs = new Map<Mat, Buf>();
  get(k: Mat) {
    let b = this.bufs.get(k);
    if (!b) this.bufs.set(k, (b = new Buf()));
    return b;
  }

  meshes(): Mesh[] {
    const out: Mesh[] = [];
    for (const [key, b] of this.bufs) {
      if (!b.idx.length) continue;
      let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < b.pos.length; i += 3) {
        x0 = Math.min(x0, b.pos[i]);
        x1 = Math.max(x1, b.pos[i]);
        y0 = Math.min(y0, b.pos[i + 1]);
        y1 = Math.max(y1, b.pos[i + 1]);
        z0 = Math.min(z0, b.pos[i + 2]);
        z1 = Math.max(z1, b.pos[i + 2]);
      }
      out.push({
        key, position: new Float32Array(b.pos), normal: new Int8Array(b.nor), uv: new Float32Array(b.uv), color: new Uint8Array(b.col), index: new Uint32Array(b.idx),
        ball: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2],
      });
    }
    return out;
  }

  /** A wall-aligned frame: origin o, `e` along the wall, `n` outwards. Boxes are given in it. */
  box(k: Mat, f: Frame, s0: number, s1: number, y0: number, y1: number, d0: number, d1: number, color: string, shade = 1) {
    const b = this.get(k);
    const c = rgb(color);
    const P = (s: number, y: number, d: number): [number, number, number] => [f.x + f.ex * s + f.nx * d, y, f.z + f.ez * s + f.nz * d];
    const face = (p: Array<[number, number, number]>, nx: number, ny: number, nz: number, w: number, h: number, sh: number) => {
      const i = b.vert(...p[0], nx, ny, nz, 0, 0, c, sh);
      b.vert(...p[1], nx, ny, nz, w, 0, c, sh);
      b.vert(...p[2], nx, ny, nz, w, h, c, sh);
      b.vert(...p[3], nx, ny, nz, 0, h, c, sh);
      b.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    const w = s1 - s0;
    const h = y1 - y0;
    // The wall runs b -> a seen from outside, so "along" goes right to left.
    face([P(s1, y0, d1), P(s0, y0, d1), P(s0, y1, d1), P(s1, y1, d1)], f.nx, 0, f.nz, w, h, shade);
    face([P(s0, y1, d1), P(s0, y1, d0), P(s1, y1, d0), P(s1, y1, d1)].reverse() as Array<[number, number, number]>, 0, 1, 0, w, d1 - d0, shade);
    face([P(s0, y0, d0), P(s0, y0, d1), P(s1, y0, d1), P(s1, y0, d0)].reverse() as Array<[number, number, number]>, 0, -1, 0, w, d1 - d0, shade * 0.7);
    face([P(s0, y0, d1), P(s0, y0, d0), P(s0, y1, d0), P(s0, y1, d1)], -f.ex, 0, -f.ez, d1 - d0, h, shade);
    face([P(s1, y0, d0), P(s1, y0, d1), P(s1, y1, d1), P(s1, y1, d0)], f.ex, 0, f.ez, d1 - d0, h, shade);
    if (d0 < -0.05) face([P(s0, y0, d0), P(s1, y0, d0), P(s1, y1, d0), P(s0, y1, d0)], -f.nx, 0, -f.nz, w, h, shade);
  }

  /** One upright panel facing out of the wall, with texture coordinates. */
  panel(k: Mat, f: Frame, s0: number, s1: number, y0: number, y1: number, d: number, color: string, u0: number, v0: number, u1: number, v1: number) {
    const b = this.get(k);
    const c = rgb(color);
    const P = (s: number, y: number, u: number, v: number) => b.vert(f.x + f.ex * s + f.nx * d, y, f.z + f.ez * s + f.nz * d, f.nx, 0, f.nz, u, v, c);
    const i = P(s1, y0, u0, v0);
    P(s0, y0, u1, v0);
    P(s0, y1, u1, v1);
    P(s1, y1, u0, v1);
    b.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  drum(k: Mat, x: number, y: number, z: number, r0: number, r1: number, h: number, seg: number, color: string, cap = true) {
    const b = this.get(k);
    const c = rgb(color);
    const first = b.pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      b.vert(x + cs * r0, y, z + sn * r0, cs, 0, sn, i / seg, 0, c, 0.85);
      b.vert(x + cs * r1, y + h, z + sn * r1, cs, 0, sn, i / seg, 1, c);
      if (i) b.idx.push(first + i * 2 - 2, first + i * 2 - 1, first + i * 2, first + i * 2 - 1, first + i * 2 + 1, first + i * 2);
    }
    if (!cap) return;
    const m = b.vert(x, y + h, z, 0, 1, 0, 0.5, 0.5, c);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p = b.vert(x + Math.cos(a0) * r1, y + h, z + Math.sin(a0) * r1, 0, 1, 0, 0, 0, c);
      b.vert(x + Math.cos(a1) * r1, y + h, z + Math.sin(a1) * r1, 0, 1, 0, 0, 0, c);
      b.idx.push(m, p + 1, p);
    }
  }
}

interface Frame {
  x: number;
  z: number;
  ex: number;
  ez: number;
  nx: number;
  nz: number;
  len: number;
}

function wall(b: Building, i: number): Frame {
  const n = b.pts.length / 2;
  const j = (i + 1) % n;
  const x = b.pts[i * 2];
  const z = b.pts[i * 2 + 1];
  const dx = b.pts[j * 2] - x;
  const dz = b.pts[j * 2 + 1] - z;
  const len = Math.hypot(dx, dz) || 1e-6;
  return { x, z, ex: dx / len, ez: dz / len, nx: dz / len, nz: -dx / len, len };
}


//             dirt     road     walk     park     sand     water    pitch    rail     path
const GROUND: Array<[Mat, string, number]> = [
  ['ground', '#978c7c', 0], ['asphalt', COLORS.asphalt, 0.03], ['paving', COLORS.sidewalk, 0.16], ['grass', '#6f8a4c', 0.05], ['sand', COLORS.sand, 0.04],
  ['canal', '#4b5a4a', 0.012], ['court', '#a78e68', 0.06], ['ballast', '#7d766c', 0.07], ['paving', '#aaa294', 0.04],
];

/** Marks the walls with a street within a dozen metres in front of them. */
function lookAround(t: Tile) {
  const n = T / 2;
  const at = (x: number, z: number) => {
    const [i, j] = [Math.floor((x - t.tx * T) / 2), Math.floor((z - t.tz * T) / 2)];
    return i >= 0 && j >= 0 && i < n && j < n ? t.grid[j * n + i] : 0;
  };
  for (const h of t.buildings) {
    h.sees = Array.from({ length: h.pts.length / 2 }, (_, i) => {
      const f = wall(h, i);
      if (f.len < 2.4) return false;
      for (let d = 1.5; d < 12; d += 2) {
        const g = at(f.x + f.ex * f.len * 0.5 + f.nx * d, f.z + f.ez * f.len * 0.5 + f.nz * d);
        if (g === 1 || g === 2) return true;
      }
      return false;
    });
  }
}

/** Real shops by tile, x and z: nobody builds a compound wall across a shop. */
const trade = new Map<string, number[]>();
const isShop = (h: Building, f: Frame) => {
  const l = trade.get(`${Math.floor((f.x + f.ex * f.len * 0.5) / T)},${Math.floor((f.z + f.ez * f.len * 0.5) / T)}`);
  if (!l) return false;
  for (let i = 0; i < l.length; i += 2) for (let k = 0; k < h.pts.length / 2; k++) {
    const w = wall(h, k);
    const s = (l[i] - w.x) * w.ex + (l[i + 1] - w.z) * w.ez;
    if (s > -0.5 && s < w.len + 0.5 && Math.abs((l[i] - w.x) * w.nx + (l[i + 1] - w.z) * w.nz) < 1.2) return true;
  }
  return false;
};

/** Is there a real shop within `r` metres of a point? */
const shopAt = (x: number, z: number, r: number) => {
  const l = trade.get(`${Math.floor(x / T)},${Math.floor(z / T)}`);
  if (l) for (let i = 0; i < l.length; i += 2) if (Math.abs(l[i] - x) < r && Math.abs(l[i + 1] - z) < r) return true;
  return false;
};

function makeBase(t: Tile): Mesh[] {
  lookAround(t);
  // Forecourts of the airport are paved throughout.
  const port = meta.sites.find((s) => s.id === 'airport')?.parts.some((p) => Math.hypot(Math.max(0, Math.abs(p.x - t.tx * T - T / 2) - T / 2), Math.max(0, Math.abs(p.z - t.tz * T - T / 2) - T / 2)) < p.long / 2);
  const lived = port ? 255 : Math.min(255, t.buildings.length * 3);
  const out = new Out();
  const x0 = t.tx * T;
  const z0 = t.tz * T;
  for (const s of t.surfaces) {
    const [mat, color, y] = GROUND[s.kind];
    const b = out.get(mat);
    const c = rgb(color);
    const first = b.pos.length / 3;
    for (let i = 0; i < s.v.length; i += 2) {
      const x = x0 + s.v[i] / 100;
      const z = z0 + s.v[i + 1] / 100;
      // The beach shelves away under the surf.
      const yy = s.kind === 4 ? y - Math.max(0, 14 - (coastAt(meta.coast, z) - x)) * 0.04 : y;
      // Bare ground carries how built-up the place is: yards get cemented over.
      b.vert(x, yy, z, 0, 1, 0, x / 11, -z / 11, c, 1, s.kind === 0 ? lived : 255);
    }
    for (let i = 0; i < s.i.length; i += 3) {
      const [p, q, r] = [s.i[i], s.i[i + 1], s.i[i + 2]];
      const X = (k: number) => s.v[k * 2];
      const Z = (k: number) => s.v[k * 2 + 1];
      const up = (Z(q) - Z(p)) * (X(r) - X(p)) - (X(q) - X(p)) * (Z(r) - Z(p)) > 0;
      if (up) b.idx.push(first + p, first + q, first + r);
      else b.idx.push(first + p, first + r, first + q);
    }
  }
  for (const h of t.buildings) {
    const n = h.pts.length / 2;
    const mat: Mat = h.kind === 3 ? 'glass' : h.kind === 5 || h.kind === 6 ? 'flat' : 'facade';
    const c = rgb(h.color);
    const b = out.get(mat);
    const vs = h.kind === 3 ? h.floors : h.kind === 4 ? h.floors : h.floors;
    for (let i = 0; i < n; i++) {
      const f = wall(h, i);
      const { bays, off, layer } = skinOf(h, i, f.len);
      const blank = f.len < 1.7 && mat === 'facade';
      // Whole repeats added to u make every wall's windows its own, so different ones are lit at night.
      const [u0, u1, v1] = blank ? [0.01, 0.01, 0.01] : [off, off + bays / 4, vs];
      const a = mat === 'facade' ? (blank ? 3 : layer) : 255;
      const q = b.vert(f.x + f.ex * f.len, -0.1, f.z + f.ez * f.len, f.nx, 0, f.nz, u0, blank ? 0.01 : 0, c, 0.78, a);
      b.vert(f.x, -0.1, f.z, f.nx, 0, f.nz, u1, blank ? 0.01 : 0, c, 0.78, a);
      b.vert(f.x, h.h, f.z, f.nx, 0, f.nz, u1, v1, c, 1, a);
      b.vert(f.x + f.ex * f.len, h.h, f.z + f.ez * f.len, f.nx, 0, f.nz, u0, v1, c, 1, a);
      b.idx.push(q, q + 1, q + 2, q, q + 2, q + 3);
    }
    // Roof.
    const r = out.get('roof');
    // Its colour is the one satellites see: whitewash, brick tiles, blue sheet, weathered cement.
    const rc: [number, number, number] = [h.roof[0], h.roof[1], h.roof[2]].map((v) => Math.min(255, v * 1.12 + 14)) as [number, number, number];
    const contour = Array.from({ length: n }, (_, i) => new Vector2(h.pts[i * 2], h.pts[i * 2 + 1]));
    const first = r.pos.length / 3;
    for (const p of contour) r.vert(p.x, h.h - 0.001, p.y, 0, 1, 0, p.x / 3, p.y / 3, rc);
    for (const [p, q, s] of ShapeUtils.triangulateShape(contour, [])) {
      const [A, B, C] = [contour[p], contour[q], contour[s]];
      const up = (B.y - A.y) * (C.x - A.x) - (B.x - A.x) * (C.y - A.y) > 0;
      if (up) r.idx.push(first + p, first + q, first + s);
      else r.idx.push(first + p, first + s, first + q);
    }
  }
  // Trees too far away to be drawn leaf by leaf.
  const can = out.get('canopy');
  for (let i = 0; i < t.trees.length; i += 3) {
    const x = x0 + t.trees[i] / 100;
    const z = z0 + t.trees[i + 1] / 100;
    const high = t.trees[i + 2] / 100;
    const wide = Math.min(6, high * 0.42) * (0.85 + 0.3 * hash(x, z));
    const g = 0.8 + 0.4 * hash(z, x);
    const c: [number, number, number] = [50 * g, 68 * g, 34 * g];
    const at = can.pos.length / 3;
    can.vert(x, high, z, 0, 1, 0, 0, 0, c, 1.2);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * 6.283 + high;
      const w = wide * (0.8 + 0.4 * hash(x + k, z));
      can.vert(x + Math.cos(a) * w, high * 0.66, z + Math.sin(a) * w, Math.cos(a) * 0.7, 0.7, Math.sin(a) * 0.7, 0, 0, c);
      can.vert(x + Math.cos(a) * w * 0.55, high * 0.3, z + Math.sin(a) * w * 0.55, Math.cos(a), -0.2, Math.sin(a), 0, 0, c, 0.6);
    }
    for (let k = 0; k < 6; k++) {
      const p = at + 1 + k * 2;
      const q = at + 1 + ((k + 1) % 6) * 2;
      can.idx.push(at, q, p, p, q, p + 1, q, q + 1, p + 1);
    }
  }
  return out.meshes();
}

/**
 * Which tree stands here (a number for `Greenery`). Avenues have rain trees and copperpods, lanes neem and pungam, compounds
 * mast trees and the odd coconut palm. Nobody plants a palm on a Chennai street.
 */
function planted(x: number, z: number, high: number) {
  const n = streets.nearest(x, z, 26);
  const [u, v] = [hash(x, z), hash(z, x)];
  const kerb = n.edge >= 0 && n.d < streets.width[n.edge] / 2 + 3.5;
  const pick = (...odds: Array<[number, number]>) => {
    let k = u * odds.reduce((a, o) => a + o[1], 0);
    for (const [kind, w] of odds) if ((k -= w) <= 0) return kind;
    return odds[0][0];
  };
  const [rain, copper, neem, pungam] = [v < 0.5 ? 0 : 1, v < 0.5 ? 2 : 3, v < 0.5 ? 4 : 5, v < 0.5 ? 6 : 7];
  if (high < 4.5) return pick([pungam, 5], [neem, 4], [copper, 1]);
  if (kerb && streets.cls[n.edge] <= Road.Tertiary) return high > 8 ? pick([rain, 42], [copper, 32], [neem, 14], [pungam, 6], [9, 5]) : pick([copper, 34], [pungam, 28], [neem, 26], [9, 6], [rain, 6]);
  if (kerb) return pick([neem, 30], [pungam, 30], [copper, 26], [9, 5], [rain, high > 9 ? 20 : 2]);
  return pick([neem, 30], [pungam, 22], [copper, 16], [8, high > 6 ? 17 : 0], [10 + Math.floor(v * 3), high > 7 && high < 15 ? 10 : 0], [rain, high > 10 ? 25 : 2], [9, 3]);
}

/** Openings of each facade type, bay by bay: left and right in pixels of 256 to a bay, and whether it is a balcony door. */
const OPENINGS: Array<Array<[number, number, boolean] | null>> = [
  [[66, 190, false], [40, 126, false], [60, 196, false], [84, 164, true]],
  [[44, 212, false], [58, 198, true], [44, 212, false], [52, 142, false]],
  [[70, 186, false], null, [58, 200, false], [92, 168, true]],
  [null, null, null, [90, 176, false]],
  [null, null, null, null],
];

/** Which facade a wall wears, how many bays it has and where in the pattern it starts. */
function skinOf(h: Building, i: number, len: number) {
  const bays = Math.max(1, Math.round(len / 3));
  const u = hash(h.seed * 31, 5);
  const own = h.kind === 4 ? 4 : h.kind === 0 && h.floors < 3 ? (u < 0.6 ? 2 : 0) : h.floors > 3 ? (u < 0.62 ? 1 : 0) : u < 0.28 ? 1 : u < 0.5 ? 2 : 0;
  // Nobody designs a side that only faces the neighbour.
  const plain = h.kind !== 4 && i !== h.front && hash(h.seed * 53, i) < (h.sees?.[i] ? 0.08 : 0.6);
  const start = Math.floor(hash(h.seed * 97, i) * 240);
  return { bays, layer: plain ? 3 : own, off: start / 4, start };
}

const RAILS = ['#2B2E33', '#2B2E33', '#F2F0EA', '#2F5D43', '#3F6F6B'];

function dress(out: Out, h: Building, fronts: number[]) {
  const n = h.pts.length / 2;
  const R = (k: number) => hash(h.seed * 1000, k);
  const y = 0;
  const trim = R(1) < 0.35 ? '#D8D4CA' : `#${new Color(h.color).offsetHSL(0, -0.04, -0.07).getHexString()}`;
  let area = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const k = h.pts[j * 2] * h.pts[i * 2 + 1] - h.pts[i * 2] * h.pts[j * 2 + 1];
    area += k / 2;
    cx += h.pts[i * 2] / n;
    cz += h.pts[i * 2 + 1] / n;
  }
  area = Math.abs(area);
  if (h.kind === 6) return;
  const shop = h.front < n && h.dist < 9 && (h.kind === 1 || (h.kind === 2 && R(2) < 0.4 && h.road <= Road.Tertiary) || (h.kind === 0 && R(2) < 0.14));
  const high = h.kind === 3 ? 3.6 : h.kind === 4 ? 3.7 : FLOOR;
  for (let i = 0; i < n; i++) {
    const f = wall(h, i);
    if (f.len < 0.8) continue;
    const front = i === h.front;
    if (h.kind === 3) {
      // Offices: one of four curtain walls, over a double-height lobby and under a crown.
      const style = Math.floor(R(40) * 4);
      const bays = Math.max(1, Math.round(f.len / 3));
      const metal = ['#D9DDE1', '#B9C2C9', '#E9E4D8', '#6C757D'][style];
      if (style === 0) for (let k = 1; k < bays; k++) out.box('flat', f, (k * f.len) / bays - 0.07, (k * f.len) / bays + 0.07, y + 4, h.h, 0, 0.35, metal);
      if (style === 1) for (let k = 2; k <= h.floors; k++) out.box('flat', f, -0.1, f.len + 0.1, k * 3.6 - 0.55, k * 3.6 - 0.4, 0, 0.75, metal);
      if (style === 2) for (let k = 2; k <= h.floors; k++) out.box('flat', f, -0.02, f.len + 0.02, k * 3.6 - 1.1, k * 3.6 - 0.05, 0, 0.14, metal);
      if (style === 3) {
        for (let k = 0; k <= bays; k += 4) out.box('flat', f, (k * f.len) / bays - 0.3, (k * f.len) / bays + 0.3, 0, h.h, 0, 0.5, metal);
        for (let k = 3; k <= h.floors; k += 3) out.box('flat', f, 0, f.len, k * 3.6 - 0.3, k * 3.6, 0, 0.42, metal);
      }
      out.box('flat', f, -0.2, f.len + 0.2, h.h - 0.3, h.h + 0.9, -0.3, 0.3, metal);
      out.box('flat', f, -0.1, f.len + 0.1, 4.0, 4.4, 0, 0.3, metal);
      if (f.len > 9) for (let k = 0; k <= bays; k += 2) if (!shopAt(f.x + (f.ex * k * f.len) / bays, f.z + (f.ez * k * f.len) / bays, 2.9)) out.box('concrete', f, (k * f.len) / bays - 0.28, (k * f.len) / bays + 0.28, 0, 4.1, 0.15, 0.6, '#d9d4c8');
      if (front && f.len > 12) {
        // Entrance canopy and glazed doors.
        const m = f.len / 2;
        out.box('metal', f, m - 5, m + 5, 4.5, 4.75, 0, 4.4, '#8b929b');
        for (const q of [-4.4, 4.4]) out.box('metal', f, m + q - 0.12, m + q + 0.12, 0, 4.5, 3.9, 4.14, '#8b929b');
        out.box('window', f, m - 3, m + 3, 0.05, 3.7, 0.02, 0.1, '#0f1a22');
      }
      continue;
    }
    // Plinth, floor bands, parapet with a coping.
    if (!(front && shop)) out.box('flat', f, 0, f.len, y - 0.05, 0.42, 0, 0.06, '#8F8A80', 0.9);
    if (h.kind !== 5) for (let k = 1; k < h.floors; k++) if (h.floors < 9 || k % 2) out.box('flat', f, -0.05, f.len + 0.05, k * high - 0.08, k * high + 0.06, 0, 0.13, trim);
    const ph = h.kind === 5 ? 0.35 : 0.85;
    out.box('flat', f, 0, f.len, h.h - 0.2, h.h + ph, -0.16, 0.012, h.color);
    out.box('flat', f, -0.03, f.len + 0.03, h.h + ph, h.h + ph + 0.07, -0.2, 0.05, '#CFCBC1');
    if (h.kind === 5 && f.len > 4) {
      // Works and godowns: brick piers, a band of louvred glass under the eaves, roller shutters and a sheet canopy at the gate side.
      const n5 = Math.max(1, Math.round(f.len / 4.6));
      const b5 = f.len / n5;
      const metal = ['#5f7f8f', '#7c8488', '#4f6f5f', '#8a5a48'][Math.floor(R(60) * 4)];
      const tall = h.h > 7.4;
      for (let k = 0; k <= n5; k++) out.box('flat', f, Math.max(0, k * b5 - 0.17), Math.min(f.len, k * b5 + 0.17), 0, h.h - 0.2, 0, 0.14, trim, 0.92);
      for (let k = 0; k < n5; k++) {
        const m = (k + 0.5) * b5;
        const gate = front && n5 > 1 && k % 3 === Math.floor(R(61) * 3) && b5 > 3.4;
        for (const y0 of tall && !gate ? [1.1, h.h - 2.1] : [Math.max(h.h - 2.1, gate ? 3.9 : 1.3)]) {
          if (y0 + 1.25 > h.h) continue;
          out.box('window', f, m - b5 * 0.36, m + b5 * 0.36, y0, y0 + 1.15, 0.0, 0.03, '#39484d');
          for (let q = 0; q < 5; q++) out.box('flat', f, m - b5 * 0.37, m + b5 * 0.37, y0 + q * 0.27, y0 + q * 0.27 + 0.05, 0.03, 0.07, '#b9b4a8');
          for (const q of [-0.37, 0, 0.37]) out.box('flat', f, m + b5 * q - 0.03, m + b5 * q + 0.03, y0, y0 + 1.15, 0.03, 0.075, '#b9b4a8');
        }
        if (gate) {
          out.box('metal', f, m - 1.5, m + 1.5, 0.02, 3.3, 0.0, 0.05, metal, 0.9);
          for (let q = 0; q < 15; q++) out.box('metal', f, m - 1.5, m + 1.5, 0.1 + q * 0.21, 0.13 + q * 0.21, 0.05, 0.07, metal, 0.7);
          out.box('flat', f, m - 1.65, m + 1.65, 3.3, 3.62, 0, 0.28, '#6e7478');
          out.box('metal', f, m - 2, m + 2, 3.72, 3.78, 0, Math.min(2.2, Math.max(0.5, h.dist)), '#7f8f98');
        } else if (R(62 + k) < 0.35) {
          out.drum('metal', f.x + f.ex * m + f.nx * 0.25, h.h - 0.9, f.z + f.ez * m + f.nz * 0.25, 0.16, 0.16, 1.9, 8, '#9aa0a3');
        }
      }
    }
    if (h.kind === 5 || f.len < 2.4) continue;
    const bays = Math.max(1, Math.round(f.len / 3));
    const bay = f.len / bays;
    const { layer, start } = skinOf(h, i, f.len);
    // The pattern runs from the far end of the wall towards its start.
    const at = (k: number) => OPENINGS[layer][(start + bays - 1 - k) % 4];
    const balconies = R(5) < 0.72;
    const balcony = (fl: number, k: number) => balconies && (front || layer !== 3) && h.dist > 0.6 && h.kind !== 4 && bay > 1.9 && fl >= (front && shop ? 2 : 1) && fl < h.floors && !!at(k)?.[2];
    const railC = RAILS[Math.floor(R(6) * RAILS.length)];
    const street = h.kind !== 4 && (front || h.sees?.[i] || layer !== 3 || R(20 + i) < 0.5);
    if (street) {
      for (let k = 0; k < bays; k++) {
        const s = (k + 0.5) * bay;
        for (let fl = 0; fl < h.floors; fl++) {
          if (fl === 0 && shop && front) continue;
          const yy = y + fl * high;
          if (fl === 1 && shopAt(f.x + f.ex * s, f.z + f.ez * s, 3.6)) continue;
          if (balcony(fl, k)) {
            const a = s - bay / 2 + 0.15;
            const e = s + bay / 2 - 0.15;
            out.box('flat', f, a, e, yy + 0.04, yy + 0.17, 0, 1.02, '#E9E5DD');
            const L = e - a;
            out.panel('rail', f, a, e, yy + 0.17, yy + 1.07, 0.98, railC, 0, 0, L, 1);
            for (const [q, sg] of [[a, -1], [e, 1]] as const) {
              const g: Frame = { x: f.x + f.ex * q + f.nx * 0.98, z: f.z + f.ez * q + f.nz * 0.98, ex: -f.nx * sg, ez: -f.nz * sg, nx: f.ex * sg, nz: f.ez * sg, len: 0.98 };
              if (sg > 0) out.panel('rail', g, 0, 0.98, yy + 0.17, yy + 1.07, 0, railC, 0, 0, 1, 1);
              else out.panel('rail', { ...g, x: g.x - f.nx * 0.98, z: g.z - f.nz * 0.98 }, 0, 0.98, yy + 0.17, yy + 1.07, 0, railC, 0, 0, 1, 1);
            }
            if (hash(h.seed + k, fl) < 0.3) {
              // Washing on the line.
              const cloth = ['#8f3b3f', '#c9a75a', '#4d6b8f', '#b98a94', '#6f9184', '#d8d4ca', '#5f5670', '#ece9e2'];
              for (let w = 0; w < 3; w++) {
                const c0 = a + 0.25 + w * (L / 3.2);
                out.panel('flat', f, c0, c0 + 0.5, yy + 1.15, yy + 1.95, 0.7, cloth[Math.floor(hash(k + w, h.seed * 50 + fl) * 8)], 0, 0, 1, 1);
                out.panel('flat', { ...f, x: f.x + f.ex * f.len + f.nx * 1.4, z: f.z + f.ez * f.len + f.nz * 1.4, ex: -f.ex, ez: -f.ez, nx: -f.nx, nz: -f.nz }, f.len - c0 - 0.5, f.len - c0, yy + 1.15, yy + 1.95, 0.7, cloth[Math.floor(hash(k + w, h.seed * 50 + fl) * 8)], 0, 0, 1, 1);
              }
            }
          } else if (layer !== 1 && at(k) && !balcony(fl + 1, k)) {
            // Concrete sunshade over the window that is really there.
            const [p0, p1] = at(k)!;
            const e = (bays - 1 - k) * bay;
            const [a, z] = [f.len - (e + (p1 / 256) * bay) - 0.16, f.len - (e + (p0 / 256) * bay) + 0.16];
            if (yy + 2.4 < h.h) out.box('flat', f, a, z, yy + 2.28, yy + 2.36, 0, 0.46, trim, 0.94);
          }
        }
      }
    }
    if (front && shop) {
      for (let k = 0; k < bays; k++) {
        const v = Math.floor(hash(h.seed * 31, k) * 4) / 4;
        out.panel('shop', f, k * bay + 0.12, (k + 1) * bay - 0.12, 0.05, high - 0.15, 0.07, '#ffffff', v, 0, v + 0.25, 1);
        out.box('flat', f, k * bay - 0.12, k * bay + 0.12, 0, high - 0.1, 0, 0.16, trim);
      }
      out.box('flat', f, f.len - 0.12, f.len + 0.02, 0, high - 0.1, 0, 0.16, trim);
      // Awning: a sloping sheet with a valance.
      const deep = Math.min(1.3, Math.max(0.5, h.dist));
      const aw = COLORS.awnings[Math.floor(R(8) * COLORS.awnings.length)];
      const b = out.get('flat');
      const c = rgb(aw);
      const A = (s: number, yy: number, d: number) => b.vert(f.x + f.ex * s + f.nx * d, yy, f.z + f.ez * s + f.nz * d, f.nx * 0.27, 0.96, f.nz * 0.27, s, d, c);
      const q = A(f.len - 0.1, high - 0.12, 0.05);
      A(0.1, high - 0.12, 0.05);
      A(0.1, high - 0.48, deep);
      A(f.len - 0.1, high - 0.48, deep);
      b.idx.push(q, q + 2, q + 1, q, q + 3, q + 2, q, q + 1, q + 2, q, q + 2, q + 3);
      out.box('flat', f, 0.1, f.len - 0.1, high - 0.68, high - 0.46, deep - 0.03, deep, aw);
      // Signboards, one per two or three bays.
      const boards = Math.max(1, Math.round(f.len / 7));
      for (let k = 0; k < boards; k++) {
        const w = Math.min(6.6, f.len / boards - 0.4);
        const m = ((k + 0.5) * f.len) / boards;
        const row = Math.floor(hash(h.seed * 77, k) * shops);
        out.box('flat', f, m - w / 2 - 0.05, m + w / 2 + 0.05, high + 0.02, high + 0.88, 0.0, 0.17, '#2a2c30');
        fronts.push(f.x + f.ex * m, f.z + f.ez * m, Math.atan2(f.nx, f.nz), Math.min(w, 4.6), row, h.dist);
        out.panel('signs', f, m - w / 2, m + w / 2, high + 0.07, high + 0.83, 0.185, '#ffffff', 0, 1 - (row + 1) / shops, 1, 1 - row / shops);
      }
    }
    // Air conditioners.
    if (!front && f.len > 4) {
      const units = Math.floor(R(30 + i) * Math.min(3, h.floors));
      for (let k = 0; k < units; k++) {
        const s = (Math.floor(hash(i + k, h.seed * 9) * bays) + 0.5) * bay + Math.min(bay / 2 - 0.5, 1.05);
        const yy = Math.floor(hash(k, h.seed * 11 + i) * h.floors) * high + 0.55;
        out.box('flat', f, s - 0.4, s + 0.4, yy, yy + 0.56, 0.02, 0.32, '#E7E6E1');
        out.box('flat', f, s - 0.32, s + 0.16, yy + 0.07, yy + 0.49, 0.32, 0.335, '#5E6166');
      }
    }
  }
  if (h.kind === 3 && area > 500) {
    // Plant on the roof: chillers in a row and a lift room.
    const fr = wall(h, h.front < n ? h.front : 0);
    const w = Math.sqrt(area) * 0.32;
    const g: Frame = { ...fr, x: cx - (fr.ex * w) / 2 - fr.nx * 2.4, z: cz - (fr.ez * w) / 2 - fr.nz * 2.4, len: w };
    out.box('flat', g, 0, w, h.h, h.h + 3.2, 0, 4.8, '#c3c8cc');
    for (let k = 0; k < Math.min(6, w / 3); k++) out.box('metal', g, k * 3, k * 3 + 2.2, h.h, h.h + 1.7, 6.5, 8.7, '#aab1b6');
  }
  // On the roof: black water tanks on a stand, and a stair room.
  if (h.kind === 3 || h.kind === 5) return;
  const fr = wall(h, h.front < n ? h.front : 0);
  const inside = (x: number, z: number) => {
    let odd = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, az, bx, bz] = [h.pts[i * 2], h.pts[i * 2 + 1], h.pts[j * 2], h.pts[j * 2 + 1]];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
    }
    return odd;
  };
  if (!inside(cx, cz)) return;
  const r = Math.sqrt(area);
  if (area > 60) {
    const g: Frame = { ...fr, x: cx - fr.ex * 1.3 - fr.nx * 1.2, z: cz - fr.ez * 1.3 - fr.nz * 1.2, len: 2.6 };
    const back = r * 0.18;
    out.box('flat', { ...g, x: g.x - fr.nx * back, z: g.z - fr.nz * back }, 0, 2.6, h.h, h.h + 2.4, 0, 2.4, h.color);
    out.box('flat', { ...g, x: g.x - fr.nx * back, z: g.z - fr.nz * back }, -0.2, 2.8, h.h + 2.4, h.h + 2.52, -0.2, 2.6, '#CFCBC1');
  }
  const tanks = area > 140 ? 2 : 1;
  const tankColor = R(12) < 0.62 ? COLORS.tank : R(12) < 0.85 ? '#d9d6cc' : '#2f5a7a';
  for (let k = 0; k < tanks; k++) {
    const x = cx + fr.ex * r * (k ? -0.28 : 0.28) + fr.nx * r * 0.12;
    const z = cz + fr.ez * r * (k ? -0.28 : 0.28) + fr.nz * r * 0.12;
    if (!inside(x, z)) continue;
    const s: Frame = { ...fr, x: x - fr.ex * 0.65 - fr.nx * 0.65, z: z - fr.ez * 0.65 - fr.nz * 0.65, len: 1.3 };
    out.box('flat', s, 0, 1.3, h.h, h.h + 0.5, 0, 1.3, '#9A948A');
    out.drum('smooth', x, h.h + 0.5, z, 0.56, 0.54, 1.15, 12, tankColor);
    out.drum('smooth', x, h.h + 1.65, z, 0.54, 0.16, 0.18, 12, tankColor);
  }
}

function makeDetail(t: Tile) {
  const out = new Out();
  const x0 = t.tx * T;
  const z0 = t.tz * T;
  const fronts: number[] = [];
  for (const h of t.buildings) dress(out, h, fronts);
  // Painted kerbstones. The road is on the left of each line.
  for (const k of t.kerbs) {
    const b = out.get('kerb');
    const c = rgb('#ffffff');
    let run = 0;
    for (let i = 0; i + 3 < k.length; i += 2) {
      const ax = x0 + k[i] / 100;
      const az = z0 + k[i + 1] / 100;
      const bx = x0 + k[i + 2] / 100;
      const bz = z0 + k[i + 3] / 100;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const ex = (bx - ax) / len;
      const ez = (bz - az) / len;
      const nx = ez;
      const nz = -ex; // towards the road
      const P = (x: number, z: number, d: number, y: number, u: number, v: number, up: boolean) => b.vert(x + nx * d, y, z + nz * d, up ? 0 : nx, up ? 1 : 0, up ? 0 : nz, u, v, c);
      const u0 = run;
      const u1 = run + len;
      let q = P(bx, bz, 0.03, -0.02, u1, 0, false);
      P(ax, az, 0.03, -0.02, u0, 0, false);
      P(ax, az, 0.03, 0.19, u0, 0.9, false);
      P(bx, bz, 0.03, 0.19, u1, 0.9, false);
      b.idx.push(q, q + 1, q + 2, q, q + 2, q + 3);
      q = P(ax, az, 0.03, 0.19, u0, 0.1, true);
      P(bx, bz, 0.03, 0.19, u1, 0.1, true);
      P(bx, bz, -0.2, 0.19, u1, 0.9, true);
      P(ax, az, -0.2, 0.19, u0, 0.9, true);
      b.idx.push(q, q + 1, q + 2, q, q + 2, q + 3);
      run += len;
    }
  }
  const ground = (x: number, z: number) => {
    const i = Math.floor((x - x0) / 2);
    const j = Math.floor((z - z0) / 2);
    return i < 0 || j < 0 || i >= T / 2 || j >= T / 2 ? 255 : t.grid[j * (T / 2) + i];
  };
  const own = (x: number, z: number) => x >= x0 && x < x0 + T && z >= z0 && z < z0 + T;
  // No poles or wires along the airport's terminals.
  const ends = meta.sites.find((s) => s.id === 'airport')?.parts ?? [];
  const clearOf = (x: number, z: number) => ends.every((p) => {
    const [c, n] = [Math.cos(p.angle), Math.sin(p.angle)];
    const [u, v] = [(x - p.x) * c + (z - p.z) * n, -(x - p.x) * n + (z - p.z) * c];
    return Math.abs(u) > p.long / 2 + 26 || Math.abs(v) > p.short / 2 + 30;
  });
  const taken = (x: number, z: number, r: number) => {
    for (const h of t.buildings) {
      const n = h.pts.length / 2;
      let odd = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [ax, az, bx, bz] = [h.pts[i * 2], h.pts[i * 2 + 1], h.pts[j * 2], h.pts[j * 2 + 1]];
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
        const dx = bx - ax;
        const dz = bz - az;
        const k = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if ((x - ax - dx * k) ** 2 + (z - az - dz * k) ** 2 < r * r) return true;
      }
      if (odd) return true;
    }
    return false;
  };
  const trees: number[] = [];
  const lamps: number[] = [];
  // kind: 0-7 street trees, 8-10 palms
  const plant = (x: number, z: number, kind: number, height: number) => trees.push(x, z, kind, height, hash(x, z) * 6.28);
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  const mark = (x: number, z: number, dx: number, dz: number, len: number, wide: number, color: string) => {
    const f: Frame = { x: x - (dx * len) / 2 + (dz * wide) / 2, z: z - (dz * len) / 2 - (dx * wide) / 2, ex: dx, ez: dz, nx: dz, nz: -dx, len };
    const b = out.get('flat');
    const c = rgb(color);
    const V = (s: number, d: number) => b.vert(f.x + dx * s - dz * d, 0.042, f.z + dz * s + dx * d, 0, 1, 0, 0, 0, c);
    const q = V(0, 0);
    V(len, 0);
    V(len, wide);
    V(0, wide);
    b.idx.push(q, q + 2, q + 1, q, q + 3, q + 2);
  };
  for (const e of streets.within(x0, z0, x0 + T, z0 + T)) {
    const cls = streets.cls[e];
    const w = streets.width[e];
    const len = streets.length[e];
    const big = cls <= Road.Tertiary;
    const clear = (n: number) => (streets.out[n].length + (streets.oneway[e] ? 1 : 0) > 2 ? w / 2 + 3 : 0);
    const a = clear(streets.from[e]);
    const b = len - clear(streets.to[e]);
    if (big && w >= 6) {
      for (let s = Math.max(1.5, a + 1); s < b - 1; s += 6) {
        streets.sample(e * 2, s, p);
        if (own(p.x, p.z) && ground(p.x, p.z) === 1) mark(p.x, p.z, p.dx, p.dz, 2.4, 0.13, streets.oneway[e] ? '#ECECE4' : '#F0D26A');
      }
    }
    // Zebra crossings and stop lines at signals.
    for (const d of [e * 2, e * 2 + 1]) {
      const s = len - w / 2 - 4.2;
      if (s < 0 || !streets.signalled(d)) continue;
      streets.sample(d, s, p);
      if (!own(p.x, p.z)) continue;
      for (let k = -w / 2 + 0.7; k < w / 2 - 0.3; k += 1.05) mark(p.x - p.dz * k, p.z + p.dx * k, p.dx, p.dz, 2.6, 0.5, '#F2F2EA');
      if (!(streets.oneway[e] && d & 1)) {
        const q = streets.oneway[e] ? 0 : w / 4;
        const f = { x: p.x - p.dx * 2.4 + p.dz * q, z: p.z - p.dz * 2.4 - p.dx * q };
        mark(f.x, f.z, -p.dz, p.dx, streets.oneway[e] ? w - 0.6 : w / 2 - 0.4, 0.32, '#F2F2EA');
      }
    }
    // Trees and lamps along both sides.
    if (cls <= Road.Living) {
      const step = big ? 13 : 19;
      for (const side of [-1, 1]) {
        for (let s = step * (0.3 + 0.4 * hash(e, side)); s < len - 4; s += step * (0.8 + 0.5 * hash(e + s, side))) {
          streets.sample(e * 2, s, p);
          const off = w / 2 + (big ? 0.95 : 0.75);
          const x = p.x - p.dz * off * side;
          const z = p.z + p.dx * off * side;
          if (!own(x, z) || ground(x, z) === 1 || ground(x, z) === 5 || !clearOf(x, z)) continue;
          // The canopy map misses young trees: a few saplings along the kerb.
          const u = hash(x, z);
          if (u < 0.06 && !taken(x, z, 1.1)) plant(x, z, 4 + Math.floor(hash(z, x) * 4), 2.6 + 20 * u);
        }
        // Lamps on both sides of main roads, one side of the lanes.
        if (big || (side > 0 && len > 16)) {
          for (let s = big ? 8 + (side > 0 ? 15 : 0) : Math.min(11, len / 2); s < len - 5; s += big ? 30 : 34) {
            streets.sample(e * 2, s, p);
            const off = w / 2 + 0.4;
            const x = p.x - p.dz * off * side;
            const z = p.z + p.dx * off * side;
            if (own(x, z) && ground(x, z) !== 1 && !taken(x, z, 0.4) && clearOf(x, z)) lamps.push(x, z, Math.atan2(p.dz * side, -p.dx * side));
          }
        }
      }
    }
  }
  // Electric poles along one side of every smaller street, their cables, and what else stands at the kerb.
  const props: number[] = [];
  const put = (kind: number, x: number, z: number, turn: number) => props.push(kind, x, z, turn);
  const poles: Array<{ x: number; z: number }> = [];
  const q0 = { x: 0, z: 0, dx: 0, dz: 0 };
  const wired = (e: number) => streets.cls[e] >= Road.Secondary && streets.cls[e] <= Road.Living && streets.length[e] > 18;
  const count = (e: number) => Math.max(1, Math.round(streets.length[e] / 29));
  const pole = (e: number, k: number) => {
    streets.sample(e * 2, ((k + 0.5) * streets.length[e]) / count(e), q0);
    const off = streets.width[e] / 2 + (streets.cls[e] <= Road.Tertiary ? 1.7 : 0.35);
    return { x: q0.x + q0.dz * off, z: q0.z - q0.dx * off, dx: q0.dx, dz: q0.dz };
  };
  const cable = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, sag: number, r = 0.011) => {
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const n = Math.max(3, Math.min(8, Math.round(len / 4)));
    const [nx, nz] = [(-(bz - az) / len) * r, ((bx - ax) / len) * r];
    const b = out.get('flat');
    const c = rgb('#17181a');
    let last = -1;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const [x, y, z] = [ax + (bx - ax) * u, ay + (by - ay) * u - sag * 4 * u * (1 - u), az + (bz - az) * u];
      const v = b.vert(x, y + r, z, 0, 1, 0, 0, 0, c);
      b.vert(x, y - r, z, 0, 1, 0, 0, 0, c);
      b.vert(x + nx, y, z + nz, 0, 1, 0, 0, 0, c);
      b.vert(x - nx, y, z - nz, 0, 1, 0, 0, 0, c);
      if (last >= 0) for (const [p, q] of [[0, 1], [2, 3]]) b.idx.push(last + p, last + q, v + p, v + p, last + q, v + q, last + p, v + p, last + q, v + p, v + q, last + q);
      last = v;
    }
  };
  const span = (a: { x: number; z: number; dx: number; dz: number }, b: { x: number; z: number; dx: number; dz: number }) => {
    const u = hash(a.x, b.z);
    // Across the arms: the pole's own arms lie square to the street.
    for (const [w, y] of [[0.69, 8.12], [0, 8.12], [-0.69, 8.12], [0.5, 7.52], [-0.5, 7.52]]) cable(a.x + a.dz * w, y, a.z - a.dx * w, b.x + b.dz * w, y, b.z - b.dx * w, 0.35 + 0.25 * hash(w * 9, u));
    // Television and internet cables, slung lower and never two alike.
    for (let i = 0; i < 2 + u * 3; i++) cable(a.x, 6.7 - i * 0.22, a.z, b.x, 6.6 - i * 0.24 - 0.2 * hash(i, u), b.z, 0.5 + 0.55 * hash(u, i), 0.014 + 0.012 * hash(i, u * 7));
  };
  for (const e of streets.within(x0 - 4, z0 - 4, x0 + T + 4, z0 + T + 4)) {
    const cls = streets.cls[e];
    const len = streets.length[e];
    const w = streets.width[e];
    if (wired(e)) {
      const n = count(e);
      for (let k = 0; k < n; k++) {
        const a = pole(e, k);
        if (!own(a.x, a.z) || !clearOf(a.x, a.z)) continue;
        if (!taken(a.x, a.z, 0.16) && ground(a.x, a.z) !== 5) {
          put(k === 0 && n > 2 && hash(e, 77) < 0.1 && !taken(a.x, a.z, 1.2) ? PROP.transformer : PROP.pole, a.x, a.z, Math.atan2(-a.dz, a.dx));
          poles.push(a);
        }
        if (k + 1 < n) span(a, pole(e, k + 1));
        else {
          // On over the junction to the street that carries straight on.
          let best = -1;
          let turn = 0.3;
          for (const d of streets.out[streets.end(e * 2)]) {
            if (d >> 1 === e || !wired(d >> 1)) continue;
            streets.sample(d, 1, q0);
            const c = q0.dx * a.dx + q0.dz * a.dz;
            if (c > turn) [turn, best] = [c, d];
          }
          if (best >= 0) span(a, pole(best >> 1, best & 1 ? count(best >> 1) - 1 : 0));
        }
      }
    }
    // Stalls, carts, boxes and bins: one of each kind at most to a stretch of street, by chance.
    if (cls >= Road.Primary && cls <= Road.Living && len > 26) {
      const busy = cls <= Road.Tertiary;
      const odds: Array<[number, number, number]> = [
        [PROP.tea, busy ? 0.3 : 0.1, 1.25], [PROP.coconut, busy ? 0.22 : 0.05, 0.85], [PROP.istri, busy ? 0.03 : 0.12, 0.9], [PROP.fruit, busy ? 0.16 : 0.09, 1],
        [PROP.pillar, 0.22, 0.45], [PROP.bins, 0.2, 0.8], [PROP.bench, busy ? 0.18 : 0.06, 0.6],
      ];
      odds.forEach(([kind, share, r], i) => {
        if (hash(e * 3.1 + i, len) > share) return;
        const side = hash(e, i * 5) < 0.5 ? 1 : -1;
        streets.sample(e * 2, len * (0.14 + 0.72 * hash(i * 11, e)), q0);
        const off = w / 2 + (busy ? 2.2 : 0.15 + r);
        const [x, z] = [q0.x - q0.dz * off * side, q0.z + q0.dx * off * side];
        const g = ground(x, z);
        if (!own(x, z) || g === 1 || g === 5 || g === 7 || taken(x, z, r) || poles.some((p) => Math.hypot(p.x - x, p.z - z) < r + 0.5)) return;
        for (let k = 0; k < props.length; k += 4) if (Math.hypot(props[k + 1] - x, props[k + 2] - z) < r + 1.4) return;
        put(kind, x, z, Math.atan2(q0.dz * side, -q0.dx * side));
      });
    }
  }
  // A drooping line from the nearest pole to each house.
  for (const h of t.buildings) {
    if (h.kind === 6 || h.front >= h.pts.length / 2 || hash(h.seed * 41, 2) < 0.18) continue;
    const f = wall(h, h.front);
    const u = 0.2 + 0.6 * hash(h.seed * 41, 7);
    const [x, z] = [f.x + f.ex * f.len * u, f.z + f.ez * f.len * u];
    let best: { x: number; z: number } | null = null;
    let reach = 24;
    for (const p of poles) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < reach && (p.x - x) * f.nx + (p.z - z) * f.nz > 0.5) [best, reach] = [p, d];
    }
    if (best) cable(best.x, 6.9 + 0.5 * hash(h.seed, 8), best.z, x, Math.min(h.h - 0.25, 5.6 + hash(h.seed, 9)), z, 0.25 + 0.03 * reach, 0.012);
  }
  // Real trees at their real height, each of a kind that grows in such a place.
  for (let i = 0; i < t.trees.length; i += 3) {
    const [x, z, high] = [x0 + t.trees[i] / 100, z0 + t.trees[i + 1] / 100, t.trees[i + 2] / 100];
    plant(x, z, planted(x, z, high), high);
  }
  // Palms line the back of the beach.
  for (let j = 0; j < T / 2; j += 4) for (let i = 0; i < T / 2; i += 4) {
    const x = x0 + (i + hash(i + t.tx * 7, j)) * 2 + 1;
    const z = z0 + (j + hash(j, i + t.tz * 5)) * 2 + 1;
    if (t.grid[j * (T / 2) + i] === 4 && ground(x - 14, z) !== 4 && ground(x - 14, z) !== 255 && hash(z, x) < 0.35 && !taken(x, z, 1)) plant(x, z, 10 + Math.floor(hash(x, z) * 3), 9);
  }
  // Compound walls with a gate, between a house and its street.
  const walls: number[] = [];
  for (const h of t.buildings) {
    if (h.kind === 6 || h.kind === 1 || h.kind === 5 || h.front >= h.pts.length / 2 || h.dist < 1.5 || h.dist > 16 || hash(h.seed * 71, 3) < 0.12) continue;
    const f = wall(h, h.front);
    if (f.len < 4 || isShop(h, f)) continue;
    const d = Math.min(h.dist - 0.45, 5.5);
    const tall = 1.25 + hash(h.seed * 19, 1) * 0.6;
    const color = hash(h.seed * 19, 2) < 0.6 ? h.color : '#B4AEA2';
    const gate = Math.min(3.4, f.len * 0.4);
    const g0 = (f.len - gate) * (hash(h.seed * 19, 4) < 0.5 ? 0.12 : 0.85);
    const [a0, a1] = [-1.1, f.len + 1.1];
    const P = (q: number, e: number) => [f.x + f.ex * q + f.nx * e, f.z + f.ez * q + f.nz * e] as const;
    const free = (q: number, e: number) => {
      const [x, z] = P(q, e);
      const g = ground(x, z);
      return g !== 1 && g !== 2 && g !== 5 && g !== 255 && !taken(x, z, 0.12);
    };
    const run = (q0: number, q1: number) => {
      if (q1 - q0 < 0.6) return;
      for (let q = q0; q <= q1; q += Math.min(1.5, q1 - q0)) if (!free(q, d)) return;
      out.box('flat', f, q0, q1, -0.05, tall, d - 0.1, d + 0.1, color, 0.95);
      out.box('flat', f, q0 - 0.04, q1 + 0.04, tall, tall + 0.08, d - 0.15, d + 0.15, '#C2BDB2');
      for (const e of [d - 0.1, d + 0.1]) walls.push(...P(e < d ? q0 : q1, e), ...P(e < d ? q1 : q0, e));
    };
    if (free(g0 + gate / 2, d + 0.95) && h.kind === 0 && hash(h.seed * 19, 11) < 0.55) put(PROP.kolam, ...P(g0 + gate / 2, d + 0.95), Math.atan2(f.nx, f.nz));
    if (hash(h.seed * 19, 12) < 0.12 && free(g0 - 1.2, d + 0.5)) put(PROP.drum, ...P(g0 - 1.2, d + 0.5), Math.atan2(f.nx, f.nz));
    run(a0, g0);
    run(g0 + gate, a1);
    if (free(g0, d) && free(g0 + gate, d)) {
      for (const q of [g0 - 0.18, g0 + gate + 0.18]) {
        out.box('flat', f, q - 0.2, q + 0.2, 0, tall + 0.35, d - 0.2, d + 0.2, color);
        out.box('flat', f, q - 0.26, q + 0.26, tall + 0.35, tall + 0.43, d - 0.26, d + 0.26, '#C2BDB2');
      }
      // One leaf of the gate stands open.
      const paintwork = ['#2f3236', '#5c2f2a', '#3a4d44', '#6b6f73'][Math.floor(hash(h.seed * 19, 6) * 4)];
      const steel = (leaf: Frame, len: number) => {
        for (const y of [0.12, tall * 0.55, tall - 0.05]) out.box('metal', leaf, 0, len, y, y + 0.05, -0.02, 0.02, paintwork);
        for (let q = 0; q <= len + 0.01; q += len / 9) out.box('metal', leaf, q - 0.012, q + 0.012, 0.1, tall, -0.012, 0.012, paintwork);
        out.box('metal', leaf, 0.04, len - 0.04, 0.14, tall * 0.52, -0.008, 0.008, paintwork);
      };
      const [x1, z1] = P(g0, d);
      steel({ ...f, x: x1, z: z1 }, gate / 2);
      const [x2, z2] = P(g0 + gate, d);
      steel({ x: x2, z: z2, ex: -f.nx, ez: -f.nz, nx: f.ex, nz: f.ez, len: gate / 2 }, gate / 2);
    }
    // Sides, back to the house.
    for (const q of [a0, a1]) {
      let ok = true;
      for (let e = 0.3; e < d; e += 1) ok &&= free(q, e);
      if (!ok || d < 1.2) continue;
      const [x, z] = P(q, 0);
      out.box('flat', { x, z, ex: f.nx, ez: f.nz, nx: -f.ex, nz: -f.ez, len: d }, 0, d - 0.1, -0.05, tall - 0.02, -0.08, 0.08, color, 0.9);
    }
  }
  return { meshes: out.meshes(), trees: new Float32Array(trees), lamps: new Float32Array(lamps), walls: new Float32Array(walls), props: new Float32Array(props), fronts: new Float32Array(fronts) };
}

const send = (r: Reply, meshes: Mesh[] = [], more: ArrayBufferLike[] = []) =>
  (self as unknown as Worker).postMessage(r, [...meshes.flatMap((m) => [m.position.buffer, m.normal.buffer, m.uv.buffer, m.color.buffer, m.index.buffer]), ...more] as Transferable[]);

self.onmessage = async (ev: MessageEvent<Request>) => {
  const r = ev.data;
  if (r.type === 'init') {
    meta = r.meta;
    base = r.base;
    shops = r.shops;
    streets = new Streets(await inflate(`${base}map/streets.bin`));
    try {
      for (const [x, z, , , row] of (await (await fetch(`${base}map/signs.json`)).json()) as number[][]) {
        if (row !== 0) continue;
        const k = `${Math.floor(x / T)},${Math.floor(z / T)}`;
        const l = trade.get(k);
        if (l) l.push(x, z);
        else trade.set(k, [x, z]);
      }
    } catch {
      // Names are a nicety; the city stands without them.
    }
    send({ type: 'ready' });
  } else if (r.type === 'pack') {
    try {
      const buf = await inflate(`${base}map/t_${r.id}.bin`);
      const v = new DataView(buf);
      let o = 4;
      for (let k = v.getUint32(0, true); k > 0; k--) {
        const size = v.getUint32(o, true);
        const t = parse(buf, o + 4);
        o += 4 + size;
        const key = `${t.tx},${t.tz}`;
        cache.set(key, t);
        const meshes = makeBase(t);
        const total = t.buildings.reduce((n, b) => n + b.pts.length, 0);
        const solids: Solids = { pts: new Float32Array(total), count: new Uint16Array(t.buildings.length), h: new Float32Array(t.buildings.length) };
        let at = 0;
        t.buildings.forEach((b, i) => {
          solids.pts.set(b.pts, at);
          at += b.pts.length;
          solids.count[i] = b.pts.length / 2;
          solids.h[i] = b.h;
        });
        send({ type: 'tile', pack: r.id, key, x: t.tx * T, z: t.tz * T, meshes, solids, grid: t.grid.slice() }, meshes, [solids.pts.buffer, solids.count.buffer, solids.h.buffer]);
      }
    } catch (e) {
      console.warn(e);
    }
    send({ type: 'packDone', pack: r.id });
  } else if (r.type === 'detail') {
    const t = cache.get(r.key);
    const d = t ? makeDetail(t) : { meshes: [], trees: new Float32Array(), lamps: new Float32Array(), walls: new Float32Array(), props: new Float32Array(), fronts: new Float32Array() };
    send({ type: 'detail', key: r.key, ...d }, d.meshes, [d.trees.buffer, d.lamps.buffer, d.walls.buffer, d.props.buffer, d.fronts.buffer]);
  } else for (const k of r.keys) cache.delete(k);
};
