import { BEACH_HALF_Z, BLOCK, CELL, CITY_MAX, CITY_MIN, GRID, ROAD, WATERLINE_X, blockBounds, roadCenter } from '../config';
import type { Colliders } from '../world/colliders';
import { TANK_BLOCK, TEMPLE_BLOCK, blockKind, districtOfBlock } from '../world/districts';

export interface Pt {
  x: number;
  z: number;
}

export interface MapPerson extends Pt {
  id: string;
  name: string;
  role: string;
  met: boolean;
}

/** What moves: read every time the map is drawn. */
export interface MapState {
  me: Pt & { heading: number };
  /** Direction the camera looks, for the turning minimap. */
  view: number;
  vehicles: Array<Pt & { heading: number; length: number; kind: string }>;
  bike: Pt | null;
  people: MapPerson[];
}

const NS = ['Panagal Park Rd', 'Usman Road', 'Pondy Bazaar', 'Luz Church Road', 'Kutchery Road', 'R.K. Mutt Road', 'Santhome High Road', 'Kamarajar Salai'];
const EW = ['Cathedral Road', 'Radhakrishnan Salai', 'North Mada Street', 'Tank Square', 'South Mada Street', 'Greenways Road', 'Rajiv Gandhi Salai', 'Sardar Patel Road'];

/** Name of the street at a point, or null away from any road. */
export function streetAt(x: number, z: number): string | null {
  if (x > CITY_MAX + 5) return null;
  const near = (v: number) => {
    const i = Math.round((v - roadCenter(0)) / CELL);
    return i >= 0 && i <= GRID ? { i, d: Math.abs(v - roadCenter(i)) } : { i: -1, d: 99 };
  };
  const a = near(x);
  const b = near(z);
  if (Math.min(a.d, b.d) > ROAD / 2 + 4) return null;
  return a.d <= b.d ? NS[a.i] : EW[b.i];
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Shortest way along the streets from one point to another. */
export function route(from: Pt, to: Pt): Pt[] {
  const snap = (p: Pt) => {
    // Nearest point on the nearest road, and the junctions at either end of that stretch.
    const x = clamp(p.x, roadCenter(0), roadCenter(GRID));
    const z = clamp(p.z, roadCenter(0), roadCenter(GRID));
    const i = Math.round((x - roadCenter(0)) / CELL);
    const j = Math.round((z - roadCenter(0)) / CELL);
    if (Math.abs(x - roadCenter(i)) <= Math.abs(z - roadCenter(j))) {
      const k = clamp(Math.floor((z - roadCenter(0)) / CELL), 0, GRID - 1);
      return { p: { x: roadCenter(i), z }, ends: [[i, k], [i, k + 1]], key: `x${i}:${k}` };
    }
    const k = clamp(Math.floor((x - roadCenter(0)) / CELL), 0, GRID - 1);
    return { p: { x, z: roadCenter(j) }, ends: [[k, j], [k + 1, j]], key: `z${j}:${k}` };
  };
  const a = snap(from);
  const b = snap(to);
  if (Math.hypot(to.x - from.x, to.z - from.z) < 14) return [from, to];
  if (a.key === b.key) return [from, a.p, b.p, to];
  // On a full grid the best way between two junctions is any L; try each end and keep the shortest with fewest turns.
  let best: Pt[] = [];
  let bestLen = Infinity;
  for (const [i0, j0] of a.ends) for (const [i1, j1] of b.ends) for (const first of [0, 1]) {
    const J = (i: number, j: number) => ({ x: roadCenter(i), z: roadCenter(j) });
    const path = [from, a.p, J(i0, j0), first ? J(i1, j0) : J(i0, j1), J(i1, j1), b.p, to];
    let len = 0;
    let turns = 0;
    for (let k = 1; k < path.length; k++) len += Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z);
    for (let k = 2; k < path.length; k++) {
      const [p, q, r] = [path[k - 2], path[k - 1], path[k]];
      if (Math.abs((q.x - p.x) * (r.z - q.z) - (q.z - p.z) * (r.x - q.x)) > 0.5) turns++;
    }
    len += turns * 2;
    if (len < bestLen) {
      bestLen = len;
      best = path;
    }
  }
  return best.filter((p, i) => !i || Math.hypot(p.x - best[i - 1].x, p.z - best[i - 1].z) > 0.4);
}

