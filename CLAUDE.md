# People of Chennai: notes for Claude

- Stack: Three.js + TypeScript (strict) + Vite. No frameworks, no model files: geometry is procedural.
- Verify every change with `npm run build && npm run smoke`. Smoke uses headless Chromium with SwiftShader, so the
  app shows its "graphics acceleration is off" gate and the script clicks "Enter anyway". Look at the screenshots in `.smoke/`.
- In `npm run dev`, `window.__app` exposes the App for debugging (camera, player, follow rig).
- World conventions: metres; +X east (towards the sea), +Z south; characters face +Z at rotation 0. Traffic drives on the left.
- Static geometry goes through `MeshBuilder` (merged per material, vertex colours). Every solid thing the player
  can bump into needs a `colliders.add*` call with a height (the camera uses heights to stay out of buildings).
- `src/data/people.ts` is sample data. Never add real people's details without their consent.
- Reference sites: use the `reverse-engineer` skill. Never commit third-party assets, code or screenshots.
