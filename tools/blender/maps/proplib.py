"""places the scanned props and trees of props/*.glb (tools/world/build_props.py) in a map.

they stand in the scene for the bake, as linked copies that throw shadows and bounce light, but
never go into the atlas. what ships is a list of places per model with the light at each, which
tools/world/instance-props.ts turns into instanced nodes."""
import json
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import maplib as M
import probelib

LIBRARY = os.path.join(M.HERE, "props")


class Props:
    def __init__(self):
        with open(os.path.join(LIBRARY, "props.json"), encoding="utf8") as fh:
            self.about = json.load(fh)
        self.models = {}
        self.places = []
        self.objects = []

    def _model(self, name):
        """mesh of one level of detail; its file is imported once"""
        if name not in self.models:
            base = name[:-4] if name.endswith("_far") else name
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=os.path.join(LIBRARY, f"{base}.glb"))
            for ob in set(bpy.data.objects) - before:
                if ob.type == "MESH":
                    # the importer turns the model upright with the object, places start from a clean mesh
                    ob.data.transform(ob.matrix_world)
                    self.models[ob.name.split(".")[0]] = ob.data
                bpy.data.objects.remove(ob, do_unlink=True)
        return self.models[name]

    def size(self, name):
        """(width, depth, height) in metres"""
        me = self._model(name)
        co = np.empty(len(me.vertices) * 3, np.float32)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        return tuple(float(v) for v in co.max(0) - co.min(0))

    def has(self, name):
        return os.path.exists(os.path.join(LIBRARY, f"{name}.glb"))

    def place(self, name, at, turn=0.0, scale=1.0, cluster="all", tilt=(0.0, 0.0), normal=None, light_at=None):
        """`cluster` parts are drawn and culled on their own. `normal` leans the model onto a slope,
        `light_at` is where the light is read: how far up the model in its own heights, or a point
        in metres from its origin for models that stand in a wall"""
        me = self._model(name)
        size = scale if isinstance(scale, (tuple, list)) else (scale, scale, scale)
        turned = Quaternion((0, 0, 1), turn) @ Matrix.Rotation(tilt[0], 3, "X").to_quaternion() @ Matrix.Rotation(tilt[1], 3, "Y").to_quaternion()
        if normal is not None:
            turned = Vector((0, 0, 1)).rotation_difference(Vector(normal)) @ turned
        ob = bpy.data.objects.new(f"prop_{len(self.places)}", me)
        ob.matrix_world = Matrix.LocRotScale(Vector(at), turned, Vector(size))
        bpy.context.scene.collection.objects.link(ob)
        self.objects.append(ob)
        if not isinstance(light_at, tuple):
            light_at = (0.0, 0.0, max(0.15, self.size(name)[2] * size[2] * (0.6 if light_at is None else light_at)))
        self.places.append({
            "model": name, "cluster": cluster, "at": tuple(float(v) for v in at), "turn": turned, "scale": size,
            "light": tuple(Vector(at) + turned @ Vector(light_at)),
        })

    def show(self, visible):
        for ob in self.objects:
            ob.hide_render = not visible

    def write(self, path, scale, samples):
        """the places with their light, `samples` None for a build without a bake"""
        if samples is None:
            light = np.tile([0.55, 0.55, 0.55, 1.0], (len(self.places), 1))
        else:
            # a crown would only find its own shade, what it does to itself is in its vertex colours
            self.show(False)
            light = probelib.instance_light([p["light"] for p in self.places], scale, samples)
            self.show(True)
        groups = {}
        for p, value in zip(self.places, light):
            q = p["turn"]
            groups.setdefault((p["model"], p["cluster"]), []).append({
                "translation": M.to_three(p["at"]),
                "rotation": [round(v, 4) for v in (q.x, q.z, -q.y, q.w)],
                "scale": [round(v, 4) for v in (p["scale"][0], p["scale"][2], p["scale"][1])],
                "light": [round(float(v), 3) for v in value],
            })
        M.write_json(path, [{"model": m, "cluster": c, "places": places} for (m, c), places in sorted(groups.items())])
        print(f"[maps] props: {len(self.places)} places of {len({p['model'] for p in self.places})} models in {len(groups)} draws")
        return {"places": len(self.places), "draws": len(groups)}
