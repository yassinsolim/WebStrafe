"""Cascade: six short surf stages down a mountain valley on roman aqueducts.
dressed stone ramps standing on tiers of arches, terraces of pale limestone with
arched gates, a hill town and its clock tower on the rim, waterfalls, a river that
runs down to a lake and snow peaks behind it all, in low golden sun.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/maps/build_surf_cascade.py -- [--no-bake] [--no-render] [--no-package]

each stage is a chain of two or three prism ramps (55 to 60 degrees, every face
one planar quad shared by render and collision) that ends on a walled ledge.
that ledge is the next stage's start: a checkpoint, and a gate you drop through
onto the next chain. the stages zigzag (right, left, right...) so no stage ever
sits over another one, and a teleport under each stage sends you back to its
start. gaps of 4 to 4.5 m and drops of 8.5 to 9.5 m keep a slow rider (about
12 m/s) above the next face.

the valley, the town and everything the ramps stand on is render only, from
archlib.py.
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
import surflib as S  # noqa: E402

MAP_ID = "surf_cascade"
SEED = 83

ENV = {
    "sun_azimuth": 196.0,
    "sun_elevation": 27.0,
    "sun_strength": 6.0,
    "sun_color": "#ffd6a4",
    "sun_angle": 0.7,
    "sky_strength": 1.0,
    "sky": {
        "panorama": {"path": f"/maps/{MAP_ID}/sky.webp", "intensity": 0.8},
        "zenith": "#4d78b4",
        "horizon": "#d9cbb8",
        "ground": "#8d8371",
        "bake_ground": "#8d8371",
    },
    "bake_ground_scale": 0.5,
    "hemi": {"sky": "#b9cdea", "ground": "#94836a", "intensity": 1.9},
    "fog": {"color": "#b7c4d4", "near": 200.0, "far": 13000.0},
    "haze": {"sunColor": "#ffdcae", "sunStrength": 0.5},
    "exposure": 1.0,
    # pale stone in the sun sits around 1.5, only the sun, flashes and glints may bloom
    "grade": {"bloomThreshold": 2.5, "shafts": 0.05},
}

# per stage: (name, tint) of the dressed ramp stone, warm at the top, cooler by the lake
STAGE_STONE = [
    ("ochre", "#fff0d8"),
    ("terracotta", "#ffe3d2"),
    ("rose", "#f6dedd"),
    ("plum", "#e6deea"),
    ("slate", "#dde4f2"),
    ("teal", "#d8ebea"),
]

# two or three ramps per stage. the first starts under the gate, later ones
# follow after `gap` metres with their ridge `drop` under the previous ridge end.
# each follow-up is wider than the one before so a rider low on one face is
# still over the next face after the gap
STAGES = [
    [
        dict(length=72, height=14.0, angle=55, tilt=2.0),
        dict(length=64, height=16.5, angle=56, gap=4.0, drop=8.5, tilt=2.0),
    ],
    [
        dict(length=68, height=14.5, angle=56, tilt=2.0),
        dict(length=62, height=17.0, angle=57, gap=4.0, drop=8.5, tilt=3.0),
    ],
    [
        dict(length=58, height=14.0, angle=57),
        dict(length=56, height=16.5, angle=57, gap=4.0, drop=8.5, tilt=2.0),
        dict(length=54, height=18.5, angle=58, gap=4.0, drop=9.0, tilt=2.0),
    ],
    [
        dict(length=76, height=15.0, angle=58, tilt=5.0),
        dict(length=60, height=17.5, angle=58, gap=4.5, drop=9.0, tilt=2.0),
    ],
    [
        dict(length=66, height=15.0, angle=59, tilt=3.0),
        dict(length=62, height=17.5, angle=59, gap=4.5, drop=9.0, tilt=3.0),
    ],
    [
        dict(length=60, height=15.0, angle=59),
        dict(length=58, height=17.5, angle=60, gap=4.5, drop=9.0),
        dict(length=72, height=19.5, angle=60, gap=4.5, drop=9.5, tilt=4.0),
    ],
]
# turn into the next stage: +1 right, -1 left. zigzag, so the valley runs diagonally
TURNS = [1, -1, 1, -1, 1]

START_HALF = (13.0, 11.0)
LANDING_LEN = 40.0
LANDING_HALF_LAT = 15.0      # ledge half width across the stage that lands on it
FINISH_LEN = 46.0
FINISH_HALF_LAT = 16.0
GATE_HALF = 6.0
LAKE_DROP = 76.0             # lake under the finish ledge
FLOOR_DROP = 64.0            # valley floor under the course
# fastest full run of the headless test rider (src/world/__tests__/surfRiders.ts), rounded
PAR_TIME_MS = 112200


def make_materials(folder):
    M.material("limestone", cc0="limestone", tile=2.6, roughness=0.9, tint=M.lin("#fbf0de"))
    # the same ashlar in blocks big enough to read from across the valley
    M.material("limestone_great", cc0="limestone", tile=6.5, roughness=0.9, tint=M.lin("#f4e6d0"), weight=0.02)
    M.material("travertine", cc0="travertine", tile=4.0, roughness=0.8)
    M.material("terracotta", cc0="terracotta", tile=2.5, roughness=0.9, weight=0.05, normal_scale=0.0)
    for name, tint in STAGE_STONE:
        M.material(f"ramp_{name}", cc0="slate", tile=2.3, roughness=0.6, weight=0.35, tint=M.lin(tint))
    M.material("cliff_alpine", cc0="alpine", tile=20.0, roughness=0.95, weight=0.004, smooth=True, normal_scale=1.4)
    M.material("meadow", image=A.tex_meadow(folder, SEED), tile=30.0, roughness=1.0, weight=0.004, smooth=True)
    M.material("foliage", image=A.tex_foliage(folder, SEED + 1), tile=2.4, roughness=1.0, weight=0.01, smooth=True,
               vertex_light=True)
    M.material("steel", cc0="steel", tile=2.0, roughness=0.45, metallic=0.0, weight=0.1, tint=M.lin("#9c9a98"))
    M.material("steel_dark", cc0="steel", tile=2.0, roughness=0.5, metallic=0.0, weight=0.05, tint=M.lin("#5a5550"))
    M.material("shutter", color=M.lin("#2c2622"), roughness=0.7, weight=0.01)
    M.material("clock", image=A.tex_clock(folder), roughness=0.7, weight=0.05, uv_mode="face")
    M.material("glow_lantern", color=(0.35, 0.2, 0.08), emissive=M.lin("#ffc47a"), emissive_strength=2.4, lit=False)
    # the game draws water_* with its own shader, the colours here only feed the bake
    M.material("water_lake", color=M.lin("#31525a"), roughness=0.2, lit=False)
    M.material("water_fall", color=M.lin("#c9d6da"), roughness=0.8, lit=False)


# ---------------------------------------------------------------------------
# layout


def layout():
    frames = []
    platforms = []
    landings = []
    ramps = []
    frame = S.Frame((0.0, 0.0), 0.0, 0.0)
    half = START_HALF
    for k, specs in enumerate(STAGES):
        frames.append(frame)
        platforms.append(half)
        stage_ramps = S.chain(k, frame, specs, half[1] - S.GATE_TUCK, -S.GATE_DROP)
        ramps += stage_ramps
        last = stage_ramps[-1]
        land_s0 = last.s1 + S.LANDING_GAP
        land_top = last.end_bottom()
        if k + 1 < len(STAGES):
            landings.append((land_s0, LANDING_LEN, land_top, LANDING_HALF_LAT))
            c = frame.p(0.0, land_s0 + LANDING_LEN / 2)
            frame = S.Frame((c[0], c[1]), frame.z + land_top, frame.heading + 90.0 * TURNS[k])
            half = (LANDING_LEN / 2, LANDING_HALF_LAT)
        else:
            landings.append((land_s0, FINISH_LEN, land_top, FINISH_HALF_LAT))
    last_frame = frames[-1]
    s0, length, top, _ = landings[-1]
    c = last_frame.p(0.0, s0 + length / 2)
    finish = S.Frame((c[0], c[1]), last_frame.z + top, last_frame.heading)
    return frames, platforms, landings, ramps, finish


# ---------------------------------------------------------------------------
# valley


class Valley:
    """the land around the course in its own coordinates: s runs from the start ledge
    to the finish, x to the right of that line"""

    def __init__(self, start, finish, course_pts, lake_z):
        self.a = Vector((start.origin.x, start.origin.y, 0.0))
        e = Vector((finish.origin.x, finish.origin.y, 0.0))
        self.axis = (e - self.a).normalized()
        self.perp = Vector((self.axis.y, -self.axis.x, 0.0))
        self.length = (e - self.a).length
        self.z0, self.z1 = start.z, finish.z
        self.lake_z = lake_z
        across = [(Vector((p[0], p[1], 0.0)) - self.a).dot(self.perp) for p in course_pts]
        self.mid = (min(across) + max(across)) / 2
        self.half = (max(across) - min(across)) / 2 + 82.0
        self.rim = self._rim()
        self.s_of = lambda d: self.local(self.rim.at(d))[0]

    def world(self, s, x):
        p = self.a + self.axis * s + self.perp * x
        return (p.x, p.y)

    def local(self, p):
        v = Vector((p[0], p[1], 0.0)) - self.a
        return v.dot(self.axis), v.dot(self.perp)

    def _rim(self):
        """down the left side from the lake, round behind the start and back"""
        def wander(s, k):
            return 34.0 * float(A.fbm(s / 120.0, 7.0 * k, SEED + 20, 2))
        end = self.length + 250.0
        pts = [self.world(s, self.mid - self.half - wander(s, 1)) for s in np.arange(end, -90.0, -30.0)]
        for i in range(1, 12):
            a = math.pi * i / 12
            r = self.half + 16.0
            pts.append(self.world(-95.0 - math.sin(a) * r * 0.8, self.mid - math.cos(a) * r))
        pts += [self.world(s, self.mid + self.half + wander(s, 2)) for s in np.arange(-90.0, end, 30.0)]
        return A.Path(pts, 1)

    def level(self, s):
        """height of the course above this part of the valley"""
        return self.z0 + (self.z1 - self.z0) * min(1.0, max(-0.12, s / self.length))

    def river(self, s):
        return self.mid + self.half * 0.42 * math.sin(s / 105.0 + 2.2)

    def floor(self, s, x):
        base = self.level(s) - FLOOR_DROP - 34.0 * float(M.smoothstep(self.length - 230.0, self.length + 10.0, s))
        side = abs(x - self.mid) / self.half
        bumps = 11.0 * (float(A.fbm(s / 48.0, x / 48.0, SEED + 30, 4)) - 0.5) + 13.0 * float(M.smoothstep(0.6, 1.05, side))
        bed = math.exp(-((x - self.river(s)) / 13.0) ** 2)
        return base + bumps * (1.0 - 0.8 * bed) - 4.0 * bed

    def foot(self, d):
        s, x = self.local(self.rim.at(d))
        return max(self.lake_z - 14.0, self.floor(s, x) - 9.0)

    def top(self, d):
        """rim height: high on the left where the town is, low on the sun's side"""
        s, x = self.local(self.rim.at(d))
        left = float(M.smoothstep(40.0, -40.0, x - self.mid))
        swell = float(A.fbm(d / 130.0, 2.0, SEED + 40, 3)) - 0.5
        rim = self.level(s) + 6.0 + 26.0 * left + 46.0 * swell
        sink = float(M.smoothstep(self.length + 90.0, self.length + 245.0, s))
        return max(self.foot(d) + 4.0, rim + (self.lake_z - 8.0 - rim) * sink)


