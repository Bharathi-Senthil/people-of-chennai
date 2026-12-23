import * as THREE from 'three';
import { night } from '../core/night';
import { Rng } from '../core/rng';
import { MeshBuilder, boxAt, cylAt, limb } from './builder';
import type { Colliders, Solid } from './colliders';
import type { Materials, MatKey } from './materials';
import { GENERIC, GLAZED, NO_FRONT, TRADES, openAt, tradeOf, type Trade } from './trades';

/** A shop: the middle of its opening at the foot of the wall, the way it faces, how wide it is and the open ground before it. */
export interface Shop {
  id: string;
  x: number;
  z: number;
  turn: number;
  w: number;
  room: number;
  trade: Trade;
  seed: number;
  /** Named on the map, rather than made up. */
  real: boolean;
}

const HIGH = 2.72;
const REACH = 90;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/* ---------------------------------------------------------------------------------------------- what is on the shelves */

type Ctx = CanvasRenderingContext2D;
const W = 512;
const H = 256;

const pick = <T,>(r: Rng, l: readonly T[]) => l[Math.floor(r.next() * l.length)];

/** Shelving across the whole wall, filled by `item(x, floor, width, height)`. */
function shelves(c: Ctx, r: Rng, rows: number, top: number, bottom: number, board: string, item: (x: number, y: number, h: number) => number) {
  const step = (bottom - top) / rows;
  for (let k = 0; k < rows; k++) {
    const y = top + (k + 1) * step;
    const g = c.createLinearGradient(0, y - step, 0, y);
    g.addColorStop(0, 'rgba(12,9,6,0.72)');
    g.addColorStop(0.55, 'rgba(12,9,6,0.3)');
    c.fillStyle = g;
    c.fillRect(0, y - step, W, step);
    for (let x = 3; x < W - 6; ) x += item(x, y - 3, step - 6) + 0.6 + r.next() * 1.2;
    c.fillStyle = board;
    c.fillRect(0, y - 3, W, 3.4);
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.fillRect(0, y + 0.4, W, 2);
  }
  for (let x = 0; x <= W; x += 128) {
    c.fillStyle = board;
    c.fillRect(x - 2, top, 4, bottom - top);
  }
}

/** A packet with a band and a label. */
function packet(c: Ctx, r: Rng, x: number, y: number, w: number, h: number, colors: readonly string[]) {
  c.fillStyle = pick(r, colors);
  c.fillRect(x, y - h, w, h);
  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.fillRect(x + w * 0.15, y - h * 0.72, w * 0.7, h * 0.24);
  c.fillStyle = pick(r, colors);
  c.fillRect(x, y - h * 0.3, w, h * 0.12);
  c.fillStyle = 'rgba(0,0,0,0.28)';
  c.fillRect(x + w - 1, y - h, 1, h);
}

const PACKS = ['#a63a2c', '#c08a2e', '#3d6a4c', '#32588a', '#c9c2b0', '#7a3f5c', '#b86a2c', '#5a7f8c', '#d3b866', '#8c2f2f', '#e0dccf'] as const;

function wash(c: Ctx, wall: string, floor = 'rgba(0,0,0,0.4)') {
  c.fillStyle = wall;
  c.fillRect(0, 0, W, H);
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.18)');
  g.addColorStop(0.2, 'rgba(0,0,0,0)');
  g.addColorStop(0.75, 'rgba(0,0,0,0)');
  g.addColorStop(1, floor);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
}

/** A framed picture of the gods with a small light, over every till. */
function shrine(c: Ctx, x: number, y: number) {
  c.fillStyle = '#6d2f1c';
  c.fillRect(x - 15, y - 12, 30, 26);
  c.fillStyle = '#d2a24a';
  c.fillRect(x - 12, y - 9, 24, 20);
  c.fillStyle = '#8c3b2a';
  c.beginPath();
  c.ellipse(x, y + 3, 6, 8, 0, 0, 7);
  c.fill();
  c.fillStyle = '#ffcf5a';
  for (let i = -6; i <= 6; i++) c.fillRect(x + i * 2.6, y + 14 + Math.cos(i / 4) * 5, 1.8, 1.8);
}

