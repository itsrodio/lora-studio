from __future__ import annotations

from backend.runners.backends import get_training_backend, resolve_training_engine
from backend.runners.registry import BASE_MODELS, get_base_models
from backend.runners.schemas import (
    OptimizerType,
    PrecisionType,
    TrainingPresetsResponse,
    VramPreset,
    VramPresetOverrides,
)
from backend.system.profiler import collect_system_info

__all__ = ["BASE_MODELS", "build_training_presets"]


def build_training_presets() -> TrainingPresetsResponse:
    sys_info = collect_system_info()
    primary_gpu = sys_info.gpus[0] if sys_info.gpus else None
    gpu_vendor = primary_gpu.vendor if primary_gpu else "cpu"
    supports_bf16 = bool(primary_gpu and primary_gpu.supports_bf16)
    supports_fp8 = bool(primary_gpu and primary_gpu.supports_fp8)
    supports_bnb = (
        primary_gpu is None
        or primary_gpu.vendor == "nvidia"
        or (primary_gpu.vendor == "amd" and sys_info.environment.os_name.lower() == "linux")
    )
    tier = sys_info.recommended_vram_tier
    dtype: PrecisionType = "bf16" if supports_bf16 else "fp16"
    optimizer: OptimizerType = "adamw8bit" if supports_bnb else "adamw"

    presets = [
        VramPreset(
            id="8gb",
            label="8 GB VRAM (Ultra-Low)",
            vram_gb=8,
            recommended=tier in ("8gb", "cpu"),
            description=(
                "Fits inside 8 GB VRAM without PCIe spillover: 512px buckets, rank 8, "
                "low-VRAM offloading & gradient checkpointing."
            ),
            overrides=VramPresetOverrides(
                lora_rank=8,
                lora_alpha=8,
                batch_size=1,
                gradient_accumulation=1,
                resolution=[512],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=True,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
                preview_mode="post_training",
            ),
        ),
        VramPreset(
            id="12gb",
            label="12 GB VRAM (Balanced)",
            vram_gb=12,
            recommended=tier == "12gb",
            description=(
                "Quantized base weights + low-VRAM mode. Smooth Flux.1 / SDXL up to 1024px."
            ),
            overrides=VramPresetOverrides(
                lora_rank=16,
                lora_alpha=16,
                batch_size=1,
                gradient_accumulation=1,
                resolution=[512, 768, 1024],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=True,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
                preview_mode="post_training",
            ),
        ),
        VramPreset(
            id="16gb",
            label="16 GB VRAM (Performance)",
            vram_gb=16,
            recommended=tier == "16gb",
            description=(
                "Higher rank LoRA with fast 1024px bucketing and quantized base transformer."
            ),
            overrides=VramPresetOverrides(
                lora_rank=32,
                lora_alpha=16,
                batch_size=1,
                gradient_accumulation=1,
                resolution=[512, 768, 1024],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=False,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
                preview_mode="during",
            ),
        ),
        VramPreset(
            id="24gb_plus",
            label="24+ GB VRAM (Studio)",
            vram_gb=24,
            recommended=tier == "24gb_plus",
            description="Full-speed training with batch size 2, rank 32, and minimal offloading.",
            overrides=VramPresetOverrides(
                lora_rank=32,
                lora_alpha=32,
                batch_size=2,
                gradient_accumulation=1,
                resolution=[768, 1024],
                optimizer=optimizer,
                dtype=dtype,
                quantize=False,
                low_vram=False,
                gradient_checkpointing=True,
                cache_text_embeddings=False,
                preview_mode="during",
            ),
        ),
    ]

    engine_kind = resolve_training_engine(gpu_vendor)
    engine_health = get_training_backend(engine_kind).inspect_engine()

    return TrainingPresetsResponse(
        gpu_vendor=gpu_vendor,
        detected_gpu=primary_gpu.name if primary_gpu else None,
        detected_vram_mb=primary_gpu.vram_total_mb if primary_gpu else 0,
        recommended_tier=tier,
        supports_bf16=supports_bf16,
        supports_fp8=supports_fp8,
        ai_toolkit_installed=engine_health.installed,
        ai_toolkit_path=engine_health.engine_path,
        engine_health=engine_health,
        models=list(get_base_models().values()),
        presets=presets,
    )
