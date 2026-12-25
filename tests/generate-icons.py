from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def lerp(a, b, t):
    return a + (b - a) * t


def make_icon(size):
    # Background gradient at logical resolution, then supersampled shapes.
    base = 512
    y, x = np.mgrid[0:base, 0:base].astype(np.float32) / (base - 1)
    t = np.clip((x * 0.55 + y * 0.45), 0, 1)
    start = np.array([7, 16, 33], dtype=np.float32)
    end = np.array([18, 52, 100], dtype=np.float32)
    rgb = start + (end - start) * t[..., None]
    # Soft blue glow centered slightly above the goggles.
    glow = np.exp(-(((x - 0.5) ** 2 / 0.22) + ((y - 0.42) ** 2 / 0.18)))
    rgb += glow[..., None] * np.array([14, 40, 76], dtype=np.float32)
    rgb = np.clip(rgb, 0, 255).astype(np.uint8)
    background = Image.fromarray(rgb, "RGB").resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")

    scale = 4
    s = size * scale
    k = s / 512
    overlay = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    def box(x1, y1, x2, y2):
        return [x1 * k, y1 * k, x2 * k, y2 * k]

    # Subtle lens ring.
    draw.ellipse(box(96, 96, 416, 416), outline=(76, 156, 255, 86), width=max(1, round(3 * k)))

    # Headset shell: dark fill with a blue rim.
    draw.rounded_rectangle(
        box(87, 174, 425, 350), radius=78 * k,
        fill=(6, 19, 38, 255), outline=(89, 176, 255, 255), width=round(22 * k),
    )
    # Two lenses and a bridge, drawn with a blue gradient as two tones.
    for box_coords in [(133, 213, 241, 309), (271, 213, 379, 309)]:
        draw.rounded_rectangle(box(*box_coords), radius=46 * k, fill=(66, 154, 255, 255))
        draw.rounded_rectangle(
            box(box_coords[0], box_coords[1], box_coords[2], box_coords[1] + 38),
            radius=22 * k, fill=(99, 192, 255, 255),
        )
        draw.rounded_rectangle(box(*box_coords), radius=46 * k, outline=(157, 220, 255, 130), width=max(1, round(3 * k)))
    draw.rounded_rectangle(box(241, 251, 271, 269), radius=9 * k, fill=(78, 171, 255, 255))
    draw.ellipse(box(150, 225, 182, 257), fill=(239, 249, 255, 200))
    draw.ellipse(box(288, 225, 320, 257), fill=(239, 249, 255, 200))

    overlay = overlay.resize((size, size), Image.Resampling.LANCZOS)
    return Image.alpha_composite(background, overlay).convert("RGB")


for filename, size in [
    ("icon-192.png", 192),
    ("icon-512.png", 512),
    ("icon-maskable-512.png", 512),
    ("apple-touch-icon.png", 180),
]:
    make_icon(size).save(OUT / filename, optimize=True)
    print("generated", filename)