def build_valley(b, v, center):
    """floor, river, cliffs, falls and lake"""
    cell = 9.0
    ss = np.arange(-95.0 - v.half, v.length + 110.0, cell)
    xs = np.arange(v.mid - v.half - 45.0, v.mid + v.half + 45.0 + cell, cell)
    # looking uphill from the lake, rows climb and columns run right to left in x
    rows, uvs = [], []
    for s in ss[::-1]:
        row = [(*v.world(s, x), v.floor(s, x)) for x in xs[::-1]]
        rows.append(row)
        uvs.append([(p[0] / 18.0, p[1] / 18.0) for p in row])
    b.add_grid(rows, uvs, "valley", "meadow")

    rows, uvs, run, prev = [], [], 0.0, None
    for s in np.arange(v.length + 20.0, -60.0, -7.0):
        x = v.river(s)
        w = 8.0 + 2.5 * math.sin(s / 31.0)
        z = max(v.lake_z + 0.05, v.floor(s, x) + 2.2)
        row = [(*v.world(s, x + w * t), z) for t in (1.0, 0.5, 0.0, -0.5, -1.0)]
        if prev is not None:
            run += (Vector(row[2]) - Vector(prev)).length
        prev = row[2]
        rows.append(row)
        uvs.append([(t, run / 40.0) for t in (0.0, 0.25, 0.5, 0.75, 1.0)])
    b.add_grid(rows, uvs, "river", "water_fall")

    land = A.cliff(b, v.rim, v.foot, v.top, SEED + 50, "cliffs", "cliff_alpine", "meadow")
    for s, x, width in ((104.0, -1, 15.0), (322.0, -1, 20.0), (560.0, -1, 13.0), (236.0, 1, 12.0), (470.0, 1, 15.0)):
        d = v.rim.nearest(*v.world(s, v.mid + x * v.half))
        fs, fx = v.local(v.rim.at(d))
        land.fall("falls", "water_fall", d, width, max(v.lake_z, v.floor(fs, fx) - 1.0))

    size = 1500.0
    x, y = center
    b.add_grid([[(x - size, y - size, v.lake_z), (x + size, y - size, v.lake_z)],
                [(x - size, y + size, v.lake_z), (x + size, y + size, v.lake_z)]],
               [[(0, 0), (1, 0)], [(0, 1), (1, 1)]], "lake", "water_lake")
    return land


