import * as THREE from 'three';
import { COLORS } from '../config';
import type { Rng } from '../core/rng';
import { atlasBoxAt, boxAt, cylAt, tiledBoxAt, type MeshBuilder } from './builder';
import type { Colliders } from './colliders';
import type { District } from './districts';
import { SHOP_NAMES } from './materials';
import { addShrub } from './nature';

export type Face = 'n' | 's' | 'e' | 'w';

interface Ctx {
  b: MeshBuilder;
  rng: Rng;
  colliders: Colliders;
  /** True near where someone stands: keep plants out of their way. */
  reserved: (x: number, z: number) => boolean;
}

const BASE = 0.25; // sidewalk top
const FLOOR = 3;
const FACADE_VARIANTS = 4;
const RAIL_COLORS = ['#2B2E33', '#2B2E33', '#F2F0EA', '#2F5D43', '#3F6F6B'];
const CLOTHES = ['#E63946', '#FFBE0B', '#3A86FF', '#F15BB5', '#06D6A0', '#FB8500', '#8338EC', '#FFFFFF'];

/**
 * A face of a box building: outward normal (nx, nz), the distance from the centre to the
 * wall (`half`), its length (`len`) and a helper to place things along it.
 */
function faceFrame(face: Face, x: number, z: number, w: number, d: number) {
  const nx = face === 'e' ? 1 : face === 'w' ? -1 : 0;
  const nz = face === 's' ? 1 : face === 'n' ? -1 : 0;
  const alongX = nz !== 0;
  const half = alongX ? d / 2 : w / 2;
  const len = alongX ? w : d;
  // Rotation that turns a box's +z face to face outward.
  const ry = face === 's' ? 0 : face === 'n' ? Math.PI : face === 'e' ? Math.PI / 2 : -Math.PI / 2;
  /** World point `out` metres in front of the wall, `s` metres along it from the middle. */
  const at = (s: number, out: number) => ({ x: x + nx * (half + out) + (alongX ? s : 0), z: z + nz * (half + out) + (alongX ? 0 : s) });
  /** Box dimensions in world axes for something `wide` along the wall and `deep` out of it. */
  const dims = (wide: number, deep: number): [number, number] => (alongX ? [wide, deep] : [deep, wide]);
  const bays = Math.max(1, Math.round(len / FLOOR));
  const bay = len / bays;
  const bayCentre = (k: number) => -len / 2 + (k + 0.5) * bay;
  return { nx, nz, half, len, ry, at, dims, bays, bay, bayCentre };
}

