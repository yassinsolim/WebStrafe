"""runs the map and armor builders without baking, exporting or a character body
and writes what they produce to a json file for builders.test.ts.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/builder_probe.py -- <out.json> <work_dir>
"""

import json
import math
import os
import runpy
import sys

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
OUT, WORK = sys.argv[sys.argv.index("--") + 1:]
sys.argv = sys.argv[:1]
for folder in ("maps", "characters"):
    sys.path.insert(0, os.path.join(HERE, folder))

MAPS = ["aim_ochrecut", "bhop_emberdrift", "surf_cascade", "surf_lumen", "surf_prismline", "surf_vanta"]


def shells(part):
    """the vertices of each connected piece of a map part"""
    parent = list(range(len(part.verts)))

    def find(i):
        while parent[i] != i:
            i = parent[i]
        return i

    for face in part.faces:
        for i in face[1:]:
            parent[find(i)] = find(face[0])
    out = {}
    for i, v in enumerate(part.verts):
        out.setdefault(find(i), []).append([round(c, 4) for c in v])
    return list(out.values())


def probe_maps():
    import archlib
    import maplib as M

    archlib.vista = lambda *args, **kwargs: None  # slow to shade, and nothing here looks at the mountains
    built = {}
    M.tmp_dir = lambda map_id: WORK
    M.finish_map = lambda b, env, meta, views, opts, layout=None: built.update(builder=b, meta=meta)
    full_texgen = M.TexGen
    M.TexGen = lambda size, seed: full_texgen(32, seed)  # only the vanta ramp texture is looked at
    result = {"meta": {}}
    for map_id in MAPS:
        M.CC0_IMAGES.clear()  # every script resets blender, which frees the images of the last map
        script = runpy.run_path(os.path.join(HERE, "maps", f"build_{map_id}.py"), run_name="__main__")
        result["meta"][map_id] = built["meta"]
        if map_id == "aim_ochrecut":
            result["ochrecut"] = {f"{chunk}/{mat}": shells(part) for (chunk, mat), part in built["builder"].parts.items()
                                  if chunk.startswith("cover")}  # the nests are grouped with the cover
        if map_id == "surf_vanta":
            M.TexGen = full_texgen
            M.save_texture = lambda name, rgb, folder, colorspace="sRGB": rgb
            # mean colour of every texture row, foot first
            result["vantaRamp"] = script["tex_ramp"](WORK, "probe", "#ff00ff", 1).mean(axis=1).tolist()
    return result


def stub_kit():
    """an egg shaped torso and a head, with the joints the kit reads its measurements from"""
    import armor_sets as AS

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bm = bmesh.new()
    for centre, radii in (((0, 0.012, 1.18), (0.19, 0.13, 0.40)), ((0, 0.0, 1.66), (0.085, 0.10, 0.13))):
        ball = bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=1.0)["verts"]
        for v in ball:
            v.co = Vector([c + r * x for c, r, x in zip(centre, radii, v.co)])
    mesh = bpy.data.meshes.new("body")
    bm.to_mesh(mesh)
    bm.free()
    body = bpy.data.objects.new("body", mesh)
    bpy.context.scene.collection.objects.link(body)
    joints = {"pelvis": (0, 0, 0.98), "spine_01": (0, 0, 1.06), "spine_02": (0, 0, 1.18), "spine_03": (0, 0, 1.30),
              "neck_01": (0, 0, 1.52), "clavicle_l": (0.02, 0, 1.46), "upperarm_l": (0.19, 0, 1.44),
              "lowerarm_l": (0.40, 0, 1.24), "hand_l": (0.58, 0, 1.06), "thigh_l": (0.10, 0, 0.94),
              "calf_l": (0.12, 0, 0.52), "foot_l": (0.13, 0, 0.09)}
    return AS.Kit(body, {name: (Vector(p), Vector(p)) for name, p in joints.items()})


def probe_armor():
    import armor_sets as AS

    kit = stub_kit()
    pieces = []
    for set_id, slot in (("edge", "classItem"), ("vector", "chest"), ("anvil", "helmet")):
        first = len(kit.pieces)
        AS.build_set(kit, set_id, slots=(slot,))
        for ob, *_ in kit.pieces[first:]:
            bm = bmesh.new()
            bm.from_mesh(ob.data)
            pieces.append({"name": ob.name, "volume": bm.calc_volume(signed=True), "faces": len(bm.faces),
                           "slivers": sum(1 for f in bm.faces if f.calc_area() < 1e-10),
                           "closed": all(e.is_manifold for e in bm.edges)})
            bm.free()
    return pieces


data = probe_maps()
data["armor"] = probe_armor()
assert all(math.isfinite(p["volume"]) for p in data["armor"])
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(data, f)
