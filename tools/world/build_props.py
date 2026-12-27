"""CC0 scans from Poly Haven turned into light game props: trees, shrubs, rocks and furniture.

  blender -b --factory-startup --python-exit-code 1 -P tools/world/build_props.py -- <cache dir> [name ...]

reads the cache of tools/world/fetch_cc0.py and writes tools/blender/maps/props/<name>.glb plus
props.json (size, triangles and sources of every glb there). without names it builds all of PROPS.

rocks and furniture are decimated, unwrapped again and get the scan's colour and relief baked in.
foliage is cards: boughs or leaf clusters of the scan rendered from the front into an atlas, placed
where the scan has its leaves. the _far mesh of a tree is made of pictures of the finished near one,
in the same atlas. foliage normals point out of the crown, so a tree is lit like a solid thing.
"""

import json
import math
import os
import sys
import zlib

import bmesh
import bpy
import numpy as np
import OpenImageIO as oiio
from mathutils import Matrix, Vector, kdtree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "blender", "maps", "props")
sys.path.append(os.path.join(HERE, "..", "blender"))
from common import export_glb, reset_scene, script_args  # noqa: E402

CUTOFF = 0.4
X, Y, Z = np.eye(3)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def spin(axis, degrees):
    """rotation matrix"""
    return np.array(Matrix.Rotation(math.radians(degrees), 3, Vector(axis)))


# ---------------------------------------------------------------------------
# scans


class Part:
    """one gltf primitive in blender axes: vertices, triangles, uv, normals and its texture paths.
    color can also be a plain linear rgb"""

    def __init__(self, co, tri, uv, no, color, alpha=None, normal=None, name=""):
        self.co, self.tri, self.uv, self.no = co, tri, uv, no
        self.color, self.alpha, self.normal, self.name = color, alpha, normal, name

    def like(self, co, tri, uv, no):
        return Part(co, tri, uv, no, self.color, self.alpha, self.normal, self.name)

    def cut(self, keep):
        """only the triangles in keep, with their vertices"""
        used, tri = np.unique(self.tri[keep], return_inverse=True)
        return self.like(self.co[used], tri.reshape(-1, 3), self.uv[used], self.no[used])

    def moved(self, matrix, offset=(0, 0, 0)):
        m = np.asarray(matrix, float)
        tri = self.tri if np.linalg.det(m) > 0 else self.tri[:, ::-1]
        return self.like(self.co @ m.T + np.asarray(offset, float), tri, self.uv, unit(self.no @ np.linalg.inv(m)))

    def centres(self):
        return self.co[self.tri].mean(1)


