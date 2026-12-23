import * as THREE from 'three';
import { MeshBuilder, boxAt, limb, loft } from '../world/builder';
import { at, decal, headlamp, mirror, pad, pipe, signalLamp, skin, spring } from './parts';
import type { Design } from './vehicles';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function plate(b: MeshBuilder, y: number, z: number, w = 0.24, rx = 0) {
  const back = z < 0;
  pad(b, w + 0.02, w / 3.4 + 0.02, 0.012, at(0, y, z, rx, back ? Math.PI : 0), '#1a1b1d', 'rubber', 0.006);
  decal(b, 'plateWhite', w, w / 4, at(0, y, z + (back ? -0.0085 : 0.0085), rx, back ? Math.PI : 0));
}

/** Handlebars with grips, levers and switch blocks; returns nothing, adds to `b`. */
function bars(b: MeshBuilder, y: number, z: number, half: number, sweep: number) {
  for (const q of [-1, 1]) {
    b.add(limb(V(q * half * 0.42, y, z), V(q * half, y + 0.01, z - sweep), 0.012, 0.012, 10), '#2a2c2f', 'metal');
    b.add(limb(V(q * half * 0.66, y + 0.005, z - sweep * 0.45), V(q * half, y + 0.01, z - sweep), 0.0185, 0.0185, 14), '#101112', 'rubber');
    pad(b, 0.05, 0.05, 0.05, at(q * half * 0.57, y + 0.002, z - sweep * 0.3), '#17181a', 'smooth', 0.015);
    pipe(b, [V(q * half * 0.57, y - 0.008, z - sweep * 0.3 + 0.035), V(q * half * 0.78, y - 0.02, z - sweep * 0.5 + 0.055), V(q * half * 1.0, y - 0.015, z - sweep + 0.05)], 0.0055, '#cfd2d5', 'metal');
  }
}

/**
 * The sporty scooter of college car parks: a beak of a leg shield with twin lamps low in it, a slim cowl, a body of sharp
 * folded panels in two colours sweeping up to a split tail. Honda Dio 125 in size: 1.83 m long on a 1.26 m wheelbase.
 */
