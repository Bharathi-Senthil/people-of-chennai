# Reference: VICE '86 (https://heat.pplx.app/)

Studied: December 2026, with `.claude/skills/reverse-engineer/scripts/capture.mjs` plus two longer visits. Under our
software renderer the site reached its menu but was too slow to photograph in motion, so notes on the driving look are
marked *(inferred)*. We looked at the page, the menu text and the names of the files it loads; its source was not read or copied.

## One-line pitch
A free-roam drive through a neon coastal city in 1986, generated entirely by code.

## Stack
| Layer | Observation | Evidence |
|---|---|---|
| Framework | None: about 220 plain ES modules, no build step | network list |
| 3D | Its own WebGL engine (shadows, light grid, reflections, sky, ocean, post-processing) | module names |
| Workers | World tiles and vehicle models are built off the main thread | module names |
| Audio | Synthesised: engine, road, horn, ambience | module names |
| Assets | No downloaded models or textures | network list |

## Visual language
- Dark loading screen with a wordmark, one thin progress bar and rotating control tips.
- Menu: play, time and weather, settings, controls. Night, rain and neon. *(inferred)*
- Cars are split into many close-up parts: fascia, lamps with optics, wheels with brakes and tyre lettering, interiors.

## Interaction
- Drive, change camera, horn, headlamps, handbrake, nitrous; garage; minimap; touch controls; autopilot.

## Our take
| Reference pattern | Our original version (Chennai) | Owner module |
|---|---|---|
| Vehicles made of close-up parts | Reflector lamps, bezels, springs, wipers, mirrors, dials, plates and lettering, shared by all vehicles | `entities/parts.ts` |
| Hero vehicle with an interior | The yellow auto: pressed nose, fluted lamp, meter, hood on hoops, bench, engine lid | `entities/vehicles.ts` |
| Drive anything | Take any auto, scooter, car or bus; its driver gets out and objects in Tamil | `entities/drive.ts`, `entities/evicted.ts` |
| Handling and handbrake | Per-vehicle pull, grip, roll and squat; slides with the handbrake | `entities/drive.ts` |
| Synthesised sound | Putter of the auto, horns, bicycle bell, sea and city | `core/sound.ts` |
| Minimap | Turning corner map and a full map with street names, people, live traffic and directions | `ui/map.ts` |
| Quiet HUD | Glass pills, one accent, dial speedometer | `styles.css`, `index.html` |

## Not adopted (yet)
Night, rain, a garage and nitrous.
