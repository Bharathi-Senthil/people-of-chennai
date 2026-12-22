import * as THREE from 'three';
import { surfaced, type Surfaces } from './surfaces';

export type MatKey =
  | 'flat'
  | 'smooth'
  | 'facade'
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

function drawOpening(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, ox: number, o: Opening, frame: string, kind: 'window' | 'door' | 'vent', r: () => number) {
  const x0 = ox + o.x0;
  const x1 = ox + o.x1;
  const y0 = yAt(o.top);
  const y1 = yAt(o.bottom);
  const f = 7;
  // Sunshade (chajja) line over the opening, and its soft shadow.
  c.fillStyle = '#f4f2ee';
  c.fillRect(x0 - 16, y0 - 14, x1 - x0 + 32, 9);
  // Frame and glass are unpainted (mask black).
  m.fillStyle = '#000';
  m.fillRect(x0, y0, x1 - x0, y1 - y0);
  c.fillStyle = frame;
  c.fillRect(x0, y0, x1 - x0, y1 - y0);
  const gx0 = x0 + f;
  const gy0 = y0 + f;
  const gw = x1 - x0 - 2 * f;
  const gh = y1 - y0 - 2 * f;
  if (kind === 'door') {
    // Glazed upper half, panelled lower half.
    const split = gy0 + gh * 0.45;
    const g = c.createLinearGradient(0, gy0, 0, split);
    g.addColorStop(0, '#86a0b6');
    g.addColorStop(1, '#40566a');
    c.fillStyle = g;
    c.fillRect(gx0, gy0, gw, split - gy0);
    c.fillStyle = shade(frame, 0.06);
    c.fillRect(gx0, split + 4, gw / 2 - 3, gy0 + gh - split - 4);
    c.fillRect(gx0 + gw / 2 + 3, split + 4, gw / 2 - 3, gy0 + gh - split - 4);
  } else {
    const g = c.createLinearGradient(0, gy0, 0, gy0 + gh);
    g.addColorStop(0, kind === 'vent' ? '#55687a' : '#7d97ae');
    g.addColorStop(0.55, '#34485b');
    g.addColorStop(1, '#253341');
    c.fillStyle = g;
    c.fillRect(gx0, gy0, gw, gh);
    if (r() < 0.6 && kind === 'window') {
      // A curtain drawn halfway.
      c.fillStyle = ['#d9a441', '#b8574a', '#e8e1cf', '#5f8b7a'][Math.floor(r() * 4)];
      c.globalAlpha = 0.85;
      c.fillRect(gx0 + gw * 0.55, gy0, gw * 0.45, gh);
      c.globalAlpha = 1;
    }
    // Sky glint.
    c.fillStyle = 'rgba(255,255,255,0.18)';
    c.beginPath();
    c.moveTo(gx0, gy0 + gh * 0.5);
    c.lineTo(gx0 + gw * 0.35, gy0);
    c.lineTo(gx0 + gw * 0.5, gy0);
    c.lineTo(gx0, gy0 + gh * 0.75);
    c.fill();
  }
  // Mullion, transom.
  c.fillStyle = frame;
  if (kind !== 'vent') c.fillRect((x0 + x1) / 2 - 3, y0, 6, y1 - y0);
  if (kind === 'window') c.fillRect(x0, gy0 + gh * 0.28, x1 - x0, 5);
  // Steel window grille: thin bars, typical of Chennai flats.
  if (kind !== 'door') {
    c.fillStyle = 'rgba(25,28,32,0.85)';
    for (let x = gx0 + 9; x < gx0 + gw - 4; x += 11) c.fillRect(x, gy0, 2, gh);
    c.fillRect(gx0, gy0 + gh * 0.62, gw, 2);
  }
  // Shadow cast by the sunshade.
  const sh = c.createLinearGradient(0, y0, 0, y0 + 26);
  sh.addColorStop(0, 'rgba(0,0,0,0.35)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = sh;
  c.fillRect(x0 - 16, y0 - 5, x1 - x0 + 32, 31);
  // Sill and the rain streaks under it.
  if (kind !== 'door') {
    c.fillStyle = '#f4f2ee';
    c.fillRect(x0 - 6, y1, x1 - x0 + 12, 6);
    m.fillStyle = '#fff';
    m.fillRect(x0 - 6, y1, x1 - x0 + 12, 6);
    for (let i = 0; i < 7; i++) {
      const sx = x0 + r() * (x1 - x0);
      const len = 15 + r() * 45;
      const st = c.createLinearGradient(0, y1 + 6, 0, y1 + 6 + len);
      st.addColorStop(0, 'rgba(60,50,40,0.16)');
      st.addColorStop(1, 'rgba(60,50,40,0)');
      c.fillStyle = st;
      c.fillRect(sx, y1 + 6, 2 + r() * 4, len);
    }
  }
}

function shade(hex: string, k: number) {
  const c = new THREE.Color(hex);
  return '#' + c.offsetHSL(0, 0, k).getHexString();
}

/** Four facade bays side by side: window, window with curtains, narrow window + ventilator, balcony door. */
function facadeAtlas() {
  const r = prng(11);
  return maskedTexture(1024, 256, (c, m) => {
    // Wall: off-white so the vertex colour reads true, with a weathered lower half.
    c.fillStyle = '#e4e0d8';
    c.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 40; i++) {
      const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, 'rgba(90,80,65,0.07)');
      g.addColorStop(1, 'rgba(90,80,65,0)');
      c.save();
      c.translate(r() * 1024, 150 + r() * 120);
      c.scale(30 + r() * 60, 20 + r() * 40);
      c.fillStyle = g;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    // Slab band at the bottom of every floor.
    c.fillStyle = '#f2efe9';
    c.fillRect(0, 246, 1024, 10);
    c.fillStyle = 'rgba(0,0,0,0.12)';
    c.fillRect(0, 244, 1024, 2);

    const frames = ['#3f6f6b', '#6b4b3a', '#3f6f6b', '#2f5d43'];
    drawOpening(c, m, 0, { x0: 64, x1: 192, bottom: 0.9, top: 2.25 }, frames[0], 'window', r);
    drawOpening(c, m, 256, { x0: 58, x1: 198, bottom: 0.9, top: 2.25 }, frames[1], 'window', r);
    drawOpening(c, m, 512, { x0: 44, x1: 124, bottom: 0.9, top: 2.25 }, frames[2], 'window', r);
    drawOpening(c, m, 512, { x0: 158, x1: 214, bottom: 1.8, top: 2.25 }, frames[2], 'vent', r);
    drawOpening(c, m, 768, { x0: 76, x1: 180, bottom: 0.12, top: 2.25 }, frames[3], 'door', r);
    grain(c, 9, 12);
  });
}

