"""Picks the shops, eateries and services that belong on signboards out of an Overture Maps `place` download, one area at a time.

    overturemaps download --bbox=80.1955,13.0095,80.2165,13.0300 -f geoparquet --type=place -o place.parquet
    python scripts/map/places.py place.parquet <data dir>/pois-ekkatuthangal.json <data dir>/worship-ekkatuthangal.json

Overture's places are CDLA-Permissive 2.0 (from Meta, Microsoft, AllThePlaces ... ; Foursquare's part is Apache 2.0). They are pins people
put on a map, so this keeps only businesses with a real frontage, of fair confidence, and nothing that is a person's name, a company
without a shop, or a pin whose address is in another town. build-map.py joins the result with OpenStreetMap, which wins where both know a place.
"""
import json
import re
import sys

import pyarrow.parquet as pq
import shapely

LEAST = .6
# Overture category -> the words OpenStreetMap uses, which the app's signboards and shopfronts know.
TRADE = {
    'atm': 'atm', 'bank_or_credit_union': 'bank', 'restaurant': 'restaurant', 'casual_eatery': 'bakery', 'fast_food_restaurant': 'fast_food', 'coffee_shop': 'cafe', 'cafe': 'cafe', 'bar': 'bar',
    'non_alcoholic_beverage_venue': 'tea', 'pharmacy_and_drug_store': 'pharmacy', 'electronics_store': 'electronics', 'hardware_home_and_garden_store': 'hardware', 'fashion_and_apparel_store': 'clothes',
    'personal_or_beauty_service': 'hairdresser', 'convenience_store': 'convenience', 'food_and_beverage_store': 'convenience', 'auto_dealer': 'car', 'vehicle_dealer': 'motorcycle', 'automotive_service': 'car_repair',
    'vehicle_parts_store': 'tyres', 'hotel': 'hotel', 'hospital': 'clinic', 'dental_clinic': 'clinic', 'diagnostics_imaging_or_lab_service': 'clinic', 'gym': 'gym', 'movie_theater': 'cinema',
    'printing_service': 'copyshop', 'office_supply_store': 'stationery', 'books_music_and_video_store': 'stationery', 'sporting_goods_store': 'sports', 'gas_station': 'fuel', 'shopping': 'variety_store',
    'specialty_store': 'variety_store', 'shipping_or_delivery_service': 'courier', 'preschool': 'school', 'travel_service': 'travel_agency', 'medical_service': 'clinic', 'arts_crafts_and_hobby_store': 'variety_store',
}
# What the name itself says is better than the category.
WORDS = [
    (r'vegetable|fruit', 'greengrocer'), (r'furniture', 'furniture'), (r'specs|optic', 'optician'), (r'^spar\b', 'supermarket'), (r'tyre|enfield|suzuki motorcycle', 'motorcycle'),
    (r'medical|pharma|drug', 'pharmacy'), (r'mobile|gadget|airtel|jio\b|samsung', 'mobile_phone'), (r'hardware|paints?\b|steel|iron|pipe|plywood|marble|sanitary', 'hardware'), (r'electric', 'electrical'),
    (r'tyre|mrf', 'tyres'), (r'batter(y|ies)', 'tyres'), (r'saloon|salon|parlou?r|spa\b|hair', 'hairdresser'), (r'tailor|boutique', 'tailor'), (r'textile|silks|garment|collections|readymade', 'clothes'),
    (r'sweets|baker|cake|puffs', 'bakery'), (r'\btea\b|chai|theneer|coffee', 'tea'), (r'biriyani|biryani|bhavan|mess\b|hotel .*(veg|briyani)|restaurant|unavagam', 'restaurant'), (r'provision|maligai|super ?market|mart\b|stores?$', 'convenience'),
    (r'fish|mutton|chicken', 'butcher'), (r'jewel|gold house', 'jewelry'), (r'xerox|print|stationer', 'copyshop'), (r'finance|gold loan', 'bank'),
]
NOT = re.compile(r'\b(pvt|private|ltd|limited|llp|solutions?|technolog|consult|enterprises?|corporate|head office|factory|manufactur|suppl|export|industr|engineer|insurance|academy|trust|dealer in|in chennai|dr\.?|mr\.?|\w+ologist|housing|training|automation|update|classes|astrolog\w*|escorts?|massage)\b', re.I)
# Pins that are plainly somewhere else or not a shop (checked by hand, area by area).
WRONG = {'Ideas2IT Technologies', 'Therm O Pack', 'Smart Aerokidz', 'Caresoft Technologies', 'Precimeasure', 'Royal Industries', 'Orderrabbit', 'Auction Bridge', 'RR Tower 2', 'Cookieman India', 'United Colors of Benetton',
         'Olympia Tech Services', 'Miot Hospitals', 'Choki Dhani', 'Easeroom', 'Venticare Medical Inc', 'Cleartouch', 'royaltvs_ekkatuthangal', 'Royaloak Furniture Vellore', 'Sintex', 'Hotel Hilton', 'Cavinkare Research Centre',
         'Ekkaduthangal Gandhi Nagar', 'MSM-Gunidy', 'Vintage Bank', 'Saidapet Branch ATM', 'Snack Shop', 'Lakshmi Datsun', 'Hans Ford', 'Bikersbrewcafe', 'M. Bilal Husain and Company', 'Rafael store chennai', 'Madras Prop Store',
         'Steps Garment Finishing Equipments', 'Avana', 'VGroups', 'Sudha IVF Fertility Centre', 'MK Home Health Care Hospital', 'Ekkattuthangal', 'Desire Chettinad Restaurant', 'ayyangar', 'gurusamy', 'muniyandi', 'balaji'}
