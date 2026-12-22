import * as THREE from 'three';

/**
 * The finishing chain: the scene is drawn in linear HDR with a depth texture, then
 *   1. contact shading (ambient occlusion) at half size, from depth alone, with a depth-aware blur
 *   2. bloom: bright parts spread through a small pyramid of blurs
 *   3. one last pass: occlusion, bloom, speed blur towards the edges, filmic tone curve, grade, vignette, dither
 * Quality 0 skips 1 and 2 (weak phones), 1 has bloom, 2 has everything.
 */
export type Quality = 0 | 1 | 2;

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH = /* glsl */ `
  uniform highp sampler2D tDepth;
  uniform vec2 clip; // near, far
  float viewDepth(vec2 uv) {
    float d = textureLod(tDepth, uv, 0.0).r;
    return clip.x * clip.y / (clip.y - d * (clip.y - clip.x));
  }`;

const AO = /* glsl */ `
  varying vec2 vUv;
  uniform vec2 texel;
  uniform vec2 tanHalf; // tan of half the horizontal / vertical field of view
  ${DEPTH}
  vec3 viewPos(vec2 uv) { float z = viewDepth(uv); return vec3((uv * 2.0 - 1.0) * tanHalf * z, -z); }
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  void main() {
    vec3 p = viewPos(vUv);
    float fade = 1.0 - smoothstep(45.0, 90.0, -p.z);
    if (fade <= 0.0) { gl_FragColor = vec4(1.0); return; }
    // Normal from the smaller depth step on each side, so edges stay crisp.
    vec3 r = viewPos(vUv + vec2(texel.x, 0.0)) - p, l = p - viewPos(vUv - vec2(texel.x, 0.0));
    vec3 u = viewPos(vUv + vec2(0.0, texel.y)) - p, d = p - viewPos(vUv - vec2(0.0, texel.y));
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    float radius = 0.9;
    vec2 scale = radius / (tanHalf * -p.z) * 0.5;
    scale *= min(1.0, 0.16 / max(scale.x, scale.y));
    float turn = ign(gl_FragCoord.xy) * 6.2831853;
    float occ = 0.0;
    for (int i = 0; i < 12; i++) {
      float t = (float(i) + 0.5) / 12.0;
      float a = turn + float(i) * 2.3999632;
      vec3 v = viewPos(vUv + vec2(cos(a), sin(a)) * t * scale) - p;
      float dist = length(v);
      occ += max(dot(v / (dist + 1e-4), n) - 0.08, 0.0) * (1.0 - smoothstep(radius * 0.5, radius * 1.6, dist));
    }
    gl_FragColor = vec4(mix(1.0, pow(clamp(1.0 - occ / 12.0 * 2.1, 0.0, 1.0), 1.25), fade));
  }`;

const AO_BLUR = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tAO;
  uniform vec2 dir;
  ${DEPTH}
  void main() {
    float z = viewDepth(vUv);
    float sum = 0.0, w = 0.0;
    for (int i = -3; i <= 3; i++) {
      vec2 uv = vUv + dir * float(i);
      float k = exp(-float(i * i) * 0.14) * exp(-abs(viewDepth(uv) - z) * 6.0 / (0.4 + z * 0.06));
      sum += textureLod(tAO, uv, 0.0).r * k;
      w += k;
    }
    gl_FragColor = vec4(sum / w);
  }`;

const DOWN = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSrc;
  uniform vec2 texel;
  uniform float threshold;
  void main() {
    vec3 c = vec3(0.0);
    float w = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec3 s = min(textureLod(tSrc, vUv + vec2(x, y) * texel * 1.2, 0.0).rgb, vec3(24.0));
      float l = max(s.r, max(s.g, s.b));
      if (threshold > 0.0) s *= smoothstep(threshold, threshold * 2.5, l);
      float k = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0) / (threshold > 0.0 ? 1.0 + l : 1.0); // tame single hot pixels
      c += s * k;
      w += k;
    }
    gl_FragColor = vec4(c / w, 1.0);
  }`;