export function dio(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const black = '#16171a';
  const front = (y: number) => 0.5 - 0.2 * (y - 0.32) + 0.05 * Math.sin(THREE.MathUtils.clamp((y - 0.3) / 0.4, 0, 1) * Math.PI);
  // Leg shield: a keel down the middle, planes falling back from it, tucked in at the foot.
  const wide = (y: number) => 0.13 + 0.12 * THREE.MathUtils.smoothstep(y, 0.28, 0.66) - 0.035 * THREE.MathUtils.smoothstep(y, 0.78, 0.96);
  const shell = (off: number) => (u: number, v: number) => {
    const y = 0.28 + v * 0.66;
    const t = u * 2 - 1;
    const a = Math.abs(t);
    return V(t * (wide(y) - off), y, front(y) - off - a * 0.1 - a ** 3 * 0.12 + 0.02 * (1 - Math.min(1, a * 4)));
  };
  tint.add(skin(40, 20, shell(0)), '#ffffff', 'paint');
  body.add(skin(30, 14, shell(0.022), true), '#2d2f33', 'smooth');
  for (const q of [-1, 1]) {
    // Twin lamps slanting up and out from the keel, black surround, running light along the brow.
    const lamp = (off: number, grow: number) => (u: number, v: number) => {
      const t = 0.1 + u * 0.62;
      const y = 0.655 + u * 0.075 + (v - 0.5) * (0.085 - 0.035 * u + grow);
      const p = shell(0)(0.5 + (q * t) / 2, (y - 0.28) / 0.66);
      return p.add(V(q * off * 0.4, 0, off));
    };
    body.add(skin(12, 5, lamp(0.006, 0.03), q < 0), black, 'smooth');
    body.add(skin(12, 4, lamp(0.013, 0), q < 0), '#dfe6ea', 'chrome');
    body.add(skin(12, 1, (u, v) => lamp(0.02, 0)(u, 0.86 + v * 0.14), q < 0), '#ffffff', 'glow');
    body.add(skin(12, 4, lamp(0.024, 0.004), q < 0), '#e8f0f4', 'clear');
    // Winkers in the edge of the shield, black side blades.
    const w = shell(0)(0.5 + q * 0.44, 0.78);
    signalLamp(body, 0.085, 0.028, at(w.x, w.y, w.z + 0.012, 0, q * 0.7, q * 0.35), ['#f08a12'], 0.02);
    body.add(skin(4, 10, (u, v) => shell(-0.004)(0.5 + q * (0.41 + u * 0.09), 0.05 + v * 0.5), q < 0), black, 'smooth');
    body.add(limb(V(q * 0.078, 0.22, 0.655), V(q * 0.066, 0.5, 0.5), 0.02, 0.023, 10), '#3a3d41', 'metal');
  }
  decal(body, 'dio', 0.13, 0.043, at(0, 0.46, front(0.46) + 0.024, 0.2));
  // Pointed mudguard.
  const guard = (off: number) => (u: number, v: number) => {
    const a = -0.05 + u * 2.15;
    const t = (v * 2 - 1) * 1.35;
    const k = 0.245 + 0.04 * Math.cos(t) - off + 0.03 * Math.max(0, 0.3 - u);
    return V(Math.sin(t) * (0.083 - off) * (0.55 + 0.45 * Math.min(1, u * 2.4)), 0.228 + Math.sin(a) * k, 0.66 + Math.cos(a) * k);
  };
  tint.add(skin(26, 12, guard(0), true), '#ffffff', 'paint');
  body.add(skin(26, 12, guard(0.006)), black, 'rubber');
  // Slim cowl with the position lamp and a smoked fly screen.
  tint.add(loft([[0.17, 1.0, 0, 0], [0.18, 1.0, 0.07, 0.03], [0.24, 1.005, 0.17, 0.05], [0.32, 1.0, 0.16, 0.06], [0.4, 0.985, 0.09, 0.05], [0.45, 0.975, 0.03, 0.028], [0.455, 0.975, 0, 0]], 22, 1.05), '#ffffff', 'paint');
  tint.add(new THREE.CylinderGeometry(0.07, 0.11, 0.1, 6).translate(0, 0.915, 0.35), '#ffffff', 'paint');
  for (const q of [-1, 1]) pad(body, 0.075, 0.014, 0.012, at(q * 0.055, 0.985, 0.424, 0, q * 0.75, q * 0.25), '#ffffff', 'glow', 0.005);
  body.add(skin(10, 5, (u, v) => { const t = u * 2 - 1; return V(t * (0.1 - v * 0.03), 1.03 + v * 0.1, 0.36 - v * 0.1 - t * t * 0.05); }), '#20262b', 'tint');
  pad(body, 0.19, 0.022, 0.09, at(0, 1.062, 0.245, 0.55), black, 'smooth', 0.012);
  decal(body, 'dial', 0.07, 0.07, at(0, 1.08, 0.235, -1.0, Math.PI));
  bars(body, 1.015, 0.25, 0.35, 0.06);
  for (const q of [-1, 1]) mirror(body, V(q * 0.17, 1.03, 0.27), V(q * 0.3, 1.24, 0.23), 0.13, 0.075);
  // Floor.
  pad(body, 0.32, 0.045, 0.46, at(0, 0.31, 0.19), black, 'rubber', 0.012);
  for (let i = 0; i < 6; i++) body.add(boxAt(0.27, 0.006, 0.018, 0, 0.332, 0.04 + i * 0.06), '#2b2d30', 'rubber');
  // Body: flat folded sides rising to the tail, the lower panel black.
  tint.add(loft([[-0.93, 0.79, 0, 0], [-0.92, 0.79, 0.05, 0.022], [-0.8, 0.765, 0.115, 0.055], [-0.6, 0.71, 0.16, 0.095], [-0.36, 0.645, 0.185, 0.13], [-0.14, 0.59, 0.18, 0.165], [-0.02, 0.565, 0.145, 0.17], [0.02, 0.555, 0.1, 0.14], [0.03, 0.55, 0, 0]], 22, 1.12), '#ffffff', 'paint');
  body.add(loft([[-0.7, 0.55, 0.0, 0.0], [-0.66, 0.55, 0.1, 0.05], [-0.42, 0.5, 0.155, 0.1], [-0.16, 0.45, 0.16, 0.13], [-0.01, 0.42, 0.13, 0.12], [0.02, 0.42, 0, 0]], 18, 0.9), black, 'smooth');
  for (const q of [-1, 1]) {
    // Speed stripes and the name on the flank.
    const flank = (z: number, y: number) => V(q * (0.112 + 0.085 * Math.sin(THREE.MathUtils.clamp((z + 0.95) / 0.95, 0, 1) * Math.PI * 0.62)), y, z);
    for (const [k, c] of [[0, '#e9ecee'], [1, black]] as const) pipe(body, [flank(-0.1, 0.63 - k * 0.022), flank(-0.4, 0.685 - k * 0.022), flank(-0.78, 0.775 - k * 0.02)], 0.0055, c, 'smooth');
    decal(body, 'dio', 0.17, 0.057, at(q * 0.194, 0.6, -0.27, 0, (q * Math.PI) / 2, q * 0.12));
    signalLamp(body, 0.06, 0.026, at(q * 0.082, 0.79, -0.888, 0, Math.PI - q * 0.5), ['#f08a12'], 0.02);
    pipe(body, [V(q * 0.12, 0.815, -0.62), V(q * 0.13, 0.885, -0.78), V(q * 0.075, 0.905, -0.955)], 0.0135, '#2a2c2f', 'metal');
    pad(body, 0.07, 0.016, 0.06, at(q * 0.2, 0.37, -0.2), black, 'rubber', 0.007);
    body.add(limb(V(q * 0.09, 0.28, -0.25), V(q * 0.12, 0.09, -0.36), 0.011, 0.011, 8), '#3a3d41', 'metal');
  }
  pad(body, 0.1, 0.03, 0.02, at(0, 0.795, -0.925, -0.15), '#c3130f', 'glow', 0.008);
  body.add(loft([[-0.83, 0.862, 0.05, 0.016], [-0.76, 0.86, 0.11, 0.036], [-0.55, 0.85, 0.138, 0.046], [-0.46, 0.822, 0.142, 0.04], [-0.3, 0.8, 0.15, 0.048], [-0.08, 0.795, 0.13, 0.044], [0.03, 0.785, 0.05, 0.025]], 24, 0.85), '#17181a', 'smooth');
  // Engine, silencer, rear mudguard, plate.
  body.add(loft([[-0.72, 0.24, 0.03, 0.05], [-0.66, 0.24, 0.045, 0.085], [-0.45, 0.27, 0.05, 0.095], [-0.2, 0.32, 0.045, 0.085], [-0.1, 0.34, 0.02, 0.04]], 16, 0.7).translate(0.115, 0, 0), '#2f3134', 'metal');
  body.add(limb(V(-0.155, 0.27, -0.32), V(-0.168, 0.37, -0.84), 0.04, 0.05, 16), '#1d1e20', 'metal').add(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 16).rotateX(1.38).translate(-0.168, 0.373, -0.845), '#8d9195', 'metal');
  pad(body, 0.012, 0.07, 0.3, at(-0.213, 0.34, -0.6, 0.19), '#3d4044', 'metal', 0.005);
  body.add(skin(14, 8, (u, v) => { const a = 0.4 + u * 2.2; const t = (v * 2 - 1) * 1.3; return V(Math.sin(t) * 0.066, 0.215 + Math.sin(a) * 0.262, -0.6 + Math.cos(a) * 0.262); }), black, 'rubber');
  pad(body, 0.11, 0.26, 0.012, at(0, 0.58, -0.9, 0.35), black, 'rubber', 0.006);
  plate(body, 0.6, -0.925, 0.22, 0.3);
  return {
    body, tint, length: 1.83, colors: ['#d8571f', '#2b5fa8', '#8c9196', '#b8221f', '#2c2f33', '#e6b422'],
    wheels: [{ at: V(0, 0.228, 0.66), r: 0.228, w: 0.092, steers: true }, { at: V(0, 0.215, -0.6), r: 0.215, w: 0.1 }],
    seats: [
      { hips: V(0, 0.935, -0.22), lean: 0.08, feet: [V(0.105, 0.425, 0.18), V(-0.105, 0.425, 0.18)], hands: [V(0.3, 1.055, 0.185), V(-0.3, 1.055, 0.185)], grip: 0.85, spread: 0.24 },
      { hips: V(0, 0.985, -0.58), lean: 0.12, feet: [V(0.235, 0.465, -0.24), V(-0.235, 0.465, -0.24)], hands: null, spread: 0.55, look: -0.2 },
    ],
  };
}

