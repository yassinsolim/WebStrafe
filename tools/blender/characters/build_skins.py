"""whole-body skins: the human operators, rebuilt from Microsoft Rocketbox
avatars (MIT, see CREDITS.md and docs/assets/characters.md) on the game skeleton.

  sh tools/characters/fetch-rocketbox.sh          # the sources live outside the repo
  sh tools/characters/build-skins.sh [ids]        # this script, the atlas and the optimizer

a skin is dressed from one or more avatars: they all share the same Bip01
skeleton, so a head, a helmet or a vest from one fits the body of another.
each skin keeps its own proportions. it gets its own joint positions: the
spine, neck, head, clavicle and hip sockets stay where the source has them,
the limbs and fingers take the game's bone directions with the source's bone
lengths. the source mesh is posed from its rest pose into that bind pose
(the limbs only turn, nothing stretches), baked, and its weights renamed onto
the game bones. the runtime builds the skeleton from those joints with the
game's bone orientations, so the pose code (playerRig.ts) runs unchanged.

every source material gets a cell of one texture atlas; this script moves the
uvs into the cells, bakes the ambient occlusion of the dressed body into the
atlas and writes the plan; tools/characters/skin_textures.py fills the cells.
"""

import argparse
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))

import common  # noqa: E402
import cbuild as B  # noqa: E402
from rig import Rig  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
SRC = os.path.join(os.path.expanduser(os.environ.get("WEBSTRAFE_ASSETS", "~/Assets/webstrafe")), "rocketbox")
OUT = os.path.join(ROOT, ".blender-tmp", "characters", "skins")
ATLAS = 2048
CELL = ATLAS // 4

FINGERS = ("thumb", "index", "middle", "ring", "pinky")


def bip_map():
    """rocketbox's 3ds max biped -> game bones. the face bones follow the head (see weight_map)"""
    m = {
        "Bip01 Pelvis": "pelvis",
        "Bip01 Spine": "spine_1",
        "Bip01 Spine1": "spine_2",
        "Bip01 Spine2": "spine_3",
        "Bip01 Neck": "neck_0",
        "Bip01 Head": "head_0",
    }
    for S, s in (("L", "l"), ("R", "r")):
        m.update({
            f"Bip01 {S} Clavicle": f"clavicle_{s}",
            f"Bip01 {S} UpperArm": f"arm_upper_{s}",
            f"Bip01 {S} Forearm": f"arm_lower_{s}",
            f"Bip01 {S} Hand": f"hand_{s}",
            f"Bip01 {S} Thigh": f"leg_upper_{s}",
            f"Bip01 {S} Calf": f"leg_lower_{s}",
            f"Bip01 {S} Foot": f"ankle_{s}",
            f"Bip01 {S} Toe0": f"ball_{s}",
        })
        for i, finger in enumerate(FINGERS):
            for k, suffix in enumerate(("", "1", "2")):
                m[f"Bip01 {S} Finger{i}{suffix}"] = f"finger_{finger}_{k}_{s}"
    return m


# sources: (avatar, its materials to wear). the first one brings the skeleton.
# cells are (column, row, size) in quarters of the atlas, rows from the top
SKINS = {
    # counter-terrorist: the soldier's uniform, plate carrier and face under the
    # police helmet with its goggles
    "warden": {
        "sources": (
            ("Military_Male_04", ("sm005_body", "sm005_head", "sm005_equipment")),
            ("Police_Male_02", ("m158_helmet", "m158_opacity")),
        ),
        "cells": {
            "sm005_body": (0, 0, 2), "sm005_head": (2, 0, 2), "sm005_equipment": (0, 2, 2),
            "m158_helmet": (2, 2, 1.75), "m158_opacity": (3.75, 3.75, 0.25),
        },
        "tris": (0, 7000, 2800),
    },
    # terrorist: balaclava and headset, no helmet
    "drifter": {
        "sources": (
            ("Police_Male_02", ("m158_body", "m158_head", "m158_equipment", "m158_pistol")),
        ),
        "cells": {
            "m158_body": (0, 0, 2), "m158_head": (2, 0, 2), "m158_equipment": (0, 2, 2), "m158_pistol": (2, 2, 1),
        },
        "tris": (0, 6500, 2600),
    },
}
NECK_HEIGHT = 1.54  # the game skeleton's neck_0 (rig.json), every skin is scaled to it


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skins", default=",".join(SKINS))
    ap.add_argument("--renders", default=None, help="folder for preview renders")
    return ap.parse_args(common.script_args())


