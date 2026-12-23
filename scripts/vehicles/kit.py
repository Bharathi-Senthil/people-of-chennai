"""Tools for modelling two-wheelers in Blender from measured outlines.

Everything is given in the app's frame: x to the rider's left, y up, z forward, metres, wheels on y = 0. Outlines are traced by us
from published side, front and rear views, with the wheelbase setting the scale; no mesh, texture or picture is taken from anyone.
"""
import bpy
import bmesh  # after bpy, which provides it
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt
from shapely.geometry import LineString, Point, Polygon


class Ref:
    """Pixel positions on a side view to metres: ground line, middle between the axles, pixels per metre."""

    def __init__(self, x0, y0, ppm):
        self.x0, self.y0, self.k = x0, y0, ppm

    def p(self, px, py):
        return ((px - self.x0) / self.k, (self.y0 - py) / self.k)

    def path(self, pts):
        return [(*self.p(q[0], q[1]), *q[2:]) for q in pts]


def curve(pts, closed=True, step=.012):
    """A smooth line through points; a third value of 1 marks a corner to keep."""
    n = len(pts)
    P = [np.array(p[:2], float) for p in pts]
    hard = [len(p) > 2 and bool(p[2]) for p in pts]
    out = []
    for i in range(n if closed else n - 1):
        a, b = P[i], P[(i + 1) % n]
        before = P[i - 1] if (closed or i > 0) and not hard[i] else a - (b - a)
        after = P[(i + 2) % n] if (closed or i + 2 < n) and not hard[(i + 1) % n] else b + (b - a)
        m = max(1, int(np.linalg.norm(b - a) / step))
        # Tangents scaled to this span keep uneven spacing from overshooting.
        L = np.linalg.norm(b - a)
        t0 = (b - before) / (np.linalg.norm(b - a) + np.linalg.norm(a - before) + 1e-9) * L
        t1 = (after - a) / (np.linalg.norm(after - b) + np.linalg.norm(b - a) + 1e-9) * L
        for j in range(m):
            t = j / m
            h = (2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t, -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2)
            out.append(h[0] * a + h[1] * t0 + h[2] * b + h[3] * t1)
    if not closed:
        out.append(P[-1])
    return np.array(out)


def keys(table):
    """A smooth function through (position, value) pairs, held at the ends."""
    from numpy import interp
    xs = np.array([t[0] for t in table], float)
    ys = np.array([t[1] for t in table], float)
    o = np.argsort(xs)
    xs, ys = xs[o], ys[o]
    m = np.gradient(ys, xs) if len(xs) > 1 else np.zeros(1)
    for i in range(1, len(xs) - 1):  # no overshoot at peaks
        if (ys[i] - ys[i - 1]) * (ys[i + 1] - ys[i]) <= 0:
            m[i] = 0

    def f(x):
        x = np.clip(np.asarray(x, float), xs[0], xs[-1])
        i = np.clip(np.searchsorted(xs, x, 'right') - 1, 0, max(0, len(xs) - 2))
        if len(xs) == 1:
            return np.full_like(x, ys[0])
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        return (2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i] + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1]
    return f


