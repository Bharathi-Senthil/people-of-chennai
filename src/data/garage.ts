import type { Kind } from '../entities/vehicles';

/** What the player can own, in the order shown. Names are the models these are built after, in size and shape. */
export const GARAGE: Partial<Record<Kind, { name: string; note: string }>> = {
  scooty: { name: 'Activa', note: 'Scooter' },
  dio: { name: 'Dio', note: 'Scooter' },
  bike: { name: 'Splendor', note: 'Motorbike' },
  fz: { name: 'FZ', note: 'Motorbike' },
  hatch: { name: 'Swift', note: 'Car' },
  suv: { name: 'Innova', note: 'Seven seats' },
};
