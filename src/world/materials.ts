import * as THREE from 'three';
import { night } from '../core/night';
import { surfaced, type Surfaces } from './surfaces';

export type MatKey =
  | 'flat'
  | 'smooth'
  | 'facade'
  | 'statue'
  | 'canopy'
  | 'glass'
  | 'shop'
  | 'signs'
  | 'rail'
  | 'roofTiles'
  | 'paving'
  | 'asphalt'
  | 'grass'
  | 'leaves'
  | 'fronds'
  | 'stripes'
  | 'kerb'
  | 'water'
  | 'bark'
  | 'sand'
  | 'concrete'
  | 'metal'
  | 'paint'
  | 'chrome'
  | 'rubber'
  | 'window'
  | 'lamp'
  | 'glow'
  | 'lens'
  | 'clear'
  | 'tint'
  | 'decals'
  | 'canvas'
  | 'polished'
  | 'ground'
  | 'canal'
  | 'court'
  | 'ballast'
  | 'roof';
export type Materials = Record<MatKey, THREE.Material>;

/** Small deterministic PRNG so textures come out the same on every load. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d')!;
}

function toTexture(ctx: CanvasRenderingContext2D): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(ctx.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, h = size): THREE.CanvasTexture {
  const ctx = canvas(size, h);
  draw(ctx, size);
  return toTexture(ctx);
}

/** Adds fine grain: brightness jitter of +-amount on every pixel (optionally only where alpha is opaque). */
function grain(ctx: CanvasRenderingContext2D, amount: number, seed: number) {
  const { width: w, height: h } = ctx.canvas;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const r = prng(seed);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 250) continue;
    const n = (r() - 0.5) * 2 * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * A colour texture plus a paint mask in its alpha: white in the mask = wall paint (takes the
 * building's vertex colour), black = glass, frames and grilles (keep their own colour).
 * Built as a DataTexture so the canvas's premultiplied alpha can't eat the colours.
 */
function maskedTexture(w: number, h: number, draw: (col: CanvasRenderingContext2D, mask: CanvasRenderingContext2D) => void) {
  const col = canvas(w, h);
  const mask = canvas(w, h);
  mask.fillStyle = '#fff';
  mask.fillRect(0, 0, w, h);
  draw(col, mask);
  const c = col.getImageData(0, 0, w, h).data;
  const m = mask.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = y * w * 4;
    const dst = (h - 1 - y) * w * 4; // DataTextures are not flipped: row 0 is the bottom
    for (let x = 0; x < w * 4; x += 4) {
      out[dst + x] = c[src + x];
      out[dst + x + 1] = c[src + x + 1];
      out[dst + x + 2] = c[src + x + 2];
      out[dst + x + 3] = m[src + x];
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Seconds, for the foliage wind sway. The app advances it every frame. */
export const windTime = { value: 0 };

/**
 * Foliage: two-sided cards that keep the geometry's normals on both faces (three.js normally
 * flips them for back faces, which would turn half the leaves black), a gentle wind sway that
 * grows with height, and a dithered fade close to the camera so the follow camera never ends
 * up staring into a wall of leaves.
 */
function foliage(mat: THREE.MeshStandardMaterial) {
  mat.side = THREE.DoubleSide;
  mat.shadowSide = THREE.DoubleSide;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = windTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float windTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        float sway = smoothstep(1.5, 7.0, position.y) * 0.06;
        #ifdef USE_INSTANCING
        float gust = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.2;
        #else
        float gust = 0.0;
        #endif
        transformed.x += sin(windTime * 1.4 + gust + position.x * 0.35 + position.z * 0.2) * sway;
        transformed.z += cos(windTime * 1.1 + gust + position.z * 0.3) * sway * 0.6;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        #ifdef USE_MAP
        {
          // Small copies of a texture average leaves with gaps and thin the crown out: give the lost cover back.
          vec2 px = vMapUv * vec2(textureSize(map, 0));
          float lod = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
          diffuseColor.a *= 1.0 + lod * 0.13;
        }
        #endif`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
        float near = smoothstep(2.0, 5.5, length(vViewPosition));
        if (near < 1.0 && near < fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453)) discard;`,
      )
      // Leaves glow when the sun is behind them.
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          vec3 toSun = directionalLights[0].direction;
          float through = pow(max(dot(-toSun, normalize(vViewPosition)), 0.0), 2.0) * 0.5 + 0.12;
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.1, 0.55) * directionalLights[0].color * through * 0.22;
        }
        #endif`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace(/normal\s*\*=\s*faceDirection;/g, '').replace(/nonPerturbedNormal\s*\*=\s*faceDirection;/g, ''),
      );
  };
  mat.customProgramCacheKey = () => 'foliage';
  return mat;
}

// ---------------------------------------------------------------------------
// Facades: one 3 m x 3 m bay is 256 px (85 px per metre). Openings all top out at
// 2.25 m above the floor so sunshades and balconies line up whatever the variant.

const PX = 256 / 3;
const yAt = (m: number) => Math.round(256 - m * PX);

type Opening = { x0: number; x1: number; bottom: number; top: number };



/** Four facade bays side by side: window, window with curtains, narrow window + ventilator, balcony door. */
/** Kinds of wall in the facade texture array; the layer travels in the vertex colour's alpha. */
export const FACADE = { flats: 0, modern: 1, house: 2, side: 3, civic: 4 } as const;

/**
 * Four bays (12 m) by one floor (3.1 m) of each kind of wall seen on Chennai streets, as a texture array:
 * older flats, newer apartments, houses, the plain sides nobody designs, and schools and offices.
 */