def load(cache, slug):
    """{node name: [Part]} of a cached model. read straight from the buffers, blender's importer needs
    minutes for the trees"""
    folder = f"{cache}/models/{slug}"
    with open(f"{folder}/{slug}.gltf", encoding="utf8") as handle:
        gltf = json.load(handle)
    data = np.fromfile(f"{folder}/{gltf['buffers'][0]['uri']}", np.uint8)
    cutouts = [f for f in os.listdir(f"{folder}/textures") if "_alpha_" in f]

    def read(index):
        acc = gltf["accessors"][index]
        view = gltf["bufferViews"][acc["bufferView"]]
        kind = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[acc["componentType"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[acc["type"]]
        start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
        return data[start:start + acc["count"] * width * kind().nbytes].view(kind).reshape(-1, width)

    def texture(slot):
        return slot and f"{folder}/{gltf['images'][gltf['textures'][slot['index']]['source']]['uri']}"

    out = {}
    for node in gltf["nodes"]:
        x, y, z, w = node.get("rotation", (0, 0, 0, 1))
        turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        place = turn * np.array(node.get("scale", (1, 1, 1)))
        to_z_up = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
        parts = out[node["name"]] = []
        for prim in gltf["meshes"][node["mesh"]]["primitives"]:
            mat, attr = gltf["materials"][prim["material"]], prim["attributes"]
            pbr = mat.get("pbrMetallicRoughness", {})
            cut = mat.get("alphaMode", "OPAQUE") != "OPAQUE" and cutouts
            co = read(attr["POSITION"])
            uv = read(attr["TEXCOORD_0"]) * (1, -1) + (0, 1) if "TEXCOORD_0" in attr else np.zeros((len(co), 2))
            part = Part(co, read(prim["indices"]).reshape(-1, 3).astype(np.int32), uv, read(attr["NORMAL"]),
                        texture(pbr.get("baseColorTexture")) or pbr["baseColorFactor"][:3],
                        f"{folder}/textures/{cutouts[0]}" if cut else None, texture(mat.get("normalTexture")), mat["name"])
            parts.append(part.moved(to_z_up @ place, to_z_up @ np.array(node.get("translation", (0, 0, 0)))))
    return out


def scan(cache, slug, *nodes):
    """parts of the nodes whose name ends with one of nodes, or of all"""
    return [p for name, parts in load(cache, slug).items() if not nodes or name.replace("_LOD0", "").endswith(nodes) for p in parts]


def merged(parts):
    """one part per material"""
    groups = {}
    for part in parts:
        groups.setdefault(part.name, []).append(part)
    out = []
    for group in groups.values():
        first = np.cumsum([0] + [len(p.co) for p in group])
        out.append(group[0].like(*(np.concatenate(a) for a in ([p.co for p in group], [p.tri + f for p, f in zip(group, first)],
                                                                [p.uv for p in group], [p.no for p in group]))))
    return out


def bounds(parts):
    return np.min([p.co.min(0) for p in parts], 0), np.max([p.co.max(0) for p in parts], 0)


def islands(part):
    """a label per triangle, the same for everything that hangs together"""
    _, weld = np.unique(np.round(part.co * 4000).astype(np.int64), axis=0, return_inverse=True)
    tri = weld.ravel()[part.tri]
    label = np.arange(tri.max() + 1)
    while True:
        low, new = label[tri].min(1), label.copy()
        for k in range(3):
            np.minimum.at(new, tri[:, k], low)
        new = new[new]
        if (new == label).all():
            return label[tri[:, 0]]
        label = new


def nearest(points, labels, query, cell):
    """label of the closest point and its distance. queries are snapped to cells, there are millions"""
    tree = kdtree.KDTree(len(points))
    for i, p in enumerate(points):
        tree.insert(p, i)
    tree.balance()
    keys, back = np.unique(np.round(query / cell).astype(np.int32), axis=0, return_inverse=True)
    found = [tree.find(k * cell)[1:] for k in keys]
    return labels[[f[0] for f in found]][back.ravel()], np.array([f[1] for f in found])[back.ravel()]


# ---------------------------------------------------------------------------
# blender side of the scans


def scan_material(part):
    """diffuse version of a scan material. leaves let half of the light through"""
    mat = bpy.data.materials.new(part.name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()

    def image(path, data):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(path, check_existing=True)
        if data:
            node.image.colorspace_settings.name = "Non-Color"
        return node.outputs[0]

    out, diffuse = nodes.new("ShaderNodeOutputMaterial"), nodes.new("ShaderNodeBsdfDiffuse")
    if isinstance(part.color, str):
        color = image(part.color, False)
        links.new(color, diffuse.inputs[0])
    else:
        diffuse.inputs[0].default_value = (*part.color, 1)
    if part.normal and not part.alpha:
        bump = nodes.new("ShaderNodeNormalMap")
        links.new(image(part.normal, True), bump.inputs[1])
        links.new(bump.outputs[0], diffuse.inputs[2])
    shader = diffuse.outputs[0]
    if part.alpha:
        through, both = nodes.new("ShaderNodeBsdfTranslucent"), nodes.new("ShaderNodeMixShader")
        links.new(color, through.inputs[0])
        links.new(shader, both.inputs[1])
        links.new(through.outputs[0], both.inputs[2])
        clear, cut = nodes.new("ShaderNodeBsdfTransparent"), nodes.new("ShaderNodeMixShader")
        links.new(image(part.alpha, True), cut.inputs[0])
        links.new(clear.outputs[0], cut.inputs[1])
        links.new(both.outputs[0], cut.inputs[2])
        shader = cut.outputs[0]
    links.new(shader, out.inputs[0])
    return mat


def mesh_object(name, co, tri, uv, no=None, slots=None):
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(co))
    mesh.vertices.foreach_set("co", np.asarray(co, np.float32).ravel())
    mesh.loops.add(tri.size)
    mesh.loops.foreach_set("vertex_index", tri.astype(np.int32).ravel())
    mesh.polygons.add(len(tri))
    mesh.polygons.foreach_set("loop_start", np.arange(0, tri.size, 3, dtype=np.int32))
    if slots is not None:
        mesh.polygons.foreach_set("material_index", slots.astype(np.int32))
    mesh.uv_layers.new(name="UVMap").uv.foreach_set("vector", np.asarray(uv, np.float32)[tri.ravel()].ravel())
    mesh.update(calc_edges=True)
    if no is not None:
        mesh.normals_split_custom_set_from_vertices(np.asarray(no, np.float32))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def scan_object(parts):
    """one object with a material slot per part and the scan's own normals"""
    first = np.cumsum([0] + [len(p.co) for p in parts])
    obj = mesh_object("scan", np.concatenate([p.co for p in parts]), np.concatenate([p.tri + f for p, f in zip(parts, first)]),
                      np.concatenate([p.uv for p in parts]), np.concatenate([p.no for p in parts]),
                      np.repeat(np.arange(len(parts)), [len(p.tri) for p in parts]))
    for part in parts:
        obj.data.materials.append(scan_material(part))
    return obj


def drop(*objects):
    for obj in objects:
        bpy.data.meshes.remove(obj.data)


def cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 4
    scene.cycles.transparent_max_bounces = 96
    scene.view_settings.view_transform = "Standard"
    if scene.world is None:
        scene.world = bpy.data.worlds.new("sky")
        scene.world.use_nodes = True
        scene.world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    return scene


def snapshot(width, height, centre, right, up, half_width, half_height, samples=96):
    """orthographic render under an even white sky, as linear premultiplied rgba, row 0 on top.
    white light makes it albedo times ambient occlusion, all an atlas should hold"""
    scene = cycles(samples)
    right, up = Vector(right).normalized(), Vector(up).normalized()
    back = right.cross(up)
    camera = bpy.data.objects.get("snapshot")
    if camera is None:
        camera = bpy.data.objects.new("snapshot", bpy.data.cameras.new("snapshot"))
        scene.collection.objects.link(camera)
    camera.data.type, camera.data.clip_end = "ORTHO", 1000.0
    camera.matrix_world = Matrix((right, up, back)).transposed().to_4x4()
    camera.location = Vector(centre) + back * 200.0
    scene.camera = camera
    render = scene.render
    render.film_transparent = True
    render.resolution_x, render.resolution_y, render.resolution_percentage = width, height, 100
    # texels need not be square, a stretched cell just holds more of one direction
    texel = half_width / width, half_height / height
    render.pixel_aspect_x, render.pixel_aspect_y = max(1, texel[0] / texel[1]), max(1, texel[1] / texel[0])
    camera.data.sensor_fit = "HORIZONTAL"
    camera.data.ortho_scale = 2 * half_width
    render.image_settings.file_format, render.image_settings.color_depth = "OPEN_EXR", "32"
    render.image_settings.color_mode = "RGBA"
    render.filepath = os.path.join(bpy.app.tempdir, "snapshot.exr")
    bpy.ops.render.render(write_still=True)
    return read_image(render.filepath)


# ---------------------------------------------------------------------------
# pixels. all arrays are linear, row 0 on top


def read_image(path):
    source = oiio.ImageInput.open(path)
    pixels = source.read_image(oiio.FLOAT)
    source.close()
    return pixels


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055)


def write_webp(path, pixels, quality):
    pixels = np.round(np.clip(pixels, 0, 1) * 255).astype(np.uint8)
    spec = oiio.ImageSpec(pixels.shape[1], pixels.shape[0], pixels.shape[2], oiio.UINT8)
    spec.attribute("Compression", f"webp:{quality}")
    spec.attribute("oiio:UnassociatedAlpha", 1)
    out = oiio.ImageOutput.create(path)
    out.open(path, spec)
    out.write_image(pixels)
    out.close()
    return path


def resized(pixels, width, height):
    source = oiio.ImageBuf(np.ascontiguousarray(pixels, np.float32))
    return oiio.ImageBufAlgo.resize(source, roi=oiio.ROI(0, width, 0, height, 0, 1, 0, pixels.shape[2])).get_pixels(oiio.FLOAT)


def graded(color, sat=1.0, tint=(1, 1, 1)):
    grey = color @ np.array([0.2126, 0.7152, 0.0722], color.dtype)
    return np.minimum((grey[..., None] + (color - grey[..., None]) * sat) * np.asarray(tint, color.dtype), 0.9)


def spread(rgba):
    """colour under the transparent texels, from the closest opaque ones, so edges and mips have no fringe"""
    if len(rgba) == 1:
        return rgba[..., :3] / np.maximum(rgba[..., 3:], 1e-6)
    half = (rgba[::2, ::2] + rgba[1::2, ::2] + rgba[::2, 1::2] + rgba[1::2, 1::2]) / 4
    # an almost empty texel should not count less than its full neighbour's leftovers
    half = half / np.maximum(half[..., 3:], 1e-6) * np.minimum(half[..., 3:] * 2, 1)
    return rgba[..., :3] + (1 - rgba[..., 3:]) * spread(half).repeat(2, 0).repeat(2, 1)


class Atlas:
    """square foliage texture. cells are (x, y, width, height) in texels from the top left"""

    def __init__(self, size):
        self.size = size
        self.rgba = np.zeros((size, size, 4), np.float32)

    def put(self, cell, pixels, sat=1.0, tint=(1, 1, 1), grow=1.5):
        x, y, w, h = cell
        rgb, a = pixels[..., :3] / np.maximum(pixels[..., 3:], 1e-6), pixels[..., 3]
        a = np.minimum(a * grow, 1)
        # gaps between needles average to less than the cutoff a few mips down and the tree would go
        # bald, so gaps inside the sprite keep some alpha below the cutoff
        near = (a > CUTOFF).astype(np.float32)
        for _ in range(4):
            padded = np.pad(near, 1, mode="edge")
            near = (padded[:-2, 1:-1] + padded[2:, 1:-1] + padded[1:-1, :-2] + padded[1:-1, 2:] + near) / 5
        a = np.maximum(a, np.minimum(near * 0.6, CUTOFF - 0.08))
        self.rgba[y:y + h, x:x + w] = np.concatenate([graded(rgb, sat, tint) * a[..., None], a[..., None]], -1)

    def uv(self, cell, s, t):
        """s from left to right, t from bottom to top of a cell"""
        x, y, w, h = cell
        s, t = np.asarray(s, float), np.asarray(t, float)
        return np.stack([(x + 0.5 + s * (w - 1)) / self.size, 1 - (y + h - 0.5 - t * (h - 1)) / self.size], -1)

    def save(self, path, quality=86):
        # webp throws the colour of fully transparent texels away
        alpha = np.maximum(self.rgba[..., 3:], 2 / 255)
        return write_webp(path, np.concatenate([to_srgb(spread(self.rgba)), alpha], -1), quality)


# ---------------------------------------------------------------------------
# low meshes with baked textures


def active(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def decimate(obj, budget):
    active(obj)
    for _ in range(8):
        count = len(obj.data.polygons)
        if count <= budget:
            return
        modifier = obj.modifiers.new("decimate", "DECIMATE")
        modifier.ratio = budget / count * 0.995
        modifier.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def without_bits(part, size):
    """part without nails, pebbles and the like. each would keep a few triangles, and the bake shows them"""
    label = islands(part)
    low, high = np.full((label.max() + 1, 3), np.inf), np.full((label.max() + 1, 3), -np.inf)
    np.minimum.at(low, label, part.co[part.tri].min(1))
    np.maximum.at(high, label, part.co[part.tri].max(1))
    keep = (high - low).max(1)[label] > size
    return part.cut(keep) if keep.any() else part


def low_object(name, pieces, budget, sharp):
    """pieces welded, decimated by their share of the surface and unwrapped into the unit square"""
    def area(parts):
        return sum(np.linalg.norm(np.cross(p.co[p.tri[:, 1]] - p.co[p.tri[:, 0]], p.co[p.tri[:, 2]] - p.co[p.tri[:, 0]]), axis=1).sum()
                   for p in parts)

    areas, objects = [area(parts) ** 0.5 for parts in pieces], []
    for parts in pieces:
        low, high = bounds(parts)
        parts = [without_bits(p, (high - low).max() * 0.04) for p in parts]
        first = np.cumsum([0] + [len(p.co) for p in parts])
        co = np.concatenate([p.co for p in parts])
        obj = mesh_object(name, co, np.concatenate([p.tri + f for p, f in zip(parts, first)]), np.zeros((len(co), 2)))
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        bmesh.ops.remove_doubles(mesh, verts=mesh.verts, dist=np.ptp(co, 0).max() * 1e-4)
        bmesh.ops.dissolve_degenerate(mesh, edges=mesh.edges, dist=np.ptp(co, 0).max() * 1e-5)
        bmesh.ops.triangulate(mesh, faces=mesh.faces)
        mesh.to_mesh(obj.data)
        mesh.free()
        objects.append(obj)
    # a piece that is light already leaves the rest of its share to the others
    left, weight = budget, sum(areas)
    for i in sorted(range(len(objects)), key=lambda i: len(objects[i].data.polygons) / areas[i]):
        decimate(objects[i], int(left * areas[i] / weight))
        left, weight = left - len(objects[i].data.polygons), weight - areas[i]
    active(objects[0])
    for obj in objects:
        obj.select_set(True)
    bpy.ops.object.join()
    low = objects[0]
    active(low)
    low.data.shade_smooth()
    low.data.set_sharp_from_angle(angle=math.radians(sharp))
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.008, area_weight=0.5)
    bpy.ops.object.mode_set(mode="OBJECT")
    return low


def bake(high, low, width, height, reach, occlusion):
    """colour with some of the ambient occlusion, and the tangent space normal, of high in the uv of low"""
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    mat.node_tree.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(mat)
    active(low)
    high.select_set(True)

    def one(kind, samples):
        cycles(samples)
        node.image = bpy.data.images.new("bake", width, height, alpha=True, float_buffer=True)
        node.image.generated_color = (0, 0, 0, 0)
        bpy.ops.object.bake(type=kind, pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=reach,
                            max_ray_distance=reach * 2.5, margin=6, normal_space="TANGENT")
        pixels = np.empty(width * height * 4, np.float32)
        node.image.pixels.foreach_get(pixels)
        return pixels.reshape(height, width, 4)[::-1]

    color, shade, normal = one("DIFFUSE", 8), one("AO", 48), one("NORMAL", 8)
    color[..., :3] *= 1 - occlusion * (1 - np.clip(shade[..., :3], 0, 1))
    return color, normal


def corners(obj):
    """co, tri, uv, normals of a mesh with a vertex per different corner"""
    mesh = obj.data
    mesh.calc_loop_triangles()
    size = len(mesh.loops)
    index, uv, no = np.empty(size, np.int32), np.empty(size * 2, np.float32), np.empty(size * 3, np.float32)
    mesh.loops.foreach_get("vertex_index", index)
    mesh.uv_layers.active.uv.foreach_get("vector", uv)
    mesh.corner_normals.foreach_get("vector", no)
    co, tri = np.empty(len(mesh.vertices) * 3, np.float32), np.empty(len(mesh.loop_triangles) * 3, np.int32)
    mesh.vertices.foreach_get("co", co)
    mesh.loop_triangles.foreach_get("loops", tri)
    rows = np.concatenate([co.reshape(-1, 3)[index], uv.reshape(-1, 2), no.reshape(-1, 3)], 1)
    _, keep, back = np.unique(np.round(rows, 4), axis=0, return_index=True, return_inverse=True)
    rows = rows[keep]
    return rows[:, :3], back.ravel()[tri].reshape(-1, 3), rows[:, 3:5], rows[:, 5:]


# ---------------------------------------------------------------------------
# foliage meshes


class Cards:
    """growing mesh of atlas cards. shade is the linear grey of a vertex, tint the colour of its bough"""

    def __init__(self, atlas):
        self.atlas = atlas
        self.co, self.tri, self.uv, self.color, self.no = [], [], [], [], []

    def add(self, co, tri, uv, shade, tint=(1, 1, 1), no=None):
        base = sum(len(c) for c in self.co)
        self.co.append(np.asarray(co, float))
        self.tri.append(np.asarray(tri) + base)
        self.uv.append(uv)
        self.color.append(np.clip(np.broadcast_to(np.asarray(shade, float).reshape(-1, 1), (len(co), 1)) * tint, 0.2, 1))
        self.no.append(np.full((len(co), 3), np.nan) if no is None else no)

    def count(self):
        return sum(len(t) for t in self.tri)

    def bough(self, root, along, face, length, width, cell, shade, tint=(1, 1, 1), fold=30, sag=0.0):
        """a card folded along its middle like a roof, root at the bottom of the cell, seen from face"""
        along = unit(along)
        side = unit(np.cross(along, face))
        face = np.cross(side, along)
        out, down = width / 2 * math.cos(math.radians(fold)) * side, width / 2 * math.sin(math.radians(fold)) * face
        spine = [root, root + along * length / 2 + face * sag * length, root + along * length]
        co = [p + k * out - abs(k) * down for p in spine for k in (-1, 0, 1)]
        # the root is narrow on the picture, so its corners can go and the middle gets them
        tri = [(1, 4, 3), (1, 5, 4), (3, 4, 7), (3, 7, 6), (4, 5, 8), (4, 8, 7)]
        t = [0, 0, 0, 0.5, 0.5, 0.5, 1, 1, 1]
        self.add(co, tri, self.atlas.uv(cell, [0, 0.5, 1] * 3, t), np.interp(t, [0, 0.5, 1], shade), tint)

    def puff(self, centre, right, up, half, cell, shade, tint=(1, 1, 1), bulge=0.25, flip=False):
        """a square card with a raised middle, seen from right x up"""
        right, up = unit(right), unit(up)
        face = np.cross(right, up)
        w, h = half if np.ndim(half) else (half, half)
        co = [centre + i * w * right + j * h * up - face * bulge * w * 0.5 for j in (-1, 1) for i in (-1, 1)]
        s = np.array([0, 1, 0, 1, 0.5])
        uv = self.atlas.uv(cell, 1 - s if flip else s, [0, 0, 1, 1, 0.5])
        if bulge:
            self.add([*co, centre + face * bulge * w * 0.5], [(0, 1, 4), (1, 3, 4), (3, 2, 4), (2, 0, 4)], uv, shade, tint)
        else:
            self.add(co, [(0, 1, 3), (0, 3, 2)], uv[:4], shade, tint)

    def tube(self, points, radii, sides, cell, shade):
        """trunk. every segment shows the whole height of the cell, turned over each time so they join"""
        turn = np.linspace(0, 2 * math.pi, sides + 1)
        ring = np.stack([np.cos(turn), np.sin(turn), 0 * turn], -1)
        for i in range(len(points) - 1):
            co = np.concatenate([points[i] + ring * radii[i], points[i + 1] + ring * radii[i + 1]])
            k = np.arange(sides)
            tri = np.concatenate([np.stack([k, k + 1, k + sides + 2], -1), np.stack([k, k + sides + 2, k + sides + 1], -1)])
            ends = (1, 0) if i % 2 else (0, 1)
            uv = self.atlas.uv(cell, np.tile(turn / turn[-1], 2), np.repeat(ends, sides + 1))
            self.add(co, tri, uv, shade, no=np.tile(ring, (2, 1)))

    def solid(self, obj, cell, shade):
        """a baked mesh. shade gets the vertices"""
        co, tri, uv, no = corners(obj)
        self.add(co, tri, self.atlas.uv(cell, uv[:, 0], uv[:, 1]), shade(co), no=no)

    def build(self, name, outward):
        """the object. outward gives crown normals for vertices that came without one"""
        co, no = np.concatenate(self.co), np.concatenate(self.no)
        no = np.where(np.isnan(no), outward(co), no)
        obj = mesh_object(name, co, np.concatenate(self.tri), np.concatenate(self.uv), no)
        color = np.concatenate([np.concatenate(self.color), np.ones((len(co), 1))], 1)
        obj.data.color_attributes.new("Color", "FLOAT_COLOR", "POINT").data.foreach_set("color", color.astype(np.float32).ravel())
        obj.data.color_attributes.active_color_index = 0
        return obj


def game_material(name, color, normal=None, roughness=0.9, foliage=False):
    """the material as it goes into the glb"""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = not foliage
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = nodes["Principled BSDF"]
    shader.inputs["Roughness"].default_value, shader.inputs["Metallic"].default_value = roughness, 0
    image = nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images.load(color)
    links.new(image.outputs[0], shader.inputs["Base Color"])
    if foliage:
        below, invert = nodes.new("ShaderNodeMath"), nodes.new("ShaderNodeMath")
        below.operation, invert.operation = "LESS_THAN", "SUBTRACT"
        below.inputs[1].default_value, invert.inputs[0].default_value = CUTOFF, 1
        links.new(image.outputs[1], below.inputs[0])
        links.new(below.outputs[0], invert.inputs[1])
        links.new(invert.outputs[0], shader.inputs["Alpha"])
    if normal:
        relief, bump = nodes.new("ShaderNodeTexImage"), nodes.new("ShaderNodeNormalMap")
        relief.image = bpy.data.images.load(normal)
        relief.image.colorspace_settings.name = "Non-Color"
        links.new(relief.outputs[0], bump.inputs[1])
        links.new(bump.outputs[0], shader.inputs["Normal"])
    return mat


def picture_material(path):
    """texture times vertex colour without light, to take the pictures for the far mesh"""
    mat = bpy.data.materials.new("picture")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    image, tint, mix = nodes.new("ShaderNodeTexImage"), nodes.new("ShaderNodeVertexColor"), nodes.new("ShaderNodeVectorMath")
    image.image, tint.layer_name, mix.operation = bpy.data.images.load(path), "Color", "MULTIPLY"
    glow, clear, cut, solid = (nodes.new(f"ShaderNode{n}") for n in ("Emission", "BsdfTransparent", "MixShader", "Math"))
    solid.operation, solid.inputs[1].default_value = "GREATER_THAN", CUTOFF
    for a, b in ((image.outputs[0], mix.inputs[0]), (tint.outputs[0], mix.inputs[1]), (mix.outputs[0], glow.inputs[0]),
                 (image.outputs[1], solid.inputs[0]), (solid.outputs[0], cut.inputs[0]), (clear.outputs[0], cut.inputs[1]),
                 (glow.outputs[0], cut.inputs[2]), (cut.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs[0])):
        links.new(a, b)
    return mat


def temp(name):
    return os.path.join(bpy.app.tempdir, name)


def finish_tree(name, near, outward, roughness=0.85, front=None, side=None, top=None, far=None):
    """near cards to objects. with cells for pictures it also takes them, and far(cards, low, high) places
    them; low and high are the bounds of the near mesh"""
    atlas, objects = near.atlas, [near.build(name, outward)]
    if far:
        objects[0].data.materials.append(picture_material(atlas.save(temp("near.webp"), 95)))
        co = np.concatenate(near.co)
        low, high = co.min(0), co.max(0)
        mid, half = (low + high) / 2, (high - low) / 2 * 1.01
        views = ((front, X, Z, 0, 2), (side, Y, Z, 1, 2)) + (((top, X, Y, 0, 1),) if top else ())
        for cell, right, up, w, h in views:
            atlas.put(cell, snapshot(cell[2], cell[3], mid, right, up, half[w], half[h], 128), grow=1.3)
        cards = Cards(atlas)
        far(cards, mid - half, mid + half)
        objects.append(cards.build(f"{name}_far", outward))
        objects[0].data.materials.clear()
    mat = game_material(f"leaf_{name}", atlas.save(temp(f"{name}.webp")), roughness=roughness, foliage=True)
    for obj in objects:
        obj.data.materials.append(mat)
    return objects


# ---------------------------------------------------------------------------
# conifers


def fir_boughs(cache, count=9):
    """boughs of the scanned sapling as (wood, needles), root at the origin, 1 long along y, sky side z"""
    wood, needles, _ = scan(cache, "fir_sapling_medium", "_a")
    label = islands(wood)
    sample = np.arange(0, len(wood.tri), 2)
    owner, distance = nearest(wood.centres()[sample], label[sample], needles.centres(), 0.05)
    out = []
    for i in np.unique(label):
        bark = wood.cut(label == i)
        away = np.hypot(bark.co[:, 0], bark.co[:, 1])
        root, tip = bark.co[away.argmin()], bark.co[away.argmax()]
        length = np.linalg.norm(tip - root)
        if length < 1.2 or np.ptp(bark.co[:, 2]) > 1.5:
            continue
        along = (tip - root) / length
        side = unit(np.cross(along, Z))
        frame = np.array([side, along, np.cross(side, along)]) / length
        twigs = needles.cut((owner == i) & (distance < 0.35))
        # needles far outside belong to a neighbour that happens to be close
        twigs = twigs.moved(frame, -frame @ root)
        near = np.abs(twigs.centres()[:, 0]) < 0.42
        out.append((len(twigs.tri), bark.moved(frame, -frame @ root), twigs.cut(near)))
    out.sort(key=lambda b: -b[0])
    return [b[1:] for b in out[:count]]


def frond(boughs, rng, pairs, spread_angle, shrink, needles=True):
    """a full bough: one of the scanned ones with smaller ones growing from it"""
    plan = [(0, 0, 0, 1)]
    for t in np.linspace(0.1, 0.78, pairs):
        for hand in (-1, 1):
            plan.append((t + rng.uniform(-0.03, 0.03), hand * spread_angle * rng.uniform(0.75, 1.2) * (1 - 0.35 * t),
                         rng.uniform(-25, 25), (1 - t) * shrink * rng.uniform(0.85, 1.15) + 0.1))
    parts = []
    for t, angle, roll, scale in plan:
        turn = spin(Z, angle) @ spin(Y, roll) * scale
        if rng.random() < 0.5:
            turn = turn @ np.diag([-1, 1, 1])
        bough = boughs[rng.integers(len(boughs))]
        parts += [p.moved(turn, (0, t, 0)) for p in bough[:2 if needles else 1]]
    return merged(parts)


def sprite(atlas, cell, parts, centre, right, up, half_width, half_height, **grade):
    obj = scan_object(parts)
    atlas.put(cell, snapshot(cell[2], cell[3], centre, right, up, half_width, half_height), **grade)
    drop(obj)


def bark(atlas, cell, path, tint=(1, 1, 1)):
    x, y, w, h = cell
    pixels = to_linear(read_image(path)[..., :3])
    atlas.rgba[y:y + h, x:x + w, :3] = resized(pixels, w, h) * tint
    atlas.rgba[y:y + h, x:x + w, 3] = 1


def conifer_normals(radius, height):
    def outward(co):
        up = 0.45 + 0.8 * np.clip(co[:, 2] / height, 0, 1) ** 4
        return unit(np.stack([co[:, 0] / radius, co[:, 1] / radius, up * 0.6], -1))
    return outward


def crossed(cards, cells, low, high, turns, part=1.0):
    """pictures standing across each other through the trunk, or just the lower part of them"""
    front, side = cells
    top = low[2] + (high[2] - low[2]) * part
    for i, turn in enumerate(turns):
        cell, lo, hi = (front, low[0], high[0]) if i % 2 == 0 else (side, low[1], high[1])
        right = np.array([math.cos(math.radians(turn)), math.sin(math.radians(turn)), 0])
        co = [right * lo + Z * low[2], right * hi + Z * low[2], right * lo + Z * top, right * hi + Z * top]
        cards.add(co, [(0, 1, 3), (0, 3, 2)], cards.atlas.uv(cell, [0, 1, 0, 1], [0, 0, part, part]), 1.0)


def umbrella(cards, cell, low, high, z, scale, rise, shade=1.0):
    """the picture from above as a flat tent"""
    mid = (low + high) / 2
    w, h = (high - low)[:2] / 2
    corner = [mid * (1, 1, 0) * scale + (i * w * scale, j * h * scale, z) for j in (-1, 1) for i in (-1, 1)]
    cards.add([*corner, mid * (1, 1, 0) * scale + (0, 0, z + rise)], [(0, 1, 4), (1, 3, 4), (3, 2, 4), (2, 0, 4)],
              cards.atlas.uv(cell, [0, 1, 0, 1, 0.5], [0, 0, 1, 1, 0.5]), shade)


def fir(cache, name, height, radius, clear, boughs, droop, tint=(1, 1, 1)):
    """spruce: whorls of roof shaped boughs on a trunk, low ones hang, high ones rise"""
    rng = np.random.default_rng(zlib.crc32(name.encode()))
    atlas, scans = Atlas(1024), fir_boughs(cache)
    cells = [(0, 0, 300, 424), (300, 0, 300, 424), (600, 0, 300, 424)]
    dead, trunk, spire = (900, 0, 124, 424), (440, 424, 60, 600), (800, 424, 224, 600)
    front, side, top = (0, 424, 220, 600), (220, 424, 220, 600), (500, 424, 300, 300)
    for cell in cells:
        sprite(atlas, cell, frond(scans, rng, 6, 48, 0.5), (0, 0.53, 0), X, Y, 0.385, 0.55, tint=tint)
    sprite(atlas, dead, frond(scans, rng, 5, 40, 0.45, needles=False), (0, 0.53, 0), X, Y, 0.3, 0.55, sat=0.6, tint=(1.5, 1.45, 1.4), grow=2.5)
    # the tip of the tree is a sapling of its own
    tip = [p.cut(p.centres()[:, 2] > 5.6) for p in scan(cache, "fir_sapling_medium", "_a")[:2]]
    low, high = bounds(tip)
    sprite(atlas, spire, tip, (low + high) / 2, X, Z, (high[0] - low[0]) / 2, (high[2] - low[2]) / 2, tint=tint)
    bark(atlas, trunk, f"{cache}/models/fir_tree_01/textures/fir_tree_01_bark_diff_1k.jpg")

    near = Cards(atlas)
    steps = np.linspace(-0.2, height - 1.2, 6)
    lean = np.cumsum(rng.normal(0, 0.05, (6, 2)), 0) - 0.02
    path = np.stack([lean[:, 0], lean[:, 1], steps], -1)
    path[0, :2] = 0
    girth = height * 0.0125
    near.tube(path, girth * np.array([1.5, 0.95, 0.75, 0.52, 0.3, 0.1]), 6, trunk, 0.6)

    def axis(z):
        return np.array([np.interp(z, steps, path[:, 0]), np.interp(z, steps, path[:, 1]), z])

    # even steps on the outline, so the crown is as dense at the tip as at the bottom
    heights = clear + (height - 1.4 - clear) * (1 - (1 - np.linspace(0, 1, boughs)) ** 1.0) ** 0.92
    azimuth = rng.uniform(0, 360)
    for z in heights:
        u = (z - clear) / (height - clear)
        azimuth += 137.5 + rng.uniform(-22, 22)
        reach = radius * (1 - u) ** 0.72 * min(1, 0.72 + u * 2.2) * rng.uniform(0.72, 1.12) + 0.35
        rise = np.interp(u, [0, 0.35, 0.75, 1], [-droop, -droop * 0.6, 6, 38]) + rng.uniform(-7, 7)
        flat = spin(Z, azimuth) @ X
        along = flat * math.cos(math.radians(rise)) + Z * math.sin(math.radians(rise))
        face = spin(along, rng.uniform(-22, 22)) @ Z
        hue = rng.uniform(-1, 1)
        shade = np.array([0.5, 0.8, 1.0]) * np.interp(u, [0, 1], [0.8, 1]) * rng.uniform(0.88, 1.05)
        near.bough(axis(z), along, face, reach * 1.05, reach * 0.8, cells[rng.integers(3)], shade,
                   (1 + 0.06 * hue, 1, 1 - 0.08 * hue), fold=rng.uniform(26, 42), sag=0.07)
    for z in np.linspace(clear * 0.45, clear + 1.5, 5):
        azimuth += 137.5
        along = spin(Z, azimuth) @ unit((1, 0, -0.25))
        near.bough(axis(z), along, Z, radius * 0.5, radius * 0.2, dead, [0.7, 0.8, 0.9], fold=20)
    tall, wide = 2.4, 2.4 * (high[0] - low[0]) / (high[2] - low[2])
    for turn in (0, 90):
        near.puff(axis(height - tall / 2), spin(Z, turn + 20) @ X, Z, (wide / 2, tall / 2), spire, 0.95, bulge=0)

    def far(cards, low, high):
        crossed(cards, (front, side), low, high, (0, 90))
        for z, scale in ((0.3, 1.0), (0.52, 0.72), (0.72, 0.45)):
            umbrella(cards, top, low, high, clear + (height - clear) * z - radius * 0.25 * scale, scale, radius * 0.5 * scale, 0.9)

    return finish_tree(name, near, conifer_normals(radius, height), front=front, side=side, top=top, far=far)


def cypress(cache, name, height, radius, plumes):
    """flame of upright plumes over a dark core"""
    rng = np.random.default_rng(zlib.crc32(name.encode()))
    atlas, scans = Atlas(1024), fir_boughs(cache)
    cells = [(i * 256, 0, 256, 500) for i in range(4)]
    front, side, trunk, top = (0, 500, 200, 524), (200, 500, 200, 524), (400, 500, 60, 524), (460, 500, 256, 256)
    grade = dict(sat=0.85, tint=(1.3, 1.36, 1.05))
    for cell in cells:
        sprite(atlas, cell, frond(scans, rng, 11, 24, 0.42), (0, 0.53, 0), X, Y, 0.28, 0.55, **grade)
    bark(atlas, trunk, f"{cache}/models/fir_tree_01/textures/fir_tree_01_bark_diff_1k.jpg", (1.2, 1.1, 1.0))
    near = Cards(atlas)
    near.tube(np.array([(0, 0, -0.2), (0, 0, 1.6)]), [0.2, 0.14], 6, trunk, 0.6)

    def girth(z):
        u = np.clip(z / height, 0, 1)
        return radius * min(1, 0.5 + u * 2.2) * min(1, (1 - u) / 0.62) ** 0.75

    for turn in (15, 75, 135):
        for z in np.linspace(0.3, height * 0.55, 3) + turn / 90:
            near.bough(np.array((0, 0, z)), Z, spin(Z, turn) @ X, height * 0.33, girth(z + 1.8) * 1.6, cells[turn % 4],
                       [0.5, 0.55, 0.6], fold=0)
    azimuth = 0.0
    for z in np.linspace(0.25, height - 1.75, plumes):
        azimuth += 137.5 + rng.uniform(-20, 20)
        flat = spin(Z, azimuth) @ X
        length = rng.uniform(1.9, 2.7) * np.interp(z / height, [0, 1], [1, 0.75])
        r = girth(z + length * 0.4)
        lean = rng.uniform(3, 15)
        along = spin(np.cross(flat, Z), lean) @ Z
        root = flat * max(0.02, r * rng.uniform(0.5, 0.72)) + Z * z
        hue = rng.uniform(-1, 1)
        near.bough(root, along, spin(Z, rng.uniform(-30, 30)) @ flat, length, length * 0.5, cells[rng.integers(4)],
                   np.array([0.55, 0.8, 1.0]) * np.interp(z / height, [0, 1], [0.85, 1]) * rng.uniform(0.85, 1.05),
                   (1 + 0.05 * hue, 1, 1 - 0.07 * hue), fold=32)

    def far(cards, low, high):
        crossed(cards, (front, side), low, high, (0, 90, 45))
        for z in (0.35, 0.65):
            umbrella(cards, top, low, high, height * z, girth(height * z) / radius, radius * 0.7, 0.9)

    return finish_tree(name, near, conifer_normals(radius, height), front=front, side=side, top=top, far=far)


# ---------------------------------------------------------------------------
# broadleaf trees and bushes


def clusters_of(points, count, rng):
    """k-means"""
    centres = points[rng.choice(len(points), count, replace=False)]
    for _ in range(14):
        own = ((points[:, None] - centres[None]) ** 2).sum(-1).argmin(1)
        centres = np.array([points[own == k].mean(0) if (own == k).any() else centres[k] for k in range(count)])
    half = [np.percentile(np.linalg.norm(points[own == k] - centres[k], axis=1), 88) if (own == k).sum() > 3 else 0 for k in range(count)]
    return centres, own, np.clip(half, np.median(half) * 0.6, np.median(half) * 1.5)


def leafy(cache, name, parts, size, clusters, cards=2, sprites=8, cell=256, atlas_size=1024, wood=None, wood_tris=0, wood_cell=None,
          sink=0.0, squash=(1, 1, 1), stretch=None, grade=None, pictures=None, spread_out=1.0):
    """a crown of leaf cluster cards. the clusters sit where the scan has its leaves, each card shows one of
    them with its twigs. wood is the name of the material that stays a real mesh. stretch maps heights of
    the scaled scan to other heights"""
    rng = np.random.default_rng(zlib.crc32(name.encode()))
    grade = grade or {}
    low, high = bounds(parts)
    scale = np.diag(np.array(squash) * size / (high[2] - low[2]))
    stem = [p for p in parts if p.name == wood] or parts
    foot = np.concatenate([p.co for p in stem])
    foot = foot[foot[:, 2] < foot[:, 2].min() + 0.06 * (high[2] - low[2])].mean(0)
    parts = [p.moved(scale, -scale @ (foot[0], foot[1], low[2])) for p in merged(parts)]
    for part in parts:
        part.co[:, 2] = (np.interp(part.co[:, 2], *stretch) if stretch else part.co[:, 2]) - sink
    leaves = [p for p in parts if p.alpha or p.name.endswith("leaves")] or [p for p in parts if p.name != wood]
    twigs = [p for p in parts if p.name != wood and p not in leaves]
    spots = np.concatenate([p.centres() for p in leaves])
    points = spots[rng.choice(len(spots), min(len(spots), 16000), replace=False)]
    centres, own, half = clusters_of(points, clusters, rng)
    half *= spread_out
    middle, reach = (points.min(0) + points.max(0)) / 2, np.ptp(points, 0) / 2
    core = middle - Z * reach[2] * 0.6

    # pictures of the fullest clusters, spread over the crown
    atlas = Atlas(atlas_size)
    full = np.bincount(own, minlength=clusters)
    chosen = np.argsort(-full)[:max(sprites, clusters * 2 // 3)]
    chosen = chosen if sprites >= clusters else rng.permutation(chosen)[:sprites]
    labels = [islands(p) for p in leaves]
    across = atlas_size // cell
    cells = {}
    for i, k in enumerate(chosen):
        out = unit((centres[k] - core) * (1, 1, 0.5))
        up = unit(Z - out * out[2]) if abs(out[2]) < 0.95 else X
        crop = []
        for part, label in zip(leaves, labels):
            # whole leaves, a cut one shows
            seat = np.linalg.norm(part.centres() - centres[k], axis=1) < half[k] * 1.02
            crop.append(part.cut(np.isin(label, np.unique(label[seat])) & (np.linalg.norm(part.centres() - centres[k], axis=1) < half[k] * 1.6)))
        crop += [p.cut(np.linalg.norm(p.centres() - centres[k], axis=1) < half[k]) for p in twigs]
        cells[k] = (i % across * cell, i // across * cell, cell, cell)
        sprite(atlas, cells[k], [p for p in crop if len(p.tri)], centres[k], np.cross(up, out), up, half[k] * 1.12, half[k] * 1.12, **grade)

    near = Cards(atlas)
    if wood:
        solid = [p for p in parts if p.name == wood]
        trunk = low_object("trunk", [solid], wood_tris, 180)
        high_wood = scan_object(solid)
        color, _ = bake(high_wood, trunk, wood_cell[2], wood_cell[3], size * 0.012, 0.6)
        x, y, w, h = wood_cell
        atlas.rgba[y:y + h, x:x + w] = np.concatenate([spread_any(color), np.ones((h, w, 1))], -1)
        near.solid(trunk, wood_cell, lambda co: np.interp(co[:, 2], [core[2], middle[2]], [1, 0.6]) if pictures else np.ones(len(co)))
        drop(trunk, high_wood)

    def shade(at):
        deep = np.linalg.norm((at - middle) / reach, axis=-1)
        rise = (at[..., 2] - middle[2]) / reach[2]
        return (0.5 + 0.5 * np.clip(deep, 0, 1) ** 1.5) * np.interp(rise, [-1, 0.6], [0.72, 1])

    for k, centre in enumerate(centres):
        if full[k] < 4:
            continue
        out = unit(unit((centre - core) / reach) + rng.normal(0, 0.25, 3))
        up = unit(Z - out * out[2]) if abs(out[2]) < 0.95 else X
        roll = 0 if k in cells else rng.uniform(-35, 35)
        up = spin(out, roll) @ up
        hue = rng.uniform(-1, 1)
        tint = np.array([1 + 0.07 * hue, 1, 1 - 0.09 * hue]) * rng.uniform(0.9, 1.04)
        planes = [(np.cross(up, out), up, 0.3), (np.cross(up, out), out, 0.2), (up, out, 0.2)][:cards]
        for right, top, bulge in planes:
            face = np.cross(right, top)
            if face @ (out + 0.6 * Z) < 0:
                right = -right
                face = -face
            pick = k if k in cells else chosen[rng.integers(len(chosen))]
            r = half[k] * 1.12
            corner = np.array([centre + i * r * right + j * r * top for j in (-1, 1) for i in (-1, 1)] + [centre + face * 0.1 * r])
            near.puff(centre, right, top, r, cells[pick], shade(corner), tint, bulge, flip=pick != k and rng.random() < 0.5)

    def outward(co):
        return unit(unit((co - core) / reach) + 0.35 * Z)

    if not pictures:
        return finish_tree(name, near, outward)
    front, side = pictures

    def far(cards, low, high):
        crossed(cards, (front, side), low, high, (0, 90), (core[2] - low[2]) / (high[2] - low[2]))
        groups, _, sizes = clusters_of(points, 13, rng)
        for k, (at, r) in enumerate(zip(groups, sizes)):
            out = unit((at - core) / reach)
            up = unit(Z - out * out[2]) if abs(out[2]) < 0.95 else X
            for right, top in ((np.cross(up, out), up), (np.cross(up, out), out)):
                if np.cross(right, top) @ (out + 0.6 * Z) < 0:
                    right = -right
                cards.puff(at, right, top, r * 1.25, cells[chosen[k % len(chosen)]], shade(at) * 0.95, bulge=0)

    return finish_tree(name, near, outward, front=front, side=side, far=far)


def spread_any(rgba):
    """spread for sizes that are no square power of two"""
    h, w = rgba.shape[:2]
    size = 2 ** math.ceil(math.log2(max(w, h)))
    square = np.zeros((size, size, 4), np.float32)
    square[:h, :w] = np.concatenate([rgba[..., :3] * rgba[..., 3:], rgba[..., 3:]], -1)
    return spread(square)[:h, :w]


def clump(parts_of, plan):
    """several plants grown into one: (node, azimuth, lean, distance, scale) each"""
    out = []
    for node, azimuth, lean, distance, scale in plan:
        parts = parts_of(node)
        low, high = bounds(parts)
        foot = np.concatenate([p.co[p.co[:, 2] < low[2] + 0.08 * (high[2] - low[2])] for p in parts]).mean(0)
        turn = spin(Z, azimuth) @ spin(Y, lean) @ spin(Z, azimuth * 2.7) * scale
        at = spin(Z, azimuth) @ (distance, 0, 0)
        out += [p.moved(turn, at - turn @ (foot[0], foot[1], low[2])) for p in parts]
    return merged(out)


def bush(cache, name, slug, plan, size, clusters, **options):
    nodes = load(cache, slug)
    pick = {name.replace("_LOD0", "").rsplit("_", 1)[1]: parts for name, parts in nodes.items()}
    side = math.ceil(math.sqrt(clusters))
    cell = 512 // side
    return leafy(cache, name, clump(pick.__getitem__, plan), size, clusters, sprites=clusters, cell=cell, atlas_size=512, **options)


def grass(cache, name, height):
    rng = np.random.default_rng(7)
    pick = {n[len("grass_medium_01_"):-5]: p for n, p in load(cache, "grass_medium_01").items()}
    atlas = Atlas(512)
    cells = [(x, y, 256, 256) for y in (0, 256) for x in (0, 256)]
    blades = ["large_b", "mid_a", "mid_b", "mid_c", "tall_a", "tall_b", "tall_c", "small_a"]
    for cell in cells:
        plan = [(rng.choice(blades), rng.uniform(0, 360), rng.uniform(0, 12), rng.uniform(0, 0.09), rng.uniform(0.8, 1.2)) for _ in range(7)]
        parts = clump(pick.__getitem__, plan)
        low, high = bounds(parts)
        reach = max(high[2], (high[0] - low[0])) * 0.5
        sprite(atlas, cell, parts, ((high[0] + low[0]) / 2, 0, reach), X, Z, reach * 1.02, reach * 1.02, tint=(1.7, 1.6, 1.4), grow=1.8)
    near = Cards(atlas)
    for i in range(12):
        flat = spin(Z, i * 137.5 + rng.uniform(-15, 15)) @ X
        across = np.cross(Z, flat)
        lean, half = math.radians(2 + i * 2.2), height * rng.uniform(0.4, 0.55)
        # blades bend further out the higher they get
        root = flat * 0.012 * i - Z * 0.012
        knee = root + half * (flat * math.sin(lean) + Z * math.cos(lean))
        tip = knee + half * (flat * math.sin(lean * 2) + Z * math.cos(lean * 2))
        co = [p + side * half * across for p in (root, knee, tip) for side in (-1, 1)]
        uv = atlas.uv(cells[i % 4], [0, 1] * 3, [0, 0, 0.5, 0.5, 1, 1])
        # the front looks up, that is where grass is seen from
        near.add(co, [(0, 3, 1), (0, 2, 3), (2, 5, 3), (2, 4, 5)], uv, [0.6, 0.6, 0.9, 0.9, 1, 1], (rng.uniform(0.95, 1.1), 1, 0.95))
    return finish_tree(name, near, lambda co: unit(co * (1, 1, 0) * 1.2 + Z * 0.8))


def weed(cache, name, height):
    rng = np.random.default_rng(11)
    stalks = {n[-1]: p for n, p in load(cache, "shrub_03").items()}
    rosettes = {n[14]: p for n, p in load(cache, "weed_plant_02").items()}
    atlas = Atlas(512)
    cells = [(x, y, 256, 256) for y in (0, 256) for x in (0, 256)]
    for cell, letters in zip(cells[:2], ("ab", "cd")):
        plan = [(c, 90 + 180 * i, 10, 0.03, rng.uniform(0.85, 1)) for i, c in enumerate(letters)] + [(letters[0], 20, 14, 0.05, 0.7)]
        parts = clump(stalks.__getitem__, plan)
        low, high = bounds(parts)
        reach = high[2] / 2
        sprite(atlas, cell, parts, ((high[0] + low[0]) / 2, 0, reach), X, Z, reach * 1.02, reach * 1.02, sat=0.85, tint=(1.3, 1.35, 1.25), grow=1.8)
    for cell, letters in zip(cells[2:], ("ab", "cd")):
        parts = clump(rosettes.__getitem__, [(c, 160 * i, 0, 0.03, 1 - 0.2 * i) for i, c in enumerate(letters)])
        low, high = bounds(parts)
        reach = max(high[0] - low[0], high[1] - low[1]) / 2
        sprite(atlas, cell, parts, (low + high) / 2, X, Y, reach * 1.02, reach * 1.02, tint=(1.5, 1.5, 1.35))
    near = Cards(atlas)
    for i in range(3):
        flat = spin(Z, 40 + i * 120) @ X
        near.puff(flat * 0.1 + Z * (0.05 + 0.03 * i), np.cross(flat, Z), unit(flat * 0.9 + Z * 0.3), 0.19, cells[2 + i % 2], 0.85, bulge=0.3)
    for i in range(5):
        flat = spin(Z, i * 137.5) @ X
        along = unit(Z + flat * 0.12 * i)
        near.puff(flat * 0.03 * i + along * height / 2 * 0.98, np.cross(Z, flat), along, height / 2 * (1 - 0.05 * i), cells[i % 2],
                  [0.6, 0.6, 1, 1], bulge=0)
    return finish_tree(name, near, lambda co: unit(co * (1, 1, 0) * 1.5 + Z * 0.4))


def ivy(cache, name, width, height):
    """a curtain of single leaves scattered on the wall, rendered once and hung on a bumpy sheet"""
    rng = np.random.default_rng(5)
    source = next(p for p in scan(cache, "potted_plant_01", "leaves"))
    label = islands(source)
    names, counts = np.unique(label, return_counts=True)
    single = []
    for i in names[counts > np.median(counts) * 0.6]:
        leaf = source.cut(label == i)
        flat = np.linalg.eigh(np.cov((leaf.co - leaf.co.mean(0)).T))[1]
        # thinnest axis towards the viewer, upper side out
        frame = np.array([flat[:, 2], np.cross(flat[:, 0], flat[:, 2]), flat[:, 0]])
        if (leaf.no @ flat[:, 0]).mean() < 0:
            frame = np.array([-frame[0], frame[1], -frame[2]])
        single.append(leaf.moved(np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]]) @ frame / np.ptp(leaf.co, 0).max(), (0, 0, 0)))
        single[-1].co -= single[-1].co.mean(0)
    columns = np.linspace(-width / 2, width / 2, 24)
    drops = height * np.clip(np.convolve(rng.uniform(0.25, 1.15, 26), [0.2, 0.6, 0.2], "valid"), 0.3, 0.97)
    parts, wood = [], []
    for _ in range(2600):
        x = rng.uniform(-width / 2 + 0.06, width / 2 - 0.06)
        z = -height * rng.random() ** 1.25 * 0.97 - 0.03
        hang = np.interp(x, columns, drops) * min(1, 0.35 + 5 * (width / 2 - abs(x)) / width)
        if -z > hang or rng.random() > np.interp(-z / hang, [0, 0.6, 1], [1, 0.85, 0.45]):
            continue
        turn = spin(Z, rng.normal(0, 28)) @ spin(X, rng.normal(-24, 18)) @ spin(Y, rng.uniform(0, 360)) * rng.uniform(0.07, 0.13)
        parts.append(single[rng.integers(len(single))].moved(turn, (x, -rng.uniform(0.02, 0.12), z)))
    for x, fall in zip(columns, drops):
        steps = np.linspace(0, fall * 0.95, 14)
        sway = np.cumsum(rng.normal(0, 0.025, 14))
        for a, b in zip(range(13), range(1, 14)):
            p, q = np.array((x + sway[a], -0.01, -steps[a])), np.array((x + sway[b], -0.01, -steps[b]))
            wood.append(block((p + q) / 2, (0.008, 0.008, np.linalg.norm(q - p) * 1.1), (0.10, 0.07, 0.045), turn=spin(Y, -math.degrees(math.atan2(q[0] - p[0], p[2] - q[2])))))
    atlas = Atlas(512)
    cell = (0, 0, 512, 512)
    sprite(atlas, cell, merged(parts + wood), (0, 0, -height / 2), X, Z, width / 2, height / 2, sat=0.9, tint=(1.15, 1.2, 1.1), grow=1.6)
    near = Cards(atlas)
    nx, nz = 6, 7
    s, t = np.meshgrid(np.linspace(0, 1, nx + 1), np.linspace(0, 1, nz + 1))
    out = -(0.05 + 0.17 * rng.random(s.shape) * np.clip(t * 2, 0.3, 1))
    out[:, [0, -1]] = -0.03
    out[0] = -0.03
    out[-1] = -0.04
    co = np.stack([(s - 0.5) * width, out, (t - 1) * height], -1).reshape(-1, 3)
    tri = []
    for j in range(nz):
        for i in range(nx):
            a = j * (nx + 1) + i
            window = atlas.rgba[512 - (j + 1) * 512 // nz:512 - j * 512 // nz, i * 512 // nx:(i + 1) * 512 // nx, 3]
            if (window > CUTOFF).mean() > 0.03:
                tri += [(a, a + 1, a + nx + 2), (a, a + nx + 2, a + nx + 1)]
    shade = np.clip(0.62 + (-out.ravel() - 0.03) * 2.6, 0, 1)
    near.add(co, tri, atlas.uv(cell, s.ravel(), t.ravel()), shade)
    # sprays that stand off the wall and break the flat outline
    for i in range(12):
        x, z = (rng.uniform(-0.42, 0.42) * width, -height * rng.uniform(0.04, 0.42))
        u, v, size = rng.uniform(0.2, 0.8), rng.uniform(0.62, 0.86), 0.12
        patch = (int((u - size) * 512), int((1 - v - size) * 512), int(size * 1024), int(size * 1024))
        near.puff(np.array((x, -0.16, z)), spin(Z, rng.uniform(-35, 35)) @ X, unit((0, rng.uniform(-0.1, 0.25), 1)), 0.26, patch, 0.95, bulge=0.3)
    return finish_tree(name, near, lambda co: unit(np.stack([np.sin(co[:, 0] * 9) * 0.3, -np.ones(len(co)), 0.45 + np.sin(co[:, 2] * 8) * 0.25], -1)))


# ---------------------------------------------------------------------------
# rocks and furniture


def block(centre, size, color, region=None, bevel=0.0, turn=None, jitter=None):
    """a board: wood runs along its longest side, region is the (left, bottom, right, top) uv of one plank"""
    mesh = bmesh.new()
    bmesh.ops.create_cube(mesh, size=1.0, matrix=Matrix.Diagonal((*size, 1)))
    if bevel:
        bmesh.ops.bevel(mesh, geom=mesh.edges[:], offset=bevel, segments=2, affect="EDGES", profile=0.5)
    bmesh.ops.triangulate(mesh, faces=mesh.faces)
    long = int(np.argmax(size))
    co, uv, no = [], [], []
    for face in mesh.faces:
        dominant = int(np.argmax(np.abs(face.normal)))
        wide = next(k for k in range(3) if k not in (long, dominant))
        for vert in face.verts:
            p = np.array(vert.co)
            co.append(p)
            no.append(np.array(face.normal))
            uv.append((p[wide] / size[wide] + 0.5, p[long] / size[long] + 0.5))
    mesh.free()
    uv = np.clip(uv, 0, 1)
    if region:
        uv = uv * (region[2] - region[0], region[3] - region[1]) + region[:2]
    part = Part(np.array(co), np.arange(len(co)).reshape(-1, 3), uv, np.array(no), color, name=str(color))
    return part.moved(np.eye(3) if turn is None else turn, centre)


def planks(slug, spans, top, bottom):
    """uv regions of whole planks in a 1k scan texture"""
    return f"{slug}/textures/{slug}_diff_1k.jpg", [(a / 1024, 1 - bottom / 1024, b / 1024, 1 - top / 1024) for a, b in spans]


def crate(cache, name, brace, wood):
    """a 1 m box of boards, the scanned crates are chests. returns the detailed and the light version"""
    rng = np.random.default_rng(zlib.crc32(name.encode()))
    path, regions = wood
    path = f"{cache}/models/{path}"
    fine, light = [], [block((0, 0, 0.5), (0.95, 0.95, 0.95), path)]

    def board(centre, size, turn, bare=False):
        region = regions[rng.integers(len(regions))]
        if rng.random() < 0.5:
            region = (region[2], region[3], region[0], region[1])
        tilt = spin(Y, rng.normal(0, 0.35))
        fine.append(block(turn @ (tilt @ centre) + (0, 0, 0.5), size, path, region, 0.005, turn @ tilt))
        if not bare:
            light.append(block(turn @ centre + (0, 0, 0.5), size, path, turn=turn))

    sides = [spin(Z, 90 * k) for k in range(4)] + [spin(X, 90), spin(X, -90)]
    for index, turn in enumerate(sides):
        for k in range(5):
            board(np.array(((k - 2) * 0.186, -0.462 - rng.uniform(0, 0.006), 0)), (0.18, 0.025, 0.94), turn, bare=True)
        # boards of neighbouring sides butt against each other
        long = 1.0 if index in (0, 2) else 0.94
        for hand in (-1, 1):
            board(np.array((hand * (long / 2 - 0.055), -0.485, 0)), (0.11, 0.03, 1.0 if index < 4 else 0.94), turn)
            board(np.array((0, -0.4849, hand * (0.445 if index < 4 else 0.415))), (long - 0.22, 0.03, 0.11), turn)
        if brace == "cross" and index < 4:
            lean = spin(Y, 45)
            size, centre = (0.1, 0.022, 1.0), np.array((0, -0.482, 0))
            fine.append(block(turn @ centre + (0, 0, 0.5), size, path, regions[index % len(regions)], 0.005, turn @ lean))
            light.append(block(turn @ centre + (0, 0, 0.5), size, path, turn=turn @ lean))
        if brace == "bar" and index < 4:
            board(np.array((0, -0.4849, 0)), (long - 0.22, 0.026, 0.12), turn)
    return merged(fine), merged(light)


def stones(cache, sets, count, across, tall, seed):
    """a flat patch of single stones, half sunk so they lie in the ground. one list of parts each"""
    rng = np.random.default_rng(seed)
    pool = [[p] for slug in sets for p in scan(cache, slug)]
    sizes = np.sort(rng.uniform(0.25, 1, count) ** 2.2)[::-1] * tall * 2.9 + across * 0.03
    placed, out = [], []
    for size in sizes:
        for _ in range(200):
            r, a = across / 2 * rng.random() ** 0.6 - size * 0.3, rng.uniform(0, 2 * math.pi)
            at = np.array((r * math.cos(a), r * math.sin(a)))
            if all(np.linalg.norm(at - b) > (size + s) * 0.46 for b, s in placed):
                break
        else:
            continue
        placed.append((at, size))
        part = pool[rng.integers(len(pool))][0]
        axes = np.linalg.eigh(np.cov((part.co - part.co.mean(0)).T))[1]
        frame = np.array([axes[:, 2], axes[:, 1], np.cross(axes[:, 2], axes[:, 1])])
        part = part.moved(spin(Z, rng.uniform(0, 360)) @ spin(X, rng.uniform(-12, 12)) @ frame * size / np.ptp(part.co @ axes[:, 2]))
        low, high = bounds([part])
        rise = min(tall * rng.uniform(0.75, 1), (high[2] - low[2]) * 0.72)
        part.co = part.co - ((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2] - rise) + (*at, 0)
        out.append([part.cut(part.centres()[:, 2] > -0.004)])
    return out


def solid(cache, name, parts, tris, texture=512, height=None, longest=None, far=0, sharp=50, wall=False, reach=0.03, grade=None,
          pieces=None):
    """scan parts to a baked prop. pieces are lists of parts the light mesh is made of, each decimated alone,
    where that should not simply be all of the scan"""
    pieces = pieces or [parts]
    parts = parts or [p for piece in pieces for p in piece]
    low, high = bounds(parts)
    scale = height / (high[2] - low[2]) if height else longest / (high - low).max() if longest else 1.0
    shift = -scale * np.array(((low[0] + high[0]) / 2, high[1] if wall else (low[1] + high[1]) / 2, low[2]))

    def place(group):
        return [p.moved(np.eye(3) * scale, shift) for p in group]

    parts = place(merged(parts))
    obj = low_object(name, [place(piece) for piece in pieces], tris, sharp)
    size = ((high - low) * scale).max()
    scanned = scan_object(parts)
    color, normal = bake(scanned, obj, texture, texture, size * reach, 0.5)
    drop(scanned)
    color[..., :3] = graded(color[..., :3], **(grade or {}))
    # what no ray hit is flat
    normal[..., :3] = np.where(normal[..., 3:] > 0, normal[..., :3], (0.5, 0.5, 1))
    mat = game_material(f"prop_{name}", write_webp(temp(f"{name}.webp"), to_srgb(spread_any(color)), 86),
                        write_webp(temp(f"{name}_n.webp"), normal[..., :3], 86), 0.85)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    obj.name = obj.data.name = name
    if not far:
        return [obj]
    small = obj.copy()
    small.data = obj.data.copy()
    small.name = small.data.name = f"{name}_far"
    bpy.context.scene.collection.objects.link(small)
    decimate(small, far)
    return [obj, small]


def barrel(cache, name, tris):
    """the lid is a sunk disc, its single boards do not survive decimation"""
    nodes = load(cache, "wine_barrel_01")
    lid = next(parts for node, parts in nodes.items() if "lid" in node.lower())
    low, high = bounds(lid)
    turn = np.arange(14) / 14 * 2 * math.pi
    middle, radius = (low + high) / 2, (high[0] - low[0]) / 2
    disc = np.stack([middle[0] + radius * np.cos(turn), middle[1] + radius * np.sin(turn), 0 * turn + high[2]], -1)
    tri = np.stack([0 * turn[2:], np.arange(1, 13), np.arange(2, 14)], -1).astype(np.int32)
    top = lid[0].like(disc, tri, np.zeros((14, 2)), np.tile(Z, (14, 1)))
    body = [p for parts in nodes.values() if parts is not lid for p in parts]
    return solid(cache, name, body + lid, tris, height=0.95, pieces=[body, [top]], grade=dict(tint=(1.2, 1.2, 1.2)))


def lantern(cache, name, tris):
    """the wooden lantern on an iron bracket. a pale amber block stands for the glass"""
    parts = scan(cache, "wooden_lantern_01")
    low, high = bounds(parts)
    move = np.array((0, -0.25, 0.56)) - ((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2])
    lamp = [p.moved(np.eye(3), move) for p in parts if not p.name.endswith("glass")]
    low, high = bounds([p.moved(np.eye(3), move) for p in parts if p.name.endswith("glass")])
    glass = [block((low + high) / 2, (high - low) * (0.94, 0.94, 1), (0.62, 0.42, 0.17))]
    iron = f"{cache}/models/large_iron_gate/textures/large_iron_gate_diff_1k.jpg"
    bars = [((0, -0.009, 0.5), (0.075, 0.018, 0.34), 0), ((0, -0.15, 0.6), (0.022, 0.29, 0.022), 0),
            ((0, -0.105, 0.5), (0.016, 0.27, 0.016), 45), ((0, -0.25, 0.575), (0.014, 0.014, 0.05), 0)]
    bracket = [block(np.array(at), size, iron, (0.1, 0.1, 0.2, 0.6), 0.003, spin(X, lean)) for at, size, lean in bars]
    return solid(cache, name, lamp + glass + bracket, tris, wall=True, reach=0.012, sharp=40,
                 pieces=[lamp, glass, [block(np.array(at), size, iron, turn=spin(X, lean)) for at, size, lean in bars]])


def planter(cache, name, tris):
    """the scanned box is empty, soil from a flower pot fills it"""
    wood = scan(cache, "planter_box_01")
    low, high = bounds(wood)
    inner = (high - low) * (0.9, 0.8, 0)
    soil = next(p for p in scan(cache, "potted_plant_02", "dirt"))
    start, end = bounds([soil])
    beds = []
    for hand in (-1, 1):
        m = np.diag([inner[0] / 2 * hand / (end[0] - start[0]), inner[1] / (end[1] - start[1]), 1.0])
        beds.append(soil.moved(m, ((low[0] + high[0]) / 2 + hand * inner[0] / 4, (low[1] + high[1]) / 2, high[2] - 0.05) - m @ ((start + end) / 2)))
    middle = (low + high) / 2
    flat = block((middle[0], middle[1], high[2] - 0.05), (inner[0], inner[1], 0.02), (0, 0, 0))
    return solid(cache, name, wood + beds, tris, pieces=[wood, [flat]], sharp=40, grade=dict(tint=(1.2, 1.2, 1.2)))


# ---------------------------------------------------------------------------
# the props. (near triangles, far triangles or 0, builder, options)

GREY_WOOD = planks("planter_box_01", ((468, 518), (532, 581), (592, 644), (654, 705), (717, 769)), 668, 1010)
RED_WOOD = planks("wooden_crate_01", ((13, 112), (119, 224), (230, 335), (366, 462), (471, 574), (582, 682)), 660, 1008)
LIMESTONE = dict(sat=0.45, tint=(1.35, 1.33, 1.3))
OLIVE = dict(sat=0.65, tint=(1.75, 1.78, 1.85))
TREE_CELLS = dict(sprites=6, cell=256, wood_cell=(512, 256, 512, 256),
                  pictures=((0, 512, 512, 512), (512, 512, 512, 512)))


def rock(slug, tris=1200, texture=1024, far=0, nodes=(), **options):
    return tris, far, [slug], lambda cache, name: solid(cache, name, scan(cache, slug, *nodes), tris, texture, far=far, sharp=70, **options)


def thing(slug, tris, nodes=(), **options):
    return tris, 0, [slug], lambda cache, name: solid(cache, name, scan(cache, slug, *nodes), tris, **options)


def patch(slugs, tris, count, across, tall, seed, **options):
    return tris, 0, slugs, lambda cache, name: solid(cache, name, None, tris, pieces=stones(cache, slugs, count, across, tall, seed),
                                                     sharp=80, reach=0.012, **options)


def box(slug, tris, *how, **options):
    def build(cache, name):
        fine, light = crate(cache, name, *how)
        return solid(cache, name, fine, tris, pieces=[light], reach=0.02, sharp=30, **options)
    return tris, 0, [slug], build


def tree(slug, tris, size, clusters, wood, wood_tris, **options):
    return tris, 60, [slug], lambda cache, name: leafy(cache, name, scan(cache, slug), size, clusters, wood=wood, wood_tris=wood_tris,
                                                       sink=0.2, **TREE_CELLS, **options)


def plant(slug, tris, build, *how, **options):
    slugs = slug.split()
    far = options.pop("far", 0)
    return tris, far, slugs, lambda cache, name: build(cache, name, *how, **options)


PROPS = {
    "fir_a": plant("fir_sapling_medium fir_tree_01", 500, lambda c, n: fir(c, n, 22, 3.3, 2.2, 66, 30, (0.85, 1.1, 1.25)), far=24),
    "fir_b": plant("fir_sapling_medium fir_tree_01", 500, lambda c, n: fir(c, n, 17, 2.9, 1.2, 62, 24, (0.95, 1.2, 1.25)), far=24),
    "cypress": plant("fir_sapling_medium fir_tree_01", 450, lambda c, n: cypress(c, n, 12, 1.05, 64), far=24),
    "olive_a": tree("island_tree_01", 1100, 5.6, 78, "island_tree_01", 300, grade=OLIVE),
    "olive_b": tree("island_tree_02", 1100, 5.0, 74, "island_tree_02", 300, grade=OLIVE),
    "pine_umbrella": tree("tree_small_02", 1100, 11, 80, "tree_small_02_trunk", 260, squash=(1.15, 1.15, 1), spread_out=1.15,
                          stretch=((0, 3.4, 11), (0, 6.4, 11)), grade=dict(tint=(1.35, 1.3, 1.1))),
    "shrub_a": plant("searsia_lucida", 200, bush, "searsia_lucida", [("a", 0, 0, 0, 1), ("b", 100, 18, 0.2, 0.8), ("c", 230, 20, 0.2, 0.75)],
                     1.8, 24, grade=dict(tint=(1.3, 1.3, 1.2))),
    "shrub_b": plant("othonna_cerarioides", 200, bush, "othonna_cerarioides",
                     [("a", 0, 0, 0, 0.8), ("b", 60, 14, 0.12, 0.8), ("b", 180, 16, 0.14, 0.8), ("a", 300, 14, 0.12, 0.7)], 1.2, 24,
                     grade=dict(tint=(1.4, 1.35, 1.15))),
    "shrub_c": plant("wild_rooibos_bush", 200, bush, "wild_rooibos_bush",
                     [("a", 0, 0, 0, 1), ("b", 80, 22, 0.15, 0.9), ("a", 200, 28, 0.2, 0.8), ("b", 310, 26, 0.15, 0.9)], 1.0, 24,
                     grade=dict(tint=(1.35, 1.65, 1.2))),
    "grass_tuft": plant("grass_medium_01", 50, grass, 0.42),
    "weed_tuft": plant("shrub_03 weed_plant_02", 50, weed, 0.42),
    "ivy_wall": plant("potted_plant_01", 150, ivy, 2.5, 3.0),
    "boulder_a": rock("namaqualand_boulder_05", far=200, longest=2.4, grade=LIMESTONE),
    "boulder_b": rock("boulder_01", far=200, height=2.2, grade=LIMESTONE),
    "boulder_c": rock("namaqualand_boulder_03", far=200, height=3.0, grade=LIMESTONE),
    "rocks_moss_a": plant("rock_moss_set_01", 900, lambda c, n: solid(c, n, scan(c, "rock_moss_set_01", "rock01"), 900, longest=1.6,
                                                                      grade=dict(sat=0.6, tint=(1.1, 1.15, 1.15)))),
    "rocks_moss_b": plant("rock_moss_set_02", 900, lambda c, n: solid(c, n, scan(c, "rock_moss_set_02", "rock08"), 900, longest=1.6)),
    "cliff_a": rock("namaqualand_cliff_02", 2500, longest=20, grade=LIMESTONE),
    "cliff_b": rock("mountainside", 2500, longest=20, grade=LIMESTONE),
    "rubble_a": patch(["namaqualand_rocks_01", "namaqualand_stones_01"], 300, 22, 1.5, 0.12, 3, grade=LIMESTONE),
    "rubble_b": patch(["namaqualand_stones_01", "namaqualand_rocks_01"], 300, 30, 1.6, 0.10, 8, grade=LIMESTONE),
    "stones_small": patch(["namaqualand_stones_01"], 150, 16, 0.6, 0.04, 4, grade=LIMESTONE),
    "barrel": plant("wine_barrel_01", 600, barrel, 600),
    "crate_a": box("planter_box_01", 400, "cross", GREY_WOOD, grade=dict(tint=(1.6, 1.6, 1.6))),
    "crate_b": box("wooden_crate_01", 400, "bar", RED_WOOD, grade=dict(tint=(1.2, 1.2, 1.2))),
    "castle_door": thing("large_castle_door", 900, texture=1024, wall=True, grade=dict(tint=(1.6, 1.6, 1.6))),
    "iron_gate": thing("large_iron_gate", 1800, wall=True, reach=0.008),
    "planter_box": plant("planter_box_01 potted_plant_02", 500, planter, 500),
    "pot_clay": thing("planter_pot_clay", 300, height=0.45),
    "vase": thing("antique_ceramic_vase_01", 400),
    "potted_plant": plant("potted_plant_01", 600, lambda c, n: leafy(c, n, scan(c, "potted_plant_01"), 1.25, 40, sprites=8, cell=128,
                                                                      atlas_size=512, wood="potted_plant_01_pot", wood_tris=270,
                                                                      wood_cell=(0, 256, 512, 256))),
    "statue": thing("gothic_statue", 1500, grade=dict(sat=0.3, tint=(0.95, 0.92, 0.86))),
    "lantern_wall": plant("wooden_lantern_01 large_iron_gate", 500, lantern, 500),
    "bench": thing("painted_wooden_bench", 500),
}


def read_glb(path):
    with open(path, "rb") as handle:
        data = handle.read()
    return json.loads(data[20:20 + int.from_bytes(data[12:16], "little")])


def describe(name):
    """what props.json says about a glb, after checking it against what the map builders rely on"""
    near, far, sources, _ = PROPS[name]
    gltf = read_glb(os.path.join(OUT, f"{name}.glb"))
    names = [name] + ([f"{name}_far"] if far else [])
    assert sorted(node["name"] for node in gltf["nodes"]) == names, name
    assert not any(key in node for node in gltf["nodes"] for key in ("translation", "rotation", "scale", "matrix")), name
    assert len(gltf["materials"]) == 1, name
    material = gltf["materials"][0]
    foliage = material["name"] == f"leaf_{name}"
    assert foliage or material["name"] == f"prop_{name}", name
    assert (material.get("alphaMode") == "MASK" and material["doubleSided"] and abs(material["alphaCutoff"] - CUTOFF) < 1e-3) if foliage \
        else material.get("alphaMode", "OPAQUE") == "OPAQUE" and "normalTexture" in material, name
    assert all(image["mimeType"] == "image/webp" for image in gltf["images"]) and len(gltf["images"]) == (1 if foliage else 2), name
    entry, wanted = {"size": None, "tris": {}, "sources": sources}, {"POSITION", "NORMAL", "TEXCOORD_0"} | ({"COLOR_0"} if foliage else set())
    for node in gltf["nodes"]:
        prims = gltf["meshes"][node["mesh"]]["primitives"]
        assert len(prims) == 1 and set(prims[0]["attributes"]) == wanted, name
        lod = "far" if node["name"] != name else "near"
        entry["tris"][lod] = gltf["accessors"][prims[0]["indices"]]["count"] // 3
        assert entry["tris"][lod] <= (far if lod == "far" else near), f"{name} {lod} has {entry['tris'][lod]} triangles"
        if lod == "near":
            box = gltf["accessors"][prims[0]["attributes"]["POSITION"]]
            x, y, z = (round(b - a, 3) for a, b in zip(box["min"], box["max"]))
            entry["size"] = [x, z, y]
    return entry


def main(cache, names):
    unknown = set(names) - set(PROPS)
    if unknown:
        sys.exit(f"no such prop: {' '.join(sorted(unknown))}")
    os.makedirs(OUT, exist_ok=True)
    for name in names or PROPS:
        reset_scene()
        path = os.path.join(OUT, f"{name}.glb")
        export_glb(path, PROPS[name][3](cache, name), apply_modifiers=False, extras=False)
        print(name, describe(name), os.path.getsize(path) // 1024, "kB")
    listing = {name: describe(name) for name in PROPS if os.path.exists(os.path.join(OUT, f"{name}.glb"))}
    with open(os.path.join(OUT, "props.json"), "w", encoding="utf8", newline="\n") as handle:
        handle.write("{\n" + ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in listing.items()) + "\n}\n")


if __name__ == "__main__":
    args = script_args()
    if not args:
        sys.exit(__doc__)
    main(args[0], args[1:])
