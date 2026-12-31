"""armor plates, mechanical parts and glow lines for the cyborg arms.

every piece is a small signed distance field in the right hand frame (cm),
meshed on its own. plates are thin shells over the muscle surface cut by a
footprint drawn in the surface's own coordinates:

  forearm: (u, s), u = arc length around the arm from the top centre line
           (+ towards the thumb side), s = cm from the wrist towards the elbow
  hand:    (x, y) seen from above the back of the hand
  digits:  (t, lat) along and across each finger segment

the pieces come in kits, one per arms piece of the armor sets, so a player's
arms pick change the plate shapes in first person. plates on a finger or the
hand are rigid on that bone; forearm plates bend with the muscle under them
so wrist roll never pushes the muscle through them.
"""

import math
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

import arm as A
import params as P
import sdf
from suit import FAR, SuitShape

SUIT = SuitShape()
KITS = ("strafe", "anvil", "vector", "quill", "edge")
SQ = math.sqrt(0.5)


@dataclass
class Piece:
    name: str
    set: str  # core or a kit id
    slot: str  # primary, dark, metal, glow (the runtime's material slots)
    fn: Callable
    bounds: tuple
    voxel: float
    tris: int
    rig: object  # "arm" (weights follow the arm), a bone base name, or ("digit", name)
    foot: Callable | None = None  # footprint distance for edge wear and panel lines
    style: str = "plate"  # plate, mech, glow
    side: str = "both"  # both, r (right arm only) or l (left arm only, built in the right frame and mirrored)
    meta: dict = field(default_factory=dict)


# ---------------------------------------------------------------- helpers
def shell(d_surf, gap, th, foot, bevel=0.022, chamfer=0.0):
    """a plate between gap and gap + th over a surface, cut by a footprint"""
    ds = np.abs(d_surf - (gap + th * 0.5)) - th * 0.5
    d = sdf.op_extrude_round(foot + bevel, ds + bevel, bevel)
    if chamfer > 0.0:
        top = d_surf - (gap + th)
        d = np.maximum(d, (foot + top + chamfer) * SQ)
    return d


def dist_polyline(p, pts):
    d = np.full(len(p), np.inf)
    for a, b in zip(pts[:-1], pts[1:]):
        d = np.minimum(d, sdf.dist_segment(p, a, b))
    return d


def densify(path, step=0.12):
    """resample a 2d polyline so mapped 3d points follow the surface"""
    out = [np.asarray(path[0], dtype=np.float64)]
    for a, b in zip(path[:-1], path[1:]):
        a = np.asarray(a, dtype=np.float64)
        b = np.asarray(b, dtype=np.float64)
        n = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        for k in range(1, n + 1):
            out.append(a + (b - a) * k / n)
    return np.array(out)


def bbox(points, margin):
    pts = np.asarray(points)
    return pts.min(axis=0) - margin, pts.max(axis=0) + margin


# ---------------------------------------------------------------- forearm frame
def arm_rm(s):
    half_w, top, bot, _ = A.core_section(s)
    return (half_w + (top - bot) * 0.5) * 0.5


def arm_coords(p):
    """(s, u) of points around the forearm"""
    s = -p[:, 1]
    sc = np.clip(s, -2.0, 40.0)
    half_w, top, bot, _ = A.core_section(sc)
    cz = (top + bot) * 0.5
    theta = np.arctan2(p[:, 2] - cz, p[:, 0])
    u = A._wrap(theta - math.pi / 2) * (half_w + (top - bot) * 0.5) * 0.5
    return s, u


def ang(deg, s):
    """u of an angle around the arm (0 = little finger side, 90 = top, 180 = thumb side)"""
    return math.radians(deg - 90.0) * float(arm_rm(s))


def arm_point(u, s, off):
    """3d point (cm, hand frame) on the muscle at (u, s), pushed out by off"""
    u = np.asarray(u, dtype=np.float64)
    s = np.asarray(s, dtype=np.float64)
    half_w, top, bot, n = A.core_section(s)
    theta = math.pi / 2 + u / ((half_w + (top - bot) * 0.5) * 0.5)
    x, z = A.section_point(half_w, top, bot, n, theta, A.muscle_offset(theta, s) + off)
    return np.stack([x, -s + 0.0 * x, z], axis=-1)


