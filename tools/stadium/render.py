"""
Builds the night stadium behind the landing page and renders it with Blender's Cycles.

  python -m venv blender && blender/Scripts/pip install "bpy==4.5.*" pillow     (Python 3.11)
  python tools/stadium/render.py <shot> <out.png> [scale] [samples]

Shots: hero (16:9) and phone (9:16), seen from behind the stumps; *-boards, only the LED boards lit;
*-zing, only the stumps lit; pitch, straight down.

Units are metres. The near stumps are at the origin, the pitch runs away from the camera along +y, z is up.
CAMERAS is repeated in web/src/lib/stadium.ts, which uses it to draw the live ball in the same perspective.
"""
import math, os, random, sys, tempfile
import bpy
from mathutils import Vector
from PIL import Image, ImageDraw, ImageFont

# f: focal length as a share of the image width. vx, vy: where the pitch vanishes, as a share of width and height.
CAMERAS = {
    'hero': dict(size=(2240, 1260), y=-4.6, z=0.95, f=0.695, vx=0.62, vy=0.56),
    'phone': dict(size=(900, 1600), y=-4.6, z=0.95, f=1.15, vx=0.5, vy=0.68),
}
STUMP_H, STUMP_R, STUMP_X, PITCH_LEN = 0.711, 0.019, 0.0953, 20.12
CENTRE, RX, RY = Vector((0, PITCH_LEN / 2, 0)), 66, 70  # boundary: an ellipse around the middle of the pitch

shot, out = sys.argv[1], os.path.abspath(sys.argv[2])
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 1
samples = int(sys.argv[4]) if len(sys.argv) > 4 else 128
view, _, only = shot.partition('-')
random.seed(11)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
root = scene.collection


