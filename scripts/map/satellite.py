"""Measured building heights, tree canopy and ground colour for Chennai, from open satellite products.

    pip install rasterio numpy pillow
    python scripts/map/satellite.py <data dir> heights|trees|colour

Everything is read over the network, only the part we need, and written to <data dir> as rasters whose pixels line up
with the map frame (metres east and south of the Kapaleeshwarar temple).

  heights   Open Buildings 2.5D Temporal (Google Research), 2023, CC BY 4.0: height above ground, 2 m pixels
  trees     Global canopy height (Meta and World Resources Institute), CC BY 4.0: 2 m pixels
  colour    Copernicus Sentinel-2 L2A, clear winter and spring scenes, median, 10 m pixels
"""
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import from_bounds

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_MULTIPLEX='YES', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='1', VSI_CACHE='TRUE')
W, S, E, N = 80.02, 12.795, 80.305, 13.2
LAT0, LON0 = 13.03368, 80.26989
KY = 110637.0
KX = 111320 * np.cos(np.radians(LAT0)) * 1.00017
DATA = sys.argv[1]


def frame(metres):
    """A raster over the whole area, `metres` to a pixel both ways."""
    dx, dy = metres / KX, metres / KY
    w, h = int((E - W) / dx), int((N - S) / dy)
    return Affine(dx, 0, W, 0, -dy, N), h, w


def fetch(url, band, tr, shape, how, nodata=None):
    """One remote raster warped into our frame; only the overview level that is needed is downloaded. Returns (row, column, values)."""
    with rasterio.open('/vsicurl/' + url) as r:
        b = transform_bounds(r.crs, 'EPSG:4326', *r.bounds)
        if b[0] > E or b[2] < W or b[1] > N or b[3] < S:
            return None
        # Our window of that file, read at about our own resolution.
        q = transform_bounds('EPSG:4326', r.crs, max(W, b[0]), max(S, b[1]), min(E, b[2]), min(N, b[3]))
        win = from_bounds(*q, r.transform).round_offsets().round_lengths()
        res = abs(r.transform.a) * (1 if r.crs.is_projected else KX)
        k = max(1, tr.a * KX / res)
        g = transform_bounds(r.crs, 'EPSG:4326', *q)
        c0, c1 = max(0, int((g[0] - W) / tr.a) - 2), min(shape[1], int((g[2] - W) / tr.a) + 3)
        r0, r1 = max(0, int((N - g[3]) / -tr.e) - 2), min(shape[0], int((N - g[1]) / -tr.e) + 3)
        out = np.zeros((r1 - r0, c1 - c0), np.float32)
        data = r.read(band, window=win, out_shape=(int(win.height / k), int(win.width / k)), resampling=Resampling.average if k > 1.5 else Resampling.nearest, boundless=False).astype(np.float32)
        t = r.window_transform(win) * Affine.scale(win.width / data.shape[1], win.height / data.shape[0])
        reproject(data, out, src_transform=t, src_crs=r.crs, dst_transform=tr * Affine.translation(c0, r0), dst_crs='EPSG:4326', resampling=how, src_nodata=nodata, dst_nodata=0)
    return r0, c0, out


def lay(out, piece, how=np.maximum):
    if piece is not None:
        r0, c0, a = piece
        w = out[r0:r0 + a.shape[0], c0:c0 + a.shape[1]]
        w[:] = how(w, a)


def save(name, a, tr):
    a = a if a.ndim == 3 else a[None]
    with rasterio.open(os.path.join(DATA, name), 'w', driver='GTiff', height=a.shape[1], width=a.shape[2], count=a.shape[0], dtype=a.dtype, crs='EPSG:4326', transform=tr, compress='deflate', tiled=True) as w:
        w.write(a)
    print(name, a.shape, 'max', a.max())


def heights():
    tr, h, w = frame(2)
    api = 'https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o?maxResults=1000&prefix=v1/geotiffs/'
    names = [o['name'] for c in ('3a524', '3a52c') for o in json.load(urllib.request.urlopen(f'{api}{c}_2023_06_30/'))['items'] if o['name'].endswith('.tif')]
    out = np.zeros((h, w), np.float32)
    get = lambda n: fetch('https://storage.googleapis.com/open-buildings-temporal-data/' + n, 2, tr, (h, w), Resampling.bilinear)
    with ThreadPoolExecutor(3) as pool:
        for piece in pool.map(get, names):
            lay(out, piece)
    save('heights.tif', np.clip(out * 2, 0, 255).astype(np.uint8), tr)  # half metres


def trees():
    tr, h, w = frame(2)
    out = np.zeros((h, w), np.float32)
    for key in ('123312212', '123312203'):
        lay(out, fetch(f'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{key}.tif', 1, tr, (h, w), Resampling.average))
    save('canopy.tif', np.clip(out * 4, 0, 255).astype(np.uint8), tr)  # quarter metres


def colour():
    tr, h, w = frame(10)
    q = 'https://earth-search.aws.element84.com/v1/search?collections=sentinel-2-l2a&bbox=80.05,12.82,80.29,13.18&limit=100&datetime=2024-01-01T00:00:00Z/2026-12-01T00:00:00Z&query=%7B%22eo:cloud_cover%22:%7B%22lt%22:3%7D%7D'
    found = json.load(urllib.request.urlopen(q))['features']
    by_day = {}
    for f in found:
        by_day.setdefault(f['properties']['datetime'][:10], []).append(f)
    days = sorted(by_day, key=lambda d: sum(f['properties']['eo:cloud_cover'] for f in by_day[d]) / len(by_day[d]))[:9]
    print('days', days, {d: len(by_day[d]) for d in days})

    def scene(day, band):
        a = np.zeros((h, w), np.float32)
        for f in by_day[day]:
            lay(a, fetch(f['assets'][band]['href'], 1, tr, (h, w), Resampling.bilinear, nodata=0), lambda old, new: np.where(old > 0, old, new))
        return a

    out = []
    for band in ('red', 'green', 'blue', 'nir'):
        with ThreadPoolExecutor(5) as pool:
            stack = np.stack(list(pool.map(lambda d: scene(d, band), days)))
        stack[stack == 0] = np.nan
        out.append(np.nan_to_num(np.nanmedian(stack, 0)))
    save('colour.tif', np.clip(np.stack(out), 0, 10000).astype(np.uint16), tr)


{'heights': heights, 'trees': trees, 'colour': colour}[sys.argv[2]]()