/** Curtain-wall bays for the OMR towers: spandrel panel, mullions, glass with varying reflections and blinds. */
function glassAtlas() {
  const r = prng(21);
  return canvasTexture(1024, (c) => {
    for (let v = 0; v < 4; v++) {
      const ox = v * 256;
      // Spandrel (opaque band hiding the floor slab).
      c.fillStyle = '#d5d9dc';
      c.fillRect(ox, 0, 256, 256);
      const top = 8;
      const bottom = 186;
      for (let p = 0; p < 2; p++) {
        const px = ox + p * 128;
        const g = c.createLinearGradient(px, top, px + 128, bottom);
        const light = 0.75 + r() * 0.5;
        g.addColorStop(0, `rgb(${110 * light},${150 * light},${185 * light})`);
        g.addColorStop(0.5, `rgb(${50 * light},${85 * light},${120 * light})`);
        g.addColorStop(1, `rgb(${35 * light},${60 * light},${88 * light})`);
        c.fillStyle = g;
        c.fillRect(px + 4, top, 120, bottom - top);
        if (r() < 0.45) {
          // Blinds pulled partway down.
          c.fillStyle = 'rgba(225,225,215,0.75)';
          const bh = 20 + r() * 80;
          c.fillRect(px + 4, top, 120, bh);
          c.fillStyle = 'rgba(0,0,0,0.08)';
          for (let y = top + 4; y < top + bh; y += 5) c.fillRect(px + 4, y, 120, 1);
        }
        // Reflection streak.
        c.fillStyle = 'rgba(255,255,255,0.12)';
        c.beginPath();
        c.moveTo(px + 4, bottom - 40);
        c.lineTo(px + 70, top);
        c.lineTo(px + 95, top);
        c.lineTo(px + 4, bottom);
        c.fill();
      }
      // Mullions and transoms.
      c.fillStyle = '#9aa4ad';
      c.fillRect(ox, 0, 4, 256);
      c.fillRect(ox + 126, 0, 4, 256);
      c.fillRect(ox + 252, 0, 4, 256);
      c.fillRect(ox, bottom, 256, 4);
      c.fillRect(ox, top - 4, 256, 4);
    }
  }, 256);
}