KEEP = re.compile(r'bank|finance|service cent|showroom|arena|motors|hyundai|kia|tata|nissan|renault|tvs|toyota', re.I)


FAITH = {'hindu_place_of_worship': 'temple', 'christian_place_of_worship': 'church', 'muslim_place_of_worship': 'mosque'}


def main(src, out, out2, least=LEAST):
    seen, kept = [], []
    rows = pq.read_table(src).to_pylist()
    for r in rows:
        name = ((r['names'] or {}).get('primary') or '').strip()
        cat = (r.get('basic_category') or (r.get('categories') or {}).get('primary') or '')
        if not name or (r['confidence'] or 0) < float(least) or cat not in TRADE:
            continue
        # Trade names are cut at the first dash or bracket: "Sangeetha Gadgets - Ekkaduthangal (Bus Stop)".
        short = re.split(r'\s+[-|–]\s+|\s*[(,|]', name)[0].strip()
        if short in WRONG or len(short) < 3 or len(short) > 34 or (NOT.search(short) and not KEEP.search(short)) or not re.search(r'[A-Za-z\u0B80-\u0BFF]{3}', short) or re.fullmatch(r'(oyo|chennai|ekkat\w*|restaurants?|temple)( .*)?', short, re.I):
            continue
        p = shapely.from_wkb(r['geometry'])
        what = next((w for rx, w in WORDS if re.search(rx, short, re.I)), TRADE[cat])
        key = re.sub(r'[^a-z]', '', short.lower())[:9]
        if any(k == key and abs(x - p.x) < .0011 and abs(y - p.y) < .0011 for k, x, y in seen):
            continue
        seen.append((key, p.x, p.y))
        kept.append((r['confidence'], [round(p.x, 6), round(p.y, 6), what, short]))
    worship = []
    for r in rows:
        name = ((r['names'] or {}).get('primary') or '').strip()
        kind = FAITH.get(r.get('basic_category'))
        if kind and r['confidence'] >= .68 and 6 < len(name) < 48 and not re.search(r'thiruvallur|temples$|trust|fellowship|santhosapuram|cemetery', name, re.I):
            p = shapely.from_wkb(r['geometry'])
            worship.append([round(p.x, 6), round(p.y, 6), kind, name])
    json.dump(worship, open(out2, 'w'), ensure_ascii=False)
    print(len(worship), 'places of worship:', '; '.join(w[3] for w in worship))
    kept.sort(key=lambda k: -k[0])
    json.dump([k[1] for k in kept], open(out, 'w'), ensure_ascii=False)
    print(len(kept), 'of', len(rows), 'places kept')


if __name__ == '__main__':
    main(*sys.argv[1:])
