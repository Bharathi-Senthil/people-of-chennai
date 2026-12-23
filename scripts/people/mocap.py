"""Turns raw BVH recordings (100STYLE, CC BY 4.0) into short, seamless, in-place loops.

Everything here works in BVH space: Y up, the skeleton faces +Z, centimetres.
"""
import numpy as np


def _axis(axis, deg):
    a = np.radians(deg)
    c, s, o, i = np.cos(a), np.sin(a), np.zeros_like(a), np.ones_like(a)
    rows = {
        'X': [[i, o, o], [o, c, -s], [o, s, c]],
        'Y': [[c, o, s], [o, i, o], [-s, o, c]],
        'Z': [[c, -s, o], [s, c, o], [o, o, i]],
    }[axis]
    return np.moveaxis(np.array(rows), -1, 0)


class Bvh:
    def __init__(self, path):
        head, motion = open(path).read().split('MOTION')
        self.names, self.parent, self.offset, chans = [], [], [], []
        stack, last = [], None
        for line in head.splitlines():
            w = line.split()
            if not w:
                continue
            if w[0] in ('ROOT', 'JOINT'):
                self.parent.append(stack[-1] if stack else -1)
                self.names.append(w[1])
                last = len(self.names) - 1
            elif w[0] == 'End':
                last = None
            elif w[0] == '{':
                stack.append(last)
            elif w[0] == '}':
                stack.pop()
            elif w[0] == 'OFFSET' and stack[-1] is not None:
                self.offset.append([float(v) for v in w[1:4]])
            elif w[0] == 'CHANNELS':
                chans.append(w[2:])
        rows = motion.strip().splitlines()
        self.fps = round(1 / float(rows[1].split()[-1]))
        data = np.array([r.split() for r in rows[2:]], dtype=float)
        self.offset = np.array(self.offset)
        n = len(self.names)
        self.local = np.zeros((len(data), n, 3, 3))
        c = 0
        for j, ch in enumerate(chans):
            rot = np.broadcast_to(np.eye(3), (len(data), 3, 3))
            for name in ch:
                if name.endswith('position'):
                    if j == 0:
                        if name[0] == 'X':
                            self.root = data[:, c:c + 3]
                else:
                    rot = rot @ _axis(name[0], data[:, c])
                c += 1
            self.local[:, j] = rot

    def index(self, name):
        return self.names.index(name)


class Cmu(Bvh):
    """A recording from the CMU motion capture library (mocap.cs.cmu.edu), given 100STYLE's joint names and size."""
    NAMES = {'LowerBack': 'Chest', 'Spine': 'Chest3', 'Spine1': 'Chest4', 'Neck1': 'Neck', 'Neck': 'Chest5', 'LHipJoint': 'LeftPelvis', 'RHipJoint': 'RightPelvis', 'LThumb': 'LeftThumb', 'RThumb': 'RightThumb'}
    PARTS = {'UpLeg': 'Hip', 'Leg': 'Knee', 'Foot': 'Ankle', 'ToeBase': 'Toe', 'Shoulder': 'Collar', 'Arm': 'Shoulder', 'ForeArm': 'Elbow', 'Hand': 'Wrist'}

    def __init__(self, path):
        super().__init__(path)
        def name(n):
            for side in ('Left', 'Right'):
                if n.startswith(side) and n[len(side):] in self.PARTS:
                    return side + self.PARTS[n[len(side):]]
            return self.NAMES.get(n, n)
        self.names = [name(n) for n in self.names]
        # The first frame is a T-pose. Bring the actor to the legs of the 100STYLE one, in centimetres.
        k = 86.957947 / sum(np.linalg.norm(self.offset[self.index(j)]) for j in ('LeftKnee', 'LeftAnkle'))
        self.offset = self.offset * k
        self.root = self.root[1:] * k
        self.local = self.local[1:]


def fk(bvh, local, root):
    """Global rotations and joint positions."""
    g = np.zeros_like(local)
    p = np.zeros(local.shape[:2] + (3,))
    for j, par in enumerate(bvh.parent):
        if par < 0:
            g[:, j], p[:, j] = local[:, j], root
        else:
            g[:, j] = g[:, par] @ local[:, j]
            p[:, j] = p[:, par] + np.einsum('nij,j->ni', g[:, par], bvh.offset[j])
    return g, p


def orthonormal(r):
    u, _, vt = np.linalg.svd(r)
    return u @ vt


