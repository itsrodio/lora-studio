from __future__ import annotations

from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    AutocropProfilePreset,
    AutotagProfilePreset,
    DatasetCapabilities,
    HardwareCapabilitiesResponse,
    HardwareProfile,
    OptionCapability,
    SystemInfoResponse,
    TrainingCapabilities,
    TrainingProfilePreset,
    UpscaleProfilePreset,
)
from backend.system.settings import get_app_settings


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


def _build_autocrop_profiles(*, has_nvidia: bool, vram_gb: float) -> list[AutocropProfilePreset]:
    if not has_nvidia or vram_gb < 3.5:
        return [
            AutocropProfilePreset(
                tier="fast",
                label="Speed",
                description="Fast offline saliency framing.",
                model="heuristic",
            ),
            AutocropProfilePreset(
                tier="balanced",
                label="Balanced",
                description="Fast offline saliency framing.",
                model="heuristic",
            ),
            AutocropProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Offline saliency framing (CUDA GPU required for Florence-2).",
                model="heuristic",
            ),
        ]

    return [
        AutocropProfilePreset(
            tier="fast",
            label="Speed",
            description="Instant local saliency framing.",
            model="heuristic",
        ),
        AutocropProfilePreset(
            tier="balanced",
            label="Balanced",
            description="Florence-2 AI subject grounding.",
            model="florence2",
        ),
        AutocropProfilePreset(
            tier="quality",
            label="Max Quality",
            description="Florence-2 AI subject grounding with semantic detection.",
            model="florence2",
        ),
    ]


def _build_upscale_profiles(*, has_nvidia: bool, vram_gb: float) -> list[UpscaleProfilePreset]:
    if not has_nvidia or vram_gb < 3.5:
        return [
            UpscaleProfilePreset(
                tier="fast",
                label="Speed",
                description="Fast Lanczos 2× sharpen (offline CPU).",
                model="lanczos",
                scale=2,
            ),
            UpscaleProfilePreset(
                tier="balanced",
                label="Balanced",
                description="Lanczos 2× sharpen (offline CPU).",
                model="lanczos",
                scale=2,
            ),
            UpscaleProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Lanczos 4× sharpen (CUDA GPU needed for AI upscalers).",
                model="lanczos",
                scale=4,
            ),
        ]

    if vram_gb < 5.5:
        return [
            UpscaleProfilePreset(
                tier="fast",
                label="Speed",
                description="Real-ESRGAN 2× GPU restoration.",
                model="realesrgan_x2",
                scale=2,
            ),
            UpscaleProfilePreset(
                tier="balanced",
                label="Balanced",
                description="Real-ESRGAN 2× GPU restoration.",
                model="realesrgan_x2",
                scale=2,
            ),
            UpscaleProfilePreset(
                tier="quality",
                label="Max Quality",
                description="Real-ESRGAN 2× (best fit for 4 GB VRAM).",
                model="realesrgan_x2",
                scale=2,
            ),
        ]

    return [
        UpscaleProfilePreset(
            tier="fast",
            label="Speed",
            description="Real-ESRGAN 2× — quick natural photo upscale.",
            model="realesrgan_x2",
            scale=2,
        ),
        UpscaleProfilePreset(
            tier="balanced",
            label="Balanced",
            description="Real-ESRGAN 4× downsampled to 2× — clean edges & detail.",
            model="realesrgan_x4",
            scale=2,
        ),
        UpscaleProfilePreset(
            tier="quality",
            label="Max Quality",
            description="4x-UltraSharp 4× — maximum texture & micro-detail.",
            model="ultrasharp_x4",
            scale=4,
        ),
    ]