/** A Chennai walk-up: painted plaster, grilled windows, balconies on the street side, a shop below. */
export function buildHouse(ctx: Ctx, district: Exclude<District, 'omr'>, x: number, z: number, w: number, d: number, face: Face) {
  const { b, rng, colliders } = ctx;
  const ranges: Record<Exclude<District, 'omr'>, [number, number]> = { tnagar: [2, 4], mylapore: [1, 3], marina: [3, 6] };
  const floors = rng.int(...ranges[district]);
  const h = floors * FLOOR;
  const color = rng.pick(COLORS.facades);
  const trim = rng.chance(0.5) ? COLORS.ledge : new THREE.Color(color).offsetHSL(0, -0.05, -0.12).getStyle();

  // Body, with an ambient-occlusion wash darkening the ground floor.
  b.add(tiledBoxAt(w, h, d, x, BASE, z, 3, 3, 0, { variants: FACADE_VARIANTS, offset: rng.int(0, 3) }), color, 'facade', undefined, [0.8, 1]);
  colliders.addCentered(x, z, w, d, BASE + h + 1);
  // Stone plinth, 6 cm proud.
  b.add(boxAt(w + 0.12, 0.45, d + 0.12, x, BASE, z), '#8F8A80');
  // Floor bands.
  for (let f = 1; f < floors; f++) b.add(boxAt(w + 0.3, 0.14, d + 0.3, x, BASE + f * FLOOR - 0.07, z), trim);
  // Cornice: covers the roof slab.
  b.add(boxAt(w + 0.36, 0.22, d + 0.36, x, BASE + h - 0.18, z), trim);
  const roofY = BASE + h + 0.04;
  // Corner pilasters, 5 cm proud of both faces.
  if (rng.chance(0.6)) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.add(boxAt(0.4, h - 0.63, 0.4, x + sx * (w / 2 - 0.15), BASE + 0.45, z + sz * (d / 2 - 0.15)), trim);
      }
    }
  }

  const front = faceFrame(face, x, z, w, d);
  const shop = district !== 'marina' && rng.chance(district === 'tnagar' ? 0.85 : 0.45);
  const railColor = rng.pick(RAIL_COLORS);
  const pattern = rng.pick(['all', 'alternate', 'alternate', 'none', 'random'] as const);
  // Over a shop the first floor is the signboard's: balconies start one floor up.
  const balcony = (f: number, k: number) =>
    f >= (shop ? 2 : 1) && front.bay > 1.6 &&
    (pattern === 'all' || (pattern === 'alternate' && k % 2 === 0) || (pattern === 'random' && hash(x, z, f, k) < 0.5));

  for (let k = 0; k < front.bays; k++) {
    const s = front.bayCentre(k);
    for (let f = 0; f < floors; f++) {
      const y = BASE + f * FLOOR;
      if (f === 0 && shop) continue;
      if (balcony(f, k)) {
        addBalcony(ctx, front, s, y, railColor);
      } else if (!balcony(f + 1, k)) {
        // Sunshade (chajja) over the opening, unless a balcony above already shades it.
        const [sw, sd] = front.dims(front.bay * 0.62, 0.5);
        const p = front.at(s, 0.25);
        b.add(boxAt(sw, 0.07, sd, p.x, y + 2.32, p.z), trim);
      }
    }
  }
  if (shop) addShopfront(ctx, front, rng.int(0, SHOP_NAMES.length - 1));
  else if (rng.chance(0.6)) {
    // Potted plants by the door of a house without a shop.
    for (const s of [-front.len / 4, front.len / 4]) {
      const p = front.at(s, 0.35);
      if (ctx.reserved(p.x, p.z) || !rng.chance(0.7)) continue;
      b.add(cylAt(0.2, 0.15, 0.35, p.x, BASE, p.z, 10), '#B5552F', 'smooth');
      addShrub(b, rng, p.x, BASE + 0.3, p.z, 0.36);
    }
  }

  // Outdoor AC units on the other walls.
  for (const other of (['n', 's', 'e', 'w'] as Face[]).filter((f) => f !== face)) {
    const fr = faceFrame(other, x, z, w, d);
    const units = rng.int(0, Math.min(3, floors));
    for (let i = 0; i < units; i++) {
      const k = rng.int(0, fr.bays - 1);
      const f = rng.int(0, floors - 1);
      const side = rng.chance(0.5) ? 1 : -1;
      const s = fr.bayCentre(k) + side * Math.min(fr.bay / 2 - 0.5, 1.05);
      const [aw, ad] = fr.dims(0.82, 0.3);
      const p = fr.at(s, 0.17);
      b.add(boxAt(aw, 0.56, ad, p.x, BASE + f * FLOOR + 0.55, p.z), '#E7E6E1');
      const [gw, gd] = fr.dims(0.5, 0.02);
      const q = fr.at(s - 0.08, 0.335);
      b.add(boxAt(gw, 0.42, gd, q.x, BASE + f * FLOOR + 0.62, q.z), '#5E6166');
    }
  }

  const tiled = district === 'mylapore' && floors <= 2 && rng.chance(0.55);
  if (tiled) addTiledRoof(b, x, z, w, d, roofY);
  else addTerrace(ctx, x, z, w, d, roofY, color);
}

