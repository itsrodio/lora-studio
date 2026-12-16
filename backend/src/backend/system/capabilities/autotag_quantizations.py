from __future__ import annotations

from backend.system.schemas import OptionCapability


def _build_autotag_quantizations(
    *,
    has_nvidia: bool,
    vram_gb: float,
    supports_bf16: bool,
    gpu_label: str,
) -> list[OptionCapability]:
    return [
        OptionCapability(
            id="4bit",
            support="supported" if has_nvidia else "unsupported",
            reason_code="ok" if has_nvidia else "no_cuda_quantization",
            reason=None if has_nvidia else "4-bit NF4 (bitsandbytes) requires an NVIDIA CUDA GPU.",
            recommended=has_nvidia and vram_gb < 20.0,
        ),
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
                    "bfloat16 inference requires an Ampere (RTX 30-series) or newer GPU."
                    if not has_nvidia
                    else f"{gpu_label} does not support native bfloat16."
                )
            ),
            recommended=has_nvidia and supports_bf16 and vram_gb >= 20.0,
        ),
        OptionCapability(
            id="fp16",
            support="supported" if (has_nvidia and not supports_bf16) else "unsupported",
            reason_code=(
                "ok"
                if (has_nvidia and not supports_bf16)
                else ("no_gpu" if not has_nvidia else "irrational")
            ),
            reason=(
                None
                if (has_nvidia and not supports_bf16)
                else (
                    "float16 GPU inference requires a CUDA GPU."
                    if not has_nvidia
                    else "Native bfloat16 is strictly more stable than float16 on this GPU."
                )
            ),
            recommended=has_nvidia and not supports_bf16 and vram_gb >= 20.0,
        ),
        OptionCapability(
            id="none",
            support="supported" if not has_nvidia else "unsupported",
            reason_code="ok" if not has_nvidia else "irrational",
            reason=(
                None
                if not has_nvidia
                else "Full FP32/CPU precision is irrational when a CUDA GPU is available."
            ),
            recommended=not has_nvidia,
        ),
    ]


def _build_autotag_model_quantizations(
    *,
    has_nvidia: bool,
    vram_gb: float,
    supports_bf16: bool,
    gpu_label: str,
) -> dict[str, list[OptionCapability]]:
    """Build strict per-model quantization capabilities so broken/irrational combos are hidden."""
    native_half = "bf16" if supports_bf16 else "fp16"

    def _quant_list(
        *,
        allow_4bit: bool,
        allow_native_half: bool,
        allow_none: bool,
        rec: str,
        half_reason_vram_gb: float | None = None,
        four_bit_irrational_reason: str | None = None,
    ) -> list[OptionCapability]:
        out: list[OptionCapability] = []

        # 4-bit NF4
        if not has_nvidia:
            out.append(
                OptionCapability(
                    id="4bit",
                    support="unsupported",
                    reason_code="no_cuda_quantization",
                    reason="4-bit NF4 (bitsandbytes) requires an NVIDIA CUDA GPU.",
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
        if not has_nvidia:
            out.append(
                OptionCapability(
                    id="bf16",
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="bfloat16 requires an Ampere (RTX 30-series) or newer GPU.",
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
        if not has_nvidia:
            out.append(
                OptionCapability(
                    id="fp16",
                    support="unsupported",
                    reason_code="no_gpu",
                    reason="float16 GPU inference requires a CUDA GPU.",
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
                        "Full FP32/CPU precision wastes VRAM and speed when CUDA is available."
                        if has_nvidia
                        else "Not applicable for this model."
                    ),
                )
            )

        return out

    return {
        "qwen25vl3b": _quant_list(
            allow_4bit=has_nvidia and vram_gb >= 5.5,
            allow_native_half=has_nvidia and vram_gb >= 10.5,
            allow_none=False,
            rec=native_half if (has_nvidia and vram_gb >= 10.5) else "4bit",
            half_reason_vram_gb=11.0,
        ),
        "qwen25vl": _quant_list(
            allow_4bit=has_nvidia and vram_gb >= 7.5,
            allow_native_half=has_nvidia and vram_gb >= 20.0,
            allow_none=False,
            rec=native_half if (has_nvidia and vram_gb >= 20.0) else "4bit",
            half_reason_vram_gb=20.0,
        ),
        "joycaption": _quant_list(
            allow_4bit=has_nvidia and vram_gb >= 7.5,
            allow_native_half=has_nvidia and vram_gb >= 22.0,
            allow_none=False,
            rec=native_half if (has_nvidia and vram_gb >= 22.0) else "4bit",
            half_reason_vram_gb=22.0,
        ),
        "florence2": _quant_list(
            allow_4bit=False,
            allow_native_half=has_nvidia,
            allow_none=not has_nvidia,
            rec=native_half if has_nvidia else "none",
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
