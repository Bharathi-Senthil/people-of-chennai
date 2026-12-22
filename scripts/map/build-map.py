"""Turns Overture Maps / OpenStreetMap extracts of central Chennai into the compact files the app streams.

Usage: python build-map.py <dir with *.parquet> <outdir=public/map>
Get the input with the `overturemaps` package (types building, segment, water, land, land_use, infrastructure):
  overturemaps download --bbox=80.218,12.993,80.300,13.092 -f geoparquet --type=building -o building.parquet
Data (c) OpenStreetMap contributors and Overture Maps Foundation, ODbL 1.0. The output stays under the ODbL.

World frame: metres, origin at the Kapaleeshwarar temple, +x east, +z south. Everything is true to scale.
"""
import json
import math
import os
import struct
import sys
import zlib
from collections import defaultdict
from multiprocessing import Pool

import mapbox_earcut
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.affinity
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

SRC, OUT = sys.argv[1], sys.argv[2]
LAT0, LON0 = 13.03368, 80.26989
KY = 110637.0  # metres per degree of latitude at 13 N (WGS84)
KX = 111320.0 * math.cos(math.radians(LAT0)) * 1.00017
BBOX = (80.2185, 12.9935, 80.2995, 13.0915)
TILE = 256
PACK = 4  # tiles per side in one file
Q = 100  # units per metre inside a tile

ROAD_W = {'motorway': (15, 9), 'trunk': (15, 9), 'primary': (14, 8.5), 'secondary': (10.5, 7.5), 'tertiary': (8, 6.5), 'residential': (5.6, 5), 'unclassified': (6, 5),
          'living_street': (4.4, 4.2), 'service': (4, 3.8), 'unknown': (4.4, 4.2), 'track': (3, 3), 'pedestrian': (4.5, 4.5)}
WALK_W = {'motorway': 0, 'trunk': 2.4, 'primary': 2.8, 'secondary': 2.4, 'tertiary': 2.0, 'residential': 1.1, 'unclassified': 1.1}
FOOT = {'footway', 'path', 'steps', 'cycleway', 'bridleway'}
CLASS = {c: i for i, c in enumerate(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'unknown', 'track', 'pedestrian'])}
SURF = ['dirt', 'road', 'walk', 'park', 'sand', 'water', 'pitch', 'rail', 'path']


def xz(lon, lat):
    return (lon - LON0) * KX, (LAT0 - lat) * KY


def project(g):
    def f(a):
        return np.column_stack([(a[:, 0] - LON0) * KX, (LAT0 - a[:, 1]) * KY])
    return shapely.make_valid(shapely.transform(g, f))


def read(name):
    out = []
    clip = box(*BBOX)
    for r in pq.read_table(os.path.join(SRC, name + '.parquet')).to_pylist():
        g = shapely.from_wkb(r['geometry'])
        if g.geom_type in ('Polygon', 'MultiPolygon') and g.area > 1e-3:
            g = shapely.make_valid(g).intersection(clip.buffer(.004))
        if g.is_empty or not g.intersects(clip):
            continue
        out.append((r, project(g)))
    return out


def polys(g, least=.5):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g] if g.area > least else []
    return [p for k in getattr(g, 'geoms', []) for p in polys(k, least)]


def rnd(x, z, k=0):
    h = math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453
    return h - math.floor(h)


def tri(p):
    """Triangulated polygon: vertices and indices."""
    rings = [np.asarray(p.exterior.coords)[:-1]] + [np.asarray(r.coords)[:-1] for r in p.interiors]
    v = np.concatenate(rings)
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    return v, mapbox_earcut.triangulate_float64(v, ends)


def chain(kind, items):
    return struct.pack('<BI', kind, len(items))


G = {}


