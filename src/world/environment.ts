import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { COLORS } from '../config';
import type { MapMeta } from './geo';

/** Direction towards the sun: mid-morning over the Bay of Bengal. */
export const SUN_OFFSET = new THREE.Vector3(70, 86, 35);
/** Where the sun sits in the sky photo, as a fraction of its width. */
const SKY_SUN_U = 0.595;

/** Photographic sky dome (CC0, Poly Haven), turned so its sun is where our light comes from. */
export function createSky(texture: THREE.Texture): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      map: { value: texture },
      haze: { value: new THREE.Color(COLORS.fog) },
      turn: { value: SKY_SUN_U - Math.atan2(SUN_OFFSET.z, SUN_OFFSET.x) / (Math.PI * 2) },
      sun: { value: SUN_OFFSET.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 haze;
      uniform vec3 sun;
      uniform float turn;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float u = atan(d.z, d.x) / 6.2831853 + turn;
        // The photo covers the zenith (v=1) to just under the horizon.
        float el = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
        float v = (el + 0.015625) / 0.515625;
        // Gradients would jump where atan wraps around; the texture has no mips, so level 0 is fine.
        vec3 c = textureLod(map, vec2(u, max(v, 0.002)), 0.0).rgb * 1.25;
        float low = exp(-max(d.y, 0.0) * 9.0);
        c = mix(c, haze, low * 0.85);
        float s = max(dot(d, sun), 0.0);
        c += vec3(1.0, 0.9, 0.7) * (pow(s, 900.0) * 14.0 + pow(s, 24.0) * 0.18);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 16), mat);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

