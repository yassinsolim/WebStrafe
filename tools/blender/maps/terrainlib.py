"""real terrain around a map, from the survey data tools/world/geodata.py prepares.

the land is one height field on a warped grid (fine around the course, kilometres per cell at the
horizon) with an albedo and a normal map over the same grid. it never moves and nobody walks on
it, so its whole light, sun included, is baked into one texture the game draws unlit."""
import math
import os

import bpy
import bmesh
import numpy as np

import maplib as M

DATA = os.path.join(M.HERE, "terrain")
MATERIAL = "terrain"


def _pixels(path, colorspace="Non-Color"):
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = colorspace
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[..., :3]


def _enlarge(a, h, w):
    """bilinear, for maps of the land that hold only large shapes"""
    rows = (np.arange(h) + 0.5) / h * a.shape[0] - 0.5
    cols = (np.arange(w) + 0.5) / w * a.shape[1] - 0.5

    def along(a, at):
        i = np.clip(np.floor(at).astype(int), 0, len(a) - 2)
        f = np.clip(at - i, 0, 1).astype(np.float32).reshape(-1, *([1] * (a.ndim - 1)))
        return a[i] * (1 - f) + a[i + 1] * f

    return along(along(a, rows).swapaxes(0, 1), cols).swapaxes(0, 1)


