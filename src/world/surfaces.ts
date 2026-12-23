import * as THREE from 'three';
import { night } from '../core/night';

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
  /** Facades: a texture array of wall types. Its alpha is a paint mask (wall takes the vertex colour, windows keep theirs); the vertex alpha picks the layer. */
  styles?: THREE.DataArrayTexture;
  /** 0..1: how much of the satellite's ground colour shows. */
  earth?: number;
  /** Open ground between houses: patches of cement and pavers, as many as the vertex alpha says the place is built up. */
  yards?: boolean;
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
  const { tile, grain = 0.8, bump = 1, grime = 0, breakup = false, slabs = 0, styles, earth = 0, yards = false } = o;
  const masked = !!styles;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.sColor = { value: s.color[name] };
    shader.uniforms.sRelief = { value: s.relief[name] };
    if (styles) shader.uniforms.sStyles = { value: styles };
    Object.assign(shader.uniforms, { uLit: night.lit, uLamps: night.lamps, uWet: night.wet, uLampMap: night.lampMap, uLampAt: night.lampAt, uEarth: night.earth, uEarthAt: night.earthAt });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 sP;\nvarying vec3 sN;${masked ? '\nvarying vec2 sFace;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nsP = position;\nsN = normal;${masked ? '\nsFace = uv;' : ''}`);
    const f = (n: number) => n.toFixed(4);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 sP;\nvarying vec3 sN;\nuniform sampler2D sColor;\nuniform sampler2D sRelief;\n${masked ? 'varying vec2 sFace;\nuniform mediump sampler2DArray sStyles;\n' : ''}uniform float uLit, uLamps, uWet;\nuniform sampler2D uLampMap, uEarth;\nuniform vec3 uLampAt;\nuniform vec4 uEarthAt;\nvec3 sGlow = vec3(0.0);\nfloat sWet = 0.0;\n${NOISE}`)
      .replace(masked ? '#include <color_fragment>' : '\u0000', '')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float sMask = 1.0;
        ${masked
          ? `#ifdef USE_COLOR_ALPHA
               float kind = floor(vColor.a * 255.0 + 0.5);
             #else
               float kind = 0.0;
             #endif
             vec4 texel = texture(sStyles, vec3(sFace, kind));
             sMask = texel.a;
             // After dark some rooms have a light on: warm bulbs, white tubes, the odd blue television.
             vec2 room = floor(vec2(sFace.x * 4.0, sFace.y));
             float pick = sHash(room * 0.71 + 2.3);
             float on = step(1.0 - uLit, pick) * (1.0 - smoothstep(0.35, 0.65, sMask));
             float tint = sHash(room * 1.3 + 7.9);
             vec3 bulb = tint < 0.5 ? vec3(1.0, 0.66, 0.32) : tint < 0.92 ? vec3(0.86, 0.94, 1.0) : vec3(0.42, 0.58, 1.0);
             sGlow += on * bulb * (0.35 + 0.75 * sHash(room + 11.0)) * (0.35 + texel.rgb * 1.6);
             diffuseColor.rgb *= texel.rgb * mix(vec3(1.0), vColor.rgb, sMask);`
          : '#include <map_fragment>'}
        vec3 sA = abs(sN);
        vec3 sT, sB;
        if (sA.y > sA.x && sA.y > sA.z) { sT = vec3(1.0, 0.0, 0.0); sB = vec3(0.0, 0.0, -sign(sN.y)); }
        else { sT = normalize(vec3(sN.z, 0.0, -sN.x) + vec3(1e-5, 0.0, 0.0)); sB = vec3(0.0, 1.0, 0.0); } // walls at any angle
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
        ${earth
          ? `{
               // The land's own colour from above; the scan keeps the grain.
               vec3 land = texture2D(uEarth, (sP.xz - uEarthAt.xy) / uEarthAt.zw).rgb * 1.55 + 0.05;
               diffuseColor.rgb = mix(diffuseColor.rgb, land, ${f(earth)});
             }`
          : ''}
        diffuseColor.rgb *= mix(vec3(1.0), sC, ${f(grain)} * mix(0.15, 1.0, sMask));
        ${yards
          ? `{
               #ifdef USE_COLOR_ALPHA
                 float lived = vColor.a;
               #else
                 float lived = 0.0;
               #endif
               float patchy = sNoise(sM * 0.115 + 4.0) * 0.72 + sNoise(sM * 0.55) * 0.28;
               float laid = smoothstep(0.0, 0.05, patchy - mix(1.0, 0.36, lived));
               vec2 sq = sM / 1.5;
               vec2 pour = floor(sq);
               vec2 e = min(fract(sq), 1.0 - fract(sq));
               float wide = max(length(dFdx(sq)), length(dFdy(sq)));
               float gapLine = (1.0 - smoothstep(0.004, 0.012 + wide, min(e.x, e.y))) * min(1.0, 0.02 / (wide + 0.001));
               float tone = 0.86 + 0.2 * sHash(pour) + 0.16 * (sNoise(sM * 1.7) - 0.5);
               vec3 cement = mix(vec3(0.345, 0.325, 0.285), vec3(0.31, 0.245, 0.195), step(0.82, sHash(floor(sM * 0.07)))) * tone * (1.0 - 0.5 * gapLine);
               float stain = smoothstep(0.55, 0.8, sNoise(sM * 0.4 + 20.0));
               cement *= 1.0 - 0.28 * stain;
               // The vertex colour is multiplied in afterwards.
               diffuseColor.rgb = mix(diffuseColor.rgb * 1.45, cement * mix(vec3(1.0), sC, 0.25) / max(vColor.rgb, vec3(0.05)), laid);
               sR.xy = mix(sR.xy, vec2(0.5), laid * 0.8);
               // Weeds along the edge of the cement.
               float green = smoothstep(0.45, 0.9, sNoise(sM * 5.0 + 40.0) * 0.55 + sNoise(sM * 0.8 + 9.0) * 0.6) * (1.0 - laid) * smoothstep(0.42, 0.75, sNoise(sM * 0.13 + 60.0));
               diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.17, 0.07) * (0.6 + sC * 0.5), green * 0.6);
             }`
          : ''}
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
          : ''}
        // Rain darkens everything and lies in the hollows of level ground.
        if (uWet > 0.0) {
          float level = smoothstep(0.7, 0.95, sN.y / max(length(sN), 1e-4));
          float pool = smoothstep(0.42, 0.62, sNoise(sP.xz * 0.21) * 0.7 + sNoise(sP.xz * 0.9) * 0.3);
          sWet = uWet * level * (0.45 + 0.55 * pool) * step(sP.y, 1.0);
          diffuseColor.rgb *= 1.0 - uWet * mix(0.22, 0.48, level) * sMask;
        }
        if (uLamps > 0.0) {
          vec2 q = (sP.xz - uLampAt.xy) / uLampAt.z;
          if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0)))) {
            float pool = texture2D(uLampMap, q).r * exp(-max(sP.y, 0.0) * 0.16);
            sGlow += diffuseColor.rgb * vec3(1.0, 0.74, 0.44) * pool * uLamps * 0.7;
            if (sWet > 0.01) {
              // Long reflections of the lamps on wet asphalt.
              vec2 away = normalize(sP.xz - cameraPosition.xz) / uLampAt.z;
              float streak = 0.0;
              for (int i = 1; i <= 5; i++) streak += pow(texture2D(uLampMap, q + away * float(i) * 3.2).r, 2.0);
              sGlow += vec3(1.0, 0.8, 0.52) * streak * 0.075 * sWet * uLamps;
            }
          }
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, clamp(sR.b * 1.05, 0.05, 1.0), 0.7 * sMask);\nroughnessFactor = mix(roughnessFactor, 0.07, sWet);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += sGlow;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec2 sD = (sR.xy * 2.0 - 1.0) * ${f(bump)} * sMask * (1.0 - 0.85 * sWet);
          normal = normalize(normal + (viewMatrix * vec4(sT * sD.x + sB * sD.y, 0.0)).xyz);
        }`,
      );
  };
  mat.customProgramCacheKey = () => `surface-${name}-${JSON.stringify({ ...o, styles: masked })}`;
  return mat;
}
