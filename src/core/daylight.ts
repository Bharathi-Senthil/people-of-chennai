import * as THREE from 'three';
import { night } from './night';

export type Weather = 'clear' | 'haze' | 'rain' | 'storm';

/** Everything the hour decides, at one height of the sun (degrees). Colours are linear light. */
interface Key {
  at: number;
  zenith: string;
  horizon: string;
  /** Around the sun, low in the sky. */
  glow: string;
  glowing: number;
  sun: string;
  power: number;
  /** Brightness of sky, and of its light on everything. */
  sky: number;
  ambient: number;
  exposure: number;
  /** Share of windows lit, street lamps. */
  lit: number;
  lamps: number;
}

const KEYS: Key[] = [
  { at: -18, zenith: '#111a30', horizon: '#46404e', glow: '#1a1c2c', glowing: 0, sun: '#a8bbe0', power: 0.5, sky: 0.6, ambient: 2.6, exposure: 1.75, lit: 0.46, lamps: 1 },
  { at: -9, zenith: '#15233f', horizon: '#4f4a55', glow: '#7a4a52', glowing: 0.25, sun: '#a8bbe0', power: 0.4, sky: 0.7, ambient: 2.4, exposure: 1.7, lit: 0.5, lamps: 1 },
  { at: -3, zenith: '#2c4a78', horizon: '#b08468', glow: '#ff7a3a', glowing: 0.9, sun: '#ff9a63', power: 0.05, sky: 0.9, ambient: 2.0, exposure: 1.5, lit: 0.42, lamps: 0.95 },
  { at: 1, zenith: '#4567a2', horizon: '#dfa27a', glow: '#ff8a3c', glowing: 1.3, sun: '#ff8a48', power: 1.6, sky: 1, ambient: 1.8, exposure: 1.32, lit: 0.18, lamps: 0.5 },
  { at: 7, zenith: '#4a7ab8', horizon: '#e6c09a', glow: '#ffb067', glowing: 0.95, sun: '#ffb374', power: 4, sky: 1, ambient: 1.75, exposure: 1.16, lit: 0.04, lamps: 0 },
  { at: 18, zenith: '#4680c6', horizon: '#dfd6c4', glow: '#ffd9a2', glowing: 0.5, sun: '#ffd9ac', power: 5, sky: 1, ambient: 1.75, exposure: 1.06, lit: 0.01, lamps: 0 },
  { at: 45, zenith: '#3576c4', horizon: '#ccd8dd', glow: '#fff0d2', glowing: 0.25, sun: '#fff0dc', power: 5.2, sky: 1.02, ambient: 1.6, exposure: 0.98, lit: 0, lamps: 0 },
  { at: 90, zenith: '#2f70c2', horizon: '#cbd9e0', glow: '#fff6e4', glowing: 0.2, sun: '#fff6ea', power: 5.2, sky: 1.02, ambient: 1.6, exposure: 0.95, lit: 0, lamps: 0 },
];

/** cloud: cover; grey: how dull; haze: thickness (1 = an ordinary day); dim: sunlight left; rain; wet; early: how much sooner lamps come on. */
const SKIES: Record<Weather, { cloud: number; grey: number; haze: number; dim: number; rain: number; wet: number; early: number }> = {
  clear: { cloud: 0.75, grey: 0, haze: 1, dim: 1, rain: 0, wet: 0, early: 0 },
  haze: { cloud: 0.3, grey: 0.6, haze: 5, dim: 0.5, rain: 0, wet: 0, early: 0.1 },
  rain: { cloud: 1, grey: 0.9, haze: 3, dim: 0.12, rain: 0.65, wet: 0.85, early: 0.4 },
  storm: { cloud: 1, grey: 1, haze: 4.6, dim: 0.05, rain: 1, wet: 1, early: 0.7 },
};

const LAT = THREE.MathUtils.degToRad(13.04);
/** Minutes by which the clock (IST) runs ahead of the sun over Chennai. */
const CLOCK = 8.9;

/** Direction to the sun over Chennai: +x east, +y up, +z south. */
export function sunAt(hour: number, day: number, out = new THREE.Vector3()) {
  const b = ((day - 81) / 365) * Math.PI * 2;
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const tilt = THREE.MathUtils.degToRad(23.45) * Math.sin(b);
  const h = ((hour + (equation - CLOCK) / 60 - 12) * Math.PI) / 12;
  return out.set(-Math.cos(tilt) * Math.sin(h), Math.sin(LAT) * Math.sin(tilt) + Math.cos(LAT) * Math.cos(tilt) * Math.cos(h), Math.sin(LAT) * Math.cos(tilt) * Math.cos(h) - Math.cos(LAT) * Math.sin(tilt)).normalize();
}

