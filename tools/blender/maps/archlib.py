"""architecture and scenery for the flagship maps: arcades and viaducts, bell towers,
houses, fortress walls, cypresses, cliffs and a ring of distant mountains.

everything here is render only. a map keeps its collision hulls in its own build
script and dresses them with these parts, placed out of reach or flush with a face
that already collides. parts take their own random.Random, never the one the
course uses, so adding a tower can not move a jump.

materials are passed in by name, so each map picks its own stone.
"""

import math
from types import SimpleNamespace

import bmesh
import numpy as np
from mathutils import Vector

import maplib as M


def _rot(dx, dy):
    return math.atan2(dy, dx)


def _local(c, rot, x, y):
    """world xy of a point (x right, y back) in a part's own frame"""
    ca, sa = math.cos(rot), math.sin(rot)
    return (c[0] + x * ca - y * sa, c[1] + x * sa + y * ca)


# ---------------------------------------------------------------------------
# arcades


def _bm_arcade_tier(length, height, slope, n, leg, spring, depth, segments):
    """one wall of `n` round arched bays along local x, its top rising by `slope`"""
    bay = length / n
    r = bay / 2 - leg
    pts = [(0.0, 0.0), (0.0, height), (length, height + slope), (length, 0.0)]
    for i in reversed(range(n)):
        cx = (i + 0.5) * bay
        pts += [(cx + r, 0.0), (cx + r, spring)]
        pts += [(cx + math.cos(math.pi * k / segments) * r, spring + math.sin(math.pi * k / segments) * r) for k in range(1, segments)]
        pts += [(cx - r, spring), (cx - r, 0.0)]
    bm = bmesh.new()
    front = [bm.verts.new((x, -depth / 2, z)) for x, z in pts]
    back = [bm.verts.new((x, depth / 2, z)) for x, z in pts]
    bm.faces.new(front)
    bm.faces.new(list(reversed(back)))
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        bm.faces.new((front[i], back[i], back[j], front[j]))
    return M._outward(bm)


def _bm_voussoirs(r_in, r_out, depth, segments):
    """the ring of arch stones standing proud of the wall, local x/z plane"""
    bm = bmesh.new()
    rings = []
    for k in range(segments + 1):
        a = math.pi * k / segments
        c, s = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((c * r, y, s * r)) for r, y in
                      ((r_in, -depth / 2), (r_out, -depth / 2), (r_out, depth / 2), (r_in, depth / 2))])
    for k in range(segments):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]))
    bm.faces.new(rings[0])
    bm.faces.new(list(reversed(rings[-1])))
    return M._outward(bm)


def arcade(b, p0, p1, top0, top1, base_z, chunk, stone, trim, width=4.0, bay=16.0, tier=34.0, leg=2.2,
           weight=0.05, segments=10, parapet=0.0, rings=True):
    """a viaduct from p0 to p1 (xy) carrying a deck at top0..top1, in as many tiers of
    arches as it takes to come down to base_z. the lowest tiers stand on the ground, the
    top one follows the slope"""
    p0 = Vector((p0[0], p0[1], 0.0))
    p1 = Vector((p1[0], p1[1], 0.0))
    along = p1 - p0
    length = along.length
    rot = _rot(along.x, along.y)
    n = max(1, round(length / bay))
    step = length / n
    r = step / 2 - leg
    low = min(top0, top1)
    tiers = max(1, round((low - base_z) / tier))
    th = (low - base_z) / tiers
    for t in range(tiers):
        z = base_z + th * t
        top_tier = t == tiers - 1
        depth = width + (tiers - 1 - t) * 1.1
        crown = min(3.2, th * 0.1)
        spring = max(1.0, th - crown - r)
        rise = max(top0, top1) - low if top_tier else 0.0
        bm = _bm_arcade_tier(length, th + (top0 - low if top_tier else 0.0), (top1 - top0) if top_tier else 0.0, n, leg, spring,
                             depth, segments)
        b.add(M._transform(bm, rot, (p0.x, p0.y, z)), chunk, stone, rot_z=rot, weight=weight)
        for i in range(n):
            c = p0 + along * ((i + 0.5) / n)
            if rings:
                ring = _bm_voussoirs(r - 0.02, r + 1.0, depth + 0.5, segments)
                b.add(M._transform(ring, rot, (c.x, c.y, z + spring)), chunk, trim, rot_z=rot, weight=weight * 0.5)
                # impost blocks the arches spring from
                for side in (-1, 1):
                    q = c + along.normalized() * side * (r + leg * 0.5 - 0.1)
                    b.add(M.bm_box((q.x, q.y, z + spring - 0.45), (leg + 0.4, depth + 0.6, 0.9), rot_z=rot), chunk, trim, rot_z=rot,
                          weight=weight * 0.5)
        # buttress on every pier, stepping in with each tier
        for i in range(n + 1):
            c = p0 + along * (i / n)
            top = z + th - crown * 0.4
            b.add(M.bm_box((c.x, c.y, (z + top) / 2), (leg * 1.05, depth + 1.6, top - z), rot_z=rot), chunk, stone, rot_z=rot,
                  weight=weight * 0.6)
        if not top_tier:
            m = (p0 + p1) / 2
            # proud of the tier's own top face, or the two would shade each other black
            b.add(M.bm_box((m.x, m.y, z + th - 0.3), (length + 1.2, depth + 1.0, 0.8), rot_z=rot), chunk, trim, rot_z=rot, weight=weight * 0.6)
        elif parapet > 0 and rise < 0.01:
            m = (p0 + p1) / 2
            b.add(M.bm_box((m.x, m.y, low - 0.45), (length + 1.6, depth + 1.4, 0.9), rot_z=rot), chunk, trim, rot_z=rot, weight=weight)
            for side in (-1, 1):
                q = _local((m.x, m.y), rot, 0.0, side * (depth / 2 + 0.2))
                b.add(M.bm_box((q[0], q[1], low + parapet / 2), (length + 1.2, 0.6, parapet), rot_z=rot), chunk, stone, rot_z=rot,
                      weight=weight)
                b.add(M.bm_box((q[0], q[1], low + parapet + 0.12), (length + 1.3, 0.9, 0.24), rot_z=rot), chunk, trim, rot_z=rot,
                      weight=weight * 0.5)


