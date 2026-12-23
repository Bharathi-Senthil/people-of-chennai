"""Builds the city's people: MakeHuman bodies and clothes (CC0) moved by recorded motion (100STYLE, CC BY 4.0).

Sarees, veshtis and kurtis are cut from MakeHuman's helper geometry and get our own painted fabric.
Usage: python build_people.py <workdir> <outdir> [name ...]
  workdir/mhdata  unpacked makehuman_system_assets_cc0.zip      workdir/bvh  100STYLE recordings
Needs `bpy` and the MPFB extension installed as bl_ext.user_default.mpfb. See README, "Rebuilding the people".
"""
import glob
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mocap  # noqa: E402

WORK, OUT = sys.argv[1], sys.argv[2]
DATA = os.path.join(WORK, 'mhdata')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpfb')
from bl_ext.user_default.mpfb.entities.objectproperties import HumanObjectProperties  # noqa: E402
from bl_ext.user_default.mpfb.services.exportservice import ExportService  # noqa: E402
from bl_ext.user_default.mpfb.services.humanservice import HumanService  # noqa: E402
from bl_ext.user_default.mpfb.services.targetservice import TargetService  # noqa: E402

# name: body macros, skin blend (0 light .. 1 dark), hair, outfit, shoes, extra garment
CAST = {
    'm-hero': dict(g=1, age=.44, weight=.42, muscle=.62, height=.6, skin=.44, hair='short01', outfit='male_casualsuit05', shoes='shoes05', brow='eyebrow001'),
    'm-tee': dict(g=1, age=.42, weight=.45, muscle=.55, height=.55, skin=.5, hair='short02', outfit='male_casualsuit04', shoes='shoes05', brow='eyebrow001'),
    'm-shirt': dict(moustache=True, g=1, age=.52, weight=.55, muscle=.5, height=.5, skin=.42, hair='short04', outfit='male_casualsuit03', shoes='shoes01', brow='eyebrow008'),
    'm-casual': dict(moustache=True, g=1, age=.6, weight=.72, muscle=.45, height=.45, skin=.62, hair='short01', outfit='male_casualsuit01', shoes='shoes04', brow='eyebrow002'),
    'm-veshti': dict(plain=True, moustache=True, g=1, age=.68, weight=.6, muscle=.45, height=.45, skin=.7, hair='short04', outfit='male_casualsuit01', shoes=None, brow='eyebrow008', garment='veshti'),
    'm-office': dict(g=1, age=.5, weight=.5, muscle=.5, height=.58, skin=.35, hair='short02', outfit='male_elegantsuit01', shoes='shoes03', brow='eyebrow001'),
    'w-saree': dict(g=0, age=.52, weight=.55, muscle=.4, height=.5, skin=.45, hair='ponytail01', outfit=None, shoes=None, brow='eyebrow009', garment='saree'),
    'w-tee': dict(g=0, age=.42, weight=.45, muscle=.45, height=.55, skin=.38, hair='ponytail01', outfit='female_casualsuit01', shoes='shoes06', brow='eyebrow011'),
    'w-kurti': dict(g=0, age=.45, weight=.5, muscle=.4, height=.5, skin=.55, hair='long01', outfit='female_sportsuit01', shoes=None, brow='eyebrow009', garment='kurti'),
    'w-formal': dict(g=0, age=.5, weight=.5, muscle=.45, height=.55, skin=.3, hair='ponytail01', outfit='female_elegantsuit01', shoes='shoes03', brow='eyebrow011'),
}

# Texture atlas: name -> (x, y, w, h) in pixels from the top left of a 2560 x 1024 sheet. The head gets the most.
ATLAS = (2560, 1024)
SLOT = {
    'head': (0, 0, 1024, 1024), 'outfit': (1024, 0, 1024, 1024), 'hair': (2048, 0, 512, 512), 'body': (2048, 512, 256, 256),
    'shoes': (2304, 512, 256, 256), 'eyes': (2048, 768, 384, 128), 'lash': (2432, 768, 128, 128), 'fabric': (2048, 896, 512, 128),
}
HEAD_CROP = (.625, .17, .375, .72)  # where the head sits in MakeHuman's skin map (from the top left)
PAD = 3
BLINK = True

BONES = [('pelvis', 'Hips', None), ('spine_01', 'Chest', None), ('spine_02', 'Chest3', None), ('spine_03', 'Chest4', None),
         ('neck_01', 'Neck', None), ('head', 'Head', None)]
for s, side in (('l', 'Left'), ('r', 'Right')):
    BONES += [(f'clavicle_{s}', side + 'Collar', None), (f'upperarm_{s}', side + 'Shoulder', f'lowerarm_{s}'),
              (f'lowerarm_{s}', side + 'Elbow', f'hand_{s}'), (f'hand_{s}', side + 'Wrist', '='), (f'thigh_{s}', side + 'Hip', f'calf_{s}'),
              (f'calf_{s}', side + 'Knee', f'foot_{s}'), (f'foot_{s}', side + 'Ankle', None), (f'ball_{s}', side + 'Toe', None)]


def picture(pattern, size):
    f = [p for p in sorted(glob.glob(os.path.join(DATA, pattern))) if '_ao' not in p and '_normal' not in p][0]
    im = Image.open(f).convert('RGBA')
    return im.resize(size, Image.LANCZOS)


def skin_maps(c):
    sex = 'male' if c['g'] else 'female'
    age = 'young' if c['age'] < .6 else 'middleage'
    size = (2048, 2048)
    light, dark = (np.asarray(picture(f'skins/{age}_{tone}_{sex}/*.png', size))[..., :3].astype(float) for tone in ('caucasian', 'african'))
    k = c['skin']
    mix = (light / 255) ** (1 - k) * (dark / 255) ** k  # geometric blend keeps the detail of both
    hairy = np.zeros(dark.shape[:2], bool)
    y0, x0, x1 = int(.17 * 2048), int(.63 * 2048), int(.90 * 2048)
    hairy[y0:int(.90 * 2048), x0:x1] = dark[y0:int(.90 * 2048), x0:x1].mean(-1) < 30
    # Drop specks (lashes, nostrils), then bring the hairline forward to meet the hair model.
    small = Image.fromarray((hairy * 255).astype(np.uint8)).resize((256, 256), Image.BOX).point(lambda v: 255 if v > 200 else 0)
    small = small.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(13)).filter(ImageFilter.GaussianBlur(2.6))
    m = np.asarray(small.resize(size, Image.BICUBIC)).astype(float)[..., None] / 255
    mix = mix * (1 - m * .85) + np.array([.075, .062, .055]) * m * .85  # cropped black hair on the scalp
    lum = mix.mean(-1, keepdims=True)
    mix = np.clip(lum + (mix - lum) * .92, 0, 1) * np.array([1, .985, .93])  # a touch more olive than red
    im = Image.fromarray((np.clip(mix, 0, 1) * 255).astype(np.uint8))
    x, y, w, h = (int(v * 2048) for v in HEAD_CROP)
    head = im.crop((x, y, x + w, y + h))
    # Only arms, hands and feet are ever seen: flatten the rest of the body map to plain skin.
    torso = (int(.12 * 2048), int(.12 * 2048), int(.6 * 2048), int(.8 * 2048))
    im.paste(im.crop(torso).resize((6, 6), Image.BOX).resize((torso[2] - torso[0], torso[3] - torso[1]), Image.BICUBIC), torso[:2])
    return head, im


