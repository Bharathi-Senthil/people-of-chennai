# Credits

| Asset | Author | Licence | Where |
|---|---|---|---|
| People, their motion, cows, goats and dogs ([Microsoft Rocketbox avatar library](https://github.com/microsoft/Microsoft-Rocketbox)) | Copyright (c) 2020 Microsoft | [MIT](https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md), full text beside the models | `public/models/people/`, `public/models/animals/`, `public/models/statues.json` (temple figures posed and simplified from its bodies) |
| Asphalt015, Plaster001, Concrete012, Bark012, Grass001, Ground054 | [ambientCG](https://ambientcg.com) | CC0 1.0 | `public/textures/*.webp` |
| Kloofendal 48d Partly Cloudy (Pure Sky) | [Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | CC0 1.0 | `public/textures/sky.webp` |
| Streets, buildings, water, parks, beach and coastline of central Chennai | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and [Overture Maps Foundation](https://overturemaps.org) (release 2026-12-16.0; some outlines from Google Open Buildings and Microsoft) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | `public/map/` |
| Some shops and places of worship in Ekkatuthangal: Overture Maps `place` theme (from Meta, Microsoft, Foursquare, AllThePlaces and others) | [Overture Maps Foundation](https://docs.overturemaps.org/attribution/) | [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/); Foursquare's part Apache 2.0 | names and positions in `public/map/signs.json`, `worship.json` |
| Building heights: [Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/) (2023) | Google Research | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | floor counts inside `public/map/` |
| Trees: [global canopy height map](https://registry.opendata.aws/dataforgood-fb-forests/) | Meta and World Resources Institute | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | tree places and heights inside `public/map/` |
| Ground and roof colour: Sentinel-2 L2A, median of nine clear days | Contains modified Copernicus Sentinel data 2024–2026 | [Free and open](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) | `public/map/ground.webp`, roof colours inside `public/map/` |
| Live weather (asked for only when a visitor chooses "Live") | [Open-Meteo](https://open-meteo.com) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | fetched by the visitor's browser |
| Big Shoulders Display, DM Sans | via [Fontsource](https://fontsource.org) | SIL Open Font License 1.1 | npm packages |
| Three.js | three.js authors | MIT | npm package |

**Changes made.** People: heads and bodies recombined; skin and eyes toned; moustaches, bindis and vibhuti painted; prints removed so
that shirts can be dyed; sarees, veshtis, lungis, kurtis and dupattas cut and woven by us (`scripts/people/build_cast.py`). Motion: cut into
loops and made to stay in place. Animals: recoloured, walking is ours. Surfaces: levelled, resized and packed (`scripts/build-surfaces.py`).

**Vehicles** are our own models, built to published dimensions of the Honda Activa and Dio, Hero Splendor Plus, Maruti Suzuki Swift and Dzire and
Toyota Innova Crysta. Those names belong to their makers, who have nothing to do with this project; no emblem or logo is reproduced.

**Map data.** Projected to metres, merged, simplified and tiled (`scripts/map/`). The files in `public/map/` remain under
the ODbL, separate from the code; the OpenStreetMap credit must stay visible on the map and in the About box.
Where the map gives no height (99 % of buildings) we read it from the satellite height map, and estimate the rest from size and street.

Everything else in the city (building facades, landmarks, trees, metro, vehicles, signs, the cover picture) is made in code here.

## Two-wheelers

`public/models/vehicles/*.glb` are our own models, built in Blender by `scripts/vehicles/build_bikes.py`. Their proportions were measured from the
manufacturers' published dimensions and product pictures, which are not in this repository. They carry the model's name in plain lettering only: no
maker's logo, and no connection with or endorsement by any maker. Activa, Dio, Splendor and FZ are trademarks of their owners.
