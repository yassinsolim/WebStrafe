"""Ochre Cut: an AWP and Deagle duel arena in the sunlit courtyard of a fortress on a
limestone coast. blind arches over old plaster, tiled cover in the team colours, a loggia,
bays that open to the sea, gate towers and a hill town on the real calanques of marseille.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/maps/build_aim_ochrecut.py -- [--no-bake] [--no-render] [--no-package]

124 m x 52 m, point symmetric (rotate 180 degrees about the centre to get the
other side). a 92 m mid lane with low cover for AWP duels, rows of tiled blocks
separating it from two side lanes full of crates and cut stone for 10 to 30 m
Deagle fights, and a sniper nest 4.5 m up at each end reached by two 29 degree
stair ramps. team colours: side A teal tiles and floor paint, side B orange.
six spawns per side face the enemy half; bots start on side B.

everything a player can stand on or hide behind is a plain box, shared by render
and collision. mouldings, arches and the town are render only: they stay within
a few centimetres of those boxes or out of reach.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

import archlib as A  # noqa: E402
import maplib as M  # noqa: E402
import probelib as L  # noqa: E402
import proplib as P  # noqa: E402
import terrainlib as T  # noqa: E402
import weatherlib as W  # noqa: E402

MAP_ID = "aim_ochrecut"
TEX_SEED = 53
HALF_X = 26.0
HALF_Y = 62.0
WALL_H = 14.0
NEST_TOP = 4.5

ENV = {
    # square to the long axis, so neither side plays into the sun
    "sun_azimuth": 90.0,
    "sun_elevation": 48.0,
    "sun_strength": 5.0,
    "sun_color": "#ffe6c4",
    "sun_angle": 0.7,
    "sky_strength": 1.0,
    "sky": {
        "panorama": {"path": f"/maps/{MAP_ID}/sky.webp", "intensity": 0.95},
        "zenith": "#3f74b8",
        "horizon": "#dfd4c0",
        "ground": "#a8906c",
        "bake_ground": "#a8906c",
    },
    "bake_ground_scale": 0.5,
    "hemi": {"sky": "#c4d6ea", "ground": "#b89a70", "intensity": 2.4},
    "fog": {"color": "#bccada", "near": 180.0, "far": 10000.0},
    "haze": {"sunColor": "#ffe2b8", "sunStrength": 0.5},
    "exposure": 1.0,
    "grade": {"bloomThreshold": 2.5, "shafts": 0.04, "look": 1.0},
}

TEAL = "#1f7f86"
ORANGE = "#c8622a"


# ---------------------------------------------------------------------------
# textures


def tex_azulejo(folder, name, main, accent):
    """glazed wall tiles, four to a side: an eight petal flower in a ring, quarter
    rings in the corners that join up with the neighbours"""
    count = 4
    tg = M.TexGen(512, TEX_SEED + len(name))
    size = tg.size
    yy, xx = np.mgrid[0:size, 0:size]
    gx, gy = (xx + 0.5) / size * count, (yy + 0.5) / size * count
    x, y = (gx % 1.0) * 2 - 1, (gy % 1.0) * 2 - 1
    r, a = np.hypot(x, y), np.arctan2(y, x)
    aa = 0.03

    def inside(d):
        return 1.0 - M.smoothstep(-aa, aa, d)

    main, accent = M.hex_rgb(main), M.hex_rgb(accent)
    col = np.ones((size, size, 3), np.float32) * M.hex_rgb("#efe6d2")
    corner = np.hypot(1 - np.abs(x), 1 - np.abs(y))
    col = M.mix(col, main, inside(corner - 0.62))
    col = M.mix(col, M.hex_rgb("#efe6d2"), inside(corner - 0.47))
    col = M.mix(col, accent, inside(corner - 0.3))
    col = M.mix(col, main, inside(np.abs(r - 0.74) - 0.045))
    petal = 0.36 + 0.24 * np.cos(8 * a) * np.sign(np.cos(4 * a) + 1.2)
    col = M.mix(col, main, inside(r - petal))
    col = M.mix(col, accent, inside(r - 0.15))
    # hand painted: every tile a little lighter or darker, wear in the glaze
    tone = np.random.default_rng(TEX_SEED).uniform(0.88, 1.05, (count, count))[gy.astype(int), gx.astype(int)]
    col = col * (tone * (0.93 + 0.12 * tg.fbm(9, 4)))[..., None]
    edge = np.maximum(np.abs(x), np.abs(y))
    col = M.mix(col, M.hex_rgb("#8b7c66"), M.smoothstep(0.955, 0.975, edge))
    return M.save_texture(name, np.clip(col, 0, 1), folder)


def tex_banner(folder, name, main):
    """a hanging cloth: pale border, a sun over two bars"""
    tg = M.TexGen(256, TEX_SEED + 20)
    size = tg.size
    yy, xx = np.mgrid[0:size, 0:size]
    # the cloth is four times as tall as it is wide
    x, y = (xx + 0.5) / size - 0.5, ((yy + 0.5) / size - 0.5) * 4
    r, a = np.hypot(x, y - 0.75), np.arctan2(y - 0.75, x)
    cream = M.hex_rgb("#eadfc6")
    col = np.ones((size, size, 3), np.float32) * M.hex_rgb(main)
    ink = ((np.abs(x) > 0.4) & (np.abs(x) < 0.44)) | (r < 0.13) | ((r > 0.17) & (r < 0.24 + 0.06 * np.cos(12 * a)))
    ink |= (np.abs(x) < 0.27) & ((np.abs(y + 0.1) < 0.05) | (np.abs(y + 0.3) < 0.05))
    col = M.mix(col, cream, ink.astype(np.float32))
    fold = 0.86 + 0.14 * np.sin(x * 26 + 1.6 * np.sin(y * 1.7))
    return M.save_texture(name, np.clip(col * (fold * (0.95 + 0.1 * tg.noise(90)))[..., None], 0, 1), folder)


def make_materials(folder):
    M.material("limestone", cc0="limestone", tile=2.6, roughness=0.9, tint=M.lin("#fbeed8"), weight=0.25)
    M.material("travertine", cc0="travertine", tile=4.0, roughness=0.8, tint=M.lin("#fff3e0"), weight=0.25)
    M.material("ashlar", cc0="ashlar", tile=3.2, roughness=0.88, tint=M.lin("#f3efea"), weight=0.25)
    M.material("courses", cc0="courses", tile=2.6, roughness=0.92, tint=M.lin("#f4f0eb"), weight=0.25)
    M.material("rubble", cc0="rubble", tile=2.8, roughness=0.95, tint=M.lin("#f4efe9"), weight=0.25)
    M.material("socle", cc0="socle", tile=3.0, roughness=0.93, tint=M.lin("#f3efea"), weight=0.25)
    M.material("old_plaster", cc0="old_plaster", tile=4.2, roughness=0.94, tint=M.lin("#e6e7ea"), weight=0.25)
    M.material("plaster", cc0="plaster", tile=3.4, roughness=0.92, tint=M.lin("#f6eddf"), weight=0.2)
    M.material("flagstone", cc0="flagstone", tile=3.6, roughness=0.86, tint=M.lin("#fff0dc"))
    M.material("cobble", cc0="cobble", tile=2.4, roughness=0.9, tint=M.lin("#fff0dc"))
    M.material("gravel", cc0="gravel", tile=3.0, roughness=0.95, tint=M.lin("#fff0da"))
    M.material("planks", cc0="planks", tile=1.8, roughness=0.8, weight=0.4)
    M.material("roof_old", cc0="roof_old", tile=3.0, roughness=0.92, tint=M.lin("#ffcdac"), weight=0.04)
    M.material("roof_old_round", cc0="roof_old", tile=3.0, roughness=0.92, tint=M.lin("#ffcdac"), smooth=True, vertex_light=True)
    M.material("kerb", cc0="limestone", tile=2.6, roughness=0.92, tint=M.lin("#a8977f"))
    M.material("tile_teal", image=tex_azulejo(folder, "tile_teal", TEAL, "#d9a441"), tile=1.2, roughness=0.25, weight=0.4)
    M.material("tile_orange", image=tex_azulejo(folder, "tile_orange", ORANGE, "#2f5d7c"), tile=1.2, roughness=0.25, weight=0.4)
    M.material("banner_teal", image=tex_banner(folder, "banner_teal", TEAL), roughness=0.95, weight=0.1, smooth=True)
    M.material("banner_orange", image=tex_banner(folder, "banner_orange", ORANGE), roughness=0.95, weight=0.1, smooth=True)
    M.material("paint_teal", color=M.lin(TEAL), roughness=0.8, weight=0.3)
    M.material("paint_orange", color=M.lin(ORANGE), roughness=0.8, weight=0.3)
    M.material("steel_dark", cc0="steel", tile=2.0, roughness=0.5, metallic=0.0, weight=0.05, tint=M.lin("#968c80"), normal_scale=0.0)
    # old glass with the sky in it, not a hole in the wall
    M.material("shutter", color=M.lin("#6d6353"), roughness=0.35, weight=0.05)
    M.material("clock", image=A.tex_clock(folder), roughness=0.7, weight=0.05, uv_mode="face")
    M.material("water_lake", color=M.lin("#2f6f8c"), roughness=0.12, weight=0.0000001)
    # glaze and cloth stay clean enough to read the team from across the arena
    W.set_wear(tile_teal=0.35, tile_orange=0.35, banner_teal=0.2, banner_orange=0.2, paint_teal=0.5, paint_orange=0.5)


# ---------------------------------------------------------------------------
# point symmetry: everything authored for side A (y < 0) is copied rotated 180 degrees


def rot180(p):
    return (-p[0], -p[1]) + tuple(p[2:])


class Arena:
    def __init__(self, b, props):
        self.b = b
        self.props = props
        self.cover = []  # (center, size, rot) of solid cover, for the layout file

    def solid(self, center, size, rot):
        self.b.collide(M.bm_box(center, size, rot_z=rot))
        self.cover.append({"center": [round(v, 3) for v in center], "size": list(size), "rot": round(rot, 4)})

    def box(self, center, size, mat, chunk, rot=0.0, bevel=0.04, collide=True, mirror=True, face_uv=False, weight=None):
        for k, (c, r) in enumerate(((center, rot), (rot180(center), rot + math.pi))):
            if k == 1 and not mirror:
                break
            side_mat = mat.replace("_teal", "_orange") if k == 1 else mat
            ch = f"{chunk}_{'a' if k == 0 else 'b'}" if mirror else chunk
            self.b.add(M.bm_box(c, size, rot_z=r, bevel=bevel), ch, side_mat, rot_z=r, face_uv=face_uv, weight=weight)
            if collide:
                self.solid(c, size, r)

    def trim(self, center, rot, off, size, mat, chunk, bevel=0.015, weight=None):
        """a render only piece at `off` in the frame of a part that is turned by `rot`"""
        p = A._local(center, rot, off[0], off[1])
        self.box((p[0], p[1], center[2] + off[2]), size, mat, chunk, rot=rot, bevel=bevel, collide=False, weight=weight)

    def cloth(self, top, rot, w, h, chunk):
        """a banner in the team colour, `top` is the middle of its upper edge"""
        for c, r, side, team in ((top, rot, "a", "teal"), (rot180(top), rot + math.pi, "b", "orange")):
            cloth(self.b, c, r, w, h, f"{chunk}_{side}", f"banner_{team}")

    def block(self, center, size, chunk, rot=0.0):
        """solid stone cover with a travertine coping and a foot of the dark stone the walls stand on"""
        self.box(center, size, "courses", chunk, rot=rot, weight=0.6)
        w, d, h = size
        self.trim(center, rot, (0, 0, h / 2 - 0.08), (w + 0.09, d + 0.09, 0.18), "travertine", chunk, weight=0.6)
        self.trim(center, rot, (0, 0, -h / 2 + 0.11), (w + 0.07, d + 0.07, 0.22), "socle", chunk)

    def crate(self, x, y, stack=1, size=1.2, rot=0.0):
        for i in range(stack):
            self.planked((x, y, size * (i + 0.5)), (size, size, size), rot + (0.08 if i else 0.0))

    def planked(self, center, size, rot=0.0):
        """a wooden crate, the scanned one is stretched to fill its box"""
        name = "crate_a" if size[2] > 1.0 else "crate_b"
        full = self.props.size(name)
        for c, r in ((center, rot), (rot180(center), rot + math.pi)):
            self.solid(c, size, r)
            self.props.place(name, (c[0], c[1], c[2] - size[2] / 2), r, tuple(s / f for s, f in zip(size, full)))

    def tiled(self, x, y, rot=0.0, stack=1, chunk="sep"):
        """a wall block in team tiles, the big cover between the lanes"""
        w, d, h = 2.44, 6.06, 2.59
        for i in range(stack):
            c, r = (x, y, h / 2 + h * i), rot + (0.03 if i else 0.0)
            self.box(c, (w, d, h), "ashlar", chunk, rot=r, weight=0.6)
            self.trim(c, r, (0, 0, h / 2 - 0.1), (w + 0.1, d + 0.1, 0.22), "travertine", chunk, weight=0.5)
            self.trim(c, r, (0, 0, -h / 2 + 0.15), (w + 0.08, d + 0.08, 0.3), "socle", chunk)
            for s in (-1, 1):
                for px in (-1.5, 1.5):
                    self.trim(c, r, (s * w / 2, px, 0.02), (0.05, 2.4, 1.5), "tile_teal", chunk, bevel=0.0)
                self.trim(c, r, (0, s * d / 2, 0.02), (1.5, 0.05, 1.5), "tile_teal", chunk, bevel=0.0)


# ---------------------------------------------------------------------------
# courtyard walls


def bm_prism(profile, x0, x1):
    """a (y, z) outline drawn out along local x"""
    return _bm_slab([(x0, y, z) for y, z in profile], [(x1, y, z) for y, z in profile])


def bm_sheet(outline, y0, y1):
    """an (x, z) outline as a slab between two depths"""
    return _bm_slab([(x, y0, z) for x, z in outline], [(x, y1, z) for x, z in outline])


def _bm_slab(near, far):
    bm = bmesh.new()
    a = [bm.verts.new(p) for p in near]
    b = [bm.verts.new(p) for p in far]
    bm.faces.new(a)
    bm.faces.new(list(reversed(b)))
    for i in range(len(a)):
        j = (i + 1) % len(a)
        bm.faces.new((a[i], b[i], b[j], a[j]))
    return M._outward(bm)


def cloth(b, top, rot, w, h, chunk, mat):
    """a hanging cloth facing local -y, its folds open towards the hem"""
    rows, uvs = [], []
    for j in range(9):
        up = j / 8
        row = []
        for i in range(17):
            u = i / 16
            fold = 0.07 * math.sqrt(w) * (1.0 - 0.75 * up) * math.sin(u * 19.0 + 1.7 * math.sin(3.1 * up + top[1]))
            sag = 0.02 * math.sqrt(h) * math.sin(math.pi * u) * (1 - up)
            x, y = A._local(top, rot, (u - 0.5) * w * (1 - 0.05 * math.sin(math.pi * up)), fold)
            row.append((x, y, top[2] - h * (1 - up) - sag))
        rows.append(row)
        uvs.append([(i / 16, up) for i in range(17)])
    b.add_grid(rows, uvs, chunk, mat)


class Wall:
    """one courtyard wall in its own frame: x along it, y = 0 its face, -y the courtyard"""

    def __init__(self, b, side):
        self.b = b
        axis, s = side[0], 1 if side[1] == "+" else -1
        self.origin = (s * HALF_X, 0.0) if axis == "x" else (0.0, s * HALF_Y)
        self.length = 2 * (HALF_Y if axis == "x" else HALF_X)
        self.rot = (-math.pi / 2 if axis == "x" else 0.0) + (math.pi if s < 0 else 0.0)
        self.chunk = "loggia" if side == "x-" else "walls"

    def at(self, x, y):
        return A._local(self.origin, self.rot, x, y)

    def box(self, x, y, z, w, d, h, mat, bevel=0.0, weight=None):
        p = self.at(x, y)
        self.b.add(M.bm_box((p[0], p[1], z), (w, d, h), rot_z=self.rot, bevel=bevel), self.chunk, mat, rot_z=self.rot, weight=weight)

    def put(self, bm, x, y, z, mat, weight=None):
        p = self.at(x, y)
        self.b.add(M._transform(bm, self.rot, (p[0], p[1], z)), self.chunk, mat, rot_z=self.rot, weight=weight)

    def arches(self, n, y, z, height, leg, spring, depth, ring, weight, segments=10):
        """a row of n arches standing on z"""
        bay = self.length / n
        r = bay / 2 - leg
        self.put(A._bm_arcade_tier(self.length, height, 0.0, n, leg, spring, depth, segments), -self.length / 2, y, z, "ashlar", weight)
        for i in range(n):
            self.put(A.bm_arch_stones(r - 0.02, ring, depth + 0.1, 13, STONES), (i + 0.5) * bay - self.length / 2, y, z + spring,
                     "travertine", weight * 0.5)
        for i in range(1, n):
            self.box(i * bay - self.length / 2, y, z + spring - 0.16, leg * 2 + 0.16, depth + 0.26, 0.32, "travertine", 0.02)

    def cornice(self, z, reach, blocks):
        """a moulded string course with a row of blocks under it"""
        half = self.length / 2
        profile = [(0.3, 0.0), (-0.1, 0.0), (-0.1, 0.1), (-reach * 0.55, 0.2), (-reach * 0.75, 0.32), (-reach, 0.36), (-reach, 0.5), (0.3, 0.56)]
        bm = bm_prism(profile, -half, half)
        # its faces are narrower than a lightmap texel, cut short they carry their light per vertex
        cuts = round(self.length / 2.2)
        for i in range(1, cuts):
            bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=(self.length * i / cuts - half, 0, 0), plane_no=(1, 0, 0))
        self.put(bm, 0, 0, z, "travertine")
        n = round(self.length / blocks)
        for i in range(n):
            self.box((i + 0.5) * self.length / n - half, -0.12, z - 0.1, blocks * 0.42, 0.34, 0.2, "travertine")


# bays of the wall towards the sun that open to the terrace and the sea, from its left end
OPEN_BAYS = {"x+": (2, 6, 7, 11)}
STONES = random.Random(5)


def broken_plaster(w, x, half, foot, top):
    """what is left of the plaster in a bay: its lower edge has come off the rubble wall"""
    n = 13
    low = [foot + STONES.uniform(-0.25, 0.35) + 0.9 * math.sin(i * 0.9 + x) ** 2 * STONES.random() for i in range(n)]
    edge = [(-half + 2 * half * i / (n - 1) + (0 if i in (0, n - 1) else STONES.uniform(-0.12, 0.12)), z) for i, z in enumerate(low)]
    w.put(bm_sheet([*edge, (half, top), (-half, top)], 0.23, 0.31), x, 0, 0, "old_plaster", weight=0.4)


def grille(w, x, half, spring):
    """iron bars across an open bay, on the plane that stops the player"""
    n = 22
    for i in range(1, n):
        dx = -half + 2 * half * i / n
        top = spring + math.sqrt(half * half - dx * dx)
        w.box(x + dx, 0.06, top / 2, 0.036, 0.036, top, "steel_dark")
    for z in (0.16, 1.15, 3.2, spring):
        w.box(x, 0.06, z, half * 2, 0.05, 0.07, "steel_dark")


def courtyard_wall(b, side, props):
    w = Wall(b, side)
    n = round(w.length / 8.8)
    bay = w.length / n
    leg, spring = 1.05, 5.2
    half = bay / 2 - leg
    p = w.at(0, 1.0)
    b.collide(M.bm_box((p[0], p[1], WALL_H / 2 + 6), (2.0, w.length + 12, WALL_H + 12) if side[0] == "x" else (w.length + 12, 2.0, WALL_H + 12)))
    # y = 0 is the collision plane. the arcade stands 15 cm proud of it, the wall in its
    # bays lies 30 cm behind it, which is what gives the arches their shadow
    opened = OPEN_BAYS.get(side, ())
    start = 0
    for i in (*opened, n):
        if i > start:
            x0 = start * bay - w.length / 2 - (6.0 if start == 0 else 0.0)
            x1 = i * bay - w.length / 2 + (6.0 if i == n else 0.0)
            w.box((x0 + x1) / 2, 1.15, WALL_H / 2, x1 - x0, 1.7, WALL_H, "rubble", weight=0.4)
        if i < n:
            w.put(A._bm_arcade_tier(bay, WALL_H, 0.0, 1, leg, spring, 1.7, 14), i * bay - w.length / 2, 1.15, 0, "ashlar", 0.4)
        start = i + 1
    w.arches(n, 0.08, 0.0, 10.2, leg, spring, 0.46, 0.62, 0.4, segments=14)
    for i in range(1, n):
        x = i * bay - w.length / 2
        w.box(x, -0.02, 5.4, 0.95, 0.46, 9.0, "ashlar", 0.03)
        w.box(x, 0, 0.5, leg * 2 + 0.1, 0.5, 1.0, "socle", 0.05, weight=0.4)
        w.put(bm_prism([(0.2, 0.0), (-0.28, 0.0), (-0.2, 0.14), (0.2, 0.14)], -leg - 0.1, leg + 0.1), x, 0, 1.0, "travertine")
        # capital: neck ring, bell and abacus
        w.box(x, 0, 9.12, 1.05, 0.54, 0.12, "travertine", 0.03)
        w.put(bm_prism([(0.2, 0.0), (-0.24, 0.0), (-0.42, 0.5), (0.2, 0.5)], -0.56, 0.56), x, 0, 9.25, "travertine")
        w.box(x, 0, 9.83, 1.36, 0.9, 0.16, "travertine", 0.02)
        if i % 2 and not {i - 1, i} & set(opened):
            props.place("lantern_wall", (*w.at(x, -0.24), 3.0), w.rot, cluster="wall", light_at=-0.2)
    w.cornice(10.1, 0.48, 0.62)
    # upper storey: coursed stone between flat piers, a second cornice under the coping
    w.box(0, 0.12, 12.05, w.length, 0.36, 2.9, "courses", weight=0.25)
    for i in range(1, n):
        w.box(i * bay - w.length / 2, 0, 12.05, 0.9, 0.3, 2.9, "ashlar", 0.03)
    w.cornice(13.45, 0.42, 1.1)
    w.box(0, 0.85, 13.98, w.length, 2.3, 0.22, "travertine", 0.05)

    for i in range(n):
        x = (i + 0.5) * bay - w.length / 2
        team = "teal" if w.at(x, 0)[1] < -1.0 or (abs(w.at(x, 0)[1]) <= 1.0 and w.at(x, 0)[0] < 0) else "orange"
        A.window(b, w.origin, w.rot, x, -0.03, 12.0, 1.1, 1.3, (0, -1), w.chunk, "shutter", "travertine")
        # its shutters: most are closed, one leaf stands open here and there
        for s in (-1, 1):
            if STONES.random() < 0.2:
                w.box(x + s * 0.83, -0.08, 12.0, 0.54, 0.05, 1.3, "planks")
            else:
                w.box(x + s * 0.275, -0.12, 12.0, 0.53, 0.05, 1.28, "planks")
                for dz in (-0.42, 0.42):
                    w.box(x + s * 0.275, -0.15, 12.0 + dz, 0.5, 0.04, 0.1, "planks")
        if i in opened:
            grille(w, x, half, spring)
            continue
        kind = i % 4
        broken_plaster(w, x, half, (1.3, 2.6, 0.9, 1.9)[kind], spring + half)
        if kind == 0:
            # an old door under a lunette of tiles
            dw, dd, dh = props.size("castle_door")
            props.place("castle_door", (*w.at(x, 0.24), 0.0), w.rot, (2.5 / dw, min(1.0, 0.26 / dd), 3.55 / dh), cluster="wall",
                        light_at=(0.0, -0.9, 1.6))
            for s in (-1, 1):
                w.box(x + s * 1.45, 0.1, 1.8, 0.42, 0.44, 3.6, "travertine", 0.03)
            w.box(x, 0.08, 3.8, 3.7, 0.5, 0.4, "travertine", 0.03)
            w.box(x, 0.2, 5.3, 1.8, 0.1, 1.8, f"tile_{team}")
            continue
        w.box(x, 0.14, 0.28, half * 2, 0.34, 0.56, "socle", 0.04, weight=0.4)
        if kind == 2:
            w.box(x, 0.2, 3.6, 3.6, 0.1, 3.6, f"tile_{team}")
            for s in (-1, 1):
                w.box(x + s * 1.92, 0.16, 3.6, 0.24, 0.24, 4.08, "travertine", 0.02)
                w.box(x, 0.16, 3.6 + s * 1.92, 3.6, 0.24, 0.24, "travertine", 0.02)
        elif kind == 1:
            A.window(b, w.origin, w.rot, x, 0.2, 5.4, 1.3, 2.2, (0, -1), w.chunk, "shutter", "travertine")
            for s in (-1, 1):
                w.box(x + s * 1.05, 0.18, 5.4, 0.7, 0.12, 2.2, "planks")
            # iron bars in front of the dark
            for k in range(5):
                w.box(x + (k - 2) * 0.24, 0.07, 5.4, 0.03, 0.03, 2.2, "steel_dark")
            for dz in (-0.6, 0.1, 0.8):
                w.box(x, 0.07, 5.4 + dz, 1.3, 0.04, 0.05, "steel_dark")
            iw, thick, ih = props.size("ivy_wall")
            props.place("ivy_wall", (*w.at(x + half * 0.62, 0.22), 0.0), w.rot, (2.4 / iw, min(1.0, 0.4 / thick), 6.0 / ih), cluster="wall",
                        light_at=(0.0, -0.8, 2.5))
        else:
            cloth(b, (*w.at(x, 0.1), 7.6), w.rot, 1.7, 5.4, w.chunk, f"banner_{team}")
            w.box(x, 0.12, 7.62, 2.1, 0.09, 0.09, "steel_dark")
    # what the wind and the rain leave at the foot of a wall
    for i in range(round(w.length / 1.5)):
        x = STONES.uniform(-w.length / 2 + 0.6, w.length / 2 - 0.6)
        name = STONES.choice(("weed_tuft", "grass_tuft", "stones_small", "weed_tuft", "stones_small", "stones_small"))
        size = {"stones_small": 0.6}.get(name, STONES.uniform(0.8, 1.4))
        # lit from above their roots, down in the corner it is nearly black
        props.place(name, (*w.at(x, STONES.uniform(-0.5, -0.32)), 0.0), STONES.uniform(0, math.tau), size, cluster="floor",
                    light_at=(0.0, 0.0, 0.7))
    return w


def loggia(w):
    """covered gallery along the top of the sunlit wall"""
    half = w.length / 2
    n = 2 * round(w.length / 8.8)
    w.box(0, 3.6, WALL_H - 0.3, w.length, 5.0, 0.6, "travertine")
    w.arches(n, 0.9, WALL_H, 4.9, 0.5, 2.7, 0.6, 0.3, 0.08)
    w.box(0, 0.9, WALL_H + 0.45, w.length, 0.36, 0.9, "travertine", weight=0.05)
    # close enough behind the arches for the sun to reach it
    w.box(0, 3.5, WALL_H + 3.2, w.length, 0.4, 6.4, "old_plaster", weight=0.08)
    w.box(0, 0.7, WALL_H + 5.0, w.length + 0.4, 1.3, 0.3, "travertine", 0.03)
    w.put(bm_prism([(-0.4, 5.1), (6.0, 7.5), (6.0, 7.75), (-0.4, 5.35)], -half - 0.5, half + 0.5), 0, 0, WALL_H, "roof_old")
    # rafter ends under the eave, cloths aired over the parapet
    rafters = round(w.length / 1.1)
    for i in range(rafters):
        w.box((i + 0.5) * w.length / rafters - half, -0.1, WALL_H + 5.08, 0.14, 0.9, 0.16, "planks")
    for i in range(2, n, 5):
        x = (i + 0.5) * w.length / n - half
        cloth(w.b, (*w.at(x, 0.62), WALL_H + 0.95), w.rot, 1.7, 1.9, w.chunk, f"banner_{'teal' if w.at(x, 0)[1] < 0 else 'orange'}")


def light_arcade(w):
    """open arches on the wall the sun comes over, their light lands along the lane"""
    w.arches(round(w.length / 8.8), 1.0, WALL_H, 6.9, 1.0, 2.5, 1.2, 0.5, 0.08, segments=14)
    w.box(0, 1.0, WALL_H + 7.05, w.length + 0.4, 1.8, 0.4, "travertine", 0.05)


def gate_front(w, b):
    """merlons and two drum towers over the wall behind a nest"""
    for i in range(20):
        x = (i + 0.5) * w.length / 20 - w.length / 2
        w.box(x, 0.3, WALL_H + 0.65, 1.4, 0.7, 1.3, "courses", 0.04, weight=0.05)
        w.box(x, 0.3, WALL_H + 1.36, 1.56, 0.86, 0.14, "travertine", 0.03)
    for s in (-1, 1):
        x = s * 17.5
        A.round_tower(b, w.at(x, 7.0), 5.2, 27.0, 4.0, w.chunk, "courses", "travertine", roof="roof_old", dark="shutter", weight=0.12, segments=36)
        # a long banner down the arena side of each tower
        cloth(b, (*w.at(x, 1.5), 24.4), w.rot, 2.2, 8.0, w.chunk, f"banner_{'teal' if w.origin[1] < 0 else 'orange'}")
        w.box(x, 1.55, 24.5, 2.7, 0.16, 0.16, "steel_dark")


# ---------------------------------------------------------------------------
# the town outside


def dome(b, c, radius, z, chunk, roof, trim, segments=20, rings=6):
    """ribbed cupola with a stone lantern"""
    bm = bmesh.new()
    rows = []
    for k in range(rings):
        t = k / rings * math.pi / 2
        rows.append([bm.verts.new((c[0] + math.cos(math.tau * i / segments) * radius * math.cos(t),
                                   c[1] + math.sin(math.tau * i / segments) * radius * math.cos(t),
                                   z + radius * 1.12 * math.sin(t))) for i in range(segments)])
    for k in range(rings - 1):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new((rows[k][i], rows[k][j], rows[k + 1][j], rows[k + 1][i]))
    bm.faces.new(list(reversed(rows[0])))
    bm.faces.new(rows[-1])
    b.add(M._outward(bm), chunk, roof)
    top = z + radius * 1.1
    b.add(M.bm_cylinder(c, radius * 0.2, top - 0.8, top + radius * 0.45, segments=8), chunk, trim, weight=0.05)
    b.add(M.bm_cylinder(c, radius * 0.27, top + radius * 0.45, top + radius * 0.85, segments=8, radius_top=0.05), chunk, roof)


# the survey is turned so that the cove it looks out on lies straight behind the wall
# that opens to the sun
SEA_BEARING = math.radians(21.0)
SEA_Z = -38.0


def shape_land(x, y, z):
    """the survey made to fit: the town's hill has to show over the wall and the loggia,
    a spur between the terrace and the sea is taken down, nothing pokes into the court"""
    town = M.smoothstep(-28.0, -40.0, x) * M.smoothstep(-140.0, -105.0, x) * M.smoothstep(120.0, 86.0, np.abs(y))
    z = z + town * np.maximum(12.6 + 0.35 * (-34.0 - x) - z, 0.0)
    spur = M.smoothstep(62.0, 82.0, x) * M.smoothstep(-22.0, -6.0, y) * M.smoothstep(96.0, 62.0, y)
    z = z - spur * np.maximum(z + 9.0, 0.0) * 0.8
    out = np.maximum(np.maximum(-28.5 - x, x - 38.0), np.abs(y) - 64.5)
    return np.where(out < 0.0, np.minimum(z, -3.2), z)


def terrace(b, props):
    """the walk outside the open bays: paving, a parapet, trees in pots, then the drop to the cove"""
    x0, x1 = HALF_X + 2.0, 37.0
    b.add(M.bm_box_mm((x0 - 0.1, -HALF_Y, -0.8), (x1, HALF_Y, -0.02)), "terrace", "cobble", weight=0.12)
    b.add(M.bm_box_mm((x1, -HALF_Y - 4.0, -9.0), (x1 + 1.0, HALF_Y + 4.0, 0.7)), "terrace", "courses", weight=0.08)
    b.add(M.bm_box_mm((x1 - 0.12, -HALF_Y - 4.0, 0.7), (x1 + 1.12, HALF_Y + 4.0, 0.88)), "terrace", "travertine", weight=0.08)
    for y in range(-60, 61, 6):
        b.add(M.bm_box((x1 + 0.5, float(y), 0.62), (1.3, 1.1, 0.9), bevel=0.05), "terrace", "travertine", weight=0.08)
    rng = random.Random(17)
    for i, y in enumerate(range(-57, 58, 6)):
        name = ("pot_clay", "vase", "potted_plant", "planter_box")[i % 4]
        props.place(name, (x1 - rng.uniform(0.7, 1.0), y + 0.6, -0.02), rng.uniform(-0.3, 0.3), 1.2, cluster="outside")
    for y in (-47.5, -22.0, 22.0, 47.5):
        props.place("statue", (x1 - 1.2, y, -0.02), -math.pi / 2, cluster="outside")


def build_town(b, ter):
    """houses, church and keep on the survey. returns the plots, (x, y, radius), that trees keep off"""
    rng = random.Random(29)
    walls = ("old_plaster", "plaster", "rubble", "old_plaster", "ashlar")
    plots = []

    def plot(x, y, radius, level=None):
        plots.append((x, y, radius + 1.0))
        return ter.flatten(x, y, radius, level)

    def town_house(p, rot, w, d, h):
        base = plot(*p, max(w, d) * 0.55)
        A.house(b, p, rot, w, d, h, base, rng, "town", rng.choice(walls), "travertine", "roof_old", "shutter", caps=True)

    # streets climbing the hill behind the loggia, side on so their fronts take the sun
    for row, x in enumerate((-46.0, -62.0, -80.0)):
        y = -74.0 + row * 5.0
        while y < 76.0:
            w = rng.uniform(8.0, 13.0)
            p = (x + rng.uniform(-2.5, 2.5), y + w / 2)
            y += w + rng.choice((0.4, 1.2, 4.0))
            if abs(p[1] - 16.0) < 9.0 and row == 0:
                continue
            town_house(p, math.pi / 2 + rng.uniform(-0.08, 0.08), w, rng.uniform(8.0, 10.5), rng.uniform(7.5, 13.0))
    A.bell_tower(b, (-45.0, 16.0), 0.0, 7.5, plot(-45.0, 16.0, 5.0) - 4.0, 56.0, "town", "courses", "travertine", "roof_old",
                 "shutter", "steel_dark", clock="clock")

    # farms on the far side of the cove, seen through the bays and from the nests
    far = random.Random(31)
    placed = 0
    while placed < 20:
        p = (far.uniform(75.0, 260.0), far.uniform(-190.0, 190.0))
        bearing = math.atan2(p[1], p[0])
        slope = math.hypot(ter.height(p[0] + 5, p[1]) - ter.height(p[0] - 5, p[1]), ter.height(p[0], p[1] + 5) - ter.height(p[0], p[1] - 5)) / 10
        if abs(bearing) < 0.2 or ter.height(*p) < -8.0 or slope > 0.45 or any(math.dist(p, q[:2]) < q[2] + 9.0 for q in plots):
            continue
        town_house(p, bearing - math.pi / 2 + far.uniform(-0.3, 0.3), far.uniform(9.0, 15.0), far.uniform(8.0, 10.0), far.uniform(5.5, 9.0))
        placed += 1
    # a watch tower on the highest ground beside the cove
    look = max(((150.0 + i * 8.0, -30.0 - j * 8.0) for i in range(10) for j in range(8)), key=lambda q: ter.height(*q))
    z = plot(*look, 6.0)
    A.round_tower(b, look, 4.4, z + 15.0, z - 3.0, "town", "courses", "travertine", dark="shutter")

    # behind side A: the church, its cupola over the gate
    church = (3.0, -96.0)
    z = plot(*church, 18.0, 11.0)
    b.add(M.bm_box((church[0], church[1], z + 5.0), (17.0, 30.0, 22.0)), "town", "old_plaster", weight=0.05)
    A.gable_roof(b, church, math.pi / 2, 30.0, 17.0, z + 16.0, 5.0, "town", "roof_old", "old_plaster")
    A.ridge_caps(b, church, math.pi / 2, 31.2, z + 21.28, "town", "roof_old", radius=0.26)
    b.add(M.bm_box((church[0], church[1] + 15.1, z + 15.7), (17.6, 0.6, 0.7), bevel=0.06), "town", "travertine", weight=0.05)
    for dx in (-8.1, -3.0, 3.0, 8.1):
        b.add(M.bm_box((church[0] + dx, church[1] + 15.1, z + 7.0), (0.9, 0.5, 17.0), bevel=0.05), "town", "travertine", weight=0.05)
    for dx, h in ((-5.5, 3.4), (0.0, 5.0), (5.5, 3.4)):
        A.window(b, church, 0.0, dx, 15.0, z + 10.0, h * 0.42, h, (0, 1), "town", "shutter", "travertine")
    b.add(M.bm_cylinder((church[0], church[1] + 6.0), 7.6, z + 16.0, z + 25.0, segments=20), "town", "ashlar", weight=0.14)
    b.add(M.bm_cylinder((church[0], church[1] + 6.0), 8.1, z + 24.4, z + 25.3, segments=20), "town", "travertine", weight=0.03)
    for i in range(10):
        t = math.tau * (i + 0.5) / 10
        b.add(M.bm_box((church[0] + math.cos(t) * 7.55, church[1] + 6.0 + math.sin(t) * 7.55, z + 21.2), (0.4, 1.5, 3.6), rot_z=t), "town",
              "shutter", rot_z=t)
    dome(b, (church[0], church[1] + 6.0), 8.0, z + 25.3, "town", "roof_old", "travertine")
    A.bell_tower(b, (-15.0, -90.0), 0.0, 6.0, plot(-15.0, -90.0, 4.0, 11.0) - 4.0, 50.0, "town", "courses", "travertine", "roof_old", "shutter",
                 "steel_dark", spire=1.9)

    # behind side B: the keep
    keep = (-12.0, 98.0)
    z = plot(*keep, 16.0, 12.0)
    A.rampart(b, (keep[0] - 9.0, keep[1]), (keep[0] + 9.0, keep[1]), z + 27.0, z - 4.0, "town", "courses", "travertine", thick=18.0)
    for dx in (-3.6, 3.6):
        for dz in (12.0, 20.0):
            A.window(b, (keep[0], keep[1]), 0.0, dx, -9.0, z + dz, 1.6, 3.4, (0, -1), "town", "shutter", "travertine")
    for sx in (-1, 1):
        for sy in (-1, 1):
            A.round_tower(b, (keep[0] + sx * 9.0, keep[1] + sy * 9.0), 3.2, z + 35.0, z - 4.0, "town", "courses", "travertine",
                          roof="roof_old", dark="shutter", segments=28)
    return plots


def plant(ter, props, plots):
    """pines and scrub where the photograph shows them, olives and cypresses by the houses"""
    rng = random.Random(41)

    def free(x, y, room):
        if -31.0 < x < 39.5 and abs(y) < 67.0:
            return False
        return all(math.dist((x, y), q[:2]) > q[2] + room for q in plots)

    def grow(name, x, y, scale):
        side = "sea" if x > 0 else "town"
        reach = 70.0 if name.startswith("boulder") else 135.0
        if math.hypot(x, y) > reach and "far" in props.about[name]["tris"]:
            name, side = f"{name}_far", f"far_{side}"
        props.place(name, (x, y, ter.height(x, y) - 0.15), rng.uniform(0, math.tau), scale, cluster=side)

    # a line of cypresses over the loggia and beside the gates
    for i in range(15):
        x, y = -35.5 + rng.uniform(-1.0, 1.0), -62.0 + i * 8.9 + rng.uniform(-2.0, 2.0)
        if free(x, y, -1.0):
            grow("cypress", x, y, rng.uniform(0.95, 1.35))
    for s in (-1, 1):
        for _ in range(6):
            x, y = rng.uniform(12.0, 34.0), s * rng.uniform(72.0, 84.0)
            if free(x, y, 0.0):
                grow("cypress", x, y, rng.uniform(1.0, 1.4))
    # down the slope below the terrace, leaving the view of the water open
    for _ in range(46):
        x, y = rng.uniform(43.0, 80.0), rng.uniform(-85.0, 85.0)
        name = rng.choice(("olive_a", "olive_b", "cypress", "olive_a", "pine_umbrella"))
        if free(x, y, 1.0) and abs(math.atan2(y, x)) > 0.16:
            grow(name, x, y, rng.uniform(0.8, 1.2) * (0.6 if name == "cypress" else 1.0))
    for q in plots:
        a = rng.uniform(0, math.tau)
        x, y = q[0] + math.cos(a) * (q[2] + 1.5), q[1] + math.sin(a) * (q[2] + 1.5)
        if free(x, y, 0.0):
            grow(rng.choice(("cypress", "olive_b", "cypress")), x, y, rng.uniform(0.7, 1.1))
    woods = 0
    for _ in range(20000):
        x, y = rng.uniform(-240.0, 420.0), rng.uniform(-300.0, 300.0)
        r, g, _b = ter.look_up(ter.albedo, x, y)
        if ter.height(x, y) < SEA_Z + 3.0 or not free(x, y, 1.0) or (abs(math.atan2(y, x)) < 0.12 and x > 0):
            continue
        # dark and greener than it is red: canopy
        if g < 0.13 and g > r * 0.98:
            grow("pine_umbrella" if rng.random() < 0.72 else "olive_a", x, y, rng.uniform(0.6, 1.1))
            woods += 1
        if woods == 520:
            break
    for _ in range(150):
        x, y = rng.uniform(40.0, 95.0), rng.uniform(-90.0, 90.0)
        if free(x, y, 0.5):
            grow(rng.choice(("shrub_a", "shrub_b", "shrub_c", "boulder_a", "boulder_b")), x, y, rng.uniform(0.7, 1.5))
    print(f"[maps] {woods} woodland trees, {len(props.places)} props")


# ---------------------------------------------------------------------------
# courtyard


def build_floor(b):
    """one collision slab. on it paving down the middle, cobbles under the tiled blocks,
    gravel in the side lanes, all with their tops at z = 0"""
    b.collide(M.bm_box((0, 0, -0.5), (HALF_X * 2 + 2, HALF_Y * 2 + 2, 1.0)))
    for x0, x1, mat in ((-7.4, 7.4, "flagstone"), (7.4, 11.6, "cobble"), (-11.6, -7.4, "cobble"),
                        (11.6, 24.4, "gravel"), (-24.4, -11.6, "gravel"), (24.4, 26.4, "cobble"), (-26.4, -24.4, "cobble")):
        b.add(M.bm_box_mm((x0, -HALF_Y, -0.5), (x1, HALF_Y, 0.0)), "floor", mat, bottom_weight=0.001, weight=1.0)
    # kerbs, worn level with the paving and as dusty as it is
    for x in (-24.4, -11.6, -7.4, 7.4, 11.6, 24.4):
        for i in range(62):
            y = -HALF_Y + 1.0 + i * 2.0
            b.add(M.bm_box((x + STONES.uniform(-0.02, 0.02), y, 0.0), (0.3, 1.98, 0.016)), "floor", "kerb", bottom_weight=0.001)
    # a compass set into the paving where the lanes meet
    for r0, r1, mat in ((4.6, 5.0, "travertine"), (3.3, 3.5, "travertine")):
        pts = [(math.cos(math.tau * i / 40) * r, math.sin(math.tau * i / 40) * r) for r in (r0, r1) for i in range(40)]
        bm = bmesh.new()
        vs = [bm.verts.new((x, y, 0.005)) for x, y in pts]
        for i in range(40):
            j = (i + 1) % 40
            bm.faces.new((vs[i], vs[40 + i], vs[40 + j], vs[j]))
        b.add(bm, "floor", mat, weight=0.5)
    for i in range(8):
        a = math.tau * i / 8
        long = 3.2 if i % 2 == 0 else 2.0
        for s in (-1, 1):
            bm = bmesh.new()
            tip, side = (math.cos(a) * long, math.sin(a) * long), (math.cos(a + s * 0.39) * 0.9, math.sin(a + s * 0.39) * 0.9)
            tri = [(0.0, 0.0), side, tip] if s < 0 else [(0.0, 0.0), tip, side]
            bm.faces.new([bm.verts.new((x, y, 0.006)) for x, y in tri])
            b.add(bm, "floor", ("paint_teal" if math.sin(a) < -0.01 or (abs(math.sin(a)) < 0.01 and math.cos(a) < 0) else "paint_orange")
                  if s < 0 else "travertine", weight=0.5)


def build_nest(a, b):
    """sniper nest A at the back centre: platform, parapet, tiled roof, two stair ramps"""
    y0, y1 = -HALF_Y + 2.0, -52.0
    x0 = 6.0
    ch = "nest"
    a.box((0, (y0 + y1) / 2, NEST_TOP / 2), (x0 * 2, y1 - y0, NEST_TOP), "limestone", ch, bevel=0.05, weight=0.5)
    # the front: piers, a tile panel each side, a banner under the window
    for x in (-5.6, -1.7, 1.7, 5.6):
        a.box((x, y1, NEST_TOP / 2), (0.7, 0.16, NEST_TOP), "travertine", ch, collide=False, bevel=0.02)
    for s in (-1, 1):
        a.box((s * 3.65, y1, 2.3), (2.4, 0.08, 2.4), "tile_teal", ch, collide=False, bevel=0.0)
    a.cloth((0.0, y1 + 0.1, 4.2), math.pi, 1.1, 3.7, ch)
    a.box((0, y1, NEST_TOP - 0.1), (x0 * 2 + 0.06, 0.2, 0.22), "travertine", ch, collide=False, bevel=0.02)
    # parapet with a centre window: two low blocks leave a 2 m slot
    for x in (-3.5, 3.5):
        a.box((x, y1 + 0.35, NEST_TOP + 0.6), (5.0, 0.7, 1.2), "limestone", ch)
        a.box((x, y1 + 0.35, NEST_TOP + 1.13), (5.06, 0.78, 0.16), "travertine", ch, collide=False, bevel=0.02)
    a.box((0, y1 + 0.35, NEST_TOP + 0.2), (2.0, 0.7, 0.4), "travertine", ch)
    # side parapets on the stair side
    for s in (-1, 1):
        a.box((s * (x0 - 0.3), y1 - 1.6, NEST_TOP + 0.55), (0.6, 2.6, 1.1), "limestone", ch)
        a.box((s * (x0 - 0.3), y1 - 1.6, NEST_TOP + 1.03), (0.68, 2.66, 0.16), "travertine", ch, collide=False, bevel=0.02)
    # iron railing along the open back and stair tops
    for s in (-1, 1):
        a.box((s * (x0 - 0.1), y0 + 1.8, NEST_TOP + 1.05), (0.08, 3.4, 0.08), "steel_dark", ch, collide=False, bevel=0.0)
        for yy in (y0 + 0.3, y0 + 3.3):
            a.box((s * (x0 - 0.1), yy, NEST_TOP + 0.55), (0.08, 0.08, 1.1), "steel_dark", ch, collide=False, bevel=0.0)
    # roof on four posts
    cy1 = y0 + 4.6
    for sx in (-1, 1):
        for yy in (y0 + 0.6, cy1):
            a.box((sx * (x0 - 0.5), yy, NEST_TOP + 2.0), (0.24, 0.24, 4.0), "travertine", ch, collide=False, bevel=0.02)
    centre = (0.0, (y0 + cy1) / 2 + 0.2)
    for c, r, chs in ((centre, 0.0, f"{ch}_a"), (rot180(centre), math.pi, f"{ch}_b")):
        A.pyramid_roof(b, c, r, x0 * 2, cy1 - y0 + 0.2, NEST_TOP + 4.25, 1.9, chs, "roof_old", "planks", over=0.6, weight=0.1)
    # stair ramps down both sides against the back wall: 4.5 m over 8 m, about 29 degrees
    run = 8.0
    for s in (-1, 1):
        cx = s * (x0 + run / 2)
        cy = y0 + 1.6
        rot = math.pi / 2 if s > 0 else -math.pi / 2
        for k, (c, r) in enumerate((((cx, cy), rot), (rot180((cx, cy)), rot + math.pi))):
            chs = f"{ch}_{'a' if k == 0 else 'b'}"
            wedge = M.bm_wedge((c[0], c[1], 0.0), (3.2, run, NEST_TOP), rot_z=r)
            b.collide(wedge)
            steps = 12
            for i in range(steps):
                t0 = i / steps
                p = A._local(c, r, 0.0, -run / 2 + run * (t0 + 0.5 / steps))
                h = NEST_TOP * (i + 1) / steps
                b.add(M.bm_box((p[0], p[1], h / 2), (3.2, run / steps + 0.01, h), rot_z=r, bevel=0.02), chs, "limestone", rot_z=r)
            # stringer rail on the open side, away from the back wall
            p = A._local(c, r, s * 1.65, 0.0)
            ang = math.atan2(NEST_TOP, run)
            bm = M.bm_box((0, 0, 0), (0.08, math.hypot(run, NEST_TOP), 0.08), rot_x=ang)
            M._transform(bm, r, (p[0], p[1], NEST_TOP / 2 + 1.0))
            b.add(bm, chs, "steel_dark", rot_z=r)


def build_cover(a, rng):
    # spawn shield in front of the mid spawns, blocks the enemy nest's view
    a.block((0, -45.0, 1.1), (10.0, 1.2, 2.2), "mid")
    # mid lane: low walls and blocks, keeping the x = 0 line open nest to nest
    a.block((-3.2, -30.0, 0.6), (4.0, 0.9, 1.2), "mid")
    a.block((4.2, -14.0, 1.1), (3.0, 1.6, 2.2), "mid")
    a.block((-4.6, -4.0, 0.9), (2.6, 2.6, 1.8), "mid", rot=0.2)
    a.crate(3.6, -36.0, stack=1)
    a.crate(-5.6, -20.0, stack=2)
    # separator rows: tiled blocks with gaps at y = -24 and y = -6 to cross between lanes
    for x in (9.5, -9.5):
        a.tiled(x, -39.0)
        a.tiled(x, -30.5, stack=2 if x > 0 else 1)
        a.tiled(x, -15.0)
        a.tiled(x, 6.0 if x > 0 else 3.0, rot=0.0)
    # side lanes: crates, stone and low walls every 8 to 12 m, alternating sides
    lane = [
        (20.0, -40.0, "crate", 2), (15.5, -33.0, "wall", 0), (23.0, -25.0, "block", 0),
        (16.5, -17.0, "crate", 1), (21.5, -10.0, "wall", 0), (14.8, -3.0, "block", 0),
        (-20.5, -40.5, "block", 0), (-15.5, -34.0, "crate", 2), (-22.5, -26.5, "wall", 0),
        (-16.0, -18.5, "block", 0), (-21.0, -11.0, "crate", 1), (-14.8, -4.5, "wall", 0),
    ]
    for x, y, kind, n in lane:
        if kind == "crate":
            a.crate(x, y, stack=n, rot=rng.uniform(-0.2, 0.2))
            a.crate(x + 1.3, y + 0.2, stack=1, rot=rng.uniform(-0.2, 0.2))
        elif kind == "wall":
            a.block((x, y, 0.6), (5.0, 0.9, 1.2), "lanes")
        else:
            a.block((x, y, 0.95), (2.4, 1.5, 1.9), "lanes", rot=rng.uniform(-0.15, 0.15))
    # low boxes as steps up onto crate stacks (0.6 m, jumpable)
    a.planked((18.3, -40.0, 0.3), (1.2, 1.2, 0.6))
    a.planked((-15.5, -35.8, 0.3), (1.2, 1.2, 0.6))
    # centre line pieces (their mirror is themselves, so author half of them)
    c = (19.0, 0.0, 1.5)
    a.block(c, (5.0, 7.0, 3.0), "centre", rot=0.0)
    for s in (-1, 1):
        for y in (-1.75, 1.75):
            a.trim(c, 0.0, (s * 2.5, y, 0.0), (0.05, 2.6, 1.8), "tile_teal", "centre", bevel=0.0)
        a.trim(c, 0.0, (0.0, s * 3.5, 0.0), (3.4, 0.05, 1.8), "tile_teal", "centre", bevel=0.0)
    a.block((-4.2, 1.5, 0.9), (1.4, 3.6, 1.8), "centre", rot=0.1)


def build_markings(a):
    # team floor paint: spawn boxes and lane arrows, render only
    for x in (-19.0, -11.0, 11.0, 19.0):
        a.box((x, -52.0, 0.006), (4.0, 0.25, 0.012), "paint_teal", "paint", collide=False, bevel=0.0)
    a.box((0.0, -47.2, 0.006), (9.0, 0.3, 0.012), "paint_teal", "paint", collide=False, bevel=0.0)
    for y in (-40.0, -28.0):
        for s in (-1, 1):
            a.box((s * 0.7, y, 0.006), (1.6, 0.25, 0.012), "paint_teal", "paint", rot=s * 0.6, collide=False, bevel=0.0)


def dress_walls(walls, props):
    """pots, benches and stores along the foot of the walls, all within an arm's length of them:
    nobody runs there and none of it covers anybody"""
    rng = random.Random(41)

    def put(w, name, x, scale, front=0.03, z=0.0, turn=0.0, depth=None):
        """`front` is how far its back stays off the collision plane"""
        y = -front - (props.size(name)[1] * scale / 2 if depth is None else depth)
        props.place(name, (*w.at(x, y), z), w.rot + turn, scale, cluster="court", light_at=(0.0, -0.5, 1.0))

    def bench(w, x):
        for s in (-1, 1):
            w.box(x + s * 0.68, -0.36, 0.2, 0.18, 0.36, 0.4, "travertine", bevel=0.015)
        w.box(x, -0.36, 0.46, 1.9, 0.46, 0.13, "travertine", bevel=0.025)

    def fallen(w, x, count):
        """blocks that came off the wall, the first ones flat on the ground, the last on top of them"""
        for k in range(count):
            size = (rng.uniform(0.34, 0.58), rng.uniform(0.24, 0.36), rng.uniform(0.2, 0.28))
            on_top = count > 2 and k == count - 1
            along = 0.0 if on_top else (k - (count - 1) / 2) * 0.62 + rng.uniform(-0.08, 0.08)
            tilt = rng.uniform(-0.09, 0.09)
            bm = M.bm_box((0, 0, 0), size, rot_z=rng.uniform(-0.5, 0.5), bevel=0.03, rot_x=tilt, rot_y=rng.uniform(-0.09, 0.09))
            w.put(bm, x + along, rng.uniform(-0.42, -0.34), size[2] * 0.46 + (0.23 if on_top else 0.0), "kerb")

    for side, w in walls.items():
        n = round(w.length / 8.8)
        bay = w.length / n
        opened = OPEN_BAYS.get(side, ())
        for i in range(1, n):
            x = i * bay - w.length / 2
            # the stairs and the nest stand along the end walls
            if side[0] == "y" and abs(x) < 15.5:
                continue
            if i % 3 == 0:
                put(w, "planter_box", x, 1.3, front=0.3)
                put(w, "cypress", x, rng.uniform(0.26, 0.34), front=0.3, z=0.42, turn=rng.uniform(0, math.tau), depth=0.27)
            elif i % 3 == 1:
                put(w, "pot_clay", x, 1.35, front=0.3)
                put(w, "olive_a", x, rng.uniform(0.27, 0.33), front=0.3, z=0.45, turn=rng.uniform(0, math.tau), depth=0.36)
            else:
                put(w, "vase", x - 0.5, 2.0, front=0.3)
                put(w, "potted_plant", x + 0.45, 0.9, front=0.3)
        for i in range(n):
            x = (i + 0.5) * bay - w.length / 2
            if i in opened or (side[0] == "y" and abs(x) < 15.5):
                continue
            if i % 4 == 0:
                for s in (-1, 1):
                    put(w, "vase", x + s * 2.1, 2.2)
            elif i % 4 == 2:
                bench(w, x)
            elif i % 4 == 3:
                s = rng.choice((-1, 1))
                put(w, "crate_b", x + s * 2.6, 0.72, turn=rng.uniform(-0.06, 0.06))
                put(w, "crate_b", x + s * 1.8, 0.62, turn=rng.uniform(-0.12, 0.12))
                put(w, "crate_b", x + s * 2.5, 0.55, z=0.72, turn=rng.uniform(-0.2, 0.2))
            for _ in range(2):
                put(w, "stones_small", x + rng.uniform(-3.0, 3.0), rng.uniform(0.8, 1.2), front=0.05, turn=rng.uniform(0, math.tau))
            if i % 4 == 1:
                fallen(w, x + rng.uniform(-1.8, 1.8), 4)
            elif i % 4 == 2:
                fallen(w, x + rng.choice((-2.4, 2.4)), 2)


def build_props(a, b):
    # flagpoles in the four corners, their banners hang side on to the arena
    for x, y in ((22.0, -58.0), (-22.0, -58.0)):
        a.box((x, y, 6.0), (0.35, 0.35, 12.0), "planks", "props", collide=True, bevel=0.03, weight=0.6)
        a.box((x, y, 0.3), (0.42, 0.42, 0.6), "travertine", "props", collide=False, bevel=0.02)
        a.box((x, y + 0.28, 11.3), (1.9, 0.1, 0.1), "planks", "props", collide=False, bevel=0.0)
        a.cloth((x, y + 0.24, 11.25), math.pi, 1.5, 6.0, "props")
    # casks by the tiled blocks
    size = a.props.size("barrel")
    for x, y in ((12.4, -35.0), (-12.3, -22.0), (12.6, -9.5)):
        for c in ((x, y), rot180((x, y))):
            a.props.place("barrel", (*c, 0.0), x + y, (0.66 / size[0], 0.66 / size[1], 0.9 / size[2]))
            b.collide(M.bm_cylinder(c, 0.3, 0.0, 0.9, segments=10))
    # flat litter only: nothing here may look as if it stopped a player or a bullet
    rng = random.Random(23)
    for _ in range(90):
        side = rng.choice((-1, 1))
        x, y = side * rng.choice((7.5, 11.7, 24.3, rng.uniform(12.5, 23.5))), rng.uniform(-58.0, 58.0)
        a.props.place(rng.choice(("stones_small", "weed_tuft", "stones_small")), (x + rng.uniform(-0.2, 0.2), y, 0.0), rng.uniform(0, math.tau),
                      rng.uniform(0.35, 0.6), cluster="floor")


def main():
    opts = M.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = M.tmp_dir(MAP_ID)
    make_materials(folder)
    rng = random.Random(11)
    groups = {f"{part}_{s}": f"cover_{s}" for part in ("centre", "lanes", "mid", "sep", "props", "nest", "paint") for s in "ab"}
    b = M.MapBuilder(MAP_ID, vertex_light=True, groups=groups)
    props = P.Props()
    a = Arena(b, props)
    build_floor(b)
    walls = {side: courtyard_wall(b, side, props) for side in ("x+", "x-", "y+", "y-")}
    # the crates were turned by the 109th number of this seed on, records and layout depend on it
    for _ in range(108):
        rng.random()
    build_nest(a, b)
    build_cover(a, rng)
    build_markings(a)
    build_props(a, b)
    loggia(walls["x-"])
    light_arcade(walls["x+"])
    gate_front(walls["y-"], b)
    gate_front(walls["y+"], b)
    ter = T.Terrain(MAP_ID, (math.cos(SEA_BEARING), -math.sin(SEA_BEARING)), tone=((1.15, 1.07, 0.9), 0.97, 1.2))
    ter.shape(shape_land)
    dress_walls(walls, props)
    terrace(b, props)
    plots = build_town(b, ter)
    ter.build(80000, near=(-150.0, 330.0, -200.0, 200.0), below=SEA_Z - 1.5, clear=(-HALF_X - 1.0, 37.0, -HALF_Y - 1.0, HALF_Y + 1.0, -0.3))
    plant(ter, props, plots)
    sea = [[(x, y * (x / 4000.0 + 0.5), SEA_Z) for x in (150.0, 9000.0)] for y in (-3000.0, 0.0, 3000.0)]
    b.add_grid(sea, [[(p[0] / 40.0, p[1] / 40.0) for p in row] for row in sea], "ws_water", "water_lake")

    side_a = [(-19.0, -55.0), (-11.0, -51.5), (-3.2, -48.5), (3.2, -48.5), (11.0, -51.5), (19.0, -55.0)]
    spawns = []
    for side, pts in (("a", side_a), ("b", [rot180(p) for p in side_a])):
        for x, y in pts:
            yaw = M.yaw_deg(0.0, 1.0) if side == "a" else M.yaw_deg(0.0, -1.0)
            spawns.append({"position": M.to_three((x, y, 0.05)), "yawDeg": yaw, "side": side})
    meta = {
        "id": MAP_ID,
        "name": "Ochre Cut",
        "author": "WebStrafe Team",
        "source": "Original map built in Blender by tools/blender/maps/build_aim_ochrecut.py",
        "license": "Original work (MIT, same as the project)",
        "attribution": "Original layout and models made for WebStrafe. Stone, wood, plants and sky photography from Poly Haven (CC0). "
                       "Terrain and aerial photograph: IGN RGE ALTI and BD ORTHO (Licence Ouverte 2.0).",
        "spawns": spawns,
        "modes": ["combat"],
        "notes": "AWP and Deagle duel arena. Sniper nests at both ends, six spawns per side, bots start on side B.",
    }
    layout = {
        "id": MAP_ID,
        "note": "generated by build_aim_ochrecut.py. blender coordinates (z up), side B is side A rotated 180 degrees",
        "halfX": HALF_X, "halfY": HALF_Y, "nestTop": NEST_TOP,
        "nests": [M.to_three((0.0, -56.0, NEST_TOP)), M.to_three((0.0, 56.0, NEST_TOP))],
        "stairs": [
            {"bottom": M.to_three((s * 14.0, -58.4, 0.0)), "top": M.to_three((s * 6.0, -58.4, NEST_TOP))} for s in (-1, 1)
        ] + [
            {"bottom": M.to_three((-s * 14.0, 58.4, 0.0)), "top": M.to_three((-s * 6.0, 58.4, NEST_TOP))} for s in (-1, 1)
        ],
        "cover": a.cover,
    }
    views = {
        "overview": {"location": (-42.0, -86.0, 52.0), "target": (0.0, -6.0, 0.0), "lens": 22},
        "eye": {"location": (0.0, -56.0, NEST_TOP + 1.6), "target": (0.0, 40.0, 2.0), "lens": M.world_lens_for_fov(100)},
        "thumb": {"location": (-30.0, -70.0, 30.0), "target": (2.0, -10.0, 0.0), "lens": 22, "resolution": (960, 540)},
        "lane": {"location": (19.0, -46.0, 1.6), "target": (17.0, 0.0, 1.2), "lens": M.world_lens_for_fov(100)},
    }
    probes = [L.grid((-24.0, -60.0, 1.2), ((3.0, 0.0, 0.0), (0.0, 3.0, 0.0), (0.0, 0.0, 2.6)), (17, 41, 3))]
    M.finish_map(b, ENV, meta, views, opts, layout=layout, terrain=ter, props=props, probes=probes, weather=True)


main()