const PAINT: Record<Trade, (c: Ctx, r: Rng) => void> = {
  grocery: (c, r) => {
    wash(c, '#b7ad95');
    shelves(c, r, 6, 14, 214, '#7a6446', (x, y, h) => {
      const w = 6 + r.next() * 8;
      packet(c, r, x, y, w, h * (0.55 + r.next() * 0.4), PACKS);
      return w;
    });
    shrine(c, 256, 28);
  },
  veg: (c, r) => {
    wash(c, '#8f9a7c');
    const kinds = ['#a3392a', '#c4742a', '#5d7f38', '#7c4a63', '#c9b26a', '#8a6a3f', '#6f9440'];
    for (let k = 0; k < 4; k++) for (let i = 0; i < 8; i++) {
      const [x, y, col] = [i * 64, 84 + k * 42, kinds[(i + k * 3) % 7]];
      c.fillStyle = '#4f3f2b';
      c.fillRect(x + 2, y, 60, 40);
      for (let q = 0; q < 46; q++) {
        c.fillStyle = col;
        c.globalAlpha = 0.65 + r.next() * 0.35;
        c.beginPath();
        c.arc(x + 7 + r.next() * 50, y + 6 + r.next() * 28, 3.4 + r.next() * 1.8, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
    }
    for (let i = 0; i < 9; i++) {
      c.fillStyle = '#b89a38';
      for (let q = 0; q < 14; q++) c.fillRect(24 + i * 56 + r.next() * 18, 18 + q * 3, 3, 13);
    }
  },
  tea: (c, r) => {
    wash(c, '#a7b6ad');
    shelves(c, r, 2, 40, 128, '#6f5a42', (x, y, h) => {
      const w = 13;
      c.fillStyle = 'rgba(215,220,215,0.5)';
      c.fillRect(x, y - h * 0.8, w, h * 0.8);
      c.fillStyle = pick(r, ['#b07a3c', '#8c5a2e', '#c7a262', '#6d4a30']);
      c.fillRect(x + 1.5, y - h * 0.6, w - 3, h * 0.58);
      c.fillStyle = '#a13a2a';
      c.fillRect(x, y - h * 0.88, w, h * 0.12);
      return w + 2;
    });
    // Price board, stove and steel.
    c.fillStyle = '#20312a';
    c.fillRect(178, 134, 120, 58);
    c.fillStyle = '#dcd8c4';
    for (let i = 0; i < 5; i++) c.fillRect(186, 142 + i * 10, 40 + r.next() * 30, 3), c.fillRect(270, 142 + i * 10, 18, 3);
    c.fillStyle = '#8f9496';
    c.fillRect(20, 186, 130, 70);
    c.fillStyle = '#c3c6c8';
    for (let i = 0; i < 4; i++) c.fillRect(28 + i * 30, 164, 22, 22);
    shrine(c, 440, 26);
  },
  food: (c, r) => {
    wash(c, '#c9b48f');
    c.fillStyle = '#7f2d22';
    c.fillRect(0, 170, W, 86);
    for (let i = 0; i < 26; i++) for (let k = 0; k < 4; k++) {
      c.strokeStyle = 'rgba(255,240,210,0.18)';
      c.strokeRect(i * 20, 172 + k * 21, 20, 21);
    }
    // Lit menu boards, a serving hatch with steel vessels behind it.
    for (let i = 0; i < 4; i++) {
      c.fillStyle = ['#7c2219', '#1f4b33', '#8a5a18', '#243f66'][i];
      c.fillRect(14 + i * 92, 22, 82, 62);
      c.fillStyle = '#f0e2b8';
      for (let k = 0; k < 7; k++) c.fillRect(22 + i * 92, 30 + k * 7.4, 30 + r.next() * 18, 2.6), c.fillRect(80 + i * 92, 30 + k * 7.4, 10, 2.6);
    }
    c.fillStyle = '#2a241d';
    c.fillRect(30, 104, 250, 62);
    c.fillStyle = '#b9bdbf';
    for (let i = 0; i < 9; i++) c.beginPath(), c.ellipse(52 + i * 26, 150, 11, 13 + r.next() * 5, 0, 0, 7), c.fill();
    c.fillStyle = '#51402e';
    c.fillRect(392, 60, 90, 196);
    shrine(c, 330, 130);
  },
  bakery: (c, r) => {
    wash(c, '#d6c3a0');
    shelves(c, r, 5, 20, 210, '#caa46a', (x, y, h) => {
      const w = 12 + r.next() * 12;
      c.fillStyle = pick(r, ['#b5752f', '#c98f44', '#8f5426', '#dcb876', '#7a3f22', '#e3cfa2', '#a9433a', '#d99a9a']);
      if (r.next() < 0.5) c.fillRect(x, y - h * 0.4, w, h * 0.4);
      else c.beginPath(), c.ellipse(x + w / 2, y - h * 0.2, w / 2, h * 0.24, 0, 0, 7), c.fill();
      return w;
    });
    c.fillStyle = 'rgba(255,220,150,0.22)';
    c.fillRect(0, 14, W, 200);
  },
  pharmacy: (c, r) => {
    wash(c, '#dfe5e2');
    shelves(c, r, 9, 10, 236, '#e8ebe9', (x, y, h) => {
      const w = 5 + r.next() * 9;
      c.fillStyle = pick(r, ['#e9ece9', '#d8dfe2', '#c4d6df', '#e2d2c4', '#b9cfc0', '#5a88a8', '#a94a42', '#d0b45a', '#3f7f66']);
      c.fillRect(x, y - h * 0.82, w, h * 0.82);
      c.fillStyle = pick(r, ['#2f6f9a', '#a83a34', '#3d8a63', '#7a5a9a']);
      c.fillRect(x, y - h * 0.5, w, h * 0.16);
      return w;
    });
  },
  hardware: (c, r) => {
    wash(c, '#938b7e');
    shelves(c, r, 5, 12, 186, '#5b5e60', (x, y, h) => {
      const k = r.next();
      if (k < 0.45) {
        const w = 15 + r.next() * 5;
        c.fillStyle = pick(r, ['#c9cccd', '#b9bcbd', '#d9d4c4']);
        c.fillRect(x, y - h * 0.8, w, h * 0.8);
        c.fillStyle = pick(r, ['#2f5f9a', '#b8392c', '#d29a2a', '#3d8052', '#7c3f7a']);
        c.fillRect(x, y - h * 0.62, w, h * 0.42);
        return w;
      }
      if (k < 0.7) {
        c.strokeStyle = pick(r, ['#b0372c', '#23262a', '#c9a02e', '#2f6a4a', '#5a5f66']);
        c.lineWidth = 4;
        c.beginPath();
        c.arc(x + 11, y - 12, 8.5, 0, 7);
        c.stroke();
        return 22;
      }
      c.fillStyle = pick(r, ['#6d5a42', '#4d5458', '#8a7752']);
      c.fillRect(x, y - h * 0.6, 20, h * 0.6);
      return 20;
    });
    for (let i = 0; i < 34; i++) {
      c.fillStyle = pick(r, ['#5f6468', '#84898c', '#d8d5cb', '#6a4b34', '#3a5f7a']);
      c.fillRect(8 + i * 15, 190 - r.next() * 60, 4 + r.next() * 3, 80);
    }
  },
  cloth: (c, r) => {
    wash(c, '#d9cdb4');
    const dyes = ['#8c2438', '#b5702a', '#2f5e58', '#46306a', '#a8872f', '#1f4b78', '#93405f', '#5c7340', '#c2b299', '#7a2a24', '#3a7a86', '#d0a7ae'];
    shelves(c, r, 5, 12, 168, '#a98a5c', (x, y, h) => {
      const w = 22;
      const n = 4 + Math.floor(r.next() * 3);
      for (let i = 0; i < n; i++) {
        c.fillStyle = pick(r, dyes);
        c.fillRect(x, y - ((i + 1) * h * 0.9) / n, w, (h * 0.9) / n - 0.8);
        c.fillStyle = 'rgba(255,230,170,0.35)';
        c.fillRect(x + 3, y - ((i + 1) * h * 0.9) / n + 1, 3, 1.4);
      }
      return w;
    });
    for (let i = 0; i < 26; i++) {
      c.fillStyle = pick(r, dyes);
      c.fillRect(6 + i * 19.6, 172, 16, 66 + r.next() * 8);
      c.fillStyle = 'rgba(0,0,0,0.2)';
      c.fillRect(15 + i * 19.6, 172, 2, 66);
    }
  },
  tailor: (c, r) => {
    wash(c, '#a8b3a4');
    c.fillStyle = '#5d4a34';
    c.fillRect(20, 40, 470, 4);
    const dyes = ['#d8d3c4', '#5a6b80', '#8c5a4c', '#c2b08c', '#4d5a4c', '#a33f4a', '#d0c4d0', '#34506a'];
    for (let i = 0; i < 20; i++) {
      c.fillStyle = pick(r, dyes);
      const x = 26 + i * 23;
      c.beginPath();
      c.moveTo(x + 10, 44), c.lineTo(x + 21, 54), c.lineTo(x + 19, 100 + r.next() * 24), c.lineTo(x + 1, 100), c.lineTo(x - 1, 54);
      c.fill();
    }
    shelves(c, r, 2, 138, 214, '#6f5a42', (x, y, h) => (packet(c, r, x, y, 14, h * 0.8, dyes), 14));
  },
  salon: (c, r) => {
    wash(c, '#c8d2d2');
    for (let i = 0; i < 4; i++) {
      c.fillStyle = '#5b4330';
      c.fillRect(20 + i * 124, 46, 100, 116);
      const g = c.createLinearGradient(20 + i * 124, 46, 120 + i * 124, 160);
      g.addColorStop(0, '#dfe8ea');
      g.addColorStop(0.5, '#93a6ad');
      g.addColorStop(1, '#c3d0d3');
      c.fillStyle = g;
      c.fillRect(25 + i * 124, 51, 90, 106);
      c.fillStyle = '#e9e4d8';
      c.fillRect(16 + i * 124, 166, 108, 6);
      for (let k = 0; k < 7; k++) c.fillStyle = pick(r, PACKS), c.fillRect(24 + i * 124 + k * 13, 152, 6, 14);
      c.fillStyle = '#1d1f23';
      c.fillRect(46 + i * 124, 186, 46, 70);
    }
    for (let i = 0; i < 6; i++) c.fillStyle = pick(r, ['#7a5a48', '#54443c', '#a07a62']), c.fillRect(24 + i * 82, 12, 60, 28);
  },
  mobile: (c, r) => {
    wash(c, '#e7e9ec');
    for (let k = 0; k < 2; k++) for (let i = 0; i < 6; i++) {
      c.fillStyle = pick(r, ['#1f3f8a', '#c23a2a', '#1c1e22', '#2a8a6a', '#e0a02a', '#6a3a9a']);
      c.fillRect(8 + i * 84, 12 + k * 62, 76, 54);
      c.fillStyle = '#0f1114';
      c.fillRect(34 + i * 84, 18 + k * 62, 22, 42);
      c.fillStyle = pick(r, ['#7fb0d8', '#d8a07f', '#a0d8b0']);
      c.fillRect(36 + i * 84, 21 + k * 62, 18, 36);
    }
    shelves(c, r, 3, 140, 230, '#ffffff', (x, y, h) => {
      c.fillStyle = pick(r, ['#22252a', '#33507a', '#8a3a3a', '#d8dade', '#3a6a5a']);
      c.fillRect(x, y - h * 0.86, 9, h * 0.86);
      return 11;
    });
  },
  jewel: (c) => {
    wash(c, '#7a1f2a');
    for (let k = 0; k < 3; k++) for (let i = 0; i < 7; i++) {
      const [x, y] = [14 + i * 71, 24 + k * 66];
      c.fillStyle = '#2a0c12';
      c.fillRect(x, y, 60, 54);
      c.strokeStyle = '#e2b34a';
      c.lineWidth = 2.6;
      c.beginPath();
      c.arc(x + 30, y + 12, 17, 0.25, 2.9);
      c.stroke();
      c.fillStyle = '#f0cf72';
      for (let q = 0; q < 9; q++) c.fillRect(x + 12 + q * 4.2, y + 24 + Math.sin((q / 8) * 3.1) * 13, 2.6, 4);
    }
  },
  paper: (c, r) => {
    wash(c, '#cfc9b8');
    shelves(c, r, 6, 10, 206, '#8a7350', (x, y, h) => {
      const w = 3 + r.next() * 5;
      c.fillStyle = pick(r, PACKS);
      const q = h * (0.65 + r.next() * 0.3);
      c.fillRect(x, y - q, w, q);
      return w;
    });
    c.fillStyle = '#d9dcdd';
    c.fillRect(360, 150, 90, 100);
    c.fillStyle = '#3a4046';
    c.fillRect(360, 150, 90, 14);
  },
  meat: (c, r) => {
    wash(c, '#c5d2d6');
    for (let i = 0; i < 27; i++) for (let k = 0; k < 13; k++) {
      c.strokeStyle = 'rgba(90,110,120,0.35)';
      c.strokeRect(i * 19.4, k * 19.4, 19.4, 19.4);
    }
    c.fillStyle = '#6d7276';
    c.fillRect(0, 44, W, 5);
    for (let i = 0; i < 9; i++) {
      c.fillStyle = pick(r, ['#a8584c', '#b87062', '#8f4038']);
      c.beginPath();
      c.ellipse(40 + i * 54, 96, 12 + r.next() * 5, 42 + r.next() * 12, 0, 0, 7);
      c.fill();
      c.fillStyle = 'rgba(240,225,205,0.6)';
      c.fillRect(38 + i * 54, 60, 5, 60);
    }
    c.fillStyle = '#7a5a40';
    c.fillRect(60, 196, 380, 60);
  },
  garage: (c, r) => {
    wash(c, '#7f7a70');
    for (let i = 0; i < 9; i++) for (let k = 0; k < 2; k++) {
      c.strokeStyle = '#191a1c';
      c.lineWidth = 10;
      c.beginPath();
      c.arc(34 + i * 56, 42 + k * 56, 19, 0, 7);
      c.stroke();
    }
    shelves(c, r, 2, 138, 200, '#54585b', (x, y, h) => (packet(c, r, x, y, 10, h * 0.85, ['#b8392c', '#d9a02a', '#2f4f7a', '#24272a', '#5a7a4a', '#c9ccce']), 11));
    c.fillStyle = '#a8342a';
    c.fillRect(36, 206, 80, 50);
    c.fillStyle = '#3a3d40';
    for (let i = 0; i < 16; i++) c.fillRect(150 + i * 20, 206 + r.next() * 10, 5, 34);
  },
  mart: (c, r) => {
    wash(c, '#e6e8e6');
    for (let k = 0; k < 4; k++) {
      c.fillStyle = ['#c0392b', '#2f7d4a', '#d08a22', '#2f5f9a'][k];
      c.fillRect(6 + k * 128, 8, 116, 20);
      c.fillStyle = '#ffffff';
      c.fillRect(30 + k * 128, 15, 66, 6);
    }
    shelves(c, r, 6, 34, 236, '#d9dcdd', (x, y, h) => {
      const w = 6 + r.next() * 6;
      const col = pick(r, PACKS);
      for (let i = 0; i < 4; i++) packet(c, r, x + i * w, y, w - 0.6, h * 0.86, [col, col, '#e0dccf']);
      return w * 4;
    });
  },
  bank: (c, r) => {
    wash(c, '#e3e6e8');
    c.fillStyle = '#244a80';
    c.fillRect(0, 20, W, 34);
    c.fillStyle = '#f2f4f6';
    c.fillRect(150, 31, 210, 11);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = '#39424c';
      c.fillRect(42 + i * 160, 92, 76, 150);
      c.fillStyle = '#7fb4dc';
      c.fillRect(54 + i * 160, 104, 52, 36);
      c.fillStyle = '#c9ced2';
      c.fillRect(58 + i * 160, 152, 44, 18);
    }
    for (let i = 0; i < 5; i++) c.fillStyle = pick(r, PACKS), c.fillRect(120 + i * 60, 66, 26, 20);
  },
  office: (c, r) => {
    wash(c, '#d3d0c6');
    c.fillStyle = '#6a4e36';
    c.fillRect(90, 160, 330, 96);
    c.fillStyle = '#8b6a4a';
    c.fillRect(80, 152, 350, 10);
    c.fillStyle = '#ece8dc';
    c.fillRect(150, 50, 210, 60);
    c.fillStyle = '#3b4d60';
    c.fillRect(176, 74, 158, 12);
    for (let i = 0; i < 4; i++) c.fillStyle = pick(r, ['#4a5a6a', '#7a5a4a', '#5a6a4a']), c.fillRect(10 + i * 18, 190, 14, 60);
    c.fillStyle = '#46663c';
    c.beginPath(), c.ellipse(470, 180, 26, 44, 0, 0, 7), c.fill();
  },
  motors: (c, r) => {
    wash(c, '#e9ebec');
    c.fillStyle = '#2b3036';
    c.fillRect(0, 14, W, 40);
    for (let i = 0; i < 3; i++) {
      const x = 26 + i * 165;
      const col = pick(r, ['#b02a24', '#2a4f8a', '#c9ccce', '#3a3d42']);
      c.fillStyle = 'rgba(0,0,0,0.25)';
      c.fillRect(x, 222, 140, 8);
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(x, 214), c.lineTo(x + 4, 186), c.lineTo(x + 34, 180), c.lineTo(x + 54, 156), c.lineTo(x + 100, 156), c.lineTo(x + 122, 182), c.lineTo(x + 140, 190), c.lineTo(x + 140, 214);
      c.fill();
      c.fillStyle = '#1b2229';
      c.beginPath();
      c.moveTo(x + 42, 180), c.lineTo(x + 58, 161), c.lineTo(x + 98, 161), c.lineTo(x + 114, 180);
      c.fill();
      for (const q of [30, 112]) c.beginPath(), c.arc(x + q, 214, 13, 0, 7), c.fill();
    }
  },
  clinic: (c, r) => {
    wash(c, '#dfe9e6');
    c.fillStyle = '#2f7f66';
    c.fillRect(0, 150, W, 6);
    c.fillStyle = '#ffffff';
    c.fillRect(200, 40, 110, 76);
    c.fillStyle = '#2f8a63';
    c.fillRect(248, 50, 14, 56);
    c.fillRect(227, 71, 56, 14);
    for (let i = 0; i < 6; i++) c.fillStyle = pick(r, ['#4a7a92', '#3f6f86']), c.fillRect(30 + i * 28, 182, 24, 60);
    c.fillStyle = '#c9b796';
    c.fillRect(300, 168, 170, 88);
  },
};

function interiors(half: boolean) {
  const [w, h] = half ? [W / 2, H / 2] : [W, H];
  const data = new Uint8Array(w * h * 4 * TRADES.length);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  TRADES.forEach((t, i) => {
    c.setTransform(w / W, 0, 0, h / H, 0, 0);
    PAINT[t](c, new Rng(700 + i));
    data.set(c.getImageData(0, 0, w, h).data, i * w * h * 4);
  });
  const tex = new THREE.DataArrayTexture(data, w, h, TRADES.length);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** The opening: a flat panel through which the eye sees a room with its own back wall, sides, floor and tube light. */
function openings(count: number, half: boolean) {
  const g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0.18);
  const size = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  const shop = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  g.setAttribute('aSize', size);
  g.setAttribute('aShop', shop);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, envMapIntensity: 1.2 });
  const map = { value: interiors(half) };
  mat.onBeforeCompile = (s) => {
    s.uniforms.uRooms = map;
    s.uniforms.uLit = night.lit;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSize;\nattribute vec4 aShop;\nvarying vec3 vAt;\nvarying vec3 vRay;\nvarying vec2 vSize;\nflat varying vec4 vShop;')
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position.x * aSize.x, position.y * aSize.y, position.z);
        vAt = vec3(transformed.xy, 0.0);
        vSize = aSize;
        vShop = aShop;
        vec3 far = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz - cameraPosition;
        vRay = transpose(mat3(instanceMatrix)) * far;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uRooms;
        uniform float uLit;
        varying vec3 vAt;
        varying vec3 vRay;
        varying vec2 vSize;
        flat varying vec4 vShop;
        vec3 roomLight;
        float rh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <map_fragment>', `
        float glass = vShop.w;
        roomLight = vec3(0.0);
        float gap = vSize.y * vShop.z;
        if (vAt.y > gap) {
          // Rolling shutter, painted long ago.
          float rib = fract(vAt.y * 11.0);
          vec3 paint = vShop.y < 0.4 ? vec3(0.27, 0.29, 0.30) : vShop.y < 0.7 ? vec3(0.13, 0.23, 0.32) : vec3(0.18, 0.28, 0.22);
          diffuseColor.rgb = paint * (0.62 + 0.55 * smoothstep(0.0, 0.5, rib) - 0.4 * smoothstep(0.86, 1.0, rib));
          diffuseColor.rgb *= 0.92 + 0.12 * rh(vec2(floor(vAt.y * 11.0), vShop.y));
        } else {
          vec3 d = normalize(vRay);
          float deep = 3.0 + vShop.y * 1.4;
          vec2 half2 = vec2(vSize.x * 0.5 - 0.02, 0.0);
          float tb = deep / max(1e-4, -d.z);
          float tx = ((d.x > 0.0 ? half2.x : -half2.x) - vAt.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x);
          float ty = ((d.y > 0.0 ? vSize.y : 0.02) - vAt.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y);
          float t = min(tb, min(tx, ty));
          vec3 p = vAt + d * t;
          float in01 = clamp(-p.z / deep, 0.0, 1.0);
          float flip = fract(vShop.y * 7.0) < 0.5 ? 1.0 : -1.0;
          vec3 c;
          vec2 dx = vec2(dFdx(vAt.x), dFdy(vAt.x)) * (1.0 + t * 0.35) / vSize.x;
          vec2 dy = vec2(dFdx(vAt.y), dFdy(vAt.y)) * (1.0 + t * 0.35) / vSize.y;
          vec2 gx = vec2(length(dx), 0.0);
          vec2 gy = vec2(0.0, length(dy));
          if (t == tb) c = textureGrad(uRooms, vec3(0.5 + flip * p.x / vSize.x, 1.0 - p.y / vSize.y, vShop.x), gx, gy).rgb;
          else if (t == tx) c = textureGrad(uRooms, vec3(0.5 + (in01 - 0.5) * flip * 0.9, 1.0 - p.y / vSize.y, vShop.x), gx * 2.0, gy).rgb * 0.8;
          else if (d.y > 0.0) c = vec3(0.62, 0.61, 0.57);
          else {
            vec2 q = floor(p.xz * 1.65);
            c = mix(vec3(0.42, 0.40, 0.36), vec3(0.36, 0.33, 0.29), mod(q.x + q.y, 2.0));
          }
          // Daylight reaches a little way in; a tube light on the ceiling does the rest.
          float sky = exp(-in01 * 2.6) * 0.55 + 0.05;
          vec3 lamp = vec3(0.0, vSize.y - 0.12, -deep * 0.45) - p;
          float tube = 1.0 / (1.0 + dot(lamp, lamp) * 0.34);
          diffuseColor.rgb = c * sky;
          vec3 warm = fract(vShop.y * 13.0) < 0.3 ? vec3(1.0, 0.78, 0.5) : vec3(0.93, 0.98, 1.0);
          roomLight = c * warm * tube * mix(0.34, 0.95, uLit);
          if (t == ty && d.y > 0.0 && abs(p.z + deep * 0.45) < 0.04 && abs(p.x) < 0.6) roomLight = warm * 1.7;
          // Plate glass in steel frames.
          if (glass > 0.5) {
            float n = max(2.0, floor(vSize.x / 1.25 + 0.5));
            float f = abs(fract((vAt.x / vSize.x + 0.5) * n + 0.5) - 0.5) * vSize.x / n;
            float bar = max(step(f, 0.028), max(step(abs(vAt.y - 2.15), 0.03), step(vAt.y, 0.09)));
            diffuseColor.rgb = mix(diffuseColor.rgb * 0.8, vec3(0.40, 0.42, 0.44), bar);
            roomLight *= (1.0 - bar) * 0.85;
          }
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (vShop.w > 0.5 && vAt.y < vSize.y * vShop.z) roughnessFactor = 0.05;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += roomLight;');
  };
  const mesh = new THREE.InstancedMesh(g, mat, count);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.name = 'shopfronts';
  return { mesh, size, shop };
}

