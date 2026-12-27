"""light at points in the air: irradiance probes for the things that move and a tint for every
placed prop. a point is a tiny ball the rays can't see, baked like any other surface; the light
on its twenty faces is what the harmonics are fitted to. see src/world/sh9Probes.ts for the file."""
import math
import struct

import bpy
import bmesh
import numpy as np

import maplib as M

MAGIC = 0x31505357
BAND_RANGE = 1.5
MAX_BYTES = 200_000
BALL_RADIUS = 0.04
BALL = "probe_ball"


def grid(origin, steps, counts):
    """an oriented box of probes in blender space, index i fastest, then j, then k"""
    return {"origin": np.array(origin, float), "steps": np.array(steps, float), "counts": tuple(counts)}


def grid_points(volume):
    ni, nj, nk = volume["counts"]
    k, j, i = np.meshgrid(np.arange(nk), np.arange(nj), np.arange(ni), indexing="ij")
    cells = np.stack([i.ravel(), j.ravel(), k.ravel()], -1).astype(float)
    return volume["origin"] + cells @ volume["steps"]


def bake_points(points, samples):
    """light on a ball at each point: (normals, light without the sun per face, share of the sun
    that arrives, usable), light in the units of the lightmaps (irradiance over pi)"""
    points = np.asarray(points, float)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=BALL_RADIUS)
    ball = np.array([v.co[:] for v in bm.verts])
    tris = np.array([[v.index for v in f.verts] for f in bm.faces])
    normals = np.array([f.normal[:] for f in bm.faces])
    bm.free()
    verts = (points[:, None] + ball[None]).reshape(-1, 3)
    faces = (np.arange(len(points))[:, None, None] * len(ball) + tris[None]).reshape(-1, 3)
    me = bpy.data.meshes.new(BALL)
    me.from_pydata(verts.tolist(), [], faces.tolist())
    me.uv_layers.new(name="Lightmap")
    mat = bpy.data.materials.new(BALL)
    mat.use_nodes = True
    me.materials.append(mat)
    ob = bpy.data.objects.new(BALL, me)
    for ray in ("diffuse", "glossy", "transmission", "volume_scatter", "shadow"):
        setattr(ob, f"visible_{ray}", False)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.scene.cycles.samples = samples
    size, texels = M._vertex_light_uvs([ob])
    full, indirect, visibility, _ = M._bake_light([ob], size)
    x, y = texels[0][:, 0], texels[0][:, 1]
    shape = (len(points), len(tris), 3)
    total = full[y, x].max(1).reshape(shape).mean((1, 2))
    light = indirect[y, x].reshape(*shape, 3).mean(2)
    sun = np.array(sun_direction())
    facing = normals @ sun > 0.55
    seen = visibility[y, x].reshape(shape).mean(2)[:, facing].mean(1)
    bpy.data.objects.remove(ob, do_unlink=True)
    # a ball inside a wall gets nothing at all
    return normals, light, seen, total > max(0.004, 0.02 * float(np.median(total)))


def sun_direction():
    sun = next(o for o in bpy.context.scene.objects if o.type == "LIGHT" and o.data.type == "SUN")
    return sun.matrix_world.to_quaternion() @ M.Vector((0.0, 0.0, 1.0))


def _basis(normals):
    """the nine harmonics in three.js axes and order"""
    x, y, z = normals[:, 0], normals[:, 2], -normals[:, 1]
    return np.stack([np.full(len(x), 0.282095), 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z,
                     0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)], -1)


def write_probes(path, volumes, samples):
    points = np.concatenate([grid_points(v) for v in volumes])
    n = len(points)
    if 12 + 56 * len(volumes) + 32 * n > MAX_BYTES:
        raise ValueError(f"{n} probes don't fit into {MAX_BYTES} bytes")
    normals, light, seen, usable = bake_points(points, samples)
    fit = np.linalg.pinv(_basis(normals))
    coefficients = np.einsum("bf,pfc->pbc", fit, light * math.pi)
    base = np.maximum(coefficients[:, :1], 1e-5)
    bands = np.clip(np.round(coefficients[:, 1:] / base / BAND_RANGE * 127), -127, 127)
    out = bytearray(struct.pack("<3I", MAGIC, len(volumes), n))
    for v in volumes:
        flat = [*M.to_three(v["origin"], 4)]
        for step in v["steps"]:
            flat += M.to_three(step, 4)
        out += struct.pack("<12f4H", *flat, *v["counts"], 0)
    out += base[:, 0].astype("<f2").tobytes()
    out += np.round(np.clip(seen, 0, 1) * 255).astype(np.uint8).tobytes()
    out += np.where(usable, 255, 0).astype(np.uint8).tobytes()
    out += bands.astype(np.int8).tobytes()
    with open(path, "wb") as fh:
        fh.write(out)
    print(f"[maps] probes: {n} in {len(volumes)} grids, {int((~usable).sum())} inside walls, {len(out)} bytes")
    return {"count": n, "volumes": len(volumes), "buried": int((~usable).sum()), "bytes": len(out)}


def instance_light(points, scale, samples):
    """what each prop is lit by: square root of the light over the lightmap's scale and the sun's
    share, the encoding of the vertex light. a buried point takes the median of the others"""
    _, light, seen, usable = bake_points(points, samples)
    value = np.concatenate([np.sqrt(np.clip(light.mean(1) / scale, 0, 1)), np.clip(seen, 0, 1)[:, None]], 1)
    if usable.any():
        value[~usable] = np.median(value[usable], axis=0)
    return value