function facadeArray(k: number) {
  const W = 1024 * k;
  const H = 256 * k;
  const layers: Array<(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, r: () => number) => void> = [
    // Flats of the 70s to 90s: painted wood or steel windows behind bars, a sunshade over each, small bathroom vents.
    (c, m, r) => {
      const f = ['#5d6d68', '#6a4f3d', '#ddd8cc', '#54675a'];
      opening(c, m, 0, { x0: 66, x1: 190, bottom: 0.95, top: 2.2 }, f[0], 'casement', r);
      opening(c, m, 256, { x0: 40, x1: 126, bottom: 0.95, top: 2.2 }, f[1], 'casement', r);
      opening(c, m, 256, { x0: 172, x1: 216, bottom: 1.75, top: 2.2 }, f[2], 'vent', r);
      opening(c, m, 512, { x0: 60, x1: 196, bottom: 0.95, top: 2.2 }, f[1], 'casement', r);
      opening(c, m, 768, { x0: 84, x1: 164, bottom: 0.06, top: 2.2 }, f[1], 'door', r);
      pipe(c, 500, r);
    },
    // Newer apartments: wide white or dark sliding windows, a tall balcony door, groove lines.
    (c, m, r) => {
      opening(c, m, 0, { x0: 44, x1: 212, bottom: 0.85, top: 2.3 }, '#e9e9e6', 'slider', r);
      opening(c, m, 256, { x0: 58, x1: 198, bottom: 0.06, top: 2.3 }, '#e9e9e6', 'slider', r);
      opening(c, m, 512, { x0: 44, x1: 212, bottom: 0.85, top: 2.3 }, '#3b3e42', 'slider', r);
      opening(c, m, 768, { x0: 52, x1: 142, bottom: 0.85, top: 2.3 }, '#e9e9e6', 'slider', r);
      opening(c, m, 768, { x0: 186, x1: 226, bottom: 1.7, top: 2.3 }, '#e9e9e6', 'vent', r);
      c.fillStyle = 'rgba(40,36,30,0.16)';
      for (const y of [58, 236]) c.fillRect(0, y, 1024, 1.5);
      pipe(c, 760, r);
    },
    // Houses: teak-framed windows with fancy grilles, one per room, plenty of wall.
    (c, m, r) => {
      opening(c, m, 0, { x0: 70, x1: 186, bottom: 0.9, top: 2.15 }, '#6b452c', 'casement', r);
      opening(c, m, 512, { x0: 58, x1: 200, bottom: 0.9, top: 2.15 }, '#6b452c', 'casement', r);
      opening(c, m, 768, { x0: 92, x1: 168, bottom: 0.04, top: 2.15 }, '#5a3722', 'door', r);
      opening(c, m, 256, { x0: 150, x1: 190, bottom: 1.7, top: 2.15 }, '#d8d3c8', 'vent', r);
      pipe(c, 300, r);
    },
    // Sides and backs: bare plaster, a vent here and there, waste pipes, old patches.
    (c, m, r) => {
      opening(c, m, 256, { x0: 60, x1: 104, bottom: 1.7, top: 2.2 }, '#cfcac0', 'vent', r);
      opening(c, m, 768, { x0: 90, x1: 176, bottom: 1.0, top: 2.1 }, '#7a6a58', 'casement', r);
      pipe(c, 150, r);
      pipe(c, 168, r);
      pipe(c, 640, r);
      for (let i = 0; i < 5; i++) {
        c.fillStyle = `rgba(${r() < 0.5 ? '120,112,100' : '225,220,210'},${0.1 + r() * 0.12})`;
        c.fillRect(r() * 1000, r() * 220, 30 + r() * 80, 14 + r() * 40);
      }
    },
    // Schools, offices, hospitals: a band of windows between columns.
    (c, m, r) => {
      for (let v = 0; v < 4; v++) opening(c, m, v * 256, { x0: 26, x1: 230, bottom: 1.0, top: 2.4 }, v % 2 ? '#8b9296' : '#a9aeb0', 'slider', r);
      c.fillStyle = 'rgba(40,36,30,0.13)';
      for (let v = 0; v < 4; v++) c.fillRect(v * 256, 0, 5, 256);
    },
  ];
  const data = new Uint8Array(W * H * 4 * layers.length);
  layers.forEach((draw, n) => {
    const r = prng(11 + n * 17);
    const t = maskedTexture(W, H, (c, m) => {
      c.scale(k, k);
      m.scale(k, k);
      // Wall: off-white so the paint colour reads true, weathered low down.
      c.fillStyle = '#e2dfd8';
      c.fillRect(0, 0, 1024, 256);
      for (let i = 0; i < 46; i++) {
        const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
        const a = n === 3 ? 0.12 : 0.07;
        g.addColorStop(0, `rgba(84,76,64,${a})`);
        g.addColorStop(1, 'rgba(84,76,64,0)');
        c.save();
        c.translate(r() * 1024, 60 + r() * 210);
        c.scale(26 + r() * 70, 16 + r() * 46);
        c.fillStyle = g;
        c.fillRect(-1, -1, 2, 2);
        c.restore();
      }
      // Hairline along the slab, where the frame and the brick infill meet.
      c.fillStyle = 'rgba(30,26,20,0.16)';
      c.fillRect(0, 243, 1024, 1.5);
      draw(c, m, r);
      c.setTransform(1, 0, 0, 1, 0, 0);
      grain(c, 7, 12);
    });
    data.set(t.image.data as Uint8Array, n * W * H * 4);
    t.dispose();
  });
  const tex = new THREE.DataArrayTexture(data, W, H, layers.length);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.format = THREE.RGBAFormat;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** A cast-iron or PVC waste pipe with its brackets. */
function pipe(c: CanvasRenderingContext2D, x: number, r: () => number) {
  const w = 8;
  const pvc = r() < 0.6;
  const g = c.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, pvc ? '#8f8d88' : '#4b4844');
  g.addColorStop(0.4, pvc ? '#d6d4ce' : '#7c7770');
  g.addColorStop(1, pvc ? '#85837e' : '#3c3936');
  c.fillStyle = 'rgba(0,0,0,0.22)';
  c.fillRect(x + w, 0, 4, 256);
  c.fillStyle = g;
  c.fillRect(x, 0, w, 256);
  c.fillStyle = 'rgba(30,28,26,0.7)';
  for (const y of [70, 196]) c.fillRect(x - 3, y, w + 6, 4);
}

