# Reference: Ride Mumbai (https://bikeformumbai.netlify.app)

Studied: December 2026, from its 50 s film (https://x.com/VaibhavSisinty/status/2135473056260960512), one capture of the page and its public
credits file. No code, model or texture was copied from it.

## One-line pitch
Cycle round south Mumbai in a browser, handlebars in view, through streets with people in them.

## What it is made of (from its credits)
| Part | Source |
|---|---|
| Streets, coast, trees | OpenStreetMap |
| Building outlines and heights | Overture Maps, Google Open Buildings |
| Surfaces, skies, street objects | Poly Haven (CC0) |
| **People and their walk** | **Microsoft Rocketbox avatars (MIT)** |
| Engine | three.js |

## Why its people look real
They are not drawn: faces, skin and clothes are photographs on well-made bodies, moved by motion capture. There are many of them, in groups, some
walking, some standing and talking. Most are dressed for Europe, though; only a few wear kurtas.

## Our take
| Reference pattern | Our original version (Chennai) | Owner module |
|---|---|---|
| Rocketbox avatars as they come | The same library, cast for Chennai: heads and bodies recombined, South Indian skin and eyes, moustaches, bindis, vibhuti; sarees, veshtis, lungis, kurtis with dupattas | `scripts/people/build_cast.py` |
| Walking motion | Walk, run and phone, plus talking, listening, laughing, sitting, squatting, drinking tea, texting | `humans.ts` |
| Groups on the square | People at tea stalls, carts, bus stops, benches, corners and on the sand | `hangouts.ts` |
| Market stalls | Tea kadai, tender coconuts, istri vandi, fruit cart, kolams, water drums | `streetlife.ts` |
| One leafy street tree | Six species by where they grow; palms only in compounds and at the beach | `nature.ts`, `tiles.worker.ts` |
| Cycle | Activa, Dio, Splendor, Swift or Innova, and anything you find parked | `bikes.ts`, `cars.ts`, `garage.ts` |
| *(not in the reference)* | Electric poles with cables to every house, cows, goats and street dogs | `tiles.worker.ts`, `animals.ts` |