const UP = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tSrc;
  uniform vec2 texel;
  void main() {
    vec3 c = vec3(0.0);
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
      c += textureLod(tSrc, vUv + vec2(x, y) * texel, 0.0).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    gl_FragColor = vec4(c / 16.0 * 0.85, 1.0);
  }`;

const FINISH = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform sampler2D tAO;
  uniform sampler2D tBloom;
  uniform float useAO, useBloom, speed, aspect, exposure;
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  // Filmic curve with a long shoulder (the widely used ACES fit by Stephen Hill).
  vec3 film(vec3 c) {
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
    vec3 a = c * (c + 0.0245786) - 0.000090537, b = c * (0.983729 * c + 0.4329510) + 0.238081;
    return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * (a / b), 0.0, 1.0);
  }
  void main() {
    vec2 q = vUv - vec2(0.5, 0.46);
    float r = length(q * vec2(min(aspect, 1.6), 1.0));
    float n = ign(gl_FragCoord.xy);
    vec3 c;
    float streak = speed * smoothstep(0.22, 0.75, r) * 0.055;
    if (streak > 0.0008) {
      c = vec3(0.0);
      for (int i = 0; i < 8; i++) c += textureLod(tScene, vUv - q * streak * (float(i) + n) / 8.0, 0.0).rgb;
      c /= 8.0;
    } else c = textureLod(tScene, vUv, 0.0).rgb;
    if (useAO > 0.5) {
      float ao = textureLod(tAO, vUv, 0.0).r;
      c *= mix(vec3(1.0), vec3(ao) + (1.0 - ao) * vec3(0.10, 0.07, 0.05), 0.85);
    }
    if (useBloom > 0.5) c += textureLod(tBloom, vUv, 0.0).rgb * 0.07;
    c = film(c * exposure);
    // Grade: warm lights, slightly cool shadows, a touch more colour.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.1);
    c *= mix(vec3(0.97, 0.995, 1.035), vec3(1.025, 1.0, 0.965), smoothstep(0.1, 0.75, l));
    c *= 1.0 - 0.24 * smoothstep(0.42, 1.05, r);
    c = mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    gl_FragColor = vec4(c + (n - 0.5) / 255.0, 1.0);
  }`;

const LEVELS = 5;

export class Post {
  quality: Quality;
  /** 0..1: edge blur when moving fast. */
  speed = 0;
  exposure = 1;
  private scene: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget[];
  private mips: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private stage = new THREE.Scene();
  private clip = { value: new THREE.Vector2() };
  private depth: { value: THREE.Texture | null };
  private mAO: THREE.ShaderMaterial;
  private mBlur: THREE.ShaderMaterial;
  private mDown: THREE.ShaderMaterial;
  private mUp: THREE.ShaderMaterial;
  private mFinish: THREE.ShaderMaterial;

