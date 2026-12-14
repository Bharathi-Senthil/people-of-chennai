/**
 * Who stands in the city. The shape mirrors what a real profiles table would
 * hold (see docs/reference/peopleofbengaluru.com.md), so swapping this static
 * list for an API call later is a one-file change.
 *
 * Every entry below is SAMPLE data: invented people and companies, placeholder
 * links. Replace with real, opted-in profiles before launch.
 */

import type { HumanLook } from '../entities/humans';

export type Archetype = 'developer' | 'designer' | 'founder' | 'researcher' | 'maker' | 'creative';

/** A sidewalk spot on block (bx, bz): side of the block and 0..1 along it, or an exact point. */
export type Spot = { block: [number, number]; side: 'n' | 's' | 'e' | 'w'; t: number } | { at: [number, number]; facing: number };

export interface Person {
  id: string;
  name: string;
  role: string;
  company?: string;
  previously?: string;
  openToWork: boolean;
  skills: string[];
  links: { portfolio?: string; linkedin?: string; x?: string };
  note?: { text: string; emoji: string };
  archetype: Archetype;
  look: HumanLook;
  spot: Spot;
  sample: boolean;
}

/** Skin tones and hair colours used for everyone in the city (sRGB). */
export const SKIN = ['#8D5524', '#A0662F', '#B97A45', '#6F4220', '#A86B3C', '#93603A'];
export const HAIR = ['#141010', '#21170F', '#2E2119', '#0E0E0E'];

