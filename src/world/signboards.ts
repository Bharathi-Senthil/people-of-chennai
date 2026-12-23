import * as THREE from 'three';
import { mapUrl } from './geo';

/** x, z, bearing it faces, width, row up the wall, what it is, name, open ground in front. */
type Entry = [number, number, number, number, number, string, string, number];

const COLS = 2;
const ROWS = 32;
const W = 512;
const H = 64;
const CELL = 64;
const REACH = 170;

/** Colours by trade: background, lettering. */
const STYLE: Array<[RegExp, string, string]> = [
  [/pharmacy|chemist|hospital|clinic|optician/, '#0b7a4b', '#ffffff'],
  [/bank|atm|post_office/, '#123f7a', '#ffffff'],
  [/restaurant|fast_food|food_court|bakery|confectionery|sweets/, '#b3221c', '#ffe9a8'],
  [/cafe|ice_cream|tea|coffee/, '#4a2c1c', '#ffdf9e'],
  [/clothes|fabric|boutique|shoes|bag|jewelry|fashion/, '#5b1a5e', '#ffe6b8'],
  [/mobile_phone|electronics|electrical|computer/, '#0d5c94', '#ffffff'],
  [/fuel|car|motorcycle|bicycle|tyres/, '#d9480f', '#ffffff'],
  [/supermarket|convenience|greengrocer|grocery|butcher/, '#1f7a34', '#fff3b0'],
  [/hotel|guest_house|cinema|theatre|museum/, '#1c1f26', '#f3cf7a'],
];

/**
 * Real names over real shopfronts, from OpenStreetMap. The nearest boards are drawn into one atlas as you come near
 * them, a few at a time, and shown with a single instanced mesh.
 */
export class Signboards {
  readonly mesh: THREE.InstancedMesh;
  private grid = new Map<string, Entry[]>();
  private atlas: THREE.DataTexture;
  private canvas = document.createElement('canvas');
  private brush = new THREE.CanvasTexture(this.canvas);
  private slotOf = new Map<Entry, number>();
  private free: number[] = [];
  private uv: THREE.InstancedBufferAttribute;
  private at = new THREE.Vector2(Infinity, Infinity);
  private wanted: Entry[] = [];