def arm_bounds(poly, off_hi, margin=0.3):
    poly = np.asarray(poly)
    us = np.linspace(poly[:, 0].min(), poly[:, 0].max(), 24)
    ss = np.linspace(poly[:, 1].min(), poly[:, 1].max(), 24)
    uu, ss = np.meshgrid(us, ss)
    pts = np.concatenate([arm_point(uu.ravel(), ss.ravel(), o) for o in (-0.1, off_hi)])
    return bbox(pts, margin)


def arm_surface(p):
    d, _ = SUIT.arm_surface(p)
    return d


def forearm_plate(name, kit, poly, gap=0.03, th=0.16, chamfer=0.05, rc=0.12, glow_paths=(), groove_r=0.085,
                  clip_s=None, tris=900, layer=0.0, slot="primary"):
    """a forearm plate. plates that reach into the watch zone get a right arm
    version and a left arm twin cut back past the watch strap"""
    poly = np.asarray(poly, dtype=np.float64)
    start = P.PLATE_START_S
    if poly[:, 1].min() >= start:
        return _forearm_plate(name, kit, poly, gap, th, chamfer, rc, glow_paths, groove_r, clip_s, None, tris,
                              layer, "both", slot)
    out = _forearm_plate(name, kit, poly, gap, th, chamfer, rc, glow_paths, groove_r, clip_s, None, tris, layer, "r",
                         slot)
    if poly[:, 1].max() - start > 2.0:
        paths = [[q for q in path if q[1] > start + 0.35] for path in glow_paths]
        paths = [p for p in paths if len(p) >= 2]
        lo_poly = poly.copy()
        out += _forearm_plate(f"{name}_l", kit, lo_poly, gap, th, chamfer, rc, paths, groove_r, clip_s, start,
                              tris, layer, "l", slot)
    return out


def _forearm_plate(name, kit, poly, gap, th, chamfer, rc, glow_paths, groove_r, clip_s, min_s, tris, layer, side,
                   slot="primary"):
    base = gap + layer

    def foot(p):
        s, u = arm_coords(p)
        f = sdf.sd_polygon2(u, s, poly) - rc
        if clip_s is not None:
            f = np.maximum(f, s - clip_s)
        if min_s is not None:
            f = np.maximum(f, min_s - s)
        return f

    grooves = [densify(path) for path in glow_paths]
    grooves3 = [arm_point(g[:, 0], g[:, 1], base + th) for g in grooves]

    def fn(p):
        d = shell(arm_surface(p), base, th, foot(p), chamfer=chamfer)
        for g in grooves3:
            d = sdf.smax(d, groove_r - dist_polyline(p, g), 0.02)
        return d

    bpoly = poly.copy()
    if min_s is not None:
        bpoly[:, 1] = np.maximum(bpoly[:, 1], min_s - 0.3)
    pieces = [Piece(name, kit, slot, fn, arm_bounds(bpoly, base + th + 0.1, 0.35 + rc), 0.035, tris, "arm", foot,
                    side=side)]
    for k, g in enumerate(grooves):
        glow = glow_strip(f"{name}_glow{k}", kit, arm_point(g[:, 0], g[:, 1], base + th - 0.05), "arm")
        glow.side = side
        pieces.append(glow)
    return pieces


# ---------------------------------------------------------------- glow
def glow_strip(name, kit, pts3, rig, r=0.034):
    pts3 = np.asarray(pts3, dtype=np.float64)

    def fn(p):
        return dist_polyline(p, pts3) - r

    return Piece(name, kit, "glow", fn, bbox(pts3, r + 0.12), 0.016, max(70, int(len(pts3) * 8)), rig,
                 style="glow")


# ---------------------------------------------------------------- hand
def hand_top(x, y):
    return SUIT.palm_top(x, y)


def knuckle_line_y(x, margin):
    """y of the knuckle row (minus a margin) at x, flat past the index and pinky"""
    c = np.array([SUIT.knuckle_centre(n) for n in P.FINGER_ORDER])
    return np.interp(x, c[:, 0], c[:, 1]) - margin


SHELL_TH = 0.12
SHELL_GAP = 0.03


