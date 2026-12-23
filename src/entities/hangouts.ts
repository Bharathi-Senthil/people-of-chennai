import * as THREE from 'three';
import { Rng } from '../core/rng';
import type { BusStops } from '../world/busstops';
import type { Colliders, Solid } from '../world/colliders';
import { floors } from '../world/floors';
import { terrain } from '../world/terrain';
import { Ground } from '../world/tiles';
import { PROP } from '../world/streetlife';
import { vanakkam } from './gestures';
import type { Human, HumanLibrary, HumanLook, ModelId, Mood } from './humans';

/** One person's place in a scene: position beside its anchor (which faces +Z), facing, and what they do there. */
interface Part {
  x: number;
  z: number;
  /** Degrees, 0 = same way as the anchor. */
  face: number;
  moods: Array<Mood | 'Pray'>;
  cast?: ModelId[];
  /** Raised by this much, for seats that are not chair height. */
  y?: number;
}

const SELLERS: ModelId[] = ['m-lungi', 'm-veshti', 'm-cap', 'm-shirt'];
const KEEPERS: ModelId[] = ['m-shirt', 'm-checks', 'm-lungi', 'm-polo', 'w-saree', 'm-kurta', 'm-veshti', 'w-saree2'];
const TALK: Mood[] = ['Talk', 'Talk2'];
const HEAR: Mood[] = ['Listen', 'Idle', 'Listen'];

