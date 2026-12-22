"""
The players on the landing page, rendered with the stadium's own lights and camera as sheets of small see-through pictures.

  python tools/stadium/players.py <batter|bowler|far> <folder> [scale] [samples] [frames, e.g. 0,8,16]

Every frame comes out twice: the picture, with the kit in white, and `kit`, how much of the team's colour goes where.
The page paints the kit in the colours of whoever is batting and bowling (web/src/lib/players.ts).
"""
import json, math, os, sys, tempfile
import bpy
from dataclasses import replace
from PIL import Image, ImageDraw, ImageFont
from figure import Builder, Kit, Pose, blend, person
from stage import CAMERAS, PITCH_LEN, Mat, add, behind_the_stumps, floodlights, mesh, night, plain, quality, root, scene

who, out = sys.argv[1], os.path.abspath(sys.argv[2])
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 1
samples = int(sys.argv[4]) if len(sys.argv) > 4 else 64
only = [int(i) for i in sys.argv[5].split(',')] if len(sys.argv) > 5 else None
os.makedirs(out, exist_ok=True)


# ------------------------------------------------------------------ materials
def shirt_print():
    """Name and number for the back (top half), the logo for the chest (bottom half); white on black."""
    path = os.path.join(tempfile.gettempdir(), f'krikbuzz-shirt-{os.getpid()}.png')
    fonts = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../node_modules/@fontsource-variable/big-shoulders-display/files')
    im = Image.new('L', (720, 1680))
    d = ImageDraw.Draw(im)
    for text, size, y in (('KRIKBUZZ', 118, 150), ('11', 470, 440), ('KRIKBUZZ', 104, 1150)):
        font = ImageFont.truetype(os.path.join(fonts, 'big-shoulders-display-latin-wght-normal.woff2'), size)
        font.set_variation_by_axes([900])
        d.text((360, y), text, font=font, fill=255, anchor='mm')
    im.save(path)
    return bpy.data.images.load(path)


def cloth(name, colour, rough=0.85, team=0.0, painted=False, coat=0.0, weave=0.0, folds=False, printed=False):
    """`team` is the share of the team's colour the page may put on it, read back through the `kit` pass."""
    m = Mat(name)
    kit = m.node('ShaderNodeOutputAOV', {'aov_name': 'kit'})
    kit.inputs['Value'].default_value = team
    if painted:
        sep = m.node('ShaderNodeSeparateColor', Color=(m.node('ShaderNodeVertexColor', {'layer_name': 'paint'}), 'Color'))
        share = m.math('MULTIPLY', (sep, 0), team)
        if printed:  # letters stay white
            at = m.node('ShaderNodeCombineXYZ', X=(sep, 1), Y=(sep, 2))
            letters = m.node('ShaderNodeTexImage', {'image': shirt_print(), 'extension': 'CLIP'}, Vector=(at, 0))
            share = m.math('MULTIPLY', share, m.math('SUBTRACT', 1, (letters, 0)))
        m.wire(kit, {'Value': share})
    out = dict(Base_Color=(*colour, 1), Roughness=rough, Coat_Weight=coat, Coat_Roughness=0.12)
    if folds:  # floodlights from every side flatten cloth, so the bottom of a fold gets a little help
        fold = m.node('ShaderNodeVertexColor', {'layer_name': 'fold'})
        ao = m.node('ShaderNodeAmbientOcclusion', {'samples': 8}, Distance=0.09, Color=(1, 1, 1, 1))
        dark = m.math('MULTIPLY', m.ramp((fold, 'Color'), [(0.05, (0.58,) * 3), (0.60, (1,) * 3)]), m.ramp((ao, 'AO'), [(0.35, (0.35,) * 3), (0.95, (1,) * 3)]))
        out['Base_Color'] = m.mix(dark, (0, 0, 0), colour)
    if weave:
        n = m.node('ShaderNodeTexNoise', Vector=(m.node('ShaderNodeNewGeometry'), 'Position'), Scale=160, Detail=3)
        out['Normal'] = (m.node('ShaderNodeBump', Strength=weave, Distance=0.002, Height=(n, 0)), 0)
    return m.out(**out)


def willow():
    m = Mat('willow')
    sep = m.node('ShaderNodeSeparateColor', Color=(m.node('ShaderNodeVertexColor', {'layer_name': 'paint'}), 'Color'))
    grain = m.node('ShaderNodeTexNoise', Vector=(m.node('ShaderNodeNewGeometry'), 'Position'), Scale=40, Detail=4)
    wood = m.mix((grain, 0), (0.56, 0.38, 0.20), (0.74, 0.56, 0.34))
    col = m.mix((sep, 0), wood, (0.012, 0.016, 0.014))
    col = m.mix((sep, 1), col, (0.56, 0.86, 0.10))
    return m.out(Base_Color=col, Roughness=0.42, Coat_Weight=0.25)


