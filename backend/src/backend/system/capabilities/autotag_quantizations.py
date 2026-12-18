from __future__ import annotations

from backend.system.schemas import OptionCapability


def _build_autotag_quantizations(
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bf16: bool,
    supports_bnb: bool,
    gpu_label: str,
    supports_mlx: bool = False,
) -> list[OptionCapability]:
    four_bit_ok = has_gpu and (supports_bnb or supports_mlx)
    bnb_reason = (
        "4-bit quantization is supported on NVIDIA CUDA, Linux AMD ROCm, and Apple Silicon MLX."
        if has_gpu
        else "4-bit quantization requires an NVIDIA CUDA, Linux AMD ROCm, or Apple Silicon GPU."
    )
    return [
        OptionCapability(
            id="4bit",
            support="supported" if four_bit_ok else "unsupported",
            reason_code="ok" if four_bit_ok else "no_cuda_quantization",
            reason=None if four_bit_ok else bnb_reason,
            recommended=four_bit_ok and vram_gb < 20.0,
        ),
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
                    "bfloat16 inference requires an Ampere+ (NVIDIA), RDNA3+ (AMD), "
                    "or Apple Silicon GPU."
                    if not has_gpu
                    else f"{gpu_label} does not support native bfloat16."
                )
            ),
            recommended=has_gpu and supports_bf16 and (not four_bit_ok or vram_gb >= 20.0),
        ),
        OptionCapability(
            id="fp16",
            support="supported" if (has_gpu and not supports_bf16) else "unsupported",
            reason_code=(
                "ok"
                if (has_gpu and not supports_bf16)
                else ("no_gpu" if not has_gpu else "irrational")
            ),
            reason=(
                None
                if (has_gpu and not supports_bf16)
                else (
                    "float16 GPU inference requires a CUDA, ROCm, or Metal MPS GPU."
                    if not has_gpu
                    else "Native bfloat16 is strictly more stable than float16 on this GPU."
                )
            ),
            recommended=has_gpu and not supports_bf16 and (not four_bit_ok or vram_gb >= 20.0),
        ),
        OptionCapability(
            id="none",
            support="supported" if not has_gpu else "unsupported",
            reason_code="ok" if not has_gpu else "irrational",
            reason=(
                None
                if not has_gpu
                else "Full FP32/CPU precision is irrational when GPU acceleration is available."
            ),
            recommended=not has_gpu,
        ),
    ]