const SCENES: Record<string, Part[][]> = {
  tea: [
    [{ x: -0.1, z: -0.62, face: 0, moods: ['Idle', 'Talk2'], cast: SELLERS }, { x: 0.55, z: 1.0, face: 200, moods: ['Drink'] }, { x: 1.25, z: 1.5, face: 250, moods: TALK }, { x: -0.95, z: 1.5, face: 0, moods: ['Sit'], y: -0.03 }, { x: -0.35, z: 1.5, face: 12, moods: ['Sit'], y: -0.03 }],
    [{ x: 0.2, z: -0.62, face: 0, moods: ['Talk'], cast: SELLERS }, { x: 1.3, z: 0.95, face: 215, moods: ['Drink'] }, { x: 0.65, z: 1.75, face: 160, moods: HEAR }, { x: -0.75, z: 1.5, face: 0, moods: ['Sit'], y: -0.03 }, { x: 1.7, z: 1.9, face: 230, moods: ['Text'] }],
  ],
  coconut: [[{ x: 0.1, z: -0.85, face: 0, moods: ['Idle', 'Look'], cast: SELLERS }, { x: 0.25, z: 1.0, face: 180, moods: ['Drink', 'Talk'] }, { x: -0.55, z: 1.15, face: 150, moods: ['Idle', 'Text'] }]],
  istri: [[{ x: 0.2, z: -0.8, face: 0, moods: ['Idle', 'Talk2'], cast: SELLERS }, { x: -0.3, z: 0.95, face: 175, moods: TALK, cast: ['w-saree', 'w-saree2', 'w-kurti', 'm-shirt'] }]],
  fruit: [[{ x: 0, z: -0.9, face: 0, moods: TALK, cast: SELLERS }, { x: -0.35, z: 1.0, face: 180, moods: ['Listen', 'Look'], cast: ['w-saree', 'w-saree2', 'w-kurti2', 'w-hijab'] }, { x: 0.5, z: 1.05, face: 190, moods: ['Look', 'Idle'] }]],
  bench: [[{ x: -0.42, z: 0.06, face: 0, moods: ['Sit'], y: -0.06 }, { x: 0.4, z: 0.06, face: -8, moods: ['Sit'], y: -0.06 }], [{ x: 0.1, z: 0.06, face: 0, moods: ['Sit'], y: -0.06 }]],
  stop: [
    [{ x: -1.2, z: 0.7, face: 25, moods: ['Text'] }, { x: 0.5, z: 0.8, face: 60, moods: ['Look'] }, { x: 1.2, z: 1.0, face: -80, moods: TALK }],
    [{ x: -0.6, z: 0.9, face: 40, moods: ['Look'] }, { x: 0.9, z: 0.7, face: 10, moods: ['Call', 'Text'] }],
  ],
  sand: [
    [{ x: 0, z: 0.75, face: 180, moods: TALK }, { x: 0.7, z: -0.3, face: -70, moods: ['Laugh', 'Listen'] }, { x: -0.65, z: -0.35, face: 65, moods: HEAR }],
    [{ x: -0.35, z: 0, face: 8, moods: ['Look', 'Idle'] }, { x: 0.35, z: 0, face: -8, moods: ['Talk2', 'Listen'] }],
    [{ x: 0, z: 0.7, face: 180, moods: ['Squat'] }, { x: 0.6, z: -0.25, face: -60, moods: ['Squat'] }, { x: -0.6, z: -0.3, face: 60, moods: TALK }],
  ],
  // The keeper behind the counter, buyers before it.
  counter: [
    [{ x: 0.35, z: 0.47, face: 0, moods: ['Talk2', 'Idle'], cast: KEEPERS }, { x: 0.1, z: 1.62, face: 180, moods: TALK }, { x: -0.6, z: 1.7, face: 165, moods: ['Look', 'Idle'] }],
    [{ x: 0.2, z: 0.47, face: -10, moods: ['Idle', 'Look'], cast: KEEPERS }, { x: -0.15, z: 1.65, face: 175, moods: ['Listen', 'Text'] }],
    [{ x: -0.2, z: 0.47, face: 15, moods: ['Text', 'Look', 'Call'], cast: KEEPERS }],
  ],
  till: [[{ x: 0.25, z: 0.47, face: 0, moods: ['Idle', 'Text', 'Look'], cast: KEEPERS }]],
  door: [[{ x: 1.0, z: 0.95, face: 10, moods: ['Idle', 'Look'], cast: ['m-office', 'm-shirt', 'm-cap'] }, { x: -0.6, z: 1.5, face: 120, moods: ['Text', 'Call'] }], [{ x: -0.7, z: 1.5, face: -60, moods: TALK }, { x: 0.05, z: 1.75, face: 110, moods: HEAR }]],
  repair: [[{ x: 0.5, z: 1.45, face: 200, moods: ['Squat'], cast: SELLERS }, { x: -0.3, z: 1.6, face: 90, moods: ['Look', 'Talk'] }]],
  sewing: [[{ x: -0.35, z: 0.5, face: 0, moods: ['Sit'], cast: KEEPERS, y: -0.02 }, { x: 0.7, z: 1.6, face: 190, moods: TALK, cast: ['w-saree', 'w-saree2', 'w-kurti', 'w-kurti2'] }]],
  pump: [[{ x: -2.6, z: 1.3, face: 90, moods: ['Idle', 'Look'], cast: ['m-cap', 'm-shirt'] }, { x: 2.7, z: -1.2, face: -90, moods: ['Idle', 'Text'], cast: ['m-cap', 'm-shirt'] }]],
  // At the airport: checking in, waiting on the seats, being dropped off, reading the board.
  checkin: [[{ x: 0, z: -0.75, face: 0, moods: ['Idle', 'Talk2'], cast: ['w-shirt', 'm-office', 'w-tee', 'm-shirt'] }, { x: 0, z: 1.1, face: 180, moods: TALK }, { x: 0.5, z: 2.9, face: 185, moods: ['Text', 'Idle', 'Look'] }], [{ x: 0, z: -0.75, face: 0, moods: ['Idle', 'Look'], cast: ['w-shirt', 'm-office', 'w-tee', 'm-shirt'] }, { x: -0.2, z: 1.15, face: 178, moods: ['Listen', 'Idle'] }]],
  seats: [[{ x: -0.8, z: 0.44, face: 0, moods: ['Sit'], y: 0.03 }, { x: 0.45, z: 0.44, face: 0, moods: ['Sit'], y: 0.03 }, { x: -0.15, z: -0.44, face: 180, moods: ['Sit'], y: 0.03 }], [{ x: 0.45, z: -0.44, face: 180, moods: ['Sit'], y: 0.03 }, { x: 2.4, z: 0.6, face: 60, moods: ['Call', 'Text'] }]],
  kerb: [[{ x: -0.8, z: 0.4, face: 20, moods: ['Text', 'Look'] }, { x: 1.0, z: 0.2, face: -100, moods: TALK }, { x: 2.0, z: -0.1, face: 80, moods: HEAR }], [{ x: 0.2, z: 0.3, face: 0, moods: ['Call', 'Look'] }]],
  // Waiting for the train.
  platform: [[{ x: -0.6, z: 0, face: 0, moods: ['Look', 'Text'] }, { x: 0.7, z: 0.2, face: -70, moods: TALK }, { x: 1.5, z: 0, face: 80, moods: HEAR }], [{ x: 0, z: 0.1, face: 10, moods: ['Text', 'Call', 'Look'] }], [{ x: -0.4, z: 0, face: 20, moods: ['Idle', 'Look'] }, { x: 1.4, z: -0.2, face: -15, moods: ['Text'] }]],
  reading: [[{ x: -1.2, z: 0.3, face: 0, moods: ['Look', 'Idle'] }, { x: 0.8, z: 0.7, face: -5, moods: ['Idle', 'Call'] }]],
  // At the temple, the church, the mosque.
  worship: [
    [{ x: -0.7, z: 1.6, face: 180, moods: ['Pray', 'Idle'], cast: ['w-saree', 'w-saree2', 'm-veshti', 'w-kurti'] }, { x: 0.5, z: 1.9, face: 178, moods: ['Pray', 'Idle'] }, { x: 1.7, z: 1.5, face: -90, moods: ['Squat'], cast: ['w-saree', 'w-saree2', 'm-lungi'] }],
    [{ x: 0.2, z: 1.7, face: 180, moods: ['Pray', 'Idle'] }, { x: -1.1, z: 2.3, face: 60, moods: TALK }, { x: -0.4, z: 2.6, face: 220, moods: HEAR }],
  ],
  chat: [[{ x: 0, z: 0.5, face: 180, moods: TALK }, { x: 0.1, z: -0.45, face: 0, moods: HEAR }], [{ x: 0.5, z: 0.3, face: 230, moods: ['Laugh', 'Talk'] }, { x: -0.5, z: 0.35, face: 125, moods: HEAR }, { x: 0, z: -0.5, face: 5, moods: TALK }]],
};
const OF_PROP: Record<number, string> = { [PROP.tea]: 'tea', [PROP.coconut]: 'coconut', [PROP.istri]: 'istri', [PROP.fruit]: 'fruit', [PROP.bench]: 'bench', [PROP.pillar]: 'chat' };