def V(a):
    return Vector(B.to_blender(np.asarray(a, dtype=np.float64)).tolist())


def rmin(a, b):
    """the smallest rotation taking direction a onto b (3x3)"""
    return a.normalized().rotation_difference(b.normalized()).to_matrix()


def frame(forward, across):
    x = forward.normalized()
    y = (across - x * across.dot(x)).normalized()
    return Matrix((x, y, x.cross(y))).transposed()


# ------------------------------------------------------------------ source
def import_avatar(name):
    """one avatar's armature and its skinned mesh, split into an object per material"""
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.fbx(filepath=os.path.join(SRC, name, f"{name}.fbx"), use_anim=False)
    new = [o for o in bpy.context.scene.objects if o not in before]
    arm = next(o for o in new if o.type == "ARMATURE")
    body = next(o for o in new if o.type == "MESH")
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm, {o.data.materials[o.data.polygons[0].material_index].name.split(".")[0]: o
                 for o in bpy.context.selected_objects if o.type == "MESH"}


def import_sources(sources):
    """the worn meshes of every avatar on the first one's skeleton"""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    main, meshes = None, []
    for name, wear in sources:
        arm, parts = import_avatar(name)
        for mat, ob in parts.items():
            if mat not in wear:
                bpy.data.objects.remove(ob, do_unlink=True)
                continue
            ob["cell"] = mat
            meshes.append(ob)
            if main is not None:
                # same biped in the same rest pose: only the modifier has to change hands
                for mod in ob.modifiers:
                    if mod.type == "ARMATURE":
                        mod.object = main
        main = main or arm
    for pb in main.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    main.data.pose_position = "POSE"
    bpy.context.view_layer.update()
    return main, meshes


def normalizer(arm, meshes, joint_src):
    """uniform scale and offset into game space: neck at the game's neck height,
    pelvis over the game's pelvis, soles on the floor"""
    W = arm.matrix_world
    bones = {b.name: b for b in arm.data.bones}
    neck = W @ bones[joint_src["neck_0"]].head_local
    pelvis = W @ bones[joint_src["pelvis"]].head_local
    s = NECK_HEIGHT / neck.z
    floor = min((o.matrix_world @ v.co).z for o in meshes for v in o.data.vertices)
    game_pelvis = V([0, 0.9756, 0.0035])
    t = Vector((-pelvis.x * s, game_pelvis.y - pelvis.y * s, -floor * s))
    return Matrix.Translation(t) @ Matrix.Scale(s, 4), s


