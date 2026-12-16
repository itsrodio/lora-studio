from __future__ import annotations

from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.schemas import (
    BaseModelId,
    BaseModelOption,
    OptimizerType,
    PrecisionType,
    TrainingPresetsResponse,
    VramPreset,
    VramPresetOverrides,
)
from backend.system.profiler import collect_system_info

BASE_MODELS: dict[BaseModelId, BaseModelOption] = {
    "flux-dev": BaseModelOption(
        id="flux-dev",
        name="FLUX.1-dev",
        hf_repo="black-forest-labs/FLUX.1-dev",
        arch="flux",
        min_vram_gb=12,
        min_ram_gb=24,
        approx_size_gb=23.8,
        gated=True,
        default_steps=1000,
        default_lr=1e-4,
        default_resolution=[512, 768, 1024],
        description=(
            "State-of-the-art photo realism & prompt adherence. Needs quantization on ≤16GB."
        ),
    ),
    "flux-schnell": BaseModelOption(
        id="flux-schnell",
        name="FLUX.1-schnell",
        hf_repo="black-forest-labs/FLUX.1-schnell",
        arch="flux",
        min_vram_gb=12,
        min_ram_gb=24,
        approx_size_gb=23.8,
        gated=False,
        default_steps=800,
        default_lr=1e-4,
        default_resolution=[512, 768, 1024],
        description="Apache-2.0 distilled Flux variant for fast 4-step generation.",
    ),
    "sdxl": BaseModelOption(
        id="sdxl",
        name="SDXL 1.0 Base",
        hf_repo="stabilityai/stable-diffusion-xl-base-1.0",
        arch="sdxl",
        min_vram_gb=8,
        min_ram_gb=12,
        approx_size_gb=6.9,
        gated=False,
        default_steps=1200,
        default_lr=1e-4,
        default_resolution=[768, 1024],
        description="Battle-tested photo LoRA base that runs comfortably on 8–12 GB consumer GPUs.",
    ),
    "sd35-large": BaseModelOption(
        id="sd35-large",
        name="Stable Diffusion 3.5 Large",
        hf_repo="stabilityai/stable-diffusion-3.5-large",
        arch="sd35",
        min_vram_gb=12,
        min_ram_gb=20,
        approx_size_gb=16.5,
        gated=True,
        default_steps=1000,
        default_lr=1e-4,
        default_resolution=[512, 768, 1024],
        description="MMDiT architecture with strong typography and lighting fidelity.",
    ),
}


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
            ),
        ),
    ]

    engine_health = inspect_ai_toolkit_engine()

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
        models=list(BASE_MODELS.values()),
        presets=presets,
    )