/** Scenes with furniture of their own: whoever is close to it may stand against it. */
const OWN = new Set(['tea', 'coconut', 'istri', 'fruit', 'bench', 'counter', 'till', 'door', 'repair', 'sewing', 'worship', 'pump', 'checkin', 'seats', 'kerb', 'reading', 'platform']);
const FAR = 95;
const GUESTS: ModelId[] = ['m-office', 'm-shirt', 'm-tee', 'm-checks', 'm-cap', 'm-kurta', 'm-polo', 'm-veshti', 'm-lungi', 'm-black', 'w-saree', 'w-saree2', 'w-kurti', 'w-kurti2', 'w-hijab', 'w-abaya', 'w-tee', 'w-shirt'];

interface Actor {
  human: Human;
  model: ModelId;
  scene: string | null;
  home: THREE.Vector2;
  face: number;
  solid?: Solid;
  glass: THREE.Object3D;
  phone: THREE.Object3D;
  phase: number;
  pending: number;
}

interface Spot {
  id: string;
  kind: string;
  x: number;
  z: number;
  turn: number;
  d: number;
  /** Height of what they stand on, when it is not the street. */
  y?: number;
}

/** People who are not going anywhere: at the tea stall, buying fruit, waiting for the bus, talking at the corner, sitting on the beach. */
export class Hangouts {
  readonly group = new THREE.Group();
  private actors: Actor[] = [];
  private busy = new Set<string>();
  private at = new THREE.Vector2(Infinity, Infinity);
  /** 0..1: how much of the town is about. */
  share = 1;
  private wait = 0;
  private eye = new THREE.Vector3();
  private round = 0;
  private frame = 0;
  private rng: Rng;