def build_town(b, v, land, rng):
    """houses stepping back from the rim around a clock tower, facing the valley"""
    taken = []

    def spot(s, side, away):
        d = v.rim.nearest(*v.world(s, v.mid + side * v.half))
        p, inward = v.rim.frame(d)
        return land.ground(d, away), math.atan2(inward.y, inward.x) + math.pi / 2

    def put(s, side, away, w, dd, h, ch):
        p, rot = spot(s, side, away)
        if any(math.hypot(p[0] - q[0], p[1] - q[1]) < (w + q[2]) * 0.56 for q in taken):
            return
        taken.append((p[0], p[1], w))
        A.house(b, p, rot + rng.uniform(-0.12, 0.12), w, dd, h, p[2] - 0.5, rng, ch, "limestone", "travertine", "terracotta", "shutter")

    def tower(s, side, away, w, height, ch, clock):
        p, rot = spot(s, side, away)
        taken.append((p[0], p[1], w * 1.4))
        A.bell_tower(b, p, rot, w, p[2] - 6.0, p[2] + height, ch, "limestone", "travertine", "terracotta", "shutter", "steel_dark", clock=clock)

    # the town, straight ahead of the first stage
    tower(208.0, -1, 24.0, 10.0, 52.0, "town", "clock")
    for row, away in enumerate((15.0, 32.0, 50.0, 70.0)):
        for i in range(11):
            put(146.0 + i * 14.5 + rng.uniform(-3, 3) + row * 5.0, -1, away + rng.uniform(-3, 3), rng.uniform(9, 13), rng.uniform(8, 10.5),
                rng.uniform(6.5, 12.5), "town")
    # a hamlet with its own campanile across the valley, further down
    tower(404.0, 1, 20.0, 7.0, 34.0, "hamlet", None)
    for row, away in enumerate((14.0, 31.0)):
        for i in range(6):
            put(366.0 + i * 15.0 + rng.uniform(-3, 3) + row * 6.0, 1, away, rng.uniform(8.5, 12), rng.uniform(8, 10), rng.uniform(6, 10), "hamlet")

    # fortress on the left rim over the last stages
    corners = [spot(s, -1, away)[0] for s, away in ((468.0, 12.0), (520.0, 9.0), (572.0, 12.0), (566.0, 62.0), (474.0, 62.0))]
    top = max(c[2] for c in corners) + 15.0
    for i, c in enumerate(corners):
        A.round_tower(b, c, 7.0, top + 8.0, c[2] - 14.0, "fort", "limestone", "travertine", dark="shutter")
        A.rampart(b, c, corners[(i + 1) % len(corners)], top, min(c[2], corners[(i + 1) % len(corners)][2]) - 14.0, "fort", "limestone",
                  "travertine", thick=3.4)
        taken.append((c[0], c[1], 30.0))
    keep, rot = spot(520.0, -1, 40.0)
    A.bell_tower(b, keep, rot, 15.0, keep[2] - 8.0, top + 38.0, "fort", "limestone", "travertine", "terracotta", "shutter", "steel_dark", spire=0.7)
    taken.append((keep[0], keep[1], 60.0))
    return taken