# ------------------------------------------------------------------ joints
def skin_joints(rig, src):
    """the skin's bind joints (blender space) and each joint's rotation from the source rest pose"""
    G = {j: V(rig.p(j)) for j in rig.order}
    GA = {j: V(rig.axis(j)) for j in rig.order}
    I3 = Matrix.Identity(3)
    pos, rot = {}, {}

    def chain_child(j):
        for c in rig.order:
            if rig.parent(c) == j and c in src and (G[c] - G[j]).normalized().dot(GA[j]) > 0.99:
                return c
        return None

    def src_len(a, b):
        return (src[b] - src[a]).length

    for side in ("l", "r"):
        hand = f"hand_{side}"
        fs = lambda f, k: f"finger_{f}_{k}_{side}"  # noqa: E731
        F_src = frame(src[fs("middle", 0)] - src[hand], src[fs("index", 0)] - src[fs("pinky", 0)])
        F_game = frame(G[fs("middle", 0)] - G[hand], G[fs("index", 0)] - G[fs("pinky", 0)])
        rot[hand] = F_game @ F_src.transposed()

    hand_scale = {}
    for side in ("l", "r"):
        a = (src[f"finger_middle_0_{side}"] - src[f"hand_{side}"]).length
        b = (G[f"finger_middle_0_{side}"] - G[f"hand_{side}"]).length
        hand_scale[side] = a / b

    for j in rig.order:
        p = rig.parent(j)
        if p is None:
            pos[j], rot[j] = src[j].copy(), I3
            continue
        if j in ("spine_1", "spine_2", "spine_3", "neck_0", "head_0") or j.startswith(("clavicle_", "leg_upper_")):
            pos[j] = src[j].copy()
        elif j == "spine_0":
            t = (G["spine_0"] - G["pelvis"]).length / (G["spine_1"] - G["pelvis"]).length
            pos[j] = pos["pelvis"].lerp(src["spine_1"], t)
        elif j.startswith("weapon_hand_"):
            pos[j] = pos[p] + GA[p] * ((G[j] - G[p]).length * hand_scale[j[-1]])
        elif j.startswith("finger_") and j.split("_")[2] == "0":
            pos[j] = pos[p] + rot[p] @ (src[j] - src[p])
        elif j.startswith("finger_"):
            pos[j] = pos[p] + (G[j] - G[p]).normalized() * src_len(p, j)
        elif j in src and p in src:
            # a limb joint on its parent's axis
            pos[j] = pos[p] + GA[p] * src_len(p, j)
        else:
            # cloth chains and cap helpers keep the game's offsets
            pos[j] = pos[p] + (G[j] - G[p])
        if j in rot:
            continue
        prot = rot.get(p, I3)
        if j in ("spine_0", "spine_1", "spine_2", "spine_3", "neck_0", "head_0"):
            # the trunk stays as modelled
            rot[j] = I3
        elif j.startswith("finger_"):
            _, f, k, side = j.split("_")
            child = f"finger_{f}_{int(k) + 1}_{side}"
            # each segment takes the game's finger line; the tips ride along
            rot[j] = rmin(prot @ (src[child] - src[j]), G[child] - G[j]) @ prot if child in src else prot
        else:
            child = chain_child(j)
            rot[j] = rmin(prot @ (src[child] - src[j]), GA[j]) @ prot if child else prot
    return pos, rot


def level_toes(rig, src):
    """the biped's toe joint lies on the floor, the game's inside the shoe: lift it to
    the game's pitch so the posed foot stays flat"""
    for side in ("l", "r"):
        game = V(rig.p(f"ball_{side}")) - V(rig.p(f"ankle_{side}"))
        toe = src[f"ball_{side}"] - src[f"ankle_{side}"]
        toe.z = game.z / math.hypot(game.x, game.y) * math.hypot(toe.x, toe.y)
        src[f"ball_{side}"] = src[f"ankle_{side}"] + toe


class SkinRig(Rig):
    """rig.json with this skin's joint positions (directions unchanged)"""

    def __init__(self, base, pos_blender):
        self.joints = {k: dict(v) for k, v in base.joints.items()}
        self.order = list(base.order)
        self.knife = base.knife
        for j in self.order:
            self.joints[j]["position"] = B.to_three(np.array(pos_blender[j][:])).tolist()
        for j in self.order:
            kids = [c for c in self.order if self.joints[c]["parent"] == j]
            axis = np.array(self.joints[j]["axis"])
            on = [np.linalg.norm(self.p(c) - self.p(j)) for c in kids
                  if np.dot(self.p(c) - self.p(j), axis) > 0.99 * np.linalg.norm(self.p(c) - self.p(j)) > 0]
            if on:
                self.joints[j]["length"] = float(on[0])