  constructor(lib: HumanLibrary, seed: number, crowd: number, private colliders: Colliders, private stands: (x: number, z: number, reach: number) => Iterable<{ x: number; z: number; kind: number; turn: number }>, private ground: (x: number, z: number) => Ground, private stops: BusStops, private more: (x: number, z: number, reach: number) => Iterable<{ id: string; x: number; z: number; turn: number; kind: string; y?: number }>, looks: (rng: Rng, model: ModelId) => HumanLook) {
    const rng = (this.rng = new Rng(seed));
    this.group.name = 'hangouts';
    const models = GUESTS.filter((m) => lib.has(m));
    const sellers = SELLERS.filter((m) => lib.has(m));
    for (let i = 0; i < crowd; i++) {
      const model = i % 4 === 0 ? sellers[(i / 4) % sellers.length] : models[(i * 7 + 3) % models.length];
      const human = lib.create(looks(rng, model));
      human.root.visible = false;
      const hold = (o: THREE.Mesh) => {
        o.visible = false;
        inHand(human, o);
        return o;
      };
      const glass = hold(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.085, 10), new THREE.MeshStandardMaterial({ color: '#a86a30', roughness: 0.25 })));
      const phone = hold(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.145, 0.009), new THREE.MeshStandardMaterial({ color: '#15171b', roughness: 0.2 })));
      this.actors.push({ human, model, scene: null, home: new THREE.Vector2(), face: 0, glass, phone, phase: i % 4, pending: 0 });
      this.group.add(human.root);
    }
  }

  private spots(x: number, z: number) {
    const out: Spot[] = [];
    for (const p of this.stands(x, z, FAR)) {
      const kind = OF_PROP[p.kind];
      if (!kind) continue;
      // Beside a junction box, not on top of it.
      const [ox, oz] = kind === 'chat' ? [Math.cos(p.turn) * 1.6, -Math.sin(p.turn) * 1.6] : [0, 0];
      out.push({ id: `${p.kind}:${p.x.toFixed(1)}:${p.z.toFixed(1)}`, kind, x: p.x + ox, z: p.z + oz, turn: p.turn, d: Math.hypot(p.x - x, p.z - z) });
    }
    for (const s of this.stops.all) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < FAR) out.push({ id: `stop${s.id}`, kind: 'stop', x: s.x, z: s.z, turn: s.heading + Math.PI / 2, d });
    }
    for (const s of this.more(x, z, FAR)) out.push({ ...s, d: Math.hypot(s.x - x, s.z - z) - 6 });
    // The beach: little groups all over the sand, thicker towards the water.
    const G = 13;
    for (let i = Math.floor((x - FAR) / G); i < (x + FAR) / G; i++) for (let j = Math.floor((z - FAR) / G); j < (z + FAR) / G; j++) {
      const u = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1;
      const [a, b] = [(i + 0.2 + 0.6 * u) * G, (j + 0.2 + 0.6 * ((u * 17) % 1)) * G];
      if (this.ground(a, b) !== Ground.Sand || u < 0.35 || terrain.height(a, b) < 0.02) continue;
      out.push({ id: `sand${i}:${j}`, kind: 'sand', x: a, z: b, turn: Math.PI / 2 + u, d: Math.hypot(a - x, b - z) });
    }
    return out.sort((p, q) => p.d - q.d);
  }

  /** Fills nearby scenes with people nobody can currently see being moved. */
  private cast(x: number, z: number, first: boolean) {
    // Shutters down: whoever minded the shop has gone home.
    const open = new Set(Array.from(this.more(x, z, FAR + 30), (s) => s.id));
    for (const a of this.actors) {
      if (a.scene?.startsWith('shop') && !open.has(a.scene) && a.human.root.position.distanceTo(this.eye) > 12) {
        this.busy.delete(a.scene);
        this.release(a);
      }
      if (a.scene && Math.hypot(a.home.x - x, a.home.y - z) > FAR + 12) {
        this.busy.delete(a.scene);
        this.release(a);
      }
    }
    const idle = this.actors.filter((a) => !a.scene);
    for (let i = idle.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      [idle[i], idle[j]] = [idle[j], idle[i]];
    }
    for (const s of this.spots(x, z)) {
      if (idle.length <= this.actors.length * (1 - Math.max(0.12, this.share))) break;
      if (this.busy.has(s.id) || (!first && s.d < 32)) continue;
      const u = Math.abs(Math.sin(s.x * 12.9 + s.z * 78.2) * 43758.5) % 1;
      const scenes = SCENES[s.kind];
      const parts = scenes[Math.floor(u * scenes.length)];
      let used = false;
      parts.forEach((p, k) => {
        const [c, n] = [Math.cos(s.turn), Math.sin(s.turn)];
        const [px, pz] = [s.x + c * p.x + n * p.z, s.z - n * p.x + c * p.z];
        const g = this.ground(px, pz);
        if (g === Ground.Road && s.kind !== 'chat' && p.z > 1.3) return;
        if (g === Ground.Water || g === Ground.Ocean || (!(OWN.has(s.kind) && Math.hypot(p.x, p.z) < 1.8) && this.colliders.blocked(px, pz, 0.12))) return;
        let i = idle.findIndex((a) => (p.cast ? p.cast.includes(a.model) : !(k > 0 && a.phase === 0 && SELLERS.includes(a.model))));
        if (i < 0) i = idle.length ? 0 : -1;
        if (i < 0) return;
        const a = idle.splice(i, 1)[0];
        const mood = p.moods[Math.floor(((u * 97 + k * 0.37) % 1) * p.moods.length)];
        a.scene = s.id;
        a.home.set(px, pz);
        a.face = s.turn + THREE.MathUtils.degToRad(p.face);
        a.human.mood = mood === 'Pray' ? 'Idle' : mood;
        a.human.pose = mood === 'Pray' ? (h) => vanakkam(h) : undefined;
        a.human.speaking = mood === 'Talk' || mood === 'Talk2' || mood === 'Call' ? 1 : 0;
        a.human.root.position.set(px, (floors.at(px, pz, (s.y ?? 0) + 0.3) ?? terrain.height(px, pz)) + (p.y ?? 0), pz);
        a.human.root.rotation.set(0, a.face, 0);
        a.human.root.visible = true;
        a.glass.visible = mood === 'Drink';
        a.phone.visible = mood === 'Text' || mood === 'Call';
        a.solid = this.colliders.addCentered(px, pz, 0.45, 0.45, 1.6);
        used = true;
      });
      if (used) this.busy.add(s.id);
    }
  }

  private release(a: Actor) {
    a.scene = null;
    a.human.root.visible = false;
    if (a.solid) this.colliders.remove(a.solid);
    a.solid = undefined;
  }

  /** Starts afresh somewhere else. */
  scatter(x: number, z: number) {
    for (const a of this.actors) this.release(a);
    this.busy.clear();
    this.at.set(x, z);
    this.cast(x, z, true);
  }

  update(dt: number, camera: THREE.Camera, at: { x: number; z: number }) {
    this.frame++;
    this.eye.copy(camera.position);
    this.round += dt;
    if ((this.wait -= dt) < 0 && (Math.hypot(at.x - this.at.x, at.z - this.at.y) > 14 || this.round > 6)) {
      this.round = 0;
      this.wait = 0.7;
      this.at.set(at.x, at.z);
      this.cast(at.x, at.z, false);
    }
    for (const a of this.actors) {
      if (!a.scene) continue;
      const cd = a.human.root.position.distanceTo(camera.position);
      a.human.setDetail(cd);
      a.pending += dt;
      if (cd < 35 || (this.frame + a.phase) % (cd > 70 ? 6 : 3) === 0) {
        a.human.update(a.pending, 0);
        a.pending = 0;
      }
    }
  }

  /** Everyone there now, for greetings. */
  *present() {
    for (const a of this.actors) if (a.scene) yield { human: a.human, scene: a.scene, low: ['Sit', 'Squat', 'Drink', 'Text', 'Call'].includes(a.human.mood) };
  }

  get count() {
    return this.actors.filter((a) => a.scene).length;
  }
}

