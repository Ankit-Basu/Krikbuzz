"""
A cricketer built from numbers: a pose goes in, meshes come out.

The body is a skeleton (pelvis, chest, head, two-bone arms and legs). Every garment is a few tubes and lofts around
those bones, melted into one skin with a voxel remesh and creased where cloth would crease. Nothing is imported.

Units are metres, z is up. A yaw of 0 faces +x, 90 faces +y.
"""
import math
from dataclasses import dataclass, fields
import bpy
import numpy as np
from mathutils import Vector

V = Vector
UP = V((0, 0, 1))


def frame(yaw, lean=0.0, roll=0.0):
    """Right, forward and up of something that faces `yaw`, leans forward and tips to its right (degrees)."""
    y, l, r = (math.radians(a) for a in (yaw, lean, roll))
    f0, r0 = V((math.cos(y), math.sin(y), 0)), V((math.sin(y), -math.cos(y), 0))
    u = UP * math.cos(l) + f0 * math.sin(l)
    f = f0 * math.cos(l) - UP * math.sin(l)
    return r0 * math.cos(r) - u * math.sin(r), f, u * math.cos(r) + r0 * math.sin(r)


# ------------------------------------------------------------------ pose
@dataclass
class Pose:
    pelvis: tuple = (0, 0, 0.98)
    hips: tuple = (0, 4, 0)  # yaw, lean, roll
    chest: tuple = (0, 6, 0)
    head: tuple = (0, 0)  # yaw, pitch down
    foot_l: tuple = (0, 0.12, 0.09)  # ankle
    foot_r: tuple = (0, -0.12, 0.09)
    toe_l: tuple = (0, 0)  # yaw, heel lift
    toe_r: tuple = (0, 0)
    knee_l: tuple = (1, 0, 0)  # the way the knee points
    knee_r: tuple = (1, 0, 0)
    hand_l: tuple = (0.2, 0.2, 0.9)  # wrists; a batter's follow from the bat
    hand_r: tuple = (0.2, -0.2, 0.9)
    elbow_l: tuple = (-1, 0, -0.5)
    elbow_r: tuple = (-1, 0, -0.5)
    grip: tuple = (0, 0, 0)  # top of the bat handle
    bat: tuple = (0, 0, -1)  # from the handle to the toe
    face: tuple = (0, 1, 0)  # the way the bat's face looks


def blend(keys, t):
    """Pose at time t through (time, Pose) keys, on a smooth curve."""
    times = [k for k, _ in keys]
    if t <= times[0]:
        return keys[0][1]
    if t >= times[-1]:
        return keys[-1][1]
    i = max(j for j, k in enumerate(times) if k <= t)
    out = {}
    for f in fields(Pose):
        p = [np.array(getattr(keys[max(0, min(len(keys) - 1, j))][1], f.name), float) for j in range(i - 1, i + 3)]
        t0, t1 = times[i], times[i + 1]
        h, u = t1 - t0, (t - t0) / (t1 - t0)
        before = times[i - 1] if i else t0 - h
        after = times[i + 2] if i + 2 < len(times) else t1 + h
        m0, m1 = (p[2] - p[0]) / (t1 - before) * h, (p[3] - p[1]) / (after - t0) * h
        out[f.name] = tuple((2 * u**3 - 3 * u**2 + 1) * p[1] + (u**3 - 2 * u**2 + u) * m0 + (3 * u**2 - 2 * u**3) * p[2] + (u**3 - u**2) * m1)
    return Pose(**out)


def bend(a, c, l1, l2, pole):
    """The joint between a and c (elbow, knee), pointing towards `pole`. Returns it and the end it can really reach."""
    d = c - a
    dist = min(d.length, (l1 + l2) * 0.998)
    d = d.normalized()
    side = pole - d * pole.dot(d)
    side = side.normalized() if side.length > 1e-4 else d.orthogonal().normalized()
    x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
    return a + d * x + side * math.sqrt(max(0, l1 * l1 - x * x)), a + d * dist


