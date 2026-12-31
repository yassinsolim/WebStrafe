"""texture atlases for the operators (system python 3 with pillow + numpy).

  python tools/characters/skin_textures.py <skin id>

reads the atlas plan and the ambient occlusion build_skins.py wrote
(.blender-tmp/characters/skins/<id>_atlas.json, <id>_ao.png) and the Rocketbox
source textures, dyes the uniform and writes to public/characters/skins:

  <id>_color.webp   srgb albedo, ao multiplied in
  <id>_normal.webp  tangent space normals (opengl, like gltf)
  <id>_data.webp    r glow (none here), g roughness, b metalness (three's channels)
  <id>_mask.webp    r primary paint, g secondary paint, b accent paint

the sources are a camouflage uniform and an all black police suit. each part
of the uv sheet (ZONES) gets a new base colour; only the source's local shading
(folds, stitching, webbing) is kept, so the camo print fades to a faint tone.
skin, eyes and hair keep the artist's colours. each paint zone's mean colour
and luminance are printed and go to catalog.ts SKIN_INFO.
"""

import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TMP = os.path.join(ROOT, ".blender-tmp", "characters", "skins")
DEST = os.path.join(ROOT, "public", "characters", "skins")
SRC = os.path.join(os.path.expanduser(os.environ.get("WEBSTRAFE_ASSETS", "~/Assets/webstrafe")), "rocketbox")

UNIT = 784.0  # zone rectangles are (x0, y0, x1, y1) on a 784 square sheet, origin top left

# dyes: base colour, roughness, metalness, paint channel (0 primary, 1 secondary, 2 accent)
DYES = {
    "warden": {
        "uniform": ("#333d4d", 0.93, 0.0, 0),
        "rig": ("#2c323a", 0.88, 0.0, 1),
        "shell": ("#3d4650", 0.72, 0.0, 2),
        "gear": ("#23262a", 0.8, 0.0, None),
        "gloves": ("#25282c", 0.84, 0.0, None),
        "boots": ("#242321", 0.74, 0.0, None),
        "rubber": ("#1b1c1e", 0.68, 0.0, None),
        "metal": ("#2e3033", 0.48, 0.55, None),
        "lens": ("#0b0d10", 0.14, 0.0, None),
    },
    "drifter": {
        "uniform": ("#565539", 0.94, 0.0, 0),
        "rig": ("#776548", 0.9, 0.0, 1),
        "pants": ("#43413d", 0.94, 0.0, 2),
        "knit": ("#302e2c", 0.96, 0.0, None),
        "gear": ("#2a2926", 0.8, 0.0, None),
        "gloves": ("#262523", 0.82, 0.0, None),
        "boots": ("#4d3c2b", 0.78, 0.0, None),
        "metal": ("#26282a", 0.42, 0.6, None),
    },
}

# per material: the sheet's default dye, then rectangles that override it, later ones on top.
# `skin` finds bare skin by hue inside its rectangles, `flat` irons out printed or
# embroidered badges, `shade` is how much of the source's shading survives
ZONES = {
    "sm005_body": {
        "default": "uniform",
        "shade": 0.42,
        "zones": [
            ("gear", [(0, 170, 140, 222), (138, 158, 200, 238)]),
            ("rig", [(318, 88, 468, 400), (245, 395, 540, 566), (0, 0, 30, 80), (755, 0, 784, 80), (475, 115, 545, 190),
                     (185, 380, 235, 420), (545, 380, 605, 420), (235, 570, 265, 670), (515, 570, 545, 670)]),
            ("gear", [(545, 0, 570, 320), (525, 0, 545, 145), (0, 345, 45, 420)]),
            ("boots", [(45, 343, 185, 387), (605, 343, 760, 387), (165, 670, 320, 784), (470, 670, 625, 784)]),
            ("rubber", [(195, 560, 235, 670), (545, 560, 590, 670)]),
            ("gloves", [(0, 675, 165, 784), (620, 675, 784, 784)]),
        ],
        "flat": [(115, 415, 158, 490), (628, 415, 680, 490), (480, 480, 512, 540)],
    },
    "sm005_equipment": {"default": "rig", "shade": 0.42, "zones": [("metal", [(535, 640, 640, 784)])]},
    "sm005_head": {"default": None},
    "m158_helmet": {
        "default": "shell",
        "shade": 0.7,
        "zones": [
            ("rubber", [(0, 0, 784, 180)]),
            ("gear", [(0, 180, 784, 446), (330, 446, 455, 528), (0, 446, 75, 465)]),
        ],
    },
    "m158_opacity": {"default": "lens", "shade": 0.0, "zones": []},
    "m158_body": {
        "default": "rig",
        "shade": 0.8,
        "zones": [
            ("pants", [(0, 0, 215, 320), (535, 0, 784, 340)]),
            ("gear", [(540, 100, 784, 175), (240, 495, 540, 580), (215, 0, 285, 400)]),
            ("uniform", [(0, 340, 225, 650), (555, 340, 784, 650), (285, 0, 500, 30), (400, 680, 485, 784)]),
            ("boots", [(245, 580, 375, 635), (405, 580, 535, 635), (165, 675, 305, 784), (480, 675, 620, 784)]),
            ("gear", [(190, 575, 235, 670), (545, 575, 590, 670)]),
            ("gloves", [(0, 650, 165, 784), (620, 650, 784, 784)]),
        ],
        "flat": [(313, 335, 372, 365), (343, 203, 437, 243)],
        "skin": [(0, 650, 190, 784), (595, 650, 784, 784)],
    },
    "m158_head": {
        "default": "knit",
        "shade": 0.7,
        "zones": [],
        "skin": [(280, 55, 502, 158)],
        "keep": [(325, 0, 460, 95)],
    },
    "m158_equipment": {
        "default": "gear",
        "shade": 0.8,
        "zones": [("rig", [(275, 0, 452, 236), (210, 140, 275, 246), (0, 246, 545, 470)])],
    },
    "m158_pistol": {"default": "metal", "shade": 0.7, "zones": []},
}