/** Puts a small object into the right hand, against the palm. */
function inHand(h: Human, o: THREE.Object3D) {
  h.root.updateWorldMatrix(true, true);
  const p = (n: Parameters<Human['bone']>[0]) => h.bone(n).getWorldPosition(new THREE.Vector3());
  const hand = h.bone('hand_r');
  const wrist = p('hand_r');
  const middle = p('middle_01_r' as Parameters<Human['bone']>[0]);
  const thumb = p('thumb_02_r' as Parameters<Human['bone']>[0]);
  const along = middle.clone().sub(wrist).normalize();
  const across = p('index_01_r' as Parameters<Human['bone']>[0]).sub(p('pinky_01_r' as Parameters<Human['bone']>[0])).normalize();
  const palm = along.clone().cross(across).normalize();
  if (palm.dot(thumb.sub(wrist)) < 0) palm.negate();
  // Upright along the line from little finger to index finger, as one holds a glass.
  const m = new THREE.Matrix4().makeBasis(palm.clone().cross(across).normalize(), across, palm).setPosition(middle.addScaledVector(palm, 0.05).addScaledVector(along, 0.015));
  o.matrixAutoUpdate = false;
  o.matrix.copy(hand.matrixWorld).invert().multiply(m);
  hand.add(o);
}