MATS = dict(
    shirt=cloth('shirt', (0.58, 0.58, 0.58), team=1, painted=True, weave=0.25, folds=True, printed=True),
    trousers=cloth('trousers', (0.50, 0.50, 0.50), team=1, painted=True, weave=0.25, folds=True),
    helmet=cloth('helmet', (0.26, 0.26, 0.26), 0.35, team=1, painted=True, coat=0.5),
    coat=cloth('coat', (0.60, 0.60, 0.58), weave=0.2, folds=True), slacks=cloth('slacks', (0.020, 0.021, 0.026), folds=True),
    pad=cloth('pad', (0.74, 0.74, 0.72), 0.55, weave=0.15), strap=cloth('strap', (0.030, 0.032, 0.036), 0.6),
    glove=cloth('glove', (0.70, 0.70, 0.68), 0.6, weave=0.2), finger=cloth('finger', (0.74, 0.74, 0.72), 0.55),
    shoe=cloth('shoe', (0.74, 0.74, 0.74), 0.5), sole=cloth('sole', (0.20, 0.21, 0.22), 0.7), ball=cloth('ball', (0.80, 0.80, 0.78), 0.4),
    skin=cloth('skin', (0.235, 0.122, 0.070), 0.5), skin2=cloth('skin2', (0.150, 0.076, 0.044), 0.5),
    hair=cloth('hair', (0.010, 0.008, 0.007), 0.55), hat=cloth('hat', (0.70, 0.69, 0.64)),
    steel=cloth('grille', (0.10, 0.10, 0.11), 0.35), grip=cloth('grip', (0.50, 0.78, 0.09), 0.6), willow=willow(),
)

# ------------------------------------------------------------------ poses
BX, BY = -0.50, 1.10  # where the batter stands


def bat_pose(pelvis, hips, chest, head, foot_l, toe_l, foot_r, toe_r, grip, bat, face, elbows=((0.2, 1, 0.1), (-0.1, -1, -0.5)), knees=None):
    at = lambda x, y, z: (BX + x, BY + y, z)
    knee = lambda toe: (math.cos(math.radians(toe[0])), math.sin(math.radians(toe[0])), 0)
    kl, kr = knees or (knee(toe_l), knee(toe_r))
    return Pose(pelvis=at(*pelvis), hips=hips, chest=chest, head=head, foot_l=at(*foot_l), toe_l=toe_l, foot_r=at(*foot_r), toe_r=toe_r, knee_l=kl, knee_r=kr, grip=at(*grip), bat=bat, face=face, elbow_l=elbows[0], elbow_r=elbows[1])


# a right-hander, side on: his toes point to the off side (+x), the bowler is to his left (+y)
STANCE = bat_pose((-0.10, 0.02, 0.885), (4, 24, 0), (10, 34, -4), (78, 10), (0, 0.24, 0.09), (12, 0), (0, -0.20, 0.09), (-4, 0), (0.27, -0.02, 0.86), (-0.10, -0.42, -0.90), (0.35, 0.85, -0.35))
TAP = replace(STANCE, grip=(STANCE.grip[0], STANCE.grip[1] - 0.01, STANCE.grip[2] + 0.045), bat=(-0.06, -0.62, -0.78))
LIFT = bat_pose((-0.10, -0.03, 0.895), (0, 22, 0), (4, 30, -2), (80, 12), (0.02, 0.27, 0.10), (14, 8), (0, -0.20, 0.09), (-4, 0), (0.20, -0.16, 1.13), (0.22, -0.74, 0.62), (0.75, 0.45, 0.45), ((0.6, 0.7, -0.2), (-0.35, -0.5, -0.9)))
STRIDE = bat_pose((0.02, 0.20, 0.860), (16, 20, 6), (22, 34, 6), (84, 18), (0.24, 0.72, 0.13), (52, -14), (0.0, -0.20, 0.10), (2, 10), (0.27, 0.10, 1.16), (0.12, -0.93, 0.22), (0.45, 0.35, 0.85), ((0.3, 0.9, 0.2), (-0.2, -0.6, -0.8)))
CONTACT = bat_pose((0.10, 0.34, 0.845), (34, 20, 8), (38, 36, 8), (90, 34), (0.26, 0.76, 0.09), (56, 0), (0.0, -0.18, 0.13), (14, 34), (0.44, 0.72, 1.09), (0.02, 0.02, -1.0), (0.05, 1.0, 0.0), ((0.0, 0.9, 0.45), (0.1, -0.8, -0.5)))
DRIVEN = bat_pose((0.12, 0.42, 0.860), (44, 16, 6), (56, 24, 4), (90, 22), (0.26, 0.76, 0.09), (56, 0), (0.02, -0.14, 0.15), (24, 44), (0.40, 0.88, 1.36), (-0.02, 0.84, 0.30), (0.0, -0.30, 1.0), ((-0.5, 0.6, 0.2), (0.5, -0.4, -0.6)))
FINISH = bat_pose((0.12, 0.46, 0.880), (54, 10, 4), (72, 10, 0), (90, 6), (0.26, 0.76, 0.09), (56, 0), (0.05, -0.08, 0.17), (36, 52), (0.12, 0.74, 1.66), (-0.62, -0.10, 0.70), (0.4, -0.6, 0.6), ((-0.7, 0.6, 0.2), (0.7, 0.3, -0.4)))
BLOCK = bat_pose((0.10, 0.34, 0.830), (28, 24, 8), (32, 42, 8), (90, 44), (0.26, 0.74, 0.09), (56, 0), (0.0, -0.18, 0.13), (12, 34), (0.44, 0.76, 0.98), (-0.02, -0.26, -0.96), (0.03, 0.96, -0.26), ((0.0, 0.9, 0.45), (0.1, -0.8, -0.5)))

