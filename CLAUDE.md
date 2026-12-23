# People of Chennai: notes for Claude

- Stack: Three.js + TypeScript (strict) + Vite. No frameworks. Buildings are dressed procedurally with CC0 scanned surfaces
  (`public/textures/`, `scripts/build-surfaces.py`); people are MakeHuman (CC0) with CMU and 100STYLE motion (CC BY 4.0: keep
  both credits in the About box), built by `scripts/people/`.
  Only add third-party assets with a verified licence (CC0 preferred) and record them in `CREDITS.md`.
- Verify every change with `npm run build && npm run smoke`. Smoke uses headless Chromium with SwiftShader, so the
  app shows its "graphics acceleration is off" gate and the script clicks "Enter anyway". It also drives an emulated
  Pixel 7 with CDP touch events (thumb-stick walk/run, drag, pinch, tap). Look at the screenshots in `.smoke/`.
  It also rides the scooty. Without a GPU the app uses a lighter setup; add `?quality=2` to see the full look.
  SwiftShader runs at a few fps, so wait on state (`window.__poc()`), not on fixed sleeps.
- In `npm run dev`, `window.__app` exposes the App for debugging (camera, player, follow rig).
- The player's own scooty is `Traffic.scooty` (`own`: never joins the traffic). Looks are in `src/data/outfits.ts`; `Human.wear` hangs things on the head.
- Gaits are made left/right even in `mocap.py` (`even`), or a short loop repeats any difference as a limp.
- `scripts/map/coverage.json` sets what is built (centre + IT corridors), `campuses.json` the IT parks. `world/metro.ts` runs trains only
  on lines marked `open`; `build-map.py` decides that from the map, plus `YELLOW_END`. Update it as Phase 2 opens.
- Famous buildings: outlines in `scripts/map/sites.json`, models in `world/towers.ts` (look at photos of the real thing; build from its exact outline).
  Real shop names: `signs.json` + `signboards.ts`. Bus stops: `busstops.json` + `busstops.ts`; buses call at them (`Traffic.call`, `summon`).
- Above the ground one stands on `floors` (`world/floors.ts`); `Colliders.resolve` takes the height of the feet. `App.aboard` = passenger on a bus or
  train, `App.flight` = sky view, `Lift` = people on the back seat.
- `Traffic.update` runs after the player has moved, or vehicles lag a frame behind their riders. Things worn on the head are fitted in the rest pose.
- Steps: `STRIDE`/`PACE` in `humans.ts` come from build_people.py's output. Aim for about 115 steps a minute walking and 170 running.
- The city is the real Chennai at 1:1, streamed from `public/map/` (OpenStreetMap/Overture, ODbL: keep the credit
  visible on the map and in About). Rebuild with `scripts/map/build-map.py`; never hand-edit the files. Things that move ask
  `terrain` for height and access, `Streets` for roads, `Colliders` for walls; nothing may assume a grid of blocks.
- World conventions: metres from the Kapaleeshwarar temple; +X east (towards the sea), +Z south; characters face +Z at rotation 0. Traffic drives on the left.
- People: `HumanLibrary` loads/clones models; `Human.update(dt, speed)` blends idle/walk/run and advances steps by
  distance. Vertex colours are dye masks (R top, G bottom, B skin). `Human.pose` runs after the clips; `seat.ts` uses it
  with IK to seat people on vehicles. Never share a skeleton between meshes unless their bind matrices match.
- Rendering: linear HDR into `core/post.ts`, which owns tone mapping. New materials go through `createMaterials`;
  `surfaced()` needs geometry in world space. Smooth everything with `damp`/`exp`, never a fixed lerp per frame.
- Light: `core/daylight.ts` owns sun, sky, haze, exposure and weather for any hour; `core/night.ts` holds the uniforms materials read (lit windows,
  lamps, wet ground, satellite ground colour). Never set lights, fog or exposure elsewhere. Lamp light on the ground is `LampMap`, not real lights.
- Heights, trees, roof and ground colours are measured (`scripts/map/satellite.py`). Facades are layers of a texture array (`FACADE`), picked by
  vertex alpha; `OPENINGS` in the worker must match where `facadeArray` paints the windows. House paints: `PAINTS` in `pack.ts`, mostly whites and creams.
- `Vehicle.parked` stands at the kerb and may be borrowed; `driven` says someone is at the wheel.
- Traffic: vehicles are instanced per kind (`Fleet`), near ones are added first because only they cast shadows. A vehicle
  with `free` set has left its lane (driven or abandoned): `Drive` owns its pose, `Traffic.strays()` makes others avoid it.
  Build close-up detail from `entities/parts.ts`; lettering goes on the decal sheet in `materials.ts` (plates use code 00).
- MakeHuman's eye model has a cornea layer that must stay removed, or eyes render black. Vertex colour (1,1,1) marks eyes.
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
