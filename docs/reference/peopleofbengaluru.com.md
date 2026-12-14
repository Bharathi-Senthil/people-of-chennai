# Reference: People of Bengaluru (https://peopleofbengaluru.com)

Captured: 2026-12-14 · Tool: `.claude/skills/reverse-engineer/scripts/capture.mjs`
Raw capture (screenshots, `capture.json`) is in `docs/reference/peopleofbengaluru.com/raw/` and is git-ignored.

## One-line pitch
A stylised low-poly 3D Bengaluru (Koramangala, HSR Layout) you walk through in the browser; every character
standing in the streets is a real designer or builder, and you can walk up to them, read what they're building and say hi.

## Stack
| Layer | Observation | Evidence |
|---|---|---|
| Framework | Next.js (App Router, Turbopack build) | `/_next/static/immutable/chunks/turbopack-*.js` |
| 3D | WebGL canvas, full-viewport. GLB models per vehicle/character, custom binary blobs for the city | `models/kora/*.glb`, `kora-map.bin`, `kora-far.bin`, `kora-nav.bin` |
| Navigation | Precomputed nav data (`*-nav.bin`), likely a navmesh or walk grid | file name |
| Data/backend | Supabase REST: `profiles`, `app_settings` (an application fee), `game_scores` (mini-game leaderboard) | fetch requests |
| Audio | Footstep samples per surface: concrete / grass / wood, 5 variants each (`.m4a`) | network |
| Analytics | Google Analytics 4 | gtag requests |

## Visual language
- Palette: UI ink `#1C1F2B` (also `theme-color`), cream text `#FFF6E5`, amber accent `#FFB020`, green `#3DDC84` for "open to work".
- Typography: Barlow Condensed (heavy italic, all caps) for display; Barlow for body.
- Art style: flat-shaded, low-poly, soft toon-like lighting, chunky cluster-of-blobs tree canopies, pastel buildings with
  black rooftop water tanks, balconies with railings and plant pots.
- Atmosphere: strong warm haze/fog, beige sky gradient fading to blue at the top; distant city as low-detail silhouettes (`kora-far.bin`).
- UI chrome: skewed (parallelogram) panels with hard drop shadows, e.g. TERMS/PRIVACY pill top-left, amber CTA button.

## Scene
- World: two neighbourhoods; roads with dashed lanes, kerbs painted black and yellow, a flyover (metro line), a roundabout park.
- Landmarks: real brands as signage (cafes, fast food, outdoor gear) via SVG/PNG logos.
- Ambient life: ~10 vehicle types (hatchbacks, sedan, SUV, auto-rickshaws, scooters, motorbikes, tanker, lorry, cycles,
  two city bus liveries) with separate rider/driver models; stray dog and cow.
- Characters: a few archetype bodies (`developer`, `founder`, `pm`, `creative`, `worker_m`), so a profile picks an archetype rather than a custom avatar.

## Interaction
- Landing: hero overlay (eyebrow "PEOPLE OF", huge city name, tagline) over a slow camera shot of the live city.
- Loading: staged, themed progress copy ("PAINTING THE CITY…", "LIGHTING THE STREETS…") with a % bar; becomes "ENTER THE CITY ▸".
- GPU gate: detects software rendering and explains how to enable hardware acceleration, offering "ENTER ANYWAY" and "RELOAD".
- In-world: floating name tags above characters (name, role · company, an "OPEN TO WORK" badge), shown before you enter.
- Third-person walking (keyboard plus pointer, inferred); profiles open on approach or click (inferred).
- Extras: a hoops mini-game with a leaderboard; short-lived status notes (`note_text`, `note_emoji`, `note_expires_at`).

## Data model (profile field names only)
`id, name, role, company, location, building, previously, open_to_work, skills, portfolio, linkedin, x, character,
spot, status, city, in_city, note_text, note_emoji, note_expires_at, created_at, updated_at`

## Our take
| Reference pattern | Our original version (Chennai) | Owner module |
|---|---|---|
| Low-poly hazy city | Procedural city: pastel terraced buildings with rooftop water tanks, wide sea-facing east edge, coastal humid haze | `src/world/city.ts` |
| Neighbourhoods | Districts: Mylapore (temple), Marina (beach), T. Nagar (dense shops), OMR (glass IT towers) | `src/world/districts.ts` |
| Brand signage / landmarks | Gopuram with temple tank and red-and-white striped compound wall, lighthouse, Marina beach with palms and sea, kaapi stall | `src/world/landmarks.ts` |
| Vehicles + animals | Yellow-and-black autos, city buses, bikes, plus cows that wander | `src/entities/traffic.ts` |
| Archetype bodies | Rigged CC0 low-poly humans (Quaternius), outfit per profile, skin/hair tints, Idle/Walk/Run/Wave | `src/entities/humans.ts` |
| Name tags + open to work | CSS2D tags with name, role · company, and an "Open to work" badge in jasmine-green | `src/ui/labels.ts` |
| Profile panel | Skewed card with skills, links, note, and a "Say vanakkam 👋" action | `src/ui/card.ts` |
| Staged loader | "Brewing the filter coffee…", "Raising the gopurams…", "Lighting the streets…", "Calling the autos…" | `src/ui/loader.ts` |
| GPU gate | Same idea: check `WEBGL_debug_renderer_info` for SwiftShader/llvmpipe and warn | `src/core/gpu.ts` |
| Palette/type | Our own: sea-navy `#0F1E33`, marigold `#F5A524`, jasmine `#FFF8EC`, kolam-green `#36C98E`; Big Shoulders Display + DM Sans | `src/styles.css` |
| Supabase profiles | Typed `Person` with an equivalent shape, served from static sample data for now; swap for a backend later | `src/data/people.ts` |
| Footsteps per surface | Later: Web Audio footsteps for road, sand and grass | TODO |
| Mini-game | Later: idea — gully cricket on the beach | TODO |
