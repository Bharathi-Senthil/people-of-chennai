"""Packs CC0 scans (ambientCG) and a CC0 sky (Poly Haven) into the small files the city streams.

Usage: python scripts/build-surfaces.py <dir with unpacked ambientCG folders> <sky.hdr> [out=public/textures]
Needs numpy, Pillow and bpy (used only to read the .hdr). Sources and licences: CREDITS.md.

  <name>.webp    colour, levelled so its average is mid grey: vertex colours set the hue in the app
  <name>-n.webp  normal x, normal y, roughness
  leaves.webp    a spray of scanned leaves with alpha
  sky.webp       upper half of the sky; sky-env.hdr  small sun-less copy for image-based light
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


def leaves():
    size = 1024
    rng = np.random.default_rng(4)
    crops = []
    for aid in ('LeafSet014', 'LeafSet024'):
        d = folder(aid)
        col = Image.open(glob.glob(d + '/*_Color.jpg')[0]).convert('RGB')
        op = Image.open(glob.glob(d + '/*_Opacity.jpg')[0]).convert('L')
        cols, rows = (3, 2) if aid == 'LeafSet014' else (3, 3)
        w, h = col.width // cols, col.height // rows
        for i in range(cols):
            for j in range(rows):
                box = (i * w, j * h, (i + 1) * w, (j + 1) * h)
                im = col.crop(box)
                im.putalpha(op.crop(box))
                bb = im.getchannel('A').point(lambda v: 255 if v > 100 else 0).getbbox()
                crops.append(im.crop(bb))
    sheet = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    # Twigs radiating from the middle, leaves set along both sides (deepest first, so darker).
    items = []
    for t in range(15):
        a = t / 15 * 2 * np.pi + rng.uniform(-.2, .2)
        reach = rng.uniform(.30, .43) * size
        for k in range(8):
            for side in (-1, 1):
                d = reach * (.12 + k / 8 * .86)
                items.append((rng.random() * .6 + k * .05, size / 2 + np.cos(a) * d, size / 2 + np.sin(a) * d, a + side * rng.uniform(.5, 1.0)))
    for depth, x, y, a in sorted(items):
        leaf = crops[rng.integers(len(crops))]
        L = int(rng.uniform(.10, .135) * size)
        leaf = leaf.resize((max(4, int(L * leaf.width / leaf.height * .72)), L), Image.LANCZOS)
        px = np.asarray(leaf).astype(np.float32)
        px[..., :3] *= .55 + .5 * min(1, depth)
        leaf = Image.fromarray(np.clip(px, 0, 255).astype(np.uint8), 'RGBA').rotate(-np.degrees(a) - 90, expand=True, resample=Image.BICUBIC)
        cx, cy = x + np.cos(a) * L * .45, y + np.sin(a) * L * .45
        sheet.alpha_composite(leaf, (int(np.clip(cx - leaf.width / 2, 0, size - leaf.width)), int(np.clip(cy - leaf.height / 2, 0, size - leaf.height))))
    a = np.asarray(sheet.resize((512, 512), Image.LANCZOS)).astype(np.float32) / 255
    rgb, al = to_lin(a[..., :3]), a[..., 3:]
    vis = al[..., 0] > .5
    lum = rgb.mean(-1, keepdims=True)
    rgb = lum + (rgb - lum) * .45
    rgb = rgb / rgb[vis].mean(0) * .42
    fill = np.where(vis[..., None], rgb, .3)  # colour bleed under the cut-out
    Image.fromarray((np.dstack([np.clip(to_srgb(fill), 0, 1), al]) * 255).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'leaves.webp'), quality=86, method=6, exact=True)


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
    # The sun itself comes from the directional light, so cap it in the lighting copy.
    env = np.minimum(a, 6.0)
    env = env.reshape(128, h // 128, 256, w // 256, 3).mean((1, 3))
    env = env * .5 + env.mean(-1, keepdims=True) * .5  # open shade looks neutral to the eye, not blue
    env[66:] = np.array([.40, .345, .27])  # sunlit streets bounce warm light up, not the scan's mirrored sky
    m = np.maximum(env.max(-1), 1e-9)
    f, e = np.frexp(m)
    rgbe = np.dstack([env * (f * 256 / m)[..., None], (e + 128)[..., None]]).clip(0, 255).astype(np.uint8)
    with open(os.path.join(OUT, 'sky-env.hdr'), 'wb') as fh:
        fh.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 128 +X 256\n')
        fh.write(rgbe.tobytes())
    t = np.clip(top * .92, 0, None)
    t = t * (1 + t / 9) / (1 + t * .55)
    img = Image.fromarray((np.clip(to_srgb(t), 0, 1) * 255).astype(np.uint8))
    img.resize((4096, img.height), Image.LANCZOS).save(os.path.join(OUT, 'sky.webp'), quality=84, method=6)


if __name__ == '__main__':
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(surface, SURFACES))
    leaves()
    sky()
