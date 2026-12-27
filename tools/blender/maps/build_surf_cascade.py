"""Cascade: six short surf stages down a mountain valley on roman aqueducts.
dark brushed ramps standing on tiers of arches, terraces with arched gates, a hill
town and its clock tower, a hamlet, a castle on a crag over the lake and the long
bridge that leads to it, in low golden sun.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/maps/build_surf_cascade.py -- [--no-bake] [--no-render] [--no-package]

each stage is a chain of two or three prism ramps (55 to 60 degrees, every face
one planar quad shared by render and collision) that ends on a walled ledge.
that ledge is the next stage's start: a checkpoint, and a gate you drop through
onto the next chain. the stages zigzag (right, left, right...) so no stage ever
sits over another one, and a teleport under each stage sends you back to its
start. gaps of 4 to 4.5 m and drops of 8.5 to 9.5 m keep a slow rider (about
12 m/s) above the next face.

the land is the real valley above the Oeschinensee (terrainlib.py), turned so that
the course runs down it to the lake. it and everything the ramps stand on is
render only. places on the land are given as (s, t): metres along the line from
the start to the finish and metres to the left of it.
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
from mathutils.bvhtree import BVHTree  # noqa: E402

import archlib as A  # noqa: E402
import maplib as M  # noqa: E402
import probelib  # noqa: E402
import proplib  # noqa: E402
import surflib as S  # noqa: E402
import terrainlib  # noqa: E402
import weatherlib  # noqa: E402

MAP_ID = "surf_cascade"
SEED = 83

ENV = {
    "sun_azimuth": 100.0,
    "sun_elevation": 30.0,
    "sun_strength": 6.0,
    "sun_color": "#ffdfb6",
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
    "grade": {"bloomThreshold": 2.5, "shafts": 0.05, "look": 1.0},
}

# the walls of a chalet: stone below, then boards or limewashed plaster between timber
CHALETS = [("fieldstone", "timber"), ("rubble", "timber"), ("old_plaster", "timber"),
           ("fieldstone", "plaster"), ("rubble", "old_plaster"), ("old_plaster", "plaster")]
# per stage: stone of the piers and of the walls between them
STAGE_MASONRY = [
    ("courses", "courses"),
    ("courses", "fieldstone"),
    ("courses", "fieldstone"),
    ("rubble", "courses"),
    ("courses_grey", "courses_grey"),
    ("courses_grey", "fieldstone"),
]
# what is seen together is drawn together
GROUPS = {"st0": "upper", "pl0": "upper", "st1": "upper", "pl1": "upper", "gorge_bridge": "upper",
          "st2": "middle", "pl2": "middle", "st3": "middle", "pl3": "middle",
          "st4": "lower", "pl4": "lower", "st5": "lower", "pl5": "lower", "pl_end": "lower",
          "town": "sites", "hamlet": "sites", "keep": "sites", "castle": "sites", "lake_bridge": "sites"}
# nobody comes near the sites: this small lightmap weight leaves all of their light to the vertices,
# which saves a second draw call per stone
FAR = 0.0004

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
TIER = 21.0                  # height of one tier of arches
FOOT = 7.0                   # the great blocks a pier stands on reach this far over the ground
BURIED = 4.0
RAMP_SLAB = 1.9              # about how wide a slab of a ramp face is
# fastest full run of the headless test rider (src/world/__tests__/surfRiders.ts), rounded
PAR_TIME_MS = 112200


def make_materials(folder):
    stone = dict(roughness=0.9, weight=0.03)
    M.material("limestone", cc0="limestone", tile=2.6, tint=M.lin("#f6f0e6"), **stone)
    M.material("travertine", cc0="travertine", tile=4.0, roughness=0.8)
    M.material("ashlar", cc0="ashlar", tile=3.2, roughness=0.85, tint=M.lin("#e8ecf4"))
    M.material("flagstone", cc0="flagstone", tile=3.4, roughness=0.8, tint=M.lin("#fff6ea"))
    # the scan is pinkish, less red in it makes it the warm grey of alpine limestone
    M.material("courses", cc0="courses", tile=3.4, tint=M.lin("#e8f0f0"), **stone)
    M.material("courses_grey", cc0="courses", tile=3.4, tint=M.lin("#c6d6e2"), **stone)
    M.material("fieldstone", cc0="fieldstone", cc0_size=512, tile=3.2, **stone)
    M.material("rubble", cc0="rubble", cc0_size=512, tile=5.0, tint=M.lin("#e2e8ee"), **stone)
    M.material("socle", cc0="socle", cc0_size=512, tile=3.6, **stone)
    # both plasters are ochre in the scan, a bluish tint turns them into sunlit limewash
    M.material("old_plaster", cc0="old_plaster", cc0_size=512, tile=3.5, tint=M.lin("#e2e8f6"), **stone)
    M.material("plaster", cc0="plaster", tile=3.0, tint=M.lin("#e6ecff"), **stone)
    M.material("roof_old", cc0="roof_old", cc0_size=512, tile=3.4, tint=M.lin("#d8cdc4"), **stone)
    M.material("roof_slate", cc0="roof_slate", tile=5.0, tint=M.lin("#c2c4c8"), **stone)
    M.material("planks", cc0="planks", tile=2.0, **stone)
    M.material("timber", cc0="planks", tile=2.4, tint=M.lin("#a58a72"), **stone)
    # the scan is three slabs wide. the evening sun is orange, only a bluish tint reads as slate in it
    M.material("ramp_slate", cc0="slate", tile=RAMP_SLAB * 3, roughness=0.6, weight=0.35, normal_scale=1.8, tint=M.lin("#67758a"))
    M.material("trim_steel", color=M.lin("#7d838a"), roughness=0.36, metallic=0.6, vertex_light=True)
    M.material("steel_dark", cc0="steel", tile=2.0, roughness=0.5, metallic=0.0, weight=0.05, tint=M.lin("#5a5550"))
    M.material("shutter", color=M.lin("#2c2622"), roughness=0.7, weight=0.01)
    M.material("clock", image=A.tex_clock(folder), roughness=0.7, weight=0.05, uv_mode="face")
    M.material("glow_lantern", color=(0.35, 0.2, 0.08), emissive=M.lin("#ffc47a"), emissive_strength=2.4, lit=False)
    # the game draws water_* with its own shader, the colours here only feed the bake
    M.material("water_lake", color=M.lin("#31525a"), roughness=0.2, lit=False)
    M.material("water_fall", color=M.lin("#c9d6da"), roughness=0.8, lit=False)
    # a surf face has to read at a glance: faint drifts of wear on the ramps, little grime underfoot
    weatherlib.set_wear(ramp_slate=0.3, travertine=0.6, flagstone=0.5)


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
# land


class Land:
    """the terrain as the things standing on it need it: under a footprint before the mesh
    exists, and the simplified mesh itself for what lies on the ground"""

    def __init__(self, ter, lake_z, course):
        self.ter = ter
        self.lake_z = lake_z
        self.course = np.array(course)
        self.taken = []        # (x, y, radius) nothing else may stand in

    def z(self, c):
        return float(self.ter.height(c[0], c[1]))

    def under(self, c, rot, w, d):
        """lowest and highest ground under a turned rectangle"""
        x, y = np.meshgrid(np.linspace(-w / 2, w / 2, 4), np.linspace(-d / 2, d / 2, 4))
        co, si = math.cos(rot), math.sin(rot)
        z = self.ter.height(c[0] + x * co - y * si, c[1] + x * si + y * co)
        return float(z.min()), float(z.max())

    def downhill(self, c, reach=8.0):
        """unit vector down the slope and its steepness"""
        gx = (self.z((c[0] + reach, c[1])) - self.z((c[0] - reach, c[1]))) / (2 * reach)
        gy = (self.z((c[0], c[1] + reach)) - self.z((c[0], c[1] - reach))) / (2 * reach)
        steep = math.hypot(gx, gy)
        return (-gx / max(steep, 1e-6), -gy / max(steep, 1e-6)), steep

    def settle(self):
        """after Terrain.build: the mesh, for ray casts"""
        verts, faces = [], []
        for ob in self.ter.objects:
            base = len(verts)
            verts += [v.co.copy() for v in ob.data.vertices]
            faces += [[base + i for i in p.vertices] for p in ob.data.polygons]
        self.tree = BVHTree.FromPolygons(verts, faces)

    def at(self, x, y, wade=0.0):
        """(z, normal) of the mesh, None where the water is deeper than `wade`"""
        hit, normal, _, _ = self.tree.ray_cast(Vector((x, y, 3000.0)), Vector((0, 0, -1)))
        return None if hit is None or hit.z < self.lake_z - wade else (hit.z, normal)

    def free(self, x, y, room, course_room):
        if np.hypot(self.course[:, 0] - x, self.course[:, 1] - y).min() < course_room:
            return False
        return all(math.hypot(x - tx, y - ty) > r + room for tx, ty, r in self.taken)

    def plot(self, c, radius, blend=0.8, level=None):
        """levels a building plot and keeps the woods off it"""
        self.ter.flatten(c[0], c[1], radius, level=level, blend=blend)
        self.taken.append((c[0], c[1], radius + 3.0))


def grown(mask):
    """a grid mask, one cell wider on every side"""
    out = mask.copy()
    out[1:] |= mask[:-1]
    out[:-1] |= mask[1:]
    out[:, 1:] |= mask[:, :-1]
    out[:, :-1] |= mask[:, 1:]
    return out


def texels(ter, weight):
    """the texels a grid of weights touches: (rows, columns), their weight and their s, t and height"""
    h, w = ter.albedo.shape[:2]
    weight = terrainlib._enlarge(weight.astype(np.float32), h, w)
    at = np.nonzero(weight > 0.01)
    s = np.interp((at[1] + 0.5) / w * (len(ter.s) - 1), np.arange(len(ter.s)), ter.s)
    t = np.interp((at[0] + 0.5) / h * (len(ter.t) - 1), np.arange(len(ter.t)), ter.t)
    return at, weight[at], s, t, ter.height(*ter.xy(s, t))


def dig_lake(ter, lake_z, inside):
    """the lake of the photograph is wider than the one in the heights. all of its blue goes under
    water as dark gravel, and everything else comes out of it"""
    colour = ter.look_up(ter.albedo, *ter.xy(*np.meshgrid(ter.s, ter.t)))
    blue = (colour[..., 2] > colour[..., 0] * 1.6) & (colour[..., 1] > colour[..., 0] * 1.35)
    wet = (ter.z < lake_z - 1.5) | (blue & (ter.z < lake_z + 16.0))
    i, j = ter.grid(*inside)
    lake = np.zeros(ter.z.shape, bool)
    lake[int(j), int(i)] = True
    size = 0
    while lake.sum() > size:
        size = lake.sum()
        lake = grown(lake) & wet
    lake = grown(lake)
    ter.z = np.where(lake, np.minimum(ter.z, lake_z - 3.0), np.maximum(ter.z, lake_z + 1.0))
    at, weight, s, t, _ = texels(ter, grown(lake))
    gravel = np.array(M.lin("#4d4a43")) * (0.7 + 0.6 * A.fbm(s / 5.0, t / 5.0, SEED, octaves=3))[:, None]
    ter.albedo[at] += (gravel - ter.albedo[at]) * M.smoothstep(0.0, 0.5, weight)[:, None]
    print(f"[maps] lake: {lake.sum()} grid cells, s to {ter.s[lake.any(0)].max():.0f}, t from {ter.t[lake.any(1)].min():.0f}")


def bare_cliffs(ter):
    """seen from above a cliff is a few texels wide, and the grass on its edge runs down all of it.
    steep ground becomes grey limestone with its beds and cracks"""
    dz_t, dz_s = np.gradient(ter.z, ter.t, ter.s)
    at, weight, s, t, z = texels(ter, M.smoothstep(1.1, 1.6, np.hypot(dz_s, dz_t)))
    bend = 1.5 * A.value_noise(s / 70.0, t / 70.0, SEED)
    beds = 0.65 * A.value_noise(z / 24.0 + bend, (s + t) / 160.0, SEED + 1) + 0.35 * A.value_noise(z / 9.0 + bend, (s - t) / 60.0, SEED + 2)
    cracks = M.smoothstep(0.0, 0.14, np.abs(A.value_noise(s / 11.0 + z / 110.0, t / 11.0, SEED + 3) - 0.5))
    # far away a texel is wider than a bed
    cell = np.interp(s, ter.s, np.gradient(ter.s)) + np.interp(t, ter.t, np.gradient(ter.t))
    vary = M.smoothstep(80.0, 24.0, cell)
    shade = 1 + vary * ((0.6 + 0.8 * beds) * (0.68 + 0.32 * cracks) - 1)
    grey = 0.27 + 0.4 * (np.clip(ter.albedo[at].mean(-1), 0.1, 0.5) - 0.27)
    rock = (grey * shade)[:, None] * np.array([0.99, 1.0, 0.98])
    ter.albedo[at] += (rock - ter.albedo[at]) * weight[:, None]


# ---------------------------------------------------------------------------
# water

# where water comes over an edge or out of a gully, (s, t), and its width there and at the lake
SPRINGS = [
    ((-105.0, 10.0), 2.5, 6.5),
    ((55.0, 305.0), 4.0, 3.5),
    ((320.0, -335.0), 5.0, 4.0),
    ((612.0, -285.0), 4.0, 4.0),
    ((470.0, 385.0), 6.0, 5.0),
]


def trace(ter, start, lake_z, step=4.0):
    """the way water takes from `start` down to the lake, (s, t) points"""
    reach = 5.0
    p = np.array(start)
    way = np.zeros(2)
    path = []

    def height(s, t):
        return float(ter.height(*ter.xy(s, t)))

    while len(path) < 400 and height(*p) > lake_z:
        path.append(tuple(p))
        slope = np.array([height(p[0] + reach, p[1]) - height(p[0] - reach, p[1]),
                          height(p[0], p[1] + reach) - height(p[0], p[1] - reach)])
        # keeps some of its last direction, or it would jump from side to side of a gully
        way = way * 0.8 - slope / max(1e-6, np.hypot(*slope))
        way /= max(1e-6, np.hypot(*way))
        p = p + way * step
    # and on under the surface
    return path + [tuple(p + way * step * k) for k in range(4)]


def carve(ter, path, width=9.0, depth=1.8):
    """a bed for the water, so that its edges meet the banks"""
    ss, tt = np.meshgrid(ter.s, ter.t)
    points = np.array(path)
    near = np.full(ss.shape, 1e9)
    lo, hi = points.min(0) - width * 2, points.max(0) + width * 2
    box = (ss > lo[0]) & (ss < hi[0]) & (tt > lo[1]) & (tt < hi[1])
    near[box] = np.min([np.hypot(ss[box] - s, tt[box] - t) for s, t in points], axis=0)
    ter.z -= depth * (1 - M.smoothstep(width * 0.3, width, near))


def build_water(b, land, paths):
    """the lake, and a ribbon of running water along every path"""
    ter = land.ter
    size = 3000.0
    corners = [(*ter.xy(1000.0 + s * size, t * size), land.lake_z) for s, t in ((-1, 1), (-1, -1), (1, 1), (1, -1))]
    b.add_grid([corners[:2], corners[2:]], [[(0, 0), (1, 0)], [(0, 1), (1, 1)]], "ws_water", "water_lake")
    for k, (path, (_, w0, w1)) in enumerate(zip(paths, SPRINGS)):
        ribbon(b, land, path, w0, w1, k)


def ribbon(b, land, path, w0, w1, seed):
    xy = np.array([land.ter.xy(s, t) for s, t in path])
    ground = []
    for x, y in xy:
        hit = land.at(x, y)
        ground.append(hit[0] if hit else land.lake_z - 1.5)
    ground = np.minimum.accumulate(ground)
    n = len(xy)
    way = np.gradient(xy, axis=0)
    way /= np.maximum(np.hypot(way[:, 0], way[:, 1]), 1e-6)[:, None]
    run = np.hypot(*np.diff(xy, axis=0).T)
    fall = -np.diff(ground)
    steep = np.convolve(np.pad(fall / run, 2, mode="edge"), np.ones(4) / 4, mode="valid")[:n]
    # the game moves the foam at one speed along v. steep water runs faster, so less v per metre
    pace = 1 + 2 * M.smoothstep(0.7, 3.0, steep)
    along = np.concatenate([[0.0], np.cumsum(np.hypot(run, fall) / pace[1:])])
    across = 6
    rows, uvs = [], []
    for k in range(n):
        width = (w0 + (w1 - w0) * k / (n - 1)) * (0.65 + 0.7 * float(A.value_noise(np.array(k / 4.0), np.array(seed * 7.3), SEED)))
        # falling water spreads over the rock
        width *= 1 + 1.5 * min(1.0, max(0.0, float(steep[k]) - 0.6))
        cos = 1 / math.hypot(1.0, steep[k])
        off = 0.9 + 0.7 * min(1.0, float(steep[k]))
        x, y = xy[k] + way[k] * off * steep[k] * cos
        z = ground[k] + off * cos
        row = []
        for i in range(across + 1):
            u = i / across
            side = (u - 0.5) * width
            # the edges of a sheet hang back to the rock
            back = (abs(u - 0.5) * 2) ** 2 * off * 1.2 * steep[k] * cos
            row.append((x - way[k][1] * side - way[k][0] * back, y + way[k][0] * side - way[k][1] * back, z))
        rows.append(row)
        uvs.append([(i / across, -along[k] / 40) for i in range(across + 1)])
    b.add_grid(rows[::-1], uvs[::-1], "ws_falls", "water_fall")


# ---------------------------------------------------------------------------
# masonry


def bm_arch_wall(width, h0, h1, r, depth, legs=0.0, segments=8, sides=False):
    """a wall with a round arch through it, local x/z plane centred on the springing line.
    h0 and h1 are the heights of its two top corners. top and feet stay open: something
    always stands there"""
    bm = bmesh.new()
    arc = [(-r * math.cos(math.pi * k / segments), r * math.sin(math.pi * k / segments)) for k in range(segments + 1)]
    inner = [(-r, -legs)] + arc + [(r, -legs)] if legs else arc
    w = width / 2
    outer = [(w, -legs), (w, h1), (-w, h0), (-w, -legs)]
    y = depth / 2
    bm.faces.new([bm.verts.new((x, -y, z)) for x, z in outer + inner])
    bm.faces.new([bm.verts.new((x, y, z)) for x, z in reversed(outer + inner)])
    for (x0, z0), (x1, z1) in zip(inner, inner[1:]):
        bm.faces.new([bm.verts.new(p) for p in ((x0, -y, z0), (x0, y, z0), (x1, y, z1), (x1, -y, z1))])
    if sides:
        for x, h, turn in ((w, h1, 1), (-w, h0, -1)):
            quad = [(x, -y, -legs), (x, y, -legs), (x, y, h), (x, -y, h)]
            bm.faces.new([bm.verts.new(p) for p in quad[::turn]])
    return bm


def bm_arch_ring(r, ring, depth, segments=8, edge=True):
    """a plain ring of arch stones on both faces of a wall, for arches far from the player"""
    bm = bmesh.new()
    y = depth / 2
    at = [(-math.cos(math.pi * k / segments), math.sin(math.pi * k / segments)) for k in range(segments + 1)]
    for (c0, s0), (c1, s1) in zip(at, at[1:]):
        out = r + ring
        quads = [
            ((r * c0, -y, r * s0), (r * c1, -y, r * s1), (out * c1, -y, out * s1), (out * c0, -y, out * s0)),
            ((r * c1, y, r * s1), (r * c0, y, r * s0), (out * c0, y, out * s0), (out * c1, y, out * s1)),
        ]
        if edge:
            quads.append(((out * c0, -y, out * s0), (out * c1, -y, out * s1), (out * c1, y, out * s1), (out * c0, y, out * s0)))
        for quad in quads:
            bm.faces.new([bm.verts.new(p) for p in quad])
    return bm


def pier(b, land, c, rot, along, depth, top, levels, ch, stone, weight=0.03):
    """a pier from `top` down to its own piece of ground. it gets deeper under every level
    and stands on a foot of great blocks"""
    low, high = land.under(c, rot, along + 2.0, depth + len(levels) + 1.0)
    foot = min(high + FOOT, top - 0.5)
    tops = [top] + [z for z in levels if z > foot + 3.0]
    for k, z in enumerate(tops):
        bottom = tops[k + 1] if k + 1 < len(tops) else foot
        size = (along + 0.12 * k, depth + 1.1 * k)
        b.add(M.bm_box((c[0], c[1], (z + bottom) / 2), (*size, z - bottom), rot_z=rot), ch, stone, rot_z=rot, weight=weight)
    b.add(M.bm_box((c[0], c[1], (foot + low - BURIED) / 2), (size[0] + 1.1, size[1] + 1.1, foot - low + BURIED), rot_z=rot),
          ch, "socle", rot_z=rot, weight=weight)
    b.add(M.bm_box((c[0], c[1], foot + 0.15), (size[0] + 0.7, size[1] + 0.7, 0.5), rot_z=rot), ch, "limestone", rot_z=rot,
          weight=weight * 0.5)


def arcade(b, land, p0, p1, top0, top1, ch, stones, rng, width=4.0, bay=14.0, leg=1.7, tier=TIER, ends=True, fine=True, weight=0.03):
    """tiers of arches from p0 to p1 that hang down from the wall top at top0..top1. every pier
    goes down to its own ground and an arch is only built where the ground leaves room for it.
    `fine` cuts the arch stones of the upper tier one by one"""
    pier_stone, wall_stone = stones
    p0, p1 = Vector((p0[0], p0[1], 0.0)), Vector((p1[0], p1[1], 0.0))
    along = p1 - p0
    rot = math.atan2(along.y, along.x)
    n = max(1, round(along.length / bay))
    step = along.length / n
    r = step / 2 - leg
    low = min(top0, top1)
    floor = [land.under(p0 + along * ((i + 0.5) / n), rot, step, width + 2.0) for i in range(n)]
    tiers = 1
    while low - tier * tiers - r - 5.0 > min(z for z, _ in floor):
        tiers += 1
    levels = [low - tier * k for k in range(1, tiers)]
    for i in range(0 if ends else 1, n + 1 if ends else n):
        top = top0 + (top1 - top0) * i / n
        c = p0 + along * (i / n)
        pier(b, land, c, rot, leg * 2 + 0.1, width + 0.9, top - 0.1, levels, ch, pier_stone, weight)
        # imposts: one block through the pier under the arches of each tier
        for k in range(tiers):
            spring = low - tier * k - r - (2.0 if k == 0 else 2.8)
            if any(spring - floor[j][1] >= 2.5 for j in (i - 1, i) if 0 <= j < n):
                b.add(M.bm_box((c.x, c.y, spring - 0.3), (leg * 2 + 0.7, width + 1.1 * k + 1.5, 0.6), rot_z=rot), ch, "limestone", rot_z=rot,
                      weight=weight * 0.5)
    for k in range(tiers):
        top = low - tier * k
        depth = width + 1.1 * k
        spring = top - r - (2.0 if k == 0 else 2.8)
        course = []
        for i in range(n):
            c = p0 + along * ((i + 0.5) / n)
            h0, h1 = ((top0 + (top1 - top0) * (i + e) / n - spring) if k == 0 else top - spring for e in (0, 1))
            if spring - floor[i][1] < 2.5:
                if k == 0:
                    # the ground comes up to the wall: no arch any more
                    b.add(M.bm_box((c.x, c.y, (top + floor[i][0] - BURIED) / 2), (step, depth, top - floor[i][0] + BURIED), rot_z=rot), ch,
                          "socle", rot_z=rot, weight=weight)
                continue
            place = (rot, (c.x, c.y, spring))
            # the lower tiers are far under the player, they get by with fewer edges
            segments = 8 if k == 0 else 6
            b.add(M._transform(bm_arch_wall(step, h0, h1, r, depth, segments=segments), *place), ch, wall_stone, rot_z=rot, weight=weight)
            if fine and k == 0:
                stones_bm = A.bm_arch_stones(r - 0.06, 0.95, depth + 0.3, 9, rng)
            else:
                stones_bm = bm_arch_ring(r - 0.03, 0.95, depth + 0.3, segments, edge=k == 0 or (fine and k == 1))
            b.add(M._transform(stones_bm, *place), ch, "limestone", rot_z=rot, weight=weight * 0.6)
            course.append(i)
        if k > 0:
            # string course on top of a tier, one piece per run of bays
            runs = [i for i in course if i - 1 not in course]
            for first in runs:
                last = first
                while last + 1 in course:
                    last += 1
                m = p0 + along * ((first + last + 1) / 2 / n)
                b.add(M.bm_box((m.x, m.y, top - 0.25), (step * (last - first + 1) + 0.4, depth + 1.6, 0.7), rot_z=rot), ch, "limestone",
                      rot_z=rot, weight=weight * 0.6)


def bridge(b, land, st0, st1, deck0, deck1, ch, stones, rng, width=6.0, bay=22.0, leg=2.6, tier=30.0, weight=0.02):
    """a road bridge over the valley, `deck` heights at its ends"""
    p0, p1 = (Vector((*land.ter.xy(*st), 0.0)) for st in (st0, st1))
    arcade(b, land, p0, p1, deck0, deck1, ch, stones, rng, width=width, bay=bay, leg=leg, tier=tier, fine=False, weight=weight)
    along = p1 - p0
    for k in range(int(along.length / 8.0) + 1):
        c = p0 + along.normalized() * k * 8.0
        land.taken.append((c.x, c.y, width / 2 + 3.0))
    rot = math.atan2(along.y, along.x)
    m = (p0 + p1) / 2
    # deck and parapets, swept so that they follow the slope
    turn = rot - math.pi / 2
    half, drop = along.length / 2 + 2.0, (deck0 - deck1) * (1 + 4.0 / along.length)
    lift = (deck0 + deck1) / 2 + drop / 2
    for profile, mat in (
        ([(-width / 2 - 0.9, -0.5), (width / 2 + 0.9, -0.5), (width / 2 + 0.9, 0.15), (-width / 2 - 0.9, 0.15)], "limestone"),
        ([(-width / 2 - 0.5, 0.1), (-width / 2 + 0.1, 0.1), (-width / 2 + 0.1, 1.4), (-width / 2 - 0.5, 1.4)], stones[1]),
        ([(width / 2 - 0.1, 0.1), (width / 2 + 0.5, 0.1), (width / 2 + 0.5, 1.4), (width / 2 - 0.1, 1.4)], stones[1]),
    ):
        b.add(M.bm_sweep(profile, -half, half, turn, (m.x, m.y, lift), drop), ch, mat, rot_z=rot, weight=weight)


# ---------------------------------------------------------------------------
# town, hamlet, keep and castle

# on the shoulder that is seen through the first gate
TOWN = (322.0, 366.0)
HAMLET = (328.0, -98.0)
KEEP = (545.0, -112.0)
CASTLE = (1003.0, -478.0)
QUAY = (1050.0, -448.0)


def plan_rows(land, centre, rows, columns, pitch, rng, skip=0.1):
    """house plots in rows along the slope, each turned to look downhill: (centre, turn)"""
    x0, y0 = land.ter.xy(*centre)
    down, _ = land.downhill((x0, y0), 40.0)
    plots = []
    for row in rows:
        for col in columns:
            a = (col + 0.5 * (row % 2) + rng.uniform(-0.16, 0.16)) * pitch[0]
            u = (row + rng.uniform(-0.1, 0.1)) * pitch[1]
            c = (x0 - down[1] * a - down[0] * u, y0 + down[0] * a - down[1] * u)
            local, steep = land.downhill(c)
            if rng.random() < skip or steep > 0.75 or not land.free(*c, 5.0, 40.0):
                continue
            plots.append((c, math.atan2(local[0], -local[1])))
    return plots


def plan_sites(land, rng):
    """all building ground is levelled before the terrain mesh is made"""
    xy = land.ter.xy
    town_tower, castle, keep = xy(TOWN[0] - 8, TOWN[1] + 28), xy(*CASTLE), xy(*KEEP)
    chapel = xy(HAMLET[0] - 6, HAMLET[1] - 14)
    land.plot(town_tower, 11.0)
    land.plot(chapel, 7.0)
    land.plot(castle, 25.0, blend=0.5)
    land.plot(keep, 10.0)
    land.taken.append((*xy(*QUAY), 26.0))
    sites = {"tower": town_tower, "chapel": chapel, "castle": castle, "keep": keep}
    sites["town"] = plan_rows(land, TOWN, range(-2, 3), range(-4, 5), (15.0, 17.0), rng)
    sites["hamlet"] = plan_rows(land, HAMLET, range(-1, 3), range(-2, 3), (18.0, 19.0), rng, skip=0.3)
    for c, _ in sites["town"] + sites["hamlet"]:
        land.plot(c, 6.0)
    return sites


def build_house(b, land, c, rot, w, d, h, walls, roof, ch, rng):
    """a chalet on its own cellar: a stone ground floor, a timbered upper one that stands out over
    it, a balcony under the gable that looks down the slope (local -x) and a wide roof. nobody comes
    closer than 80 m, so windows, shutters and beams are flat"""
    lower, upper = walls
    low, _ = land.under(c, rot, w, d)
    z = land.z(c) + 0.2
    ground, out = 3.1, 0.22
    rise, over = d * 0.4, 1.35

    def box(x, y, z0, size, mat, **turn):
        p = A._local(c, rot, x, y)
        b.add(M.bm_box((p[0], p[1], z + z0), size, rot_z=rot, **turn), ch, mat, rot_z=rot, weight=FAR)

    box(0, 0, (0.8 + low - BURIED - z) / 2, (w + 0.6, d + 0.6, 0.8 - (low - BURIED - z)), "socle")
    box(0, 0, ground / 2, (w, d, ground), lower)
    box(0, 0, (ground + h) / 2, (w + out * 2, d + out * 2, h - ground), upper)
    flat = {name: bmesh.new() for name in ("limestone", "timber", "shutter")}

    def panel(mat, face, reach, u0, u1, v0, v1, off, lean=0.0):
        """an upright rectangle on a wall. `lean` moves its top along the wall"""
        corners = [(face[0] * (reach + off) - face[1] * u, face[1] * (reach + off) + face[0] * u, v)
                   for u, v in ((u0, v0), (u1, v0), (u1 + lean, v1), (u0 + lean, v1))]
        flat[mat].faces.new([flat[mat].verts.new(p) for p in corners])

    floors = [(0.0, ground, 0.0)] + [(ground + k * 2.8, 2.8, out) for k in range(round((h - ground) / 2.8))]
    for face, run, reach in (((0, -1), w, d / 2), ((0, 1), w, d / 2), ((1, 0), d, w / 2), ((-1, 0), d, w / 2)):
        n = max(2, int(run / 2.9))
        for base, storey, stands in floors:
            for i in range(n):
                if rng.random() < 0.12:
                    continue
                u, v = (i + 0.5) / n * run - run / 2, base + storey * 0.56
                panel("limestone" if stands == 0.0 else "timber", face, reach + stands, u - 0.62, u + 0.62, v - 0.86, v + 0.86, 0.08)
                panel("shutter", face, reach + stands, u - 0.46, u + 0.46, v - 0.7, v + 0.7, 0.12)
                if stands:
                    for side in (-1, 1):
                        panel("timber", face, reach + stands, u + side * 0.92 - 0.27, u + side * 0.92 + 0.27, v - 0.78, v + 0.78, 0.14)
            if stands and upper != "timber":
                half = run / 2 + stands
                for v in (base, base + storey - 0.24):
                    panel("timber", face, reach + stands, -half, half, v, v + 0.24, 0.05)
                for i in range(n + 1):
                    u = (half - 0.13) * (2 * i / n - 1)
                    panel("timber", face, reach + stands, u - 0.13, u + 0.13, base, base + storey, 0.06)
                for side in (-1, 1):
                    u = side * (half - 0.35)
                    panel("timber", face, reach + stands, u - 0.12, u + 0.12, base + 0.2, base + storey - 0.2, 0.05, lean=-side * 0.7)
    panel("shutter", (-1, 0), w / 2 + out, -0.5, 0.5, h + 0.5, h + 1.8, 0.1)
    for mat, bm in flat.items():
        b.add(M._transform(bm, rot, (c[0], c[1], z)), ch, mat, rot_z=rot, weight=FAR)
    # the balcony with its railing and brackets
    front, wide = -w / 2 - out, d * 0.42
    box(front - 0.65, 0, ground + 0.1, (1.3, wide * 2, 0.18), "timber")
    box(front - 1.25, 0, ground + 0.72, (0.08, wide * 2, 0.75), "timber")
    for side in (-1, 1):
        box(front - 0.65, side * wide, ground + 0.72, (1.3, 0.08, 0.75), "timber")
        box(front - 0.4, side * wide * 0.8, ground - 0.35, (0.8, 0.22, 0.7), "timber")
    A.gable_roof(b, c, rot, w + out * 2, d + out * 2, z + h, rise, ch, roof, "timber", over=over, weight=FAR)
    # bargeboards on both gables, and the purlins they are nailed to
    lean, reach = math.atan2(rise, d / 2 + out), d / 2 + out + over
    for end in (-1, 1):
        x = end * (w / 2 + out + over + 0.03)
        for side in (-1, 1):
            box(x, side * reach / 2, h + rise - reach / 2 * math.tan(lean) + 0.12, (0.14, reach / math.cos(lean), 0.42), "timber", rot_x=-side * lean)
        for y, level in ((0.0, rise - 0.2), (-d / 2 - out, -0.12), (d / 2 + out, -0.12)):
            box(end * (w / 2 + out + over / 2), y, h + level, (over, 0.24, 0.26), "timber")
    box(0, 0, h + rise + 0.27, (w + (out + over) * 2, 0.55, 0.22), roof)
    box(w * 0.22, d * 0.2, h + rise * 0.8, (1.0, 1.0, rise * 0.9 + 1.2), "rubble")
    box(w * 0.22, d * 0.2, h + rise * 1.25 + 0.66, (1.25, 1.25, 0.18), "limestone")


def build_houses(b, land, plots, ch, rng):
    for c, rot in plots:
        # the plot looks downhill along its -y. most gables do too, the others stand along the slope
        rot += rng.uniform(-0.12, 0.12) + (0.0 if rng.random() < 0.3 else math.pi / 2)
        build_house(b, land, c, rot, rng.uniform(9.5, 12.5), rng.uniform(8.0, 10.0), 3.1 + 2.8 * rng.choice((1, 1, 1, 2)), rng.choice(CHALETS),
                    rng.choice(("roof_slate", "roof_slate", "roof_old")), ch, rng)


def build_tower(b, land, c, rot, w, height, ch, stone, clock=None, spire=1.4):
    """a square tower on a foot of great blocks"""
    low, high = land.under(c, rot, w + 2.0, w + 2.0)
    A.bell_tower(b, c, rot, w, low - BURIED, high + height, ch, stone, "limestone", "roof_old", "shutter", "steel_dark", clock=clock,
                 weight=FAR, spire=spire)
    b.add(M.bm_box((c[0], c[1], (high + 3.0 + low - BURIED) / 2), (w * 1.16, w * 1.16, high + 3.0 - low + BURIED), rot_z=rot), ch, "socle",
          rot_z=rot, weight=FAR)


def build_sites(b, land, sites, rng):
    xy = land.ter.xy
    build_houses(b, land, sites["town"], "town", rng)
    build_houses(b, land, sites["hamlet"], "hamlet", rng)
    # both face the ledge they are looked at from
    build_tower(b, land, sites["tower"], 0.35, 10.0, 42.0, "town", "courses", clock="clock", spire=1.7)
    build_tower(b, land, sites["chapel"], 0.2, 6.5, 27.0, "hamlet", "rubble", spire=1.9)

    # a lone keep on the shoulder over the fifth stage
    build_tower(b, land, sites["keep"], 0.5, 9.0, 30.0, "keep", "fieldstone", spire=0.9)

    # the castle on its crag, curtain walls between five towers
    c = sites["castle"]
    top = land.z(c) + 11.0
    corners = [(c[0] + math.cos(a) * r, c[1] + math.sin(a) * r)
               for a, r in ((math.tau * k / 5 + 0.3, 23.0 + 2.5 * (k % 2)) for k in range(5))]
    for k, p in enumerate(corners):
        q = corners[(k + 1) % 5]
        m = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
        low, _ = land.under(m, math.atan2(q[1] - p[1], q[0] - p[0]), math.dist(p, q), 5.0)
        A.rampart(b, p, q, top, low - BURIED, "castle", "fieldstone", "limestone", thick=2.8, merlon=2.4, weight=FAR)
        low, high = land.under(p, 0.0, 12.0, 12.0)
        A.round_tower(b, p, 4.8, top + 6.0 + 3.0 * (k % 3), low - BURIED, "castle", "courses_grey", "limestone",
                      roof="roof_old" if k % 2 else None, dark="shutter", weight=FAR, segments=16)
        b.add(M.bm_cylinder(p, 6.6, low - BURIED, high + 4.0, segments=16, radius_top=5.6), "castle", "socle", weight=FAR)
    build_tower(b, land, (c[0] + 4.0, c[1] - 3.0), 0.3, 13.0, 44.0, "castle", "courses_grey", spire=0.8)
    hall = (c[0] - 9.0, c[1] + 6.0)
    build_house(b, land, hall, 0.3, 11.0, 18.0, 11.5, ("fieldstone", "old_plaster"), "roof_slate", "castle", rng)
    # gatehouse and boat houses where the bridge comes in
    gate = xy(QUAY[0] - 2.0, QUAY[1] + 4.0)
    low, high = land.under(gate, 0.0, 12.0, 12.0)
    A.round_tower(b, gate, 5.0, high + 21.0, low - BURIED, "castle", "courses_grey", "limestone", roof="roof_old", dark="shutter", weight=FAR,
                  segments=16)
    build_houses(b, land, [(xy(QUAY[0] + ds, QUAY[1] + dt), turn) for ds, dt, turn in ((14, -6, 0.6), (20, -24, 0.9), (3, -20, 0.2))],
                 "castle", rng)

    # over the gorge behind the start, and from the foot of the finish ledge to the castle: that
    # line stays on open water, any closer to the shore the headland swallows the road
    bridge(b, land, (-56.0, 170.0), (-56.0, -98.0), 9.0, 9.0, "gorge_bridge", ("courses", "fieldstone"), rng, bay=20.0)
    bridge(b, land, (804.0, -22.0), (1043.0, -440.0), -289.0, -297.5, "lake_bridge", ("courses_grey", "fieldstone"), rng, weight=FAR)


# ---------------------------------------------------------------------------
# course


def build_ramp(b, land, ramp, rng):
    ch = f"st{ramp.stage}"
    edge = (Vector(ramp.quad(1)[1]) - Vector(ramp.quad(1)[0])).length
    face = (Vector(ramp.quad(1)[3]) - Vector(ramp.quad(1)[0])).length
    # whole slabs from end to end and from the ridge to the foot
    tile = tuple(3 * size / max(1, round(size / RAMP_SLAB)) for size in (edge, face))
    S.build_ramp(b, ramp, ch, "ramp_slate", "limestone", along_ridge=True, tile=tile)
    frame_ramp(b, ramp, ch)
    for side in (-1, 1):
        S.edge_strip(b, ramp, side, ch, "travertine", size=0.7, inset=0.95, below=0.42, pieces=1)
    # the aqueduct it stands on, with a stone bracket on every pier to carry the overhang
    fr = ramp.frame
    under = fr.z + ramp.ridge_z - ramp.height
    width = ramp.half_width * 0.62
    s0, s1 = ramp.s0 + 1.9, ramp.s1 - 1.9
    arcade(b, land, fr.p(ramp.lateral, s0), fr.p(ramp.lateral, s1), under + 0.2, fr.z + ramp.end_bottom() + 0.2, ch, STAGE_MASONRY[ramp.stage],
           rng, width=width)
    out, stem = ramp.half_width - 1.5, width / 2 + 0.3
    n = max(1, round((s1 - s0) / 14.0))
    for i in range(n + 1):
        s = s0 + (s1 - s0) * i / n
        z = under - ramp.tilt * (s - ramp.s0) / ramp.length
        for size, mat, foot in ((1.6, "limestone", -3.4), (2.3, "travertine", -0.9)):
            reach = out if mat == "limestone" else out + 0.3
            profile = [(-reach, 0.15), (-reach, -0.75), (-stem, foot), (stem, foot), (reach, -0.75), (reach, 0.15)]
            b.add(M.bm_sweep(profile, -size / 2, size / 2, fr.rot, (*fr.p(ramp.lateral, s)[:2], z)), ch, mat, rot_z=fr.rot, weight=0.03)


def frame_ramp(b, ramp, ch):
    """a bevelled steel frame round both faces: along the foot, over the ridge and round the ends.
    it stands 3 cm proud of the slabs and wraps their edges, so each ramp ends in one clean line"""
    rise, bevel, lip, deep = 0.03, 0.05, 0.07, 0.3
    pieces = []
    for side in (-1, 1):
        ridge0, ridge1, foot1, foot0 = (Vector(p) for p in ramp.quad(side))
        along, down = (ridge1 - ridge0).normalized(), (foot0 - ridge0).normalized()
        up = along.cross(down).normalized()
        up *= math.copysign(1.0, up.z)
        length, height = (ridge1 - ridge0).length, (foot0 - ridge0).length
        for a0, a1, d0, d1 in (
            (-lip, length + lip, -0.02, 0.24),
            (-lip, length + lip, height - 0.42, height + lip),
            (-lip, 0.36, 0.24, height - 0.42),
            (length - 0.36, length + lip, 0.24, height - 0.42),
        ):
            at = lambda a, d, h: ridge0 + along * a + down * d + up * h
            rings = [[at(a, d, h) for a, d in ((a0 + e, d0 + e), (a1 - e, d0 + e), (a1 - e, d1 - e), (a0 + e, d1 - e))]
                     for e, h in ((0.0, -deep), (0.0, rise - bevel * 0.6), (bevel, rise))]
            bm = bmesh.new()
            rings = [[bm.verts.new(p) for p in ring] for ring in rings]
            for low, high in zip(rings, rings[1:]):
                for i in range(4):
                    j = (i + 1) % 4
                    bm.faces.new((low[i], low[j], high[j], high[i]))
            top = bm.faces.new(rings[-1])
            bm.normal_update()
            if top.normal.dot(up) < 0:
                bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
            pieces.append(bm)
    # a round rail closes the joint of the two frames on the ridge
    roll = [(ramp.lateral + 0.09 * math.cos(math.tau * k / 8), ramp.ridge_z + 0.01 + 0.09 * math.sin(math.tau * k / 8)) for k in range(8)]
    pieces.append(M.bm_sweep(roll, ramp.s0 - lip, ramp.s1 + lip, rot_z=ramp.frame.rot, loc=ramp.frame.loc(), drop=ramp.tilt))
    # the frame is thinner than a lightmap texel, it takes its light at these cuts
    cuts = max(1, round(length / 10.0))
    for bm in pieces:
        for k in range(1, cuts):
            bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=ridge0 + along * (length * k / cuts), plane_no=along)
        b.add(bm, ch, "trim_steel", rot_z=ramp.frame.rot)


def lantern(b, p, z, ch, height=1.5):
    b.add(M.bm_box((p[0], p[1], z + 0.15), (0.5, 0.5, 0.3), bevel=0.05), ch, "travertine")
    b.add(M.bm_box((p[0], p[1], z + height / 2), (0.14, 0.14, height)), ch, "steel_dark")
    b.add(M.bm_box((p[0], p[1], z + height + 0.25), (0.3, 0.3, 0.42)), ch, "glow_lantern")
    b.add(M.bm_box((p[0], p[1], z + height + 0.03), (0.42, 0.42, 0.06)), ch, "steel_dark")
    b.add(M.bm_cylinder((p[0], p[1]), 0.36, z + height + 0.46, z + height + 0.76, segments=4, radius_top=0.05), ch, "steel_dark")


def build_ledge_tower(b, land, fr, hl, front, back, ch, stones, rng):
    """what a ledge stands on: four corner piers down to the ground with arcades set back
    between them. the front stays clear of the first ramp, which starts under the gate"""
    q = 3.6
    top = fr.z - 2.0
    half, deep, mid = hl - 1.5, (front - back) / 2, (front + back) / 2
    levels = [top - TIER * k for k in range(1, 8)]
    for sx in (-1, 1):
        for sy in (-1, 1):
            c = fr.p(sx * (half - q / 2), mid + sy * (deep - q / 2))
            pier(b, land, c, fr.rot, q, q, top, levels, ch, stones[0])
            # a blind arch on the two outer faces
            for turn, out in ((0.0, (0, sy)), (math.pi / 2, (sx, 0))):
                p = fr.p(sx * (half - q / 2) + out[0] * (q / 2 + 0.14), mid + sy * (deep - q / 2) + out[1] * (q / 2 + 0.14))
                panel = M._transform(bm_arch_wall(q + 0.5, 2.0, 2.0, 1.0, 0.3, legs=8.0, segments=6, sides=True), fr.rot + turn,
                                     (p[0], p[1], top - 2.0))
                b.add(panel, ch, stones[0], rot_z=fr.rot + turn)
                b.add(M.bm_box((p[0], p[1], top - 10.2), (q + 0.8, 0.6, 0.5), rot_z=fr.rot + turn), ch, "limestone", rot_z=fr.rot + turn)
    w, inset = 2.2, 1.7
    for a, c in (((-half + q, back + inset), (half - q, back + inset)), ((-half + q, front - inset), (half - q, front - inset)),
                 ((-half + inset, back + q), (-half + inset, front - q)), ((half - inset, back + q), (half - inset, front - q))):
        # half a metre into the corner piers
        way = (np.array(c, float) - a) / math.dist(a, c) * 0.5
        arcade(b, land, fr.p(*(a - way)), fr.p(*(c + way)), top, top, ch, stones, rng, width=w, bay=9.5, leg=1.3, ends=False, fine=False)
    # corbels under the cornice
    for y in (back, front):
        for i in range(count := round(half * 2 / 3.2)):
            side = -1 if y == back else 1
            p = fr.p(-half + (i + 0.5) * half * 2 / count, y + side * 0.3)
            b.add(M.bm_box((p[0], p[1], fr.z - 2.45), (0.5, 0.9, 0.8), rot_z=fr.rot), ch, "travertine", rot_z=fr.rot, weight=0.1)
    for side in (-1, 1):
        for i in range(count := round(deep * 2 / 3.2)):
            p = fr.p(side * (half + 0.3), back + (i + 0.5) * deep * 2 / count)
            b.add(M.bm_box((p[0], p[1], fr.z - 2.45), (0.9, 0.5, 0.8), rot_z=fr.rot), ch, "travertine", rot_z=fr.rot, weight=0.1)


def relief(b, fr, a, c, height, ch):
    """shallow blind arches or, on a low wall, pilasters on the side of a wall that looks at
    the middle of its ledge. a and c are (lateral, forward) on that face, render only: it stands
    12 cm off the wall, less than the player's own width keeps the camera away"""
    a, c = np.array(a, float), np.array(c, float)
    length = math.dist(a, c)
    way = (c - a) / length
    # out of the wall, to the inside
    normal = np.array([-way[1], way[0]])
    if normal @ (a + c) > 0:
        normal = -normal
    turn = fr.rot + math.atan2(way[1], way[0])
    n = max(1, round(length / (4.0 if height > 4.0 else 4.6)))
    step = length / n
    if height > 4.0:
        for i in range(n):
            p = fr.p(*(a + way * (i + 0.5) * step + normal * 0.06))
            r = step / 2 - 0.45
            spring = height - 1.3 - r
            panel = bm_arch_wall(step, height - 0.45 - spring, height - 0.45 - spring, r, 0.12, legs=spring, segments=10)
            place = (turn, (p[0], p[1], fr.z + spring))
            b.add(M._transform(panel, *place), ch, "ashlar", rot_z=turn)
            b.add(M._transform(bm_arch_ring(r, 0.3, 0.2, 10), *place), ch, "travertine", rot_z=turn)
            b.add(M.bm_box((*fr.p(*(a + way * i * step + normal * 0.08))[:2], fr.z + spring), (1.0, 0.24, 0.24), rot_z=turn), ch, "travertine",
                  rot_z=turn)
        return
    for i in range(n + 1):
        u = 0.35 + (length - 0.7) * i / n
        p = fr.p(*(a + way * u + normal * 0.05))
        b.add(M.bm_box((p[0], p[1], fr.z + 1.1), (0.6, 0.12, 2.2), rot_z=turn), ch, "ashlar", rot_z=turn)
        b.add(M.bm_box((p[0], p[1], fr.z + 2.05), (0.76, 0.2, 0.22), rot_z=turn), ch, "travertine", rot_z=turn)


