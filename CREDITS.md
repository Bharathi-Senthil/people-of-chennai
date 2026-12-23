# Credits

| Asset | Author | Licence | Where |
|---|---|---|---|
| Bodies, skin, hair and clothes (MakeHuman system assets) | [MakeHuman Community](https://static.makehumancommunity.org) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | `public/models/people/*.glb` |
| Walk and run motion ([CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), BVH conversion by Bruce Hahne) | Carnegie Mellon University; created with funding from NSF EIA-0196217 | [Free for any use](https://github.com/una-dinosauria/cmu-mocap/blob/master/READMEFIRST.txt) | clips `Walk` and `Run` inside `public/models/people/*.glb` (subject 35) |
| Phone, pockets, idle and wave motion ([100STYLE](https://zenodo.org/records/8127870)) | Ian Mason, Sebastian Starke, Taku Komura | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | animation clips inside `public/models/people/*.glb` |
| Asphalt015, Plaster001, Concrete012, Bark012, Grass001, Ground054, LeafSet014, LeafSet024 | [ambientCG](https://ambientcg.com) | CC0 1.0 | `public/textures/*.webp` |
| Kloofendal 48d Partly Cloudy (Pure Sky) | [Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | CC0 1.0 | `public/textures/sky.webp` |
| Streets, buildings, water, parks, beach and coastline of central Chennai | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [Overture Maps Foundation](https://overturemaps.org) (release 2026-12-16.0; some outlines from Google Open Buildings and Microsoft) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | `public/map/` |
| Building heights: [Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/) (2023) | Google Research | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | floor counts inside `public/map/` |
| Trees: [global canopy height map](https://registry.opendata.aws/dataforgood-fb-forests/) | Meta and World Resources Institute | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | tree places and heights inside `public/map/` |
| Ground and roof colour: Sentinel-2 L2A, median of nine clear days | Contains modified Copernicus Sentinel data 2024–2026 | [Free and open](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) | `public/map/ground.webp`, roof colours inside `public/map/` |
| Live weather (asked for only when a visitor chooses "Live") | [Open-Meteo](https://open-meteo.com) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | fetched by the visitor's browser |
| Big Shoulders Display, DM Sans | via [Fontsource](https://fontsource.org) | SIL Open Font License 1.1 | npm packages |
| Three.js | three.js authors | MIT | npm package |

**Changes made.** Motion: cut into loops, made to stay in place, and retargeted to our skeleton. People: Indian
skin tones, painted brows and moustaches, and sarees, veshtis and kurtis cut and painted by us (`scripts/people/`).
Surfaces: levelled, resized and packed (`scripts/build-surfaces.py`). The CC BY credit is also shown in the app's
About box; keep it there.

**Map data.** Projected to metres, merged, simplified and tiled (`scripts/map/`). The files in `public/map/` remain under
the ODbL, separate from the code; the OpenStreetMap credit must stay visible on the map and in the About box.
Where the map gives no height (99 % of buildings) we read it from the satellite height map, and estimate the rest from size and street.

Everything else in the city (building facades, landmarks, trees, metro, vehicles, signs, the cover picture) is made in code here.
