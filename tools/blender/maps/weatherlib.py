"""what years outdoors do to masonry, baked over the lightmap's uvs.

a tiling texture is the same stone everywhere. this layer is not: broad drifts of tone, grime where
faces meet, damp and moss rising from the ground, water stains under ledges, sun bleached tops. the
game multiplies the albedo with it. `wear` of a material (see set_wear) turns it down, 0 is none."""
import os

import bpy
import numpy as np

import maplib as M

# srgb(factor / RANGE) is what the texture holds
RANGE = 2.0
GROUP = "weather"


def set_wear(**wear):
    for name, value in wear.items():
        M.MATS[name].wear = value


def _noise(nt, position, scale, detail=4.0, stretch=None):
    if stretch is not None:
        position = M._vmath(nt, "MULTIPLY", position, stretch)
    n = nt.nodes.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = detail
    n.inputs["Roughness"].default_value = 0.6
    nt.links.new(position, n.inputs["Vector"])
    return n.outputs["Fac"], n.outputs["Color"]


def _ramp(nt, value, e0, e1):
    n = nt.nodes.new("ShaderNodeMapRange")
    n.interpolation_type = "SMOOTHSTEP"
    nt.links.new(value, n.inputs["Value"])
    n.inputs["From Min"].default_value = e0
    n.inputs["From Max"].default_value = e1
    return n.outputs["Result"]


def _occlusion(nt, distance, normal=None):
    """0 in the open, 1 closed in"""
    n = nt.nodes.new("ShaderNodeAmbientOcclusion")
    n.samples = 8
    n.inputs["Distance"].default_value = distance
    if normal is not None:
        nt.links.new(normal, n.inputs["Normal"])
    return M._math(nt, "SUBTRACT", 1.0, n.outputs["AO"])


def _group():
    nt = bpy.data.node_groups.new(GROUP, "ShaderNodeTree")
    nt.interface.new_socket("Wear", in_out="INPUT", socket_type="NodeSocketFloat")
    nt.interface.new_socket("Color", in_out="OUTPUT", socket_type="NodeSocketColor")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    at, normal = geo.outputs["Position"], geo.outputs["Normal"]
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(normal, sep.inputs[0])
    nz = sep.outputs["Z"]
    top = _ramp(nt, nz, 0.5, 0.85)
    wall = _ramp(nt, M._math(nt, "ABSOLUTE", nz), 0.7, 0.3)
    mul = lambda a, b: M._math(nt, "MULTIPLY", a, b)

    def tint(color, by, amount):
        """multiplies with `by` where amount is 1"""
        return M._vmath(nt, "MULTIPLY", color, M._mix_rgb(nt, (1.0, 1.0, 1.0), by, amount))

    large, _ = _noise(nt, at, 0.11, 3.0)
    warm, _ = _noise(nt, at, 0.19, 2.0, (1.0, 1.0, 1.7))
    patch, _ = _noise(nt, at, 0.62, 5.0)
    fine, _ = _noise(nt, at, 2.6, 5.0)
    color = M._mix_rgb(nt, (0.79, 0.77, 0.75), (1.17, 1.15, 1.12), _ramp(nt, large, 0.3, 0.7))
    color = tint(color, (1.07, 0.96, 0.83), _ramp(nt, warm, 0.45, 0.7))
    color = tint(color, (0.88, 0.96, 1.03), _ramp(nt, warm, 0.48, 0.28))
    color = tint(color, (0.80, 0.79, 0.77), _ramp(nt, patch, 0.52, 0.72))
    color = tint(color, (1.12, 1.11, 1.09), _ramp(nt, patch, 0.46, 0.3))

    # grime in the corners, a wide faint one and a tight dark one
    near = _occlusion(nt, 0.35)
    wide = _occlusion(nt, 1.8)
    rough = M._math(nt, "ADD", 0.55, mul(fine, 0.9))
    color = tint(color, (0.42, 0.37, 0.31), M._math(nt, "MINIMUM", mul(mul(_ramp(nt, near, 0.12, 0.62), rough), 0.85), 1.0))
    color = tint(color, (0.62, 0.56, 0.46), mul(mul(_ramp(nt, wide, 0.12, 0.6), rough), mul(top, 0.7)))

    # damp climbs the foot of a wall, moss follows where noise lets it
    down = _occlusion(nt, 1.5, M._vmath(nt, "NORMALIZE", M._vmath(nt, "ADD", normal, (0.0, 0.0, -1.0))))
    foot = mul(_ramp(nt, M._math(nt, "ADD", down, mul(M._math(nt, "SUBTRACT", patch, 0.5), 0.7)), 0.3, 0.62), wall)
    color = tint(color, (0.55, 0.53, 0.45), mul(foot, 0.8))
    moss = mul(_ramp(nt, fine, 0.5, 0.64), _ramp(nt, patch, 0.47, 0.6))
    corner = mul(_ramp(nt, wide, 0.25, 0.6), top)
    color = tint(color, (0.42, 0.52, 0.22), mul(moss, M._math(nt, "MINIMUM", M._math(nt, "ADD", mul(foot, 0.9), corner), 1.0)))

    # water runs off a ledge and leaves its dirt below it
    above = _occlusion(nt, 2.4, M._vmath(nt, "NORMALIZE", M._vmath(nt, "ADD", normal, (0.0, 0.0, 1.0))))
    run, _ = _noise(nt, at, 2.2, 4.0, (1.0, 1.0, 0.07))
    streak = mul(mul(_ramp(nt, run, 0.47, 0.66), wall), M._math(nt, "ADD", 0.22, mul(_ramp(nt, above, 0.12, 0.5), 0.6)))
    color = tint(color, (0.50, 0.45, 0.39), streak)

    color = tint(color, (1.09, 1.07, 1.03), mul(top, _ramp(nt, wide, 0.3, 0.05)))
    inp = nt.nodes.new("NodeGroupInput")
    out = nt.nodes.new("NodeGroupOutput")
    done = M._mix_rgb(nt, (1.0, 1.0, 1.0), color, inp.outputs["Wear"])
    scaled = M._vmath(nt, "SCALE", done)
    scaled.node.inputs["Scale"].default_value = 1.0 / RANGE
    nt.links.new(scaled, out.inputs["Color"])
    return nt


