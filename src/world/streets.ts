/** The drivable street network, as a graph. */
export const enum Road {
  Motorway, Trunk, Primary, Secondary, Tertiary, Residential, Unclassified, Living, Service, Unknown, Track, Pedestrian,
}

export interface Pt {
  x: number;
  z: number;
}

export class Streets {
  readonly nodeX: Float32Array;
  readonly nodeZ: Float32Array;
  readonly signal: Uint8Array;
  readonly from: Uint32Array;
  readonly to: Uint32Array;
  readonly cls: Uint8Array;
  readonly oneway: Uint8Array;
  readonly width: Float32Array;
  readonly name: Uint16Array;
  /** First point of each edge in `px`, `pz`. */
  readonly first: Uint32Array;
  readonly px: Float32Array;
  readonly pz: Float32Array;
  readonly length: Float32Array;
  /** Edges leaving each node, as edge * 2 + (0 along the edge, 1 against it). */
  readonly out: number[][];
  readonly count: number;
  private grid = new Map<number, number[]>();
  private static readonly CELL = 64;

  constructor(buf: ArrayBuffer) {
    const v = new DataView(buf);
    const nn = v.getUint32(0, true);
    const ne = (this.count = v.getUint32(4, true));
    let o = 8;
    const take = <T>(n: number, bytes: number, f: (b: ArrayBuffer) => T) => {
      const r = f(buf.slice(o, o + n * bytes));
      o += n * bytes;
      return r;
    };
    const xy = take(nn * 2, 4, (b) => new Int32Array(b));
    this.signal = take(nn, 1, (b) => new Uint8Array(b));
    const ends = take(ne * 2, 4, (b) => new Uint32Array(b));
    const flags = take(ne, 1, (b) => new Uint8Array(b));
    const w = take(ne, 1, (b) => new Uint8Array(b));
    this.name = take(ne, 2, (b) => new Uint16Array(b));
    const np = take(ne, 2, (b) => new Uint16Array(b));
    this.nodeX = Float32Array.from({ length: nn }, (_, i) => xy[i * 2] / 10);
    this.nodeZ = Float32Array.from({ length: nn }, (_, i) => xy[i * 2 + 1] / 10);
    this.from = Uint32Array.from({ length: ne }, (_, i) => ends[i * 2]);
    this.to = Uint32Array.from({ length: ne }, (_, i) => ends[i * 2 + 1]);
    this.cls = flags.map((f) => f & 15);
    this.oneway = flags.map((f) => f >> 4);
    this.width = Float32Array.from(w, (k) => k / 8);
    this.first = new Uint32Array(ne + 1);
    for (let i = 0; i < ne; i++) this.first[i + 1] = this.first[i] + np[i];
    const total = this.first[ne];
    const pts = take(total * 2, 2, (b) => new Int16Array(b));
    // Each point is a step from the one before; the first steps off from the edge's start node.
    this.px = new Float32Array(total);
    this.pz = new Float32Array(total);
    for (let e = 0; e < ne; e++) {
      let x = xy[this.from[e] * 2];
      let z = xy[this.from[e] * 2 + 1];
      for (let i = this.first[e]; i < this.first[e + 1]; i++) {
        this.px[i] = (x += pts[i * 2]) / 10;
        this.pz[i] = (z += pts[i * 2 + 1]) / 10;
      }
    }
    this.length = new Float32Array(ne);
    this.out = Array.from({ length: nn }, () => []);
    const C = Streets.CELL;
    for (let e = 0; e < ne; e++) {
      const seen = new Set<number>();
      for (let i = this.first[e]; i < this.first[e + 1]; i++) {
        if (i > this.first[e]) {
          const dx = this.px[i] - this.px[i - 1];
          const dz = this.pz[i] - this.pz[i - 1];
          const len = Math.hypot(dx, dz);
          this.length[e] += len;
          const n = Math.ceil(len / 24);
          for (let k = 0; k <= n; k++) seen.add(this.key(Math.floor((this.px[i - 1] + (dx * k) / n) / C), Math.floor((this.pz[i - 1] + (dz * k) / n) / C)));
        }
      }
      for (const k of seen) {
        const l = this.grid.get(k);
        if (l) l.push(e);
        else this.grid.set(k, [e]);
      }
      this.out[this.from[e]].push(e * 2);
      if (!this.oneway[e]) this.out[this.to[e]].push(e * 2 + 1);
    }
  }

