import type { City } from '../world/tiles';
import type { Geo, Landmark } from '../world/geo';
import { inflate, mapUrl } from '../world/geo';
import { tilesIn } from '../world/pack';
import { Road, type Pt, type Streets } from '../world/streets';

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
  scooty: Pt | null;
  people: MapPerson[];
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const length = (path: Pt[]) => path.reduce((n, p, i) => (i ? n + Math.hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) : 0), 0);
export const distance = (m: number) => (m < 950 ? `${Math.max(5, Math.round(m / 5) * 5)} m` : `${(m / 1000).toFixed(1)} km`);

const INK = '#0b1524';
const LAND = '#1a2738';
const GOLD = '#ffb02e';
const FONT = '"DM Sans Variable", system-ui, sans-serif';
/** Street styles by class: colour, and the scale (pixels per metre) from which they are drawn. */
const STYLE: Array<[string, number]> = [
  ['#c79a4a', 0], ['#c79a4a', 0], ['#b08f56', 0], ['#7f8fb0', 0], ['#6d7fa3', 0.09], ['#566890', 0.22], ['#566890', 0.22], ['#4d5d82', 0.35], ['#465576', 0.5], ['#4d5d82', 0.4], ['#465576', 0.7], ['#465576', 0.7],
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
  private city?: City;
  private geo?: Geo;
  private streets?: Streets;
  private land?: { water: Path2D; park: Path2D; sand: Path2D; sea: Path2D };
  private roads: Path2D[] = [];
  /** Building outlines by file, fetched as the big map is explored. */
  private blocks = new Map<string, Path2D | null>();
  private routeDue = 0;
  private state?: MapState;
  private view = { x: 0, z: 0, s: 0.6 };
  private due = 0;
  private picked: (Pt & { name: string }) | null = null;
  onTravel?: (m: Landmark) => void;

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

  build(city: City, geo: Geo, streets: Streets) {
    this.city = city;
    this.geo = geo;
    this.streets = streets;
    const shape = (rings: number[][]) => {
      const p = new Path2D();
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) if (i) p.lineTo(r[i], r[i + 1]); else p.moveTo(r[i], r[i + 1]);
        p.closePath();
      }
      return p;
    };
    const { meta } = geo;
    const sea = new Path2D();
    const { coast } = meta;
    sea.moveTo(20000, coast.z0 - 9000);
    sea.lineTo(coast.x[0], coast.z0 - 9000);
    coast.x.forEach((x, i) => sea.lineTo(x, coast.z0 + i * coast.step));
    const end = coast.z0 + coast.x.length * coast.step + 20000;
    sea.lineTo(coast.x[coast.x.length - 1], end);
    sea.lineTo(20000, end);
    this.land = { water: shape(meta.water), park: shape(meta.park), sand: shape(meta.sand), sea };
    this.roads = STYLE.map(() => new Path2D());
    for (let e = 0; e < streets.count; e++) {
      const p = this.roads[streets.cls[e]];
      for (let i = streets.first[e]; i < streets.first[e + 1]; i++) if (i > streets.first[e]) p.lineTo(streets.px[i], streets.pz[i]); else p.moveTo(streets.px[i], streets.pz[i]);
    }
    this.metro = meta.metro.lines.map((l) => {
      const p = new Path2D();
      for (let i = 0; i < l.pts.length; i += 3) if (i) p.lineTo(l.pts[i], l.pts[i + 1]); else p.moveTo(l.pts[i], l.pts[i + 1]);
      return { p, color: l.color, open: l.open };
    });
    this.cover = shape(meta.cover);
    // Quick jumps, a tab for each kind of place.
    const row = document.getElementById('map-places')!;
    const kindOf = (m: Landmark) => m.kind ?? 'famous';
    const fill = (tab: string) => {
      row.replaceChildren(...geo.places.filter((m) => kindOf(m) === tab).map((m) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = `${m.icon} ${m.name}`;
        if (m.kind === 'metro' || m.kind === 'rail') b.style.setProperty('--dot', meta.metro.lines.find((l) => m.id.startsWith(`metro-${l.id}-`))!.color);
        b.addEventListener('click', () => {
          this.view.x = m.x;
          this.view.z = m.z;
          this.view.s = Math.max(this.view.s, 1.1);
          this.show(m, this.note(m), () => this.onTravel?.(m));
          this.draw();
        });
        return b;
      }));
      row.scrollLeft = 0;
    };
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('#map-tabs button')];
    for (const t of tabs) t.addEventListener('click', () => {
      for (const o of tabs) o.setAttribute('aria-pressed', String(o === t));
      this.tab = t.dataset.tab!;
      fill(this.tab);
      this.draw();
    });
    fill('famous');
  }

  private metro: Array<{ p: Path2D; color: string; open: boolean }> = [];
  private cover?: Path2D;
  private tab = 'famous';

  private note(m: Landmark) {
    if (m.kind === 'it') return m.area!;
    if (m.kind === 'rail') return 'Suburban station';
    if (m.kind === 'area') return 'Shopping street';
    if (m.kind === 'metro') return m.area ? `Metro station, ${m.area}` : 'Metro station';
    return 'Famous place';
  }

  private outlines(id: string) {
    if (this.blocks.has(id)) return this.blocks.get(id);
    this.blocks.set(id, null);
    inflate(mapUrl(`t_${id}.bin`)).then((buf) => {
      const p = new Path2D();
      for (const t of tilesIn(buf)) for (const b of t.buildings) {
        for (let i = 0; i < b.pts.length; i += 2) if (i) p.lineTo(b.pts[i], b.pts[i + 1]); else p.moveTo(b.pts[i], b.pts[i + 1]);
        p.closePath();
      }
      this.blocks.set(id, p);
      if (this.blocks.size > 24) this.blocks.delete(this.blocks.keys().next().value!);
      if (this.open) this.draw();
    }, () => this.blocks.delete(id));
    return null;
  }

  /** Land, water, streets and buildings, in world metres. `s` is pixels per metre; the box is what is in view. */
  private ground(c: CanvasRenderingContext2D, s: number, box: [number, number, number, number], mini: boolean) {
    const land = this.land!;
    c.fillStyle = LAND;
    c.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    c.fillStyle = '#275a40';
    c.fill(land.park);
    c.fillStyle = '#b89d68';
    c.fill(land.sand);
    c.fillStyle = '#1f6076';
    c.fill(land.sea);
    c.fill(land.water);
    const P = 1024;
    if (s > 0.55 && !mini) {
      c.fillStyle = '#34465f';
      for (let x = Math.floor(box[0] / P); x <= Math.floor(box[2] / P); x++) for (let z = Math.floor(box[1] / P); z <= Math.floor(box[3] / P); z++) {
        const id = `${x}_${z}`;
        if (!this.geo!.meta.packs.includes(id)) continue;
        const p = this.outlines(id);
        if (p) c.fill(p);
      }
    }
    // Outside the part we have built, the land is darker.
    c.lineCap = c.lineJoin = 'round';
    if (!mini) {
      c.strokeStyle = 'rgba(255,255,255,0.14)';
      c.lineWidth = 1.2 / s;
      c.stroke(this.cover!);
    }
    for (let k = STYLE.length - 1; k >= 0; k--) {
      const [color, from] = STYLE[k];
      if (s < from) continue;
      const wide = [15, 15, 12, 10, 8, 5.6, 5.6, 4.4, 4, 4.4, 3, 4][k];
      c.strokeStyle = color;
      c.lineWidth = Math.max(wide, (k <= Road.Primary ? 2.2 : k <= Road.Tertiary ? 1.3 : 0.7) / s);
      c.stroke(this.roads[k]);
    }
    for (const l of this.metro) {
      c.strokeStyle = l.color;
      c.lineWidth = Math.max(7, 3 / s);
      c.setLineDash(l.open ? [] : [9 / s, 7 / s]);
      c.stroke(l.p);
    }
    c.setLineDash([]);
  }

  toggle(show = !this.open) {
    this.full.hidden = !show;
    this.pop.hidden = true;
    this.picked = null;
    document.body.classList.toggle('map-open', show);
    if (show) {
      this.view.s = clamp(this.view.s, 0.35, 2);
      this.centre();
      this.draw();
    }
  }

  setTarget(p: Pt | null, arrived = false) {
    this.target = p;
    this.path = [];
    this.due = this.routeDue = 0;
    this.pop.hidden = true;
    this.onTarget?.(p, arrived);
    if (this.state) this.update(this.state, 1);
    if (this.open) this.draw();
  }

  /** Metres left along the route. */
  get left() {
    return length(this.path);
  }

  update(state: MapState, dt: number) {
    this.state = state;
    this.due -= dt;
    if (this.due > 0) return;
    this.due = this.open ? 0.12 : 0.033;
    if (this.target) {
      if (Math.hypot(this.target.x - state.me.x, this.target.z - state.me.z) < 14) this.setTarget(null, true);
      else {
        this.routeDue -= this.due || 0.033;
        const at = this.path[0];
        if (this.routeDue <= 0 || !at) {
          this.path = this.streets!.route(state.me, this.target);
          this.routeDue = 1.2;
        } else this.path[0] = { x: state.me.x, z: state.me.z };
      }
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
      const w = Math.max(['scooter', 'dio', 'bike', 'fz'].includes(v.kind) ? 0.8 : v.kind === 'bus' ? 2.5 : 1.7, 2.6 / k);
      c.fillStyle = v.kind === 'auto' ? '#ffd02e' : v.kind === 'bus' ? '#ff6b5e' : '#c9d4e4';
      c.beginPath();
      c.roundRect(-w / 2, -v.length / 2, w, v.length, 0.5);
      c.fill();
      c.restore();
    }
  }

  private drawMini() {
    if (!this.land || !this.state || !this.mini.clientWidth) return;
    const { c, w, h, d } = CityMap.size(this.mini);
    const { me, view, people, scooty } = this.state;
    const k = 0.92 * d;
    c.setTransform(1, 0, 0, 1, 0, 0);
    const cy = h * 0.6;
    c.translate(w / 2, cy);
    c.rotate(view - Math.PI); // the way you look is up
    c.scale(k, k);
    c.translate(-me.x, -me.z);
    const R = w / k;
    c.beginPath();
    c.rect(me.x - R, me.z - R, R * 2, R * 2);
    c.fillStyle = LAND;
    c.fill();
    const L = this.land;
    c.fillStyle = '#275a40';
    c.fill(L.park);
    c.fillStyle = '#b89d68';
    c.fill(L.sand);
    c.fillStyle = '#1f6076';
    c.fill(L.sea);
    c.fill(L.water);
    c.fillStyle = '#34465f';
    c.beginPath();
    for (const t of this.city!.loaded) {
      if (t.x > me.x + R || t.x + 256 < me.x - R || t.z > me.z + R || t.z + 256 < me.z - R) continue;
      for (const s of t.solids) {
        if (s.minX > me.x + R || s.maxX < me.x - R || s.minZ > me.z + R || s.maxZ < me.z - R) continue;
        const p = s.pts;
        c.moveTo(p[0], p[1]);
        for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      }
    }
    c.fill();
    const st = this.streets!;
    const byClass: number[][] = STYLE.map(() => []);
    for (const e of st.within(me.x - R, me.z - R, me.x + R, me.z + R)) byClass[st.cls[e]].push(e);
    c.lineCap = c.lineJoin = 'round';
    for (let q = STYLE.length - 1; q >= 0; q--) {
      if (!byClass[q].length) continue;
      c.strokeStyle = STYLE[q][0];
      c.lineWidth = Math.max(4.4, [15, 15, 12, 10, 8, 6, 6, 5, 4, 5, 4, 4][q]);
      c.beginPath();
      for (const e of byClass[q]) for (let i = st.first[e]; i < st.first[e + 1]; i++) if (i > st.first[e]) c.lineTo(st.px[i], st.pz[i]); else c.moveTo(st.px[i], st.pz[i]);
      c.stroke();
    }
    for (const l of this.metro) {
      c.strokeStyle = l.color;
      c.lineWidth = 3.4;
      c.setLineDash(l.open ? [] : [9, 7]);
      c.stroke(l.p);
    }
    c.setLineDash([]);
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
    for (const m of this.geo!.meta.landmarks) if (Math.abs(m.x - me.x) < R && Math.abs(m.z - me.z) < R) dot(m, 4.4, '#f7efe0');
    for (const p of people) if (Math.abs(p.x - me.x) < R && Math.abs(p.z - me.z) < R) dot(p, 3.6, p.met ? '#43d39a' : GOLD);
    if (scooty && Math.abs(scooty.x - me.x) < R) dot(scooty, 3.6, '#7cc7ff');
    if (this.target) dot(this.target, 5, '#ff5a4d');
    c.setTransform(1, 0, 0, 1, w / 2, cy);
    this.arrow(c, 9 * d, me.heading - view + Math.PI);
    // North mark on the rim.
    const a = view - Math.PI - Math.PI / 2;
    const rim = Math.min(w, h) / 2 - 11 * d;
    c.setTransform(1, 0, 0, 1, w / 2 + Math.cos(a) * rim, h / 2 + Math.sin(a) * rim);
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
    if (!this.land || !this.state) return;
    const { c, w, h, d } = CityMap.size(this.canvas);
    const { me, people, scooty } = this.state;
    const s = this.view.s;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = INK;
    c.fillRect(0, 0, w, h);
    c.setTransform(s * d, 0, 0, s * d, w / 2 - this.view.x * s * d, h / 2 - this.view.z * s * d);
    this.ground(c, s * 1, [this.view.x - w / 2 / d / s, this.view.z - h / 2 / d / s, this.view.x + w / 2 / d / s, this.view.z + h / 2 / d / s], false);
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
    const W = w / d;
    const H = h / d;
    const seen = (p: { x: number; y: number }, m = 40) => p.x > -m && p.y > -m && p.x < W + m && p.y < H + m;
    if (s < 1.3) for (const q of this.geo!.neighbourhoods) {
      const p = this.toScreen(q);
      if (!seen(p)) continue;
      c.globalAlpha = 0.75;
      label(q.name, p.x, p.y, clamp(9 + s * 9, 10.5, 17), '#dbe6f7', 700, '0.6px');
      c.globalAlpha = 1;
    }
    if (s > 0.8) this.streetNames(c, seen, s);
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
    for (const q of this.geo!.places) {
      // Close up everything shows; from afar only the chosen kind.
      if ((q.kind ?? 'famous') !== this.tab && s < 0.5) continue;
      const p = this.toScreen(q);
      if (!seen(p)) continue;
      badge(p, s < 0.2 ? 10 : 14, '#f7efe0', q.icon, s < 0.2 ? 10 : 14);
      if (s > 0.42) label(q.name, p.x, p.y + 24, 11.5, '#fff', 700);
    }
    if (scooty) badge(this.toScreen(scooty), 12, '#7cc7ff', '🛵', 12);
    for (const q of people) {
      const p = this.toScreen(q);
      badge(p, 11, q.met ? '#43d39a' : GOLD, q.name[0], 12);
      if (s > 1.4) label(q.name, p.x, p.y + 20, 11, '#fff');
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
    if (this.target) left.querySelector('b')!.textContent = distance(this.left);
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
    this.view.s = clamp(this.view.s * f, 0.018, 7);
    const b = this.toWorld(x, y);
    this.view.x = this.bound(this.view.x + a.x - b.x, 0);
    this.view.z = this.bound(this.view.z + a.z - b.z, 1);
    this.draw();
  }

  private bound(v: number, axis: 0 | 1) {
    const b = this.geo!.meta.bounds;
    return clamp(v, b[axis], b[axis + 2]);
  }

  private streetNames(c: CanvasRenderingContext2D, seen: (p: { x: number; y: number }) => boolean, s: number) {
    const st = this.streets!;
    const a = this.toWorld(0, 0);
    const b = this.toWorld(this.canvas.clientWidth, this.canvas.clientHeight);
    const put: Array<{ x: number; y: number; n: number }> = [];
    const list = [...st.within(a.x, a.z, b.x, b.z)].filter((e) => st.name[e] && st.length[e] * s > 46 && (s > 1.8 || st.cls[e] <= Road.Tertiary)).sort((p, q) => st.cls[p] - st.cls[q] || st.length[q] - st.length[p]);
    const m = { x: 0, z: 0, dx: 0, dz: 0 };
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (const e of list) {
      if (put.length > 70) break;
      st.sample(e * 2, st.length[e] / 2, m);
      const p = this.toScreen(m);
      const n = st.name[e];
      if (!seen(p) || put.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < (q.n === n ? 260 : 44))) continue;
      put.push({ ...p, n });
      let t = Math.atan2(m.dz, m.dx);
      if (Math.abs(t) > Math.PI / 2) t += Math.PI;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(t);
      c.font = `600 ${st.cls[e] <= Road.Secondary ? 12 : 10.5}px ${FONT}`;
      c.lineWidth = 3.2;
      c.strokeStyle = 'rgba(11,21,36,0.85)';
      c.strokeText(this.geo!.meta.names[n], 0, 0);
      c.fillStyle = '#dfe7f4';
      c.fillText(this.geo!.meta.names[n], 0, 0);
      c.restore();
    }
  }

  /** Name card over a spot on the map. */
  private show(at: Pt & { name: string }, note: string, go: () => void) {
    this.picked = at;
    this.pop.querySelector('b')!.textContent = at.name;
    this.pop.querySelector('span')!.textContent = note;
    (this.pop.querySelector('[data-do=go]') as HTMLButtonElement).onclick = () => {
      this.toggle(false);
      go();
    };
    (this.pop.querySelector('[data-do=route]') as HTMLButtonElement).onclick = () => this.setTarget({ x: at.x, z: at.z });
    this.pop.hidden = false;
    this.placePop();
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
    if (person) return this.show(person, person.role, () => this.onVisit?.(person.id));
    const place = near(this.geo!.places.filter((q) => (q.kind ?? 'famous') === this.tab || this.view.s >= 0.5), 22);
    if (place) return this.show(place, this.note(place), () => this.onTravel?.(place));
    if (!this.pop.hidden) {
      this.pop.hidden = true;
      return;
    }
    const p = this.toWorld(x, y);
    this.setTarget({ x: Math.min(this.bound(p.x, 0), this.geo!.coast(p.z) - 6), z: this.bound(p.z, 1) });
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
      this.view.x = this.bound(this.view.x - dx / this.view.s / n, 0);
      this.view.z = this.bound(this.view.z - dy / this.view.s / n, 1);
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