  constructor(private renderer: THREE.WebGLRenderer) {
    const n = COLS * ROWS;
    this.canvas.width = W;
    this.canvas.height = H;
    this.brush.colorSpace = THREE.SRGBColorSpace;
    this.brush.generateMipmaps = false;
    this.atlas = new THREE.DataTexture(new Uint8Array(COLS * W * ROWS * H * 4), COLS * W, ROWS * H);
    this.atlas.colorSpace = THREE.SRGBColorSpace;
    this.atlas.generateMipmaps = true;
    this.atlas.minFilter = THREE.LinearMipmapLinearFilter;
    this.atlas.magFilter = THREE.LinearFilter;
    this.atlas.anisotropy = 4;
    this.atlas.needsUpdate = true;
    const g = new THREE.BoxGeometry(1, 1, 0.1);
    this.uv = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    g.setAttribute('cell', this.uv);
    const mat = new THREE.MeshStandardMaterial({ map: this.atlas, roughness: 0.5, emissiveMap: this.atlas, emissive: '#ffffff', emissiveIntensity: 0.16 });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 cell;')
        // The front shows the board; the edges take its corner colour.
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvec2 face = normal.z > 0.5 ? uv : vec2(0.01, 0.9);\nvMapUv = vEmissiveMapUv = vec2(cell.x + face.x * cell.z, cell.y + (1.0 - face.y) * ' + (1 / ROWS).toFixed(6) + ');');
    };
    this.mesh = new THREE.InstancedMesh(g, mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.count = n;
    this.mesh.castShadow = true;
    const off = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < n; i++) {
      this.mesh.setMatrixAt(i, off);
      this.free.push(i);
    }
    this.mesh.name = 'signboards';
    renderer.initTexture(this.atlas);
    this.loaded = fetch(mapUrl('signs.json')).then((r) => r.json()).then((list: Entry[]) => {
      for (const e of list) {
        const k = `${Math.floor(e[0] / CELL)},${Math.floor(e[1] / CELL)}`;
        const l = this.grid.get(k);
        if (l) l.push(e);
        else this.grid.set(k, [e]);
      }
      this.at.set(Infinity, Infinity);
    });
  }

  private paint(e: Entry, slot: number) {
    const [x, z, turn, width, row, what, name] = e;
    const px = Math.min(W, Math.round((width / 0.86) * H));
    const c = this.canvas.getContext('2d')!;
    const [, back, ink] = STYLE.find(([r]) => r.test(what)) ?? [0, ['#8a1c1c', '#14506b', '#6a4a12', '#234a2c'][Math.abs(Math.round(x)) % 4], '#ffffff'];
    c.fillStyle = back;
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,0.12)';
    c.fillRect(0, 0, W, 3);
    c.fillStyle = ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    let size = 42;
    do c.font = `700 ${size}px "DM Sans Variable", "Noto Sans Tamil", system-ui, sans-serif`;
    while (c.measureText(name).width > px - 22 && (size -= 3) > 20);
    c.fillText(name, px / 2, H / 2 + 2, px - 18);
    this.brush.needsUpdate = true;
    const [col, line] = [slot % COLS, Math.floor(slot / COLS)];
    this.renderer.copyTextureToTexture(this.brush, this.atlas, null, new THREE.Vector2(col * W, line * H));
    this.uv.setXYZ(slot, col / COLS, line / ROWS, px / W / COLS);
    this.uv.needsUpdate = true;
    const m = new THREE.Matrix4().makeRotationY(turn).multiply(new THREE.Matrix4().makeScale(width, 0.86, 1));
    const y = 3.47 + row * 3.1;
    this.mesh.setMatrixAt(slot, m.setPosition(x + Math.sin(turn) * 0.27, y, z + Math.cos(turn) * 0.27));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Done when the list is here. */
  readonly loaded: Promise<void>;

  /** Every named place round a point. */
  *near(x: number, z: number, reach: number) {
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
      for (const e of this.grid.get(`${i},${j}`) ?? []) if (Math.hypot(e[0] - x, e[1] - z) < reach) yield { x: e[0], z: e[1], turn: e[2], w: e[3], row: e[4], what: e[5], name: e[6], room: e[7] ?? 2 };
    }
  }

  update(x: number, z: number) {
    if (Math.hypot(x - this.at.x, z - this.at.y) > 12) {
      this.at.set(x, z);
      const near: Array<[number, Entry]> = [];
      for (let i = Math.floor((x - REACH) / CELL); i <= Math.floor((x + REACH) / CELL); i++) for (let j = Math.floor((z - REACH) / CELL); j <= Math.floor((z + REACH) / CELL); j++) {
        for (const e of this.grid.get(`${i},${j}`) ?? []) {
          const d = Math.hypot(e[0] - x, e[1] - z);
          if (d < REACH) near.push([d, e]);
        }
      }
      near.sort((a, b) => a[0] - b[0]);
      const keep = new Set(near.slice(0, COLS * ROWS).map((n) => n[1]));
      for (const [e, slot] of this.slotOf) {
        if (keep.has(e)) continue;
        this.slotOf.delete(e);
        this.free.push(slot);
        this.mesh.setMatrixAt(slot, new THREE.Matrix4().makeScale(0, 0, 0));
        this.mesh.instanceMatrix.needsUpdate = true;
      }
      this.wanted = [...keep].filter((e) => !this.slotOf.has(e));
    }
    for (let k = 0; k < 3 && this.wanted.length && this.free.length; k++) {
      const e = this.wanted.shift()!;
      const slot = this.free.pop()!;
      this.slotOf.set(e, slot);
      this.paint(e, slot);
    }
  }
}