# ------------------------------------------------------------------ pose and bake
def bone_order(arm):
    out = []

    def walk(b):
        out.append(b)
        for c in b.children:
            walk(c)

    for b in arm.pose.bones:
        if b.parent is None:
            walk(b)
    return out


def pose_source(arm, AW, targets):
    """targets: source bone name -> (head in game space, 3x3 world rotation from rest)"""
    AWi = AW.inverted()
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for pb in bone_order(arm):
        if pb.name not in targets:
            continue
        head, D = targets[pb.name]
        rest = AW @ pb.bone.matrix_local
        M = Matrix.Translation(head) @ D.to_4x4() @ Matrix.Translation(-rest.translation) @ rest
        pb.matrix = AWi @ M
        bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(meshes, A):
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for ob in meshes:
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(A @ ob.matrix_world)
        baked = bpy.data.objects.new(f"{ob.name}.baked", me)
        baked["cell"] = ob["cell"]
        bpy.context.scene.collection.objects.link(baked)
        for vg in ob.vertex_groups:
            baked.vertex_groups.new(name=vg.name)
        out.append(baked)
    return out


def weight_map(arm, explicit):
    """source bone -> game bone: the explicit map, else the nearest mapped ancestor"""
    out = {}
    for b in arm.data.bones:
        p = b
        while p is not None and p.name not in explicit:
            p = p.parent
        out[b.name] = explicit[p.name] if p is not None else "pelvis"
    return out


def game_weights(obj, names):
    n = len(obj.data.vertices)
    idx = {vg.index: names.get(vg.name, "pelvis") for vg in obj.vertex_groups}
    out = {}
    for v in obj.data.vertices:
        for g in v.groups:
            if g.weight <= 0:
                continue
            bone = idx[g.group]
            arr = out.get(bone)
            if arr is None:
                arr = out[bone] = np.zeros(n)
            arr[v.index] += g.weight
    return out


# ------------------------------------------------------------------ atlas
def cell_rect(cell):
    col, row, size = cell
    return (int(col * CELL), int(row * CELL), int(size * CELL))


def remap_uvs(obj, rect, pad):
    """source uvs (one tile, gltf v down) into the atlas cell, inset by pad pixels"""
    me = obj.data
    uv = me.uv_layers.active or me.uv_layers[0]
    co = np.zeros(len(uv.data) * 2)
    uv.data.foreach_get("uv", co)
    co = co.reshape(-1, 2)
    u, v = co[:, 0], 1.0 - co[:, 1]
    # one tile per material, but not always tile 0
    u = u - math.floor(float(u.min()) + 1e-4) if len(u) else u
    v = v - math.floor(float(v.min()) + 1e-4) if len(v) else v
    x, y, size = rect
    inner = size - 2 * pad
    u = (x + pad + np.clip(u, 0, 1) * inner) / ATLAS
    v = (y + pad + np.clip(v, 0, 1) * inner) / ATLAS
    co[:, 0], co[:, 1] = u, 1.0 - v
    uv.data.foreach_set("uv", co.ravel())
    # one uv layer on the export
    keep = uv.name
    for layer in list(me.uv_layers):
        if layer.name != keep:
            me.uv_layers.remove(layer)
    me.uv_layers[0].name = "UVMap"