def outfit_map(name, plain=False):
    im = np.asarray(picture(f'clothes/{name}/*diffuse*.png', (1024, 1024)))[..., :3].astype(float) / 255
    ao = glob.glob(os.path.join(DATA, f'clothes/{name}/*_ao.png'))
    if ao:
        a = np.asarray(Image.open(ao[0]).convert('L').resize((1024, 1024))).astype(float)[..., None] / 255
        im = im * (.45 + .55 * a)
    if plain:  # wash the colour out so the app can dye it
        l = im.mean(-1, keepdims=True)
        im = np.repeat(np.clip(l / np.percentile(l, 60) * .74, 0, .95), 3, 2)
    if name == 'male_casualsuit05':  # dyeable jacket over a plain white tee, dark indigo jeans
        r, g, b = im[..., 0], im[..., 1], im[..., 2]
        smooth = lambda m, a, z: np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(a)).filter(ImageFilter.MinFilter(z))) > 0
        jeans = smooth(b > r * 1.25, 9, 5)
        jeans[570:, :610] = True  # that corner of the sheet is all trousers, washed-out knees included
        shirt = smooth((r > g * 1.22) & ~jeans, 13, 9)
        l = im.mean(-1, keepdims=True)
        cloth = ~jeans & ~shirt & (l[..., 0] > .02)
        jacket = np.clip(l / max(.05, np.percentile(l[cloth], 70)) * .74, .05, .95)
        im = np.where(jeans[..., None], im ** 1.35 * np.array([.50, .55, .68]) * 1.05, np.where(shirt[..., None], np.array([.93, .925, .91]) * (.9 + .1 * np.clip(l * 3, 0, 1)), np.repeat(jacket, 3, 2)))
    if name == 'male_casualsuit03':  # a light formal shirt with a fine stripe, dyeable
        r, g, b = im[..., 0], im[..., 1], im[..., 2]
        jeans = np.asarray(Image.fromarray(((b > r * 1.25) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(5))) > 0
        shirt = np.repeat((.80 - .22 * np.clip(im.mean(-1) * 1.6, 0, 1))[..., None], 3, 2)
        im = np.where(jeans[..., None], im, shirt)
    if name in ('male_casualsuit04', 'female_casualsuit01', 'female_sportsuit01', 'male_casualsuit02'):
        # Plain, dyeable cotton instead of the pack's blue shirt with a logo.
        r, g, b = im[..., 0], im[..., 1], im[..., 2]
        yy = np.arange(1024)[:, None] / 1024 * np.ones((1, 1024))
        shirt = (b > r * 1.9) & (b > .25)
        printed = ((r > b * 1.3) & (r > .5)) | ((abs(r - b) < .16) & (r > .4) & (g > .4))
        grow = np.asarray(Image.fromarray((shirt * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(25)).filter(ImageFilter.MinFilter(9))) > 0
        xx = np.arange(1024)[None] / 1024
        region = grow
        if name == 'male_casualsuit04':
            region = grow & (yy < .405)
        elif name == 'female_casualsuit01':
            region = grow & ((yy < .43) | ((xx > .745) & (yy > .56)))
        jeans = ~region & (b > r * 1.05)
        if name != 'female_sportsuit01' and jeans.any():  # the leather label ends up in odd places
            im[~region & (r > b * 1.12)] = np.median(im[jeans], 0)
        l = im.mean(-1)
        level = np.median(l[shirt])
        printed = np.asarray(Image.fromarray(((printed | ~shirt) * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9))) > 0
        clean = np.where(shirt & ~printed, l / level, 1.0)
        soft = np.asarray(Image.fromarray((np.clip(clean / 2, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))).astype(float) / 127.5
        im = np.where(region[..., None], np.clip(soft * .8, 0, 1)[..., None], im)
    return Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8))


def fabric_map(kind):
    """Woven cloth, u along the length of the cloth, v from hem (0) to top (1). Grey areas take the dye colour."""
    w, h = 1024, 1024
    rng = np.random.default_rng(3)
    v, u = np.mgrid[1:0:h * 1j, 0:1:w * 1j]
    base = .8 + .03 * np.sin(u * w * np.pi / 2) * np.sin(v * h * np.pi / 2) + rng.normal(0, .015, (h, w))
    im = np.repeat(base[..., None], 3, 2)
    gold = np.array([.80, .58, .20])

    def band(lo, hi, col, pattern=None):
        m = (v >= lo) & (v < hi)
        if pattern is not None:
            m &= pattern
        im[m] = np.array(col) * (base[m][:, None] / .8) * (.9 + .1 * np.sin(u[m] * w * .8))[:, None]
    if kind == 'saree':
        zig = np.abs(((u * 60) % 1) - .5) * 2
        band(.0, .085, gold)
        band(.022, .06, [.42, .06, .10], (zig * .03 + .025 < v) & (v < .058))
        band(.93, 1.0, gold)
        motif = ((((u * 26) % 1) - .5) ** 2 + ((((v * 14) + np.floor(u * 26) % 2 * .5) % 1) - .5) ** 2) < .012
        band(.12, .9, gold, motif)
    elif kind == 'veshti':
        im = np.clip(im * 1.16, 0, 1) * np.array([1, .99, .955])
        band(.0, .02, gold)
        band(.026, .05, [.10, .28, .16])
        band(.056, .062, gold)
    elif kind == 'kurti':
        band(.0, .03, gold)
        band(.045, .055, gold)
        dots = ((((u * 40) % 1) - .5) ** 2 + (((v * 34) % 1) - .5) ** 2) < .02
        im[dots & (v > .08)] = [.95, .9, .75]
    return Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8))


def add_moustache(head, lip):
    """Paints a trimmed moustache on the head map. lip = (u0, u1, v0, v1) of the lips; the face lies on its side."""
    w, h = head.size
    cx, cy, cw, ch = HEAD_CROP
    u0, v0, v1 = (lip[0] - cx) / cw * w, (lip[2] - cy) / ch * h, (lip[3] - cy) / ch * h
    from PIL import ImageDraw
    mid, half = (v0 + v1) / 2, (v1 - v0) / 2
    k = 3
    layer = Image.new('L', (w * k, h * k), 0)
    draw = ImageDraw.Draw(layer)
    rng = np.random.default_rng(1)
    for t in rng.uniform(-1, 1, 1500):  # hairs fan out from the middle and hang towards the lip (up is -x)
        a = abs(t)
        thick = w * .0085 * (1 - a ** 3 * .75) * min(1, .35 + a * 5)
        root = np.array([u0 - w * .0115 + a ** 2 * w * .013 + rng.uniform(-1, 1) * thick, mid + t * half * 1.04])
        tip = root + np.array([.8 - a * .35, np.sign(t) * (.25 + a * .9)]) * w * .0085 * rng.uniform(.6, 1.2)
        draw.line([*(root * k), *(tip * k)], fill=int(rng.uniform(90, 215)), width=2)
    m = np.asarray(layer.filter(ImageFilter.GaussianBlur(1)).resize((w, h), Image.LANCZOS)).astype(float)[..., None] / 255
    a = np.asarray(head).astype(float)
    return Image.fromarray((a * (1 - m) + np.array([26, 20, 18]) * m).astype(np.uint8))


