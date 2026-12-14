# People of Chennai: notes for Claude

- Stack: Three.js + TypeScript (strict) + Vite. No frameworks. The city is procedural; people are CC0 rigged GLBs
  (Quaternius) in `public/models/people/`, rebuilt from the source packs with `scripts/build-characters.mjs`.
  Only add third-party assets with a verified licence (CC0 preferred) and record them in `CREDITS.md`.
- Verify every change with `npm run build && npm run smoke`. Smoke uses headless Chromium with SwiftShader, so the
  app shows its "graphics acceleration is off" gate and the script clicks "Enter anyway". It also drives an emulated
  Pixel 7 with CDP touch events (thumb-stick walk/run, drag, pinch, tap). Look at the screenshots in `.smoke/`.
  SwiftShader runs at ~2 fps, so wait on state (`window.__poc()`), not on fixed sleeps.
- In `npm run dev`, `window.__app` exposes the App for debugging (camera, player, follow rig).
- World conventions: metres; +X east (towards the sea), +Z south; characters face +Z at rotation 0. Traffic drives on the left.
- People: `HumanLibrary` loads/clones models, `Human` plays Idle/Walk/Run/Wave with crossfades and scales clip
  speed to ground speed so feet don't slide. Material names drive skin/hair tints.
- Avoid coplanar faces (z-fighting flicker): offset overlapping boxes by a couple of cm or stop them short at corners.
  The sun's shadow camera is snapped to its texel grid; keep that when changing lights.
- Static geometry goes through `MeshBuilder` (merged per material, vertex colours; city blocks are flushed in 2x2-block
  chunks for culling). Facades use a 4-bay texture atlas whose alpha is a paint mask (wall takes the vertex colour,
  windows keep theirs). Leaves/fronds are alpha-tested cards with a two-sided normal patch, wind sway and a dithered
  fade near the camera; keep vertex counts in mind (the whole city is ~1.4M vertices). Every solid thing the player
  can bump into needs a `colliders.add*` call with a height (the camera uses heights to stay out of buildings).
- `src/data/people.ts` is sample data. Never add real people's details without their consent.
- Reference sites: use the `reverse-engineer` skill. Never commit third-party assets, code or screenshots.
