import * as THREE from 'three';
import { MeshBuilder, boxAt, cylAt, limb } from './builder';
import type { Colliders } from './colliders';
import type { MatKey, Materials } from './materials';
import { terminals } from './terminal';

/**
 * The city's well-known modern buildings, each raised on its exact mapped outline and dressed after what one sees
 * from the street. The models are ours; scripts/map/sites.json says which outlines belong to which place.
 */

export interface Part {
  x: number;
  z: number;
  long: number;
  short: number;
  angle: number;
  /** Outline around x, z. */
  shape: Array<[number, number]>;
}

export interface Site {
  id: string;
  parts: Part[];
  /** What each part is called, for the airport's terminals. */
  names?: string[];
}

type Extras = THREE.Object3D[];
type Build = (b: MeshBuilder, c: Colliders, s: Site, extras: Extras, materials: Materials) => void;

export interface Wall {
  /** Local frame: x along the wall (+ at its start), y up, z outwards. */
  m: THREE.Matrix4;
  len: number;
  /** Which way it faces: world x and z. */
  nx: number;
  nz: number;
  cx: number;
  cz: number;
}

/** The outline's walls, nearly straight runs joined up. */
export function walls(p: Part, least = 0.5): Wall[] {
  let pts = p.shape.map(([x, z]) => new THREE.Vector2(p.x + x, p.z + z));
  if (THREE.ShapeUtils.area(pts) < 0) pts = pts.reverse();
  // Drop corners that turn by less than a few degrees over a short run.
  pts = pts.filter((q, i) => {
    const a = pts[(i + pts.length - 1) % pts.length];
    const c = pts[(i + 1) % pts.length];
    const u = q.clone().sub(a);
    const v = c.clone().sub(q);
    return Math.abs(u.cross(v)) / (u.length() * v.length() || 1) > 0.06;
  });
  return pts.flatMap((a, i) => {
    const q = pts[(i + 1) % pts.length];
    const len = a.distanceTo(q);
    if (len < least) return [];
    const ex = (q.x - a.x) / len;
    const ez = (q.y - a.y) / len;
    const [cx, cz] = [(a.x + q.x) / 2, (a.y + q.y) / 2];
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(-ex, 0, -ez), new THREE.Vector3(0, 1, 0), new THREE.Vector3(ez, 0, -ex)).setPosition(cx, 0, cz);
    return [{ m, len, nx: ez, nz: -ex, cx, cz }];
  });
}

/** Roof slab over the outline, and something to bump into. */
function mass(b: MeshBuilder, c: Colliders, p: Part, h: number, roof = '#b9bab6') {
  const pts = p.shape.map(([x, z]) => new THREE.Vector2(p.x + x, p.z + z));
  b.add(new THREE.ShapeGeometry(new THREE.Shape(pts.map((q) => new THREE.Vector2(q.x, -q.y)))).rotateX(-Math.PI / 2).translate(0, h, 0), roof, 'roof');
  c.addShape(new Float32Array(pts.flatMap((q) => [q.x, q.y])), h + 1);
}

/** Curtain wall: glass from y0 to y1 between x0 and x1, `z` proud of the wall. */
export function glass(b: MeshBuilder, w: Wall, x0: number, x1: number, y0: number, y1: number, color: string, z = 0.03, floor = 4, bay = 3) {
  const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const u = Math.max(1, Math.round((x1 - x0) / bay)) / 4;
  const v = Math.max(1, Math.round((y1 - y0) / floor));
  const o = Math.floor(Math.abs(w.cx + x0)) % 4 / 4;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, o + uv.getX(i) * u, uv.getY(i) * v);
  b.add(g.translate((x0 + x1) / 2, (y0 + y1) / 2, z), color, 'glass', w.m);
}

const box = (b: MeshBuilder, w: Wall, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: string, key: MatKey = 'flat') =>
  b.add(boxAt(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, y0, (z0 + z1) / 2), color, key, w.m);

/** Masonry or panel grid over glass: piers every `bay`, a band at each floor. */
function grid(b: MeshBuilder, w: Wall, x0: number, x1: number, y0: number, y1: number, o: { stone: string; glass: string; bay: number; pier: number; floor: number; band: number; depth?: number; key?: MatKey }) {
  const d = o.depth ?? 0.35;
  glass(b, w, x0, x1, y0, y1, o.glass, 0.03, o.floor, o.bay);
  const n = Math.max(1, Math.round((x1 - x0) / o.bay));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    box(b, w, Math.max(x0, x - o.pier / 2), Math.min(x1, x + o.pier / 2), y0, y1, 0, d, o.stone, o.key);
  }
  const f = Math.max(1, Math.round((y1 - y0) / o.floor));
  for (let k = 0; k <= f; k++) {
    const y = y0 + ((y1 - y0) * k) / f;
    box(b, w, x0, x1, Math.max(y0, y - o.band / 2), Math.min(y1, y + o.band / 2), 0, d - 0.03, o.stone, o.key);
  }
}