def hand_shell(name, kit, inset=0.25, margin=0.05, start=1.25, th=SHELL_TH, chamfer=0.035, tris=2600,
               glow_paths=(), groove_r=0.07):
    """the back of the hand as one tailored dorsal glove shell with smooth
    rounded wrist and knuckle borders so decimation never produces jagged edges"""
    outline = SUIT.palm_outline

    def foot(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        f = sdf.sd_polygon2(x, y, outline) + inset
        f = sdf.smax(f, y - knuckle_line_y(x, margin), 0.38)
        f = sdf.smax(f, start - y, 0.55)
        return sdf.smax(f, 0.42 - z, 0.25)

    grooves = [densify(path, 0.1) for path in glow_paths]
    grooves3 = []
    for g in grooves:
        q = np.stack([g[:, 0], g[:, 1], hand_top(g[:, 0], g[:, 1]) + 1.0], axis=1)
        # drop each path point onto the shell's top surface
        for _ in range(4):
            q[:, 2] -= SUIT.sd_palm(q) - (SHELL_GAP + th)
        grooves3.append(q)

    def fn(p):
        d = shell(SUIT.sd_palm(p), SHELL_GAP, th, foot(p), chamfer=chamfer)
        for g in grooves3:
            d = sdf.smax(d, groove_r - dist_polyline(p, g), 0.02)
        return d

    lo = np.array([outline[:, 0].min() - 0.3, start - 0.4, -0.4])
    hi = np.array([outline[:, 0].max() + 0.3, knuckle_line_y(0.0, margin) + 1.6, 3.0])
    pieces = [Piece(name, kit, "primary", fn, (lo, hi), 0.028, tris, "hand", foot)]
    for k, g3 in enumerate(grooves3):
        pieces.append(glow_strip(f"{name}_glow{k}", kit, g3 - np.array([0.0, 0.0, 0.05]), "hand"))
    return pieces


# top plates sit on the shell
ON_SHELL = SHELL_GAP + SHELL_TH - 0.04


def hand_plate(name, kit, poly, gap=0.06, th=0.15, chamfer=0.05, rc=0.12, glow_paths=(), groove_r=0.08,
               tris=700, slot="primary", layer=0.0):
    poly = np.asarray(poly, dtype=np.float64)
    base = gap + layer

    def foot(p):
        f = sdf.sd_polygon2(p[:, 0], p[:, 1], poly) - rc
        return np.maximum(f, 0.4 - p[:, 2])

    grooves = [densify(path, 0.1) for path in glow_paths]
    grooves3 = [np.stack([g[:, 0], g[:, 1], hand_top(g[:, 0], g[:, 1]) + base + th], axis=1) for g in grooves]

    def fn(p):
        d = shell(SUIT.sd_palm(p), base, th, foot(p), chamfer=chamfer)
        for g in grooves3:
            d = sdf.smax(d, groove_r - dist_polyline(p, g), 0.02)
        return d

    xy = poly
    z = hand_top(xy[:, 0], xy[:, 1])
    lo = np.array([xy[:, 0].min(), xy[:, 1].min(), z.min() - 0.6])
    hi = np.array([xy[:, 0].max(), xy[:, 1].max(), z.max() + base + th + 0.3])
    pieces = [Piece(name, kit, slot, fn, (lo - 0.35, hi + 0.35), 0.028, tris, "hand", foot)]
    for k, (g, g3) in enumerate(zip(grooves, grooves3)):
        pieces.append(glow_strip(f"{name}_glow{k}", kit, g3 - np.array([0.0, 0.0, 0.05]), "hand"))
    return pieces


def knuckle_caps(name, kit, style, slot="dark", tris=420, layer=0.0):
    """caps over the four knuckle heads, rigid on the hand"""
    centres = [SUIT.knuckle_centre(n) for n in P.FINGER_ORDER]
    radii = [SUIT.fingers[n]["radii"][0] for n in P.FINGER_ORDER]

    if style == "bar":
        line = np.array([c[:2] for c in centres])
        line = np.concatenate([[line[0] + (line[0] - line[1]) * 0.35], line, [line[-1] + (line[-1] - line[-2]) * 0.3]])

        def surf(p):
            d = sdf.sd_sphere(p, centres[0], radii[0])
            for c, r in zip(centres[1:], radii[1:]):
                d = sdf.smin(d, sdf.sd_sphere(p, c, r), 1.3)
            return d

        def foot(p):
            q = np.stack([p[:, 0], p[:, 1], np.zeros(len(p))], axis=1)
            l3 = np.stack([line[:, 0], line[:, 1], np.zeros(len(line))], axis=1)
            f = dist_polyline(q, l3) - 0.62
            return np.maximum(f, 0.25 - (p[:, 2] - np.interp(p[:, 0], line[:, 0], [c[2] for c in [centres[0]] + centres + [centres[-1]]])))

        def fn(p):
            return shell(surf(p), 0.04 + layer, 0.17, foot(p), chamfer=0.06)

        lo = np.min(centres, axis=0) - 1.6
        hi = np.max(centres, axis=0) + 1.6
        return Piece(name, kit, slot, fn, (lo, hi), 0.026, tris, "hand", foot)

    def one_foot(p, c, r):
        dx = p[:, 0] - c[0]
        dy = p[:, 1] - c[1]
        if style == "oval":
            f = (np.sqrt((dx / (0.78 * r)) ** 2 + (dy / (0.92 * r)) ** 2) - 1.0) * 0.7 * r
        elif style == "diamond":
            f = (np.abs(dx) / (0.62 * r) + np.abs(dy) / (0.95 * r) - 1.0) * 0.45 * r
        else:  # disc
            f = np.sqrt(dx * dx + dy * dy) - 0.46 * r
        return np.maximum(f, 0.2 - (p[:, 2] - c[2]))

    def fn(p):
        d = np.full(len(p), FAR)
        for c, r in zip(centres, radii):
            d = np.minimum(d, shell(sdf.sd_sphere(p, c, r), 0.025 + layer, 0.1, one_foot(p, c, r), chamfer=0.035))
        return d

    def foot(p):
        f = np.full(len(p), FAR)
        for c, r in zip(centres, radii):
            f = np.minimum(f, one_foot(p, c, r))
        return f

    lo = np.min(centres, axis=0) - 1.3
    hi = np.max(centres, axis=0) + 1.3
    return Piece(name, kit, slot, fn, (lo, hi), 0.022, tris, "hand", foot)


# ---------------------------------------------------------------- digits
def digit_segments(digit):
    """per bone segment: (a, b, ra, rb, dorsal dir, side dir, bone)"""
    if digit == "thumb":
        t = SUIT.thumb
        pts, pads, radii = t["points"], t["pads"], t["radii"]
        tip_c = pts[3] - P.normalize(pts[3] - pts[2]) * radii[3]
        ends = [(pts[0], pts[1]), (pts[1], pts[2]), (pts[2], tip_c)]
        rr = [(radii[0], radii[1]), (radii[1], radii[2]), (radii[2], radii[3])]
        out = []
        for i, ((a, b), (ra, rb)) in enumerate(zip(ends, rr)):
            u = P.normalize(b - a)
            dors = -np.asarray(pads[i], dtype=np.float64)
            dors = P.normalize(dors - u * np.dot(dors, u))
            out.append((a, b, ra, rb, dors, np.cross(u, dors), f"thumb_{i + 1:02d}"))
        return out
    f = SUIT.fingers[digit]
    pts, radii, axis = f["points"], f["radii"], f["axis"]
    tip_c = pts[3] - P.normalize(pts[3] - pts[2]) * radii[3]
    ends = [(pts[0], pts[1]), (pts[1], pts[2]), (pts[2], tip_c)]
    out = []
    for i, (a, b) in enumerate(ends):
        u = P.normalize(b - a)
        dors = P.normalize(np.cross(u, axis))
        out.append((a, b, radii[i], radii[i + 1], dors, np.cross(u, dors), f"{digit}_{i + 1:02d}"))
    return out


def finger_plates(name, kit, digit, which, width=0.88, th=0.1, tip="round", gap=0.02, joint_gap=0.14,
                  knuckle_gap=0.5, chamfer=0.03, slot="primary", ventral=False):
    """dorsal plates on the chosen segments of one digit (0 = the bone nearest the hand),
    nearly end to end so the finger reads as segmented armour. ventral puts
    grip pads on the palm side instead, with wider joint gaps since that side
    folds shut when the finger curls"""
    segs = digit_segments(digit)
    shapes = []
    for i in which:
        a, b, ra, rb, dors, side, bone = segs[i]
        if ventral:
            dors, side = -dors, -side
        L = float(np.linalg.norm(b - a))
        t0 = knuckle_gap if (i == 0 and digit != "thumb") else joint_gap
        if digit == "thumb" and i == 0:
            t0 = 1.2
        distal = i == 2
        t1 = L + rb * (0.5 if ventral else 0.85) if distal else L - joint_gap
        w0 = width * (ra + (rb - ra) * t0 / L)
        w1 = width * (ra + (rb - ra) * min(t1, L) / L) * (0.82 if distal else 1.0)
        if tip == "point":
            poly = [(t0, -w0), (t1 - 0.45 * w1, -w1), (t1, 0.0), (t1 - 0.45 * w1, w1), (t0, w0)]
        elif tip == "square":
            poly = [(t0, -w0), (t1, -w1), (t1, w1), (t0, w0)]
        else:
            k = 0.5 if distal else 0.25
            poly = [(t0, -w0), (t1 - k * w1, -w1), (t1, -w1 * 0.45), (t1, w1 * 0.45), (t1 - k * w1, w1), (t0, w0)]
        shapes.append((a, b, ra, rb, dors, side, np.array(poly)))

    def seg_foot(p, a, b, dors, side, poly):
        q = p - a
        u = P.normalize(b - a)
        f = sdf.sd_polygon2(q @ u, q @ side, poly) - 0.05
        return np.maximum(f, 0.1 - q @ dors)

    def fn(p):
        d = np.full(len(p), FAR)
        for a, b, ra, rb, dors, side, poly in shapes:
            surf = sdf.sd_round_cone(p, a, b, ra, rb)
            d = np.minimum(d, shell(surf, gap, th, seg_foot(p, a, b, dors, side, poly), chamfer=chamfer))
        return d

    def foot(p):
        f = np.full(len(p), FAR)
        for a, b, ra, rb, dors, side, poly in shapes:
            f = np.minimum(f, seg_foot(p, a, b, dors, side, poly))
        return f

    pts = []
    for a, b, ra, rb, *_ in shapes:
        pts += [a, b]
    lo, hi = bbox(pts, max(s[2] for s in shapes) + th + 0.35)
    tris = 130 * len(shapes)
    return Piece(name, kit, slot, fn, (lo, hi), 0.022, tris, ("digit", digit), foot)


# ---------------------------------------------------------------- core
def core_pieces():
    out = []
    s0, s1 = P.WRIST_BAND_S
    sm = (s0 + s1) * 0.5
    hw = (s1 - s0) * 0.5

    def band_foot(p):
        s = -p[:, 1]
        # contoured tactical neoprene/velcro wrist cuff with subtle closure seam
        return np.maximum(np.abs(s - sm) - hw, 0.045 - np.abs(s - (sm + 0.35)))

    def band(p):
        d, theta = SUIT.arm_surface(p, bumps=False)
        # raised dorsal velcro closure tab across the top of the wrist
        tab_s = np.abs((-p[:, 1]) - sm) - (hw * 0.72)
        tab_u = np.abs(A._wrap(theta - math.pi * 0.52)) - 0.85
        tab_f = np.maximum(tab_s, tab_u * 2.2)
        base_cuff = shell(d, 0.0, 0.15, band_foot(p), bevel=0.03, chamfer=0.04)
        strap_tab = shell(d, 0.12, 0.11, tab_f, bevel=0.03, chamfer=0.035)
        return sdf.smin(base_cuff, strap_tab, 0.04)

    lo = np.array([-3.6, -s1 - 0.4, -2.8])
    hi = np.array([3.6, -s0 + 0.4, 2.8])
    out.append(Piece("wrist_band", "core", "dark", band, (lo, hi), 0.03, 1200, "arm", band_foot, style="mech"))

    # two low-profile matte-metal wrist-strap keeper buckles seated cleanly on the
    # radial and ulnar sides of the velcro cuff (replaces sci-fi cables)
    rods = []
    for deg in (22.0, 158.0):
        path = densify([(ang(deg, sm), s0 + 0.45), (ang(deg, sm), s1 - 0.45)], 0.18)
        rods.append(arm_point(path[:, 0], path[:, 1], 0.14))

    def buckles(p):
        d = np.full(len(p), FAR)
        for r in rods:
            d = np.minimum(d, dist_polyline(p, r) - 0.10)
            for end in (r[0], r[-1]):
                d = sdf.smin(d, sdf.sd_sphere(p, end, 0.13), 0.04)
        return d

    lo, hi = bbox(np.concatenate(rods), 0.4)
    out.append(Piece("cables", "core", "metal", buckles, (lo, hi), 0.024, 520, "arm", None, style="mech"))

    # palm side: reinforced stitched tactical suede palm bolster & finger grip pads
    outline = SUIT.palm_outline

    def palm_foot(p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        f = sdf.sd_polygon2(x, y, outline) + 0.42
        f = np.maximum(f, y - knuckle_line_y(x, 1.3))
        f = np.maximum(f, 0.9 - y)
        f = np.maximum(f, -1.75 - x)
        # natural palm-crease flex channel splitting heel & upper grip pad
        f = np.maximum(f, 0.065 - np.abs(y - 5.1))
        return np.maximum(f, z + 0.42)

    def palm(p):
        return shell(SUIT.sd_palm(p), 0.018, 0.072, palm_foot(p), chamfer=0.028)

    lo = np.array([outline[:, 0].min(), 0.5, -2.8])
    hi = np.array([outline[:, 0].max(), knuckle_line_y(0.0, 0.0), 0.4])
    out.append(Piece("palm_plate", "core", "dark", palm, (lo, hi), 0.026, 620, "hand", palm_foot))
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"pads_{d}", "core", d, (0, 1, 2), width=0.62, th=0.062, joint_gap=0.3,
                                 knuckle_gap=1.0, slot="dark", ventral=True))
    out.append(finger_plates("pads_thumb", "core", "thumb", (1, 2), width=0.62, th=0.062, joint_gap=0.3,
                             slot="dark", ventral=True))
    return out