def bake(objects, size, samples, folder):
    group = _group()
    restore = []
    img = bpy.data.images.new("weather_raw", size, size, float_buffer=True, alpha=True)
    for mat in {ob.data.materials[0] for ob in objects}:
        nt = mat.node_tree
        out = next(n for n in nt.nodes if n.bl_idname == "ShaderNodeOutputMaterial")
        shown = out.inputs["Surface"].links[0].from_socket
        layer = nt.nodes.new("ShaderNodeGroup")
        layer.node_tree = group
        layer.inputs["Wear"].default_value = getattr(M.MATS[mat.name], "wear", 1.0)
        glow = nt.nodes.new("ShaderNodeEmission")
        uv = nt.nodes.new("ShaderNodeUVMap")
        uv.uv_map = "Lightmap"
        target = nt.nodes.new("ShaderNodeTexImage")
        target.image = img
        nt.links.new(uv.outputs["UV"], target.inputs["Vector"])
        nt.links.new(layer.outputs["Color"], glow.inputs["Color"])
        nt.links.new(glow.outputs[0], out.inputs["Surface"])
        nt.nodes.active = target
        restore.append((nt, shown, out, (layer, glow, uv, target)))
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.context.scene.cycles.samples = samples
    px = M._bake_into(img, "EMIT")
    for nt, shown, out, added in restore:
        nt.links.new(shown, out.inputs["Surface"])
        for n in added:
            nt.nodes.remove(n)
    mask = px[..., 3] > 0.5
    rgb = M._clean(px[..., :3], mask, folder)
    # free texels hold the neutral value, a mip that reaches them stays harmless
    rgb[rgb.max(2) < 0.004] = 1.0 / RANGE
    path, _ = M.encode_lightmap(rgb, mask, folder, scale=1.0, name="weather")
    print(f"[maps] weather: mean {np.round(rgb[mask].mean(0) * RANGE, 3)}, darkest 5% {np.percentile(rgb[mask].mean(1), 5) * RANGE:.2f}")
    return path


def flat(folder):
    M.encode_lightmap(np.full((8, 8, 3), 1.0 / RANGE, np.float32), np.ones((8, 8), bool), folder, scale=1.0, name="weather")
    return os.path.join(folder, "weather.png")
