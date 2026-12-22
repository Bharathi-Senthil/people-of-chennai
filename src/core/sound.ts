/** All sound is synthesised here: engines, horns and a bed of sea and city. */
export type EngineKind = 'auto' | 'bus' | 'car' | 'scooter';

/** The engine note that suits a kind of vehicle. */
export const engineOf = (kind: string): EngineKind => (kind === 'hatch' ? 'car' : kind === 'scooty' ? 'scooter' : (kind as EngineKind));

const VOICE: Record<EngineKind, { idle: number; top: number; type: OscillatorType; cut: number; gain: number; thump: number }> = {
  auto: { idle: 26, top: 92, type: 'sawtooth', cut: 620, gain: 0.16, thump: 0.75 },
  scooter: { idle: 34, top: 128, type: 'sawtooth', cut: 760, gain: 0.11, thump: 0.5 },
  car: { idle: 38, top: 120, type: 'triangle', cut: 420, gain: 0.17, thump: 0.18 },
  bus: { idle: 19, top: 58, type: 'sawtooth', cut: 330, gain: 0.24, thump: 0.4 },
};

export class Sound {
  muted = localStorage.getItem('poc.muted') === '1';
  private ctx?: AudioContext;
  private out?: GainNode;
  private engine?: { kind: EngineKind; oscs: OscillatorNode[]; lfo: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };
  private wind?: GainNode;
  private sea?: GainNode;
  private city?: GainNode;

  constructor() {
    // Browsers only allow sound after a gesture.
    const start = () => {
      this.init();
      void this.ctx?.resume();
    };
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, start, { capture: true });
    document.addEventListener('visibilitychange', () => void (document.hidden ? this.ctx?.suspend() : this.ctx?.resume()));
  }

  private init() {
    if (this.ctx) return;
    const Ctor = window.AudioContext;
    if (!Ctor) return;
    const ctx = (this.ctx = new Ctor());
    this.out = ctx.createGain();
    this.out.gain.value = this.muted ? 0 : 0.8;
    const squash = ctx.createDynamicsCompressor();
    this.out.connect(squash).connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) d[i] = last = last * 0.96 + (Math.random() * 2 - 1) * 0.16;
    const bed = (freq: number, q: number, swell: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      f.Q.value = q;
      const breathe = ctx.createGain();
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(breathe).connect(g).connect(this.out!);
      if (swell) {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = swell;
        const depth = ctx.createGain();
        depth.gain.value = 0.45;
        breathe.gain.value = 0.55;
        lfo.connect(depth).connect(breathe.gain);
        lfo.start();
      }
      src.start();
      return g;
    };
    this.wind = bed(620, 0.5, 0);
    this.sea = bed(420, 0.4, 0.11);
    this.city = bed(170, 0.5, 0.05);
  }

  toggle() {
    this.muted = !this.muted;
    localStorage.setItem('poc.muted', this.muted ? '1' : '0');
    if (this.ctx) this.out!.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.08);
    return this.muted;
  }

  /** seaward 0..1: how close the waves are. speed in m/s. */
  ambience(seaward: number, speed: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sea!.gain.setTargetAtTime(seaward * 0.5, t, 0.6);
    this.city!.gain.setTargetAtTime(0.32 * (1 - seaward * 0.7), t, 0.6);
    this.wind!.gain.setTargetAtTime(Math.min(1, speed / 16) ** 1.6 * 0.5, t, 0.25);
  }

  startEngine(kind: EngineKind) {
    this.stopEngine();
    if (!this.ctx) return;
    const ctx = this.ctx;
    const v = VOICE[kind];
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(v.gain, ctx.currentTime, 0.15);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = v.cut;
    const chop = ctx.createGain();
    chop.gain.value = 1 - v.thump / 2;
    // Each firing stroke chops the note: that is the auto's putter.
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = v.idle / 2;
    const depth = ctx.createGain();
    depth.gain.value = v.thump / 2;
    lfo.connect(depth).connect(chop.gain);
    const oscs = [1, 2.01, 0.5].map((m, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'triangle' : v.type;
      o.frequency.value = v.idle * m;
      o.detune.value = i * 7;
      o.connect(filter);
      o.start();
      return o;
    });
    filter.connect(chop).connect(gain).connect(this.out!);
    lfo.start();
    this.engine = { kind, oscs, lfo, filter, gain };
  }

  /** revs and load: 0..1. */
  setEngine(revs: number, load: number) {
    const e = this.engine;
    if (!e || !this.ctx) return;
    const t = this.ctx.currentTime;
    const v = VOICE[e.kind];
    const f = v.idle + (v.top - v.idle) * revs;
    e.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f * [1, 2.01, 0.5][i], t, 0.05));
    e.lfo.frequency.setTargetAtTime(f / 2, t, 0.05);
    e.filter.frequency.setTargetAtTime(v.cut * (0.7 + revs * 1.5 + load * 0.8), t, 0.06);
    e.gain.gain.setTargetAtTime(v.gain * (0.6 + 0.4 * load + revs * 0.25), t, 0.08);
  }

  stopEngine() {
    const e = this.engine;
    this.engine = undefined;
    if (!e || !this.ctx) return;
    const t = this.ctx.currentTime;
    e.gain.gain.setTargetAtTime(0, t, 0.12);
    for (const o of [...e.oscs, e.lfo]) o.stop(t + 0.8);
  }

  private tone(freqs: number[], start: number, len: number, type: OscillatorType, gain: number, decay = false) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + start;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    if (decay) g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    else {
      g.gain.setValueAtTime(gain, t + len - 0.03);
      g.gain.linearRampToValueAtTime(0, t + len);
    }
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = decay ? 9000 : 2600;
    f.connect(g).connect(this.out!);
    for (const q of freqs) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = q;
      o.connect(f);
      o.start(t);
      o.stop(t + len + 0.05);
    }
  }

  horn(kind: EngineKind) {
    if (!this.ctx) return;
    if (kind === 'auto') for (const at of [0, 0.2]) this.tone([392, 396, 784], at, 0.14, 'square', 0.09);
    else if (kind === 'bus') this.tone([233, 277, 311], 0, 0.7, 'sawtooth', 0.11);
    else this.tone(kind === 'car' ? [415, 523] : [494, 622], 0, 0.32, 'square', 0.07);
  }

  /** Bump: 0..1. */
  thud(strength: number) {
    if (!this.ctx) return;
    this.tone([64, 91], 0, 0.22, 'triangle', 0.35 * strength, true);
  }
}