/* --------------------------------------------------------------------------------- what stands outside, for 3.2 m of front */

const SOAP = ['#a63a2c', '#c08a2e', '#3d6a4c', '#32588a', '#c9c2b0', '#7a3f5c', '#b86a2c', '#5a7f8c', '#d3b866'];

function counter(b: MeshBuilder, x: number, w: number, z: number, d: number, h: number, body: string, top: string, key: MatKey = 'smooth') {
  b.add(boxAt(w, h - 0.05, d, x, 0.02, z), body, 'smooth').add(boxAt(w + 0.06, 0.05, d + 0.06, x, h - 0.03, z), top, key);
}
/** Counter with a glass front and lit shelves. */
function vitrine(b: MeshBuilder, r: Rng, x: number, w: number, z: number, colors: string[], h = 1.0) {
  b.add(boxAt(w, 0.3, 0.46, x, 0.02, z), '#6a5138', 'smooth').add(boxAt(w, 0.03, 0.42, x, 0.62, z), '#c9cdcf', 'smooth').add(boxAt(w, 0.025, 0.46, x, h, z), '#a9bcc2', 'window');
  for (const y of [0.32, 0.65]) {
    const n = Math.floor(w / 0.13);
    for (let i = 0; i < n; i++) b.add(boxAt(0.08 + r.next() * 0.04, 0.09 + r.next() * 0.14, 0.2, x - w / 2 + 0.09 + (i * (w - 0.16)) / n, y, z + 0.03), r.pick(colors), 'smooth');
  }
  b.add(boxAt(w, h - 0.32, 0.012, x, 0.32, z + 0.225), '#cfdde2', 'clear');
  for (const q of [-w / 2, w / 2]) b.add(boxAt(0.03, h - 0.02, 0.46, x + q, 0.02, z), '#8d9296', 'metal');
}
function sack(b: MeshBuilder, r: Rng, x: number, z: number, fill: string) {
  const pts = [[0, 0], [0.2, 0.01], [0.25, 0.12], [0.24, 0.34], [0.2, 0.46], [0.23, 0.52], [0.2, 0.53]].map(([a, h]) => new THREE.Vector2(a, h));
  b.add(new THREE.LatheGeometry(pts, 12).scale(1, 1, 0.9).rotateY(r.next() * 6).translate(x, 0, z), r.pick(['#c9bda0', '#d6cdb6', '#b9ad8f']), 'canvas');
  b.add(new THREE.SphereGeometry(0.2, 12, 5, 0, 6.3, 0, 1.4).scale(1, 0.42, 0.9).translate(x, 0.48, z), fill, 'smooth');
}
/** Strips of sachets hanging from the awning bar. */
function strips(b: MeshBuilder, r: Rng, x0: number, x1: number, z: number, y: number, step = 0.13) {
  b.add(limb(V(x0, y, z), V(x1, y, z), 0.01, 0.01, 5), '#55585a', 'metal');
  for (let x = x0 + 0.06; x < x1; x += step) {
    const c = r.pick(SOAP);
    const n = 4 + Math.floor(r.next() * 4);
    for (let i = 0; i < n; i++) b.add(boxAt(0.085, 0.082, 0.012, x, y - 0.1 - i * 0.09, z + r.range(-0.008, 0.008)), i % 2 ? c : r.pick([c, '#ddd8ca']), 'smooth');
  }
}
function jars(b: MeshBuilder, r: Rng, x: number, n: number, y: number, z: number) {
  for (let i = 0; i < n; i++) b.add(cylAt(0.065, 0.065, 0.17, x + i * 0.145, y, z, 11), r.pick(['#b9854a', '#c9a56a', '#8f4a34', '#7f9a4a', '#d8c9a0', '#a83f4a']), 'smooth').add(cylAt(0.068, 0.068, 0.03, x + i * 0.145, y + 0.17, z, 11), r.pick(['#a33a30', '#2f5f8a', '#d9d4c4']), 'smooth');
}
function heap(b: MeshBuilder, r: Rng, x: number, y: number, z: number, w: number, d: number, s: number, c: string[]) {
  const [nx, nz] = [Math.max(2, Math.round(w / (s * 1.9))), Math.max(2, Math.round(d / (s * 1.9)))];
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const hump = Math.sin(((i + 0.5) / nx) * Math.PI) * Math.sin(((k + 0.5) / nz) * Math.PI);
    b.add(new THREE.IcosahedronGeometry(s, 1).translate(x - w / 2 + ((i + 0.5) * w) / nx + r.range(-0.01, 0.01), y + s * 0.6 + hump * s * 1.6, z - d / 2 + ((k + 0.5) * d) / nz + r.range(-0.01, 0.01)), r.pick(c), 'smooth');
  }
}
function tyre(b: MeshBuilder, x: number, y: number, z: number, r: number, t: number, flat = true) {
  const g = new THREE.TorusGeometry(r, t, 8, 20);
  b.add((flat ? g.rotateX(Math.PI / 2) : g.rotateY(0.15)).translate(x, y, z), '#1c1d1f', 'rubber');
}
/** A garment on a hanger, with the body and folds of real cloth. */
function dress(b: MeshBuilder, r: Rng, x: number, y: number, z: number, color: string, long: number) {
  const g = new THREE.LatheGeometry([[0.2 + long * 0.05, -long], [0.19, -long * 0.75], [0.155, -0.42], [0.175, -0.2], [0.19, -0.07], [0.09, -0.015], [0.05, 0]].map(([a, h]) => new THREE.Vector2(a, h)), 22);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const fold = Math.sin(Math.atan2(p.getZ(i), p.getX(i)) * 9 + x * 7) * 0.02 * Math.min(1, -p.getY(i) / long);
    p.setXYZ(i, p.getX(i) * (1 + fold * 2), p.getY(i), p.getZ(i) * 0.34 + fold);
  }
  g.computeVertexNormals();
  const m = new THREE.Matrix4().makeRotationY(r.range(-0.5, 0.5)).setPosition(x, y, z);
  b.add(g, color, 'canvas', m, [0.62, 1]);
  for (const q of [-1, 1]) b.add(limb(V(q * 0.15, -0.06, 0), V(q * 0.27, -0.33, 0.01), 0.062, 0.072, 9), color, 'canvas', m, [0.75, 1]);
  // A border or a print down the front.
  b.add(boxAt(0.05, long * 0.8, 0.012, 0, -long * 0.9, 0.075), r.pick(['#c9a86a', '#d8d0bc', '#5a2a30']), 'canvas', m);
}