def add_brows(head, brows, thick):
    """Paints brows, hair by hair, along the lines found by brow_lines (inner to outer end)."""
    from PIL import ImageDraw
    w, h = head.size
    cx, cy, cw, ch = HEAD_CROP
    k = 3
    layer = Image.new('L', (w * k, h * k), 0)
    draw = ImageDraw.Draw(layer)
    rng = np.random.default_rng(5)
    for line in brows:
        p = np.array([[(u - cx) / cw * w, (v - cy) / ch * h] for u, v in line])
        cum = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
        for t in rng.random(620):
            at = np.array([np.interp(t * cum[-1], cum, p[:, i]) for i in (0, 1)])
            a2 = np.array([np.interp(min(1, t + .06) * cum[-1], cum, p[:, i]) for i in (0, 1)])
            along = (a2 - at) / (np.hypot(*(a2 - at)) + 1e-6)
            up = np.array([-1.0, 0])  # the face lies on its side: up is -x
            half = thick * w * (.55 + .45 * min(1, t * 5)) * (1 - max(0, t - .55) / .45 * .75)
            root = at + up * rng.uniform(-1, 1) * half
            tip = root + (along * (.6 + t * .5) + up * (.75 - t * .9)) * w * .0125 * rng.uniform(.7, 1.2)
            draw.line([*(root * k), *(tip * k)], fill=int(rng.uniform(70, 190)), width=2)
    m = np.asarray(layer.resize((w, h), Image.LANCZOS)).astype(float)[..., None] / 255 * .9
    return Image.fromarray((np.asarray(head).astype(float) * (1 - m) + np.array([30, 22, 19]) * m).astype(np.uint8))


def eye_map(seed):
    """Brown eyes in the layout of MakeHuman's eye texture: two eyeballs seen from the front."""
    n = 1024
    y, x = np.mgrid[0:n, 0:n] / n
    im = np.ones((n, n, 3)) * [.80, .74, .70]
    rng = np.random.default_rng(seed)
    tone = np.array([[.25, .135, .065], [.185, .095, .045], [.30, .17, .085]][seed % 3])
    fibre = rng.random(720)
    fibre = np.convolve(np.r_[fibre[-3:], fibre, fibre[:3]], np.ones(5) / 5, 'same')[3:-3]
    for cx, cy in ((.29, .71), (.71, .30)):
        d = np.hypot(x - cx, y - cy)
        ang = ((np.arctan2(y - cy, x - cx) / (2 * np.pi) + 1) % 1 * 720).astype(int) % 720
        ball = np.clip((.29 - d) / .02, 0, 1)[..., None]
        white = np.array([.90, .875, .85]) - np.clip(d - .13, 0, 1)[..., None] * np.array([.35, .75, .85])
        im = im * (1 - ball) + white * ball
        R, P = .108, .040
        q = np.clip((d - P) / (R - P), 0, 1)
        shade = (.55 + .75 * np.sin(np.clip(q, 0, 1) * np.pi) ** .8) * (.72 + .56 * fibre[ang]) * (1 + .45 * np.clip((y - cy) / R, -.6, 1))  # light pools in the lower half
        iris = tone * shade[..., None]
        iris = iris * (1 - np.clip((q - .74) / .26, 0, 1)[..., None] * .8)  # dark ring where it meets the white
        m = np.clip((R - d) / .009, 0, 1)[..., None]
        im = im * (1 - m) + iris * m
        m = np.clip((P - d) / .006, 0, 1)[..., None]
        im = im * (1 - m) + np.array([.012, .01, .01]) * m
        g = np.exp(-(((x - cx + .035) / .017) ** 2 + ((y - cy + .042) / .020) ** 2) ** 2)[..., None]  # window of sky
        im = im * (1 - g) + np.array([.97, .98, 1.0]) * g
    return Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8))


def brow_lines(base, cards):
    """Where the fitted brow cards sit on this face, as two centre lines in skin UV space (inner to outer)."""
    me = base.data
    uvd = me.uv_layers.active.data
    polys = [tuple(p.vertices) for p in me.polygons]
    tree = BVHTree.FromPolygons([v.co for v in me.vertices], polys)
    lines = []
    for sign in (-1, 1):
        pts = []
        for v in cards.data.vertices:
            if v.co.x * sign <= .004:
                continue
            hit = tree.ray_cast(Vector((v.co.x, v.co.y - .1, v.co.z)), Vector((0, 1, 0)), .3)
            if hit[0] is None:
                continue
            p = me.polygons[hit[2]]
            w = [1 / ((me.vertices[i].co - hit[0]).length + 1e-5) ** 2 for i in p.vertices]
            uv = sum((uvd[li].uv * k for li, k in zip(p.loop_indices, w)), Vector((0, 0))) / sum(w)
            pts.append((abs(v.co.x), uv.x, 1 - uv.y))
        pts = np.array(sorted(pts))
        lines.append([tuple(b[:, 1:].mean(0)) for b in np.array_split(pts, 7)])
    bpy.data.objects.remove(cards)
    return lines


