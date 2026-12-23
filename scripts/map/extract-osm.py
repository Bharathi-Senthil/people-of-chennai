"""Pulls named shops, eateries and services (for the signboards), places of worship and bus stops out of an OpenStreetMap extract.

    pip install osmium
    python scripts/map/extract-osm.py tamil_nadu-latest.osm.pbf <data dir>

The extract is https://download.openstreetmap.fr/extracts/asia/india/tamil_nadu-latest.osm.pbf (ODbL).
Businesses only: nothing that is just a person's name, such as a doctor's or lawyer's chamber.
"""
import json
import sys

import osmium

W, S, E, N = 80.02, 12.79, 80.31, 13.21
AMENITY = {'restaurant', 'fast_food', 'cafe', 'bank', 'pharmacy', 'fuel', 'cinema', 'food_court', 'ice_cream', 'bar', 'pub', 'post_office', 'hospital', 'clinic', 'marketplace', 'atm', 'library', 'theatre'}
SKIP = {'vacant', 'yes;vacant'}


class Shops(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.out = []
        self.stops = []
        self.worship = []

    def take(self, t, x, y):
        if not (W < x < E and S < y < N):
            return
        if t.get('amenity') == 'place_of_worship' or t.get('building') in ('temple', 'church', 'mosque'):
            kind = {'hindu': 'temple', 'jain': 'temple', 'christian': 'church', 'muslim': 'mosque'}.get(t.get('religion') or '') or t.get('building')
            if kind in ('temple', 'church', 'mosque'):
                self.worship.append([round(x, 6), round(y, 6), kind, (t.get('name:en') or t.get('name') or '').strip()])
            return
        kind = 'shop' if t.get('shop') and t['shop'] not in SKIP else None
        what = t.get('shop')
        if not kind and t.get('amenity') in AMENITY:
            kind, what = 'amenity', t['amenity']
        if not kind and t.get('tourism') in ('hotel', 'guest_house', 'museum'):
            kind, what = 'tourism', t['tourism']
        name = t.get('name:en') or t.get('name')
        if kind and name and len(name) < 60:
            self.out.append([round(x, 6), round(y, 6), what, name.strip()])

    def node(self, n):
        t = n.tags
        name = t.get('name:en') or t.get('name')
        if name and (t.get('highway') == 'bus_stop' or (t.get('public_transport') == 'platform' and t.get('bus') == 'yes')) and W < n.location.lon < E and S < n.location.lat < N:
            self.stops.append([round(n.location.lon, 6), round(n.location.lat, 6), name.strip()])
            return
        if 'name' in n.tags or 'name:en' in n.tags or t.get('amenity') == 'place_of_worship':
            self.take(n.tags, n.location.lon, n.location.lat)

    def way(self, w):
        if w.tags.get('amenity') == 'place_of_worship' or w.tags.get('building') in ('temple', 'church', 'mosque') or ('name' in w.tags or 'name:en' in w.tags) and ('shop' in w.tags or 'amenity' in w.tags or 'tourism' in w.tags):
            p = [(n.lon, n.lat) for n in w.nodes if n.location.valid()]
            if p:
                self.take(w.tags, sum(a for a, _ in p) / len(p), sum(b for _, b in p) / len(p))


h = Shops()
h.apply_file(sys.argv[1], locations=True)
json.dump(h.out, open(sys.argv[2] + '/pois.json', 'w'), ensure_ascii=False)
json.dump(h.stops, open(sys.argv[2] + '/busstops.json', 'w'), ensure_ascii=False)
json.dump(h.worship, open(sys.argv[2] + '/worship.json', 'w'), ensure_ascii=False)
print(len(h.worship), 'places of worship')
print(len(h.out), 'named places', len(h.stops), 'bus stops')