const OUTSIDE: Record<Trade, (b: MeshBuilder, r: Rng) => void> = {
  grocery: (b, r) => {
    counter(b, 0.25, 1.7, 0.95, 0.42, 0.94, '#7d5f3f', '#b7a37d');
    jars(b, r, -0.45, 8, 0.96, 1.0);
    b.add(boxAt(0.3, 0.05, 0.24, 0.88, 0.96, 0.92), '#c9cdcf', 'metal').add(boxAt(0.2, 0.12, 0.03, 0.88, 1.0, 0.82), '#2c3136', 'smooth');
    ['#e6dfca', '#c98f3c', '#8f5a34'].forEach((c, i) => sack(b, r, -1.28 + i * 0.05, 0.5 + i * 0.47, c));
    sack(b, r, 1.42, 0.62, '#d8c17a');
    strips(b, r, -1.45, 1.45, 1.12, 2.35);
    b.add(cylAt(0.13, 0.13, 0.42, 1.42, 0, 1.2, 14), '#6fa3c4', 'clear').add(cylAt(0.05, 0.12, 0.07, 1.42, 0.42, 1.2, 12), '#6fa3c4', 'smooth');
  },
  veg: (b, r) => {
    // Tilted racks of crates, scales on a box at the side.
    for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) {
      const [x, y, z] = [-1.2 + i * 0.68, 0.36 + (1 - k) * 0.3, 0.72 + k * 0.5];
      b.add(boxAt(0.64, 0.16, 0.46, x, y - 0.12, z), r.pick(['#8a6a44', '#3d6f8f', '#4a7a4d', '#94744c']), 'smooth');
      heap(b, r, x, y + 0.02, z, 0.56, 0.4, [0.042, 0.05, 0.036, 0.055][(i + k) % 4], [['#a83a2a', '#b5442f'], ['#6f8f3f', '#7f9f48'], ['#6d3a58', '#7a4464'], ['#c98a3a', '#d09a48'], ['#b59a68', '#a98d5a'], ['#c4a23a', '#b9942f'], ['#4f7a38', '#5c8a40'], ['#c0702a', '#cc7f36']][i + k * 4]);
    }
    for (const x of [-1.5, 1.2]) for (const z of [0.5, 1.4]) b.add(boxAt(0.05, 0.55, 0.05, x, 0, z), '#6d5640', 'smooth');
    for (let i = 0; i < 3; i++) for (let k = 0; k < 14; k++) b.add(limb(V(-1 + i * 0.6 + Math.cos(k * 2.4) * 0.03, 2.12 - k * 0.035, 1.1 + Math.sin(k * 2.4) * 0.03), V(-1 + i * 0.6 + Math.cos(k * 2.4) * 0.11, 2.0 - k * 0.035, 1.1 + Math.sin(k * 2.4) * 0.11), 0.018, 0.012, 5), '#c0a038', 'smooth');
    b.add(boxAt(0.36, 0.7, 0.36, 1.45, 0, 0.8), '#7a5f42', 'smooth').add(boxAt(0.3, 0.05, 0.28, 1.45, 0.72, 0.8), '#b9bcbd', 'metal');
  },
  tea: (b, r) => {
    counter(b, 0, 2.3, 0.95, 0.5, 0.94, '#7a5a4a', '#b9bcbd', 'metal');
    b.add(cylAt(0.17, 0.17, 0.46, -0.8, 0.96, 0.92, 18), '#a97c3a', 'chrome').add(new THREE.SphereGeometry(0.17, 14, 6, 0, 6.3, 0, 1.57).translate(-0.8, 1.42, 0.92), '#a97c3a', 'chrome');
    b.add(cylAt(0.2, 0.16, 0.13, -0.32, 0.96, 0.92, 18), '#c4c7ca', 'chrome').add(cylAt(0.185, 0.185, 0.005, -0.32, 1.07, 0.92, 18), '#e6d8bf', 'smooth');
    for (let i = 0; i < 10; i++) b.add(cylAt(0.026, 0.02, 0.085, 0.02 + (i % 5) * 0.065, 0.96, 1.05 + Math.floor(i / 5) * 0.07, 8), i % 3 ? '#a9682f' : '#c9d2d4', 'smooth');
    jars(b, r, 0.45, 4, 0.96, 0.92);
    b.add(boxAt(0.5, 0.28, 0.36, 1.25, 0.94, 0.9), '#cfd8da', 'clear').add(boxAt(0.46, 0.06, 0.3, 1.25, 0.96, 0.9), '#b5752f', 'smooth');
    strips(b, r, 0.2, 1.4, 1.2, 2.3, 0.16);
    b.add(cylAt(0.16, 0.16, 0.5, 1.5, 0, 1.4, 14), '#5f7f9a', 'smooth');
  },
  food: (b, r) => {
    // Dosa and parotta plate by the door, menu on an easel.
    counter(b, -0.75, 1.3, 0.95, 0.62, 0.86, '#8f9496', '#2b2c2e', 'metal');
    b.add(boxAt(0.8, 0.03, 0.5, -0.75, 0.88, 0.95), '#1d1e20', 'metal');
    for (let i = 0; i < 3; i++) b.add(cylAt(0.1, 0.1, 0.012, -1 + i * 0.24, 0.915, 0.95, 16), '#c99a55', 'smooth');
    b.add(cylAt(0.18, 0.15, 0.24, -0.2, 0.88, 0.95, 16), '#c4c7ca', 'chrome');
    counter(b, 1.15, 0.7, 0.8, 0.5, 1.02, '#6d3a28', '#d9d2c0');
    jars(b, r, 0.95, 3, 1.04, 0.82);
    b.add(boxAt(0.55, 0.95, 0.04, 0.35, 0.25, 1.35, 0.15), '#22342b', 'smooth').add(boxAt(0.62, 1.03, 0.03, 0.35, 0.21, 1.325, 0.15), '#6d5138', 'smooth');
    for (let i = 0; i < 6; i++) b.add(boxAt(0.36 - (i % 3) * 0.06, 0.025, 0.006, 0.36, 1.06 - i * 0.12, 1.378, 0.15), '#e0dbc6', 'smooth');
  },
  bakery: (b, r) => {
    vitrine(b, r, 0, 2.5, 0.98, ['#b5752f', '#c98f44', '#8f5426', '#e3cfa2', '#a9433a', '#d8a0a0', '#f0e6d4'], 1.12);
    jars(b, r, -1, 5, 1.15, 0.95);
    b.add(boxAt(0.42, 0.3, 0.34, 0.75, 1.14, 0.95), '#cfd8da', 'clear');
    heap(b, r, 0.75, 1.16, 0.95, 0.34, 0.26, 0.045, ['#c48a42', '#b0742f']);
    b.add(boxAt(0.55, 1.5, 0.5, 1.5, 0, 0.7), '#b8322a', 'smooth').add(boxAt(0.45, 1.1, 0.02, 1.5, 0.3, 0.965), '#9fb6bf', 'window');
  },
  pharmacy: (b, r) => {
    vitrine(b, r, 0, 2.7, 0.95, ['#e9ece9', '#c4d6df', '#5a88a8', '#a94a42', '#3f7f66', '#e2d2c4', '#d0b45a'], 1.0);
    b.add(boxAt(0.26, 0.2, 0.05, -0.8, 1.05, 0.88), '#23272b', 'smooth').add(boxAt(0.2, 0.12, 0.16, 0.9, 1.03, 0.92), '#e8e8e4', 'smooth');
    b.add(boxAt(0.12, 0.44, 0.07, 1.5, 2.1, 0.75), '#35c46f', 'lamp').add(boxAt(0.44, 0.12, 0.07, 1.5, 2.26, 0.75), '#35c46f', 'lamp').add(limb(V(1.5, 2.3, 0.2), V(1.5, 2.3, 0.72), 0.012, 0.012, 5), '#6a6d70', 'metal');
  },
  hardware: (b, r) => {
    counter(b, 0.45, 1.2, 0.9, 0.42, 0.92, '#5d4b38', '#8a7a62');
    // Steel rods and PVC pipe leaning in the corner, paint in towers, coils of hose and wire.
    for (let i = 0; i < 13; i++) b.add(limb(V(-1.5 + i * 0.045, 0.02, 1.0 + (i % 3) * 0.07), V(-1.55 + i * 0.03, 2.55 + r.range(-0.2, 0.15), 0.32), 0.012, 0.012, 5), i % 3 ? '#6a4a38' : '#7d8286', 'metal');
    for (let i = 0; i < 7; i++) b.add(limb(V(-0.86 + i * 0.075, 0.02, 0.95), V(-0.9 + i * 0.05, 2.45 + r.range(-0.2, 0.1), 0.3), 0.03, 0.03, 8), r.pick(['#d8d5cb', '#8f9498', '#c9c4b4']), 'smooth');
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4 - (i % 2); k++) b.add(cylAt(0.11, 0.11, 0.22, 1.32 + (i % 2) * 0.24, k * 0.225, 0.75 + Math.floor(i / 2) * 0.25, 14), '#d3d5d3', 'smooth').add(cylAt(0.113, 0.113, 0.12, 1.32 + (i % 2) * 0.24, k * 0.225 + 0.05, 0.75 + Math.floor(i / 2) * 0.25, 14), r.pick(['#2f5f9a', '#b8392c', '#d29a2a', '#3d8052']), 'smooth');
    for (let i = 0; i < 5; i++) tyreCoil(b, -0.2 + i * 0.34, 2.05, 1.05, r.pick(['#b0372c', '#c9a02e', '#2f6a4a', '#23262a', '#3a6a9a']));
    for (let i = 0; i < 3; i++) b.add(new THREE.CylinderGeometry(0.15, 0.11, 0.26, 14, 1, true).translate(0.05 + i * 0.03, 0.14 + i * 0.06, 1.35), r.pick(['#2f5f8a', '#a83a34', '#3f7a52']), 'smooth');
    b.add(boxAt(0.4, 0.14, 0.26, 0.2, 0.94, 0.9), '#a33a2c', 'smooth').add(boxAt(0.3, 0.05, 0.24, 0.85, 0.94, 0.9), '#b9bcbd', 'metal');
  },
  cloth: (b, r) => {
    const dyes = ['#6d2232', '#8f5a2c', '#2c4a45', '#3b2f52', '#85703a', '#263f5c', '#74394f', '#4c5c3a', '#b3aa96', '#3c5f66'];
    b.add(limb(V(-1.5, 2.3, 0.95), V(1.5, 2.3, 0.95), 0.012, 0.012, 5), '#8d9296', 'metal');
    for (let i = 0; i < 6; i++) if (i !== 3 && i !== 2) dress(b, r, -1.3 + i * 0.52, 2.27, 0.92, r.pick(dyes), 0.95 + r.next() * 0.25);
    // Two dummies in the doorway, bargain table with folded cloth.
    for (const x of [-1.2, 1.25]) {
      const c = r.pick(dyes);
      b.add(new THREE.LatheGeometry([[0.0, 0.72], [0.3, 0.72], [0.2, 1.05], [0.14, 1.14], [0.17, 1.35], [0.18, 1.44], [0.05, 1.53], [0.045, 1.6], [0, 1.6]].map(([a, h]) => new THREE.Vector2(a, h)), 14).scale(1, 1, 0.7).translate(x, 0, 1.0), c, 'canvas').add(cylAt(0.012, 0.012, 0.74, x, 0, 1.0, 6), '#8d9296', 'metal').add(cylAt(0.14, 0.15, 0.03, x, 0, 1.0, 14), '#3a3d40', 'metal');
    }
    counter(b, 0, 1.4, 1.0, 0.5, 0.78, '#8a6d48', '#d8ceb8');
    for (let i = 0; i < 5; i++) for (let k = 0; k < 5; k++) b.add(boxAt(0.24, 0.036, 0.36, -0.54 + i * 0.27, 0.81 + k * 0.038, 1.0 + r.range(-0.012, 0.012)), r.pick(dyes), 'canvas');
  },
  tailor: (b, r) => {
    // Treadle machine.
    b.add(boxAt(0.95, 0.04, 0.46, -0.35, 0.74, 0.95), '#7a5636', 'smooth');
    for (const x of [-0.76, 0.06]) b.add(boxAt(0.035, 0.74, 0.4, x, 0, 0.95), '#24262a', 'metal');
    b.add(boxAt(0.42, 0.06, 0.17, -0.35, 0.78, 0.95), '#17181b', 'smooth').add(boxAt(0.09, 0.2, 0.1, -0.2, 0.84, 0.95), '#17181b', 'smooth').add(boxAt(0.38, 0.08, 0.09, -0.36, 1.02, 0.95), '#17181b', 'smooth').add(boxAt(0.06, 0.18, 0.07, -0.53, 0.86, 0.95), '#17181b', 'smooth');
    b.add(new THREE.TorusGeometry(0.075, 0.014, 6, 18).rotateY(Math.PI / 2).translate(-0.13, 1.05, 0.95), '#c9ccce', 'chrome').add(boxAt(0.36, 0.02, 0.3, -0.72, 0.785, 1.0), '#a33f4a', 'canvas');
    counter(b, 0.98, 0.9, 0.95, 0.5, 0.9, '#6d5138', '#c9b48f');
    for (let k = 0; k < 6; k++) b.add(boxAt(0.32, 0.04, 0.38, 1.12, 0.92 + k * 0.042, 0.95), r.pick(['#5a6b80', '#8c5a4c', '#c2b08c', '#d8d3c4', '#34506a']), 'canvas');
    for (let i = 0; i < 4; i++) dress(b, r, -1.2 + i * 0.36, 2.28, 0.85, r.pick(['#d8d3c4', '#5a6b80', '#a33f4a', '#c2b08c']), 0.75);
  },
  salon: (b) => {
    for (const x of [-0.8, 0.75]) b.add(boxAt(0.42, 0.05, 0.42, x, 0.42, 1.0), '#8f2f2a', 'smooth').add(boxAt(0.42, 0.42, 0.04, x, 0.5, 0.8), '#8f2f2a', 'smooth').add(boxAt(0.36, 0.42, 0.36, x, 0, 1.0), '#5f6468', 'metal');
    b.add(cylAt(0.075, 0.075, 0.6, 1.45, 1.5, 0.42, 16), '#e6e2d8', 'smooth');
    for (let i = 0; i < 6; i++) b.add(new THREE.TorusGeometry(0.077, 0.014, 5, 18).rotateX(Math.PI / 2 + 0.35).translate(1.45, 1.56 + i * 0.1, 0.42), i % 2 ? '#b0302a' : '#27508a', 'smooth');
  },
  mobile: (b, r) => {
    b.add(boxAt(0.62, 1.65, 0.05, 1.25, 0.06, 0.95, -0.2), r.pick(['#1f3f8a', '#b8322a', '#5a2f8a']), 'smooth').add(boxAt(0.2, 0.42, 0.01, 1.25, 0.75, 0.985, -0.2), '#101216', 'smooth').add(boxAt(0.6, 0.05, 0.3, 1.25, 0, 0.95, -0.2), '#33373b', 'metal');
    b.add(boxAt(3.1, 0.14, 0.7, 0, -0.02, 0.5), '#b9b4a8', 'concrete');
  },
  jewel: (b) => {
    b.add(boxAt(3.1, 0.15, 0.8, 0, -0.02, 0.55), '#7a6a5c', 'concrete').add(boxAt(3.1, 0.15, 0.4, 0, 0.13, 0.36), '#7a6a5c', 'concrete');
    for (const x of [-1.5, 1.5]) b.add(cylAt(0.13, 0.13, 2.7, x, 0, 0.42, 18), '#c9a24a', 'metal');
  },
  paper: (b, r) => {
    counter(b, 0, 2.2, 0.92, 0.42, 0.95, '#6d5a44', '#bfb193');
    for (let i = 0; i < 9; i++) b.add(boxAt(0.2, 0.014 + r.next() * 0.03, 0.28, -0.92 + i * 0.23, 0.97, 0.95), r.pick(['#d8d3c2', '#b8453a', '#c9a23a', '#3f6f9a', '#e2ddcf']), 'smooth');
    b.add(limb(V(-1.4, 2.2, 1.1), V(1.4, 2.2, 1.1), 0.006, 0.006, 4), '#8d8a80', 'smooth');
    for (let i = 0; i < 10; i++) b.add(boxAt(0.24, 0.33, 0.006, -1.26 + i * 0.28, 1.86, 1.1), r.pick(['#dcd6c4', '#c9b48a', '#b05a4a', '#6f8fae', '#d6a84a', '#cfc9b8']), 'smooth');
    b.add(boxAt(0.62, 0.95, 0.5, 1.45, 0, 0.6), '#d3d6d7', 'smooth').add(boxAt(0.64, 0.07, 0.52, 1.45, 0.95, 0.6), '#4a5056', 'smooth');
  },
  meat: (b, r) => {
    // Fish on ice in a steel tray, a chopping block, the scale.
    counter(b, -0.2, 2.1, 1.0, 0.62, 0.8, '#8a9296', '#c3c8ca', 'metal');
    for (let i = 0; i < 90; i++) b.add(boxAt(0.05, 0.03, 0.05, -0.55 + r.range(-0.62, 0.62), 0.815 + r.next() * 0.03, 1.0 + r.range(-0.26, 0.26), r.next() * 3), '#e3edf0', 'smooth');
    for (let i = 0; i < 15; i++) {
      const [x, z] = [-1.1 + (i % 5) * 0.27, 0.82 + Math.floor(i / 5) * 0.18];
      const c = r.pick(['#9fa9ae', '#b0755f', '#7f8f98', '#c0a19a']);
      b.add(new THREE.SphereGeometry(0.115, 10, 7).scale(1, 0.3, 0.36).translate(x, 0.875, z), c, 'smooth').add(new THREE.ConeGeometry(0.05, 0.08, 3).rotateZ(Math.PI / 2).scale(1, 0.25, 1).translate(x + 0.13, 0.875, z), c, 'smooth');
    }
    b.add(cylAt(0.2, 0.22, 0.2, 0.55, 0.82, 1.0, 16), '#8a6644', 'smooth').add(boxAt(0.24, 0.1, 0.006, 0.55, 1.05, 1.0, 0.4), '#c9ccce', 'chrome');
    b.add(cylAt(0.24, 0.24, 0.42, 1.35, 0, 1.0, 18), '#3f7fa8', 'smooth').add(cylAt(0.22, 0.22, 0.01, 1.35, 0.4, 1.0, 18), '#5f7f8a', 'window');
  },
  garage: (b, r) => {
    for (let i = 0; i < 6; i++) tyre(b, -1.3, 0.1 + i * 0.15, 0.8, 0.22, 0.075);
    for (let i = 0; i < 4; i++) tyre(b, -0.75, 0.08 + i * 0.12, 0.65, 0.23, 0.06);
    for (let i = 0; i < 5; i++) tyre(b, -0.1 + i * 0.33, 2.2, 0.55, 0.2, 0.045, false);
    b.add(boxAt(0.5, 0.3, 0.3, 0.2, 0, 0.8), '#a8342a', 'smooth').add(boxAt(0.54, 0.03, 0.12, 0.2, 0.36, 0.8), '#8a2a22', 'metal');
    b.add(cylAt(0.29, 0.29, 0.88, 1.35, 0, 0.75, 18), '#2d5c8f', 'metal').add(boxAt(0.7, 0.55, 0.36, 0.95, 0.02, 1.35), '#b8452c', 'smooth').add(cylAt(0.17, 0.17, 0.7, 0.95, 0.62, 1.35, 14).rotateZ(0), '#b8452c', 'smooth');
    for (let i = 0; i < 5; i++) b.add(boxAt(0.09, 0.22, 0.06, -0.25 + i * 0.03, 0.02, 1.05 + i * 0.09), r.pick(['#d9a02a', '#24272a', '#2f6a4a']), 'smooth');
  },
  mart: (b, r) => {
    b.add(boxAt(3.1, 0.12, 0.8, 0, -0.02, 0.55), '#b9b4a8', 'concrete');
    for (let i = 0; i < 3; i++) for (let k = 0; k < 4; k++) b.add(boxAt(0.44, 0.24, 0.32, -1.2 + i * 0.03, 0.1 + k * 0.245, 0.85), r.pick(['#a8342a', '#2f6fa0', '#3d7f4d', '#c9a23a']), 'smooth');
    for (let i = 0; i < 4; i++) for (const y of [0.55, 0.62]) b.add(boxAt(0.5, 0.012, 0.75, 1.2, y + 0.1, 0.72 + i * 0.11), '#a9aeb2', 'metal');
    b.add(boxAt(0.46, 0.4, 0.7, 1.2, 0.5, 0.9), '#aab0b4', 'rail');
  },
  bank: (b) => {
    b.add(boxAt(3.1, 0.15, 0.85, 0, -0.02, 0.58), '#a39b90', 'concrete').add(boxAt(3.1, 0.15, 0.42, 0, 0.13, 0.37), '#a39b90', 'concrete');
    for (const x of [-1.45, 1.45]) b.add(limb(V(x, 0.1, 0.95), V(x, 0.95, 0.95), 0.02, 0.02, 7), '#c9ccce', 'chrome').add(limb(V(x, 0.95, 0.95), V(x, 1.15, 0.25), 0.02, 0.02, 7), '#c9ccce', 'chrome');
    b.add(cylAt(0.17, 0.13, 0.3, 1.15, 0.12, 0.82, 14), '#8a4a34', 'smooth').add(new THREE.IcosahedronGeometry(0.24, 1).scale(1, 1.3, 1).translate(1.15, 0.68, 0.82), '#46663c', 'smooth');
  },
  office: (b) => {
    b.add(boxAt(3.1, 0.15, 0.7, 0, -0.02, 0.5), '#aaa294', 'concrete');
    for (let i = 0; i < 5; i++) b.add(boxAt(0.1, 0.05, 0.25, 0.9 + (i % 3) * 0.16, 0.13, 0.62 + Math.floor(i / 3) * 0.1), i % 2 ? '#5a3f2c' : '#26282c', 'smooth');
  },
  motors: (b) => void b.add(boxAt(3.1, 0.12, 0.9, 0, -0.02, 0.6), '#c4c0b6', 'concrete'),
  clinic: (b) => {
    b.add(boxAt(3.1, 0.14, 0.8, 0, -0.02, 0.55), '#c4c0b6', 'concrete');
    b.add(boxAt(1.1, 0.05, 0.36, -0.9, 0.5, 0.72), '#4a7a92', 'smooth').add(boxAt(1.1, 0.4, 0.04, -0.9, 0.62, 0.53), '#4a7a92', 'smooth');
    for (const x of [-1.35, -0.45]) b.add(boxAt(0.04, 0.4, 0.34, x, 0.12, 0.72), '#8d9296', 'metal');
  },
};
function tyreCoil(b: MeshBuilder, x: number, y: number, z: number, c: string) {
  for (const k of [0, 1]) b.add(new THREE.TorusGeometry(0.115 + k * 0.012, 0.017, 6, 18).translate(x, y, z + k * 0.03), c, 'smooth');
  b.add(limb(V(x, y + 0.11, z), V(x, 2.4, z), 0.004, 0.004, 3), '#55585a', 'smooth');
}

