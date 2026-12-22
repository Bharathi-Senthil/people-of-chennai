import { Color, ShapeUtils, Vector2 } from 'three';
import { COLORS } from '../config';
import { coastAt, inflate, type MapMeta } from './geo';
import { FLOOR, T, hash, parse, type Building, type Tile } from './pack';
import { Streets, Road } from './streets';

/**
 * Turns map tiles into geometry, off the main thread.
 *   base    ground, roads and every building as painted walls and a roof: seen from far away
 *   detail  what you only see from the street: shops, balconies, sunshades, parapets, tanks, kerbs, markings
 */
type Mat = 'concrete' | 'window' | 'facade' | 'glass' | 'flat' | 'shop' | 'signs' | 'rail' | 'smooth' | 'kerb' | 'asphalt' | 'paving' | 'ground' | 'grass' | 'sand' | 'canal' | 'court' | 'ballast' | 'metal' | 'roof';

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
  | { type: 'detail'; key: string; meshes: Mesh[]; trees: Float32Array; lamps: Float32Array };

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
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: [number, number, number], k = 1) {
    this.pos.push(x, y, z);
    this.nor.push(nx * 127, ny * 127, nz * 127, 0);
    this.uv.push(u, v);
    this.col.push(Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k), 255);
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
  ['ground', '#a89c88', 0], ['asphalt', COLORS.asphalt, 0.03], ['paving', COLORS.sidewalk, 0.16], ['grass', '#8CC063', 0.05], ['sand', COLORS.sand, 0.04],
  ['canal', '#4b5a4a', 0.012], ['court', '#a78e68', 0.06], ['ballast', '#7d766c', 0.07], ['paving', '#b7ac9b', 0.04],
];

function makeBase(t: Tile): Mesh[] {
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
      b.vert(x, yy, z, 0, 1, 0, x / 11, -z / 11, c);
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
      const bays = Math.max(1, Math.round(f.len / 3));
      const blank = f.len < 1.7 && mat === 'facade';
      const off = Math.floor(hash(h.seed * 97, i) * 4) / 4;
      const [u0, u1, v1] = blank ? [0.01, 0.01, 0.01] : [off, off + bays / 4, vs];
      const q = b.vert(f.x + f.ex * f.len, -0.1, f.z + f.ez * f.len, f.nx, 0, f.nz, u0, blank ? 0.01 : 0, c, 0.78);
      b.vert(f.x, -0.1, f.z, f.nx, 0, f.nz, u1, blank ? 0.01 : 0, c, 0.78);
      b.vert(f.x, h.h, f.z, f.nx, 0, f.nz, u1, v1, c);
      b.vert(f.x + f.ex * f.len, h.h, f.z + f.ez * f.len, f.nx, 0, f.nz, u0, v1, c);
      b.idx.push(q, q + 1, q + 2, q, q + 2, q + 3);
    }
    // Roof.
    const r = out.get('roof');
    const rc = rgb(h.kind === 5 ? ['#8d9aa0', '#a7a39a', '#7f8f86', '#b0705a'][Math.floor(h.seed * 4)] : h.kind === 6 ? ['#5c7f9a', '#b8623f', '#8d9aa0', '#4f7d5a'][Math.floor(h.seed * 4)] : ['#c9bba6', '#b9ab98', '#c4917a', '#d3c9b8'][Math.floor(h.seed * 4)]);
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
  return out.meshes();
}

const RAILS = ['#2B2E33', '#2B2E33', '#F2F0EA', '#2F5D43', '#3F6F6B'];

