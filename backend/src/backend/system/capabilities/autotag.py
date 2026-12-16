from __future__ import annotations

from backend.system.schemas import AutotagProfilePreset, OptionCapability


def _build_autotag_models(*, has_nvidia: bool, vram_gb: float) -> list[OptionCapability]:
    autotag_models: list[OptionCapability] = []

    if not has_nvidia:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="unsupported",
                reason_code="no_gpu",
                reason="Requires an NVIDIA CUDA GPU with ≥6 GB VRAM for 4-bit inference.",
            )
        )
    elif vram_gb < 5.5:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=f"Requires ≥6 GB VRAM (detected {vram_gb:.1f} GB).",
            )
        )
    else:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl3b",
                support="supported",
                recommended=vram_gb < 7.5,
            )
        )

    if not has_nvidia:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="unsupported",
                reason_code="no_gpu",
                reason="Requires an NVIDIA CUDA GPU with ≥8 GB VRAM.",
            )
        )
    elif vram_gb < 7.5:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=f"Requires ≥8 GB VRAM (detected {vram_gb:.1f} GB).",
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

    if not has_nvidia:
        autotag_models.append(
            OptionCapability(
                id="florence2",
                support="warning",
                reason_code="cpu_slow",
                reason="Runs on CPU without GPU acceleration (slower than CUDA).",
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
                recommended=vram_gb < 5.5,
            )
        )

    if not has_nvidia:
        autotag_models.append(
            OptionCapability(
                id="joycaption",
                support="unsupported",
                reason_code="no_gpu",
                reason="Requires an NVIDIA CUDA GPU with ≥8 GB VRAM.",
            )
        )
    elif vram_gb < 7.5:
        autotag_models.append(
            OptionCapability(
                id="joycaption",
                support="unsupported",
                reason_code="insufficient_vram",
                reason=f"Requires ≥8 GB VRAM (detected {vram_gb:.1f} GB).",
            )
        )
    elif vram_gb < 11.0:
        autotag_models.append(
            OptionCapability(
                id="joycaption",
                support="warning",
                reason_code="insufficient_vram",
                reason=f"Tight fit on {vram_gb:.1f} GB VRAM; requires 4-bit NF4 quantization.",
            )
        )
    else:
        autotag_models.append(OptionCapability(id="joycaption", support="supported"))

    # Hide non-AI heuristic fallback on capable NVIDIA GPUs in Smart Mode
    autotag_models.append(
        OptionCapability(
            id="heuristic",
            support="unsupported" if (has_nvidia and vram_gb >= 3.5) else "supported",
            reason_code="irrational" if (has_nvidia and vram_gb >= 3.5) else "ok",
            reason=(
                "Non-AI heuristic fallback is hidden on CUDA GPUs (use Florence-2 for speed)."
                if (has_nvidia and vram_gb >= 3.5)
                else None
            ),
            recommended=not has_nvidia,
        )
    )
    return autotag_models


def _build_autotag_profiles(
    *,
    has_nvidia: bool,
    vram_gb: float,
    supports_bf16: bool,
) -> list[AutotagProfilePreset]:
    native_half = "bf16" if supports_bf16 else "fp16"

    if not has_nvidia:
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
                description="Offline heuristic tags (no CUDA GPU detected).",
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
                description="Qwen2.5-VL-3B in 4-bit NF4.",
                model="qwen25vl3b",
                quantization="4bit",
            ),
            AutotagProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Qwen2.5-VL-3B in 4-bit NF4 — highest quality for 6 GB VRAM.",
                model="qwen25vl3b",
                quantization="4bit",
            ),
        ]

    if vram_gb < 20.0:
        # 8 GB, 12 GB, 16 GB NVIDIA rigs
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
                description="Qwen2.5-VL-7B (4-bit NF4) — maximum detail for your GPU.",
                model="qwen25vl",
                quantization="4bit",
            ),
        ]

    # 24+ GB NVIDIA Studio rigs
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
            description="Qwen2.5-VL-7B (4-bit NF4) — fast 7B captioning.",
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
