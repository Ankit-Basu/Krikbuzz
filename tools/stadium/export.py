"""Turns the renders into the web images: python tools/stadium/export.py <folder with the PNGs> web/src/assets/stadium"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

src, dst = Path(sys.argv[1]), Path(sys.argv[2])


def save(im, name, q):
    im.save(dst / f'{name}.webp', quality=q, alpha_quality=45, method=6)
    print(f'{name}.webp', im.size, (dst / f'{name}.webp').stat().st_size // 1024, 'KB')


def fade_layer(name, gain):
    """Light on black becomes light on nothing: brightness turns into opacity."""
    px = np.asarray(Image.open(src / f'f-{name}.png').convert('RGB')).astype(np.float32)
    top = px.max(axis=2)
    # the boards are a mask that takes any colour on the page, so only their opacity counts
    colour = np.full_like(px, 255) if 'boards' in name else px * 255 / np.maximum(top, 1)[..., None]
    alpha = np.where(top < 12, 0, top * gain)
    return Image.fromarray(np.dstack([colour, alpha]).clip(0, 255).astype(np.uint8), 'RGBA')


def no_floodlights(im):
    """Out of focus the floodlights turn into grey smudges behind the panels, so the sky next to them is drawn over."""
    px = np.asarray(im).astype(np.float32)
    ys, xs = np.mgrid[0:px.shape[0], 0:px.shape[1]]
    for left, right, bottom, sky in ((-60, 130, 88, 190), (335, 490, 122, 318)):  # in the 960 x 540 picture
        clean = px[:, sky - 6 : sky + 6].mean(axis=1, keepdims=True)
        edge = np.minimum.reduce([(xs - left) / 24, (right - xs) / 24, (bottom - ys) / 14]).clip(0, 1)[..., None]
        px = px * (1 - edge) + clean * edge
    return Image.fromarray(px.astype(np.uint8), 'RGB')


hero = Image.open(src / 'f-hero.png').convert('RGB')
save(hero, 'hero', 74)
save(hero.resize((1280, 720), Image.LANCZOS), 'hero-small', 74)
save(Image.open(src / 'f-phone.png').convert('RGB'), 'phone', 72)
save(Image.open(src / 'f-pitch.png').convert('RGB'), 'pitch', 66)
for v in ('hero', 'phone'):
    save(fade_layer(f'{v}-boards', 1.6), f'{v}-boards', 55)
    save(fade_layer(f'{v}-zing', 1.25), f'{v}-zing', 60)
# out of focus at full brightness: behind the glass panels of the match page
save(no_floodlights(hero.resize((960, 540), Image.LANCZOS)).filter(ImageFilter.GaussianBlur(5)), 'glass', 85)
# out of focus and dim: behind the landing page's second section
for name, size in (('hero', (960, 540)), ('phone', (450, 800))):
    im = Image.open(src / f'f-{name}.png').convert('RGB').resize(size, Image.LANCZOS).filter(ImageFilter.GaussianBlur(8))
    save(ImageEnhance.Brightness(im).enhance(0.55), 'soft' if name == 'hero' else 'phone-soft', 90)
