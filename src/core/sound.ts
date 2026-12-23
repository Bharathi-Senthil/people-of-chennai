/**
 * All sound is synthesised here and belongs to something one can see: the sea when it is near, each passing vehicle,
 * trains overhead, birds in quiet streets, temple bells by a temple, footsteps, and the vehicle one is driving.
 */
export type EngineKind = 'auto' | 'bus' | 'car' | 'scooter';

/** The engine note that suits a kind of vehicle. */
export const engineOf = (kind: string): EngineKind => (kind === 'hatch' || kind === 'suv' ? 'car' : kind === 'scooty' || kind === 'dio' || kind === 'bike' || kind === 'fz' ? 'scooter' : (kind as EngineKind));

/** `rough`: how much single firings can be told apart (an auto putters, a scooty hums). */
const VOICE: Record<EngineKind, { idle: number; top: number; cut: number; gain: number; rough: number }> = {
  auto: { idle: 30, top: 95, cut: 620, gain: 0.1, rough: 0.5 },
  scooter: { idle: 62, top: 168, cut: 520, gain: 0.05, rough: 0.05 },
  car: { idle: 48, top: 132, cut: 380, gain: 0.08, rough: 0.03 },
  bus: { idle: 36, top: 82, cut: 300, gain: 0.12, rough: 0.12 },
};

export interface Around {
  /** 0..1: how close the waves are. */
  sea: number;
  /** Of the viewer, m/s. */
  speed: number;
  /** Ears. */
  x: number;
  y: number;
  z: number;
  /** Which way they face. */
  heading: number;
  /** Vehicles moving nearby. */
  traffic: Array<{ x: number; z: number; v: number; kind: string }>;
  /** Distance to the closest moving train and its speed. */
  train: { d: number; v: number } | null;
  /** The loudest aeroplane: 0..1, and its height. */
  plane: { loud: number; high: number } | null;
  /** Metres to the closest temple. */
  temple: number;
  /** 0..1: trees and few cars. */
  quiet: number;
  /** 0..1. */
  rain: number;
  /** 0..1: insects after dark. */
  crickets: number;
}

interface Passing {
  noise: GainNode;
  hum: OscillatorNode;
  humGain: GainNode;
  filter: BiquadFilterNode;
  pan: StereoPannerNode;
}

