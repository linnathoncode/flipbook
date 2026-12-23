"""Builds the legacy launcher PNGs and splash images from public/icons/128.png.

The adaptive launcher icon is not made here any more: it is vector art in
android/app/src/main/res/drawable/ic_launcher_foreground.xml and ic_launcher_background.xml
(the same "f", paper and fold, redrawn so launchers draw it sharp at any size). Edit those files
to change it. This script only rebuilds the pre-Android 8 PNGs and the splash from the 128 px file.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / 'android/app/src/main/res'
N = 1024
SPLASH_BG = (20, 21, 24)

src = np.array(Image.open(ROOT / 'public/icons/128.png').convert('RGBA'))
rgb = src[..., :3].astype(np.float32)

# The glyph is the only strongly red thing on the tile.
redness = np.clip((rgb[..., 0] - rgb[..., 1] - 25) / 75.0, 0, 1) * (src[..., 3] / 255.0)
big = Image.fromarray((redness * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC).filter(ImageFilter.GaussianBlur(7))
alpha = np.array(big, np.float32) / 255
alpha = np.clip((alpha - 0.5) * 11 + 0.5, 0, 1)

# Paper: paint the glyph, the border and the fold out, then enlarge what is left.
def grow(mask, size):
    return np.array(Image.fromarray(mask * 255).filter(ImageFilter.MaxFilter(size))) // 255


covered = grow((redness > 0.02).astype(np.uint8), 5)
outside = grow((src[..., 3] <= 250).astype(np.uint8), 9)
xx, yy = np.meshgrid(np.arange(128), np.arange(128))
fold = ((xx - yy) > 128 - 46).astype(np.uint8)
hole = np.maximum.reduce([covered, outside, fold]).astype(bool)
paper = src[..., :3].copy()
paper[hole] = np.median(paper[~hole], axis=0)
for _ in range(400):
    paper[hole] = np.array(Image.fromarray(paper).filter(ImageFilter.BoxBlur(2)))[hole]
paper = np.array(Image.fromarray(paper).filter(ImageFilter.GaussianBlur(1.2)).resize((N, N), Image.BICUBIC))

# Glyph colour: the original runs from a lighter wine at the top left to a deeper one at the bottom right.
solid = redness > 0.95
rows, cols = np.where(solid)
order = np.argsort(rows + cols)
light = np.median(rgb[rows[order[:80]], cols[order[:80]]], axis=0)
deep = np.median(rgb[rows[order[-80:]], cols[order[-80:]]], axis=0)
diagonal = (np.arange(N)[:, None] + np.arange(N)[None, :]) / N * 128
low, high = (rows + cols).min(), (rows + cols).max()
t = np.clip((diagonal - low) / (high - low), 0, 1)[..., None]
ink = light * (1 - t) + deep * t

# Fold: a pale wine triangle in the top right corner.
fold_colour = tuple(int(v) for v in src[10, 112, :3])
fold_mask = Image.new('L', (N * 2, N * 2), 0)
k = N * 2 / 128
ImageDraw.Draw(fold_mask).polygon([(94 * k, 0), (128 * k, 0), (128 * k, 34 * k)], fill=255)
fold_mask = fold_mask.resize((N, N), Image.LANCZOS)

background = Image.fromarray(paper).convert('RGB')
background.paste(Image.new('RGB', (N, N), fold_colour), (0, 0), fold_mask)
glyph = Image.fromarray(np.dstack([ink, alpha * 255]).astype(np.uint8), 'RGBA')


def tile(size, shape):
    """The whole icon as the extension draws it, for launchers without adaptive icons and the splash."""
    art = background.convert('RGBA')
    art.alpha_composite(glyph)
    mask = Image.new('L', (N, N), 0)
    draw = ImageDraw.Draw(mask)
    if shape == 'round':
        draw.ellipse([8, 8, N - 8, N - 8], fill=255)
    else:
        inset, radius = 8, 232
        draw.rounded_rectangle([inset, inset, N - inset, N - inset], radius, fill=255)
    art.putalpha(mask)
    border = ImageDraw.Draw(art)
    if shape == 'round':
        border.ellipse([8, 8, N - 8, N - 8], outline=(216, 208, 190, 255), width=12)
    else:
        border.rounded_rectangle([8, 8, N - 8, N - 8], 232, outline=(216, 208, 190, 255), width=12)
    return art.resize((size, size), Image.LANCZOS)


def layer(art, size, mode):
    """An adaptive layer is 108dp, of which launchers show the middle 72dp: the tile maps onto that."""
    inner = round(size * 72 / 108)
    margin = (size - inner) // 2
    scaled = art.resize((inner, inner), Image.LANCZOS)
    if mode == 'RGB':
        # Carry the edge colour outwards so the parallax margin is never empty.
        data = np.pad(np.array(scaled), ((margin, size - inner - margin),) * 2 + ((0, 0),), mode='edge')
        return Image.fromarray(data)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(scaled, (margin, margin))
    return out


for density, scale in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    folder = RES / f'mipmap-{density}'
    tile(round(48 * scale), 'square').save(folder / 'ic_launcher.png')
    tile(round(48 * scale), 'round').save(folder / 'ic_launcher_round.png')

for splash in RES.glob('drawable*/splash.png'):
    width, height = Image.open(splash).size
    image = Image.new('RGBA', (width, height), SPLASH_BG + (255,))
    side = round(min(width, height) * 0.28)
    image.alpha_composite(tile(side, 'square'), ((width - side) // 2, (height - side) // 2))
    image.convert('RGB').save(splash)

preview = Image.new('RGBA', (1600, 420), (90, 100, 120, 255))
full = layer(background, 648, 'RGB').convert('RGBA')
full.alpha_composite(layer(glyph, 648, 'RGBA'))
visible = full.crop((108, 108, 540, 540)).resize((360, 360), Image.LANCZOS)
for index, radius in enumerate((80, 180)):
    mask = Image.new('L', (1440, 1440), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 1439, 1439], radius * 4, fill=255)
    preview.paste(visible, (30 + index * 400, 30), mask.resize((360, 360), Image.LANCZOS))
preview.alpha_composite(tile(360, 'square'), (830, 30))
preview.alpha_composite(Image.open(ROOT / 'public/icons/128.png').convert('RGBA').resize((360, 360), Image.BICUBIC), (1220, 30))
preview.save(ROOT / 'release/icon-preview.png')
