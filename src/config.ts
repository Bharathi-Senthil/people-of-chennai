// World layout. Units are metres. +X is east (towards the sea), +Z is south.

export const ROAD = 10;
export const BLOCK = 26;
export const CELL = ROAD + BLOCK;
export const GRID = 7;
export const SIDEWALK = 3;

/** City spans [CITY_MIN, CITY_MAX] on both axes; roads sit on every cell boundary. */
export const CITY_MIN = -(GRID * CELL + ROAD) / 2;
export const CITY_MAX = -CITY_MIN;
/** Sand runs from the beach road to the waterline. */
export const WATERLINE_X = CITY_MAX + 40;
export const BEACH_HALF_Z = 210;

export const SEED = 600_001; // Chennai PIN code prefix, for luck.

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Top of the obstacle; the camera may pass above it. */
  h: number;
}

export function blockBounds(bx: number, bz: number) {
  const minX = CITY_MIN + bx * CELL + ROAD;
  const minZ = CITY_MIN + bz * CELL + ROAD;
  return { minX, maxX: minX + BLOCK, minZ, maxZ: minZ + BLOCK, cx: minX + BLOCK / 2, cz: minZ + BLOCK / 2 };
}

/** Centre line of road i (0..GRID) on either axis. */
export function roadCenter(i: number) {
  return CITY_MIN + i * CELL + ROAD / 2;
}

export const COLORS = {
  ink: '#0F1E33',
  marigold: '#F5A524',
  jasmine: '#FFF8EC',
  kolam: '#36C98E',
  asphalt: '#50555E',
  sidewalk: '#CFC7B8',
  sand: '#EBD6A4',
  sea: '#1F9BBE',
  grass: '#7DB45A',
  ledge: '#F4EFE6',
  tank: '#1C1E23',
  trunk: '#6B4A2E',
  fog: '#F1DCBC',
  skyTop: '#6FAEDC',
  skyHorizon: '#F6DFBA',
  facades: ['#F4D6A0', '#F2B8A2', '#A8D5C2', '#B9D3EC', '#F6E7C1', '#E9C46A', '#F1A7B5', '#CFE3A6', '#E8E2D6', '#D9B8E3', '#F7CFA8'],
  awnings: ['#E63946', '#2A9D8F', '#F4A261', '#3A86FF', '#FFBE0B', '#8338EC'],
  leaves: ['#4F8F3A', '#5DA142', '#3F7F34', '#6CAF4B'],
  gopuram: ['#E76F51', '#2A9D8F', '#E9C46A', '#F4A261', '#8AB17D', '#D62828', '#457B9D', '#F1FAEE'],
} as const;
