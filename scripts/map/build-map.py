"""Turns Overture Maps / OpenStreetMap extracts of Chennai into the compact files the app streams.

Usage: python build-map.py <dir with *.parquet> <outdir=public/map>
Get the input with the `overturemaps` package (types building, segment, water, land, land_use, infrastructure):
  overturemaps download --bbox=80.020,12.790,80.300,13.200 -f geoparquet --type=building -o building.parquet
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

import transit

SRC, OUT = sys.argv[1], sys.argv[2]
LAT0, LON0 = 13.03368, 80.26989
KY = 110637.0  # metres per degree of latitude at 13 N (WGS84)
KX = 111320.0 * math.cos(math.radians(LAT0)) * 1.00017
HERE = os.path.dirname(os.path.abspath(__file__))
BBOX = (80.0205, 12.8005, 80.2995, 13.1995)
TILE = 256
PACK = 4  # tiles per side in one file
Q = 100  # units per metre inside a tile

ROAD_W = {'motorway': (15, 9), 'trunk': (15, 9), 'primary': (14, 8.5), 'secondary': (10.5, 7.5), 'tertiary': (8, 6.5), 'residential': (5.6, 5), 'unclassified': (6, 5),
          'living_street': (4.4, 4.2), 'service': (4, 3.8), 'unknown': (4.4, 4.2), 'track': (3, 3), 'pedestrian': (4.5, 4.5)}
WALK_W = {'motorway': 0, 'trunk': 2.4, 'primary': 2.8, 'secondary': 2.4, 'tertiary': 2.0, 'unclassified': 0}  # lanes have no footpath: asphalt, then sand, then the wall
FOOT = {'footway', 'path', 'steps', 'cycleway', 'bridleway'}
CLASS = {c: i for i, c in enumerate(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service', 'unknown', 'track', 'pedestrian'])}
SURF = ['dirt', 'road', 'walk', 'park', 'sand', 'water', 'pitch', 'rail', 'path']


def xz(lon, lat):
    return (lon - LON0) * KX, (LAT0 - lat) * KY


def project(g):
    def f(a):
        return np.column_stack([(a[:, 0] - LON0) * KX, (LAT0 - a[:, 1]) * KY])
    return shapely.make_valid(shapely.transform(g, f))


def coverage():
    c = json.load(open(os.path.join(HERE, 'coverage.json')))
    b = c['box']
    (x0, z1), (x1, z0) = xz(b[0], b[1]), xz(b[2], b[3])
    return unary_union([box(x0, z0, x1, z1)] + [LineString([xz(lo, la) for la, lo in t['line']]).buffer(t['half'], quad_segs=4) for t in c['strips']])


COVER = coverage()


class Raster:
    """One of satellite.py's rasters, looked up in map metres."""
    def __init__(self, name):
        import rasterio
        with rasterio.open(os.path.join(SRC.split(',')[0], name)) as r:
            self.a = r.read()
            t = r.transform
        self.px = t.a * KX
        self.x0, self.z0 = xz(t.c, t.f)

    def at(self, x, z):
        i = np.clip(((np.asarray(z) - self.z0) / self.px).astype(int), 0, self.a.shape[1] - 1)
        j = np.clip(((np.asarray(x) - self.x0) / self.px).astype(int), 0, self.a.shape[2] - 1)
        return self.a[:, i, j]


def paint(dn):
    """Surface reflectance (x 10 000) to display colour, 0..255 per channel."""
    v = np.clip(np.asarray(dn, float) / 10000 * 1.75, 0, 1)
    return np.where(v <= .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055) * 255


def read(name):
    out = []
    clip = box(*BBOX)
    shapely.prepare(COVER)
    rows = {}
    for folder in SRC.split(','):  # several downloads may be joined with commas
        for r in pq.read_table(os.path.join(folder, name + '.parquet')).to_pylist():
            rows.setdefault(r['id'], r)
    for r in rows.values():
        g = shapely.from_wkb(r['geometry'])
        if g.geom_type in ('Polygon', 'MultiPolygon') and g.area > 1e-3:
            g = shapely.make_valid(g).intersection(clip.buffer(.004))
        if g.is_empty or not g.intersects(clip):
            continue
        g = project(g)
        if r.get('class') == 'ocean' or COVER.intersects(g):
            out.append((r, g))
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


def split(r, g):
    """Cuts a railway where it goes up onto a viaduct or down into a tunnel. Yields (piece, height of the track)."""
    cuts = {0.0, 1.0}
    rules = []
    for f in r['rail_flags'] or []:
        for v in f['values']:
            rules.append((v, f.get('between') or [0, 1]))
    for l in r['level_rules'] or []:
        rules.append((l['value'] or 0, l.get('between') or [0, 1]))
    for _, b in rules:
        cuts.update(b)
    cuts = sorted(cuts)
    for a, b in zip(cuts, cuts[1:]):
        m = (a + b) / 2
        on = [v for v, w in rules if w[0] <= m <= w[1]]
        level = max([v for v in on if isinstance(v, int)], default=0)
        low = min([v for v in on if isinstance(v, int)], default=0)
        h = -9 if 'is_tunnel' in on or low < 0 else {0: 10, 1: 9.5, 2: 11.5, 3: 14.5}.get(level, 18) if 'is_bridge' in on or level > 0 else .4
        if (b - a) * g.length > 1:
            yield shapely.ops.substring(g, a, b, normalized=True), h


