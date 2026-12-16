from __future__ import annotations

from backend.system.capabilities.autotag import _build_autotag_models, _build_autotag_profiles
from backend.system.capabilities.autotag_quantizations import (
    _build_autotag_model_quantizations,
    _build_autotag_quantizations,
)
from backend.system.capabilities.dataset_tools import (
    _build_autocrop_models,
    _build_autocrop_profiles,
    _build_upscale_models,
    _build_upscale_profiles,
)
from backend.system.capabilities.training_options import (
    _build_training_base_models,
    _build_training_dtypes,
    _build_training_optimizers,
    _build_training_vram_presets,
)
from backend.system.capabilities.training_profiles import _build_training_profiles
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    DatasetCapabilities,
    HardwareCapabilitiesResponse,
    HardwareProfile,
    SystemInfoResponse,
    TrainingCapabilities,
)
from backend.system.settings import get_app_settings


def build_hardware_capabilities(
    sys_info: SystemInfoResponse | None = None,
    *,
    hide_unsupported_options: bool | None = None,
) -> HardwareCapabilitiesResponse:
    """Declaratively evaluate Dataset & Training option compatibility for local hardware."""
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

    return HardwareCapabilitiesResponse(
        hardware=profile,
        hide_unsupported_options=hide_unsupported,
        dataset=DatasetCapabilities(
            autotag_models=_build_autotag_models(has_nvidia=has_nvidia, vram_gb=vram_gb),
            autotag_quantizations=_build_autotag_quantizations(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
                gpu_label=gpu_label,
            ),
            autotag_model_quantizations=_build_autotag_model_quantizations(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
                gpu_label=gpu_label,
            ),
            autotag_profiles=_build_autotag_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
            ),
            autocrop_models=_build_autocrop_models(has_nvidia=has_nvidia, vram_gb=vram_gb),
            autocrop_profiles=_build_autocrop_profiles(has_nvidia=has_nvidia, vram_gb=vram_gb),
            upscale_models=_build_upscale_models(has_nvidia=has_nvidia, vram_gb=vram_gb),
            upscale_profiles=_build_upscale_profiles(has_nvidia=has_nvidia, vram_gb=vram_gb),
        ),
        training=TrainingCapabilities(
            base_models=_build_training_base_models(
                has_nvidia=has_nvidia, vram_gb=vram_gb, ram_gb=ram_gb
            ),
            vram_presets=_build_training_vram_presets(
                has_nvidia=has_nvidia, vram_gb=vram_gb, tier=tier
            ),
            dtypes=_build_training_dtypes(
                has_nvidia=has_nvidia, supports_bf16=supports_bf16, gpu_label=gpu_label
            ),
            optimizers=_build_training_optimizers(has_nvidia=has_nvidia, vram_gb=vram_gb),
            profiles=_build_training_profiles(
                has_nvidia=has_nvidia,
                vram_gb=vram_gb,
                ram_gb=ram_gb,
                supports_bf16=supports_bf16,
            ),
        ),
    )


__all__ = ["build_hardware_capabilities"]
