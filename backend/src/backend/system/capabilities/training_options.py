from __future__ import annotations

from backend.system.schemas import OptionCapability


def _build_training_base_models(
    *,
    has_gpu: bool,
    vram_gb: float,
    ram_gb: float,
    is_apple_mflux: bool = False,
) -> list[OptionCapability]:
    from backend.runners.mflux import supports_mflux_base_model
    from backend.runners.registry import get_base_models

    training_base_models: list[OptionCapability] = []
    for model_id, meta in get_base_models().items():
        if is_apple_mflux:
            if not supports_mflux_base_model(model_id):
                training_base_models.append(
                    OptionCapability(
                        id=model_id,
                        support="unsupported",
                        reason_code="no_gpu",
                        reason=(
                            "mflux on Apple Silicon supports FLUX.1-dev and FLUX.1-schnell only."
                        ),
                    )
                )
                continue
            if ram_gb < 24.0:
                training_base_models.append(
                    OptionCapability(
                        id=model_id,
                        support="unsupported",
                        reason_code="insufficient_ram",
                        reason=(
                            f"FLUX training via mflux requires ≥24 GB Unified Memory "
                            f"(detected {ram_gb:.1f} GB)."
                        ),
                    )
                )
                continue
            if ram_gb < 32.0:
                training_base_models.append(
                    OptionCapability(
                        id=model_id,
                        support="warning",
                        reason_code="insufficient_ram",
                        reason=(
                            f"Tight Unified Memory ({ram_gb:.1f} GB) for {meta.name} via mflux; "
                            "32+ GB is recommended. Use 4-bit quantization and 512px resolution."
                        ),
                        recommended=(model_id == "flux-dev"),
                    )
                )
                continue
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="supported",
                    recommended=(model_id == "flux-dev"),
                )
            )
            continue

        if not has_gpu:
            training_base_models.append(
                OptionCapability(
                    id=model_id,
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="Real LoRA training requires a CUDA or ROCm GPU (use Dry-Run on CPU).",
                )
            )
            continue

        min_vram_threshold = max(meta.min_vram_gb - 1.5, 4.5)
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

        if meta.modality == "video":
            is_recommended = model_id == "wan21-1.3b" if vram_gb < 22.0 else model_id == "wan21-14b"
        else:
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
    has_gpu: bool,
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
        if not has_gpu:
            if preset_id == "8gb":
                training_vram_presets.append(
                    OptionCapability(
                        id=preset_id,
                        support="warning",
                        reason_code="no_gpu",
                        reason="No CUDA/ROCm GPU detected; usable for Dry-Run verification only.",
                        recommended=True,
                    )
                )
            else:
                training_vram_presets.append(
                    OptionCapability(
                        id=preset_id,
                        support="unsupported",
                        reason_code="no_gpu",
                        reason=f"Requires a CUDA/ROCm GPU with ≥{required_gb} GB VRAM.",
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
    has_gpu: bool,
    supports_bf16: bool,
    gpu_label: str,
) -> list[OptionCapability]:
    return [
        OptionCapability(
            id="bf16",
            support="supported" if (has_gpu and supports_bf16) else "unsupported",
            reason_code="ok"
            if (has_gpu and supports_bf16)
            else ("no_gpu" if not has_gpu else "no_bf16"),
            reason=(
                None
                if (has_gpu and supports_bf16)
                else (
                    "bfloat16 requires an Ampere+ (NVIDIA) or RDNA3+ (AMD) GPU."
                    if not has_gpu
                    else f"{gpu_label} does not support native bfloat16."
                )
            ),
            recommended=has_gpu and supports_bf16,
        ),
        OptionCapability(
            id="fp16",
            support="unsupported" if (has_gpu and supports_bf16) else "supported",
            reason_code="irrational" if (has_gpu and supports_bf16) else "ok",
            reason=(
                "Native bfloat16 is strictly more stable than float16 on this GPU (prevents NaN)."
                if (has_gpu and supports_bf16)
                else None
            ),
            recommended=not (has_gpu and supports_bf16),
        ),
    ]


def _build_training_optimizers(
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bnb: bool = True,
    is_apple_mflux: bool = False,
) -> list[OptionCapability]:
    if is_apple_mflux:
        return [
            OptionCapability(
                id="adamw8bit",
                support="unsupported",
                reason_code="no_cuda_quantization",
                reason="8-bit AdamW (bitsandbytes) is not supported on Apple Silicon (uses AdamW).",
            ),
            OptionCapability(
                id="prodigy",
                support="unsupported",
                reason_code="irrational",
                reason="mflux on Apple Silicon uses AdamW optimizer.",
            ),
            OptionCapability(
                id="adamw",
                support="supported",
                recommended=True,
            ),
        ]

    bnb_ok = has_gpu and supports_bnb
    bnb_reason = (
        "8-bit AdamW (bitsandbytes) is currently supported on NVIDIA CUDA and Linux AMD ROCm."
        if has_gpu
        else "8-bit AdamW (bitsandbytes) requires an NVIDIA CUDA or Linux AMD ROCm GPU."
    )
    hide_full_adamw = bnb_ok and vram_gb < 22.0
    return [
        OptionCapability(
            id="adamw8bit",
            support="supported" if bnb_ok else "unsupported",
            reason_code="ok" if bnb_ok else "no_cuda_quantization",
            reason=None if bnb_ok else bnb_reason,
            recommended=bnb_ok,
        ),
        OptionCapability(
            id="prodigy",
            support=("unsupported" if (has_gpu and vram_gb < 10.5) else "supported"),
            reason_code="insufficient_vram" if (has_gpu and vram_gb < 10.5) else "ok",
            reason=(
                f"Prodigy adaptive state increases OOM risk on {vram_gb:.1f} GB VRAM."
                if (has_gpu and vram_gb < 10.5)
                else None
            ),
        ),
        OptionCapability(
            id="adamw",
            support=("unsupported" if hide_full_adamw else "supported"),
            reason_code="irrational" if hide_full_adamw else "ok",
            reason=(
                "Full-precision AdamW wastes VRAM vs adamw8bit with no quality gain on ≤16 GB GPUs."
                if hide_full_adamw
                else None
            ),
            recommended=not bnb_ok,
        ),
    ]


def _build_training_preview_modes(
    *,
    has_gpu: bool,
    vram_gb: float,
    ram_gb: float,
    is_apple_mflux: bool = False,
) -> list[OptionCapability]:
    if is_apple_mflux:
        if ram_gb < 24.0:
            during_cap = OptionCapability(
                id="during",
                support="unsupported",
                reason_code="insufficient_ram",
                reason=(
                    "Mid-training previews require ≥24 GB Unified Memory on Apple Silicon. "
                    "Use Post-Training Comparison instead."
                ),
            )
            prefer_post = True
        elif ram_gb < 32.0:
            during_cap = OptionCapability(
                id="during",
                support="warning",
                reason_code="insufficient_ram",
                reason=(
                    f"Tight Unified Memory ({ram_gb:.1f} GB) for live mid-training previews; "
                    "Post-Training Comparison is faster and safer."
                ),
            )
            prefer_post = True
        else:
            during_cap = OptionCapability(id="during", support="supported", recommended=True)
            prefer_post = False
        return [
            OptionCapability(id="post_training", support="supported", recommended=prefer_post),
            during_cap,
            OptionCapability(id="off", support="supported"),
        ]

    if not has_gpu:
        return [
            OptionCapability(id="post_training", support="supported", recommended=True),
            OptionCapability(
                id="during",
                support="unsupported",
                reason_code="no_gpu",
                reason=(
                    "Live mid-training previews require a CUDA/ROCm GPU; "
                    "Post-Training Comparison is recommended."
                ),
            ),
            OptionCapability(id="off", support="supported"),
        ]

    if vram_gb < 10.5:
        return [
            OptionCapability(id="post_training", support="supported", recommended=True),
            OptionCapability(
                id="during",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=(
                    f"Mid-training previews compete for VRAM with optimizer states on "
                    f"{vram_gb:.1f} GB GPUs and risk OOM. Use Post-Training Comparison instead."
                ),
            ),
            OptionCapability(id="off", support="supported"),
        ]

    if vram_gb < 14.5:
        return [
            OptionCapability(id="post_training", support="supported", recommended=True),
            OptionCapability(
                id="during",
                support="unsupported",
                reason_code="irrational",
                reason=(
                    f"Mid-training previews add offloading pauses and OOM risk on "
                    f"{vram_gb:.1f} GB VRAM. Post-Training Comparison is faster and safer."
                ),
            ),
            OptionCapability(id="off", support="supported"),
        ]

    return [
        OptionCapability(id="post_training", support="supported"),
        OptionCapability(id="during", support="supported", recommended=True),
        OptionCapability(id="off", support="supported"),
    ]
