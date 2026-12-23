"""Builds the city's people from the Microsoft Rocketbox avatar library (MIT), made to look like the people of Chennai.

Heads and bodies are combined freely (all men share one skeleton, all women another), skin and eyes are toned from the
photographs, moustaches, bindis and vibhuti are painted, and veshtis, lungis, sarees and dupattas are cut here.
Usage: python build_cast.py <rocketbox/Assets> <workdir> people|motion|animals|statues [name ...]
Needs `bpy`, numpy and Pillow. Then: node scripts/people/optimise.mjs <workdir>/glb, and <workdir>/animals public/models/animals
"""
import glob
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
from PIL import Image, ImageDraw, ImageFilter

# Skin as display colour (sRGB) of a cheek in even light.
TONES = {'fair': (206, 158, 124), 'wheat': (191, 141, 106), 'brown': (170, 121, 88), 'deep': (147, 101, 72), 'dark': (124, 83, 59)}

# head, body: avatars. dye: garments washed to grey so the app can colour them. extra: garment cut here.
CAST = {
    'm-hero': dict(head='Medical_Male_01', body='Male_Adult_08', tone='wheat', dye='top', stubble=.25),
    'm-office': dict(head='Business_Male_06', body='Business_Male_06', tone='brown', dye='top', moustache=.9),
    'm-shirt': dict(head='Male_Adult_14', body='Male_Adult_14', tone='brown', dye='top', moustache=.8, grey=.35),
    'm-tee': dict(head='Business_Male_05', body='Male_Adult_16', tone='deep', dye='top', plain=True),
    'm-checks': dict(head='Male_Adult_07', body='Delivery_Male_01', tone='brown', moustache=.85),
    'm-cap': dict(head='Wood_Male_01', body='Wood_Male_01', tone='deep'),
    'm-kurta': dict(head='Male_Adult_15', body='Male_Adult_15', tone='wheat'),
    'm-polo': dict(head='Male_Adult_01', body='Male_Adult_01', tone='wheat', stubble=.35),
    'm-veshti': dict(head='Male_Adult_14', body='Male_Adult_11', tone='deep', dye='top', moustache=1, grey=.6, vibhuti=True, extra='veshti', feet='Male_Adult_15'),
    'm-lungi': dict(head='Business_Male_06', body='Male_Adult_01', tone='dark', dye='top', plain=True, moustache=1, extra='lungi'),
    'm-black': dict(head='Male_Adult_10', body='Male_Adult_11', tone='brown', dye='top', moustache=.6),
    'w-saree': dict(head='Female_Adult_11', body='Female_Adult_08', tone='brown', dye='both', plain=True, bindi=True, extra='saree'),
    'w-saree2': dict(head='Female_Adult_08', body='Female_Adult_08', tone='wheat', dye='both', plain=True, bindi=True, extra='saree', border=1),
    'w-kurti': dict(head='Female_Adult_03', body='Female_Adult_08', tone='brown', dye='top', plain=True, bindi=True, extra='kurti', legs=(.78, .72, .62)),
    'w-kurti2': dict(head='Female_Adult_11', body='Female_Adult_08', tone='deep', dye='top', plain=True, bindi=True, extra='kurti', legs=(.16, .15, .17)),
    'w-hijab': dict(head='Female_Adult_06', body='Female_Adult_06', tone='wheat', dye='top'),
    'w-abaya': dict(head='Female_Adult_10', body='Female_Adult_10', tone='wheat'),
    'w-tee': dict(head='Female_Adult_08', body='Female_Adult_08', tone='wheat', dye='top', plain=True),
    'w-shirt': dict(head='Female_Adult_03', body='Female_Adult_01', tone='brown', dye='top'),
}

ATLAS = (2560, 1024)
SLOT = {'head': (0, 0, 1024, 1024), 'body': (1024, 0, 1024, 1024), 'hair': (2048, 0, 512, 512), 'cloth': (2048, 512, 512, 512)}
PAD = 3

BONES = {'Bip01 Pelvis': 'pelvis', 'Bip01 Spine': 'spine_01', 'Bip01 Spine1': 'spine_02', 'Bip01 Spine2': 'spine_03', 'Bip01 Neck': 'neck_01', 'Bip01 Head': 'head'}
for a, b in (('L', 'l'), ('R', 'r')):
    for x, y in (('Clavicle', 'clavicle'), ('UpperArm', 'upperarm'), ('Forearm', 'lowerarm'), ('Hand', 'hand'), ('Thigh', 'thigh'), ('Calf', 'calf'), ('Foot', 'foot'), ('Toe0', 'ball')):
        BONES[f'Bip01 {a} {x}'] = f'{y}_{b}'
    for i, f in enumerate(('thumb', 'index', 'middle', 'ring', 'pinky')):
        for j, k in enumerate(('', '1', '2')):
            BONES[f'Bip01 {a} Finger{i}{k}'] = f'{f}_0{j + 1}_{b}'
JAW = {'Bip01 MJaw': 1, 'Bip01 MBottomLip': 1, 'Bip01 MTongue': 1, 'Bip01 LMouthBottom': .8, 'Bip01 RMouthBottom': .8, 'Bip01 RMasseter': .3, 'Bip01 LMasseter': .3, 'Bip01 RMouthCorner': .4, 'Bip01 LMouthCorner': .4}
LIDS = {'Bip01 LEyeBlinkTop': 1, 'Bip01 REyeBlinkTop': 1, 'Bip01 LEyeBlinkBottom': -.18, 'Bip01 REyeBlinkBottom': -.18}

lin = lambda v: np.where(np.asarray(v) <= .04045, np.asarray(v) / 12.92, ((np.asarray(v) + .055) / 1.055) ** 2.4)
srgb = lambda v: np.where(np.clip(v, 0, 1) <= .0031308, np.clip(v, 0, 1) * 12.92, 1.055 * np.clip(v, 1e-6, 1) ** (1 / 2.4) - .055)
smooth = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def wipe():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def folder(name):
    return glob.glob(f'{ASSETS}/Avatars/*/{name}')[0]


def load(name):
    """An avatar as (armature, {'head','body','opacity': object}), in metres, facing -Y, standing on z = 0."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=[p for p in glob.glob(folder(name) + '/Export/*.fbx') if 'facial' not in p][0], use_anim=False)
    new = [o for o in bpy.data.objects if o not in before]
    rig = next(o for o in new if o.type == 'ARMATURE')
    mesh = max((o for o in new if o.type == 'MESH'), key=lambda o: len(o.data.vertices))
    for o in new:
        if o not in (rig, mesh):
            bpy.data.objects.remove(o)
    bpy.ops.object.select_all(action='DESELECT')
    mw = mesh.matrix_world.copy()
    mesh.parent = None
    mesh.matrix_world = mw
    for o in (rig, mesh):
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    mesh.modifiers.clear()
    kinds = [next(k for k in ('head', 'opacity', 'body') if k in m.name.lower()) if any(k in m.name.lower() for k in ('head', 'opacity', 'body')) else 'body' for m in mesh.data.materials]
    parts = {}
    for k in set(kinds):
        o = mesh.copy()
        o.data = mesh.data.copy()
        bpy.context.collection.objects.link(o)
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if kinds[f.material_index] != k], context='FACES')
        bm.to_mesh(o.data)
        bm.free()
        parts[k] = o
    bpy.data.objects.remove(mesh)
    return rig, parts


def tex(name, kind, what='color', size=1024):
    f = glob.glob(f'{folder(name)}/Textures/*{kind}_{what}.tga')
    return Image.open(f[0]).resize((size, size), Image.LANCZOS) if f else None


def weights(o):
    names = {g.index: g.name for g in o.vertex_groups}
    return [{names[g.group]: g.weight for g in v.groups if g.weight > 1e-4} for v in o.data.vertices]


def coords(o):
    c = np.empty(len(o.data.vertices) * 3)
    o.data.vertices.foreach_get('co', c)
    return c.reshape(-1, 3)


def uvs(o):
    """UV of each loop, from the top left."""
    d = o.data.uv_layers.active.data
    u = np.empty(len(d) * 2)
    d.foreach_get('uv', u)
    u = u.reshape(-1, 2)
    u[:, 1] = 1 - u[:, 1]
    return u


def raster(o, value, size=1024, grow=3):
    """Paints a number per polygon into texture space; -1 where nothing is mapped."""
    u = uvs(o)
    im = Image.new('F', (size, size), -1)
    d = ImageDraw.Draw(im)
    for p in o.data.polygons:
        q = [tuple(u[i] * size) for i in p.loop_indices]
        d.polygon(q, fill=float(value(p)))
    a = np.asarray(im).copy()
    for _ in range(grow):  # bleed over the seams
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            b = np.roll(a, s, ax)
            a = np.where(a < 0, b, a)
    return a


def uv_near(o, point):
    """Texture position of the surface nearest to a point."""
    u = uvs(o)
    co = coords(o)
    best = min(o.data.polygons, key=lambda p: (Vector(co[list(p.vertices)].mean(0)) - point).length)
    w = np.array([1 / ((Vector(co[v]) - point).length + 1e-4) for v in best.vertices])
    return (u[list(best.loop_indices)] * w[:, None]).sum(0) / w.sum()


def islands(o):
    """An id per polygon: which sewn-together patch of texture it belongs to."""
    u = uvs(o)
    key, par = {}, []

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    ids = []
    for p in o.data.polygons:
        ks = []
        for li in p.loop_indices:
            k = (round(u[li][0], 4), round(u[li][1], 4))
            if k not in key:
                key[k] = len(par)
                par.append(key[k])
            ks.append(key[k])
        for a in ks[1:]:
            par[find(a)] = find(ks[0])
        ids.append(ks[0])
    return [find(i) for i in ids]


def tone_skin(rgb, mask, target, ref):
    """Moves skin to the target tone in linear light, keeping every pore and shadow of the photograph."""
    a = lin(rgb)
    mean = np.median(a[ref], 0)
    k = lin(np.array(target) / 255) / mean
    out = a * k
    # Photographs of paler skin carry more red blotches than brown skin shows.
    l = out @ [.3, .55, .15]
    want = lin(np.array(target) / 255)
    even = l[..., None] / (want @ [.3, .55, .15]) * want
    out = out * .62 + even * .38
    return srgb(a * (1 - mask[..., None]) + out * mask[..., None])


def skinness(rgb):
    """0..1: how much a texel has the colour of skin."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hi, lo = rgb.max(-1), rgb.min(-1)
    sat = (hi - lo) / (hi + 1e-3)
    return smooth(sat, .10, .24) * smooth(r - g, .015, .06) * smooth(g - b, -.01, .03) * smooth(hi, .16, .34)


