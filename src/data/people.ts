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

/** Real latitude and longitude, and what the place is called. They stand on the nearest free ground. */
export interface Spot {
  at: [number, number];
  place: string;
}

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

/** Skin tone variations, multiplied into each model's own skin. */
export const SKIN = ['#ffffff', '#f3e6da', '#e2cdbb', '#fff4e6', '#d3b8a3', '#ead8c8'];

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
    look: { model: 'w-kurti', top: '#7B2C8F' },
    spot: { at: [13.03425, 80.26935], place: 'By the temple tank' },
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
    look: { model: 'm-tee', top: '#1F7F78' },
    spot: { at: [13.03505, 80.27035], place: 'North Mada Street' },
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
    look: { model: 'w-saree', top: '#A3123A', bottom: '#1E5B3A' },
    spot: { at: [13.03712, 80.26795], place: 'Luz Corner' },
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
    look: { model: 'm-tee', top: '#E8E2D2', skin: SKIN[2] },
    spot: { at: [13.0412, 80.2809], place: 'Marina Beach' },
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
    look: { model: 'w-tee', top: '#23406E' },
    spot: { at: [13.03335, 80.27845], place: 'San Thome Basilica' },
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
    look: { model: 'm-casual', skin: SKIN[1] },
    spot: { at: [13.0822, 80.27565], place: 'Chennai Central' },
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
    look: { model: 'w-kurti', top: '#D9961A', skin: SKIN[3] },
    spot: { at: [13.04135, 80.2368], place: 'Pondy Bazaar' },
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
    look: { model: 'm-shirt' },
    spot: { at: [13.06135, 80.28035], place: 'Chepauk Stadium' },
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
    look: { model: 'w-formal', skin: SKIN[1] },
    spot: { at: [13.0588, 80.2757], place: 'Triplicane High Road' },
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
    look: { model: 'm-office', skin: SKIN[2] },
    spot: { at: [13.01745, 80.2407], place: 'Anna Centenary Library' },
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
    look: { model: 'w-saree', top: '#1C6E72', bottom: '#8C1D40', skin: SKIN[3] },
    spot: { at: [13.0495, 80.2812], place: 'Vivekananda House' },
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
    look: { model: 'm-casual', skin: SKIN[4] },
    spot: { at: [13.0003, 80.2721], place: 'Elliot’s Beach' },
    sample: true,
  },
];

export const PLAYER_LOOK: HumanLook = { model: 'm-tee', top: '#D9781E' };
