"""
Sky Chain Parkour v11 — Pure Handcrafted Architectural bpy + Cycles OptiX GPU Baker
ZERO AI models (no Hunyuan3D/TRELLIS/TripoSR/SDXL/FLUX).
Builds 18 modular, beveled, architecturally cohesive Zelda: TotK × Ghibli × Eastern Celestial
Stone Ruins GLB assets, bakes Cycles GPU Ray-Traced AO + Pointiness Edge-Wear + Procedural
Tangent Normals + Packed ORM + Emissive maps, compresses with gltf-transform Draco + WebP,
and hard-asserts <= 0.005m walkable top / seated base alignment for every asset.
"""

import hashlib
import json
import math
import os
import struct
import subprocess
import time
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
import numpy as np
from PIL import Image

RAW_DIR = Path(os.environ.get("V11_RAW_DIR", "/content/v11_build/raw"))
OUT_DIR = Path(os.environ.get("V11_MOD_OUT", "/content/v11_build/models"))
AO_SAMPLES = int(os.environ.get("V11_AO_SAMPLES", "64"))
EMIT_SAMPLES = int(os.environ.get("V11_EMIT_SAMPLES", "16"))


# =============================================================================
# 1. Cycles GPU Setup & Color Utilities
# =============================================================================
def enable_cycles_gpu():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = AO_SAMPLES
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 1
    scene.render.bake.margin = 10
    scene.render.bake.margin_type = "ADJACENT_FACES"
    scene.render.bake.use_clear = True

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
                return backend, gpus[0].name
        except Exception:
            pass
    raise RuntimeError("CUDA or OptiX GPU required")


