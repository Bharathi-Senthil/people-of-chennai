# People of Chennai: notes for Claude

- Stack: Three.js + TypeScript (strict) + Vite. No frameworks. Buildings are dressed procedurally with CC0 scanned surfaces
  (`public/textures/`, `scripts/build-surfaces.py`); people, their motion and
  the animals come from Microsoft Rocketbox (MIT: keep the licence text beside the models and the credit in the About box), built by `scripts/people/build_cast.py`.
  Only add third-party assets with a verified licence (CC0 preferred) and record them in `CREDITS.md`.
- Verify every change with `npm run build && npm run smoke`. Smoke uses headless Chromium with SwiftShader, so the
  app shows its "graphics acceleration is off" gate and the script clicks "Enter anyway". It also drives an emulated
  Pixel 7 with CDP touch events (thumb-stick walk/run, drag, pinch, tap). Look at the screenshots in `.smoke/`.
  It also rides the scooty. Without a GPU the app uses a lighter setup; add `?quality=2` to see the full look.
  SwiftShader runs at a few fps, so wait on state (`window.__poc()`), not on fixed sleeps.
- In `npm run dev`, `window.__app` exposes the App for debugging (camera, player, follow rig).
- The player's own vehicle is `Traffic.mine` (`own`: never joins the traffic), chosen from `Traffic.garage` / `src/data/garage.ts`. Ask `twoWheels(kind)`, never compare kinds.
  Model names are plain lettering; never draw makers' logos. Looks are in `src/data/outfits.ts`; `Human.wear` hangs things on the head.
- `scripts/map/coverage.json` sets what is built (centre + IT corridors), `campuses.json` the IT parks. `world/metro.ts` runs trains only
  on lines marked `open`; `build-map.py` decides that from the map, plus `YELLOW_END`. Update it as Phase 2 opens.
- Famous buildings: outlines in `scripts/map/sites.json`, models in `world/towers.ts` (look at photos of the real thing; build from its exact outline).
  Real shop names: `signs.json` + `signboards.ts`. Bus stops: `busstops.json` + `busstops.ts`; buses call at them (`Traffic.call`, `summon`).
- Areas are done one at a time, from evidence: `docs/areas/` (method at the foot of `ekkatuthangal.md`), `scripts/map/places.py`. Never show a brand somewhere the data doesn't put it.
  `world/shopfronts.ts` = open shops (trade in `trades.ts`: opening hours, goods, keeper scenes in `hangouts.ts`), `world/worship.ts` = temples, churches, mosques, petrol stations.
- Two-wheelers are Blender models from `scripts/vehicles/build_bikes.py` (measured from photos), packed by `pack.mjs`, loaded by `entities/bikes.ts`.
- Airport: layout in `airport.json` (from `scripts/map/transit.py`), `world/airport.ts` (surfaces, bays, timetable, tour), `world/terminal.ts` (terminals, hall, boards), `entities/planes.ts` (airliners).
  Buses carry real numbers: `busroutes.json`, `world/busroutes.ts`, `Vehicle.route`. Suburban lines are `MetroLine.ground` in `world/metro.ts`; roads crossing them wait (`Traffic.barrier`).
  Announcements: `core/voice.ts` (`SAY` has the words; always captioned). Greetings: `entities/greet.ts`, poses in `gestures.ts`, `Human.regard/nod/vanakkam/wave`.
- Above the ground one stands on `floors` (`world/floors.ts`); `Colliders.resolve` takes the height of the feet. `App.aboard` = passenger on a bus or
  train, `App.flight` = sky view, `Lift` = people on the back seat.
- `Traffic.update` runs after the player has moved, or vehicles lag a frame behind their riders. Things worn on the head are fitted in the rest pose.
- Steps: `STRIDE`/`PACE` in `humans.ts` (per sex) come from build_cast.py's output. Aim for about 115 steps a minute walking and 170 running.
- The city is the real Chennai at 1:1, streamed from `public/map/` (OpenStreetMap/Overture, ODbL: keep the credit
  visible on the map and in About). Rebuild with `scripts/map/build-map.py`; never hand-edit the files. Things that move ask
  `terrain` for height and access, `Streets` for roads, `Colliders` for walls; nothing may assume a grid of blocks.
- World conventions: metres from the Kapaleeshwarar temple; +X east (towards the sea), +Z south; characters face +Z at rotation 0. Traffic drives on the left.
- People: `HumanLibrary` loads/clones models; `Human.update(dt, speed)` blends idle/walk/run and advances steps by
  distance. The roughness texture is a dye mask (R first cloth, G second, B skin). `Human.mood` is what someone standing does (Talk, Sit, Drink …). `Human.pose` runs after the clips; `seat.ts` uses it
  with IK to seat people on vehicles. Never share a skeleton between meshes unless their bind matrices match.
- Rendering: linear HDR into `core/post.ts`, which owns tone mapping. New materials go through `createMaterials`;
  `surfaced()` needs geometry in world space. Smooth everything with `damp`/`exp`, never a fixed lerp per frame.
- Light: `core/daylight.ts` owns sun, sky, haze, exposure and weather for any hour; `core/night.ts` holds the uniforms materials read (lit windows,
  lamps, wet ground, satellite ground colour). Never set lights, fog or exposure elsewhere. Lamp light on the ground is `LampMap`, not real lights.
- Heights, trees, roof and ground colours are measured (`scripts/map/satellite.py`). Facades are layers of a texture array (`FACADE`), picked by
  vertex alpha; `OPENINGS` in the worker must match where `facadeArray` paints the windows. House paints: `PAINTS` in `pack.ts`, mostly whites and creams.
- Trees are of kinds that grow here, by place (`planted` in the worker, `SPECIES` in `nature.ts`): never a palm on a street, only in compounds and at the beach.
- Street furniture: `PROP` in `propkinds.ts`, placed by the worker, built in `streetlife.ts`; `Hangouts` puts people around it. Lanes have no footpaths.
- `Vehicle.parked` stands at the kerb and may be borrowed; `driven` says someone is at the wheel.
- Traffic: vehicles are instanced per kind (`Fleet`), near ones are added first because only they cast shadows. A vehicle
  with `free` set has left its lane (driven or abandoned): `Drive` owns its pose, `Traffic.strays()` makes others avoid it.
  Build close-up detail from `entities/parts.ts`; lettering goes on the decal sheet in `materials.ts` (plates use code 00).
- White vertices (1,1,1) mark eyes; `Human.eyes` and the wet shine need them. Skin should read as South Indian: tones are `TONES` in `build_cast.py`.
- UI: glass panels, one accent colour, no all-caps. `body.touch` switches to the phone layout; check both.
- Avoid coplanar faces (z-fighting flicker): offset overlapping boxes by a couple of cm or stop them short at corners.
  The sun's shadow camera is snapped to its texel grid; keep that when changing lights.
- Tile geometry is made in `tiles.worker.ts` (no DOM, no materials there); landmarks and vehicles go through `MeshBuilder`
  (merged per material, vertex colours). Facades use 4-bay textures whose alpha is a paint mask (wall takes the vertex colour,
  windows keep theirs). Leaves/fronds are alpha-tested cards with a two-sided normal patch, wind sway and a dithered
  fade near the camera; keep vertex counts in mind (a street view is ~1.5M triangles with shadows). Every solid thing the player
  can bump into needs a `colliders.add*` call with a height (the camera uses heights to stay out of buildings).
- `src/data/people.ts` is sample data. Never add real people's details without their consent.
- Reference sites: use the `reverse-engineer` skill. Never commit third-party assets, code or screenshots.
