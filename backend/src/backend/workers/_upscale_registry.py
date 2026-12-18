"""Pure-stdlib registry of dataset AI upscaler models (safe to import in backend and ml-venv)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

UpscaleModelGroup = Literal["photo", "anime", "transformer"]


@dataclass(frozen=True)
class UpscaleModelSpec:
    id: str
    name: str
    hf_repo: str
    filename: str
    min_vram_gb: int
    tile_size: int = 512
    overlap: int = 32
    group: UpscaleModelGroup = "photo"


UPSCALE_MODEL_SPECS: dict[str, UpscaleModelSpec] = {
    "realesrgan_x2": UpscaleModelSpec(
        id="realesrgan_x2",
        name="Real-ESRGAN 2×",
        hf_repo="ai-forever/Real-ESRGAN",
        filename="RealESRGAN_x2.pth",
        min_vram_gb=4,
        tile_size=512,
        overlap=32,
        group="photo",
    ),
    "realesrgan_x4": UpscaleModelSpec(
        id="realesrgan_x4",
        name="Real-ESRGAN 4×",
        hf_repo="ai-forever/Real-ESRGAN",
        filename="RealESRGAN_x4.pth",
        min_vram_gb=6,
        tile_size=512,
        overlap=32,
        group="photo",
    ),
    "ultrasharp_x4": UpscaleModelSpec(
        id="ultrasharp_x4",
        name="4x-UltraSharp",
        hf_repo="Kim2091/UltraSharp",
        filename="4x-UltraSharp.pth",
        min_vram_gb=6,
        tile_size=512,
        overlap=32,
        group="photo",
    ),
    "nomos8k_sc_x4": UpscaleModelSpec(
        id="nomos8k_sc_x4",
        name="4xNomos8kSC",
        hf_repo="Phips/4xNomos8kSC",
        filename="4xNomos8kSC.safetensors",
        min_vram_gb=6,
        tile_size=512,
        overlap=32,
        group="photo",
    ),
    "lsdir_x4": UpscaleModelSpec(
        id="lsdir_x4",
        name="4xLSDIR Compact",
        hf_repo="Phips/4xLSDIRCompactC3",
        filename="4xLSDIRCompactC3.safetensors",
        min_vram_gb=4,
        tile_size=512,
        overlap=32,
        group="photo",
    ),
    "animesharp_x4": UpscaleModelSpec(
        id="animesharp_x4",
        name="4x-AnimeSharp",
        hf_repo="Kim2091/AnimeSharp",
        filename="4x-AnimeSharp.safetensors",
        min_vram_gb=6,
        tile_size=512,
        overlap=32,
        group="anime",
    ),
    "realesrgan_anime_x4": UpscaleModelSpec(
        id="realesrgan_anime_x4",
        name="Real-ESRGAN Anime 6B",
        hf_repo="ximso/RealESRGAN_x4plus_anime_6B",
        filename="RealESRGAN_x4plus_anime_6B.pth",
        min_vram_gb=4,
        tile_size=512,
        overlap=32,
        group="anime",
    ),
    "nomos8k_dat_x4": UpscaleModelSpec(
        id="nomos8k_dat_x4",
        name="4xNomos8kDAT",
        hf_repo="Phips/4xNomos8kDAT",
        filename="4xNomos8kDAT.safetensors",
        min_vram_gb=8,
        tile_size=256,
        overlap=32,
        group="transformer",
    ),
    "nomos8k_hat_x4": UpscaleModelSpec(
        id="nomos8k_hat_x4",
        name="4xNomos8kHAT-L",
        hf_repo="Phips/4xNomos8kHAT-L_otf",
        filename="4xNomos8kHAT-L_otf.safetensors",
        min_vram_gb=8,
        tile_size=256,
        overlap=32,
        group="transformer",
    ),
}
