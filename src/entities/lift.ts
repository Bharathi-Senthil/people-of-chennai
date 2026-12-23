import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Colliders } from '../world/colliders';
import type { Geo, Landmark } from '../world/geo';
import type { Drive } from './drive';
import type { Human } from './humans';
import type { Npc } from './npc';
import type { Pedestrians, Walker } from './pedestrians';

const YES = (to: string) => [`Sure! I’m headed to ${to}.`, `Aama, ${to} please!`, `Oh nice, drop me at ${to}?`, `Super! ${to}, okay va?`];
const NO = ['No thanks, I’m nearly home.', 'Venda, I like the walk.', 'I’m waiting for a friend, thanks!', 'Next time, okay?'];
const CHAT = ['Nice breeze, no?', 'You ride well!', 'Traffic is not so bad today.', 'I should get a scooty too.', 'Filter coffee after this?', 'Left side has the good bajji stall.'];

type Who = { npc: Npc } | { walker: Walker };

/** Giving people a lift on the back seat: asking, their answer, where they want to go, and setting them down. */
export class Lift {
  /** Who one could ask right now. */
  near: { who: Who; name: string } | null = null;
  rider: { who: Who; name: string; to: Landmark } | null = null;
  private refused = new WeakSet<object>();
  private chat = 14;
  private bubbles: Array<{ o: CSS2DObject; left: number }> = [];

  constructor(private npcs: Npc[], private walkers: Pedestrians, private geo: Geo, private colliders: Colliders) {}

  private human(w: Who): Human {
    return 'npc' in w ? w.npc.character : w.walker.human;
  }

  say(h: Human, text: string) {
    const el = document.createElement('div');
    const say = Object.assign(document.createElement('div'), { className: 'tag say', textContent: text });
    el.append(say);
    const o = new CSS2DObject(el);
    o.position.set(0, h.pose ? 2.25 : 2.05, 0);
    h.root.add(o);
    this.bubbles.push({ o, left: 4 });
  }

  private hush(all = false) {
    this.bubbles = this.bubbles.filter((b) => {
      if (b.left > 0 && !all) return true;
      b.o.removeFromParent();
      b.o.element.remove();
      return false;
    });
  }

  /** Looks for someone beside a scooty that has stopped or nearly so. */
  update(dt: number, drive: Drive | null) {
    for (const b of this.bubbles) b.left -= dt;
    this.hush();
    this.near = null;
    this.walkers.hail(null);
    if (!drive?.twoWheels) return;
    if (this.rider) {
      if ((this.chat -= dt) < 0) {
        this.chat = 22 + Math.random() * 25;
        this.say(this.human(this.rider.who), CHAT[Math.floor(Math.random() * CHAT.length)]);
      }
      return;
    }
    if (Math.abs(drive.speed) > 2.6) return;
    const p = drive.position;
    let best = 3.8;
    for (const npc of this.npcs) {
      const d = Math.hypot(npc.position.x - p.x, npc.position.z - p.z);
      if (d < best && !npc.riding && !this.refused.has(npc)) {
        best = d;
        this.near = { who: { npc }, name: npc.person.name.split(' ')[0] };
      }
    }
    const w = this.walkers.near(p.x, p.z, best);
    if (w && !this.refused.has(w)) {
      this.near = { who: { walker: w }, name: 'them' };
      this.walkers.hail(w);
    }
  }

  /** Asks. Most people say yes. Returns where they want to go, or null if they would rather not. */
  ask(drive: Drive): Landmark | null {
    const n = this.near;
    if (!n) return null;
    const h = this.human(n.who);
    const key = 'npc' in n.who ? n.who.npc : n.who.walker;
    if (Math.random() < 0.22) {
      this.refused.add(key);
      this.say(h, NO[Math.floor(Math.random() * NO.length)]);
      h.wave();
      return null;
    }
    const p = drive.position;
    const far = (m: Landmark) => Math.hypot(m.x - p.x, m.z - p.z);
    const all = this.geo.places.filter((m) => m.kind !== 'metro' && m.kind !== 'rail' && m.kind !== 'area');
    const options = all.filter((m) => far(m) > 450 && far(m) < 3200);
    const to = options.length ? options[Math.floor(Math.random() * options.length)] : all.filter((m) => far(m) > 200).reduce((a, m) => (far(m) < far(a) ? m : a));
    if ('npc' in n.who) n.who.npc.ride(this.colliders);
    else this.walkers.borrow(n.who.walker);
    drive.board(h);
    this.rider = { who: n.who, name: n.name === 'them' ? 'your passenger' : n.name, to };
    this.chat = 12;
    this.say(h, YES(to.name)[Math.floor(Math.random() * 4)]);
    return to;
  }

  /** Sets the passenger down beside the scooty. `scene` is where walking people live. */
  drop(drive: Drive, scene: THREE.Object3D, there: boolean) {
    const r = this.rider;
    const out = drive.alight();
    this.rider = null;
    if (!r || !out) return;
    this.hush(true);
    if ('npc' in r.who) {
      scene.add(out.human.root);
      r.who.npc.stand(out.x, out.z, out.heading + Math.PI / 2, this.colliders);
    } else this.walkers.giveBack(r.who.walker, out.x, out.z, out.heading);
    this.say(out.human, there ? 'Nandri! See you around 🙏' : 'Here is fine, thanks!');
    out.human.wave();
    this.refused.add('npc' in r.who ? r.who.npc : r.who.walker);
  }
}