def _build_autotag_model_quantizations(
    *,
    has_gpu: bool,
    vram_gb: float,
    supports_bf16: bool,
    supports_bnb: bool,
    gpu_label: str,
    supports_mlx: bool = False,
) -> dict[str, list[OptionCapability]]:
    """Build strict per-model quantization capabilities so broken/irrational combos are hidden."""
    native_half = "bf16" if supports_bf16 else "fp16"
    bnb_ok = has_gpu and supports_bnb
    mlx_ok = has_gpu and supports_mlx
    qwen_4bit_ok = bnb_ok or mlx_ok
    bnb_reason = (
        "4-bit NF4 (bitsandbytes) is currently supported on NVIDIA CUDA and Linux AMD ROCm."
        if has_gpu
        else "4-bit NF4 (bitsandbytes) requires an NVIDIA CUDA or Linux AMD ROCm GPU."
    )
    joy_4bit_reason = (
        "4-bit JoyCaption uses bitsandbytes NF4, which is unavailable on Apple Silicon "
        "(use bf16 on 32 GB+ Unified Memory)."
        if mlx_ok
        else bnb_reason
    )

    def _quant_list(
        *,
        allow_4bit: bool,
        allow_native_half: bool,
        allow_none: bool,
        rec: str,
        half_reason_vram_gb: float | None = None,
        four_bit_irrational_reason: str | None = None,
        four_bit_available: bool = bnb_ok,
        four_bit_unavail_reason: str = bnb_reason,
    ) -> list[OptionCapability]:
        out: list[OptionCapability] = []

        # 4-bit (bitsandbytes NF4 or Apple Silicon MLX)
        if not four_bit_available:
            out.append(
                OptionCapability(
                    id="4bit",
                    support="unsupported",
                    reason_code="no_cuda_quantization",
                    reason=four_bit_unavail_reason,
                )
            )
        elif allow_4bit:
            out.append(OptionCapability(id="4bit", support="supported", recommended=rec == "4bit"))
        else:
            out.append(
                OptionCapability(
                    id="4bit",
                    support="unsupported",
                    reason_code="irrational",
                    reason=four_bit_irrational_reason
                    or "4-bit quantization is unnecessary for this model.",
                )
            )

        # bfloat16
        if not has_gpu:
            out.append(
                OptionCapability(
                    id="bf16",
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="bfloat16 requires an Ampere+ (NVIDIA) or RDNA3+ (AMD) GPU.",
                )
            )
        elif not supports_bf16:
            out.append(
                OptionCapability(
                    id="bf16",
                    support="unsupported",
                    reason_code="no_bf16",
                    reason=f"{gpu_label} does not support native bfloat16.",
                )
            )
        elif allow_native_half:
            out.append(OptionCapability(id="bf16", support="supported", recommended=rec == "bf16"))
        else:
            out.append(
                OptionCapability(
                    id="bf16",
                    support="unsupported",
                    reason_code="insufficient_vram",
                    reason=(
                        f"Needs ≥{half_reason_vram_gb:.0f} GB VRAM in 16-bit "
                        f"(detected {vram_gb:.1f} GB); use 4-bit NF4."
                        if half_reason_vram_gb
                        else "Not applicable for this model."
                    ),
                )
            )

        # float16
        if not has_gpu:
            out.append(
                OptionCapability(
                    id="fp16",
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="float16 GPU inference requires a CUDA/ROCm GPU.",
                )
            )
        elif supports_bf16:
            out.append(
                OptionCapability(
                    id="fp16",
                    support="unsupported",
                    reason_code="irrational",
                    reason="Native bfloat16 is strictly more stable than float16 on this GPU.",
                )
            )
        elif allow_native_half:
            out.append(OptionCapability(id="fp16", support="supported", recommended=rec == "fp16"))
        else:
            out.append(
                OptionCapability(
                    id="fp16",
                    support="unsupported",
                    reason_code="insufficient_vram",
                    reason=(
                        f"Needs ≥{half_reason_vram_gb:.0f} GB VRAM in 16-bit "
                        f"(detected {vram_gb:.1f} GB); use 4-bit NF4."
                        if half_reason_vram_gb
                        else "Not applicable for this model."
                    ),
                )
            )

        # none (CPU / FP32)
        if allow_none:
            out.append(OptionCapability(id="none", support="supported", recommended=rec == "none"))
        else:
            out.append(
                OptionCapability(
                    id="none",
                    support="unsupported",
                    reason_code="irrational",
                    reason=(
                        "Full FP32/CPU precision wastes VRAM and speed "
                        "when GPU acceleration is available."
                        if has_gpu
                        else "Not applicable for this model."
                    ),
                )
            )

        return out

    return {
        "qwen25vl3b": _quant_list(
            allow_4bit=qwen_4bit_ok and vram_gb >= 5.5,
            allow_native_half=has_gpu and vram_gb >= 10.5,
            allow_none=False,
            rec=native_half if (has_gpu and vram_gb >= 10.5) else "4bit",
            half_reason_vram_gb=11.0,
            four_bit_available=qwen_4bit_ok,
        ),
        "qwen25vl": _quant_list(
            allow_4bit=qwen_4bit_ok and vram_gb >= 7.5,
            allow_native_half=has_gpu and vram_gb >= 20.0,
            allow_none=False,
            rec=native_half if (has_gpu and vram_gb >= 20.0) else "4bit",
            half_reason_vram_gb=20.0,
            four_bit_available=qwen_4bit_ok,
        ),
        "joycaption": _quant_list(
            allow_4bit=bnb_ok and vram_gb >= 7.5,
            allow_native_half=has_gpu and vram_gb >= 22.0,
            allow_none=False,
            rec=native_half if (has_gpu and vram_gb >= 22.0) else "4bit",
            half_reason_vram_gb=22.0,
            four_bit_available=bnb_ok,
            four_bit_unavail_reason=joy_4bit_reason,
        ),
        "joycaption_beta1": _quant_list(
            allow_4bit=bnb_ok and vram_gb >= 7.5,
            allow_native_half=has_gpu and vram_gb >= 22.0,
            allow_none=False,
            rec=native_half if (has_gpu and vram_gb >= 22.0) else "4bit",
            half_reason_vram_gb=22.0,
            four_bit_available=bnb_ok,
            four_bit_unavail_reason=joy_4bit_reason,
        ),
        "wd14_swinv2": _quant_list(
            allow_4bit=False,
            allow_native_half=has_gpu,
            allow_none=not has_gpu,
            rec=native_half if has_gpu else "none",
            four_bit_irrational_reason=(
                "WD14 taggers are compact vision classifiers (~0.4–1.2 GB); "
                "4-bit quantization is unnecessary."
            ),
        ),
        "wd14_eva02": _quant_list(
            allow_4bit=False,
            allow_native_half=has_gpu,
            allow_none=not has_gpu,
            rec=native_half if has_gpu else "none",
            four_bit_irrational_reason=(
                "WD14 taggers are compact vision classifiers (~0.4–1.2 GB); "
                "4-bit quantization is unnecessary."
            ),
        ),
        "florence2": _quant_list(
            allow_4bit=False,
            allow_native_half=has_gpu,
            allow_none=not has_gpu,
            rec=native_half if has_gpu else "none",
            four_bit_irrational_reason=(
                "Florence-2 is already lightweight (~1.5 GB); 4-bit hurts quality with no benefit."
            ),
        ),
        "heuristic": [
            OptionCapability(
                id=qid,
                support="unsupported",
                reason_code="irrational",
                reason="Heuristic captioner does not use neural quantization.",
            )
            for qid in ("4bit", "bf16", "fp16", "none")
        ],
    }
