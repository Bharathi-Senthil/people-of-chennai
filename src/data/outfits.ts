import type { HumanLook } from '../entities/humans';

/** Looks the player can choose from. */
export interface Outfit {
  id: string;
  name: string;
  look: HumanLook;
  shades?: boolean;
  /** Two colours for the swatch. */
  swatch: [string, string];
}

export const OUTFITS: Outfit[] = [
  { id: 'lagoon', name: 'Lagoon', look: { model: 'm-hero', top: '#17858a' }, shades: true, swatch: ['#17858a', '#26314d'] },
  { id: 'midnight', name: 'Midnight', look: { model: 'm-hero', top: '#2b2f3a' }, shades: true, swatch: ['#2b2f3a', '#e9e6de'] },
  { id: 'sunset', name: 'Sunset', look: { model: 'm-hero', top: '#cf5a34' }, shades: true, swatch: ['#cf5a34', '#26314d'] },
  { id: 'techie', name: 'Techie', look: { model: 'm-office', top: '#a9cbe8' }, swatch: ['#a9cbe8', '#3e5f8c'] },
  { id: 'coral', name: 'Coral', look: { model: 'w-tee', top: '#ee7f68' }, shades: true, swatch: ['#ee7f68', '#33466b'] },
  { id: 'peacock', name: 'Peacock', look: { model: 'w-kurti', top: '#0f6f86' }, swatch: ['#0f6f86', '#d9a93a'] },
  { id: 'kanjivaram', name: 'Kanjivaram', look: { model: 'w-saree', top: '#a3123a', bottom: '#1e5b3a' }, swatch: ['#a3123a', '#d9a93a'] },
  { id: 'tee', name: 'Weekend', look: { model: 'm-tee', top: '#b9a06a' }, swatch: ['#b9a06a', '#5d7086'] },
  { id: 'veshti', name: 'Veshti', look: { model: 'm-veshti', top: '#f3efe2' }, swatch: ['#f3efe2', '#b8892b'] },
];