/** An opening in a wall: glass, frame, bars, sunshade and its shadow, sill and the stains below it. */
function opening(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, ox: number, o: Opening, frame: string, kind: 'casement' | 'slider' | 'door' | 'vent', r: () => number) {
  const x0 = ox + o.x0;
  const x1 = ox + o.x1;
  const y0 = yAt(o.top);
  const y1 = yAt(o.bottom);
  const w = x1 - x0;
  const h = y1 - y0;
  // Reveal: the wall is a hand deep.
  c.fillStyle = 'rgba(30,26,20,0.35)';
  c.fillRect(x0 - 3, y0 - 3, w + 6, h + 5);
  m.fillStyle = '#000';
  m.fillRect(x0, y0, w, h);
  c.fillStyle = frame;
  c.fillRect(x0, y0, w, h);
  const f = kind === 'slider' ? 4 : 6;
  const [gx, gy, gw, gh] = [x0 + f, y0 + f, w - 2 * f, h - 2 * f];
  // Rooms are dark by day; the glass carries a little sky at the top.
  const g = c.createLinearGradient(0, gy, 0, gy + gh);
  g.addColorStop(0, kind === 'vent' ? '#4a555c' : '#66757f');
  g.addColorStop(0.35, '#303b43');
  g.addColorStop(1, '#1d252b');
  c.fillStyle = g;
  c.fillRect(gx, gy, gw, gh);
  if (kind === 'vent') {
    c.fillStyle = 'rgba(205,208,206,0.55)';
    for (let y = gy + 3; y < gy + gh; y += 7) c.fillRect(gx, y, gw, 2.5);
  } else {
    if (r() < 0.55) {
      // Curtains or blinds, half drawn, faded.
      c.fillStyle = ['#b9ab90', '#a48f80', '#c9c4b6', '#8f9a95', '#9c7f63'][Math.floor(r() * 5)];
      c.globalAlpha = 0.72;
      const cw = gw * (0.22 + r() * 0.3);
      c.fillRect(r() < 0.5 ? gx : gx + gw - cw, gy, cw, gh);
      c.globalAlpha = 1;
    }
    c.fillStyle = 'rgba(210,225,235,0.13)';
    c.beginPath();
    c.moveTo(gx + gw * 0.1, gy + gh);
    c.lineTo(gx + gw * 0.42, gy);
    c.lineTo(gx + gw * 0.62, gy);
    c.lineTo(gx + gw * 0.3, gy + gh);
    c.fill();
    c.fillStyle = frame;
    if (kind === 'slider') {
      for (let k = 1; k < (w > 120 ? 3 : 2); k++) c.fillRect(x0 + (w * k) / (w > 120 ? 3 : 2) - 2.5, y0, 5, h);
    } else c.fillRect((x0 + x1) / 2 - 3, y0, 6, h);
    if (kind === 'casement') c.fillRect(x0, gy + gh * 0.26, w, 4);
    if (kind === 'door') {
      c.fillRect(x0, gy + gh * 0.52, w, gh * 0.48);
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.fillRect(gx + 5, gy + gh * 0.57, gw / 2 - 10, gh * 0.36);
      c.fillRect(gx + gw / 2 + 5, gy + gh * 0.57, gw / 2 - 10, gh * 0.36);
    }
    if (kind === 'casement' || (kind === 'slider' && o.bottom > 0.3 && r() < 0.6)) {
      // Safety bars.
      c.fillStyle = kind === 'slider' ? 'rgba(225,225,222,0.6)' : 'rgba(26,26,27,0.8)';
      for (let x = gx + 8; x < gx + gw - 3; x += 12) c.fillRect(x, gy, 1.8, gh);
      for (const q of [0.35, 0.7]) c.fillRect(gx, gy + gh * q, gw, 1.8);
    }
  }
  // Concrete sunshade: its edge, and the shadow under it.
  if (kind !== 'slider') {
    c.fillStyle = '#cfcbc2';
    c.fillRect(x0 - 14, y0 - 13, w + 28, 8);
    c.fillStyle = 'rgba(40,34,26,0.35)';
    c.fillRect(x0 - 14, y0 - 6, w + 28, 1.5);
  }
  const sh = c.createLinearGradient(0, y0 - 4, 0, y0 + 30);
  sh.addColorStop(0, 'rgba(0,0,0,0.42)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sh;
  c.fillRect(x0 - 12, y0 - 4, w + 24, 34);
  if (kind === 'door') return;
  c.fillStyle = '#d5d1c8';
  c.fillRect(x0 - 5, y1, w + 10, 5);
  for (let i = 0; i < 8; i++) {
    const sx = x0 - 4 + r() * (w + 8);
    const len = 16 + r() * 60;
    const st = c.createLinearGradient(0, y1 + 5, 0, y1 + 5 + len);
    st.addColorStop(0, `rgba(48,42,34,${0.16 + r() * 0.14})`);
    st.addColorStop(1, 'rgba(48,42,34,0)');
    c.fillStyle = st;
    c.fillRect(sx, y1 + 5, 1.5 + r() * 4, len);
  }
}

/** Curtain-wall bays for the OMR towers: spandrel panel, mullions, glass with varying reflections and blinds. */
function glassAtlas() {
  const r = prng(21);
  // Four bays of curtain wall: tall panes reflecting a clean gradient of sky, thin mullions, a slim spandrel.
  return canvasTexture(1024, (c) => {
    for (let v = 0; v < 4; v++) {
      const ox = v * 256;
      c.fillStyle = '#3d5568';
      c.fillRect(ox, 0, 256, 256);
      for (let p = 0; p < 2; p++) {
        const x = ox + p * 128;
        const tone = 0.86 + r() * 0.24;
        const g = c.createLinearGradient(x, 0, x + 60, 214);
        g.addColorStop(0, `rgb(${150 * tone},${190 * tone},${218 * tone})`);
        g.addColorStop(0.5, `rgb(${92 * tone},${136 * tone},${170 * tone})`);
        g.addColorStop(1, `rgb(${58 * tone},${92 * tone},${122 * tone})`);
        c.fillStyle = g;
        c.fillRect(x + 3, 4, 122, 208);
        // Now and then a blind half down, or lights left on.
        const u = r();
        if (u < 0.22) {
          c.fillStyle = 'rgba(226,230,232,0.5)';
          c.fillRect(x + 3, 4, 122, 40 + r() * 70);
        } else if (u < 0.36) {
          c.fillStyle = 'rgba(255,226,160,0.28)';
          c.fillRect(x + 3, 150, 122, 62);
        }
        c.fillStyle = 'rgba(255,255,255,0.1)';
        c.beginPath();
        c.moveTo(x + 70, 4);
        c.lineTo(x + 104, 4);
        c.lineTo(x + 44, 212);
        c.lineTo(x + 10, 212);
        c.fill();
        c.fillStyle = 'rgba(12,20,28,0.55)';
        c.fillRect(x, 0, 3, 256);
        c.fillRect(x, 108, 128, 2);
      }
      c.fillStyle = '#5d7486';
      c.fillRect(ox, 216, 256, 36);
      c.fillStyle = 'rgba(12,20,28,0.6)';
      c.fillRect(ox, 212, 256, 4);
      c.fillRect(ox, 252, 256, 4);
    }
  }, 256);
}

/** Ground-floor shops, open for business: shelves, goods, a tube light and a half-rolled shutter. */
function shopAtlas(glow = false) {
  const r = prng(31);
  // Four shopfronts: a provision store with its goods hung up, a rolled-down shutter, a glazed showroom, a half-open workshop.
  return canvasTexture(1024, (c) => {
    for (let v = 0; v < 4; v++) {
      const ox = v * 256;
      const top = yAt(2.7);
      c.fillStyle = glow ? '#000' : '#b9b3a7';
      c.fillRect(ox, 0, 256, 256);
      const shutter = (y0: number, y1: number) => {
        const g = c.createLinearGradient(0, y0, 0, y1);
        g.addColorStop(0, '#6f757a');
        g.addColorStop(1, '#8b9094');
        c.fillStyle = glow ? '#000' : g;
        c.fillRect(ox + 8, y0, 240, y1 - y0);
        if (glow) return;
        for (let y = y0; y < y1; y += 5) {
          c.fillStyle = 'rgba(20,24,28,0.4)';
          c.fillRect(ox + 8, y, 240, 1.4);
          c.fillStyle = 'rgba(255,255,255,0.12)';
          c.fillRect(ox + 8, y + 1.6, 240, 1);
        }
        for (let i = 0; i < 14; i++) {
          c.fillStyle = `rgba(${r() < 0.5 ? '96,62,40' : '40,42,44'},${0.05 + r() * 0.16})`;
          c.fillRect(ox + 8 + r() * 220, y0 + r() * (y1 - y0), 8 + r() * 50, 3 + r() * 20);
        }
      };
      if (v === 1) shutter(top, 256);
      else {
        const g = c.createLinearGradient(0, top, 0, 256);
        g.addColorStop(0, glow ? '#8a7a5e' : '#4a4137');
        g.addColorStop(1, glow ? '#3a2f22' : '#1e1a16');
        c.fillStyle = g;
        c.fillRect(ox + 8, top, 240, 256 - top);
      }
      if (v === 0) {
        // Strings of packets, sacks and jars on a counter; dusty colours.
        const cols = ['#7d5a3c', '#8c7a4e', '#5d6b52', '#7a4a44', '#9a8f78', '#4f5c6b', '#a38b5a', '#6d5b66'];
        for (let x = ox + 20; x < ox + 240; x += 13 + r() * 8) {
          for (let y = top + 24; y < top + 80 + r() * 50; y += 13) {
            c.fillStyle = cols[Math.floor(r() * cols.length)];
            c.fillRect(x, y, 8 + r() * 4, 11);
          }
        }
        for (let x = ox + 14; x < ox + 232; x += 30) {
          c.fillStyle = ['#8d7f66', '#a39579', '#7b6b52'][Math.floor(r() * 3)];
          c.beginPath();
          c.ellipse(x + 14, 236, 17, 24, 0, 0, 7);
          c.fill();
        }
        c.fillStyle = '#5b4a39';
        c.fillRect(ox + 14, 196, 150, 60);
        c.fillStyle = 'rgba(235,225,200,0.35)';
        c.fillRect(ox + 14, 196, 150, 3);
      } else if (v === 2) {
        // Plate glass, a few displays behind it, the street reflected.
        for (let i = 0; i < 9; i++) {
          c.fillStyle = ['#8a6b74', '#94886c', '#5f7480', '#a49a8a', '#6b5a4c'][i % 5];
          c.fillRect(ox + 22 + (i % 5) * 44, top + 60 + Math.floor(i / 5) * 62, 26, 44);
        }
        if (!glow) {
          const g = c.createLinearGradient(ox, top, ox + 240, 256);
          g.addColorStop(0, 'rgba(190,210,222,0.34)');
          g.addColorStop(0.5, 'rgba(120,140,152,0.12)');
          g.addColorStop(1, 'rgba(190,210,222,0.26)');
          c.fillStyle = g;
          c.fillRect(ox + 8, top, 240, 256 - top);
          c.fillStyle = '#9aa0a4';
          for (const x of [8, 86, 166, 244]) c.fillRect(ox + x, top, 4, 256 - top);
          c.fillRect(ox + 8, top + 30, 240, 4);
        }
      } else if (v === 3) {
        shutter(top, top + 74);
        c.fillStyle = '#3a3d40';
        for (let i = 0; i < 12; i++) c.fillRect(ox + 20 + r() * 200, 170 + r() * 60, 14 + r() * 30, 10 + r() * 26);
        c.fillStyle = '#6b5846';
        c.fillRect(ox + 30, 206, 120, 6);
      }
      if (v !== 1) {
        c.fillStyle = '#fffbe8';
        c.fillRect(ox + 88, (v === 3 ? top + 78 : top + 8), 80, 4);
        const lamp = c.createRadialGradient(ox + 128, top + 20, 2, ox + 128, top + 20, 130);
        lamp.addColorStop(0, `rgba(255,240,205,${glow ? 0.75 : 0.22})`);
        lamp.addColorStop(1, 'rgba(255,240,205,0)');
        c.fillStyle = lamp;
        c.fillRect(ox + 8, top, 240, 180);
      }
      if (!glow) {
        c.fillStyle = '#a39d91';
        c.fillRect(ox, top - 6, 8, 262 - top);
        c.fillRect(ox + 248, top - 6, 8, 262 - top);
      }
    }
    if (!glow) grain(c, 7, 32);
  }, 256);
}

/** Boards for shops whose name nobody has mapped: just the trade (16 rows of one atlas). Real names are in signboards.ts. */
export const SHOP_NAMES = [
  'Provision Store', 'Textiles', 'Medicals', 'Fresh Flowers',
  'Hardwares', 'Mobile Service', 'Sweets & Snacks', 'Opticals',
  'Tiffin Centre', 'Fancy Store', 'Xerox & Print', 'Bakery',
  'Electricals', 'Rice Mandi', 'Tailors', 'Tea Stall',
];

/** Signboard atlas: one row per shop. Drawn once the display font has loaded. */
export function shopSignTexture() {
  const bgs = ['#c62828', '#1565c0', '#2e7d32', '#f9a825', '#6a1b9a', '#00838f', '#ef6c00', '#ad1457'];
  return canvasTexture(1024, (c) => {
    SHOP_NAMES.forEach((name, i) => {
      const y = i * 128;
      const bg = bgs[i % bgs.length];
      c.fillStyle = bg;
      c.fillRect(0, y, 1024, 128);
      c.fillStyle = 'rgba(255,255,255,0.9)';
      c.fillRect(0, y, 1024, 6);
      c.fillRect(0, y + 122, 1024, 6);
      c.strokeStyle = 'rgba(255,255,255,0.6)';
      c.lineWidth = 3;
      c.strokeRect(14, y + 16, 996, 96);
      c.fillStyle = bg === '#f9a825' ? '#1a1a1a' : '#fff8e1';
      c.font = '800 76px "Big Shoulders Display", Impact, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(name.toUpperCase(), 512, y + 66, 960);
    });
  }, 2048);
}

/** Steel balcony railing, 1 m x 1 m, alpha-tested. Light grey so the vertex colour paints it. */
function railTexture() {
  return canvasTexture(128, (c, s) => {
    c.clearRect(0, 0, s, s);
    c.fillStyle = '#e8e8e8';
    c.fillRect(0, 0, s, 10); // hand rail
    c.fillRect(0, s - 8, s, 8); // bottom rail
    c.fillRect(0, s * 0.45, s, 4);
    for (let x = 4; x < s; x += 13) c.fillRect(x, 0, 3, s);
    // A bit of decoration in the middle band: diamonds.
    c.strokeStyle = '#e8e8e8';
    c.lineWidth = 3;
    for (let x = 0; x < s; x += 32) {
      c.beginPath();
      c.moveTo(x, s * 0.47);
      c.lineTo(x + 16, s * 0.3);
      c.lineTo(x + 32, s * 0.47);
      c.stroke();
    }
  });
}

/** Mangalore-tile courses, 1 m x 1 m. */
function roofTileTexture() {
  return canvasTexture(128, (c, s) => {
    c.fillStyle = '#e0e0e0';
    c.fillRect(0, 0, s, s);
    for (let row = 0; row < 4; row++) {
      const y = row * 32;
      const g = c.createLinearGradient(0, y, 0, y + 32);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.8, '#cfcfcf');
      g.addColorStop(1, '#8a8a8a');
      c.fillStyle = g;
      c.fillRect(0, y, s, 32);
      c.fillStyle = 'rgba(0,0,0,0.25)';
      for (let x = (row % 2) * 16; x < s; x += 32) c.fillRect(x, y, 2, 32);
    }
    grain(c, 14, 41);
  });
}

