"""Draws public/textures/leaves.webp: one leafy twig of each tree that lines Chennai's streets, leaf by leaf.

Usage: python scripts/build-leaves.py [outdir=public/textures]     (needs numpy and Pillow)
Eight cells, four across: neem, rain tree, copperpod, copperpod in flower / pungam, mast tree, gulmohar, gulmohar in flower.
Each twig grows from the bottom middle of its cell to the top. A cell is about a metre across.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = sys.argv[1] if len(sys.argv) > 1 else 'public/textures'
N, K = 512, 3  # cell, supersampling
rot = lambda a: np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])


class Cell:
    def __init__(self, seed):
        self.im = Image.new('RGBA', (N * K, N * K), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.im)
        self.rng = np.random.default_rng(seed)

    def pt(self, p):  # metres (x right, y up from the bottom middle) to pixels
        return ((p[0] * .94 + .5) * N * K, (1 - p[1] * .94 - .02) * N * K)

    def line(self, a, b, w, col):
        self.d.line([self.pt(a), self.pt(b)], fill=col, width=max(1, int(w * N * K)))

    def leaf(self, at, ang, length, wide, col, wave=0., skew=0., tip=1.):
        """A leaf blade: two halves in slightly different light, with a pale midrib."""
        r = self.rng
        t = np.linspace(0, 1, 9)
        prof = np.sin(np.pi * t ** (.62 + .25 * tip)) ** .85 * wide / 2
        bend = np.sin(t * np.pi * 3 + r.random() * 6) * wave * length + skew * length * t ** 2
        axis = np.stack([bend, t * length], 1)
        R = rot(ang - np.pi / 2)
        lum = r.uniform(.78, 1.16)
        c = np.array(col) * lum + r.normal(0, 5, 3)
        side = 1 if r.random() < .5 else -1
        for s in (-1, 1):
            edge = axis + np.stack([prof * s, 0 * t], 1)
            poly = np.concatenate([axis, edge[::-1]]) @ R.T + at
            k = 1.12 if s == side else .84
            self.d.polygon([self.pt(p) for p in poly], fill=tuple(int(v) for v in np.clip(c * k, 0, 255)) + (255,))
        if length > .035:
            mid = axis @ R.T + at
            self.d.line([self.pt(p) for p in mid], fill=tuple(int(v) for v in np.clip(c * 1.3 + 14, 0, 255)) + (255,), width=max(1, int(.0016 * N * K)))

    def done(self):
        im = self.im.resize((N, N), Image.LANCZOS)
        a = np.asarray(im).astype(float)
        vis = a[..., 3] > 90
        # Colour under the holes, so that small copies in the distance stay green instead of black.
        fill = a[..., :3].copy()
        fill[~vis] = a[vis][:, :3].mean(0)
        a = np.dstack([fill, np.where(np.pad(np.ones((N - 12, N - 12)), 6) > 0, a[..., 3], 0)])
        return Image.fromarray(a.astype(np.uint8), 'RGBA')


def stems(c, n, spread, reach, col, base=.0):
    """Side shoots of a twig: (start, angle, length) each, and draws the wood."""
    out = []
    top = np.array([c.rng.normal(0, .04), .86])
    c.line((0, 0), top * .5, .009, col)
    c.line(top * .5, top, .006, col)
    for i in range(n):
        t = base + (1 - base) * (i + .5) / n
        s = (1 if i % 2 else -1)
        a = np.pi / 2 + s * spread * (1 - .35 * t) + c.rng.normal(0, .08)
        out.append((top * t, a, reach * (1.05 - .45 * t) * c.rng.uniform(.85, 1.1)))
    out.append((top * .97, np.pi / 2 + c.rng.normal(0, .1), reach * .6))
    return out


def pinnate(c, at, ang, length, pairs, leaf, wide, col, stalk, droop=0., slant=.95, **kw):
    """A feather of leaflets along a stalk."""
    p, a = np.array(at, float), ang
    step = length / pairs
    for i in range(pairs):
        q = p + step * np.array([np.cos(a), np.sin(a)])
        c.line(p, q, .0032, stalk)
        k = np.sin(np.pi * min(1, (i + 1.2) / (pairs + 1.2))) ** .5
        for s in (-1, 1):
            c.leaf(q, a + s * slant * c.rng.uniform(.88, 1.1), leaf * k * c.rng.uniform(.88, 1.1), wide * k, col, skew=-s * .12, **kw)
        p = q
        a += droop * step * (1 if np.cos(a) < 0 else -1)
    c.leaf(p, a, leaf * .8, wide * .8, col, **kw)


def bipinnate(c, at, ang, length, fronds, leaf, wide, col, stalk, fronde, droop):
    """Rain tree, copperpod, gulmohar: feathers of feathers."""
    p, a = np.array(at, float), ang
    step = length / fronds
    for i in range(fronds):
        q = p + step * np.array([np.cos(a), np.sin(a)])
        c.line(p, q, .0036, stalk)
        for s in (-1, 1):
            pinnate(c, q, a + s * .95, fronde * np.sin(np.pi * (i + 1.4) / (fronds + 1.8)) ** .6, max(4, int(fronde / (wide * 1.25))), leaf, wide, col, stalk, slant=1.15)
        p = q
        a += droop * step * (1 if np.cos(a) < 0 else -1)


def neem(c):  # sickle leaflets in long drooping feathers
    for at, a, l in sorted(stems(c, 13, 1.05, .42, (92, 78, 52)), key=lambda t: c.rng.random()):
        pinnate(c, at, a, l, 8, .085, .021, (74, 108, 38), (110, 112, 58), droop=1.7, tip=1.2)


def rain(c):  # broad rounded leaflets, a little folded
    for at, a, l in stems(c, 9, 1.15, .38, (96, 82, 62)):
        bipinnate(c, at, a, l, 4, .044, .025, (82, 112, 46), (120, 116, 66), .17, .9)


def copper(c, flowers=False):  # fine dark feathers, upright yellow candles
    for at, a, l in stems(c, 9, 1.05, .42, (98, 80, 56)):
        bipinnate(c, at, a, l, 6, .024, .0125, (56, 88, 34), (104, 92, 50), .15, .7)
    if flowers:
        for i in range(7):
            p = np.array([c.rng.uniform(-.34, .34), c.rng.uniform(.42, .62)])
            a = np.pi / 2 - p[0] * .9
            for k in range(30):
                t = k / 30
                q = p + t * .30 * np.array([np.cos(a), np.sin(a)]) + c.rng.normal(0, .016 * (1.15 - t), 2)
                c.leaf(q, c.rng.uniform(0, 6.28), .030 * (1.15 - .6 * t), .026 * (1.1 - .5 * t), (226, 172, 30) if t < .72 else (150, 96, 36))


def pungam(c):  # glossy oval leaflets in fives and sevens
    for at, a, l in sorted(stems(c, 12, 1.1, .34, (104, 92, 66)), key=lambda t: c.rng.random()):
        pinnate(c, at, a, l, 3, .115, .062, (70, 116, 40), (124, 122, 68), droop=1.6, slant=.85)


def mast(c):  # long wavy leaves hanging straight down (the card is hung upside down: tips at the top)
    c.line((0, 0), (0, .9), .008, (88, 80, 52))
    for i in range(34):
        t = i / 34
        s = 1 if i % 2 else -1
        c.leaf((c.rng.normal(0, .02) + s * .03, .02 + t * .72), np.pi / 2 - s * c.rng.uniform(.22, .75), c.rng.uniform(.19, .27), .040, (52, 88, 34), wave=.035)


def gulmohar(c, flowers=False):
    for at, a, l in stems(c, 9, 1.1, .44, (110, 96, 74)):
        bipinnate(c, at, a, l, 7, .019, .010, (92, 128, 50), (128, 128, 68), .13, .8)
    if flowers:
        for _ in range(26):
            p = np.array([c.rng.uniform(-.38, .38), c.rng.uniform(.3, .9)])
            for k in range(5):
                c.leaf(p, k * 1.257 + c.rng.random(), .046, .034, (206, 58, 26) if c.rng.random() < .8 else (226, 106, 40))


CELLS = [neem, rain, copper, lambda c: copper(c, True), pungam, mast, gulmohar, lambda c: gulmohar(c, True)]
sheet = Image.new('RGBA', (N * 4, N * 2))
for i, f in enumerate(CELLS):
    c = Cell(20 + i)
    f(c)
    sheet.paste(c.done(), (i % 4 * N, i // 4 * N))
sheet.save(os.path.join(OUT, 'leaves.webp'), quality=88, method=6, exact=True)