  private key(x: number, z: number) {
    return (x + 512) * 4096 + (z + 512);
  }

  /** Edges passing near a rectangle. */
  within(x0: number, z0: number, x1: number, z1: number) {
    const C = Streets.CELL;
    const set = new Set<number>();
    for (let x = Math.floor(x0 / C); x <= Math.floor(x1 / C); x++) {
      for (let z = Math.floor(z0 / C); z <= Math.floor(z1 / C); z++) for (const e of this.grid.get(this.key(x, z)) ?? []) set.add(e);
    }
    return set;
  }

  /** Does traffic along this directed edge meet a signal at its end? Not inside a junction, whose nodes are all signalled. */
  signalled(d: number) {
    return this.signal[this.end(d)] === 1 && !this.signal[this.start(d)] && this.cls[d >> 1] <= Road.Tertiary && this.out[this.end(d)].length > 1;
  }

  /** End node of a directed edge. */
  end(d: number) {
    return d & 1 ? this.from[d >> 1] : this.to[d >> 1];
  }

  start(d: number) {
    return d & 1 ? this.to[d >> 1] : this.from[d >> 1];
  }

  /** Point, direction of travel and nothing else, `s` metres along a directed edge. Fills `out`. */
  sample(d: number, s: number, out: { x: number; z: number; dx: number; dz: number }) {
    const e = d >> 1;
    const back = d & 1;
    let left = back ? this.length[e] - s : s;
    const a = this.first[e];
    const b = this.first[e + 1] - 1;
    let i = a;
    let len = 0;
    for (; i < b; i++) {
      len = Math.hypot(this.px[i + 1] - this.px[i], this.pz[i + 1] - this.pz[i]);
      if (left <= len || i === b - 1) break;
      left -= len;
    }
    const k = len > 0 ? left / len : 0; // may run past the ends: extends the last stretch
    const dx = (this.px[i + 1] - this.px[i]) / (len || 1);
    const dz = (this.pz[i + 1] - this.pz[i]) / (len || 1);
    out.x = this.px[i] + dx * k * len;
    out.z = this.pz[i] + dz * k * len;
    out.dx = back ? -dx : dx;
    out.dz = back ? -dz : dz;
    return out;
  }

  /** Nearest street to a point: edge, distance from its centre line and how far along it. */
  nearest(x: number, z: number, reach = 60, ok: (e: number) => boolean = () => true) {
    let best = { edge: -1, d: Infinity, s: 0, x, z };
    for (const e of this.within(x - reach, z - reach, x + reach, z + reach)) {
      if (!ok(e)) continue;
      let run = 0;
      for (let i = this.first[e]; i < this.first[e + 1] - 1; i++) {
        const ax = this.px[i];
        const az = this.pz[i];
        const dx = this.px[i + 1] - ax;
        const dz = this.pz[i + 1] - az;
        const l2 = dx * dx + dz * dz;
        const t = l2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
        const qx = ax + dx * t;
        const qz = az + dz * t;
        const d = Math.hypot(x - qx, z - qz);
        const len = Math.sqrt(l2);
        if (d < best.d) best = { edge: e, d, s: run + t * len, x: qx, z: qz };
        run += len;
      }
    }
    return best;
  }

  /** Is a pillar at this point (radius about a metre) out of every lane? Medians and verges are. */
  offLane(x: number, z: number) {
    for (const e of this.within(x - 16, z - 16, x + 16, z + 16)) {
      const w = this.width[e];
      const lane = this.oneway[e] ? (w < 7 ? 0 : w / 4) : Math.min(3.1, w / 4);
      const n = this.nearest(x, z, 16, (q) => q === e);
      if (n.edge < 0) continue;
      // Scooters keep to the left edge, so on the right of a one-way road only the cars' lane counts.
      const c = this.sample(e * 2, n.s, { x: 0, z: 0, dx: 0, dz: 0 });
      const right = (x - c.x) * c.dz - (z - c.z) * c.dx < 0;
      const outer = this.oneway[e] && right ? lane + 2.2 : w / 2 + 1.2;
      if (n.d < outer && n.d > lane - 2.2) return false;
    }
    return true;
  }