/** Worn asphalt, 8 m x 8 m: aggregate grain, tar patches, a few cracks. */
function asphaltTexture() {
  const r = prng(61);
  return canvasTexture(512, (c, s) => {
    c.fillStyle = '#f0f0f0';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 6; i++) {
      c.fillStyle = `rgba(40,40,40,${0.04 + r() * 0.05})`;
      c.beginPath();
      const cx = r() * s;
      const cy = r() * s;
      const rad = 20 + r() * 50;
      for (let a = 0; a < Math.PI * 2; a += 0.6) {
        const rr = rad * (0.7 + r() * 0.5);
        c.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      }
      c.fill();
    }
    c.strokeStyle = 'rgba(30,30,30,0.18)';
    c.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      let x = r() * s;
      let y = r() * s;
      c.moveTo(x, y);
      for (let k = 0; k < 8; k++) {
        x += (r() - 0.5) * 40;
        y += (r() - 0.5) * 40;
        c.lineTo(x, y);
      }
      c.stroke();
    }
    
  });
}

/** A coconut frond: midrib along v with long leaflets raking towards the tip. */
function frondTexture() {
  const r = prng(91);
  return canvasTexture(128, (c, w) => {
    const h = 512;
    c.clearRect(0, 0, w, h);
    const mid = w / 2;
    for (let y = 8; y < h - 4; y += 7) {
      const t = y / h; // 0 at the tip (top of the canvas), 1 at the base
      const len = (mid - 6) * Math.min(1, 0.25 + t * 1.4) * (0.85 + r() * 0.15);
      const v = 185 + Math.floor(r() * 70);
      c.strokeStyle = `rgb(${v - 10},${v},${v - 35})`;
      c.lineWidth = 5;
      for (const side of [-1, 1]) {
        c.beginPath();
        c.moveTo(mid, y);
        c.quadraticCurveTo(mid + side * len * 0.6, y - len * 0.35, mid + side * len, y - len * 0.75);
        c.stroke();
      }
    }
    c.fillStyle = '#c9c2a0';
    c.fillRect(mid - 2, 0, 4, h);
  }, 512);
}