/** Ground-floor shops, open for business: shelves, goods, a tube light and a half-rolled shutter. */
function shopAtlas() {
  const r = prng(31);
  return canvasTexture(1024, (c) => {
    const themes = [
      ['#c2185b', '#f9a825', '#7b1fa2', '#00897b', '#e64a19', '#3949ab'], // silks and saris
      ['#8d6e63', '#ffcc80', '#a1887f', '#fff3e0', '#6d4c41', '#d7ccc8'], // provisions: sacks and jars
      ['#ffb74d', '#fff176', '#ff8a65', '#f5f5f5', '#e57373', '#ffd54f'], // sweets
      ['#1e88e5', '#212121', '#e53935', '#43a047', '#fdd835', '#90a4ae'], // mobiles and electricals
    ];
    for (let v = 0; v < 4; v++) {
      const ox = v * 256;
      c.fillStyle = '#d8d2c6';
      c.fillRect(ox, 0, 256, 256);
      const top = yAt(2.7);
      // Interior.
      const g = c.createLinearGradient(0, top, 0, 256);
      g.addColorStop(0, '#5a4a3c');
      g.addColorStop(1, '#2e251e');
      c.fillStyle = g;
      c.fillRect(ox + 10, top, 236, 256 - top);
      // Shelves of goods.
      const cols = themes[v];
      for (let row = 0; row < 4; row++) {
        const y = top + 34 + row * 34;
        c.fillStyle = '#6d5a48';
        c.fillRect(ox + 14, y + 26, 228, 4);
        for (let x = ox + 16; x < ox + 240; ) {
          const bw = 6 + r() * 14;
          const bh = 12 + r() * 14;
          c.fillStyle = cols[Math.floor(r() * cols.length)];
          c.fillRect(x, y + 26 - bh, bw - 1, bh);
          x += bw;
        }
      }
      // Counter.
      c.fillStyle = v === 2 ? 'rgba(200,230,240,0.55)' : '#7a5c43';
      c.fillRect(ox + 20, 206, 216, 50);
      c.fillStyle = 'rgba(255,255,255,0.25)';
      c.fillRect(ox + 20, 206, 216, 4);
      // Tube light glow.
      c.fillStyle = '#fffbe8';
      c.fillRect(ox + 90, top + 26, 76, 4);
      const glow = c.createRadialGradient(ox + 128, top + 28, 2, ox + 128, top + 28, 90);
      glow.addColorStop(0, 'rgba(255,250,225,0.35)');
      glow.addColorStop(1, 'rgba(255,250,225,0)');
      c.fillStyle = glow;
      c.fillRect(ox + 10, top, 236, 120);
      // Half-rolled shutter.
      c.fillStyle = '#9ea3a6';
      c.fillRect(ox + 10, top, 236, 22);
      c.fillStyle = 'rgba(0,0,0,0.25)';
      for (let y = top + 3; y < top + 22; y += 4) c.fillRect(ox + 10, y, 236, 1);
      // Pillars.
      c.fillStyle = '#cfc8bb';
      c.fillRect(ox, top, 10, 256 - top);
      c.fillRect(ox + 246, top, 10, 256 - top);
    }
    grain(c, 6, 32);
  }, 256);
}