def head_map(c, o, bones):
    rgb = np.asarray(tex(c['head'], 'head').convert('RGB')).astype(float) / 255
    w = weights(o)
    eye = raster(o, lambda p: float(all(any(k in w[v] and w[v][k] > .5 for k in ('Bip01 LEye', 'Bip01 REye')) for v in p.vertices))) > .5
    px = lambda b: uv_near(o, bones[b]) * 1024
    nose, lip = px('Bip01 MNose'), px('Bip01 MUpperLip')
    lc, rc, jaw = px('Bip01 LMouthCorner'), px('Bip01 RMouthCorner'), px('Bip01 MBottomLip')
    brow = px('Bip01 MMiddleEyebrow')
    y, x = np.mgrid[0:1024, 0:1024].astype(float)
    # Everything the colour of skin, plus the whole of the face; not eyes, not the inside of the mouth, not cloth.
    inside = np.zeros((1024, 1024), bool)
    inside[640:, :120] = True
    inside[820:, :360] = True
    m = skinness(rgb) * ~inside
    face = np.exp(-(((x - nose[0]) / 190) ** 2 + ((y - nose[1]) / 230) ** 2) ** 3)
    m = np.clip(np.maximum(m, face * smooth(rgb.max(-1), .05, .2)), 0, 1) * ~eye
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))).astype(float) / 255 * ~eye * ~inside
    ref = (np.abs(y - (nose[1] + 10)) < 46) & (np.abs(np.abs(x - nose[0]) - 78) < 26)
    rgb = tone_skin(rgb, m, TONES[c['tone']], ref)
    # Lips: browner than the pink of the originals.
    lips = np.exp(-(((x - lip[0]) / (abs(lc[0] - rc[0]) * .5)) ** 2 + ((y - (lip[1] + jaw[1]) / 2) / (abs(jaw[1] - lip[1]) * .75 + 6)) ** 2) ** 2)[..., None] * .5
    rgb = rgb * (1 - lips) + rgb * np.array([.92, .80, .80]) * lips
    # Brown eyes.
    ey, ex = np.nonzero(eye)
    if len(ey):
        e = rgb[eye]
        s = e.max(-1) - e.min(-1)
        l = e.mean(-1)
        cy, cx = (ey.min() + ey.max()) / 2, (ex.min() + ex.max()) / 2
        r = np.hypot(ey - cy, ex - cx)
        # The iris is the ring that is darker than the white around it.
        prof = np.array([l[(r >= k) & (r < k + 1)].mean() if ((r >= k) & (r < k + 1)).any() else 1 for k in range(int(r.max()) + 1)])
        far = np.median(prof[int(len(prof) * .45):int(len(prof) * .7)])
        iris = next((k for k in range(4, len(prof)) if prof[k] > far * .82), 14)
        iris = max(iris, len(prof) * .27)  # every head shares one eye layout
        print('  iris', round(float(iris), 1), 'of', len(prof), flush=True)
        k = 1 - smooth(r, iris - 1.5, iris + 1.5)
        brown = np.array([.25, .14, .08]) * np.clip(l / max(.05, np.median(l[r < iris])), 0, 1.9)[:, None]
        white = np.array([.70, .655, .61]) * (l / far)[:, None] * .95
        rgb[eye] = np.where((r > iris * 2.6)[:, None], e, np.clip(brown * k[:, None] + white * (1 - k[:, None]), 0, 1))
    im = Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8))
    rng = np.random.default_rng(len(c['head']) * 7 + len(c['body']))
    if c.get('stubble') or c.get('moustache'):
        im = whiskers(im, rng, nose, lip, lc, rc, jaw, c)
    d = np.asarray(im).astype(float) / 255
    blot = lambda cx, cy, rx, ry, p=4: np.exp(-(np.abs((x - cx) / rx) ** p + np.abs((y - cy) / ry) ** p))[..., None]
    if c.get('bindi'):
        b = blot(brow[0], brow[1] - 3, 6.2, 6.6, 3)
        d = d * (1 - b) + np.array([.42, .035, .06]) * b
    if c.get('vibhuti'):
        for i in range(3):
            b = blot(brow[0], brow[1] - 42 - i * 13, 52, 3.4) * (.5 + .3 * rng.random((1024, 1024))[..., None])
            d = d * (1 - b) + np.array([.80, .77, .72]) * b
        b = blot(brow[0], brow[1] - 8, 6.5, 7, 3)
        d = d * (1 - b) + np.array([.55, .06, .05]) * b
    return Image.fromarray((np.clip(d, 0, 1) * 255).astype(np.uint8)), m


def whiskers(im, rng, nose, lip, lc, rc, jaw, c):
    """Moustache and stubble, hair by hair. The face stands upright in the texture."""
    k = 3
    layer = Image.new('L', (1024 * k, 1024 * k), 0)
    d = ImageDraw.Draw(layer)
    mid = np.array([lip[0], lip[1]])
    half = abs(lc[0] - rc[0]) / 2
    if c.get('moustache'):
        full = c['moustache']
        gap = max(9., (lip[1] - nose[1]) * .42)
        for t in rng.uniform(-1, 1, int(2600 * full)):
            a = abs(t)
            thick = gap * (1 - a ** 2.4 * .72) * min(1, .55 + a * 4)
            root = mid + [t * half * 1.16, -gap * .55 - 1 + a ** 2 * gap * .95 + rng.uniform(-.55, .5) * thick]
            tip = root + np.array([np.sign(t) * (.25 + a * .95), .95 - a * .45]) * rng.uniform(5, 10)
            d.line([*(root * k), *(tip * k)], fill=int(rng.uniform(110, 235)), width=2)
    if c.get('stubble'):
        for _ in range(int(9000 * c['stubble'])):
            a = rng.uniform(-1, 1)
            y = rng.uniform(-.25, 2.3)
            p = mid + [a * half * (2.5 - max(0, y - .8) * .75), y * half]
            if abs(p[0] - mid[0]) < half * .95 and abs(p[1] - (lip[1] + jaw[1]) / 2) < abs(jaw[1] - lip[1]) * .9 + 5:
                continue
            d.line([*(p * k), *((p + [a * 1.5, 3]) * k)], fill=int(rng.uniform(40, 120)), width=2)
    m = np.asarray(layer.filter(ImageFilter.GaussianBlur(1.1)).resize((1024, 1024), Image.LANCZOS)).astype(float)[..., None] / 255
    ink = np.array([23, 18, 16]) if not c.get('grey') else np.array([23, 18, 16]) * (1 - c['grey']) + np.array([128, 122, 116]) * c['grey']
    if c.get('grey'):  # salt and pepper
        ink = np.where(rng.random((1024, 1024, 1)) < c['grey'], np.array([150, 145, 138]), np.array([26, 21, 19]))
    a = np.asarray(im).astype(float)
    return Image.fromarray((a * (1 - m) + ink * m).astype(np.uint8))