export const routeLength = (path: Pt[]) => path.reduce((n, p, i) => (i ? n + Math.hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) : 0), 0);

const INK = '#0b1524';
const LAND = '#1b2a33';
const ROADC = '#51658a';
const GOLD = '#ffb02e';
const FONT = '"DM Sans Variable", system-ui, sans-serif';

/** North-up drawing of the city in world metres (context already scaled to metres). */
function drawCity(c: CanvasRenderingContext2D, colliders: Colliders, detail: boolean) {
  c.fillStyle = LAND;
  c.fillRect(-900, -900, 900 + CITY_MAX + 6, 1800);
  // Sand, then the bay with a soft surf line.
  c.fillStyle = '#b89d68';
  c.fillRect(CITY_MAX + 5, -900, WATERLINE_X - CITY_MAX - 5, 1800);
  const sea = c.createLinearGradient(WATERLINE_X - 5, 0, WATERLINE_X + 60, 0);
  sea.addColorStop(0, '#2f7f8a');
  sea.addColorStop(1, '#14495f');
  c.fillStyle = sea;
  c.fillRect(WATERLINE_X - 5, -900, 900, 1800);
  c.fillStyle = 'rgba(255,255,255,0.45)';
  c.fillRect(WATERLINE_X - 5.6, -900, 1.2, 1800);
  // Streets.
  c.fillStyle = ROADC;
  for (let i = 0; i <= GRID; i++) {
    c.fillRect(roadCenter(i) - ROAD / 2, CITY_MIN - 14, ROAD, CITY_MAX - CITY_MIN + 28);
    c.fillRect(CITY_MIN - 14, roadCenter(i) - ROAD / 2, CITY_MAX - CITY_MIN + 14, ROAD);
  }
  c.fillRect(roadCenter(GRID) - ROAD / 2, -BEACH_HALF_Z, ROAD, BEACH_HALF_Z * 2);
  const tone = { mylapore: '#24324c', tnagar: '#2a2f4d', omr: '#1f3550', marina: '#27374a' };
  for (let bx = 0; bx < GRID; bx++) for (let bz = 0; bz < GRID; bz++) {
    const b = blockBounds(bx, bz);
    const kind = blockKind(bx, bz);
    c.fillStyle = kind === 'park' ? '#2f6b45' : kind === 'temple' ? '#5b4030' : kind === 'tank' ? '#5a5140' : tone[districtOfBlock(bx, bz)];
    c.beginPath();
    c.roundRect(b.minX, b.minZ, BLOCK, BLOCK, 1.6);
    c.fill();
    if (kind === 'tank') {
      c.fillStyle = '#3a97a8';
      c.fillRect(b.cx - 5, b.cz - 5, 10, 10);
    }
  }
  // Buildings: footprint with a lit roof edge and a short shadow.
  const big = colliders.rects.filter((r) => r.h > 4.2 && r.h < 90 && r.maxX - r.minX > 2.6 && r.maxZ - r.minZ > 2.6);
  c.fillStyle = 'rgba(0,0,0,0.28)';
  for (const r of big) c.fillRect(r.minX + 0.9, r.minZ + 0.9, r.maxX - r.minX, r.maxZ - r.minZ);
  for (const r of big) {
    const t = clamp((r.h - 4) / 40, 0, 1);
    c.fillStyle = `hsl(${216 - t * 8} ${26 + t * 12}% ${33 + t * 17}%)`;
    c.fillRect(r.minX, r.minZ, r.maxX - r.minX, r.maxZ - r.minZ);
    if (detail) {
      c.strokeStyle = 'rgba(255,255,255,0.13)';
      c.lineWidth = 0.22;
      c.strokeRect(r.minX + 0.4, r.minZ + 0.4, r.maxX - r.minX - 0.8, r.maxZ - r.minZ - 0.8);
    }
  }
  // Trees.
  c.fillStyle = 'rgba(94,170,105,0.7)';
  for (const r of colliders.rects) {
    if (r.h !== 3 || r.maxX - r.minX > 0.9) continue;
    c.beginPath();
    c.arc((r.minX + r.maxX) / 2, (r.minZ + r.maxZ) / 2, 1.5, 0, 7);
    c.fill();
  }
  if (!detail) return;
  c.strokeStyle = 'rgba(255,255,255,0.22)';
  c.lineWidth = 0.25;
  c.setLineDash([2.4, 2.6]);
  for (let i = 0; i <= GRID; i++) {
    c.beginPath();
    c.moveTo(roadCenter(i), CITY_MIN);
    c.lineTo(roadCenter(i), CITY_MAX);
    c.moveTo(CITY_MIN, roadCenter(i));
    c.lineTo(CITY_MAX, roadCenter(i));
    c.stroke();
  }
  c.setLineDash([]);
}