/** Made-up shop names for the signboards (16 rows of one atlas). */
export const SHOP_NAMES = [
  'Selvi Stores', 'Thendral Textiles', 'Arul Medicals', 'Malar Flowers',
  'Ganesh Hardwares', 'Vel Mobiles', 'Kaveri Sweets', 'Nila Opticals',
  'Anbu Tiffin Centre', 'Meena Fancy Store', 'Raja Xerox', 'Kannan Bakery',
  'Surya Electricals', 'Ponni Rice Mandi', 'Muthu Tailors', 'Kavitha Silks',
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
    c.fillStyle = '#b8282e';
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
    facade: surfaced(std({ ...base, roughness: 0.55, map: facadeAtlas() }), S, 'plaster', { tile: 2.2, bump: 0.9, grime: 0.85, masked: true }),
    glass: std({ ...base, roughness: 0.08, metalness: 0.6, map: glassAtlas(), envMapIntensity: 1.35 }),
    shop: std({ ...base, roughness: 0.55, map: shop, emissiveMap: shop, emissive: '#ffffff', emissiveIntensity: 0.55 }),
    signs: std({ ...base, roughness: 0.45, emissive: '#ffffff', emissiveIntensity: 0.12 }),
    rail: std({ ...base, roughness: 0.45, metalness: 0.5, map: railTexture(), alphaTest: 0.35, alphaToCoverage: true }),
    roofTiles: std({ ...base, roughness: 0.85, map: roofTileTexture() }),
    paving: surfaced(std({ ...base, roughness: 0.85 }), S, 'concrete', { tile: 2.6, bump: 1, slabs: 0.42 }),
    asphalt: surfaced(std({ ...base, roughness: 0.9, map: asphaltTexture() }), S, 'asphalt', { tile: 2.6, bump: 1.1, breakup: true }),
    grass: surfaced(std({ ...base, roughness: 1 }), S, 'grass', { tile: 2.2, bump: 1.2, breakup: true }),
    leaves: foliage(std({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.75, map: S.leaves, alphaTest: 0.5, alphaToCoverage: true })),
    fronds: foliage(std({ vertexColors: true, roughness: 0.75, envMapIntensity: 0.8, map: frondTexture(), alphaTest: 0.5, alphaToCoverage: true })),
    stripes: surfaced(std({ ...base, roughness: 0.85, map: stripeTexture() }), S, 'plaster', { tile: 2.2, bump: 0.8, grime: 0.7 }),
    kerb: surfaced(std({ ...base, roughness: 0.85, map: kerbTexture() }), S, 'concrete', { tile: 1.6, bump: 0.8 }),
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
    ground: surfaced(std({ vertexColors: true, roughness: 1 }), S, 'concrete', { tile: 3.4, bump: 0.8, breakup: true }),
    canal: std({ vertexColors: true, roughness: 0.08, metalness: 0.1, envMapIntensity: 1.1 }),
    court: surfaced(std({ vertexColors: true, roughness: 0.95 }), S, 'sand', { tile: 4, bump: 0.5, breakup: true }),
    ballast: surfaced(std({ vertexColors: true, roughness: 1 }), S, 'asphalt', { tile: 1.6, bump: 1.6 }),
    roof: surfaced(std({ vertexColors: true, roughness: 0.95 }), S, 'concrete', { tile: 2.6, bump: 0.8, breakup: true, grime: 0.4 }),
    canvas: std({ vertexColors: true, roughness: 0.82, envMapIntensity: 0.7 }),
    lamp: glowing(std({ vertexColors: true, roughness: 0.3, emissive: '#ffffff', emissiveIntensity: 0.6 })),
  };
}