def body_map(c, o):
    """Toned body texture and its dye mask (R top, G bottom, B skin)."""
    rgb = np.asarray(tex(c['body'], 'body').convert('RGB')).astype(float) / 255
    w = weights(o)
    co = coords(o)
    dom = [max(x.items(), key=lambda t: t[1])[0] if x else '' for x in w]
    hand = raster(o, lambda p: float(all('Hand' in dom[v] or 'Finger' in dom[v] for v in p.vertices))) > .5
    limb = raster(o, lambda p: float(any(k in dom[v] for v in p.vertices for k in ('Hand', 'Finger', 'Forearm', 'UpperArm', 'Neck', 'Spine2', 'Calf', 'Clavicle')))) > .5
    foot = raster(o, lambda p: float(all('Foot' in dom[v] or 'Toe' in dom[v] for v in p.vertices))) > .5
    ref = hand & (skinness(rgb) > .6)
    skin_c = np.median(rgb[ref], 0)
    chroma = rgb / (rgb.sum(-1, keepdims=True) + 1e-3)
    near = 1 - smooth(np.abs(chroma - skin_c / skin_c.sum()).sum(-1), .05, .13)
    m = near * skinness(rgb) * limb
    m = np.maximum(m, hand * 1.)
    if c.get('legs'):  # plain leggings instead of jeans
        l = rgb.mean(-1, keepdims=True)
        low = raster(o, lambda p: float(np.mean([co[v][2] for v in p.vertices]) < .98 and any(k in dom[v] for v in p.vertices for k in ('Thigh', 'Calf', 'Pelvis')))) > .5
        low = low & (rgb[..., 2] > rgb[..., 0] * .98)
        rgb = np.where(low[..., None], np.array(c['legs']) * (.8 + .4 * np.clip(l / .35, 0, 1.2)), rgb)
    if c['body'] in ('Male_Adult_01', 'Male_Adult_15'):
        m = np.maximum(m, near * skinness(rgb) * foot * (c['body'] == 'Male_Adult_15'))
    im = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(7)).filter(ImageFilter.GaussianBlur(1.6))
    m = np.asarray(im).astype(float) / 255
    rgb = tone_skin(rgb, m, np.array(TONES[c['tone']]) * .96, ref)
    # Which patches of texture are the upper garment, which the lower?
    ids = islands(o)
    area, high = {}, {}
    for p, i in zip(o.data.polygons, ids):
        up = np.mean([not any(k in dom[v] for k in ('Thigh', 'Calf', 'Foot', 'Toe')) and co[v][2] > .75 for v in p.vertices])
        area[i] = area.get(i, 0) + p.area
        high[i] = high.get(i, 0) + p.area * up
    top = raster(o, lambda p: float(high[ids[p.index]] / area[ids[p.index]] > .45)) > .5
    mapped = raster(o, lambda p: 1.) > 0
    shoe = raster(o, lambda p: float(np.mean([co[v][2] for v in p.vertices]) < .10 and any('Foot' in dom[v] or 'Toe' in dom[v] for v in p.vertices))) > .5
    cloth = (1 - m) * mapped * ~shoe
    masks = np.stack([cloth * top, cloth * ~top, m], -1)
    dye = c.get('dye', '')
    for k, name in enumerate(('top', 'bottom')):
        on = dye in (name, 'both') and not (name == 'bottom' and dye != 'both')
        if name == 'bottom' and dye == 'both':
            on = False
        sel = masks[..., k]
        if not on:
            masks[..., k] = 0
            continue
        l = rgb @ np.array([.3, .59, .11])
        mid = np.median(l[sel > .8])
        shade = l / mid
        if c.get('plain'):  # prints, stripes and logos go; the folds stay
            big = np.asarray(Image.fromarray(np.uint8(np.clip(shade / 2, 0, 1) * 255)).filter(ImageFilter.MedianFilter(9)).filter(ImageFilter.GaussianBlur(5))).astype(float) / 127.5
            fine = np.random.default_rng(2).normal(0, .018, shade.shape)
            shade = 1 + (np.clip(big, .72, 1.18) - 1) * .75 + fine
        rgb = rgb * (1 - sel[..., None]) + np.clip(np.clip(shade, .25, 1.35) ** .85 * .72, 0, 1)[..., None] * sel[..., None]
    return Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)), masks


def hair_map(name, grey=0):
    im = tex(name, 'opacity')
    if im is None:
        return None
    im = im.convert('RGBA').resize((512, 512), Image.LANCZOS)
    a = np.asarray(im).astype(float)
    vis = a[..., 3] > 60
    tone = a[vis][:, :3].mean(0)
    rgb = np.where(vis[..., None], a[..., :3], tone)
    l = rgb.mean(-1, keepdims=True)
    if tone.mean() < 150:  # hair: near black with a little warmth. Fringes of a scarf keep their colour.
        rgb = np.array([40, 33, 29]) * (l / max(1, tone.mean())) ** .9
    return Image.fromarray(np.concatenate([np.clip(rgb, 0, 255), a[..., 3:]], -1).astype(np.uint8), 'RGBA')


