from __future__ import annotations

from backend.system.schemas import AutotagProfilePreset, OptionCapability


def _build_joycaption_cap(
    model_id: str,
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bnb: bool,
) -> OptionCapability:
    joy_min = 7.5 if supports_bnb else 22.0
    if not has_gpu:
        return OptionCapability(
            id=model_id,
            support="unsupported",
            reason_code="no_gpu",
            reason="Requires an NVIDIA CUDA or AMD ROCm GPU with ≥8 GB VRAM.",
        )
    if vram_gb < joy_min:
        req_msg = (
            f"Requires ≥8 GB VRAM (detected {vram_gb:.1f} GB)."
            if supports_bnb
            else (
                f"Requires ≥22 GB VRAM in 16-bit without 4-bit bitsandbytes "
                f"(detected {vram_gb:.1f} GB)."
            )
        )
        return OptionCapability(
            id=model_id,
            support="unsupported",
            reason_code="insufficient_vram",
            reason=req_msg,
        )
    if supports_bnb and vram_gb < 11.0:
        return OptionCapability(
            id=model_id,
            support="warning",
            reason_code="insufficient_vram",
            reason=f"Tight fit on {vram_gb:.1f} GB VRAM; requires 4-bit NF4 quantization.",
        )
    return OptionCapability(id=model_id, support="supported")


def _build_autotag_models(
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bnb: bool = True,
    supports_mlx: bool = False,
) -> list[OptionCapability]:
    autotag_models: list[OptionCapability] = []
    qwen_4bit = supports_bnb or supports_mlx

    qwen3b_min = 5.5 if qwen_4bit else 10.5
    if not has_gpu:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="unsupported",
                reason_code="no_gpu",
                reason="Requires an NVIDIA CUDA, AMD ROCm, or Apple Silicon GPU with ≥6 GB VRAM.",
            )
        )
    elif vram_gb < qwen3b_min:
        req_msg = (
            f"Requires ≥6 GB VRAM (detected {vram_gb:.1f} GB)."
            if qwen_4bit
            else (
                f"Requires ≥11 GB VRAM in 16-bit without 4-bit quantization "
                f"(detected {vram_gb:.1f} GB)."
            )
        )
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=req_msg,
            )
        )
    else:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="supported",
                recommended=(vram_gb < 7.5 if qwen_4bit else vram_gb < 20.0),
            )
        )

    qwen7b_min = 7.5 if qwen_4bit else 20.0
    if not has_gpu:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="unsupported",
                reason_code="no_gpu",
                reason="Requires an NVIDIA CUDA, AMD ROCm, or Apple Silicon GPU with ≥8 GB VRAM.",
            )
        )
    elif vram_gb < qwen7b_min:
        req_msg = (
            f"Requires ≥8 GB VRAM (detected {vram_gb:.1f} GB)."
            if qwen_4bit
            else (
                f"Requires ≥20 GB VRAM in 16-bit without 4-bit quantization "
                f"(detected {vram_gb:.1f} GB)."
            )
        )
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=req_msg,
            )
        )
    else:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="supported",
                recommended=True,
            )
        )

    if not has_gpu:
        autotag_models.append(
            OptionCapability(
                id="florence2",
                support="warning",
                reason_code="cpu_slow",
                reason="Runs on CPU without GPU acceleration (slower than GPU).",
            )
        )
    elif vram_gb < 3.5:
        autotag_models.append(
            OptionCapability(
                id="florence2",
                support="warning",
                reason_code="insufficient_vram",
                reason=f"Low VRAM ({vram_gb:.1f} GB); Florence-2 may offload to system RAM.",
                recommended=True,
            )
        )
    else:
        autotag_models.append(
            OptionCapability(
                id="florence2",
                support="supported",
                recommended=(vram_gb < 5.5 if qwen_4bit else vram_gb < 10.5),
            )
        )

    autotag_models.append(
        _build_joycaption_cap(
            "joycaption_beta1",
            has_gpu=has_gpu,
            vram_gb=vram_gb,
            supports_bnb=supports_bnb,
        )
    )
    autotag_models.append(
        _build_joycaption_cap(
            "joycaption",
            has_gpu=has_gpu,
            vram_gb=vram_gb,
            supports_bnb=supports_bnb,
        )
    )

    if not has_gpu:
        autotag_models.append(
            OptionCapability(
                id="wd14_swinv2",
                support="supported",
                reason="Runs smoothly on CPU (~0.3–0.6s/image) — fast Danbooru tagger.",
            )
        )
        autotag_models.append(
            OptionCapability(
                id="wd14_eva02",
                support="warning",
                reason_code="cpu_slow",
                reason="Runs on CPU without GPU acceleration (slower than WD14 SwinV2 on CPU).",
            )
        )
    else:
        autotag_models.append(OptionCapability(id="wd14_swinv2", support="supported"))
        if vram_gb < 3.5:
            autotag_models.append(
                OptionCapability(
                    id="wd14_eva02",
                    support="warning",
                    reason_code="insufficient_vram",
                    reason=f"Low VRAM ({vram_gb:.1f} GB); EVA02-Large may offload to system RAM.",
                )
            )
        else:
            autotag_models.append(OptionCapability(id="wd14_eva02", support="supported"))

    # Hide non-AI heuristic fallback on capable GPUs in Smart Mode
    autotag_models.append(
        OptionCapability(
            id="heuristic",
            support="unsupported" if (has_gpu and vram_gb >= 3.5) else "supported",
            reason_code="irrational" if (has_gpu and vram_gb >= 3.5) else "ok",
            reason=(
                "Non-AI heuristic fallback is hidden on CUDA/ROCm GPUs (use Florence-2 for speed)."
                if (has_gpu and vram_gb >= 3.5)
                else None
            ),
            recommended=not has_gpu,
        )
    )
    return autotag_models


