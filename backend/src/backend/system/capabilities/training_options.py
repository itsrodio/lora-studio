from __future__ import annotations

from backend.system.schemas import OptionCapability


def _build_training_base_models(
    *,
    has_nvidia: bool,
    vram_gb: float,
    ram_gb: float,
) -> list[OptionCapability]:
    from backend.runners.presets import BASE_MODELS

    training_base_models: list[OptionCapability] = []
    for model_id, meta in BASE_MODELS.items():
        if not has_nvidia:
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="Real LoRA training requires a CUDA GPU (use Dry-Run on CPU).",
                )
            )
            continue

        min_vram_threshold = max(meta.min_vram_gb - 1.5, 6.0)
        if vram_gb < min_vram_threshold:
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="unsupported",
                    reason_code="insufficient_vram",
                    reason=(
                        f"{meta.name} requires ≥{meta.min_vram_gb} GB VRAM "
                        f"(detected {vram_gb:.1f} GB)."
                    ),
                )
            )
            continue

        if meta.min_ram_gb >= 20 and ram_gb < (meta.min_ram_gb - 4.0):
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="unsupported",
                    reason_code="insufficient_ram",
                    reason=(
                        f"{meta.name} needs ~{meta.min_ram_gb} GB system RAM to load & quantize "
                        f"(detected {ram_gb:.1f} GB RAM)."
                    ),
                )
            )
            continue

        if ram_gb < (meta.min_ram_gb - 1.0):
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="warning",
                    reason_code="insufficient_ram",
                    reason=(
                        f"Tight system RAM ({ram_gb:.1f} GB) for {meta.name}; "
                        "close background apps or increase pagefile."
                    ),
                )
            )
            continue

        is_recommended = (
            model_id == "sdxl" if (vram_gb < 10.5 or ram_gb < 20.0) else model_id == "flux-dev"
        )
        training_base_models.append(
            OptionCapability(
                id=model_id,
                support="supported",
                recommended=is_recommended,
            )
        )
    return training_base_models


def _build_training_vram_presets(
    *,
    has_nvidia: bool,
    vram_gb: float,
    tier: str,
) -> list[OptionCapability]:
    preset_specs: tuple[tuple[str, int, float], ...] = (
        ("8gb", 8, 0.0),
        ("12gb", 12, 10.5),
        ("16gb", 16, 14.5),
        ("24gb_plus", 24, 22.0),
    )
    training_vram_presets: list[OptionCapability] = []
    for preset_id, required_gb, threshold_gb in preset_specs:
        if not has_nvidia:
            if preset_id == "8gb":
                training_vram_presets.append(
                    OptionCapability(
                        id=preset_id,
                        support="warning",
                        reason_code="no_gpu",
                        reason="No NVIDIA GPU detected; usable for Dry-Run verification only.",
                        recommended=True,
                    )
                )
            else:
                training_vram_presets.append(
                    OptionCapability(
                        id=preset_id,
                        support="unsupported",
                        reason_code="no_gpu",
                        reason=f"Requires an NVIDIA GPU with ≥{required_gb} GB VRAM.",
                    )
                )
        elif vram_gb < threshold_gb:
            training_vram_presets.append(
                OptionCapability(
                    id=preset_id,
                    support="unsupported",
                    reason_code="insufficient_vram",
                    reason=f"Requires ≥{required_gb} GB VRAM (detected {vram_gb:.1f} GB).",
                )
            )
        else:
            training_vram_presets.append(
                OptionCapability(
                    id=preset_id,
                    support="supported",
                    recommended=(tier == preset_id or (tier == "cpu" and preset_id == "8gb")),
                )
            )
    return training_vram_presets


def _build_training_dtypes(
    *,
    has_nvidia: bool,
    supports_bf16: bool,
    gpu_label: str,
) -> list[OptionCapability]:
    return [
        OptionCapability(
            id="bf16",
            support="supported" if (has_nvidia and supports_bf16) else "unsupported",
            reason_code="ok"
            if (has_nvidia and supports_bf16)
            else ("no_gpu" if not has_nvidia else "no_bf16"),
            reason=(
                None
                if (has_nvidia and supports_bf16)
                else (
                    "bfloat16 requires an Ampere (RTX 30-series) or newer GPU."
                    if not has_nvidia
                    else f"{gpu_label} does not support native bfloat16."
                )
            ),
            recommended=has_nvidia and supports_bf16,
        ),
        OptionCapability(
            id="fp16",
            support="unsupported" if (has_nvidia and supports_bf16) else "supported",
            reason_code="irrational" if (has_nvidia and supports_bf16) else "ok",
            reason=(
                "Native bfloat16 is strictly more stable than float16 on this GPU (prevents NaN)."
                if (has_nvidia and supports_bf16)
                else None
            ),
            recommended=not (has_nvidia and supports_bf16),
        ),
    ]


def _build_training_optimizers(*, has_nvidia: bool, vram_gb: float) -> list[OptionCapability]:
    return [
        OptionCapability(
            id="adamw8bit",
            support="supported" if has_nvidia else "unsupported",
            reason_code="ok" if has_nvidia else "no_cuda_quantization",
            reason=None if has_nvidia else "8-bit AdamW (bitsandbytes) requires a CUDA GPU.",
            recommended=has_nvidia,
        ),
        OptionCapability(
            id="prodigy",
            support=("unsupported" if (has_nvidia and vram_gb < 10.5) else "supported"),
            reason_code="insufficient_vram" if (has_nvidia and vram_gb < 10.5) else "ok",
            reason=(
                f"Prodigy adaptive state increases OOM risk on {vram_gb:.1f} GB VRAM."
                if (has_nvidia and vram_gb < 10.5)
                else None
            ),
        ),
        OptionCapability(
            id="adamw",
            support=("unsupported" if (has_nvidia and vram_gb < 22.0) else "supported"),
            reason_code="irrational" if (has_nvidia and vram_gb < 22.0) else "ok",
            reason=(
                "Full-precision AdamW wastes VRAM vs adamw8bit with no quality gain on ≤16 GB GPUs."
                if (has_nvidia and vram_gb < 22.0)
                else None
            ),
            recommended=not has_nvidia,
        ),
    ]