def build_viaducts(b, v):
    """two great bridges over the valley: one behind the start, one between the finish and the lake"""
    reach = v.half + 34.0
    for s, deck, ch in ((-104.0, v.level(-104.0) + 13.0, "viaduct_a"), (v.length + 96.0, v.z1 + 30.0, "viaduct_b")):
        lo = min(v.floor(s, v.mid + x) for x in np.arange(-v.half, v.half, 12.0))
        A.arcade(b, v.world(s, v.mid - reach), v.world(s, v.mid + reach), deck, deck, max(lo, v.lake_z) - 7.0, ch, "limestone_great", "travertine",
                 width=7.0, bay=25.0, tier=44.0, leg=3.2, segments=12, parapet=1.5, weight=0.02)


def plant(b, v, land, taken, course_pts, rng):
    """cypress and spruce groves on the rims, spruce woods on the valley floor"""
    def free(p, room):
        return all(math.hypot(p[0] - q[0], p[1] - q[1]) > q[2] * 0.62 + room for q in taken)

    placed = 0
    while placed < 420:
        d = rng.uniform(30.0, v.rim.length - 30.0)
        s = v.s_of(d)
        # groves, not an even sprinkle
        if s > v.length + 130.0 or float(A.fbm(d / 55.0, 4.0, SEED + 60, 3)) < rng.uniform(0.3, 0.62):
            continue
        p = land.ground(d, 5.0 + 110.0 * rng.random() ** 1.7)
        if not free(p, 2.5):
            continue
        ch = f"trees{int(4 * d / v.rim.length)}"
        p = (p[0], p[1], p[2] - 0.6)
        if rng.random() < 0.42:
            A.cypress(b, p, rng.uniform(9.0, 17.0), rng, ch, "foliage")
        else:
            A.spruce(b, p, rng.uniform(9.0, 19.0), rng, ch, "foliage")
        placed += 1
    placed = 0
    while placed < 420:
        s = rng.uniform(-90.0, v.length + 20.0)
        x = v.mid + v.half * rng.uniform(-0.95, 0.95)
        z = v.floor(s, x)
        p = v.world(s, x)
        if z < v.lake_z + 2.0 or abs(x - v.river(s)) < 17.0 or float(A.fbm(s / 50.0, x / 50.0, SEED + 61, 3)) < rng.uniform(0.3, 0.65):
            continue
        if min(math.hypot(p[0] - q[0], p[1] - q[1]) for q in course_pts) < 24.0:
            continue
        A.spruce(b, (p[0], p[1], z - 0.8), rng.uniform(9.0, 20.0), rng, f"woods{int(3 * max(0.0, s) / (v.length + 21.0))}", "foliage")
        placed += 1


