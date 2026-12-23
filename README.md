# People of Chennai

The real Chennai in 3D, in the browser, at true scale: the old city from Fort St. George to Besant Nagar, and the IT
corridors out to Siruseri, Porur, Ambattur, Avadi and Kattankulathur, joined by their real roads. Streets, 378,000 building outlines, metro lines, rivers, parks and the coastline come from
OpenStreetMap and Overture Maps; some thirty landmarks stand on their real footprints as our own models. Walk, ride or
drive anywhere, and meet the designers, developers and makers who build the city.

Inspired by [People of Bengaluru](https://peopleofbengaluru.com). See
[`docs/reference/peopleofbengaluru.com.md`](docs/reference/peopleofbengaluru.com.md)
for what we learnt from it and how each idea maps to our own version. Lighting, motion and
riding took cues from BikeNYC ([notes](docs/reference/bikenyc.netlify.app.md)); vehicle detail and driving from
VICE '86 ([notes](docs/reference/heat.pplx.app.md)).

> All profiles in `src/data/people.ts` are **sample data** (invented names,
> companies and placeholder links) until real people opt in.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build to dist/
npm run smoke      # after build: headless browser walks the city and meets someone
```

Controls: **WASD / arrows** walk, **Shift** run, **drag** to look, **wheel** to
zoom, **click** the ground to walk there, **click a person** or press **E** near
them to open their card, **Esc** to close. The "Met" chip (top right) lists
everyone and can take you to them.

**Riding and driving:** your scooty waits beside you and comes along when you travel. Stand beside it, or any auto,
scooter, car or bus in the traffic, and press **F** to take it (a stranger will have something to say). **W** goes, **S** brakes and reverses, **A/D** steer, **Space** is the
handbrake, **H** sounds the horn, **V** switches between chase and driver's views, and
**F** gets out. On touch screens use the buttons and the thumb-stick: up to go, sideways to steer, back to brake.

**Your own ride:** the shirt button also holds your garage: Activa, Dio, Splendor, Swift or Innova.

**Lifts:** stop beside someone on the scooty and press **R** to offer a ride; they say where they are going.

**Bus and metro:** wait at any bus stop and a bus comes; **F** gets on, **F** again gets off at the next stop. Elevated metro stations
can be walked into: stairs from the pavement, ticket hall, platforms; **F** boards a train that has stopped. At underground
stations **F** at the entrance takes the next train.

**Sky view:** **C** (or the paper plane) rises above the city; the same keys fly, **F** lands.

**Time and weather:** **T** (or the sun button). Any hour of the day with the sun where it really stands over Chennai; clear,
haze, rain, storm, or the live weather.

**Map:** **M** (or tap the small map) opens the city map. Click anywhere for directions by
road, pick a famous place, IT park or metro station to go straight there, or a person to visit them. Metro lines being
built are dashed.

**Your look:** the shirt button (top left) changes clothes.

On phones and tablets: put your left thumb anywhere in the bottom-left corner
and a **thumb-stick** appears under it. Push a little to stroll, further to walk,
all the way to the rim to **run**. **Drag** anywhere else to look, **pinch** to
zoom, **tap** the ground to walk there or a person to meet them, and tap the
**"Say vanakkam"** button when you're next to someone.

## How it's built

Plain [Three.js](https://threejs.org) + TypeScript + Vite. `public/map/` holds the city as compact tiles (38 MB in all;
a visitor downloads only what is near). As you move, a web worker turns tiles into geometry: painted walls and roofs out
to about 1.2 km, and shops, balconies, sunshades, water tanks, kerbs, markings, lamps and trees within about 200 m.
Building heights, trees and the colour of roofs and ground are read from satellite data (`scripts/map/satellite.py`); facades are invented, in the styles and paints one sees on Chennai streets. Shop names come from OpenStreetMap where they are
mapped (4,800 of them), and for areas worked through one by one also from Overture's places; other shops only show their trade.
Shops near you are open rooms with goods and keepers, and close at night (`world/shopfronts.ts`); temples, churches, mosques and petrol
stations stand on their real plots (`world/worship.ts`). What is real in an area and what is not is written down in `docs/areas/`.

Window, sign and railing textures are painted on canvases at load; walls, roads, sand, grass, bark and leaves
use CC0 scans laid over the geometry in world space (`world/surfaces.ts`).

Light comes from one sun and a photographed sky. `core/post.ts` finishes each frame (contact shading, bloom, speed
blur, film curve), and its `Pacer` lowers resolution, then effects, when a device can't keep up. Add `?quality=0`,
`1` or `2` to the address to fix the level.

People are photographed avatars from Microsoft's Rocketbox library, toned and dressed for Chennai, moved by recorded human motion; idle, walk and run blend by speed, and steps advance
with distance so feet don't slide. Traffic follows a car-following model with signals. See [CREDITS.md](CREDITS.md).

```
src/
  main.ts, app.ts          bootstrap; loader stages, intro → play, interaction
  config.ts                world grid, palette, seed
  core/                    seeded RNG, input + third-person camera, GPU check, post-processing + frame pacing, sound
  world/
    geo.ts                 map frame (metres from the Kapaleeshwarar temple), latitude/longitude, neighbourhoods
    streets.ts             street network: nearest road, routes
    pack.ts                tile file format
    tiles.worker.ts        tiles to geometry, off the main thread
    tiles.ts               streaming around the viewer; what is underfoot
    metro.ts               viaducts, walkable stations and trains to ride; lines being built have no trains
    towers.ts              famous modern buildings on their exact outlines (TIDEL, Olympia, Ambit, WTC, DLF, TCS, Vel Tech)
    signboards.ts          real shop names; busstops.ts  real bus stops; floors.ts  surfaces above the ground
    greenery.ts            instanced trees, palms and street lights
    nature.ts              tree species and palms
    landmarks.ts           gopuram, lighthouse, basilica, Ripon, High Court, Central, stadium, Napier Bridge…
    environment.ts         photo sky, sun + image-based light, haze, sea
    surfaces.ts            scanned surfaces projected in world space
    signals.ts             traffic signals
    builder.ts             MeshBuilder: merges primitives per material
    materials.ts           material list, canvas textures (facades, shops, signs, rails, fronds)
                           and the facade/foliage shader tweaks
    colliders.ts           solid outlines in a hash grid
    terrain.ts             ground height and where one can go, for anything that moves
  entities/                humans, player, NPCs, pedestrians, shades, lift, seat + ik (posing riders),
                           parts (lamps, mirrors, plates…), vehicles (models), traffic (other
                           drivers), drive (you at the wheel), evicted (whose it was), cows
  data/people.ts           Person schema + sample profiles
  data/outfits.ts          looks the player can choose
  ui/ui.ts                 hero, loader, HUD, profile card, directory
  ui/map.ts                minimap, full map, street names, directions
  ui/joystick.ts           floating thumb-stick for touch screens
```

### Rebuilding the map

```bash
pip install overturemaps pyarrow shapely numpy mapbox_earcut rasterio pillow
for t in building segment water land land_use infrastructure; do
  overturemaps download --bbox=80.020,12.790,80.300,13.200 -f geoparquet --type=$t -o data/$t.parquet
done
python scripts/map/extract-osm.py tamil_nadu-latest.osm.pbf data   # shop names, places of worship, bus stops
python scripts/map/extract-transit.py tamil_nadu-latest.osm.pbf data   # bus and train routes, the airport
python scripts/map/satellite.py data heights && python scripts/map/satellite.py data trees && python scripts/map/satellite.py data colour
python scripts/map/build-map.py data public/map
```

`scripts/map/coverage.json` says which parts of the city are built, `campuses.json` lists the IT parks and junctions.
To add a landmark, give it a place in `scripts/map/landmarks.json` and a model in `src/world/landmarks.ts`. The map files
stay under the ODbL and the OpenStreetMap credit must stay visible.

### Rebuilding the people

`public/models/people/` holds nineteen people (about 11 MB with their motion), each with a near and a far mesh; men share one file of motion,
women another. You only need this to change them:

1. Python with `bpy`, `numpy` and `pillow`, and a clone of [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) (several GB; a
   sparse checkout of the avatars named in `CAST` and the motions named in `MOTION` is enough).
2. `python scripts/people/build_cast.py <rocketbox>/Assets <work> people`, the same with `motion` and with `animals`.
3. `node scripts/people/optimise.mjs <work>/glb` and `node scripts/people/optimise.mjs <work>/animals public/models/animals`.

Leaves: `python scripts/build-leaves.py`. Textures: `python scripts/build-surfaces.py <ambientCG folders> <sky.hdr> public/textures`.

### Adding a person

Append to `PEOPLE` in `src/data/people.ts`. `look.model` picks an outfit
(`m-tee`, `m-veshti`, `w-saree`, `w-kurti`, … see `MODELS` in `src/entities/humans.ts`) with optional `top` and `bottom` cloth dyes and a `skin` tone. `spot` is a real
latitude and longitude with the name of the place; they stand on the nearest free ground.

## Claude Code skill

`.claude/skills/reverse-engineer/` holds a project skill for studying a
reference site and turning it into an original spec. Its capture script
(`scripts/capture.mjs`) records metadata, fonts, colours, a network/asset
manifest and screenshots with headless WebGL. Raw captures are git-ignored;
only the written spec is committed.

## Roadmap

- Real profiles from a backend (the schema mirrors a typical `profiles` table)
- Rooms behind shop windows
- Names of public buildings; flyovers above ground level