/** Things along the front that one bumps into: x, z, half width, half depth. */
const SOLID: Partial<Record<Trade, [number, number, number, number]>> = {
  grocery: [0.1, 0.95, 1.45, 0.25], veg: [-0.1, 1, 1.35, 0.45], tea: [0, 0.95, 1.2, 0.28], food: [-0.75, 0.95, 0.68, 0.33], bakery: [0, 0.98, 1.3, 0.25], pharmacy: [0, 0.95, 1.38, 0.25], hardware: [0.2, 0.9, 1.4, 0.25],
  cloth: [0, 1, 0.75, 0.28], tailor: [0.3, 0.95, 1.1, 0.26], paper: [0, 0.92, 1.12, 0.24], meat: [-0.2, 1, 1.1, 0.33], garage: [-1, 0.75, 0.55, 0.3],
};

/* -------------------------------------------------------------------------------------------------------- putting it up */

interface Named {
  x: number;
  z: number;
  turn: number;
  w: number;
  row: number;
  what: string;
  name: string;
  room: number;
}

/** Open shops round the viewer: real ones where the map names them, everyday ones along the other shopping streets. */
export class Shopfronts {
  readonly group = new THREE.Group();
  private rooms: ReturnType<typeof openings>;
  private frames: THREE.InstancedMesh;
  private goods = new Map<Trade, THREE.InstancedMesh[]>();
  private shown: Shop[] = [];
  private solids: Solid[] = [];
  private at = new THREE.Vector2(Infinity, Infinity);
  private hour = 12;
  private state = '';
  private wait = 0;
  private m = new THREE.Matrix4();
  private s = new THREE.Matrix4();

