# Reference: Gurugram Twin (https://ggn-city.vercel.app)

Studied: December 2026, from its author's thread "This is Gurugram… How it's made"
(https://x.com/2600th/status/2117229444654149757, six posts, six pictures and a 30 s film) and one capture of the page.
The site only starts with WebGPU, which our capture machine lacks, so we have not walked around in it: everything about
how it looks in motion comes from the film. Its source was not read or copied.

## One-line pitch
5 × 5 km of Gurugram rebuilt from open data by one person, to walk or drive in a browser tab.

## How the author says it is made
| Part | What he used |
|---|---|
| Streets and buildings | OpenStreetMap and Overture Maps |
| Building heights | Satellite estimates by machine learning |
| Ground colour | Sentinel-2 imagery |
| Terrain | Copernicus elevation model |
| What makes it that city | Rapid Metro trains, highway traffic, crowds under the lights of Cyber Hub, cows and dogs |
| Light | One slider from sunrise to night |
| Weather | Clear, haze, monsoon rain, storm, or the live weather |
| Engine | three.js on WebGPU |

## Why it looks real *(our reading of the film)*
- Low sun, long shadows and warm haze; almost never flat noon light.
- Few colours: off-white, sand, brick, dark glass. Saturated colour is rare and so it counts.
- The skyline is right because the heights are.
- The land between buildings has its own true colour: no empty plain.
- Hero buildings are modelled; the mass of ordinary ones is plain but the right size and shade.
- At night the windows do the work: some lit, most dark, warm and cool mixed; head and tail lamps glow on wet asphalt.

## Our take
| Reference pattern | Our original version (Chennai) | Owner module |
|---|---|---|
| Heights from satellites | Open Buildings 2.5D (2023) read inside every outline, checked against 2,000 buildings of known height | `scripts/map/satellite.py`, `build-map.py` |
| Ground colour from Sentinel-2 | Median of nine clear days, laid under open ground and used for every roof | `satellite.py`, `surfaces.ts` |
| *(not in the reference)* | Trees where the 1 m canopy map has crowns, at their real height | `build-map.py`, `greenery.ts` |
| Few colours | Paints seen on Chennai streets, mostly whites and creams; four kinds of facade by age | `pack.ts`, `materials.ts` |
| Ordinary buildings that belong | Compound walls and gates, blank side walls, parked scooters and cars | `tiles.worker.ts`, `traffic.ts` |
| Sunrise to night | The sun's true path over Chennai, lit windows, street lamps, headlamps | `core/daylight.ts` |
| Weather | Clear, haze, rain, storm and live Chennai weather | `core/daylight.ts`, `world/rain.ts` |

## Not adopted
WebGPU (we stay on WebGL 2 so phones can run it) and terrain (central Chennai is flat to within a few metres).