def srgb_to_linear(hex_str: str):
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    def c(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (c(r), c(g), c(b), 1.0)


def linear_to_srgb_arr(arr: np.ndarray) -> np.ndarray:
    a = np.clip(arr, 0.0, 1.0)
    return np.where(a <= 0.0031308, a * 12.92, 1.055 * np.power(a, 1.0 / 2.4) - 0.055)


# =============================================================================
# 2. Unified Zelda × Ghibli Procedural Cycles Shader Library (ZERO AI Textures)
# =============================================================================
# Semantic Material Slot Indices (consistent across all builders)
MAT_IVORY_STONE = 0     # Main warm weathered ivory-sandstone masonry
MAT_CLIFF_ROCK = 1      # Lower weathered warm-slate stratified sky-island rock
MAT_GILDED_BRONZE = 2   # Brushed antique bronze & oxidized gold trim
MAT_RUNE_GOLD = 3       # Luminous warm solar gold rune inlay
MAT_RUNE_JADE = 4       # Luminous serene jade spirit rune inlay
MAT_ALPINE_STONE = 5    # High-altitude calm sunlit alabaster-ivory limestone
MAT_JADE_STONE = 6      # Carved celadon-jade ornamental stone accent (aqueduct/lotus)
MAT_BARK = 7            # Smooth warm painterly ancient tree bark
MAT_LEAF_JADE = 8       # Zelda/Ghibli emerald-jade layered cloud foliage
MAT_LEAF_GINKGO = 9     # TotK Great Sky Island gilded autumn ginkgo foliage
MAT_LEAF_ALPINE = 10    # High-altitude serene alpine cypress-sage foliage

MAT_SPECS = [
    ("v11_mat_ivory_stone", "ivory"),
    ("v11_mat_cliff_rock", "cliff"),
    ("v11_mat_gilded_bronze", "bronze"),
    ("v11_mat_rune_gold", "rune_gold"),
    ("v11_mat_rune_jade", "rune_jade"),
    ("v11_mat_alpine_stone", "alpine"),
    ("v11_mat_jade_stone", "jade_stone"),
    ("v11_mat_bark", "bark"),
    ("v11_mat_leaf_jade", "leaf_jade"),
    ("v11_mat_leaf_ginkgo", "leaf_ginkgo"),
    ("v11_mat_leaf_alpine", "leaf_alpine"),
]


def _mix_rgba(nt, fac, a, b):
    m = nt.nodes.new("ShaderNodeMix")
    m.data_type = "RGBA"
    if isinstance(fac, (int, float)):
        m.inputs[0].default_value = float(fac)
    else:
        nt.links.new(fac, m.inputs[0])
    if isinstance(a, str):
        m.inputs[6].default_value = srgb_to_linear(a)
    else:
        nt.links.new(a, m.inputs[6])
    if isinstance(b, str):
        m.inputs[7].default_value = srgb_to_linear(b)
    else:
        nt.links.new(b, m.inputs[7])
    return m.outputs[2]


def _mix_float(nt, fac, a, b):
    m = nt.nodes.new("ShaderNodeMix")
    m.data_type = "FLOAT"
    if isinstance(fac, (int, float)):
        m.inputs[0].default_value = float(fac)
    else:
        nt.links.new(fac, m.inputs[0])
    if isinstance(a, (int, float)):
        m.inputs[2].default_value = float(a)
    else:
        nt.links.new(a, m.inputs[2])
    if isinstance(b, (int, float)):
        m.inputs[3].default_value = float(b)
    else:
        nt.links.new(b, m.inputs[3])
    return m.outputs[0]


def _math(nt, op, a, b=None, c=None, *, clamp=False):
    m = nt.nodes.new("ShaderNodeMath")
    m.operation = op
    m.use_clamp = clamp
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


def _ramp(nt, inp, stops):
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


def _noise3d(nt, pos_sock, scale=4.0, detail=6.0, roughness=0.55, distortion=0.0):
    n = nt.nodes.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = detail
    n.inputs["Roughness"].default_value = roughness
    n.inputs["Distortion"].default_value = distortion
    nt.links.new(pos_sock, n.inputs["Vector"])
    return n.outputs["Fac"]


def create_procedural_material(name: str, kind: str):
    """Creates a pure Cycles procedural shader with named sockets for multi-pass baking."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    out_node.name = "OUT"
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.name = "BSDF"
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.name = "BAKE_EMIT"
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    pos = tc.outputs["Object"]
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    pt = geom.outputs["Pointiness"]
    nrm = geom.outputs["Normal"]
    sep_n = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(nrm, sep_n.inputs["Vector"])
    up_mask = _ramp(nt, sep_n.outputs["Z"], [(0.15, 0.0), (0.78, 1.0)])

    ao_node = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao_node.samples = 24
    ao_node.inputs["Distance"].default_value = 0.65

    # Curvature wear mask (beveled stone edges highlight softly!)
    edge_wear = _ramp(nt, pt, [(0.495, 0.0), (0.535, 0.72), (0.58, 1.0)])
    crevice_mask = _ramp(nt, pt, [(0.42, 1.0), (0.48, 0.0), (0.52, 0.0)])

    n_macro = _noise3d(nt, pos, scale=1.4, detail=5.0, roughness=0.55)
    n_mid = _noise3d(nt, pos, scale=4.2, detail=7.0, roughness=0.62, distortion=0.22)
    n_fine = _noise3d(nt, pos, scale=14.0, detail=5.0, roughness=0.55)

    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.feature = "DISTANCE_TO_EDGE"
    vor.inputs["Scale"].default_value = 3.2
    nt.links.new(pos, vor.inputs["Vector"])
    crack = _ramp(nt, vor.outputs["Distance"], [(0.0, 1.0), (0.045, 0.35), (0.09, 0.0)])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.03

    emissive_sock = None
    metal_val = 0.0

    if kind == "ivory":
        col = _mix_rgba(nt, n_macro, "#CFC2A8", "#E6DBC4")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", n_mid, 0.32), col, "#C2B49A")
        # Gentle sunlit chalk warmth on top-facing surfaces
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", up_mask, 0.35), col, "#F1E8D5")
        # Subtle stone block seams & crevice darkening
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", crack, 0.24), col, "#9A8F7C")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", crevice_mask, 0.35), col, "#958A78")
        # Pointiness stone-bevel chalk edge highlight
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", edge_wear, 0.42), col, "#F7F0E0")
        rough = _mix_float(nt, n_mid, 0.74, 0.88)
        rough = _mix_float(nt, edge_wear, rough, 0.64)
        h_bump = _math(nt, "MULTIPLY_ADD", n_mid, 0.55, _math(nt, "MULTIPLY", n_fine, 0.25))
        h_bump = _math(nt, "SUBTRACT", h_bump, _math(nt, "MULTIPLY", crack, 0.35))
        bump.inputs["Strength"].default_value = 0.22
        nt.links.new(h_bump, bump.inputs["Height"])

    elif kind == "cliff":
        # Layered Zelda sky-island underside rock strata (warm slate-limestone, never black!)
        sep_p = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(pos, sep_p.inputs["Vector"])
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
        wave.inputs["Scale"].default_value = 2.8
        wave.inputs["Distortion"].default_value = 3.2
        wave.inputs["Detail"].default_value = 5.0
        nt.links.new(pos, wave.inputs["Vector"])

        col = _mix_rgba(nt, wave.outputs["Fac"], "#7A746C", "#ABA08E")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", n_macro, 0.40), col, "#8E867B")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", up_mask, 0.42), col, "#C9BDA6")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", edge_wear, 0.38), col, "#DED3BE")
        rough = _mix_float(nt, n_mid, 0.82, 0.94)
        h_bump = _math(nt, "MULTIPLY_ADD", wave.outputs["Fac"], 0.45, _math(nt, "MULTIPLY", n_mid, 0.45))
        bump.inputs["Strength"].default_value = 0.36
        nt.links.new(h_bump, bump.inputs["Height"])

    elif kind == "bronze":
        # Brushed antique gilded bronze with subtle verdigris oxidation in crevices
        n_brush = _noise3d(nt, pos, scale=18.0, detail=6.0, roughness=0.65)
        col = _mix_rgba(nt, n_brush, "#AE8742", "#DFBC69")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", edge_wear, 0.55), col, "#F5DC8B")
        # Soft sage-verdigris oxidation in deep carved crevices
        patina_fac = _math(nt, "MULTIPLY", _math(nt, "SUBTRACT", 1.0, ao_node.outputs["AO"], clamp=True), 0.72, clamp=True)
        patina_fac = _math(nt, "MAXIMUM", patina_fac, _math(nt, "MULTIPLY", crevice_mask, 0.45))
        col = _mix_rgba(nt, patina_fac, col, "#6B7C65")
        metal_val = 0.80
        rough = _mix_float(nt, n_brush, 0.28, 0.44)
        rough = _mix_float(nt, patina_fac, rough, 0.74)
        bump.inputs["Strength"].default_value = 0.14
        nt.links.new(n_brush, bump.inputs["Height"])

    elif kind == "rune_gold":
        col = _mix_rgba(nt, n_mid, "#F5CB64", "#FFF0B3")
        emissive_sock = _mix_rgba(nt, n_mid, "#EBA834", "#FFE48A")
        metal_val = 0.35
        rough = _mix_float(nt, n_mid, 0.22, 0.32)
        bump.inputs["Strength"].default_value = 0.04
        nt.links.new(n_fine, bump.inputs["Height"])

    elif kind == "rune_jade":
        col = _mix_rgba(nt, n_mid, "#6EE0B4", "#C8FFE8")
        emissive_sock = _mix_rgba(nt, n_mid, "#42CFA0", "#9FFAD8")
        metal_val = 0.20
        rough = _mix_float(nt, n_mid, 0.20, 0.30)
        bump.inputs["Strength"].default_value = 0.04
        nt.links.new(n_fine, bump.inputs["Height"])

    elif kind == "alpine":
        col = _mix_rgba(nt, n_macro, "#CDD3DA", "#E6E6DF")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", up_mask, 0.38), col, "#EEF0EE")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", edge_wear, 0.35), col, "#F5F5F0")
        rough = _mix_float(nt, n_mid, 0.64, 0.78)
        bump.inputs["Strength"].default_value = 0.18
        nt.links.new(n_mid, bump.inputs["Height"])

    elif kind == "jade_stone":
        # Honed celadon-jade ornamental stone (aqueduct channels, lotus petals)
        col = _mix_rgba(nt, n_macro, "#789C88", "#A4C4AE")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", edge_wear, 0.45), col, "#D4E4D2")
        rough = _mix_float(nt, n_mid, 0.48, 0.64)
        bump.inputs["Strength"].default_value = 0.12
        nt.links.new(n_mid, bump.inputs["Height"])

    elif kind == "bark":
        # Painterly warm stylized tree bark (clean smooth grain, zero muddy black!)
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "X"
        wave.inputs["Scale"].default_value = 3.5
        wave.inputs["Distortion"].default_value = 4.5
        wave.inputs["Detail"].default_value = 4.0
        nt.links.new(pos, wave.inputs["Vector"])
        col = _mix_rgba(nt, wave.outputs["Fac"], "#6B5442", "#9A7E64")
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", up_mask, 0.32), col, "#B59C7E")
        rough = _mix_float(nt, n_mid, 0.80, 0.92)
        bump.inputs["Strength"].default_value = 0.24
        nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])

    elif kind in ("leaf_jade", "leaf_ginkgo", "leaf_alpine"):
        # Soft Ghibli / Zelda TotK painterly foliage clouds (sunlit top -> cool rich underside!)
        n_leaf = _noise3d(nt, pos, scale=6.5, detail=6.0, roughness=0.62, distortion=0.35)
        n_stip = _noise3d(nt, pos, scale=18.0, detail=4.0, roughness=0.55)
        if kind == "leaf_jade":
            c_sh, c_mid, c_hi = "#4A7A4C", "#74A65E", "#A6CB78"
        elif kind == "leaf_ginkgo":
            c_sh, c_mid, c_hi = "#BA7D2C", "#E0AE44", "#F7D976"
        else:
            c_sh, c_mid, c_hi = "#54766E", "#84A699", "#C2D2CC"
        col = _mix_rgba(nt, n_leaf, c_sh, c_mid)
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", up_mask, 0.68), col, c_hi)
        col = _mix_rgba(nt, _math(nt, "MULTIPLY", n_stip, 0.22), col, c_sh)
        rough = _mix_float(nt, n_leaf, 0.72, 0.86)
        bump.inputs["Strength"].default_value = 0.16
        nt.links.new(n_leaf, bump.inputs["Height"])

    else:
        raise ValueError(kind)

    nt.links.new(col, bsdf.inputs["Base Color"])
    nt.links.new(rough, bsdf.inputs["Roughness"])
    bsdf.inputs["Metallic"].default_value = metal_val
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    # Store references to key sockets via reroute nodes for reliable multi-pass baking
    def make_port(port_name, sock_or_val, is_color=True):
        if is_color:
            nd = nt.nodes.new("ShaderNodeMix")
            nd.data_type = "RGBA"
            nd.name = port_name
            nd.inputs[0].default_value = 0.0
            if isinstance(sock_or_val, tuple):
                nd.inputs[6].default_value = sock_or_val
            else:
                nt.links.new(sock_or_val, nd.inputs[6])
            return nd.outputs[2]
        else:
            nd = nt.nodes.new("ShaderNodeMath")
            nd.operation = "ADD"
            nd.name = port_name
            nd.inputs[1].default_value = 0.0
            if isinstance(sock_or_val, (int, float)):
                nd.inputs[0].default_value = float(sock_or_val)
            else:
                nt.links.new(sock_or_val, nd.inputs[0])
            return nd.outputs[0]

    make_port("PORT_ALBEDO", col, True)
    make_port("PORT_ROUGH", rough, False)
    make_port("PORT_METAL", metal_val, False)
    make_port("PORT_EMISSIVE", emissive_sock if emissive_sock is not None else (0.0, 0.0, 0.0, 1.0), True)
    return mat


def attach_material_palette(obj):
    obj.data.materials.clear()
    for name, kind in MAT_SPECS:
        mat = bpy.data.materials.get(name)
        if mat is None:
            mat = create_procedural_material(name, kind)
        obj.data.materials.append(mat)


# =============================================================================
# 3. Handcrafted Architectural bmesh Geometry Primitives
# =============================================================================
def _assign_mat(faces, mat_idx: int, smooth: bool = False):
    for f in faces:
        if f.is_valid:
            f.material_index = mat_idx
            f.smooth = smooth


def add_box(bm, center, size, mat_idx=MAT_IVORY_STONE, bevel=0.0, segs=2, rot_euler=None, smooth=False):
    sx, sy, sz = size
    m = Matrix.Translation(Vector(center))
    if rot_euler is not None:
        m = m @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    m = m @ Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    verts = ret["verts"]
    faces = list({f for v in verts for f in v.link_faces})
    edges = list({e for v in verts for e in v.link_edges})
    if bevel > 0.0005:
        bev = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel,
            offset_type="OFFSET",
            segments=segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        faces = list(set(faces) | set(bev["faces"]))
    _assign_mat(faces, mat_idx, smooth=smooth)
    return verts


def add_prism(
    bm,
    center,
    r_bot,
    r_top,
    height,
    sides=16,
    mat_idx=MAT_IVORY_STONE,
    bevel=0.0,
    segs=2,
    rot_z=0.0,
    rot_euler=None,
    smooth=True,
    flute_amp=0.0,
):
    m = Matrix.Translation(Vector(center))
    if rot_euler is not None:
        m = m @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    elif rot_z:
        m = m @ Matrix.Rotation(rot_z, 4, "Z")
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=sides,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
        matrix=m,
    )
    verts = ret["verts"]
    if flute_amp > 0.0:
        inv_m = m.inverted()
        for v in verts:
            lp = inv_m @ v.co
            r = math.hypot(lp.x, lp.y)
            if r > 0.01 and abs(lp.z) < height * 0.49:
                ang = math.atan2(lp.y, lp.x)
                fl = 1.0 - flute_amp * (0.5 + 0.5 * math.cos(ang * sides * 0.5))
                lp.x *= fl
                lp.y *= fl
                v.co = m @ lp
    faces = list({f for v in verts for f in v.link_faces})
    if bevel > 0.0005:
        cap_edges = [e for v in verts for e in v.link_edges if len(e.link_faces) == 2]
        cap_edges = list({e for e in cap_edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 0.01})
        if cap_edges:
            bev = bmesh.ops.bevel(
                bm,
                geom=cap_edges,
                offset=bevel,
                offset_type="OFFSET",
                segments=segs,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
            faces = list(set(faces) | set(bev["faces"]))
    _assign_mat(faces, mat_idx, smooth=smooth)
    return verts


def add_torus_ring(bm, center, major_r, minor_r, major_seg=28, minor_seg=10, mat_idx=MAT_GILDED_BRONZE, rot_euler=None):
    m = Matrix.Translation(Vector(center))
    if rot_euler is not None:
        m = m @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    ring_verts = []
    for i in range(major_seg):
        theta = (i / major_seg) * math.tau
        ct, st = math.cos(theta), math.sin(theta)
        sub = []
        for j in range(minor_seg):
            phi = (j / minor_seg) * math.tau
            cp, sp = math.cos(phi), math.sin(phi)
            rr = major_r + minor_r * cp
            p = Vector((rr * ct, rr * st, minor_r * sp))
            sub.append(bm.verts.new(m @ p))
        ring_verts.append(sub)
    faces = []
    for i in range(major_seg):
        ni = (i + 1) % major_seg
        for j in range(minor_seg):
            nj = (j + 1) % minor_seg
            f = bm.faces.new((ring_verts[i][j], ring_verts[ni][j], ring_verts[ni][nj], ring_verts[i][nj]))
            faces.append(f)
    _assign_mat(faces, mat_idx, smooth=True)


def add_faceted_cliff_cone(bm, r_top, z_top, z_bot, rings=6, sides=16, seed=1, mat_idx=MAT_CLIFF_ROCK, offset=(0.0, 0.0, 0.0)):
    """Crisp Zelda TotK stratified angular cliff underside tapering down to z_bot (strictly <= z_top)."""
    ox, oy, oz = offset
    rng = np.random.default_rng(seed)
    phase_a = rng.uniform(0, math.tau)
    phase_b = rng.uniform(0, math.tau)
    ring_verts = []
    for ri in range(rings + 1):
        t = ri / rings
        z = z_top + (z_bot - z_top) * (t ** 1.08) + oz
        # Stepped geological strata terrace profile
        step_wave = 0.05 * math.sin(t * math.pi * 4.0)
        base_r = r_top * (1.0 - 0.84 * (t ** 1.15) + step_wave * (1.0 - t))
        if ri == rings:
            v_tip = bm.verts.new(Vector((ox, oy, z_bot + oz)))
            ring_verts.append([v_tip])
        else:
            row = []
            for si in range(sides):
                ang = (si / sides) * math.tau
                if ri == 0:
                    r = r_top
                else:
                    crag = (
                        1.0
                        + 0.11 * math.sin(ang * 5.0 + phase_a + t * 2.2)
                        + 0.06 * math.cos(ang * 3.0 + phase_b - t * 1.5)
                    )
                    r = max(0.06, base_r * crag)
                row.append(bm.verts.new(Vector((ox + math.cos(ang) * r, oy + math.sin(ang) * r, z))))
            ring_verts.append(row)

    faces = []
    # Top cap
    faces.append(bm.faces.new(ring_verts[0]))
    for ri in range(rings - 1):
        r0 = ring_verts[ri]
        r1 = ring_verts[ri + 1]
        for si in range(sides):
            nsi = (si + 1) % sides
            faces.append(bm.faces.new((r0[si], r1[si], r1[nsi], r0[nsi])))
    # Bottom tip fan
    last_ring = ring_verts[rings - 1]
    tip = ring_verts[rings][0]
    for si in range(sides):
        nsi = (si + 1) % sides
        faces.append(bm.faces.new((last_ring[si], tip, last_ring[nsi])))
    _assign_mat(faces, mat_idx, smooth=False)


def add_curved_eave_roof(bm, z_base, w_x, d_y, h_z, curve_up=0.28, mat_stone=MAT_IVORY_STONE, mat_bronze=MAT_GILDED_BRONZE):
    """Graceful upturned Eastern Celestial Temple / Shrine eave roof (`飞檐翘角`)."""
    nx, ny = 10, 6
    grid_top = []
    grid_bot = []
    thick = 0.14
    for ix in range(nx + 1):
        u = (ix / nx) * 2.0 - 1.0  # -1..1 along X
        row_t = []
        row_b = []
        for iy in range(ny + 1):
            v = (iy / ny) * 2.0 - 1.0  # -1..1 along Y
            x = u * (w_x * 0.5)
            y = v * (d_y * 0.5)
            # Swept concave roof slope along Y + graceful corner upturn at outer X & Y
            ridge_t = 1.0 - abs(v)
            slope_z = (ridge_t ** 1.25) * h_z
            upturn = curve_up * ((abs(u) ** 2.4) * (0.45 + 0.55 * (abs(v) ** 1.5)))
            z = z_base + slope_z + upturn
            row_t.append(bm.verts.new(Vector((x, y, z))))
            row_b.append(bm.verts.new(Vector((x * 0.96, y * 0.96, z - thick))))
        grid_top.append(row_t)
        grid_bot.append(row_b)

    faces = []
    for ix in range(nx):
        for iy in range(ny):
            faces.append(bm.faces.new((grid_top[ix][iy], grid_top[ix + 1][iy], grid_top[ix + 1][iy + 1], grid_top[ix][iy + 1])))
            faces.append(bm.faces.new((grid_bot[ix][iy], grid_bot[ix][iy + 1], grid_bot[ix + 1][iy + 1], grid_bot[ix + 1][iy])))
    # Stitch outer rim borders
    for ix in range(nx):
        faces.append(bm.faces.new((grid_top[ix][0], grid_bot[ix][0], grid_bot[ix + 1][0], grid_top[ix + 1][0])))
        faces.append(bm.faces.new((grid_top[ix + 1][ny], grid_bot[ix + 1][ny], grid_bot[ix][ny], grid_top[ix][ny])))
    for iy in range(ny):
        faces.append(bm.faces.new((grid_top[0][iy + 1], grid_bot[0][iy + 1], grid_bot[0][iy], grid_top[0][iy])))
        faces.append(bm.faces.new((grid_top[nx][iy], grid_bot[nx][iy], grid_bot[nx][iy + 1], grid_top[nx][iy + 1])))
    _assign_mat(faces, mat_stone, smooth=True)

    # Gilded bronze main roof ridge beam & upturned corner end-caps
    add_box(bm, (0, 0, z_base + h_z + 0.08), (w_x * 0.92, 0.22, 0.18), mat_bronze, bevel=0.03)
    for sx in (-1, 1):
        add_box(
            bm,
            (sx * (w_x * 0.48), 0, z_base + h_z + curve_up * 0.48 + 0.14),
            (0.26, 0.24, 0.28),
            mat_bronze,
            bevel=0.04,
            rot_euler=(0, -sx * 0.35, 0),
        )


def add_sculpted_lotus_petal(bm, angle, r_base, length, width, z_base, lift, curl, mat_petal, mat_gold):
    """Double-curved sculpted ancient celestial stone-and-gold lotus petal."""
    segs_u = 6  # length
    segs_v = 4  # width
    top_grid = []
    bot_grid = []
    thick = 0.075
    ca, sa = math.cos(angle), math.sin(angle)

    for iu in range(segs_u + 1):
        u = iu / segs_u  # 0 (root) -> 1 (pointed tip)
        # Graceful almond petal width silhouette
        w_u = width * math.sin(math.pow(u, 0.72) * math.pi)
        r_u = r_base + u * length
        # Sweeping bowl arc + gentle upward tip curl
        z_u = z_base + lift * math.sin(u * math.pi * 0.62) + curl * (u ** 2.6)
        row_t = []
        row_b = []
        for iv in range(segs_v + 1):
            v = (iv / segs_v) * 2.0 - 1.0  # -1..1 across petal width
            lat = v * w_u * 0.5
            cup_z = (v * v) * 0.10 * math.sin(u * math.pi)
            lx, ly, lz = r_u, lat, z_u + cup_z
            wx = lx * ca - ly * sa
            wy = lx * sa + ly * ca
            t_local = thick * (1.0 - 0.55 * u) * (1.0 - 0.35 * (v * v))
            row_t.append(bm.verts.new(Vector((wx, wy, lz))))
            row_b.append(bm.verts.new(Vector((wx, wy, lz - max(0.018, t_local)))))
        top_grid.append(row_t)
        bot_grid.append(row_b)

    faces_petal = []
    faces_gold = []
    for iu in range(segs_u):
        for iv in range(segs_v):
            ft = bm.faces.new((top_grid[iu][iv], top_grid[iu + 1][iv], top_grid[iu + 1][iv + 1], top_grid[iu][iv + 1]))
            fb = bm.faces.new((bot_grid[iu][iv], bot_grid[iu][iv + 1], bot_grid[iu + 1][iv + 1], bot_grid[iu + 1][iv]))
            # Outer golden rim along petal borders and tip!
            if iu == segs_u - 1 or iv == 0 or iv == segs_v - 1:
                faces_gold.extend([ft, fb])
            else:
                faces_petal.extend([ft, fb])
    # Stitch petal edges
    for iu in range(segs_u):
        faces_gold.append(bm.faces.new((top_grid[iu][0], bot_grid[iu][0], bot_grid[iu + 1][0], top_grid[iu + 1][0])))
        faces_gold.append(bm.faces.new((top_grid[iu + 1][segs_v], bot_grid[iu + 1][segs_v], bot_grid[iu][segs_v], top_grid[iu][segs_v])))
    for iv in range(segs_v):
        faces_gold.append(bm.faces.new((top_grid[segs_u][iv], bot_grid[segs_u][iv], bot_grid[segs_u][iv + 1], top_grid[segs_u][iv + 1])))
        faces_petal.append(bm.faces.new((top_grid[0][iv + 1], bot_grid[0][iv + 1], bot_grid[0][iv], top_grid[0][iv])))
    _assign_mat(faces_petal, mat_petal, smooth=True)
    _assign_mat(faces_gold, mat_gold, smooth=True)


def add_curved_branch(bm, pts, radii, radial_segs=8, mat_idx=MAT_BARK):
    """Smooth tapered organic tree trunk/bough along 3D polyline."""
    rings = []
    n_pts = len(pts)
    for i, (pt, rad) in enumerate(zip(pts, radii)):
        p = Vector(pt)
        if i == 0:
            tangent = (Vector(pts[1]) - p).normalized()
        elif i == n_pts - 1:
            tangent = (p - Vector(pts[i - 1])).normalized()
        else:
            tangent = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        ref = Vector((1, 0, 0)) if abs(tangent.x) < 0.85 else Vector((0, 1, 0))
        u_ax = tangent.cross(ref).normalized()
        v_ax = tangent.cross(u_ax).normalized()
        row = []
        for s in range(radial_segs):
            ang = (s / radial_segs) * math.tau
            off = (u_ax * math.cos(ang) + v_ax * math.sin(ang)) * rad
            row.append(bm.verts.new(p + off))
        rings.append(row)

    faces = []
    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(radial_segs):
            ns = (s + 1) % radial_segs
            faces.append(bm.faces.new((r0[s], r0[ns], r1[ns], r1[s])))
    faces.append(bm.faces.new(list(reversed(rings[0]))))
    faces.append(bm.faces.new(rings[-1]))
    _assign_mat(faces, mat_idx, smooth=True)


def add_stylized_canopy_lobe(bm, center, radii, seed, mat_idx, subdiv=2):
    """Puffy clumped Zelda/Ghibli sculpted foliage mass (returns (verts, center, radii) for normal smoothing)."""
    ret = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    verts = ret["verts"]
    rng = np.random.default_rng(seed)
    p1 = rng.uniform(0, math.tau)
    p2 = rng.uniform(0, math.tau)
    cx, cy, cz = center
    rx, ry, rz = radii

    for v in verts:
        p = v.co
        # Soft billowing painterly cloud lobes (gentle low-frequency puffiness, zero spiky noise!)
        puff = (
            1.0
            + 0.11 * math.sin(p.x * 3.1 + p1) * math.cos(p.y * 2.9 + p2)
            + 0.08 * math.cos(p.z * 3.4 - p1)
        )
        # Flatten underside gently for authentic Zelda TotK / Miyazaki layered cloud-canopy silhouette!
        z_scale = rz * (0.72 if p.z < 0 else 1.05)
        v.co = Vector((cx + p.x * rx * puff, cy + p.y * ry * puff, cz + p.z * z_scale * puff))

    faces = list({f for v in verts for f in v.link_faces})
    _assign_mat(faces, mat_idx, smooth=True)
    return (Vector(center), Vector(radii))


# =============================================================================
# 4. All 18 Handcrafted Architectural & Stylized Tree Builders
#    (Blender Z-up -> glTF Y-up: X_gltf=X, Y_gltf=Z, Z_gltf=-Y)
# =============================================================================
def build_sky_island_base():
    bm = bmesh.new()
    # Top architectural stone cornice ring (flush at Z = 0.000!)
    add_prism(bm, (0, 0, -0.11), 0.96, 1.00, 0.22, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0.025, smooth=False)
    # Recessed oxidized gilded bronze inlay belt
    add_prism(bm, (0, 0, -0.25), 0.90, 0.94, 0.08, sides=16, mat_idx=MAT_GILDED_BRONZE, bevel=0.012, smooth=False)
    # 16 carved ivory stone cornice corbel brackets around the perimeter
    for i in range(16):
        ang = (i / 16) * math.tau
        r = 0.92
        add_box(
            bm,
            (math.cos(ang) * r, math.sin(ang) * r, -0.30),
            (0.14, 0.14, 0.16),
            MAT_IVORY_STONE,
            bevel=0.018,
            rot_euler=(0, 0, ang),
        )
    # Stepped carved sub-cornice drum
    add_prism(bm, (0, 0, -0.38), 0.82, 0.91, 0.20, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=False)
    # Faceted stratified Zelda floating cliff cone
    add_faceted_cliff_cone(bm, r_top=0.84, z_top=-0.42, z_bot=-1.56, rings=6, sides=16, seed=101, mat_idx=MAT_CLIFF_ROCK)
    for level, radius in [(-0.51, 0.82), (-0.77, 0.64)]:
        add_torus_ring(bm, (0, 0, level), radius, 0.028, major_seg=32, minor_seg=6)
    for i in range(8):
        a = i * math.tau / 8
        add_box(bm, (0.83*math.cos(a), 0.83*math.sin(a), -0.46), (0.19, 0.11, 0.24),
                MAT_GILDED_BRONZE, bevel=0.015, rot_euler=(0, 0, a))
    # Three crisp asymmetric secondary hanging rock spires (built directly into bm to preserve MAT_CLIFF_ROCK!)
    for sx, sy, rz_len, rad, sd in [
        (0.36, -0.24, 0.85, 0.28, 102),
        (-0.42, 0.22, 0.72, 0.24, 103),
        (-0.08, -0.44, 0.65, 0.20, 104),
    ]:
        add_faceted_cliff_cone(bm, r_top=rad, z_top=0.0, z_bot=-rz_len, rings=4, sides=8, seed=sd, mat_idx=MAT_CLIFF_ROCK, offset=(sx, sy, -0.58))
    # Subtle bronze floating-anchor stabilizer finial at tip
    add_prism(bm, (0, 0, -1.48), 0.03, 0.13, 0.28, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.01, smooth=False)
    for v in bm.verts:
        v.co.z *= 0.7
    return bm, {"mode": "hang-below", "tex_size": 1024, "has_emissive": False, "canopy_lobes": []}


def build_stone_arch_bridge():
    """Classical twin-arch ivory stone sky aqueduct bridge (fixes 31.3m S13 & all 12 broken_bridge spans!)."""
    bm = bmesh.new()
    W, L = 2.90, 8.20
    # 1. Razor-flat walkable dressed stone top deck (strictly Z_max = 0.000, ZERO raised curbs!)
    add_box(bm, (0, 0, -0.13), (W, L, 0.26), MAT_IVORY_STONE, bevel=0.002, segs=1)
    # Flush gilded bronze edge guide strips along outer walkable deck margins (flush at Z = -0.001)
    for sx in (-1, 1):
        add_box(bm, (sx * (W * 0.5 - 0.16), 0, -0.0415), (0.09, L - 0.12, 0.088), MAT_GILDED_BRONZE, bevel=0)
    # Classical recessed bevelled stone cornice & dentils strictly inside walkable W x L footprint
    add_box(bm, (0, 0, -0.31), (W - 0.04, L - 0.04, 0.14), MAT_IVORY_STONE, bevel=0.02)
    for iy in range(-7, 8):
        for sx in (-1, 1):
            add_box(bm, (sx * (W * 0.5 - 0.10), iy * 0.52, -0.42), (0.14, 0.24, 0.12), MAT_IVORY_STONE, bevel=0.012)

    # Transverse masonry joints and paired diamond keys.
    for n in range(-3, 4):
        add_box(bm, (0, n*1.04, -0.019), (W-.42, .022, .042), MAT_CLIFF_ROCK)
        for sign in (-1, 1):
            add_box(bm, (sign*(W/2-.29), n*1.04, -.0185), (.19, .19, .042),
                    MAT_GILDED_BRONZE, bevel=0, rot_euler=(0,0,math.pi/4))

    # 2. Spandrel side walls & central/end piers
    add_box(bm, (0, 0, -0.62), (W * 0.90, L * 0.96, 0.50), MAT_IVORY_STONE, bevel=0.02)
    # Central tapered stone pier + end abutments
    for py, pw_y, ph in [(0.0, 0.72, 1.80), (-3.68, 0.68, 1.55), (3.68, 0.68, 1.55)]:
        add_box(bm, (0, py, -0.35 - ph * 0.5), (W * 0.86, pw_y, ph), MAT_IVORY_STONE, bevel=0.03)
        add_box(bm, (0, py, -0.35 - ph + 0.12), (W * 0.94, pw_y + 0.14, 0.22), MAT_CLIFF_ROCK, bevel=0.025)
        # Bronze tie-band around pier waist
        add_box(bm, (0, py, -1.05), (W * 0.90, pw_y + 0.06, 0.11), MAT_GILDED_BRONZE, bevel=0.015)

    # 3. Twin Semicircular Classical Masonry Voussoir Arches underneath (`Y = -1.86` and `+1.86`)
    for arch_cy in (-1.86, 1.86):
        r_arch = 1.48
        z_spring = -1.88
        n_vous = 11
        for k in range(n_vous):
            t0 = 0.08 + (k / n_vous) * (math.pi - 0.16)
            t1 = 0.08 + ((k + 1) / n_vous) * (math.pi - 0.16)
            tm = 0.5 * (t0 + t1)
            is_key = (k == n_vous // 2)
            vy = arch_cy + math.cos(tm) * r_arch
            vz = z_spring + math.sin(tm) * r_arch * 0.88
            blk_thick = 0.36 if is_key else 0.28
            blk_w = W * (0.94 if is_key else 0.90)
            rot_x = tm - math.pi * 0.5
            add_box(
                bm,
                (0, vy, vz),
                (blk_w, 0.42, blk_thick),
                MAT_IVORY_STONE,
                bevel=0.02,
                rot_euler=(rot_x, 0, 0),
            )
            if is_key:
                # Carved gilded bronze keystone emblem on both visible sides
                for sx in (-1, 1):
                    add_box(bm, (sx * (W * 0.48), vy, vz), (0.09, 0.24, 0.32), MAT_GILDED_BRONZE, bevel=0.015)
        # Delicate recessed bronze arch soffit trim ribs
        for sx in (-1, 1):
            add_box(bm, (sx * (W * 0.44), arch_cy, -0.52), (0.08, 2.75, 0.09), MAT_GILDED_BRONZE, bevel=0.012)

    return bm, {"mode": "hang-below", "tex_size": 1024, "has_emissive": False, "canopy_lobes": []}


def build_carved_stone_beam():
    """Refined monolithic carved ivory stone sky-beam with bronze fretwork (replaces hanging_timber_beam)."""
    bm = bmesh.new()
    W, L = 1.70, 7.20
    # Top flat walkable girder slab (strictly Z_max = 0.000)
    add_box(bm, (0, 0, -0.16), (W, L, 0.32), MAT_IVORY_STONE, bevel=0.002, segs=1)
    # Flush gilded bronze centerline & border guide inlays
    add_box(bm, (0, 0, -0.0415), (0.14, L - 0.16, 0.088), MAT_GILDED_BRONZE, bevel=0)
    # Stepped underside carved stone beam keel
    add_box(bm, (0, 0, -0.48), (W * 0.72, L * 0.94, 0.36), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0, -0.76), (W * 0.46, L * 0.82, 0.24), MAT_CLIFF_ROCK, bevel=0.02)
    # Bronze structural cinch bands wrapping beam at intervals
    for by in (-2.75, -1.35, 0.0, 1.35, 2.75):
        add_box(bm, (0, by, -0.42), (W * 0.82, 0.22, 0.56), MAT_GILDED_BRONZE, bevel=0.018)
    # Sculpted cantilevered end stone corbels
    for sy in (-1, 1):
        add_box(bm, (0, sy * (L * 0.43), -0.82), (W * 0.62, 0.68, 0.34), MAT_IVORY_STONE, bevel=0.025)
    return bm, {"mode": "hang-below", "tex_size": 512, "has_emissive": False, "canopy_lobes": []}


def build_cantilever_stone_stairs():
    """Mortise-and-tenon ivory stone L-corner terrace with stepped Eastern Dougong stone brackets."""
    bm = bmesh.new()
    W, L = 2.50, 4.80
    # Flat walkable stone terrace slab (strictly Z_max = 0.000)
    add_box(bm, (0, 0, -0.16), (W, L, 0.32), MAT_IVORY_STONE, bevel=0.002, segs=1)
    # Flush inlaid bronze perimeter frame
    for sx in (-1, 1):
        add_box(bm, (sx * (W * 0.5 - 0.14), 0, -0.0465), (0.09, L - 0.16, 0.098), MAT_GILDED_BRONZE, bevel=0)
    # Sub-cornice fascia
    add_box(bm, (0, 0, -0.38), (W * 0.92, L * 0.94, 0.18), MAT_IVORY_STONE, bevel=0.02)
    # 4-tier stepped Eastern Dougong cantilevered stone brackets underneath
    tiers = [
        (-0.56, 0.82, 0.86, 0.22),
        (-0.80, 0.68, 0.72, 0.26),
        (-1.06, 0.52, 0.56, 0.28),
        (-1.34, 0.34, 0.38, 0.30),
    ]
    for tz, fx, fy, th in tiers:
        add_box(bm, (0, 0, tz), (W * fx, L * fy, th), MAT_IVORY_STONE if tz > -1.0 else MAT_CLIFF_ROCK, bevel=0.022)
    # Cross-beams & bronze mortise pins visible along bracket sides
    for by in (-1.55, 0.0, 1.55):
        add_box(bm, (0, by, -0.58), (W * 0.90, 0.26, 0.22), MAT_GILDED_BRONZE, bevel=0.018)
        add_box(bm, (0, by, -0.84), (W * 0.74, 0.22, 0.20), MAT_IVORY_STONE, bevel=0.015)
    return bm, {"mode": "hang-below", "tex_size": 512, "has_emissive": False, "canopy_lobes": []}


def build_rune_boost_ramp():
    """Flat-surface gilded rune acceleration ramp & banked sky-slide segment (ZERO protruding side lips!)."""
    bm = bmesh.new()
    W, L = 3.90, 3.60
    # Wide flat honed ivory runway slab + flush outer bronze rails strictly within W=3.90 x L=3.60!
    add_box(bm, (0, 0, -0.14), (W, L, 0.28), MAT_IVORY_STONE, bevel=0.002, segs=1)
    for sx in (-1, 1):
        add_box(bm, (sx * (W * 0.5 - 0.16), 0, -0.15), (0.295, L - 0.03, 0.28), MAT_GILDED_BRONZE, bevel=0.022)
        add_box(bm, (sx * (W * 0.5 - 0.09), 0, -0.34), (0.14, L * 0.96, 0.24), MAT_IVORY_STONE, bevel=0.02)
    # Flush inlaid luminous golden-jade directional chevron runes pointing along -Y_blender (+Z_gltf!)
    for cy in (-0.95, 0.0, 0.95):
        for sx in (-1, 1):
            add_box(
                bm,
                (sx * 0.44, cy + 0.12, -0.022),
                (0.95, 0.14, 0.048),
                MAT_RUNE_GOLD,
                bevel=0,
                rot_euler=(0, 0, -sx * 0.52),
            )
    # Central luminous jade spirit guide inlay stripe
    add_box(bm, (0, 0, -0.0215), (0.14, L - 0.24, 0.048), MAT_RUNE_JADE, bevel=0)
    # Sculpted aerodynamic underside stone & bronze keel
    add_box(bm, (0, 0, -0.44), (W * 0.66, L * 0.94, 0.34), MAT_IVORY_STONE, bevel=0.03)
    add_box(bm, (0, 0, -0.68), (W * 0.36, L * 0.86, 0.26), MAT_CLIFF_ROCK, bevel=0.025)
    for by in (-1.2, 0.0, 1.2):
        add_box(bm, (0, by, -0.48), (W * 0.72, 0.16, 0.36), MAT_GILDED_BRONZE, bevel=0.014)
    return bm, {"mode": "hang-below", "tex_size": 1024, "has_emissive": True, "canopy_lobes": []}


def build_carved_pillar():
    """Fluted ivory-stone stepping pillar with bronze capital collar & faceted floating tail."""
    bm = bmesh.new()
    # Flat octagonal-16 stepping cap strictly flush at Z = 0.000
    add_prism(bm, (0, 0, -0.14), 0.94, 1.00, 0.28, sides=64, mat_idx=MAT_IVORY_STONE, bevel=0.002, smooth=False)
    # Flush bronze sun-compass medallion inlaid into top surface
    add_prism(bm, (0, 0, -0.0225), 0.56, 0.56, 0.048, sides=16, mat_idx=MAT_GILDED_BRONZE, bevel=0, smooth=False)
    add_prism(bm, (0, 0, -0.020), 0.42, 0.42, 0.046, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0, smooth=False)
    # Carved gilded bronze necking ring
    add_prism(bm, (0, 0, -0.35), 0.84, 0.90, 0.16, sides=16, mat_idx=MAT_GILDED_BRONZE, bevel=0.018, smooth=False)
    # Fluted classical stone column shaft
    add_prism(bm, (0, 0, -1.35), 0.68, 0.78, 1.88, sides=24, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=True, flute_amp=0.075)
    # Mid-shaft bronze collar
    add_prism(bm, (0, 0, -1.35), 0.80, 0.80, 0.14, sides=16, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
    # Lower carved stone base & tapered floating rock root
    add_prism(bm, (0, 0, -2.35), 0.56, 0.72, 0.26, sides=12, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=False)
    add_faceted_cliff_cone(bm, r_top=0.58, z_top=-2.42, z_bot=-3.60, rings=5, sides=12, seed=201, mat_idx=MAT_CLIFF_ROCK)
    return bm, {"mode": "hang-below", "tex_size": 1024, "has_emissive": False, "canopy_lobes": []}


def build_crumble_rune_slab():
    """Fractured ivory rune stepping disc with glowing warm amber fault seams & bronze containment rim."""
    bm = bmesh.new()
    # Flat 12-sided stone slab strictly flush at Z = 0.000
    add_prism(bm, (0, 0, -0.16), 0.94, 1.02, 0.32, sides=64, mat_idx=MAT_IVORY_STONE, bevel=0.002, smooth=False)
    # Antique bronze outer containment ring flush below top edge
    add_torus_ring(bm, (0, 0, -0.10), 0.96, 0.055, major_seg=24, minor_seg=8, mat_idx=MAT_GILDED_BRONZE)
    # Glowing amber-gold fracture rune fault lines radiating across top face (flush at Z = -0.002)
    for k in range(6):
        ang = (k / 6) * math.pi + 0.22
        add_box(bm, (0, 0, -0.0225), (1.72, 0.065, 0.048), MAT_RUNE_GOLD, bevel=0, rot_euler=(0, 0, ang))
    # Central glowing warning seal medallion
    add_prism(bm, (0, 0, -0.021), 0.28, 0.28, 0.046, sides=12, mat_idx=MAT_RUNE_GOLD, bevel=0, smooth=False)
    add_prism(bm, (0, 0, -0.019), 0.18, 0.18, 0.044, sides=12, mat_idx=MAT_GILDED_BRONZE, bevel=0, smooth=False)
    # Faceted fractured underside cliff shard
    add_faceted_cliff_cone(bm, r_top=0.86, z_top=-0.28, z_bot=-1.05, rings=4, sides=12, seed=301, mat_idx=MAT_CLIFF_ROCK)
    return bm, {"mode": "hang-below", "tex_size": 512, "has_emissive": True, "canopy_lobes": []}


def build_lotus_bounce_dais():
    """Sculpted ancient gilded-ivory Celestial Lotus Bounce Dais (replaces cheap plastic mushroom!)."""
    bm = bmesh.new()
    # Stepped 12-sided ivory & bronze foundation plinth (base strictly at Z = 0.000)
    add_prism(bm, (0, 0, 0.10), 1.48, 1.38, 0.20, sides=12, mat_idx=MAT_IVORY_STONE, bevel=0.025, smooth=False)
    add_prism(bm, (0, 0, 0.24), 1.28, 1.18, 0.12, sides=12, mat_idx=MAT_GILDED_BRONZE, bevel=0.018, smooth=False)
    add_prism(bm, (0, 0, 0.42), 1.04, 0.96, 0.28, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=True)

    # Outer ring of 8 graceful sweeping carved ivory-and-gold lotus petals
    for i in range(8):
        ang = (i / 8) * math.tau
        add_sculpted_lotus_petal(
            bm, angle=ang, r_base=0.68, length=0.92, width=0.76, z_base=0.26, lift=0.38, curl=0.22,
            mat_petal=MAT_IVORY_STONE, mat_gold=MAT_GILDED_BRONZE
        )
    # Inner staggered ring of 8 elevated celadon-jade & gilded-bronze lotus petals
    for i in range(8):
        ang = ((i + 0.5) / 8) * math.tau
        add_sculpted_lotus_petal(
            bm, angle=ang, r_base=0.56, length=0.74, width=0.62, z_base=0.44, lift=0.36, curl=0.18,
            mat_petal=MAT_JADE_STONE, mat_gold=MAT_GILDED_BRONZE
        )

    # Nested flush tesserae. Keep the petal silhouette below the load plane.
    add_prism(bm, (0, 0, 0.96), 1.48, 1.65, 0.16, sides=64, mat_idx=MAT_IVORY_STONE, smooth=False)
    for i, (r, mat) in enumerate([(1.49, MAT_GILDED_BRONZE), (1.41, MAT_JADE_STONE),
                                  (0.92, MAT_IVORY_STONE), (0.71, MAT_RUNE_GOLD), (0.62, MAT_JADE_STONE)]):
        add_prism(bm, (0, 0, 1.04 + i * 0.00065), r, r, 0.001, sides=48, mat_idx=mat, smooth=False)
    return bm, {"mode": "hang-below", "tex_size": 1024, "has_emissive": True, "canopy_lobes": []}


def add_chime(bm, x, y, z, scale):
    for dz, bottom, top, h, material in [
        (0, .025, .025, .34, MAT_GILDED_BRONZE),
        (-.23, .13, .06, .16, MAT_GILDED_BRONZE),
        (-.37, .035, .045, .15, MAT_RUNE_GOLD)]:
        add_prism(bm, (x, y, z+dz*scale), bottom*scale, top*scale, h*scale, sides=8, mat_idx=material)


def build_checkpoint_shrine():
    """Refined mini Eastern Celestial Stone Lantern Altar (radius <= 0.90m, crystal chamber at Z=1.92m)."""
    bm = bmesh.new()
    # Stepped octagonal ivory plinth (base strictly at Z = 0.000)
    add_prism(bm, (0, 0, 0.14), 0.86, 0.78, 0.28, sides=8, mat_idx=MAT_IVORY_STONE, bevel=0.022, smooth=False)
    add_prism(bm, (0, 0, 0.38), 0.68, 0.60, 0.22, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.018, smooth=False)
    # Waist pedestal column
    add_prism(bm, (0, 0, 0.84), 0.46, 0.50, 0.72, sides=8, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=False)
    # Hearth table beneath floating crystal (`Z = 1.28`)
    add_prism(bm, (0, 0, 1.28), 0.74, 0.78, 0.18, sides=8, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=False)
    add_torus_ring(bm, (0, 0, 1.38), 0.38, 0.035, major_seg=16, minor_seg=8, mat_idx=MAT_RUNE_GOLD)
    # Four slender corner stone pillars framing open crystal chamber (Z = 1.35..2.36)
    for i in range(4):
        ang = (i / 4) * math.tau + math.pi * 0.25
        px, py = math.cos(ang) * 0.46, math.sin(ang) * 0.46
        add_box(bm, (px, py, 1.86), (0.13, 0.13, 1.02), MAT_IVORY_STONE, bevel=0.015)
        add_box(bm, (px, py, 1.46), (0.16, 0.16, 0.10), MAT_GILDED_BRONZE, bevel=0.01)
        add_box(bm, (px, py, 2.26), (0.16, 0.16, 0.10), MAT_GILDED_BRONZE, bevel=0.01)
    # Upturned curved octagonal shrine roof canopy (`Z = 2.34..2.92`)
    add_prism(bm, (0, 0, 2.40), 0.88, 0.82, 0.14, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
    add_curved_eave_roof(bm, z_base=2.45, w_x=1.68, d_y=1.68, h_z=0.46, curve_up=0.22, mat_stone=MAT_IVORY_STONE, mat_bronze=MAT_GILDED_BRONZE)
    # Delicate golden lotus-bud spire finial (`Z = 2.92..3.24`)
    add_prism(bm, (0, 0, 3.04), 0.18, 0.04, 0.28, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.01, smooth=True)
    for sign in (-1, 1):
        add_chime(bm, sign*0.69, -0.64, 2.29, 0.72)
    return bm, {"mode": "sit-on-top", "tex_size": 512, "has_emissive": True, "canopy_lobes": []}


def build_sky_torii_arch():
    """Sculpted Eastern Celestial Sky Torii Gate (pillars at X=±1.80, matches StaticPlatform colliders!)."""
    bm = bmesh.new()
    for sx in (-1, 1):
        px = sx * 1.80
        # Stepped octagonal pedestal base (Z = 0.00..0.72)
        add_prism(bm, (px, 0, 0.18), 0.56, 0.50, 0.36, sides=8, mat_idx=MAT_IVORY_STONE, bevel=0.025, smooth=False)
        add_prism(bm, (px, 0, 0.50), 0.46, 0.42, 0.30, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.02, smooth=False)
        # Fluted tapered monumental column (Z = 0.62..4.42)
        add_prism(bm, (px, 0, 2.52), 0.40, 0.34, 3.80, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=True, flute_amp=0.06)
        # Mid & top bronze bands
        add_prism(bm, (px, 0, 2.40), 0.42, 0.42, 0.14, sides=12, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
        add_prism(bm, (px, 0, 4.30), 0.48, 0.44, 0.24, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.02, smooth=False)
    # Lower horizontal carved tie-beam (`Nuki` at Z = 3.62)
    add_box(bm, (0, 0, 3.62), (4.85, 0.44, 0.36), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0, 3.62), (5.05, 0.48, 0.12), MAT_GILDED_BRONZE, bevel=0.015)
    # Central inscribed golden celestial tablet (`Gakuzuka`)
    add_box(bm, (0, 0, 4.08), (0.64, 0.38, 0.62), MAT_GILDED_BRONZE, bevel=0.025)
    add_box(bm, (0, 0, 4.08), (0.36, 0.42, 0.36), MAT_RUNE_GOLD, bevel=0.01)
    # Sweeping upturned upper celestial crown lintel (`Kasagi` at Z = 4.38..4.98)
    add_box(bm, (0, 0, 4.52), (4.40, 0.78, 0.34), MAT_IVORY_STONE, bevel=0.03)
    add_curved_eave_roof(bm, z_base=4.56, w_x=6.10, d_y=1.18, h_z=0.34, curve_up=0.32, mat_stone=MAT_IVORY_STONE, mat_bronze=MAT_GILDED_BRONZE)
    return bm, {"mode": "sit-on-top", "tex_size": 1024, "has_emissive": True, "canopy_lobes": []}


def build_aqueduct_arch():
    """Classical Stone Sky-Aqueduct Portal Arch (pillars at X=±2.05, matches StaticPlatform colliders!)."""
    bm = bmesh.new()
    for sx in (-1, 1):
        px = sx * 2.05
        add_box(bm, (px, 0, 0.22), (1.06, 1.06, 0.44), MAT_IVORY_STONE, bevel=0.028)
        add_box(bm, (px, 0, 1.65), (0.86, 0.88, 2.48), MAT_IVORY_STONE, bevel=0.025)
        add_box(bm, (px, 0, 1.65), (0.92, 0.94, 0.14), MAT_GILDED_BRONZE, bevel=0.015)
        add_box(bm, (px, 0, 2.95), (1.04, 1.04, 0.24), MAT_IVORY_STONE, bevel=0.022)
    # Semicircular voussoir portal arch (Z = 2.95..4.48)
    r_arch = 1.88
    n_vous = 11
    for k in range(n_vous):
        tm = 0.08 + ((k + 0.5) / n_vous) * (math.pi - 0.16)
        is_key = (k == n_vous // 2)
        vx = math.cos(tm) * r_arch
        vz = 2.75 + math.sin(tm) * 1.55
        add_box(
            bm,
            (vx, 0, vz),
            (0.42, 0.92 if is_key else 0.84, 0.44 if is_key else 0.34),
            MAT_IVORY_STONE,
            bevel=0.02,
            rot_euler=(0, -(tm - math.pi * 0.5), 0),
        )
        if is_key:
            add_box(bm, (vx, 0, vz), (0.22, 0.98, 0.30), MAT_JADE_STONE, bevel=0.015)
    # Classical stone water-channel entablature crowning the arch (`Z = 4.38..4.92`)
    add_box(bm, (0, 0, 4.50), (5.50, 1.04, 0.36), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0, 4.74), (5.75, 1.16, 0.18), MAT_GILDED_BRONZE, bevel=0.02)
    add_box(bm, (0, 0, 4.50), (4.60, 1.08, 0.12), MAT_JADE_STONE, bevel=0.01)
    return bm, {"mode": "sit-on-top", "tex_size": 512, "has_emissive": False, "canopy_lobes": []}


def build_alpine_shrine_arch():
    """High-altitude serene alabaster-ivory Mountain Sanctuary Gate (pillars at X=±2.05)."""
    bm = bmesh.new()
    for sx in (-1, 1):
        px = sx * 2.05
        add_box(bm, (px, 0, 0.22), (1.04, 1.04, 0.44), MAT_ALPINE_STONE, bevel=0.028)
        add_prism(bm, (px, 0, 2.20), 0.44, 0.38, 3.60, sides=8, mat_idx=MAT_ALPINE_STONE, bevel=0.022, smooth=False)
        add_prism(bm, (px, 0, 2.15), 0.46, 0.46, 0.14, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
        add_box(bm, (px, 0, 4.02), (0.96, 0.96, 0.24), MAT_GILDED_BRONZE, bevel=0.02)
    add_box(bm, (0, 0, 3.72), (5.10, 0.56, 0.32), MAT_ALPINE_STONE, bevel=0.02)
    add_curved_eave_roof(bm, z_base=4.14, w_x=6.20, d_y=1.42, h_z=0.68, curve_up=0.28, mat_stone=MAT_ALPINE_STONE, mat_bronze=MAT_GILDED_BRONZE)
    add_torus_ring(bm, (0, 0, 5.18), 0.32, 0.055, major_seg=20, minor_seg=8, mat_idx=MAT_GILDED_BRONZE, rot_euler=(math.pi * 0.5, 0, 0))
    return bm, {"mode": "sit-on-top", "tex_size": 512, "has_emissive": False, "canopy_lobes": []}


def build_celestial_ruin_arch():
    """
    Multi-Route Celestial Ruin Gauntlet Gatehouse — EXACT 0.000m collider match:
    - Twin pillars at X = ±2.45 (halfW=0.56, halfD=0.58)
    - Outer flanking eave mantle walkways strictly flat at Z = 2.650m (X = ±3.45, halfW=0.82, halfD=0.92)
    - High speedrun roof beam walkway strictly flat at Z = 4.900m (X ∈ [-3.90, +3.90], halfD=0.90)
    """
    bm = bmesh.new()
    for sx in (-1, 1):
        px = sx * 2.45
        # Monumental bevelled sanctuary column (base at Z = 0.000)
        add_box(bm, (px, 0, 0.26), (1.16, 1.20, 0.52), MAT_IVORY_STONE, bevel=0.03)
        add_box(bm, (px, 0, 2.38), (1.02, 1.06, 3.76), MAT_IVORY_STONE, bevel=0.03)
        # Decorative bronze bands on column
        for bz in (1.20, 3.35):
            add_box(bm, (px, 0, bz), (1.10, 1.14, 0.14), MAT_GILDED_BRONZE, bevel=0.015)

        # Flanking outer eave mantle shelf — FLAT WALKABLE TOP STRICTLY AT Z = 2.650m!
        ex = sx * 3.45
        add_box(bm, (ex, 0, 2.650 - 0.22), (1.64, 1.80, 0.44), MAT_IVORY_STONE, bevel=0.02)
        # Flush bronze step-edge trim (strictly below 2.650)
        add_box(bm, (ex, 0, 2.650 - 0.05), (1.66, 1.82, 0.095), MAT_GILDED_BRONZE, bevel=0.01)
        # Cantilevered Dougong stone brackets supporting the eave underneath
        add_box(bm, (sx * 3.18, 0, 2.04), (0.98, 1.38, 0.36), MAT_IVORY_STONE, bevel=0.02)
        add_box(bm, (sx * 3.00, 0, 1.72), (0.58, 1.02, 0.28), MAT_CLIFF_ROCK, bevel=0.02)

    # Arch haunch brackets supporting main high roof beam
    for sx in (-1, 1):
        add_box(bm, (sx * 1.55, 0, 3.92), (0.95, 1.25, 0.56), MAT_IVORY_STONE, bevel=0.025)
    # Grand Overhead Speedrun Roof Beam Walkway — FLAT WALKABLE TOP STRICTLY AT Z = 4.900m!
    add_box(bm, (0, 0, 4.900 - 0.34), (7.80, 1.80, 0.68), MAT_IVORY_STONE, bevel=0.022)
    # Flush bronze inlaid runway trim along top edges (Z_max = 4.899)
    for sy in (-1, 1):
        add_box(bm, (0, sy * 0.78, 4.900 - 0.048), (7.74, 0.14, 0.094), MAT_GILDED_BRONZE, bevel=0.008)
    # Lower cornice molding & fascia bronze rune plaques on front/back faces (strictly below Z = 4.86)
    add_box(bm, (0, 0, 4.18), (7.20, 1.50, 0.22), MAT_GILDED_BRONZE, bevel=0.018)
    for sy in (-1, 1):
        add_box(bm, (0, sy * 0.91, 4.54), (1.20, 0.08, 0.32), MAT_GILDED_BRONZE, bevel=0.012)
        add_box(bm, (0, sy * 0.93, 4.54), (0.76, 0.06, 0.14), MAT_RUNE_GOLD, bevel=0.006)
    return bm, {"mode": "sit-on-top", "tex_size": 1024, "has_emissive": True, "canopy_lobes": []}


def build_summit_sky_temple():
    """
    656m / 671.5m Grand Summit Heaven-Gate Temple Landmark (`登顶天门神殿`)!
    EXACT collider parity with LevelBuilder.tsx (mounted at [x, y, z - 3.4]):
    - Front fluted pillars at X_gltf = ±2.45, Z_gltf = +0.70  -> Blender (X=±2.45, Y=-0.70)
    - Rear temple sanctuary wall at Z_gltf = -1.55 (halfX=3.4, halfZ=0.85) -> Blender Y=+1.55
    """
    bm = bmesh.new()
    # 1. Three-tier stepped monumental ivory-marble sanctuary dais (base strictly Z = 0.000, fits cleanly inside 11.8m summit deck!)
    add_box(bm, (0, 0.45, 0.12), (7.60, 3.85, 0.24), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0.52, 0.34), (6.90, 3.35, 0.20), MAT_IVORY_STONE, bevel=0.022)
    add_box(bm, (0, 0.52, 0.45), (7.02, 3.47, 0.07), MAT_GILDED_BRONZE, bevel=0.01)

    # 2. Twin Monumental Front Heaven-Gate Fluted Columns at Blender (X=±2.45, Y=-0.70)
    for sx in (-1, 1):
        px, py = sx * 2.45, -0.70
        add_prism(bm, (px, py, 0.60), 0.56, 0.50, 0.44, sides=12, mat_idx=MAT_IVORY_STONE, bevel=0.025, smooth=False)
        add_prism(bm, (px, py, 0.88), 0.48, 0.46, 0.16, sides=12, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
        add_prism(bm, (px, py, 2.95), 0.42, 0.37, 4.00, sides=20, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=True, flute_amp=0.07)
        for bz in (1.95, 3.65, 4.82):
            add_prism(bm, (px, py, bz), 0.44, 0.44, 0.14, sides=16, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)
        add_box(bm, (px, py, 5.06), (1.02, 1.02, 0.32), MAT_IVORY_STONE, bevel=0.025)

    # 3. Rear Celestial Sanctuary Screen Wall & Colonnade at Blender Y = +1.55 (X ∈ [-3.3, +3.3])
    # Side sanctuary pylons & coffered marble screen flanking central Heaven-Gate portal niche
    for sx in (-1, 1):
        add_box(bm, (sx * 2.25, 1.55, 2.70), (2.10, 1.35, 4.50), MAT_IVORY_STONE, bevel=0.03)
        add_box(bm, (sx * 2.25, 1.55, 1.15), (2.20, 1.44, 0.16), MAT_GILDED_BRONZE, bevel=0.015)
        add_box(bm, (sx * 2.25, 1.55, 4.25), (2.20, 1.44, 0.16), MAT_GILDED_BRONZE, bevel=0.015)
        # Fluted engaged half-columns on front of screen wall
        for cx in (sx * 1.42, sx * 3.02):
            add_prism(bm, (cx, 0.85, 2.75), 0.34, 0.30, 4.40, sides=16, mat_idx=MAT_IVORY_STONE, bevel=0.018, smooth=True, flute_amp=0.06)
    # Central sanctuary back wall & luminous golden solar portal relief niche
    add_box(bm, (0, 1.85, 2.70), (2.60, 0.72, 4.50), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 1.44, 2.55), (1.65, 0.16, 3.25), MAT_GILDED_BRONZE, bevel=0.02)
    add_box(bm, (0, 1.38, 2.55), (1.15, 0.10, 2.65), MAT_RUNE_GOLD, bevel=0.01)
    # Central altar pedestal table inside portal
    add_prism(bm, (0, 0.75, 0.88), 0.72, 0.62, 0.86, sides=8, mat_idx=MAT_IVORY_STONE, bevel=0.02, smooth=False)
    add_prism(bm, (0, 0.75, 1.35), 0.76, 0.76, 0.12, sides=8, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=False)

    # 4. Grand Architrave Tie-Beams connecting Front Columns to Rear Sanctuary Wall
    add_box(bm, (0, -0.70, 5.34), (6.40, 0.86, 0.42), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 1.55, 5.34), (7.10, 1.42, 0.46), MAT_IVORY_STONE, bevel=0.025)
    for sx in (-1, 1):
        add_box(bm, (sx * 2.45, 0.42, 5.34), (0.84, 3.00, 0.42), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0.42, 5.56), (7.40, 3.80, 0.16), MAT_GILDED_BRONZE, bevel=0.018)

    # 5. Double-Tier Sweeping Upturned Celestial Heaven-Gate Roof (`重檐天门殿顶`)
    add_curved_eave_roof(bm, z_base=5.62, w_x=8.90, d_y=4.85, h_z=1.18, curve_up=0.45, mat_stone=MAT_IVORY_STONE, mat_bronze=MAT_GILDED_BRONZE)
    # Upper clerestory shrine drum (`Z = 6.50..7.30`)
    add_box(bm, (0, 0.42, 6.86), (4.60, 2.40, 0.86), MAT_IVORY_STONE, bevel=0.025)
    add_box(bm, (0, 0.42, 6.86), (4.72, 2.52, 0.22), MAT_GILDED_BRONZE, bevel=0.018)
    add_box(bm, (0, -0.84, 6.86), (1.40, 0.08, 0.34), MAT_RUNE_GOLD, bevel=0.01)
    # Upper crown curved roof (`Z = 7.25..8.35`)
    add_curved_eave_roof(bm, z_base=7.24, w_x=6.20, d_y=3.35, h_z=0.98, curve_up=0.38, mat_stone=MAT_IVORY_STONE, mat_bronze=MAT_GILDED_BRONZE)

    # 6. Monumental Golden Celestial Armillary Sun-Halo Crest crowning the Temple Peak (`Z = 8.4..10.3`)
    add_prism(bm, (0, 0.42, 8.42), 0.42, 0.24, 0.42, sides=12, mat_idx=MAT_GILDED_BRONZE, bevel=0.015, smooth=True)
    add_torus_ring(bm, (0, 0.42, 9.48), 0.96, 0.10, major_seg=28, minor_seg=10, mat_idx=MAT_GILDED_BRONZE, rot_euler=(math.pi * 0.5, 0, 0))
    add_torus_ring(bm, (0, 0.42, 9.48), 0.68, 0.065, major_seg=24, minor_seg=8, mat_idx=MAT_RUNE_GOLD, rot_euler=(math.pi * 0.5, 0.45, 0))
    add_torus_ring(bm, (0, 0.42, 9.48), 0.68, 0.065, major_seg=24, minor_seg=8, mat_idx=MAT_GILDED_BRONZE, rot_euler=(math.pi * 0.5, -0.45, 0.65))
    for sign in (-1, 1):
        add_chime(bm, sign*3.51, -1.03, 4.86, 1.6)
    return bm, {"mode": "sit-on-top", "tex_size": 1024, "has_emissive": True, "canopy_lobes": []}


def build_sky_tree(variant: str):
    """
    Stylized Zelda: TotK × Ghibli Ancient Sky Tree (smooth graceful trunk + clumped billowing cloud canopy,
    ZERO messy dead twigs, ZERO realistic alpha-card clutter!).
    Base radius ~0.30m matching StylizedLeafTrees CylinderCollider(1.45*s, 0.34*s)!
    """
    bm = bmesh.new()
    canopy_lobes = []

    if variant == "jade":
        leaf_mat = MAT_LEAF_JADE
        # Graceful gently arching ancient sky-meadow tree trunk + 3 clean boughs
        add_curved_branch(bm, [(0, 0, -0.04), (0.05, 0.02, 0.95), (-0.08, 0.06, 2.05), (0.04, -0.04, 3.10)], [0.32, 0.23, 0.17, 0.10], 8)
        # 3 soft flared roots grounded cleanly at Z=0
        for a in (0.2, 2.3, 4.4):
            add_curved_branch(bm, [(0, 0, 0.38), (math.cos(a) * 0.34, math.sin(a) * 0.34, 0.12), (math.cos(a) * 0.56, math.sin(a) * 0.56, 0.0)], [0.13, 0.09, 0.04], 6)
        add_curved_branch(bm, [(-0.04, 0.04, 1.95), (0.68, 0.42, 2.58), (1.18, 0.66, 2.95)], [0.14, 0.10, 0.05], 6)
        add_curved_branch(bm, [(-0.06, 0.05, 2.25), (-0.75, -0.35, 2.88), (-1.22, -0.52, 3.30)], [0.13, 0.09, 0.05], 6)
        add_curved_branch(bm, [(0.02, -0.02, 2.55), (0.18, -0.78, 3.25), (0.28, -1.12, 3.68)], [0.12, 0.08, 0.045], 6)

        specs = [
            # Lush layered 12-cluster billowing Ghibli/Zelda jade crown
            ((1.18, 0.62, 3.22), (0.98, 0.92, 0.62), 501),
            ((1.62, 0.32, 3.05), (0.72, 0.68, 0.48), 502),
            ((0.86, 1.12, 3.38), (0.78, 0.74, 0.52), 503),
            ((-1.22, -0.48, 3.48), (1.02, 0.94, 0.64), 504),
            ((-1.62, -0.10, 3.25), (0.74, 0.70, 0.48), 505),
            ((-0.82, -0.96, 3.65), (0.82, 0.76, 0.54), 506),
            ((0.26, -1.10, 3.88), (0.96, 0.90, 0.60), 507),
            ((0.72, -0.78, 3.72), (0.74, 0.70, 0.50), 508),
            ((-0.34, 0.92, 3.68), (0.88, 0.82, 0.56), 509),
            ((0.02, 0.08, 4.35), (1.18, 1.12, 0.74), 510),
            ((0.55, 0.25, 4.18), (0.82, 0.78, 0.56), 511),
            ((-0.52, -0.18, 4.12), (0.84, 0.80, 0.56), 512),
        ]
    elif variant == "ginkgo":
        leaf_mat = MAT_LEAF_GINKGO
        # Iconic Tears of the Kingdom Great Sky Island sweeping golden ginkgo silhouette
        add_curved_branch(bm, [(0, 0, -0.04), (0.14, 0.06, 0.90), (-0.12, 0.16, 1.95), (-0.26, 0.10, 3.05)], [0.31, 0.22, 0.16, 0.095], 8)
        for a in (0.6, 2.7, 4.8):
            add_curved_branch(bm, [(0, 0, 0.36), (math.cos(a) * 0.36, math.sin(a) * 0.36, 0.10), (math.cos(a) * 0.58, math.sin(a) * 0.58, 0.0)], [0.12, 0.085, 0.04], 6)
        add_curved_branch(bm, [(0.02, 0.10, 1.80), (0.85, -0.22, 2.42), (1.46, -0.35, 2.72)], [0.13, 0.09, 0.045], 6)
        add_curved_branch(bm, [(-0.14, 0.14, 2.25), (-0.95, -0.25, 2.86), (-1.42, -0.42, 3.22)], [0.12, 0.085, 0.045], 6)
        add_curved_branch(bm, [(-0.20, 0.12, 2.65), (0.24, 0.76, 3.38), (0.42, 1.05, 3.82)], [0.11, 0.075, 0.04], 6)

        # Wide terraced golden cloud pads (12 overlapping clusters!)
        specs = [
            ((1.42, -0.32, 2.92), (1.08, 0.96, 0.50), 601),
            ((1.88, -0.05, 2.80), (0.76, 0.70, 0.42), 602),
            ((1.02, -0.82, 3.05), (0.82, 0.76, 0.44), 603),
            ((-1.38, -0.38, 3.42), (1.06, 0.96, 0.52), 604),
            ((-1.82, -0.05, 3.28), (0.76, 0.72, 0.42), 605),
            ((-0.92, -0.88, 3.55), (0.82, 0.78, 0.44), 606),
            ((0.38, 1.02, 3.98), (1.02, 0.94, 0.50), 607),
            ((-0.24, 1.12, 3.86), (0.80, 0.76, 0.44), 608),
            ((0.92, 0.62, 3.82), (0.78, 0.74, 0.44), 609),
            ((-0.18, 0.06, 4.28), (1.22, 1.12, 0.62), 610),
            ((0.46, -0.18, 4.12), (0.86, 0.82, 0.48), 611),
            ((-0.68, 0.32, 4.08), (0.84, 0.78, 0.46), 612),
        ]
    else:  # alpine
        leaf_mat = MAT_LEAF_ALPINE
        # Serene high-altitude layered cloud-pine / cypress
        add_curved_branch(bm, [(0, 0, -0.04), (-0.08, 0.05, 1.05), (0.12, -0.06, 2.25), (-0.06, 0.04, 3.50), (0.0, 0.0, 4.35)], [0.30, 0.22, 0.16, 0.11, 0.06], 8)
        for a in (0.1, 2.2, 4.3):
            add_curved_branch(bm, [(0, 0, 0.34), (math.cos(a) * 0.34, math.sin(a) * 0.34, 0.10), (math.cos(a) * 0.54, math.sin(a) * 0.54, 0.0)], [0.12, 0.08, 0.04], 6)
        add_curved_branch(bm, [(0.05, -0.03, 1.95), (0.82, 0.30, 2.15), (1.32, 0.42, 2.28)], [0.12, 0.08, 0.04], 6)
        add_curved_branch(bm, [(0.08, -0.04, 2.75), (-0.75, -0.35, 2.98), (-1.22, -0.48, 3.12)], [0.11, 0.075, 0.04], 6)

        specs = [
            ((1.22, 0.38, 2.44), (0.98, 0.90, 0.44), 701),
            ((0.68, 0.85, 2.52), (0.76, 0.72, 0.38), 702),
            ((-1.16, -0.44, 3.24), (0.98, 0.90, 0.46), 703),
            ((-0.62, -0.86, 3.32), (0.78, 0.74, 0.40), 704),
            ((0.46, -0.62, 3.74), (0.92, 0.86, 0.44), 705),
            ((-0.34, 0.62, 3.88), (0.86, 0.80, 0.42), 706),
            ((0.52, 0.32, 4.22), (0.78, 0.74, 0.42), 707),
            ((-0.44, -0.22, 4.30), (0.78, 0.74, 0.42), 708),
            ((-0.04, 0.04, 4.76), (1.02, 0.96, 0.58), 709),
        ]

    for c, r, sd in specs:
        canopy_lobes.append(add_stylized_canopy_lobe(bm, c, r, sd, leaf_mat, subdiv=2))
    return bm, {"mode": "sit-on-top", "tex_size": 512, "has_emissive": False, "canopy_lobes": canopy_lobes}


def build_sky_bush():
    """Soft 7-lobe stylized Zelda/Ghibli meadow shrub cluster (base at Z=0.000)."""
    bm = bmesh.new()
    lobes = []
    for c, r, sd in [
        ((0.0, 0.0, 0.44), (0.58, 0.54, 0.44), 801),
        ((0.44, 0.22, 0.34), (0.42, 0.40, 0.34), 802),
        ((-0.42, -0.18, 0.32), (0.42, 0.38, 0.32), 803),
        ((0.08, -0.40, 0.34), (0.38, 0.38, 0.32), 804),
        ((-0.18, 0.38, 0.35), (0.38, 0.36, 0.32), 805),
        ((0.26, -0.14, 0.56), (0.36, 0.34, 0.30), 806),
        ((-0.22, 0.08, 0.54), (0.36, 0.35, 0.30), 807),
    ]:
        lobes.append(add_stylized_canopy_lobe(bm, c, r, sd, MAT_LEAF_JADE, subdiv=2))
    # Flatten any vertices dipping below Z = 0.000
    for v in bm.verts:
        if v.co.z < 0.0:
            v.co.z = 0.0
    return bm, {"mode": "sit-on-top", "tex_size": 512, "has_emissive": False, "canopy_lobes": lobes}


ASSET_REGISTRY = [
    ("v11_sky_island_base", build_sky_island_base),
    ("v11_stone_arch_bridge", build_stone_arch_bridge),
    ("v11_carved_stone_beam", build_carved_stone_beam),
    ("v11_cantilever_stone_stairs", build_cantilever_stone_stairs),
    ("v11_rune_boost_ramp", build_rune_boost_ramp),
    ("v11_carved_pillar", build_carved_pillar),
    ("v11_crumble_rune_slab", build_crumble_rune_slab),
    ("v11_lotus_bounce_dais", build_lotus_bounce_dais),
    ("v11_checkpoint_shrine", build_checkpoint_shrine),
    ("v11_sky_torii_arch", build_sky_torii_arch),
    ("v11_aqueduct_arch", build_aqueduct_arch),
    ("v11_alpine_shrine_arch", build_alpine_shrine_arch),
    ("v11_celestial_ruin_arch", build_celestial_ruin_arch),
    ("v11_summit_sky_temple", build_summit_sky_temple),
    ("v11_sky_tree_jade", lambda: build_sky_tree("jade")),
    ("v11_sky_tree_ginkgo", lambda: build_sky_tree("ginkgo")),
    ("v11_sky_tree_alpine", lambda: build_sky_tree("alpine")),
    ("v11_sky_bush", build_sky_bush),
]


# =============================================================================
# 5. Cycles OptiX GPU Baking, ORM Packing, glTF Export & Compression
# =============================================================================
def apply_canopy_spherical_normals(obj, canopy_lobes):
    """Transfers smooth outward radial normals onto stylized foliage lobes (velvety Ghibli/Zelda shading!)."""
    if not canopy_lobes:
        return
    mesh = obj.data
    leaf_mats = {MAT_LEAF_JADE, MAT_LEAF_GINKGO, MAT_LEAF_ALPINE}
    mesh.update()
    corner_normals = mesh.corner_normals
    custom_normals = []
    for poly in mesh.polygons:
        is_leaf = poly.material_index in leaf_mats
        for loop_idx in poly.loop_indices:
            loop = mesh.loops[loop_idx]
            if not is_leaf:
                n_vec = corner_normals[loop_idx].vector
                custom_normals.append((float(n_vec.x), float(n_vec.y), float(n_vec.z)))
                continue
            vco = mesh.vertices[loop.vertex_index].co
            best_c = canopy_lobes[0][0]
            best_r = canopy_lobes[0][1]
            best_d = 1e9
            for lc, lr in canopy_lobes:
                d = ((vco.x - lc.x) / max(lr.x, 0.1)) ** 2 + ((vco.y - lc.y) / max(lr.y, 0.1)) ** 2 + ((vco.z - lc.z) / max(lr.z, 0.1)) ** 2
                if d < best_d:
                    best_d = d
                    best_c = lc
                    best_r = lr
            origin = Vector((best_c.x, best_c.y, best_c.z - best_r.z * 0.30))
            n = vco - origin
            if n.length < 1e-4:
                n = Vector((0, 0, 1))
            else:
                n.normalize()
            custom_normals.append((float(n.x), float(n.y), float(n.z)))
    mesh.normals_split_custom_set(custom_normals)


def normalize_mesh_anchor(bm, mode: str):
    """Snaps exact Z anchor to 0.000 (hang-below: max_Z == 0.000, sit-on-top: min_Z == 0.000)."""
    zs = [v.co.z for v in bm.verts]
    z_min, z_max = min(zs), max(zs)
    dz = -z_max if mode == "hang-below" else -z_min
    if abs(dz) > 1e-6:
        bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0.0, 0.0, dz)))


def route_all_materials_for_pass(obj, mode: str, target_img):
    """Routes every procedural material slot on obj to BAKE_EMIT (for EMIT pass) or BSDF (for AO/NORMAL)."""
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        out_node = nt.nodes["OUT"]
        bsdf = nt.nodes["BSDF"]
        emit = nt.nodes["BAKE_EMIT"]

        # Prepare active bake image target node
        tex = nt.nodes.get("__BAKE_IMG__")
        if tex is None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.name = "__BAKE_IMG__"
        tex.image = target_img
        nt.nodes.active = tex

        for lk in list(out_node.inputs["Surface"].links):
            nt.links.remove(lk)

        if mode in ("AO", "NORMAL"):
            nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])
        else:
            for lk in list(emit.inputs["Color"].links):
                nt.links.remove(lk)
            port_node = nt.nodes[mode]
            out_sock = port_node.outputs[2] if port_node.type == "MIX" else port_node.outputs[0]
            nt.links.new(out_sock, emit.inputs["Color"])
            nt.links.new(emit.outputs["Emission"], out_node.inputs["Surface"])


def bake_pass_array(obj, bake_type: str, route_mode: str, tex_size: int, samples: int) -> np.ndarray:
    scene = bpy.context.scene
    scene.cycles.samples = samples
    img = bpy.data.images.new(f"Bake_{route_mode}", width=tex_size, height=tex_size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    route_all_materials_for_pass(obj, route_mode, img)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    if bake_type == "NORMAL":
        bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", margin=10)
    elif bake_type == "AO":
        bpy.ops.object.bake(type="AO", margin=10)
    else:
        bpy.ops.object.bake(type="EMIT", margin=10)

    px = np.empty(tex_size * tex_size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    arr = px.reshape((tex_size, tex_size, 4))[:, :, :3].copy()
    arr = np.flipud(arr)
    bpy.data.images.remove(img)
    return arr


def get_or_create_gltf_ao_nodegroup():
    """Creates official Blender glTF 2.0 `glTF Material Output` node group for packed ORM Occlusion."""
    ng = bpy.data.node_groups.get("glTF Material Output")
    if ng is not None:
        return ng
    ng = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    ng.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    in_node = ng.nodes.new("NodeGroupInput")
    in_node.location = (-200, 0)
    return ng


def assign_baked_gltf_material(obj, name: str, albedo_path: Path, normal_path: Path, orm_path: Path, emissive_path: Path | None):
    mat = bpy.data.materials.new(f"{name}_pbr")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    # Albedo (sRGB)
    img_a = bpy.data.images.load(str(albedo_path))
    img_a.colorspace_settings.name = "sRGB"
    tex_a = nt.nodes.new("ShaderNodeTexImage")
    tex_a.image = img_a
    nt.links.new(tex_a.outputs["Color"], bsdf.inputs["Base Color"])

    # Normal (Non-Color)
    img_n = bpy.data.images.load(str(normal_path))
    img_n.colorspace_settings.name = "Non-Color"
    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_n
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    # Packed ORM (R=AO, G=Roughness, B=Metallic)
    img_orm = bpy.data.images.load(str(orm_path))
    img_orm.colorspace_settings.name = "Non-Color"
    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.image = img_orm
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    gltf_out = nt.nodes.new("ShaderNodeGroup")
    gltf_out.node_tree = get_or_create_gltf_ao_nodegroup()
    nt.links.new(sep.outputs["Red"], gltf_out.inputs["Occlusion"])

    # Optional Emissive (sRGB)
    if emissive_path is not None and emissive_path.exists():
        img_e = bpy.data.images.load(str(emissive_path))
        img_e.colorspace_settings.name = "sRGB"
        tex_e = nt.nodes.new("ShaderNodeTexImage")
        tex_e.image = img_e
        nt.links.new(tex_e.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.85

    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.material_index = 0


def inspect_glb_bbox_and_tris(glb_path: Path):
    """Parses glTF 2.0 binary header to read exact Y-up bounding box and triangle count."""
    data = glb_path.read_bytes()
    magic, version, total_len = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67, f"Invalid GLB magic in {glb_path}"
    json_len, json_type = struct.unpack_from("<II", data, 12)
    gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))

    mn = [1e9, 1e9, 1e9]
    mx = [-1e9, -1e9, -1e9]
    tris = 0
    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            pos_acc = gltf["accessors"][prim["attributes"]["POSITION"]]
            pmin, pmax = pos_acc["min"], pos_acc["max"]
            for i in range(3):
                mn[i] = min(mn[i], pmin[i])
                mx[i] = max(mx[i], pmax[i])
            if "indices" in prim:
                tris += gltf["accessors"][prim["indices"]]["count"] // 3
            else:
                tris += pos_acc["count"] // 3
    size = [round(mx[i] - mn[i], 4) for i in range(3)]
    return {
        "min": [round(v, 4) for v in mn],
        "max": [round(v, 4) for v in mx],
        "size": size,
        "tris": int(tris),
    }


def save_png(arr_01: np.ndarray, path: Path):
    u8 = np.clip(np.round(arr_01 * 255.0), 0, 255).astype(np.uint8)
    Image.fromarray(u8, mode="RGB").save(path, format="PNG", compress_level=3)


def bake_and_export_asset(name: str, builder_fn):
    t0 = time.time()
    # Clear existing scene objects (keep materials cached!)
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)

    bm, cfg = builder_fn()
    if name in {"v11_stone_arch_bridge", "v11_carved_stone_beam", "v11_cantilever_stone_stairs", "v11_rune_boost_ramp"}:
        width = max(v.co.x for v in bm.verts)
        for sign in (-1, 1):
            for j in range(-2, 3):
                add_box(bm, (sign*(width-.039), j*.61, -.18), (.07,.14,.14),
                        MAT_GILDED_BRONZE, bevel=.012, rot_euler=(math.pi/4,0,0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    normalize_mesh_anchor(bm, cfg["mode"])

    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    # CRITICAL: attach ALL 11 procedural material slots BEFORE bm.to_mesh(mesh)
    # so Blender preserves every face's material_index (bronze, cliff rock, runes, foliage, bark)!
    attach_material_palette(obj)
    bm.to_mesh(mesh)
    bm.free()
    apply_canopy_spherical_normals(obj, cfg["canopy_lobes"])

    # Clean Smart UV Project for 0-overlap Cycles baking
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(62.0), island_margin=0.015, area_weight=0.25, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode="OBJECT")

    tex_size = cfg["tex_size"]
    albedo_lin = bake_pass_array(obj, "EMIT", "PORT_ALBEDO", tex_size, EMIT_SAMPLES)
    rough_arr = bake_pass_array(obj, "EMIT", "PORT_ROUGH", tex_size, EMIT_SAMPLES)[:, :, 0]
    metal_arr = bake_pass_array(obj, "EMIT", "PORT_METAL", tex_size, EMIT_SAMPLES)[:, :, 0]
    ao_arr = bake_pass_array(obj, "AO", "AO", tex_size, AO_SAMPLES)[:, :, 0]
    normal_arr = bake_pass_array(obj, "NORMAL", "NORMAL", tex_size, EMIT_SAMPLES)

    emissive_path = None
    if cfg["has_emissive"]:
        emissive_lin = bake_pass_array(obj, "EMIT", "PORT_EMISSIVE", tex_size, EMIT_SAMPLES)
        if float(emissive_lin.max()) > 0.02:
            emissive_path = RAW_DIR / f"{name}_emissive.png"
            save_png(linear_to_srgb_arr(emissive_lin), emissive_path)

    # Composite subtle luminous cool-stone Zelda AO (28%) into Albedo so shadows never look muddy
    ao_clamped = np.clip(ao_arr, 0.25, 1.0)
    shadow_tint = np.array([0.66, 0.70, 0.80], dtype=np.float32)[None, None, :]
    ao_factor = shadow_tint + (1.0 - shadow_tint) * ao_clamped[:, :, None]
    albedo_baked = albedo_lin * (0.72 + 0.28 * ao_factor)

    albedo_path = RAW_DIR / f"{name}_albedo.png"
    normal_path = RAW_DIR / f"{name}_normal.png"
    orm_path = RAW_DIR / f"{name}_orm.png"

    save_png(linear_to_srgb_arr(albedo_baked), albedo_path)
    save_png(np.clip(normal_arr, 0.0, 1.0), normal_path)
    orm_rgb = np.stack([ao_clamped, np.clip(rough_arr, 0.08, 0.98), np.clip(metal_arr, 0.0, 1.0)], axis=-1)
    save_png(orm_rgb, orm_path)

    # Switch object to single clean baked glTF PBR material & export raw GLB
    assign_baked_gltf_material(obj, name, albedo_path, normal_path, orm_path, emissive_path)

    raw_glb = RAW_DIR / f"{name}_raw.glb"
    final_glb = OUT_DIR / f"{name}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(raw_glb),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_normals=True,
        export_tangents=False,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )

    # Compress with gltf-transform: Draco geometry + WebP textures!
    gltf_cli = os.environ.get("V11_GLTF_TRANSFORM", "gltf-transform")
    cmd = [
        *(["node", gltf_cli] if gltf_cli.endswith(".js") else [gltf_cli]),
        "optimize",
        str(raw_glb),
        str(final_glb),
        "--compress",
        "draco",
        "--texture-compress",
        "webp",
        "--simplify",
        "false",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0 or not final_glb.exists():
        raise RuntimeError(f"gltf-transform failed for {name}: {res.stderr}\n{res.stdout}")

    # Hard multi-material color & metallic sanity assertions (prevents accidental flat-ivory bake!)
    if cfg["has_emissive"]:
        assert emissive_path is not None, f"FAIL {name}: expected emissive rune pixels but got black!"
    if name in ("v11_lotus_bounce_dais", "v11_sky_torii_arch", "v11_summit_sky_temple", "v11_checkpoint_shrine"):
        assert float(metal_arr.max()) > 0.60, f"FAIL {name}: bronze metallic missing (max={metal_arr.max():.3f})!"
    if name == "v11_sky_tree_jade":
        albedo_srgb_chk = linear_to_srgb_arr(albedo_baked)
        green_px = int(((albedo_srgb_chk[:, :, 1] - albedo_srgb_chk[:, :, 0]) > 0.06).sum())
        assert green_px > 5000, f"FAIL {name}: jade canopy green pixels missing ({green_px})!"
    if name == "v11_sky_tree_ginkgo":
        albedo_srgb_chk = linear_to_srgb_arr(albedo_baked)
        gold_px = int(((albedo_srgb_chk[:, :, 0] - albedo_srgb_chk[:, :, 2]) > 0.22).sum())
        assert gold_px > 5000, f"FAIL {name}: ginkgo golden pixels missing ({gold_px})!"

    info = inspect_glb_bbox_and_tris(final_glb)
    # HARD ALIGNMENT ASSERTION (<= 0.005m!)
    if cfg["mode"] == "hang-below":
        err = abs(info["max"][1] - 0.0)
        assert err <= 0.005, f"FAIL {name}: walkable top Y={info['max'][1]} != 0.000 (err={err})"
    else:
        err = abs(info["min"][1] - 0.0)
        assert err <= 0.005, f"FAIL {name}: seated base Y={info['min'][1]} != 0.000 (err={err})"

    buf = final_glb.read_bytes()
    sha = hashlib.sha256(buf).hexdigest()
    print(
        f"[v11_mod] {name:28s} | {len(buf)/1024:6.1f} KB | {info['tris']:5d} tris | "
        f"tex={tex_size}px | Y=[{info['min'][1]:+.3f}, {info['max'][1]:+.3f}] | {time.time()-t0:.1f}s"
    )

    # Clean temporary loaded images to keep RAM tiny
    for im in list(bpy.data.images):
        if im.users == 0 or name in im.name:
            try:
                bpy.data.images.remove(im)
            except Exception:
                pass

    return {
        "file": f"/assets/models/{name}.glb",
        "bytes": len(buf),
        "tris": info["tris"],
        "texSize": tex_size,
        "anchorMode": cfg["mode"],
        "hasEmissive": bool(emissive_path),
        "bbox": {"min": info["min"], "max": info["max"], "size": info["size"]},
        "draco": True,
        "webp": True,
        "sha256": sha,
    }


def main():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    backend, gpu_name = enable_cycles_gpu()
    print(f"[v11_mod] Starting pure bpy + Cycles {backend} ({gpu_name}) architectural bake for {len(ASSET_REGISTRY)} assets...")

    t_all = time.time()
    models_meta = {}
    prior = OUT_DIR.parent / "manifest_v11.json"
    if prior.exists():
        models_meta = json.loads(prior.read_text())["models"]
    for name, fn in ASSET_REGISTRY:
        if name in models_meta and (OUT_DIR / (name + ".glb")).exists() and name not in os.environ.get("V11_REBUILD", "").split(",") and os.environ.get("V11_REBUILD"):
            continue
        models_meta[name] = bake_and_export_asset(name, fn)

    # Assemble full manifest_v11.json combining models + textures
    tex_dir = OUT_DIR.parent / "textures"
    tex_entries = []
    if tex_dir.exists():
        for p in sorted(tex_dir.glob("v11_*.webp")):
            b = p.read_bytes()
            tex_entries.append({
                "file": f"/assets/textures/{p.name}",
                "bytes": len(b),
                "sha256": hashlib.sha256(b).hexdigest(),
            })

    manifest = {
        "version": "v11",
        "generator": f"Pure Handcrafted bpy Architectural Hard-Surface + Blender 4.2.3 Cycles {backend} ({gpu_name}) GPU Ray-Traced Baking + gltf-transform Draco/WebP (ZERO AI Models/Textures)",
        "gpu": gpu_name,
        "cyclesBackend": backend,
        "palette": {
            "ivoryStone": "#DDD1BA",
            "ivoryHighlight": "#F1E8D5",
            "gildedBronze": "#C49E52",
            "oxidizedPatina": "#6B7C65",
            "jadeFoliage": "#74A65E",
            "ginkgoGold": "#E0AE44",
            "alpineIvory": "#DDE1E4",
        },
        "textures": tex_entries,
        "models": models_meta,
    }

    manifest_path = OUT_DIR.parent / "manifest_v11.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    total_mod_kb = sum(m["bytes"] for m in models_meta.values()) / 1024
    total_tex_kb = sum(t["bytes"] for t in tex_entries) / 1024
    print(
        f"[v11_mod] ALL {len(models_meta)} GLBs ({total_mod_kb:.1f} KB) + {len(tex_entries)} textures ({total_tex_kb:.1f} KB) "
        f"baked & verified in {time.time()-t_all:.1f}s!"
    )


if __name__ == "__main__":
    main()