function addBalcony(ctx: Ctx, fr: ReturnType<typeof faceFrame>, s: number, y: number, railColor: string) {
  const { b, rng } = ctx;
  const width = fr.bay - 0.3;
  const depth = 1.05;
  const [sw, sd] = fr.dims(width, depth);
  const slab = fr.at(s, depth / 2);
  b.add(boxAt(sw, 0.14, sd, slab.x, y + 0.08, slab.z), '#E9E5DD');
  const top = y + 0.22;
  // Railings: front and two sides, alpha-tested steel.
  const [fw, fd] = fr.dims(width - 0.02, 0.04);
  const fp = fr.at(s, depth - 0.05);
  b.add(tiledBoxAt(fw, 1.0, fd, fp.x, top, fp.z, 1, 1), railColor, 'rail');
  for (const side of [-1, 1]) {
    const [rw, rd] = fr.dims(0.04, depth - 0.12);
    const rp = fr.at(s + side * (width / 2 - 0.03), (depth - 0.12) / 2);
    b.add(tiledBoxAt(rw, 1.0, rd, rp.x, top, rp.z, 1, 1), railColor, 'rail');
  }
  // Washing on the line, or a pot plant.
  if (rng.chance(0.3)) {
    const n = rng.int(1, 3);
    for (let i = 0; i < n; i++) {
      const [cw, cd] = fr.dims(rng.range(0.4, 0.8), 0.02);
      const cp = fr.at(s + rng.range(-width / 2 + 0.5, width / 2 - 0.5), depth + 0.0);
      b.add(boxAt(cw, rng.range(0.45, 0.8), cd, cp.x, top + 1.0 - 0.8 + rng.range(-0.1, 0.1), cp.z), rng.pick(CLOTHES));
    }
  } else if (rng.chance(0.35)) {
    const pp = fr.at(s + rng.range(-width / 2 + 0.4, width / 2 - 0.4), depth - 0.35);
    b.add(cylAt(0.16, 0.12, 0.3, pp.x, top, pp.z, 8), '#B5552F', 'smooth');
    addShrub(b, rng, pp.x, top + 0.25, pp.z, 0.32);
  }
}

function addShopfront(ctx: Ctx, fr: ReturnType<typeof faceFrame>, nameIndex: number) {
  const { b, rng } = ctx;
  // Shop interiors: one per bay, a slab 8 cm proud of the wall (just past the plinth).
  for (let k = 0; k < fr.bays; k++) {
    const s = fr.bayCentre(k);
    const p = fr.at(s, 0.03);
    b.add(tiledBoxAt(fr.bay - 0.3, FLOOR - 0.12, 0.1, p.x, BASE, p.z, 3, 3, fr.ry, { variants: 4, offset: rng.int(0, 3) }), '#ffffff', 'shop');
  }
  // Sloping awning.
  const awning = rng.pick(COLORS.awnings);
  const m = new THREE.Matrix4()
    .makeTranslation(fr.at(0, 0).x, BASE + 2.85, fr.at(0, 0).z)
    .multiply(new THREE.Matrix4().makeRotationY(fr.ry))
    .multiply(new THREE.Matrix4().makeRotationX(0.28));
  b.add(new THREE.BoxGeometry(fr.len - 0.4, 0.06, 1.35).translate(0, 0, 0.68), awning, 'flat', m);
  // Valance along the awning's lip.
  const lip = fr.at(0, 1.3);
  const [lw, ld] = fr.dims(fr.len - 0.4, 0.04);
  b.add(boxAt(lw, 0.22, ld, lip.x, BASE + 2.28, lip.z), awning);
  // Signboard with the shop's name.
  const rows = SHOP_NAMES.length;
  const v1 = 1 - nameIndex / rows;
  const v0 = 1 - (nameIndex + 1) / rows;
  const sp = fr.at(0, 0.16);
  b.add(atlasBoxAt(Math.min(fr.len - 0.6, 7.5), 0.8, 0.12, sp.x, BASE + 3.1, sp.z, fr.ry, [0, v0, 1, v1]), '#ffffff', 'signs');
}