/**
 * The hundred-cc commuter motorcycle, India's most sold: lamp and clocks in a small fairing, long tank, flat bench seat, lying
 * single-cylinder engine, twin rear springs, chrome silencer and saree guard. Splendor Plus in size: 2.0 m on a 1.236 m wheelbase.
 */
export function bike(): Design {
  const body = new MeshBuilder();
  const tint = new MeshBuilder();
  const black = '#17181a';
  const steel = '#b9bdc1';
  const [fz, rz, r] = [0.66, -0.576, 0.3];
  // Forks, front mudguard, stays.
  for (const q of [-1, 1]) {
    body.add(limb(V(q * 0.085, r, fz), V(q * 0.085, 0.56, 0.555), 0.021, 0.021, 12), '#8d9195', 'metal').add(limb(V(q * 0.085, 0.56, 0.555), V(q * 0.085, 0.9, 0.42), 0.0145, 0.0145, 12), '#dfe2e5', 'chrome');
    body.add(limb(V(q * 0.085, r + 0.02, fz), V(q * 0.052, 0.64, fz - 0.1), 0.006, 0.006, 6), black, 'metal');
  }
  const guard = (cz: number, a0: number, a1: number, off: number, w = 0.056) => (u: number, v: number) => {
    const a = a0 + u * (a1 - a0);
    const t = (v * 2 - 1) * 1.25;
    const k = r + 0.022 + 0.026 * Math.cos(t) - off;
    return V(Math.sin(t) * (w - off), r + Math.sin(a) * k, cz + Math.cos(a) * k);
  };
  tint.add(skin(24, 10, guard(fz, 0.35, 2.6, 0), true), '#ffffff', 'paint');
  body.add(skin(24, 10, guard(fz, 0.35, 2.6, 0.004)), black, 'rubber');
  body.add(skin(20, 10, guard(rz, 0.75, 2.75, 0, 0.066), true), black, 'smooth').add(skin(20, 10, guard(rz, 0.75, 2.75, 0.004, 0.066)), black, 'rubber');
  // Head cowl: painted shroud, rectangular lamp, smoked visor, clocks.
  tint.add(loft([[0.4, 0.94, 0.0, 0.0], [0.41, 0.94, 0.1, 0.07], [0.48, 0.935, 0.122, 0.1], [0.55, 0.92, 0.118, 0.098], [0.585, 0.912, 0.105, 0.085]], 26, 0.62), '#ffffff', 'paint');
  pad(body, 0.19, 0.13, 0.03, at(0, 0.905, 0.585, -0.06), black, 'smooth', 0.03);
  pad(body, 0.172, 0.112, 0.012, at(0, 0.905, 0.602, -0.06), '#dfe8ec', 'chrome', 0.022);
  headlamp(body, 0.046, at(0, 0.905, 0.604, -0.06), { shell: null });
  pad(body, 0.176, 0.116, 0.006, at(0, 0.905, 0.617, -0.06), '#ffffff', 'clear', 0.024);
  body.add(skin(12, 6, (u, v) => { const t = u * 2 - 1; return V(t * (0.115 - v * 0.03), 1.0 + v * 0.1, 0.545 - v * 0.1 - t * t * 0.06); }), '#20262b', 'tint');
  pad(body, 0.2, 0.05, 0.07, at(0, 1.02, 0.425, 0.5), black, 'smooth', 0.02);
  for (const q of [-1, 1]) decal(body, 'dial', 0.07, 0.07, at(q * 0.048, 1.045, 0.4, -0.95, Math.PI));
  // Bars rise and sweep back.
  for (const q of [-1, 1]) {
    pipe(body, [V(q * 0.03, 0.965, 0.375), V(q * 0.13, 0.985, 0.37), V(q * 0.2, 1.03, 0.345), V(q * 0.35, 1.02, 0.25)], 0.0115, '#dfe2e5', 'chrome');
    body.add(limb(V(q * 0.235, 1.028, 0.325), V(q * 0.355, 1.02, 0.247), 0.0175, 0.0175, 14), '#101112', 'rubber');
    pad(body, 0.045, 0.045, 0.045, at(q * 0.21, 1.03, 0.335), black, 'smooth', 0.014);
    pipe(body, [V(q * 0.2, 1.02, 0.365), V(q * 0.27, 1.01, 0.355), V(q * 0.355, 1.005, 0.3)], 0.005, '#cfd2d5', 'metal');
    mirror(body, V(q * 0.19, 1.035, 0.35), V(q * 0.32, 1.19, 0.31), 0.13, 0.085);
    signalLamp(body, 0.062, 0.05, at(q * 0.185, 0.885, 0.47, 0, q * 0.15), ['#f08a12'], 0.05);
    body.add(limb(V(q * 0.09, 0.885, 0.46), V(q * 0.155, 0.885, 0.465), 0.009, 0.009, 8), black, 'rubber');
    signalLamp(body, 0.055, 0.045, at(q * 0.15, 0.665, -0.845, 0, Math.PI), ['#f08a12'], 0.045);
    body.add(limb(V(q * 0.04, 0.67, -0.8), V(q * 0.13, 0.665, -0.825), 0.008, 0.008, 8), black, 'rubber');
  }
  // Tank: long, knees cut in, stripes along it.
  tint.add(loft([[-0.12, 0.8, 0.0, 0.0], [-0.115, 0.8, 0.07, 0.04], [-0.04, 0.8, 0.098, 0.075], [0.08, 0.812, 0.125, 0.1], [0.2, 0.815, 0.138, 0.108], [0.31, 0.81, 0.118, 0.095], [0.375, 0.8, 0.065, 0.06], [0.385, 0.8, 0, 0]], 30, 0.78), '#ffffff', 'paint');
  body.add(new THREE.CylinderGeometry(0.036, 0.04, 0.018, 20).translate(0, 0.925, 0.2), '#dfe2e5', 'chrome');
  for (const q of [-1, 1]) {
    pipe(body, [V(q * 0.093, 0.79, -0.05), V(q * 0.13, 0.785, 0.1), V(q * 0.137, 0.8, 0.22), V(q * 0.104, 0.82, 0.33)], 0.006, '#c8341f', 'smooth');
    pipe(body, [V(q * 0.094, 0.772, -0.05), V(q * 0.13, 0.764, 0.1), V(q * 0.136, 0.778, 0.22), V(q * 0.106, 0.8, 0.32)], 0.0045, '#d9a93a', 'smooth');
    decal(body, 'splendor', 0.19, 0.063, at(q * 0.142, 0.835, 0.13, 0, (q * Math.PI) / 2));
    // Side panel under the seat.
    tint.add(loft([[-0.42, 0.63, 0.008, 0.02], [-0.36, 0.63, 0.016, 0.075], [-0.2, 0.62, 0.02, 0.095], [-0.1, 0.62, 0.012, 0.07]], 14, 0.7).translate(q * 0.112, 0, 0), '#ffffff', 'paint');
    pipe(body, [V(q * 0.132, 0.61, -0.13), V(q * 0.134, 0.63, -0.26), V(q * 0.126, 0.67, -0.39)], 0.004, '#d9a93a', 'smooth');
    // Rear springs and swing arm.
    body.add(limb(V(q * 0.112, r, rz), V(q * 0.08, 0.37, -0.16), 0.017, 0.02, 10), black, 'metal');
    spring(body, V(q * 0.125, r + 0.06, rz + 0.02), V(q * 0.12, 0.64, -0.46), 0.024, 0.0045, 9, '#dfe2e5');
    body.add(limb(V(q * 0.125, r, rz + 0.01), V(q * 0.12, 0.68, -0.45), 0.01, 0.01, 8), '#6d7074', 'metal');
    // Pegs.
    body.add(limb(V(q * 0.12, 0.31, -0.02), V(q * 0.23, 0.315, -0.02), 0.014, 0.014, 10), black, 'rubber').add(limb(V(q * 0.13, 0.4, -0.4), V(q * 0.22, 0.4, -0.4), 0.012, 0.012, 10), black, 'rubber');
  }
  // Bench seat and grab rail, tail lamp in its cowl.
  body.add(loft([[-0.76, 0.812, 0.03, 0.012], [-0.72, 0.812, 0.105, 0.032], [-0.5, 0.808, 0.125, 0.04], [-0.3, 0.792, 0.125, 0.038], [-0.12, 0.79, 0.1, 0.036], [-0.04, 0.8, 0.05, 0.022]], 24, 0.7), '#1b1c1e', 'smooth');
  tint.add(loft([[-0.87, 0.755, 0.0, 0.0], [-0.865, 0.755, 0.055, 0.03], [-0.76, 0.745, 0.085, 0.045], [-0.5, 0.735, 0.105, 0.045], [-0.38, 0.73, 0.1, 0.03]], 20, 0.7), '#ffffff', 'paint');
  pad(body, 0.12, 0.07, 0.04, at(0, 0.735, -0.875, -0.1), '#a80d0a', 'chrome', 0.018);
  pad(body, 0.08, 0.025, 0.045, at(0, 0.74, -0.879, -0.1), '#d01a14', 'glow', 0.008);
  pipe(body, [V(0.115, 0.76, -0.5), V(0.14, 0.83, -0.66), V(0.1, 0.845, -0.86), V(0, 0.848, -0.885), V(-0.1, 0.845, -0.86), V(-0.14, 0.83, -0.66), V(-0.115, 0.76, -0.5)], 0.011, '#dfe2e5', 'chrome');
  // Frame, engine lying forward with finned barrel, gear case, kick start, carburettor side.
  body.add(limb(V(0, 0.86, 0.4), V(0, 0.42, 0.24), 0.02, 0.02, 10), black, 'metal').add(limb(V(0, 0.7, -0.1), V(0, 0.32, -0.16), 0.02, 0.02, 10), black, 'metal');
  body.add(loft([[-0.2, 0.33, 0.05, 0.07], [-0.16, 0.33, 0.1, 0.1], [0.0, 0.33, 0.115, 0.105], [0.12, 0.335, 0.1, 0.085], [0.16, 0.34, 0.06, 0.06]], 18, 0.7), '#a3a7aa', 'metal');
  for (const q of [-1, 1]) body.add(new THREE.CylinderGeometry(0.085, 0.09, 0.03, 22).rotateZ(Math.PI / 2).translate(q * 0.12, 0.33, 0.0), '#b4b8bb', 'metal');
  for (let i = 0; i < 7; i++) pad(body, 0.17 - Math.abs(i - 3) * 0.004, 0.15, 0.009, at(0, 0.385, 0.18 + i * 0.019, -0.12), '#8f9396', 'metal', 0.004);
  pad(body, 0.12, 0.11, 0.05, at(0, 0.4, 0.33, -0.12), '#a3a7aa', 'metal', 0.02);
  body.add(limb(V(-0.13, 0.3, -0.08), V(-0.17, 0.47, -0.16), 0.008, 0.008, 8), steel, 'chrome').add(limb(V(-0.17, 0.47, -0.16), V(-0.24, 0.475, -0.16), 0.011, 0.011, 8), black, 'rubber');
  // Exhaust sweeps under the engine into a long chrome silencer on the right.
  pipe(body, [V(-0.05, 0.36, 0.35), V(-0.09, 0.27, 0.36), V(-0.12, 0.19, 0.22), V(-0.13, 0.2, -0.1), V(-0.145, 0.24, -0.3)], 0.017, '#c9ccd0', 'chrome');
  body.add(limb(V(-0.145, 0.235, -0.26), V(-0.16, 0.3, -0.82), 0.03, 0.042, 18), '#d3d6d9', 'chrome').add(limb(V(-0.16, 0.3, -0.82), V(-0.161, 0.307, -0.87), 0.042, 0.022, 18), '#d3d6d9', 'chrome');
  // Chain case and saree guard on the left.
  pad(body, 0.03, 0.07, 0.5, at(0.105, 0.325, -0.36, -0.04), black, 'metal', 0.014);
  for (let i = 0; i < 4; i++) body.add(limb(V(0.17, 0.5 - i * 0.055, -0.4), V(0.17, 0.52 - i * 0.055, -0.72), 0.0045, 0.0045, 6), '#dfe2e5', 'chrome');
  for (const z of [-0.4, -0.72]) body.add(limb(V(0.17, 0.32, z), V(0.17, 0.53, z - 0.005), 0.0055, 0.0055, 6), '#dfe2e5', 'chrome');
  body.add(limb(V(0.17, 0.5, -0.56), V(0.12, 0.62, -0.5), 0.005, 0.005, 6), '#dfe2e5', 'chrome');
  // Crash guard, a must in this traffic; stand; plates.
  for (const q of [-1, 1]) pipe(body, [V(q * 0.03, 0.56, 0.31), V(q * 0.2, 0.54, 0.36), V(q * 0.235, 0.42, 0.36), V(q * 0.17, 0.27, 0.27), V(q * 0.05, 0.25, 0.2)], 0.011, '#dfe2e5', 'chrome');
  body.add(limb(V(0.1, 0.25, -0.12), V(0.19, 0.03, -0.17), 0.01, 0.01, 8), black, 'metal');
  pad(body, 0.16, 0.15, 0.008, at(0, 0.6, -0.89, 0.2), black, 'rubber', 0.005);
  plate(body, 0.58, -0.9, 0.22, 0.2);
  plate(body, 0.775, 0.6, 0.2);
  return {
    body, tint, length: 2.0, colors: ['#1a1b1e', '#1a1b1e', '#8d1a1e', '#23395f', '#4a4d52'],
    wheels: [{ at: V(0, r, fz), r, w: 0.075, steers: true }, { at: V(0, r, rz), r, w: 0.085 }],
    seats: [
      { hips: V(0, 0.91, -0.2), lean: 0.12, feet: [V(0.185, 0.4, 0.0), V(-0.185, 0.4, 0.0)], hands: [V(0.305, 1.05, 0.265), V(-0.305, 1.05, 0.265)], grip: 0.85, spread: 0.5 },
      { hips: V(0, 0.93, -0.54), lean: 0.1, feet: [V(0.2, 0.48, -0.36), V(-0.2, 0.48, -0.36)], hands: null, spread: 0.6, look: -0.25 },
    ],
  };
}
