import { CELL, CITY_MAX, CITY_MIN, GRID, ROAD, WATERLINE_X } from '../config';

export type District = 'mylapore' | 'tnagar' | 'omr' | 'marina';
export type BlockKind = 'buildings' | 'temple' | 'tank' | 'park';

export const DISTRICT_LABEL: Record<District | 'beach', string> = {
  mylapore: 'Mylapore',
  tnagar: 'T. Nagar',
  omr: 'OMR · IT Corridor',
  marina: 'Beach Road',
  beach: 'Marina Beach',
};

/** Where things are. Block (bx, bz) indices run 0..GRID-1 west→east, north→south. */
export function districtOfBlock(bx: number, bz: number): District {
  if (bz >= 5) return 'omr';
  if (bx <= 2) return 'tnagar';
  if (bx === GRID - 1) return 'marina';
  return 'mylapore';
}

export const TEMPLE_BLOCK = [4, 2] as const;
export const TANK_BLOCK = [4, 3] as const;
const PARKS = new Set(['1,3', '5,4', '2,6']);

export function blockKind(bx: number, bz: number): BlockKind {
  if (bx === TEMPLE_BLOCK[0] && bz === TEMPLE_BLOCK[1]) return 'temple';
  if (bx === TANK_BLOCK[0] && bz === TANK_BLOCK[1]) return 'tank';
  if (PARKS.has(`${bx},${bz}`)) return 'park';
  return 'buildings';
}

export function districtLabelAt(x: number, z: number): string {
  if (x > CITY_MAX) return DISTRICT_LABEL.beach;
  const clamp = (v: number) => Math.min(GRID - 1, Math.max(0, Math.floor((v - CITY_MIN) / CELL)));
  return DISTRICT_LABEL[districtOfBlock(clamp(x), clamp(z))];
}

/** Walkable surface height: roads at 0, sidewalks and parks raised, sand sloping to the sea. */
export function groundHeight(x: number, z: number): number {
  if (x > CITY_MAX) {
    if (x < CITY_MAX + 5) return 0.3;
    return Math.max(-0.3, 0.28 - Math.max(0, x - (WATERLINE_X - 14)) * 0.035);
  }
  const inBlock = (v: number) => {
    if (v <= CITY_MIN || v >= CITY_MAX) return true; // the last row of houses, outside the ring road
    return (v - CITY_MIN) % CELL >= ROAD;
  };
  return inBlock(x) && inBlock(z) ? 0.25 : 0;
}
