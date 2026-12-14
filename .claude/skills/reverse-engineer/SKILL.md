---
name: reverse-engineer
description: Reverse-engineer a reference website (layout, typography, palette, 3D/WebGL scene, interactions, asset pipeline, data model) into a written spec, then translate it into an ORIGINAL implementation for this repo. Use when the user says "inspired by <url>", "like <site>", "reverse engineer", "study how <site> does X", or hands over a reference URL for the People of Chennai city.
---

# Reverse-engineer a reference site

Goal: learn *how* a reference experience works and *why* it feels the way it
does, then build our own version. We copy patterns, never property.

## Guardrails (read first)

- **Never copy** the reference's code bundles, 3D models, textures, logos,
  illustrations, copy, fonts files or brand name into this repo. Record them as
  observations only ("uses ~25 GLB vehicles, Draco-less, cache-busted `?v=`"). When we need
  assets of our own, use openly licensed ones (CC0 preferred), verify the licence at the
  source, and record them in `CREDITS.md`.
- **Never commit** reference screenshots or downloaded assets. They live in the
  scratchpad or `docs/reference/<host>/raw/` (git-ignored).
- **Real people:** the reference may show real names and profiles. Do not copy
  them; our data comes from people who opt in to *our* site.
- Don't hammer the site: one capture run, no crawling, respect robots.txt.
- Don't hit the reference's private APIs (Supabase, analytics, etc.) — only
  note the shape of what the page requested on its own.

## Workflow

1. **Capture** — run the bundled script (Playwright + SwiftShader so WebGL
   renders headless):

   ```bash
   node .claude/skills/reverse-engineer/scripts/capture.mjs <url> [outDir]
   # default outDir: docs/reference/<host>/raw  (git-ignored)
   ```

   It writes `capture.json` (meta/OG tags, JSON-LD, computed fonts and colours,
   visible text over time, network manifest grouped by type, WebGL renderer
   info) and `00-landing.png`, `01-loaded.png`, `02-interact.png`.
   It auto-clicks common "enter anyway / start / explore" gates.

2. **Look** — open each screenshot with the Read tool. Note: camera angle,
   art style (flat / toon / PBR), fog and sky, UI chrome placement, motion.

3. **Decompose** into the spec, using `template.md` in this folder. Fill every
   section; mark guesses as *(inferred)*. Key questions:
   - Stack: framework (look for `/_next/`, `/assets/index-*.js`, `three`
     strings), renderer (WebGL/WebGPU), physics, nav mesh (`*-nav.bin`)?
   - Scene: world size, districts, landmarks, props, ambient life (traffic,
     animals), day/night, post-processing.
   - Interaction: movement scheme, camera rig, how you "meet" content
     (proximity, click, labels), panels, deep links.
   - Loading: staged progress copy, what loads lazily vs up front.
   - Data: entity schema from request query strings (field names only).
   - UX details worth matching: hardware-acceleration warning, mobile handling,
     share/OG image, accessibility.

4. **Translate** — for each observed pattern write a row in the spec's
   "Our take" table: *reference pattern → our original Chennai version →
   file/module that owns it*. Localise deliberately (landmarks, vehicles,
   palette, copy, food, language). Prefer procedural geometry over assets until
   we commission our own models.

5. **Save** the spec to `docs/reference/<host>.md` (committed), then
   implement against it. Re-run step 1 only when the reference changes.

## Output checklist

- [ ] `docs/reference/<host>.md` filled from `template.md`
- [ ] No third-party assets or screenshots staged (`git status` check)
- [ ] "Our take" table maps every adopted pattern to a module in `src/`
