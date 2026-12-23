/** Things standing on Chennai's streets. shared by tiles.worker.ts, which places them, and streetlife.ts, which builds them. */
export const PROP = { pole: 0, transformer: 1, pillar: 2, bins: 3, drum: 4, coconut: 5, istri: 6, tea: 7, kolam: 8, fruit: 9, bench: 10 } as const;
export const PROP_COUNT = 11;

/** Half-size of what one bumps into, metres; 0 = walk over it. */
export const PROP_SOLID = [0.2, 1.1, 0.4, 0.55, 0.4, 0.8, 0.9, 1.15, 0, 0.9, 0.5];