def tile(key):
    """Everything on one tile, as bytes."""
    tx, tz = key
    x0, z0 = tx * TILE, tz * TILE
    cell = box(x0, z0, x0 + TILE, z0 + TILE)
    near = cell.buffer(22)
    pick = lambda name: [G[name][i] for i in G[name + '_t'].query(near, predicate='intersects')]
    roads, walks, paths, rails = [], [], [], []
    for line, cls, w, sw in pick('roads'):
        if cls in FOOT:
            paths.append(line.buffer(1.0, quad_segs=2))
        elif cls == 'rail':
            rails.append(line.buffer(1.7, quad_segs=2, cap_style='flat'))
        else:
            roads.append(line.buffer(w / 2, quad_segs=3))
            if sw:
                walks.append(line.buffer(w / 2 + sw, quad_segs=3))
    # Rounded kerbs: grow and shrink so corners get a radius.
    road = unary_union(roads).buffer(2.4, quad_segs=3).buffer(-2.4, quad_segs=3) if roads else Polygon()
    ocean = G['ocean'].intersection(near)
    water = unary_union([g for g in pick('water')]) if len(pick('water')) else Polygon()
    water = water.difference(road.buffer(1.5))
    walk = unary_union(walks).difference(road) if walks else Polygon()
    walk = walk.difference(ocean)
    # Buildings give way to the street, so everything drawn as road can be driven.
    keep_out = road.buffer(.5)
    houses = []
    for i in G['buildings_t'].query(near, predicate='intersects'):
        g, floors, kind, h = G['buildings'][i]
        if g.intersects(keep_out):
            g2 = max(polys(g.difference(keep_out)) or [Polygon()], key=lambda p: p.area)
            if g2.area < 14 or g2.area < g.area * .35:
                continue
            g = g2
        c = g.centroid
        g = shapely.make_valid(g.simplify(.35))
        ps = polys(g)
        if not ps:
            continue
        g = max(ps, key=lambda p: p.area)
        houses.append((g, floors, kind, h, x0 <= c.x < x0 + TILE and z0 <= c.y < z0 + TILE))
    solid = unary_union([h[0] for h in houses]) if houses else Polygon()
    walk = walk.difference(solid)
    path = unary_union(paths).difference(road).difference(walk).difference(solid) if paths else Polygon()
    rail = unary_union(rails).difference(road) if rails else Polygon()
    hard = unary_union([road, walk])
    sand = unary_union(pick('sand') or [Polygon()]).difference(hard)
    # The beach runs on under the surf.
    if not sand.is_empty and not ocean.is_empty:
        sand = unary_union([sand, ocean.intersection(sand.buffer(26))])
    sand = sand.difference(water)
    park = unary_union(pick('park') or [Polygon()]).difference(unary_union([hard, water, sand]))
    pitch = unary_union(pick('pitch') or [Polygon()]).difference(unary_union([hard, water, sand]))
    park = park.difference(pitch)
    covered = unary_union([road, walk, park, sand, water, pitch])
    dirt = cell.difference(ocean).difference(covered)
    out = bytearray()
    layers = [dirt, road, walk, park, sand, water, pitch, rail.difference(water), path.difference(water)]
    counts = 0
    body = bytearray()
    shore = G['shore'] if not sand.is_empty else None
    for kind, g in enumerate(layers):
        g = g.intersection(cell)
        vs, ix, n = [], [], 0
        pieces = polys(g, .3)
        if kind == 4 and pieces:  # sand gets extra edges near the water, where it slopes
            cuts = [shore.buffer(d) for d in (4, 10, 18, 30)]
            for c in cuts:
                pieces = [q for p in pieces for q in polys(p.intersection(c), .3) + polys(p.difference(c), .3)]
        for p in pieces:
            p = p.simplify(.12)
            if p.is_empty or p.geom_type != 'Polygon':
                continue
            v, t = tri(p)
            vs.append(v)
            ix.append(t + n)
            n += len(v)
        if not n:
            continue
        v = np.concatenate(vs) - [x0, z0]
        v = np.clip(np.round(v * Q), 0, TILE * Q).astype(np.uint16)
        t = np.concatenate(ix).astype(np.uint32)
        body += struct.pack('<BII', kind, len(v), len(t)) + v.tobytes() + (t.astype(np.uint16) if n < 65536 else t).tobytes()
        counts += 1
    # Kerb lines: the edge between road and footpath (or anything else).
    kerbs = []
    edge = walk.intersection(cell).boundary.intersection(road.boundary.buffer(.06)) if not walk.is_empty and not road.is_empty else LineString()
    edge = shapely.line_merge(shapely.set_precision(edge, .05)) if not edge.is_empty else edge
    for l in (edge.geoms if hasattr(edge, 'geoms') else [edge]):
        if l.geom_type == 'LineString' and l.length > 1.5:
            c = np.asarray(l.simplify(.1).coords)
            # Keep the road on the left of the line's direction.
            a, b = c[0], c[1]
            m = (a + b) / 2
            d = (b - a) / (np.hypot(*(b - a)) + 1e-9)
            if not road.contains(Point(m[0] + d[1] * .3, m[1] - d[0] * .3)):
                c = c[::-1]
            kerbs.append(np.clip(np.round((c - [x0, z0]) * Q), 0, TILE * Q).astype(np.uint16))
    # What is underfoot, on a 2 m grid.
    n = TILE // 2
    gx, gz = np.meshgrid(x0 + np.arange(n) * 2 + 1, z0 + np.arange(n) * 2 + 1)
    grid = np.zeros((n, n), np.uint8)
    for kind, g in ((3, park), (6, pitch), (4, sand), (5, water), (7, ocean), (2, walk), (1, road)):
        g = g.intersection(cell)
        if not g.is_empty:
            shapely.prepare(g)
            grid[shapely.contains_xy(g, gx, gz)] = kind
    trees = np.array([[p.x - x0, p.y - z0] for p in G['trees_g'] if cell.contains(p)]).reshape(-1, 2)
    own = [h for h in houses if h[4]]
    out += struct.pack('<hhHHHH', tx, tz, counts, len(own), len(kerbs), len(trees))
    out += body
    main = G['mains_t']
    for g, floors, kind, h, _ in own:
        c = np.asarray(shapely.geometry.polygon.orient(g, 1).exterior.coords)[:-1]
        if len(c) > 250:
            c = c[np.linspace(0, len(c) - 1, 250).astype(int)]
        # The wall that faces the nearest street.
        front, dist, cls = 255, 25.5, 15
        ids = G['roads_t'].query(g.buffer(24), predicate='intersects')
        best = 1e9
        for i in ids:
            line, rc, w, sw = G['roads'][i]
            if rc in FOOT or rc == 'rail':
                continue
            d = line.distance(g) - w / 2
            score = d + CLASS[rc] * .6
            if score < best:
                best, dist, cls = score, d, CLASS[rc]
                target = line
        if best < 1e9:
            score = -1e9
            for k in range(len(c)):
                a, b = c[k], c[(k + 1) % len(c)]
                e = b - a
                ln = np.hypot(*e)
                if ln < 2.2:
                    continue
                m = Point(*(a + b) / 2)
                s = min(ln, 14) - target.distance(m) * 2.2
                if s > score:
                    score, front = s, k
        out += struct.pack('<BBBBBB', len(c), min(255, floors), kind, front, min(255, max(0, int(dist * 10))), cls)
        out += np.round((c - [x0, z0]) * 50).astype(np.int16).tobytes()  # 2 cm; may stick out of the tile
    for k in kerbs:
        out += struct.pack('<H', len(k)) + k.tobytes()
    out += (np.clip(trees, 0, TILE) * Q).astype(np.uint16).tobytes()
    out += grid.tobytes()
    return key, bytes(out)