def cloth_map(kind, style=0):
    """Woven cloth, u along its length, v from hem (0, bottom) to top. Grey takes the dye; returns colour and dye mask."""
    n = 512
    rng = np.random.default_rng(3 + style)
    v, u = np.mgrid[1:0:n * 1j, 0:1:n * 1j]
    base = .78 + rng.normal(0, .022, (n, n)) + .02 * np.asarray(Image.fromarray(np.uint8(rng.random((n // 4, 8)) * 255)).resize((n, n), Image.BICUBIC)).T / 255
    im = np.repeat(base[..., None], 3, 2)
    dye = np.ones((n, n))
    gold = np.array([.70, .50, .19])

    def band(lo, hi, col, where=None):
        m = (v >= lo) & (v < hi)
        if where is not None:
            m &= where
        im[m] = np.array(col) * (base[m][:, None] / .78)
        dye[m] = 0
    if kind == 'saree':
        if style == 0:  # silk: broad zari border and small motifs
            band(0, .075, gold)
            band(.02, .052, [.36, .05, .09], (np.abs(((u * 48) % 1) - .5) * .05 + .024 < v))
            band(.94, 1, gold)
            band(.12, .92, gold, ((((u * 20) % 1) - .5) ** 2 + ((((v * 12) + np.floor(u * 20) % 2 * .5) % 1) - .5) ** 2) < .009)
        else:  # everyday cotton: thin border, fine stripes
            band(0, .03, [.80, .74, .58])
            band(.04, .05, [.80, .74, .58])
            im *= np.where((np.floor(u * 90) % 6 == 0), .86, 1)[..., None]
            band(.965, 1, [.80, .74, .58])
    elif kind == 'veshti':
        im = np.clip(im * 1.12, 0, 1) * np.array([1, .985, .94])
        dye[:] = 0
        band(0, .014, gold)
        band(.02, .038, [.10, .26, .15])
    elif kind == 'lungi':  # blue and white madras checks
        dye[:] = 0
        a = np.where((u * 22) % 1 < .5, 1, 0) + np.where((v * 12) % 1 < .5, 1, 0)
        cols = np.array([[.80, .80, .78], [.36, .45, .60], [.13, .19, .36]])
        im = cols[a.astype(int)] * (base / .78)[..., None]
        im[((u * 22) % .5 < .03) | ((v * 12) % .5 < .03)] *= .7
        im[((u * 22 + .25) % 1 < .04) | ((v * 12 + .25) % 1 < .04)] = [.62, .20, .18]
    elif kind == 'kurti':
        left = u < .5
        band(0, .035, gold, left)
        band(.05, .062, gold, left)
        band(.08, 1, [.86, .80, .62], left & ((((u * 60) % 1) - .5) ** 2 + (((v * 40 + np.floor(u * 60) % 2 * .5) % 1) - .5) ** 2 < .012))
        band(0, 1, [.86, .80, .62], ~left & ((u < .53) | (u > .965)))
        band(0, .05, gold, ~left)
        band(.95, 1, gold, ~left)
    return Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8)), dye


def put_uv(o, slot):
    d = o.data.uv_layers.active.data
    u = np.clip(uvs(o), 0, 1)
    x, y, w, h = SLOT[slot]
    out = np.stack([(x + PAD + u[:, 0] * (w - 2 * PAD)) / ATLAS[0], 1 - (y + PAD + u[:, 1] * (h - 2 * PAD)) / ATLAS[1]], 1)
    d.foreach_set('uv', out.ravel())


class Tailor:
    """Cuts cloth around a body: tubes from the waist and lengths draped over the shoulder."""

    def __init__(self, body, rig):
        self.rig = rig
        self.co = coords(body)
        self.w = weights(body)
        dom = [max(x.items(), key=lambda t: t[1])[0] if x else '' for x in self.w]
        self.arm = np.array([any(k in d for k in ('Hand', 'Finger', 'Forearm', 'UpperArm')) for d in dom])
        faces = [tuple(p.vertices) for p in body.data.polygons if not any(self.arm[v] and 'UpperArm' not in dom[v] for v in p.vertices)]
        self.tree = BVHTree.FromPolygons([Vector(v) for v in self.co], faces)
        self.kd = KDTree(len(self.co))
        for i, v in enumerate(self.co):
            self.kd.insert(v, i)
        self.kd.balance()
        h = lambda b: rig.data.bones[b].head_local
        self.h = h
        self.hip = h('Bip01 L Thigh').z
        self.waist = h('Bip01 Spine').z + .03
        self.knee, self.ankle = h('Bip01 L Calf').z, h('Bip01 L Foot').z
        self.shoulder = h('Bip01 L UpperArm')

    def skirt(self, hem, top, flare, pleats, gap=.012, wrap=1.):
        rings, seg = 26, 72
        trunk = self.co[~self.arm]
        verts, faces, uv, ws = [], [], [], []
        reach = np.zeros((rings + 1, seg + 1))
        mid = np.zeros((rings + 1, 2))
        ang = (np.arange(seg + 1) / seg - .5) * 2 * np.pi
        dirs = np.stack([np.sin(ang), -np.cos(ang)], 1)
        for r in range(rings + 1):
            z = hem + (top - hem) * r / rings
            near = trunk[np.abs(trunk[:, 2] - z) < .045]
            near = near if len(near) > 12 else trunk[np.abs(trunk[:, 2] - max(z, self.ankle + .05)) < .09]
            mid[r] = (near[:, :2].min(0) + near[:, :2].max(0)) / 2
            reach[r] = ((near[:, :2] - mid[r]) @ dirs.T).max(0)
        for r in range(rings - 1, -1, -1):  # cloth falls straight from its widest point
            reach[r] = np.maximum(reach[r], reach[r + 1] * (.985 if pleats else .978))
        for _ in range(6):
            reach[1:-1] = np.maximum(reach[1:-1], (reach[:-2] + reach[1:-1] * 2 + reach[2:]) / 4)
            mid[1:-1] = (mid[:-2] + mid[1:-1] * 2 + mid[2:]) / 4
            reach[:, :-1] = (np.roll(reach[:, :-1], 1, 1) + reach[:, :-1] * 2 + np.roll(reach[:, :-1], -1, 1)) / 4
            reach[:, -1] = reach[:, 0]
        for r in range(rings + 1):
            t = r / rings
            z = hem + (top - hem) * t
            drop = np.clip((self.hip - z) / max(.01, self.hip - hem), 0, 1)
            for s in range(seg + 1):
                a = ang[s]
                front = np.exp(-(a / .42) ** 2)
                fold = np.sin(a * 11 + .6) * .4 + np.sin(a * 6 + 1.3) * .45
                if pleats:
                    fold += front * np.sin(a * 44) * 1.5
                else:  # the free edge of the wrap, hanging a little right of the middle
                    fold += 2.2 * np.exp(-((a + .35) / .06) ** 2) - 1.2 * np.exp(-((a + .2) / .07) ** 2)
                rad = reach[r, s] + gap + flare * drop + fold * .0095 * (.25 + drop ** .8)
                verts.append((mid[r, 0] + dirs[s, 0] * rad, mid[r, 1] + dirs[s, 1] * rad, z))
                uv.append((s / seg * wrap % 1.0001, t * .96 + .02))
                k = .5 + dirs[s, 0] * .42
                leg = np.clip((self.hip + .03 - z) / .3, 0, .84)
                low = np.clip((self.knee + .06 - z) / .3, 0, 1) * .6
                ws.append({'Bip01 Pelvis': 1 - leg, 'Bip01 L Thigh': leg * k * (1 - low), 'Bip01 R Thigh': leg * (1 - k) * (1 - low), 'Bip01 L Calf': leg * k * low, 'Bip01 R Calf': leg * (1 - k) * low})
        for r in range(rings):
            for s in range(seg):
                a = r * (seg + 1) + s
                faces.append((a, a + 1, a + seg + 2, a + seg + 1))
        return np.array(verts), faces, uv, ws

    def belt(self, z, tall, out):
        """The rolled waist of a lungi or veshti."""
        v, f, u, w = self.skirt(z - tall, z, 0, False, out)
        seg = 73
        v = np.concatenate([v[:seg], v[-seg:]])
        return v, [(s, s + 1, s + seg + 1, s + seg) for s in range(seg - 1)], [(s / seg, .5 + .1 * (i // seg)) for i, s in enumerate(list(range(seg)) * 2)], [{'Bip01 Pelvis': 1.}] * (2 * seg)

    def drape(self, saree=True):
        """Across the chest from the right hip, over the left shoulder and down the back; or a dupatta over both shoulders in front."""
        n, m = 60, 12
        ls = Vector((abs(self.shoulder.x), self.shoulder.y, self.shoulder.z))
        cy = self.h('Bip01 Spine2').y
        tx = ls.x * .66
        g = np.zeros((n + 1, m + 1, 3))

        def surf(x, z, front):
            s = -1 if front else 1
            for q in (1, .92, .84, .74, .6, .4):  # past the side of the body: lie against its edge
                hit = self.tree.ray_cast(Vector((x * q, cy + s * .7, z)), Vector((0, -s, 0)), .75)[0]
                if hit:
                    return hit.y - s * .03 * (1 - q)
            return cy + s * .06

        def over(x):
            hit = self.tree.ray_cast(Vector((x, ls.y, ls.z + .35)), Vector((0, 0, -1)), 1)[0]
            return hit.z if hit else ls.z
        for i in range(n + 1):
            t = i / n
            for j in range(m + 1):
                s = j / m - .5
                if saree:
                    if t < .52:
                        k = t / .52
                        e = k * k * (3 - 2 * k)
                        # Across from the right hip: the upper edge (s < 0) runs over the right breast, the lower one along the left waist.
                        x = (-.125 + s * -.02) * (1 - k) + (tx + s * .125) * k + s * .10 * np.sin(k * np.pi)
                        up = (over(x) + .012) if k > .7 else ls.z + .02
                        z = (self.waist + .03 - s * .10) * (1 - e) + up * e - s * .17 * np.sin(k * np.pi) ** .8
                        z = min(z, over(x) + .012) if k > .7 else z
                        y = surf(x, z, True) - .012
                        if k > .84:
                            q = (k - .84) / .16
                            y, z = y * (1 - q) + ls.y * q, z * (1 - q) + (over(x) + .013) * q
                    else:
                        k = (t - .52) / .48
                        wide = .125 + .13 * min(1, k * 1.7)
                        x = tx * (1 - k * .3) + s * wide
                        z = (over(x) + .013) * (1 - min(1, k * 1.2) ** .9) + min(1, k * 1.2) ** .9 * 0 + 0
                        z = (over(x) + .013) - k * (ls.z - self.knee - .16)
                        y = surf(x, min(z, ls.z - .03), False) + .014
                        if k < .12:
                            q = k / .12
                            y, z = ls.y * (1 - q) + y * q, (over(x) + .013) * (1 - q) + z * q
                else:  # a V in front, ends hanging behind
                    a = t * 2 - 1
                    k = abs(a)
                    side = np.sign(a) or 1
                    if k < .56:
                        q = k / .56
                        x = side * tx * q ** .85
                        z = (ls.z - .17) * (1 - q ** 1.4) + (over(x) + .013) * q ** 1.4 - s * .13 * (1 - .55 * q)
                        y = surf(x, z, True) - .014
                        if q > .84:
                            p = (q - .84) / .16
                            y, z = y * (1 - p) + ls.y * p, z * (1 - p) + (over(x) + .013) * p
                        x += side * s * .075 * q
                    else:
                        q = (k - .56) / .44
                        x = side * (tx + s * (.075 + .05 * q))
                        z = over(x) + .013 - q * .56
                        y = surf(x, min(z, ls.z - .03), False) + .015
                        if q < .14:
                            p = q / .14
                            y, z = ls.y * (1 - p) + y * p, (over(x) + .013) * (1 - p) + z * p
                g[i, j] = (x, y, z)
        for i in range(1, n + 1) if saree else ():
            if i > n * .56:
                g[i, :, 1] = np.maximum(g[i, :, 1], g[i - 1, :, 1] - .003)  # hangs clear of the small of the back
        for _ in range(4):
            g[1:-1] = (g[:-2] + g[1:-1] * 2 + g[2:]) / 4
            g[:, 1:-1] = (g[:, :-2] + g[:, 1:-1] * 2 + g[:, 2:]) / 4
        rear = np.arange(n + 1) > n * .52 if saree else np.abs(np.arange(n + 1) / n * 2 - 1) > .56
        for j in range(m + 1):
            g[:, j, 1] += np.where(rear, 1, -1) * .0045 * (j % 2)
        out = []
        for v in g.reshape(-1, 3):
            p, nrm, _, _ = self.tree.find_nearest(Vector(v))
            if p is not None and (Vector(v) - p).dot(nrm) < .010:
                v = np.array(p + nrm * .011)
            out.append(v)
        g = np.array(out).reshape(n + 1, m + 1, 3)
        for _ in range(3):  # even out the edges, then clear the body again
            g[1:-1] = (g[:-2] + g[1:-1] * 2 + g[2:]) / 4
        out = []
        for v in g.reshape(-1, 3):
            p, nrm, _, _ = self.tree.find_nearest(Vector(v))
            if p is not None and (Vector(v) - p).dot(nrm) < .008:
                v = v + np.array(nrm) * (.009 - (Vector(v) - p).dot(nrm))
            out.append(v)
        faces = [(i * (m + 1) + j, (i + 1) * (m + 1) + j, (i + 1) * (m + 1) + j + 1, i * (m + 1) + j + 1) for i in range(n) for j in range(m)]
        uv = [(i / n * .94 + .03, j / m * .98 + .01) for i in range(n + 1) for j in range(m + 1)]
        ws = []
        for v in out:
            acc = {}
            for _, i, d in self.kd.find_n(v, 8):
                for b, k in self.w[i].items():
                    if any(q in b for q in ('Spine', 'Pelvis', 'Clavicle', 'Neck')):
                        acc[b] = acc.get(b, 0) + k / (d + .01)
            tot = sum(acc.values())
            ws.append({b: k / tot for b, k in acc.items()} if tot > 0 else {'Bip01 Pelvis': 1.})
        return np.array(out), faces, uv, ws


def make_cloth(name, co, faces, uv, ws):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in co], [], faces)
    lay = me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        us = [uv[v][0] for v in p.vertices]
        wrapd = max(us) - min(us) > .6
        for li, vi in zip(p.loop_indices, p.vertices):
            lay.data[li].uv = (1. if wrapd and uv[vi][0] < .5 else uv[vi][0], uv[vi][1])
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    for vi, w in enumerate(ws):
        for b, k in w.items():
            if k > 1e-3:
                (o.vertex_groups.get(b) or o.vertex_groups.new(name=b)).add([vi], float(k), 'REPLACE')
    return o


def cut_away(o, test):
    """Drops faces all of whose corners pass test(position, dominant bone)."""
    import bmesh
    w = weights(o)
    dom = [max(x.items(), key=lambda t: t[1])[0] if x else '' for x in w]
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(test(v.co, dom[v.index]) for v in f.verts)], context='FACES')
    bm.to_mesh(o.data)
    bm.free()


def tidy_rig(rig, parts):
    """Our bone names; facial bones fold into the head."""
    for o in parts:
        w = weights(o)
        o.vertex_groups.clear()
        for vi, x in enumerate(w):
            acc = {}
            for b, k in x.items():
                acc[BONES.get(b, 'head')] = acc.get(BONES.get(b, 'head'), 0) + k
            best = sorted(acc.items(), key=lambda t: -t[1])[:4]
            tot = sum(k for _, k in best) or 1
            for b, k in best or [('pelvis', 1)]:
                (o.vertex_groups.get(b) or o.vertex_groups.new(name=b)).add([vi], k / tot, 'REPLACE')
    bones_only(rig)
    for o in parts:
        o.parent = rig
        o.modifiers.clear()
        o.modifiers.new('Armature', 'ARMATURE').object = rig


def bones_only(rig):
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for b in list(rig.data.edit_bones):
        if b.name not in BONES:
            rig.data.edit_bones.remove(b)
    bpy.ops.object.mode_set(mode='OBJECT')
    for b in rig.data.bones:
        b.name = BONES[b.name]


def paint(o, fn):
    for a in list(o.data.color_attributes):  # some avatars bring their own
        o.data.color_attributes.remove(a)
    lay = o.data.color_attributes.new('Color', 'BYTE_COLOR', 'POINT')
    for i in range(len(o.data.vertices)):
        lay.data[i].color_srgb = (*(3 * (float(fn(i)),)), 1)


def build(name, c):
    wipe()
    rig, body_parts = load(c['body'])
    if c['head'] != c['body']:
        rig2, head_parts = load(c['head'])
        bpy.data.objects.remove(rig2)
        for k in ('head', 'opacity'):
            if k in body_parts:
                bpy.data.objects.remove(body_parts.pop(k))
        bpy.data.objects.remove(head_parts.pop('body'))
    else:
        head_parts = {k: body_parts.pop(k) for k in ('head', 'opacity') if k in body_parts}
    body, head, hair = body_parts['body'], head_parts['head'], head_parts.get('opacity')
    bones = {b.name: b.head_local.copy() for b in rig.data.bones}

    sheet = Image.new('RGBA', ATLAS, (90, 70, 58, 255))
    mask = np.zeros((ATLAS[1], ATLAS[0], 3))
    normal = Image.new('RGB', (ATLAS[0] // 2, ATLAS[1] // 2), (128, 128, 255))

    def place(im, slot, m=None):
        x, y, w, h = SLOT[slot]
        im = im.convert('RGBA').resize((w, h), Image.LANCZOS)
        sheet.paste(im, (x, y))
        if m is not None:
            mask[y:y + h, x:x + w] = np.asarray(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)).astype(float) / 255
    im, skin = head_map(c, head, bones)
    place(im, 'head', np.stack([skin * 0, skin * 0, skin], -1))
    im, m = body_map(c, body)
    place(im, 'body', m)
    for part, who in (('head', c['head']), ('body', c['body'])):
        n = tex(who, part, 'normal', 512)
        if n:
            normal.paste(n.convert('RGB'), (SLOT[part][0] // 2, 0))
    if hair:
        place(hair_map(c['head']), 'hair', np.zeros((8, 8, 3)))

    # A head from someone else: tuck the ends of its neck under this body's collar.
    if c['head'] != c['body']:
        tree = BVHTree.FromPolygons([Vector(v) for v in coords(body)], [tuple(p.vertices) for p in body.data.polygons])
        neck = bones['Bip01 Neck']
        for v in head.data.vertices:
            if v.co.z < neck.z + .02:
                p, n, _, d = tree.find_nearest(v.co)
                if p is not None and d < .05:
                    deep = (v.co - p).dot(n)
                    if deep > -.006:
                        v.co -= n * (deep + .006) * smooth(neck.z + .02 - v.co.z, 0, .035)

    parts = [body, head]
    extra = c.get('extra')
    cloths = []
    if extra:
        t = Tailor(body, rig)
        if extra == 'saree':
            cloths = [t.skirt(.025, t.waist + .015, .035, True, .010), t.drape()]
            cut_away(body, lambda p, b: any(k in b for k in ('Thigh', 'Calf')) and p.z > .16)
        elif extra == 'veshti':
            cloths = [t.skirt(.05, t.waist - .02, .02, False, .020), t.belt(t.waist - .015, .06, .027)]
            cut_away(body, lambda p, b: any(k in b for k in ('Thigh', 'Calf', 'Foot', 'Toe')) and p.z < t.hip - .06)
        elif extra == 'lungi':  # folded up to the knee, the way it is worn for work
            cloths = [t.skirt(t.knee - .05, t.waist - .02, .045, False, .016, .6), t.belt(t.hip + .07, .085, .028)]
            grey = np.asarray(Image.fromarray(np.uint8(m[..., 2] * 255)).resize((256, 256))) / 255
            u, me = uvs(body), body.data
            shorts = {p.index for p in me.polygons if me.vertices[p.vertices[0]].co.z < t.hip and grey[tuple(np.clip((u[list(p.loop_indices)].mean(0)[::-1] * 256).astype(int), 0, 255))] < .5 and me.vertices[p.vertices[0]].co.z > t.knee - .2}
            import bmesh
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index in shorts], context='FACES')
            bm.to_mesh(me)
            bm.free()
        elif extra == 'kurti':
            cloths = [t.skirt(t.knee - .02, t.waist + .05, .05, False, .007), t.drape(False)]
        im, dye = cloth_map(extra, c.get('border', 0))
        m = np.zeros((*dye.shape, 3))
        m[..., 0 if extra == 'saree' else 1] = dye
        if extra == 'kurti':  # the left half of the cloth is the kurti's skirt, the right half its dupatta
            m[:, :256] = m[:, :256, ::-1] * 0
            m[:, :256, 0] = dye[:, :256]
        if extra == 'saree':  # the saree takes the first colour, the blouse the second
            x, y, w, h = SLOT['body']
            mask[y:y + h, x:x + w, 1] = mask[y:y + h, x:x + w, 0]
            mask[y:y + h, x:x + w, 0] = 0
        place(im, 'cloth', m)
        for i, k in enumerate(cloths):
            if extra == 'kurti':
                k = (k[0], k[1], [(u * .48 + .01, v) if i == 0 else (.52 + v * .46, u) for u, v in k[2]], k[3])
            o = make_cloth(f'cloth{i}', *k)
            put_uv(o, 'cloth')
            parts.append(o)
    if c.get('feet'):  # sandals from another avatar, in the slot its hair doesn't need
        assert not hair
        rig3, donor = load(c['feet'])
        bpy.data.objects.remove(rig3)
        for k in [k for k in donor if k != 'body']:
            bpy.data.objects.remove(donor.pop(k))
        feet = donor['body']
        im, m = body_map(dict(c, body=c['feet'], dye=''), feet)
        cut_away(feet, lambda p, b: p.z > .13 or not any(k in b for k in ('Foot', 'Toe', 'Calf')))
        place(im, 'hair', m)
        put_uv(feet, 'hair')
        parts.append(feet)
    put_uv(head, 'head')
    put_uv(body, 'body')
    if hair:
        put_uv(hair, 'hair')
    everything = parts + ([hair] if hair else [])

    # Shapes: a blink and an open mouth, from the library's own facial weights.
    w = weights(head)
    base = coords(head)
    down = {}
    for s in ('L', 'R'):
        down[s] = (bones[f'Bip01 {s}EyeBlinkBottom'] - bones[f'Bip01 {s}EyeBlinkTop'])
    eyes = np.array([max(x.get('Bip01 LEye', 0), x.get('Bip01 REye', 0)) for x in w])
    jaw0 = (bones['Bip01 LMasseter'] + bones['Bip01 RMasseter']) / 2 if 'Bip01 LMasseter' in bones else bones['Bip01 MJaw']
    blink, talk = base.copy(), base.copy()
    turn = np.array(Matrix.Rotation(np.radians(7), 3, 'X'))
    for i, x in enumerate(w):
        for b, k in LIDS.items():
            if b in x:
                blink[i] += np.array(down[b.split()[1][0]]) * k * x[b]
        j = sum(k * x.get(b, 0) for b, k in JAW.items())
        if j:
            q = np.array(jaw0) + turn @ (base[i] - np.array(jaw0))
            talk[i] += (q - base[i]) * min(1, j)
    head.shape_key_add(name='Basis')
    for nm, co in (('blink', blink), ('talk', talk)):
        k = head.shape_key_add(name=nm)
        k.data.foreach_set('co', co.ravel())
        k.value = 0
    paint(head, lambda i: eyes[i] > .5)
    for o in everything:
        if o is not head:
            paint(o, lambda i: 0)
    tidy_rig(rig, everything)

    out = os.path.join(WORK, 'atlas')
    os.makedirs(out, exist_ok=True)
    files = {k: os.path.join(out, f'{name}_{k}.png') for k in ('color', 'mask', 'normal')}
    sheet.save(files['color'])
    # glTF's roughness-metalness texture carries the dye mask; the app reads it as such.
    Image.fromarray((mask * 255).astype(np.uint8)).resize((ATLAS[0] // 2, ATLAS[1] // 2), Image.BOX).save(files['mask'])
    normal.save(files['normal'])
    mats = []
    for mname in ('person', 'hair'):
        mat = bpy.data.materials.new(mname)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        end = nt.nodes.new('ShaderNodeOutputMaterial')
        bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        nt.links.new(bsdf.outputs[0], end.inputs[0])

        def image(k, data):
            t = nt.nodes.new('ShaderNodeTexImage')
            t.image = bpy.data.images.load(files[k], check_existing=True)
            if data:
                t.image.colorspace_settings.name = 'Non-Color'
            return t
        t = image('color', False)
        nt.links.new(t.outputs[0], bsdf.inputs['Base Color'])
        if mname == 'hair':
            nt.links.new(t.outputs[1], bsdf.inputs['Alpha'])
        else:
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nt.links.new(image('normal', True).outputs[0], nm.inputs['Color'])
            nt.links.new(nm.outputs[0], bsdf.inputs['Normal'])
            sep = nt.nodes.new('ShaderNodeSeparateColor')
            nt.links.new(image('mask', True).outputs[0], sep.inputs[0])
            nt.links.new(sep.outputs[1], bsdf.inputs['Roughness'])
            nt.links.new(sep.outputs[2], bsdf.inputs['Metallic'])
        mats.append(mat)
    for o in everything:
        o.data.materials.clear()
        o.data.materials.append(mats[1 if o is hair else 0])
        for p in o.data.polygons:
            p.use_smooth = True
            p.material_index = 0
        o.data.uv_layers.active.name = 'UVMap'
        for u in [u for u in o.data.uv_layers if not u.active]:
            o.data.uv_layers.remove(u)
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = head
    bpy.ops.object.join()
    head.name = 'person'
    for o in (head, hair):
        if o:
            o.data.color_attributes.active_color_index = o.data.color_attributes.render_color_index = 0
    if hair:
        hair.name = 'hair'
    print(name, 'verts', len(head.data.vertices), 'height', round(max(v.co.z for v in head.data.vertices), 2), flush=True)
    os.makedirs(os.path.join(WORK, 'glb'), exist_ok=True)
    export(os.path.join(WORK, 'glb', f'{name}.glb'), False)


def export(path, motion):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_animations=motion, export_animation_mode='ACTIONS', export_vertex_color='ACTIVE' if not motion else 'NONE',
                              export_all_vertex_colors=False, export_force_sampling=True, export_frame_step=1, export_optimize_animation_size=True, export_influence_nb=4,
                              export_def_bones=False, export_yup=True, export_image_format='AUTO')


# ---- motion ---------------------------------------------------------------------------------------------------------

ARMS = ('clavicle', 'upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')
# clip: (file, kind, frames to keep, upper body taken from). 'cycle' keeps one stride, 'loop' closes a stretch on itself.
MOTION = {
    'm': {
        'Walk': ('m_walk_neutral', 'cycle'), 'Pockets': ('m_walk_stroll_01', 'cycle'), 'Run': ('m_run_neutral', 'cycle'), 'Phone': ('m_walk_slow_01', 'cycle', 'm_cell_phone_talk_01'),
        'Idle': ('m_idle_neutral_01', 'loop'), 'Look': ('m_idle_look_around_01', 'loop'), 'Wave': ('m_wave_01', 'loop'), 'Talk': ('m_gestic_talk_neutral_02', 'loop'), 'Talk2': ('m_gestic_talk_relaxed_01', 'loop'),
        'Listen': ('m_gestic_listen_accept_01', 'loop'), 'Laugh': ('m_gestic_laugh_low', 'loop'), 'Text': ('m_cell_phone_textmessage', 'loop'), 'Call': ('m_cell_phone_talk_01', 'loop'),
        'Sit': ('m_sit_chair_idle_neutral_01', 'loop'), 'Drink': ('m_drink_drinking', 'loop'), 'Squat': ('m_crouch_idle', 'loop'), 'Read': ('m_newspaper_hand_idle', 'loop'),
    },
    'w': {
        'Walk': ('f_walk_neutral', 'cycle'), 'Pockets': ('f_walk_stroll_01', 'cycle'), 'Run': ('f_run_neutral', 'cycle'), 'Phone': ('f_walk_neutral_01', 'cycle', 'm_cell_phone_talk_01'),
        'Idle': ('f_idle_neutral_01', 'loop'), 'Look': ('f_idle_look_around_01', 'loop'), 'Wave': ('f_wave_01', 'loop'), 'Talk': ('f_gestic_talk_neutral_01', 'loop'), 'Talk2': ('f_gestic_talk_relaxed_01', 'loop'),
        'Listen': ('f_gestic_listen_neutral_01', 'loop'), 'Text': ('f_cell_phone_textmessage', 'loop'), 'Sit': ('f_sit_chair_idle_neutral_01', 'loop'), 'Squat': ('f_crouch_idle', 'loop'),
    },
}


def read_clip(file):
    """World matrices of our bones, frame by frame at 30 fps: {bone: (n, 4, 4)}, metres, facing -Y."""
    wipe()
    path = glob.glob(f'{ASSETS}/Animations/*/{file}.max.fbx')[0]
    bpy.ops.import_scene.fbx(filepath=path)
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    sc = bpy.context.scene
    acts = [a for a in bpy.data.actions]
    lo, hi = min(a.frame_range[0] for a in acts), max(a.frame_range[1] for a in acts)
    fps = sc.render.fps / sc.render.fps_base
    n = int(round((hi - lo) / fps * 30)) + 1
    out = {k: np.empty((n, 4, 4)) for k in BONES.values()}
    for i in range(n):
        f = lo + i * fps / 30
        sc.frame_set(int(f), subframe=f % 1)
        for src, dst in BONES.items():
            pb = rig.pose.bones.get(src)
            m = rig.matrix_world @ pb.matrix
            loc, q, _ = m.decompose()
            out[dst][i] = np.array(Matrix.LocRotScale(loc, q, None))
    return out


def quat(m):
    return np.array([list(Matrix(x[:3, :3]).to_quaternion()) for x in m])


def local_curves(world, rig):
    """Pose-space rotation of every bone (as quaternions) and the location of the pelvis."""
    rest = {b.name: np.array(b.matrix_local) for b in rig.data.bones}
    q, loc = {}, None
    for b in rig.data.bones:
        p = b.parent
        if p:
            rel = np.linalg.inv(rest[p.name]) @ rest[b.name]
            basis = np.linalg.inv(rel) @ np.linalg.inv(world[p.name]) @ world[b.name]
        else:
            basis = np.linalg.inv(rest[b.name]) @ world[b.name]
            loc = basis[:, :3, 3].copy()
        k = quat(basis)
        for i in range(1, len(k)):
            if k[i] @ k[i - 1] < 0:
                k[i] *= -1
        q[b.name] = k
    return q, loc


def close(a, spread):
    """Spreads the mismatch between the last frame and the first over the clip, so it loops without a jump."""
    a = a.copy()
    n = len(a)
    if a.shape[1] == 4 and a[-1] @ a[0] < 0:
        gap = -a[-1] - a[0]
    else:
        gap = a[-1] - a[0]
    t = np.clip((np.arange(n) - (n - 1 - spread)) / spread, 0, 1)
    t = t * t * (3 - 2 * t)
    a -= t[:, None] * gap
    if a.shape[1] == 4:
        a /= np.linalg.norm(a, axis=1, keepdims=True)
    return a


def motions(sex):
    curves, facts = {}, {}
    model = 'Business_Male_06' if sex == 'm' else 'Female_Adult_08'
    raw = {}
    for clip, spec in MOTION[sex].items():
        for f in (spec[0], *spec[2:]):
            if f not in raw:
                raw[f] = read_clip(f)
    wipe()
    rig, parts = load(model)
    for o in parts.values():
        bpy.data.objects.remove(o)
    bones_only(rig)
    for clip, spec in MOTION[sex].items():
        w = {k: v.copy() for k, v in raw[spec[0]].items()}
        n = len(w['pelvis'])
        speed = 0
        if spec[1] == 'cycle':
            hip = w['pelvis'][:, :3, 3]
            way = hip[-1, :2] - hip[0, :2]
            head = np.arctan2(way[0], -way[1]) if np.hypot(*way) > .2 else 0  # turn it to walk straight ahead
            speed = np.hypot(*way) / (n - 1) * 30
            line = np.outer(np.arange(n) / (n - 1), way)
            ahead = lambda s: -(w[f'foot_{s}'][:, 1, 3] - hip[:, 1])
            L = ahead('l')
            peaks = [i for i in range(2, n - 2) if L[i] == L[max(0, i - 7):i + 8].max() and L[i] > .1]
            if len(peaks) < 2:  # a single stride: use it whole, rolled so that it starts on the left foot
                a, b = 0, n - 1
            else:
                pose = lambda i: np.concatenate([(w[k][i, :3, 3] - hip[i]) for k in ('foot_l', 'foot_r', 'hand_l', 'hand_r', 'head', 'calf_l', 'calf_r')])
                a, b = min(((p, q) for p, q in zip(peaks, peaks[1:])), key=lambda t: np.linalg.norm(pose(t[0]) - pose(t[1])))
            for k in w:
                w[k][:, :2, 3] -= line
            start = hip[0, :2].copy()
            facts[clip] = dict(speed=round(float(speed), 3), stride=round(float(speed * (b - a) / 30), 3), seconds=round((b - a) / 30, 3), frames=[int(a), int(b)], of=n)
        else:
            a, b = 0, min(n - 1, 330)
        for k in w:
            w[k] = w[k][a:b + 1]
        c = w['pelvis'][:, :2, 3].mean(0)
        for k in w:
            w[k][:, :2, 3] -= c
        q, loc = local_curves(w, rig)
        if len(spec) > 2:  # the arm holding the phone, over walking legs
            q2, _ = local_curves(raw[spec[2]], rig)
            m = b - a + 1
            for k in q:
                if (k.startswith(ARMS) and k.endswith('_r')) or k == 'neck_01' or k == 'head':
                    s = q2[k][30:30 + m]
                    s = s if s[0] @ q[k][0] > 0 else -s
                    q[k] = close(s, m // 3)
        spread = max(4, (b - a) // 4) if spec[1] == 'cycle' else min(24, (b - a) // 3)
        q = {k: close(v, spread) for k, v in q.items()}
        loc = close(loc, spread)
        if spec[1] == 'cycle' and a == 0 and b == n - 1:
            r = int(np.argmax(L[:-1]))
            roll = lambda v: np.concatenate([np.roll(v[:-1], -r, 0), v[r:r + 1]])
            q = {k: roll(v) for k, v in q.items()}
            loc = roll(loc)
        curves[clip] = (q, loc)
    rig.animation_data_create()
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
    for clip, (q, loc) in curves.items():
        act = bpy.data.actions.new(clip)
        rig.animation_data.action = act
        for k, v in q.items():
            pb = rig.pose.bones[k]
            for i in range(1, len(v)):
                if v[i] @ v[i - 1] < 0:
                    v[i] *= -1
            for i in range(len(v)):
                pb.rotation_quaternion = v[i]
                pb.keyframe_insert('rotation_quaternion', frame=i)
        for i in range(len(loc)):
            rig.pose.bones['pelvis'].location = loc[i]
            rig.pose.bones['pelvis'].keyframe_insert('location', frame=i)
        act.use_fake_user = True
        rig.animation_data.action = None
    bpy.context.scene.render.fps = 30
    os.makedirs(os.path.join(WORK, 'glb'), exist_ok=True)
    print(sex, facts, {k: round(len(v[1]) / 30, 1) for k, v in curves.items()}, flush=True)
    export(os.path.join(WORK, 'glb', f'motion-{sex}.glb'), True)


ANIMALS = {
    # name: avatar, height at the shoulder in metres, colour of a middling-bright hair (None keeps the photograph)
    'cow': ('Cow_Brown_01', 1.24, (214, 203, 184)), 'bull': ('Bull_Brown_01', 1.3, None), 'goat': ('Goat_Brown_01', .66, None), 'dog': ('Dog_GermanShepard_01', .52, (178, 132, 86)),
}


def animal(name):
    """Street animals. They come without motion: the app moves their legs and heads by the bones, which keep their names."""
    who, tall, coat = ANIMALS[name]
    wipe()
    bpy.ops.import_scene.fbx(filepath=glob.glob(f'{ASSETS}/Animals/{who}/Export/*.fbx')[0], use_anim=False)
    rig = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
    for o in list(bpy.data.objects):
        if o not in (rig, mesh):
            bpy.data.objects.remove(o)
    mw = mesh.matrix_world.copy()
    mesh.parent = None
    mesh.matrix_world = mw
    bpy.ops.object.select_all(action='DESELECT')
    for o in (rig, mesh):
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    co = coords(mesh)
    spine = max(b.head_local.z for b in rig.data.bones if 'Spine' in b.name or 'Clavicle' in b.name)
    k = tall / spine
    for o in (rig, mesh):
        o.scale = (k, k, k)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    im = Image.open(glob.glob(f'{ASSETS}/Animals/{who}/Textures/*color.tga')[0]).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    if coat:
        a = np.asarray(im).astype(float) / 255
        l = a @ [.3, .59, .11]
        big = np.asarray(Image.fromarray(np.uint8(l * 255)).filter(ImageFilter.GaussianBlur(28))).astype(float) / 255
        fine = np.clip(l / (big + .06), .35, 1.5) if name == 'cow' else np.clip((l + .1) / (big + .1), .55, 1.35)
        pink = smooth(a[..., 0] - a[..., 1], .16, .3)[..., None] * (name == 'cow') * .0
        out = np.array(coat) / 255 * (fine * (.80 + .35 * big))[..., None]
        dark = (1 - smooth(l, *((.05, .16) if name == 'cow' else (.012, .03))))[..., None]  # eyes, nose, hooves
        im = Image.fromarray(np.uint8(np.clip(out * (1 - dark) + a * dark + pink * 0, 0, 1) * 255))
    path = os.path.join(WORK, 'atlas', f'{name}.png')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path)
    mat = bpy.data.materials.new('animal')
    mat.use_nodes = True
    nt = mat.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage')
    t.image = bpy.data.images.load(path)
    nt.links.new(t.outputs[0], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = .9
    mesh.data.materials.clear()
    mesh.data.materials.append(mat)
    for p in mesh.data.polygons:
        p.use_smooth = True
        p.material_index = 0
    mesh.name = 'animal'
    mesh.parent = rig
    if not mesh.modifiers:
        mesh.modifiers.new('Armature', 'ARMATURE').object = rig
    print(name, 'scale', round(k, 3), [b.name for b in rig.data.bones], flush=True)
    os.makedirs(os.path.join(WORK, 'animals'), exist_ok=True)
    export(os.path.join(WORK, 'animals', f'{name}.glb'), False)


STATUES = {
    # Stucco figures for temple towers. Angles in degrees: (bone, axis, angle) turns applied in order, axes in world space (x = their left).
    'blessing': ('Business_Male_06', [('R UpperArm', 'Y', 30), ('R Forearm', 'X', -118), ('L UpperArm', 'Y', -28), ('L Forearm', 'Y', 62), ('Spine1', 'Z', 5)], 'dhoti'),
    'bearer': ('Business_Male_06', [('R UpperArm', 'Y', -34), ('R Forearm', 'Y', -78), ('L UpperArm', 'Y', 34), ('L Forearm', 'Y', 78), ('L Thigh', 'X', -14), ('L Calf', 'X', 24)], 'dhoti'),
    'dancer': ('Business_Male_06', [('R UpperArm', 'Y', -8), ('R Forearm', 'X', -112), ('L UpperArm', 'Y', 6), ('L Forearm', 'Z', -60), ('L Thigh', 'Y', -58), ('L Thigh', 'X', -30), ('L Calf', 'Y', 104), ('R Thigh', 'Y', 12), ('R Calf', 'X', 14), ('Spine', 'Y', 8)], 'short'),
    'goddess': ('Female_Adult_08', [('R UpperArm', 'Y', 32), ('R Forearm', 'X', -110), ('L UpperArm', 'Y', -40), ('L Forearm', 'Y', -6), ('Spine', 'Y', -7), ('Spine2', 'Y', 8)], 'dhoti'),
    'maiden': ('Female_Adult_08', [('R UpperArm', 'Y', -46), ('R Forearm', 'Y', -92), ('L UpperArm', 'Y', -36), ('L Forearm', 'Y', 58), ('Spine', 'Y', 9), ('Spine2', 'Y', -8)], 'dhoti'),
}


def statue(name):
    """A temple figure of about 700 triangles as plain numbers: position, normal, and what each corner is (0 cloth, 1 skin, 2 gold)."""
    who, turns, dress = STATUES[name]
    wipe()
    rig, parts = load(who)
    for k in [k for k in parts if k == 'opacity']:
        bpy.data.objects.remove(parts.pop(k))
    body, head = parts['body'], parts['head']
    t = Tailor(body, rig)
    waist, ankle, knee = t.waist, t.ankle, t.knee
    cloth = t.skirt(ankle + .02 if dress == 'dhoti' else knee + .04, waist, .05 if dress == 'dhoti' else .07, True, .012)
    skirt = make_cloth('skirt', *cloth)
    for o in (body, head, skirt):
        o.parent = rig
        o.modifiers.new('A', 'ARMATURE').object = rig
    for bone, axis, angle in turns:
        pb = rig.pose.bones['Bip01 ' + bone]
        at = pb.matrix.to_translation()
        pb.matrix = Matrix.Translation(at) @ Matrix.Rotation(np.radians(angle), 4, axis) @ Matrix.Translation(-at) @ pb.matrix
        bpy.context.view_layer.update()
    crown_at = rig.pose.bones['Bip01 Head'].matrix.to_translation()
    dep = bpy.context.evaluated_depsgraph_get()
    pos, nor, kind = [], [], []
    for o, budget in ((body, 330), (head, 170), (skirt, 150)):
        rest = coords(o)
        w = weights(o)
        dom = [max(x.items(), key=lambda q: q[1])[0] if x else '' for x in w]
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dep))
        n = bpy.data.objects.new('n', me)
        bpy.context.collection.objects.link(n)
        lay = me.color_attributes.new('k', 'FLOAT_COLOR', 'POINT')
        for i, r in enumerate(rest):
            if o is skirt:
                k = 2 if r[2] > waist - .05 or r[2] < cloth[0][:, 2].min() + .05 else 0
            elif o is head:
                k = 2 if r[2] < bones_z(rig, 'Bip01 Neck') + .02 else 1
            else:
                arm = any(q in dom[i] for q in ('Hand', 'Finger', 'Forearm', 'UpperArm'))
                band = arm and 'UpperArm' in dom[i] and abs(abs(r[0]) - (abs(t.shoulder.x) + .13)) < .025
                chest = not arm and r[2] > t.shoulder.z - .11 and r[1] < .02
                k = 2 if band or chest else 1
                if 'Female' in who and not arm and waist + .1 < r[2] < t.shoulder.z - .06:
                    k = 0  # a blouse in the colour of her saree
            lay.data[i].color = (k == 0, k == 1, k == 2, 1)
        n.modifiers.new('D', 'DECIMATE').ratio = min(1, budget / max(1, sum(len(p.vertices) - 2 for p in me.polygons)))
        bpy.context.view_layer.update()
        ev = n.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        ev.calc_loop_triangles()
        col = ev.color_attributes['k'].data
        for tri in ev.loop_triangles:
            for v in tri.vertices:
                p, q = ev.vertices[v].co, ev.vertices[v].normal
                pos += [p.x, p.z, -p.y]
                nor += [q.x, q.z, -q.y]
                kind.append(int(np.argmax(col[v].color[:3])))
    # Tall crown (kireedam).
    prof = [(.105, .10), (.115, .15), (.092, .20), (.10, .225), (.072, .30), (.05, .37), (.028, .41), (0, .45)]
    ring = lambda r, h, a: Vector((crown_at.x + np.sin(a) * r, crown_at.y - .01 - np.cos(a) * r, crown_at.z + h))
    for (r0, h0), (r1, h1) in zip(prof, prof[1:]):
        for i in range(8):
            a, b = i / 8 * 2 * np.pi, (i + 1) / 8 * 2 * np.pi
            q = [ring(r0, h0, a), ring(r0, h0, b), ring(r1, h1, b), ring(r1, h1, a)]
            for tri in ((0, 1, 2), (0, 2, 3)):
                for j in tri:
                    d = (q[j] - Vector((crown_at.x, crown_at.y - .01, q[j].z))).normalized()
                    pos += [q[j].x, q[j].z, -q[j].y]
                    nor += [d.x, .25, -d.y]
                    kind.append(2)
    P = np.array(pos).reshape(-1, 3)
    P[:, 1] -= P[:, 1].min()
    P /= P[:, 1].max()  # one unit tall; the app scales it
    print(name, 'triangles', len(P) // 3, flush=True)
    return dict(p=[round(float(v), 3) for v in P.ravel()], n=[round(float(v), 2) for v in nor], k=kind)


def bones_z(rig, b):
    return rig.data.bones[b].head_local.z


if __name__ == '__main__':
    ASSETS, WORK, what = sys.argv[1:4]
    if what == 'motion':
        for s in sys.argv[4:] or ('m', 'w'):
            motions(s)
    elif what == 'statues':
        import json
        with open(os.path.join(WORK, 'statues.json'), 'w') as fh:
            json.dump({k: statue(k) for k in STATUES}, fh, separators=(',', ':'))
    elif what == 'animals':
        for nm in sys.argv[4:] or list(ANIMALS):
            animal(nm)
    else:
        for nm in sys.argv[4:] or list(CAST):
            build(nm, CAST[nm])
