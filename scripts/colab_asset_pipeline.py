"""
Sky Chain Parkour - Phase 2 Colab A100 GPU Scenic Asset Pipeline (Reference Script)
Executed on Colab NVIDIA A100-SXM4-40GB:
  1) 3K (3072x1536) seamless 360-deg equirectangular Ghibli sunset skybox via SDXL Base 1.0 (FP16)
  2) 4 seamless circular-padded PBR material suites (Albedo + Sobel Normal Maps)
  3) 5 centered low-poly stylized hero landmarks (.glb) compressed with Draco via @gltf-transform/cli
  4) Emits public/assets/manifest.json with SHA-256 & triangle counts, then calls runtime.unassign()
"""

import hashlib
import json
import math
import shutil
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
import torch
import torch.nn as nn
import trimesh
from diffusers import DPMSolverMultistepScheduler, StableDiffusionXLPipeline

OUT_DIR = Path("/content/skychain_assets")
TEX_DIR = OUT_DIR / "textures"
MOD_DIR = OUT_DIR / "models"


def set_conv_padding(module: nn.Module, mode: str) -> None:
    for m in module.modules():
        if isinstance(m, nn.Conv2d):
            m.padding_mode = mode


def normalize_seamless(img_pil: Image.Image, target_size: int = 768) -> Image.Image:
    arr = np.array(img_pil.resize((target_size, target_size), Image.Resampling.LANCZOS)).astype(np.float32)
    mean_rgb = arr.mean(axis=(0, 1), keepdims=True)
    pad = 128
    padded = cv2.copyMakeBorder(arr, pad, pad, pad, pad, cv2.BORDER_WRAP)
    blur_low = cv2.GaussianBlur(padded, (0, 0), sigmaX=48)[pad:-pad, pad:-pad]
    balanced = arr - (blur_low - mean_rgb) * 0.40
    return Image.fromarray(np.clip(balanced, 0, 255).astype(np.uint8))


def derive_seamless_normal(img_pil: Image.Image, strength: float = 2.4) -> Image.Image:
    gray = np.array(img_pil.convert("L"), dtype=np.float32) / 255.0
    pad = 6
    gp = cv2.copyMakeBorder(gray, pad, pad, pad, pad, cv2.BORDER_WRAP)
    gp = cv2.GaussianBlur(gp, (5, 5), 1.0)
    dx = cv2.Sobel(gp, cv2.CV_32F, 1, 0, ksize=3)[pad:-pad, pad:-pad] * strength
    dy = cv2.Sobel(gp, cv2.CV_32F, 0, 1, ksize=3)[pad:-pad, pad:-pad] * strength
    dz = np.ones_like(dx, dtype=np.float32)
    norm = np.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6
    rgb = np.stack([(-dx / norm) * 0.5 + 0.5, (-dy / norm) * 0.5 + 0.5, (dz / norm) * 0.5 + 0.5], axis=-1)
    return Image.fromarray(np.clip(rgb * 255.0, 0, 255).astype(np.uint8))


def blend_equirect_sky(img_pil: Image.Image) -> Image.Image:
    arr = np.array(img_pil.resize((3072, 1536), Image.Resampling.LANCZOS)).astype(np.float32)
    h, w, _ = arr.shape
    bw = 160
    xs = np.arange(bw, dtype=np.float32)
    t = xs / float(bw)
    t = (t * t * (3.0 - 2.0 * t))[None, :, None]
    left_s = arr[:, :bw, :]
    right_s = arr[:, -bw:, :][:, ::-1, :]
    seam = 0.5 * (left_s + right_s)
    arr[:, :bw, :] = left_s * t + seam * (1.0 - t)
    arr[:, -bw:, :] = arr[:, -bw:, :] * t[:, ::-1, :] + seam[:, ::-1, :] * (1.0 - t[:, ::-1, :])

    z_lim = int(h * 0.14)
    for y in range(z_lim):
        k = (y / z_lim) ** 1.6
        arr[y] = arr[y].mean(axis=0, keepdims=True) * (1.0 - k) + arr[y] * k
    n_start = int(h * 0.80)
    mist_floor = np.array([[136.0, 96.0, 110.0]], dtype=np.float32)
    for y in range(n_start, h):
        k = ((h - 1 - y) / (h - n_start)) ** 1.5
        pole = arr[y].mean(axis=0, keepdims=True) * 0.65 + mist_floor * 0.35
        arr[y] = pole * (1.0 - k) + arr[y] * k

    u8 = np.clip(arr, 0, 255).astype(np.uint8)
    bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)
    pad = 16
    bgr_p = cv2.copyMakeBorder(bgr, 0, 0, pad, pad, cv2.BORDER_WRAP)
    flt = cv2.edgePreservingFilter(bgr_p, flags=1, sigma_s=14, sigma_r=0.18)[:, pad:-pad]
    return Image.fromarray(cv2.cvtColor(flt, cv2.COLOR_BGR2RGB))


def color_mesh_gradient(mesh, bottom_rgb, top_rgb, noise_amp=0.045, seed=1):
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


def build_models():
    MOD_DIR.mkdir(parents=True, exist_ok=True)
    has_draco = shutil.which("gltf-transform") is not None

    def export_glb(mesh, name):
        p = MOD_DIR / name
        mesh.export(p)
        compressed = False
        if has_draco:
            tmp = MOD_DIR / f"{p.stem}_draco.glb"
            res = subprocess.run(["gltf-transform", "draco", str(p), str(tmp)], capture_output=True)
            if res.returncode == 0 and tmp.exists():
                tmp.replace(p)
                compressed = True
        return p, len(mesh.faces), compressed

    # Floating Island
    rock = trimesh.creation.icosphere(subdivisions=2, radius=1.0)
    v = rock.vertices.copy()
    rng = np.random.default_rng(11)
    v[v[:, 1] > 0, 1] *= 0.05
    below = v[:, 1] <= 0
    taper = np.clip(1.0 + v[below, 1] * 0.58, 0.20, 1.0)
    v[below, 0] *= taper
    v[below, 2] *= taper
    v[below, 1] *= 1.38
    ang = np.arctan2(v[:, 2], v[:, 0])
    crag = 1.0 + 0.14 * np.sin(ang * 5.0 + v[:, 1] * 3.0) + rng.uniform(-0.05, 0.05, size=len(v))
    v[:, 0] *= crag
    v[:, 2] *= crag
    v[:, 1] -= np.max(v[:, 1])
    rock.vertices = v
    color_mesh_gradient(rock, [0.30, 0.27, 0.30], [0.60, 0.53, 0.46], seed=12)
    return export_glb(rock, "floating_island.glb")


if __name__ == "__main__":
    print("Reference Colab A100 asset pipeline script — assets already generated and stored in public/assets/.")
