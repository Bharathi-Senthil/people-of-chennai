"""Pulls bus and suburban rail routes and the airport's layout out of an OpenStreetMap extract, for transit.py.

    pip install osmium
    python scripts/map/extract-transit.py tamil_nadu-latest.osm.pbf <data dir>
"""
import json
import sys

import osmium

W, S, E, N = 79.95, 12.70, 80.36, 13.26


class Routes(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.out = []

    def relation(self, r):
        t = r.tags
        if t.get('type') != 'route' or t.get('route') not in ('bus', 'train') or t.get('network') == 'BMTC':
            return
        self.out.append(dict(id=r.id, tags={k: t[k] for k in ('route', 'ref', 'name', 'from', 'to', 'network') if k in t}, ways=[m.ref for m in r.members if m.type == 'w']))


class Shapes(osmium.SimpleHandler):
    def __init__(self, need):
        super().__init__()
        self.need = need
        self.ways, self.air, self.stops, self.stations = {}, [], [], []

    def node(self, n):
        t = n.tags
        if not len(t) or not (W < n.location.lon < E and S < n.location.lat < N):
            return
        p = [round(n.location.lon, 6), round(n.location.lat, 6)]
        if t.get('aeroway') in ('gate', 'parking_position', 'windsock', 'tower'):
            self.air.append([t['aeroway'], t.get('ref') or '', [p]])
        if t.get('railway') in ('station', 'halt') and t.get('station') != 'subway':
            self.stations.append([p, t.get('name:en') or t.get('name') or '', t.get('name:ta') or ''])
        if t.get('route_ref') and (t.get('highway') == 'bus_stop' or t.get('public_transport') == 'platform'):
            self.stops.append([p, t['route_ref']])

    def way(self, w):
        t = w.tags
        air = t.get('aeroway')
        if w.id not in self.need and air not in ('runway', 'taxiway', 'apron', 'terminal', 'jet_bridge', 'hangar'):
            return
        p = [[round(n.lon, 6), round(n.lat, 6)] for n in w.nodes if n.location.valid()]
        if len(p) < 2:
            return
        if w.id in self.need:
            self.ways[w.id] = p
        if air and W < p[0][0] < E and S < p[0][1] < N:
            self.air.append([air, t.get('name') or t.get('ref') or '', p])


routes = Routes()
routes.apply_file(sys.argv[1])
s = Shapes({w for r in routes.out for w in r['ways']})
s.apply_file(sys.argv[1], locations=True)
json.dump(dict(routes=routes.out, ways=s.ways, air=s.air, stops=s.stops, stations=s.stations), open(sys.argv[2] + '/transit.json', 'w'), ensure_ascii=False)
print(len(routes.out), 'routes', len(s.ways), 'ways', len(s.air), 'airport features', len(s.stations), 'stations', len(s.stops), 'stops with route numbers')