def _build_autotag_profiles(
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bf16: bool,
    supports_bnb: bool = True,
    supports_mlx: bool = False,
) -> list[AutotagProfilePreset]:
    native_half = "bf16" if supports_bf16 else "fp16"
    supports_4bit = supports_bnb or supports_mlx
    four_bit_label = "4-bit MLX" if supports_mlx else "4-bit NF4"

    if not has_gpu:
        return [
            AutotagProfilePreset(
                tier="fast",
                label="Speed",
                description="Instant offline heuristic tags without GPU.",
                model="heuristic",
                quantization="none",
            ),
            AutotagProfilePreset(
                tier="balanced",
                label="Balanced",
                description="Offline heuristic tags (no CUDA/ROCm GPU detected).",
                model="heuristic",
                quantization="none",
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Florence-2 vision captioning on CPU (slower, higher detail).",
                model="florence2",
                quantization="none",
            ),
        ]

    if not supports_4bit:
        if vram_gb < 10.5:
            return [
                AutotagProfilePreset(
                    tier="fast",
                    label="Speed",
                    description=f"Florence-2 ({native_half}) GPU captioning (~1.5 GB VRAM).",
                    model="florence2",
                    quantization=native_half,
                ),
                AutotagProfilePreset(
                    tier="balanced",
                    label="Balanced",
                    description=f"Florence-2 ({native_half}) GPU captioning (~1.5 GB VRAM).",
                    model="florence2",
                    quantization=native_half,
                ),
                AutotagProfilePreset(
                    tier="quality",
                    label="Max Quality",
                    description=f"Florence-2 ({native_half}) — best native 16-bit VLM under 11 GB.",
                    model="florence2",
                    quantization=native_half,
                ),
            ]
        if vram_gb < 20.0:
            return [
                AutotagProfilePreset(
                    tier="fast",
                    label="Speed",
                    description=f"Florence-2 ({native_half}) — fastest GPU captioning.",
                    model="florence2",
                    quantization=native_half,
                ),
                AutotagProfilePreset(
                    tier="balanced",
                    label="Balanced",
                    description=(
                        f"Qwen2.5-VL-3B ({native_half}) — native 16-bit photo descriptions."
                    ),
                    model="qwen25vl3b",
                    quantization=native_half,
                ),
                AutotagProfilePreset(
                    tier="quality",
                    label="Max Quality",
                    description=f"Qwen2.5-VL-3B ({native_half}) — highest quality 16-bit VLM.",
                    model="qwen25vl3b",
                    quantization=native_half,
                ),
            ]
        return [
            AutotagProfilePreset(
                tier="fast",
                label="Speed",
                description=f"Qwen2.5-VL-3B ({native_half}) — high speed & native precision.",
                model="qwen25vl3b",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="balanced",
                label="Balanced",
                description=f"Qwen2.5-VL-7B ({native_half}) — rich 7B native 16-bit captioning.",
                model="qwen25vl",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description=f"Qwen2.5-VL-7B ({native_half}) — full-precision unquantized VLM.",
                model="qwen25vl",
                quantization=native_half,
            ),
        ]

    if vram_gb < 5.5:
        return [
            AutotagProfilePreset(
                tier="fast",
                label="Speed",
                description="Florence-2 GPU captioning (~1.5 GB VRAM).",
                model="florence2",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="balanced",
                label="Balanced",
                description="Florence-2 GPU captioning (~1.5 GB VRAM).",
                model="florence2",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Best native VLM that fits safely on <6 GB VRAM.",
                model="florence2",
                quantization=native_half,
            ),
        ]

    if vram_gb < 7.5:
        return [
            AutotagProfilePreset(
                tier="fast",
                label="Speed",
                description="Florence-2 ultra-fast GPU captioning.",
                model="florence2",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="balanced",
                label="Balanced",
                description=f"Qwen2.5-VL-3B in {four_bit_label}.",
                model="qwen25vl3b",
                quantization="4bit",
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description=(f"Qwen2.5-VL-3B in {four_bit_label} — highest quality for 6 GB VRAM."),
                model="qwen25vl3b",
                quantization="4bit",
            ),
        ]

    if vram_gb < 20.0:
        # 8 GB, 12 GB, 16 GB GPU rigs
        q3b_quant = native_half if vram_gb >= 10.5 else "4bit"
        return [
            AutotagProfilePreset(
                tier="fast",
                label="Speed",
                description=f"Florence-2 ({native_half}) — fastest GPU captioning.",
                model="florence2",
                quantization=native_half,
            ),
            AutotagProfilePreset(
                tier="balanced",
                label="Balanced",
                description=f"Qwen2.5-VL-3B ({q3b_quant}) — fast & rich photo descriptions.",
                model="qwen25vl3b",
                quantization=q3b_quant,
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description=f"Qwen2.5-VL-7B ({four_bit_label}) — maximum detail for your GPU.",
                model="qwen25vl",
                quantization="4bit",
            ),
        ]

    # 24+ GB Studio rigs
    return [
        AutotagProfilePreset(
            tier="fast",
            label="Speed",
            description=f"Qwen2.5-VL-3B ({native_half}) — high speed & native precision.",
            model="qwen25vl3b",
            quantization=native_half,
        ),
        AutotagProfilePreset(
            tier="balanced",
            label="Balanced",
            description=f"Qwen2.5-VL-7B ({four_bit_label}) — fast 7B captioning.",
            model="qwen25vl",
            quantization="4bit",
        ),
        AutotagProfilePreset(
            tier="quality",
            label="Max Quality",
            description=f"Qwen2.5-VL-7B ({native_half}) — full-precision unquantized VLM.",
            model="qwen25vl",
            quantization=native_half,
        ),
    ]