def deflate(b):
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(bytes(b)) + c.flush()


def main():
    os.makedirs(OUT, exist_ok=True)
    seg, water, land, use, infra, build = (read(n) for n in ('segment', 'water', 'land', 'land_use', 'infrastructure', 'building'))
    x0, z1 = xz(BBOX[0], BBOX[1])
    x1, z0 = xz(BBOX[2], BBOX[3])
    G['ocean'] = unary_union([g for r, g in water if r['class'] == 'ocean']).buffer(0)
    G['water'] = [p for r, g in water if r['class'] not in ('ocean', 'sea', 'drain', 'swimming_pool') for p in polys(g, 20)]
    # Narrow canals are mapped as lines.
    G['water'] += [g.buffer(5) for r, g in water if r['subtype'] in ('canal', 'river') and g.geom_type == 'LineString' and r['class'] != 'drain' and not any(w.intersects(g) for w in G['water'])]
    G['sand'] = [p for r, g in land if r['subtype'] == 'sand' for p in polys(g)]
    green = {'park', 'garden', 'grass', 'village_green', 'recreation_ground', 'playground', 'cemetery', 'golf_course'}
    G['park'] = [p for r, g in use if r['class'] in green for p in polys(g, 20)] + [p for r, g in land if r['subtype'] in ('forest', 'grass', 'shrub', 'wetland') for p in polys(g, 20)]
    G['pitch'] = [p for r, g in use if r['class'] in ('pitch', 'track') for p in polys(g, 60)]
    G['trees_g'] = [g for r, g in land if r['class'] == 'tree' and g.geom_type == 'Point']

    # --- streets -------------------------------------------------------------------------------------------------
    names, name_id = [''], {}
    nodes, node_id, edges = [], {}, []
    G['roads'] = []
    for r, g in seg:
        if g.geom_type != 'LineString':
            continue
        flags = {v for f in (r['road_flags'] or []) for v in f['values']}
        if r['subtype'] == 'rail':
            under = any((l['value'] or 0) < 0 for l in (r['level_rules'] or []))
            if r['class'] in ('standard_gauge', 'unknown', 'broad_gauge') and not under:
                G['roads'].append((g, 'rail', 3, 0))
            continue
        if r['subtype'] != 'road' or 'is_tunnel' in flags or 'is_under_construction' in flags:
            continue
        c = r['class']
        if c in FOOT:
            G['roads'].append((g, c, 2, 0))
            continue
        if c not in ROAD_W:
            c = 'unknown'
        oneway = 0
        for a in r['access_restrictions'] or []:
            w = a.get('when') or {}
            if a['access_type'] == 'denied' and w.get('heading') and not w.get('mode'):
                oneway = 1 if w['heading'] == 'backward' else -1
        width = ROAD_W[c][1 if oneway else 0]
        if 'is_link' in flags:
            width = min(width, 6)
        for wr in r['width_rules'] or []:
            if 3 <= wr['value'] <= 30:
                width = wr['value']
        G['roads'].append((g, c, width, WALK_W.get(c, 0)))
        nm = (r['names'] or {})
        nm = dict(nm.get('common') or []).get('en') or nm.get('primary') or ''
        if nm and nm not in name_id:
            name_id[nm] = len(names)
            names.append(nm)
        cuts = sorted((k['at'], k['connector_id']) for k in r['connectors'])
        total = g.length
        for (a, ia), (b, ib) in zip(cuts, cuts[1:]):
            if (b - a) * total < .5:
                continue
            part = shapely.ops.substring(g, a, b, normalized=True).simplify(.25)
            ends = []
            for cid, p in ((ia, part.coords[0]), (ib, part.coords[-1])):
                if cid not in node_id:
                    node_id[cid] = len(nodes)
                    nodes.append(p)
                ends.append(node_id[cid])
            pts = np.asarray(part.coords)
            if not (x0 - 60 < pts[:, 0].min() and pts[:, 0].max() < x1 + 60 and z0 - 60 < pts[:, 1].min() and pts[:, 1].max() < z1 + 60):
                continue  # runs off the map (and out of the 16-bit range)
            if oneway < 0:
                pts, ends = pts[::-1], ends[::-1]
            edges.append((ends[0], ends[1], CLASS[c], 1 if oneway else 0, width, name_id.get(nm, 0), pts))
    G['roads_t'] = STRtree([r[0] for r in G['roads']])
    G['mains_t'] = None
    signals = [g for r, g in infra if r['class'] == 'traffic_signals' and g.geom_type == 'Point']
    lit = set()
    if nodes:
        nt = STRtree([Point(p) for p in nodes])
        for s in signals:
            for i in nt.query(s.buffer(22)):
                lit.add(int(i))
    print('nodes', len(nodes), 'edges', len(edges), 'names', len(names), 'signal nodes', len(lit))

    # --- landmarks -----------------------------------------------------------------------------------------------
    here = os.path.dirname(os.path.abspath(__file__))
    spec = json.load(open(os.path.join(here, 'landmarks.json')))
    layers = {'building': build, 'land_use': use, 'water': water, 'infrastructure': infra}
    marks, cleared = [], []
    for m in spec:
        x, z = xz(m['at'][1], m['at'][0])
        p = Point(x, z)
        rec = dict(id=m['id'], name=m['name'], icon=m['icon'], x=round(x, 2), z=round(z, 2))
        if 'area' in m:
            cand = [g for r, g in layers[m['area']] if g.geom_type in ('Polygon', 'MultiPolygon') and g.distance(p) < m.get('biggest', 25)]
            if not cand:
                raise SystemExit(f"no footprint for {m['id']}")
            g = max(cand, key=lambda q: q.area) if 'biggest' in m else min(cand, key=lambda q: (q.distance(p), q.centroid.distance(p)))
            g = max(polys(g), key=lambda q: q.area)
            rr = np.asarray(g.minimum_rotated_rectangle.exterior.coords)[:4]
            a, b = rr[1] - rr[0], rr[2] - rr[1]
            if np.hypot(*a) < np.hypot(*b):
                a, b = b, a
            rec.update(x=round(float(rr[:, 0].mean()), 2), z=round(float(rr[:, 1].mean()), 2), long=round(float(np.hypot(*a)), 2), short=round(float(np.hypot(*b)), 2),
                       angle=round(math.atan2(a[1], a[0]), 4), shape=[[round(float(u - rr[:, 0].mean()), 2), round(float(v - rr[:, 1].mean()), 2)] for u, v in np.asarray(g.simplify(.6).exterior.coords)[:-1]])
        elif 'box' in m:  # not mapped on its own: length, width and bearing measured by hand
            l, w, a = m['box']
            rec.update(long=l, short=w, angle=a)
            g = shapely.affinity.rotate(box(x - l / 2, z - w / 2, x + l / 2, z + w / 2), a, use_radians=True)
        else:
            g = p.buffer(m['size'])
            rec['size'] = m['size']
        if m.get('clear'):
            cleared.append(g.buffer(m.get('margin', .5)))
        near = G['roads_t'].query_nearest(g.centroid if 'area' in m else p, max_distance=400)
        marks.append(rec)
        print(m['id'], rec['x'], rec['z'], rec.get('long'), rec.get('short'), rec.get('angle'))
    clear = unary_union(cleared)
    shapely.prepare(clear)

    # --- buildings: heights are mostly unmapped, so they are estimated from size and street ------------------------
    G['buildings'] = []
    big_roads = STRtree([r[0] for r in G['roads'] if r[1] in ('primary', 'secondary', 'trunk')])
    glass = {'commercial', 'office', 'hotel'}
    civic = {'school', 'university', 'college', 'hospital', 'church', 'temple', 'mosque', 'public', 'library', 'post_office', 'government', 'train_station'}
    known = 0
    for r, g in build:
        for p in polys(g, 8):
            c = p.centroid
            if clear.contains(c) or p.intersection(clear).area > p.area * .4 or p.area > 60000 or r['class'] == 'roof':
                continue
            a = p.area
            u = rnd(c.x, c.y)
            main = len(big_roads.query(p.buffer(18), predicate='intersects')) > 0
            if r['num_floors']:
                floors, known = r['num_floors'], known + 1
            elif r['height']:
                floors = max(1, round(r['height'] / 3.2))
            elif a < 28:
                floors = 1
            elif a < 70:
                floors = 1 + (u > .35) + (u > .85)
            elif a < 170:
                floors = 1 + (u > .18) + (u > .55) + (main and u > .7)
            elif a < 420:
                floors = 2 + (u > .3) + (u > .62) + (main and u > .55) + (main and u > .85)
            elif a < 1500:
                floors = 3 + int(u * 3) + (2 if main and u > .6 else 0)
            else:
                floors = 2 + int(u * 3)
            cls = r['class']
            if cls in civic:
                kind = 4
            elif a > 2600 or cls in ('industrial', 'warehouse', 'garage'):
                kind = 5
            elif cls in glass and a > 250 or (main and 380 < a < 2600 and u > .72):
                kind = 3
                floors = max(floors, 4) + (0 if r['num_floors'] else int(u * 10) - 5)
            elif a < 28:
                kind = 6
            elif main and a > 40:
                kind = 1
            elif a > 260:
                kind = 2
            else:
                kind = 0
            G['buildings'].append((p, int(max(1, floors)), kind, 0))
    G['buildings_t'] = STRtree([b[0] for b in G['buildings']])
    for k in ('water', 'sand', 'park', 'pitch'):
        G[k + '_t'] = STRtree(G[k])
    print('buildings', len(G['buildings']), 'with mapped floors', known)

    # Shoreline: easternmost land for every 8 m of latitude.
    zs = np.arange(math.floor(z0 / 8) * 8 - 400, z1 + 400, 8.0)
    coast = []
    for z in zs:
        hit = G['ocean'].intersection(LineString([(x0 - 100, z), (x1 + 6000, z)]))
        coast.append(hit.bounds[0] if not hit.is_empty else np.nan)
    coast = np.array(coast)
    ok = ~np.isnan(coast)
    coast = np.interp(zs, zs[ok], coast[ok])
    k = 5
    coast = np.array([np.median(coast[max(0, i - k):i + k + 1]) for i in range(len(coast))])
    coast = np.convolve(np.pad(coast, 3, 'edge'), np.ones(7) / 7, 'valid')
    G['shore'] = LineString(np.column_stack([coast, zs]))

    # --- tiles, four by four to a file ------------------------------------------------------------------------------
    keys = [(tx, tz) for tz in range(math.floor(z0 / TILE), math.ceil(z1 / TILE)) for tx in range(math.floor(x0 / TILE), math.ceil(x1 / TILE))]
    land_box = box(x0, z0, x1, z1)
    keys = [q for q in keys if land_box.intersection(box(q[0] * TILE, q[1] * TILE, (q[0] + 1) * TILE, (q[1] + 1) * TILE)).difference(G['ocean']).area > 40]
    print('tiles', len(keys))
    with Pool(4) as pool:
        done = dict(pool.imap_unordered(tile, keys, chunksize=6))
    packs = defaultdict(list)
    for q in keys:
        packs[(math.floor(q[0] / PACK), math.floor(q[1] / PACK))].append(done[q])
    size = 0
    for f in os.listdir(OUT):
        if f.startswith('t_'):
            os.remove(os.path.join(OUT, f))
    for (px, pz), ts in packs.items():
        blob = bytearray(struct.pack('<I', len(ts)))
        for t in ts:
            blob += struct.pack('<I', len(t)) + t
        data = deflate(blob)
        size += len(data)
        open(os.path.join(OUT, f't_{px}_{pz}.bin'), 'wb').write(data)
    print('packs', len(packs), 'MB', round(size / 1e6, 2))

    # --- street network -----------------------------------------------------------------------------------------------
    blob = bytearray(struct.pack('<II', len(nodes), len(edges)))
    blob += (np.round(np.array(nodes) * 5)).astype(np.int16).tobytes()  # 20 cm
    blob += bytes(1 if i in lit else 0 for i in range(len(nodes)))
    e = np.array([(a, b) for a, b, *_ in edges], np.uint32)
    blob += e.tobytes()
    blob += bytes(c | (o << 4) for _, _, c, o, *_ in edges)
    blob += bytes(int(min(255, round(q[4] * 8))) for q in edges)
    blob += np.array([q[5] for q in edges], np.uint16).tobytes()
    blob += np.array([len(q[6]) for q in edges], np.uint16).tobytes()
    blob += np.round(np.concatenate([q[6] for q in edges]) * 5).astype(np.int16).tobytes()
    open(os.path.join(OUT, 'streets.bin'), 'wb').write(deflate(blob))

    def outline(gs, tol, least):
        u = unary_union(gs).intersection(land_box.buffer(300)).simplify(tol)
        return [[int(round(v)) for q in np.asarray(p.exterior.coords)[:-1] for v in q] for p in polys(u, least)]
    meta = dict(
        origin=[LAT0, LON0], scale=[KX, KY], tile=TILE, pack=PACK, bounds=[round(x0), round(z0), round(x1), round(z1)],
        packs=[f'{a}_{b}' for a, b in packs], names=names, landmarks=marks,
        coast=dict(z0=float(zs[0]), step=8, x=[round(float(v), 1) for v in coast]),
        water=outline(G['water'], 3, 150), park=outline(G['park'] + G['pitch'], 3, 250), sand=outline(G['sand'], 3, 300),
        attribution='© OpenStreetMap contributors, Overture Maps Foundation', licence='ODbL 1.0')
    json.dump(meta, open(os.path.join(OUT, 'map.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print({f: os.path.getsize(os.path.join(OUT, f)) for f in ('streets.bin', 'map.json')})


if __name__ == '__main__':
    main()
