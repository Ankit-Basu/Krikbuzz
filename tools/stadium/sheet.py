"""
Packs the players' frames into one sheet: python tools/stadium/sheet.py <folder with the PNGs> web/src/assets/stadium

players.webp        the colours, with the kit in white, on no particular background
players-shape.webp  where there is somebody, as opacity (soft edges and the shadow on the ground included)
players-kit.webp    how much of the team's colour goes on, as opacity
players.json        for each frame: x, y, width and height on the sheet, then the left and top edge as the camera saw them
Each has a half-size twin for phones.
"""
import json, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

src, dst = Path(sys.argv[1]), Path(sys.argv[2])
WIDTH = 4096
EDGE = {'batter': 34, 'bowler': 22, 'far': 22}  # pixels over which a shadow fades out at the edge of its frame
# the camera's view of each frame, as printed by players.py: left and top edge, and pixels per unit
VIEW = json.loads((src / 'view.json').read_text())


def cut(who, i):
    rgba = np.asarray(Image.open(src / f'{who}-{i:04d}.png').convert('RGBA')).astype(np.float32) / 255
    kit = np.asarray(Image.open(src / f'{who}-kit-{i:04d}.png').convert('L')).astype(np.float32) / 255
    rgb, a = rgba[..., :3], rgba[..., 3]
    body = a * (rgb.max(axis=2) > 0.02)
    ys, xs = np.where((body > 0.5) | (a > 0.75))
    m = EDGE[who]
    h, w = a.shape
    x0, x1, y0, y1 = max(0, xs.min() - m), min(w, xs.max() + 1 + m), max(0, ys.min() - 6), min(h, ys.max() + 1 + m)
    x0, y0 = x0 // 2 * 2, y0 // 2 * 2
    x1, y1 = x0 + -(-(x1 - x0) // 2) * 2, y0 + -(-(y1 - y0) // 2) * 2
    pad = lambda z: np.pad(z[y0:y1, x0:x1], [(0, max(0, y1 - h)), (0, max(0, x1 - w))] + [(0, 0)] * (z.ndim - 2))
    rgb, a, kit = pad(rgb), pad(a), pad(kit)
    # shadows fade out before the frame ends
    yy, xx = np.mgrid[0 : a.shape[0], 0 : a.shape[1]]
    near = np.minimum.reduce([xx, a.shape[1] - 1 - xx, a.shape[0] - 1 - yy]) / m
    fade = np.clip(near, 0, 1) ** 1.5
    a = a * np.where(rgb.max(axis=2) > 0.02, 1, fade)
    # carry the colours outwards, or the picture format mixes black into the edges
    solid = (a > 0.4)[..., None]
    blur = lambda z: np.asarray(Image.fromarray((z * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(4))).astype(np.float32) / 255
    share = blur(solid[..., 0].astype(np.float32))[..., None]
    spread = blur(rgb * solid) / np.maximum(share, 0.02)
    shadow = (a > 0.02) & (rgb.max(axis=2) <= 0.02)
    rgb = np.where(solid | shadow[..., None], rgb, np.clip(spread, 0, 1))
    v = VIEW[who]
    return dict(rgb=rgb, a=a, kit=kit, at=(round(v['X0'] + x0 / v['per'], 5), round(v['Z1'] - y0 / v['per'], 5)))


frames = {who: [cut(who, int(p.stem[-4:])) for p in sorted(src.glob(f'{who}-[0-9]*.png'))] for who in ('batter', 'far', 'bowler')}
place, y = {}, 0
split = 0
for group in (('batter', 'far'), ('bowler',)):  # one band of the sheet for each team's colour
    todo = sorted(((who, i) for who in group for i in range(len(frames[who]))), key=lambda k: -frames[k[0]][k[1]]['a'].shape[0])
    x = shelf = 0
    for k in todo:
        h, w = frames[k[0]][k[1]]['a'].shape
        if x + w > WIDTH:
            x, y, shelf = 0, y + shelf, 0
        place[k] = (x, y)
        x, shelf = x + w, max(shelf, h)
    y += shelf
    split = split or y

sheet = {name: np.zeros((y, WIDTH) + ((3,) if name == 'rgb' else ()), np.float32) for name in ('rgb', 'a', 'kit')}
table = {}
for who, list_ in frames.items():
    table[who] = []
    for i, f in enumerate(list_):
        px, py = place[who, i]
        h, w = f['a'].shape
        for name in sheet:
            sheet[name][py : py + h, px : px + w] = f[name]
        table[who].append([px, py, w, h, *f['at']])

to8 = lambda z: Image.fromarray((np.clip(z, 0, 1) * 255 + 0.5).astype(np.uint8))
for tag, k in (('', 1), ('-small', 2)):
    size = (WIDTH // k, y // k)
    fit = lambda im: im if k == 1 else im.resize(size, Image.LANCZOS)
    fit(to8(sheet['rgb'])).save(dst / f'players{tag}.webp', quality=60, method=6)
    for name, z, q in (('shape', sheet['a'], 60), ('kit', sheet['kit'], 10)):
        im = Image.new('RGBA', size, (255, 255, 255, 0))
        im.putalpha(fit(to8(z)))
        im.save(dst / f'players-{name}{tag}.webp', quality=1, alpha_quality=q, method=6, exact=False)
    for name in ('', '-shape', '-kit'):
        print(f'players{name}{tag}.webp', size, (dst / f'players{name}{tag}.webp').stat().st_size // 1024, 'KB')
(dst / 'players.json').write_text(json.dumps(dict(height=y, split=split, per={w: round(VIEW[w]['per'], 3) for w in table}, frames=table), separators=(',', ':')) + '\n', newline='\n')