class Terrain:
    """`axis` is the direction of the survey's s axis in the map, t is to its left. `tone` is a gain
    (or one per channel), a gamma and a saturation for the photo, some surveys print far darker than
    the land is and leave the blue of the sky in every shadow"""

    def __init__(self, map_id, axis=(1.0, 0.0), tone=(1.0, 1.0, 1.0)):
        data = np.load(os.path.join(DATA, f"{map_id}.npz"))
        self.map_id = map_id
        self.s, self.t = data["s"].astype(np.float64), data["t"].astype(np.float64)
        self.z = data["z"].astype(np.float64)
        length = math.hypot(*axis)
        self.axis = (axis[0] / length, axis[1] / length)
        self.albedo = M.srgb_to_linear(_pixels(os.path.join(DATA, f"{map_id}_albedo.webp")))
        gain, gamma, saturation = tone
        grey = self.albedo.mean(-1, keepdims=True)
        self.albedo = (np.array(gain) * np.maximum(grey + (self.albedo - grey) * saturation, 0) ** gamma).astype(np.float32)
        relief = _pixels(os.path.join(DATA, f"{map_id}_relief.webp"))
        ns, nt = relief[..., 0] * 2 - 1, relief[..., 1] * 2 - 1
        up = np.sqrt(np.maximum(1 - ns * ns - nt * nt, 0.0025))
        ax, ay = self.axis
        self.normal = np.dstack([ns * ax - nt * ay, ns * ay + nt * ax, up])
        self.rock = relief[..., 2]
        self._calm_cliffs()

    def _calm_cliffs(self, block=32):
        """a photo from above smears down a steep face. there only its large shapes stay, the game
        draws scanned rock over them"""
        dz_t, dz_s = np.gradient(self.z, self.t, self.s)
        up = 1 / np.sqrt(1 + dz_s ** 2 + dz_t ** 2)
        h, w = self.albedo.shape[:2]
        steep = _enlarge(M.smoothstep(0.74, 0.5, up).astype(np.float32), h, w)[..., None]
        for name in ("albedo", "normal"):
            image = getattr(self, name)
            small = image.reshape(h // block, block, w // block, block, 3).mean((1, 3))
            setattr(self, name, image + (_enlarge(small, h, w) - image) * steep * 0.9)

    # places ---------------------------------------------------------------
    def st(self, x, y):
        ax, ay = self.axis
        return x * ax + y * ay, y * ax - x * ay

    def xy(self, s, t):
        ax, ay = self.axis
        return s * ax - t * ay, s * ay + t * ax

    def grid(self, x, y):
        """fractional grid coordinates, which are also the texture coordinates times the cell count"""
        s, t = self.st(np.asarray(x, np.float64), np.asarray(y, np.float64))
        return (np.interp(s, self.s, np.arange(len(self.s))), np.interp(t, self.t, np.arange(len(self.t))))

    def _height_at(self, i, j):
        i0 = np.clip(np.floor(i).astype(int), 0, len(self.s) - 2)
        j0 = np.clip(np.floor(j).astype(int), 0, len(self.t) - 2)
        u, v = i - i0, j - j0
        z = self.z
        return ((z[j0, i0] * (1 - u) + z[j0, i0 + 1] * u) * (1 - v) + (z[j0 + 1, i0] * (1 - u) + z[j0 + 1, i0 + 1] * u) * v)

    def height(self, x, y):
        return self._height_at(*self.grid(x, y))

    def look_up(self, image, x, y):
        """nearest texel of one of the maps over the land"""
        i, j = self.grid(x, y)
        h, w = image.shape[:2]
        col = np.clip((i / (len(self.s) - 1) * w).astype(int), 0, w - 1)
        row = np.clip((j / (len(self.t) - 1) * h).astype(int), 0, h - 1)
        return image[row, col]

    def shape(self, change):
        """`change(x, y, z)` gives the new heights, x, y and z are arrays over the grid"""
        ss, tt = np.meshgrid(self.s, self.t)
        self.z = change(*self.xy(ss, tt), self.z)

    def flatten(self, x, y, radius, level=None, blend=1.0):
        """a level building plot, returns its height"""
        s0, t0 = self.st(x, y)
        ss, tt = np.meshgrid(self.s, self.t)
        away = np.hypot(ss - s0, tt - t0)
        if level is None:
            level = float(self.height(x, y))
        w = (1 - M.smoothstep(radius, radius * (1 + blend), away))
        self.z += (level - self.z) * w
        return level

    # mesh ------------------------------------------------------------------
    def build(self, triangles, near, below=None, clear=None):
        """the land as a few objects. simplified in grid space, where a cell is one unit wide
        near and far, so the error that is allowed grows with the distance.
        no triangle rises over z in the box `clear` (x0, x1, y0, y1, z): simplifying can
        span one from a slope outside a wall to the floor inside it"""
        ni, nj = len(self.s), len(self.t)
        ds, dt = np.gradient(self.s), np.gradient(self.t)
        cell = np.sqrt(ds[None, :] * dt[:, None])
        ii, jj = np.meshgrid(np.arange(ni), np.arange(nj))
        verts = np.stack([ii, jj, self.z / cell], -1).reshape(-1, 3)
        a = (np.arange(nj - 1)[:, None] * ni + np.arange(ni - 1)[None, :]).ravel()
        faces = np.stack([a, a + 1, a + 1 + ni, a + ni], -1)
        me = bpy.data.meshes.new("terrain_grid")
        me.vertices.add(len(verts))
        me.vertices.foreach_set("co", verts.astype(np.float32).ravel())
        me.loops.add(faces.size)
        me.loops.foreach_set("vertex_index", faces.astype(np.int32).ravel())
        me.polygons.add(len(faces))
        me.polygons.foreach_set("loop_start", (np.arange(len(faces)) * 4).astype(np.int32))
        me.update(calc_edges=True)
        ob = bpy.data.objects.new("terrain_grid", me)
        bpy.context.scene.collection.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        shrink = ob.modifiers.new("shrink", "DECIMATE")
        shrink.ratio = triangles / (len(faces) * 2)
        shrink.use_collapse_triangulate = True
        bpy.context.view_layer.update()
        baked = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        co = np.empty(len(baked.vertices) * 3, np.float32)
        baked.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3).astype(np.float64)
        tri = np.empty(len(baked.polygons) * 3, np.int32)
        baked.loops.foreach_get("vertex_index", tri)
        tri = tri.reshape(-1, 3)
        bpy.data.objects.remove(ob, do_unlink=True)
        i, j = np.clip(co[:, 0], 0, ni - 1), np.clip(co[:, 1], 0, nj - 1)
        s, t = np.interp(i, np.arange(ni), self.s), np.interp(j, np.arange(nj), self.t)
        x, y = self.xy(s, t)
        z = self._height_at(i, j)
        uv = np.stack([i / (ni - 1), j / (nj - 1)], -1)
        if below is not None:
            tri = tri[z[tri].max(1) > below]
        if clear is not None:
            x0, x1, y0, y1, top = clear
            steps = np.array([(a, b, 24 - a - b) for a in range(25) for b in range(25 - a)]) / 24
            px, py, pz = (steps @ v[tri].T for v in (x, y, z))
            pokes = ((px > x0) & (px < x1) & (py > y0) & (py < y1) & (pz > top)).any(0)
            print(f"[maps] terrain: {pokes.sum()} triangles cut out of the clear box")
            tri = tri[~pokes]
        # positions are packed to 14 bits per object, so the part close to the course, `near`
        # (s0, s1, t0, t1), stays apart from the mountains and keeps its centimetres
        ms, mt = s[tri].mean(1), t[tri].mean(1)
        inside = (ms > near[0]) & (ms < near[1]) & (mt > near[2]) & (mt < near[3])
        cs, ct = (near[0] + near[1]) / 2, (near[2] + near[3]) / 2
        far = np.where(np.abs(ms - cs) > np.abs(mt - ct), np.where(ms > cs, 1, 2), np.where(mt > ct, 3, 4))
        part = np.where(inside, 0, far)
        self.objects = []
        self.material = self._material()
        places = np.stack([x, y, z], -1)
        for k in range(5):
            if (part == k).any():
                self.objects.append(self._chunk(f"terrain{k}__{MATERIAL}", places, uv, tri[part == k]))
        print(f"[maps] terrain: {len(tri)} triangles in {len(self.objects)} parts")
        return self.objects

    def _chunk(self, name, places, uv, tri):
        used, index = np.unique(tri, return_inverse=True)
        index = index.reshape(-1, 3)
        me = bpy.data.meshes.new(name)
        me.vertices.add(len(used))
        me.vertices.foreach_set("co", places[used].astype(np.float32).ravel())
        me.loops.add(index.size)
        me.loops.foreach_set("vertex_index", index.astype(np.int32).ravel())
        me.polygons.add(len(index))
        me.polygons.foreach_set("loop_start", (np.arange(len(index)) * 3).astype(np.int32))
        me.update(calc_edges=True)
        for layer in ("UVMap", "Lightmap"):
            me.uv_layers.new(name=layer).data.foreach_set("uv", uv[used][index.ravel()].astype(np.float32).ravel())
        me.shade_smooth()
        me.materials.append(self.material)
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob

    def _material(self):
        """albedo and relief for the bakes"""
        mat = bpy.data.materials.new(MATERIAL)
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        bsdf.inputs["Roughness"].default_value = 1.0
        bsdf.inputs["Specular IOR Level"].default_value = 0.0

        def texture(name, rgb):
            h, w = rgb.shape[:2]
            img = bpy.data.images.new(name, w, h, float_buffer=True, alpha=False)
            img.colorspace_settings.name = "Non-Color"
            img.pixels.foreach_set(np.dstack([rgb, np.ones((h, w), np.float32)]).astype(np.float32).ravel())
            uv = nt.nodes.new("ShaderNodeUVMap")
            uv.uv_map = "UVMap"
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            tex.extension = "EXTEND"
            nt.links.new(uv.outputs["UV"], tex.inputs["Vector"])
            return tex

        nt.links.new(texture("terrain_albedo", self.albedo).outputs["Color"], bsdf.inputs["Base Color"])
        relief = texture("terrain_normal", self.normal)
        world = nt.nodes.new("ShaderNodeVectorTransform")
        world.vector_type = "NORMAL"
        world.convert_from = "WORLD"
        world.convert_to = "WORLD"
        nt.links.new(relief.outputs["Color"], world.inputs["Vector"])
        nt.links.new(world.outputs["Vector"], bsdf.inputs["Normal"])
        info = M.MatInfo(mat, False, (1.0, 1.0), 0.0, "world", False, None)
        info.normal_image = None
        M.MATS[MATERIAL] = info
        return mat

    def strip(self):
        """the game has its own material for the land: ships without the survey and the second uv set"""
        nt = self.material.node_tree
        for n in [n for n in nt.nodes if n.bl_idname not in ("ShaderNodeBsdfPrincipled", "ShaderNodeOutputMaterial")]:
            nt.nodes.remove(n)
        for ob in self.objects:
            ob.data.uv_layers.remove(ob.data.uv_layers["Lightmap"])

    # light -------------------------------------------------------------------
    def bake(self, size, samples, folder):
        """light times albedo at the resolution of the survey, returns what white stands for"""
        scene = bpy.context.scene
        scene.cycles.samples = samples
        light, _, _, mask = M._bake_light(self.objects, size, split=False)
        light = M._clean(light, mask, folder)
        step = size // self.albedo.shape[0]
        albedo = self.albedo if step <= 1 else self.albedo.repeat(step, 0).repeat(step, 1)
        return self._save(light * albedo, folder)

    def flat(self, env, folder):
        """stand-in for --no-bake: sun on the relief without any shadows"""
        sun = np.array(M.sun_vector(env["sun_azimuth"], env["sun_elevation"]))
        facing = np.maximum(self.normal @ sun, 0.0)[..., None]
        light = facing * np.array(M.lin(env["sun_color"])) * env["sun_strength"] / math.pi + np.array([0.28, 0.34, 0.45])
        return self._save(light * self.albedo, folder)

    def _save(self, rgb, folder):
        lit = rgb.max(2)
        scale = max(0.5, math.ceil(float(np.percentile(lit, 99.8)) * 1.05 * 20) / 20)
        h, w = rgb.shape[:2]
        out = bpy.data.images.new("terrain_baked", w, h, alpha=False)
        out.colorspace_settings.name = "Non-Color"
        out.pixels.foreach_set(np.dstack([M.linear_to_srgb(np.clip(rgb / scale, 0, 1)), np.ones((h, w))]).astype(np.float32).ravel())
        out.filepath_raw = os.path.join(folder, "terrain.png")
        out.file_format = "PNG"
        out.save()
        print(f"[maps] terrain light encoded with scale {scale}")
        self.scale = scale
        return scale
