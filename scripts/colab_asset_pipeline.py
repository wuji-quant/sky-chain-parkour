"""
Sky Chain Parkour - Phase 2 Colab Scenic Asset Pipeline
Generates:
  1) 2048x1024 seamless 360-deg equirectangular Ghibli sunset cloud-sea skybox (.webp)
  2) 4 seamless 512x512 hand-painted stylized textures: grass, ruin_stone, bridge_wood, temple_gold (.webp)
  3) 5 centered, low-poly stylized 3D hero models (.glb, each << 1.5MB):
     floating_island, ruin_arch, pine_tree, windmill_sail, temple_altar
  4) public/assets/manifest.json with byte sizes, triangle counts, and metadata.

Designed to run vectorized with NumPy/SciPy/OpenCV/Trimesh on Colab (works seamlessly
on both GPU and CPU fallback without risking weight-download timeout or VRAM OOM).
"""

import json
import math
import os
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
import trimesh

OUT_DIR = Path("skychain_assets")
TEX_DIR = OUT_DIR / "textures"
MOD_DIR = OUT_DIR / "models"
TEX_DIR.mkdir(parents=True, exist_ok=True)
MOD_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Fast Vectorized Periodic & 3D Value Noise Helpers
# ---------------------------------------------------------------------------
def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def periodic_fbm_2d(h, w, base_freq=8, octaves=4, persistence=0.5, seed=42):
    """Exact 2D tileable FBM noise via periodic grid interpolation."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 1.0
    norm = 0.0
    yy = np.linspace(0, 1, h, endpoint=False, dtype=np.float32)[:, None]
    xx = np.linspace(0, 1, w, endpoint=False, dtype=np.float32)[None, :]

    for oct_i in range(octaves):
        freq = base_freq * (2 ** oct_i)
        grid = rng.random((freq, freq), dtype=np.float32)
        gx = xx * freq
        gy = yy * freq
        x0 = np.floor(gx).astype(np.int32) % freq
        y0 = np.floor(gy).astype(np.int32) % freq
        x1 = (x0 + 1) % freq
        y1 = (y0 + 1) % freq
        fx = gx - np.floor(gx)
        fy = gy - np.floor(gy)
        ux = fx * fx * (3.0 - 2.0 * fx)
        uy = fy * fy * (3.0 - 2.0 * fy)

        v00 = grid[y0, x0]
        v10 = grid[y0, x1]
        v01 = grid[y1, x0]
        v11 = grid[y1, x1]
        vx0 = v00 + (v10 - v00) * ux
        vx1 = v01 + (v11 - v01) * ux
        val = vx0 + (vx1 - vx0) * uy

        acc += val * amp
        norm += amp
        amp *= persistence
    return acc / norm


def hash_noise_3d(x, y, z, scale=4.0, grid_size=32, seed=101):
    """Fast vectorized 3D periodic value noise for seamless spherical clouds."""
    rng = np.random.default_rng(seed)
    grid = rng.random((grid_size, grid_size, grid_size), dtype=np.float32)
    px = x * scale
    py = y * scale
    pz = z * scale
    x0 = np.floor(px).astype(np.int32) % grid_size
    y0 = np.floor(py).astype(np.int32) % grid_size
    z0 = np.floor(pz).astype(np.int32) % grid_size
    x1 = (x0 + 1) % grid_size
    y1 = (y0 + 1) % grid_size
    z1 = (z0 + 1) % grid_size

    fx = px - np.floor(px)
    fy = py - np.floor(py)
    fz = pz - np.floor(pz)
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    uz = fz * fz * (3.0 - 2.0 * fz)

    c000 = grid[x0, y0, z0]
    c100 = grid[x1, y0, z0]
    c010 = grid[x0, y1, z0]
    c110 = grid[x1, y1, z0]
    c001 = grid[x0, y0, z1]
    c101 = grid[x1, y0, z1]
    c011 = grid[x0, y1, z1]
    c111 = grid[x1, y1, z1]

    c00 = c000 + (c100 - c000) * ux
    c10 = c010 + (c110 - c010) * ux
    c01 = c001 + (c101 - c001) * ux
    c11 = c011 + (c111 - c011) * ux
    c0 = c00 + (c10 - c00) * uy
    c1 = c01 + (c11 - c01) * uy
    return c0 + (c1 - c0) * uz


def fbm_3d(x, y, z, base_scale=3.0, octaves=4, seed=7):
    acc = np.zeros_like(x, dtype=np.float32)
    amp = 0.55
    norm = 0.0
    for i in range(octaves):
        acc += amp * hash_noise_3d(x, y, z, scale=base_scale * (2.0 ** i), grid_size=24, seed=seed + i * 19)
        norm += amp
        amp *= 0.5
    return acc / norm


def painterly_finish(img_rgb_u8, seamless=True):
    """Apply subtle Miyazaki watercolor/gouache edge-preserving brushstroke polish."""
    bgr = cv2.cvtColor(img_rgb_u8, cv2.COLOR_RGB2BGR)
    if seamless:
        # Tile 3x3 border padding so filter has zero edge seams
        pad = 24
        padded = cv2.copyMakeBorder(bgr, pad, pad, pad, pad, cv2.BORDER_WRAP)
        filtered = cv2.edgePreservingFilter(padded, flags=1, sigma_s=18, sigma_r=0.22)
        out = filtered[pad:-pad, pad:-pad]
    else:
        # Wrap horizontally (360-deg equirectangular seam-free) and clamp vertically
        pad = 24
        h_wrap = cv2.copyMakeBorder(bgr, 0, 0, pad, pad, cv2.BORDER_WRAP)
        full_pad = cv2.copyMakeBorder(h_wrap, pad, pad, 0, 0, cv2.BORDER_REPLICATE)
        filtered = cv2.edgePreservingFilter(full_pad, flags=1, sigma_s=24, sigma_r=0.24)
        out = filtered[pad:-pad, pad:-pad]
    return cv2.cvtColor(out, cv2.COLOR_BGR2RGB)


# ---------------------------------------------------------------------------
# 1. Ghibli Sunset Cloud-Sea 360° Equirectangular Skybox (2048x1024)
# ---------------------------------------------------------------------------
def generate_skybox():
    W, H = 2048, 1024
    # Equirectangular spherical coordinates
    u = np.linspace(0.0, 1.0, W, endpoint=False, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]

    lon = (u - 0.5) * 2.0 * np.pi  # -pi..pi
    lat = (0.5 - v) * np.pi        # +pi/2 (zenith) .. -pi/2 (nadir)

    cos_lat = np.cos(lat)
    dx = cos_lat * np.sin(lon)
    dy = np.sin(lat)
    dz = cos_lat * np.cos(lon)

    # Sun direction aligned with golden sunset side-backlight
    sun_vec = np.array([0.52, 0.20, -0.83], dtype=np.float32)
    sun_vec /= np.linalg.norm(sun_vec)
    sun_dot = np.clip(dx * sun_vec[0] + dy * sun_vec[1] + dz * sun_vec[2], -1.0, 1.0)

    # Multi-stop Miyazaki golden-hour sky palette
    c_zenith = np.array([0.14, 0.22, 0.44], dtype=np.float32)    # Deep twilight indigo
    c_upper = np.array([0.36, 0.40, 0.62], dtype=np.float32)     # Soft dusty lavender
    c_mid = np.array([0.85, 0.50, 0.43], dtype=np.float32)       # Warm rose-coral
    c_horizon = np.array([1.00, 0.76, 0.42], dtype=np.float32)   # Luminous honey-gold
    c_cloudsea = np.array([0.84, 0.59, 0.49], dtype=np.float32)  # Warm mist sea
    c_nadir = np.array([0.33, 0.27, 0.40], dtype=np.float32)     # Deep dusk violet chasm

    sky = np.zeros((H, W, 3), dtype=np.float32)
    t_up1 = smoothstep(0.0, 0.17, dy)[..., None]
    t_up2 = smoothstep(0.14, 0.46, dy)[..., None]
    t_up3 = smoothstep(0.42, 0.92, dy)[..., None]

    upper_col = lerp(c_horizon, c_mid, t_up1)
    upper_col = lerp(upper_col, c_upper, t_up2)
    upper_col = lerp(upper_col, c_zenith, t_up3)

    t_down = smoothstep(0.0, -0.58, dy)[..., None]
    lower_col = lerp(c_horizon * 0.96, c_cloudsea, smoothstep(0.0, -0.14, dy)[..., None])
    lower_col = lerp(lower_col, c_nadir, t_down)

    sky = np.where(dy[..., None] >= 0.0, upper_col, lower_col)

    # Golden sun atmospheric scattering glow + crisp sun disc
    sun_pos_dot = np.clip(sun_dot, 0.0, 1.0)
    mie_broad = (sun_pos_dot ** 5.0)[..., None] * np.array([0.42, 0.24, 0.08], dtype=np.float32)
    mie_core = (sun_pos_dot ** 36.0)[..., None] * np.array([0.75, 0.48, 0.18], dtype=np.float32)
    sun_disc = smoothstep(0.9986, 0.9995, sun_dot)[..., None] * np.array([1.25, 1.08, 0.78], dtype=np.float32)
    sky = sky + mie_broad + mie_core + sun_disc

    # High wispy golden cirrus clouds
    cirrus_n = fbm_3d(dx * 2.4, dy * 5.2, dz * 2.4, base_scale=2.5, octaves=4, seed=11)
    cirrus_mask = smoothstep(0.54, 0.78, cirrus_n) * smoothstep(0.06, 0.28, dy) * smoothstep(0.88, 0.42, dy)
    cirrus_col = lerp(
        np.array([0.96, 0.70, 0.56], dtype=np.float32),
        np.array([1.0, 0.92, 0.74], dtype=np.float32),
        (sun_pos_dot ** 2.0)[..., None],
    )
    sky = lerp(sky, cirrus_col, (cirrus_mask * 0.48)[..., None])

    # Billowing Ghibli Cumulus Cloud Band near horizon (dy in [-0.05, 0.34])
    wx = dx * 1.9 + 0.35 * fbm_3d(dx, dy, dz, base_scale=2.0, octaves=2, seed=21)
    wz = dz * 1.9 + 0.35 * fbm_3d(dz, dy, dx, base_scale=2.0, octaves=2, seed=31)
    wy = dy * 4.4
    c_base = fbm_3d(wx, wy, wz, base_scale=2.6, octaves=4, seed=41)
    # Directional lighting approximation toward sun
    c_toward = fbm_3d(wx + sun_vec[0] * 0.14, wy + sun_vec[1] * 0.22, wz + sun_vec[2] * 0.14, base_scale=2.6, octaves=3, seed=41)
    lit_factor = np.clip(0.55 + (c_base - c_toward) * 3.8 + (sun_pos_dot ** 3.0) * 0.45, 0.0, 1.0)

    band_env = smoothstep(-0.08, 0.05, dy) * smoothstep(0.36, 0.10, dy)
    cloud_alpha = smoothstep(0.47, 0.67, c_base) * band_env

    c_shadow = np.array([0.55, 0.39, 0.52], dtype=np.float32)  # Dusty Miyazaki plum-rose shadow
    c_mid_cl = np.array([0.96, 0.68, 0.52], dtype=np.float32)  # Warm apricot midtone
    c_rim = np.array([1.00, 0.95, 0.78], dtype=np.float32)     # Creamy sunlit silver-gold rim
    cloud_col = lerp(c_shadow, c_mid_cl, smoothstep(0.15, 0.62, lit_factor)[..., None])
    cloud_col = lerp(cloud_col, c_rim, smoothstep(0.58, 0.94, lit_factor)[..., None])
    sky = lerp(sky, cloud_col, (cloud_alpha * 0.88)[..., None])

    # Lower Undulating Sea of Clouds (below horizon)
    sea_n = fbm_3d(dx * 3.2, dy * 2.5, dz * 3.2, base_scale=2.8, octaves=4, seed=67)
    sea_mask = smoothstep(0.02, -0.18, dy) * smoothstep(0.38, 0.72, sea_n)
    sea_col = lerp(
        np.array([0.62, 0.46, 0.54], dtype=np.float32),
        np.array([0.99, 0.82, 0.62], dtype=np.float32),
        np.clip(sea_n * 1.15 + (sun_pos_dot ** 2.0) * 0.35, 0.0, 1.0)[..., None],
    )
    sky = lerp(sky, sea_col, (sea_mask * 0.72)[..., None])

    # Distant Silhouetted Mountain Ranges (2 atmospheric depth layers along horizon)
    ang = lon[0]  # shape (W,)
    m_far = (
        0.032
        + 0.030 * np.sin(ang * 3.0 + 0.4)
        + 0.018 * np.sin(ang * 7.0 - 1.1)
        + 0.011 * np.sin(ang * 13.0 + 2.2)
        + 0.006 * np.abs(np.cos(ang * 19.0))
    )[None, :]
    m_near = (
        0.012
        + 0.022 * np.sin(ang * 4.0 + 2.1)
        + 0.014 * np.cos(ang * 9.0 + 0.3)
        + 0.008 * np.sin(ang * 17.0 - 0.7)
    )[None, :]

    far_mask = smoothstep(m_far + 0.004, m_far - 0.004, dy) * smoothstep(-0.06, -0.005, dy)
    far_col = lerp(
        np.array([0.64, 0.48, 0.55], dtype=np.float32),
        np.array([0.93, 0.67, 0.50], dtype=np.float32),
        (sun_pos_dot ** 2.0)[..., None],
    )
    sky = lerp(sky, far_col, (far_mask * 0.62)[..., None])

    near_mask = smoothstep(m_near + 0.003, m_near - 0.003, dy) * smoothstep(-0.07, -0.01, dy)
    near_col = lerp(
        np.array([0.40, 0.31, 0.43], dtype=np.float32),
        np.array([0.68, 0.45, 0.42], dtype=np.float32),
        (sun_pos_dot ** 3.0)[..., None],
    )
    sky = lerp(sky, near_col, (near_mask * 0.72)[..., None])

    # Subtle twilight star speckles near zenith
    rng = np.random.default_rng(777)
    star_field = (rng.random((H, W)) > 0.99935).astype(np.float32) * smoothstep(0.45, 0.85, dy)
    sky = sky + star_field[..., None] * np.array([0.95, 0.93, 0.82], dtype=np.float32)

    img_u8 = np.clip(sky * 255.0, 0, 255).astype(np.uint8)
    img_u8 = painterly_finish(img_u8, seamless=False)

    out_path = TEX_DIR / "ghibli_sunset_sky.webp"
    Image.fromarray(img_u8).save(out_path, format="WEBP", quality=88, method=6)
    return out_path


# ---------------------------------------------------------------------------
# 2. Four Seamless 512x512 Hand-Painted Stylized Textures
# ---------------------------------------------------------------------------
def generate_grass_texture():
    S = 512
    n1 = periodic_fbm_2d(S, S, base_freq=6, octaves=4, seed=101)
    n2 = periodic_fbm_2d(S, S, base_freq=18, octaves=3, seed=102)

    # Anisotropic grass-tuft brush strokes
    blades = periodic_fbm_2d(S, S, base_freq=24, octaves=2, seed=103)
    blades = np.roll(blades, 3, axis=0) * 0.5 + blades * 0.5

    c_deep = np.array([0.24, 0.47, 0.25], dtype=np.float32)
    c_mid = np.array([0.39, 0.66, 0.31], dtype=np.float32)
    c_sun = np.array([0.62, 0.80, 0.37], dtype=np.float32)

    col = lerp(c_deep, c_mid, smoothstep(0.28, 0.65, n1)[..., None])
    col = lerp(col, c_sun, smoothstep(0.48, 0.82, n2 * 0.65 + blades * 0.35)[..., None])

    # Tiny scattered Ghibli meadow wildflowers (warm cream & buttercup gold)
    rng = np.random.default_rng(202)
    for _ in range(95):
        cy = int(rng.integers(0, S))
        cx = int(rng.integers(0, S))
        rad = int(rng.integers(2, 4))
        flower_col = np.array([0.99, 0.94, 0.72]) if rng.random() > 0.38 else np.array([0.99, 0.82, 0.34])
        for dy in range(-rad, rad + 1):
            for dx in range(-rad, rad + 1):
                if dx * dx + dy * dy <= rad * rad:
                    col[(cy + dy) % S, (cx + dx) % S] = lerp(
                        col[(cy + dy) % S, (cx + dx) % S], flower_col, 0.82
                    )

    img = painterly_finish(np.clip(col * 255, 0, 255).astype(np.uint8), seamless=True)
    out = TEX_DIR / "stylized_grass.webp"
    Image.fromarray(img).save(out, format="WEBP", quality=88, method=6)
    return out


def generate_ruin_stone_texture():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    rows = 8
    cols = 4

    row_idx = np.floor(yy * rows).astype(np.int32)
    stagger = (row_idx % 2) * 0.5
    u_brick = (xx * cols + stagger) % 1.0
    v_brick = (yy * rows) % 1.0
    col_idx = np.floor(xx * cols + stagger).astype(np.int32) % cols

    # Organic hand-chiseled mortar wobble
    wobble = (periodic_fbm_2d(S, S, base_freq=8, octaves=3, seed=301) - 0.5) * 0.045
    edge_u = np.minimum(u_brick, 1.0 - u_brick) + wobble * 0.6
    edge_v = np.minimum(v_brick, 1.0 - v_brick) + wobble
    mortar = smoothstep(0.025, 0.065, np.minimum(edge_u * 0.65, edge_v))
    bevel = smoothstep(0.05, 0.16, np.minimum(edge_u * 0.7, edge_v))

    # Per-block warm limestone hue variation
    rng = np.random.default_rng(302)
    block_tones = rng.uniform(0.84, 1.12, size=(rows, cols)).astype(np.float32)
    tone = block_tones[row_idx % rows, col_idx]

    grain = periodic_fbm_2d(S, S, base_freq=10, octaves=4, seed=303)
    moss_n = periodic_fbm_2d(S, S, base_freq=6, octaves=4, seed=304)

    c_stone_base = np.array([0.67, 0.61, 0.52], dtype=np.float32)
    c_stone_warm = np.array([0.78, 0.69, 0.55], dtype=np.float32)
    c_mortar = np.array([0.32, 0.28, 0.25], dtype=np.float32)
    c_moss = np.array([0.36, 0.55, 0.30], dtype=np.float32)

    stone = lerp(c_stone_base, c_stone_warm, smoothstep(0.3, 0.75, grain)[..., None])
    stone = stone * (tone * (0.86 + 0.18 * bevel))[..., None]
    col = lerp(c_mortar, stone, mortar[..., None])

    # Creeping lichen & moss along crevices
    moss_mask = (1.0 - mortar * 0.72) * smoothstep(0.50, 0.74, moss_n)
    col = lerp(col, c_moss, (moss_mask * 0.85)[..., None])

    img = painterly_finish(np.clip(col * 255, 0, 255).astype(np.uint8), seamless=True)
    out = TEX_DIR / "ruin_stone.webp"
    Image.fromarray(img).save(out, format="WEBP", quality=88, method=6)
    return out


def generate_wood_texture():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    planks = 6
    plank_idx = np.floor(xx * planks).astype(np.int32)
    u_plank = (xx * planks) % 1.0

    # Elongated wood fiber rings
    n_warp = periodic_fbm_2d(S, S, base_freq=6, octaves=3, seed=401)
    grain_wave = np.sin((xx * 34.0 + n_warp * 5.2 + plank_idx * 1.7) * np.pi) * 0.5 + 0.5
    fine_grain = periodic_fbm_2d(S, S, base_freq=16, octaves=3, seed=402)
    grain = grain_wave * 0.55 + fine_grain * 0.45

    rng = np.random.default_rng(403)
    plank_tones = rng.uniform(0.84, 1.14, size=(planks,)).astype(np.float32)[plank_idx % planks]

    edge = np.minimum(u_plank, 1.0 - u_plank)
    seam = smoothstep(0.025, 0.065, edge)

    c_dark = np.array([0.42, 0.26, 0.16], dtype=np.float32)
    c_mid = np.array([0.62, 0.41, 0.25], dtype=np.float32)
    c_light = np.array([0.76, 0.54, 0.34], dtype=np.float32)

    wood = lerp(c_dark, c_mid, smoothstep(0.2, 0.6, grain)[..., None])
    wood = lerp(wood, c_light, smoothstep(0.62, 0.92, grain)[..., None])
    wood = wood * plank_tones[..., None]
    col = lerp(np.array([0.22, 0.14, 0.09], dtype=np.float32), wood, seam[..., None])

    # Cross-plank butt joints & forged iron rivets
    for p in range(planks):
        joint_y = int(((p * 0.37 + 0.18) % 1.0) * S)
        px0 = int(p * S / planks)
        px1 = int((p + 1) * S / planks)
        col[(joint_y - 2) % S:(joint_y + 2) % S, px0:px1] *= 0.42
        for ry in [joint_y - 10, joint_y + 10]:
            for rx in [px0 + 14, px1 - 14]:
                for dy in range(-3, 4):
                    for dx in range(-3, 4):
                        if dx * dx + dy * dy <= 9:
                            col[(ry + dy) % S, (rx + dx) % S] = np.array([0.24, 0.23, 0.25])

    img = painterly_finish(np.clip(col * 255, 0, 255).astype(np.uint8), seamless=True)
    out = TEX_DIR / "bridge_wood.webp"
    Image.fromarray(img).save(out, format="WEBP", quality=88, method=6)
    return out


def generate_temple_gold_texture():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    tiles = 4
    u = (xx * tiles) % 1.0
    v = (yy * tiles) % 1.0

    # Warm sun-bleached temple marble with delicate gold veining
    vein = periodic_fbm_2d(S, S, base_freq=8, octaves=4, seed=501)
    vein_line = smoothstep(0.46, 0.50, vein) * smoothstep(0.54, 0.50, vein)

    c_ivory = np.array([0.94, 0.89, 0.78], dtype=np.float32)
    c_cream = np.array([0.85, 0.77, 0.63], dtype=np.float32)
    c_gold = np.array([0.91, 0.71, 0.27], dtype=np.float32)
    c_gold_hi = np.array([1.00, 0.89, 0.52], dtype=np.float32)

    col = lerp(c_cream, c_ivory, smoothstep(0.25, 0.78, vein)[..., None])
    col = lerp(col, c_gold, (vein_line * 0.45)[..., None])

    # Geometric celestial gold border & diamond medallion inset
    du = np.minimum(u, 1.0 - u)
    dv = np.minimum(v, 1.0 - v)
    edge = np.minimum(du, dv)
    outer_frame = smoothstep(0.065, 0.045, edge) * smoothstep(0.012, 0.025, edge)
    inner_frame = smoothstep(0.115, 0.100, edge) * smoothstep(0.082, 0.094, edge)
    diamond = np.abs(u - 0.5) + np.abs(v - 0.5)
    medallion = smoothstep(0.19, 0.16, diamond) * smoothstep(0.10, 0.13, diamond)

    gold_mask = np.clip(outer_frame + inner_frame + medallion, 0.0, 1.0)
    gold_shade = lerp(c_gold, c_gold_hi, smoothstep(0.3, 0.75, u * 0.5 + (1.0 - v) * 0.5)[..., None])
    col = lerp(col, gold_shade, gold_mask[..., None])

    # Dark crisp grout line between marble slabs
    grout = smoothstep(0.008, 0.018, edge)
    col = lerp(np.array([0.48, 0.39, 0.27], dtype=np.float32), col, grout[..., None])

    img = painterly_finish(np.clip(col * 255, 0, 255).astype(np.uint8), seamless=True)
    out = TEX_DIR / "temple_gold.webp"
    Image.fromarray(img).save(out, format="WEBP", quality=88, method=6)
    return out


# ---------------------------------------------------------------------------
# 3. Five Sculpted Low-Poly Stylized .glb Models (Centered & Compact)
# ---------------------------------------------------------------------------
def color_mesh_gradient(mesh, bottom_rgb, top_rgb, noise_amp=0.05, seed=1):
    verts = mesh.vertices
    y_min, y_max = verts[:, 1].min(), verts[:, 1].max()
    t = np.clip((verts[:, 1] - y_min) / max(1e-5, y_max - y_min), 0.0, 1.0)
    rng = np.random.default_rng(seed)
    jitter = rng.uniform(-noise_amp, noise_amp, size=(len(verts), 1))
    cols = (1.0 - t[:, None]) * np.array(bottom_rgb) + t[:, None] * np.array(top_rgb) + jitter
    rgba = np.ones((len(verts), 4), dtype=np.uint8) * 255
    rgba[:, :3] = np.clip(cols * 255.0, 0, 255).astype(np.uint8)
    mesh.visual.vertex_colors = rgba
    return mesh


def build_floating_island_glb():
    """Sculpted faceted floating rocky cliff underside + lush grass rim (top surface y=0)."""
    parts = []
    # Main tapered jagged rock body (cone frustum with faceted organic displacement)
    rock = trimesh.creation.icosphere(subdivisions=2, radius=1.0)
    v = rock.vertices.copy()
    rng = np.random.default_rng(11)
    # Flatten top at y=0, taper bottom to an asymmetric floating crag at y=-1.35
    above = v[:, 1] > 0
    v[above, 1] *= 0.06
    below = v[:, 1] <= 0
    taper = np.clip(1.0 + v[below, 1] * 0.58, 0.22, 1.0)
    v[below, 0] *= taper
    v[below, 2] *= taper
    v[below, 1] *= 1.35
    # Angular crag displacement on underside
    angles = np.arctan2(v[:, 2], v[:, 0])
    crag = 1.0 + 0.14 * np.sin(angles * 5.0 + v[:, 1] * 3.0) + rng.uniform(-0.06, 0.06, size=len(v))
    v[:, 0] *= crag
    v[:, 2] *= crag
    v[:, 1] -= np.max(v[:, 1])  # Top sits strictly at y=0
    rock.vertices = v
    color_mesh_gradient(rock, [0.30, 0.27, 0.29], [0.58, 0.52, 0.45], seed=12)
    parts.append(rock)

    # Secondary hanging rock spire off-center
    spire = trimesh.creation.cone(radius=0.34, height=0.85, sections=6)
    spire.apply_transform(trimesh.transformations.rotation_matrix(math.pi, [1, 0, 0]))
    spire.apply_translation([0.28, -0.78, -0.18])
    color_mesh_gradient(spire, [0.25, 0.23, 0.27], [0.49, 0.44, 0.39], seed=13)
    parts.append(spire)

    # Overhanging stylized grass rim skirt
    rim = trimesh.creation.cylinder(radius=1.05, height=0.18, sections=10)
    rv = rim.vertices.copy()
    ang = np.arctan2(rv[:, 2], rv[:, 0])
    scallop = 1.0 + 0.08 * np.sin(ang * 5.0)
    rv[:, 0] *= scallop
    rv[:, 2] *= scallop
    rim.vertices = rv
    rim.apply_translation([0, -0.07, 0])
    color_mesh_gradient(rim, [0.27, 0.52, 0.25], [0.56, 0.78, 0.34], seed=14)
    parts.append(rim)

    combined = trimesh.util.concatenate(parts)
    out = MOD_DIR / "floating_island.glb"
    combined.export(out)
    return out, len(combined.faces)


def build_ruin_arch_glb():
    """Weathered ancient stone ruin archway (base at y=0, opening width ~3.6m, height ~4.6m)."""
    parts = []
    stone_lo = [0.46, 0.42, 0.38]
    stone_hi = [0.78, 0.71, 0.59]

    for side in (-1.0, 1.0):
        # Stepped plinth base
        plinth = trimesh.creation.box(extents=[1.25, 0.55, 1.25])
        plinth.apply_translation([side * 2.15, 0.275, 0])
        color_mesh_gradient(plinth, stone_lo, stone_hi, seed=21)
        parts.append(plinth)

        # Stacked stone pillar drums (slightly weathered angles)
        for k in range(3):
            drum = trimesh.creation.box(extents=[0.92 - k * 0.03, 1.02, 0.92 - k * 0.03])
            drum.apply_transform(trimesh.transformations.rotation_matrix(side * (k - 1) * 0.04, [0, 1, 0]))
            drum.apply_translation([side * 2.15, 0.55 + 0.51 + k * 0.98, 0])
            color_mesh_gradient(drum, stone_lo, stone_hi, seed=22 + k)
            parts.append(drum)

        # Column capital
        cap = trimesh.creation.box(extents=[1.18, 0.36, 1.18])
        cap.apply_translation([side * 2.15, 3.65, 0])
        color_mesh_gradient(cap, [0.54, 0.49, 0.43], [0.83, 0.76, 0.63], seed=26)
        parts.append(cap)

    # Segmented broken stone arch voussoirs spanning from left to right
    arch_angles = np.linspace(0.15, math.pi - 0.15, 7)
    for idx, a in enumerate(arch_angles):
        if idx == 3:
            # Slightly raised weathered keystone
            r = 2.18
            ext = [0.76, 0.85, 1.06]
        else:
            r = 2.12
            ext = [0.82, 0.68, 0.96]
        block = trimesh.creation.box(extents=ext)
        block.apply_transform(trimesh.transformations.rotation_matrix(a - math.pi / 2, [0, 0, 1]))
        cx = math.cos(a) * r
        cy = 3.55 + math.sin(a) * 1.45
        block.apply_translation([cx, cy, 0])
        color_mesh_gradient(block, stone_lo, stone_hi, seed=30 + idx)
        parts.append(block)

    # Moss tuft accents perched atop arch shoulder
    for pos in [(-1.95, 4.35, 0.25), (1.75, 4.55, -0.2), (-0.8, 4.95, 0.15)]:
        moss = trimesh.creation.icosphere(subdivisions=1, radius=0.34)
        moss.apply_scale([1.4, 0.55, 1.1])
        moss.apply_translation(pos)
        color_mesh_gradient(moss, [0.24, 0.48, 0.24], [0.54, 0.76, 0.33], seed=39)
        parts.append(moss)

    combined = trimesh.util.concatenate(parts)
    out = MOD_DIR / "ruin_arch.glb"
    combined.export(out)
    return out, len(combined.faces)


def build_pine_tree_glb():
    """Stylized Miyazaki alpine pine/cypress (base at y=0, height ~4.8m)."""
    parts = []
    # Gently curved segmented trunk
    trunk1 = trimesh.creation.cylinder(radius=0.22, height=1.5, sections=7)
    trunk1.apply_translation([0, 0.75, 0])
    color_mesh_gradient(trunk1, [0.27, 0.19, 0.15], [0.43, 0.31, 0.22], seed=41)
    parts.append(trunk1)

    trunk2 = trimesh.creation.cylinder(radius=0.14, height=1.4, sections=7)
    trunk2.apply_transform(trimesh.transformations.rotation_matrix(0.08, [0, 0, 1]))
    trunk2.apply_translation([-0.06, 2.0, 0])
    color_mesh_gradient(trunk2, [0.33, 0.24, 0.18], [0.46, 0.33, 0.24], seed=42)
    parts.append(trunk2)

    # 4 scalloped low-poly foliage tiers with sunlit top / deep emerald underside
    tiers = [
        (1.45, 1.38, 1.35, 0.05, [0.16, 0.39, 0.25], [0.38, 0.68, 0.34]),
        (2.35, 1.12, 1.25, -0.06, [0.18, 0.43, 0.26], [0.44, 0.74, 0.36]),
        (3.20, 0.84, 1.15, 0.04, [0.21, 0.48, 0.28], [0.52, 0.79, 0.38]),
        (3.98, 0.52, 0.98, -0.03, [0.26, 0.54, 0.30], [0.64, 0.85, 0.42]),
    ]
    for idx, (y0, rad, h, tilt, c_lo, c_hi) in enumerate(tiers):
        cone = trimesh.creation.cone(radius=rad, height=h, sections=8)
        cv = cone.vertices.copy()
        ang = np.arctan2(cv[:, 2], cv[:, 0])
        bottom_mask = cv[:, 1] < 0.15
        cv[bottom_mask, 0] *= 1.0 + 0.12 * np.sin(ang[bottom_mask] * 4.0 + idx)
        cv[bottom_mask, 2] *= 1.0 + 0.12 * np.sin(ang[bottom_mask] * 4.0 + idx)
        cone.vertices = cv
        cone.apply_transform(trimesh.transformations.rotation_matrix(tilt, [1, 0, 0]))
        cone.apply_translation([-0.04 * idx, y0, 0])
        color_mesh_gradient(cone, c_lo, c_hi, seed=45 + idx)
        parts.append(cone)

    combined = trimesh.util.concatenate(parts)
    out = MOD_DIR / "pine_tree.glb"
    combined.export(out)
    return out, len(combined.faces)


def build_windmill_sail_glb():
    """Ornamental Ghibli wooden windmill rotor + 4 canvas sails (centered at origin, rotates around Z)."""
    parts = []
    hub = trimesh.creation.cylinder(radius=0.38, height=0.62, sections=10)
    hub.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
    color_mesh_gradient(hub, [0.35, 0.24, 0.16], [0.58, 0.41, 0.26], seed=51)
    parts.append(hub)

    cap = trimesh.creation.cone(radius=0.34, height=0.45, sections=10)
    cap.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
    cap.apply_translation([0, 0, 0.32])
    color_mesh_gradient(cap, [0.76, 0.56, 0.25], [0.96, 0.80, 0.42], seed=52)
    parts.append(cap)

    for i in range(4):
        rot = trimesh.transformations.rotation_matrix(i * math.pi / 2, [0, 0, 1])
        # Wooden spar
        spar = trimesh.creation.box(extents=[0.16, 3.25, 0.16])
        spar.apply_translation([0, 1.72, 0])
        spar.apply_transform(rot)
        color_mesh_gradient(spar, [0.40, 0.26, 0.17], [0.60, 0.42, 0.26], seed=53 + i)
        parts.append(spar)

        # Warm cream linen sail panel tilted slightly for wind catch
        sail = trimesh.creation.box(extents=[0.95, 2.45, 0.05])
        sail.apply_transform(trimesh.transformations.rotation_matrix(0.18, [0, 1, 0]))
        sail.apply_translation([0.52, 2.02, 0.04])
        sail.apply_transform(rot)
        color_mesh_gradient(sail, [0.89, 0.82, 0.69], [0.99, 0.96, 0.88], seed=57 + i)
        parts.append(sail)

    combined = trimesh.util.concatenate(parts)
    out = MOD_DIR / "windmill_sail.glb"
    combined.export(out)
    return out, len(combined.faces)


def build_temple_altar_glb():
    """Golden Cloud-Peak Temple Summit Torii Gate & Sunburst Altar (base at y=0)."""
    parts = []
    marble_lo = [0.78, 0.71, 0.58]
    marble_hi = [0.98, 0.94, 0.84]
    gold_lo = [0.80, 0.56, 0.18]
    gold_hi = [1.00, 0.88, 0.45]

    # Tiered circular stepped altar plinth
    for step, (rad, h, y0) in enumerate([(4.6, 0.36, 0.18), (3.5, 0.34, 0.53), (2.2, 0.32, 0.86)]):
        disk = trimesh.creation.cylinder(radius=rad, height=h, sections=12)
        disk.apply_translation([0, y0, 0])
        color_mesh_gradient(disk, marble_lo, marble_hi, seed=60 + step)
        parts.append(disk)

    # Twin sacred gate columns + gold bands
    for side in (-1.0, 1.0):
        col = trimesh.creation.cylinder(radius=0.48, height=7.0, sections=10)
        col.apply_translation([side * 3.3, 3.85, -1.6])
        color_mesh_gradient(col, marble_lo, marble_hi, seed=65)
        parts.append(col)

        for gy in (1.0, 4.2, 7.1):
            ring = trimesh.creation.cylinder(radius=0.58, height=0.28, sections=10)
            ring.apply_translation([side * 3.3, gy, -1.6])
            color_mesh_gradient(ring, gold_lo, gold_hi, seed=66)
            parts.append(ring)

    # Sweeping lower tie-beam & upturned grand celestial lintel
    tie = trimesh.creation.box(extents=[7.8, 0.55, 0.85])
    tie.apply_translation([0, 6.2, -1.6])
    color_mesh_gradient(tie, gold_lo, gold_hi, seed=68)
    parts.append(tie)

    lintel_mid = trimesh.creation.box(extents=[9.2, 0.82, 1.35])
    lintel_mid.apply_translation([0, 7.45, -1.6])
    color_mesh_gradient(lintel_mid, gold_lo, gold_hi, seed=69)
    parts.append(lintel_mid)

    for side in (-1.0, 1.0):
        wing = trimesh.creation.box(extents=[1.9, 0.62, 1.25])
        wing.apply_transform(trimesh.transformations.rotation_matrix(side * 0.24, [0, 0, 1]))
        wing.apply_translation([side * 5.2, 7.72, -1.6])
        color_mesh_gradient(wing, gold_lo, gold_hi, seed=70)
        parts.append(wing)

    # Celestial sunburst ring crest atop center lintel
    sun_ring = trimesh.creation.annulus(r_min=0.72, r_max=1.08, height=0.26, sections=16)
    sun_ring.apply_transform(trimesh.transformations.rotation_matrix(math.pi / 2, [1, 0, 0]))
    sun_ring.apply_translation([0, 8.95, -1.6])
    color_mesh_gradient(sun_ring, gold_lo, gold_hi, seed=71)
    parts.append(sun_ring)

    # Central altar chalice pedestal
    ped = trimesh.creation.cylinder(radius=0.62, height=1.25, sections=8)
    ped.apply_translation([0, 1.64, -1.6])
    color_mesh_gradient(ped, gold_lo, gold_hi, seed=72)
    parts.append(ped)

    combined = trimesh.util.concatenate(parts)
    out = MOD_DIR / "temple_altar.glb"
    combined.export(out)
    return out, len(combined.faces)


def run_all():
    sky_path = generate_skybox()
    grass_path = generate_grass_texture()
    stone_path = generate_ruin_stone_texture()
    wood_path = generate_wood_texture()
    gold_path = generate_temple_gold_texture()

    island_p, island_f = build_floating_island_glb()
    arch_p, arch_f = build_ruin_arch_glb()
    pine_p, pine_f = build_pine_tree_glb()
    sail_p, sail_f = build_windmill_sail_glb()
    altar_p, altar_f = build_temple_altar_glb()

    def model_entry(path: Path, faces: int):
        size = path.stat().st_size
        assert size <= 1_572_864, f"Model {path.name} exceeded 1.5MB cap: {size}"
        return {
            "url": f"/assets/models/{path.name}",
            "bytes": size,
            "triangles": int(faces),
            "centered": True,
            "draco": False,
            "optimizedLowPoly": True,
        }

    manifest = {
        "version": "1.0.0",
        "pipeline": "colab-vectorized-stylized",
        "fallbackTier": "hybrid-colab-lowpoly-glb-and-painterly-textures",
        "skybox": {
            "url": f"/assets/textures/{sky_path.name}",
            "format": "equirectangular",
            "width": 2048,
            "height": 1024,
            "bytes": sky_path.stat().st_size,
        },
        "textures": {
            "grass": {"url": f"/assets/textures/{grass_path.name}", "bytes": grass_path.stat().st_size},
            "stone": {"url": f"/assets/textures/{stone_path.name}", "bytes": stone_path.stat().st_size},
            "wood": {"url": f"/assets/textures/{wood_path.name}", "bytes": wood_path.stat().st_size},
            "templeGold": {"url": f"/assets/textures/{gold_path.name}", "bytes": gold_path.stat().st_size},
        },
        "models": {
            "floatingIsland": model_entry(island_p, island_f),
            "ruinArch": model_entry(arch_p, arch_f),
            "pineTree": model_entry(pine_p, pine_f),
            "windmillSail": model_entry(sail_p, sail_f),
            "templeAltar": model_entry(altar_p, altar_f),
        },
    }

    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))
    return manifest


if __name__ == "__main__":
    run_all()
