import * as THREE from 'three';

/** Number, from, to, and the directed edges it runs along, in order. */
type Raw = [string, string, string, number[]];
export interface Route {
  no: string;
  from: string;
  to: string;
  on: Set<number>;
}

/** Chennai's bus routes as OpenStreetMap has them, laid over our streets. */
export class BusRoutes {
  readonly all: Route[];
  private at = new Map<number, Route[]>();

  constructor(list: Raw[]) {
    this.all = list.map(([no, from, to, edges]) => ({ no, from, to, on: new Set(edges) }));
    for (const r of this.all) for (const d of r.on) {
      const l = this.at.get(d);
      if (l) l.push(r);
      else this.at.set(d, [r]);
    }
  }

  along(d: number): readonly Route[] {
    return this.at.get(d) ?? NONE;
  }

  /** Numbers that pass a place, both ways. */
  numbers(d: number) {
    return [...new Set([...this.along(d), ...this.along(d ^ 1)].map((r) => r.no))];
  }
}
const NONE: readonly Route[] = [];

/** The lit boards of one bus: front, side and back. */
export class RouteBoard {
  readonly group = new THREE.Group();
  private canvas = document.createElement('canvas');
  private map: THREE.CanvasTexture;
  private shown = '';

  constructor() {
    this.canvas.width = 768;
    this.canvas.height = 96;
    this.map = new THREE.CanvasTexture(this.canvas);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.anisotropy = 8;
    const mat = new THREE.MeshStandardMaterial({ map: this.map, emissive: '#ffffff', emissiveMap: this.map, emissiveIntensity: 1.1, roughness: 0.4 });
    const L = 5.1;
    const put = (w: number, h: number, x: number, y: number, z: number, turn: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.rotation.y = turn;
      m.position.set(x, y, z);
      this.group.add(m);
    };
    put(1.92, 0.29, 0, 2.64, L + 0.047, 0);
    put(1.5, 0.21, 1.272, 2.66, 0.85, Math.PI / 2);
    put(1.5, 0.21, 0, 2.42, -L - 0.06, Math.PI);
    this.group.matrixAutoUpdate = false;
    this.group.visible = false;
  }

  write(r: Route | null) {
    const key = r ? `${r.no}|${r.to}` : 'special';
    if (key === this.shown) return;
    this.shown = key;
    const g = this.canvas.getContext('2d')!;
    g.fillStyle = '#0b0a08';
    g.fillRect(0, 0, 768, 96);
    g.fillStyle = '#ffab24';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = '800 78px "DM Sans Variable", system-ui, sans-serif';
    const no = r?.no ?? '';
    g.fillText(no, 16, 52, 250);
    const x = r ? Math.min(250, g.measureText(no).width) + 44 : 20;
    g.font = '700 56px "DM Sans Variable", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(r?.to ?? 'Special', (x + 756) / 2, 52, 744 - x);
    // Rows of dots, like the real matrix.
    g.fillStyle = 'rgba(0,0,0,0.32)';
    for (let y = 0; y < 96; y += 4) g.fillRect(0, y, 768, 1.2);
    for (let q = 0; q < 768; q += 4) g.fillRect(q, 0, 1.2, 96);
    this.map.needsUpdate = true;
  }
}
