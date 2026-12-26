"""Emberdrift: a linear bhop course of travertine caps on basalt pillars, the piers of a
lost road across a flooded caldera. a fortress town looks down on the lava at golden hour.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/maps/build_bhop_emberdrift.py -- [--no-bake] [--no-render] [--no-package]

33 jumps in six sections: warm-up, drops, a 90 degree right turn over four
jumps, long jumps, a sharp corner and a zigzag, then the finish. checkpoints
every six jumps, falling into the lava teleports you to the last one.

layout numbers are tuned to the movement code (gravity 19, jump 5.4 m/s, a flat
jump lasts 0.57 s, so 5.4 m at 9.5 m/s). tools/blender/maps/layouts/ gets the
platform list so the vitest suite can check every jump.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

import archlib as A  # noqa: E402
import maplib as M  # noqa: E402

MAP_ID = "bhop_emberdrift"
LAVA_Z = -11.0
TEX_SEED = 7

ENV = {
    "sun_azimuth": 205.0,
    # the sun of the panorama stands at 12.8 degrees, two more keep the pillars lit
    "sun_elevation": 15.0,
    "sun_strength": 6.2,
    "sun_color": "#ffc48c",
    "sun_angle": 0.7,
    "sky_strength": 1.0,
    "sky": {
        "panorama": {"path": f"/maps/{MAP_ID}/sky.webp", "intensity": 0.85},
        "zenith": "#4a5f94",
        "horizon": "#e8b08a",
        "ground": "#7a4a38",
        "bake_ground": "#8a5642",
    },
    "bake_ground_scale": 0.5,
    "hemi": {"sky": "#b5bfdc", "ground": "#a0603c", "intensity": 2.0},
    "fog": {"color": "#c9b4ac", "near": 130.0, "far": 7000.0},
    "haze": {"sunColor": "#ffc890", "sunStrength": 0.6, "mist": {"low": LAVA_Z, "high": LAVA_Z + 16.0, "density": 0.0012}},
    "exposure": 1.0,
    "grade": {"bloomThreshold": 2.5, "shafts": 0.05},
}


# ---------------------------------------------------------------------------
# textures


def tex_brass(folder):
    tg = M.TexGen(512, TEX_SEED + 2)
    streak = tg.fbm(3, 3, cells_v=48)
    tarnish = tg.fbm(3, 4)
    t = 0.45 + 0.35 * (streak - 0.5) + 0.3 * (tarnish - 0.5)
    col = M.mix(M.hex_rgb("#6e4a1f"), M.hex_rgb("#e7b560"), np.clip(t, 0, 1))
    rivet = 1.0 - M.smoothstep(0.012, 0.02, np.sqrt(M.line_dist(tg.u, 8) ** 2 / 64 + (tg.v - 0.5) ** 2 * 0.02))
    col = col * (1 - 0.3 * rivet[..., None])
    band = 1.0 - M.smoothstep(0.0, 0.03, np.minimum(tg.v, 1 - tg.v))
    col = col * (1 - 0.25 * band[..., None])
    return M.save_texture("brass", col, folder)


def tex_lava(folder):
    tg = M.TexGen(512, TEX_SEED + 5)
    # winding rivers from ridged noise, fine cracks only where the crust is thin
    river_a = 1.0 - M.smoothstep(0.0, 0.05, np.abs(tg.fbm(2, 4) - 0.5))
    river_b = 1.0 - M.smoothstep(0.0, 0.03, np.abs(tg.fbm(3, 4) - 0.5))
    f1, f2, _ = tg.voronoi(140, jitter=0.95)
    crack = (1.0 - M.smoothstep(0.012, 0.06, f2 - f1)) * M.smoothstep(0.5, 0.75, tg.fbm(4, 3))
    pools = M.smoothstep(0.7, 0.84, tg.fbm(3, 5))
    glow = np.clip(river_a * 0.95 + river_b * 0.45 + crack * 0.3 + pools, 0, 1)
    heat = tg.fbm(10, 4)
    crust = M.mix(M.hex_rgb("#1c1210"), M.hex_rgb("#5a3527"), heat)
    base = M.mix(crust, M.hex_rgb("#d8541a"), glow * 0.7)
    emit = M.mix(M.hex_rgb("#000000"), M.hex_rgb("#ff4a0c"), glow)
    emit = M.mix(emit, M.hex_rgb("#ffc45a"), np.clip(glow - 0.7, 0, 1) * 2.5)
    return M.save_texture("lava", base, folder), M.save_texture("lava_emit", emit, folder)


def make_materials(folder):
    M.material("limestone", cc0="limestone", tile=2.4, roughness=0.9, tint=M.lin("#f8e8d2"), weight=0.3)
    M.material("limestone_great", cc0="limestone", tile=6.5, roughness=0.9, tint=M.lin("#f0dfc8"), weight=0.02)
    M.material("travertine", cc0="travertine", tile=4.0, roughness=0.8, tint=M.lin("#fff3e0"), weight=0.6)
    M.material("plaster", cc0="plaster", tile=3.4, roughness=0.92, tint=M.lin("#fff2e2"), weight=0.03, normal_scale=0.0)
    M.material("terracotta", cc0="terracotta", tile=2.5, roughness=0.9, weight=0.03, normal_scale=0.0)
    M.material("basalt", cc0="basalt", tile=3.0, roughness=0.9, weight=0.3)
    M.material("cliff", cc0="quarry", tile=20.0, roughness=0.95, weight=0.004, smooth=True, normal_scale=1.4)
    # dry volcanic grass
    M.material("meadow", image=A.tex_meadow(folder, TEX_SEED), tint=M.lin("#fff0cc"), tile=30.0, roughness=1.0, weight=0.004, smooth=True)
    M.material("foliage", image=A.tex_foliage(folder, TEX_SEED + 1), tile=2.4, roughness=1.0, weight=0.01, smooth=True,
               vertex_light=True)
    M.material("shutter", color=M.lin("#2c2622"), roughness=0.7, weight=0.01)
    M.material("clock", image=A.tex_clock(folder), roughness=0.7, weight=0.05, uv_mode="face")
    M.material("brass", image=tex_brass(folder), tile=(1.5, 0.3), roughness=0.4, metallic=0.6, weight=0.6)
    lava, lava_emit = tex_lava(folder)
    M.material("lava", image=lava, emissive_image=lava_emit, emissive_strength=3.0, lit=False, tile=46.0,
               bake_emission_scale=3.0)
    M.material("steel_dark", cc0="steel", tile=2.0, roughness=0.5, metallic=0.0, weight=0.05, tint=M.lin("#5a5550"), normal_scale=0.0)
    M.material("paint_teal", color=M.lin("#1f7f7c"), roughness=0.5, weight=0.3)
    M.material("glow_fire", color=(0.4, 0.12, 0.02), emissive=M.lin("#ff7a1a"), emissive_strength=5.0, lit=False)
    # the game draws lava_fall with its own shader, this only lights the bake
    M.material("lava_fall", color=(0.4, 0.1, 0.02), emissive=M.lin("#ff5a14"), emissive_strength=3.0, lit=False)


# ---------------------------------------------------------------------------
# course

# gap = edge to edge along the flight line, length along the heading, width across,
# dz = top height change, turn = heading change (deg, + is right), pivot = exit
# through the side of the previous platform, lateral = sideways shift
COURSE = [
    dict(kind="start", length=12.0, width=10.0),
    # warm-up: flat, 9.5-10.5 m/s rhythm
    dict(gap=2.2, length=4.0, width=3.4),
    dict(gap=2.6, length=3.0, width=3.0),
    dict(gap=2.7, length=3.0, width=3.0),
    dict(gap=2.6, length=2.8, width=2.8, dz=0.3),
    dict(gap=2.4, length=3.0, width=3.0, dz=-0.3),
    dict(gap=2.6, length=5.6, width=5.6, kind="checkpoint"),
    # drops: longer airtime, longer gaps
    dict(gap=3.6, length=3.0, width=3.0, dz=-1.2),
    dict(gap=1.8, length=3.0, width=3.0, dz=0.4),
    dict(gap=3.8, length=3.0, width=3.0, dz=-1.6),
    dict(gap=2.8, length=2.8, width=2.8),
    dict(gap=3.0, length=3.2, width=3.2, dz=-0.8),
    dict(gap=2.8, length=6.0, width=6.0, kind="checkpoint"),
    # 90 degree right turn, 22.5 degrees of air strafe per jump
    dict(gap=2.6, length=3.0, width=3.0, turn=22.5),
    dict(gap=2.6, length=3.0, width=3.0, turn=22.5),
    dict(gap=2.6, length=3.0, width=3.0, turn=22.5),
    dict(gap=2.6, length=3.0, width=3.0, turn=22.5),
    dict(gap=2.8, length=3.0, width=3.0, dz=0.3),
    dict(gap=2.6, length=6.0, width=6.0, kind="checkpoint"),
    # long jumps: build speed, then two long gaps
    dict(gap=3.2, length=3.0, width=3.0),
    dict(gap=3.4, length=2.6, width=3.0),
    dict(gap=4.6, length=3.2, width=3.4, dz=-1.4, tag="long jump"),
    dict(gap=3.0, length=3.0, width=3.0),
    dict(gap=5.0, length=3.4, width=3.6, dz=-0.6, tag="long jump"),
    dict(gap=3.0, length=6.0, width=6.0, dz=-0.4, kind="checkpoint"),
    # sharp 90 degree left turn in two 45 degree jumps, then a zigzag
    dict(gap=2.8, length=3.0, width=3.0),
    dict(gap=2.8, length=4.2, width=4.2, tag="corner"),
    dict(gap=2.6, length=3.2, width=3.2, turn=-45.0),
    dict(gap=2.6, length=3.2, width=3.2, turn=-45.0),
    dict(gap=2.8, length=2.4, width=2.4, lateral=1.6),
    dict(gap=2.8, length=2.4, width=2.4, lateral=-3.2),
    dict(gap=2.9, length=2.4, width=2.4, lateral=3.2, dz=0.3),
    dict(gap=3.4, length=3.0, width=3.0, lateral=-1.6, dz=-1.0),
    dict(gap=3.0, length=9.0, width=11.0, kind="finish"),
]


class Plat:
    def __init__(self, index, center, z, length, width, heading, kind, section, tag=None):
        self.index = index
        self.center = Vector((center[0], center[1], 0.0))
        self.z = z
        self.length = length
        self.width = width
        self.heading = heading
        self.kind = kind
        self.section = section
        self.tag = tag

    @property
    def rot(self):
        # heading 0 faces +y; boxes are built with length along local y
        return -math.radians(self.heading)

    def corners(self):
        f = M.heading_vec(self.heading)
        r = M.heading_vec(self.heading + 90)
        out = []
        for sl, sw in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            out.append(self.center + f * (sl * self.length / 2) + r * (sw * self.width / 2))
        return out


def layout_course():
    plats = []
    section = 0
    heading = 0.0
    prev = None
    z = 0.0
    for i, m in enumerate(COURSE):
        kind = m.get("kind", "jump")
        length = m["length"]
        width = m["width"]
        if prev is None:
            center = Vector((0.0, 0.0, 0.0))
        else:
            turn = m.get("turn", 0.0)
            gap = m["gap"]
            if m.get("pivot"):
                heading = prev.heading + turn
                center = prev.center + M.heading_vec(heading) * (prev.width / 2 + gap + length / 2)
            else:
                mid = prev.heading + turn / 2
                heading = prev.heading + turn
                center = (prev.center + M.heading_vec(prev.heading) * (prev.length / 2)
                          + M.heading_vec(mid) * gap + M.heading_vec(heading) * (length / 2))
            center = center + M.heading_vec(heading + 90) * m.get("lateral", 0.0)
            z = prev.z + m.get("dz", 0.0)
        p = Plat(i, center, round(z, 3), length, width, heading, kind, section, m.get("tag"))
        plats.append(p)
        if kind == "checkpoint":
            section += 1
        prev = p
    return plats


# ---------------------------------------------------------------------------
# geometry


def chunk_of(p):
    return f"s{p.section}"


def build_platform(b, p):
    ch = chunk_of(p)
    cap_h = 0.8 if p.kind == "jump" else 1.0
    b.add(M.bm_box((p.center.x, p.center.y, p.z - cap_h / 2), (p.width, p.length, cap_h), rot_z=p.rot, bevel=0.07, segments=2),
          ch, "travertine", rot_z=p.rot)
    # brass band wrapped just under the lip
    b.add(M.bm_band((p.center.x, p.center.y, p.z - 0.36), (p.width + 0.06, p.length + 0.06, 0.14), rot_z=p.rot),
          ch, "brass", rot_z=p.rot)
    # basalt pillar down into the lava, octagonal with a flared foot. the upper
    # part is what you see mid-jump, so it gets more lightmap texels
    r = 0.42 * min(p.length, p.width)
    top = p.z - cap_h + 0.02
    phase = math.radians(22.5) + p.rot
    b.add(M.bm_cylinder((p.center.x, p.center.y), r, top - 3.0, top, segments=8, phase=phase), ch, "basalt", weight=0.3)
    b.add(M.bm_cylinder((p.center.x, p.center.y), r, LAVA_Z - 1.0, top - 3.0, segments=8, phase=phase), ch, "basalt", weight=0.05)
    b.add(M.bm_cylinder((p.center.x, p.center.y), r * 1.6, LAVA_Z - 1.0, LAVA_Z + 1.2, segments=8, radius_top=r * 1.02,
                        phase=phase), ch, "basalt", weight=0.04)
    # collision: the cap plus the pillar down to well below the teleport height
    b.collide(M.bm_box((p.center.x, p.center.y, p.z - cap_h / 2), (p.width, p.length, cap_h), rot_z=p.rot))
    b.collide(M.bm_cylinder((p.center.x, p.center.y), r, LAVA_Z + 0.5, top, segments=8, phase=math.radians(22.5) + p.rot))
    if p.kind == "checkpoint":
        inlay(b, p, "paint_teal", ch)
        beacon(b, p, ch)
    elif p.kind == "finish":
        inlay(b, p, "brass", ch)
    elif p.index % 3 == 1:
        lantern(b, p, ch, side=1 if p.index % 2 else -1)


def inlay(b, p, mat, ch, inset=0.35, width=0.14):
    """a border set into the floor"""
    f = M.heading_vec(p.heading)
    r = M.heading_vec(p.heading + 90)
    z = p.z + 0.004
    L = p.length - 2 * inset
    W = p.width - 2 * inset
    for s in (-1, 1):
        c = p.center + f * (s * L / 2)
        b.add(M.bm_box((c.x, c.y, z), (W + width, width, 0.008), rot_z=p.rot), ch, mat, rot_z=p.rot)
        c = p.center + r * (s * W / 2)
        b.add(M.bm_box((c.x, c.y, z), (width, L - width, 0.008), rot_z=p.rot), ch, mat, rot_z=p.rot)


def beacon(b, p, ch):
    """tall lantern post beside a checkpoint so it reads from far away"""
    side = M.heading_vec(p.heading + 90) * (p.width / 2 + 0.55)
    c = p.center - side
    b.add(M.bm_box((c.x, c.y, p.z + 2.2), (0.34, 0.34, 6.4), rot_z=p.rot, bevel=0.04), ch, "limestone", rot_z=p.rot)
    b.add(M.bm_box((c.x, c.y, p.z + 5.6), (0.5, 0.5, 0.7), rot_z=p.rot, bevel=0.03), ch, "glow_fire", rot_z=p.rot)
    b.add(M.bm_box((c.x, c.y, p.z + 6.1), (0.62, 0.62, 0.18), rot_z=p.rot, bevel=0.03), ch, "brass", rot_z=p.rot)
    b.collide(M.bm_box((c.x, c.y, p.z + 2.2), (0.34, 0.34, 6.4), rot_z=p.rot))


def arch(b, center, heading, span, height, ch, depth=1.2, pillar=1.1, collide=True):
    """round ruin gateway straddling the path. `height` is the top of the opening
    above center.z; the legs stand outside the platform and drop into the lava"""
    rot = -math.radians(heading)
    right = M.heading_vec(heading + 90)
    base = center.z - 1.5
    r = span / 2
    spring = max(0.5, height - r + 1.5)
    b.add(M.bm_arch((center.x, center.y), rot, span, spring, depth, pillar, 0.9, base, segments=12, bevel=0.04),
          ch, "limestone", rot_z=rot)
    # arch stones standing proud of both faces, cut at the same angles as the opening behind them
    b.add(M._transform(A._bm_voussoirs(r - 0.03, r + 0.5, depth + 0.16, 12), rot, (center.x, center.y, base + spring)),
          ch, "travertine", rot_z=rot)
    top = base + spring + r + 0.9
    b.add(M.bm_box((center.x, center.y, top + 0.2), (span + 2 * pillar + 0.5, depth + 0.3, 0.4), rot_z=rot, bevel=0.05),
          ch, "travertine", rot_z=rot)
    for s in (-1, 1):
        c = center + right * (s * (r + pillar / 2))
        b.add(M.bm_band((c.x, c.y, base + spring - 0.12), (pillar + 0.14, depth + 0.14, 0.24), rot_z=rot), ch, "travertine", rot_z=rot)
        b.add(M.bm_box((c.x, c.y, LAVA_Z - 1.0 + (base - LAVA_Z + 1.0) / 2), (pillar, depth, base - LAVA_Z + 1.0), rot_z=rot),
              ch, "limestone", rot_z=rot, weight=0.04)
        if collide:
            z0 = LAVA_Z + 0.5
            z1 = base + spring + r * 0.6
            b.collide(M.bm_box((c.x, c.y, (z0 + z1) / 2), (pillar, depth, z1 - z0), rot_z=rot))


def lantern(b, p, ch, side=1):
    """iron bracket with a fire bowl hanging off a pillar, lights the bake too"""
    r = 0.42 * min(p.length, p.width)
    out = M.heading_vec(p.heading + 90) * side
    c = p.center + out * (r + 0.35)
    z = p.z - 1.9
    rot = -math.radians(p.heading)
    b.add(M.bm_box((c.x - out.x * 0.2, c.y - out.y * 0.2, z + 0.3), (0.12, 0.12, 0.7), rot_z=rot), ch, "steel_dark", rot_z=rot)
    b.add(M.bm_cylinder((c.x, c.y), 0.26, z - 0.15, z + 0.05, segments=8, radius_top=0.34), ch, "steel_dark")
    b.add(M.bm_cylinder((c.x, c.y), 0.24, z + 0.02, z + 0.2, segments=8, radius_top=0.12), ch, "glow_fire")


def build_start(b, p):
    ch = "s0"
    b.add(M.bm_box((p.center.x, p.center.y, p.z - 0.6), (p.width, p.length, 1.2), bevel=0.08, segments=2), ch, "travertine")
    b.add(M.bm_band((p.center.x, p.center.y, p.z - 0.4), (p.width + 0.06, p.length + 0.06, 0.14)), ch, "brass")
    b.collide(M.bm_box((p.center.x, p.center.y, p.z - 0.6), (p.width, p.length, 1.2)))
    # stepped plinth under the plaza
    for k, (grow, depth) in enumerate(((1.0, 3.5), (1.6, 6.0))):
        b.add(M.bm_box((p.center.x, p.center.y, p.z - 1.2 - depth / 2), (p.width - 1.5 * grow, p.length - 1.5 * grow, depth), bevel=0.06), ch, "limestone", weight=0.2)
    b.add(M.bm_cylinder((p.center.x, p.center.y), 3.2, LAVA_Z - 1, p.z - 8.0, segments=8, radius_top=3.6), ch, "basalt", weight=0.05)
    # low walls on three sides keep you on the plaza
    y0 = p.center.y - p.length / 2
    x0 = p.center.x - p.width / 2
    x1 = p.center.x + p.width / 2
    walls = [
        ((p.center.x, y0 + 0.4, p.z + 1.0), (p.width, 0.8, 2.0)),
        ((x0 + 0.4, p.center.y - 1.0, p.z + 1.0), (0.8, p.length - 2.0, 2.0)),
        ((x1 - 0.4, p.center.y - 1.0, p.z + 1.0), (0.8, p.length - 2.0, 2.0)),
    ]
    for c, s in walls:
        b.add(M.bm_box(c, s, bevel=0.06), ch, "limestone")
        b.add(M.bm_box((c[0], c[1], c[2] + 1.05), (s[0] + 0.14, s[1] + 0.14, 0.12), bevel=0.02), ch, "travertine", bottom_weight=0.02)
        b.collide(M.bm_box(c, s))
    # braziers in the back corners
    for sx in (-1, 1):
        c = (p.center.x + sx * (p.width / 2 - 1.5), y0 + 1.5)
        b.add(M.bm_cylinder(c, 0.35, p.z, p.z + 0.9, segments=8, radius_top=0.28), ch, "steel_dark")
        b.add(M.bm_cylinder(c, 0.62, p.z + 0.9, p.z + 1.25, segments=8, radius_top=0.7), ch, "steel_dark")
        b.add(M.bm_cylinder(c, 0.5, p.z + 1.1, p.z + 1.35, segments=8, radius_top=0.3), ch, "glow_fire")
        b.collide(M.bm_cylinder(c, 0.62, p.z, p.z + 1.25, segments=8))
    # start pad marking
    inlay(b, p, "paint_teal", ch, inset=1.2)
    front = Vector((p.center.x, p.center.y + p.length / 2 - 0.6, p.z))
    arch(b, front, 0.0, p.width + 0.2, 7.2, ch)


def build_finish(b, p):
    ch = f"s{p.section}"
    b.add(M.bm_box((p.center.x, p.center.y, p.z - 0.6), (p.width, p.length, 1.2), rot_z=p.rot, bevel=0.08, segments=2), ch, "travertine", rot_z=p.rot)
    b.add(M.bm_band((p.center.x, p.center.y, p.z - 0.4), (p.width + 0.06, p.length + 0.06, 0.14), rot_z=p.rot), ch, "brass", rot_z=p.rot)
    b.collide(M.bm_box((p.center.x, p.center.y, p.z - 0.6), (p.width, p.length, 1.2), rot_z=p.rot))
    b.add(M.bm_cylinder((p.center.x, p.center.y), 3.4, LAVA_Z - 1, p.z - 1.1, segments=8, radius_top=4.2), ch, "basalt", weight=0.06)
    inlay(b, p, "brass", ch, inset=0.8)
    # sun emblem: brass disc with rays in the middle of the pad
    b.add(M.bm_cylinder((p.center.x, p.center.y), 1.3, p.z, p.z + 0.01, segments=24), ch, "brass")
    for k in range(12):
        a = k * math.pi / 6
        c = (p.center.x + math.cos(a) * 2.1, p.center.y + math.sin(a) * 2.1, p.z + 0.004)
        b.add(M.bm_box(c, (0.9, 0.16, 0.008), rot_z=a), ch, "brass")
    # back wall with a tall arch so the finish reads from the course
    f = M.heading_vec(p.heading)
    back = p.center + f * (p.length / 2 - 0.5)
    b.add(M.bm_box((back.x, back.y, p.z + 1.1), (p.width, 1.0, 2.2), rot_z=p.rot, bevel=0.06), ch, "limestone", rot_z=p.rot)
    b.collide(M.bm_box((back.x, back.y, p.z + 1.1), (p.width, 1.0, 2.2), rot_z=p.rot))
    arch(b, Vector((back.x, back.y, p.z)), p.heading, p.width - 3.0, 7.5, ch, depth=1.4, pillar=1.4)
    for s in (-1, 1):
        c = p.center + M.heading_vec(p.heading + 90) * (s * (p.width / 2 - 0.45))
        b.add(M.bm_box((c.x, c.y, p.z + 0.5), (0.9, p.length - 2.0, 1.0), rot_z=p.rot, bevel=0.05), ch, "limestone", rot_z=p.rot)
        b.collide(M.bm_box((c.x, c.y, p.z + 0.5), (0.9, p.length - 2.0, 1.0), rot_z=p.rot))


def rock_mass(b, center, radius, z_top, rng, ch, mat="cliff", segments=11, weight=0.1, spire=False):
    """a mesa (wide, flat top) or a spire (narrow, leaning) rising from the lava,
    with a smaller shoulder rock at its foot"""
    lean = (rng.uniform(-0.18, 0.18) * radius, rng.uniform(-0.18, 0.18) * radius)
    taper = rng.uniform(0.45, 0.7) if spire else rng.uniform(0.15, 0.35)
    rings = 6 if spire else 5
    b.add(M.bm_rock(center, radius, LAVA_Z - 3.0, z_top, rng, segments=segments + 3, rings=rings, taper=taper,
                    jitter=0.2, lean=lean, top_dome=radius * (0.05 if spire else 0.02)), ch, mat, weight=weight)
    a = rng.uniform(0, math.tau)
    sc = (center[0] + math.cos(a) * radius * 0.9, center[1] + math.sin(a) * radius * 0.9)
    b.add(M.bm_rock(sc, radius * rng.uniform(0.35, 0.55), LAVA_Z - 3.0, LAVA_Z + (z_top - LAVA_Z) * rng.uniform(0.2, 0.45), rng,
                    segments=8, rings=3, taper=0.5, jitter=0.2), ch, mat, weight=weight)


CENTER = (46.0, 66.0)
RADII = (118.0, 138.0)


class Caldera:
    """the crater wall: high in the north where the town is, broken open towards the sun"""

    def __init__(self):
        self.sun = 90.0 - ENV["sun_azimuth"]
        pts = []
        for k in range(73):
            a = self.sun + 8.0 + (360.0 - 16.0) * k / 72
            wander = 1.0 + 0.12 * (float(A.fbm(k / 5.0, 3.0, 61, 3)) - 0.3)
            pts.append((CENTER[0] + math.cos(math.radians(a)) * RADII[0] * wander, CENTER[1] + math.sin(math.radians(a)) * RADII[1] * wander))
        self.rim = A.Path(pts, 1)

    def at(self, bearing):
        """distance along the rim at a compass-like angle from the centre, 0 = +x, 90 = +y"""
        a = math.radians(bearing)
        return self.rim.nearest(CENTER[0] + math.cos(a) * RADII[0], CENTER[1] + math.sin(a) * RADII[1])

    def foot(self, s):
        return LAVA_Z - 5.0

    def top(self, s):
        p = self.rim.at(s)
        a = math.degrees(math.atan2((p.y - CENTER[1]) / RADII[1], (p.x - CENTER[0]) / RADII[0]))
        off = abs((a - self.sun + 180.0) % 360.0 - 180.0)
        breach = float(M.smoothstep(8.0, 26.0, off))
        wall = float(M.smoothstep(30.0, 100.0, off))
        swell = float(A.fbm(s / 85.0, 2.0, 67, 3)) - 0.5
        # flat where the old town and its castle stand
        return LAVA_Z - 2.0 + 13.0 * breach + 26.0 * wall + 26.0 * swell * wall


def build_town(b, c, land, rng):
    """the fortress town along the north rim. returns the ground it takes up"""
    taken = []

    def spot(bearing, away):
        s = c.at(bearing)
        inward = c.rim.frame(s)[1]
        return land.ground(s, away), math.atan2(inward.y, inward.x) + math.pi / 2

    def tower(bearing, away, w, height, ch, clock):
        p, rot = spot(bearing, away)
        taken.append((p[0], p[1], w * 1.5))
        A.bell_tower(b, p, rot, w, p[2] - 6.0, p[2] + height, ch, "limestone", "travertine", "terracotta", "shutter", "steel_dark", clock=clock)

    def houses(first, last, rows, count, ch):
        for row in range(rows):
            for i in range(count):
                p, rot = spot(first + (last - first) * (i + 0.5 * (row % 2)) / count, 9.0 + row * 15.0 + rng.uniform(-2, 2))
                w = rng.uniform(8.5, 12.5)
                if any(math.hypot(p[0] - q[0], p[1] - q[1]) < (w + q[2]) * 0.56 for q in taken):
                    continue
                taken.append((p[0], p[1], w))
                A.house(b, p, rot + rng.uniform(-0.12, 0.12), w, rng.uniform(8, 10), rng.uniform(6.5, 13), p[2] - 0.5, rng, ch,
                        rng.choice(("plaster", "limestone", "limestone")), "travertine", "terracotta", "shutter")

    # straight ahead of the start, behind the first corner
    tower(113.0, 22.0, 9.0, 46.0, "town", "clock")
    houses(97.0, 142.0, 4, 11, "town")
    # a hamlet on the east rim, what you face on the long jumps
    tower(12.0, 18.0, 7.0, 32.0, "hamlet", None)
    houses(-2.0, 28.0, 2, 7, "hamlet")

    # the castle behind the finish
    corners = [spot(bearing, away)[0] for bearing, away in ((80.0, 12.0), (67.0, 9.0), (54.0, 12.0), (55.0, 56.0), (79.0, 56.0))]
    top = max(p[2] for p in corners) + 13.0
    for i, p in enumerate(corners):
        q = corners[(i + 1) % len(corners)]
        A.round_tower(b, p, 6.5, top + 8.0, p[2] - 16.0, "castle", "limestone", "travertine", dark="shutter")
        A.rampart(b, p, q, top, min(p[2], q[2]) - 16.0, "castle", "limestone", "travertine", thick=3.4)
        taken.append((p[0], p[1], 30.0))
    keep, rot = spot(67.0, 36.0)
    A.bell_tower(b, keep, rot, 14.0, keep[2] - 8.0, top + 34.0, "castle", "limestone", "travertine", "terracotta", "shutter", "steel_dark", spire=0.7)
    taken.append((keep[0], keep[1], 56.0))
    return taken


def build_bridge(b, c, land, rng):
    """the broken causeway: two gate towers either side of the course, an abbey rock on its way east"""
    deck = 9.0
    (west, _), (east, _) = (land.ground(c.rim.nearest(x, 48.0), 9.0)[:2] for x in (-80.0, 170.0))
    for x0, x1 in ((west, -25.0), (25.0, 60.0), (60.0, east)):
        A.arcade(b, (x0, 48.0), (x1, 48.0), deck, deck, LAVA_Z - 2.0, "bridge", "limestone_great", "travertine", width=5.0, bay=14.0,
                 tier=40.0, leg=2.4, segments=12, parapet=1.2, weight=0.03)
    for x in (west, -24.0, 24.0, east):
        A.round_tower(b, (x, 48.0), 4.6, 19.0, LAVA_Z - 2.0, "bridge", "limestone", "travertine", dark="shutter")
    rock_mass(b, (63.0, 44.0), 27.0, 5.0, rng, "abbey", segments=14, weight=0.01)
    A.bell_tower(b, (63.0, 41.0), 0.0, 8.0, 0.0, 44.0, "abbey", "limestone", "travertine", "terracotta", "shutter", "steel_dark", clock="clock")
    A.house(b, (63.0, 30.5), 0.0, 10.0, 15.0, 10.0, 4.0, rng, "abbey", "limestone", "travertine", "terracotta", "shutter")
    for x, y, w, d, h in ((51.0, 38.0, 9.0, 8.0, 7.0), (75.0, 38.5, 9.5, 8.5, 8.0), (50.5, 55.0, 8.0, 7.5, 6.5), (73.0, 56.0, 9.0, 8.0, 9.0), (62.0, 57.0, 8.5, 8.0, 7.0)):
        A.house(b, (x, y), rng.uniform(-0.15, 0.15), w, d, h, 4.0, rng, "abbey", "plaster", "travertine", "terracotta", "shutter")
    # a watchtower inside the last corner
    rock_mass(b, (46.0, 131.0), 15.0, 2.0, rng, "abbey", segments=12, weight=0.01)
    A.round_tower(b, (46.0, 131.0), 5.5, 22.0, -4.0, "abbey", "limestone", "travertine", roof="terracotta", dark="shutter")


def build_scenery(b, plats, folder, rng):
    """everything out of reach: nothing in here collides"""
    b.add(M.bm_box((CENTER[0], CENTER[1], LAVA_Z - 0.5), (1700, 1700, 1.0)), "lava", "lava")
    c = Caldera()
    land = A.cliff(b, c.rim, c.foot, c.top, 71, "cliffs", "cliff", "meadow", setback=22.0, relief=12.0, hills=0.06)
    for bearing, width in ((88.0, 11.0), (148.0, 14.0), (36.0, 12.0), (-28.0, 10.0)):
        land.fall("lavafalls", "lava_fall", c.at(bearing), width, LAVA_Z - 0.4)
    taken = build_town(b, c, land, rng)
    build_bridge(b, c, land, rng)
    A.vista(b, CENTER, LAVA_Z + 2.0, folder, ENV, 73, r0=640.0, r1=2600.0, peak=820.0, snow=0.9, forest=0.2,
            rock=("#6b5a50", "#a58d78"), low_side=(ENV["sun_azimuth"], 42.0, 0.25))

    placed = 0
    while placed < 260:
        d = rng.uniform(20.0, c.rim.length - 20.0)
        if c.top(d) < -2.0 or float(A.fbm(d / 45.0, 4.0, 79, 3)) < rng.uniform(0.3, 0.6):
            continue
        p = land.ground(d, 4.0 + 95.0 * rng.random() ** 1.6)
        if any(math.hypot(p[0] - q[0], p[1] - q[1]) < q[2] * 0.62 + 2.5 for q in taken):
            continue
        A.cypress(b, (p[0], p[1], p[2] - 0.6), rng.uniform(8.0, 16.0), rng, f"trees{int(3 * d / c.rim.length)}", "foliage")
        placed += 1

    # basalt spires in the open lava
    placed = 0
    while placed < 16:
        a = rng.uniform(0, math.tau)
        k = rng.uniform(0.3, 0.86)
        x, y = CENTER[0] + math.cos(a) * RADII[0] * k, CENTER[1] + math.sin(a) * RADII[1] * k
        near = min(math.hypot(x - p.center.x, y - p.center.y) for p in plats)
        if near < 24 or math.hypot(x - 63.0, y - 44.0) < 42 or math.hypot(x - 46.0, y - 131.0) < 26 or abs(y - 48.0) < 14:
            continue
        rock_mass(b, (x, y), rng.uniform(3.0, 6.5), rng.uniform(-6, 9), rng, "spires", mat="basalt", segments=8, weight=0.01, spire=True)
        placed += 1


def build_arches(b, plats):
    for p in plats:
        if p.kind == "checkpoint":
            f = M.heading_vec(p.heading)
            c = p.center - f * (p.length / 2 - 0.9)
            arch(b, Vector((c.x, c.y, p.z)), p.heading, p.width + 0.6, 5.6, chunk_of(p), depth=0.9, pillar=0.9)


# ---------------------------------------------------------------------------
# triggers, spawns, meta


def plat_aabb(p, z0, z1, pad=0.0):
    cs = p.corners()
    mn = (min(c.x for c in cs) - pad, min(c.y for c in cs) - pad, z0)
    mx = (max(c.x for c in cs) + pad, max(c.y for c in cs) + pad, z1)
    return M.aabb_three(mn, mx)


def make_triggers(plats):
    triggers = []
    start = plats[0]
    mn, mx = plat_aabb(start, start.z - 0.5, start.z + 3.0, pad=-0.2)
    triggers.append({"id": "start", "type": "start", "min": mn, "max": mx,
                     "target": {"position": M.to_three((start.center.x, start.center.y - 3.0, start.z + 0.05)), "yawDeg": 0.0}})
    cp_index = 0
    for p in plats:
        if p.kind == "checkpoint":
            cp_index += 1
            mn, mx = plat_aabb(p, p.z - 0.5, p.z + 3.0)
            back = p.center - M.heading_vec(p.heading) * (p.length / 2 - 1.2)
            triggers.append({
                "id": f"cp{cp_index}", "type": "checkpoint", "stage": cp_index, "min": mn, "max": mx,
                "target": {"position": M.to_three((back.x, back.y, p.z + 0.05)), "yawDeg": M.yaw_deg(*M.heading_vec(p.heading)[:2])},
            })
    fin = plats[-1]
    mn, mx = plat_aabb(fin, fin.z - 0.5, fin.z + 3.0, pad=-0.3)
    triggers.append({"id": "finish", "type": "finish", "min": mn, "max": mx})
    # lava catch per section, a few metres under that section's lowest top
    sections = {}
    for p in plats:
        sections.setdefault(p.section, []).append(p)
    for s, ps in sorted(sections.items()):
        low = min(p.z for p in ps)
        cs = [c for p in ps for c in p.corners()]
        mn = (min(c.x for c in cs) - 7, min(c.y for c in cs) - 7, LAVA_Z - 30)
        mx = (max(c.x for c in cs) + 7, max(c.y for c in cs) + 7, low - 3.5)
        a, b = M.aabb_three(mn, mx)
        triggers.append({"id": f"lava_s{s}", "type": "teleport", "min": a, "max": b})
    xs = [c.x for p in plats for c in p.corners()]
    ys = [c.y for p in plats for c in p.corners()]
    a, b = M.aabb_three((min(xs) - 120, min(ys) - 120, LAVA_Z - 60), (max(xs) + 120, max(ys) + 120, LAVA_Z + 1.5))
    triggers.append({"id": "lava", "type": "teleport", "min": a, "max": b})
    return triggers


def main():
    opts = M.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = M.tmp_dir(MAP_ID)
    make_materials(folder)
    # scenery only: the course itself has nothing random in it
    rng = random.Random(1234)
    plats = layout_course()
    start = plats[0]
    fin = plats[-1]
    mid = plats[len(plats) // 2]
    spawn = (start.center.x, start.center.y - 3.0, start.z + 0.05)
    views = {
        "overview": {"location": (start.center.x - 34, start.center.y - 30, 44), "target": (mid.center.x - 6, mid.center.y - 4, -6), "lens": 20},
        "eye": {"location": (spawn[0] + 0.6, spawn[1] + 7.5, spawn[2] + 1.6), "target": (plats[3].center.x, plats[3].center.y + 6, plats[3].z - 0.6),
                "lens": M.world_lens_for_fov(100)},
        "thumb": {"location": (start.center.x - 22, start.center.y - 18, 18), "target": (plats[8].center.x, plats[8].center.y, -2), "lens": 22, "resolution": (960, 540)},
        "finish": {"location": (fin.center.x - 16, fin.center.y - 26, fin.z + 9), "target": (fin.center.x, fin.center.y, fin.z + 2), "lens": 24},
    }
    b = M.MapBuilder(MAP_ID, sink_z=LAVA_Z, vertex_light=True)
    for p in plats:
        if p.kind == "start":
            build_start(b, p)
        elif p.kind == "finish":
            build_finish(b, p)
        else:
            build_platform(b, p)
    build_arches(b, plats)
    build_scenery(b, plats, folder, rng)

    spawns = [{"position": M.to_three(spawn), "yawDeg": 0.0}]
    for dx in (-2.0, 2.0):
        spawns.append({"position": M.to_three((spawn[0] + dx, spawn[1] - 0.5, spawn[2])), "yawDeg": 0.0})
    jumps = len([p for p in plats if p.kind != "start"])
    meta = {
        "id": MAP_ID,
        "name": "Emberdrift",
        "author": "WebStrafe Team",
        "source": "Original map built in Blender by tools/blender/maps/build_bhop_emberdrift.py",
        "license": "Original work (MIT, same as the project)",
        "attribution": "Original layout made for WebStrafe. Stone, rock and roof textures and the sky from Poly Haven (CC0).",
        "spawns": spawns,
        "triggers": make_triggers(plats),
        # autobhop bhop servers run 1000 (sharptimer's bhop config, shavit's normal style)
        "cvars": {"sv_airaccelerate": 1000},
        "modes": ["surf"],
        "difficulty": "intermediate",
        "notes": f"{jumps} jumps, checkpoints every six, lava teleports to the last checkpoint.",
    }
    layout = {
        "id": MAP_ID,
        "note": "generated by build_bhop_emberdrift.py, blender coordinates (z up)",
        "lavaZ": LAVA_Z,
        "platforms": [
            {"index": p.index, "kind": p.kind, "section": p.section, "tag": p.tag,
             "center": [round(p.center.x, 3), round(p.center.y, 3)], "top": p.z,
             "length": p.length, "width": p.width, "heading": p.heading}
            for p in plats
        ],
    }
    M.finish_map(b, ENV, meta, views, opts, layout=layout)


main()