# ---------------------------------------------------------------------------
# course


def build_ramp(b, ramp, v):
    ch = f"st{ramp.stage}"
    S.build_ramp(b, ramp, ch, f"ramp_{STAGE_STONE[ramp.stage][0]}", "limestone", along_ridge=True)
    S.ridge_cap(b, ramp, ch, "steel", width=0.3, rise=0.03)
    for side in (-1, 1):
        S.edge_strip(b, ramp, side, ch, "steel", size=0.3, inset=0.16, below=0.16)
    # the aqueduct it stands on
    fr = ramp.frame
    ends = [fr.p(ramp.lateral, f) for f in (ramp.s0 + 1.5, ramp.s1 - 1.5)]
    ground = [v.floor(*v.local(fr.p(ramp.lateral, ramp.s0 + ramp.length * t))) for t in (0.0, 0.25, 0.5, 0.75, 1.0)]
    A.arcade(b, ends[0], ends[1], fr.z + ramp.ridge_z - ramp.height + 0.2, fr.z + ramp.end_bottom() + 0.2, min(ground) - 4.0, ch, "limestone",
             "travertine", width=ramp.half_width * 0.62, bay=14.0, tier=23.0, leg=1.7, weight=0.03, segments=8)


def lantern(b, p, z, ch, height=2.2):
    b.add(M.bm_box((p[0], p[1], z + 0.2), (0.5, 0.5, 0.4), bevel=0.05), ch, "travertine")
    b.add(M.bm_box((p[0], p[1], z + height / 2), (0.14, 0.14, height)), ch, "steel_dark")
    b.add(M.bm_box((p[0], p[1], z + height + 0.25), (0.3, 0.3, 0.42)), ch, "glow_lantern")
    b.add(M.bm_box((p[0], p[1], z + height + 0.03), (0.42, 0.42, 0.06)), ch, "steel_dark")
    b.add(M.bm_cylinder((p[0], p[1]), 0.36, z + height + 0.46, z + height + 0.76, segments=4, radius_top=0.05), ch, "steel_dark")