def pier_tower(b, c, rot, w, d, top_z, base_z, chunk, stone, trim, weight=0.05, tier=34.0):
    """hollow arched masonry pier under a platform: four arcade walls"""
    t = min(w, d) * 0.16
    for sx, sy in ((0, -1), (0, 1), (-1, 0), (1, 0)):
        if sy:
            a, e = _local(c, rot, -w / 2, sy * (d - t) / 2), _local(c, rot, w / 2, sy * (d - t) / 2)
        else:
            a, e = _local(c, rot, sx * (w - t) / 2, -d / 2 + t), _local(c, rot, sx * (w - t) / 2, d / 2 - t)
        span = w if sy else d - 2 * t
        arcade(b, a, e, top_z, top_z, base_z, chunk, stone, trim, width=t, bay=max(span / max(1, round(span / 13.0)), 6.0), tier=tier,
               leg=max(1.3, span * 0.07), weight=weight, segments=8)


# ---------------------------------------------------------------------------
# buildings


def bm_arch_stones(r_in, ring, depth, count, rng):
    """single arch stones with open joints, every other one longer, an odd `count` has a
    keystone at the crown that stands out. local x/z plane like _bm_voussoirs"""
    bm = bmesh.new()
    for k in range(count):
        key = k * 2 == count - 1
        r_out = r_in + ring * (1.75 if key else 1.0 if k % 2 else 0.78)
        y = depth / 2 + (0.09 if key else rng.uniform(0.0, 0.03))
        inner, outer = 0.008 / r_in, 0.008 / r_out
        a0, a1 = math.pi * k / count, math.pi * (k + 1) / count
        # the keystone widens upwards more than its joints ask for
        flare = 0.06 if key else 0.0
        ring_pts = [(r_in, a0 + inner), (r_out, a0 + outer - flare), (r_out, a1 - outer + flare), (r_in, a1 - inner)]
        front = [bm.verts.new((math.cos(a) * r, -y, math.sin(a) * r)) for r, a in ring_pts]
        back = [bm.verts.new((math.cos(a) * r, y, math.sin(a) * r)) for r, a in ring_pts]
        bm.faces.new(front)
        bm.faces.new(list(reversed(back)))
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((front[i], back[i], back[j], front[j]))
    return M._outward(bm)


def ridge_caps(b, c, rot, length, z, chunk, roof, weight=0.05, radius=0.2):
    """a run of half round tiles over a ridge along local x, each lapping over the next"""
    n = max(1, round(length / 0.9))
    step = length / n
    bm = bmesh.new()
    for k in range(n):
        x0, x1 = -length / 2 + k * step, -length / 2 + (k + 1) * step + 0.06
        rows = [[bm.verts.new((x, -math.cos(math.pi * i / 4) * r, math.sin(math.pi * i / 4) * r - 0.06)) for i in range(5)]
                for x, r in ((x0, radius), (x1, radius * 0.82))]
        for i in range(4):
            bm.faces.new((rows[0][i], rows[1][i], rows[1][i + 1], rows[0][i + 1]))
        bm.faces.new(list(reversed(rows[0])))
        bm.faces.new(rows[1])
    b.add(M._transform(bm, rot, (c[0], c[1], z)), chunk, roof, rot_z=rot, weight=weight)


def pyramid_roof(b, c, rot, w, d, z, h, chunk, roof, trim, over=0.7, weight=0.05):
    """hipped roof with a thin stone eave"""
    hw, hd = w / 2 + over, d / 2 + over
    ridge = max(0.0, hw - hd)
    bm = bmesh.new()
    base = [bm.verts.new((x, y, 0.0)) for x, y in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]
    if ridge > 0.01:
        a, e = bm.verts.new((-ridge, 0, h)), bm.verts.new((ridge, 0, h))
        faces = [(base[0], base[1], e, a), (base[1], base[2], e), (base[2], base[3], a, e), (base[3], base[0], a)]
    else:
        a = bm.verts.new((0, 0, h))
        faces = [(base[i], base[(i + 1) % 4], a) for i in range(4)]
    for f in faces:
        bm.faces.new(f)
    bm.faces.new(list(reversed(base)))
    b.add(M._transform(M._outward(bm), rot, (c[0], c[1], z)), chunk, roof, rot_z=rot, weight=weight)
    b.add(M.bm_box((c[0], c[1], z - 0.15), (hw * 2 - 0.3, hd * 2 - 0.3, 0.3), rot_z=rot), chunk, trim, rot_z=rot, weight=weight * 0.5)


