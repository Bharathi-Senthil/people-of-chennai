# People of Chennai: notes for Claude

- Stack: Three.js + TypeScript (strict) + Vite. No frameworks. The city is procedural; people are CC0 rigged GLBs
  (Quaternius) in `public/models/people/`, rebuilt from the source packs with `scripts/build-characters.mjs`.
  Only add third-party assets with a verified licence (CC0 preferred) and record them in `CREDITS.md`.
- Verify every change with `npm run build && npm run smoke`. Smoke uses headless Chromium with SwiftShader, so the
  app shows its "graphics acceleration is off" gate and the script clicks "Enter anyway". Look at the screenshots in `.smoke/`.
- In `npm run dev`, `window.__app` exposes the App for debugging (camera, player, follow rig).
- World conventions: metres; +X east (towards the sea), +Z south; characters face +Z at rotation 0. Traffic drives on the left.
- People: `HumanLibrary` loads/clones models, `Human` plays Idle/Walk/Run/Wave with crossfades and scales clip
  speed to ground speed so feet don't slide. Material names drive skin/hair tints.
- Avoid coplanar faces (z-fighting flicker): offset overlapping boxes by a couple of cm or stop them short at corners.
  The sun's shadow camera is snapped to its texel grid; keep that when changing lights.
- Static geometry goes through `MeshBuilder` (merged per material, vertex colours). Every solid thing the player
  can bump into needs a `colliders.add*` call with a height (the camera uses heights to stay out of buildings).
- `src/data/people.ts` is sample data. Never add real people's details without their consent.
- Reference sites: use the `reverse-engineer` skill. Never commit third-party assets, code or screenshots.
