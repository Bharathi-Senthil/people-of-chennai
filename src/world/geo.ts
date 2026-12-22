/**
 * The real city. Coordinates are metres from the Kapaleeshwarar temple in Mylapore, +x east, +z south,
 * true to scale. Data: © OpenStreetMap contributors and Overture Maps Foundation (ODbL); see scripts/map/.
 */
export interface Landmark {
  id: string;
  name: string;
  icon: string;
  x: number;
  z: number;
  /** Footprint box: length, width and the direction of its long side (radians from +x towards +z). */
  long?: number;
  short?: number;
  angle?: number;
  /** Real outline relative to x, z. */
  shape?: Array<[number, number]>;
  size?: number;
}

export interface MapMeta {
  origin: [number, number];
  scale: [number, number];
  tile: number;
  pack: number;
  /** x0, z0, x1, z1 */
  bounds: [number, number, number, number];
  packs: string[];
  names: string[];
  landmarks: Landmark[];
  coast: { z0: number; step: number; x: number[] };
  water: number[][];
  park: number[][];
  sand: number[][];
  attribution: string;
}

export const mapUrl = (file: string) => `${import.meta.env.BASE_URL}map/${file}`;

/** Fetches one of our raw-deflate files. */
export async function inflate(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`Map file failed to load: ${url} (${r.status})`);
  return new Response(r.body.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
}

export class Geo {
  private areas: Array<{ name: string; x: number; z: number }>;

  constructor(readonly meta: MapMeta) {
    this.areas = AREAS.map(([name, lat, lon]) => ({ name, ...this.at(lat, lon) }));
  }

  static async load() {
    const r = await fetch(mapUrl('map.json'));
    if (!r.ok) throw new Error('The map failed to load');
    return new Geo((await r.json()) as MapMeta);
  }

  /** Latitude and longitude to world metres. */
  at(lat: number, lon: number) {
    const { origin, scale } = this.meta;
    return { x: (lon - origin[1]) * scale[0], z: (origin[0] - lat) * scale[1] };
  }

  /** World metres to [latitude, longitude]. */
  latLon(x: number, z: number): [number, number] {
    const { origin, scale } = this.meta;
    return [origin[0] - z / scale[1], origin[1] + x / scale[0]];
  }

  /** Where the sea begins at this latitude. */
  coast(z: number) {
    return coastAt(this.meta.coast, z);
  }

  landmark(id: string) {
    const m = this.meta.landmarks.find((l) => l.id === id);
    if (!m) throw new Error(`No landmark ${id}`);
    return m;
  }

  /** Neighbourhood at a point. */
  area(x: number, z: number, onSand = false) {
    if (onSand) return z > 2600 ? 'Elliot’s Beach' : z > -640 ? 'Santhome Beach' : 'Marina Beach';
    let best = this.areas[0];
    let d = Infinity;
    for (const a of this.areas) {
      const e = (a.x - x) ** 2 + (a.z - z) ** 2;
      if (e < d) {
        d = e;
        best = a;
      }
    }
    return best.name;
  }

  get neighbourhoods() {
    return this.areas;
  }
}

export function coastAt(c: MapMeta['coast'], z: number) {
  const t = Math.min(c.x.length - 1.001, Math.max(0, (z - c.z0) / c.step));
  const i = Math.floor(t);
  return c.x[i] + (c.x[i + 1] - c.x[i]) * (t - i);
}

/** Centres of the neighbourhoods, for the place name on screen. */
const AREAS: Array<[string, number, number]> = [
  ['Mylapore', 13.0339, 80.2697], ['Mandaveli', 13.0268, 80.2655], ['Santhome', 13.0325, 80.2775], ['Alwarpet', 13.0345, 80.2535], ['R.A. Puram', 13.0252, 80.2567],
  ['Triplicane', 13.0578, 80.2752], ['Ice House', 13.0503, 80.2765], ['Chepauk', 13.0635, 80.2795], ['Royapettah', 13.0535, 80.2635], ['Gopalapuram', 13.0475, 80.2565],
  ['Anna Salai', 13.0625, 80.2665], ['Thousand Lights', 13.0585, 80.2555], ['Nungambakkam', 13.0595, 80.2425], ['T. Nagar', 13.0415, 80.2345], ['Teynampet', 13.0415, 80.2485],
  ['Nandanam', 13.0295, 80.2415], ['Saidapet', 13.0215, 80.2255], ['West Mambalam', 13.038, 80.2215], ['Kodambakkam', 13.052, 80.225], ['Kotturpuram', 13.017, 80.243],
  ['Guindy', 13.008, 80.226], ['Adyar', 13.0055, 80.2565], ['Besant Nagar', 12.9995, 80.2665], ['Theosophical Society', 13.009, 80.268], ['Egmore', 13.0735, 80.2595],
  ['Pudupet', 13.069, 80.265], ['Chetpet', 13.0715, 80.243], ['Kilpauk', 13.083, 80.24], ['Purasawalkam', 13.087, 80.2555], ['Vepery', 13.0835, 80.264],
  ['Park Town', 13.082, 80.275], ['George Town', 13.0905, 80.2845], ['Fort St. George', 13.0795, 80.287], ['Island Grounds', 13.073, 80.2795], ['Chintadripet', 13.0735, 80.27],
  ['Aminjikarai', 13.072, 80.223],
];
