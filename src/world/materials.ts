import * as THREE from 'three';

export type MatKey = 'flat' | 'facade' | 'glass' | 'stripes' | 'kerb' | 'water';
export type Materials = Record<MatKey, THREE.Material>;

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** One 3m x 3m facade bay: white wall (tinted by vertex colour), a window, a floor ledge line. */
function windowTexture() {
  return canvasTexture(128, (c, s) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, s, s);
    c.fillStyle = '#d9d2c6';
    c.fillRect(0, s - 8, s, 8); // floor band
    c.fillStyle = '#33465a';
    c.fillRect(30, 26, 68, 62); // window
    c.fillStyle = '#5a7590';
    c.fillRect(34, 30, 28, 26); // reflection
    c.fillStyle = '#ece7de';
    c.fillRect(26, 88, 76, 6); // sill
    c.fillStyle = '#b9b2a6';
    c.fillRect(62, 26, 4, 62); // mullion
  });
}

function glassTexture() {
  return canvasTexture(128, (c, s) => {
    c.fillStyle = '#e9eef2';
    c.fillRect(0, 0, s, s);
    const g = c.createLinearGradient(0, 0, s, s);
    g.addColorStop(0, '#5f8fb3');
    g.addColorStop(1, '#2f5b80');
    c.fillStyle = g;
    c.fillRect(0, 14, s, s - 28);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.fillRect(0, 14, s, 4);
    c.fillStyle = '#c9d3dc';
    c.fillRect(s / 2 - 2, 14, 4, s - 28);
  });
}

/** Red and white vertical bands: the paint on Tamil temple compound walls. */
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

export function createMaterials(): Materials {
  const base = { vertexColors: true, flatShading: true } as const;
  return {
    flat: new THREE.MeshStandardMaterial({ ...base, roughness: 0.92 }),
    facade: new THREE.MeshStandardMaterial({ ...base, roughness: 0.85, map: windowTexture() }),
    glass: new THREE.MeshStandardMaterial({ ...base, roughness: 0.3, metalness: 0.25, map: glassTexture() }),
    stripes: new THREE.MeshStandardMaterial({ ...base, roughness: 0.9, map: stripeTexture() }),
    kerb: new THREE.MeshStandardMaterial({ ...base, roughness: 0.9, map: kerbTexture() }),
    water: new THREE.MeshStandardMaterial({ ...base, roughness: 0.25, metalness: 0.1 }),
  };
}