/** Flat terrace: parapet, black water tanks on a plinth, a stair room, sometimes a dish. */
function addTerrace(ctx: Ctx, x: number, z: number, w: number, d: number, roofY: number, color: string) {
  const { b, rng } = ctx;
  const p = 0.18;
  const ph = 0.9;
  b.add(boxAt(w, ph, p, x, roofY, z - d / 2 + p / 2), color);
  b.add(boxAt(w, ph, p, x, roofY, z + d / 2 - p / 2), color);
  b.add(boxAt(p, ph, d - 2 * p, x - w / 2 + p / 2, roofY, z), color);
  b.add(boxAt(p, ph, d - 2 * p, x + w / 2 - p / 2, roofY, z), color);
  // Coping on the parapet (lighter, 3 cm overhang).
  b.add(boxAt(w + 0.06, 0.06, p + 0.06, x, roofY + ph, z - d / 2 + p / 2), COLORS.ledge);
  b.add(boxAt(w + 0.06, 0.06, p + 0.06, x, roofY + ph, z + d / 2 - p / 2), COLORS.ledge);
  b.add(boxAt(p + 0.06, 0.06, d - 2 * p - 0.1, x - w / 2 + p / 2, roofY + ph, z), COLORS.ledge);
  b.add(boxAt(p + 0.06, 0.06, d - 2 * p - 0.1, x + w / 2 - p / 2, roofY + ph, z), COLORS.ledge);

  const tanks = rng.int(1, 2);
  for (let t = 0; t < tanks; t++) {
    const tx = x + (tanks === 2 ? (t ? 1 : -1) * Math.min(w / 3, 1.2) : rng.range(-w / 4, w / 4));
    const tz = z + rng.range(-d / 4, d / 4);
    b.add(boxAt(1.4, 0.4, 1.4, tx, roofY, tz), '#9A948A');
    b.add(cylAt(0.55, 0.6, 1.2, tx, roofY + 0.4, tz, 12), COLORS.tank, 'smooth');
    // Ribs on the tank.
    for (const ry of [0.65, 1.0]) b.add(cylAt(0.6, 0.6, 0.05, tx, roofY + ry, tz, 12, true), '#2A2D33', 'smooth');
    b.add(cylAt(0.2, 0.3, 0.15, tx, roofY + 1.6, tz, 8), COLORS.tank, 'smooth');
  }
  if (rng.chance(0.4)) {
    // Stair room ("mumty") with a door and a slab that overhangs.
    const sx = x - w / 4;
    const sz = z + d / 4;
    b.add(boxAt(2.4, 2.4, 2.4, sx, roofY, sz), color, 'flat', undefined, [0.85, 1]);
    b.add(boxAt(2.7, 0.14, 2.7, sx, roofY + 2.4, sz), COLORS.ledge);
    b.add(boxAt(0.9, 1.9, 0.05, sx, roofY, sz - 1.22), '#5B4636');
  }
  if (rng.chance(0.3)) {
    // DTH dish on a short pole.
    const dx = x + w / 2 - 0.9;
    const dz = z - d / 2 + 0.9;
    b.add(cylAt(0.03, 0.03, 0.8, dx, roofY, dz, 5), '#777');
    const dish = new THREE.CylinderGeometry(0.34, 0.06, 0.12, 12).rotateX(-1.0).translate(dx, roofY + 0.95, dz);
    b.add(dish, '#EDEDED', 'smooth');
  }
}

/** Mangalore-tiled hip roof over a low Mylapore house. */
function addTiledRoof(b: MeshBuilder, x: number, z: number, w: number, d: number, roofY: number) {
  const side = Math.SQRT2;
  const rise = 1.8;
  const roof = new THREE.ConeGeometry(1, rise, 4, 1, true).rotateY(Math.PI / 4);
  // Tile courses: u around (4 faces), v up the slope.
  const uv = roof.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ((w + d) * 2) / 1.0, uv.getY(i) * 3.2);
  roof.scale((w + 0.8) / side, 1, (d + 0.8) / side);
  roof.translate(x, roofY + rise / 2, z);
  b.add(roof, '#C4562F', 'roofTiles');
  // Soffit under the eaves so the roof doesn't look like paper from below.
  b.add(boxAt(w + 0.7, 0.04, d + 0.7, x, roofY - 0.02, z), '#7A3A22');
}