/** Ribbon windows: a band of cladding and a band of glass at every floor. */
function ribbons(b: MeshBuilder, w: Wall, x0: number, x1: number, y0: number, y1: number, floor: number, solid: number, cladding: string, tint: string, depth = 0.25) {
  glass(b, w, x0, x1, y0, y1, tint, 0.03, floor);
  const f = Math.max(1, Math.round((y1 - y0) / floor));
  for (let k = 0; k <= f; k++) box(b, w, x0, x1, y0 + k * floor - (k ? solid / 2 : 0), Math.min(y1, y0 + k * floor + solid / 2), 0, depth, cladding, 'smooth');
}

/** A surface given point by point, seen from both sides. */
export function sheet(b: MeshBuilder, m: THREE.Matrix4, nu: number, nv: number, at: (u: number, v: number) => [number, number, number], color: string, key: MatKey, uv?: [number, number]) {
  const g = new THREE.BufferGeometry();
  const pos: number[] = [];
  const tex: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    pos.push(...at(i / nu, j / nv));
    tex.push((i / nu) * (uv?.[0] ?? 0), (j / nv) * (uv?.[1] ?? 0));
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const p = j * (nu + 1) + i;
    idx.push(p, p + 1, p + nu + 1, p + 1, p + nu + 2, p + nu + 1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(tex, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const back = g.clone();
  back.setIndex([...idx].reverse());
  back.computeVertexNormals();
  b.add(g, color, key, m).add(back, color, key, m);
}

/** Lettering on a clear board, facing out of a wall. */
export function lettering(text: string, w: number, h: number, color: string, back?: string) {
  const c = document.createElement('canvas');
  c.height = 128;
  c.width = Math.min(2048, Math.round((128 * w) / h));
  const g = c.getContext('2d')!;
  if (back) {
    g.fillStyle = back;
    g.fillRect(0, 0, c.width, 128);
  }
  g.fillStyle = color;
  g.font = '800 104px "Big Shoulders Display", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, 68, c.width - 16);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, transparent: !back, alphaTest: back ? 0 : 0.35, roughness: 0.5, emissive: '#ffffff', emissiveMap: t, emissiveIntensity: 0.3, side: back ? THREE.FrontSide : THREE.DoubleSide }));
}

function sign(extras: Extras, w: Wall, text: string, x: number, y: number, width: number, height: number, color: string, back?: string, z = 0.6) {
  const s = lettering(text, width, height, color, back);
  s.applyMatrix4(w.m.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z)));
  extras.push(s);
}

const WHITE = '#eef0ef';