function stripeTexture() {
  return canvasTexture(64, (c, s) => {
    c.fillStyle = '#f7f1e6';
    c.fillRect(0, 0, s, s);
    c.fillStyle = '#9c3a33';
    c.fillRect(0, 0, s / 2, s);
  });
}

function kerbTexture() {
  return canvasTexture(64, (c, s) => {
    c.fillStyle = '#f2f2ee';
    c.fillRect(0, 0, s, s);
    c.fillStyle = '#1f2024';
    c.fillRect(0, 0, s / 2, s);
  });
}

/** Cells of the decal sheet as [u0, v0, u1, v1]. */
const DECAL_PX = {
  plateYellow: [0, 0, 512, 128],
  plateWhite: [512, 0, 512, 128],
  busBoard: [0, 128, 1024, 128],
  busSide: [0, 256, 512, 128],
  busFleet: [512, 256, 512, 128],
  visor: [0, 384, 1024, 128],
  autoRear: [0, 512, 1024, 128],
  louvres: [0, 640, 256, 256],
  headBadge: [256, 640, 256, 256],
  grille: [512, 640, 256, 256],
  kolam: [768, 640, 256, 256],
  meter: [0, 896, 256, 128],
  dial: [256, 896, 128, 128],
  permit: [384, 896, 256, 128],
  roundel: [640, 896, 128, 128],
  activa: [768, 896, 128, 42],
  dio: [896, 896, 64, 42],
  fz: [960, 896, 64, 42],
  splendor: [768, 938, 128, 42],
  swift: [896, 938, 128, 42],
  dzire: [768, 980, 128, 42],
  innova: [896, 980, 128, 42],
} as const;
export type DecalName = keyof typeof DECAL_PX;
export const DECALS = Object.fromEntries(
  Object.entries(DECAL_PX).map(([k, [x, y, w, h]]) => [k, [(x + 1) / 1024, 1 - (y + h - 1) / 1024, (x + w - 1) / 1024, 1 - (y + 1) / 1024]]),
) as Record<DecalName, [number, number, number, number]>;