# ------------------------------------------------------------------ shapes
def ring(c, u, v, a, b, e=2.0, n=20):
    pts = []
    for i in range(n):
        t = math.tau * i / n
        x, y = math.cos(t), math.sin(t)
        pts.append(c + u * (math.copysign(abs(x) ** (2 / e), x) * a) + v * (math.copysign(abs(y) ** (2 / e), y) * b))
    return pts


def loft(rings, closed=True):
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for k in range(len(rings) - 1) for i in range(n)]
    if closed:
        faces += [tuple(range(n))[::-1], tuple((len(rings) - 1) * n + i for i in range(n))]
    return verts, faces


def curve(pts, steps=6):
    """Catmull-Rom through points (each a tuple of numbers)."""
    p = [np.array(q, float) for q in pts]
    p = [2 * p[0] - p[1], *p, 2 * p[-1] - p[-2]]
    out = []
    for i in range(1, len(p) - 2):
        for k in range(steps):
            t = k / steps
            out.append(0.5 * (2 * p[i] + (p[i + 1] - p[i - 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t * t + (3 * p[i] - p[i - 1] - 3 * p[i + 1] + p[i + 2]) * t**3))
    out.append(p[-2])
    return out


def tube(pts, side, e=2.0, n=16, steps=6, cap=True):
    """Tube through (point, half width along `side`, half depth) stations, with rounded ends."""
    c = curve([(*p, a, b) for p, a, b in pts], steps)
    rings = []
    for i, q in enumerate(c):
        t = V(c[min(i + 1, len(c) - 1)][:3]) - V(c[max(i - 1, 0)][:3])
        t.normalize()
        u = (side - t * side.dot(t)).normalized()
        w = t.cross(u)
        a, b = max(0.004, q[3]), max(0.004, q[4])
        if cap and i == 0:
            rings += [ring(V(q[:3]) - t * min(a, b) * k, u, w, a * s, b * s, e, n) for k, s in ((0.55, 0.45), (0.35, 0.8))]
        rings.append(ring(V(q[:3]), u, w, a, b, e, n))
        if cap and i == len(c) - 1:
            rings += [ring(V(q[:3]) + t * min(a, b) * k, u, w, a * s, b * s, e, n) for k, s in ((0.35, 0.8), (0.55, 0.45))]
    return loft(rings)


def ball(c, u, v, w, a, b, d, n=18, m=12):
    """Ellipsoid with half axes a, b, d along u, v, w."""
    return loft([ring(c + w * (-math.cos(math.pi * (k + 0.25) / (m + 0.5)) * d), u, v, *(math.sin(math.pi * (k + 0.25) / (m + 0.5)) * s for s in (a, b)), n=n) for k in range(m + 1)])


def merge(parts):
    verts, faces = [], []
    for v, f in parts:
        k = len(verts)
        verts += v
        faces += [tuple(i + k for i in q) for q in f]
    return verts, faces


# ------------------------------------------------------------------ meshes
class Builder:
    def __init__(self, collection, materials):
        self.root, self.mats, self.made = collection, materials, []

    def clear(self):
        for ob in self.made:
            me = ob.data
            bpy.data.objects.remove(ob)
            bpy.data.meshes.remove(me)
        self.made = []

    def add(self, name, parts, mat, melt=0.0, relax=4, shape=None, paint=None):
        """Parts become one object. `melt` is the voxel size that fuses them; `shape` and `paint` see the vertices."""
        me = bpy.data.meshes.new(name)
        verts, faces = merge(parts)
        me.from_pydata(verts, [], faces)
        ob = bpy.data.objects.new(name, me)
        self.root.objects.link(ob)
        if melt:
            r = ob.modifiers.new('melt', 'REMESH')
            r.mode, r.voxel_size = 'VOXEL', melt
            if relax:
                s = ob.modifiers.new('relax', 'SMOOTH')
                s.factor, s.iterations = 0.5, relax
            baked = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
            ob.modifiers.clear()
            ob.data = baked
            bpy.data.meshes.remove(me)
            me = baked
        co, no = np.empty(len(me.vertices) * 3), np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get('co', co)
        me.vertices.foreach_get('normal', no)
        co, no = co.reshape(-1, 3), no.reshape(-1, 3)
        colour = paint(co, no) if paint else None
        if shape:
            move = shape(co, no)
            co = co + no * move[:, None]
            me.vertices.foreach_set('co', co.ravel())
            layer = me.color_attributes.new('fold', 'FLOAT_COLOR', 'POINT')
            layer.data.foreach_set('color', np.repeat(np.clip(0.5 + move[:, None] / 0.018, 0, 1), 4, axis=1).ravel())
        if colour is not None:
            layer = me.color_attributes.new('paint', 'FLOAT_COLOR', 'POINT')
            layer.data.foreach_set('color', np.hstack([colour, np.ones((len(colour), 1))]).ravel())
        me.update()
        me.shade_smooth()
        me.materials.append(self.mats[mat])
        self.made.append(ob)
        return ob


def along(co, a, b):
    """Share of the way from a to b, and distance from that line, for every vertex."""
    a, b = np.array(a), np.array(b)
    d = b - a
    t = ((co - a) @ d) / (d @ d)
    return t, np.linalg.norm(co - a - np.clip(t, 0, 1)[:, None] * d, axis=1)


def step(a, b, x):
    """0 at a, 1 at b, smooth in between."""
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def creases(bones, depth, seed=0, at_joints=True):
    """Cloth folds that belong to the limb they are on, so they don't crawl over it while it moves."""
    rng = np.random.default_rng(seed)
    waves = [[(rng.uniform(16, 60), rng.integers(-3, 4), rng.uniform(0, 6.28), rng.uniform(0.4, 1)) for _ in range(5)] for _ in bones]

    def shape(co, no):
        total, weight = np.zeros(len(co)), np.full(len(co), 1e-9)
        for (a, b, side, loose), ws in zip(bones, waves):
            a, b, side = V(a), V(b), V(side)
            axis = (b - a).normalized()
            u = (side - axis * side.dot(axis)).normalized()
            w = axis.cross(u)
            rel = co - np.array(a)
            z, ang = rel @ np.array(axis), np.arctan2(rel @ np.array(w), rel @ np.array(u))
            t, dist = along(co, a, b)
            fold = sum(k * (1 - 2 * np.abs(np.sin((z * f + m * ang + p) / 2)) ** 0.6) for f, m, p, k in ws) / 2.0
            here = np.exp(-((dist / 0.09) ** 2)) + 1e-9
            ends = 0.45 + 0.75 * np.clip(np.abs(t - 0.5) * 2, 0, 1) ** 2 if at_joints else 1.0
            total += here * fold * ends * loose
            weight += here
        return total / weight * depth

    return shape


# ------------------------------------------------------------------ the person
UPPER_ARM, FOREARM, THIGH, SHIN = 0.30, 0.265, 0.445, 0.42


@dataclass
class Kit:
    batting: bool = False  # helmet, pads and gloves
    official: bool = False  # an umpire: hat, white shirt, black trousers
    skin: str = 'skin'
    build: float = 1.0
    ball: bool = False


def person(b: Builder, p: Pose, kit: Kit):
    s = kit.build
    pr, pf, pu = frame(*p.hips)
    cr, cf, cu = frame(*p.chest)
    P = V(p.pelvis)
    C = P + pu * 0.165 + cu * 0.175
    neck = C + cu * 0.205 - cf * 0.012
    hyaw, pitch = p.head
    hr, hf, hu = frame(hyaw, pitch)
    head = neck + (cu * 0.45 + UP * 0.55).normalized() * 0.125 + hf * 0.022

    # ---- joints
    bat_d = V(p.bat).normalized() if kit.batting else None
    arms = {}
    for side, sign, hand, pole in (('l', -1, p.hand_l, p.elbow_l), ('r', 1, p.hand_r, p.elbow_r)):
        top = C + cu * 0.112 + cr * (0.172 * sign)
        hand = V(hand)
        if kit.batting:  # wrists sit just behind the handle, top hand first
            hand = V(p.grip) + bat_d * (0.055 if side == 'l' else 0.165)
            hand += ((top - hand).normalized() + V(pole).normalized() * 0.25).normalized() * 0.078
        rise = max(0.0, (hand - top).normalized().dot(cu))
        top += cu * 0.055 * rise + (hand - top).normalized() * 0.022
        elbow, wrist = bend(top, hand, UPPER_ARM, FOREARM, V(pole))
        arms[side] = (top, elbow, wrist)
    legs = {}
    for side, sign, ankle, pole in (('l', -1, p.foot_l, p.knee_l), ('r', 1, p.foot_r, p.knee_r)):
        hip = P - pu * 0.045 + pr * (0.092 * sign)
        knee, ankle = bend(hip, V(ankle), THIGH, SHIN, V(pole))
        legs[side] = (hip, knee, ankle)

    # ---- shirt: the trunk, hanging a little loose, and short sleeves
    mid = (P + pu * 0.165)
    mr, mf = (pr + cr).normalized(), (pf + cf).normalized()
    trunk = [
        (P - pu * 0.045, pr, pf, 0.180, 0.150, 2.5),
        (P + pu * 0.03, pr, pf, 0.180, 0.150, 2.5),
        (mid - pu * 0.03, mr, mf, 0.170 * s, 0.143 * s, 2.4),
        (C - cu * 0.07, cr, cf, 0.176 * s, 0.143 * s, 2.4),
        (C + cu * 0.03, cr, cf, 0.188 * s, 0.146 * s, 2.3),
        (C + cu * 0.11, cr, cf, 0.184 * s, 0.126 * s, 2.2),
        (C + cu * 0.165, cr, cf - cu * 0.1, 0.136 * s, 0.092, 2.0),
        (C + cu * 0.200, cr, cf, 0.078, 0.072, 2.0),
    ]
    body = loft([ring(c, u, v, a, d, e, 28) for c, u, v, a, d, e in trunk])
    sleeves = []
    for side, sign in (('l', -1), ('r', 1)):
        top, elbow, _ = arms[side]
        inner = C + cu * 0.092 + cr * (0.085 * sign)
        sleeves.append(tube([(inner, 0.078, 0.082), (top, 0.069, 0.071), (top.lerp(elbow, 0.45), 0.064, 0.064), (top.lerp(elbow, 0.86), 0.063, 0.063)], cf))

    def shirt_paint(co, no):
        """White piping: side panels, sleeve ends and collar. Red is how much of the team's colour goes on; green and
        blue are where on the print (name and number on the back, logo on the front) this point of the cloth is."""
        rel = co - np.array(C)
        x, y, z = rel @ np.array(cr), rel @ np.array(cf), rel @ np.array(cu)
        near_arm = np.minimum(along(co, *arms['l'][:2])[1], along(co, *arms['r'][:2])[1])
        panel = step(0.030, 0.018, np.abs(y + 0.012)) * step(0.10, 0.13, np.abs(x)) * step(0.05, 0.02, z) * step(0.080, 0.095, near_arm)
        cuffs = sum(step(0.80, 0.84, t) * step(0.11, 0.09, d) for t, d in (along(co, a[0], a[1]) for a in arms.values()))
        team = 1 - np.clip(panel + cuffs + step(0.186, 0.194, z) * step(0.09, 0.08, np.abs(x)), 0, 1)
        back = y < 0
        u = np.where(back, 0.5 + x / 0.36, 0.5 - x / 0.36)
        v = np.where(back, 0.5 + 0.5 * np.clip((z + 0.27) / 0.42, 0, 1), 0.5 * np.clip((z + 0.27) / 0.42, 0, 1))
        u[(near_arm < 0.07) | (np.abs(y) < 0.03) | (z > 0.115)] = 0  # no print on sleeves, sides and shoulders
        return np.stack([team, u, v], 1)

    spine = [(P, mid + UP * 0.001, cr, 0.9), (mid, C, cr, 0.8), (C, neck, cr, 0.45)]
    b.add('shirt', [body, *sleeves], 'coat' if kit.official else 'shirt', melt=0.0095, relax=3,
          shape=creases(spine + [(a[0], a[1], cf, 0.75) for a in arms.values()], 0.0105, 3), paint=shirt_paint)

    # ---- trousers
    cloth = [loft([ring(P + pu * z, pr, pf, a, d, 2.4, 24) for z, a, d in ((-0.12, 0.10, 0.085), (-0.07, 0.158, 0.118), (0.0, 0.168, 0.124), (0.06, 0.158, 0.118))])]
    bones = [(P - pu * 0.1, P + pu * 0.1, pr, 0.6)]
    for side, sign in (('l', -1), ('r', 1)):
        hip, knee, ankle = legs[side]
        front = V(p.knee_l if side == 'l' else p.knee_r)
        w = 0.060 if kit.batting else 0.072
        cloth.append(tube([(hip + pu * 0.02, 0.092, 0.098), (hip.lerp(knee, 0.45), 0.084, 0.088), (knee, 0.066, 0.068), (knee.lerp(ankle, 0.4), w + 0.004, w + 0.008), (knee.lerp(ankle, 0.93), w, w)], front))
        bones += [(hip, knee, front, 1.0), (knee, ankle, front, 0.45 if kit.batting else 1.0)]
    b.add('trousers', cloth, 'slacks' if kit.official else 'trousers', melt=0.0095, relax=3, shape=creases(bones, 0.0115, 8), paint=lambda co, no: np.stack([np.ones(len(co)), co[:, 0] * 0, co[:, 0] * 0], 1))

    # ---- skin: forearms, neck, and everything of the head that shows
    skin = [tube([(neck - cu * 0.06, 0.060, 0.062), (neck + cu * 0.02, 0.057, 0.060), (head - hu * 0.03 - hf * 0.012, 0.056, 0.062)], hr)]
    for side in 'lr':
        top, elbow, wrist = arms[side]
        skin.append(tube([(top.lerp(elbow, 0.55), 0.045, 0.047), (elbow, 0.041, 0.043), (elbow.lerp(wrist, 0.3), 0.044, 0.042), (elbow.lerp(wrist, 0.75), 0.032, 0.029), (wrist, 0.029, 0.023)], cf))
        if not kit.batting:  # a fist
            d = (wrist - elbow).normalized()
            skin.append(ball(wrist + d * 0.055, d.orthogonal().normalized(), d.cross(d.orthogonal()).normalized(), d, 0.040, 0.034, 0.058, 12, 8))
    skin += [ball(head + hu * 0.022 - hf * 0.006, hr, hf, hu, 0.077, 0.096, 0.098), ball(head - hu * 0.045 + hf * 0.026, hr, hf, hu, 0.058, 0.064, 0.072)]
    if not kit.batting:
        skin += [ball(head - hu * 0.012 + hf * 0.098, hr, hf, hu, 0.013, 0.018, 0.024, 10, 6)] + [ball(head - hu * 0.005 + hr * (0.078 * k), hr, hf, hu, 0.010, 0.020, 0.030, 10, 6) for k in (-1, 1)]
    b.add('skin', skin, kit.skin, melt=0.0075, relax=4)

    if kit.ball:
        _, elbow, wrist = arms['r']
        b.add('ball', [ball(wrist + (wrist - elbow).normalized() * 0.125, cr, cf, cu, 0.036, 0.036, 0.036)], 'ball')
    shoes(b, p, legs, pr)
    if kit.batting:
        pads(b, p, legs)
        gloves_and_bat(b, p, arms, bat_d)
        helmet(b, head, hr, hf, hu)
    elif kit.official:
        hat(b, head, hr, hf, hu)
    else:
        cap(b, head, hr, hf, hu)
    return dict(arms=arms, legs=legs, head=head, chest=C, pelvis=P)


def shoes(b, p, legs, pr):
    upper, sole = [], []
    for side, (yaw, lift) in (('l', p.toe_l), ('r', p.toe_r)):
        ankle = legs[side][2]
        r, f, u = frame(yaw, lift)
        base = ankle - u * 0.088
        upper.append(tube([(base + u * 0.052 - f * 0.055, 0.036, 0.040), (base + u * 0.056, 0.042, 0.046), (base + u * 0.044 + f * 0.09, 0.046, 0.036), (base + u * 0.030 + f * 0.168, 0.043, 0.022), (base + u * 0.026 + f * 0.205, 0.028, 0.014)], r))
        upper.append(tube([(base + u * 0.055 - f * 0.018, 0.040, 0.050), (ankle + u * 0.02, 0.036, 0.040)], r))
        sole.append(loft([[base + u * z + r * x + f * y for x, y in SOLE] for z in (0.004, 0.017)]))
    b.add('shoes', upper, 'shoe', melt=0.007, relax=3)
    b.add('soles', sole, 'sole')


SOLE = [(0.026, -0.080), (0.036, -0.05), (0.034, 0.02), (0.046, 0.10), (0.042, 0.160), (0.026, 0.198), (0.0, 0.210), (-0.026, 0.198), (-0.042, 0.160), (-0.046, 0.10), (-0.034, 0.02), (-0.036, -0.05), (-0.026, -0.080), (0.0, -0.090)]


def pads(b, p, legs):
    shell, strap = [], []
    for side, pole in (('l', p.knee_l), ('r', p.knee_r)):
        hip, knee, ankle = legs[side]
        shin = (knee - ankle).normalized()
        thigh = (hip - knee).normalized()
        front = V(pole)
        front = (front - shin * front.dot(shin)).normalized()
        across = shin.cross(front)
        upper = (thigh * 0.55 + shin * 0.45).normalized()
        at = lambda k, out: ankle + shin * k + front * out
        L = (knee - ankle).length
        rings = []
        for c, half, deep, up in (
            (at(-0.045, 0.050), 0.082, 0.058, shin), (at(-0.02, 0.046), 0.092, 0.070, shin), (at(0.10, 0.034), 0.096, 0.082, shin), (at(0.24, 0.030), 0.102, 0.090, shin),
            (at(L - 0.09, 0.028), 0.106, 0.092, shin), (at(L - 0.055, 0.040), 0.110, 0.094, shin), (at(L, 0.034), 0.110, 0.098, shin), (at(L + 0.045, 0.044), 0.112, 0.092, upper),
            (knee + upper * 0.075 + front * 0.042, 0.108, 0.084, upper), (knee + upper * 0.16 + front * 0.052, 0.104, 0.070, upper), (knee + upper * 0.205 + front * 0.056, 0.088, 0.056, upper),
        ):
            # seven upright ribs over the front half; open and flat behind the calf
            pts = []
            for i in range(44):
                t = math.tau * i / 44
                x, y = math.cos(t), math.sin(t)
                rib = 0.0045 * abs(math.cos(t * 7)) if y > -0.1 else 0.0
                y = y if y > 0 else y * 0.62
                pts.append(c + across * (math.copysign(abs(x) ** 0.78, x) * (half + rib)) + front * (y * (deep + rib)))
            rings.append(pts)
        shell.append(loft(rings))
        for k in (0.085, 0.20, L - 0.05):
            band = []
            for z, g in ((-0.013, -0.006), (-0.010, 0.002), (0.010, 0.002), (0.013, -0.006)):
                c = ankle + shin * (k + z)
                band.append([c + across * (math.cos(t) * (0.066 + g)) + front * (math.sin(t) * ((0.090 if math.sin(t) > 0 else 0.069) + g)) for t in (math.tau * i / 28 for i in range(28))])
            strap.append(loft(band))
    b.add('pads', shell, 'pad', melt=0.0055, relax=1)
    b.add('straps', strap, 'strap')


def gloves_and_bat(b, p, arms, d):
    top = V(p.grip)
    face = V(p.face)
    face = (face - d * face.dot(d)).normalized()
    across = d.cross(face)
    glove, roll = [], []
    for side, at in (('l', 0.055), ('r', 0.165)):
        _, elbow, wrist = arms[side]
        c = top + d * at
        out = wrist - c
        out = (out - d * out.dot(d)).normalized()  # from the handle to the back of the hand
        lat = d.cross(out)
        glove.append(tube([(wrist - (wrist - elbow).normalized() * -0.052, 0.036, 0.036), (wrist, 0.043, 0.041), (c + out * 0.052, 0.050, 0.038), (c + out * 0.022, 0.048, 0.034)], d))
        glove.append(loft([ring(c + d * z, lat, out, a, a * 0.96, 2.4, 18) for z, a in ((-0.052, 0.026), (-0.046, 0.038), (0.046, 0.038), (0.052, 0.026))]))
        for k in range(4):  # padded fingers wrapped round the handle
            z = c + d * (-0.036 + 0.024 * k)
            pts = [(z + lat * (math.cos(a) * 0.043) + out * (math.sin(a) * 0.041), 0.0125, 0.0125) for a in (math.radians(g) for g in range(-215, 36, 25))]
            roll.append(tube(pts, d, steps=2, n=10))
        roll.append(tube([(c + out * 0.045 - d * 0.03 + lat * 0.02, 0.016, 0.016), (c + lat * 0.045 - d * 0.045, 0.016, 0.016), (c + lat * 0.012 - out * 0.040 - d * 0.052, 0.014, 0.014)], d, n=10))
    b.add('gloves', glove, 'glove', melt=0.006, relax=2)
    b.add('fingers', roll, 'finger')

    b.add('grip', [loft([ring(top + d * z, across, face, r * 0.95, r * 1.08, n=16) for z, r in ((-0.012, 0.012), (-0.008, 0.019), (0.006, 0.019), (0.012, 0.0165), *((0.012 + 0.022 * i + k, 0.0165 + 0.0012 * (k > 0)) for i in range(12) for k in (0.004, 0.018)), (0.285, 0.0165))])], 'grip')
    blade = []
    for z, w, front, back in ((0.262, 0.016, 0.014, 0.014), (0.285, 0.024, 0.016, 0.018), (0.305, 0.045, 0.017, 0.022), (0.322, 0.0530, 0.017, 0.026), (0.42, 0.0540, 0.017, 0.032), (0.60, 0.0540, 0.017, 0.043), (0.72, 0.0540, 0.017, 0.044), (0.80, 0.0540, 0.016, 0.030), (0.835, 0.052, 0.015, 0.022), (0.852, 0.044, 0.012, 0.016)):
        c = top + d * z
        edge = min(0.020, back)
        prof = [(-1, front * 0.55), (-0.88, front), (0, front * 1.12), (0.88, front), (1, front * 0.55), (1, -edge * 0.75), (0.86, -edge), (0.30, -back * 0.90), (0, -back), (-0.30, -back * 0.90), (-0.86, -edge), (-1, -edge * 0.75)]
        blade.append([c + across * (x * w) + face * y for x, y in prof])

    def sticker(co, no):
        z = (co - np.array(top)) @ np.array(d)
        flat = np.abs(no @ np.array(face)) > 0.35
        return np.stack([((z > 0.36) & (z < 0.56) & flat).astype(float), ((z > 0.392) & (z < 0.528) & flat).astype(float), z * 0], 1)

    ob = b.add('blade', [loft([r for a, c in zip(blade, blade[1:]) for r in ([a] + [[q.lerp(w, k / 5) for q, w in zip(a, c)] for k in range(1, 5)])] + [blade[-1]])], 'willow', paint=sticker)
    m = ob.modifiers.new('edges', 'BEVEL')
    m.width, m.segments, m.limit_method = 0.004, 2, 'ANGLE'


def helmet(b, head, r, f, u):
    c = head + u * 0.030 - f * 0.004
    shell = []
    for k in range(15):  # rings from the crown down; the back comes lower than the front
        t = math.pi * 0.5 * k / 14
        z, rad = math.cos(t) * 0.128, max(0.03, math.sin(t))
        shell.append(ring(c + u * z, r, f, 0.108 * rad, 0.134 * rad, 2.15, 32))
    lower = []
    for z in (-0.02, -0.045, -0.075, -0.095):
        lower.append([c + r * (math.cos(t) * (0.108 + z * 0.10)) + f * (math.sin(t) * (0.134 + z * 0.16)) + u * (z if math.sin(t) < -0.05 else max(z, -0.02 - 0.03 * max(0, 0.45 - math.sin(t)))) for t in (math.tau * i / 32 for i in range(32))])

    def panels(co, no):
        rel = co - np.array(c)
        x, z = rel @ np.array(r), rel @ np.array(u)
        stripe = (np.abs(x) < 0.011) & (z > 0.02)
        return np.stack([1.0 - stripe, x * 0, x * 0], 1)

    b.add('helmet', [loft(shell + lower)], 'helmet', paint=panels)
    peak = []
    for reach, drop, thick in ((0.112, 0.006, 0.010), (0.150, 0.000, 0.007), (0.188, -0.012, 0.005)):
        w = 0.100 - (reach - 0.112) * 0.35
        line = [(math.sin(a) * w, reach * (0.62 + 0.38 * math.cos(a))) for a in (math.radians(g) for g in range(-80, 81, 10))]
        peak.append([c + r * x + f * y + u * (drop + thick) for x, y in line] + [c + r * x + f * y + u * (drop - thick) for x, y in line[::-1]])
    b.add('peak', [loft(peak)], 'helmet', paint=lambda co, no: np.ones((len(co), 1)) * np.array([[1.0, 0, 0]]))
    bars = []
    for z, out in ((-0.040, 0.168), (-0.068, 0.166), (-0.096, 0.158), (-0.122, 0.146)):
        pts = [(c + r * (math.sin(a) * 0.112) + f * (0.02 + math.cos(a) * (out - 0.02)) + u * z, 0.0028, 0.0028) for a in (math.radians(g) for g in range(-90, 91, 15))]
        bars.append(tube(pts, u, n=8, steps=2, cap=False))
    for x in (-0.106, -0.045, 0.045, 0.106):
        a = math.asin(max(-1, min(1, x / 0.112)))
        bars.append(tube([(c + r * x + f * (0.02 + math.cos(a) * (o - 0.02)) + u * z, 0.0028, 0.0028) for z, o in ((-0.02, 0.166), (-0.07, 0.166), (-0.122, 0.146))], f, n=8, steps=2, cap=False))
    b.add('grille', bars, 'steel')


def cap(b, head, r, f, u):
    """Short dark hair."""
    c = head + u * 0.040 - f * 0.020
    b.add('hair', [ball(c, r, f, u, 0.083, 0.098, 0.096, 22, 14), ball(c - f * 0.045 - u * 0.035, r, f, u, 0.070, 0.058, 0.070)], 'hair', melt=0.007, relax=2)


def hat(b, head, r, f, u):
    c = head + u * 0.070
    b.add('hat', [loft([ring(c + u * z, r, f, a, a * 1.12, n=32) for z, a in ((-0.012, 0.160), (-0.004, 0.168), (0.004, 0.160), (0.010, 0.094), (0.070, 0.088), (0.092, 0.070), (0.098, 0.03))])], 'hat')
    b.add('hat band', [loft([ring(c + u * z, r, f, a, a * 1.12, n=32) for z, a in ((0.010, 0.090), (0.012, 0.0965), (0.034, 0.0945), (0.036, 0.088))])], 'strap')
