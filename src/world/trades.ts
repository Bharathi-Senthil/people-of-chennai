/** What kind of shop goes with a name, and when it is open. Shared by the shopfronts, the signboards and the people in them. */
export const TRADES = ['grocery', 'veg', 'tea', 'food', 'bakery', 'pharmacy', 'hardware', 'cloth', 'tailor', 'salon', 'mobile', 'jewel', 'paper', 'meat', 'garage', 'mart', 'bank', 'office', 'motors', 'clinic'] as const;
export type Trade = (typeof TRADES)[number];

/** OpenStreetMap's words for a business. */
const OF: Array<[RegExp, Trade]> = [
  [/^(atm|bank|money|pawnbroker)/, 'bank'],
  [/pharmacy|chemist|medical|optician|hearing/, 'pharmacy'],
  [/hospital|clinic|dentist|doctors/, 'clinic'],
  [/^tea|coffee|cafe|ice_cream|beverages|juice/, 'tea'],
  [/bakery|confectionery|sweets|pastry/, 'bakery'],
  [/restaurant|fast_food|food_court|bar|pub/, 'food'],
  [/greengrocer|florist|farm/, 'veg'],
  [/butcher|seafood|fish|marketplace/, 'meat'],
  [/supermarket|department_store|mall|wholesale/, 'mart'],
  [/convenience|grocery|dairy|variety|general|kiosk|alcohol|spices|agrarian|outpost/, 'grocery'],
  [/hardware|paint|doityourself|electrical|trade|houseware|bathroom|tiles|glaziery|building_materials|plumber|gas|lighting|kitchen/, 'hardware'],
  [/clothes|fabric|boutique|shoes|bag|fashion|curtain|leather/, 'cloth'],
  [/tailor|laundry|dry_cleaning|sewing/, 'tailor'],
  [/hairdresser|beauty|massage|tattoo|cosmetics/, 'salon'],
  [/mobile_phone|electronics|computer|hifi|appliance|telecom|video/, 'mobile'],
  [/jewel|gold|watches/, 'jewel'],
  [/copyshop|stationery|books|newsagent|toys|gift|art|frame|music|sports|courier|photo/, 'paper'],
  [/car_repair|tyres|motorcycle_repair|bicycle|car_parts|battery/, 'garage'],
  [/^(car|motorcycle|motorbike)$|furniture/, 'motors'],
];
export const tradeOf = (what: string): Trade => OF.find(([r]) => r.test(what))?.[1] ?? 'office';

/** Things that have no shopfront of their own: their buildings are told apart by the name alone. */
export const NO_FRONT = /^(fuel|hotel|guest_house|building|cinema|theatre|library|museum|school|hospital)$/;

/** Trades of the made-up names in materials.ts (SHOP_NAMES), row by row. */
export const GENERIC: Trade[] = ['grocery', 'cloth', 'pharmacy', 'veg', 'hardware', 'mobile', 'bakery', 'pharmacy', 'food', 'grocery', 'paper', 'bakery', 'hardware', 'grocery', 'tailor', 'tea'];

/** Opening hours as they are kept here; the shutter comes down in between. */
const HOURS: Record<Trade, [number, number]> = {
  grocery: [6.6, 22.3], veg: [6.2, 21.2], tea: [5.2, 21.8], food: [6.8, 22.8], bakery: [8, 22], pharmacy: [8.2, 23], hardware: [9, 20.3], cloth: [10, 21.5], tailor: [9.6, 20.8], salon: [8.6, 21.3], mobile: [9.8, 21.4],
  jewel: [10, 20.8], paper: [8.4, 20.8], meat: [6, 14.2], garage: [9, 20], mart: [8.4, 22.4], bank: [0, 24], office: [9, 20.5], motors: [9.3, 20.3], clinic: [8.5, 21],
};

/** 0..1: how far the shutter is up. `seed` 0..1 makes some keepers early and some late. */
export function openAt(t: Trade, hour: number, seed: number) {
  const [a, b] = HOURS[t];
  const h = hour - (seed - 0.5) * 0.9;
  if (b - a >= 24) return 1;
  return Math.min(1, Math.max(0, Math.min((h - a) * 6, (b - h) * 6)));
}

/** Behind glass: no counter on the footpath, nobody calling out. */
export const GLAZED = new Set<Trade>(['jewel', 'mart', 'bank', 'office', 'motors', 'clinic', 'mobile']);
