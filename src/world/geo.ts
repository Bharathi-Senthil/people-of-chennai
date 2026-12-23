/**
 * The real city. Coordinates are metres from the Kapaleeshwarar temple in Mylapore, +x east, +z south,
 * true to scale. Data: © OpenStreetMap contributors and Overture Maps Foundation (ODbL); see scripts/map/.
 */
import type { MetroMap } from './metro';
import type { Site } from './towers';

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
  /** 'it' for IT parks and junctions, 'metro' for stations; landmarks have none. */
  kind?: 'it' | 'metro' | 'rail' | 'area';
  /** Part of town, for IT parks. */
  area?: string;
  /** Height of a campus's blocks; junctions have none. */
  floors?: number;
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
  campuses: Landmark[];
  /** Outlines of the famous buildings that have a model of their own. */
  sites: Site[];
  metro: MetroMap;
  /** Outline of the part of the city that is built. */
  cover: number[][];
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
    const m = this.places.find((l) => l.id === id);
    if (!m) throw new Error(`No landmark ${id}`);
    return m;
  }

  /** Everywhere one can jump to: landmarks, IT parks, metro stations. */
  get places(): Landmark[] {
    return (this.all ??= [
      ...this.meta.landmarks,
      ...this.meta.campuses,
      ...SHOPPING.map(([name, x, z, angle]) => ({ id: `area-${name}`, name, icon: '🛍️', kind: 'area' as const, x, z, angle, size: 12 })),
      ...this.meta.metro.stations.map((s) => ({ id: `metro-${s.line}-${s.name}`, name: s.name, icon: this.meta.metro.lines[s.at[0]].ground ? '🚆' : '🚇', kind: this.meta.metro.lines[s.at[0]].ground ? ('rail' as const) : ('metro' as const), x: s.x, z: s.z, size: 14, area: s.open ? undefined : 'opening soon' })),
    ]);
  }

  private all?: Landmark[];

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
  ['Aminjikarai', 13.072, 80.223], ['Perambur', 13.109, 80.244], ['Vyasarpadi', 13.112, 80.259], ['Villivakkam', 13.107, 80.208], ['Ayanavaram', 13.098, 80.233],
  ['Taramani', 12.986, 80.243], ['Perungudi', 12.966, 80.244], ['Thoraipakkam', 12.942, 80.234], ['Karapakkam', 12.916, 80.229], ['Sholinganallur', 12.9, 80.2275], ['Semmancheri', 12.873, 80.2255],
  ['Navalur', 12.847, 80.226], ['Siruseri', 12.828, 80.218], ['Velachery', 12.98, 80.219], ['Ekkattuthangal', 13.018, 80.206], ['Guindy Estate', 13.013, 80.209], ['Nandambakkam', 13.016, 80.19],
  ['Manapakkam', 13.021, 80.177], ['Porur', 13.0355, 80.158], ['Ramapuram', 13.03, 80.18], ['Valasaravakkam', 13.042, 80.178], ['Iyyappanthangal', 13.038, 80.137], ['Kattupakkam', 13.042, 80.126],
  ['Vadapalani', 13.05, 80.212], ['Virugambakkam', 13.049, 80.195], ['Ashok Nagar', 13.036, 80.211], ['Koyambedu', 13.071, 80.197], ['Arumbakkam', 13.067, 80.21], ['Anna Nagar', 13.085, 80.21],
  ['Mogappair', 13.083, 80.178], ['Ambattur Estate', 13.096, 80.165], ['St. Thomas Mount', 13.0, 80.197], ['Meenambakkam', 12.985, 80.172], ['Pallavaram', 12.968, 80.151], ['Chromepet', 12.951, 80.14],
  ['Tambaram', 12.925, 80.119], ['MEPZ', 12.943, 80.123], ['Perungalathur', 12.905, 80.095], ['Vandalur', 12.89, 80.081], ['Urapakkam', 12.867, 80.069], ['Guduvanchery', 12.845, 80.06],
  ['Avadi', 13.119, 80.102], ['HVF Estate', 13.134, 80.108], ['Vel Tech, Avadi', 13.177, 80.098], ['Kovilpadagai', 13.152, 80.099], ['Ambattur', 13.114, 80.153], ['Thirumullaivoyal', 13.121, 80.132], ['Korattur', 13.108, 80.184], ['Padi', 13.1, 80.192],
  ['Kattankulathur', 12.825, 80.046], ['Pallikaranai', 12.948, 80.208], ['Thirumudivakkam Road', 12.955, 80.175],
];

/** The busiest shopping street of each part of town, counted from the shops on the map: x, z and the way it runs. */
const SHOPPING: Array<[string, number, number, number]> = [
  ['Adyar', -1988.0, 2937.1, -0.03],
  ['Ambattur', -12841.2, -9495.0, 4.64],
  ['Anna Nagar', -5956.6, -5371.5, -1.49],
  ['Ashok Nagar', -6291.6, 38.5, 3.1],
  ['Avadi', -18105.9, -9017.1, 3.11],
  ['Besant Nagar', 87.5, 3626.1, 1.56],
  ['Chromepet', -14278.3, 9666.5, -0.86],
  ['Egmore', -1154.3, -4183.9, -0.81],
  ['George Town', 1255.8, -6290.5, 2.98],
  ['Kodambakkam', -4764.2, -1452.5, 1.27],
  ['Koyambedu', -7479.6, -4350.5, 4.59],
  ['Mylapore', -252.5, -534.9, 3.15],
  ['Nungambakkam', -2941.6, -2507.5, 1.52],
  ['Pallavaram', -13321.9, 7023.4, 3.77],
  ['Perambur', -3277.1, -8564.7, 1.28],
  ['Porur', -12226.8, -277.3, -0.96],
  ['Purasawalkam', -1280.0, -5879.3, -1.45],
  ['Royapettah', -672.9, -2802.8, -1.49],
  ['Saidapet', -4958.1, 1267.8, 3.55],
  ['Sholinganallur, OMR', -4628.1, 14694.5, 4.66],
  ['T. Nagar', -3469.7, -788.2, 1.43],
  ['Tambaram', -16636.9, 11660.5, -0.11],
  ['Thoraipakkam, OMR', -3551.1, 10134.7, 1.32],
  ['Triplicane', 486.4, -2874.6, 4.64],
  ['Vadapalani', -6513.0, -1814.3, 3.08],
  ['Velachery', -5222.8, 5661.5, 3.05],
];