def gable_roof(b, c, rot, w, d, z, h, chunk, roof, wall, over=0.6, weight=0.05):
    """gabled roof with its ridge along local x and the gable walls under it"""
    hw, hd = w / 2 + over, d / 2 + over
    t = 0.28
    prof = [(-hd, -h * over / (d / 2)), (0.0, h), (hd, -h * over / (d / 2)), (hd, -h * over / (d / 2) + t), (0.0, h + t), (-hd, -h * over / (d / 2) + t)]
    bm = bmesh.new()
    left = [bm.verts.new((-hw, y, z0)) for y, z0 in prof]
    right = [bm.verts.new((hw, y, z0)) for y, z0 in prof]
    bm.faces.new(left)
    bm.faces.new(list(reversed(right)))
    for i in range(len(prof)):
        j = (i + 1) % len(prof)
        bm.faces.new((left[i], right[i], right[j], left[j]))
    b.add(M._transform(M._outward(bm), rot, (c[0], c[1], z)), chunk, roof, rot_z=rot, weight=weight)
    # two loose triangles: nothing encloses them, so their winding is set by hand
    bm = bmesh.new()
    tri = [(-d / 2, 0.0), (d / 2, 0.0), (0.0, h)]
    left = [bm.verts.new((-w / 2, y, z0)) for y, z0 in tri]
    right = [bm.verts.new((w / 2, y, z0)) for y, z0 in tri]
    bm.faces.new(list(reversed(left)))
    bm.faces.new(right)
    b.add(M._transform(bm, rot, (c[0], c[1], z)), chunk, wall, rot_z=rot, weight=weight)


def window(b, c, rot, x, y, z, w, h, face, chunk, dark, trim, weight=0.02):
    """a dark opening with a stone frame on one face of a building. face is the
    outward direction in the building's frame: (0, -1) front, (1, 0) right, ..."""
    fr = rot + math.atan2(face[1], face[0]) + math.pi / 2
    p = _local(c, rot, x, y)
    b.add(M.bm_box((p[0], p[1], z), (w, 0.16, h), rot_z=fr), chunk, dark, rot_z=fr, weight=weight * 0.2)
    q = _local(c, rot, x + face[0] * 0.05, y + face[1] * 0.05)
    b.add(M.bm_box((q[0], q[1], z - h / 2 - 0.12), (w + 0.6, 0.5, 0.24), rot_z=fr), chunk, trim, rot_z=fr, weight=weight)
    b.add(M.bm_box((q[0], q[1], z + h / 2 + 0.14), (w + 0.5, 0.36, 0.28), rot_z=fr), chunk, trim, rot_z=fr, weight=weight)


def house(b, c, rot, w, d, h, base_z, rng, chunk, wall, trim, roof, dark, weight=0.03, floors=None, buried=6.0, caps=False):
    """town house: plastered box sunk into the slope, rows of windows, tiled roof"""
    b.add(M.bm_box((c[0], c[1], base_z + (h - buried) / 2), (w, d, h + buried), rot_z=rot), chunk, wall, rot_z=rot, weight=weight)
    floors = floors or max(1, int(h / 3.4))
    storey = h / floors
    for f in range(floors):
        z = base_z + storey * (f + 0.55)
        for face, run, dist in (((0, -1), w, d / 2), ((0, 1), w, d / 2), ((1, 0), d, w / 2), ((-1, 0), d, w / 2)):
            n = max(1, int(run / 3.4))
            for i in range(n):
                if rng.random() < 0.18:
                    continue
                o = (i + 0.5) / n * run - run / 2
                x, y = (o, face[1] * dist) if face[0] == 0 else (face[0] * dist, o)
                window(b, c, rot, x, y, z, 1.0, 1.7, face, chunk, dark, trim, weight * 0.5)
    if rng.random() < 0.35:
        pyramid_roof(b, c, rot, w, d, base_z + h, d * 0.28, chunk, roof, trim, weight=weight)
    else:
        gable_roof(b, c, rot, w, d, base_z + h, d * 0.3, chunk, roof, wall, weight=weight)
        if caps:
            ridge_caps(b, c, rot, w + 1.2, base_z + h + d * 0.3 + 0.28, chunk, roof, weight)
    q = _local(c, rot, w * 0.28, d * 0.18)
    b.add(M.bm_box((q[0], q[1], base_z + h + d * 0.28), (0.9, 0.9, d * 0.3 + 1.4), rot_z=rot), chunk, wall, rot_z=rot, weight=weight * 0.3)


