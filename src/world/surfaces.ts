import * as THREE from 'three';

/**
 * Scanned surfaces (CC0, see CREDITS.md), laid over the procedural geometry in world space.
 *
 * Buildings, roads and ground are merged meshes with vertex colours, so instead of UVs each
 * fragment projects its position onto the plane its face points along. The scans are levelled to
 * a known average, so the vertex colour still decides the hue and the scan adds grain, relief
 * and roughness.
 */
const NAMES = ['asphalt', 'plaster', 'concrete', 'bark', 'grass', 'sand'] as const;
export type SurfaceName = (typeof NAMES)[number];

const base = `${import.meta.env.BASE_URL}textures/`;

export class Surfaces {
  readonly color = {} as Record<SurfaceName, THREE.Texture>;
  readonly relief = {} as Record<SurfaceName, THREE.Texture>;
  readonly leaves: THREE.Texture;
  readonly sky: THREE.Texture;
  readonly ready: Promise<void>;

  constructor(anisotropy: number) {
    const manager = new THREE.LoadingManager();
    const loader = new THREE.TextureLoader(manager);
    this.ready = new Promise((resolve, reject) => {
      manager.onLoad = () => resolve();
      manager.onError = (url) => reject(new Error(`Texture failed to load: ${url}`));
    });
    this.ready.catch(() => {}); // surfaced where it is awaited
    const load = (file: string, srgb: boolean) => {
      const t = loader.load(base + file);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = anisotropy;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    for (const n of NAMES) {
      this.color[n] = load(`${n}.webp`, true);
      this.relief[n] = load(`${n}-n.webp`, false);
    }
    this.leaves = load('leaves.webp', true);
    this.sky = load('sky.webp', true);
    this.sky.wrapT = THREE.ClampToEdgeWrapping;
    this.sky.generateMipmaps = false;
    this.sky.minFilter = THREE.LinearFilter;
  }
}

export interface SurfaceOptions {
  /** Metres covered by one repeat of the scan. */
  tile: number;
  /** 0..1: how strongly the scan's light and dark show. */
  grain?: number;
  /** Strength of the relief. */
  bump?: number;
  /** 0..1: rain streaks, splash-back near the ground and blotches, for walls. */
  grime?: number;
  /** Mixes in a second, larger and turned copy so repeats don't line up into a pattern. */
  breakup?: boolean;
  /** Cuts the scan into square tiles of this many metres, each a little different. */
  slabs?: number;
  /** Vertex colour only where the map's alpha (paint mask) says wall; windows stay smooth. */
  masked?: boolean;
}

const NOISE = /* glsl */ `
  float sHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float sNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x), mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y);
  }`;

/** Lays a scanned surface over a material whose geometry is in world space. */
export function surfaced<T extends THREE.MeshStandardMaterial>(mat: T, s: Surfaces, name: SurfaceName, o: SurfaceOptions): T {
  const { tile, grain = 0.8, bump = 1, grime = 0, breakup = false, masked = false, slabs = 0 } = o;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.sColor = { value: s.color[name] };
    shader.uniforms.sRelief = { value: s.relief[name] };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 sP;\nvarying vec3 sN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nsP = position;\nsN = normal;');
    const f = (n: number) => n.toFixed(4);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 sP;\nvarying vec3 sN;\nuniform sampler2D sColor;\nuniform sampler2D sRelief;\n${NOISE}`)
      .replace(masked ? '#include <color_fragment>' : '\u0000', '')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float sMask = 1.0;
        ${masked
          ? `vec4 texel = texture2D(map, vMapUv);
             sMask = texel.a;
             diffuseColor.rgb *= texel.rgb * mix(vec3(1.0), vColor.rgb, sMask);`
          : '#include <map_fragment>'}
        vec3 sA = abs(sN);
        vec3 sT, sB;
        if (sA.y > sA.x && sA.y > sA.z) { sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 0.0, -sign(sN.y)); }
        else if (sA.x > sA.z) { sT = vec3(0.0, 0.0, -sign(sN.x)); sB = vec3(0.0, 1.0, 0.0); }
        else { sT = vec3(sign(sN.z), 0.0, 0.0); sB = vec3(0.0, 1.0, 0.0); }
        vec2 sM = vec2(dot(sP, sT), dot(sP, sB));
        vec2 sUV = sM / ${f(tile)};
        ${slabs
          ? `vec2 slab = floor(sM / ${f(slabs)});
             float slabId = sHash(slab + 0.5);
             sUV += slabId * vec2(7.3, 3.1);
             vec2 gDx = dFdx(sM / ${f(tile)}), gDy = dFdy(sM / ${f(tile)});
             vec3 sC = textureGrad(sColor, sUV, gDx, gDy).rgb * 2.5;
             vec3 sR = textureGrad(sRelief, sUV, gDx, gDy).rgb;`
          : `vec3 sC = texture2D(sColor, sUV).rgb * 2.5;
             vec3 sR = texture2D(sRelief, sUV).rgb;`}
        ${breakup
          ? `vec2 sUV2 = mat2(0.79, 0.61, -0.61, 0.79) * sUV * 0.43 + 0.37;
             float sK = smoothstep(0.3, 0.7, sNoise(sM * 0.23));
             sC = mix(sC, texture2D(sColor, sUV2).rgb * 2.5, sK * 0.75);
             sR = mix(sR, texture2D(sRelief, sUV2).rgb, sK * 0.6);
             sC *= 0.86 + 0.28 * sNoise(sM * 0.11 + 7.0);`
          : ''}
        diffuseColor.rgb *= mix(vec3(1.0), sC, ${f(grain)} * mix(0.15, 1.0, sMask));
        ${slabs
          ? `vec2 sF = fract(sM / ${f(slabs)});
             vec2 sE = min(sF, 1.0 - sF) * ${f(slabs)};
             float sW = max(length(dFdx(sM)), length(dFdy(sM)));
             float joint = (1.0 - smoothstep(0.004, 0.012 + sW, min(sE.x, sE.y))) * min(1.0, 0.02 / (sW + 0.001));
             float wear = sNoise(sM * 0.35);
             diffuseColor.rgb *= (0.84 + 0.24 * slabId) * (0.8 + 0.3 * wear) * (1.0 - 0.6 * joint);
             sR.xy += (vec2(sHash(slab + 3.1), sHash(slab + 8.7)) - 0.5) * 0.045;`
          : ''}
        ${grime > 0
          ? `if (sA.y < 0.6) {
               float streak = sNoise(vec2(sM.x * 2.7, sM.y * 0.22)) * sNoise(vec2(sM.x * 0.6 + 9.0, sM.y * 0.35));
               float blot = sNoise(sM * 0.45 + 3.0);
               float splash = smoothstep(1.5, 0.25, sP.y) * (0.45 + 0.55 * sNoise(vec2(sM.x * 1.6, 2.0)));
               float dirt = clamp(streak * 0.75 + blot * 0.22 + splash * 0.6 - 0.12, 0.0, 1.0) * ${f(grime)} * mix(0.35, 1.0, sMask);
               diffuseColor.rgb *= mix(vec3(1.0), vec3(0.46, 0.41, 0.35), dirt);
             } else {
               diffuseColor.rgb *= 1.0 - ${f(grime)} * 0.35 * sNoise(sM * 0.7);
             }`
          : ''}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, clamp(sR.b * 1.05, 0.05, 1.0), 0.7 * sMask);')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 sD = (sR.xy * 2.0 - 1.0) * ${f(bump)} * sMask;
          normal = normalize(normal + (viewMatrix * vec4(sT * sD.x + sB * sD.y, 0.0)).xyz);
        }`,
      );
  };
  mat.customProgramCacheKey = () => `surface-${name}-${JSON.stringify(o)}`;
  return mat;
}