function dress(out: Out, h: Building) {
  const n = h.pts.length / 2;
  const R = (k: number) => hash(h.seed * 1000, k);
  const y = 0;
  const trim = R(1) < 0.5 ? COLORS.ledge : `#${new Color(h.color).offsetHSL(0, -0.05, -0.1).getHexString()}`;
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
      if (f.len > 9) for (let k = 0; k <= bays; k += 2) out.box('concrete', f, (k * f.len) / bays - 0.28, (k * f.len) / bays + 0.28, 0, 4.1, 0.15, 0.6, '#d9d4c8');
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
    out.box('flat', f, -0.03, f.len + 0.03, h.h + ph, h.h + ph + 0.07, -0.2, 0.05, COLORS.ledge);
    if (h.kind === 5 || f.len < 2.4) continue;
    const bays = Math.max(1, Math.round(f.len / 3));
    const bay = f.len / bays;
    const pattern = Math.floor(R(5) * 5);
    const balcony = (fl: number, k: number) =>
      front && h.dist > 0.6 && h.kind !== 4 && bay > 1.9 && fl >= (shop ? 2 : 1) && fl < h.floors && (pattern === 0 || (pattern < 3 && k % 2 === 0) || (pattern === 3 && hash(h.seed + fl, k) < 0.5));
    const railC = RAILS[Math.floor(R(6) * RAILS.length)];
    const street = front || (h.dist < 14 && R(20 + i) < 0.6);
    if (street) {
      for (let k = 0; k < bays; k++) {
        const s = (k + 0.5) * bay;
        for (let fl = 0; fl < h.floors; fl++) {
          if (fl === 0 && shop && front) continue;
          const yy = y + fl * high;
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
            if (hash(h.seed + k, fl) < 0.4) {
              // Washing on the line.
              const cloth = ['#E63946', '#FFBE0B', '#3A86FF', '#F15BB5', '#06D6A0', '#FB8500', '#8338EC', '#FFFFFF'];
              for (let w = 0; w < 3; w++) {
                const c0 = a + 0.25 + w * (L / 3.2);
                out.panel('flat', f, c0, c0 + 0.5, yy + 1.15, yy + 1.95, 0.7, cloth[Math.floor(hash(k + w, h.seed * 50 + fl) * 8)], 0, 0, 1, 1);
                out.panel('flat', { ...f, x: f.x + f.ex * f.len + f.nx * 1.4, z: f.z + f.ez * f.len + f.nz * 1.4, ex: -f.ex, ez: -f.ez, nx: -f.nx, nz: -f.nz }, f.len - c0 - 0.5, f.len - c0, yy + 1.15, yy + 1.95, 0.7, cloth[Math.floor(hash(k + w, h.seed * 50 + fl) * 8)], 0, 0, 1, 1);
              }
            }
          } else if (!balcony(fl + 1, k)) out.box('flat', f, s - bay * 0.32, s + bay * 0.32, yy + 2.36, yy + 2.44, 0, 0.5, trim);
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
    out.box('flat', { ...g, x: g.x - fr.nx * back, z: g.z - fr.nz * back }, -0.2, 2.8, h.h + 2.4, h.h + 2.52, -0.2, 2.6, COLORS.ledge);
  }
  const tanks = area > 140 ? 2 : 1;
  for (let k = 0; k < tanks; k++) {
    const x = cx + fr.ex * r * (k ? -0.28 : 0.28) + fr.nx * r * 0.12;
    const z = cz + fr.ez * r * (k ? -0.28 : 0.28) + fr.nz * r * 0.12;
    if (!inside(x, z)) continue;
    const s: Frame = { ...fr, x: x - fr.ex * 0.65 - fr.nx * 0.65, z: z - fr.ez * 0.65 - fr.nz * 0.65, len: 1.3 };
    out.box('flat', s, 0, 1.3, h.h, h.h + 0.5, 0, 1.3, '#9A948A');
    out.drum('smooth', x, h.h + 0.5, z, 0.56, 0.54, 1.15, 12, COLORS.tank);
    out.drum('smooth', x, h.h + 1.65, z, 0.54, 0.16, 0.18, 12, COLORS.tank);
  }
}

function makeDetail(t: Tile) {
  const out = new Out();
  const x0 = t.tx * T;
  const z0 = t.tz * T;
  for (const h of t.buildings) dress(out, h);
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
  const plant = (x: number, z: number, kind: number, scale: number) => trees.push(x, z, kind, scale, hash(x, z) * 6.28);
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
          if (!own(x, z) || ground(x, z) === 1 || ground(x, z) === 5) continue;
          const u = hash(x, z);
          if (u < (big ? 0.62 : 0.34) && !taken(x, z, 1.1)) plant(x, z, Math.floor(hash(z, x) * 8), 0.75 + 0.45 * u);
        }
        if (big) {
          for (let s = 8 + (side > 0 ? 15 : 0); s < len - 5; s += 30) {
            streets.sample(e * 2, s, p);
            const off = w / 2 + 0.4;
            const x = p.x - p.dz * off * side;
            const z = p.z + p.dx * off * side;
            if (own(x, z) && ground(x, z) !== 1 && !taken(x, z, 0.4)) lamps.push(x, z, Math.atan2(p.dz * side, -p.dx * side));
          }
        }
      }
    }
  }
  // Rails.
  for (let i = 0; i < t.trees.length; i += 2) plant(x0 + t.trees[i] / 100, z0 + t.trees[i + 1] / 100, Math.floor(hash(i, t.tx) * 8), 1.05);
  // Parks fill with trees; palms line the back of the beach.
  for (let j = 0; j < T / 2; j += 4) {
    for (let i = 0; i < T / 2; i += 4) {
      const g = t.grid[j * (T / 2) + i];
      const x = x0 + (i + hash(i + t.tx * 7, j)) * 2 + 1;
      const z = z0 + (j + hash(j, i + t.tz * 5)) * 2 + 1;
      if (g === 3 && hash(x, z) < 0.42 && ground(x, z) === 3 && !taken(x, z, 1.4)) plant(x, z, Math.floor(hash(z, x) * 8), 0.9 + hash(x, i) * 0.5);
      // Open ground between buildings is rarely bare: neem, mango, a few palms.
      else if (g === 0 && hash(x + 3, z) < 0.085 && ground(x + 2, z) === 0 && ground(x - 2, z) === 0 && !taken(x, z, 2.2)) plant(x, z, hash(x, z + 9) < 0.2 ? 8 + Math.floor(hash(x, z) * 3) : Math.floor(hash(z, x) * 8), 0.8 + hash(x, i) * 0.5);
      else if (g === 4 && ground(x - 14, z) !== 4 && ground(x - 14, z) !== 255 && hash(z, x) < 0.35 && !taken(x, z, 1)) plant(x, z, 8 + Math.floor(hash(x, z) * 3), 1);
    }
  }
  return { meshes: out.meshes(), trees: new Float32Array(trees), lamps: new Float32Array(lamps) };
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
    const d = t ? makeDetail(t) : { meshes: [], trees: new Float32Array(), lamps: new Float32Array() };
    send({ type: 'detail', key: r.key, ...d }, d.meshes, [d.trees.buffer, d.lamps.buffer]);
  } else for (const k of r.keys) cache.delete(k);
};