const PLACES: Array<Pt & { icon: string; name: string }> = [
  { ...centre(TEMPLE_BLOCK), icon: '🛕', name: 'Kapali Temple' },
  { ...centre(TANK_BLOCK), icon: '💧', name: 'Temple Tank' },
  { x: CITY_MAX + 16, z: 60, icon: '🗼', name: 'Lighthouse' },
  { x: 11.4, z: -30, icon: '☕', name: 'Kaapi Stall' },
  { x: CITY_MAX + 26, z: -60, icon: '🏖️', name: 'Marina Beach' },
];
function centre(b: readonly [number, number]) {
  const k = blockBounds(b[0], b[1]);
  return { x: k.cx, z: k.cz };
}

const DISTRICTS = [
  { x: -72, z: -108, name: 'T. NAGAR' },
  { x: 36, z: -108, name: 'MYLAPORE' },
  { x: 0, z: 108, name: 'OMR · IT CORRIDOR' },
  { x: 205, z: 40, name: 'BAY OF BENGAL' },
];

/** The corner map and the full-screen one. */
export class CityMap {
  /** Where the route leads, if anywhere. */
  target: Pt | null = null;
  path: Pt[] = [];
  onTarget?: (p: Pt | null, arrived: boolean) => void;
  onVisit?: (id: string) => void;
  private mini = document.getElementById('minimap') as HTMLCanvasElement;
  private full = document.getElementById('map') as HTMLElement;
  private canvas = this.full.querySelector('canvas') as HTMLCanvasElement;
  private pop = document.getElementById('map-pop') as HTMLElement;
  private base?: HTMLCanvasElement;
  private colliders?: Colliders;
  private state?: MapState;
  private view = { x: 20, z: 0, s: 3 };
  private due = 0;
  private picked: MapPerson | null = null;

  constructor() {
    this.mini.addEventListener('click', () => this.toggle(true));
    this.full.querySelector('.close')!.addEventListener('click', () => this.toggle(false));
    document.getElementById('map-in')!.addEventListener('click', () => this.zoom(1.4));
    document.getElementById('map-out')!.addEventListener('click', () => this.zoom(1 / 1.4));
    document.getElementById('map-me')!.addEventListener('click', () => this.centre());
    document.getElementById('map-clear')!.addEventListener('click', () => this.setTarget(null));
    addEventListener('resize', () => this.open && this.draw());
    this.gestures();
  }

  get open() {
    return !this.full.hidden;
  }

  build(colliders: Colliders) {
    this.colliders = colliders;
    const k = 4;
    const cv = document.createElement('canvas');
    cv.width = 400 * k;
    cv.height = 440 * k;
    const c = cv.getContext('2d')!;
    c.setTransform(k, 0, 0, k, 180 * k, 220 * k);
    drawCity(c, colliders, false);
    this.base = cv;
  }

  toggle(show = !this.open) {
    this.full.hidden = !show;
    this.pop.hidden = true;
    this.picked = null;
    document.body.classList.toggle('map-open', show);
    if (show) {
      const w = this.canvas.clientWidth;
      const h = this.canvas.clientHeight;
      this.view.s = clamp(Math.min(w / 330, h / 300), 1.3, 6);
      if (w < 700) this.centre();
      else {
        this.view.x = 25;
        this.view.z = 0;
      }
      this.draw();
    }
  }