def bell_tower(b, c, rot, w, base_z, top_z, chunk, stone, trim, roof, dark, metal, clock=None, weight=0.05, spire=1.5):
    """square campanile: pilasters at the corners, string courses, slit windows, an
    open belfry with a bell and a tiled spire. `clock` is a face-mapped dial material"""
    belfry = w * 1.25
    shaft_top = top_z - belfry - 1.2
    b.add(M.bm_box((c[0], c[1], (base_z + shaft_top) / 2), (w, w, shaft_top - base_z), rot_z=rot), chunk, stone, rot_z=rot, weight=weight)
    for sx in (-1, 1):
        for sy in (-1, 1):
            p = _local(c, rot, sx * w * 0.46, sy * w * 0.46)
            b.add(M.bm_box((p[0], p[1], (base_z + shaft_top) / 2), (w * 0.17, w * 0.17, shaft_top - base_z), rot_z=rot, bevel=0.06), chunk, trim,
                  rot_z=rot, weight=weight * 0.5)
    floors = max(2, round((shaft_top - base_z) / (w * 1.5)))
    for f in range(1, floors + 1):
        z = base_z + (shaft_top - base_z) * f / floors
        b.add(M.bm_box((c[0], c[1], z - 0.3), (w * 1.16, w * 1.16, 0.6), rot_z=rot, bevel=0.08), chunk, trim, rot_z=rot, weight=weight * 0.5)
        if f < floors or clock is None:
            for face in ((0, -1), (0, 1), (1, 0), (-1, 0)):
                window(b, c, rot, face[0] * w / 2, face[1] * w / 2, z - (shaft_top - base_z) / floors * 0.5, w * 0.12, w * 0.42, face, chunk,
                       dark, trim, weight * 0.4)
        else:
            for face in ((0, -1), (0, 1), (1, 0), (-1, 0)):
                p = _local(c, rot, face[0] * (w / 2 + 0.12), face[1] * (w / 2 + 0.12))
                fr = rot + math.atan2(face[1], face[0]) + math.pi / 2
                s = w * 0.62
                zc = z - (shaft_top - base_z) / floors * 0.42
                b.add(M.bm_box((p[0], p[1], zc), (s + 0.7, 0.2, s + 0.7), rot_z=fr, bevel=0.05), chunk, trim, rot_z=fr, weight=weight * 0.5)
                p = _local(c, rot, face[0] * (w / 2 + 0.27), face[1] * (w / 2 + 0.27))
                b.add(M.bm_box((p[0], p[1], zc), (s, 0.08, s), rot_z=fr), chunk, clock, rot_z=fr, face_uv=True, weight=weight)
    # belfry: two crossing pairs of arches on a slab
    t = w * 0.16
    leg = w * 0.2
    span = w * 1.02 - 2 * leg
    spring = belfry - span / 2 - w * 0.14
    for face in ((0, -1), (0, 1), (1, 0), (-1, 0)):
        p = _local(c, rot, face[0] * (w * 1.02 - t) / 2, face[1] * (w * 1.02 - t) / 2)
        fr = rot + (0.0 if face[0] == 0 else math.pi / 2)
        # each pair ends 2 cm inside the other: faces on one plane would shade each other black
        b.add(M.bm_arch((p[0], p[1]), fr, span, spring, t, leg - 0.02, w * 0.14, shaft_top, segments=10, bevel=0.0), chunk,
              stone, rot_z=fr, weight=weight)
    b.add(M.bm_cylinder((c[0], c[1]), w * 0.2, shaft_top + belfry * 0.34, shaft_top + belfry * 0.68, segments=14, radius_top=w * 0.1), chunk, metal,
          weight=weight * 0.4)
    z = shaft_top + belfry
    b.add(M.bm_box((c[0], c[1], z + 0.3), (w * 1.22, w * 1.22, 0.6), rot_z=rot, bevel=0.1), chunk, trim, rot_z=rot, weight=weight * 0.5)
    pyramid_roof(b, c, rot, w * 1.04, w * 1.04, z + 0.75, w * spire, chunk, roof, trim, over=0.35, weight=weight)
    tip = z + 0.75 + w * spire
    b.add(M.bm_cylinder((c[0], c[1]), 0.12, tip - 0.4, tip + w * 0.4, segments=6), chunk, metal, weight=weight * 0.1)


