import * as THREE from 'three';
import {
  BEACH_HALF_Z,
  BLOCK,
  CITY_MAX,
  CITY_MIN,
  COLORS,
  GRID,
  ROAD,
  SIDEWALK,
  WATERLINE_X,
  blockBounds,
  roadCenter,
} from '../config';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt, tiledBoxAt } from './builder';
import { Colliders } from './colliders';
import { blockKind, districtOfBlock, type District } from './districts';
import { buildKaapiStall, buildLighthouse, buildTank, buildTemple, makeSign } from './landmarks';
import type { Materials } from './materials';
import { addBench, addPalm, addShadeTree } from './nature';

type Face = 'n' | 's' | 'e' | 'w';

export interface CityResult {
  group: THREE.Group;
  colliders: Colliders;
  waters: THREE.Mesh[];
}

/**
 * Generates the whole city procedurally from a seed. Split into stages so the
 * loader can show progress between them.
 */
export class CityGenerator {
  readonly colliders = new Colliders();
  readonly group = new THREE.Group();
  readonly waters: THREE.Mesh[] = [];
  private b = new MeshBuilder();
  private rng: Rng;

  constructor(
    seed: number,
    private materials: Materials,
    /** Points to keep clear of trees and poles (where people stand). */
    private reserved: Array<{ x: number; z: number }>,
  ) {
    this.rng = new Rng(seed);
    this.group.name = 'city';
  }

  private flush(name: string, shadows = true) {
    const g = this.b.build(this.materials, { shadows });
    g.name = name;
    this.group.add(g);
  }