HIT = 0.62  # seconds from the first step to bat on ball
SHOT = [(0, STANCE), (0.30, LIFT), (0.50, STRIDE), (HIT, CONTACT), (0.72, DRIVEN), (0.92, FINISH), (1.02, FINISH)]
DEAD = [(0, STANCE), (0.30, LIFT), (0.50, STRIDE), (HIT + 0.04, BLOCK), (1.0, BLOCK)]
RELAX = lambda a: [(0, a), (0.5, STANCE)]


# the bowler comes towards the camera (-y); his right is the camera's left
GX, GY = 0.62, 18.9


def bowl_pose(pelvis, hips, chest, head, foot_l, toe_l, foot_r, toe_r, hand_l, hand_r, at=(GX, GY), elbows=((0, 0.6, -1), (0, 0.6, -1)), knees=None):
    """Places are (to his right, in front of him, up); yaws are turns to his right from facing the batter."""
    w = lambda r, f, z: (at[0] - r, at[1] - f, z)
    turn = lambda a: (-90 - a[0], *a[1:])
    knee = lambda t: (math.cos(math.radians(-90 - t[0])), math.sin(math.radians(-90 - t[0])), 0.15)
    kl, kr = knees or (knee(toe_l), knee(toe_r))
    return Pose(pelvis=w(*pelvis), hips=turn(hips), chest=turn(chest), head=turn(head), foot_l=w(*foot_l), toe_l=turn(toe_l), foot_r=w(*foot_r), toe_r=turn(toe_r), knee_l=kl, knee_r=kr, hand_l=w(*hand_l), hand_r=w(*hand_r), elbow_l=elbows[0], elbow_r=elbows[1])


STEP = [(0.0, 0.30, 0.09, -10), (0.18, 0.0, 0.09, 0), (0.36, -0.42, 0.12, 35), (0.50, -0.50, 0.42, 80), (0.62, -0.28, 0.58, 85), (0.76, 0.12, 0.46, 40), (0.88, 0.40, 0.28, 5), (1.0, 0.30, 0.09, -10)]


def stride(q):
    """Where a running foot is (in front of the hips, up, heel lift), q of the way through its cycle."""
    q %= 1
    i = max(k for k, s in enumerate(STEP) if s[0] <= q and k < len(STEP) - 1)
    a, b = STEP[i], STEP[i + 1]
    u = (q - a[0]) / (b[0] - a[0])
    u = u * u * (3 - 2 * u) * 0.5 + u * 0.5
    return [a[k] + (b[k] - a[k]) * u for k in (1, 2, 3)]


def running(q, lean=14, pump=1.0):
    fl, fr = stride(q), stride(q + 0.5)
    swing = math.sin(math.tau * (q + 0.06))
    return bowl_pose((0, 0, 0.93 + 0.03 * math.cos(2 * math.tau * (q - 0.45))), (-9 * swing, lean * 0.5, 0), (12 * swing, lean, 0), (0, 4), (-0.07, *fl[:2]), (0, fl[2]), (0.07, *fr[:2]), (0, fr[2]),
                     (-0.22 + 0.06 * swing, 0.10 - 0.30 * swing * pump, 1.12 - 0.12 * swing), (0.22 + 0.06 * swing, 0.10 + 0.30 * swing * pump, 1.12 + 0.12 * swing), elbows=((0.5, 1, -0.7), (-0.5, 1, -0.7)))


