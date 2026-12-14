# People of Chennai

A stylised, walkable 3D Chennai in the browser. Stroll from the Mylapore temple
to Marina Beach and meet the designers, developers and makers who build the
city: walk up to someone, read what they're working on, and say vanakkam.

Inspired by [People of Bengaluru](https://peopleofbengaluru.com). See
[`docs/reference/peopleofbengaluru.com.md`](docs/reference/peopleofbengaluru.com.md)
for what we learnt from it and how each idea maps to our own version.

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

## How it's built

Plain [Three.js](https://threejs.org) + TypeScript + Vite. The city is
generated procedurally from a seed and merged into a handful of draw calls.
People are rigged, animated low-poly humans (CC0, by Quaternius; see
[CREDITS.md](CREDITS.md)) that idle, walk, run and wave, with clip speed matched
to movement speed. Pedestrians stroll the sidewalks and the beach.

```
src/
  main.ts, app.ts          bootstrap; loader stages, intro → play, interaction
  config.ts                world grid, palette, seed
  core/                    seeded RNG, input + third-person camera, GPU check
  world/
    city.ts                roads, blocks, buildings, parks, beach, skyline
    landmarks.ts           gopuram + temple, temple tank, lighthouse, kaapi stall
    environment.ts         sky dome, sun/hemisphere light, animated sea
    builder.ts             MeshBuilder: merges primitives per material
    materials.ts           canvas textures: windows, glass, temple stripes, kerbs
    districts.ts           Mylapore / T. Nagar / OMR / Beach Road, ground height
    colliders.ts, spots.ts walkable-space rects; where people stand
  entities/                humans (rigged GLB people), player, NPCs, pedestrians, traffic, cows
  data/people.ts           Person schema + sample profiles
  ui/ui.ts                 hero, loader, HUD, profile card, directory
```

### People models

`public/models/people/` holds one GLB per outfit (mesh + skin) and one shared
animation GLB per body type (`m-anims.glb`, `w-anims.glb`), about 2.6 MB in all.
To rebuild them, download the glTF "Individual Characters" from the Quaternius
packs into `<dir>/m/` and `<dir>/w/`, then run
`node scripts/build-characters.mjs <dir>`.

### Adding a person

Append to `PEOPLE` in `src/data/people.ts`. `look.model` picks an outfit
(`m-casual`, `m-hoodie`, `m-suit`, `w-formal`, …) with optional `skin`, `hair`
and per-material `tint`. `spot` is either a sidewalk spot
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
- Touch joystick for phones (tap-to-walk works today)
- More districts: Besant Nagar, Adyar, Central; metro line on a viaduct
- Day/night cycle with lit windows; Margazhi kolams on doorsteps