const BUILD: Record<string, Build> = {
  /** TIDEL Park: white grid around a great sheet of blue glass, a hanging glass box on top and a column of crosses. */
  airport: (b, c, s, extras) => terminals(b, c, s, extras),
  tidel(b, c, s, extras) {
    s.parts.forEach((p, k) => {
      const h = k ? 24 : 51.7;
      mass(b, c, p, h);
      const ws = walls(p);
      for (const w of ws) {
        const L = w.len / 2;
        box(b, w, -L - 0.2, L + 0.2, h - 0.6, h + 1.6, -0.4, 0.5, WHITE, 'smooth');
        if (k || w.len < 50) {
          grid(b, w, -L, L, 0, h - 0.6, { stone: k ? '#d8d5cb' : WHITE, glass: '#d3e8f6', bay: 4, pier: k ? 2.2 : 1.7, floor: 4, band: 1.5, key: 'smooth' });
          continue;
        }
        // The show front.
        const e = Math.min(L - 9, L * 0.8);
        for (const q of [-1, 1]) grid(b, w, q < 0 ? -L : e, q < 0 ? -e : L, 0, h - 0.6, { stone: WHITE, glass: '#d3e8f6', bay: 4, pier: 1.7, floor: 4, band: 1.5, key: 'smooth' });
        grid(b, w, -e, e, 0, 8, { stone: WHITE, glass: '#c3d6e4', bay: 4.4, pier: 1.2, floor: 4, band: 1.1, key: 'smooth' });
        glass(b, w, -e, e, 8, 38.5, '#b4e0ff', 0.35, 4);
        for (let x = -e + 3; x < e; x += 3) box(b, w, x - 0.04, x + 0.04, 8, 38.5, 0.35, 0.43, '#2c5f96', 'metal');
        box(b, w, -e, e, 38.5, 40.5, 0, 0.8, WHITE, 'smooth');
        // Upper glass box in its white frame, standing out over the face.
        const f = e * 0.86;
        glass(b, w, -f, f, 41.8, h - 1.6, '#c4e8ff', 2.4, 4);
        for (const [y0, y1] of [[40.6, 41.8], [h - 1.6, h + 0.4]]) box(b, w, -f - 1.6, f + 1.6, y0, y1, 0, 2.8, WHITE, 'smooth');
        for (const q of [-1, 1]) box(b, w, q < 0 ? -f - 1.6 : f, q < 0 ? -f : f + 1.6, 40.6, h, 0, 2.8, WHITE, 'smooth');
        // Crosses.
        const cx = e * 0.12;
        for (const x of [cx - 3.6, cx + 3]) box(b, w, x, x + 0.6, 8, 30.6, 0.3, 1.2, WHITE, 'smooth');
        for (let i = 0; i < 4; i++) {
          const y = 8.6 + i * 5.5;
          box(b, w, cx - 3, cx + 3, y - 0.5, y, 0.3, 1.1, WHITE, 'smooth');
          for (const q of [-1, 1]) b.add(boxAt(0.8, 7.4, 0.35, 0, -3.7, 0).rotateZ(q * 0.86).translate(cx, y + 2.6, 0.95), '#f7f8f8', 'smooth', w.m);
        }
        box(b, w, cx - 3.6, cx + 3.6, 30.2, 30.8, 0.3, 1.2, WHITE, 'smooth');
        sign(extras, w, 'TIDEL', L * 0.55, h + 3.9, 18, 5, '#3f5e86');
      }
      if (!k) {
        // Lift rooms behind the sign.
        const m = new THREE.Matrix4().makeRotationY(-p.angle).setPosition(p.x, h, p.z);
        b.add(boxAt(26, 5, 12, 20, 0, 0), WHITE, 'smooth', m).add(boxAt(16, 4, 14, -24, 0, 6), '#d5d8d6', 'smooth', m);
      }
    });
  },

  /** Olympia Tech Park: three white-clad wings with blue ribbons round a court, pergolas along the roof, a great timber-lined porch. */
  olympia(b, c, s, extras) {
    const p = s.parts[0];
    const h = 41;
    mass(b, c, p, h, '#c9ccca');
    const ws = walls(p, 0.8);
    for (const w of ws) {
      const L = w.len / 2;
      box(b, w, -L - 0.2, L + 0.2, h - 1, h + 1.2, -0.5, 0.45, WHITE, 'smooth');
      if (w.len < 9) {
        grid(b, w, -L, L, 0, h - 1, { stone: WHITE, glass: '#d3e8f6', bay: 3, pier: 2, floor: 4, band: 2.2, key: 'smooth' });
        continue;
      }
      // Solid corners with punched windows, ribbons between, a bay of sheer blue glass in the middle of long walls.
      const k = Math.min(7, w.len * 0.18);
      for (const q of [-1, 1]) grid(b, w, q < 0 ? -L : L - k, q < 0 ? -L + k : L, 0, h - 1, { stone: WHITE, glass: '#cfe4f2', bay: 3.5, pier: 2.1, floor: 4, band: 2.3, depth: 0.5, key: 'smooth' });
      if (w.len > 42) {
        const g = 7;
        for (const q of [-1, 1]) ribbons(b, w, q < 0 ? -L + k : g, q < 0 ? -g : L - k, 0, h - 1, 4, 1.7, WHITE, '#b9dffb');
        glass(b, w, -g, g, 0, h + 2.4, '#a6d8ff', 0.9, 4);
        for (const q of [-1, 1]) box(b, w, q * g - 0.3, q * g + 0.3, 0, h + 2.4, 0, 1.2, WHITE, 'smooth');
        box(b, w, -g - 0.3, g + 0.3, h + 2.4, h + 3, -0.6, 1.3, WHITE, 'smooth');
      } else ribbons(b, w, -L + k, L - k, 0, h - 1, 4, 1.7, WHITE, '#b9dffb');
      // Curved pergola along the parapet.
      if (w.len > 30) for (let x = -L + 2; x < L - 1; x += 1.6) b.add(new THREE.TorusGeometry(5, 0.11, 5, 8, 1.15).rotateY(-Math.PI / 2).translate(x, h - 0.4, -4.6), '#dfe3e3', 'metal', w.m);
    }
    // The porch in the court: a brown soffit on dark columns, lit timber kiosk beneath.
    const m = new THREE.Matrix4().makeRotationY(-0.27).setPosition(p.x + 44, 0, p.z + 12);
    b.add(boxAt(22, 0.9, 46, 0, 6.6, 0), '#4a3a30', 'smooth', m).add(boxAt(22.4, 0.3, 46.4, 0, 7.5, 0), '#2f9a94', 'canvas', m).add(boxAt(21, 0.08, 45, 0, 6.5, 0), '#8a5a35', 'canvas', m);
    for (const x of [-8, 8]) for (const z of [-19, -9.5, 0, 9.5, 19]) {
      b.add(boxAt(0.9, 6.6, 0.9, x, 0, z), '#2f2a27', 'smooth', m);
      const q = new THREE.Vector3(x, 0, z).applyMatrix4(m);
      c.addCentered(q.x, q.z, 1.1, 1.1, 6);
    }
    b.add(boxAt(7, 4.6, 9, 0, 0, 12), '#c98f4a', 'canvas', m).add(boxAt(4.5, 1.5, 0.1, 0, 1.3, 7.45), '#ffe9b0', 'lamp', m);
    for (let i = 0; i < 19; i++) for (const q of [-1, 1]) b.add(boxAt(0.12, 4.6, 0.12, -3.4 + i * 0.38, 0, 12 + q * 4.56), '#a8713a', 'canvas', m);
    const k = new THREE.Vector3(0, 0, 12).applyMatrix4(m);
    c.addCentered(k.x, k.z, 8, 8, 4.6);
    const name = lettering('OLYMPIA', 16, 1.6, '#f4e6c8', '#3d2f27');
    name.applyMatrix4(m.clone().multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(11.25, 7.1, 0)));
    extras.push(name);
    const east = ws.filter((w) => w.nx > 0.5 && w.len > 20);
    if (east.length) sign(extras, east.reduce((a, w) => (w.cx > a.cx ? w : a)), 'OLYMPIA', 0, h - 4, 14, 2.6, '#f7f9f9', undefined, 1.0);
  },

  /** Ambit IT Park: a ship's prow of tilted glass, louvres and silver panels, a ribbed tower at its shoulder, and a long glass hull. */
  ambattur(b, c, s, extras) {
    const p = s.parts[0];
    const h = 44;
    mass(b, c, p, 40, '#c4c8ca');
    const ws = walls(p);
    const prow = ws.reduce((a, w) => (w.nx > 0.3 && Math.abs(w.nz) > 0.2 && w.len > 40 && (a.nx < 0.3 || w.len > a.len) ? w : a));
    for (const w of ws) {
      const L = w.len / 2;
      if (w === prow) continue;
      if (w.len < 6) {
        box(b, w, -L, L, 0, 41, 0, 0.2, WHITE, 'smooth');
        continue;
      }
      // Stone base, then glass ruled with white floor lines; a stretch of white wall with square windows.
      box(b, w, -L, L, 0, 0.9, 0, 0.3, '#5b5f61', 'concrete');
      const lined = (x0: number, x1: number) => {
        glass(b, w, x0, x1, 0.9, 40, '#cdeeff', 0.05, 4);
        for (let k = 1; k <= 10; k++) box(b, w, x0, x1, k * 4 - 0.18, k * 4 + 0.18, 0, 0.55, WHITE, 'smooth');
      };
      if (w.len > 60) {
        const [x0, x1] = [-L + w.len * 0.24, -L + w.len * 0.62];
        lined(-L, x0);
        lined(x1, L);
        grid(b, w, x0, x1, 8, 32, { stone: '#f0f1f0', glass: '#c5dcea', bay: 4, pier: 2.1, floor: 4, band: 2.3, depth: 0.7, key: 'smooth' });
        glass(b, w, x0, x1, 0.9, 8, '#b9d3e2', 0.05, 4);
        lined(x0, x1 - 0.01);
        // Terrace garden cut into the glass.
        box(b, w, x1 + 2, x1 + 12, 19.8, 20.3, 0, 2.6, WHITE, 'smooth');
        for (let i = 0; i < 6; i++) b.add(new THREE.IcosahedronGeometry(0.95, 1).scale(1, 0.8, 0.8).translate(x1 + 3 + i * 1.6, 20.9, 1.7), '#3f7a35', 'grass', w.m);
      } else lined(-L, L);
      box(b, w, -L - 0.2, L + 0.2, 40, 41.4, -0.4, 0.5, WHITE, 'smooth');
    }
    // The prow. Its frame has the tip of the ship at +x.
    const L = prow.len / 2;
    const T = L + 1.5;
    const band = (y0: (u: number) => number, y1: (u: number) => number, out: (u: number, v: number) => number, color: string, key: MatKey, uv?: [number, number], x0 = -L + 5, rows = 4) =>
      sheet(b, prow.m, 28, rows, (u, v) => [T + (x0 - T) * u, y0(u) + (y1(u) - y0(u)) * v, out(u, v)], color, key, uv);
    const lean = (u: number) => (1 - u) ** 1.5; // 1 at the tip
    box(b, prow, -L, T - 1.5, 0, 8.2, -0.3, 0.5, '#6a6e70', 'concrete');
    glass(b, prow, -L + 8, L - 5, 0.6, 5, '#4d6d84', 0.55, 4);
    band(() => 8.2, (u) => 18.6 + 1.2 * lean(u), (u) => 0.6 + 1.2 * lean(u), '#c0e8ff', 'glass', [6, 2.6]);
    band((u) => 18.2 - 1.6 * Math.sin(u * Math.PI) + 1.2 * lean(u), (u) => 27.4 - 0.8 * u + 1.5 * lean(u), (u) => 1.3 + 2.0 * lean(u), '#c9ced1', 'metal');
    for (let k = 0; k < 17; k++) band((u) => 18.4 - 1.5 * Math.sin(u * Math.PI) * (1 - k / 17) + 1.2 * lean(u) + k * 0.54, (u) => 18.62 - 1.5 * Math.sin(u * Math.PI) * (1 - k / 17) + 1.2 * lean(u) + k * 0.54, (u) => 1.5 + 2.0 * lean(u), '#eef1f2', 'metal', undefined, -L + 5, 1);
    band((u) => 27.4 - 0.8 * u + 1.5 * lean(u), (u) => 37 + 1 * lean(u), (u, v) => 1.0 + 1.4 * lean(u) + v * 0.9, '#c0e8ff', 'glass', [6, 2.4]);
    // Silver crown, deepest at the tip, hanging in a curve over the glass.
    band((u) => 37.4 - 3.8 * Math.sin(u * 2.6) ** 1.0 * 0.6 + 0.8 * lean(u), (u) => 43.4 + 5.2 * lean(u) - 0.6 * u, (u, v) => 2.2 + 2.2 * lean(u) + v * 0.9, '#dfe4e7', 'metal');
    for (let i = 1; i < 9; i++) {
      const u = i / 9;
      const x = T + (-L + 5 - T) * u;
      b.add(limb(new THREE.Vector3(x, 36.6, 2.35 + 2.2 * lean(u)), new THREE.Vector3(x, 43.2 + 5 * lean(u), 3.2 + 2.2 * lean(u)), 0.05, 0.05, 4), '#8e979c', 'metal', prow.m);
    }
    b.add(boxAt(17, 0.35, 0.3, 4, 41.8, 4.3), '#ffffff', 'lamp', prow.m);
    // Lid behind the crown, and the tip's other cheek.
    const north = ws.reduce((a, w) => (Math.hypot(w.cx - prow.cx, w.cz - prow.cz) < 200 && w.nz * prow.nz < 0 && w.len > 60 ? w : a), ws[0]);
    const N = north.len / 2;
    const side = Math.sign(new THREE.Vector3(T, 0, 0).applyMatrix4(prow.m).applyMatrix4(north.m.clone().invert()).x);
    const along = (d: number) => side * (N + 0.6 - d);
    sheet(b, north.m, 14, 3, (u, v) => [along(u * 24), 37 + v * (11.6 - 5.4 * u), 0.7], '#dfe4e7', 'metal');
    sheet(b, north.m, 14, 3, (u, v) => [along(u * 24), 18.4 + v * 9.6, 0.62], '#c4cacd', 'metal');
    // Ribbed half-round tower where the prow meets the hull.
    const at = new THREE.Vector3(-L + 1.5, 0, -1.5).applyMatrix4(prow.m);
    b.add(cylAt(6.4, 6.4, h + 2.5, at.x, 0, at.z, 40), '#aab1b5', 'metal');
    for (let y = 0.6; y < h + 2; y += 0.62) b.add(cylAt(6.62, 6.62, 0.26, at.x, y, at.z, 40), '#e6eaec', 'metal');
    b.add(cylAt(6.7, 6.7, 0.5, at.x, h + 2.4, at.z, 40), '#e6eaec', 'metal');
    c.addShape(new Float32Array(Array.from({ length: 12 }, (_, i) => [at.x + Math.cos((i / 12) * 6.283) * 6.7, at.z + Math.sin((i / 12) * 6.283) * 6.7]).flat()), h + 2);
    const south = ws.filter((w) => w.nz > 0.8 && w.len > 60)[0] ?? prow;
    sign(extras, south, 'AMBIT IT PARK', south.len * 0.02, 35.6, 26, 3.4, '#1f5fae', undefined, 0.9);
    sign(extras, prow, 'AMBIT', 0, 6.7, 9, 1.7, '#f4f6f6', undefined, 0.62);
  },

  /** World Trade Center: two slabs clad in terracotta fins, split by deep slots of green glass. */
  wtc(b, c, s, extras) {
    s.parts.forEach((p, k) => {
      const h = k ? 75.2 : 105.3;
      mass(b, c, p, h, '#8f9a98');
      const ws = walls(p);
      for (const w of ws) {
        const L = w.len / 2;
        const n = w.len > 60 ? 3 : 1;
        const slot = 5;
        const run = (w.len - slot * (n - 1)) / n;
        glass(b, w, -L, L, 0, h - 1, '#a9e6da', 0.03, 3.76, 3);
        for (let i = 0; i < n; i++) {
          const x0 = -L + i * (run + slot);
          // Each run stands out from the slots and stops at its own height.
          const top = h + (i === 1 || n === 1 ? 3 : -0.5);
          const z = 1.1;
          glass(b, w, x0, x0 + run, 7, top, '#bfe3d6', z, 3.76, 1.6);
          box(b, w, x0, x0 + 0.25, 7, top, 0, z, '#8c4a34', 'smooth');
          box(b, w, x0 + run - 0.25, x0 + run, 7, top, 0, z, '#8c4a34', 'smooth');
          const m = Math.round(run / 1.6);
          for (let j = 0; j <= m; j++) box(b, w, x0 + (run * j) / m - 0.16, x0 + (run * j) / m + 0.16, 7, top + 0.8, z, z + 0.6, j % 3 ? '#a9573b' : '#bf6a48', 'smooth');
          for (let y = 7; y < top; y += 3.76) box(b, w, x0, x0 + run, y - 0.45, y + 0.45, z - 0.02, z + 0.16, '#8c4a34', 'smooth');
          box(b, w, x0, x0 + run, 6.5, 7, 0, z + 0.7, '#6d3a2a', 'smooth');
        }
        grid(b, w, -L, L, 0, 6.5, { stone: '#6b6f70', glass: '#5b7f7d', bay: 8, pier: 1, floor: 6.5, band: 0.6, depth: 0.5, key: 'smooth' });
      }
      const w = ws.reduce((a, q) => (q.len > a.len ? q : a));
      box(b, w, -17, 17, h + 3, h + 9, -3, -2.6, '#2b4a52', 'metal');
      sign(extras, w, 'WORLD TRADE CENTER', 0, h + 6, 32, 4, '#ffffff', undefined, -2.4);
      for (const o of ws.filter((q) => q.len > 60 && q !== w)) {
        box(b, o, -17, 17, h + 3, h + 9, -3, -2.6, '#2b4a52', 'metal');
        sign(extras, o, 'WORLD TRADE CENTER', 0, h + 6, 32, 4, '#ffffff', undefined, -2.4);
      }
    });
    // The low pavilion with its tilted green roof between the towers.
    const [a, z] = [(s.parts[0].x + s.parts[1].x) / 2 + 6, (s.parts[0].z + s.parts[1].z) / 2 + 3];
    const m = new THREE.Matrix4().makeRotationY(-s.parts[0].angle).setPosition(a, 0, z);
    b.add(boxAt(26, 6.5, 15, 0, 0, 0), '#4f7f7b', 'window', m).add(new THREE.BoxGeometry(32, 0.6, 21).rotateX(0.16).translate(0, 8.4, 0), '#8fb59a', 'metal', m);
    for (let i = -3; i <= 3; i++) for (const q of [-1, 1]) b.add(boxAt(0.4, 6.6, 0.4, i * 4.3, 0, q * 7.6), '#dfe3e2', 'smooth', m);
    c.addCentered(a, z, 20, 20, 8);
  },

  /** DLF Cybercity: sand-coloured blocks gridded with square windows, a dark glass centre with a loggia above, glass boxes at the feet. */
  dlf(b, c, s, extras) {
    s.parts.forEach((p, k) => {
      const area = p.long * p.short;
      const h = area < 2600 ? 20 : 47;
      mass(b, c, p, h, '#c2b9a6');
      const stone = ['#cdb893', '#d3c2a1', '#c6b08a'][k % 3];
      const ws = walls(p);
      const main = ws.reduce((a, w) => (w.len > a.len ? w : a));
      for (const w of ws) {
        const L = w.len / 2;
        const show = w.len > main.len * 0.92 && w.len > 40 && h > 30;
        const e = show ? L * 0.36 : 0;
        for (const q of show ? [-1, 1] : [0]) grid(b, w, q > 0 ? e : -L, q < 0 ? -e : L, 0, h - 1, { stone, glass: '#e2efe6', bay: 3.5, pier: 1.35, floor: 3.9, band: 1.5, depth: 0.45 });
        box(b, w, -L - 0.2, L + 0.2, h - 1, h + 1.3, -0.5, 0.6, stone);
        if (!show) continue;
        ribbons(b, w, -e, e, 9, h - 9, 3.9, 0.9, '#2c2d2f', '#a9bcc4', 0.12);
        grid(b, w, -e, e, 0, 9, { stone, glass: '#f0d79a', bay: e / 1.5, pier: 1.6, floor: 9, band: 1.4, depth: 0.9 });
        // Loggia: an open frame of piers against the sky.
        box(b, w, -e - 1, e + 1, h - 9, h - 8, -0.4, 1.4, stone);
        for (let i = 0; i <= 12; i++) box(b, w, -e + (i * 2 * e) / 12 - 0.5, -e + (i * 2 * e) / 12 + 0.5, h - 8, h + 3, 0, 1.2, stone);
        box(b, w, -e - 1, e + 1, h + 3, h + 5, -0.6, 1.4, stone);
        glass(b, w, -e, e, h - 8, h + 3, '#b5c4ca', 0.05, 3.9);
        for (const q of [-1, 1]) {
          const x = q * (L - 5);
          const g = new THREE.Vector3(x, 0, 3).applyMatrix4(w.m);
          b.add(boxAt(9.6, 15, 6, x, 0, 3), '#64808a', 'window', w.m).add(boxAt(10.2, 0.9, 6.6, x, 15, 3), stone, 'flat', w.m);
          for (let y = 3.7; y < 15; y += 3.75) b.add(boxAt(9.8, 0.25, 6.2, x, y, 3), '#caa', 'metal', w.m);
          c.addCentered(g.x, g.z, 7, 7, 15);
        }
        if (k < 6) sign(extras, w, 'DLF CYBERCITY', 0, 7.7, Math.min(20, e * 1.7), 1.6, '#4a3a1c', undefined, 1.02);
      }
    });
  },

  /** TCS Siruseri: butterfly blocks in pairs along a spine, winged white roofs, and a great lens-shaped canopy on branching steel trees. */
  tcs(b, c, s) {
    const wings = s.parts.filter((p) => p.shape.length > 20);
    const core = s.parts.filter((p) => p.shape.length <= 20);
    const mid = { x: core.reduce((a, p) => a + p.x, 0) / core.length, z: core.reduce((a, p) => a + p.z, 0) / core.length };
    for (const p of wings) {
      const h = 24;
      mass(b, c, p, h, '#c9d2d4');
      for (const w of walls(p, 1.2)) {
        const L = w.len / 2;
        glass(b, w, -L, L, 0, h, '#c2e0e6', 0.03, 4);
        for (let k = 1; k <= 6; k++) box(b, w, -L - 0.3, L + 0.3, k * 4 - 0.5, k * 4, 0, k === 6 ? 2.6 : 1.7, '#e9eceb', 'smooth');
      }
      // Two wings of roof curling up at the outer tips, over the long axis of the block.
      const out = Math.sign(p.x - mid.x) || 1;
      const [halfX, halfZ] = [p.short / 2 + 9, p.long / 2 + 3];
      const m = new THREE.Matrix4().setPosition(p.x, h, p.z);
      for (const q of [-1, 1]) {
        sheet(b, m, 14, 10, (u, v) => {
          const x = (u * 2 - 1) * halfX;
          const t = v; // from the middle seam to the end
          const z = q * (1.5 + t * (halfZ * (1 - 0.13 * (u * 2 - 1) ** 2) - 1.5));
          return [x, 2.2 + 5.5 * Math.sin(t * Math.PI * 0.62) + 5 * (((x * out) / halfX + 1) / 2) ** 2.2, z];
        }, '#f2f5f5', 'smooth');
        for (let i = 0; i <= 7; i++) {
          const x = (i / 7 * 2 - 1) * halfX * 0.9;
          b.add(limb(new THREE.Vector3(x * 0.92, 0, q * halfZ * 0.55), new THREE.Vector3(x, 6.4 + 5 * (((x * out) / halfX + 1) / 2) ** 2.2, q * halfZ * 0.62), 0.2, 0.16, 6), '#dfe5e6', 'metal', m);
        }
      }
      // Glazed vault over the seam.
      b.add(new THREE.CylinderGeometry(3, 3, halfX * 1.9, 14, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 2.6, 0), '#8fd0cf', 'window', m);
    }
    for (const p of core) {
      if (p.long > 200) continue; // that outline is the canopy itself
      mass(b, c, p, 13, '#c9d2d4');
      for (const w of walls(p, 1)) {
        const L = w.len / 2;
        ribbons(b, w, -L, L, 0, 12.6, 4.2, 1.2, '#e3e8e8', '#c2e0e6');
        box(b, w, -L - 0.2, L + 0.2, 12.4, 13.8, -0.3, 0.9, '#eef1f1', 'smooth');
      }
    }
    // The spine's canopy: a lens in plan and in elevation, 42 m up at the middle.
    const spine = core.find((p) => p.long > 200) ?? { ...core[0], long: 360 };
    const H = spine.long / 2;
    const m = new THREE.Matrix4().makeRotationY(-spine.angle - Math.PI / 2 + (Math.abs(Math.sin(spine.angle)) > 0.7 ? Math.PI : Math.PI / 2)).setPosition(spine.x, 0, spine.z);
    const y = (t: number) => 27 + 15 * Math.cos((t * Math.PI) / 2);
    const half = (t: number) => 1 + 17 * Math.cos((t * Math.PI) / 2) ** 0.8;
    for (const q of [-1, 1]) {
      sheet(b, m, 5, 48, (u, v) => {
        const t = v * 2 - 1;
        return [q * u * half(t), y(t) + 5 * u ** 1.6, t * H];
      }, '#e8eef0', 'smooth');
      sheet(b, m, 3, 48, (u, v) => {
        const t = v * 2 - 1;
        return [q * u * half(t) * 0.45, y(t) + 1.4 + 4 * u, t * H * 0.9];
      }, '#86cfc6', 'window');
    }
    for (let i = -6; i <= 6; i++) {
      const t = i / 7;
      const z = t * H;
      for (const q of [-1, 1]) {
        const foot = new THREE.Vector3(q * 9, 0, z);
        const knee = new THREE.Vector3(q * 7.5, y(t) * 0.55, z);
        b.add(limb(foot, knee, 0.55, 0.42, 9), '#dfe5e6', 'metal', m);
        for (const [dx, dz] of [[-6.5, 0], [6, 0], [1, -7], [1, 7]]) b.add(limb(knee, new THREE.Vector3(q * (7.5 + dx) * (half(t) / 18), y(t) + 1.2, z + dz), 0.26, 0.18, 7), '#dfe5e6', 'metal', m);
        const f = foot.clone().applyMatrix4(m);
        c.addCentered(f.x, f.z, 1.2, 1.2, 12);
      }
    }
  },

  /** Vel Tech: ochre blocks four floors high, open corridors behind curved balcony fronts, maroon trim. */
  veltech(b, c, s, extras) {
    const p = s.parts[0];
    const h = 15.6;
    mass(b, c, p, h, '#b58a62');
    const ochre = '#d79a4e';
    const ws = walls(p, 0.8);
    for (const w of ws) {
      const L = w.len / 2;
      const n = Math.max(1, Math.round(w.len / 4.2));
      grid(b, w, -L, L, 0, h, { stone: '#e2b06a', glass: '#7d8f95', bay: w.len / n, pier: 1.6, floor: 3.9, band: 1.5, depth: 0.2 });
      box(b, w, -L - 0.2, L + 0.2, h - 0.3, h + 1.4, -0.4, 0.5, ochre);
      box(b, w, -L - 0.2, L + 0.2, h + 1.3, h + 1.6, -0.5, 0.7, '#8a2f24', 'smooth');
      if (w.len < 14) continue;
      // Corridor floors swell out in a shallow curve between fat columns.
      const deep = Math.min(4, w.len * 0.08);
      for (let k = 1; k < 4; k++) {
        const y = k * 3.9;
        const bulge = (u: number) => 1.6 + deep * 0.6 * Math.sin(u * Math.PI);
        sheet(b, w.m, 24, 1, (u, v) => [-L + 1 + u * (w.len - 2), y - 0.35 + v * 1.45, bulge(u)], ochre, 'smooth');
        sheet(b, w.m, 24, 1, (u, v) => [-L + 1 + u * (w.len - 2), y - 0.32, 0.1 + v * (bulge(u) - 0.1)], '#c98a45', 'smooth');
        sheet(b, w.m, 24, 1, (u, v) => [-L + 1 + u * (w.len - 2), y + 1.08 + v * 0.16, bulge(u) + 0.05], '#8a2f24', 'smooth');
      }
      for (let i = 0; i <= n; i += 2) {
        const u = i / n;
        const x = -L + 1 + u * (w.len - 2);
        b.add(cylAt(0.42, 0.42, h, x, 0, 1.3 + deep * 0.6 * Math.sin(u * Math.PI), 14), '#8a2f24', 'smooth', w.m);
      }
    }
    const f = ws.reduce((a, w) => (w.len > a.len ? w : a));
    box(b, f, -9, 9, h + 1.4, h + 5, -0.4, 0.4, ochre);
    b.add(new THREE.CylinderGeometry(9, 9, 0.8, 32, 1, false, 0, Math.PI).rotateX(-Math.PI / 2).rotateZ(-Math.PI / 2 + Math.PI / 2).scale(1, 0.35, 1).translate(0, h + 5, 0), ochre, 'flat', f.m);
    sign(extras, f, 'VEL TECH', 0, h + 3.3, 14, 2.6, '#7a1f18', undefined, 0.5);
  },
};

/** Builds each site when someone comes near and keeps it. */
export class Towers {
  readonly group = new THREE.Group();
  private todo: Site[];

  constructor(private materials: Materials, private colliders: Colliders, sites: Site[]) {
    this.group.name = 'towers';
    this.todo = sites.filter((s) => BUILD[s.id] && s.parts.length);
  }

  update(x: number, z: number, limit = 1, reach = 1500) {
    for (const g of this.group.children) g.visible = Math.hypot(g.userData.x - x, g.userData.z - z) < 2800;
    for (let i = 0; i < this.todo.length && limit > 0; i++) {
      const s = this.todo[i];
      if (Math.min(...s.parts.map((p) => Math.hypot(p.x - x, p.z - z))) > reach) continue;
      this.todo.splice(i--, 1);
      limit--;
      const b = new MeshBuilder();
      const extras: Extras = [];
      BUILD[s.id](b, this.colliders, s, extras, this.materials);
      const g = b.build(this.materials);
      if (extras.length) g.add(...extras);
      g.name = s.id;
      Object.assign(g.userData, { x: s.parts[0].x, z: s.parts[0].z });
      this.group.add(g);
    }
  }
}