  constructor(private materials: Materials, private colliders: Colliders, private named: (x: number, z: number, reach: number) => Iterable<Named>, private plain: (x: number, z: number, reach: number) => Iterable<number[]>, readonly count: number, lite: boolean) {
    this.group.name = 'shops';
    this.rooms = openings(count, lite);
    const jamb = new MeshBuilder();
    for (const x of [-0.5, 0.5]) jamb.add(new THREE.BoxGeometry(0.05, HIGH + 0.06, 0.26).translate(x, HIGH / 2, 0.12), '#a9a296', 'flat');
    jamb.add(new THREE.BoxGeometry(1.05, 0.2, 0.28).translate(0, HIGH + 0.08, 0.13), '#6e7478', 'flat');
    const g = (jamb.build(materials).children[0] as THREE.Mesh).geometry;
    this.frames = new THREE.InstancedMesh(g, materials.smooth, count);
    this.frames.frustumCulled = false;
    this.frames.castShadow = this.frames.receiveShadow = true;
    this.group.add(this.rooms.mesh, this.frames);
    this.rooms.mesh.count = this.frames.count = 0;
  }

  /** The goods of a trade are made when the first such shop comes near. */
  private stock(t: Trade) {
    let l = this.goods.get(t);
    if (!l) {
      const b = new MeshBuilder();
      OUTSIDE[t](b, new Rng(900 + TRADES.indexOf(t)));
      l = b.build(this.materials).children.map((o) => {
        const m = o as THREE.Mesh;
        const im = new THREE.InstancedMesh(m.geometry, m.material as THREE.Material, this.count);
        im.castShadow = m.castShadow;
        im.receiveShadow = true;
        im.frustumCulled = false;
        im.count = 0;
        this.group.add(im);
        return im;
      });
      this.goods.set(t, l);
    }
    return l;
  }