def to_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float32), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def hex_linear(h):
    return to_linear(np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32))


def luma(rgb):
    return rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def load(avatar, material, kind, size):
    folder = os.path.join(SRC, avatar)
    name = next(f for f in sorted(os.listdir(folder)) if f.startswith(f"{material}_{kind}") and f.endswith(".tga"))
    img = Image.open(os.path.join(folder, name)).convert("RGB").resize((size, size), Image.LANCZOS)
    return np.asarray(img, dtype=np.float32) / 255


def rect_mask(rects, size, feather=1.5):
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)
    k = size / UNIT
    for x0, y0, x1, y1 in rects:
        draw.rectangle((round(x0 * k), round(y0 * k), round(x1 * k) - 1, round(y1 * k) - 1), fill=255)
    if feather:
        img = img.filter(ImageFilter.GaussianBlur(feather))
    return np.asarray(img, dtype=np.float32) / 255


def blur(a, radius):
    """gaussian blur of a float image, edges clamped"""
    r = int(radius * 2.5)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / radius) ** 2)
    k /= k.sum()
    pad = np.pad(a, r, mode="edge")
    pad = np.apply_along_axis(lambda row: np.convolve(row, k, "valid"), 1, pad)
    return np.apply_along_axis(lambda col: np.convolve(col, k, "valid"), 0, pad).astype(np.float32)


def skin_mask(lin, where):
    """bare skin: clearly redder than the black cloth around it"""
    lum = luma(lin)
    red = (lin[..., 0] - lin[..., 2]) / np.maximum(lum, 1e-3)
    m = np.clip((red - 0.45) / 0.3, 0, 1) * np.clip((lum - 0.012) / 0.02, 0, 1) * where
    img = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.GaussianBlur(1))
    return np.asarray(img, dtype=np.float32) / 255


