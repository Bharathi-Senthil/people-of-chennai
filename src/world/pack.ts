import { COLORS } from '../config';

/** The tile format written by scripts/map/build-map.py. */
export const T = 256;
export const FLOOR = 3.1;

export interface Building {
  pts: Float32Array;
  floors: number;
  kind: number;
  front: number;
  dist: number;
  road: number;
  h: number;
  color: string;
  seed: number;
}

export interface Tile {
  tx: number;
  tz: number;
  surfaces: Array<{ kind: number; v: Uint16Array; i: Uint16Array | Uint32Array }>;
  buildings: Building[];
  kerbs: Uint16Array[];
  trees: Uint16Array;
  grid: Uint8Array;
}

export const hash = (a: number, b: number) => {
  const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

export function parse(buf: ArrayBuffer, o: number): Tile {
  const v = new DataView(buf);
  const tx = v.getInt16(o, true);
  const tz = v.getInt16(o + 2, true);
  const [ns, nb, nk, nt] = [4, 6, 8, 10].map((k) => v.getUint16(o + k, true));
  o += 12;
  const surfaces: Tile['surfaces'] = [];
  for (let s = 0; s < ns; s++) {
    const kind = v.getUint8(o);
    const n = v.getUint32(o + 1, true);
    const m = v.getUint32(o + 5, true);
    o += 9;
    const vs = new Uint16Array(buf.slice(o, o + n * 4));
    o += n * 4;
    const wide = n >= 65536;
    const i = wide ? new Uint32Array(buf.slice(o, o + m * 4)) : new Uint16Array(buf.slice(o, o + m * 2));
    o += m * (wide ? 4 : 2);
    surfaces.push({ kind, v: vs, i });
  }
  const x0 = tx * T;
  const z0 = tz * T;
  const buildings: Building[] = [];
  for (let k = 0; k < nb; k++) {
    const [n, floors, kind, front, dist, road] = [0, 1, 2, 3, 4, 5].map((q) => v.getUint8(o + q));
    o += 6;
    const p = new Int16Array(buf.slice(o, o + n * 4));
    o += n * 4;
    const pts = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      pts[i * 2] = x0 + p[i * 2] / 50;
      pts[i * 2 + 1] = z0 + p[i * 2 + 1] / 50;
    }
    const seed = hash(pts[0], pts[1]);
    const h = kind === 3 ? floors * 3.6 + 1 : kind === 5 ? Math.max(5.5, floors * 3.4) : kind === 6 ? 2.6 + seed * 0.7 : kind === 4 ? floors * 3.7 : floors * FLOOR;
    const civic = ['#E9DFC8', '#D9B48A', '#E6D3B1', '#C98F6B', '#EDE6D6', '#D7C4A0'];
    const glass = ['#ffffff', '#c9e4f7', '#bfe6e0', '#f0d9b8', '#d3d9f2', '#cfd6dc'];
    const shed = ['#B9B6AE', '#C7BFB0', '#A9AFB3', '#C2B59E'];
    const list = kind === 3 ? glass : kind === 4 ? civic : kind === 5 ? shed : COLORS.facades;
    buildings.push({ pts, floors, kind, front, dist: dist / 10, road, h, seed, color: list[Math.floor(hash(pts[1], pts[0]) * list.length)] });
  }
  const kerbs: Uint16Array[] = [];
  for (let k = 0; k < nk; k++) {
    const n = v.getUint16(o, true);
    kerbs.push(new Uint16Array(buf.slice(o + 2, o + 2 + n * 4)));
    o += 2 + n * 4;
  }
  const trees = new Uint16Array(buf.slice(o, o + nt * 4));
  o += nt * 4;
  return { tx, tz, surfaces, buildings, kerbs, trees, grid: new Uint8Array(buf.slice(o, o + (T / 2) ** 2)) };
}

/** Every tile in an unpacked file. */
export function* tilesIn(buf: ArrayBuffer) {
  const v = new DataView(buf);
  let o = 4;
  for (let k = v.getUint32(0, true); k > 0; k--) {
    yield parse(buf, o + 4);
    o += 4 + v.getUint32(o, true);
  }
}