export const PEOPLE: Person[] = [
  {
    id: 'kavya',
    name: 'Kavya Raman',
    role: 'Product Designer',
    company: 'Kaapi Labs',
    previously: 'Design intern, Adyar Studio',
    openToWork: false,
    skills: ['Figma', 'Design systems', 'Motion'],
    links: { portfolio: '#', linkedin: '#' },
    note: { text: 'Ask me about the kolam pattern generator I am building.', emoji: '🌸' },
    archetype: 'designer',
    look: { model: 'w-formal', skin: SKIN[2], hair: HAIR[0], tint: { LimeGreen: '#7B2CBF' } },
    spot: { block: [3, 2], side: 'e', t: 0.25 },
    sample: true,
  },
  {
    id: 'arjun',
    name: 'Arjun Sundaram',
    role: 'Full-stack Developer',
    company: 'Freelance',
    openToWork: true,
    skills: ['TypeScript', 'Go', 'Postgres', 'Three.js'],
    links: { portfolio: '#', linkedin: '#', x: '#' },
    note: { text: 'Shipping a Tamil keyboard for the web this month.', emoji: '⌨️' },
    archetype: 'developer',
    look: { model: 'm-hoodie', skin: SKIN[0], hair: HAIR[1], tint: { Purple: '#2A9D8F' } },
    spot: { block: [4, 1], side: 'w', t: 0.6 },
    sample: true,
  },
  {
    id: 'meenakshi',
    name: 'Meenakshi Iyer',
    role: 'Founder',
    company: 'Adyar Analytics',
    previously: 'Data lead at a Chennai logistics startup',
    openToWork: false,
    skills: ['Fundraising', 'Supply chain', 'Python'],
    links: { linkedin: '#', x: '#' },
    archetype: 'founder',
    look: { model: 'w-suit', skin: SKIN[4], hair: HAIR[0] },
    spot: { block: [5, 2], side: 'w', t: 0.4 },
    sample: true,
  },
  {
    id: 'karthik',
    name: 'Karthik Subramanian',
    role: 'Robotics Engineer',
    company: 'Marina Robotics',
    openToWork: false,
    skills: ['ROS', 'C++', 'Beach-cleaning bots'],
    links: { portfolio: '#', linkedin: '#' },
    note: { text: 'Testing our sand-sifting robot here every Sunday morning.', emoji: '🤖' },
    archetype: 'maker',
    look: { model: 'm-beach', skin: SKIN[3], hair: HAIR[2] },
    spot: { at: [150, -24], facing: -Math.PI / 2 },
    sample: true,
  },
  {
    id: 'divya',
    name: 'Divya Natarajan',
    role: 'Data Scientist',
    openToWork: true,
    previously: 'ML engineer, OMR fintech',
    skills: ['PyTorch', 'Forecasting', 'SQL'],
    links: { linkedin: '#', portfolio: '#' },
    archetype: 'researcher',
    look: { model: 'w-casual', skin: SKIN[1], hair: HAIR[0], tint: { Orange: '#1D3557' } },
    spot: { block: [4, 5], side: 'n', t: 0.35 },
    sample: true,
  },
  {
    id: 'senthil',
    name: 'Senthil Kumar',
    role: 'Hardware Hacker',
    company: 'Ennore Electronics',
    openToWork: false,
    skills: ['PCB design', 'Embedded C', 'Repair cafés'],
    links: { portfolio: '#', x: '#' },
    note: { text: 'Bring me your broken radio. I will bring the soldering iron.', emoji: '🔧' },
    archetype: 'maker',
    look: { model: 'm-worker', skin: SKIN[0], hair: HAIR[3] },
    spot: { block: [1, 2], side: 'e', t: 0.3 },
    sample: true,
  },
  {
    id: 'priya',
    name: 'Priya Venkatesh',
    role: 'UX Researcher',
    company: 'Theyagaraya Studio',
    openToWork: false,
    skills: ['Field research', 'Accessibility', 'Tamil UX writing'],
    links: { linkedin: '#' },
    archetype: 'designer',
    look: { model: 'w-formal', skin: SKIN[2], hair: HAIR[1], tint: { LimeGreen: '#FFBE0B', Red: '#C1121F' } },
    spot: { block: [2, 2], side: 'e', t: 0.7 },
    sample: true,
  },
  {
    id: 'rahul',
    name: 'Rahul Krishnan',
    role: 'Game Developer',
    company: 'Kolam Games',
    openToWork: false,
    skills: ['Unity', 'Shaders', 'Level design'],
    links: { portfolio: '#', x: '#' },
    note: { text: 'Playtesting a gully-cricket game. Want to bowl?', emoji: '🏏' },
    archetype: 'developer',
    look: { model: 'm-casual', skin: SKIN[5], hair: HAIR[0] },
    spot: { block: [1, 3], side: 'e', t: 0.5 },
    sample: true,
  },
  {
    id: 'fathima',
    name: 'Fathima Begum',
    role: 'Illustrator',
    openToWork: true,
    skills: ['Children’s books', 'Procreate', 'Lettering'],
    links: { portfolio: '#', x: '#' },
    archetype: 'creative',
    look: { model: 'w-adventurer', skin: SKIN[4], hair: HAIR[0] },
    spot: { block: [6, 3], side: 'w', t: 0.5 },
    sample: true,
  },
  {
    id: 'vignesh',
    name: 'Vignesh Murali',
    role: 'DevOps Engineer',
    company: 'Chennai Cloudworks',
    openToWork: false,
    skills: ['Kubernetes', 'Terraform', 'On-call calm'],
    links: { linkedin: '#' },
    archetype: 'developer',
    look: { model: 'm-suit', skin: SKIN[1], hair: HAIR[2] },
    spot: { block: [5, 6], side: 'n', t: 0.5 },
    sample: true,
  },
  {
    id: 'lakshmi',
    name: 'Lakshmi Prabhu',
    role: 'Architect',
    company: 'Kovalam Collective',
    openToWork: false,
    skills: ['Climate-responsive design', 'Lime plaster', 'Revit'],
    links: { portfolio: '#', linkedin: '#' },
    note: { text: 'Sketching the mandapam today. Old granite keeps the courtyard cool.', emoji: '✏️' },
    archetype: 'creative',
    look: { model: 'w-casual', skin: SKIN[2], hair: HAIR[0], tint: { Orange: '#2A9D8F', White: '#F1E3C8' } },
    spot: { at: [33, -30], facing: -Math.PI / 2 },
    sample: true,
  },
  {
    id: 'abdul',
    name: 'Abdul Rahman',
    role: 'Mobile Engineer',
    company: 'Share-Auto',
    openToWork: true,
    skills: ['Kotlin', 'Flutter', 'Maps'],
    links: { portfolio: '#', linkedin: '#', x: '#' },
    archetype: 'developer',
    look: { model: 'm-adventurer', skin: SKIN[3], hair: HAIR[3] },
    spot: { block: [6, 1], side: 'e', t: 0.5 },
    sample: true,
  },
];

export const PLAYER_LOOK: HumanLook = { model: 'm-hoodie', skin: SKIN[2], hair: HAIR[0], tint: { Purple: '#F5A524' } };