class Model:
    """Collects pieces by group ('body', 'steer', 'front', 'rear') and material (the app's names) with a colour."""

    def __init__(self, name):
        self.name = name
        self.parts = {}

    def add(self, group, mat, color, verts, faces, flat=False):
        self.parts.setdefault((group, mat), []).append((np.asarray(verts, float), [tuple(f) for f in faces], color, flat))

    # ---- panels ---------------------------------------------------------------------------------------------------

    def triangulate(self, edge, res, round_over=0.):
        poly = Polygon(edge)
        if not poly.is_valid:
            poly = poly.buffer(0)
            poly = max(poly.geoms, key=lambda g: g.area) if hasattr(poly, 'geoms') else poly
            edge = np.array(poly.exterior.coords)[:-1]
        a, b, c, d = poly.bounds
        pts = [tuple(p) for p in edge]
        n = len(pts)
        inner = poly.buffer(-res * .55)
        if round_over:  # rings that follow the outline carry the rounding cleanly
            for k in (.10, .30, .62, 1.05):
                ring = poly.buffer(-round_over * k)
                for g in getattr(ring, 'geoms', [ring]):
                    if g.is_empty or g.area < 1e-5:
                        continue
                    L = g.exterior.length
                    m = max(6, int(L / min(res, .016)))
                    pts += [tuple(g.exterior.interpolate(i / m * L).coords[0]) for i in range(m)]
            inner = poly.buffer(-round_over * 1.05 - res * .45)
        for i, y in enumerate(np.arange(b + res / 2, d, res * .87)):
            for x in np.arange(a + (res / 2 if i % 2 else 0), c, res):
                if inner.contains(Point(x, y)):
                    pts.append((x, y))
        co, _, faces, *_ = delaunay_2d_cdt([Vector(p) for p in pts], [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-6)
        return np.array([tuple(p) for p in co]), [f for f in faces], poly

    def panel(self, group, mat, color, outline, half, edge=.03, lip=None, ridge=None, res=.018, sides=(1, -1), off=0., skirt=0.):
        """A panel seen from the side. half(z, y) is how far its face stands from the middle; towards the outline (or `ridge`, a
        line of points, if only that part is rounded over) the face falls away by `lip` (None: right to the middle) within `edge`."""
        line = curve(outline)
        P, F, poly = self.triangulate(line, res, edge if ridge is None else 0.)
        rim = LineString(curve(ridge, False)) if ridge is not None else poly.exterior
        d = np.array([rim.distance(Point(*p)) for p in P])
        t = np.clip(d / edge, 0, 1)
        f = np.sqrt(np.clip(1 - (1 - t) ** 2, 0, 1))
        h = half(P[:, 0], P[:, 1])
        x = (h * f if lip is None else h - lip * (1 - f)) + off
        for s in sides:
            V = np.stack([s * x, P[:, 1], P[:, 0]], 1)
            G = [tuple(q if s > 0 else q[::-1]) for q in F]
            G = self.outward(V, G, lambda c, s=s: np.array([s, 0, 0]))
            if skirt:  # thickness: the rim turned inwards
                B = [i for i in range(len(P)) if poly.exterior.distance(Point(*P[i])) < 1e-5]
                order = sorted(B, key=lambda i: poly.exterior.project(Point(*P[i])))
                m = len(V)
                V = np.concatenate([V, V[order] - [s * skirt, 0, 0]])
                for k in range(len(order)):
                    a, b = order[k], order[(k + 1) % len(order)]
                    G.append((a, b, m + (k + 1) % len(order), m + k))
            self.add(group, mat, color, V, G)

    @staticmethod
    def outward(V, F, want):
        out = []
        for f in F:
            a, b, c = V[f[0]], V[f[1]], V[f[2]]
            out.append(f if np.cross(b - a, c - a) @ want((a + b + c) / 3) >= 0 else f[::-1])
        return out

    # ---- shields --------------------------------------------------------------------------------------------------

    def shield(self, rows):
        """A shell wrapped round the front or the back. rows: (y, z in the middle, z at the side edge, half width, squareness)."""
        ys = [r[0] for r in rows]
        return dict(zf=keys([(r[0], r[1]) for r in rows]), zr=keys([(r[0], r[2]) for r in rows]), w=keys([(r[0], r[3]) for r in rows]), n=keys([(r[0], r[4] if len(r) > 4 else 2.4) for r in rows]), y0=min(ys), y1=max(ys))

    @staticmethod
    def at(s, x, y):
        """Depth of a shield at a place seen from the front."""
        w, n = s['w'](y), s['n'](y)
        q = np.clip(1 - np.clip(np.abs(x) / np.maximum(w, 1e-4), 0, 1) ** n, 0, 1) ** (1 / n)
        return s['zr'](y) + (s['zf'](y) - s['zr'](y)) * q

    @staticmethod
    def seen_from_side(s, pts):
        """Outline on a shield given as (z, y) on a side view, turned into (x, y) as `inlay` wants it."""
        out = []
        for z, y, *c in pts:
            zf, zr, w, n = (float(s[k](y)) for k in ('zf', 'zr', 'w', 'n'))
            q = np.clip((z - zr) / (zf - zr), 0, 1)
            out.append((w * (1 - q ** n) ** (1 / n), y, *c))
        return out

    def wrap(self, group, mat, color, s, y0=None, y1=None, hole=None, off=0., nu=22, nv=30, crease=None):
        """The shell itself, both sides. `hole(y)` leaves the middle open up to that half width; `crease(x, y)` adds depth."""
        y0, y1 = y0 if y0 is not None else s['y0'], y1 if y1 is not None else s['y1']
        front = np.sign(float(s['zf']((y0 + y1) / 2) - s['zr']((y0 + y1) / 2)))
        for side in (1, -1):
            V, F = [], []
            for j in range(nv + 1):
                y = y0 + (y1 - y0) * j / nv
                w, n = float(s['w'](y)), float(s['n'](y))
                x0 = min(float(hole(y)) if hole else 0., w * .999)
                a0 = np.arcsin(np.clip((x0 / max(w, 1e-4)) ** (n / 2), 0, 1))
                for i in range(nu + 1):
                    a = a0 + (np.pi / 2 - a0) * i / nu
                    x = (w + off) * np.sin(a) ** (2 / n)
                    z = float(s['zr'](y)) + (float(s['zf'](y)) + off * front - float(s['zr'](y))) * max(0, np.cos(a)) ** (2 / n)
                    if crease:
                        z += crease(x, y)
                    V.append((side * x, y, z))
            for j in range(nv):
                for i in range(nu):
                    a = j * (nu + 1) + i
                    F.append((a, a + 1, a + nu + 2, a + nu + 1))
            V = np.array(V)
            self.add(group, mat, color, V, self.outward(V, F, lambda c, side=side: np.array([c[0] * 2, 0, front * .2])))

    def inlay(self, group, mat, color, s, outline, off=.004, res=.012, both=True, crease=None, smooth=True):
        """A piece lying on a shield, outlined as seen from the front (x, y)."""
        line = curve(outline, True, .008)
        P, F, _ = self.triangulate(line, res)
        front = np.sign(float(s['zf'](P[:, 1].mean()) - s['zr'](P[:, 1].mean())))
        for side in (1, -1) if both else (1,):
            z = self.at(s, P[:, 0], P[:, 1]) + off * front
            if crease:
                z = z + np.array([crease(abs(a), b) for a, b in P])
            V = np.stack([side * (P[:, 0] + np.sign(P[:, 0]) * off * .6), P[:, 1], z], 1)
            self.add(group, mat, color, V, self.outward(V, F, lambda c: np.array([0, 0, front])))

    # ---- rods, tubes, turned parts ----------------------------------------------------------------------------------

    def sweep(self, group, mat, color, pts, r, r2=None, seg=10, step=.02, closed=False, up=(0, 1, 0), mirror=False, caps=True):
        """A bar along points in space. r may be a list (one per point); r2 flattens it across `up`."""
        P = np.array(pts, float)
        n = len(P)
        R = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(r)), r) if np.ndim(r) else np.full(n, float(r))
        Q, S = [], []
        for i in range(n if closed else n - 1):
            a, b = P[i], P[(i + 1) % n]
            p, q = P[i - 1] if closed or i else a - (b - a), P[(i + 2) % n] if closed or i + 2 < n else b + (b - a)
            m = max(1, int(np.linalg.norm(b - a) / step))
            for j in range(m):
                t = j / m
                Q.append(.5 * (2 * a + (b - p) * t + (2 * p - 5 * a + 4 * b - q) * t * t + (3 * a - p - 3 * b + q) * t ** 3) if n > 2 else a + (b - a) * t)
                S.append(R[i] + (R[(i + 1) % n] - R[i]) * t)
        if not closed:
            Q.append(P[-1])
            S.append(R[-1])
        Q, S = np.array(Q), np.array(S)
        k = len(Q)
        T = np.roll(Q, -1, 0) - np.roll(Q, 1, 0) if closed else np.gradient(Q, axis=0)
        T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-12
        V = []
        u = np.array(up, float)
        for i in range(k):
            s = np.cross(T[i], u)
            if np.linalg.norm(s) < .05:
                s = np.cross(T[i], [1, 0, 0] if abs(T[i][0]) < .9 else [0, 0, 1])
            s /= np.linalg.norm(s)
            w = np.cross(s, T[i])
            for j in range(seg):
                a = j / seg * 2 * np.pi
                V.append(Q[i] + s * np.cos(a) * S[i] + w * np.sin(a) * (S[i] if r2 is None else r2))
        F = [(i * seg + j, i * seg + (j + 1) % seg, ((i + 1) % k) * seg + (j + 1) % seg, ((i + 1) % k) * seg + j) for i in range(k if closed else k - 1) for j in range(seg)]
        if caps and not closed:
            F += [tuple(range(seg))[::-1], tuple((k - 1) * seg + j for j in range(seg))]
        V = np.array(V)
        for s in ((1, -1) if mirror else (1,)):
            self.add(group, mat, color, V * [s, 1, 1], F if s > 0 else [f[::-1] for f in F])

    def turned(self, group, mat, color, center, prof, seg=36, axis='x', mirror=False, arc=None):
        """A lathe part: prof = [(radius, position along the axis)]."""
        V, F = [], []
        m = len(prof)
        for j in range(seg):
            a = j / seg * 2 * np.pi
            for r, h in prof:
                V.append((h, np.sin(a) * r, np.cos(a) * r) if axis == 'x' else (np.cos(a) * r, h, np.sin(a) * r) if axis == 'y' else (np.cos(a) * r, np.sin(a) * r, h))
        for j in range(seg):
            for i in range(m - 1):
                a, b = j * m + i, ((j + 1) % seg) * m + i
                F.append((a, b, b + 1, a + 1))
        V = np.array(V)
        for s in ((1, -1) if mirror else (1,)):
            C = np.array(center) * [s, 1, 1]
            W = V * ([s, 1, 1] if axis == 'x' else [1, 1, 1])
            self.add(group, mat, color, W + C, F if s > 0 or axis != 'x' else [f[::-1] for f in F], False)

    def box(self, group, mat, color, center, size, turn=(0, 0, 0), bevel=.006, mirror=False):
        from mathutils import Euler, Matrix
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=size, verts=bm.verts)
        if bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) * .45), segments=2, affect='EDGES', profile=.6)
        M = Euler(turn, 'XYZ').to_matrix()
        V = np.array([tuple(M @ v.co) for v in bm.verts]) + np.array(center)
        bm.verts.index_update()
        F = [tuple(v.index for v in f.verts) for f in bm.faces]
        bm.free()
        for s in ((1, -1) if mirror else (1,)):
            self.add(group, mat, color, V * [s, 1, 1], F if s > 0 else [f[::-1] for f in F])

    def spring(self, group, a, b, r, wire, turns, color):
        a, b = np.array(a, float), np.array(b, float)
        ax = (b - a) / np.linalg.norm(b - a)
        s = np.cross(ax, [0, 0, 1])
        s /= np.linalg.norm(s)
        w = np.cross(ax, s)
        self.sweep(group, 'smooth', color, [a + (b - a) * t + (s * np.cos(t * turns * 6.283) + w * np.sin(t * turns * 6.283)) * r for t in np.linspace(0, 1, turns * 9)], wire, seg=6, step=1)

    def mirror_glass(self, x, y, z, w, h, stem, tilt=.25):
        """Handlebar mirror: shell in front, glass facing the rider, on a cranked stem from `stem` (x, y, z)."""
        o = np.array([(-.50, -.18), (-.34, .34), (.02, .5), (.42, .42), (.5, .05), (.34, -.38), (-.05, -.5), (-.4, -.42)])
        E = curve([(p[0] * w, p[1] * h) for p in o], True, .01)
        P, F, poly = self.triangulate(E, .016)
        d = np.array([poly.exterior.distance(Point(*p)) for p in P])
        dome = np.sqrt(np.clip(1 - (1 - np.clip(d / .035, 0, 1)) ** 2, 0, 1)) * .024
        for s in (1, -1):
            T = lambda q, dz: np.stack([s * (x + q[:, 0]), y + q[:, 1] + 0 * dz, z + dz + q[:, 0] * -tilt], 1)
            V = T(P, dome)
            self.add('steer', 'smooth', '#17181a', V, self.outward(V, F, lambda c: np.array([0, 0, 1])))
            Q = P * .93
            V = T(Q, np.full(len(P), -.002))
            self.add('steer', 'chrome', '#dfe6ea', V, self.outward(V, F, lambda c: np.array([0, 0, -1])))
            V = T(P, np.full(len(P), -.0005))
            self.add('steer', 'smooth', '#17181a', V, self.outward(V, F, lambda c: np.array([0, 0, -1])))
            a = np.array(stem) * [s, 1, 1]
            e = np.array([s * (x - w * .12), y - h * .42, z + .012])
            self.sweep('steer', 'smooth', '#17181a', [a, a + [s * .006, .05, .0], e * .55 + a * .45 + [0, .012, .004], e], [.008, .006, .0055, .006], seg=8)

    def grip(self, x0, x1, y, z, back, lever=True, r=.0165, tube=None):
        for s in (1, -1):
            a, b = np.array([s * x0, y, z]), np.array([s * x1, y + .004, z - back])
            self.sweep('steer', 'rubber', '#141516', [a, b], r, seg=14)
            self.sweep('steer', 'rubber', '#141516', [b, b + (b - a) * .04], r * 1.25, seg=14)
            for k in range(7):
                p = a + (b - a) * (.14 + k * .115)
                self.sweep('steer', 'rubber', '#1d1e20', [p, p + (b - a) * .03], r * 1.1, seg=14)
            self.box('steer', 'smooth', '#1b1c1e', a + [-s * .022, .002, .002], (.05, .046, .05), bevel=.012)
            if lever:
                self.sweep('steer', 'metal', '#2a2b2d', [a + [-s * .02, -.012, .034], a + [s * .04, -.022, .058], b * .6 + a * .4 + [0, -.028, .056], b + [s * .012, -.024, .044]], [.007, .006, .0052, .0062], r2=.0042, seg=8)
                self.turned('steer', 'metal', '#2a2b2d', b + [s * .012, -.024, .044], [(0, -.006), (.0065, -.004), (.0075, 0), (.0065, .004), (0, .006)], seg=10)

    # ---- wheels ------------------------------------------------------------------------------------------------------

    def wheel(self, group, r, w, rim, spokes=5, rim_r=.70, color='#1b1c1e', disc=0, split=False, hub=.05, stripe=None, spoke_w=.03):
        """Tyre and cast wheel about the origin, axle along x."""
        s = w / 2
        tyre = [(rim * 1.0, -s * .62), (rim * 1.06, -s * .86), (r * .86, -s * 1.0), (r * .945, -s * .86), (r * .985, -s * .52), (r, 0), (r * .985, s * .52), (r * .945, s * .86), (r * .86, s * 1.0), (rim * 1.06, s * .86), (rim * 1.0, s * .62)]
        self.turned(group, 'rubber', '#19191b', (0, 0, 0), tyre, 48)
        # Tread: slanting grooves drawn as slightly raised blocks.
        n = 34
        for k in range(n):
            a = k / n * 2 * np.pi
            for q in (-1, 1):
                pts = []
                for t in (0, .5, 1):
                    x = q * s * (.1 + .62 * t)
                    b = a + t * .13 + (0 if q > 0 else np.pi / n)
                    rr = r * (1.003 - .055 * t ** 2.4)
                    pts.append((x, np.sin(b) * rr, np.cos(b) * rr))
                self.sweep(group, 'rubber', '#0c0c0d', pts, .0045, r2=.0016, seg=4, step=.03, up=(0, np.sin(a), np.cos(a)), caps=False)
        self.turned(group, 'metal', color, (0, 0, 0), [(rim * 1.02, -s * .66), (rim * .97, -s * .70), (rim * .90, -s * .5), (rim * .88, 0), (rim * .90, s * .5), (rim * .97, s * .70), (rim * 1.02, s * .66)], 48)
        if stripe:
            for q in (-1, 1):
                self.turned(group, 'smooth', stripe, (q * s * .705, 0, 0), [(rim * .985, 0), (rim * .955, q * .0006)], 48)
        for k in range(spokes):
            a = k / spokes * 2 * np.pi
            for d in ((-.17, .17) if split else (0,)):
                p0, p1 = a + d * .35, a + d
                at = lambda ang, rad, x=0: (x, np.sin(ang) * rad, np.cos(ang) * rad)
                bow = .10 if not split else 0
                self.sweep(group, 'metal', color, [at(p0, hub * .8), at((p0 + p1) / 2 + bow, (hub + rim) * .5), at(p1 + bow * .4, rim * .92)], [spoke_w * .62, spoke_w * .42, spoke_w * .55], r2=s * .42, seg=8, step=.03, up=(1, 0, 0))
        self.turned(group, 'metal', color, (0, 0, 0), [(0, -s * .9), (hub * .55, -s * .9), (hub * .62, -s * .7), (hub, -s * .55), (hub, s * .55), (hub * .62, s * .7), (hub * .55, s * .9), (0, s * .9)], 24)
        if disc:
            self.turned(group, 'metal', '#b9bdc0', (disc * (s * .95), 0, 0), [(rim * .42, -.002), (rim * .70, -.002), (rim * .70, .002), (rim * .42, .002), (rim * .42, -.002)], 40)
            self.turned(group, 'metal', '#2a2b2d', (disc * (s * .93), 0, 0), [(hub * .7, -.003), (rim * .45, -.003), (rim * .45, .003), (hub * .7, .003)], 24)
            for k in range(20):
                a = k * .314
                self.turned(group, 'smooth', '#1c1d1f', (disc * (s * .95 + .0026 * disc * disc), np.sin(a) * rim * (.52 + .1 * (k % 2)), np.cos(a) * rim * (.52 + .1 * (k % 2))), [(0, 0), (.006, 0)], 8)

    # ---- out ----------------------------------------------------------------------------------------------------------

    def export(self, path, far=.16):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        total = {}
        mats = {}
        objs = []
        for (group, mat), pieces in self.parts.items():
            V, F, C, sm = [], [], [], []
            for v, f, color, flat in pieces:
                k = sum(len(x) for x in V)
                V.append(v)
                F += [tuple(i + k for i in q) for q in f]
                rgb = np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)]) / 255
                C += [rgb] * len(v)
                sm += [not flat] * len(f)
            V = np.concatenate(V)
            me = bpy.data.meshes.new(f'{group}.{mat}')
            me.from_pydata([(x, -z, y) for x, y, z in V], [], F)
            lay = me.color_attributes.new('Color', 'BYTE_COLOR', 'POINT')
            for i, c in enumerate(C):
                lay.data[i].color_srgb = (*c, 1)
            me.color_attributes.active_color_index = me.color_attributes.render_color_index = 0
            if mat not in mats:
                mats[mat] = bpy.data.materials.new(mat)
            me.materials.append(mats[mat])
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.to_mesh(me)
            bm.free()
            for p in me.polygons:
                p.use_smooth = True
            me.set_sharp_from_angle(angle=np.radians(38))
            for level in ('', '_far'):
                o = bpy.data.objects.new(f'{group}.{mat}{level}', me if not level else me.copy())
                bpy.context.collection.objects.link(o)
                if level:
                    m = o.modifiers.new('d', 'DECIMATE')
                    m.ratio = far if group not in ('front', 'rear') else far * .55
                dg = bpy.context.evaluated_depsgraph_get()
                n = sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).data.polygons)
                total[level] = total.get(level, 0) + n
                objs.append(o)
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_animations=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_yup=True, export_texcoords=False)
        print(self.name, 'triangles', total, flush=True)