  private choose(x: number, z: number) {
    const list: Array<Shop & { d: number }> = [];
    for (const n of this.named(x, z, REACH)) {
      if (n.row !== 0 || NO_FRONT.test(n.what)) continue;
      const seed = Math.abs(Math.sin(n.x * 12.9 + n.z * 78.2) * 43758.5) % 1;
      list.push({ id: `${n.x}:${n.z}`, x: n.x, z: n.z, turn: n.turn, w: Math.min(5, n.w - 0.15), room: n.room, trade: tradeOf(n.what), seed, real: true, d: Math.hypot(n.x - x, n.z - z) });
    }
    const real = list.slice();
    for (const [px, pz, turn, w, row, room] of this.plain(x, z, REACH)) {
      if (real.some((r) => Math.hypot(r.x - px, r.z - pz) < (r.w + w) / 2)) continue;
      const seed = Math.abs(Math.sin(px * 12.9 + pz * 78.2) * 43758.5) % 1;
      list.push({ id: `${px.toFixed(1)}:${pz.toFixed(1)}`, x: px, z: pz, turn, w: Math.min(4.6, w), room, trade: GENERIC[row % GENERIC.length], seed, real: false, d: Math.hypot(px - x, pz - z) });
    }
    this.shown = list.sort((a, b) => a.d - b.d).slice(0, this.count);
    for (const s of this.solids) this.colliders.remove(s);
    this.solids = [];
  }