def bake_ao(body, path, size=1024, samples=64):
    """ambient occlusion of the whole dressed body into the atlas: creases, pouches and
    the collar keep their depth when the painted camo is taken out of the albedo"""
    img = bpy.data.images.new("ao", size, size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "Non-Color"
    mat = body.data.materials[0]
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    mat.node_tree.nodes.active = node
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.world = scene.world or bpy.data.worlds.new("ao")
    scene.world.light_settings.distance = 0.12
    bpy.ops.object.select_all(action="DESELECT")
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.bake(type="AO", margin=8, use_clear=True)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    mat.node_tree.nodes.remove(node)


def decimate(obj, target):
    """collapse decimation that keeps the vertex groups"""
    if B.tri_count(obj) <= target:
        return
    mod = obj.modifiers.new("decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = max(0.0005, min(1.0, target / B.tri_count(obj)))
    mod.use_collapse_triangulate = True
    with bpy.context.temp_override(object=obj, active_object=obj):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def plain_material(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    return mat


# ------------------------------------------------------------------ decals
# emblem on the left breast, callsign on the right, like the kit's chest plates
DECALS = (("emblem", 1.0, 0.075), ("tag", -1.0, 0.13))


def find_decal_spot(body, side):
    """the flattest front facing spot on one side of the upper chest"""
    best = None
    for x in (0.06, 0.075, 0.09, 0.105, 0.12):
        for z in (1.30, 1.33, 1.36, 1.39, 1.42):
            ok, loc, normal, _ = body.ray_cast(Vector((x * side, -1.0, z)), Vector((0, 1, 0)), distance=2.0)
            if not ok:
                continue
            frontal = -normal.y
            score = frontal - abs(z - 1.36) * 0.8 - abs(x - 0.09) * 0.8
            if best is None or score > best[0]:
                best = (score, loc.copy(), normal.copy())
    return best


def add_anchor(skin_id, kind, loc, normal, size):
    """an empty at the decal spot: in three space +z out of the surface, +y up the decal"""
    z = B.to_three(np.array(normal.normalized()[:]))
    up = np.array([0.0, 1.0, 0.0])
    y = up - z * float(up @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    R = np.stack([x, y, z], axis=1)
    # three -> blender basis change on both sides, the exporter undoes it the same way
    C = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], dtype=np.float64)
    M = Matrix((C @ R @ C.T).tolist())
    empty = common.add_empty(f"anchor.skin.{skin_id}.{kind}", tuple(loc + normal.normalized() * 0.002))
    empty.rotation_euler = M.to_euler()
    empty["bone"] = "spine_3"
    empty["size"] = size
    empty["kind"] = kind
    empty["set"] = skin_id
    return empty


# ------------------------------------------------------------------ renders
def render_views(folder, skin_id, objs):
    """front, side and back stills plus a hand close-up with the source materials"""
    scene = bpy.context.scene
    views = {
        "front": ((0, -4.2, 1.0), (0, 0, 0.92), 50, (640, 1000)),
        "side": ((4.2, 0, 1.0), (0, 0, 0.92), 50, (640, 1000)),
        "back": ((0, 4.2, 1.0), (0, 0, 0.92), 50, (640, 1000)),
        "hand": ((0.9, -0.75, 1.0), (0.55, 0.0, 0.95), 85, (640, 640)),
        "head": ((0.35, -0.9, 1.72), (0, 0, 1.68), 85, (640, 640)),
    }
    for view, (cam, target, lens, res) in views.items():
        common.render_preview(os.path.join(folder, f"{skin_id}_{view}.png"), cam, target, lens=lens, resolution=res,
                              world_color=(0.32, 0.34, 0.38))


# ------------------------------------------------------------------ build
def build_skin(skin_id, spec, rig, renders):
    B.log(f"{skin_id}: importing {', '.join(name for name, _ in spec['sources'])}")
    arm, meshes = import_sources(spec["sources"])
    explicit = bip_map()
    joint_src = {}
    for src_name, game in explicit.items():
        joint_src.setdefault(game, src_name)
    A, s = normalizer(arm, meshes, joint_src)
    AW = A @ arm.matrix_world
    bones = {b.name: b for b in arm.data.bones}
    missing = [g for g, n in joint_src.items() if n not in bones]
    if missing:
        raise RuntimeError(f"{skin_id}: source has no bones for {missing}")
    src = {g: AW @ bones[n].head_local for g, n in joint_src.items()}
    level_toes(rig, src)
    pos, rot = skin_joints(rig, src)

    targets = {bones[n].name: (pos[g], rot[g]) for g, n in joint_src.items()}
    pose_source(arm, AW, targets)
    baked = bake(meshes, A)
    names = weight_map(arm, explicit)

    if renders:
        for ob in meshes:
            ob.hide_render = True
        arm.hide_render = True
        render_views(renders, skin_id, baked)

    # atlas: each material's uvs into its cell
    plan = {"skin": skin_id, "size": ATLAS, "cells": []}
    for ob in baked:
        rect = cell_rect(spec["cells"][ob["cell"]])
        pad = max(2, int(rect[2] * 0.01))
        remap_uvs(ob, rect, pad)
    avatar = {mat: name for name, wear in spec["sources"] for mat in wear}
    for mat, cell in spec["cells"].items():
        x, y, size = cell_rect(cell)
        plan["cells"].append({"material": mat, "avatar": avatar[mat], "rect": [x, y, size], "pad": max(2, int(size * 0.01))})

    # one object, one material
    bpy.ops.object.select_all(action="DESELECT")
    for ob in baked:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = baked[0]
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    body.name = f"skin.{skin_id}"
    body.data.materials.clear()
    body.data.materials.append(plain_material(f"skin_{skin_id}"))
    body.data.polygons.foreach_set("material_index", [0] * len(body.data.polygons))
    for ob in meshes:
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.objects.remove(arm, do_unlink=True)

    os.makedirs(OUT, exist_ok=True)
    bake_ao(body, os.path.join(OUT, f"{skin_id}_ao.png"))

    srig = SkinRig(rig, pos)
    skel = B.build_armature(srig, name=f"SkinRig_{skin_id}")
    joints_three = {j: [round(float(x), 5) for x in srig.p(j)] for j in srig.order}
    empties = []
    for kind, side, size in DECALS:
        spot = find_decal_spot(body, side)
        if spot is None:
            B.log(f"WARNING {skin_id}: no chest spot for the {kind}")
            continue
        empties.append(add_anchor(skin_id, kind, spot[1], spot[2], size))
        B.log(f"{skin_id}: {kind} at {tuple(round(v, 3) for v in spot[1])}, facing {-spot[2].y:.2f}")

    made = []
    full = B.tri_count(body)
    for lod, target in enumerate(spec["tris"]):
        dup = B.copy_object(body, f"skin.{skin_id}.body.lod{lod}")
        if target and full > target:
            decimate(dup, target)
        dup.data.validate(clean_customdata=False)
        weights = game_weights(dup, names)
        dup.vertex_groups.clear()
        B.bind(dup, skel, weights)
        dup["slot"] = "skin"
        dup["set"] = skin_id
        dup["part"] = "body"
        dup["lod"] = lod
        dup["mat"] = "primary"
        if lod == 0:
            dup["joints"] = json.dumps(joints_three, separators=(",", ":"))
        made.append(dup)
        B.log(f"{skin_id}: lod{lod} {B.tri_count(dup)} tris, {len(dup.data.vertices)} verts")
    bpy.data.objects.remove(body, do_unlink=True)

    with open(os.path.join(OUT, f"{skin_id}_atlas.json"), "w") as f:
        json.dump(plan, f, indent=1)
    common.export_glb(os.path.join(OUT, f"{skin_id}_raw.glb"), objects=[skel] + made + empties, animations=False)
    B.log(f"{skin_id}: scale {s:.4f}, hand {(pos['finger_middle_0_r'] - pos['hand_r']).length:.3f} m to the knuckles")


def main():
    args = parse_args()
    rig = Rig()
    for skin_id in [s for s in args.skins.split(",") if s]:
        build_skin(skin_id, SKINS[skin_id], rig, args.renders)


if __name__ == "__main__":
    main()