# ---------------------------------------------------------------- kits
# Every kit starts its forearm tactical sleeve cuff cleanly past the watch zone
# (s >= 9.35 cm) so both left and right sleeves match symmetrically like CS2
# combat shirts while leaving the dive wristwatch unobstructed on the left wrist.

def _sleeve_poly(s0, s1, d0=-35.0, d1=215.0):
    """wraparound tactical combat-shirt sleeve panel from s0 to s1"""
    return [
        (ang(d0, s0), s0),
        (ang(d0, s1), s1),
        (ang(d1, s1), s1),
        (ang(d1, s0), s0),
    ]


def kit_strafe():
    """CS2 Sport Gloves (Superconductor / Vice / Pandora style) + tailored tactical sleeve"""
    k = "strafe"
    out = []
    # tailored tactical combat-shirt forearm sleeve + folded cuff hem
    out += forearm_plate("strafe_fore", k, _sleeve_poly(9.5, 25.5, -35.0, 215.0), th=0.12, chamfer=0.04, rc=0.18,
                         tris=1400)
    out += forearm_plate("strafe_fore_top", k, _sleeve_poly(9.35, 12.1, -30.0, 210.0), layer=0.11, th=0.11,
                         chamfer=0.045, rc=0.12,
                         glow_paths=[[(ang(15.0, 10.7), 10.7), (ang(90.0, 10.7), 10.7), (ang(165.0, 10.7), 10.7)]],
                         groove_r=0.052, tris=900)
    out += hand_shell("strafe_hand", k, inset=0.22, margin=0.05, start=0.8, th=0.095, chamfer=0.035, tris=1700)
    # sculpted sport-glove dorsal leather/mesh hex patch with fine accent piping
    spine = [(-0.2, 1.55), (1.35, 1.55), (2.1, 4.0), (1.7, 7.25), (-0.55, 7.45), (-1.15, 4.0)]
    out += hand_plate("strafe_hand_top", k, spine, layer=0.09, th=0.085, chamfer=0.035, rc=0.14,
                      glow_paths=[[(0.58, 2.3), (0.62, 6.6)]], groove_r=0.052, tris=540)
    out.append(knuckle_caps("strafe_knuckles", k, "oval", slot="dark", tris=520, layer=0.095))
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"strafe_{d}", k, d, (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    out.append(finger_plates("strafe_thumb", k, "thumb", (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    return out


def kit_anvil():
    """CS2 Specialist Gloves (Foundation / Fade / Crimson Web) + heavy ribbed combat sleeve"""
    k = "anvil"
    out = []
    bands = [(9.35, 12.9), (13.3, 17.0), (17.4, 21.2), (21.6, 25.4)]
    for i, (s0, s1) in enumerate(bands):
        sm = (s0 + s1) * 0.5
        trim = [[(ang(45.0, sm), sm), (ang(135.0, sm), sm)]] if i == 0 else []
        out += forearm_plate(f"anvil_fore{i}", k, _sleeve_poly(s0, s1, -30.0, 210.0), th=0.14, chamfer=0.055,
                             rc=0.12, glow_paths=trim, groove_r=0.052, tris=850)
    out += hand_shell("anvil_hand", k, inset=0.16, th=0.10, chamfer=0.035, tris=1700)
    hand = [(-0.7, 1.45), (1.9, 1.45), (3.1, 3.3), (3.05, 6.6), (-1.45, 6.95), (-1.55, 2.95)]
    out += hand_plate("anvil_hand_top", k, hand, layer=0.095, th=0.11, chamfer=0.05, rc=0.12,
                      glow_paths=[[(-0.5, 6.1), (2.3, 5.85)]], groove_r=0.052, tris=650)
    out.append(knuckle_caps("anvil_knuckles", k, "bar", slot="dark", tris=620, layer=0.10))
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"anvil_{d}", k, d, (0, 1, 2), width=0.88, th=0.09, tip="square", chamfer=0.035))
    out.append(finger_plates("anvil_thumb", k, "thumb", (0, 1, 2), width=0.88, th=0.09, tip="square", chamfer=0.035))
    return out


def kit_vector():
    """CS2 Lightweight Tactical Sport / Recon Gloves + streamlined combat sleeve"""
    k = "vector"
    out = []
    out += forearm_plate("vector_sleeve", k, _sleeve_poly(9.4, 25.0, -30.0, 210.0), th=0.10, chamfer=0.035, rc=0.18,
                         tris=1200)
    spine = [(-0.55, 9.6), (0.55, 9.6), (0.68, 24.4), (-0.68, 24.4)]
    out += forearm_plate("vector_spine", k, spine, layer=0.09, th=0.08, rc=0.28, chamfer=0.03,
                         glow_paths=[[(0.0, 10.2), (0.0, 12.8)]], groove_r=0.05, tris=550, slot="dark")
    out += hand_shell("vector_hand", k, inset=0.42, th=0.085, chamfer=0.03,
                      glow_paths=[[(0.62, 1.9), (0.66, 6.7)]], groove_r=0.05, tris=1500)
    out.append(knuckle_caps("vector_knuckles", k, "disc", slot="dark", layer=0.085))
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"vector_{d}", k, d, (0, 1, 2), width=0.74, th=0.068, tip="round", chamfer=0.025))
    out.append(finger_plates("vector_thumb", k, "thumb", (1, 2), width=0.74, th=0.068, tip="round", chamfer=0.025))
    return out