  /** Fastest way by road between two points, as a line to draw. Empty if there is none. */
  route(a: Pt, b: Pt): Pt[] {
    if (Math.hypot(a.x - b.x, a.z - b.z) < 25) return [a, b];
    const find = (p: Pt) => {
      for (const r of [80, 250, 900]) {
        const n = this.nearest(p.x, p.z, r);
        if (n.edge >= 0) return n;
      }
      return null;
    };
    const p = find(a);
    const q = find(b);
    if (!p || !q) return [];
    const speed = (e: number) => [22, 20, 15, 13, 11, 8, 8, 6, 5, 6, 4, 3][this.cls[e]];
    const nn = this.nodeX.length;
    const cost = new Float64Array(nn).fill(Infinity);
    const via = new Int32Array(nn).fill(-1);
    const h = (n: number) => Math.hypot(this.nodeX[n] - q.x, this.nodeZ[n] - q.z) / 22;
    // Binary heap of [estimate, node].
    const heap: Array<[number, number]> = [];
    const push = (k: number, n: number) => {
      heap.push([k, n]);
      let i = heap.length - 1;
      while (i) {
        const u = (i - 1) >> 1;
        if (heap[u][0] <= heap[i][0]) break;
        [heap[u], heap[i]] = [heap[i], heap[u]];
        i = u;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let c = i * 2 + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[i][0] <= heap[c][0]) break;
          [heap[c], heap[i]] = [heap[i], heap[c]];
          i = c;
        }
      }
      return top;
    };
    const seed = (n: number, c: number) => {
      if (c < cost[n]) {
        cost[n] = c;
        push(c + h(n), n);
      }
    };
    seed(this.to[p.edge], (this.length[p.edge] - p.s) / speed(p.edge));
    if (!this.oneway[p.edge]) seed(this.from[p.edge], p.s / speed(p.edge));
    const goals = new Map<number, number>([[this.from[q.edge], q.s / speed(q.edge)]]);
    if (!this.oneway[q.edge]) goals.set(this.to[q.edge], (this.length[q.edge] - q.s) / speed(q.edge));
    let end = -1;
    let bestEnd = Infinity;
    while (heap.length) {
      const [k, n] = pop();
      if (k >= bestEnd) break;
      if (k > cost[n] + h(n) + 1e-6) continue;
      const g = goals.get(n);
      if (g !== undefined && cost[n] + g < bestEnd) {
        bestEnd = cost[n] + g;
        end = n;
      }
      for (const d of this.out[n]) {
        const m = this.end(d);
        const c = cost[n] + this.length[d >> 1] / speed(d >> 1) + 0.6;
        if (c < cost[m]) {
          cost[m] = c;
          via[m] = d;
          push(c + h(m), m);
        }
      }
    }
    if (end < 0) return [];
    const edges: number[] = [];
    for (let n = end; via[n] >= 0; n = this.start(via[n])) edges.push(via[n]);
    const line: Pt[] = [a, { x: p.x, z: p.z }];
    for (const d of edges.reverse()) {
      const e = d >> 1;
      const i0 = this.first[e];
      const i1 = this.first[e + 1] - 1;
      if (d & 1) for (let i = i1; i >= i0; i--) line.push({ x: this.px[i], z: this.pz[i] });
      else for (let i = i0; i <= i1; i++) line.push({ x: this.px[i], z: this.pz[i] });
    }
    line.push({ x: q.x, z: q.z }, b);
    return line.filter((u, i) => !i || Math.hypot(u.x - line[i - 1].x, u.z - line[i - 1].z) > 0.3);
  }
}