/** Now, by the clock in Chennai. */
export function chennaiNow() {
  const t = new Date(Date.now() + 5.5 * 3600e3);
  return { hour: t.getUTCHours() + t.getUTCMinutes() / 60, day: Math.floor((Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - Date.UTC(t.getUTCFullYear(), 0, 0)) / 864e5) };
}

const MOON = new THREE.Vector3(-0.45, 0.78, 0.42).normalize();

const SKY = /* glsl */ `
  uniform sampler2D photo;
  uniform vec3 sun, zenith, horizon, glow, lightOnClouds, ground;
  uniform float glowing, power, cloud, grey, stars, flash, time;
  varying vec3 vDir;
  float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { return vn(p) * 0.5 + vn(p * 2.1 + 3.7) * 0.27 + vn(p * 4.3 + 9.1) * 0.15 + vn(p * 8.9 + 1.3) * 0.08; }
  vec3 skyColor(vec3 d) {
    float up = max(d.y, 0.0);
    vec3 c = mix(horizon, zenith, pow(up, 0.42));
    // The warm band where the sun goes down, and the halo about it.
    float side = dot(normalize(d.xz + 1e-5), normalize(sun.xz + 1e-5)) * 0.5 + 0.5;
    c += glow * glowing * pow(side, 3.0) * exp(-up * 6.5) * 0.75;
    float s = max(dot(d, sun), 0.0);
    float shown = smoothstep(-0.06, 0.02, sun.y) * (1.0 - grey);
    c += glow * (pow(s, 14.0) * 0.22 + pow(s, 120.0) * 0.5) * shown;
    // Clouds: their shapes from the sky photograph, their light from the hour.
    float el = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
    vec3 p = textureLod(photo, vec2(atan(d.z, d.x) / 6.2831853 + 0.21, max((el + 0.015625) / 0.515625, 0.002)), 0.0).rgb;
    float mask = smoothstep(0.5, 0.95, p.r / (p.b + 0.002)) * cloud * smoothstep(0.0, 0.12, up);
    float lum = dot(p, vec3(0.3, 0.6, 0.1));
    vec3 lit = mix(mix(zenith, horizon, 0.45) * 0.8, lightOnClouds, smoothstep(0.25, 0.95, lum)) + glow * glowing * pow(side, 4.0) * 0.35;
    c = mix(c, lit, mask);
    // Overcast.
    if (grey > 0.0) {
      vec2 q = d.xz / (up + 0.22) * 0.8 + time * 0.006;
      float n = fbm(q) * 0.65 + fbm(q * 2.3 + 5.0) * 0.35;
      vec3 dull = mix(horizon, zenith, 0.3);
      dull = vec3(dot(dull, vec3(0.3, 0.5, 0.2))) * vec3(0.93, 0.98, 1.05);
      c = mix(c, dull * mix(0.5, 1.12, n), grey);
      c += flash * vec3(0.7, 0.8, 1.0) * (0.25 + n) * 2.4;
    }
    // Stars and a moon.
    if (stars > 0.01) {
      vec3 g = floor(d * 420.0);
      vec3 q = fract(d * 420.0) - 0.5;
      float twinkle = step(0.9984, h21(g.xy + g.z * 17.3)) * smoothstep(0.05, 0.3, up) * smoothstep(0.5, 0.1, length(q));
      c += vec3(0.85, 0.9, 1.0) * twinkle * stars * 0.7 * (1.0 - mask) * (0.4 + 0.6 * h21(g.yz));
      float m = dot(d, vec3(${MOON.x.toFixed(4)}, ${MOON.y.toFixed(4)}, ${MOON.z.toFixed(4)}));
      c += vec3(0.95, 0.95, 0.88) * (smoothstep(0.99985, 0.9999, m) * 3.0 + pow(max(m, 0.0), 500.0) * 0.1) * stars;
    }
    return c;
  }`;