MARK = bowl_pose((0, 0, 0.975), (18, 2, 0), (14, 5, 0), (0, 4), (-0.13, 0.03, 0.09), (-8, 0), (0.13, -0.05, 0.09), (30, 0), (-0.03, 0.27, 1.22), (0.06, 0.25, 1.17), elbows=((0.8, 0.2, -1), (-0.8, 0.2, -1)))
BOUND = bowl_pose((0, 0, 1.10), (48, -2, 0), (58, -4, 4), (0, 2), (-0.06, 0.24, 0.66), (10, 30), (0.05, -0.28, 0.36), (20, 60), (-0.10, 0.28, 1.66), (0.08, 0.20, 1.48))
BACK_FOOT = bowl_pose((0, 0, 0.93), (82, 0, 10), (86, -2, 16), (0, 2), (-0.04, 0.52, 0.42), (30, 20), (0.05, -0.06, 0.09), (80, 0), (-0.06, 0.26, 2.02), (0.12, -0.34, 1.00))
FRONT_FOOT = bowl_pose((0, 0.14, 0.90), (44, 0, 4), (58, 4, 4), (0, 6), (-0.03, 0.66, 0.09), (6, -6), (0.08, -0.40, 0.14), (55, 40), (-0.12, 0.56, 1.42), (0.26, -0.56, 1.62))
RELEASE = bowl_pose((0, 0.36, 0.93), (6, 6, -4), (-4, 14, -16), (0, 12), (-0.03, 0.62, 0.09), (0, 0), (0.12, -0.36, 0.26), (20, 60), (-0.26, 0.26, 1.10), (0.24, 0.50, 2.24))
FOLLOW = bowl_pose((0, 0.44, 0.89), (-18, 18, 0), (-34, 46, -4), (0, 14), (-0.02, 0.58, 0.09), (0, 14), (0.16, 0.02, 0.44), (4, 60), (-0.42, 0.10, 1.38), (-0.22, 0.92, 0.80))
THROUGH = bowl_pose((0, 0.46, 0.89), (12, 20, 0), (10, 36, 0), (0, 4), (-0.10, -0.06, 0.42), (0, 70), (0.10, 0.62, 0.09), (0, 0), (-0.28, 0.66, 1.08), (0.10, 0.20, 0.80))
SLOWING = bowl_pose((0, 0.40, 0.94), (-6, 10, 0), (-8, 16, 0), (0, 0), (-0.10, 0.66, 0.09), (0, -8), (0.10, -0.02, 0.24), (0, 50), (-0.26, 0.24, 0.98), (0.27, 0.56, 1.06))
WATCHING = bowl_pose((0, 0.40, 0.965), (-12, 4, 0), (-16, 6, 0), (0, -4), (-0.15, 0.44, 0.09), (-14, 0), (0.15, 0.30, 0.09), (14, 0), (-0.20, 0.52, 1.02), (0.20, 0.52, 1.02), elbows=((1, 0.5, -0.2), (-1, 0.5, -0.2)))
FIELDER = bowl_pose((0, -0.10, 0.74), (0, 34, 0), (0, 46, 0), (0, -6), (-0.26, 0, 0.09), (-14, 0), (0.26, 0, 0.09), (14, 0), (-0.22, 0.34, 0.60), (0.22, 0.34, 0.60), elbows=((1, 0.4, -0.2), (-1, 0.4, -0.2)))
LET_GO = 0.375  # seconds from take-off to the ball leaving the hand
ACTION = [(-0.14, running(0.80)), (0, BOUND), (0.17, BACK_FOOT), (0.30, FRONT_FOOT), (LET_GO, RELEASE), (0.47, FOLLOW), (0.64, THROUGH), (0.86, SLOWING), (1.10, WATCHING)]

# far end: the umpire, and the other batter leaning in to back up
UMPIRE = bowl_pose((0, 0, 0.975), (0, 2, 0), (0, 8, 0), (0, 6), (-0.13, 0.02, 0.09), (-12, 0), (0.13, 0, 0.09), (12, 0), (-0.10, -0.20, 0.92), (0.10, -0.20, 0.92), at=(-0.55, 22.0), elbows=((1, -0.4, -0.6), (-1, -0.4, -0.6)))
PARTNER = replace(bowl_pose((0, 0, 0.90), (-20, 16, 0), (-14, 26, 0), (0, 0), (-0.14, 0.20, 0.09), (-10, 0), (0.12, -0.24, 0.12), (-40, 20), (0, 0, 1), (0, 0, 1), at=(-1.62, 19.9)), grip=(-1.55, 19.45, 0.86), bat=(0.18, -0.05, -0.98), face=(0.3, -1, 0), elbow_l=(1, 0.6, -0.4), elbow_r=(-1, 0.6, -0.4))