def rampart(b, p0, p1, top, base_z, chunk, stone, trim, thick=3.0, merlon=1.7, weight=0.05):
    """fortress curtain wall with a walkway course and merlons on both faces"""
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dy)
    rot = _rot(dx, dy)
    m = ((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2)
    b.add(M.bm_box((m[0], m[1], (top + base_z) / 2), (length, thick, top - base_z), rot_z=rot), chunk, stone, rot_z=rot, weight=weight)
    b.add(M.bm_box((m[0], m[1], top - 0.2), (length + 0.2, thick + 0.9, 0.5), rot_z=rot, bevel=0.06), chunk, trim, rot_z=rot, weight=weight * 0.5)
    n = max(2, int(length / (merlon * 1.9)))
    for i in range(n):
        x = (i + 0.5) / n * length - length / 2
        for side in (-1, 1):
            q = _local(m, rot, x, side * (thick / 2 + 0.05))
            b.add(M.bm_box((q[0], q[1], top + merlon / 2), (merlon, 0.7, merlon), rot_z=rot, bevel=0.06), chunk, stone, rot_z=rot, weight=weight)


def cone_roof(b, c, radius, base, height, chunk, roof, trim, weight=0.05, segments=48):
    """a tiled cone. a map can give it a material of its own, `<roof>_round`, with smooth normals"""
    mat = f"{roof}_round" if f"{roof}_round" in M.MATS else roof
    size = M.MATS[roof].tile
    tu, tv = size if isinstance(size, tuple) else (size, size)
    slant = math.hypot(radius, height)
    # whole tiles round the cone, half as many of them each time the courses get too tight
    around = max(4, 4 * round(math.tau * radius * 0.8 / tu / 4))
    for k, (t0, t1) in enumerate(((0.0, 0.5), (0.5, 0.78), (0.78, 1.0))):
        steps = [t0, (t0 + t1) / 2, t1]
        rows = [[(c[0] + math.cos(math.tau * i / segments) * radius * max(0.012, 1 - t), c[1] + math.sin(math.tau * i / segments) * radius * max(0.012, 1 - t),
                  base + height * t) for i in range(segments + 1)] for t in steps]
        b.add_grid(rows, [[(i / segments * around / 2 ** k, t * slant / tv) for i in range(segments + 1)] for t in steps], chunk, mat, weight=weight)
    # an open ring for the eave: the middle of a full disc lies inside the tower and bakes black
    eave = bmesh.new()
    rings = [[eave.verts.new((c[0] + math.cos(math.tau * i / segments) * r, c[1] + math.sin(math.tau * i / segments) * r, z)) for i in range(segments)]
             for r, z in ((radius * 0.897, base - 0.19), (radius * 0.93, base - 0.19), (radius, base - 0.19), (radius, base + 0.01))]
    for inner, outer in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            eave.faces.new((inner[i], inner[j], outer[j], outer[i]))
    eave.normal_update()
    b.add(eave, chunk, trim, weight=weight * 0.5)
    b.add(M.bm_cylinder(c, radius * 0.05, base + height * 0.97, base + height * 1.12, segments=8, radius_top=0.03), chunk, trim, weight=weight)


def round_tower(b, c, radius, top, base_z, chunk, stone, trim, roof=None, dark=None, weight=0.05, segments=20):
    """drum tower with a battered foot, a corbelled crown and merlons or a cone roof"""
    foot = min(8.0, (top - base_z) * 0.25)
    b.add(M.bm_cylinder(c, radius * 1.18, base_z, base_z + foot, segments=segments, radius_top=radius), chunk, stone, weight=weight)
    b.add(M.bm_cylinder(c, radius, base_z + foot, top - 1.6, segments=segments), chunk, stone, weight=weight)
    b.add(M.bm_cylinder(c, radius, top - 1.6, top - 0.6, segments=segments, radius_top=radius * 1.12), chunk, trim, weight=weight * 0.6)
    b.add(M.bm_cylinder(c, radius * 1.12, top - 0.6, top, segments=segments), chunk, stone, weight=weight)
    if roof:
        cone_roof(b, c, radius * 1.24, top + 0.2, radius * 1.6, chunk, roof, trim, weight)
    else:
        n = max(6, int(math.tau * radius / 3.0))
        for i in range(n):
            a = math.tau * i / n
            p = (c[0] + math.cos(a) * radius * 1.03, c[1] + math.sin(a) * radius * 1.03)
            b.add(M.bm_box((p[0], p[1], top + 0.8), (0.7, 1.5, 1.6), rot_z=a, bevel=0.05), chunk, stone, rot_z=a, weight=weight)
    if dark:
        for i in range(5):
            a = math.tau * i / 5 + 0.4
            p = (c[0] + math.cos(a) * radius * 0.99, c[1] + math.sin(a) * radius * 0.99)
            b.add(M.bm_box((p[0], p[1], base_z + (top - base_z) * (0.45 + 0.12 * (i % 3))), (0.3, 0.6, 2.2), rot_z=a), chunk, dark, rot_z=a,
                  weight=weight * 0.05)


def cypress(b, p, h, rng, chunk, leaf, weight=0.01):
    """slender mediterranean cypress"""
    r = h * rng.uniform(0.1, 0.14)
    bm = bmesh.new()
    prof = [(0.35, 0.02), (0.85, 0.12), (1.0, 0.3), (0.86, 0.52), (0.58, 0.74), (0.26, 0.91), (0.02, 1.0)]
    seg = 9
    rows = []
    for k, (rr, t) in enumerate(prof):
        rows.append([bm.verts.new((p[0] + math.cos(math.tau * (i + 0.5 * (k % 2)) / seg) * r * rr * rng.uniform(0.8, 1.18),
                                   p[1] + math.sin(math.tau * (i + 0.5 * (k % 2)) / seg) * r * rr * rng.uniform(0.8, 1.18),
                                   p[2] + h * t + (0 if k in (0, len(prof) - 1) else rng.uniform(-0.03, 0.03) * h))) for i in range(seg)])
    for k in range(len(rows) - 1):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((rows[k][i], rows[k][j], rows[k + 1][j], rows[k + 1][i]))
    bm.faces.new(list(reversed(rows[0])))
    bm.faces.new(rows[-1])
    b.add(M._outward(bm), chunk, leaf, weight=weight)


def spruce(b, p, h, rng, chunk, leaf, weight=0.006):
    """alpine spruce: ragged skirts of branches, cheap enough to plant forests"""
    r = h * rng.uniform(0.17, 0.23)
    turn = rng.uniform(0, math.tau)
    bm = bmesh.new()
    tiers = 4
    for k in range(tiers):
        low, high = 0.08 + 0.21 * k, min(1.0, 0.46 + 0.2 * k)
        reach = r * (1.0 - 0.21 * k)
        tip = bm.verts.new((p[0], p[1], p[2] + h * high))
        rim = []
        for i in range(10):
            a = turn + k * 0.9 + math.tau * i / 10
            d = reach * (rng.uniform(0.92, 1.12) if i % 2 == 0 else rng.uniform(0.55, 0.7))
            rim.append(bm.verts.new((p[0] + math.cos(a) * d, p[1] + math.sin(a) * d, p[2] + h * (low + (0.0 if i % 2 == 0 else 0.045)))))
        for i in range(10):
            bm.faces.new((rim[i], rim[(i + 1) % 10], tip))
    b.add(bm, chunk, leaf, weight=weight)


# ---------------------------------------------------------------------------
# terrain


def _hash2(ix, iy, seed):
    h = (ix.astype(np.int64) * 374761393 + iy.astype(np.int64) * 668265263 + seed * 69069) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFFFF) / float(0xFFFFFF)


