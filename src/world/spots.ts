import { BLOCK, blockBounds } from '../config';
import type { Spot } from '../data/people';

/** Distance from the kerb at which people stand. Street trees stand closer to the kerb. */
const STAND_INSET = 2.0;

export function spotPosition(spot: Spot): { x: number; z: number; facing: number } {
  if ('at' in spot) return { x: spot.at[0], z: spot.at[1], facing: spot.facing };
  const b = blockBounds(...spot.block);
  const along = 3 + spot.t * (BLOCK - 6);
  switch (spot.side) {
    case 'w':
      return { x: b.minX + STAND_INSET, z: b.minZ + along, facing: -Math.PI / 2 };
    case 'e':
      return { x: b.maxX - STAND_INSET, z: b.minZ + along, facing: Math.PI / 2 };
    case 'n':
      return { x: b.minX + along, z: b.minZ + STAND_INSET, facing: Math.PI };
    case 's':
      return { x: b.minX + along, z: b.maxZ - STAND_INSET, facing: 0 };
  }
}