FPS = 24
kits = None
if who == 'batter':
    frames = [blend([(0, STANCE), (0.5, TAP)], t) for t in (0, 0.25, 0.5)]  # 0-2: tapping the bat
    frames += [blend(SHOT, i / FPS) for i in range(1, 24)]  # 3-25: the drive
    frames += [blend(RELAX(FINISH), t) for t in (0.1, 0.2, 0.3, 0.4)]  # 26-29: back to the stance
    frames += [blend(DEAD, i / FPS) for i in range(13, 18)]  # 30-34: the block, from where it differs
    frames += [blend(RELAX(BLOCK), t) for t in (0.15, 0.3)]  # 35-36
    kits = [Kit(batting=True)] * len(frames)
    box = (-1.95, 0.72, -0.16, 2.62, BY + 4.6)  # left, right, bottom and top of the picture, in metres at this depth
elif who == 'bowler':
    frames = [MARK, blend([(0, MARK), (1, running(0.1, 20))], 0.55)]  # 0-1: at his mark, the first step
    frames += [running(k / 10) for k in range(10)]  # 2-11: running
    frames += [blend(ACTION, -0.10 + i / FPS) for i in range(29)]  # 12-40: the action, let go at frame 23.4
    frames += [FIELDER]  # 41
    kits = [Kit(ball=i < 12 or -0.10 + (i - 12) / FPS < LET_GO) for i in range(41)] + [Kit(skin='skin2')]
    box = (GX - 1.05, GX + 1.0, -0.14, 2.50, GY + 4.6)
else:
    frames = [(UMPIRE, PARTNER)]
    kits = [(Kit(official=True, skin='skin2'), Kit(batting=True))]
    box = (-2.45, 0.05, -0.14, 2.05, 20 + 4.6)

# ------------------------------------------------------------------ scene
floodlights()
night()
behind_the_stumps(CAMERAS['hero'])
quality(samples)
ground = add('ground', mesh('ground', [(-30, -12, 0), (30, -12, 0), (30, 60, 0), (-30, 60, 0)], [(0, 1, 2, 3)], plain('ground', (0.30, 0.24, 0.13), 0.9)))
ground.is_shadow_catcher = True

x0, x1, z0, z1, depth = box
eye = CAMERAS['hero']['z']
X0, X1, Z0, Z1 = x0 / depth, x1 / depth, (z0 - eye) / depth, (z1 - eye) / depth
per = CAMERAS['hero']['f'] * CAMERAS['hero']['size'][0] * scale  # pixels per unit of x / depth: the stadium picture's own scale
W, H = round((X1 - X0) * per), round((Z1 - Z0) * per)
cam = scene.camera.data
cam.lens, cam.shift_x, cam.shift_y = 36 * per / W, (X0 + X1) / 2 * per / W, (Z0 + Z1) / 2 * per / W

r = scene.render
r.resolution_x, r.resolution_y, r.film_transparent = W, H, True
r.image_settings.file_format, r.image_settings.color_mode = 'PNG', 'RGBA'
aov = bpy.context.view_layer.aovs.add()
aov.name, aov.type = 'kit', 'VALUE'
scene.use_nodes = True
tree = scene.node_tree
save = tree.nodes.new('CompositorNodeOutputFile')
save.base_path, save.format.file_format, save.format.color_mode = out, 'PNG', 'BW'
save.format.color_management, save.format.view_settings.view_transform = 'OVERRIDE', 'Raw'
tree.links.new(tree.nodes['Render Layers'].outputs['kit'], save.inputs[0])

builder = Builder(root, MATS)
for i, pose in enumerate(frames):
    if only and i not in only:
        continue
    builder.clear()
    for one, kit in zip(pose, kits[i]) if isinstance(pose, tuple) else [(pose, kits[i])]:
        person(builder, one, kit)
    scene.frame_set(i)
    save.file_slots[0].path = f'{who}-kit-'
    r.filepath = os.path.join(out, f'{who}-{i:04d}.png')
    bpy.ops.render.render(write_still=True)

# where the camera saw the frames, for sheet.py
view = os.path.join(out, 'view.json')
seen = json.load(open(view)) if os.path.exists(view) else {}
json.dump({**seen, who: dict(X0=X0, Z1=Z1, per=per)}, open(view, 'w'))
