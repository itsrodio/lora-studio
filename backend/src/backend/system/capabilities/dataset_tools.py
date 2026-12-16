from __future__ import annotations

from backend.system.schemas import (
    AutocropProfilePreset,
    OptionCapability,
    UpscaleProfilePreset,
)


def _build_autocrop_models(*, has_nvidia: bool, vram_gb: float) -> list[OptionCapability]:
    return [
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


def _build_upscale_models(*, has_nvidia: bool, vram_gb: float) -> list[OptionCapability]:
    return [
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