def even(bvh, local, root):
    """Makes a gait the same on both sides: averages it with its own mirror image half a cycle later.

    Nobody records perfectly evenly, and in a short loop any difference repeats as a limp.
    local: n + 1 frames, the last equal to the first, n even.
    """
    n = len(local) - 1
    k = (np.arange(n) + n // 2) % n
    flip = np.diag([-1.0, 1.0, 1.0])
    out = local.copy()
    for j, name in enumerate(bvh.names):
        twin = bvh.names.index(name.replace('Left', '#').replace('Right', 'Left').replace('#', 'Right'))
        out[:n, j] = orthonormal((local[:n, j] + flip @ local[k, twin] @ flip) / 2)
    out[n] = out[0]
    r = root.copy()
    r[:n] = (root[:n] + root[k] * [-1, 1, 1]) / 2
    r[n] = r[0]
    return out, r


def loop(bvh, start, stop, seconds, moving=True, fps=30, min_speed=0.0, balanced=False):
    """Finds the best repeating stretch and closes it.

    seconds: (min, max) loop length. Returns (global rotations, root xyz in cm, ground speed m/s).
    """
    lo, hi = (int(s * bvh.fps) for s in seconds)
    g, p = fk(bvh, bvh.local, bvh.root)
    # Heading-free pose features: joints relative to the hips, turned to face +Z.
    fwd = g[:, 0, :, 2]
    yaw = np.unwrap(np.arctan2(fwd[:, 0], fwd[:, 2]))
    un = _axis('Y', -np.degrees(yaw))
    rel = np.einsum('nij,nkj->nki', un, p - p[:, :1])
    feat = np.concatenate([rel, np.gradient(rel, axis=0) * 6], axis=1).reshape(len(rel), -1)
    ankle = bvh.index('LeftAnkle')
    if moving:  # start loops at left-foot strike so every gait shares the same phase
        z = rel[:, ankle, 2]
        starts = [i for i in range(start, stop - hi) if z[i] == z[max(0, i - 12):i + 13].max()]
    else:
        starts = range(start, stop - hi, 5)
    best = None
    for i in starts:
        for n in range(lo, hi):
            j = i + n
            turn = abs(yaw[j] - yaw[i]) + np.ptp(yaw[i:j] - np.linspace(yaw[i], yaw[j], n)) * 0.3
            cost = np.square(feat[i] - feat[j]).mean() ** 0.5 + turn * 25
            if moving:
                cost += abs(np.linalg.norm(p[j, 0, [0, 2]] - p[i, 0, [0, 2]]) / n * bvh.fps - np.linalg.norm(p[i + n // 2, 0, [0, 2]] - p[i, 0, [0, 2]]) / (n // 2) * bvh.fps) * 0.05
                cost += max(0, min_speed - np.linalg.norm(p[j, 0, [0, 2]] - p[i, 0, [0, 2]]) / 100 / n * bvh.fps) * 60
            if best is None or cost < best[0]:
                best = (cost, i, j)
    cost, i, j = best
    n = j - i
    # Straighten: remove the mean travel direction (or mean facing when standing).
    travel = p[j, 0] - p[i, 0]
    heading = np.arctan2(travel[0], travel[2]) if moving else yaw[i:j].mean()
    un = _axis('Y', np.full(1, -np.degrees(heading)))[0]
    local = bvh.local[i:j + 1].copy()
    local[:, 0] = un @ local[:, 0]
    root = (bvh.root[i:j + 1] - bvh.root[i]) @ un.T
    root[:, 1] = bvh.root[i:j + 1, 1]
    speed = np.hypot(*(root[-1, [0, 2]] - root[0, [0, 2]])) / 100 * bvh.fps / n if moving else 0
    t = np.linspace(0, 1, n + 1)[:, None]
    # Close the loop by spreading the end-to-start difference over the whole cycle.
    drift = root[-1] - root[0]
    root = root - drift * t
    root[:, [0, 2]] -= root[:, [0, 2]].mean(0)
    fix = local[0] @ np.swapaxes(local[-1], -1, -2)
    w = t[:, 0, None, None]
    closed = np.empty_like(local)
    for k in range(local.shape[1]):
        m = (1 - w) * np.eye(3) + w * fix[k]
        closed[:, k] = orthonormal(m) @ local[:, k]
    # Resample to fps.
    frames = max(2, round(n / bvh.fps * fps))
    frames += frames % 2 if balanced else 0
    x = np.linspace(0, n, frames + 1)
    a = np.minimum(x.astype(int), n - 1)
    f = (x - a)[:, None]
    root = root[a] * (1 - f) + root[a + 1] * f
    local = orthonormal(closed[a] * (1 - f[..., None, None]) + closed[a + 1] * f[..., None, None])
    if balanced:
        local, root = even(bvh, local, root)
    print(f'  loop frames {i}-{j}: {n / bvh.fps:.2f}s, speed {speed:.2f} m/s, mismatch {cost:.1f} cm')
    return fk(bvh, local, root)[0], root, speed