def build_atlas(c, path, lip, brows):
    sheet = Image.new('RGBA', ATLAS, (128, 100, 80, 255))
    head, body = skin_maps(c)
    head = add_brows(head, brows, .0062 if c['g'] else .0040)
    if c.get('moustache'):
        head = add_moustache(head, lip)
    parts = {'head': head, 'body': body, 'eyes': eye_map(len(c['hair']) + int(c['skin'] * 100)), 'hair': picture(f"hair/{c['hair']}/*diffuse*.png", (1024, 1024)),
             'lash': picture('eyelashes/eyelashes01/*.png', (512, 512))}
    if c['hair'] == 'short04' and c['age'] > .65:
        c = dict(c, grey=True)
    if c.get('outfit'):
        parts['outfit'] = outfit_map(c['outfit'], c.get('plain', False))
    if c.get('garment'):
        fab = fabric_map(c['garment'])
        parts['outfit' if not c.get('outfit') else 'fabric'] = fab
    if c.get('shoes'):
        parts['shoes'] = picture(f"clothes/{c['shoes']}/*diffuse*.png", (512, 512))
    for name, im in parts.items():
        x, y, w, h = SLOT[name]
        im = im.convert('RGBA').resize((w, h), Image.LANCZOS)
        if name not in ('hair', 'lash'):
            im.putalpha(255)
        if name in ('hair', 'lash'):  # bleed colour under the transparent parts so mips don't fringe
            a = np.asarray(im).astype(float)
            vis = a[..., 3] > 40
            tone = a[vis][:, :3].mean(0) if vis.any() else np.zeros(3)
            rgb = np.where(vis[..., None], a[..., :3], tone)
            if name == 'hair':
                l = rgb.mean(-1, keepdims=True) / max(1, tone.mean())
                rgb = np.clip(np.array([34, 29, 27]) * l * (2.6 if c.get('grey') else 1), 0, 255)
            else:
                rgb = rgb * .12 + np.array([20, 16, 14])
            im = Image.fromarray(np.concatenate([rgb, a[..., 3:]], -1).astype(np.uint8), 'RGBA')
        sheet.paste(im, (x, y))
    sheet.save(path)
    nrm = Image.new('RGB', (ATLAS[0] // 2, ATLAS[1] // 2), (128, 128, 255))
    # Pores and creases for the face, taken from the fine detail of the skin map itself.
    x, y, w, h = (v // 2 for v in SLOT['head'])
    lum = head.convert('L').resize((w, h), Image.LANCZOS)
    fine = np.asarray(lum).astype(float) - np.asarray(lum.filter(ImageFilter.GaussianBlur(3))).astype(float)
    fine = np.clip(fine, -9, 9)
    gy, gx = np.gradient(fine)
    face = np.dstack([128 - np.clip(gx * 5, -40, 40), 128 + np.clip(gy * 5, -40, 40), np.full_like(gx, 250)])
    nrm.paste(Image.fromarray(face.astype(np.uint8)), (x, y))
    f = glob.glob(os.path.join(DATA, f"clothes/{c.get('outfit')}/*_normal.png"))
    if f:
        x, y, w, h = (v // 2 for v in SLOT['outfit'])
        nrm.paste(Image.open(f[0]).convert('RGB').resize((w, h), Image.LANCZOS), (x, y))
    nrm.save(path.replace('.png', '_n.png'))


def remap_uv(obj, slot, custom=None):
    uvl = obj.data.uv_layers.active.data
    uv = np.empty(len(uvl) * 2)
    uvl.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2)
    top = np.stack([uv[:, 0], 1 - uv[:, 1]], 1)
    out = np.empty_like(top)

    def put(sel, p, s):
        x, y, w, h = SLOT[s]
        p = np.clip(p, 0, 1)
        out[sel] = np.stack([(x + PAD + p[:, 0] * (w - 2 * PAD)) / ATLAS[0], (y + PAD + p[:, 1] * (h - 2 * PAD)) / ATLAS[1]], 1)
    if slot == 'skin':
        cx, cy, cw, ch = HEAD_CROP
        inside = np.zeros(len(top), bool)
        for poly in obj.data.polygons:
            li = list(poly.loop_indices)
            t = top[li]
            inside[li] = (t[:, 0] > cx).all() and (t[:, 1] > cy).all() and (t[:, 1] < cy + ch).all()
        put(inside, (top[inside] - [cx, cy]) / [cw, ch], 'head')
        put(~inside, top[~inside], 'body')
    else:
        put(slice(None), top, slot)
    out[:, 1] = 1 - out[:, 1]
    uvl.foreach_set('uv', out.ravel())


def deform_weights(obj, names):
    idx = {g.index: g.name for g in obj.vertex_groups if g.name in names}
    return [[(idx[g.group], g.weight) for g in v.groups if g.group in idx and g.weight > .001] for v in obj.data.vertices]


def new_cloth(name, verts, faces, uvs, weights, rig):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    layer = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for li, vi in zip(poly.loop_indices, poly.vertices):
            layer.data[li].uv = uvs[vi] if not callable(uvs) else uvs(poly, vi)
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for vi, ws in enumerate(weights):
        for b, w in ws:
            (ob.vertex_groups.get(b) or ob.vertex_groups.new(name=b)).add([vi], w, 'REPLACE')
    ob.parent = rig
    ob.modifiers.new('Armature', 'ARMATURE').object = rig
    return ob


def clip_mesh(co, faces, weights, field):
    """Cuts a mesh along field = 0 and keeps the positive side, giving a clean edge instead of a stair-step."""
    co, weights, out, cut = [np.asarray(c) for c in co], list(weights), [], {}
    f = [field(c) for c in co]

    def edge(a, b):
        key = (min(a, b), max(a, b))
        if key not in cut:
            t = f[a] / (f[a] - f[b])
            w = {}
            for src, k in ((weights[a], 1 - t), (weights[b], t)):
                for name, v in src:
                    w[name] = w.get(name, 0) + v * k
            cut[key] = len(co)
            co.append(co[a] * (1 - t) + co[b] * t)
            weights.append(list(w.items()))
            f.append(0)
        return cut[key]
    for face in faces:
        poly = []
        for a, b in zip(face, face[1:] + face[:1]):
            if f[a] >= 0:
                poly.append(a)
            if (f[a] >= 0) != (f[b] >= 0):
                poly.append(edge(a, b))
        if len(poly) > 2:
            out.append(tuple(dict.fromkeys(poly)))
    out = [p for p in out if len(p) > 2]
    used = sorted({v for p in out for v in p})
    at = {v: i for i, v in enumerate(used)}
    return np.array([co[v] for v in used]), [tuple(at[v] for v in p) for p in out], [weights[v] for v in used]


def smooth_open(co, faces, rounds):
    nb = [set() for _ in co]
    for f in faces:
        for a, b in zip(f, f[1:] + f[:1]):
            nb[a].add(b)
            nb[b].add(a)
    co = np.array(co)
    for _ in range(rounds):
        co = np.array([co[i] * .5 + co[list(n)].mean(0) * .5 if n else co[i] for i, n in enumerate(nb)])
    return co


class Garments:
    """Cuts cloth out of MakeHuman's helper shells, which already follow each body's shape."""

    def __init__(self, base, rig):
        self.rig, self.base = rig, base
        me = base.data
        self.co = np.empty(len(me.vertices) * 3)
        if me.shape_keys:
            mix = base.shape_key_add(name='mix', from_mix=True)
            mix.data.foreach_get('co', self.co)
            base.shape_key_remove(mix)
        else:
            me.vertices.foreach_get('co', self.co)
        self.co = self.co.reshape(-1, 3)
        self.bones = {b.name for b in rig.data.bones}
        self.w = deform_weights(base, self.bones)
        names = {g.index: g.name for g in base.vertex_groups}
        # Remember everything now: the helper shells are deleted from the body before the cloth is cut.
        self.group = {}
        for v in me.vertices:
            for g in v.groups:
                if g.weight > .5 and names[g.group].startswith(('helper', 'body')):
                    self.group.setdefault(names[g.group], set()).add(v.index)
        self.faces = [tuple(p.vertices) for p in me.polygons]
        head = lambda n: rig.data.bones[n].head_local
        self.waist = head('spine_01').z + .05
        self.knee, self.ankle, self.chest = head('calf_l').z, head('foot_l').z, head('spine_03')
        self.neck, self.shoulder = head('neck_01'), head('upperarm_l')
        body = self.members('body')
        top = self.neck.z + .01  # leave the head out: cloth must not climb onto it
        faces = [tuple(p.vertices) for p in me.polygons if all(v in body and self.co[v][2] < top for v in p.vertices)]
        self.body = body
        self.tree = BVHTree.FromPolygons([Vector(v) for v in self.co], faces)
        self.kd = KDTree(len(body))
        for i in body:
            self.kd.insert(self.co[i], i)
        self.kd.balance()

    def members(self, name):
        return self.group[name]

    def near(self, p):
        return self.w[self.kd.find(p)[1]]

    def shell(self, helper, keep):
        """Faces of a helper shell whose corners all pass keep(co, dominant bone)."""
        m = self.members(helper)
        dom = lambda i: max(self.w[i], key=lambda t: t[1])[0] if self.w[i] else ''
        ok = {i for i in m if keep(self.co[i], dom(i))}
        faces = [p for p in self.faces if all(v in ok for v in p)]
        used = sorted({v for f in faces for v in f})
        at = {v: k for k, v in enumerate(used)}
        return self.co[used].copy(), [tuple(at[v] for v in f) for f in faces], [self.w[v] for v in used]

    def skirt(self, hem, flare, pleats, uv_top=1.0, wrap=1.0, top=None):
        """A draped tube from the waist to the hem, with folds that deepen towards the hem."""
        co, _, _ = self.shell('helper-skirt', lambda p, b: True)
        rings, seg = 26, 96
        hands = ('hand', 'lower', 'upper', 'index', 'middle', 'ring', 'pinky', 'thumb')
        body_z = np.array([self.co[i][2] for i in self.body if not any(b.startswith(hands) for b, _ in self.w[i])])
        verts, faces, uvs, weights = [], [], [], []
        ang = np.arctan2(co[:, 0], -co[:, 1])
        waist = top or self.waist
        hip = self.waist - .16
        for r in range(rings + 1):
            t = r / rings
            z = hem + (waist - hem) * t
            near = np.abs(co[:, 2] - max(z, co[:, 2].min() + .01)) < .05
            src = near if near.sum() > 10 else np.ones(len(co), bool)
            near_ring = next(w for w in (.02, .035, .06, .1) if (np.abs(body_z - z) < w).any())
            pts = np.array([[p.x, p.y] for i in self.body for p in [Vector(self.co[i])] if abs(p.z - z) < near_ring and not any(b.startswith(hands) for b, _ in self.w[i])])
            cx, cy = (pts.min(0) + pts.max(0)) / 2
            for s in range(seg + 1):
                a = (s / seg - .5) * 2 * np.pi
                d = np.array([np.sin(a), -np.cos(a)])
                reach = ((pts - [cx, cy]) @ d).max() if len(pts) else .1
                sk = np.abs(np.angle(np.exp(1j * (ang[src] - a)))) < .3
                shell = np.hypot(co[src][sk, 0] - cx, co[src][sk, 1] - cy).max() if sk.any() else reach
                drop = np.clip((hip - z) / max(.01, hip - hem), 0, 1)
                front = np.exp(-(a / .5) ** 2)
                fold = np.sin(a * 13) * .35 + np.sin(a * 7 + 1.3) * .4
                if pleats:
                    fold += front * np.sin(a * 46) * 1.3
                radius = max(reach + .012, reach * .8 + shell * .2) + flare * drop + fold * .011 * drop ** .7
                verts.append((cx + d[0] * radius, cy + d[1] * radius, z))
                uvs.append((s / seg * wrap, t * uv_top))
                k = .5 + d[0] * .40
                # The cloth hangs from the pelvis and is carried by both thighs, never split between the legs.
                leg = np.clip((self.waist - .04 - z) / .3, 0, .82)
                low = np.clip((self.knee + .05 - z) / .3, 0, 1) * .55
                weights.append([('pelvis', 1 - leg), ('thigh_l', leg * k * (1 - low)), ('thigh_r', leg * (1 - k) * (1 - low)), ('calf_l', leg * k * low), ('calf_r', leg * (1 - k) * low)])
        for r in range(rings):
            for s in range(seg):
                a = r * (seg + 1) + s
                faces.append((a, a + 1, a + seg + 2, a + seg + 1))
        co2 = np.array(verts).reshape(rings + 1, seg + 1, 3)
        for _ in range(2):  # smooth down the length only, keeping the folds
            co2[1:-1] = (co2[:-2] + co2[1:-1] * 2 + co2[2:]) / 4
        return co2.reshape(-1, 3), faces, uvs, weights

    def bodice(self, low, sleeve, offset, neckline, v0, v1):
        """Blouse or kurti top: the tights shell from `low` to the neckline, with sleeves of the given reach (0..1)."""
        s = self.shoulder
        e = self.rig.data.bones['lowerarm_l'].head_local
        arm = (e - s)

        def keep(p, b):
            return not (b.startswith(('hand', 'foot', 'ball', 'head', 'index', 'middle', 'ring', 'pinky', 'thumb')) or (b.startswith('calf')))

        def reach(p):  # how far along the upper arm, 0 at the shoulder and 1 at the elbow
            q = Vector((abs(p[0]), p[1], p[2])) - Vector((abs(s.x), s.y, s.z))
            return (sleeve - q.dot(arm) / arm.length_squared) if abs(p[0]) > abs(s.x) * .8 else 1

        def neck_edge(p):  # a scooped oval around the base of the neck, deeper in front
            front = p[1] < self.neck.y + .01
            return np.hypot(p[0] / .082, (p[2] - self.neck.z - .012) / (neckline if front else .035)) - 1 if p[2] < self.neck.z + .012 else abs(p[0]) - .082
        co, faces, w = self.shell('helper-tights', keep)
        for field in (lambda p: p[2] - low, reach, neck_edge):
            co, faces, w = clip_mesh(co, faces, w, field)
        n = np.zeros_like(co)
        for f in faces:
            a, b, c = (co[f[i]] for i in range(3))
            fn = np.cross(b - a, c - a)
            for i in f:
                n[i] += fn
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
        co = co + n * offset
        z = co[:, 2]
        t = (z - low) / (self.neck.z - low)
        uv = np.stack([(np.arctan2(co[:, 0], -co[:, 1]) / (2 * np.pi) + .5) * .98 + .01, v0 + np.clip(t, 0, 1) * (v1 - v0)], 1)
        span = lambda poly, vi, me=None: uv[vi]
        # Keep faces that cross the back seam from smearing the whole texture.
        fixed = {}
        for k, f in enumerate(faces):
            us = uv[list(f), 0]
            fixed[k] = us.max() - us.min() > .5
        get = lambda poly, vi: (uv[vi][0] + (1 if fixed[poly.index] and uv[vi][0] < .5 else 0), uv[vi][1]) if not fixed[poly.index] else (.99, uv[vi][1])
        return co, faces, get, w

    def pallu(self):
        """The loose end of the saree: up across the chest from the right hip, over the left shoulder and down the back."""
        n, m = 64, 14
        ls = Vector((abs(self.shoulder.x), self.shoulder.y, self.shoulder.z))
        top = Vector((ls.x * .70, ls.y, 0))
        grid = np.zeros((n + 1, m + 1, 3))
        cen = Vector((0, self.chest.y, 0))

        def surf(x, z, front):
            sgn = -1 if front else 1
            hit = self.tree.ray_cast(Vector((x, cen.y + sgn * .6, z)), Vector((0, -sgn, 0)), 1.0)[0]
            return hit
        for i in range(n + 1):
            t = i / n
            for j in range(m + 1):
                s = j / m - .5
                if t < .5:  # front: a band rising from the right hip to the left shoulder
                    k = t / .5
                    e = k * k * (3 - 2 * k)
                    width = .30 * (1 - e) + .13 * e
                    x = -.13 * (1 - k) + top.x * k + s * width * .75
                    z = (self.waist + .02) * (1 - k) + (ls.z + .03) * k - s * width * (1.05 - .8 * e)
                    p = surf(x, z, True)
                    q = p if p else Vector((x, cen.y - .02, z))
                    y = q.y - .016
                    if k > .86:
                        up = (k - .86) / .14
                        down = self.tree.ray_cast(Vector((x, ls.y, ls.z + .4)), Vector((0, 0, -1)), 1)[0]
                        if down:
                            y = y * (1 - up) + ls.y * up
                            z = z * (1 - up) + (down.z + .014) * up
                    grid[i, j] = (x, y, z)
                else:
                    k = (t - .5) / .5
                    width = .13 + .12 * min(1, k * 1.6)
                    x = top.x * (1 - k * .25) + s * width
                    z = (ls.z + .01) - k * (ls.z - self.knee - .12)
                    p = surf(x, z, False)
                    y = (p.y if p else cen.y + .05) + .02
                    if k < .1:
                        down = self.tree.ray_cast(Vector((x, ls.y, ls.z + .4)), Vector((0, 0, -1)), 1)[0]
                        f = k / .1
                        if down:
                            y = ls.y * (1 - f) + y * f
                            z = (down.z + .014) * (1 - f) + z * f
                    grid[i, j] = (x, y, z)
        # Cloth can't follow every hollow: hang from the outermost point above and relax.
        for i in range(n // 2 + 6, n + 1):
            grid[i, :, 1] = np.maximum(grid[i, :, 1], grid[i - 1, :, 1] - .002)
        for _ in range(5):
            grid[1:-1] = (grid[:-2] + grid[1:-1] * 2 + grid[2:]) / 4
            grid[:, 1:-1] = (grid[:, :-2] + grid[:, 1:-1] * 2 + grid[:, 2:]) / 4
        verts = grid.copy()
        for j in range(m + 1):  # pleats running along its length
            verts[:, j, 1] += np.where(np.arange(n + 1) <= n // 2, -1, 1) * (.004 * (j % 2))
        verts = verts.reshape(-1, 3)
        out = []
        for v in verts:
            hit = self.tree.find_nearest(Vector(v))
            if hit[0] is not None:
                d = Vector(v) - hit[0]
                if d.dot(hit[1]) < .012:
                    v = np.array(hit[0] + hit[1] * .013)
            out.append(v)
        faces, uvs = [], []
        for i in range(n + 1):
            for j in range(m + 1):
                uvs.append((i / n * .9 + .05, j / m))
        for i in range(n):
            for j in range(m):
                a = i * (m + 1) + j
                faces.append((a, a + m + 1, a + m + 2, a + 1))
        weights = []
        for v in out:
            w = [(b, k) for b, k in self.near(v) if b.startswith(('spine', 'pelvis', 'clavicle', 'neck'))]
            tot = sum(k for _, k in w)
            weights.append([(b, k / tot) for b, k in w] if tot > .05 else [('pelvis', 1.0)])
        # Blend weights so the free end doesn't tear between bones.
        return np.array(out), faces, uvs, weights


def drop_faces(obj, test):
    """Removes faces for which test(centre, dominant bone name) is true."""
    import bmesh
    names = {g.index: g.name for g in obj.vertex_groups}
    dom = [max(((names[g.group], g.weight) for g in v.groups if names[g.group] in RIG_BONES), key=lambda t: t[1], default=('', 0))[0] for v in obj.data.vertices]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    kill = [f for f in bm.faces if all(test(v.co, dom[v.index]) for v in f.verts)]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    bm.to_mesh(obj.data)
    bm.free()


RIG_BONES = set()


def shorten(obj, z, flare):
    """Turns a shirt-and-trousers suit into an untucked shirt: clean hem at z, standing slightly off the body."""
    import bmesh
    names = {g.index: g.name for g in obj.vertex_groups}
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    deform = bm.verts.layers.deform.active
    arms = ('upperarm', 'lowerarm', 'hand', 'clavicle')
    body = {f for f in bm.faces if not any(names[max(v[deform].items(), key=lambda t: t[1])[0]].startswith(arms) for v in f.verts if v[deform])}
    geom = list(body) + list({e for f in body for e in f.edges}) + list({v for f in body for v in f.verts})
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_inner=True)
    cy = sum(v.co.y for v in bm.verts) / len(bm.verts)
    for v in bm.verts:
        k = max(0, min(1, (z + .16 - v.co.z) / .16))
        if k and v[deform] and not names[max(v[deform].items(), key=lambda t: t[1])[0]].startswith(arms):
            d = Vector((v.co.x, v.co.y - cy, 0)).normalized()
            v.co += d * flare * k
    bm.to_mesh(obj.data)
    bm.free()


def loose_parts(me):
    par = list(range(len(me.vertices)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for e in me.edges:
        a, b = (find(v) for v in e.vertices)
        par[a] = b
    groups = {}
    for v in range(len(par)):
        groups.setdefault(find(v), []).append(v)
    return list(groups.values())


def paint(obj, fn):
    """Vertex colours: R = upper garment / main cloth, G = lower garment, B = skin, all three = eyes. The app dyes by these."""
    layer = obj.data.color_attributes.new('Color', 'BYTE_COLOR', 'POINT')
    for v in obj.data.vertices:
        layer.data[v.index].color_srgb = (*fn(v.index), 1)


def build(name, c):
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.materials, bpy.data.images):
        for it in list(coll):
            coll.remove(it)
    base = HumanService.create_human()
    macros = dict(gender=c['g'], age=c['age'], weight=c['weight'], muscle=c['muscle'], height=c['height'], proportions=.6, caucasian=c.get('mix', (.66, .2, .14))[0], asian=c.get('mix', (.66, .2, .14))[1], african=c.get('mix', (.66, .2, .14))[2], cupsize=.5, firmness=.55)
    for k, v in macros.items():
        HumanObjectProperties.set_value(k, float(v), entity_reference=base)
    TargetService.reapply_macro_details(base)
    rig = HumanService.add_builtin_rig(base, 'game_engine')
    RIG_BONES.clear()
    RIG_BONES.update(b.name for b in rig.data.bones)
    units = glob.glob(os.path.join(os.path.dirname(sys.modules[TargetService.__module__].__file__), '..', 'data', 'targets', 'expression', 'units', 'caucasian'))[0]

    def face(unit, weight):
        return TargetService.load_target(base, os.path.join(units, unit + '.target.gz'), weight=weight, name=unit)
    # A relaxed, friendly look: the neutral MakeHuman face reads as a frown.
    face('mouth-corner-puller', .38)
    for side in ('left', 'right'):
        face(f'eyebrows-{side}-inner-up', .22)
        face(f'eye-{side}-slit', .12)
    cut = Garments(base, rig)

    def wear(path, kind):
        f = sorted(glob.glob(os.path.join(DATA, path, '*.mhclo')))[0]
        return HumanService.add_mhclo_asset(f, base, asset_type=kind, subdiv_levels=0)
    parts = []
    outfit = wear(f"clothes/{c['outfit']}", 'Clothes') if c.get('outfit') else None
    shoes = wear(f"clothes/{c['shoes']}", 'Clothes') if c.get('shoes') else None
    garment = c.get('garment')
    extra = [('eyes', wear('eyes/high-poly', 'Eyes')), ('hair', wear(f"hair/{c['hair']}", 'Hair')), ('lash', wear('eyelashes/eyelashes01', 'Eyelashes'))]
    # The eye model has a clear cornea over the iris; drawn solid it would black the eye out. The shader adds the shine.
    import bmesh
    eyes = extra[0][1].data
    bm = bmesh.new()
    bm.from_mesh(eyes)
    uv = bm.loops.layers.uv.active
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(l[uv].uv.x > .85 and l[uv].uv.y < .15 for l in f.loops)], context='FACES')
    bm.to_mesh(eyes)
    bm.free()
    brow_cards = wear(f"eyebrows/{c['brow']}", 'Eyebrows')
    ExportService.bake_modifiers_remove_helpers(base, bake_masks=True, bake_subdiv=False, remove_helpers=True)
    lids = None
    if base.data.shape_keys:
        def offsets(key):
            a, b = np.empty(len(base.data.vertices) * 3), np.empty(len(base.data.vertices) * 3)
            key.data.foreach_get('co', a)
            base.data.shape_keys.key_blocks[0].data.foreach_get('co', b)
            return a - b
        lids = sum(offsets(face(f'eye-{side}-closure', 0)) for side in ('left', 'right')) if BLINK else None
        # Freeze this person's shape (clearing the keys alone would snap back to the neutral body).
        mix = base.shape_key_add(name='mix', from_mix=True)
        co = np.empty(len(base.data.vertices) * 3)
        mix.data.foreach_get('co', co)
        base.shape_key_clear()
        base.data.vertices.foreach_set('co', co)
        if lids is not None:
            base.shape_key_add(name='Basis')
            key = base.shape_key_add(name='blink')
            key.data.foreach_set('co', co + lids)
            key.value = 0

    slot = 'outfit' if not outfit else 'fabric'
    cloths = []
    if garment == 'saree':
        cloths = [cut.skirt(cut.ankle - .03, .025, True, .98, .98), cut.bodice(cut.chest.z - .05, .55, .006, .05, .2, .88), cut.pallu()]
        drop_faces(base, lambda p, b: b.startswith(('thigh', 'calf')) and p.z > cut.ankle + .05 or b == 'pelvis')
    elif garment == 'veshti':
        cloths = [cut.skirt(cut.ankle - .01, .02, False, .98, .98, cut.waist + .015)]
        shorten(outfit, cut.waist - .06, 0)
        drop_faces(base, lambda p, b: b.startswith(('thigh', 'pelvis')) or b.startswith('calf') and p.z > cut.ankle + .12)
    elif garment == 'kurti':
        cloths = [cut.skirt(cut.knee - .06, .05, False, .5, .98), cut.bodice(cut.waist - .11, .85, .01, .035, .47, .98)]
        drop_faces(outfit, lambda p, b: p.z > cut.waist - .02)
    for i, (co, faces, uvs, w) in enumerate(cloths):
        ob = new_cloth(f'cloth{i}', co, faces, uvs, w, rig)
        remap_uv(ob, slot)
        blouse = garment == 'saree' and i == 1
        paint(ob, (lambda _: (0, 1, 0)) if blouse else (lambda _: (0, 0, 0)) if garment == 'veshti' else (lambda _: (1, 0, 0)))
        parts.append(ob)

    lips = {v.index for v in base.data.vertices for g in v.groups if base.vertex_groups[g.group].name == 'lips'}
    uvd = base.data.uv_layers.active.data
    pts = np.array([[uvd[li].uv.x, 1 - uvd[li].uv.y] for p in base.data.polygons for li, v in zip(p.loop_indices, p.vertices) if v in lips and uvd[li].uv.x > HEAD_CROP[0]])
    pts = pts[np.abs(pts - np.median(pts, 0)).max(1) < .05]  # the inside of the mouth is mapped elsewhere
    lip = (np.percentile(pts[:, 0], 2), np.percentile(pts[:, 0], 98), pts[:, 1].min(), pts[:, 1].max())
    brows = brow_lines(base, brow_cards)
    remap_uv(base, 'skin')
    paint(base, lambda _: (0, 0, 1))
    parts.append(base)
    if outfit:
        crotch = cut.waist - .1
        tone = {}
        z = [v.co.z for v in outfit.data.vertices]
        for part in loose_parts(outfit.data):
            upper = np.mean([z[v] for v in part]) > crotch
            for v in part:
                tone[v] = (1, 0, 0) if upper else (0, 1, 0)
        paint(outfit, lambda v: tone[v])
        remap_uv(outfit, 'outfit')
        parts.append(outfit)
    if shoes:
        paint(shoes, lambda _: (0, 0, 0))
        remap_uv(shoes, 'shoes')
        parts.append(shoes)
    for s, ob in extra:
        paint(ob, (lambda _: (1, 1, 1)) if s == 'eyes' else (lambda _: (0, 0, 0)))  # all three = wet eye
        remap_uv(ob, s)
        parts.append(ob)

    # One atlas, two materials: solid parts and alpha-cut hair.
    atlas = os.path.join(WORK, 'atlas', f'{name}.png')
    os.makedirs(os.path.dirname(atlas), exist_ok=True)
    build_atlas(c, atlas, lip, brows)
    mats = []
    for mname in ('person', 'hair'):
        mat = bpy.data.materials.new(mname)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        nt.links.new(bsdf.outputs[0], out.inputs[0])
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(atlas, check_existing=True)
        nt.links.new(tex.outputs[0], bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = .75
        if mname == 'hair':
            nt.links.new(tex.outputs[1], bsdf.inputs['Alpha'])
            bsdf.inputs['Roughness'].default_value = .5
        else:
            nrm = nt.nodes.new('ShaderNodeTexImage')
            nrm.image = bpy.data.images.load(atlas.replace('.png', '_n.png'), check_existing=True)
            nrm.image.colorspace_settings.name = 'Non-Color'
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nt.links.new(nrm.outputs[0], nm.inputs['Color'])
            nt.links.new(nm.outputs[0], bsdf.inputs['Normal'])
        mats.append(mat)
    alpha = {id(ob) for s, ob in extra if s != 'eyes'}
    solid, hairy = [], []
    for ob in parts:
        for m in [m for m in ob.modifiers if m.type != 'ARMATURE']:
            ob.modifiers.remove(m)
        if not any(m.type == 'ARMATURE' for m in ob.modifiers):
            ob.modifiers.new('Armature', 'ARMATURE').object = rig
        ob.data.materials.clear()
        ob.data.materials.append(mats[1 if id(ob) in alpha else 0])
        for g in [g for g in ob.vertex_groups if g.name not in RIG_BONES]:
            ob.vertex_groups.remove(g)
        for uv in list(ob.data.uv_layers):
            if uv != ob.data.uv_layers.active:
                ob.data.uv_layers.remove(uv)
        ob.data.uv_layers.active.name = 'UVMap'
        for p in ob.data.polygons:
            p.use_smooth = True
        (hairy if id(ob) in alpha else solid).append(ob)
    for group, label in ((solid, 'person'), (hairy, 'hair')):
        bpy.ops.object.select_all(action='DESELECT')
        for ob in group:
            ob.hide_set(False)
            ob.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        bpy.ops.object.join()
        group[0].name = label
        group[0].data.color_attributes.active_color = group[0].data.color_attributes['Color']
    animate(rig)
    print(name, 'verts', len(solid[0].data.vertices), len(hairy[0].data.vertices), 'height', round(max(v.co.z for v in solid[0].data.vertices), 2))
    if os.environ.get('PREVIEW'):
        return solid[0], hairy[0], rig
    os.makedirs(os.path.join(WORK, 'glb'), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(WORK, 'glb', f'{name}.glb'), export_format='GLB', export_animation_mode='ACTIONS', export_vertex_color='ACTIVE',
                              export_all_vertex_colors=False, export_force_sampling=True, export_frame_step=1, export_optimize_animation_size=True,
                              export_influence_nb=4, export_def_bones=False, export_extras=False, export_yup=True, export_image_format='AUTO')


CLIPS = {}
C = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float)  # BVH (Y up, faces +Z) -> Blender (Z up, faces -Y)


def load_clips():
    f = os.path.join(WORK, 'bvh')
    spec = {
        # An unhurried walk and a relaxed run (CMU subject 35), whose loops close to within 2-3 cm.
        'Walk': ('35_01', (14, 356), (.95, 1.25), True, 1.2), 'Run': ('35_20', (14, 162), (.62, .86), True, 3),
        'Phone': ('OnPhoneLeft_FW', (411, 6955), (.8, 1.35), True, .93), 'Pockets': ('HandsInPockets_FW', (421, 6936), (.8, 1.35), True, .95),
        'Idle': ('Neutral_ID', (655, 1555), (4, 7), False, 0), 'Wave': ('Waving_ID', (471, 1243), (2, 3.5), False, 0),
    }
    for name, (file, cut, sec, moving, fast) in spec.items():
        print(name)
        b = (mocap.Cmu if file[0].isdigit() else mocap.Bvh)(os.path.join(f, file + '.bvh'))
        g, root, speed = mocap.loop(b, *cut, sec, moving, min_speed=fast, balanced=name in ('Walk', 'Run'))
        # Bring the actor's stoop to an everyday posture: ease the trunk, then level the gaze.
        pitch = lambda j: np.degrees(np.arctan2(g[:, j, 2, 1], g[:, j, 1, 1])).mean()  # 0 = upright, + = leaning forward
        trunk, neck = b.index('Chest'), b.index('Neck')
        upper = [j for j in range(len(b.names)) if j == trunk or any(k in b.names[j] for k in ('Chest', 'Neck', 'Head', 'Collar', 'Shoulder', 'Elbow', 'Wrist'))]
        want = {'Run': 9}.get(name, 3)
        lean = pitch(b.index('Chest4'))
        up = mocap._axis('X', np.array([want - lean]))[0]
        g[:, upper] = up @ g[:, upper]
        for bone, target in (('Neck', want + 4), ('Head', {'Phone': 12}.get(name, 2))):
            j = b.index(bone)
            fix = mocap._axis('X', np.array([target - np.degrees(np.arctan2(-g[:, j, 1, 2], g[:, j, 2, 2])).mean()]))[0]
            g[:, j] = fix @ g[:, j]
        print(f'  trunk pitch {lean:.0f} -> {want}')
        # Height of the hips when standing straight: ankle, leg, and the drop from the hips to the leg.
        ankles = mocap.fk(b, b.local, b.root)[1][:, [b.index('LeftAnkle'), b.index('RightAnkle')], 1]
        b.stand = 86.957947 + 9.69983 + 1.292898 if type(b) is mocap.Bvh else 86.957947 - b.offset[b.index('LeftHip')][1] + np.percentile(ankles, 4)
        CLIPS[name] = (b, g, root, speed)


def turn(a, b):
    return np.array(Vector(a).rotation_difference(Vector(b)).to_matrix())


def animate(rig):
    bones = rig.data.bones
    rest = {b.name: np.array(b.matrix_local.to_3x3()) for b in bones}
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    order = [b.name for b in bones]  # parents first
    curl = {}
    for b in bones:
        for f in ('index', 'middle', 'ring', 'pinky'):
            if b.name.startswith(f):
                curl[b.name] = 1
    rig.animation_data_create()
    thigh = (bones['thigh_l'].head_local - bones['calf_l'].head_local).length + (bones['calf_l'].head_local - bones['foot_l'].head_local).length
    for clip, (bvh, g, root, speed) in CLIPS.items():
        scale = thigh / (np.linalg.norm(bvh.offset[bvh.index('LeftKnee')]) + np.linalg.norm(bvh.offset[bvh.index('LeftAnkle')]))
        hip0 = bvh.stand
        print(clip, 'covers', round(speed * (len(g) - 1) / 30 * scale * 100, 3), 'm a cycle on this body')
        src = C @ g @ C.T
        world = {}
        align = {}
        for tgt, name, child in BONES:
            if child == '=':
                align[tgt] = align['lowerarm' + tgt[-2:]]
            elif child:
                kid = bvh.offset[[j for j, p in enumerate(bvh.parent) if p == bvh.index(name)][0]]
                align[tgt] = turn(bones[child].head_local - bones[tgt].head_local, C @ kid)
            else:
                align[tgt] = np.eye(3)
            world[tgt] = src[:, bvh.index(name)] @ align[tgt] @ rest[tgt]
        act = bpy.data.actions.new(clip)
        rig.animation_data.action = act
        last = {}
        n = len(g)
        for b in order:
            par = bones[b].parent
            pr = rest[par.name] if par else np.eye(3)
            pw = world.get(par.name) if par else np.broadcast_to(np.eye(3), (n, 3, 3))
            if b not in world:
                if b in curl:  # relaxed fingers
                    side = b[-1]
                    axis = np.array(bones['hand_' + side].matrix_local.to_3x3())
                    fwd = Vector((0, -1, 0))
                    amt = np.radians({'1': 14, '2': 22, '3': 16}[b.split('_')[1][-1]] * (2.9 if clip == 'Run' else 1))  # loose fists for running
                    bend = np.array(Matrix.Rotation(amt * (-1 if side == 'l' else 1), 3, fwd))
                    world[b] = pw @ np.linalg.inv(pr) @ bend @ rest[b]
                else:
                    world[b] = pw @ np.linalg.inv(pr) @ rest[b]
            basis = np.linalg.inv(np.linalg.inv(pr) @ rest[b]) @ np.linalg.inv(pw) @ world[b]
            pb = rig.pose.bones[b]
            for f in range(n):
                q = Matrix(basis[f]).to_quaternion()
                if b in last and last[b].dot(q) < 0:
                    q.negate()
                last[b] = q
                pb.rotation_quaternion = q
                pb.keyframe_insert('rotation_quaternion', frame=f)
                if b == 'pelvis':
                    d = root[f] - [0, hip0, 0]
                    pb.location = np.linalg.inv(rest[b]) @ (C @ d / 100 * (scale * 100))
                    pb.keyframe_insert('location', frame=f)
                if b not in curl and b not in {x[0] for x in BONES}:
                    break
    rig.animation_data.action = None


if __name__ == '__main__':
    load_clips()
    names = sys.argv[3:] or list(CAST)
    for nm in names:
        build(nm, CAST[nm])
    import json
    with open(os.path.join(WORK, 'speeds.json'), 'w') as fh:
        json.dump({k: round(float(v[3]), 3) for k, v in CLIPS.items()}, fh)