export class Sound {
  muted = localStorage.getItem('poc.muted') === '1';
  private ctx?: AudioContext;
  private out?: GainNode;
  private noise?: AudioBuffer;
  private engine?: { kind: EngineKind; oscs: OscillatorNode[]; lfo: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };
  private wind?: GainNode;
  private sea?: GainNode;
  private rail?: GainNode;
  private rainOn?: GainNode;
  private jet?: { gain: GainNode; filter: BiquadFilterNode };
  private whine?: { o: OscillatorNode; gain: GainNode };
  private hush?: GainNode;
  private passing: Passing[] = [];
  private nextWave = 0;
  private nextBird = 4;
  private nextBell = 6;
  private nextHorn = 12;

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
    // Eleven seconds of soft noise with its ends blended together, so that no loop point can be heard.
    const n = ctx.sampleRate * 11;
    const fade = ctx.sampleRate;
    const raw = new Float32Array(n + fade);
    let last = 0;
    for (let i = 0; i < raw.length; i++) raw[i] = last = last * 0.9 + (Math.random() * 2 - 1) * 0.2;
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = i < fade ? raw[i] * Math.sqrt(i / fade) + raw[n + i] * Math.sqrt(1 - i / fade) : raw[i];
    this.wind = this.bed(700, 0.4).gain;
    this.rail = this.bed(240, 0.6).gain;
    this.rainOn = this.bed(1900, 0.35).gain;
    this.jet = this.bed(260, 0.35);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = 1900;
    const w = ctx.createGain();
    w.gain.value = 0;
    o.connect(w).connect(this.out);
    o.start();
    this.whine = { o, gain: w };
    // Crickets: a thin high shimmer.
    this.hush = this.bed(4600, 9).gain;
    this.sea = ctx.createGain();
    this.sea.gain.value = 0;
    this.sea.connect(this.out);
    for (let i = 0; i < 4; i++) {
      const b = this.bed(420, 0.5);
      const pan = ctx.createStereoPanner();
      b.gain.disconnect();
      b.gain.connect(pan).connect(this.out);
      const hum = ctx.createOscillator();
      hum.type = 'triangle';
      const humGain = ctx.createGain();
      humGain.gain.value = 0;
      hum.connect(humGain).connect(pan);
      hum.start();
      this.passing.push({ noise: b.gain, hum, humGain, filter: b.filter, pan });
    }
  }

  /** Endless filtered noise, silent until its gain is raised. */
  private bed(freq: number, q: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise!;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.out!);
    src.start(0, Math.random() * 10);
    return { gain, filter };
  }

  toggle() {
    this.muted = !this.muted;
    localStorage.setItem('poc.muted', this.muted ? '1' : '0');
    if (this.ctx) this.out!.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.08);
    return this.muted;
  }

  /** One burst of noise shaped like a wave breaking, a footfall, a hiss of doors. */
  private puff(freq: number, q: number, attack: number, decay: number, gain: number, to: AudioNode = this.out!) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise!;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.linearRampToValueAtTime(freq * 0.6, t + attack + decay);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f).connect(g).connect(to);
    src.start(t, Math.random() * 6, attack + decay + 0.05);
  }

  around(a: Around, dt: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.wind!.gain.setTargetAtTime(Math.min(1, a.speed / 18) ** 1.8 * 0.4, t, 0.3);
    this.rainOn!.gain.setTargetAtTime(a.rain ** 1.3 * 1.1, t, 0.6);
    this.hush!.gain.setTargetAtTime(a.crickets * a.quiet * 0.05 + a.crickets * 0.012, t, 1.2);
    // Waves break one at a time, never on a beat.
    this.sea!.gain.setTargetAtTime(a.sea * 0.9, t, 0.8);
    if (a.sea > 0.03 && (this.nextWave -= dt) < 0) {
      this.nextWave = 2.2 + Math.random() * 4.5;
      this.puff(500 + Math.random() * 350, 0.45, 1.2 + Math.random() * 1.4, 3 + Math.random() * 2.5, 0.55 + Math.random() * 0.3, this.sea!);
    }
    // The four closest moving vehicles, each from its own side.
    const near = a.traffic
      .map((v) => ({ v, d: Math.hypot(v.x - a.x, v.z - a.z, a.y) }))
      .filter((q) => q.d < 55 && q.v.v > 0.6)
      .sort((p, q) => p.d - q.d);
    this.passing.forEach((p, i) => {
      const q = near[i];
      if (!q) {
        p.noise.gain.setTargetAtTime(0, t, 0.35);
        p.humGain.gain.setTargetAtTime(0, t, 0.35);
        return;
      }
      const loud = Math.max(0, 1 - q.d / 55) ** 2 * Math.min(1, q.v.v / 8);
      const big = q.v.kind === 'bus' ? 1.7 : q.v.kind === 'auto' ? 1.15 : 1;
      const side = Math.atan2(q.v.x - a.x, q.v.z - a.z) - a.heading;
      p.pan.pan.setTargetAtTime(-Math.sin(side) * 0.75, t, 0.12);
      p.noise.gain.setTargetAtTime(loud * 0.3 * big, t, 0.18);
      p.filter.frequency.setTargetAtTime(300 + q.v.v * 28, t, 0.2);
      const voice = VOICE[engineOf(q.v.kind)];
      p.hum.frequency.setTargetAtTime(voice.idle + (voice.top - voice.idle) * Math.min(1, q.v.v / 14) * 0.7, t, 0.2);
      p.humGain.gain.setTargetAtTime(loud * 0.07 * big, t, 0.2);
    });
    if (near.length && (this.nextHorn -= dt) < 0) {
      this.nextHorn = 14 + Math.random() * 34;
      const q = near[Math.floor(Math.random() * near.length)];
      this.horn(engineOf(q.v.kind), 0.16 * (1 - q.d / 60));
    }
    this.rail!.gain.setTargetAtTime(a.train ? Math.max(0, 1 - a.train.d / 110) ** 1.6 * Math.min(1, a.train.v / 9) * 0.55 : 0, t, 0.3);
    // Jets: a roar that fills the sky, a thin whine when they are close on the ground.
    const j = a.plane?.loud ?? 0;
    this.jet!.gain.gain.setTargetAtTime(j * 1.5, t, 0.5);
    this.jet!.filter.frequency.setTargetAtTime(170 + j * 420, t, 0.5);
    this.whine!.gain.gain.setTargetAtTime(a.plane && a.plane.high < 30 ? j * 0.012 : 0, t, 0.5);
    // Birds where there are trees and little traffic.
    if (a.quiet > 0.35 && (this.nextBird -= dt) < 0) {
      this.nextBird = 5 + Math.random() * 14;
      if (Math.random() < 0.55) this.crow(0.03 * a.quiet);
      else this.koel(0.022 * a.quiet);
    }
    if (a.temple < 130 && (this.nextBell -= dt) < 0) {
      this.nextBell = 9 + Math.random() * 16;
      const k = 0.09 * (1 - a.temple / 130);
      for (let i = 0; i < 2 + Math.floor(Math.random() * 3); i++) this.tone([523, 1046, 1417, 2093], i * 0.62, 2.2, 'sine', k * (1 - i * 0.18), true);
    }
  }

  private crow(gain: number) {
    const ctx = this.ctx!;
    for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) {
      const t = ctx.currentTime + i * 0.42;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(610, t);
      o.frequency.linearRampToValueAtTime(470, t + 0.24);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1500;
      f.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.03);
      g.gain.linearRampToValueAtTime(0, t + 0.26);
      o.connect(f).connect(g).connect(this.out!);
      o.start(t);
      o.stop(t + 0.3);
    }
  }

  private koel(gain: number) {
    const ctx = this.ctx!;
    for (let i = 0; i < 3; i++) {
      const t = ctx.currentTime + i * 0.75;
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(880 + i * 50, t);
      o.frequency.setValueAtTime(880 + i * 50, t + 0.14);
      o.frequency.linearRampToValueAtTime(1280 + i * 70, t + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.05);
      g.gain.linearRampToValueAtTime(0, t + 0.48);
      o.connect(g).connect(this.out!);
      o.start(t);
      o.stop(t + 0.5);
    }
  }

  /** A foot comes down. */
  footstep(running: number) {
    if (this.ctx) this.puff(520 + Math.random() * 260, 0.9, 0.006, 0.07 + running * 0.03, 0.035 + running * 0.035);
  }

  /** Doors, and the metro's two notes. */
  doors(chime: boolean) {
    if (!this.ctx) return;
    this.puff(1900, 0.6, 0.05, 0.5, 0.12);
    if (chime) for (const [i, f] of [659, 523].entries()) this.tone([f, f * 2], 0.15 + i * 0.4, 0.9, 'sine', 0.06, true);
  }

  /** Before an announcement: the metro's two notes, the railway's three, the airport's four. */
  chime(kind: 'metro' | 'rail' | 'air') {
    if (!this.ctx) return;
    const notes = { metro: [659, 523], rail: [523, 659, 784], air: [784, 659, 523, 659] }[kind];
    notes.forEach((f, i) => this.tone([f, f * 2], i * (kind === 'metro' ? 0.4 : 0.27), kind === 'air' ? 1.3 : 0.95, 'sine', 0.055, true));
  }

  startEngine(kind: EngineKind) {
    this.stopEngine();
    if (!this.ctx) return;
    const ctx = this.ctx;
    const v = VOICE[kind];
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(v.gain, ctx.currentTime, 0.2);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = v.cut;
    const chop = ctx.createGain();
    chop.gain.value = 1 - v.rough / 2;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = v.idle / 2;
    const depth = ctx.createGain();
    depth.gain.value = v.rough / 2;
    lfo.connect(depth).connect(chop.gain);
    const oscs = [1, 2.01, 3.02].map((m, i) => {
      const o = ctx.createOscillator();
      o.type = i ? 'triangle' : 'sawtooth';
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
    e.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f * [1, 2.01, 3.02][i], t, 0.09));
    e.lfo.frequency.setTargetAtTime(f / 2, t, 0.09);
    e.filter.frequency.setTargetAtTime(v.cut * (0.7 + revs * 1.3 + load * 0.6), t, 0.1);
    e.gain.gain.setTargetAtTime(v.gain * (0.55 + 0.45 * load + revs * 0.25), t, 0.12);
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

  horn(kind: EngineKind, k = 1) {
    if (!this.ctx) return;
    if (kind === 'auto') for (const at of [0, 0.2]) this.tone([392, 396, 784], at, 0.14, 'square', 0.09 * k);
    else if (kind === 'bus') this.tone([233, 277, 311], 0, 0.7, 'sawtooth', 0.11 * k);
    else this.tone(kind === 'car' ? [415, 523] : [494, 622], 0, 0.32, 'square', 0.07 * k);
  }

  /** near: 0..1. */
  thunderclap(near: number) {
    if (!this.ctx) return;
    this.puff(150 + near * 120, 0.5, 0.05 + (1 - near) * 0.3, 2.5 + Math.random() * 2.5, 1.1 + near * 0.9);
    this.puff(70, 0.7, 0.4, 4.5, 1.6);
  }

  /** Bump: 0..1. */
  thud(strength: number) {
    if (!this.ctx) return;
    this.tone([64, 91], 0, 0.22, 'triangle', 0.35 * strength, true);
  }
}
