import * as THREE from 'three';

const BOX = new THREE.Vector3(44, 26, 44);

/** Falling rain around the camera: streaks that wrap in a box, all in the vertex shader. */
export class Rain {
  readonly mesh: THREE.LineSegments;
  private u = { time: { value: 0 }, eye: { value: new THREE.Vector3() }, amount: { value: 0 }, tone: { value: new THREE.Color() } };

  constructor(drops: number) {
    const g = new THREE.BufferGeometry();
    const seed = new Float32Array(drops * 2 * 4);
    for (let i = 0; i < drops; i++) {
      const s = [Math.random(), Math.random(), Math.random(), i / drops];
      seed.set([...s], i * 8);
      seed.set([s[0], s[1], s[2], -(i / drops) - 1e-4], i * 8 + 4);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(drops * 6), 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, uniforms: this.u,
      vertexShader: /* glsl */ `
        attribute vec4 seed;
        uniform float time, amount;
        uniform vec3 eye;
        varying float vFade;
        void main() {
          vec3 box = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});
          vec3 fall = vec3(1.6, -10.5 - 3.0 * seed.x, 0.9);
          vec3 p = mod(seed.xyz * box + fall * time - eye, box) - box * 0.5 + eye;
          float tail = step(seed.w, 0.0);
          p -= fall * 0.034 * tail;
          vFade = step(abs(seed.w), amount) * (1.0 - tail * 0.9) * step(0.02, p.y) * smoothstep(23.0, 9.0, length(p.xz - eye.xz));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 tone;
        varying float vFade;
        void main() { if (vFade < 0.01) discard; gl_FragColor = vec4(tone, vFade * 0.34); }`,
    });
    this.mesh = new THREE.LineSegments(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'rain';
  }

  update(dt: number, camera: THREE.Camera, amount: number, haze: THREE.Color, sheltered: boolean) {
    this.mesh.visible = amount > 0.02 && !sheltered;
    this.u.time.value += dt;
    this.u.eye.value.copy(camera.position);
    this.u.amount.value = amount;
    this.u.tone.value.copy(haze).multiplyScalar(1.7).addScalar(0.1);
  }
}

/** Light of the street lamps on the ground around the viewer, drawn from above into a small texture that ground and walls read. */
export class LampMap {
  readonly size = 320;
  readonly texture: THREE.CanvasTexture;
  private c: CanvasRenderingContext2D;
  private stamp: HTMLCanvasElement;
  constructor() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    this.c = c.getContext('2d', { willReadFrequently: false })!;
    this.texture = new THREE.CanvasTexture(c);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    // One lamp seen from above: about 15 m of reach.
    this.stamp = document.createElement('canvas');
    this.stamp.width = this.stamp.height = 48;
    const s = this.stamp.getContext('2d')!;
    const g = s.createRadialGradient(24, 24, 0, 24, 24, 24);
    for (const [t, a] of [[0, 0.95], [0.14, 0.8], [0.3, 0.45], [0.55, 0.15], [0.8, 0.035], [1, 0]]) g.addColorStop(t, `rgba(255,255,255,${a})`);
    s.fillStyle = g;
    s.fillRect(0, 0, 48, 48);
  }

  /** Redraws for lamps (x, z) around a point. Returns the corner of the area covered. */
  draw(x: number, z: number, lamps: Iterable<{ x: number; z: number }>) {
    const k = 256 / this.size;
    const [x0, z0] = [Math.round((x - this.size / 2) * k) / k, Math.round((z - this.size / 2) * k) / k];
    this.c.globalCompositeOperation = 'source-over';
    this.c.fillStyle = '#000';
    this.c.fillRect(0, 0, 256, 256);
    this.c.globalCompositeOperation = 'lighter';
    for (const l of lamps) this.c.drawImage(this.stamp, (l.x - x0) * k - 14, (l.z - z0) * k - 14, 28, 28);
    this.texture.needsUpdate = true;
    return { x: x0, z: z0 };
  }
}