def ledge_walls(hl, hf, kind, turn, thick=0.8):
    """inner faces of S.platform_walls as (from, to, height), (lateral, forward) points"""
    x, y = hl - thick, hf - thick
    gate = GATE_HALF + 0.9
    if kind == "start":
        return [((-x, -y), (x, -y), 2.6), ((-x, -y), (-x, y), 2.6), ((x, -y), (x, y), 2.6), ((-x, y), (-gate, y), 2.6), ((gate, y), (x, y), 2.6)]
    if kind == "finish":
        return [((-x, -hf), (-x, y), 2.6), ((x, -hf), (x, y), 2.6), ((-x, y), (x, y), 9.0)]
    far = -turn * x
    lo, hi = (-x, hl) if turn > 0 else (-hl, x)
    return [((far, -y), (far, y), 6.0), ((lo, -y), (hi, -y), 2.6), ((lo, y), (-gate, y), 2.6), ((gate, y), (hi, y), 2.6)]


def build_platform(b, land, fr, hl, hf, kind, ch, turn, digit_value, stones, rng):
    S.slab(b, fr, hl, hf, ch, "travertine", rim=("limestone", 0.5))
    S.platform_walls(b, fr, hl, hf, kind, ch, "courses", turn=turn, gate_half=GATE_HALF, height=2.6, far_height=6.0, end_height=9.0,
                     cap=("travertine", 0.32), base=("limestone", 0.6))
    for a, c, height in ledge_walls(hl, hf, kind, turn):
        relief(b, fr, a, c, height, ch)
    # paving inside a border of the slab's own stone
    paving = [fr.p(x * (hl - 1.7), y * (hf - 1.7), 0.02) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p) for p in paving])
    b.add(bm, ch, "flagstone", rot_z=fr.rot)
    # stepped cornice
    b.add(M.bm_box(fr.p(0, 0, -1.8), (hl * 2 - 0.7, hf * 2 - 0.7, 0.45), rot_z=fr.rot), ch, "travertine", rot_z=fr.rot)
    front = hf - S.GATE_TUCK - 3.0
    back = -hf + 1.2
    build_ledge_tower(b, land, fr, hl, front, back, ch, stones, rng)
    if kind in ("start", "corner"):
        # arched gate with a lantern on each side and the stage number on its inside
        for side in (-1, 1):
            p = fr.p(side * (GATE_HALF + 0.3), hf - 0.4)
            b.add(M.bm_box((p[0], p[1], fr.z + 2.3), (0.8, 1.2, 4.6), rot_z=fr.rot, bevel=0.1), ch, "ashlar", rot_z=fr.rot)
            b.collide(M.bm_box((p[0], p[1], fr.z + 2.3), (0.8, 1.2, 4.6), rot_z=fr.rot))
            b.add(M.bm_box((p[0], p[1], fr.z + 4.75), (1.1, 1.5, 0.3), rot_z=fr.rot, bevel=0.05), ch, "travertine", rot_z=fr.rot)
            q = fr.p(side * (GATE_HALF + 0.3), hf - 1.1)
            b.add(M.bm_box((q[0], q[1], fr.z + 3.4), (0.3, 0.3, 0.5), rot_z=fr.rot), ch, "glow_lantern", rot_z=fr.rot)
            b.add(M.bm_box((q[0], q[1], fr.z + 3.72), (0.44, 0.5, 0.12), rot_z=fr.rot), ch, "steel_dark", rot_z=fr.rot)
        top = fr.p(0, hf - 0.4)
        b.add(M._transform(A.bm_arch_stones(GATE_HALF - 0.1, 0.85, 1.0, 19, rng), fr.rot, (top[0], top[1], fr.z + 4.9)), ch, "travertine",
              rot_z=fr.rot)
        S.digit(b, fr, digit_value, -GATE_HALF - 4.2, hf - 0.88, 0.4, 1.8, "steel_dark", ch)
    # lanterns stand on the wall ends, out of a rider's way
    x, y = hl - 0.4, hf - 0.4
    far = -turn
    posts = {"start": [(-x, -y, 2.6), (x, -y, 2.6), (-x, y, 2.6), (x, y, 2.6)],
             "corner": [(far * x, -y, 6.0), (far * x, y, 6.0), (-far * x, -y, 2.6), (-far * x, y, 2.6)],
             "finish": [(-x, y, 9.0), (x, y, 9.0), (-x, -y, 2.6), (x, -y, 2.6)]}
    for px, py, z in posts[kind]:
        lantern(b, fr.p(px, py), fr.z + z, ch)