  private lay() {
    const { mesh, size, shop } = this.rooms;
    for (const l of this.goods.values()) for (const im of l) im.count = 0;
    for (const s of this.solids) this.colliders.remove(s);
    this.solids = [];
    this.shown.forEach((s, i) => {
      const open = openAt(s.trade, this.hour, s.seed);
      this.m.makeRotationY(s.turn).setPosition(s.x, 0, s.z);
      mesh.setMatrixAt(i, this.m);
      this.frames.setMatrixAt(i, this.s.multiplyMatrices(this.m, new THREE.Matrix4().makeScale(s.w, 1, 1)));
      size.setXY(i, s.w - 0.04, HIGH);
      shop.setXYZW(i, TRADES.indexOf(s.trade), s.seed, open, GLAZED.has(s.trade) ? 1 : 0);
      if (open < 0.7 || s.room < (GLAZED.has(s.trade) ? 1 : 1.35)) return;
      const k = THREE.MathUtils.clamp(s.w / 3.3, 0.62, 1.25);
      this.s.multiplyMatrices(this.m, new THREE.Matrix4().makeScale(k, 1, 1));
      for (const im of this.stock(s.trade)) im.setMatrixAt(im.count++, this.s);
      const c = SOLID[s.trade];
      if (!c) return;
      const p = new Float32Array(8);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], q) => {
        const v = V(c[0] + a * c[2], 0, c[1] + b * c[3]).applyMatrix4(this.s);
        p[q * 2] = v.x;
        p[q * 2 + 1] = v.z;
      });
      this.solids.push(this.colliders.addShape(p, 1));
    });
    mesh.count = this.frames.count = this.shown.length;
    size.needsUpdate = shop.needsUpdate = mesh.instanceMatrix.needsUpdate = this.frames.instanceMatrix.needsUpdate = true;
    for (const l of this.goods.values()) for (const im of l) {
      im.visible = im.count > 0;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  /** Places where someone minds the shop and others buy, for the people in them. */
  *stands(x: number, z: number, reach: number) {
    for (const s of this.shown) {
      if (Math.hypot(s.x - x, s.z - z) > reach || openAt(s.trade, this.hour, s.seed) < 0.9 || s.room < 1.35) continue;
      yield { id: `shop${s.id}`, x: s.x, z: s.z, turn: s.turn, kind: GLAZED.has(s.trade) ? 'door' : s.trade === 'garage' ? 'repair' : s.trade === 'tailor' ? 'sewing' : s.room < 2.1 ? 'till' : 'counter' };
    }
  }

  get list(): readonly Shop[] {
    return this.shown;
  }

  update(dt: number, x: number, z: number, hour: number, force = false) {
    this.hour = hour;
    if (!force && (this.wait -= dt) > 0) return;
    this.wait = 0.35;
    const moved = force || Math.hypot(x - this.at.x, z - this.at.y) > 9;
    if (moved) {
      this.at.set(x, z);
      this.choose(x, z);
    }
    const state = this.shown.map((s) => Math.round(openAt(s.trade, hour, s.seed) * 12)).join();
    if (moved || state !== this.state) {
      this.state = state;
      this.lay();
    }
  }

  /** Look again: new streets have loaded. */
  refresh() {
    this.at.set(Infinity, Infinity);
    this.wait = 0;
  }
}
