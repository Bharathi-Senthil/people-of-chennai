"""Bus routes on our own street edges, suburban lines and the airport, from what extract-transit.py found. Used by build-map.py."""
import heapq
import json
import math
import os
import re
from collections import defaultdict

import numpy as np
from shapely import STRtree
from shapely.geometry import LineString, Point


def load(folder):
    return json.load(open(os.path.join(folder, 'transit.json')))


def shortest(graph, a, b):
    """Dijkstra. graph: node -> [(node, cost)]."""
    best, prev, heap = {a: 0.0}, {}, [(0.0, a)]
    while heap:
        c, n = heapq.heappop(heap)
        if n == b:
            out = [b]
            while out[-1] != a:
                out.append(prev[out[-1]])
            return out[::-1], c
        if c > best[n]:
            continue
        for m, w in graph[n]:
            if c + w < best.get(m, 1e18):
                best[m], prev[m] = c + w, n
                heapq.heappush(heap, (c + w, m))
    return None, 1e18


def network(lines):
    g = defaultdict(list)
    for p in lines:
        for a, b in zip(p, p[1:]):
            d = math.dist(a, b)
            g[a].append((b, d))
            g[b].append((a, d))
    return g


def densify(p, step):
    l = LineString(p)
    n = max(2, int(l.length // step))
    q = np.array([l.interpolate(i / n, normalized=True).coords[0] for i in range(n + 1)])
    return q


def smooth(a, w):
    return np.convolve(np.pad(a, w, 'edge'), np.ones(2 * w + 1) / (2 * w + 1), 'valid')


# --- suburban railway ----------------------------------------------------------------------------------------------------

SUBURBAN = [
    ('south', 'South Line', '#7b2d8b', r'^Chennai Beach - Tambaram suburban|^Tambaram - Chengalpattu suburban', 'Chennai Park', 'Paranur'),
    ('west', 'West Line', '#1d6f8a', r'^Chennai Central/ Beach - Arakkonam', 'Perambur', 'Sevvapet Road'),
]


def suburban(T, xz, cover):
    lines, stations = [], []
    where = [(Point(xz(*p)), en, ta) for p, en, ta in T['stations'] if en]
    ends = {en: p for p, en, _ in where}
    for key, title, color, rx, first, last in SUBURBAN:
        ways = [[tuple(round(v, 1) for v in xz(*q)) for q in T['ways'][str(w)]] for r in T['routes'] if r['tags']['route'] == 'train' and re.search(rx, r['tags'].get('name', '')) for w in r['ways'] if str(w) in T['ways']]
        g = network([w for w in ways if len(w) > 1])
        nodes = list(g)
        # Tracks that are not joined at a node in the data are joined where they pass within a few metres.
        tree = STRtree([Point(n) for n in nodes])
        for n in nodes:
            for j in tree.query(Point(n).buffer(7)):
                if nodes[j] != n:
                    g[n].append((nodes[j], 60 + math.dist(n, nodes[j]) * 4))
        near = lambda name: nodes[int(tree.nearest(ends[name]))]
        path, cost = shortest(g, near(first), near(last))
        if not path:
            print('suburban', key, 'no way through')
            continue
        q = densify(path, 12)
        q = np.column_stack([smooth(q[:, 0], 5), smooth(q[:, 1], 5)])
        inside = [cover.buffer(250).contains(Point(*p)) for p in q]
        run = []
        for i in range(len(q) + 1):
            if i < len(q) and inside[i]:
                run.append(i)
                continue
            if len(run) > 120:
                at = len(lines)
                lines.append(dict(id=key, name=title, color=color, open=True, ground=True, pts=[round(float(v), 2) for j in run for v in (q[j, 0], q[j, 1], .42)]))
                l = LineString(q[run])
                for p, en, ta in where:
                    if l.distance(p) > 115:
                        continue
                    s = l.project(p)
                    if s < 130 or s > l.length - 130 or any(o['at'][0] == at and abs(o['at'][1] - s) < 350 for o in stations):
                        continue
                    a, b, c = l.interpolate(s - 40), l.interpolate(s + 40), l.interpolate(s)
                    stations.append(dict(name=re.sub(r'^Saint ', 'St. ', en), ta=ta, line=key, open=True, x=round(c.x, 1), z=round(c.y, 1), h=.42, angle=round(math.atan2(b.y - a.y, b.x - a.x), 3), at=[at, round(s, 1)]))
            run = []
        print('suburban', key, round(cost), 'm', [s['name'] for s in stations if s['line'] == key])
    return lines, stations


# --- buses ----------------------------------------------------------------------------------------------------------------

PLACES = {'Tnagar': 'T. Nagar', 'T.Nagar': 'T. Nagar', 'Thiyagaraya nagar': 'T. Nagar', 'Thiyagaraya Nagar': 'T. Nagar', 'Koyambedu Chennai Mofussil Bus Terminus': 'Koyambedu CMBT', 'CMBT': 'Koyambedu CMBT', 'Ambattur O.T.': 'Ambattur OT',
          'Redhills bus terminal': 'Redhills', 'Velachery Vijaya Nagar Bus Terminus': 'Velachery', 'Tambaram Depot MEPZ': 'Tambaram MEPZ', 'Villivakkam Bus Stand': 'Villivakkam', 'Ayanavaram Bus Terminus': 'Ayanavaram', 'Besant Nagar Depot': 'Besant Nagar',
          'Avadi Terminal': 'Avadi', 'Ambathur Industrial Estate': 'Ambattur Estate', 'Ambattur Industrial Estate': 'Ambattur Estate', 'West Tambaram': 'Tambaram West', 'Mogappair west bus terminus': 'Mogappair West', 'Medavakkam Junction': 'Medavakkam'}


def buses(T, xz, edges, klass):
    """Each route's directed edges in the order a bus drives them: [number, from, to, [edge * 2 + direction ...]]."""
    keep = [i for i, e in enumerate(edges) if e[2] <= klass['living_street']]
    lines = [LineString(edges[i][6]) for i in keep]
    tree = STRtree(lines)
    out = []
    for r in T['routes']:
        t = r['tags']
        ref = (t.get('ref') or '').replace(' ', '')
        if t['route'] != 'bus' or not ref or not t.get('from') or not t.get('to') or len(r['ways']) < 12:
            continue
        ways = [[xz(*p) for p in T['ways'][str(w)]] for w in r['ways'] if str(w) in T['ways']]
        found = {}
        at = 0.0
        last = None
        for k, w in enumerate(ways):
            # Members come in driving order; a way is turned round when its end is the nearer one.
            if last is not None and math.dist(w[-1], last) < math.dist(w[0], last):
                w = w[::-1]
            elif last is None and k + 1 < len(ways):
                n = ways[k + 1]
                if min(math.dist(w[0], n[0]), math.dist(w[0], n[-1])) < min(math.dist(w[-1], n[0]), math.dist(w[-1], n[-1])):
                    w = w[::-1]
            last = w[-1]
            l = LineString(w)
            for j in tree.query(l.buffer(7), predicate='intersects'):
                m = lines[j].interpolate(.5, normalized=True)
                if l.distance(m) > 6:
                    continue
                s = l.project(m)
                a, b = l.interpolate(max(0, s - 2)), l.interpolate(min(l.length, s + 2))
                h = lines[j].length / 2
                c, d = lines[j].interpolate(max(0, h - 2)), lines[j].interpolate(h + 2)
                dot = ((b.x - a.x) * (d.x - c.x) + (b.y - a.y) * (d.y - c.y)) / (math.hypot(b.x - a.x, b.y - a.y) * math.hypot(d.x - c.x, d.y - c.y) + 1e-6)
                if abs(dot) < .8:
                    continue
                e = keep[j]
                if dot < 0 and edges[e][3]:
                    continue
                key = e * 2 + (0 if dot > 0 else 1)
                found.setdefault(key, at + s)
            at += l.length
        if len(found) < 6:
            continue
        name = lambda s: PLACES.get(s.strip(), s.strip())
        out.append([ref, name(t['from']), name(t['to']), sorted(found, key=found.get)])
    out.sort(key=lambda q: -len(q[3]))
    print('bus routes', len(out), 'numbers', len({q[0] for q in out}), 'edges with a bus', len({k for q in out for k in q[3]}))
    return out


# --- airport --------------------------------------------------------------------------------------------------------------

HOME = (80.163, 12.99)  # Meenambakkam; the air force station at Tambaram is left alone
LANDING = '07/25'


def rounded(p, reach=26):
    """Corners a nosewheel can follow: each is cut by an arc-like curve reaching up to `reach` metres back."""
    p = [np.array(q, float) for q in p]
    out = [p[0]]
    for a, b, c in zip(p, p[1:], p[2:]):
        u, v = a - b, c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        r = min(reach, lu * .48, lv * .48)
        s, e = b + u / lu * r, b + v / lv * r
        out += [(1 - t) ** 2 * s + 2 * t * (1 - t) * b + t * t * e for t in (0, .2, .4, .6, .8, 1)] if abs(np.dot(u, v) / (lu * lv)) < .999 else [b]
    return out + [p[-1]]


def airport(T, xz):
    c = Point(xz(*HOME))
    air = [[k, name, [tuple(round(v, 1) for v in xz(*q)) for q in p]] for k, name, p in T['air']]
    air = [a for a in air if Point(a[2][0]).distance(c) < 3300]
    flat = lambda p: [v for q in p for v in q]
    pick = lambda k: [a for a in air if a[0] == k]
    # Runways come in pieces: end to end they are one strip.
    runs = defaultdict(list)
    for _, name, p in pick('runway'):
        runs[name].append(p)
    runways = []
    for name, ps in runs.items():
        pts = [q for p in ps for q in p]
        a, b = max(((p, q) for p in pts for q in pts), key=lambda t: math.dist(*t))
        if b[0] < a[0]:
            a, b = b, a
        runways.append(dict(name=name, a=a, b=b, w=45))
    main = next(r for r in runways if r['name'] == LANDING)
    # Land and take off towards the west, from the end near the city.
    east, west = np.array(main['b']), np.array(main['a'])
    along = (west - east) / np.linalg.norm(west - east)
    pos = lambda p: float(np.dot(np.array(p) - east, along))
    off = lambda p: abs(float((p[0] - east[0]) * along[1] - (p[1] - east[1]) * along[0]))
    taxi = [p for _, _, p in pick('taxiway')]
    lines = [[q for i, q in enumerate(p) if not i or q != p[i - 1]] for p in taxi]
    # Points every dozen metres, so that a stand can be reached from right in front of it.
    lines = [[(round(p[0], 1), round(p[1], 1)) for a, b in zip(q, q[1:]) for k in range(max(1, int(math.dist(a, b) // 12))) for p in [np.array(a) + (np.array(b) - a) * k / max(1, int(math.dist(a, b) // 12))]] + [q[-1]] for q in lines]
    g = network(lines)
    for r in runways:  # not along or across a runway unless it must be
        l = LineString([r['a'], r['b']])
        for n in list(g):
            g[n] = [(m, w * (6 if l.distance(Point(m)) < 40 and l.distance(Point(n)) < 40 else 1)) for m, w in g[n]]
    nodes = list(g)
    tree = STRtree([Point(n) for n in nodes])
    # Close small gaps between taxiways drawn apart.
    for n in nodes:
        for j in tree.query(Point(n).buffer(14)):
            if nodes[j] != n:
                g[n].append((nodes[j], math.dist(n, nodes[j]) * 2 + 5))
    on = [n for n in nodes if off(n) < 9]
    exits = [n for n in on if pos(n) > 1500]
    entry = min(on, key=lambda n: abs(pos(n) - 60))
    stands, flights = [], []
    for kind, ref, p in air:
        if kind not in ('gate', 'parking_position') or not re.match(r'Bay', ref):
            continue
        p = p[0]
        n = nodes[int(tree.nearest(Point(p)))]
        d = math.dist(n, p)
        if d > 150 or d < 12:
            continue
        # Nose in, straight off the taxi line; the marker is where the nosewheel stops.
        stands.append(dict(bay=ref[4:], x=p[0], z=p[1], turn=math.atan2(p[0] - n[0], p[1] - n[1]), node=n))
    # Neighbours stand side by side.
    for s in stands:
        by = [o for o in stands if math.dist((o['x'], o['z']), (s['x'], s['z'])) < 110 and math.cos(o['turn'] - s['turn']) > .8]
        s['even'] = math.atan2(sum(math.sin(o['turn']) for o in by), sum(math.cos(o['turn']) for o in by))
    for s in stands:
        s['turn'] = s.pop('even')
    for s in stands:
        n = s.pop('node')
        ways_in = [(shortest(g, x, n), x) for x in sorted(exits, key=pos)[:14]]
        ways_in = [(p, c + max(0, pos(x) - 1500) * .3) for (p, c), x in ways_in if p]
        out, _ = shortest(g, n, entry)
        if not ways_in or not out:
            continue
        path = min(ways_in, key=lambda t: t[1])[0]
        tidy = lambda q: [[round(float(v), 1) for v in k] for k in rounded(LineString(q).simplify(1.2).coords)]
        if LineString(path).length < 4200 and LineString(out).length < 5200:
            flights.append(dict(bay=s['bay'], into=flat(tidy([*path, (s['x'], s['z'])])), out=flat(tidy([(s['x'], s['z']), *out]))))
    for s in stands:
        s['turn'] = round(s['turn'], 3)
    res = dict(runways=[dict(name=r['name'], a=list(r['a']), b=list(r['b']), w=r['w']) for r in runways], landing=LANDING, taxi=[flat(LineString(p).simplify(.3).coords) for p in lines if len(p) > 1], aprons=[flat(p) for _, _, p in pick('apron')],
               bridges=[flat(p) for _, _, p in pick('jet_bridge')], stands=stands, flights=flights, sock=[flat(p) for _, _, p in pick('windsock')], tower=[flat(p[:1]) for _, _, p in pick('tower')])
    print('airport', len(runways), 'runways', len(stands), 'stands', len(flights), 'with a way in and out', len(res['aprons']), 'aprons', len(res['bridges']), 'jet bridges')
    return res
