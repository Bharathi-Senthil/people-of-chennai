import * as THREE from 'three';
import type { Hangouts } from './hangouts';
import type { Human } from './humans';
import type { Lift } from './lift';
import type { Npc } from './npc';
import type { Pedestrians, Walker } from './pedestrians';

const HELLO = ['Vanakkam!', 'Hi!', 'Vanakkam 🙏', 'Hello!', 'Eppadi irukkeenga?', 'Saptacha?', 'Nalla irukkeengala?'];
const KEEPER = ['Vaanga, vaanga!', 'Enna venum?', 'Vanakkam, vaanga!', 'Ulla vaanga!'];
const AGAIN = ['There you are!', 'Hey, good to see you!', 'Vanakkam! How is it going?', 'Hello again!'];

interface Someone {
  human: Human;
  walker?: Walker;
  npc?: Npc;
  /** What they are doing there, for those who stay put. */
  scene?: string;
  /** Seated or crouching: they answer from where they are. */
  low?: boolean;
}

/** The small things between people: a glance, a nod, a wave, palms together, a word. */
export class Greetings {
  private queue: Array<{ in: number; who: Someone; how: 'wave' | 'vanakkam' | 'nod'; text?: string }> = [];
  /** When each person last took notice of the viewer. */
  private last = new WeakMap<Human, number>();
  private t = 0;
  private eye = new THREE.Vector3();
  private wait = 0;
  /** People who answered since the start, for checks. */
  answered = 0;

  constructor(private npcs: Npc[], private walkers: Pedestrians, private hangouts: Hangouts, private lift: Lift) {}

  /** The nearest person who is up and about. */
  someone(at: THREE.Vector3) {
    return [...this.everyone()].filter((s) => !s.low).sort((a, b) => a.human.root.position.distanceTo(at) - b.human.root.position.distanceTo(at))[0]?.human;
  }

  private *everyone(): Generator<Someone> {
    for (const npc of this.npcs) if (!npc.riding) yield { human: npc.character, npc };
    for (const w of this.walkers.out()) yield { human: w.human, walker: w };
    for (const a of this.hangouts.present()) yield { human: a.human, scene: a.scene, low: a.low };
  }

  /** The viewer waves, or puts palms together for someone close. Those who see it answer. */
  greet(me: Human, only?: Someone) {
    const p = me.root.position;
    const near = [...this.everyone()].map((s) => ({ s, d: s.human.root.position.distanceTo(p) })).filter((q) => q.d < 11).sort((a, b) => a.d - b.d);
    const first = only ?? near[0]?.s;
    const close = first && first.human.root.position.distanceTo(p) < 3.4;
    if (close) me.vanakkam();
    else me.wave();
    if (first) me.regard(first.human.root.position.clone().setY(first.human.root.position.y + 1.55), 3);
    near.slice(0, 4).forEach(({ s, d }, i) => {
      const how = s.low || /^(temple|church|mosque)/.test(s.scene ?? '') ? 'nod' : close && i === 0 ? 'vanakkam' : d < 7 || Math.random() < 0.6 ? 'wave' : 'nod';
      const text = i > 1 ? undefined : s.scene?.startsWith('shop') ? pick(KEEPER) : s.npc?.met ? pick(AGAIN) : how === 'nod' && s.scene ? undefined : pick(HELLO);
      this.queue.push({ in: 0.35 + i * 0.25 + Math.random() * 0.3, who: s, how, text });
    });
    return near.length;
  }

  /** Someone a ray points at, for taps on people. */
  under(ray: THREE.Ray, reach = 22): Someone | null {
    let best: Someone | null = null;
    let near = 0.55;
    const c = new THREE.Vector3();
    for (const s of this.everyone()) {
      if (s.npc || !s.human.root.visible) continue;
      const p = s.human.root.position;
      c.set(p.x, p.y + (s.low ? 0.7 : 1), p.z);
      if (c.distanceTo(ray.origin) > reach) continue;
      const q = ray.closestPointToPoint(c, new THREE.Vector3());
      const d = Math.hypot(q.x - c.x, q.z - c.z) + Math.max(0, Math.abs(q.y - c.y) - 0.8);
      if (d < near) [near, best] = [d, s];
    }
    return best;
  }

  private answer(s: Someone, how: 'wave' | 'vanakkam' | 'nod', text?: string) {
    this.answered++;
    this.last.set(s.human, this.t);
    s.human.regard(this.eye, 3.5);
    if (s.walker) s.walker.pause = how === 'nod' ? 0 : 2.8;
    if (how === 'wave') s.human.wave();
    else if (how === 'vanakkam') s.human.vanakkam();
    else s.human.nod();
    if (text) this.lift.say(s.human, text);
  }

  update(dt: number, at: THREE.Vector3, heading: number, speed: number, afoot: boolean) {
    this.t += dt;
    this.eye.set(at.x, at.y + 1.55, at.z);
    for (const q of this.queue) if ((q.in -= dt) <= 0) this.answer(q.who, q.how, q.text);
    this.queue = this.queue.filter((q) => q.in > 0);
    if (!afoot || (this.wait -= dt) > 0) return;
    this.wait = 0.25;
    for (const s of this.everyone()) {
      const p = s.human.root.position;
      const [dx, dz] = [p.x - at.x, p.z - at.z];
      const d = Math.hypot(dx, dz);
      if (d > 14) continue;
      const since = this.t - (this.last.get(s.human) ?? -1e3);
      // Friends spot one another across the road.
      if (s.npc?.met) {
        if (since > 75 && d > 4) this.queue.push({ in: 0.2, who: s, how: 'wave', text: pick(AGAIN) }), this.last.set(s.human, this.t);
        else if (d < 6) s.human.regard(this.eye, 0.6);
        continue;
      }
      if (d > 4.2) continue;
      const facing = Math.sin(s.human.root.rotation.y) * -dx + Math.cos(s.human.root.rotation.y) * -dz;
      if (facing < d * 0.2) continue; // hasn't seen you
      const seen = (Math.sin(heading) * dx + Math.cos(heading) * dz) / (d || 1);
      if (since > 40) {
        // A glance is what most strangers get; some nod, a few say hello; keepers call you in.
        this.last.set(s.human, this.t);
        const u = Math.random();
        s.human.regard(this.eye, 1.2 + u * 1.6);
        if (s.scene?.startsWith('shop') && speed < 1.8 && u < 0.45) this.lift.say(s.human, pick(KEEPER));
        else if (seen > 0.5 && u < 0.3) s.human.nod();
        else if (seen > 0.6 && u > 0.86) this.answer(s, 'vanakkam', 'Vanakkam!');
      } else if (d < 2.4 && s.scene) s.human.regard(this.eye, 0.6);
    }
  }
}

const pick = <T,>(l: readonly T[]) => l[Math.floor(Math.random() * l.length)];
