"""
Sky Chain Parkour v11 — Pure Procedural Blender 4.2+ Cycles GPU Seamless PBR Texture Baker
ZERO AI models, ZERO SDXL/FLUX, ZERO external images.
Generates 7 mathematically 100% seamless (4D-torus periodic + integer-grid ashlar) PBR suites
in the unified Zelda: Tears of the Kingdom × Ghibli × Eastern Celestial Stone Ruins palette.
"""

import json
import math
import os
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from PIL import Image

OUT_DIR = Path(os.environ.get("V11_TEX_OUT", "/content/v11_build/textures"))
TEX_SIZE = int(os.environ.get("V11_TEX_SIZE", "512"))


def enable_cycles_gpu():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    prefs = bpy.context.preferences.addons["cycles"].preferences
    order = ("CUDA", "OPTIX") if os.environ.get("V11_PREFER_CUDA") == "1" else ("OPTIX", "CUDA")
    for backend in order:
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == backend]
            if gpus:
                for d in prefs.devices:
                    d.use = (d.type == backend)
                scene.cycles.device = "GPU"
                print(f"[v11_tex] Cycles GPU active: {backend} ({gpus[0].name})")
                return backend
        except Exception as exc:
            print(f"[v11_tex] {backend} skipped: {exc}")
    scene.cycles.device = "CPU"
    print("[v11_tex] Fallback to Cycles CPU")
    return "CPU"


def srgb_to_linear(hex_str: str):
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    def c(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b), 1.0)


def linear_to_srgb_arr(arr: np.ndarray) -> np.ndarray:
    a = np.clip(arr, 0.0, 1.0)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1.0 / 2.4) - 0.055)


def make_torus_4d_coords(nt, uv_out, freq: float, x_offset: float = 0.0, y_offset: float = 0.0):
    """Maps 2D UV (0..1) onto a 4D Clifford torus so 4D Noise/Voronoi tiles 100% seamlessly."""
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(uv_out, sep.inputs["Vector"])

    two_pi = 2.0 * math.pi
    rad = freq / two_pi

    def trig(inp, op, offset):
        mul = nt.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = two_pi
        nt.links.new(inp, mul.inputs[0])

        tr = nt.nodes.new("ShaderNodeMath")
        tr.operation = op
        nt.links.new(mul.outputs[0], tr.inputs[0])

        sc = nt.nodes.new("ShaderNodeMath")
        sc.operation = "MULTIPLY_ADD"
        sc.inputs[1].default_value = rad
        sc.inputs[2].default_value = offset
        nt.links.new(tr.outputs[0], sc.inputs[0])
        return sc.outputs[0]

    cx = trig(sep.outputs["X"], "COSINE", x_offset)
    sx = trig(sep.outputs["X"], "SINE", x_offset * 0.7)
    cy = trig(sep.outputs["Y"], "COSINE", y_offset)
    sy = trig(sep.outputs["Y"], "SINE", y_offset * 0.7)

    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(cx, comb.inputs["X"])
    nt.links.new(sx, comb.inputs["Y"])
    nt.links.new(cy, comb.inputs["Z"])
    return comb.outputs["Vector"], sy


def add_4d_noise(nt, uv_out, freq: float, detail=6.0, roughness=0.55, offset=0.0, distortion=0.0):
    vec, w = make_torus_4d_coords(nt, uv_out, freq, offset, offset * 1.37)
    n = nt.nodes.new("ShaderNodeTexNoise")
    n.noise_dimensions = "4D"
    n.inputs["Scale"].default_value = 1.0
    n.inputs["Detail"].default_value = detail
    n.inputs["Roughness"].default_value = roughness
    n.inputs["Distortion"].default_value = distortion
    nt.links.new(vec, n.inputs["Vector"])
    nt.links.new(w, n.inputs["W"])
    return n.outputs["Fac"]


def add_4d_voronoi(nt, uv_out, freq: float, feature="F1", offset=0.0):
    vec, w = make_torus_4d_coords(nt, uv_out, freq, offset, offset * 1.91)
    v = nt.nodes.new("ShaderNodeTexVoronoi")
    v.voronoi_dimensions = "4D"
    v.feature = feature
    v.inputs["Scale"].default_value = 1.0
    nt.links.new(vec, v.inputs["Vector"])
    nt.links.new(w, v.inputs["W"])
    return v