def value_noise(x, y, seed):
    x = np.asarray(x, np.float64)
    y = np.asarray(y, np.float64)
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = x - ix, y - iy
    fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
    fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
    a, c = _hash2(ix, iy, seed), _hash2(ix + 1, iy, seed)
    d, e = _hash2(ix, iy + 1, seed), _hash2(ix + 1, iy + 1, seed)
    return (a + (c - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy


def fbm(x, y, seed, octaves=5, gain=0.5):
    total, amp, norm = 0.0, 1.0, 0.0
    for o in range(octaves):
        total = total + amp * value_noise(np.asarray(x) * 2.03 ** o + 17.3 * o, np.asarray(y) * 2.03 ** o + 9.1 * o, seed + o)
        norm += amp
        amp *= gain
    return total / norm


def ridged(x, y, seed, octaves=7):
    """ridged multifractal: sharp crests, detail gathers on the high ground"""
    total, amp, weight, norm = 0.0, 1.0, 1.0, 0.0
    for o in range(octaves):
        n = value_noise(np.asarray(x) * 2.07 ** o + 31.7 * o, np.asarray(y) * 2.07 ** o + 5.3 * o, seed + 40 + o)
        n = (1.0 - np.abs(2.0 * n - 1.0)) ** 2
        total = total + n * amp * weight
        norm += amp
        weight = np.clip(n * 1.6, 0.0, 1.0)
        amp *= 0.5
    return total / norm


class Path:
    """a polyline on the ground, measured by distance along it. `inward` picks the side
    the valley is on: +1 = left of its direction"""

    def __init__(self, points, inward):
        self.pts = [Vector((p[0], p[1], 0.0)) for p in points]
        self.seg = [(self.pts[i + 1] - self.pts[i]).length for i in range(len(self.pts) - 1)]
        self.length = sum(self.seg)
        self.inward = inward

    def at(self, s):
        s = min(max(s, 0.0), self.length - 1e-4)
        for i, l in enumerate(self.seg):
            if s <= l or i == len(self.seg) - 1:
                return self.pts[i] + (self.pts[i + 1] - self.pts[i]) * (s / l)
            s -= l

    def frame(self, s):
        """the point and the direction into the valley"""
        d = (self.at(s + 18.0) - self.at(s - 18.0)).normalized()
        return self.at(s), Vector((-d.y, d.x, 0.0)) * self.inward

    def nearest(self, x, y, step=2.0):
        return min((i * step for i in range(int(self.length / step) + 1)),
                   key=lambda s: (self.at(s) - Vector((x, y, 0.0))).length_squared)


def cliff(b, path, base_fn, top_fn, seed, chunk, face_mat, top_mat, cell=7.0, setback=26.0, relief=13.0,
          back=(0.0, 6.0, 16.0, 32.0, 56.0, 90.0, 140.0, 220.0, 340.0, 520.0), hills=0.12, tile_face=22.0, tile_top=26.0, weight=0.004):
    """a rock wall along a Path with a plateau behind it. base_fn and top_fn (distance
    along the path) are the heights of its foot and its rim. returns
    ground(s, away) -> (x, y, z), for putting buildings on the plateau, and
    fall(chunk, mat, s, width, foot), which pours a sheet of water down the rock"""
    frame = path.frame
    n = max(4, int(path.length / cell))
    rows_t = [0.0, 0.05, 0.11, 0.17, 0.235, 0.3, 0.36, 0.43, 0.5, 0.57, 0.63, 0.7, 0.76, 0.82, 0.88, 0.94, 1.0]

    def push(s, t, z):
        """how far the rock stands out into the valley at height t of the wall"""
        strata = t * 4.0 + 0.5 * float(fbm(s / 90.0, 3.0, seed + 9, 3))
        k = math.floor(strata)
        step = (k + float(M.smoothstep(0.72, 1.0, strata - k))) / 4.0
        lump = float(fbm(s / 34.0, z / 46.0, seed, 5)) - 0.5
        rib = float(ridged(s / 52.0, z / 210.0, seed + 3, 4))
        return -setback * step + relief * (1.5 * lump + 0.9 * rib)

    def height(s, t):
        return base_fn(s) + (top_fn(s) - base_fn(s)) * t

    def ground(s, away):
        p, nrm = frame(s)
        q = p + nrm * (push(s, 1.0, top_fn(s)) - away)
        rough = 14.0 + 0.12 * max(0.0, away - 90.0)
        z = top_fn(s) + float(fbm(q.x / 60.0, q.y / 60.0, seed + 5, 4) - 0.5) * min(1.0, away / 20.0) * rough
        return (q.x, q.y, z + max(0.0, away - 60.0) * hills)

    # seen from the valley the columns run left to right
    order = range(n + 1) if path.inward < 0 else range(n, -1, -1)
    s_at = [path.length * i / n for i in order]
    face_rows, face_uvs = [], []
    lengths = [0.0] * len(s_at)
    prev = None
    for t in rows_t:
        row, uv = [], []
        for i, s in enumerate(s_at):
            p, nrm = frame(s)
            z = height(s, t)
            q = p + nrm * push(s, t, z)
            q.z = z
            if prev is not None:
                lengths[i] += (q - prev[i]).length
            row.append(q)
            uv.append(((s if path.inward < 0 else -s) / tile_face, lengths[i] / tile_face))
        face_rows.append(row)
        face_uvs.append(uv)
        prev = row
    b.add_grid(face_rows, face_uvs, chunk, face_mat, weight=weight)
    top_rows = [[ground(s, away) for s in s_at] for away in back]
    # the first row is the rim itself, shared with the face
    top_rows[0] = [(v.x, v.y, v.z) for v in face_rows[-1]]
    top_uvs = [[(p[0] / tile_top, p[1] / tile_top) for p in row] for row in top_rows]
    b.add_grid(top_rows, top_uvs, chunk, top_mat, weight=weight * 0.5)

    def fall(fall_chunk, fall_mat, s, width, foot):
        across = [s + (i / 8 - 0.5) * width for i in range(9)]
        if path.inward > 0:
            across.reverse()
        rows, uvs = [], []
        for i in range(17):
            t = i / 16
            # one depth across the whole sheet, the furthest the rock reaches, so no ledge cuts through
            reach = max(push(q, min(1.0, t + d), height(q, min(1.0, t + d))) for q in across for d in (0.0, 0.04)) + 1.0
            z = max(foot, height(s, t) + (0.8 if i == 16 else 0.0))
            row = [p + nrm * reach for p, nrm in (frame(q) for q in across)]
            rows.append([(v.x, v.y, z) for v in row])
            uvs.append([(k / 8, z / 40.0) for k in range(9)])
        rows.append([(p[0], p[1], rows[-1][0][2]) for p in (ground(q, 14.0) for q in across)])
        uvs.append([(k / 8, rows[-1][0][2] / 40.0 + 0.3) for k in range(9)])
        b.add_grid(rows, uvs, fall_chunk, fall_mat)
        return rows[0][4]

    return SimpleNamespace(ground=ground, fall=fall)


def vista(b, center, base_z, folder, env, seed, r0=1250.0, r1=2700.0, peak=620.0, snow=0.62, forest=0.34, sectors=4,
          rock=("#6f6a66", "#a59b90"), green=("#27351f", "#5c6b35"), scree="#a2937c", low_side=None, prefix="vista"):
    """a ring of mountains around the map. their sunlight, cast shadows and sky light
    are worked out here from a heightfield far finer than the mesh and painted into the
    texture, so they cost the game one unlit draw per sector. the live fog does the
    distance haze. low_side = (azimuth, half width, scale) keeps a stretch low, for the sea
    or so a low sun can clear the crest. returns the material names"""
    nu, nr = 1024 * sectors, 256
    theta = (np.arange(nu) + 0.5) / nu * math.tau
    rad = r0 + (np.arange(nr) + 0.5) / nr * (r1 - r0)
    az, rr = np.meshgrid(theta, rad)
    # peaks grow wider with the ring
    wide = (r1 - r0) / 1450.0

    def height(x, y):
        r = np.hypot(x, y)
        t = np.clip((r - r0) / (r1 - r0), 0.0, 1.0)
        env_r = M.smoothstep(0.0, 0.62, t) * (1.0 - 0.45 * M.smoothstep(0.75, 1.0, t))
        wx = x + 170.0 * wide * (fbm(x / 520.0 / wide, y / 520.0 / wide, seed + 70, 3) - 0.5)
        wy = y + 170.0 * wide * (fbm(x / 520.0 / wide, y / 520.0 / wide, seed + 80, 3) - 0.5)
        crest = 0.55 + 0.9 * (fbm(x / 1500.0 / wide, y / 1500.0 / wide, seed + 90, 2) - 0.35)
        h = (ridged(wx / 620.0 / wide, wy / 620.0 / wide, seed) * 1.15 + 0.1) * env_r * crest
        if low_side is not None:
            a = np.arctan2(x, y)
            off = np.abs((a - math.radians(low_side[0]) + math.pi) % math.tau - math.pi)
            h = h * (low_side[2] + (1.0 - low_side[2]) * M.smoothstep(math.radians(low_side[1] * 0.6), math.radians(low_side[1] * 1.3), off))
        return h * peak - 14.0 * (1.0 - M.smoothstep(0.0, 0.07, t))

    x, y = np.cos(az) * rr, np.sin(az) * rr
    h = height(x, y)

    def sample(px, py):
        """bilinear lookup into h, flat water inside the ring and the outer rim beyond it"""
        r = np.hypot(px, py)
        fu = (np.arctan2(py, px) / math.tau % 1.0) * nu - 0.5
        fv = np.clip((r - r0) / (r1 - r0) * nr - 0.5, 0.0, nr - 1.001)
        iu, iv = np.floor(fu).astype(np.int64), np.floor(fv).astype(np.int64)
        tu, tv = fu - iu, fv - iv
        left, right = iu % nu, (iu + 1) % nu
        upper = h[iv + 1, left] * (1 - tu) + h[iv + 1, right] * tu
        lower = h[iv, left] * (1 - tu) + h[iv, right] * tu
        return np.where(r < r0, -14.0, lower * (1 - tv) + upper * tv)

    e = 2.5
    gx = (height(x + e, y) - height(x - e, y)) / (2 * e)
    gy = (height(x, y + e) - height(x, y - e)) / (2 * e)
    inv = 1.0 / np.sqrt(gx * gx + gy * gy + 1.0)
    sun = M.sun_vector(env["sun_azimuth"], env["sun_elevation"])
    ndl = np.clip((-gx * sun.x - gy * sun.y + sun.z) * inv, 0.0, 1.0)
    flat = math.hypot(sun.x, sun.y)
    slope = sun.z / flat
    lit = np.ones_like(h)
    for d in np.geomspace(14.0, 900.0 * wide, 28):
        over = sample(x + sun.x / flat * d, y + sun.y / flat * d) - (h + slope * d)
        lit = np.minimum(lit, 1.0 - M.smoothstep(-0.05 * d - 2.0, 0.03 * d + 2.0, over))
    # open sky seen from each point, from how far it sits below its surroundings
    around = sum(sample(x + math.cos(a) * 60.0, y + math.sin(a) * 60.0) for a in np.arange(8) * math.tau / 8) / 8
    ao = np.clip(1.0 - (around - h) / 70.0, 0.35, 1.0)

    steep = 1.0 - inv
    n1 = fbm(x / 26.0 / wide, y / 26.0 / wide, seed + 11, 4)
    n2 = fbm(x / 150.0 / wide, y / 150.0 / wide, seed + 12, 3)
    strata = fbm(h / 13.0 / wide + n2 * 4.0, n1 * 0.7, seed + 13, 3)
    rel = h / peak
    col = M.mix(M.hex_rgb(rock[0]), M.hex_rgb(rock[1]), np.clip(0.55 * strata + 0.6 * n1 - 0.05, 0, 1))
    col = M.mix(col, M.hex_rgb(scree), M.smoothstep(0.3, 0.16, steep) * 0.6)
    trees = M.smoothstep(forest + 0.1, forest - 0.06, rel + (n2 - 0.5) * 0.22) * M.smoothstep(0.5, 0.3, steep)
    speck = M.smoothstep(0.35, 0.65, fbm(x / 7.0, y / 7.0, seed + 14, 2))
    col = M.mix(col, M.mix(M.hex_rgb(green[0]), M.hex_rgb(green[1]), np.clip(0.75 * n2 + 0.45 * speck - 0.2, 0, 1)), trees)
    if snow < 1.0:
        cap = M.smoothstep(snow - 0.05, snow + 0.08, rel + (n1 - 0.5) * 0.22) * M.smoothstep(0.52, 0.34, steep)
        col = M.mix(col, M.hex_rgb("#e9eef4"), cap)
    albedo = M.srgb_to_linear(np.asarray(col))
    k = env["sky"].get("panorama", {}).get("intensity", 0.6)
    sky_light = np.array([0.82, 0.98, 1.28]) * k
    sun_light = np.array(M.lin(env["sun_color"])) * env["sun_strength"] / math.pi
    bounce = np.array(M.lin(env["sun_color"])) * 0.12
    light = sun_light * (ndl * lit)[..., None] + sky_light * (ao * (0.55 + 0.45 * inv))[..., None] + bounce * ao[..., None]
    scale = 2.0
    out = M.linear_to_srgb(np.clip(albedo * light / scale, 0.0, 1.0))
    names = []
    mesh_u, mesh_r = 112, 26
    for s in range(sectors):
        name = f"{prefix}_{s}"
        # texture rows run v = 0 at r0
        img = M.save_texture(name, out[:, s * 1024:(s + 1) * 1024].astype(np.float32), folder)
        M.material(name, color=(0.0, 0.0, 0.0), roughness=1.0, emissive_image=img, emissive_strength=scale, lit=False, smooth=True)
        names.append(name)
        rows, uvs = [], []
        for j in range(mesh_r + 1):
            v = (j / mesh_r) ** 1.15
            r = r0 + v * (r1 - r0)
            # clockwise seen from above is left to right for someone in the middle
            a = (s + 1.0 - np.arange(mesh_u + 1) / mesh_u) / sectors * math.tau
            px, py = np.cos(a) * r, np.sin(a) * r
            pz = height(px, py) + base_z
            u = 1.0 - np.arange(mesh_u + 1) / mesh_u
            rows.append([(center[0] + px[i], center[1] + py[i], pz[i]) for i in range(mesh_u + 1)])
            uvs.append([(min(max(u[i], 0.5 / 1024), 1 - 0.5 / 1024), min(max(v, 0.5 / nr), 1 - 0.5 / nr)) for i in range(mesh_u + 1)])
        b.add_grid(rows, uvs, name, name)
    return names


# ---------------------------------------------------------------------------
# small textures that no cc0 set covers


def tex_foliage(folder, seed, dark="#1d2a17", light="#54693a", name="foliage"):
    tg = M.TexGen(256, seed)
    f1, f2, idx = tg.voronoi(420)
    t = np.clip(0.55 * tg.cell_values(idx, 420) + 0.6 * (f2 - f1) * 10 + 0.3 * (tg.fbm(5, 3) - 0.5), 0, 1)
    return M.save_texture(name, M.mix(M.hex_rgb(dark), M.hex_rgb(light), t), folder)


def tex_meadow(folder, seed, name="meadow"):
    """dry grass with bare patches for plateaus"""
    tg = M.TexGen(512, seed)
    n, fine = tg.fbm(5, 5), tg.noise(190)
    col = M.mix(M.hex_rgb("#5d6b39"), M.hex_rgb("#98985a"), np.clip(0.1 + 0.7 * n + 0.6 * (fine - 0.5), 0, 1))
    bare = M.smoothstep(0.5, 0.8, tg.fbm(7, 5))
    return M.save_texture(name, M.mix(col, M.hex_rgb("#93896a"), bare * 0.25), folder)


def tex_clock(folder, name="clock"):
    """cream dial with dark ticks and hands at ten past ten"""
    size = 256
    yy, xx = np.mgrid[0:size, 0:size]
    x, y = (xx + 0.5) / size * 2 - 1, (yy + 0.5) / size * 2 - 1
    r, a = np.hypot(x, y), np.arctan2(x, y)
    col = np.ones((size, size, 3), np.float32) * M.hex_rgb("#c9b48d")
    dial = 1.0 - M.smoothstep(0.93, 0.95, r)
    col = M.mix(col, M.hex_rgb("#efe5cd"), dial)
    ring = M.smoothstep(0.86, 0.875, r) * (1.0 - M.smoothstep(0.9, 0.915, r))
    tick = (np.abs((a / math.tau * 12 + 0.5) % 1.0 - 0.5) * r < 0.032) & (r > 0.64) & (r < 0.84)
    ink = np.maximum(ring, tick.astype(np.float32))
    for angle, length, wide in ((math.radians(305), 0.45, 0.05), (math.radians(60), 0.68, 0.034)):
        u = x * math.sin(angle) + y * math.cos(angle)
        w = np.abs(x * math.cos(angle) - y * math.sin(angle))
        ink = np.maximum(ink, ((u > -0.1) & (u < length) & (w < wide)).astype(np.float32))
    return M.save_texture(name, M.mix(col, M.hex_rgb("#26221e"), ink), folder)