def paint_material(skin_id, avatar, material, size):
    """albedo (linear), normal, roughness, metalness and paint mask of one cell"""
    cfg = ZONES[material]
    src = to_linear(load(avatar, material, "color", size))
    nrm = load(avatar, material, "normal", size)
    spec = luma(load(avatar, material, "specular", size))
    mask = np.zeros((size, size, 3), np.float32)
    if cfg["default"] is None:
        # a face: matte skin with the specular map's sheen on the lips, eyes and brow
        rough = np.clip(0.66 - 0.35 * spec, 0.35, 0.8)
        return src, nrm, rough, np.zeros((size, size), np.float32), mask

    dyes = DYES[skin_id]
    lum = luma(src)
    # the local mean takes out the camo's blotches and the suit's near black base at once
    mean = np.maximum(blur(lum, size * 0.02), 1e-4)
    detail = np.clip((lum + 2e-3) / (mean + 2e-3), 0.25, 2.2)
    shade = np.clip(detail ** cfg["shade"], 0.55, 1.35)
    flat = rect_mask(cfg["flat"], size, 3) if cfg.get("flat") else np.zeros((size, size), np.float32)
    shade = shade * (1 - flat) + flat
    nrm = nrm * (1 - flat[..., None]) + np.array([0.5, 0.5, 1.0], np.float32) * flat[..., None]

    albedo = np.zeros_like(src)
    rough = np.zeros((size, size), np.float32)
    metal = np.zeros((size, size), np.float32)

    def lay(dye, m):
        nonlocal albedo, rough, metal, mask
        colour, r, mt, channel = dyes[dye]
        albedo = albedo * (1 - m[..., None]) + hex_linear(colour) * m[..., None]
        rough = rough * (1 - m) + r * m
        metal = metal * (1 - m) + mt * m
        mask *= 1 - m[..., None]
        if channel is not None:
            mask[..., channel] += m

    lay(cfg["default"], np.ones((size, size), np.float32))
    for dye, rects in cfg["zones"]:
        lay(dye, rect_mask(rects, size))
    albedo *= shade[..., None]
    rough = np.clip(rough - 0.12 * np.clip(spec - np.median(spec), 0, 1), 0.08, 1)

    keep = np.zeros((size, size), np.float32)
    if cfg.get("skin"):
        keep = skin_mask(src, rect_mask(cfg["skin"], size, 0))
    if cfg.get("keep"):
        keep = np.maximum(keep, rect_mask(cfg["keep"], size, 0))
    albedo = albedo * (1 - keep[..., None]) + src * keep[..., None]
    rough = rough * (1 - keep) + np.clip(0.62 - 0.3 * spec, 0.35, 0.8) * keep
    mask *= 1 - keep[..., None]
    return albedo, nrm, rough, metal * (1 - keep), mask


def place(atlas, tile, rect, pad):
    """a cell's inner tile, its border smeared outwards so mip maps never bleed"""
    x, y, size = rect
    spread = ((pad, pad), (pad, pad)) + ((0, 0),) * (tile.ndim - 2)
    atlas[y:y + size, x:x + size] = np.pad(tile, spread, mode="edge")


def save(array, name, size, quality):
    img = Image.fromarray((np.clip(array, 0, 1) * 255 + 0.5).astype(np.uint8))
    if size != img.width:
        img = img.resize((size, size), Image.LANCZOS)
    img.save(os.path.join(DEST, name), "WEBP", quality=quality, method=6)


def build(skin_id):
    with open(os.path.join(TMP, f"{skin_id}_atlas.json")) as f:
        plan = json.load(f)
    n = plan["size"]
    color = np.zeros((n, n, 3), np.float32)
    normal = np.full((n, n, 3), (0.5, 0.5, 1.0), np.float32)
    data = np.zeros((n, n, 3), np.float32)
    data[..., 1] = 0.9
    mask = np.zeros((n, n, 3), np.float32)
    for cell in plan["cells"]:
        rect, pad = cell["rect"], cell["pad"]
        albedo, nrm, rough, metal, zones = paint_material(skin_id, cell["avatar"], cell["material"], rect[2] - 2 * pad)
        place(color, albedo, rect, pad)
        place(normal, nrm, rect, pad)
        place(data, np.stack([np.zeros_like(rough), rough, metal], axis=-1), rect, pad)
        place(mask, zones, rect, pad)

    ao = Image.open(os.path.join(TMP, f"{skin_id}_ao.png")).convert("L").resize((n, n), Image.BICUBIC)
    ao = np.asarray(ao, dtype=np.float32) / 255
    # texels no face covers stay black in the bake; they only feed the mip maps
    ao = np.where(ao < 0.02, 1.0, ao)
    color *= (0.3 + 0.7 * ao)[..., None]

    info = {}
    for i, zone in enumerate(("primary", "secondary", "accent")):
        w = mask[..., i]
        mean = (color * w[..., None]).sum(axis=(0, 1)) / max(float(w.sum()), 1e-6)
        info[zone] = {
            "native": "#" + "".join(f"{int(round(float(c) * 255)):02x}" for c in to_srgb(mean)),
            "luminance": round(float(luma(mean)), 5),
        }
    os.makedirs(DEST, exist_ok=True)
    save(to_srgb(color), f"{skin_id}_color.webp", n, 86)
    save(normal, f"{skin_id}_normal.webp", n, 86)
    # roughness, metalness and the masks are soft, half size is plenty
    save(data, f"{skin_id}_data.webp", n // 2, 88)
    save(mask, f"{skin_id}_mask.webp", n // 2, 88)
    print(f"[skin_textures] {skin_id}: {json.dumps(info)}")


if __name__ == "__main__":
    for sid in sys.argv[1:]:
        build(sid)
