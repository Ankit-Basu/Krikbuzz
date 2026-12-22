"""What every shot of the stadium shares: where the cameras stand, the floodlights, the night sky and a few helpers."""
import math, os
import bpy
from mathutils import Vector

# f: focal length as a share of the image width. vx, vy: where the pitch vanishes, as a share of width and height.
CAMERAS = {
    'hero': dict(size=(2240, 1260), y=-4.6, z=0.95, f=0.695, vx=0.62, vy=0.56),
    'phone': dict(size=(900, 1600), y=-4.6, z=0.95, f=1.15, vx=0.5, vy=0.68),
}
STUMP_H, STUMP_R, STUMP_X, PITCH_LEN = 0.711, 0.019, 0.0953, 20.12
CENTRE, RX, RY = Vector((0, PITCH_LEN / 2, 0)), 66, 70  # boundary: an ellipse around the middle of the pitch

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


# ------------------------------------------------------------------ floodlights and sky
def floodlights(steel=None, dark=None, lit=True):
    """Seven towers. The light comes from one area light on each; without `steel` there is only that, and nothing to see."""
    lamp = glowing('lamp', (1.0, 0.985, 0.95), 40)
    lamp_disc = mesh('lamp', [(0.40 * math.cos(math.tau * i / 14), 0, 0.40 * math.sin(math.tau * i / 14)) for i in range(14)], [tuple(range(14))], lamp)
    TOWERS = [(-92, 112), (-36, 128), (64, 118), (104, 40), (-108, 8), (70, -78), (-70, -78)]
    for tx, ty in TOWERS:
        head = Vector((tx, ty, 43))
        aim = (Vector((0, 14, 0)) - head).normalized()
        rot = aim.to_track_quat('Y', 'Z')
        if steel:
            for z in range(0, 40, 4):
                for sx in (-1, 1):
                    box('mast', (0.28, 0.28, 4), (tx + sx * (1.5 - z / 40), ty, z + 2), steel)
                box('mast', (3.2 - z / 20, 0.16, 0.16), (tx, ty, z + 4), steel)
            frame = box('lamp frame', (11.4, 0.4, 6.4), head - aim * 0.5, dark)
            frame.rotation_mode, frame.rotation_quaternion = 'QUATERNION', rot
        if not lit:
            continue
        for i in range(9 if steel else 0):
            for k in range(5):
                ob = add('lamp', lamp_disc, head + rot @ Vector(((i - 4) * 1.18, 0, (k - 2) * 1.18)))
                ob.rotation_mode, ob.rotation_quaternion = 'QUATERNION', rot
                ob.visible_diffuse = ob.visible_glossy = False  # the area light below does the lighting, without fireflies
        L = bpy.data.lights.new('flood', 'AREA')
        L.shape, L.size, L.size_y, L.energy, L.color, L.spread = 'RECTANGLE', 10.6, 5.9, 21_000, (1.0, 0.975, 0.93), math.radians(140)
        ob = add('flood', L, head + aim * 0.6)
        ob.rotation_mode, ob.rotation_quaternion = 'QUATERNION', aim.to_track_quat('-Z', 'Y')
        ob.visible_camera = False


def night(lit=True):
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


# ------------------------------------------------------------------ camera and render
def behind_the_stumps(c):
    """Looks straight down the pitch; the shift puts the vanishing point where the picture wants it."""
    w, h = c['size']
    cam = bpy.data.cameras.new('camera')
    scene.camera = add('camera', cam, (0, c['y'], c['z']), (math.pi / 2, 0, 0))
    cam.sensor_fit, cam.sensor_width, cam.clip_end = 'HORIZONTAL', 36, 600
    cam.lens = 36 * c['f']
    cam.shift_x, cam.shift_y = 0.5 - c['vx'], (c['vy'] - 0.5) * h / w


def quality(samples, lit=True):
    r = scene.render
    r.engine = 'CYCLES'
    r.threads_mode, r.threads = 'FIXED', int(os.environ.get('THREADS', 10))  # leave the rest of the laptop usable
    cy = scene.cycles
    cy.samples, cy.use_adaptive_sampling, cy.adaptive_threshold = samples, True, 0.015
    cy.use_denoising, cy.denoiser = True, 'OPENIMAGEDENOISE'
    cy.max_bounces, cy.diffuse_bounces, cy.glossy_bounces, cy.sample_clamp_indirect = 5, 3, 2, 4
    scene.view_settings.view_transform = 'AgX' if lit else 'Standard'
    if lit:
        scene.view_settings.look = 'AgX - Medium High Contrast'
        scene.view_settings.exposure = 0.45