def kit_quill():
    """CS2 Moto / Polygon Tactical Gloves + chevron-stitched combat sleeve"""
    k = "quill"
    out = []
    slope = 0.28
    u_lo_deg, u_hi_deg = -20.0, 200.0
    for i, s0 in enumerate((9.4, 12.9, 16.4, 19.9)):
        ulo = ang(u_lo_deg, s0 + 2.0)
        uhi = ang(u_hi_deg, s0 + 2.0)
        c = 0.2
        L = 3.15

        def front(u, s0=s0):
            return s0 + slope * abs(u - c)

        poly = [(ulo, front(ulo)), (c, s0), (uhi, front(uhi)), (uhi, front(uhi) + L), (c, s0 + L), (ulo, front(ulo) + L)]
        glow = [[(ulo + 1.2, front(ulo + 1.2) + 0.55), (c, s0 + 0.55), (uhi - 1.2, front(uhi - 1.2) + 0.55)]] if i == 0 else []
        out += forearm_plate(f"quill_fore{i}", k, poly, th=0.12, chamfer=0.04, rc=0.1, clip_s=25.6,
                             glow_paths=glow, groove_r=0.052, tris=800)
    out += hand_shell("quill_hand", k, inset=0.22, th=0.095, chamfer=0.035, tris=1650)
    blade_a = [(0.1, 1.35), (1.05, 1.55), (-0.35, 7.3), (-1.4, 7.05)]
    blade_b = [(0.9, 1.35), (1.85, 1.45), (3.25, 6.75), (2.3, 7.05)]
    out += hand_plate("quill_hand_a", k, blade_a, layer=0.09, th=0.085, chamfer=0.035, rc=0.12,
                      glow_paths=[[(0.45, 2.2), (-0.7, 6.6)]], groove_r=0.05, tris=480)
    out += hand_plate("quill_hand_b", k, blade_b, layer=0.09, th=0.085, chamfer=0.035, rc=0.12,
                      glow_paths=[[(1.55, 2.2), (2.7, 6.4)]], groove_r=0.05, tris=480)
    out.append(knuckle_caps("quill_knuckles", k, "diamond", slot="dark", layer=0.095))
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"quill_{d}", k, d, (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    out.append(finger_plates("quill_thumb", k, "thumb", (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    return out


def kit_edge():
    """CS2 Driver / Tactical Moto Gloves (default): tailored combat-shirt sleeve
    cuff, contoured stitched leather dorsal shell, molded matte-carbon knuckle
    bridge, and articulated rounded tactical leather finger guards"""
    k = "edge"
    out = []
    # tailored tactical combat-shirt forearm sleeve (clean symmetric cuff past the watch zone)
    out += forearm_plate("edge_fore", k, _sleeve_poly(9.5, 25.8, -40.0, 220.0), th=0.12, chamfer=0.04, rc=0.16,
                         slot="primary", tris=1450)
    # folded tactical sleeve cuff collar with subtle accent stitch piping along the hem
    out += forearm_plate("edge_cuff", k, _sleeve_poly(9.35, 11.9, -35.0, 215.0), layer=0.11, th=0.11, chamfer=0.045,
                         rc=0.12, slot="dark",
                         glow_paths=[[(ang(18.0, 10.5), 10.5), (ang(90.0, 10.5), 10.5), (ang(162.0, 10.5), 10.5)]],
                         groove_r=0.052, tris=900)
    # contoured tactical glove dorsal leather shell (smooth rounded wrist & side borders)
    out += hand_shell("edge_hand", k, inset=0.26, margin=0.05, start=1.35, th=0.085, chamfer=0.032, tris=2800)
    # sleek flush matte-carbon dorsal reinforcement panel with fine accent piping
    ridge = [(-0.75, 2.25), (1.85, 2.25), (2.45, 4.4), (2.15, 6.85), (-1.05, 6.95), (-1.45, 4.4)]
    out += hand_plate("edge_hand_ridge", k, ridge, layer=0.075, th=0.048, chamfer=0.024, rc=0.28, slot="dark",
                      glow_paths=[[(0.55, 2.85), (0.55, 6.25)]], groove_r=0.048, tris=1100)
    # molded matte-carbon Moto/Sport armored knuckle bridge across all 4 knuckles
    out.append(knuckle_caps("edge_knuckles", k, "bar", slot="dark", tris=1100, layer=0.085))
    # low-profile articulated leather finger strips (rounded, natural CS2 tactical silhouette)
    for d in P.FINGER_ORDER:
        out.append(finger_plates(f"edge_{d}", k, d, (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    out.append(finger_plates("edge_thumb", k, "thumb", (0, 1, 2), width=0.82, th=0.075, tip="round", chamfer=0.028))
    return out


def all_pieces():
    out = core_pieces()
    for fn in (kit_strafe, kit_anvil, kit_vector, kit_quill, kit_edge):
        out += fn()
    return out