# ------------------------------------------------------------------ helpers
def mesh(name, verts, faces, mat, uvs=None, smooth=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    if uvs:
        layer = me.uv_layers.new()
        for loop in me.loops:
            layer.data[loop.index].uv = uvs[loop.vertex_index]
    if smooth:
        me.shade_smooth()
    me.materials.append(mat)
    return me


def add(name, data, at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    ob = bpy.data.objects.new(name, data)
    ob.location, ob.rotation_euler, ob.scale = at, rot, scale
    root.objects.link(ob)
    return ob


def box(name, size, at, mat, rot=(0, 0, 0)):
    x, y, z = (s / 2 for s in size)
    v = [(i, j, k) for i in (-x, x) for j in (-y, y) for k in (-z, z)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return add(name, mesh(name, v, f, mat), at, rot)


def lathe(name, profile, mat, n=32, smooth=True):
    """Spin (radius, z) points around the z axis."""
    v = [(r * math.cos(a), r * math.sin(a), z) for r, z in profile for a in (2 * math.pi * i / n for i in range(n))]
    f = [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for k in range(len(profile) - 1) for i in range(n)]
    f += [tuple(range(n))[::-1], tuple((len(profile) - 1) * n + i for i in range(n))]
    return mesh(name, v, f, mat, smooth=smooth)


def on_ring(a, out_by, z=0.0):
    """A point `out_by` metres outside the boundary rope, at angle a."""
    return CENTRE + Vector(((RX + out_by) * math.cos(a), (RY + out_by) * math.sin(a), z))


def ring(name, profile, mat, n=240, uv_len=None):
    """Sweep (metres outside the rope, height) points round the whole ground."""
    pts, uvs, dist = [], [], 0
    for i in range(n + 1):
        a = 2 * math.pi * i / n
        if i:
            dist += (on_ring(a, 0) - on_ring(a - 2 * math.pi / n, 0)).length
        for k, (d, z) in enumerate(profile):
            pts.append(on_ring(a, d, z))
            uvs.append((-dist / (uv_len or 1), k / (len(profile) - 1)))
    m = len(profile)
    faces = [(i * m + k, (i + 1) * m + k, (i + 1) * m + k + 1, i * m + k + 1) for i in range(n) for k in range(m - 1)]
    return add(name, mesh(name, pts, faces, mat, uvs))


class Mat:
    """Thin wrapper: Mat('x').node('ShaderNodeTexNoise', Scale=5) with links given as (node, 'Output')."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.tree = self.mat.node_tree
        self.bsdf = self.tree.nodes['Principled BSDF']

    def node(self, kind, _set=None, **inputs):
        n = self.tree.nodes.new(kind)
        for k, v in (_set or {}).items():
            setattr(n, k, v)
        self.wire(n, inputs)
        return n

    def wire(self, n, inputs):
        for k, v in inputs.items():
            sock = n.inputs[int(k[1:])] if k[0] == '_' else n.inputs[k.replace('_', ' ')]
            if isinstance(v, tuple) and hasattr(v[0], 'outputs'):
                self.tree.links.new(v[0].outputs[v[1]], sock)
            else:
                sock.default_value = v

    def math(self, op, a, b=0.0, c=0.0):
        return self.node('ShaderNodeMath', {'operation': op}, _0=a, _1=b, _2=c), 0

    def ramp(self, fac, stops, constant=False):
        n = self.node('ShaderNodeValToRGB', Fac=fac)
        e = n.color_ramp.elements
        n.color_ramp.interpolation = 'CONSTANT' if constant else 'LINEAR'
        while len(e) < len(stops):
            e.new(0.5)
        for el, (p, c) in zip(e, stops):
            el.position, el.color = p, (*c, 1) if len(c) == 3 else c
        return n, 0

    def mix(self, fac, a, b, blend='MIX'):
        n = self.node('ShaderNodeMix', {'data_type': 'RGBA', 'blend_type': blend})
        for sock, v in ((n.inputs[0], fac), (n.inputs[6], a), (n.inputs[7], b)):
            if isinstance(v, tuple) and hasattr(v[0], 'outputs'):
                self.tree.links.new(v[0].outputs[v[1]], sock)
            else:
                sock.default_value = (*v, 1) if isinstance(v, tuple) and len(v) == 3 else v
        return n, 2

    def out(self, **inputs):
        self.wire(self.bsdf, inputs)
        return self.mat


def plain(name, colour, rough=0.6, metal=0.0):
    return Mat(name).out(Base_Color=(*colour, 1), Roughness=rough, Metallic=metal)


def glowing(name, colour, strength):
    return Mat(name).out(Base_Color=(0, 0, 0, 1), Emission_Color=(*colour, 1), Emission_Strength=strength)


lit = not only  # the -boards and -zing shots leave every other light off


# ------------------------------------------------------------------ grass
def grass(name, blade):
    m = Mat(name)
    p = m.node('ShaderNodeNewGeometry'), 'Position'
    xyz = m.node('ShaderNodeSeparateXYZ', Vector=p)
    wobble = m.node('ShaderNodeTexNoise', Vector=p, Scale=0.35, Detail=2)
    # mower strips 4.4 m wide, up and down the ground and across it: light where the blades lean away
    along = m.math('SINE', m.math('MULTIPLY_ADD', (xyz, 0), math.pi / 4.4, m.math('MULTIPLY', (wobble, 0), 0.35)))
    across = m.math('SINE', m.math('MULTIPLY_ADD', (xyz, 1), math.pi / 7.0, 0.9))
    check = m.math('MULTIPLY', m.math('MULTIPLY', along, 6), m.math('MULTIPLY', across, 6))
    strip = m.math('MULTIPLY_ADD', m.math('MINIMUM', m.math('MAXIMUM', check, -1), 1), 0.5, 0.5)
    patchy = m.node('ShaderNodeTexNoise', Vector=p, Scale=1.7, Detail=8, Roughness=0.7)
    fine = m.node('ShaderNodeTexNoise', Vector=p, Scale=55, Detail=6, Roughness=0.8)
    lo, hi = ((0.026, 0.082, 0.012), (0.066, 0.165, 0.026)) if not blade else ((0.036, 0.112, 0.016), (0.096, 0.225, 0.036))
    col = m.mix(strip, lo, hi)
    col = m.mix(m.ramp((patchy, 0), [(0.35, (0, 0, 0)), (0.75, (0.5, 0.5, 0.5))]), col, (0.115, 0.165, 0.040))
    if not blade:
        col = m.mix(0.55, col, m.ramp((fine, 0), [(0.3, (0.25, 0.25, 0.25)), (0.7, (0.85, 0.85, 0.85))]), 'OVERLAY')
        bump = m.node('ShaderNodeBump', Strength=0.6, Distance=0.02, Height=(fine, 0))
        return m.out(Base_Color=col, Roughness=1.0, Specular_IOR_Level=0.0, Normal=(bump, 0))
    rand = m.node('ShaderNodeObjectInfo')
    col = m.mix(m.math('MULTIPLY', (rand, 'Random'), 0.25), col, (0.12, 0.19, 0.05))
    return m.out(Base_Color=col, Roughness=0.55, Specular_IOR_Level=0.25)


GROUND_R = 1.35
n = 160
v = [CENTRE + Vector((RX * GROUND_R * math.cos(2 * math.pi * i / n), RY * GROUND_R * math.sin(2 * math.pi * i / n), 0)) for i in range(n)]
add('field', mesh('field', v, [tuple(range(n))], grass('field', False)))


def grass_patch(k, size=0.5, blades=4200):
    verts, faces = [], []
    for _ in range(blades):
        x, y, a = random.uniform(0, size), random.uniform(0, size), random.uniform(0, math.tau)
        h, w, lean = random.uniform(0.012, 0.027), random.uniform(0.0012, 0.0021), random.uniform(0, 0.012)
        c, s = math.cos(a), math.sin(a)
        i = len(verts)
        verts += [(x - w * c, y - w * s, 0), (x + w * c, y + w * s, 0), (x - s * lean * 0.4 + w * 0.7 * c, y + c * lean * 0.4 + w * 0.7 * s, h * 0.6), (x - s * lean, y + c * lean, h)]
        faces += [(i, i + 1, i + 2), (i, i + 2, i + 3)]
    return mesh(f'patch{k}', verts, faces, blade_mat)


# ------------------------------------------------------------------ pitch, creases, stumps
PITCH_W = 3.05


def pitch_mat():
    m = Mat('pitch')
    p = m.node('ShaderNodeNewGeometry'), 'Position'
    xyz = m.node('ShaderNodeSeparateXYZ', Vector=p)
    big = m.node('ShaderNodeTexNoise', Vector=p, Scale=1.3, Detail=6, Roughness=0.62)
    grain = m.node('ShaderNodeTexNoise', Vector=p, Scale=85, Detail=5, Roughness=0.75)
    stretch = m.node('ShaderNodeMapping', Vector=p, Scale=(5.5, 0.55, 1))
    roller = m.node('ShaderNodeTexNoise', Vector=(stretch, 0), Scale=1.0, Detail=5)
    warp = m.node('ShaderNodeTexNoise', Vector=p, Scale=5, Detail=3)
    bent = m.node('ShaderNodeVectorMath', {'operation': 'MULTIPLY_ADD'}, _0=(warp, 1), _1=(0.12, 0.12, 0), _2=p)
    cells = m.node('ShaderNodeTexVoronoi', {'feature': 'DISTANCE_TO_EDGE'}, Vector=(bent, 0), Scale=4.2)
    crack = m.ramp((cells, 0), [(0.0, (1, 1, 1)), (0.016, (0, 0, 0))])
    crack = m.math('MULTIPLY', crack, m.ramp((big, 0), [(0.42, (0, 0, 0)), (0.62, (0.75, 0.75, 0.75))]))
    col = m.mix((big, 0), (0.300, 0.215, 0.118), (0.500, 0.385, 0.225))
    col = m.mix(m.ramp((roller, 0), [(0.35, (0, 0, 0)), (0.7, (0.55, 0.55, 0.55))]), col, (0.560, 0.450, 0.285))
    col = m.mix(0.35, col, m.ramp((grain, 0), [(0.3, (0.2, 0.2, 0.2)), (0.7, (0.8, 0.8, 0.8))]), 'OVERLAY')
    # what is left of the grass, thicker towards the sides
    side = m.math('POWER', m.math('DIVIDE', m.math('ABSOLUTE', (xyz, 0)), PITCH_W / 2), 5)
    green = m.math('MULTIPLY', m.math('ADD', side, 0.10), m.ramp((grain, 0), [(0.42, (0, 0, 0)), (0.62, (1, 1, 1))]))
    col = m.mix(m.math('MINIMUM', green, 0.8), col, (0.115, 0.165, 0.045))
    # scuffed footholds just in front of each popping crease
    for y0 in (0.75, PITCH_LEN - 0.75):
        d = m.math('ABSOLUTE', m.math('SUBTRACT', (xyz, 1), y0))
        scuff = m.math('MULTIPLY', m.math('MAXIMUM', m.math('SUBTRACT', 1, m.math('DIVIDE', d, 0.95)), 0), m.ramp((warp, 0), [(0.45, (0, 0, 0)), (0.65, (1, 1, 1))]))
        col = m.mix(m.math('MULTIPLY', scuff, 0.7), col, (0.185, 0.125, 0.066))
    col = m.mix(crack, col, (0.075, 0.048, 0.026))
    height = m.math('SUBTRACT', m.math('MULTIPLY', (grain, 0), 0.35), m.math('MULTIPLY', crack, 1.0))
    bump = m.node('ShaderNodeBump', Strength=0.55, Distance=0.006, Height=height)
    return m.out(Base_Color=col, Roughness=0.72, Normal=(bump, 0))


def slab(name, x0, x1, y0, y1, z, mat):
    add(name, mesh(name, [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [(0, 1, 2, 3)], mat))


slab('pitch', -PITCH_W / 2, PITCH_W / 2, -3.4, PITCH_LEN + 2.6, 0.006, pitch_mat())

paint = Mat('paint')
wear = paint.node('ShaderNodeTexNoise', Vector=(paint.node('ShaderNodeNewGeometry'), 'Position'), Scale=38, Detail=5, Roughness=0.7)
paint.out(Base_Color=paint.mix(paint.ramp((wear, 0), [(0.36, (1, 1, 1)), (0.47, (0, 0, 0))]), (0.80, 0.80, 0.77), (0.46, 0.38, 0.26)), Roughness=0.8)
for end, d in ((0, 1), (PITCH_LEN, -1)):
    slab('bowling crease', -1.32, 1.32, end - 0.025, end + 0.025, 0.009, paint.mat)
    y = end + d * 1.22
    slab('popping crease', -1.83, 1.83, y - 0.025, y + 0.025, 0.0095, paint.mat)
    for x in (-1.32, 1.32):
        a, b = sorted((end - d * 1.22, y))
        slab('return crease', x - 0.025, x + 0.025, a, b, 0.0085, paint.mat)

if only == 'zing':
    wood = band = glowing('zing', (1.0, 0.045, 0.03), 9)
else:
    w = Mat('wood')
    grain = w.node('ShaderNodeTexNoise', Vector=(w.node('ShaderNodeMapping', Vector=(w.node('ShaderNodeTexCoord'), 'Object'), Scale=(60, 60, 3)), 0), Scale=1.5, Detail=6)
    wood = w.out(Base_Color=w.mix((grain, 0), (0.42, 0.235, 0.095), (0.74, 0.50, 0.255)), Roughness=0.34, Coat_Weight=0.5, Coat_Roughness=0.15)
    band = plain('band', (0.02, 0.022, 0.024), 0.3)
r, h = STUMP_R, STUMP_H
stump = lathe('stump', [(r * 0.96, 0), (r, 0.02), (r, h - 0.022), (r * 0.93, h - 0.010), (r * 0.62, h - 0.002), (r * 0.45, h - 0.004)], wood)
collar = lathe('collar', [(r * 1.02, h - 0.105), (r * 1.02, h - 0.045)], band)
bail = lathe('bail', [(0.0045, -0.0545), (0.0050, -0.032), (0.0082, -0.026), (0.0092, 0), (0.0082, 0.026), (0.0050, 0.032), (0.0045, 0.0545)], wood)
for y in (0, PITCH_LEN):
    for x in (-STUMP_X, 0, STUMP_X):
        add('stump', stump, (x, y, 0))
        add('collar', collar, (x, y, 0))
    for x in (-STUMP_X / 2, STUMP_X / 2):
        add('bail', bail, (x, y, h + 0.005), (0, math.pi / 2, 0))


# ------------------------------------------------------------------ boundary rope and LED boards
ring('rope', [(-0.05, 0), (0.0, 0.17), (0.2, 0.17), (0.25, 0)], plain('rope', (0.78, 0.78, 0.74), 0.6), n=300)


def board_art():
    """The advertising loop. It only advertises what the app really does."""
    fonts = os.path.join(os.path.dirname(__file__), '../../node_modules/@fontsource-variable/big-shoulders-display/files')
    font = ImageFont.truetype(os.path.join(fonts, 'big-shoulders-display-latin-wght-normal.woff2'), 118)
    font.set_variation_by_axes([900])
    lime, ink, white = (198, 244, 70), (8, 14, 10), (240, 244, 240)
    texts = [('KRIKBUZZ LIVE', lime, ink), ('EVERY BALL. EVERY FAN.', ink, white), ('PREDICT THE OVER', (24, 92, 190), white), ('KRIKBUZZ LIVE', ink, lime), ('ASK THE MATCH', (196, 40, 44), white)]
    im = Image.new('RGB', (1000 * len(texts), 128))
    d = ImageDraw.Draw(im)
    for i, (t, bg, fg) in enumerate(texts):
        d.rectangle([i * 1000, 0, i * 1000 + 996, 128], fill=bg)
        d.text((i * 1000 + 498, 64), t, font=font, fill=fg, anchor='mm')
    path = os.path.join(tempfile.gettempdir(), 'krikbuzz-boards.png')
    im.save(path)
    return bpy.data.images.load(path)


if only == 'boards':
    led = ribbon = glowing('boards', (1, 1, 1), 5)
elif only:
    led = ribbon = plain('boards off', (0.01, 0.01, 0.01))
else:
    m = Mat('boards')
    tex = m.node('ShaderNodeTexImage')
    tex.image = board_art()
    led = m.out(Base_Color=(0, 0, 0, 1), Emission_Color=(tex, 0), Emission_Strength=1.5, Roughness=0.3)
    ribbon = glowing('ribbon', (0.55, 0.85, 0.12), 0.9)
ring('boards', [(3.2, 0.05), (3.45, 1.15)], led, uv_len=42)
ring('ribbon', [(19.9, 9.9), (19.9, 10.5)], ribbon)

# ------------------------------------------------------------------ stands
concrete = plain('concrete', (0.10, 0.105, 0.115), 0.85)
steel = plain('steel', (0.20, 0.21, 0.23), 0.45, 0.6)
dark = plain('dark', (0.012, 0.014, 0.018), 0.6)
LOWER = [(8.0 + i * 0.85, 2.3 + i * 0.42) for i in range(16)]
UPPER = [(20.6 + i * 0.85, 11.6 + i * 0.60) for i in range(13)]


def tier(name, rows, front):
    prof = [(rows[0][0], front)]
    for d, z in rows:
        prof += [(d, z), (d + 0.85, z)]
    ring(name, prof, concrete)


tier('lower tier', LOWER, 0)
tier('upper tier', UPPER, 9.6)
ring('concourse', [(21.8, 8.6), (21.8, 9.8), (20.0, 9.8), (20.0, 10.6), (20.6, 10.6)], dark)
ring('back wall', [(32.0, 18.8), (32.2, 24.6)], concrete)
ring('roof', [(32.6, 25.4), (17.5, 23.6), (17.5, 24.0), (32.6, 26.0)], steel)
if lit:
    ring('roof lights', [(19.0, 23.7), (19.35, 23.74)], glowing('roof lights', (1.0, 0.93, 0.82), 5))
    ring('suites', [(21.7, 8.7), (21.7, 9.5)], glowing('suites', (1.0, 0.74, 0.42), 0.55))
truss = mesh('truss', [(0, -0.12, 0), (0, 0.12, 0), (-15, -0.12, -1.9), (-15, 0.12, -1.9), (0, -0.12, 1.9), (0, 0.12, 1.9)], [(0, 1, 3, 2), (4, 5, 3, 2), (0, 2, 4), (1, 3, 5)], steel)
for i in range(72):
    a = math.tau * i / 72
    c = on_ring(a, 32.4, 25.0)
    add('truss', truss, c, (0, 0, math.atan2(c.y - CENTRE.y, c.x)))

# ------------------------------------------------------------------ crowd
shirt = Mat('shirt')
rnd = shirt.node('ShaderNodeObjectInfo'), 'Random'
SHIRTS = [(0.50, 0.50, 0.49), (0.05, 0.10, 0.24), (0.42, 0.21, 0.07), (0.035, 0.035, 0.04), (0.26, 0.06, 0.05), (0.08, 0.17, 0.33), (0.40, 0.32, 0.12), (0.11, 0.12, 0.14), (0.62, 0.62, 0.60), (0.09, 0.17, 0.13), (0.045, 0.07, 0.16), (0.22, 0.22, 0.24)]
shirt.out(Base_Color=shirt.ramp(rnd, [(i / len(SHIRTS), c) for i, c in enumerate(SHIRTS)], True), Roughness=0.85)
skin = Mat('skin')
pick = skin.math('FRACT', skin.math('MULTIPLY', (skin.node('ShaderNodeObjectInfo'), 'Random'), 37.7))
skin.out(Base_Color=skin.ramp(pick, [(0, (0.10, 0.050, 0.028)), (0.30, (0.21, 0.108, 0.058)), (0.6, (0.33, 0.185, 0.105)), (0.75, (0.02, 0.016, 0.014))], True), Roughness=0.6)


def blob(verts, faces, mats, mat, at, size, n=7, m=5, lean=0.0):
    i0 = len(verts)
    for j in range(m + 1):
        t = math.pi * j / m
        for i in range(n):
            a = math.tau * i / n
            z = math.cos(t) * size[2]
            verts.append((at[0] + math.sin(t) * math.cos(a) * size[0] + lean * z, at[1] + math.sin(t) * math.sin(a) * size[1], at[2] + z))
    for j in range(m):
        for i in range(n):
            faces.append((i0 + j * n + i, i0 + j * n + (i + 1) % n, i0 + (j + 1) * n + (i + 1) % n, i0 + (j + 1) * n + i))
            mats.append(mat)


def person(name, standing, arms_up):
    """Faces -x (towards the pitch once turned)."""
    v, f, k = [], [], []
    hip = 0.85 if standing else 0.45
    blob(v, f, k, 0, (0, 0, hip + 0.30), (0.13, 0.20, 0.34))
    blob(v, f, k, 1, (-0.03, 0, hip + 0.80), (0.095, 0.085, 0.125), 8, 6)
    if standing:
        blob(v, f, k, 0, (0, 0, 0.45), (0.11, 0.16, 0.48))
    else:
        blob(v, f, k, 0, (-0.25, 0, 0.45), (0.27, 0.18, 0.09))
    for s in (-1, 1):
        if arms_up:
            blob(v, f, k, 1, (-0.05, s * 0.27, hip + 0.88), (0.045, 0.045, 0.33), 5, 4)
        else:
            blob(v, f, k, 0, (-0.10, s * 0.25, hip + 0.28), (0.08, 0.06, 0.22), 5, 4, lean=-0.4)
    me = mesh(name, v, f, shirt.mat, smooth=True)
    me.materials.append(skin.mat)
    for poly, mi in zip(me.polygons, k):
        poly.material_index = mi
    return me


people = [person('seated', False, False)] * 7 + [person('standing', True, False)] * 2 + [person('cheering', True, True)] * 3
phone_light = mesh('phone', [(0, -0.05, 0), (0, 0.05, 0), (0, 0.05, 0.14), (0, -0.05, 0.14)], [(0, 1, 2, 3)], glowing('phone', (0.82, 0.9, 1.0), 7 if lit else 0))
if view != 'pitch' and only != 'zing':
    for rows, fill in ((LOWER, 0.95), (UPPER, 0.92)):
        for d, z in rows:
            length = math.tau * math.sqrt(((RX + d) ** 2 + (RY + d) ** 2) / 2)
            count = int(length / 0.56)
            for i in range(count):
                a = math.tau * i / count
                p = on_ring(a, d + 0.4, z)
                if p.y < 8 or (math.degrees(a) % 9) < 0.55 or random.random() > fill:
                    continue  # behind the camera, on the stairs, or an empty seat
                p += Vector((random.uniform(-0.06, 0.06), random.uniform(-0.06, 0.06), 0))
                turn = math.atan2(p.y - CENTRE.y, p.x)
                s = random.uniform(0.92, 1.08)
                add('fan', random.choice(people), p, (0, 0, turn + random.uniform(-0.3, 0.3)), (s, s, s))
                if random.random() < 0.012:
                    q = on_ring(a, d + 0.05, z + 1.05)
                    add('phone', phone_light, q, (0, 0, turn))

# ------------------------------------------------------------------ big screen (the page draws the live score on it), sight screen
SCREEN = dict(x=0.0 if view == 'phone' else 25.5, y=78.0, z0=12.2, w=26.0, h=11.6)
s = SCREEN
box('screen frame', (s['w'] + 1.4, 1.6, s['h'] + 1.4), (s['x'], s['y'] + 0.85, s['z0'] + s['h'] / 2), dark)
box('screen face', (s['w'], 0.05, s['h']), (s['x'], s['y'], s['z0'] + s['h'] / 2), plain('screen', (0.006, 0.008, 0.010), 0.25))
for x in (-9, 9):
    box('screen leg', (0.9, 0.9, s['z0']), (s['x'] + x, s['y'] + 1.4, s['z0'] / 2), steel)
box('sight screen', (11, 0.3, 4.6), (0, CENTRE.y + RY + 5.2, 2.6), dark)

# ------------------------------------------------------------------ floodlights and sky
lamp = glowing('lamp', (1.0, 0.985, 0.95), 40)
lamp_disc = mesh('lamp', [(0.40 * math.cos(math.tau * i / 14), 0, 0.40 * math.sin(math.tau * i / 14)) for i in range(14)], [tuple(range(14))], lamp)
TOWERS = [(-92, 112), (-36, 128), (64, 118), (104, 40), (-108, 8), (70, -78), (-70, -78)]
for tx, ty in TOWERS:
    head = Vector((tx, ty, 43))
    aim = (Vector((0, 14, 0)) - head).normalized()
    rot = aim.to_track_quat('Y', 'Z')
    for z in range(0, 40, 4):
        for sx in (-1, 1):
            box('mast', (0.28, 0.28, 4), (tx + sx * (1.5 - z / 40), ty, z + 2), steel)
        box('mast', (3.2 - z / 20, 0.16, 0.16), (tx, ty, z + 4), steel)
    frame = box('lamp frame', (11.4, 0.4, 6.4), head - aim * 0.5, dark)
    frame.rotation_mode, frame.rotation_quaternion = 'QUATERNION', rot
    if not lit:
        continue
    for i in range(9):
        for k in range(5):
            ob = add('lamp', lamp_disc, head + rot @ Vector(((i - 4) * 1.18, 0, (k - 2) * 1.18)))
            ob.rotation_mode, ob.rotation_quaternion = 'QUATERNION', rot
            ob.visible_diffuse = ob.visible_glossy = False  # the area light below does the lighting, without fireflies
    L = bpy.data.lights.new('flood', 'AREA')
    L.shape, L.size, L.size_y, L.energy, L.color, L.spread = 'RECTANGLE', 10.6, 5.9, 21_000, (1.0, 0.975, 0.93), math.radians(140)
    ob = add('flood', L, head + aim * 0.6)
    ob.rotation_mode, ob.rotation_quaternion = 'QUATERNION', aim.to_track_quat('-Z', 'Y')
    ob.visible_camera = False

world = bpy.data.worlds.new('night')
scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes['Background']
if lit:
    # clear night: near black overhead, a little city light towards the horizon
    co, sep, rmp = (nt.nodes.new(k) for k in ('ShaderNodeTexCoord', 'ShaderNodeSeparateXYZ', 'ShaderNodeValToRGB'))
    nt.links.new(co.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs[2], rmp.inputs[0])
    e = rmp.color_ramp.elements
    e[0].position, e[0].color = 0.10, (0.030, 0.046, 0.074, 1)
    e[1].position, e[1].color = 0.55, (0.006, 0.010, 0.020, 1)
    nt.links.new(rmp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 1.0
else:
    bg.inputs[1].default_value = 0.0

# ------------------------------------------------------------------ camera
cam = bpy.data.cameras.new('camera')
eye = add('camera', cam)
scene.camera = eye
cam.sensor_fit, cam.sensor_width, cam.clip_end = 'HORIZONTAL', 36, 600
if view == 'pitch':
    W, H = 2000, 560
    cam.type, cam.ortho_scale = 'ORTHO', 25.0
    eye.location, eye.rotation_euler = (0, PITCH_LEN / 2, 20), (0, 0, math.pi / 2)
    near = (-4.2, 4.2, -3, 23.5)
else:
    c = CAMERAS[view]
    W, H = c['size']
    cam.lens = 36 * c['f']
    cam.shift_x, cam.shift_y = 0.5 - c['vx'], (c['vy'] - 0.5) * H / W
    eye.location, eye.rotation_euler = (0, c['y'], c['z']), (math.pi / 2, 0, 0)
    near = (-26, 16, -2.2, 34) if view == 'hero' else (-10, 10, -3, 34)

# real blades where the camera is close enough to see them
if only != 'boards':
    blade_mat = grass('blades', True)
    patches = [grass_patch(k) for k in range(5)]
    x = near[0]
    while x < near[1]:
        y = near[2]
        while y < near[3]:
            if x + 0.5 <= -PITCH_W / 2 + 0.05 or x >= PITCH_W / 2 - 0.05:
                k = random.randrange(4)
                add('grass', random.choice(patches), (x + (0.5 if k in (1, 2) else 0), y + (0.5 if k in (2, 3) else 0), 0), (0, 0, k * math.pi / 2))
            y += 0.5
        x += 0.5

# ------------------------------------------------------------------ render
r = scene.render
r.engine = 'CYCLES'
r.resolution_x, r.resolution_y = int(W * scale), int(H * scale)
r.threads_mode, r.threads = 'FIXED', 10  # leave the rest of the laptop usable
r.image_settings.file_format, r.image_settings.color_mode = 'PNG', 'RGB'
r.filepath = out
cy = scene.cycles
cy.samples, cy.use_adaptive_sampling, cy.adaptive_threshold = samples, True, 0.015
cy.use_denoising, cy.denoiser = True, 'OPENIMAGEDENOISE'
cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces, cy.sample_clamp_indirect = 5, 3, 2, 4
scene.view_settings.view_transform = 'AgX' if lit else 'Standard'
if lit:
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = 0.45
    # a small bloom on the lamps, the way a lens shows them
    scene.use_nodes = True
    ct = scene.node_tree
    glare = ct.nodes.new('CompositorNodeGlare')
    glare.glare_type = 'BLOOM'
    for k, val in {'Threshold': 6.0, 'Size': 0.18, 'Strength': 0.10}.items():
        glare.inputs[k].default_value = val
    ct.links.new(ct.nodes['Render Layers'].outputs[0], glare.inputs[0])
    ct.links.new(glare.outputs[0], ct.nodes['Composite'].inputs[0])
bpy.ops.render.render(write_still=True)
print('SCREEN', SCREEN)