def build_platform(b, fr, hl, hf, kind, ch, turn, digit_value, v):
    S.slab(b, fr, hl, hf, ch, "travertine", rim=("limestone", 0.5))
    S.platform_walls(b, fr, hl, hf, kind, ch, "limestone", turn=turn, gate_half=GATE_HALF, height=2.6, far_height=6.0, end_height=9.0,
                     cap=("travertine", 0.32))
    # cornice, then an arched pier kept back from the first ramp, which starts under the gate
    b.add(M.bm_box(fr.p(0, 0, -1.85), (hl * 2 - 0.9, hf * 2 - 0.9, 0.5), rot_z=fr.rot), ch, "travertine", rot_z=fr.rot)
    front = hf - S.GATE_TUCK - 3.0
    back = -hf + 1.2
    c = fr.p(0.0, (front + back) / 2)
    ground = min(v.floor(*v.local(fr.p(x * hl, y))) for x in (-0.9, 0.0, 0.9) for y in (back, front))
    A.pier_tower(b, c, fr.rot, hl * 2 - 3.0, front - back, fr.z - 2.0, ground - 4.0, ch, "limestone", "travertine", weight=0.03, tier=23.0)
    if kind in ("start", "corner"):
        # arched gate with a lantern on each side and the stage number on its inside
        for side in (-1, 1):
            p = fr.p(side * (GATE_HALF + 0.3), hf - 0.4)
            b.add(M.bm_box((p[0], p[1], fr.z + 2.3), (0.8, 1.2, 4.6), rot_z=fr.rot, bevel=0.1), ch, "limestone", rot_z=fr.rot)
            b.collide(M.bm_box((p[0], p[1], fr.z + 2.3), (0.8, 1.2, 4.6), rot_z=fr.rot))
            b.add(M.bm_box((p[0], p[1], fr.z + 4.75), (1.1, 1.5, 0.3), rot_z=fr.rot, bevel=0.05), ch, "travertine", rot_z=fr.rot)
            q = fr.p(side * (GATE_HALF + 0.3), hf - 1.1)
            b.add(M.bm_box((q[0], q[1], fr.z + 3.4), (0.3, 0.3, 0.5), rot_z=fr.rot), ch, "glow_lantern", rot_z=fr.rot)
            b.add(M.bm_box((q[0], q[1], fr.z + 3.72), (0.44, 0.5, 0.12), rot_z=fr.rot), ch, "steel_dark", rot_z=fr.rot)
        top = fr.p(0, hf - 0.4)
        b.add(M.bm_arch((top[0], top[1]), fr.rot, GATE_HALF * 2 - 0.2, 0.0, 1.1, 0.8, 1.0, fr.z + 4.9, segments=20, bevel=0.0), ch,
              "travertine", rot_z=fr.rot)
        S.digit(b, fr, digit_value, -GATE_HALF - 4.2, hf - 0.88, 0.4, 1.8, "steel_dark", ch)
    for sx in (-1, 1):
        for sy in (-1, 1):
            lantern(b, fr.p(sx * (hl - 1.5), sy * (hf - 1.5)), fr.z, ch)