/** Lettering for vehicles. Plate numbers use district code 00, which no real vehicle has. */
export function decalTexture() {
  const display = '"Big Shoulders Display", Impact, sans-serif';
  return canvasTexture(1024, (c) => {
    c.clearRect(0, 0, 1024, 1024);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const box = (n: DecalName, fill: string | null) => {
      const [x, y, w, h] = DECAL_PX[n];
      if (fill) {
        c.fillStyle = fill;
        c.fillRect(x, y, w, h);
      }
      return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
    };
    const text = (t: string, x: number, y: number, size: number, color: string, max?: number, font = display, weight = 800) => {
      c.fillStyle = color;
      c.font = `${weight} ${size}px ${font}`;
      c.fillText(t, x, y, max);
    };
    for (const [n, bg, no] of [['plateYellow', '#f2c21a', 'TN 00 C 0042'], ['plateWhite', '#f4f4ef', 'TN 00 K 6000']] as const) {
      const k = box(n, bg);
      c.strokeStyle = '#1a1a1a';
      c.lineWidth = 6;
      c.strokeRect(k.x + 8, k.y + 8, k.w - 16, k.h - 16);
      text(no, k.cx, k.cy + 5, 92, '#141414', k.w - 40);
    }
    let k = box('busBoard', '#0b0b0c');
    text('21G', k.x + 120, k.cy + 6, 112, '#ffb52e');
    text('MARINA BEACH', k.x + 610, k.cy + 6, 100, '#ffb52e', 760);
    // LED dot pitch.
    c.fillStyle = 'rgba(0,0,0,0.42)';
    for (let i = 0; i < 1024; i += 6) c.fillRect(i, k.y, 2, k.h);
    for (let j = 0; j < 128; j += 6) c.fillRect(0, k.y + j, 1024, 2);
    k = box('busSide', '#0b0b0c');
    text('21G · MYLAPORE', k.cx, k.cy + 5, 74, '#ffb52e', 480);
    k = box('busFleet', '#efe4c8');
    text('CHENNAI CITY BUS', k.cx, k.cy + 5, 78, '#7a1418', 490);
    k = box('visor', '#0f5a3c');
    text('VANAKKAM CHENNAI', k.cx, k.cy + 5, 100, '#ffd23f', 940);
    c.fillStyle = '#ffd23f';
    c.fillRect(0, k.y + 4, 1024, 6);
    c.fillRect(0, k.y + 118, 1024, 6);
    k = box('autoRear', '#141517');
    text('HORN PLEASE  ·  STOP AT RED', k.cx, k.cy + 5, 84, '#ffd23f', 960);
    k = box('louvres', '#101113');
    for (let j = 0; j < 7; j++) {
      const y = k.y + 18 + j * 34;
      const g = c.createLinearGradient(0, y, 0, y + 24);
      g.addColorStop(0, '#4a4d50');
      g.addColorStop(0.35, '#1a1b1d');
      g.addColorStop(1, '#050506');
      c.fillStyle = g;
      c.fillRect(k.x + 14, y, k.w - 28, 24);
    }
    k = box('headBadge', null);
    c.fillStyle = '#c79a2b';
    c.beginPath();
    c.moveTo(k.cx - 90, k.y + 20);
    c.lineTo(k.cx + 90, k.y + 20);
    c.lineTo(k.cx + 78, k.y + 160);
    c.quadraticCurveTo(k.cx, k.y + 262, k.cx - 78, k.y + 160);
    c.fill();
    c.lineWidth = 9;
    c.strokeStyle = '#5b1212';
    c.stroke();
    text('NAMMA', k.cx, k.y + 72, 50, '#5b1212');
    text('CYCLE', k.cx, k.y + 126, 50, '#5b1212');
    c.beginPath();
    c.arc(k.cx, k.y + 184, 18, 0, 7);
    c.stroke();
    k = box('grille', '#0a0b0c');
    c.strokeStyle = '#34373a';
    c.lineWidth = 7;
    for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) {
      const x = k.x + i * 32 + (j % 2) * 16;
      const y = k.y + j * 32;
      if (x > k.x + 236 || y > k.y + 236) continue;
      c.strokeRect(x + 5, y + 5, 20, 20);
    }
    k = box('kolam', null);
    c.strokeStyle = '#ffffff';
    c.lineWidth = 11;
    for (let i = 0; i < 8; i++) {
      c.save();
      c.translate(k.cx, k.cy);
      c.rotate((i * Math.PI) / 4);
      c.beginPath();
      c.ellipse(0, -62, 25, 48, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }
    k = box('meter', '#16181a');
    c.fillStyle = '#062b12';
    c.fillRect(k.x + 18, k.y + 14, 220, 70);
    text('25.00', k.cx, k.y + 52, 66, '#3dff7a');
    text('FOR HIRE', k.cx, k.y + 107, 28, '#ff5548');
    k = box('dial', null);
    c.fillStyle = '#0d0e10';
    c.beginPath();
    c.arc(k.cx, k.cy, 62, 0, 7);
    c.fill();
    c.strokeStyle = '#f2f2f2';
    c.lineWidth = 4;
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (0.75 + (i / 10) * 1.5);
      c.beginPath();
      c.moveTo(k.cx + Math.cos(a) * 44, k.cy + Math.sin(a) * 44);
      c.lineTo(k.cx + Math.cos(a) * 55, k.cy + Math.sin(a) * 55);
      c.stroke();
    }
    c.strokeStyle = '#ff4a3a';
    c.beginPath();
    c.moveTo(k.cx, k.cy);
    c.lineTo(k.cx - 30, k.cy + 14);
    c.stroke();
    k = box('permit', '#f4f4ef');
    text('CHENNAI', k.cx, k.y + 44, 54, '#141414');
    text('CITY PERMIT', k.cx, k.y + 96, 40, '#a0181b');
    // Model names in plain lettering; no maker's emblem is drawn.
    for (const [n, t, col] of [['activa', 'ACTIVA', '#c9ccd0'], ['dio', 'DIO', '#e6e7e8'], ['fz', 'FZ', '#2a2c2f'], ['splendor', 'SPLENDOR', '#e9e6da'], ['swift', 'SWIFT', '#c9ccd0'], ['dzire', 'DZIRE', '#c9ccd0'], ['innova', 'INNOVA', '#c9ccd0']] as const) {
      k = box(n, null);
      text(t, k.cx + 1, k.cy + 3, k.w < 100 ? 30 : 34, 'rgba(20,22,25,0.6)', k.w - 6, 'Arial, Helvetica, sans-serif', 700);
      text(t, k.cx, k.cy + 2, k.w < 100 ? 30 : 34, col, k.w - 6, 'Arial, Helvetica, sans-serif', 700);
    }
    k = box('roundel', null);
    c.fillStyle = '#e8eaec';
    c.beginPath();
    c.arc(k.cx, k.cy, 60, 0, 7);
    c.fill();
    c.fillStyle = '#16335c';
    c.beginPath();
    c.arc(k.cx, k.cy, 48, 0, 7);
    c.fill();
    text('C', k.cx, k.cy + 5, 78, '#e8eaec');
  });
}