def _build_training_profiles(
    *,
    has_nvidia: bool,
    vram_gb: float,
    ram_gb: float,
    supports_bf16: bool,
) -> list[TrainingProfilePreset]:
    dtype = "bf16" if (has_nvidia and supports_bf16) else "fp16"
    optimizer = "adamw8bit" if has_nvidia else "adamw"

    can_flux = has_nvidia and vram_gb >= 10.5 and ram_gb >= 20.0

    # 24+ GB VRAM + >=20 GB RAM (Studio FLUX rig)
    if can_flux and vram_gb >= 22.0:
        return [
            TrainingProfilePreset(
                tier="fast",
                label="Speed",
                description="FLUX.1-schnell · Rank 16 · 512–768px · fast draft iteration.",
                base_model="flux-schnell",
                preset_id="24gb_plus",
                lora_rank=16,
                lora_alpha=16,
                steps=600,
                batch_size=2,
                gradient_accumulation=1,
                resolution=[512, 768],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=False,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
            ),
            TrainingProfilePreset(
                tier="balanced",
                label="Balanced",
                description="FLUX.1-dev · Rank 16 · 512–1024px · quantized fast studio run.",
                base_model="flux-dev",
                preset_id="24gb_plus",
                lora_rank=16,
                lora_alpha=16,
                steps=1000,
                batch_size=2,
                gradient_accumulation=1,
                resolution=[512, 768, 1024],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=False,
                gradient_checkpointing=True,
                cache_text_embeddings=False,
            ),
            TrainingProfilePreset(
                tier="quality",
                label="Max Quality",
                description="FLUX.1-dev · Rank 32 · 768–1024px · unquantized studio quality.",
                base_model="flux-dev",
                preset_id="24gb_plus",
                lora_rank=32,
                lora_alpha=32,
                steps=1200,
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
        ]

    # 16 GB VRAM + >=20 GB RAM
    if can_flux and vram_gb >= 14.5:
        return [
            TrainingProfilePreset(
                tier="fast",
                label="Speed",
                description="FLUX.1-schnell · Rank 16 · 512–768px · quick draft run.",
                base_model="flux-schnell",
                preset_id="16gb",
                lora_rank=16,
                lora_alpha=16,
                steps=600,
                batch_size=1,
                gradient_accumulation=1,
                resolution=[512, 768],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=False,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
            ),
            TrainingProfilePreset(
                tier="balanced",
                label="Balanced",
                description="FLUX.1-dev · Rank 16 · 512–1024px · fast quantized training.",
                base_model="flux-dev",
                preset_id="16gb",
                lora_rank=16,
                lora_alpha=16,
                steps=1000,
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
            TrainingProfilePreset(
                tier="quality",
                label="Max Quality",
                description="FLUX.1-dev · Rank 32 · 512–1024px · max capacity for 16 GB VRAM.",
                base_model="flux-dev",
                preset_id="16gb",
                lora_rank=32,
                lora_alpha=16,
                steps=1200,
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
        ]

    # 12 GB VRAM + >=20 GB RAM
    if can_flux:
        return [
            TrainingProfilePreset(
                tier="fast",
                label="Speed",
                description="FLUX.1-schnell · Rank 8 · 512–768px · quick iteration.",
                base_model="flux-schnell",
                preset_id="12gb",
                lora_rank=8,
                lora_alpha=8,
                steps=600,
                batch_size=1,
                gradient_accumulation=1,
                resolution=[512, 768],
                optimizer=optimizer,
                dtype=dtype,
                quantize=True,
                low_vram=True,
                gradient_checkpointing=True,
                cache_text_embeddings=True,
            ),
            TrainingProfilePreset(
                tier="balanced",
                label="Balanced",
                description="FLUX.1-dev · Rank 16 · 512–1024px · balanced 12 GB profile.",
                base_model="flux-dev",
                preset_id="12gb",
                lora_rank=16,
                lora_alpha=16,
                steps=900,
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
            TrainingProfilePreset(
                tier="quality",
                label="Max Quality",
                description="FLUX.1-dev · Rank 16 · 512–1024px · full steps with offloading.",
                base_model="flux-dev",
                preset_id="12gb",
                lora_rank=16,
                lora_alpha=16,
                steps=1200,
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
        ]

    # 8 GB VRAM, <=16 GB RAM, or CPU Dry-Run -> optimal SDXL profiles
    high_vram_sdxl = has_nvidia and vram_gb >= 10.5
    sdxl_preset_id = "12gb" if high_vram_sdxl else "8gb"
    return [
        TrainingProfilePreset(
            tier="fast",
            label="Speed",
            description="SDXL 1.0 Base · Rank 8 · 512px · fast draft without VRAM spillover.",
            base_model="sdxl",
            preset_id=sdxl_preset_id,
            lora_rank=8,
            lora_alpha=8,
            steps=600,
            batch_size=1,
            gradient_accumulation=1,
            resolution=[512],
            optimizer=optimizer,
            dtype=dtype,
            quantize=True,
            low_vram=True,
            gradient_checkpointing=True,
            cache_text_embeddings=False,
        ),
        TrainingProfilePreset(
            tier="balanced",
            label="Balanced",
            description=(
                "SDXL 1.0 Base · Rank 16 · 512–768px · strong photo fidelity."
                if high_vram_sdxl
                else "SDXL 1.0 Base · Rank 8 · 512px · stable 8 GB training."
            ),
            base_model="sdxl",
            preset_id=sdxl_preset_id,
            lora_rank=16 if high_vram_sdxl else 8,
            lora_alpha=16 if high_vram_sdxl else 8,
            steps=1000,
            batch_size=1,
            gradient_accumulation=1,
            resolution=[512, 768] if high_vram_sdxl else [512],
            optimizer=optimizer,
            dtype=dtype,
            quantize=True,
            low_vram=True,
            gradient_checkpointing=True,
            cache_text_embeddings=False,
        ),
        TrainingProfilePreset(
            tier="quality",
            label="Max Quality",
            description=(
                "SDXL 1.0 Base · Rank 32 · 768–1024px · maximum quality for SDXL."
                if high_vram_sdxl
                else "SDXL 1.0 Base · Rank 16 · 512–768px · maximum quality for 8 GB VRAM."
            ),
            base_model="sdxl",
            preset_id=sdxl_preset_id,
            lora_rank=32 if high_vram_sdxl else 16,
            lora_alpha=16,
            steps=1200,
            batch_size=1,
            gradient_accumulation=1,
            resolution=[768, 1024] if high_vram_sdxl else [512, 768],
            optimizer=optimizer,
            dtype=dtype,
            quantize=True,
            low_vram=True,
            gradient_checkpointing=True,
            cache_text_embeddings=False,
        ),
    ]


def build_hardware_capabilities(
    sys_info: SystemInfoResponse | None = None,
    *,
    hide_unsupported_options: bool | None = None,
) -> HardwareCapabilitiesResponse:
    """Declaratively evaluate Dataset & Training option compatibility for local hardware."""
    from backend.runners.presets import BASE_MODELS

    info = sys_info if sys_info is not None else collect_system_info()
    hide_unsupported = (
        hide_unsupported_options
        if hide_unsupported_options is not None
        else get_app_settings().hide_unsupported_options
    )

    primary_gpu = info.gpus[0] if info.gpus else None
    gpu_label = primary_gpu.name if primary_gpu else "GPU"
    has_nvidia = primary_gpu is not None
    vram_total_mb = primary_gpu.vram_total_mb if primary_gpu else 0
    vram_gb = vram_total_mb / 1024.0
    ram_total_mb = info.memory.total_mb
    ram_gb = ram_total_mb / 1024.0
    supports_bf16 = bool(primary_gpu and primary_gpu.supports_bf16)
    supports_fp8 = bool(primary_gpu and primary_gpu.supports_fp8)
    tier = info.recommended_vram_tier

    profile = HardwareProfile(
        gpu_vendor="nvidia" if has_nvidia else "cpu",
        gpu_name=primary_gpu.name if primary_gpu else None,
        vram_total_mb=vram_total_mb,
        ram_total_mb=ram_total_mb,
        recommended_vram_tier=tier,
        has_cuda=has_nvidia,
        supports_bf16=supports_bf16,
        supports_fp8=supports_fp8,
        cuda_version=primary_gpu.cuda_version if primary_gpu else None,
        compute_capability=primary_gpu.compute_capability if primary_gpu else None,
    )

    # ── Dataset Studio: Autotag VLM models ───────────────────────────────────────────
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
    elif vram_gb < 10.5:
        autotag_models.append(
            OptionCapability(
                id="qwen25vl",
                support="supported",
                recommended=True,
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

    # ── Dataset Studio: Global + Per-Model Autotag Quantizations ─────────────────────
    autotag_model_quantizations = _build_autotag_model_quantizations(
        has_nvidia=has_nvidia,
        vram_gb=vram_gb,
        supports_bf16=supports_bf16,
        gpu_label=gpu_label,
    )
    autotag_quantizations: list[OptionCapability] = [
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

    # ── Dataset Studio: Auto-Crop Models ─────────────────────────────────────────────
    autocrop_models: list[OptionCapability] = [
        OptionCapability(
            id="florence2",
            support="supported" if (has_nvidia and vram_gb >= 3.5) else "unsupported",
            reason_code=(
                "ok"
                if (has_nvidia and vram_gb >= 3.5)
                else ("cpu_slow" if not has_nvidia else "insufficient_vram")
            ),
            reason=(
                None
                if (has_nvidia and vram_gb >= 3.5)
                else (
                    "Florence-2 on CPU is very slow; enable Advanced Mode to force CPU inference."
                    if not has_nvidia
                    else f"Requires ≥4 GB VRAM (detected {vram_gb:.1f} GB)."
                )
            ),
            recommended=has_nvidia and vram_gb >= 3.5,
        ),
        OptionCapability(
            id="heuristic",
            support="supported",
            recommended=not (has_nvidia and vram_gb >= 3.5),
        ),
    ]

    # ── Dataset Studio: Upscaler Models ──────────────────────────────────────────────
    upscale_models: list[OptionCapability] = [
        OptionCapability(
            id="realesrgan_x2",
            support="supported" if (has_nvidia and vram_gb >= 3.5) else "unsupported",
            reason_code=(
                "ok"
                if (has_nvidia and vram_gb >= 3.5)
                else ("cpu_slow" if not has_nvidia else "insufficient_vram")
            ),
            reason=(
                None
                if (has_nvidia and vram_gb >= 3.5)
                else (
                    "AI upscaling on CPU is very slow; use Lanczos or enable Advanced Mode."
                    if not has_nvidia
                    else f"Requires ≥4 GB VRAM (detected {vram_gb:.1f} GB)."
                )
            ),
            recommended=has_nvidia and 3.5 <= vram_gb < 5.5,
        ),
        OptionCapability(
            id="realesrgan_x4",
            support="supported" if (has_nvidia and vram_gb >= 5.5) else "unsupported",
            reason_code=(
                "ok"
                if (has_nvidia and vram_gb >= 5.5)
                else ("no_gpu" if not has_nvidia else "insufficient_vram")
            ),
            reason=(
                None
                if (has_nvidia and vram_gb >= 5.5)
                else (
                    "4× AI upscaling requires an NVIDIA CUDA GPU with ≥6 GB VRAM."
                    if not has_nvidia
                    else f"4× AI upscaling requires ≥6 GB VRAM (detected {vram_gb:.1f} GB)."
                )
            ),
        ),
        OptionCapability(
            id="ultrasharp_x4",
            support="supported" if (has_nvidia and vram_gb >= 5.5) else "unsupported",
            reason_code=(
                "ok"
                if (has_nvidia and vram_gb >= 5.5)
                else ("no_gpu" if not has_nvidia else "insufficient_vram")
            ),
            reason=(
                None
                if (has_nvidia and vram_gb >= 5.5)
                else (
                    "4× UltraSharp requires an NVIDIA CUDA GPU with ≥6 GB VRAM."
                    if not has_nvidia
                    else f"4× UltraSharp requires ≥6 GB VRAM (detected {vram_gb:.1f} GB)."
                )
            ),
            recommended=has_nvidia and vram_gb >= 5.5,
        ),
        OptionCapability(
            id="lanczos",
            support="unsupported" if (has_nvidia and vram_gb >= 3.5) else "supported",
            reason_code="irrational" if (has_nvidia and vram_gb >= 3.5) else "ok",
            reason=(
                "Non-AI Lanczos is hidden on CUDA GPUs (enable Advanced Mode to use it)."
                if (has_nvidia and vram_gb >= 3.5)
                else None
            ),
            recommended=not (has_nvidia and vram_gb >= 3.5),
        ),
    ]

    # ── Training Studio: Base Models (driven by BASE_MODELS registry) ────────────────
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

    # ── Training Studio: VRAM Presets ────────────────────────────────────────────────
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

    # ── Training Studio: Precision (dtype) — hide fp16 when native bf16 is available ─
    training_dtypes: list[OptionCapability] = [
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

    # ── Training Studio: Optimizers — hide irrational full adamw on <=16 GB ──────────
    training_optimizers: list[OptionCapability] = [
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

    return HardwareCapabilitiesResponse(
        hardware=profile,
        hide_unsupported_options=hide_unsupported,
        dataset=DatasetCapabilities(
            autotag_models=autotag_models,
            autotag_quantizations=autotag_quantizations,
            autotag_model_quantizations=autotag_model_quantizations,
            autotag_profiles=_build_autotag_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
            ),
            autocrop_models=autocrop_models,
            autocrop_profiles=_build_autocrop_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
            ),
            upscale_models=upscale_models,
            upscale_profiles=_build_upscale_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
            ),
        ),
        training=TrainingCapabilities(
            base_models=training_base_models,
            vram_presets=training_vram_presets,
            dtypes=training_dtypes,
            optimizers=training_optimizers,
            profiles=_build_training_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                ram_gb=ram_gb,
                supports_bf16=supports_bf16,
            ),
        ),
    )