def mix_rgba(nt, fac_sock, col_a, col_b):
    m = nt.nodes.new("ShaderNodeMix")
    m.data_type = "RGBA"
    if isinstance(fac_sock, (int, float)):
        m.inputs[0].default_value = float(fac_sock)
    else:
        nt.links.new(fac_sock, m.inputs[0])
    if isinstance(col_a, str):
        m.inputs[6].default_value = srgb_to_linear(col_a)
    else:
        nt.links.new(col_a, m.inputs[6])
    if isinstance(col_b, str):
        m.inputs[7].default_value = srgb_to_linear(col_b)
    else:
        nt.links.new(col_b, m.inputs[7])
    return m.outputs[2]


def mix_float(nt, fac_sock, a, b):
    m = nt.nodes.new("ShaderNodeMix")
    m.data_type = "FLOAT"
    if isinstance(fac_sock, (int, float)):
        m.inputs[0].default_value = float(fac_sock)
    else:
        nt.links.new(fac_sock, m.inputs[0])
    if isinstance(a, (int, float)):
        m.inputs[2].default_value = float(a)
    else:
        nt.links.new(a, m.inputs[2])
    if isinstance(b, (int, float)):
        m.inputs[3].default_value = float(b)
    else:
        nt.links.new(b, m.inputs[3])
    return m.outputs[0]


def ramp_scalar(nt, inp, stops):
    r = nt.nodes.new("ShaderNodeValToRGB")
    cr = r.color_ramp
    while len(cr.elements) > 2:
        cr.elements.remove(cr.elements[-1])
    cr.elements[0].position = stops[0][0]
    cr.elements[0].color = (stops[0][1], stops[0][1], stops[0][1], 1.0)
    cr.elements[1].position = stops[-1][0]
    cr.elements[1].color = (stops[-1][1], stops[-1][1], stops[-1][1], 1.0)
    for pos, val in stops[1:-1]:
        e = cr.elements.new(pos)
        e.color = (val, val, val, 1.0)
    nt.links.new(inp, r.inputs["Fac"])
    return r.outputs["Color"]


def math_op(nt, op, a, b=None, c=None):
    m = nt.nodes.new("ShaderNodeMath")
    m.operation = op
    if isinstance(a, (int, float)):
        m.inputs[0].default_value = float(a)
    else:
        nt.links.new(a, m.inputs[0])
    if b is not None:
        if isinstance(b, (int, float)):
            m.inputs[1].default_value = float(b)
        else:
            nt.links.new(b, m.inputs[1])
    if c is not None:
        if isinstance(c, (int, float)):
            m.inputs[2].default_value = float(c)
        else:
            nt.links.new(c, m.inputs[2])
    return m.outputs[0]


def add_seamless_brick(nt, uv_out, cols: int, rows: int, mortar_size: float, mortar_smooth: float, offset_val=0.5):
    """Integer-frequency brick grid guaranteed to tile cleanly on UV [0, 1]^2."""
    # Scale UV so Brick Texture (default width=0.5, height=0.25) aligns to exact integer rows/cols
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (cols * 0.5, rows * 0.25, 1.0)
    nt.links.new(uv_out, mapping.inputs["Vector"])

    br = nt.nodes.new("ShaderNodeTexBrick")
    br.offset = offset_val
    br.offset_frequency = 2
    br.squash = 1.0
    br.squash_frequency = 2
    br.inputs["Scale"].default_value = 1.0
    br.inputs["Mortar Size"].default_value = mortar_size
    br.inputs["Mortar Smooth"].default_value = mortar_smooth
    br.inputs["Bias"].default_value = 0.0
    br.inputs["Brick Width"].default_value = 0.5
    br.inputs["Row Height"].default_value = 0.25
    br.inputs["Color1"].default_value = (0.35, 0.35, 0.35, 1.0)
    br.inputs["Color2"].default_value = (0.85, 0.85, 0.85, 1.0)
    br.inputs["Mortar"].default_value = (0.0, 0.0, 0.0, 1.0)
    nt.links.new(mapping.outputs["Vector"], br.inputs["Vector"])
    return br