  private isReserved(x: number, z: number, r = 2.5) {
    return this.reserved.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < r * r);
  }

  /** Ground, asphalt, lane markings, zebra crossings. */
  roads() {
    const b = this.b;
    const size = CITY_MAX - CITY_MIN;
    // Land beyond the city, stopping at the promenade so it never shows through the sea.
    const landW = 1400 + CITY_MAX + 5;
    b.add(boxAt(landW, 0.1, 2400, CITY_MAX + 5 - landW / 2, -0.3, 0), '#CDBB98');
    b.add(boxAt(size, 0.15, size, 0, -0.15, 0), COLORS.asphalt);

    // Keep dashes clear of junctions and their zebra crossings (which would share their plane).
    const nearJunction = (v: number) => {
      const local = (((v - CITY_MIN - ROAD / 2) % (ROAD + BLOCK)) + (ROAD + BLOCK)) % (ROAD + BLOCK);
      return Math.min(local, ROAD + BLOCK - local) < ROAD / 2 + 3.2;
    };
    for (let i = 0; i <= GRID; i++) {
      const c = roadCenter(i);
      for (let s = CITY_MIN; s < CITY_MAX; s += 5) {
        if (nearJunction(s) || nearJunction(s + 2)) continue;
        b.add(boxAt(2, 0.02, 0.18, s + 1, 0, c), '#ECECE4');
        b.add(boxAt(0.18, 0.02, 2, c, 0, s + 1), '#ECECE4');
      }
    }
    // Zebra crossings on every approach to every intersection.
    for (let i = 0; i <= GRID; i++) {
      for (let j = 0; j <= GRID; j++) {
        const x = roadCenter(i);
        const z = roadCenter(j);
        for (let k = -3; k <= 3; k++) {
          const o = k * 1.1;
          if (j > 0 && j < GRID) {
            b.add(boxAt(0.55, 0.02, 2.6, x + o, 0, z - ROAD / 2 - 1.6), '#F2F2EA');
            b.add(boxAt(0.55, 0.02, 2.6, x + o, 0, z + ROAD / 2 + 1.6), '#F2F2EA');
          }
          if (i > 0 && i < GRID) {
            b.add(boxAt(2.6, 0.02, 0.55, x - ROAD / 2 - 1.6, 0, z + o), '#F2F2EA');
            b.add(boxAt(2.6, 0.02, 0.55, x + ROAD / 2 + 1.6, 0, z + o), '#F2F2EA');
          }
        }
      }
    }
    this.flush('roads', false);
  }

  /** Every block: sidewalk, kerb, then buildings, park, temple or tank. */
  blocks() {
    for (let bx = 0; bx < GRID; bx++) {
      for (let bz = 0; bz < GRID; bz++) {
        const kind = blockKind(bx, bz);
        const bb = blockBounds(bx, bz);
        if (kind !== 'tank') {
          this.b.add(boxAt(BLOCK, 0.25, BLOCK, bb.cx, 0, bb.cz), kind === 'park' ? '#8CC063' : COLORS.sidewalk);
          this.kerbs(bb);
        }
        if (kind === 'buildings') this.buildingsOn(bx, bz, districtOfBlock(bx, bz));
        else if (kind === 'park') this.park(bb);
        if (kind !== 'temple' && kind !== 'tank') this.streetFurniture(bb);
      }
    }
    this.flush('blocks');
  }

  landmarks() {
    buildTemple(this.b, this.colliders, this.rng);
    buildTank(this.b, this.colliders, this.waters);
    const tank = blockBounds(4, 3);
    this.kerbs(tank);
    const signPos = buildKaapiStall(this.b, this.colliders, 11.4, -30, Math.PI / 2);
    this.flush('landmarks');
    const sign = makeSign('KAAPI ☕');
    sign.position.copy(signPos);
    sign.rotation.y = Math.PI / 2;
    this.group.add(sign);
    for (const w of this.waters) this.group.add(w);
  }

  /** Promenade, sloping sand, palms, umbrellas, boats, lighthouse. Sea itself lives in sea.ts. */
  beach() {
    const b = this.b;
    const rng = this.rng;
    // Promenade between beach road and sand.
    b.add(boxAt(5, 0.3, BEACH_HALF_Z * 2, CITY_MAX + 2.5, 0, 0), '#D9CFC0');
    b.add(tiledBoxAt(0.3, 0.6, BEACH_HALF_Z * 2, CITY_MAX + 5, 0, 0, 1, 0.6), '#ffffff', 'kerb');

    const width = WATERLINE_X - CITY_MAX + 40;
    const sand = new THREE.PlaneGeometry(width, BEACH_HALF_Z * 2, 24, 60).rotateX(-Math.PI / 2);
    const pos = sand.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + CITY_MAX + 5 + width / 2;
      const z = pos.getZ(i);
      const slope = Math.max(0, x - (WATERLINE_X - 14)) * 0.035;
      pos.setY(i, 0.28 - slope + Math.sin(x * 0.3 + z * 0.13) * 0.05);
    }
    sand.translate(CITY_MAX + 5 + width / 2, 0, 0);
    b.add(sand, COLORS.sand);

    for (let z = -BEACH_HALF_Z + 6; z < BEACH_HALF_Z; z += rng.range(9, 14)) {
      if (Math.abs(z - 60) < 8) continue; // lighthouse
      addPalm(b, rng, CITY_MAX + 8 + rng.range(-0.5, 1.5), z);
    }
    const canopy = ['#E63946', '#FFBE0B', '#3A86FF', '#06D6A0', '#F15BB5'];
    for (let i = 0; i < 26; i++) {
      const x = rng.range(CITY_MAX + 14, WATERLINE_X - 14);
      const z = rng.range(-BEACH_HALF_Z + 10, BEACH_HALF_Z - 10);
      if (this.isReserved(x, z, 4)) continue;
      b.add(cylAt(0.05, 0.05, 2.4, x, 0, z, 5), '#EEE');
      b.add(new THREE.ConeGeometry(1.5, 0.7, 8).translate(x, 2.6, z), rng.pick(canopy));
    }
    // Fishing boats pulled up on the sand.
    const hulls = ['#1D70A2', '#E9C46A', '#E76F51', '#2A9D8F', '#F1FAEE'];
    for (let i = 0; i < 9; i++) {
      const x = WATERLINE_X - rng.range(8, 13);
      const z = rng.range(-BEACH_HALF_Z + 15, BEACH_HALF_Z - 15);
      if (this.isReserved(x, z, 5)) continue;
      const ry = rng.range(-0.4, 0.4);
      const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0.1, z);
      const hull = new THREE.CylinderGeometry(0.9, 0.5, 6.5, 6, 1).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).scale(1, 0.55, 1);
      hull.translate(0, 0.5, 0);
      b.add(hull, rng.pick(hulls), 'flat', m);
      b.add(new THREE.BoxGeometry(1.3, 0.12, 5.6).translate(0, 0.85, 0), '#F1FAEE', 'flat', m);
      b.add(new THREE.CylinderGeometry(0.05, 0.06, 3.2, 5).translate(0, 2.4, 0.8), '#6B4A2E', 'flat', m);
      this.colliders.addCentered(x, z, 2.2, 6.6, 3);
    }
    buildLighthouse(b, this.colliders, CITY_MAX + 16, 60);
    this.flush('beach');
  }

  /** Low-detail silhouettes beyond the city edge so the haze has something to swallow. */
  skyline() {
    const rng = this.rng;
    const tones = ['#D8C7AE', '#CDBEA8', '#E2D4BE', '#C9B9A3', '#BFD0D9'];
    for (let i = 0; i < 260; i++) {
      const a = rng.range(Math.PI * 0.32, Math.PI * 1.68); // west half-ring, away from the sea
      const r = rng.range(CITY_MAX + 25, CITY_MAX + 170);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 1.1;
      if (x > CITY_MAX - 10) continue;
      const w = rng.range(6, 16);
      const tall = rng.chance(0.12);
      const h = tall ? rng.range(25, 55) : rng.range(6, 18);
      this.b.add(tiledBoxAt(w, h, rng.range(6, 16), x, 0, z, 3, 3), rng.pick(tones), 'facade');
    }
    this.flush('skyline', false);
  }

  result(): CityResult {
    return { group: this.group, colliders: this.colliders, waters: this.waters };
  }

  // ---------------------------------------------------------------------------

  private kerbs(bb: ReturnType<typeof blockBounds>) {
    // Kerbs stand 2 cm proud of the sidewalk slab and the side kerbs stop short of the
    // end kerbs: no two faces share a plane, so nothing z-fights (flickers).
    const t = 0.3;
    const h = 0.32;
    const o = 0.02;
    const len = BLOCK + 2 * o;
    this.b.add(tiledBoxAt(len, h, t, bb.cx, 0, bb.minZ - o + t / 2, 1, h), '#ffffff', 'kerb');
    this.b.add(tiledBoxAt(len, h, t, bb.cx, 0, bb.maxZ + o - t / 2, 1, h), '#ffffff', 'kerb');
    this.b.add(tiledBoxAt(t, h, len - 2 * t, bb.minX - o + t / 2, 0, bb.cz, 1, h), '#ffffff', 'kerb');
    this.b.add(tiledBoxAt(t, h, len - 2 * t, bb.maxX + o - t / 2, 0, bb.cz, 1, h), '#ffffff', 'kerb');
  }

  private buildingsOn(bx: number, bz: number, district: District) {
    const rng = this.rng;
    const bb = blockBounds(bx, bz);
    const x0 = bb.minX + SIDEWALK;
    const z0 = bb.minZ + SIDEWALK;
    const inner = BLOCK - SIDEWALK * 2;

    if (district === 'omr') {
      // One or two glass towers on a plaza.
      const two = rng.chance(0.6);
      const n = two ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const w = two ? inner / 2 - 2 : inner - 5;
        const d = inner - 5;
        const cx = two ? x0 + inner / 4 + (i * inner) / 2 : x0 + inner / 2;
        this.glassTower(cx, z0 + inner / 2, w, d);
      }
      return;
    }

    const nx = rng.int(2, 3);
    const nz = rng.int(2, 3);
    const lw = inner / nx;
    const ld = inner / nz;
    const gap = 0.7;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const edge: Face | null = i === 0 ? 'w' : i === nx - 1 ? 'e' : j === 0 ? 'n' : j === nz - 1 ? 's' : null;
        const cx = x0 + lw * (i + 0.5);
        const cz = z0 + ld * (j + 0.5);
        if (!edge) {
          addShadeTree(this.b, rng, cx, cz, 1.1); // inner courtyard
          continue;
        }
        // Prefer facing the nearer road on corner lots.
        const face: Face = (j === 0 && rng.chance(0.5)) ? 'n' : (j === nz - 1 && rng.chance(0.5)) ? 's' : edge;
        this.house(district, cx, cz, lw - gap, ld - gap, face);
      }
    }
  }

  private house(district: District, x: number, z: number, w: number, d: number, face: Face) {
    const rng = this.rng;
    const b = this.b;
    const ranges: Record<Exclude<District, 'omr'>, [number, number]> = { tnagar: [2, 4], mylapore: [1, 3], marina: [3, 6] };
    const floors = rng.int(...ranges[district as Exclude<District, 'omr'>]);
    const fh = 3;
    const base = 0.25;
    const h = floors * fh;
    const color = rng.pick(COLORS.facades);
    b.add(tiledBoxAt(w, h, d, x, base, z), color, 'facade');
    this.colliders.addCentered(x, z, w, d, base + h + 1);

    // Floor ledges / sunshades: a strong horizontal line, typical of Chennai flats.
    for (let f = 1; f < floors; f++) b.add(boxAt(w + 0.5, 0.16, d + 0.5, x, base + f * fh - 0.2, z), COLORS.ledge);

    const roofY = base + h;
    const tiled = district === 'mylapore' && floors <= 2 && rng.chance(0.55);
    if (tiled) {
      const side = Math.SQRT2;
      const roof = new THREE.ConeGeometry(1, 1.8, 4).rotateY(Math.PI / 4);
      roof.scale((w + 0.8) / side, 1, (d + 0.8) / side);
      roof.translate(x, roofY + 0.9, z);
      b.add(roof, '#C4562F');
    } else {
      // Parapet and rooftop clutter: black water tanks, stair room, dish.
      const p = 0.18;
      const ph = 0.8;
      b.add(boxAt(w, ph, p, x, roofY, z - d / 2 + p / 2), color);
      b.add(boxAt(w, ph, p, x, roofY, z + d / 2 - p / 2), color);
      b.add(boxAt(p, ph, d - 2 * p, x - w / 2 + p / 2, roofY, z), color);
      b.add(boxAt(p, ph, d - 2 * p, x + w / 2 - p / 2, roofY, z), color);
      const tanks = rng.int(1, 2);
      for (let t = 0; t < tanks; t++) {
        const tx = x + (tanks === 2 ? (t ? 1 : -1) * Math.min(w / 3, 1.2) : rng.range(-w / 4, w / 4));
        const tz = z + rng.range(-d / 4, d / 4);
        b.add(cylAt(0.55, 0.6, 1.2, tx, roofY + 0.4, tz, 8), COLORS.tank);
        b.add(cylAt(0.2, 0.3, 0.15, tx, roofY + 1.6, tz, 8), COLORS.tank);
        b.add(boxAt(1.4, 0.4, 1.4, tx, roofY, tz), '#9A948A');
      }
      if (rng.chance(0.35)) b.add(boxAt(2.4, 2.5, 2.4, x - w / 4, roofY, z + d / 4), color);
    }

    // Shopfronts: awning and a signboard on the road-facing side.
    if (district !== 'marina' && rng.chance(district === 'tnagar' ? 0.85 : 0.4)) {
      const awn = rng.pick(COLORS.awnings);
      const sign = rng.pick(COLORS.awnings);
      const along = face === 'n' || face === 's' ? w : d;
      const dir = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[face];
      const half = face === 'n' || face === 's' ? d / 2 : w / 2;
      const ax = x + dir[0] * (half + 0.6);
      const az = z + dir[1] * (half + 0.6);
      const sx = x + dir[0] * (half + 0.08);
      const sz = z + dir[1] * (half + 0.08);
      const horiz = face === 'n' || face === 's';
      b.add(boxAt(horiz ? along - 0.4 : 1.2, 0.12, horiz ? 1.2 : along - 0.4, ax, base + 2.7, az), awn);
      b.add(boxAt(horiz ? along - 0.8 : 0.12, 0.9, horiz ? 0.12 : along - 0.8, sx, base + 3.1, sz), sign);
    }
  }

  private glassTower(x: number, z: number, w: number, d: number) {
    const rng = this.rng;
    const floors = rng.int(7, 17);
    const h = floors * 3.5;
    const tint = rng.pick(['#FFFFFF', '#E4EEF6', '#DCE9E2', '#F1E9DF']);
    this.b.add(tiledBoxAt(w, h, d, x, 0.25, z, 3, 3.5), tint, 'glass');
    this.b.add(boxAt(w + 0.6, 1.2, d + 0.6, x, 0.25, z), '#D7D2C9');
    this.b.add(boxAt(w * 0.6, 2.2, d * 0.6, x, 0.25 + h, z), '#C9CED3');
    this.b.add(boxAt(w + 0.2, 0.4, d + 0.2, x, 0.25 + h, z), '#B8BEC4');
    this.colliders.addCentered(x, z, w + 0.6, d + 0.6, h + 2.5);
  }

  private park(bb: ReturnType<typeof blockBounds>) {
    const rng = this.rng;
    // Cross-shaped footpaths.
    this.b.add(boxAt(BLOCK - 1, 0.04, 2, bb.cx, 0.25, bb.cz), '#D8CBB0');
    this.b.add(boxAt(2, 0.06, BLOCK - 1, bb.cx, 0.25, bb.cz), '#D8CBB0');
    for (const [qx, qz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = bb.cx + qx * 6.5 + rng.range(-1.5, 1.5);
      const z = bb.cz + qz * 6.5 + rng.range(-1.5, 1.5);
      if (!this.isReserved(x, z)) addShadeTree(this.b, rng, x, z, 1.25);
      this.colliders.addCentered(x, z, 0.8, 0.8, 3);
      addBench(this.b, bb.cx + qx * 2.2, bb.cz + qz * 3.5, qz > 0 ? Math.PI : 0);
    }
  }

  private streetFurniture(bb: ReturnType<typeof blockBounds>) {
    const rng = this.rng;
    const inset = 0.95;
    const sides: Array<[number, number, number, number]> = [
      [bb.minX + 3, bb.minZ + inset, 1, 0],
      [bb.minX + 3, bb.maxZ - inset, 1, 0],
      [bb.minX + inset, bb.minZ + 3, 0, 1],
      [bb.maxX - inset, bb.minZ + 3, 0, 1],
    ];
    for (const [sx, sz, dx, dz] of sides) {
      for (let s = 0; s <= BLOCK - 6; s += 6.5) {
        const x = sx + dx * s;
        const z = sz + dz * s;
        if (this.isReserved(x, z)) continue;
        if (rng.chance(0.45)) {
          addShadeTree(this.b, rng, x, z, rng.range(0.85, 1.1));
          this.colliders.addCentered(x, z, 0.6, 0.6, 3);
        } else if (rng.chance(0.3)) {
          this.b.add(cylAt(0.07, 0.1, 6, x, 0.25, z, 6), '#6E7378');
          this.b.add(boxAt(dx ? 0.15 : 1.6, 0.12, dx ? 1.6 : 0.15, x + dz * 0.7, 6.1, z + dx * 0.7), '#6E7378');
        }
      }
    }
  }
}
