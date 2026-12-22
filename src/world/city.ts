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
import { MeshBuilder, boxAt, cylAt, tiledBoxAt, worldUV } from './builder';
import { buildGlassTower, buildHouse, type Face } from './buildings';
import { Colliders } from './colliders';
import { blockKind, districtOfBlock, type District } from './districts';
import { buildKaapiStall, buildLighthouse, buildTank, buildTemple, makeSign } from './landmarks';
import { decalTexture, shopSignTexture, type Materials } from './materials';
import { addBench, addPalm, addShadeTree, addShrub } from './nature';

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

  private get ctx() {
    return { b: this.b, rng: this.rng, colliders: this.colliders, reserved: (x: number, z: number) => this.isReserved(x, z, 1.2) };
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
    b.add(boxAt(landW, 0.1, 2400, CITY_MAX + 5 - landW / 2, -0.3, 0), '#8f8a62', 'grass');
    b.add(worldUV(boxAt(size, 0.15, size, 0, -0.15, 0), 11), COLORS.asphalt, 'asphalt');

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
    // Shop signboards are painted now that the display font has loaded.
    const signs = this.materials.signs as THREE.MeshStandardMaterial;
    signs.map = shopSignTexture();
    signs.needsUpdate = true;
    const decals = this.materials.decals as THREE.MeshStandardMaterial;
    decals.map = decalTexture();
    decals.needsUpdate = true;
    // Flushed in 2x2-block chunks so the camera and the sun's shadow pass can cull what
    // they can't see (one mesh for the whole city would be drawn in full, twice, every frame).
    const CHUNK = 2;
    for (let cx = 0; cx < GRID; cx += CHUNK) {
      for (let cz = 0; cz < GRID; cz += CHUNK) {
        for (let bx = cx; bx < Math.min(GRID, cx + CHUNK); bx++) {
          for (let bz = cz; bz < Math.min(GRID, cz + CHUNK); bz++) this.block(bx, bz);
        }
        this.flush(`blocks-${cx}-${cz}`);
      }
    }
  }

  private block(bx: number, bz: number) {
    const kind = blockKind(bx, bz);
    const bb = blockBounds(bx, bz);
    if (kind !== 'tank') {
      const slab = worldUV(boxAt(BLOCK, 0.25, BLOCK, bb.cx, 0, bb.cz), kind === 'park' ? 4 : 2);
      if (kind === 'park') this.b.add(slab, '#8CC063', 'grass');
      else this.b.add(slab, COLORS.sidewalk, 'paving');
      this.kerbs(bb);
    }
    if (kind === 'buildings') this.buildingsOn(bx, bz, districtOfBlock(bx, bz));
    else if (kind === 'park') this.park(bb);
    if (kind !== 'temple' && kind !== 'tank') this.streetFurniture(bb);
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
    b.add(boxAt(5, 0.3, BEACH_HALF_Z * 2, CITY_MAX + 2.5, 0, 0), '#CFC7BA', 'paving');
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
    sand.computeVertexNormals();
    b.add(sand, COLORS.sand, 'sand');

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

  /** One more row of houses across the outermost roads, so the streets never face open ground. */
  outskirts() {
    const { b, rng } = this;
    const depth = 15;
    for (const side of ['n', 's', 'w'] as const) {
      for (let i = 0; i < GRID; i++) {
        const bb = blockBounds(i, i);
        const [lo, hi] = side === 'w' ? [bb.minZ, bb.maxZ] : [bb.minX, bb.maxX];
        const mid = (lo + hi) / 2;
        // Distance out from the road's edge to a point, turned to suit the side.
        const put = (along: number, out: number): [number, number] => (side === 'w' ? [CITY_MIN - out, along] : [along, side === 'n' ? CITY_MIN - out : CITY_MAX + out]);
        const [cx, cz] = put(mid, depth / 2);
        b.add(boxAt(side === 'w' ? depth : BLOCK, 0.25, side === 'w' ? BLOCK : depth, cx, 0, cz), COLORS.sidewalk, 'paving');
        const [kx, kz] = put(mid, 0.13);
        b.add(tiledBoxAt(side === 'w' ? 0.3 : BLOCK + 0.04, 0.32, side === 'w' ? BLOCK + 0.04 : 0.3, kx, 0, kz, 1, 0.32), '#ffffff', 'kerb');
        const n = rng.int(2, 3);
        const w = BLOCK / n;
        const face: Face = side === 'w' ? 'e' : side === 'n' ? 's' : 'n';
        for (let k = 0; k < n; k++) {
          const at = lo + w * (k + 0.5);
          const [x, z] = put(at, 9.2);
          const d = 9.5;
          buildHouse(this.ctx, side === 's' ? 'marina' : side === 'w' ? 'tnagar' : 'mylapore', x, z, side === 'w' ? d : w - 0.7, side === 'w' ? w - 0.7 : d, face);
          const [tx, tz] = put(lo + w * k + 1.2, 1.3);
          if (!this.isReserved(tx, tz)) {
            addShadeTree(b, rng, tx, tz, rng.range(0.85, 1.1));
            this.colliders.addCentered(tx, tz, 0.6, 0.6, 3);
          }
        }
        if (i % 2 || i === GRID - 1) this.flush(`outskirts-${side}-${i}`);
      }
      // The streets carry on out of town between them.
      for (let i = 0; i <= GRID; i++) {
        if (side !== 'w' && i === GRID) continue;
        const [x, z] = side === 'w' ? [CITY_MIN - 24.9, roadCenter(i)] : [roadCenter(i), side === 'n' ? CITY_MIN - 24.9 : CITY_MAX + 24.9];
        b.add(worldUV(boxAt(side === 'w' ? 49.8 : ROAD, 0.13, side === 'w' ? ROAD : 49.8, x, -0.15, z), 11), COLORS.asphalt, 'asphalt');
      }
      this.flush(`outroads-${side}`, false);
    }
  }

  /** Low-detail silhouettes beyond the city edge so the haze has something to swallow. */
  skyline() {
    const rng = this.rng;
    const tones = ['#D8C7AE', '#CDBEA8', '#E2D4BE', '#C9B9A3', '#BFD0D9'];
    for (let i = 0; i < 260; i++) {
      const a = rng.range(Math.PI * 0.32, Math.PI * 1.68); // west half-ring, away from the sea
      const r = rng.range(CITY_MAX + 32, CITY_MAX + 170);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 1.1;
      if (x > CITY_MAX - 10) continue;
      if (Math.max(-x, Math.abs(z)) < CITY_MAX + 26) continue; // keep clear of the last row of houses
      const w = rng.range(6, 16);
      const tall = rng.chance(0.12);
      const h = tall ? rng.range(25, 55) : rng.range(6, 18);
      this.b.add(tiledBoxAt(w, h, rng.range(6, 16), x, 0, z, 3, 3, 0, { variants: 4, offset: i % 4 }), rng.pick(tones), 'facade');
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
        buildGlassTower(this.ctx, cx, z0 + inner / 2, w, d);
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
        buildHouse(this.ctx, district, cx, cz, lw - gap, ld - gap, face);
      }
    }
  }

  private park(bb: ReturnType<typeof blockBounds>) {
    const rng = this.rng;
    // Cross-shaped footpaths.
    this.b.add(worldUV(boxAt(BLOCK - 1, 0.04, 2, bb.cx, 0.25, bb.cz), 2), '#E3D6BC', 'paving');
    this.b.add(worldUV(boxAt(2, 0.06, BLOCK - 1, bb.cx, 0.25, bb.cz), 2), '#E3D6BC', 'paving');
    // Low hedges along the paths, with gaps at the crossing and the benches.
    for (const side of [-1, 1]) {
      for (let s = -BLOCK / 2 + 2.5; s <= BLOCK / 2 - 2.5; s += 1.4) {
        if (Math.abs(s) < 4.8) continue;
        addShrub(this.b, rng, bb.cx + s, 0.25, bb.cz + side * 1.6, rng.range(0.4, 0.55));
        addShrub(this.b, rng, bb.cx + side * 1.6, 0.25, bb.cz + s, rng.range(0.4, 0.55));
      }
    }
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
          // Street light: pole, arm reaching over the road, lamp head.
          const ox = dz ? (sx < bb.cx ? -1 : 1) : 0;
          const oz = dx ? (sz < bb.cz ? -1 : 1) : 0;
          this.b.add(cylAt(0.07, 0.11, 6.4, x, 0.25, z, 8), '#6E7378', 'metal');
          this.b.add(cylAt(0.14, 0.14, 0.9, x, 0.25, z, 8), '#5D6166', 'metal');
          this.b.add(boxAt(ox ? 1.5 : 0.08, 0.08, oz ? 1.5 : 0.08, x + ox * 0.75, 6.5, z + oz * 0.75), '#6E7378');
          this.b.add(boxAt(ox ? 0.6 : 0.26, 0.14, oz ? 0.6 : 0.26, x + ox * 1.45, 6.38, z + oz * 1.45), '#4A4E54');
          this.b.add(boxAt(ox ? 0.5 : 0.18, 0.03, oz ? 0.5 : 0.18, x + ox * 1.45, 6.35, z + oz * 1.45), '#FFF6D8');
          this.colliders.addCentered(x, z, 0.3, 0.3, 6.6);
        }
      }
    }
  }
}