def bake_socket_to_array(plane, mat, emit_node, sock, size: int, is_color: bool) -> np.ndarray:
    nt = mat.node_tree
    for link in list(emit_node.inputs["Color"].links):
        nt.links.remove(link)
    nt.links.new(sock, emit_node.inputs["Color"])

    img = bpy.data.images.new(
        "TmpBake", width=size, height=size, alpha=False, float_buffer=True
    )
    img.colorspace_settings.name = "Non-Color"
    tex_node = None
    for n in nt.nodes:
        if n.type == "TEX_IMAGE" and n.name == "__BAKE_TARGET__":
            tex_node = n
            break
    if tex_node is None:
        tex_node = nt.nodes.new("ShaderNodeTexImage")
        tex_node.name = "__BAKE_TARGET__"
    tex_node.image = img
    nt.nodes.active = tex_node

    bpy.ops.object.select_all(action="DESELECT")
    plane.select_set(True)
    bpy.context.view_layer.objects.active = plane
    bpy.ops.object.bake(type="EMIT", margin=0)

    px = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    arr = px.reshape((size, size, 4))[:, :, :3].copy()
    # Flip Y so image top matches UV v=1 cleanly
    arr = np.flipud(arr)
    bpy.data.images.remove(img)
    return arr


def height_to_seamless_normal_and_ao(height: np.ndarray, normal_strength: float, ao_strength: float):
    """Exact circular-wrapped Scharr derivative normal map + multi-radius seamless cavity AO."""
    h = height.astype(np.float32)

    # Seamless 3x3 Scharr gradient (periodic wrap via np.roll -> 0 seam!)
    def roll(dx, dy):
        return np.roll(np.roll(h, dy, axis=0), dx, axis=1)

    gx = (
        3.0 * (roll(-1, -1) - roll(1, -1))
        + 10.0 * (roll(-1, 0) - roll(1, 0))
        + 3.0 * (roll(-1, 1) - roll(1, 1))
    ) / 32.0
    gy = (
        3.0 * (roll(-1, -1) - roll(-1, 1))
        + 10.0 * (roll(0, -1) - roll(0, 1))
        + 3.0 * (roll(1, -1) - roll(1, 1))
    ) / 32.0

    # OpenGL tangent-space normal (+X right, +Y up, +Z out)
    nx = -gx * normal_strength
    ny = gy * normal_strength
    nz = np.ones_like(h, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    normal_rgb = np.stack(
        [nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5],
        axis=-1,
    )

    # Multi-scale seamless cavity AO via FFT Gaussian blur
    fy = np.fft.fftfreq(h.shape[0])[:, None]
    fx = np.fft.fftfreq(h.shape[1])[None, :]
    f2 = fx * fx + fy * fy
    hf = np.fft.fft2(h)
    blur_s = np.real(np.fft.ifft2(hf * np.exp(-2.0 * (math.pi ** 2) * (2.5 ** 2) * f2)))
    blur_m = np.real(np.fft.ifft2(hf * np.exp(-2.0 * (math.pi ** 2) * (8.0 ** 2) * f2)))

    cavity = np.clip((blur_s - h) * 2.4 + (blur_m - h) * 1.4, 0.0, 1.0)
    ao = np.clip(1.0 - cavity * ao_strength, 0.35, 1.0)
    return np.clip(normal_rgb, 0.0, 1.0), ao


def save_webp(arr_01: np.ndarray, out_path: Path, quality: int = 86, gray: bool = False):
    u8 = np.clip(np.round(arr_01 * 255.0), 0, 255).astype(np.uint8)
    if gray:
        if u8.ndim == 3:
            u8 = u8[:, :, 0]
        img = Image.fromarray(u8, mode="L")
    else:
        img = Image.fromarray(u8, mode="RGB")
    img.save(out_path, format="WEBP", quality=quality, method=6)


def build_material_graph(name: str, nt):
    """Returns (albedo_sock, roughness_sock, height_sock, normal_strength, ao_strength)."""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    uv = tc.outputs["UV"]

    if name == "v11_ivory_stone":
        # Warm weathered Zelda/Ghibli ivory ashlar flagstones
        br = add_seamless_brick(nt, uv, cols=4, rows=4, mortar_size=0.022, mortar_smooth=0.45, offset_val=0.5)
        n_macro = add_4d_noise(nt, uv, freq=3.5, detail=5.0, roughness=0.55, offset=1.1)
        n_paint = add_4d_noise(nt, uv, freq=9.0, detail=7.0, roughness=0.62, offset=4.3, distortion=0.25)
        n_fine = add_4d_noise(nt, uv, freq=26.0, detail=4.0, roughness=0.50, offset=8.7)

        stone_var = mix_rgba(nt, n_macro, "#D6C9B0", "#EAE0CC")
        stone_var = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Color"], 0.35), stone_var, "#F2E9D8")
        stone_var = mix_rgba(nt, math_op(nt, "MULTIPLY", n_paint, 0.32), stone_var, "#CBBFA8")
        # Soft mortar line darkening (gentle weathered limestone seam, never harsh tile grid!)
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Fac"], 0.42), stone_var, "#B2A794")
        # Gentle fine mineral speck
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", n_fine, 0.12), albedo, "#F5EFE1")

        # Height: raised crisp flagstones with gentle stone tooth & recessed bevelled mortar
        slab_h = math_op(nt, "MULTIPLY_ADD", n_paint, 0.14, 0.78)
        slab_h = math_op(nt, "MULTIPLY_ADD", n_fine, 0.06, slab_h)
        height = mix_float(nt, br.outputs["Fac"], slab_h, 0.18)

        rough = mix_float(nt, n_paint, 0.74, 0.88)
        rough = mix_float(nt, br.outputs["Fac"], rough, 0.94)
        return albedo, rough, height, 6.5, 0.65

    if name == "v11_jade_meadow":
        # Calm Zelda Sky-Island × Ghibli botanical jade meadow turf (ZERO neon green!)
        n_macro = add_4d_noise(nt, uv, freq=3.0, detail=5.0, roughness=0.52, offset=2.2)
        n_tuft = add_4d_noise(nt, uv, freq=14.0, detail=7.0, roughness=0.68, offset=5.9, distortion=0.45)
        n_blade = add_4d_noise(nt, uv, freq=34.0, detail=5.0, roughness=0.60, offset=11.3)
        vor = add_4d_voronoi(nt, uv, freq=16.0, feature="F1", offset=3.4)

        turf = mix_rgba(nt, n_macro, "#5E8B56", "#83AA67")
        turf = mix_rgba(nt, math_op(nt, "MULTIPLY", n_tuft, 0.45), turf, "#97B872")
        turf = mix_rgba(nt, math_op(nt, "MULTIPLY", n_blade, 0.28), turf, "#4E7849")
        # Subtle warm sunlit clover & ivory-earth peeks
        pebble_mask = ramp_scalar(nt, vor.outputs["Distance"], [(0.0, 1.0), (0.14, 1.0), (0.20, 0.0), (1.0, 0.0)])
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", pebble_mask, 0.35), turf, "#CBBFA4")

        height = math_op(nt, "MULTIPLY_ADD", n_tuft, 0.42, 0.35)
        height = math_op(nt, "MULTIPLY_ADD", n_blade, 0.18, height)
        height = mix_float(nt, math_op(nt, "MULTIPLY", pebble_mask, 0.5), height, 0.72)

        rough = mix_float(nt, n_tuft, 0.80, 0.94)
        return albedo, rough, height, 4.8, 0.55

    if name == "v11_autumn_gold_stone":
        # Warm sunlit ochre-gold autumn moss woven into weathered ivory flagstones
        br = add_seamless_brick(nt, uv, cols=4, rows=4, mortar_size=0.028, mortar_smooth=0.55, offset_val=0.5)
        n_macro = add_4d_noise(nt, uv, freq=3.5, detail=5.0, roughness=0.58, offset=6.1)
        n_moss = add_4d_noise(nt, uv, freq=11.0, detail=7.0, roughness=0.65, offset=9.4, distortion=0.35)

        base = mix_rgba(nt, n_macro, "#D6C5A4", "#E6D7B8")
        moss_col = mix_rgba(nt, n_moss, "#B49048", "#D8B45E")
        moss_mask = ramp_scalar(nt, math_op(nt, "MULTIPLY_ADD", br.outputs["Fac"], 0.65, math_op(nt, "MULTIPLY", n_macro, 0.55)),
                                [(0.0, 0.0), (0.48, 0.0), (0.72, 0.85), (1.0, 1.0)])
        albedo = mix_rgba(nt, moss_mask, base, moss_col)
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Fac"], 0.34), albedo, "#A5926E")

        height = mix_float(nt, br.outputs["Fac"], math_op(nt, "MULTIPLY_ADD", n_moss, 0.16, 0.76), 0.24)
        rough = mix_float(nt, moss_mask, 0.78, 0.92)
        return albedo, rough, height, 6.2, 0.65

    if name == "v11_alpine_ivory":
        # High-altitude serene alabaster-ivory limestone with soft sky-mist veins (NO harsh blinding white snow!)
        br = add_seamless_brick(nt, uv, cols=4, rows=4, mortar_size=0.018, mortar_smooth=0.5, offset_val=0.5)
        n_macro = add_4d_noise(nt, uv, freq=3.5, detail=5.0, roughness=0.55, offset=12.4)
        n_vein = add_4d_noise(nt, uv, freq=10.0, detail=6.0, roughness=0.60, offset=15.2, distortion=0.55)

        albedo = mix_rgba(nt, n_macro, "#D4D8DC", "#E7E6DF")
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", n_vein, 0.28), albedo, "#C0C8D0")
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Fac"], 0.36), albedo, "#B4BCC6")

        height = mix_float(nt, br.outputs["Fac"], math_op(nt, "MULTIPLY_ADD", n_vein, 0.12, 0.80), 0.28)
        rough = mix_float(nt, n_macro, 0.62, 0.78)
        return albedo, rough, height, 5.2, 0.55

    if name == "v11_gilded_bronze":
        # Brushed antique gilded bronze with subtle carved fretwork relief & verdigris crevices
        br = add_seamless_brick(nt, uv, cols=4, rows=8, mortar_size=0.025, mortar_smooth=0.45, offset_val=0.5)
        n_brush = add_4d_noise(nt, uv, freq=22.0, detail=6.0, roughness=0.65, offset=19.1)
        n_patina = add_4d_noise(nt, uv, freq=5.5, detail=6.0, roughness=0.60, offset=22.7)

        bronze = mix_rgba(nt, n_brush, "#AE8743", "#DCBA6A")
        patina = mix_rgba(nt, n_patina, "#687862", "#88967A")
        pat_mask = math_op(nt, "MULTIPLY_ADD", br.outputs["Fac"], 0.65, math_op(nt, "MULTIPLY", n_patina, 0.22))
        albedo = mix_rgba(nt, math_op(nt, "MINIMUM", pat_mask, 0.68), bronze, patina)

        height = mix_float(nt, br.outputs["Fac"], math_op(nt, "MULTIPLY_ADD", n_brush, 0.10, 0.82), 0.25)
        rough = mix_float(nt, br.outputs["Fac"], mix_float(nt, n_brush, 0.28, 0.44), 0.72)
        return albedo, rough, height, 6.0, 0.65

    if name == "v11_aged_cedar":
        # Warm weathered Eastern cedar bridge planks with longitudinal wood grain
        br = add_seamless_brick(nt, uv, cols=2, rows=6, mortar_size=0.022, mortar_smooth=0.35, offset_val=0.5)
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(uv, sep.inputs["Vector"])
        # Stretch grain along U (length of plank)
        grain_u = add_4d_noise(nt, uv, freq=6.0, detail=6.0, roughness=0.55, offset=31.0, distortion=0.75)
        grain_fine = add_4d_noise(nt, uv, freq=24.0, detail=5.0, roughness=0.60, offset=34.5, distortion=0.25)

        wood = mix_rgba(nt, grain_u, "#826142", "#B08A61")
        wood = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Color"], 0.25), wood, "#C29C72")
        wood = mix_rgba(nt, math_op(nt, "MULTIPLY", grain_fine, 0.22), wood, "#6F5036")
        albedo = mix_rgba(nt, br.outputs["Fac"], wood, "#4F3926")

        height = mix_float(nt, br.outputs["Fac"], math_op(nt, "MULTIPLY_ADD", grain_fine, 0.16, 0.78), 0.16)
        rough = mix_float(nt, br.outputs["Fac"], mix_float(nt, grain_u, 0.72, 0.86), 0.95)
        return albedo, rough, height, 6.8, 0.68

    if name == "v11_celestial_marble":
        # Luminous warm-ivory temple marble with fine gilded geometric hairline trim
        br = add_seamless_brick(nt, uv, cols=4, rows=4, mortar_size=0.016, mortar_smooth=0.35, offset_val=0.0)
        n_vein = add_4d_noise(nt, uv, freq=4.5, detail=7.0, roughness=0.58, offset=41.2, distortion=0.95)
        n_soft = add_4d_noise(nt, uv, freq=9.0, detail=5.0, roughness=0.50, offset=45.7)

        marble = mix_rgba(nt, n_soft, "#E6DCC7", "#F4ECE0")
        vein_mask = ramp_scalar(nt, n_vein, [(0.0, 0.0), (0.45, 0.0), (0.50, 0.45), (0.55, 0.0), (1.0, 0.0)])
        marble = mix_rgba(nt, vein_mask, marble, "#CBB996")
        # Fine inlaid antique gold seam lines between temple tiles (restrained luxury hairline!)
        albedo = mix_rgba(nt, math_op(nt, "MULTIPLY", br.outputs["Fac"], 0.52), marble, "#CCA95E")

        height = mix_float(nt, br.outputs["Fac"], math_op(nt, "MULTIPLY_ADD", n_soft, 0.06, 0.86), 0.56)
        rough = mix_float(nt, br.outputs["Fac"], mix_float(nt, n_soft, 0.42, 0.58), 0.30)
        return albedo, rough, height, 4.5, 0.42

    raise ValueError(f"Unknown texture suite: {name}")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    backend = enable_cycles_gpu()

    bpy.ops.wm.read_factory_settings(use_empty=True)
    enable_cycles_gpu()

    bpy.ops.mesh.primitive_plane_add(size=2.0, location=(0, 0, 0))
    plane = bpy.context.active_object

    suites = [
        "v11_ivory_stone",
        "v11_jade_meadow",
        "v11_autumn_gold_stone",
        "v11_alpine_ivory",
        "v11_gilded_bronze",
        "v11_aged_cedar",
        "v11_celestial_marble",
    ]

    meta = []
    t_all = time.time()

    for name in suites:
        t0 = time.time()
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()

        out_node = nt.nodes.new("ShaderNodeOutputMaterial")
        emit_node = nt.nodes.new("ShaderNodeEmission")
        nt.links.new(emit_node.outputs["Emission"], out_node.inputs["Surface"])

        albedo_sock, rough_sock, height_sock, n_str, ao_str = build_material_graph(name, nt)

        plane.data.materials.clear()
        plane.data.materials.append(mat)

        albedo_lin = bake_socket_to_array(plane, mat, emit_node, albedo_sock, TEX_SIZE, True)
        rough_arr = bake_socket_to_array(plane, mat, emit_node, rough_sock, TEX_SIZE, False)[:, :, 0]
        height_arr = bake_socket_to_array(plane, mat, emit_node, height_sock, TEX_SIZE, False)[:, :, 0]

        normal_rgb, ao_arr = height_to_seamless_normal_and_ao(height_arr, n_str, ao_str)

        # Gently tint crevice AO into albedo (24% subtle cool-warm stone depth, never muddy black)
        ao_tint = 1.0 - (1.0 - ao_arr[:, :, None]) * 0.24
        albedo_srgb = linear_to_srgb_arr(albedo_lin * ao_tint)

        paths = {
            "albedo": OUT_DIR / f"{name}_albedo.webp",
            "normal": OUT_DIR / f"{name}_normal.webp",
            "roughness": OUT_DIR / f"{name}_roughness.webp",
            "ao": OUT_DIR / f"{name}_ao.webp",
        }
        save_webp(albedo_srgb, paths["albedo"], quality=86, gray=False)
        save_webp(normal_rgb, paths["normal"], quality=90, gray=False)
        save_webp(np.clip(rough_arr, 0.0, 1.0), paths["roughness"], quality=84, gray=True)
        save_webp(ao_arr, paths["ao"], quality=84, gray=True)

        sizes = {k: p.stat().st_size for k, p in paths.items()}
        meta.append({"name": name, "size": TEX_SIZE, "bytes": sizes})
        print(
            f"[v11_tex] Baked {name} ({TEX_SIZE}px) in {time.time()-t0:.2f}s | "
            f"A={sizes['albedo']//1024}KB N={sizes['normal']//1024}KB R={sizes['roughness']//1024}KB AO={sizes['ao']//1024}KB"
        )
        bpy.data.materials.remove(mat)

    print(f"[v11_tex] DONE all {len(suites)} seamless PBR suites ({backend}) in {time.time()-t_all:.1f}s!")
    (OUT_DIR / "_tex_meta.json").write_text(json.dumps({"backend": backend, "suites": meta}, indent=2))


if __name__ == "__main__":
    main()