/** The sky, the sun or moon, haze, exposure, lamps and rain for any hour and weather. */
export class Daylight {
  hour = 16.6;
  weather: Weather = 'clear';
  readonly sky: THREE.Mesh;
  /** Towards the light that casts shadows. */
  readonly light = new THREE.Vector3(0, 1, 0);
  readonly lightColor = new THREE.Color();
  lightPower = 1;
  readonly haze = new THREE.Color();
  hazeScale = 1;
  exposure = 1;
  ambient = 1;
  rain = 0;
  /** 0..1, lightning at this moment. */
  flash = 0;
  /** Seconds until the last flash is heard. */
  thunder = -1;
  onThunder?: (near: number) => void;
  private now = { ...SKIES.clear };
  private u: Record<string, THREE.IUniform>;
  private pmrem: THREE.PMREMGenerator;
  private stage = new THREE.Scene();
  private env: THREE.WebGLRenderTarget | null = null;
  private made = '';
  private wait = 0;
  private strike = 6;
  private sun = new THREE.Vector3();
  private day = chennaiNow().day;

  constructor(renderer: THREE.WebGLRenderer, photo: THREE.Texture) {
    this.u = {
      photo: { value: photo }, sun: { value: new THREE.Vector3(0, 1, 0) }, zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, glow: { value: new THREE.Color() },
      lightOnClouds: { value: new THREE.Color() }, ground: { value: new THREE.Color() }, glowing: { value: 0 }, power: { value: 1 }, cloud: { value: 1 }, grey: { value: 0 }, stars: { value: 0 }, flash: { value: 0 }, time: { value: 0 },
      haze: { value: new THREE.Color() }, disc: { value: 1 },
    };
    const vertexShader = /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
    const make = (main: string) => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: this.u, vertexShader, fragmentShader: SKY + main });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1400, 48, 24), make(/* glsl */ `
      uniform vec3 haze;
      uniform float disc;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        c = mix(c, haze, exp(-max(d.y, 0.0) * 9.0) * 0.8);
        float s = dot(d, sun);
        c += mix(glow, vec3(1.0), 0.45) * smoothstep(0.99990, 0.99996, s) * 16.0 * disc * smoothstep(-0.02, 0.01, d.y);
        gl_FragColor = vec4(c, 1.0);
      }`));
    this.sky.name = 'sky';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    // The same sky without the sun itself, over sunlit ground, lights everything from all sides.
    this.stage.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), make(/* glsl */ `
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = d.y > 0.0 ? skyColor(d) : mix(horizon * 0.5, ground, smoothstep(0.0, -0.25, d.y));
        // Streets are lit by walls and dust as much as by the sky: less blue than the sky itself.
        c = mix(c, vec3(dot(c, vec3(0.25, 0.55, 0.2))) * vec3(1.05, 1.0, 0.92), 0.62);
        gl_FragColor = vec4(c, 1.0);
      }`)));
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  /** Height of the sun in degrees. */
  get height() {
    return THREE.MathUtils.radToDeg(Math.asin(this.sun.y));
  }

  /** Jumps straight to the current hour and weather. */
  settle(scene: THREE.Scene) {
    Object.assign(this.now, SKIES[this.weather]);
    this.wait = 0;
    this.update(0, scene);
  }

  update(dt: number, scene: THREE.Scene) {
    const want = SKIES[this.weather];
    const now = this.now;
    for (const k of Object.keys(now) as Array<keyof typeof now>) now[k] = dt ? THREE.MathUtils.damp(now[k], want[k], k === 'wet' ? 0.35 : 1.1, dt) : now[k];
    sunAt(this.hour, this.day, this.sun);
    const at = this.height;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].at < at) i++;
    const [a, b] = [KEYS[i], KEYS[i + 1]];
    const t = THREE.MathUtils.clamp((at - a.at) / (b.at - a.at), 0, 1);
    const mix = (k: 'glowing' | 'power' | 'sky' | 'ambient' | 'exposure' | 'lit' | 'lamps') => THREE.MathUtils.lerp(a[k], b[k], t);
    const tone = (k: 'zenith' | 'horizon' | 'glow' | 'sun', out: THREE.Color) => out.set(a[k]).lerp(C.set(b[k]), t);
    const u = this.u;

    // Lightning: a double flicker, then thunder after a while.
    if (this.weather === 'storm' && dt) {
      if ((this.strike -= dt) < 0) {
        this.strike = 5 + Math.random() * 13;
        this.flash = 1;
        this.thunder = 0.6 + Math.random() * 3.2;
      }
      if (this.flash > 0.45 && Math.random() < dt * 9) this.flash = 0.15;
    }
    this.flash = Math.max(0, this.flash - dt * 2.6);
    if (this.thunder > 0 && (this.thunder -= dt) <= 0) this.onThunder?.(Math.random());

    const bright = mix('sky') * (1 - now.grey * 0.42);
    tone('zenith', u.zenith.value).multiplyScalar(bright);
    tone('horizon', u.horizon.value).multiplyScalar(bright);
    tone('glow', u.glow.value).multiplyScalar(1 - now.grey * 0.85);
    tone('sun', this.lightColor);
    u.glowing.value = mix('glowing');
    u.sun.value.copy(this.sun);
    u.cloud.value = now.cloud;
    u.grey.value = now.grey;
    u.stars.value = THREE.MathUtils.smoothstep(-at, 4, 13) * (1 - now.grey);
    u.flash.value = this.flash;
    u.time.value += dt;
    u.disc.value = Math.max(0, 1 - now.grey * 1.3);
    u.lightOnClouds.value.copy(this.lightColor).lerp(C.set('#ffffff'), 0.35).multiplyScalar(at > -4 ? 0.35 + 0.65 * THREE.MathUtils.smoothstep(at, -4, 14) : 0.06);
    u.ground.value.set('#8a7d6b').multiplyScalar(0.06 + 0.55 * THREE.MathUtils.smoothstep(at, -6, 40) * (1 - now.grey * 0.5)).add(C.set('#ff9a4a').multiplyScalar(mix('lamps') * 0.07));

    // Haze takes the colour of the lower sky, warmed towards the sun.
    this.haze.copy(u.horizon.value).lerp(C.copy(u.glow.value), 0.16 * u.glowing.value * (1 - now.grey)).lerp(C.copy(u.zenith.value), 0.12);
    if (now.grey > 0) {
      const l = this.haze.r * 0.3 + this.haze.g * 0.5 + this.haze.b * 0.2;
      this.haze.lerp(C.setRGB(l * 0.95, l, l * 1.05), now.grey * 0.8);
    }
    u.haze.value.copy(this.haze);
    this.hazeScale = 1 / now.haze;

    // By night the moon stands in for the sun.
    const moonlit = at < -4;
    this.light.copy(moonlit ? MOON : this.sun);
    if (!moonlit) this.light.y = Math.max(this.light.y, 0.05);
    this.light.normalize();
    this.lightPower = mix('power') * now.dim + this.flash * 2.2;
    this.ambient = mix('ambient') * (1 + now.grey * 0.12) + this.flash * 0.6;
    this.exposure = mix('exposure') * (1 + now.grey * 0.12);
    this.rain = now.rain;
    // Dark weather brings the lights on early.
    const dusk = Math.max(0, now.early * (1 - THREE.MathUtils.smoothstep(at, 20, 60)));
    night.lit.value = Math.min(0.5, mix('lit') + dusk * 0.2) * this.awake();
    night.lamps.value = Math.min(1, mix('lamps') + dusk * 0.6);
    night.wet.value = now.wet;

    // Light from the sky is rebuilt when it has changed enough to matter.
    this.wait -= dt;
    const key = `${at.toFixed(at < 12 ? 1 : 0)}|${now.grey.toFixed(1)}|${now.cloud.toFixed(1)}`;
    if (key !== this.made && this.wait <= 0) {
      this.made = key;
      this.wait = 0.22;
      const flash = u.flash.value;
      u.flash.value = 0;
      const next = this.pmrem.fromScene(this.stage, 0, 1, 100);
      u.flash.value = flash;
      this.env?.dispose();
      this.env = next;
      scene.environment = next.texture;
    }
    scene.environmentIntensity = this.ambient;
  }

  /** People go to bed: fewer windows after ten, very few before dawn. */
  private awake() {
    const h = this.hour;
    if (h > 12) return 1 - 0.55 * THREE.MathUtils.smoothstep(h, 21.5, 24);
    return 0.16 + 0.5 * THREE.MathUtils.smoothstep(h, 4.3, 6) + (h < 1 ? 0.29 * (1 - h) : 0);
  }
}

const C = new THREE.Color();

/** The weather over Chennai right now (Open-Meteo, CC BY 4.0). Only asked for when the viewer chooses "Live". */
export async function liveWeather(): Promise<{ weather: Weather; text: string }> {
  const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=13.05&longitude=80.25&current=weather_code,temperature_2m,visibility');
  if (!r.ok) throw new Error(`weather ${r.status}`);
  const { weather_code: code, temperature_2m: temp, visibility } = (await r.json()).current as { weather_code: number; temperature_2m: number; visibility?: number };
  const weather: Weather = code >= 95 ? 'storm' : code >= 51 ? 'rain' : code >= 45 || (visibility ?? 1e5) < 5000 ? 'haze' : 'clear';
  return { weather, text: `${Math.round(temp)}°, ${{ clear: code > 1 ? 'some cloud' : 'clear', haze: 'hazy', rain: 'raining', storm: 'thunderstorm' }[weather]}` };
}
