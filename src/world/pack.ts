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
  /** Roof as seen from space, 0..255. */
  roof: [number, number, number];
  seed: number;
  /** Walls one sees from a street. */
  sees?: boolean[];
}

export interface Tile {
  tx: number;
  tz: number;
  surfaces: Array<{ kind: number; v: Uint16Array; i: Uint16Array | Uint32Array }>;
  buildings: Building[];
  kerbs: Uint16Array[];
  /** x, z from the corner and height, centimetres. */
  trees: Uint16Array;
  grid: Uint8Array;
}

export const hash = (a: number, b: number) => {
  const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

/** House paints by how often one meets them: mostly whites and creams gone a little grey, bare cement, and now and then a bold one. */
const PAINTS: Array<[string, number]> = [
  ['#E9E5DB', 15], ['#E1D9C8', 14], ['#EAE0C9', 10], ['#D9D1BF', 9], ['#CFCBC2', 8], ['#BEBAB1', 5], ['#A8A39A', 6], ['#E2CFA2', 7], ['#DFC2A6', 6],
  ['#D8B8AA', 4], ['#C2CBB4', 4], ['#BBC9D0', 4], ['#C9A367', 3], ['#AF7351', 2.5], ['#7FA8A0', 1.2], ['#B3A6BC', 1], ['#A8AF78', 0.9], ['#8D5344', 1.1],
];
const PAINT_SUM = PAINTS.reduce((a, p) => a + p[1], 0);
function paint(u: number) {
  let k = u * PAINT_SUM;
  for (const [c, w] of PAINTS) if ((k -= w) <= 0) return c;
  return PAINTS[0][0];
}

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
    const roof = [6, 7, 8].map((q) => v.getUint8(o + q)) as [number, number, number];
    o += 9;
    const p = new Int16Array(buf.slice(o, o + n * 4));
    o += n * 4;
    const pts = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      pts[i * 2] = x0 + p[i * 2] / 50;
      pts[i * 2 + 1] = z0 + p[i * 2 + 1] / 50;
    }
    const seed = hash(pts[0], pts[1]);
    const h = kind === 3 ? floors * 3.6 + 1 : kind === 5 ? Math.max(5.5, floors * 3.4) : kind === 6 ? 2.6 + seed * 0.7 : kind === 4 ? floors * 3.7 : floors * FLOOR;
    const civic = ['#E3DBC9', '#D6BC97', '#DFD0B2', '#B98A69', '#E8E3D8', '#CFC3AA', '#D8D5CC'];
    const glass = ['#ffffff', '#c9e4f7', '#bfe6e0', '#f0d9b8', '#d3d9f2', '#cfd6dc'];
    const shed = ['#B9B6AE', '#C7BFB0', '#A9AFB3', '#C2B59E'];
    const list = kind === 3 ? glass : kind === 4 ? civic : shed;
    const u = hash(pts[1], pts[0]);
    buildings.push({ pts, floors, kind, front, dist: dist / 10, road, h, seed, roof, color: kind >= 3 && kind <= 5 ? list[Math.floor(u * list.length)] : paint(u) });
  }
  const kerbs: Uint16Array[] = [];
  for (let k = 0; k < nk; k++) {
    const n = v.getUint16(o, true);
    kerbs.push(new Uint16Array(buf.slice(o + 2, o + 2 + n * 4)));
    o += 2 + n * 4;
  }
  const trees = new Uint16Array(buf.slice(o, o + nt * 6));
  o += nt * 6;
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