def main():
    opts = M.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = M.tmp_dir(MAP_ID)
    make_materials(folder)
    rng = random.Random(SEED)
    frames, platforms, landings, ramps, finish = layout()
    lake_z = finish.z - LAKE_DROP
    b = M.MapBuilder(MAP_ID, sink_z=lake_z - 0.5, vertex_light=True)
    course_pts = [fr.p(0, 0)[:2] for fr in frames] + [finish.p(0, 0)[:2]]
    for r in ramps:
        for t in (0.0, 0.25, 0.5, 0.75, 1.0):
            course_pts.append(r.frame.p(r.lateral, r.s0 + r.length * t)[:2])
    v = Valley(frames[0], finish, course_pts, lake_z)

    for r in ramps:
        build_ramp(b, r, v)
    for k, fr in enumerate(frames):
        hl, hf = platforms[k]
        kind = "start" if k == 0 else "corner"
        turn = TURNS[k - 1] if k > 0 else 1
        build_platform(b, fr, hl, hf, kind, f"pl{k}", turn, k + 1, v)
    build_platform(b, finish, FINISH_HALF_LAT, FINISH_LEN / 2, "finish", "pl_end", 1, 0, v)

    xs = [c[0] for c in b.col_verts]
    ys = [c[1] for c in b.col_verts]
    center = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    land = build_valley(b, v, center)
    taken = build_town(b, v, land, rng)
    build_viaducts(b, v)
    plant(b, v, land, taken, course_pts, rng)
    A.vista(b, center, lake_z, folder, ENV, SEED + 70, r0=1300.0, r1=3700.0, peak=1250.0, snow=0.4, forest=0.26)

    # spawns, triggers
    f0 = frames[0]
    spawns = [{"position": M.to_three(f0.p(lat, -5.0, 0.05)), "yawDeg": M.yaw_deg(*f0.f[:2])} for lat in (0.0, -4.0, 4.0)]
    targets = [{"position": spawns[0]["position"], "yawDeg": spawns[0]["yawDeg"]}]
    triggers = []
    hl, hf = START_HALF
    mn, mx = S.platform_volume(f0, -hl + 0.8, hl - 0.8, -hf + 0.8, hf - 0.8)
    triggers.append({"id": "start", "type": "start", "min": mn, "max": mx, "target": targets[0]})
    for k in range(1, len(frames)):
        fk = frames[k]
        hl, hf = platforms[k]
        turn = TURNS[k - 1]
        # reaches the open arrival side so a rider landing there counts
        lat0, lat1 = (-hl + 0.8, hl) if turn > 0 else (-hl, hl - 0.8)
        mn, mx = S.platform_volume(fk, lat0, lat1, -hf + 0.8, hf - 0.8, z1=6.0)
        target = S.target(fk, 0.0, -4.0)
        targets.append(target)
        triggers.append({"id": f"stage{k + 1}", "type": "checkpoint", "stage": k + 1, "min": mn, "max": mx, "target": target})
    fhl, fhf = FINISH_HALF_LAT, FINISH_LEN / 2
    mn, mx = S.platform_volume(finish, -fhl + 0.8, fhl - 0.8, -fhf + 0.5, fhf - 0.8, z1=12.0)
    triggers.append({"id": "finish", "type": "finish", "min": mn, "max": mx})
    for k in range(len(frames)):
        mn, mx = S.fall_volume([r for r in ramps if r.stage == k])
        triggers.append({"id": f"fall{k + 1}", "type": "teleport", "stage": k + 1, "min": mn, "max": mx, "target": targets[k]})
    mn, mx = S.void_volume(b)
    triggers.append({"id": "void", "type": "teleport", "min": mn, "max": mx})

    meta = {
        "id": MAP_ID,
        "name": "Cascade",
        "author": "WebStrafe Team",
        "source": "Original map built in Blender by tools/blender/maps/build_surf_cascade.py",
        "license": "Original work (MIT, same as the project)",
        "attribution": "Original layout and architecture made for WebStrafe. Stone, metal and sky photography from Poly Haven (CC0).",
        "spawns": spawns,
        "triggers": triggers,
        "cvars": {"sv_airaccelerate": 150},
        "modes": ["surf"],
        "difficulty": "intermediate",
        "parTimeMs": PAR_TIME_MS,
        "notes": f"Six surf stages, {len(ramps)} ramps from 55 to 60 degrees. Each ledge is a checkpoint, falling under a stage teleports you to its start.",
    }
    layout_json = S.layout_json(MAP_ID, "build_surf_cascade.py", frames, platforms, landings, ramps, TURNS + [0], extra={
        "finish": {"origin": M.to_three(finish.p(0, 0)), "halfLat": fhl, "halfFwd": fhf},
    })
    views = {
        "overview": {"location": (center[0] - 330, center[1] - 260, 150), "target": (center[0], center[1], -70), "lens": 24},
        "eye": {"location": f0.p(-2.0, 2.0, 1.6), "target": f0.p(3.0, 40.0, -12.0), "lens": M.world_lens_for_fov(100)},
    }
    M.finish_map(b, ENV, meta, views, opts, layout=layout_json)


main()
