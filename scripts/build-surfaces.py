"""Packs CC0 scans (ambientCG) and a CC0 sky (Poly Haven) into the small files the city streams.

Usage: python scripts/build-surfaces.py <dir with unpacked ambientCG folders> <sky.hdr> [out=public/textures]
Needs numpy, Pillow and bpy (used only to read the .hdr). Sources and licences: CREDITS.md.

  <name>.webp    colour, levelled so its average is mid grey: vertex colours set the hue in the app
  <name>-n.webp  normal x, normal y, roughness
  sky.webp       upper half of the sky; the app takes cloud shapes from it
"""
import glob
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

SRC, SKY = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else 'public/textures'
os.makedirs(OUT, exist_ok=True)

# name: (ambientCG id, size, how much of the scan's own colour to keep)
SURFACES = {
    'asphalt': ('Asphalt015', 1024, .6), 'plaster': ('Plaster001', 512, .3),
    'concrete': ('Concrete012', 512, .5), 'bark': ('Bark012', 512, .5), 'grass': ('Grass001', 1024, .8), 'sand': ('Ground054', 1024, .6),
}


def folder(aid):
    return [d for d in glob.glob(os.path.join(SRC, '**', aid), recursive=True) if os.path.isdir(d)][0]


def load(aid, kind, size, mode='RGB'):
    f = glob.glob(os.path.join(folder(aid), f'*_{kind}.jpg'))[0]
    return np.asarray(Image.open(f).convert(mode).resize((size, size), Image.LANCZOS)).astype(np.float32) / 255


to_lin = lambda c: np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
to_srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 0, None) ** (1 / 2.4) - .055)


def save(a, name, q):
    Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, method=6)


def surface(name):
    aid, size, keep = SURFACES[name]
    c = to_lin(load(aid, 'Color', size))
    lum = c.mean(-1, keepdims=True)
    c = lum + (c - lum) * keep
    # Even out broad light and dark areas so the tile doesn't announce itself, then level to 0.4 linear.
    small = Image.fromarray(np.uint8(np.clip(lum[..., 0], 0, 1) * 255)).resize((8, 8), Image.BOX)
    pad = np.pad(np.asarray(small).astype(np.float32) / 255, 8, mode='wrap')
    broad = np.asarray(Image.fromarray(np.uint8(pad * 255)).resize((size * 3, size * 3), Image.BICUBIC)).astype(np.float32)[size:2 * size, size:2 * size, None] / 255
    c = c / (.35 * c.mean() + .65 * broad + 1e-3)
    c = c / c.reshape(-1, 3).mean(0) * .4
    save(to_srgb(c), f'{name}.webp', 84)
    n = load(aid, 'NormalGL', size)
    r = load(aid, 'Roughness', size, 'L')
    save(np.dstack([n[..., 0], n[..., 1], r]), f'{name}-n.webp', 90)


def sky():
    import bpy
    im = bpy.data.images.load(os.path.abspath(SKY))
    w, h = im.size
    px = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(px)
    a = px.reshape(h, w, 4)[::-1, :, :3]  # top row first
    lum = a.mean(-1)
    y, x = np.unravel_index(np.argmax(lum), lum.shape)
    print(f'sun at azimuth u={x / w:.4f} elevation={90 - y / h * 180:.1f} deg; median sky {np.median(lum[:h // 2]):.3f}')
    # Visible dome: filmic-ish shoulder keeps cloud detail; the app draws it unlit.
    top = a[:h // 2 + h // 64]
    t = np.clip(top * .92, 0, None)
    t = t * (1 + t / 9) / (1 + t * .55)
    img = Image.fromarray((np.clip(to_srgb(t), 0, 1) * 255).astype(np.uint8))
    img.resize((4096, img.height), Image.LANCZOS).save(os.path.join(OUT, 'sky.webp'), quality=84, method=6)


if __name__ == '__main__':
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(surface, SURFACES))
    sky()