/** Vertical flutes of an old headlamp glass, mostly clear. */
function lensTexture() {
  return canvasTexture(256, (c, s) => {
    c.fillStyle = 'rgba(235,242,246,0.2)';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 16; i++) {
      const g = c.createLinearGradient((i * s) / 16, 0, ((i + 1) * s) / 16, 0);
      g.addColorStop(0, 'rgba(255,255,255,0.42)');
      g.addColorStop(0.3, 'rgba(255,255,255,0.04)');
      g.addColorStop(0.8, 'rgba(90,105,115,0.12)');
      g.addColorStop(1, 'rgba(60,75,85,0.36)');
      c.fillStyle = g;
      c.fillRect((i * s) / 16, 0, s / 16, s);
    }
    c.fillStyle = 'rgba(255,255,255,0.22)';
    c.fillRect(0, s * 0.62, s, 5);
  });
}

/** Lamps glow in their own colour (three's emissive ignores vertex colours). */
/** Curtain walls at night: whole panes lit or dark, mostly cool office light. */
function litGlass(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLit = night.lit;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uLit;
        float gHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec2 pane = floor(vec2(vMapUv.x * 4.0, vMapUv.y));
          float floorOn = step(0.45, gHash(pane.yy * 0.37 + 1.7)); // whole floors work late together
          float on = step(1.0 - uLit * mix(0.35, 1.0, floorOn), gHash(pane * 0.73 + 4.1));
          float inside = step(0.17, fract(vMapUv.y));
          totalEmissiveRadiance += on * inside * mix(vec3(0.62, 0.78, 0.95), vec3(1.0, 0.82, 0.55), step(0.72, gHash(pane + 9.0))) * (0.35 + 0.65 * gHash(pane + 3.0)) * (0.5 + 0.5 * fract(vMapUv.y)) * min(1.0, uLit * 4.0);
        }`)
      // No two panes hang quite true, so the sky breaks up in them and the sun flashes in one after another.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 pane = floor(vec2(vMapUv.x * 4.0, vMapUv.y));
          vec3 lean = vec3(gHash(pane + 2.3), gHash(pane + 7.7), gHash(pane + 5.1)) - 0.5;
          vec2 q = fract(vec2(vMapUv.x * 4.0, vMapUv.y)) - 0.5;
          lean.y += q.y * 0.35; // and each is drawn in slightly by its seal
          normal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz * 0.022);
        }`)
      // Low down it is the town across the road that shows in the glass, not the sky.
      .replace('#include <opaque_fragment>', `{
          vec3 V = inverseTransformDirection(normalize(vViewPosition), viewMatrix);
          vec3 R = reflect(-V, inverseTransformDirection(normal, viewMatrix));
          float az = atan(R.x, R.z) * 9.0;
          float block = floor(az);
          float roofs = 0.05 + 0.15 * gHash(vec2(block, 3.0)) + 0.05 * step(0.7, gHash(vec2(floor(az * 3.0), 8.0)));
          float town = 1.0 - smoothstep(roofs - 0.012, roofs + 0.012, R.y);
          vec2 w = vec2(az * 7.0, R.y * 70.0);
          float holes = step(0.3, fract(w.x)) * step(0.4, fract(w.y)) * 0.35;
          vec3 wall = mix(vec3(0.62, 0.55, 0.46), vec3(0.42, 0.42, 0.40), gHash(vec2(block, 1.0))) * (1.0 - holes);
          outgoingLight = mix(outgoingLight, totalEmissiveRadiance + (outgoingLight - totalEmissiveRadiance) * wall, town * 0.8);
        }
        #include <opaque_fragment>`);
  };
  return mat;
}