/** OMR glass tower: lobby podium, curtain wall with vertical fins, a crown on top. */
export function buildGlassTower(ctx: Ctx, x: number, z: number, w: number, d: number) {
  const { b, rng, colliders } = ctx;
  const floors = rng.int(7, 17);
  const podium = 7;
  const h = podium + (floors - 2) * 3.5;
  const tint = rng.pick(['#FFFFFF', '#E4EEF6', '#DCE9E2', '#F1E9DF']);
  // Podium: double-height lobby, glazed, set on a stone base.
  b.add(boxAt(w + 1.2, 0.5, d + 1.2, x, BASE, z), '#CFCAC1');
  b.add(tiledBoxAt(w + 0.6, podium - 0.5, d + 0.6, x, BASE + 0.5, z, 3, podium - 0.5, 0, { variants: 4, offset: rng.int(0, 3) }), '#C9D6DE', 'glass');
  b.add(boxAt(w + 1.0, 0.5, d + 1.0, x, BASE + podium, z), '#B8BEC4');
  // Tower.
  const towerY = BASE + podium + 0.5;
  const th = h - podium - 0.5;
  b.add(tiledBoxAt(w, th, d, x, towerY, z, 3, 3.5, 0, { variants: 4, offset: rng.int(0, 3) }), tint, 'glass');
  // Vertical fins at every interior mullion.
  const finColor = rng.pick(['#D9DDE1', '#C4CBD2', '#E6E1D8']);
  for (const face of ['n', 's', 'e', 'w'] as Face[]) {
    const fr = faceFrame(face, x, z, w, d);
    for (let k = 1; k < fr.bays; k++) {
      const s = -fr.len / 2 + k * fr.bay;
      const [fw, fd] = fr.dims(0.14, 0.45);
      const p = fr.at(s, 0.225);
      b.add(boxAt(fw, th, fd, p.x, towerY, p.z), finColor);
    }
  }
  // Crown and roof plant.
  b.add(boxAt(w + 0.3, 0.6, d + 0.3, x, towerY + th, z), '#B8BEC4');
  b.add(boxAt(w * 0.6, 2.6, d * 0.55, x, towerY + th + 0.6, z), '#C9CED3', 'flat', undefined, [0.85, 1]);
  for (let i = 0; i < 3; i++) {
    b.add(boxAt(1.4, 1.1, 1.4, x + rng.range(-w / 3, w / 3), towerY + th + 0.6, z + rng.range(d * 0.3, d * 0.4)), '#9DA4AB');
  }
  // Entrance canopy on the south side.
  b.add(boxAt(Math.min(7, w), 0.3, 2.6, x, BASE + 3.6, z + d / 2 + 0.3 + 1.3), '#5E6872');
  for (const sx of [-1, 1]) b.add(cylAt(0.1, 0.1, 3.6, x + sx * (Math.min(7, w) / 2 - 0.3), BASE, z + d / 2 + 0.3 + 2.3, 8), '#5E6872', 'smooth');
  colliders.addCentered(x, z, w + 1.2, d + 1.2, h + 3);
  colliders.addCentered(x - (Math.min(7, w) / 2 - 0.3), z + d / 2 + 2.6, 0.3, 0.3, 3.6);
  colliders.addCentered(x + (Math.min(7, w) / 2 - 0.3), z + d / 2 + 2.6, 0.3, 0.3, 3.6);
}

/** Stable 0..1 hash of a few numbers (so a pattern doesn't consume the shared RNG). */
function hash(...v: number[]) {
  let h = 2166136261;
  for (const n of v) {
    h ^= Math.floor(n * 100) | 0;
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}