  setTarget(p: Pt | null, arrived = false) {
    this.target = p;
    this.path = [];
    this.due = 0;
    this.pop.hidden = true;
    this.onTarget?.(p, arrived);
    if (this.state) this.update(this.state, 1);
    if (this.open) this.draw();
  }

  /** Metres left along the route. */
  get left() {
    return routeLength(this.path);
  }

  update(state: MapState, dt: number) {
    this.state = state;
    this.due -= dt;
    if (this.due > 0) return;
    this.due = this.open ? 0.1 : 0.033;
    if (this.target) {
      if (Math.hypot(this.target.x - state.me.x, this.target.z - state.me.z) < 6) this.setTarget(null, true);
      else this.path = route(state.me, this.target);
    }
    if (this.open) this.draw();
    else this.drawMini();
  }

  private static size(cv: HTMLCanvasElement) {
    const d = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(cv.clientWidth * d);
    const h = Math.round(cv.clientHeight * d);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    return { c: cv.getContext('2d')!, w, h, d };
  }

  private drawRoute(c: CanvasRenderingContext2D, k: number) {
    if (this.path.length < 2) return;
    c.lineJoin = c.lineCap = 'round';
    for (const [w, col] of [[7, 'rgba(60,20,0,0.55)'], [4.2, GOLD]] as const) {
      c.lineWidth = w / k;
      c.strokeStyle = col;
      c.beginPath();
      this.path.forEach((p, i) => (i ? c.lineTo(p.x, p.z) : c.moveTo(p.x, p.z)));
      c.stroke();
    }
  }

  private arrow(c: CanvasRenderingContext2D, r: number, heading: number) {
    // heading 0 faces +Z, which is down on a north-up map.
    c.rotate(Math.PI - heading);
    c.beginPath();
    c.moveTo(0, -r);
    c.lineTo(r * 0.72, r * 0.8);
    c.lineTo(0, r * 0.42);
    c.lineTo(-r * 0.72, r * 0.8);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.strokeStyle = INK;
    c.lineWidth = r * 0.22;
    c.stroke();
    c.fill();
  }

  private vehicles(c: CanvasRenderingContext2D, k: number) {
    for (const v of this.state!.vehicles) {
      c.save();
      c.translate(v.x, v.z);
      c.rotate(-v.heading);
      const w = Math.max(v.kind === 'scooter' ? 0.8 : v.kind === 'bus' ? 2.5 : 1.7, 2.6 / k);
      c.fillStyle = v.kind === 'auto' ? '#ffd02e' : v.kind === 'bus' ? '#ff6b5e' : '#c9d4e4';
      c.beginPath();
      c.roundRect(-w / 2, -v.length / 2, w, v.length, 0.5);
      c.fill();
      c.restore();
    }
  }