# ---------------------------------------------------------------------------
# woods, rocks and what stands on the ledges


def plant(land, props, rng):
    """firs where the aerial photograph shows forest"""
    ter = land.ter
    dice = np.random.default_rng(SEED)
    s, t = (g.ravel() for g in np.meshgrid(np.arange(-500.0, 1700.0, 6.5), np.arange(-900.0, 900.0, 6.5)))
    s, t = s + dice.uniform(-2.8, 2.8, len(s)), t + dice.uniform(-2.8, 2.8, len(t))
    x, y = ter.xy(s, t)
    around = [(dx, dy) for dx in (-2.5, 0.0, 2.5) for dy in (-2.5, 0.0, 2.5)]
    red, green, blue = np.mean([ter.look_up(ter.albedo, x + dx, y + dy) for dx, dy in around], axis=0).T
    rock = ter.look_up(ter.rock, x, y).reshape(len(x), -1)[:, 0]
    z = ter.height(x, y)
    steep = np.hypot(ter.height(x + 5, y) - ter.height(x - 5, y), ter.height(x, y + 5) - ter.height(x, y - 5)) / 10
    chance = (1 - M.smoothstep(0.1, 0.15, green)) * (green > red * 1.12) * (green > blue * 1.12) * (steep < 0.95) * (rock < 0.5)
    flown = np.min([np.sqrt((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2) for px, py, pz in land.course], axis=0)
    # thinner far away, where the photograph alone already reads as wood
    chance = chance * (z > land.lake_z + 1.5) / (1 + (flown / 700) ** 2)
    picked = [i for i in np.nonzero(dice.random(len(x)) < chance)[0] if land.free(x[i], y[i], 0.0, 13.0)]
    picked.sort(key=lambda i: flown[i])
    kinds = [name for name in ("fir_a", "fir_b") if props.has(name)]
    near = 0
    for i in picked[:3000]:
        hit = land.at(x[i], y[i])
        if hit is None:
            continue
        close = flown[i] < 110.0 and near < 220
        near += close
        name = rng.choice(kinds) + ("" if close else "_far")
        # a few big clusters: every one is a draw call per kind
        part = min(3, max(0, int(s[i] // 200))) if close else min(4, max(0, int((s[i] + 200) // 300)))
        size = rng.uniform(0.5, 1.0)
        props.place(name, (x[i], y[i], hit[0] - 0.5), rng.uniform(0, math.tau), size * rng.uniform(0.95, 1.1), cluster=f"wood{part}")
    print(f"[maps] woods: {near} near and {min(3000, len(picked)) - near} far trees of {len(picked)}")


def garden(land, props, plots, rng):
    """firs, boulders and shrubs between the houses, so that they stand in the slope and not on it"""
    firs, rocks, shrubs = ([name for name in names if props.has(name)] for names in
                           (("fir_a", "fir_b"), ("boulder_a", "boulder_b", "boulder_c"), ("shrub_a", "shrub_b", "shrub_c")))
    for (cx, cy), _ in plots:
        for names, count, reach, sizes in ((firs, 5, (8.5, 14.0), (0.35, 0.8)), (rocks, 3, (7.0, 11.0), (1.2, 3.4)), (shrubs, 3, (6.8, 9.0), (1.6, 2.8))):
            for _ in range(count if names else 0):
                a, r, size = rng.uniform(0, math.tau), rng.uniform(*reach), rng.uniform(*sizes)
                x, y = cx + math.cos(a) * r, cy + math.sin(a) * r
                # `taken` keeps 9 m round a plot, here only the houses themselves and the tracks between them are out
                if any(math.hypot(x - px, y - py) < 6.8 for (px, py), _ in plots) or (hit := land.at(x, y)) is None:
                    continue
                name = rng.choice(names)
                span = props.size(name)
                scale = size if names is firs else size / max(span[0], span[1])
                model = f"{name}_far" if f"{name}_far" in props.models else name
                sink = 0.5 if names is firs else span[2] * scale * 0.3
                props.place(model, (x, y, hit[0] - sink), rng.uniform(0, math.tau), scale, cluster="gardens",
                            normal=None if names is firs else hit[1])


def strew(land, props, rng, paths):
    """rocks on the scree, along the water and round the pier feet, shrubs where they are not in the way"""
    ter = land.ter
    rocks = [name for name in ("boulder_a", "boulder_b", "boulder_c") if props.has(name)]
    rubble = [name for name in ("rubble_a", "rubble_b") if props.has(name)]
    mossy = [name for name in ("rocks_moss_a", "rocks_moss_b") if props.has(name)]
    shrubs = [name for name in ("shrub_a", "shrub_b", "shrub_c") if props.has(name)]

    def put(names, x, y, size, sink, wade=0.0, cluster="ground"):
        hit = land.at(x, y, wade)
        if hit is None or not names or any(math.hypot(x - tx, y - ty) < r for tx, ty, r in land.taken):
            return False
        name = rng.choice(names)
        span = props.size(name)
        # `size` is the length it ends up with
        scale = size / max(span[0], span[1])
        # not every small thing has a light version
        model = f"{name}_far" if f"{name}_far" in props.models else name
        props.place(model, (x, y, hit[0] - span[2] * scale * sink), rng.uniform(0, math.tau), scale, cluster=cluster, normal=hit[1])
        return True

    scree = 160
    for _ in range(9000):
        x, y = ter.xy(rng.uniform(-60, 900), rng.uniform(-260, 330))
        if scree and 0.3 < land.downhill((x, y))[1] < 0.85 and float(np.ravel(ter.look_up(ter.rock, x, y))[0]) > 0.45:
            scree -= put(rocks, x, y, rng.uniform(1.5, 6.0), 0.3)
    # the edge of the lake is one straight cut from grid cell to grid cell: boulders stand in it, shrubs behind it
    s, t = (g.ravel() for g in np.meshgrid(np.arange(300.0, 1500.0, 4.0), np.arange(-700.0, 700.0, 4.0)))
    x, y = ter.xy(s, t)
    over = ter.height(x, y) - land.lake_z
    flown = np.min([np.hypot(x - px, y - py) for px, py, _ in land.course], axis=0)
    for i in np.nonzero((over > -2.0) & (over < 5.0))[0]:
        if rng.random() > 0.34 / (1 + (flown[i] / 420) ** 2):
            continue
        px, py = x[i] + rng.uniform(-2, 2), y[i] + rng.uniform(-2, 2)
        if over[i] > 1.6 and rng.random() < 0.45:
            put(shrubs, px, py, rng.uniform(1.8, 3.6), 0.08, cluster="shore")
        else:
            put(rocks, px, py, 1.4 + 5.0 * rng.random() ** 2.5, 0.3, wade=2.4, cluster="shore")
    for path in paths:
        for s, t in path[::4]:
            side = rng.choice((-1, 1)) * rng.uniform(2.6, 5.5)
            x, y = ter.xy(s + side * 0.7, t + side)
            # the mossy ones are fine models, only for where somebody comes by
            by_course = np.hypot(land.course[:, 0] - x, land.course[:, 1] - y).min() < 60.0
            put(mossy if by_course and mossy else rocks, x, y, rng.uniform(1.2, 3.4), 0.3)
    for x, y, _ in land.course:
        a = rng.uniform(0, math.tau)
        put(rocks, x + math.cos(a) * 9.0, y + math.sin(a) * 9.0, rng.uniform(1.5, 4.0), 0.3)
        put(rubble, x - math.cos(a) * 7.0, y - math.sin(a) * 7.0, rng.uniform(3.0, 5.0), 0.2)
        a += rng.uniform(1.0, 5.0)
        put(shrubs, x + math.cos(a) * 11.0, y + math.sin(a) * 11.0, rng.uniform(1.5, 3.0), 0.05)


def dress(props, fr, hl, hf, kind, turn, group, rng):
    """the small things of a ledge. they stand against the walls or on top of them, never where
    somebody would run into something that only looks solid"""
    walls = ledge_walls(hl, hf, kind, turn)

    def put(name, wall, u, off, z=0.0, scale=1.0, spin=0.0):
        """on a wall's inner side, `u` metres along it from its middle, `off` metres from its face"""
        if not props.has(name):
            return
        a, c = np.array(wall[0], float), np.array(wall[1], float)
        way = (c - a) / math.dist(a, c)
        normal = np.array([-way[1], way[0]])
        if normal @ (a + c) > 0:
            normal = -normal
        p = fr.p(*((a + c) / 2 + way * u + normal * off))
        facing = fr.rot + math.atan2(normal[1], normal[0]) + math.pi / 2
        props.place(name, (p[0], p[1], fr.z + z), facing + spin, scale, cluster=group)

    def deep(name):
        return props.size(name)[1] / 2 + 0.08 if props.has(name) else 0.0

    for wall in walls:
        half = math.dist(wall[0], wall[1]) / 2
        # weeds and grit where the paving meets the wall
        for _ in range(int(half * 0.8)):
            put("grass_tuft", wall, rng.uniform(-half, half), rng.uniform(0.1, 0.4), spin=rng.uniform(0, math.tau), scale=rng.uniform(0.5, 1.0))
        for _ in range(int(half * 0.25)):
            put("stones_small", wall, rng.uniform(-half, half), rng.uniform(0.15, 0.4), spin=rng.uniform(0, math.tau), scale=rng.uniform(0.4, 0.8))
        if half > 8.0:
            for side in (-1, 1):
                put("lantern_wall", wall, side * half * 0.5, 0.0, z=1.7)
            if wall[2] < 3.0:
                for side in (-1, 1):
                    put("potted_plant", wall, side * half * 0.35, -0.4, z=2.6)
                    put("planter_box", wall, side * half * 0.72, deep("planter_box"))
                    put("pot_clay", wall, side * half * 0.62, 0.35, scale=1.1)
                    put("ivy_wall", wall, side * half * rng.uniform(0.2, 0.3), 0.16, z=2.5, scale=rng.uniform(0.65, 0.8))
                    put("ivy_wall", wall, side * half * rng.uniform(0.82, 0.9), 0.16, z=2.5, scale=rng.uniform(0.5, 0.7))
            else:
                # a door in the middle one of the blind arches, ivy up the wall beside it
                bays = round(half * 2 / 4.0)
                bay = half * 2 / bays
                door = 0.0 if bays % 2 else bay / 2
                put("iron_gate" if props.has("iron_gate") else "castle_door", wall, door, 0.12)
                put("bench", wall, door - 2 * bay, deep("bench"))
                # it hangs from its origin
                for k in (-2.5, 1.5):
                    put("ivy_wall", wall, door + k * bay, 0.2, z=wall[2], scale=rng.uniform(1.0, 1.4))
        elif kind == "start" and wall[2] < 3.0:
            # one on each side of the gate
            put("statue", wall, 0.0, -0.4, z=2.6, scale=1.4)
    # stores in the corner behind the gate, where nobody lands
    store = walls[1] if kind == "corner" else walls[0]
    end = math.dist(store[0], store[1]) / 2 * (-1 if kind != "corner" or turn > 0 else 1)
    inwards = -math.copysign(1.0, end)
    for name, u, off, spin in (("barrel", 0.55, 0.5, 0.3), ("barrel", 1.45, 0.5, 1.3), ("crate_a", 2.6, None, 0.0)):
        put(name, store, end + inwards * u, deep(name) if off is None else off, spin=spin)


# ---------------------------------------------------------------------------


def flight_probes(frames, platforms, landings):
    """one grid per stage round the way it is flown, falling with its ramps"""
    grids = []
    for fr, (_, hf), (s0, length, top, _) in zip(frames, platforms, landings):
        count = (76, 4, 3)
        run = s0 + length + hf
        forward = np.array(fr.f) * run / (count[0] - 1) + np.array((0.0, 0.0, (top + 17.0) / (count[0] - 1)))
        grids.append(probelib.grid(fr.p(-12.0, -hf, -16.0), [forward, np.array(fr.r) * 8.0, (0.0, 0.0, 9.0)], count))
    return grids


def main():
    opts = M.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    folder = M.tmp_dir(MAP_ID)
    make_materials(folder)
    rng = random.Random(SEED)
    frames, platforms, landings, ramps, finish = layout()
    lake_z = finish.z - LAKE_DROP
    b = M.MapBuilder(MAP_ID, sink_z=lake_z - 0.5, vertex_light=True, groups=GROUPS)
    course = [fr.p(0, 0) for fr in frames] + [finish.p(0, 0)]
    for r in ramps:
        for t in np.linspace(0.0, 1.0, 9):
            course.append(r.frame.p(r.lateral, r.s0 + r.length * t, r.ridge_z - r.tilt * t))

    # the ground first: everything else stands on it
    axis = Vector(finish.p(0, 0)[:2]).normalized()
    ter = terrainlib.Terrain(MAP_ID, tuple(axis))
    land = Land(ter, lake_z, course)
    dig_lake(ter, lake_z, finish.p(0, 0)[:2])
    sites = plan_sites(land, rng)
    paths = [trace(ter, start, lake_z) for start, _, _ in SPRINGS]
    for path in paths:
        carve(ter, path)
    bare_cliffs(ter)
    # with the bed of the lake: its water is not quite opaque
    ter.build(153000, near=(-150, 1100, -500, 420))
    land.settle()

    props = proplib.Props()
    for r in ramps:
        build_ramp(b, land, r, rng)
    for k, fr in enumerate(frames):
        hl, hf = platforms[k]
        kind = "start" if k == 0 else "corner"
        turn = TURNS[k - 1] if k > 0 else 1
        build_platform(b, land, fr, hl, hf, kind, f"pl{k}", turn, k + 1, STAGE_MASONRY[k], rng)
        # two clusters: every one costs a draw call per model
        dress(props, fr, hl, hf, kind, turn, "ledges_high" if k < 3 else "ledges_low", rng)
    build_platform(b, land, finish, FINISH_HALF_LAT, FINISH_LEN / 2, "finish", "pl_end", 1, 0, STAGE_MASONRY[-1], rng)
    dress(props, finish, FINISH_HALF_LAT, FINISH_LEN / 2, "finish", 1, "ledges_low", rng)

    xs = [c[0] for c in b.col_verts]
    ys = [c[1] for c in b.col_verts]
    center = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    build_water(b, land, paths)
    build_sites(b, land, sites, rng)
    plant(land, props, rng)
    garden(land, props, sites["hamlet"] + sites["town"], rng)
    strew(land, props, rng, paths)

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
        "attribution": "Original layout and models made for WebStrafe. Stone, wood, plants and sky photography from Poly Haven (CC0). "
                       "Terrain and aerial photograph: © swisstopo.",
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
    M.finish_map(b, ENV, meta, views, opts, layout=layout_json, terrain=ter, props=props,
                 probes=flight_probes(frames, platforms, landings), weather=True)

main()
