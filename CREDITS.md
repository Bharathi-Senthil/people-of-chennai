# Credits

| Asset | Author | Licence | Where |
|---|---|---|---|
| Bodies, skin, hair and clothes (MakeHuman system assets) | [MakeHuman Community](https://static.makehumancommunity.org) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | `public/models/people/*.glb` |
| Walk, run, phone, pockets, idle and wave motion ([100STYLE](https://zenodo.org/records/8127870)) | Ian Mason, Sebastian Starke, Taku Komura | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | animation clips inside `public/models/people/*.glb` |
| Asphalt015, Plaster001, Concrete012, Bark012, Grass001, Ground054, LeafSet014, LeafSet024 | [ambientCG](https://ambientcg.com) | CC0 1.0 | `public/textures/*.webp` |
| Kloofendal 48d Partly Cloudy (Pure Sky) | [Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | CC0 1.0 | `public/textures/sky.webp`, `sky-env.hdr` |
| Big Shoulders Display, DM Sans | via [Fontsource](https://fontsource.org) | SIL Open Font License 1.1 | npm packages |
| Three.js | three.js authors | MIT | npm package |

**Changes made.** Motion: cut into loops, made to stay in place, and retargeted to our skeleton. People: Indian
skin tones, painted brows and moustaches, and sarees, veshtis and kurtis cut and painted by us (`scripts/people/`).
Surfaces: levelled, resized and packed (`scripts/build-surfaces.py`). The CC BY credit is also shown in the app's
About box; keep it there.

Everything else in the city (buildings, temple, trees, bicycle, vehicles, signs, the cover picture) is made in code here.
