# Reference: BikeNYC (https://bikenyc.netlify.app/)

Studied: December 2026. Sources: the page's HTML, its published credits and notices, the names and sizes of the
files it loads, and its public cover image. The live 3D scene would not run in our headless browser, so notes on
in-game look come from the cover art and are marked *(inferred)*. No code, models, textures or copy were taken.

## One-line pitch
Fly over Manhattan, land on a bicycle, and ride anywhere, with near-photographic streets that stay smooth.

## Stack
| Layer | Observation | Evidence |
|---|---|---|
| Framework | None; one Vite-style bundle plus about 40 module and worker chunks | script names |
| 3D | three.js on WebGPU, with a WebGL2 path | strings in the bundle |
| Workers | Culling, unpacking, trees, ambient light, water, signs, shop interiors | worker file names |
| Data | Custom packed tiles built from real map data, with separate lighter packs for phones | file names, credits |

## Visual language
- Art style: photographic: scanned materials, HDR sky, haze, worn asphalt, leaf litter.
- Light: one sun, sky-lit shade, soft contact shadows, filmic tone curve. *(inferred)*
- Motion: slight blur towards the edges of the frame at speed. *(inferred)*
- UI chrome: very little; small dark translucent pills, system-quiet type.

## Scene
- World: streamed tiles of real Manhattan with simplified distant versions.
- Street level: rooms visible behind shop windows, sign atlases, decals, crowds with recorded human motion.
- Asset pipeline: scanned CC0 materials, open city data, motion capture, heavy instancing.

## Interaction
- Movement: bicycle, seen over the handlebars, with gloved hands, bell and speed readout.
- Opening: a flight over the city that lands on the bike.
- Loading: a full-quality still appears at once and moves with CSS only, so nothing stutters while the world loads.
- Honours reduced-motion settings; separate covers for portrait and landscape.

## Our take
| Reference pattern | Our original version (Chennai) | Owner module |
|---|---|---|
| HDR sky and image-based light | CC0 partly cloudy sky turned to our sun; neutral shade, coastal haze | `world/environment.ts` |
| Scanned materials | Plaster, concrete, asphalt, sand, grass and bark laid over procedural geometry in world space, with rain streaks and splash-back; cement footpath slabs cut in the shader | `world/surfaces.ts`, `scripts/build-surfaces.py` |
| Filmic finish, soft AO, speed blur | Our own chain: contact shading, bloom, edge blur, film curve, grade | `core/post.ts` |
| Smooth on any machine | Watches real frame times; trades resolution first, then effects | `core/post.ts` (`Pacer`) |
| Bicycle | An Indian roadster: double top tube, chain case, carrier, wicker basket, bell; leaning, freewheeling, kerbs | `entities/bicycle.ts` |
| Rider's body | Feet locked to pedals and hands to the grips by inverse kinematics | `entities/seat.ts`, `entities/ik.ts` |
| Crowds with recorded motion | Saree, veshti, kurti, shirt and tee, moved by 100STYLE recordings blended by speed | `entities/humans.ts`, `scripts/people/` |
| Living traffic | Autos, MTC-style buses, scooters and cars that keep left, hold gaps, stop at signals and wait for cows | `entities/traffic.ts`, `entities/vehicles.ts`, `world/signals.ts` |
| Opening flight | One curve from the Mylapore rooftops down to the temple street | `app.ts` |
| Instant cover | A still of our own city, moved only by the compositor | `index.html`, `styles.css`, `public/cover.webp` |

## Not adopted (yet)
Real map data and tile streaming, rooms behind shop windows, staged audio, WebGPU. Each is a project of its own.
