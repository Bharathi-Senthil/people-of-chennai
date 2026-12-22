# People of Chennai

A 3D Chennai to walk, cycle and drive through in the browser. Stroll from the Mylapore temple
to Marina Beach and meet the designers, developers and makers who build the
city: walk up to someone, read what they're working on, and say vanakkam.

Inspired by [People of Bengaluru](https://peopleofbengaluru.com). See
[`docs/reference/peopleofbengaluru.com.md`](docs/reference/peopleofbengaluru.com.md)
for what we learnt from it and how each idea maps to our own version. Lighting, motion and
the bicycle took cues from BikeNYC ([notes](docs/reference/bikenyc.netlify.app.md)); vehicle detail and driving from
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

**Driving and cycling:** stand beside the bicycle, or any auto, scooter, car or bus in the traffic, and press **F** to
take it (its driver will have something to say). **W** goes, **S** brakes and reverses, **A/D** steer, **Space** is the
handbrake, **Shift** sprints on the cycle, **H** sounds the horn, **V** switches between chase and driver's views, and
**F** gets out. On touch screens use the buttons and the thumb-stick: up to go, sideways to steer, back to brake.

**Map:** **M** (or tap the small map) opens the city map. Click a place for directions, or a person to visit them.

On phones and tablets: put your left thumb anywhere in the bottom-left corner
and a **thumb-stick** appears under it. Push a little to stroll, further to walk,
all the way to the rim to **run**. **Drag** anywhere else to look, **pinch** to
zoom, **tap** the ground to walk there or a person to meet them, and tap the
**"Say vanakkam"** button when you're next to someone.

## How it's built

Plain [Three.js](https://threejs.org) + TypeScript + Vite. The city is
generated procedurally from a seed and merged per material in 2×2-block chunks
(so the camera and the sun's shadow pass can cull what they don't see).
Buildings are painted-plaster walk-ups with grilled windows, sunshades,
balconies (railings, washing, pot plants), shops with signboards and awnings,
AC units and rooftop water tanks; OMR has glass towers with fins. Trees are
rain trees, neem, gulmohar and konrai built from leaf cards, plus coconut palms.
Window, sign and railing textures are painted on canvases at load; walls, roads, sand, grass, bark and leaves
use CC0 scans laid over the geometry in world space (`world/surfaces.ts`).

Light comes from one sun and a photographed sky. `core/post.ts` finishes each frame (contact shading, bloom, speed
blur, film curve), and its `Pacer` lowers resolution, then effects, when a device can't keep up. Add `?quality=0`,
`1` or `2` to the address to fix the level.

People are MakeHuman bodies moved by recorded human motion; idle, walk and run blend by speed, and steps advance
with distance so feet don't slide. Traffic follows a car-following model with signals. See [CREDITS.md](CREDITS.md).

```
src/
  main.ts, app.ts          bootstrap; loader stages, intro → play, interaction
  config.ts                world grid, palette, seed
  core/                    seeded RNG, input + third-person camera, GPU check, post-processing + frame pacing, sound
  world/
    city.ts                roads, blocks, parks, street furniture, beach, skyline
    buildings.ts           walk-up houses (balconies, shops, terraces) and glass towers
    nature.ts              street-tree species, palms, shrubs, benches
    landmarks.ts           gopuram + temple, temple tank, lighthouse, kaapi stall
    environment.ts         photo sky, sun + image-based light, haze, sea
    surfaces.ts            scanned surfaces projected in world space
    signals.ts             traffic signals
    builder.ts             MeshBuilder: merges primitives per material
    materials.ts           material list, canvas textures (facades, shops, signs, rails, fronds)
                           and the facade/foliage shader tweaks
    districts.ts           Mylapore / T. Nagar / OMR / Beach Road, ground height
    colliders.ts, spots.ts walkable-space rects; where people stand
  entities/                humans, player, NPCs, pedestrians, bicycle, seat + ik (posing riders),
                           parts (lamps, mirrors, plates…), vehicles (models), traffic (other
                           drivers), drive (you at the wheel), evicted (whose it was), cows
  data/people.ts           Person schema + sample profiles
  ui/ui.ts                 hero, loader, HUD, profile card, directory
  ui/map.ts                minimap, full map, street names, directions
  ui/joystick.ts           floating thumb-stick for touch screens
```

### Rebuilding the people

`public/models/people/` holds nine people (about 7.4 MB), each with a near mesh, a far mesh and six clips. You only
need this to change them:

1. Python with `bpy`, `numpy` and `pillow`; the [MPFB](https://static.makehumancommunity.org/mpfb.html) extension
   installed as `bl_ext.user_default.mpfb`.
2. A work folder with `mhdata/` (the unpacked `makehuman_system_assets_cc0.zip`) and `bvh/` (100STYLE recordings).
3. `python scripts/people/build_people.py <work> <raw>` then `node scripts/people/optimise.mjs <raw>`.

Textures: `python scripts/build-surfaces.py <ambientCG folders> <sky.hdr> public/textures`.

### Adding a person

Append to `PEOPLE` in `src/data/people.ts`. `look.model` picks an outfit
(`m-tee`, `m-veshti`, `w-saree`, `w-kurti`, …) with optional `top` and `bottom` cloth dyes and a `skin` tone. `spot` is either a sidewalk spot
`{ block: [bx, bz], side: 'n'|'s'|'e'|'w', t: 0..1 }` (blocks are a 7×7 grid,
west→east, north→south) or an exact `{ at: [x, z], facing }`.

## Claude Code skill

`.claude/skills/reverse-engineer/` holds a project skill for studying a
reference site and turning it into an original spec. Its capture script
(`scripts/capture.mjs`) records metadata, fonts, colours, a network/asset
manifest and screenshots with headless WebGL. Raw captures are git-ignored;
only the written spec is committed.

## Roadmap

- Real profiles from a backend (the schema mirrors a typical `profiles` table)
- Footstep audio per surface (road, sand, grass), ambient sea and traffic sound
- Rooms behind shop windows
- More districts: Besant Nagar, Adyar, Central; metro line on a viaduct
- Day/night cycle with lit windows; Margazhi kolams on doorsteps