  private drawMini() {
    if (!this.base || !this.state || !this.mini.clientWidth) return;
    const { c, w, h, d } = CityMap.size(this.mini);
    const { me, view, people, bike } = this.state;
    const k = 1.75 * d;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = LAND;
    c.fillRect(0, 0, w, h);
    const cy = h * 0.6;
    c.translate(w / 2, cy);
    c.rotate(view - Math.PI); // the way you look is up
    c.scale(k, k);
    c.translate(-me.x, -me.z);
    c.drawImage(this.base, -180, -220, 400, 440);
    this.drawRoute(c, k / d);
    this.vehicles(c, k / d);
    const dot = (p: Pt, r: number, fill: string) => {
      // Things out of range sit on the rim so you know which way to go.
      const dx = p.x - me.x;
      const dz = p.z - me.z;
      c.beginPath();
      c.arc(me.x + dx, me.z + dz, (r * d) / k, 0, 7);
      c.fillStyle = fill;
      c.strokeStyle = INK;
      c.lineWidth = (1.6 * d) / k;
      c.stroke();
      c.fill();
    };
    for (const p of people) dot(p, 3.6, p.met ? '#43d39a' : GOLD);
    if (bike) dot(bike, 3.6, '#7cc7ff');
    if (this.target) dot(this.target, 5, '#ff5a4d');
    c.setTransform(1, 0, 0, 1, w / 2, cy);
    this.arrow(c, 9 * d, me.heading - view + Math.PI);
    // North mark on the rim.
    const a = view - Math.PI - Math.PI / 2;
    const R = Math.min(w, h) / 2 - 11 * d;
    c.setTransform(1, 0, 0, 1, w / 2 + Math.cos(a) * R, h / 2 + Math.sin(a) * R);
    c.fillStyle = INK;
    c.beginPath();
    c.arc(0, 0, 8 * d, 0, 7);
    c.fill();
    c.fillStyle = '#fff';
    c.font = `700 ${10 * d}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', 0, 0.5 * d);
  }

  private toScreen(p: Pt) {
    const r = this.canvas;
    return { x: r.clientWidth / 2 + (p.x - this.view.x) * this.view.s, y: r.clientHeight / 2 + (p.z - this.view.z) * this.view.s };
  }

  private toWorld(x: number, y: number): Pt {
    const r = this.canvas;
    return { x: (x - r.clientWidth / 2) / this.view.s + this.view.x, z: (y - r.clientHeight / 2) / this.view.s + this.view.z };
  }

  private draw() {
    if (!this.colliders || !this.state) return;
    const { c, w, h, d } = CityMap.size(this.canvas);
    const { me, people, bike } = this.state;
    const s = this.view.s;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = INK;
    c.fillRect(0, 0, w, h);
    c.setTransform(s * d, 0, 0, s * d, w / 2 - this.view.x * s * d, h / 2 - this.view.z * s * d);
    drawCity(c, this.colliders, true);
    this.drawRoute(c, s);
    this.vehicles(c, s);
    c.setTransform(d, 0, 0, d, 0, 0);
    const label = (t: string, x: number, y: number, size: number, color: string, weight = 600, spacing = '0px') => {
      c.font = `${weight} ${size}px ${FONT}`;
      c.letterSpacing = spacing;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 3.5;
      c.lineJoin = 'round';
      c.strokeStyle = 'rgba(11,21,36,0.8)';
      c.strokeText(t, x, y);
      c.fillStyle = color;
      c.fillText(t, x, y);
      c.letterSpacing = '0px';
    };
    for (const q of DISTRICTS) {
      const p = this.toScreen(q);
      c.globalAlpha = 0.6;
      label(q.name, p.x, p.y, clamp(s * 5, 12, 26), '#dbe6f7', 800, '3px');
      c.globalAlpha = 1;
    }
    if (s > 2.6) {
      NS.forEach((n, i) => {
        const p = this.toScreen({ x: roadCenter(i), z: roadCenter(1) + CELL / 2 + (i % 2) * CELL * 3 });
        c.save();
        c.translate(p.x, p.y);
        c.rotate(-Math.PI / 2);
        label(n, 0, 0, 11, '#c3d0e4');
        c.restore();
      });
      EW.forEach((n, i) => {
        const p = this.toScreen({ x: roadCenter(1) + CELL / 2 + (i % 2) * CELL * 3, z: roadCenter(i) });
        label(n, p.x, p.y, 11, '#c3d0e4');
      });
    }
    const badge = (p: { x: number; y: number }, r: number, fill: string, text: string, size: number) => {
      c.beginPath();
      c.arc(p.x, p.y, r, 0, 7);
      c.fillStyle = fill;
      c.shadowColor = 'rgba(0,0,0,0.5)';
      c.shadowBlur = 6;
      c.fill();
      c.shadowBlur = 0;
      c.lineWidth = 2;
      c.strokeStyle = '#fff';
      c.stroke();
      c.font = `700 ${size}px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = INK;
      c.fillText(text, p.x, p.y + 0.5);
    };
    for (const q of PLACES) {
      const p = this.toScreen(q);
      badge(p, 14, '#f7efe0', q.icon, 14);
      if (s > 2) label(q.name, p.x, p.y + 24, 11.5, '#fff', 700);
    }
    if (bike) badge(this.toScreen(bike), 12, '#7cc7ff', '🚲', 12);
    for (const q of people) {
      const p = this.toScreen(q);
      badge(p, 11, q.met ? '#43d39a' : GOLD, q.name[0], 12);
      if (s > 3.4) label(q.name, p.x, p.y + 20, 11, '#fff');
    }
    if (this.target) {
      const p = this.toScreen(this.target);
      c.fillStyle = '#ff5a4d';
      c.strokeStyle = '#fff';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(p.x, p.y);
      c.bezierCurveTo(p.x - 16, p.y - 18, p.x - 11, p.y - 34, p.x, p.y - 34);
      c.bezierCurveTo(p.x + 11, p.y - 34, p.x + 16, p.y - 18, p.x, p.y);
      c.fill();
      c.stroke();
      c.fillStyle = '#fff';
      c.beginPath();
      c.arc(p.x, p.y - 22, 4, 0, 7);
      c.fill();
    }
    const p = this.toScreen(me);
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.beginPath();
    c.arc(p.x, p.y, 22, 0, 7);
    c.fill();
    c.save();
    c.translate(p.x, p.y);
    this.arrow(c, 13, me.heading);
    c.restore();
    const left = document.getElementById('map-route')!;
    left.hidden = !this.target;
    if (this.target) left.querySelector('b')!.textContent = `${Math.round(this.left)} m`;
    if (this.picked && !this.pop.hidden) this.placePop();
  }

  private centre() {
    if (!this.state) return;
    this.view.x = this.state.me.x;
    this.view.z = this.state.me.z;
    this.draw();
  }

  private zoom(f: number, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2) {
    const a = this.toWorld(x, y);
    this.view.s = clamp(this.view.s * f, 1.1, 14);
    const b = this.toWorld(x, y);
    this.view.x = clamp(this.view.x + a.x - b.x, -190, 240);
    this.view.z = clamp(this.view.z + a.z - b.z, -230, 230);
    this.draw();
  }

  private placePop() {
    const p = this.toScreen(this.picked!);
    const w = this.canvas.clientWidth;
    this.pop.style.left = `${clamp(p.x, 120, w - 120)}px`;
    this.pop.style.top = `${Math.max(120, p.y - 20)}px`;
  }

  private pick(x: number, y: number) {
    const near = <T extends Pt>(list: T[], r: number) => list.map((q) => ({ q, d: Math.hypot(this.toScreen(q).x - x, this.toScreen(q).y - y) })).filter((e) => e.d < r).sort((a, b) => a.d - b.d)[0]?.q;
    const person = near(this.state!.people, 20);
    if (person) {
      this.picked = person;
      this.pop.querySelector('b')!.textContent = person.name;
      this.pop.querySelector('span')!.textContent = person.role;
      (this.pop.querySelector('[data-do=go]') as HTMLButtonElement).onclick = () => {
        this.toggle(false);
        this.onVisit?.(person.id);
      };
      (this.pop.querySelector('[data-do=route]') as HTMLButtonElement).onclick = () => this.setTarget({ x: person.x, z: person.z });
      this.pop.hidden = false;
      this.placePop();
      return;
    }
    if (!this.pop.hidden) {
      this.pop.hidden = true;
      return;
    }
    const place = near(PLACES, 22);
    const p = place ?? this.toWorld(x, y);
    this.setTarget({ x: clamp(p.x, CITY_MIN, WATERLINE_X - 8), z: clamp(p.z, -BEACH_HALF_Z + 8, BEACH_HALF_Z - 8) });
  }

  private gestures() {
    const el = this.canvas;
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let spread = 0;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    el.addEventListener('pointerdown', (e) => {
      if (!pts.size) moved = 0;
      pts.set(e.pointerId, local(e));
      el.setPointerCapture(e.pointerId);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        spread = Math.hypot(a.x - b.x, a.y - b.y);
        moved = 99;
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const q = local(e);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      pts.set(e.pointerId, q);
      moved += Math.abs(dx) + Math.abs(dy);
      const n = pts.size;
      this.view.x = clamp(this.view.x - dx / this.view.s / n, -190, 240);
      this.view.z = clamp(this.view.z - dy / this.view.s / n, -230, 230);
      if (n === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (spread) this.zoom(d / spread, (a.x + b.x) / 2, (a.y + b.y) / 2);
        spread = d;
      } else this.draw();
    });
    const end = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (!pts.size && moved < 10 && e.type === 'pointerup') this.pick(local(e).x, local(e).y);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(-e.deltaY * 0.0014), local(e).x, local(e).y);
    }, { passive: false });
  }
}