function glowing(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb;');
  };
  return mat;
}

export function createMaterials(surfaces: Surfaces): Materials {
  const base = { vertexColors: true, flatShading: true } as const;
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const shop = shopAtlas();
  const S = surfaces;
  return {
    flat: surfaced(std({ ...base, roughness: 0.9 }), S, 'plaster', { tile: 2.2, bump: 0.8, grime: 0.55 }),
    smooth: std({ vertexColors: true, roughness: 0.7 }),
    facade: surfaced(std({ ...base, roughness: 0.55 }), S, 'plaster', { tile: 2.2, bump: 0.9, grime: 1, styles: facadeArray(matchMedia('(pointer: coarse)').matches ? 1 : 2) }),
    glass: litGlass(std({ ...base, roughness: 0.08, metalness: 0.6, map: glassAtlas(), envMapIntensity: 1.35 })),
    shop: std({ ...base, roughness: 0.5, map: shop, emissiveMap: shopAtlas(true), emissive: '#ffffff', emissiveIntensity: 0.55 }),
    signs: std({ ...base, roughness: 0.45, emissive: '#ffffff', emissiveIntensity: 0.12 }),
    rail: std({ ...base, roughness: 0.45, metalness: 0.5, map: railTexture(), alphaTest: 0.35, alphaToCoverage: true }),
    roofTiles: std({ ...base, roughness: 0.85, map: roofTileTexture() }),
    paving: surfaced(std({ ...base, roughness: 0.85 }), S, 'concrete', { tile: 2.6, bump: 1, slabs: 0.42 }),
    asphalt: surfaced(std({ ...base, roughness: 0.9, map: asphaltTexture() }), S, 'asphalt', { tile: 2.6, bump: 1.1, breakup: true }),
    grass: surfaced(std({ ...base, roughness: 1 }), S, 'grass', { tile: 2.2, bump: 1.2, breakup: true, earth: 0.45 }),
    leaves: foliage(std({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.75, map: S.leaves, alphaTest: 0.42, alphaToCoverage: true })),
    fronds: foliage(std({ vertexColors: true, roughness: 0.75, envMapIntensity: 0.8, map: frondTexture(), alphaTest: 0.5, alphaToCoverage: true })),
    stripes: surfaced(std({ ...base, roughness: 0.85, map: stripeTexture() }), S, 'plaster', { tile: 2.2, bump: 0.8, grime: 0.7 }),
    kerb: surfaced(std({ ...base, roughness: 0.85, map: kerbTexture() }), S, 'concrete', { tile: 1.6, bump: 0.8, grain: 1, breakup: true }),
    water: std({ ...base, roughness: 0.1, metalness: 0.1 }),
    bark: surfaced(std({ vertexColors: true, roughness: 0.95 }), S, 'bark', { tile: 0.9, bump: 1.4, grain: 1 }),
    sand: surfaced(std({ vertexColors: true, roughness: 1 }), S, 'sand', { tile: 3, bump: 1.2, breakup: true }),
    concrete: surfaced(std({ ...base, roughness: 0.9 }), S, 'concrete', { tile: 2, bump: 0.9, grime: 0.4 }),
    metal: std({ vertexColors: true, roughness: 0.42, metalness: 0.75 }),
    paint: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.08 }),
    chrome: std({ vertexColors: true, roughness: 0.16, metalness: 1 }),
    rubber: std({ vertexColors: true, roughness: 0.88 }),
    window: std({ vertexColors: true, roughness: 0.05, metalness: 0.35, envMapIntensity: 1.3 }),
    // Things that are switched on: bulbs. `lamps` in the app raises this with the headlamp switch.
    glow: glowing(std({ vertexColors: true, roughness: 0.4, emissive: '#ffffff', emissiveIntensity: 2.5 })),
    lens: std({ vertexColors: true, map: lensTexture(), transparent: true, depthWrite: false, roughness: 0.06, envMapIntensity: 1.5 }),
    clear: std({ vertexColors: true, transparent: true, opacity: 0.2, depthWrite: false, roughness: 0.04, metalness: 0.1, envMapIntensity: 1.6, side: THREE.DoubleSide }),
    tint: std({ vertexColors: true, transparent: true, opacity: 0.62, depthWrite: false, roughness: 0.04, metalness: 0.3, envMapIntensity: 1.4 }),
    decals: std({ vertexColors: true, roughness: 0.5, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    ground: surfaced(std({ vertexColors: true, roughness: 1 }), S, 'sand', { tile: 3.4, bump: 1.1, breakup: true, earth: 0.85, yards: true }),
    statue: std({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide, envMapIntensity: 0.8 }),
    canopy: std({ vertexColors: true, roughness: 0.95, flatShading: true, envMapIntensity: 0.7 }),
    canal: std({ vertexColors: true, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.1 }),
    court: surfaced(std({ vertexColors: true, roughness: 0.95 }), S, 'sand', { tile: 4, bump: 0.5, breakup: true }),
    ballast: surfaced(std({ vertexColors: true, roughness: 1 }), S, 'asphalt', { tile: 1.6, bump: 1.6 }),
    roof: surfaced(std({ vertexColors: true, roughness: 0.95 }), S, 'concrete', { tile: 2.6, bump: 0.8, breakup: true, grime: 0.4 }),
    polished: std({ vertexColors: true, roughness: 0.16, metalness: 0.05, envMapIntensity: 0.55 }),
    canvas: std({ vertexColors: true, roughness: 0.82, envMapIntensity: 0.7 }),
    lamp: glowing(std({ vertexColors: true, roughness: 0.3, emissive: '#ffffff', emissiveIntensity: 0.6 })),
  };
}
