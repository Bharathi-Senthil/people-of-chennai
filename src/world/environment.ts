import * as THREE from 'three';
import { BEACH_HALF_Z, COLORS, WATERLINE_X } from '../config';

/** Gradient sky dome: warm coastal haze at the horizon, blue overhead. */
export function createSky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(1400, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(COLORS.skyTop) },
      horizon: { value: new THREE.Color(COLORS.skyHorizon) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 top;
      uniform vec3 horizon;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 c = mix(horizon, top, pow(h, 0.55));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  return sky;
}

export function createLights(scene: THREE.Scene, mapSize = 2048) {
  const hemi = new THREE.HemisphereLight('#DCEBFF', '#D9B98A', 2.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#FFF0D4', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  const s = sun.shadow.camera;
  s.left = s.bottom = -60;
  s.right = s.top = 60;
  s.near = 1;
  s.far = 260;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  /** Offset of the sun from whatever it is centred on: morning sun over the Bay of Bengal. */
  const offset = new THREE.Vector3(70, 95, 35);
  // The shadow camera follows the player. Moving it by fractions of a shadow-map texel
  // makes every shadow edge crawl ("shadow swimming"), so snap it to the texel grid
  // in the light's own frame.
  const texel = (s.right - s.left) / sun.shadow.mapSize.x;
  const lightToWorld = new THREE.Matrix4().lookAt(offset, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  const worldToLight = lightToWorld.clone().invert();
  const snapped = new THREE.Vector3();
  return {
    sun,
    follow(target: THREE.Vector3) {
      snapped.copy(target).applyMatrix4(worldToLight);
      snapped.x = Math.round(snapped.x / texel) * texel;
      snapped.y = Math.round(snapped.y / texel) * texel;
      snapped.applyMatrix4(lightToWorld);
      sun.position.copy(snapped).add(offset);
      sun.target.position.copy(snapped);
    },
  };
}

/** Bay of Bengal: a flat-shaded plane with CPU waves and a foam line that washes up the sand. */
export class Sea {
  readonly group = new THREE.Group();
  private geo: THREE.PlaneGeometry;
  private base: Float32Array;
  private foam: THREE.Mesh;

  constructor() {
    const w = 700;
    const d = BEACH_HALF_Z * 2 + 600;
    this.geo = new THREE.PlaneGeometry(w, d, 70, 110).rotateX(-Math.PI / 2);
    this.geo.translate(WATERLINE_X - 30 + w / 2, 0, 0);
    this.base = Float32Array.from(this.geo.attributes.position.array as Float32Array);
    const sea = new THREE.Mesh(
      this.geo,
      new THREE.MeshStandardMaterial({ color: COLORS.sea, roughness: 0.28, metalness: 0.05, flatShading: true, transparent: true, opacity: 0.9 }),
    );
    sea.receiveShadow = true;
    sea.name = 'sea';

    this.foam = new THREE.Mesh(
      new THREE.PlaneGeometry(3, BEACH_HALF_Z * 2).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.7, depthWrite: false }),
    );
    this.foam.position.set(WATERLINE_X - 5, 0.06, 0);
    // Both are transparent: fix the draw order so they don't swap (and pop) as the camera moves.
    sea.renderOrder = 1;
    this.foam.renderOrder = 2;
    this.group.add(sea, this.foam);
  }

  update(t: number) {
    const pos = this.geo.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < pos.count; i++) {
      const x = this.base[i * 3];
      const z = this.base[i * 3 + 2];
      arr[i * 3 + 1] = Math.sin(x * 0.07 - t * 1.1) * 0.28 + Math.sin(z * 0.09 + t * 0.8) * 0.18 + Math.sin((x + z) * 0.21 + t * 1.7) * 0.06;
    }
    pos.needsUpdate = true;
    const wash = Math.sin(t * 0.55);
    this.foam.position.x = WATERLINE_X - 5.5 + wash * 2.5;
    (this.foam.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.3 * Math.max(0, -wash);
  }
}