METRO = [('blue', 'Blue Line', '#1f63b5', True, 'Chennai Metro Line 1'), ('green', 'Green Line', '#2f9e4f', True, 'Chennai Metro Line 2'), ('yellow', 'Yellow Line', '#e3a81c', True, 'Yellow Line'),
         ('purple', 'Purple Line', '#7a3f9d', False, 'Line 3'), ('red', 'Red Line', '#c4392f', False, 'Line 5'), ('mrts', 'MRTS', '#5b6b7a', True, 'MRTS')]


# The Yellow Line runs from Poonamallee as far as Vadapalani (opened October 2026); east of it is still being built.
YELLOW_END = 80.2135


def metro(seg, infra):
    """Centre lines of the metro with track heights, and its stations. Under-construction lines are marked as such."""
    lines, stations = [], []
    for key, title, color, opened, prefix in METRO:
        bits = []
        for r, g in seg:
            nm = r['names'] or {}
            nm = dict(nm.get('common') or []).get('en') or nm.get('primary') or ''
            if r['subtype'] == 'rail' and nm.startswith(prefix) and 'proposed' not in nm and g.geom_type == 'LineString':
                bits += [(p, h, 'u/c' not in nm) for p, h in split(r, g)]
        if not bits:
            continue
        tree = STRtree([b[0] for b in bits])
        tracks = shapely.line_merge(unary_union([b[0] for b in bits]))
        tracks = sorted(tracks.geoms if hasattr(tracks, 'geoms') else [tracks], key=lambda l: -l.length)
        kept = []
        for t in tracks:
            rest = t if not kept else t.difference(unary_union([k.buffer(13) for k in kept]))
            for q in rest.geoms if hasattr(rest, 'geoms') else [rest]:
                if q.geom_type == 'LineString' and q.length > 160:
                    kept.append(q)
        for k in kept:
            other = [t for t in tracks if t is not k and t.distance(k) < 13]
            other = unary_union(other).difference(k.buffer(.4)) if other else None
            n = max(2, int(k.length // 12))
            pts, hs, up = [], [], []
            for i in range(n + 1):
                p = k.interpolate(i / n, normalized=True)
                near = [bits[j] for j in tree.query(p.buffer(9)) if bits[j][0].distance(p) < 9]
                b = min(near, key=lambda b: b[0].distance(p)) if near else bits[tree.nearest(p)]
                hs.append(b[1])
                up.append(opened and b[2] and (key != 'yellow' or p.x < xz(YELLOW_END, 13.05)[0]))
                if other is not None and not other.is_empty and 1 < other.distance(p) < 12:
                    q = shapely.ops.nearest_points(other, p)[0]
                    p = Point((p.x + q.x) / 2, (p.y + q.y) / 2)
                pts.append((p.x, p.y))
            smooth = lambda a, w: np.convolve(np.pad(a, w, 'edge'), np.ones(2 * w + 1) / (2 * w + 1), 'valid')
            hs = smooth(smooth(np.array(hs, float), 5), 4)
            pts = np.array(pts)
            pts = np.column_stack([smooth(pts[:, 0], 2), smooth(pts[:, 1], 2)])
            inside = shapely.contains_xy(COVER.buffer(400), pts[:, 0], pts[:, 1])
            up = np.convolve(np.pad(np.array(up, float), 8, 'edge'), np.ones(17) / 17, 'valid') > .5
            run = []
            for i in range(len(pts) + 1):
                if i < len(pts) and inside[i] and (not run or up[i] == up[run[0]]):
                    run.append(i)
                    continue
                if len(run) > 12:
                    lines.append(dict(id=key, name=title, color=color, open=bool(up[run[0]]), pts=[round(float(v), 1) for j in run for v in (pts[j, 0], pts[j, 1], hs[j])]))
                # Where building work begins the next piece takes over from the last point.
                run = [i] if i < len(pts) and inside[i] else []
    paths = [(l, LineString([(l['pts'][i], l['pts'][i + 1]) for i in range(0, len(l['pts']), 3)])) for l in lines]
    seen = []
    for r, g in infra + G['stations']:
        nm = r['names'] or {}
        nm = dict(nm.get('common') or []).get('en') or nm.get('primary')
        if r['class'] not in ('subway_station', 'railway_station') or not nm:
            continue
        c = g.centroid
        close = [(p.distance(c), l, p) for l, p in paths if p.distance(c) < (95 if l['id'] != 'mrts' or r['class'] == 'railway_station' else 0)]
        for d, l, p in sorted(close, key=lambda t: (round(t[0] / 25), not t[1]['open'], t[0]))[:3]:
            if any(s['line'] == l['id'] and math.hypot(s['x'] - c.x, s['z'] - c.y) < 260 for s in stations):
                continue
            s = p.project(c)
            q, a, b = p.interpolate(s), p.interpolate(max(0, s - 15)), p.interpolate(min(p.length, s + 15))
            i = min(len(l['pts']) // 3 - 1, int(round(s / 12)))
            stations.append(dict(name=nm.replace(' Metro Station', '').replace(' Metro', ''), line=l['id'], open=l['open'], x=round(q.x, 1), z=round(q.y, 1), h=round(l['pts'][i * 3 + 2], 1), angle=round(math.atan2(b.y - a.y, b.x - a.x), 3), at=[lines.index(l), round(s, 1)]))
    return lines, stations


def measure(tall, p):
    """Height of a building in the satellite height map, metres: the upper part of what lies inside its outline."""
    if p.area < 24:
        return None
    a, b, c, d = p.bounds
    s = 2 if p.area < 900 else 4
    X, Z = np.meshgrid(np.arange(a + s / 2, c, s), np.arange(b + s / 2, d, s))
    X, Z = X.ravel(), Z.ravel()
    k = shapely.contains_xy(p, X, Z)
    if not k.any():
        return None
    v = tall.at(X[k], Z[k])[0] / 2
    v = v[v > 1.2]
    if len(v) < max(1, k.sum() * .16):
        return None
    t = float(np.percentile(v, 78))
    # Against 2 000 buildings of known height the map is true from seven floors up and a little low below that.
    return t * (1.12 if t < 16 else 1.05)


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
        elif cls == 'runway':
            roads.append(line.buffer(w / 2, cap_style='flat'))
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
    keep_out = unary_union([road.buffer(.5)] + pick('viaduct'))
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
    # IT campuses are landscaped: a paved apron round each block, lawns and trees beyond.
    lawn = unary_union(pick('campus') or [Polygon()])
    if not lawn.is_empty:
        apron = solid.buffer(6, join_style='mitre').intersection(lawn).difference(unary_union([hard, water, solid]))
        path = unary_union([path, apron])
        park = unary_union([park, lawn.difference(unary_union([hard, water, apron, solid]))])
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
    trees = plant(x0, z0, unary_union([road.buffer(.5), water, rail.buffer(1), G['viaduct_u'].intersection(near) if not G['viaduct_u'].is_empty else Polygon()]), solid, ocean)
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
            if rc in FOOT or rc in ('rail', 'runway'):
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
        roof = paint(G['colour'].at(g.centroid.x, g.centroid.y)[:3])
        out += struct.pack('<BBBBBBBBB', len(c), min(255, floors), kind, front, min(255, max(0, int(dist * 10))), cls, *(int(v) for v in roof))
        out += np.round((c - [x0, z0]) * 50).astype(np.int16).tobytes()  # 2 cm; may stick out of the tile
    for k in kerbs:
        out += struct.pack('<H', len(k)) + k.tobytes()
    out += (np.clip(trees, 0, TILE) * Q).astype(np.uint16).tobytes()  # height too, in centimetres
    out += grid.tobytes()
    return key, bytes(out)


def plant(x0, z0, keep_off, solid, ocean):
    """Trees where the canopy map has a crown: x, z from the tile's corner and height, in metres."""
    c = G['canopy']
    n = int(TILE / c.px)
    gx = x0 + (np.arange(n) + .5) * c.px
    gz = z0 + (np.arange(n) + .5) * c.px
    X, Z = np.meshgrid(gx, gz)
    h = c.at(X.ravel(), Z.ravel())[0].reshape(n, n) / 4
    # A crown is a local high point; big crowns stand further apart.
    pad = np.pad(h, 3, 'constant')
    top = np.max([pad[3 + i:3 + i + n, 3 + j:3 + j + n] for i in range(-3, 4) for j in range(-3, 4) if i * i + j * j <= (9 if (i or j) else 0)], axis=0)
    jitter = np.random.default_rng(abs(int(x0 * 7 + z0))).random((n, n)) * 1e-3
    peak = np.argwhere((h >= 2.8) & (h >= top))
    order = np.argsort([-(h[i, j] + jitter[i, j]) for i, j in peak]) if len(peak) else []
    barred = unary_union([keep_off, solid.buffer(.9), ocean])
    shapely.prepare(barred)
    out, spots = [], []
    for k in order:
        i, j = peak[k]
        x, z, t = X[i, j], Z[i, j], h[i, j]
        gap = 3.4 + t * .22
        if any((x - a) ** 2 + (z - b) ** 2 < gap * gap for a, b in spots):
            continue
        # The crown may hang over a road or a roof; the trunk stands beside it.
        for d in (0, 1.5, 3, 4.5, 6):
            tries = [(x, z)] if d == 0 else [(x + math.cos(q * .785) * d, z + math.sin(q * .785) * d) for q in range(8)]
            ok = next(((a, b) for a, b in tries if x0 < a < x0 + TILE and z0 < b < z0 + TILE and not shapely.contains_xy(barred, a, b)), None)
            if ok:
                spots.append((x, z))
                out.append((ok[0] - x0, ok[1] - z0, min(t, 28)))
                break
        if len(out) >= 460:
            break
    return np.array(out).reshape(-1, 3)


def deflate(b):
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(bytes(b)) + c.flush()


def main():
    os.makedirs(OUT, exist_ok=True)
    seg, water, land, use, infra, build = (read(n) for n in ('segment', 'water', 'land', 'land_use', 'infrastructure', 'building'))
    x0, z1 = xz(BBOX[0], BBOX[1])
    x1, z0 = xz(BBOX[2], BBOX[3])
    G['stations'] = []
    G['ocean'] = unary_union([g for r, g in water if r['class'] == 'ocean']).buffer(0)
    G['water'] = [p for r, g in water if r['class'] not in ('ocean', 'sea', 'drain', 'swimming_pool') for p in polys(g, 20)]
    # Narrow canals are mapped as lines.
    G['water'] += [g.buffer(5) for r, g in water if r['subtype'] in ('canal', 'river') and g.geom_type == 'LineString' and r['class'] != 'drain' and not any(w.intersects(g) for w in G['water'])]
    G['sand'] = [p for r, g in land if r['subtype'] == 'sand' for p in polys(g)]
    green = {'park', 'garden', 'grass', 'village_green', 'recreation_ground', 'playground', 'cemetery', 'golf_course', 'nature_reserve', 'national_park', 'protected'}
    G['park'] = [p for r, g in use if r['class'] in green for p in polys(g, 20)] + [p for r, g in land if r['subtype'] in ('forest', 'grass', 'shrub', 'wetland') for p in polys(g, 20)]
    G['pitch'] = [p for r, g in use if r['class'] in ('pitch', 'track') for p in polys(g, 60)]
    G['canopy'], G['colour'], tall = Raster('canopy.tif'), Raster('colour.tif'), Raster('heights.tif')

    # --- streets -------------------------------------------------------------------------------------------------
    names, name_id = [''], {}
    nodes, node_id, edges = [], {}, []
    G['roads'] = []
    for r, g in seg:
        if g.geom_type != 'LineString':
            continue
        flags = {v for f in (r['road_flags'] or []) for v in f['values']}
        if r['subtype'] == 'rail':
            if r['class'] in ('standard_gauge', 'broad_gauge') and 'is_under_construction' not in {v for f in (r['rail_flags'] or []) for v in f['values']}:
                G['roads'] += [(p, 'rail', 3, 0) for p, h in split(r, g) if h == .4]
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
            if not COVER.contains(part):
                continue  # runs off the map
            if oneway < 0:
                pts, ends = pts[::-1], ends[::-1]
            edges.append((ends[0], ends[1], CLASS[c], 1 if oneway else 0, width, name_id.get(nm, 0), pts))
    for r, g in infra:
        if r['class'] == 'runway' and g.geom_type == 'LineString':
            G['roads'].append((g, 'runway', 45, 0))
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
    spec = json.load(open(os.path.join(HERE, 'landmarks.json')))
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
    # --- famous buildings with a model of their own: exact outlines, one or many to a site ------------------------------
    sites = []

    def footprint(g):
        g = shapely.geometry.polygon.orient(g.simplify(.35), 1)
        rr = np.asarray(g.minimum_rotated_rectangle.exterior.coords)[:4]
        a, b = rr[1] - rr[0], rr[2] - rr[1]
        if np.hypot(*a) < np.hypot(*b):
            a, b = b, a
        c = rr.mean(0)
        return dict(x=round(float(c[0]), 2), z=round(float(c[1]), 2), long=round(float(np.hypot(*a)), 2), short=round(float(np.hypot(*b)), 2), angle=round(math.atan2(a[1], a[0]), 4),
                    shape=[[round(float(u - c[0]), 2), round(float(v - c[1]), 2)] for u, v in np.asarray(g.exterior.coords)[:-1]])

    for m in json.load(open(os.path.join(HERE, 'sites.json'))):
        found = []
        for la, lo in m.get('at', []):
            p = Point(xz(lo, la))
            found.append(min((q for r, g in build for q in polys(g, 40) if q.distance(p) < 20), key=lambda q: (q.distance(p), q.centroid.distance(p))))
        if 'within' in m:
            la, lo, radius, least = m['within']
            p = Point(xz(lo, la))
            zone = min((q for r, g in use for q in polys(g) if q.distance(p) < 12 and q.area > 5000), key=lambda q: (q.distance(p), q.area)).buffer(3)
            found += [q for r, g in build for q in polys(g, least) if q.centroid.distance(p) < radius and zone.contains(q.centroid)]
        sites.append(dict(id=m['id'], parts=[footprint(q) for q in found]))
        cleared += [q.buffer(.5) for q in found]
        if 'clear' in m:  # a forecourt with something of ours on it
            cleared.append(Point(xz(m['clear'][1], m['clear'][0])).buffer(m['clear'][2]))
        print('site', m['id'], len(found), [round(q.area) for q in found][:12])
    # The airport's terminals get models of their own.
    T = transit.load(SRC.split(',')[0])
    ends = [(name, Polygon([xz(*q) for q in p])) for kind, name, p in T['air'] if kind == 'terminal' and 'Cargo' not in name and len(p) > 3]
    sites.append(dict(id='airport', names=[n for n, _ in ends], parts=[footprint(g.buffer(0)) for _, g in ends]))
    cleared += [g.buffer(2) for _, g in ends]
    air = transit.airport(T, xz)
    json.dump(air, open(os.path.join(OUT, 'airport.json'), 'w'), separators=(',', ':'))
    cleared += [Polygon(list(zip(a[::2], a[1::2]))).buffer(1) for a in air['aprons'] if len(a) > 6]
    clear = unary_union(cleared)
    shapely.prepare(clear)

    # --- temples, churches and mosques: each on its real plot, facing its street --------------------------------------
    worship, taken = [], []
    outlines = [q for r, g in build for q in polys(g, 9)]
    outline_t = STRtree(outlines)
    streets_t = STRtree([r[0] for r in G['roads'] if r[1] not in FOOT and r[1] not in ('rail', 'runway')])
    lanes = [r for r in G['roads'] if r[1] not in FOOT and r[1] not in ('rail', 'runway')]
    first = SRC.split(',')[0]
    known = [(q, 6) for q in json.load(open(os.path.join(first, 'worship.json')))]
    for f in sorted(os.listdir(first)):  # from places.py; pins, so not beside one that OpenStreetMap already has
        if f.startswith('worship-'):
            known += [(q, 45) for q in json.load(open(os.path.join(first, f)))]
    for (lo, la, kind, name), apart in known:
        p = Point(xz(lo, la))
        if not COVER.contains(p) or clear.distance(p) < 12 or any(p.distance(t) < apart for t in taken):
            continue
        near = [outlines[i] for i in outline_t.query(p.buffer(12)) if outlines[i].distance(p) < 11 and 14 < outlines[i].area < 2200]
        if near:
            g = min(near, key=lambda q: (round(q.distance(p)), abs(q.area - 150)))
        else:  # not drawn on the map: a small shrine beside the road, if there is room for one
            g = p.buffer(2.6, cap_style='square')
            if len(outline_t.query(g.buffer(.6), predicate='intersects')):
                continue
        j = streets_t.query_nearest(g.centroid, max_distance=90)
        if not len(j):
            continue
        line, _, w, _ = lanes[int(j[0])]
        if line.distance(g) < w / 2 + .3:
            g = max(polys(g.difference(line.buffer(w / 2 + .5))) or [Polygon()], key=lambda q: q.area)
            if g.area < 9:
                continue
        c = g.centroid
        to = shapely.ops.nearest_points(line, c)[0]
        rr = np.asarray(g.minimum_rotated_rectangle.exterior.coords)[:4]
        mid = rr.mean(0)
        a, b = rr[1] - rr[0], rr[2] - rr[1]
        want = np.array([to.x - c.x, to.y - c.y])
        axis, side = max(((v, o) for v, o in ((a, b), (-a, b), (b, a), (-b, a))), key=lambda t: np.dot(t[0], want) / (np.hypot(*t[0]) + 1e-6))
        taken.append(g)
        worship.append([kind, round(float(mid[0]), 1), round(float(mid[1]), 1), round(math.atan2(axis[0], axis[1]), 3), round(float(np.hypot(*side)), 1), round(float(np.hypot(*axis)), 1), name])
    # Petrol stations: a canopy on the real spot, long side to the road.
    for lo, la, what, name in json.load(open(os.path.join(SRC.split(',')[0], 'pois.json'))):
        p = Point(xz(lo, la))
        if what != 'fuel' or not COVER.contains(p) or clear.distance(p) < 12 or any(p.distance(t) < 14 for t in taken):
            continue
        j = [i for i in streets_t.query(p.buffer(45)) if lanes[i][1] not in ('service', 'track', 'unknown')]
        if not j:
            continue
        line, _, w, _ = lanes[min(j, key=lambda i: lanes[i][0].distance(p))]
        q = shapely.ops.nearest_points(line, p)[0]
        v = np.array([q.x - p.x, q.y - p.y])
        off = float(np.hypot(*v))
        if off < 1:
            continue
        v /= off
        back = max(off, w / 2 + 8.5)
        c = np.array([q.x, q.y]) - v * back
        s = np.array([v[1], -v[0]])
        g = Polygon([c + s * a * 7 + v * b * 4.5 for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        if any(lanes[i][0].distance(g) < lanes[i][2] / 2 for i in streets_t.query(g.buffer(9)) if lanes[i][1] != 'service'):
            continue
        taken.append(g)
        worship.append(['fuel', round(float(c[0]), 1), round(float(c[1]), 1), round(math.atan2(v[0], v[1]), 3), 14, 9, name])
    json.dump(worship, open(os.path.join(OUT, 'worship.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print('worship', len(worship))
    clear = unary_union([clear] + [t.buffer(.4) for t in taken])
    shapely.prepare(clear)

    # --- IT campuses: their real blocks become glass offices --------------------------------------------------------
    campuses, offices = [], []
    for m in json.load(open(os.path.join(HERE, 'campuses.json'))):
        x, z = xz(m['at'][1], m['at'][0])
        p = Point(x, z)
        rec = dict(id=m['id'], name=m['name'], icon='🏢' if 'floors' in m else '📍', kind='it', area=m['area'], x=round(x, 1), z=round(z, 1), size=m.get('size', 30))
        if 'floors' in m:
            cand = [q for r, g in (build if m.get('building') else use) for q in polys(g) if q.distance(p) < 12 and q.area > 1500]
            g = min(cand, key=lambda q: (q.distance(p), q.area))
            offices.append((g.buffer(4), m['floors']))
            rec['floors'] = m['floors']
            G.setdefault('zones', []).append(g)
            inside = [q for r, b in build if b.intersects(g) for q in polys(b, 300) if g.buffer(4).contains(q.centroid)]
            if inside:  # stand back from the biggest block
                big = max(inside, key=lambda q: q.area)
                rec.update(x=round(big.centroid.x, 1), z=round(big.centroid.y, 1), size=round(math.sqrt(big.area) * .62))
            print('campus', m['id'], 'blocks', len(inside), 'ha', round(g.area / 1e4, 1))
        campuses.append(rec)
    for r, g in use:
        nm = ((r['names'] or {}).get('primary') or '').lower()
        if r['class'] == 'commercial' and ('it park' in nm or 'tech' in nm or 'info' in nm or 'cognizant' in nm):
            offices += [(q, 8) for q in polys(g, 1000)]
    office_t = STRtree([o[0] for o in offices])
    learned = STRtree([g for r, g in use if r['class'] in ('university', 'college', 'school', 'hospital', 'military') and g.geom_type != 'Point'] + [Point(xz(80.0985, 13.1772)).buffer(420)])

    # --- buildings: heights are mostly unmapped, so they are estimated from size and street ------------------------
    works = STRtree([q for r, g in use if r['class'] == 'industrial' for q in polys(g)])
    G['buildings'] = []
    named = []
    big_roads = STRtree([r[0] for r in G['roads'] if r[1] in ('primary', 'secondary', 'trunk')])
    glass = {'commercial', 'office', 'hotel'}
    civic = {'school', 'university', 'college', 'hospital', 'church', 'temple', 'mosque', 'public', 'library', 'post_office', 'government', 'train_station'}
    known = measured = 0
    for r, g in build:
        for p in polys(g, 8):
            c = p.centroid
            if (clear.intersects(p) and (clear.contains(c) or p.intersection(clear).area > p.area * .4)) or p.area > 60000 or r['class'] == 'roof':
                continue
            a = p.area
            u = rnd(c.x, c.y)
            main = len(big_roads.query(p.buffer(18), predicate='intersects')) > 0
            if r['num_floors']:
                floors, known = r['num_floors'], known + 1
            elif r['height']:
                floors = max(1, round(r['height'] / 3.2))
            elif (seen := measure(tall, p)) is not None:
                floors, measured = max(1, round(seen / 3.15)), measured + 1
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
            # Nothing here is a needle: a small footprint with a very tall reading is a mast, a tank or a neighbour's height.
            if not r['num_floors']:
                floors = min(floors, int(3 + math.sqrt(a) * .55))
            cls = r['class']
            at_work = [offices[j] for j in office_t.query(c, predicate='within')] if a > 260 else []
            if at_work and cls not in ('hospital', 'dormitory', 'apartments', 'parking', 'temple'):
                kind = 3
                if not r['num_floors'] and floors < 3:
                    floors = max(3, at_work[0][1] + int(u * 5) - 2 - (3 if a < 700 else 0))
            elif cls in civic or a > 60 and (len(learned.query(c, predicate='within')) or len(office_t.query(c, predicate='within'))):
                kind = 4
            elif floors > 4 and (a > 2600 or cls in ('industrial', 'warehouse') and a > 700):
                kind = 3  # nothing this tall is a shed: a hotel, a mall, an office block
            elif a > 2600 or cls in ('industrial', 'warehouse', 'garage') or (a > 300 and floors < 3 and cls not in glass and len(works.query(c, predicate='within'))):
                kind = 5
            elif cls in glass and a > 250 or (main and 380 < a < 2600 and u > .72):
                kind = 3
                floors = max(floors, 3)
            elif a < 28:
                kind = 6
            elif main and a > 40:
                kind = 1
            elif a > 260:
                kind = 2
            else:
                kind = 0
            title = r['names'] and (dict(r['names'].get('common') or []).get('en') or r['names'].get('primary'))
            if title and a > 350 and (kind in (3, 5) or cls in glass) and len(title) < 32:
                named.append((len(G['buildings']), title))
            G['buildings'].append((p, int(max(1, floors)), kind, 0))
    G['buildings_t'] = STRtree([b[0] for b in G['buildings']])
    G['campus'] = [o[0].buffer(-4) for o in offices]
    for k in ('water', 'sand', 'park', 'pitch', 'campus'):
        G[k + '_t'] = STRtree(G[k])
    print('buildings', len(G['buildings']), 'with mapped floors', known, 'measured from space', measured)

    # Shoreline: easternmost land for every 16 m of latitude (few enough points for a phone's texture limit).
    zs = np.arange(math.floor(z0 / 16) * 16 - 400, z1 + 400, 16.0)
    coast = []
    for z in zs:
        hit = G['ocean'].intersection(LineString([(x0 - 100, z), (x1 + 6000, z)]))
        coast.append(hit.bounds[0] if not hit.is_empty else np.nan)
    coast = np.array(coast)
    ok = ~np.isnan(coast)
    coast = np.interp(zs, zs[ok], coast[ok])
    k = 3
    coast = np.array([np.median(coast[max(0, i - k):i + k + 1]) for i in range(len(coast))])
    coast = np.convolve(np.pad(coast, 3, 'edge'), np.ones(7) / 7, 'valid')
    G['shore'] = LineString(np.column_stack([coast, zs]))

    # Nothing stands under or through a viaduct or an elevated station.
    tracks, stops = metro(seg, infra)
    locals_, halts = transit.suburban(T, xz, COVER)
    for h in halts:
        h['at'][0] += len(tracks)
    tracks += locals_
    stops += halts
    # Where roads go over the rails: vehicles wait for the train.
    gates = []
    rails = [LineString([(p[i], p[i + 1]) for i in range(0, len(p), 3)]) for p in (t['pts'] for t in locals_)]
    for i, e in enumerate(edges):
        if e[2] <= CLASS['living_street']:
            for l in rails:
                q = LineString(e[6]).intersection(l)
                if not q.is_empty:
                    c = q.centroid
                    gates.append([i, round(LineString(e[6]).project(c), 1), round(c.x, 1), round(c.y, 1)])
    print('level crossings', len(gates))
    json.dump(transit.buses(T, xz, edges, CLASS), open(os.path.join(OUT, 'busroutes.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    G['viaduct'] = [LineString([(p[i], p[i + 1]), (p[i + 3], p[i + 4])]).buffer(6) for p in (t['pts'] for t in tracks) for i in range(0, len(p) - 3, 3) if p[i + 2] > 5]
    for s in stops:
        if s['h'] > 5:
            c, n = math.cos(s['angle']) * 65, math.sin(s['angle']) * 65
            G['viaduct'].append(LineString([(s['x'] - c, s['z'] - n), (s['x'] + c, s['z'] + n)]).buffer(10, cap_style='flat'))
    # Nor on the suburban tracks and platforms, or on the taxiways.
    for l in rails:
        G['viaduct'] += [shapely.ops.substring(l, a, min(l.length, a + 60)).buffer(5.5, cap_style='flat') for a in np.arange(0, l.length - 1, 60)]
    for s in halts:
        c, n = math.cos(s['angle']) * 112, math.sin(s['angle']) * 112
        G['viaduct'].append(LineString([(s['x'] - c, s['z'] - n), (s['x'] + c, s['z'] + n)]).buffer(10.5, cap_style='flat'))
    G['viaduct'] += [LineString(list(zip(a[::2], a[1::2]))).buffer(14) for a in air['taxi'] if len(a) > 3]
    G['viaduct_t'] = STRtree(G['viaduct'])
    G['viaduct_u'] = unary_union([g.buffer(1.5) for g in G['viaduct']])
    shapely.prepare(G['viaduct_u'])

    # --- tiles, four by four to a file ------------------------------------------------------------------------------
    keys = [(tx, tz) for tz in range(math.floor(z0 / TILE), math.ceil(z1 / TILE)) for tx in range(math.floor(x0 / TILE), math.ceil(x1 / TILE))]
    land_box = COVER
    shapely.prepare(land_box)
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

    # --- the colour of the ground from space, laid over the whole map ----------------------------------------------------
    from PIL import Image
    px = 16
    W, H = int((x1 - x0) / px), int((z1 - z0) / px)
    X, Z = np.meshgrid(x0 + (np.arange(W) + .5) * px, z0 + (np.arange(H) + .5) * px)
    c = np.stack([G['colour'].at(X.ravel(), Z.ravel() + d)[:3] for d in (-4, 4)]).mean(0)
    Image.fromarray(paint(c).T.reshape(H, W, 3).astype(np.uint8)).save(os.path.join(OUT, 'ground.webp'), quality=82, method=6)

    # --- shop names: each on the street wall of the building it is in ----------------------------------------------------
    fronts = STRtree([b[0] for b in G['buildings']])
    walls_t = STRtree([r[0] for r in G['roads'] if r[1] not in FOOT and r[1] not in ('rail', 'runway')])
    ways = [r for r in G['roads'] if r[1] not in FOOT and r[1] not in ('rail', 'runway')]
    signs, used = [], defaultdict(list)
    first = SRC.split(',')[0]
    pois = json.load(open(os.path.join(first, 'pois.json')))
    for f in sorted(os.listdir(first)):  # what places.py picked for single areas; OpenStreetMap goes first
        if f.startswith('pois-'):
            plain = lambda t: ''.join(ch for ch in t.lower() if ch.isalpha())[:8]
            have = defaultdict(list)
            for q in pois:
                have[plain(q[3])].append(q)
            pois += [q for q in json.load(open(os.path.join(first, f))) if not any(abs(q[0] - h[0]) < .0009 and abs(q[1] - h[1]) < .0009 for h in have[plain(q[3])])]
    for lo, la, what, name in pois:
        p = Point(xz(lo, la))
        if not COVER.contains(p):
            continue
        near = [i for i in fronts.query(p.buffer(22)) if G['buildings'][i][0].distance(p) < 20]
        if not near:
            continue
        i = min(near, key=lambda i: G['buildings'][i][0].distance(p))
        c = np.asarray(shapely.geometry.polygon.orient(G['buildings'][i][0].simplify(.35), 1).exterior.coords)
        best = None
        for a, b in zip(c, c[1:]):
            ln = float(np.hypot(*(b - a)))
            if ln < 2.4:
                continue
            m = Point(*(a + b) / 2)
            out = np.array([(b - a)[1], -(b - a)[0]]) / ln
            j = walls_t.query_nearest(Point(*((a + b) / 2 + out * 2)), max_distance=40)
            d = ways[j[0]][0].distance(Point(*((a + b) / 2 + out * 2))) if len(j) else 60
            score = d + LineString([a, b]).distance(p) * .7 - min(ln, 12) * .3
            if best is None or score < best[0]:
                best = (score, a, b, ln, out)
        if not best:
            continue
        _, a, b, ln, out = best
        width = min(ln - .3, 5.2)
        s = float(np.clip(np.dot(np.array([p.x, p.y]) - a, b - a) / ln, width / 2 + .1, ln - width / 2 - .1))
        # Neighbours on one wall stand side by side, then one above the other.
        row, taken = 0, used[(i, round(float(a[0]), 1), round(float(a[1]), 1))]
        spots = [s] + [v for k in range(1, 9) for v in (s + k * width, s - k * width) if width / 2 <= v <= ln - width / 2]
        floors = G['buildings'][i][1]
        place = next(((v, r) for r in range(min(3, floors)) for v in spots if all(q[1] != r or abs(q[0] - v) >= width * .98 for q in taken)), None)
        if place is None:
            continue
        s, row = place
        taken.append(place)
        q = a + (b - a) * s / ln
        # Open ground in front, for a counter and what is on show.
        ahead = LineString([q + out * .3, q + out * 6])
        room = min([ways[j][0].buffer(ways[j][2] / 2).distance(Point(*q)) for j in walls_t.query(ahead.buffer(8))] + [G['buildings'][j][0].distance(Point(*(q + out * .4))) + .4 for j in fronts.query(ahead) if j != i and G['buildings'][j][0].intersects(ahead)] + [6])
        signs.append([round(float(q[0]), 1), round(float(q[1]), 1), round(math.atan2(out[0], out[1]), 2), round(width, 1), row, what, name, round(room, 1)])
    # Names of office blocks and works, high on the wall that faces the biggest street near by.
    for i, name in named:
        g, floors, kind, _ = G['buildings'][i]
        c = np.asarray(shapely.geometry.polygon.orient(g.simplify(.6), 1).exterior.coords)
        best = None
        for a, b in zip(c, c[1:]):
            ln = float(np.hypot(*(b - a)))
            if ln < 7:
                continue
            out = np.array([(b - a)[1], -(b - a)[0]]) / ln
            q = (a + b) / 2
            seen_from = min([ways[j][0].distance(Point(*(q + out * 4))) + CLASS[ways[j][1]] * 9 for j in walls_t.query(Point(*q).buffer(70))] + [200])
            if best is None or seen_from - ln * .4 < best[0]:
                best = (seen_from - ln * .4, q, out, ln)
        if best:
            _, q, out, ln = best
            top = floors * 3.6 + 1 if kind == 3 else max(5.5, floors * 3.4) if kind == 5 else floors * 3.1
            signs.append([round(float(q[0]), 1), round(float(q[1]), 1), round(math.atan2(out[0], out[1]), 2), round(min(ln * .7, 5 + len(name) * .28), 1), round((top - .75 - 3.47) / 3.1, 2), 'building', name, 0])
    json.dump(signs, open(os.path.join(OUT, 'signs.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print('signs', len(signs))

    # --- bus stops: on the left of the road, a distance along one directed edge ------------------------------------------
    wide = [i for i, q in enumerate(edges) if q[2] in {CLASS[c] for c in ('trunk', 'primary', 'secondary', 'tertiary')} and LineString(q[6]).length > 14]
    lines_t = STRtree([LineString(edges[i][6]) for i in wide])
    stops_out, seen = [], []
    for lo, la, name in json.load(open(os.path.join(SRC.split(',')[0], 'busstops.json'))):
        p = Point(xz(lo, la))
        j = lines_t.query_nearest(p, max_distance=30)
        if not len(j) or not COVER.contains(p):
            continue
        i = wide[int(j[0])]
        line = LineString(edges[i][6])
        s = float(np.clip(line.project(p), 7, line.length - 7))
        a, b = line.interpolate(s - 1), line.interpolate(s + 1)
        left = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x) > 0  # x east, z south
        back = not left and not edges[i][3]
        d = i * 2 + (1 if back else 0)
        if any(abs(p.x - q[0]) + abs(p.y - q[1]) < 45 and q[2] == name for q in seen):
            continue
        seen.append((p.x, p.y, name))
        near = [q[1] for q in T['stops'] if math.hypot(xz(*q[0])[0] - p.x, xz(*q[0])[1] - p.y) < 45]
        refs = list(dict.fromkeys(r.strip().replace(' ', '') for q in near for r in q.split(';') if r.strip()))
        stops_out.append([d, round(line.length - s if back else s, 1), name] + ([';'.join(refs[:12])] if refs else []))
    json.dump(stops_out, open(os.path.join(OUT, 'busstops.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print('bus stops', len(stops_out))

    # --- street network -----------------------------------------------------------------------------------------------
    blob = bytearray(struct.pack('<II', len(nodes), len(edges)))
    blob += (np.round(np.array(nodes) * 10)).astype(np.int32).tobytes()  # 10 cm
    blob += bytes(1 if i in lit else 0 for i in range(len(nodes)))
    e = np.array([(a, b) for a, b, *_ in edges], np.uint32)
    blob += e.tobytes()
    blob += bytes(c | (o << 4) for _, _, c, o, *_ in edges)
    blob += bytes(int(min(255, round(q[4] * 8))) for q in edges)
    blob += np.array([q[5] for q in edges], np.uint16).tobytes()
    blob += np.array([len(q[6]) for q in edges], np.uint16).tobytes()
    # Points as steps of 10 cm from the one before; the first from the edge's start node.
    steps = []
    for q in edges:
        a = np.round(q[6] * 10).astype(np.int64)
        steps.append(np.diff(a, axis=0, prepend=np.round(np.array([nodes[q[0]]]) * 10).astype(np.int64)))
    steps = np.concatenate(steps)
    assert np.abs(steps).max() < 32767
    blob += steps.astype(np.int16).tobytes()
    open(os.path.join(OUT, 'streets.bin'), 'wb').write(deflate(blob))

    print('metro', [(t['id'], t['open'], len(t['pts']) // 3 * 12) for t in tracks], 'stations', len(stops))

    def outline(gs, tol, least):
        u = unary_union(gs).intersection(COVER.buffer(300)).simplify(tol)
        return [[int(round(v)) for q in np.asarray(p.exterior.coords)[:-1] for v in q] for p in polys(u, least)]
    meta = dict(
        origin=[LAT0, LON0], scale=[KX, KY], tile=TILE, pack=PACK, bounds=[round(x0), round(z0), round(x1), round(z1)],
        campuses=campuses, sites=sites, metro=dict(lines=tracks, stations=stops, gates=gates), cover=outline([COVER], 20, 1000),
        packs=[f'{a}_{b}' for a, b in packs], names=names, landmarks=marks,
        coast=dict(z0=float(zs[0]), step=16, x=[round(float(v), 1) for v in coast]),
        water=outline(G['water'], 3, 150), park=outline(G['park'] + G['pitch'], 3, 250), sand=outline(G['sand'], 3, 300),
        attribution='© OpenStreetMap contributors, Overture Maps Foundation', licence='ODbL 1.0')
    json.dump(meta, open(os.path.join(OUT, 'map.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print({f: os.path.getsize(os.path.join(OUT, f)) for f in ('streets.bin', 'map.json')})


if __name__ == '__main__':
    main()