  constructor(
    private renderer: THREE.WebGLRenderer,
    quality: Quality,
    samples: number,
  ) {
    this.quality = quality;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    this.depth = { value: this.scene.depthTexture };
    const small = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: false });
    this.ao = [small(), small()];
    for (let i = 0; i < LEVELS; i++) this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    const make = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, more: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...more });
    const v2 = () => ({ value: new THREE.Vector2() });
    this.mAO = make(AO, { tDepth: this.depth, clip: this.clip, texel: v2(), tanHalf: v2() });
    this.mBlur = make(AO_BLUR, { tDepth: this.depth, clip: this.clip, tAO: { value: null }, dir: v2() });
    this.mDown = make(DOWN, { tSrc: { value: null }, texel: v2(), threshold: { value: 0 } });
    this.mUp = make(UP, { tSrc: { value: null }, texel: v2() }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mFinish = make(FINISH, {
      tScene: { value: this.scene.texture }, tAO: { value: this.ao[0].texture }, tBloom: { value: this.mips[0].texture },
      useAO: { value: 0 }, useBloom: { value: 0 }, speed: { value: 0 }, aspect: { value: 1 }, exposure: { value: 1 },
    });
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  /** Call after the renderer's size or pixel ratio changes. */
  resize() {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.scene.setSize(s.x, s.y);
    const half = (v: number, n: number) => Math.max(2, Math.round(v / 2 ** n));
    for (const t of this.ao) t.setSize(half(s.x, 1), half(s.y, 1));
    this.mips.forEach((t, i) => t.setSize(half(s.x, i + 1), half(s.y, i + 1)));
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.stage, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);

    const auto = r.autoClear;
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    this.clip.value.set(camera.near, camera.far);
    if (this.quality >= 2) {
      const [a, b] = this.ao;
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      this.mAO.uniforms.tanHalf.value.set(tan * camera.aspect, tan);
      this.mAO.uniforms.texel.value.set(1 / a.width, 1 / a.height);
      this.pass(this.mAO, a);
      this.mBlur.uniforms.tAO.value = a.texture;
      this.mBlur.uniforms.dir.value.set(1 / a.width, 0);
      this.pass(this.mBlur, b);
      this.mBlur.uniforms.tAO.value = b.texture;
      this.mBlur.uniforms.dir.value.set(0, 1 / a.height);
      this.pass(this.mBlur, a);
    }
    if (this.quality >= 1) {
      let src: THREE.WebGLRenderTarget = this.scene;
      this.mips.forEach((dst, i) => {
        this.mDown.uniforms.tSrc.value = src.texture;
        this.mDown.uniforms.texel.value.set(1 / src.width, 1 / src.height);
        this.mDown.uniforms.threshold.value = i ? 0 : 1.1;
        this.pass(this.mDown, dst);
        src = dst;
      });
      for (let i = LEVELS - 1; i > 0; i--) {
        this.mUp.uniforms.tSrc.value = this.mips[i].texture;
        this.mUp.uniforms.texel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
        this.pass(this.mUp, this.mips[i - 1]);
      }
    }
    const u = this.mFinish.uniforms;
    u.useAO.value = this.quality >= 2 ? 1 : 0;
    u.useBloom.value = this.quality >= 1 ? 1 : 0;
    u.speed.value = this.speed;
    u.aspect.value = camera.aspect;
    u.exposure.value = this.exposure;
    this.pass(this.mFinish, null);
    r.autoClear = auto;
    r.shadowMap.autoUpdate = shadows;
  }
}

/**
 * Keeps motion smooth on any machine: watches real frame times and trades resolution, then
 * effects, for speed. Climbs back up slowly, and stops climbing after it has had to back off twice.
 */
export class Pacer {
  scale = 1;
  private times: number[] = [];
  private hold = 2;
  private backoffs = 0;

  constructor(
    private post: Post,
    private apply: (scale: number) => void,
    private readonly minScale = 0.6,
    private readonly target = 1000 / 58,
  ) {}

  tick(ms: number) {
    if (ms > 250) return; // tab was in the background
    this.times.push(ms);
    if (this.times.length < 50) return;
    const sorted = this.times.sort((a, b) => a - b);
    const typical = sorted[25];
    this.times = [];
    if (this.hold > 0) {
      this.hold--;
      return;
    }
    if (typical > this.target * 1.22) {
      if (this.scale > this.minScale) this.scale = Math.max(this.minScale, this.scale * Math.max(0.75, Math.sqrt(this.target / typical)));
      else if (this.post.quality > 0) this.post.quality = (this.post.quality - 1) as Quality;
      else return;
      this.backoffs++;
      this.hold = 1;
      this.apply(this.scale);
    } else if (typical < this.target * 1.04 && this.scale < 1 && this.backoffs < 3) {
      this.scale = Math.min(1, this.scale * 1.08);
      this.hold = 4;
      this.apply(this.scale);
    }
  }
}