/** Image-based light from the same sky, for every material in the scene. */
export async function skyLight(renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
  const hdr = await new HDRLoader().loadAsync(`${import.meta.env.BASE_URL}textures/sky-env.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();
  pmrem.dispose();
  return env;
}

/** Turn of the light map that puts its sun where SUN_OFFSET points (three.js samples u from atan(z, x) / 2pi + 0.5). */
export const SKY_TURN = Math.PI * 2 * (SKY_SUN_U - 0.5) - Math.atan2(SUN_OFFSET.z, SUN_OFFSET.x);

/**
 * Coastal haze: thickens smoothly with distance instead of three's straight ramp, so buildings
 * fade like real ones. Uses the scene's Fog near (clear distance) and far (distance scale).
 */
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float hazeD = max(vFogDepth - fogNear, 0.0) / fogFar;
  float fogFactor = 1.0 - exp(-hazeD * (1.0 + hazeD));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;

export function createLights(scene: THREE.Scene, mapSize = 2048) {
  const sun = new THREE.DirectionalLight('#FFE9C8', 4.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  const s = sun.shadow.camera;
  s.left = s.bottom = -70;
  s.right = s.top = 70;
  s.near = 1;
  s.far = 260;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  /** Offset of the sun from whatever it is centred on: morning sun over the Bay of Bengal. */
  const offset = SUN_OFFSET;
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

/** Shared by the sea's vertex waves and its shading. */
const WAVES = /* glsl */ `
  uniform float uTime;
  uniform highp sampler2D uCoast;
  uniform vec3 uCoastAt; // first z, step, count
  /** Where the sea begins at this latitude: the real shoreline. */
  float coast(float z) {
    float t = clamp((z - uCoastAt.x) / uCoastAt.y, 0.0, uCoastAt.z - 1.001);
    int i = int(t);
    return mix(texelFetch(uCoast, ivec2(i, 0), 0).r, texelFetch(uCoast, ivec2(i + 1, 0), 0).r, fract(t));
  }
  // Long swells rolling in from the east, flattening as they reach the sand. Returns height and slope.
  vec3 swell(vec2 p) {
    float calm = smoothstep(-9.0, 65.0, p.x - coast(p.y));
    vec3 r = vec3(0.0);
    vec4 w[4];
    w[0] = vec4(0.085, 0.018, 0.75, 0.26);
    w[1] = vec4(0.14, -0.06, 1.05, 0.12);
    w[2] = vec4(0.05, 0.11, 0.7, 0.12);
    w[3] = vec4(0.33, 0.12, 1.7, 0.045);
    for (int i = 0; i < 4; i++) {
      float a = dot(w[i].xy, p) + uTime * w[i].z;
      r.x += sin(a) * w[i].w;
      r.yz += cos(a) * w[i].w * w[i].xy;
    }
    return r * (0.2 + 0.8 * calm);
  }`;

/** Bay of Bengal: swells in the vertex shader, ripples, shallows and foam in the fragment shader. */
export class Sea {
  readonly group = new THREE.Group();
  private time = { value: 0 };

  private sea: THREE.Mesh;

  constructor(private coast: MapMeta['coast']) {
    // Fine near the shore in front of the viewer, coarse towards the horizon.
    const geo = new THREE.PlaneGeometry(2, 2, 170, 170).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const bend = (t: number, small: number, big: number) => Math.sign(t) * (Math.abs(t) * small + Math.abs(t) ** 3 * big);
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, bend(pos.getX(i), 260, pos.getX(i) < 0 ? 900 : 4200), 0, bend(pos.getZ(i), 300, 5200));
    const line = new THREE.DataTexture(new Float32Array(coast.x), coast.x.length, 1, THREE.RedFormat, THREE.FloatType);
    line.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({ color: '#0d4a55', roughness: 0.12, metalness: 0.0, transparent: true, envMapIntensity: 1.15 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.time;
      shader.uniforms.uCoast = { value: line };
      shader.uniforms.uCoastAt = { value: new THREE.Vector3(coast.z0, coast.step, coast.x.length) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vSea;\n${WAVES}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = position;\nvSea = (modelMatrix * vec4(position, 1.0)).xyz;\nfloat lift = swell(vSea.xz).x;\ntransformed.y += lift;\nvSea.y += lift;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          varying vec3 vSea;
          ${WAVES}
          float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float vn(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
          }
          float fbm(vec2 p) { return vn(p) * 0.55 + vn(p * 2.1 + 3.7) * 0.3 + vn(p * 4.3 + 9.1) * 0.15; }
          float foam;`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          float off = vSea.x - coast(vSea.z);
          // The water's edge slides up and down the sand, uneven along the beach.
          float edge = sin(uTime * 0.45 + sin(vSea.z * 0.03) * 1.6) * 2.4 + (fbm(vec2(vSea.z * 0.16, uTime * 0.05)) - 0.5) * 5.0;
          float d = off - edge;
          if (d < 0.0) discard;
          float lace = fbm(vec2(vSea.x * 0.9 + uTime * 0.25, vSea.z * 0.7));
          foam = smoothstep(2.2, 0.0, d) * smoothstep(0.25, 0.5, lace + 0.25);
          // Two lines of breakers rolling in.
          for (int i = 0; i < 2; i++) {
            float t = fract(uTime * 0.045 + float(i) * 0.5 + vn(vec2(vSea.z * 0.018, float(i) * 7.0)) * 0.35);
            float front = mix(34.0, 1.0, t);
            float k = (d - front) / 3.2;
            foam += smoothstep(-0.12, 0.05, k) * smoothstep(1.0, 0.1, k) * smoothstep(0.35, 0.62, lace) * smoothstep(0.0, 0.25, t) * 0.9;
          }
          foam = clamp(foam, 0.0, 1.0);
          float deep = smoothstep(0.0, 55.0, d);
          diffuseColor.rgb = mix(vec3(0.16, 0.32, 0.29), diffuseColor.rgb, sqrt(deep));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.88), foam);
          diffuseColor.a = mix(mix(0.45, 0.97, smoothstep(0.0, 14.0, d)), 0.95, foam);`,
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, foam);')
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          {
            vec3 sw = swell(vSea.xz);
            float near = exp(-length(vViewPosition) * 0.012);
            vec2 q = vSea.xz * 0.8 + vec2(uTime * 0.5, uTime * 0.13), e = vec2(0.12, 0.0);
            float n0 = fbm(q);
            vec2 rip = vec2(fbm(q + e.xy) - n0, fbm(q + e.yx) - n0) / e.x;
            normal = normalize((viewMatrix * vec4(-sw.y - rip.x * (0.05 + 0.2 * near), 1.0, -sw.z - rip.y * (0.05 + 0.2 * near), 0.0)).xyz);
          }`,
        );
    };
    const sea = (this.sea = new THREE.Mesh(geo, mat));
    sea.receiveShadow = true;
    sea.name = 'sea';
    sea.renderOrder = 1;
    sea.frustumCulled = false;
    this.group.add(sea);
  }

  update(t: number, x: number, z: number) {
    this.time.value = t;
    // The mesh follows the viewer along the coast; the waves stay put in the world.
    const c = this.coast;
    const i = Math.min(c.x.length - 1, Math.max(0, Math.round((z - c.z0) / c.step)));
    this.sea.position.set(Math.round(c.x[i] / 8) * 8 + 40, 0, Math.round(z / 8) * 8);
    this.sea.visible = c.x[i] - x < 2600;
  }
}
