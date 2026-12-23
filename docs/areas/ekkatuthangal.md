# Ekkatuthangal: what is real, and what we made up

The first area rebuilt corner by corner, as a pattern for the others. Bounds: 13.0095–13.0300 N, 80.1955–80.2165 E.

## Taken from data

| What | Source | Licence |
| --- | --- | --- |
| About 8,300 building outlines, roads, river, metro line and station, industrial estates | OpenStreetMap and Overture Maps | ODbL 1.0 |
| Building heights | Google Open Buildings 2.5D (satellite, about 4 m) | CC BY 4.0 |
| Roof and ground colour | Sentinel-2 (10 m to a pixel) | Copernicus, free and open |
| Tree positions and heights | Canopy height map (satellite) | see `CREDITS.md` |
| Shops, banks, eateries, showrooms, hotels, named office blocks | OpenStreetMap, then Overture `place` for what it lacks | ODbL; CDLA-Permissive 2.0 and Apache 2.0 |
| Temples, churches, mosques, petrol stations: position, size of plot, the way they face, name | the same | the same |

Overture's places are pins put there by people and pages. Of 2,023 in the area, `scripts/map/places.py` keeps those that are fairly certain, have a
street frontage and are not a person's name; a list of plainly misplaced ones was thrown out by hand.

## Designed by us

- Fronts of shops: the goods, counters and interiors are typical of the trade, not of that shop. The signboard has the real name in plain lettering, without logos.
- Facades, paint colours and side walls: common Chennai types, chosen by the building's size and use.
- Temples, churches and mosques: the right kind and size on the right plot, but not portraits of the real ones.
- Offices, apart from Olympia Tech Park, which has its own model: one of four kinds of curtain wall.
- Opening hours and how busy a place is: the usual ones for the trade or the faith.
- Shops without a name in the data carry a made-up everyday one (Medicals, Textiles, Tea Stall …).

## Not found

- Zudio, Style Union and Grace Cafe are in neither source for this area, so they are not shown. They need a location to go in.
- No openly licensed street or close-up aerial pictures were found. Google's imagery may not be copied.
- What would help most: our own photographs of the main frontages, taken from the street.

## Doing the next area

1. Add it to `scripts/map/coverage.json` if it is outside the map, and to `campuses.json` for the "Go" list.
2. Download Overture's `place` for its box and run `scripts/map/places.py` on it; read the names, add wrong ones to `WRONG`.
3. Run `scripts/map/build-map.py`. Shopfronts, places of worship, petrol stations and the people in them follow from the data.
4. Give the two or three buildings everyone knows a model of their own (`sites.json`, `towers.ts`).
5. Walk it at 9 am, 6 pm and 8 pm, and write a page like this one.
