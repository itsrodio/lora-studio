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
    _build_training_preview_modes,
    _build_training_vram_presets,
)
from backend.system.capabilities.training_profiles import _build_training_profiles
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    DatasetCapabilities,
    GpuVendor,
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
    gpu_vendor: GpuVendor = primary_gpu.vendor if primary_gpu else "cpu"
    has_dataset_gpu = primary_gpu is not None and gpu_vendor in ("nvidia", "amd", "apple")
    is_apple_mflux = gpu_vendor == "apple"
    is_linux = info.environment.os_name.lower() == "linux"
    supports_bnb = (gpu_vendor == "nvidia") or (gpu_vendor == "amd" and is_linux)
    supports_mlx = gpu_vendor == "apple"
    vram_total_mb = primary_gpu.vram_total_mb if primary_gpu else 0
    vram_gb = vram_total_mb / 1024.0
    ram_total_mb = info.memory.total_mb
    ram_gb = ram_total_mb / 1024.0
    has_training_gpu = primary_gpu is not None and (
        gpu_vendor in ("nvidia", "amd") or (is_apple_mflux and ram_gb >= 24.0)
    )
    supports_bf16 = bool(primary_gpu and primary_gpu.supports_bf16)
    supports_fp8 = bool(primary_gpu and primary_gpu.supports_fp8)
    tier = info.recommended_vram_tier

    profile = HardwareProfile(
        gpu_vendor=gpu_vendor,
        gpu_name=primary_gpu.name if primary_gpu else None,
        vram_total_mb=vram_total_mb,
        ram_total_mb=ram_total_mb,
        recommended_vram_tier=tier,
        has_cuda=gpu_vendor == "nvidia",
        has_rocm=gpu_vendor == "amd",
        has_mps=gpu_vendor == "apple",
        has_mlx=supports_mlx,
        supports_bf16=supports_bf16,
        supports_fp8=supports_fp8,
        cuda_version=primary_gpu.cuda_version if primary_gpu else None,
        rocm_version=primary_gpu.rocm_version if primary_gpu else None,
        compute_capability=primary_gpu.compute_capability if primary_gpu else None,
        gpu_architecture=primary_gpu.architecture if primary_gpu else None,
    )

    return HardwareCapabilitiesResponse(
        hardware=profile,
        hide_unsupported_options=hide_unsupported,
        dataset=DatasetCapabilities(
            autotag_models=_build_autotag_models(
                has_gpu=has_dataset_gpu,
                vram_gb=vram_gb,
                supports_bnb=supports_bnb,
                supports_mlx=supports_mlx,
            ),
            autotag_quantizations=_build_autotag_quantizations(
                has_gpu=has_dataset_gpu,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
                supports_bnb=supports_bnb,
                supports_mlx=supports_mlx,
                gpu_label=gpu_label,
            ),
            autotag_model_quantizations=_build_autotag_model_quantizations(
                has_gpu=has_dataset_gpu,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
                supports_bnb=supports_bnb,
                supports_mlx=supports_mlx,
                gpu_label=gpu_label,
            ),
            autotag_profiles=_build_autotag_profiles(
                has_gpu=has_dataset_gpu,
                vram_gb=vram_gb,
                supports_bf16=supports_bf16,
                supports_bnb=supports_bnb,
                supports_mlx=supports_mlx,
            ),
            autocrop_models=_build_autocrop_models(has_gpu=has_dataset_gpu, vram_gb=vram_gb),
            autocrop_profiles=_build_autocrop_profiles(has_gpu=has_dataset_gpu, vram_gb=vram_gb),
            upscale_models=_build_upscale_models(has_gpu=has_dataset_gpu, vram_gb=vram_gb),
            upscale_profiles=_build_upscale_profiles(has_gpu=has_dataset_gpu, vram_gb=vram_gb),
        ),
        training=TrainingCapabilities(
            base_models=_build_training_base_models(
                has_gpu=has_training_gpu,
                vram_gb=vram_gb,
                ram_gb=ram_gb,
                is_apple_mflux=is_apple_mflux,
            ),
            vram_presets=_build_training_vram_presets(
                has_gpu=has_training_gpu, vram_gb=vram_gb, tier=tier
            ),
            dtypes=_build_training_dtypes(
                has_gpu=has_training_gpu, supports_bf16=supports_bf16, gpu_label=gpu_label
            ),
            optimizers=_build_training_optimizers(
                has_gpu=has_training_gpu,
                vram_gb=vram_gb,
                supports_bnb=supports_bnb,
                is_apple_mflux=is_apple_mflux,
            ),
            preview_modes=_build_training_preview_modes(
                has_gpu=has_training_gpu,
                vram_gb=vram_gb,
                ram_gb=ram_gb,
                is_apple_mflux=is_apple_mflux,
            ),
            profiles=_build_training_profiles(
                has_gpu=has_training_gpu,
                vram_gb=vram_gb,
                ram_gb=ram_gb,
                supports_bf16=supports_bf16,
                supports_bnb=supports_bnb,
                is_apple_mflux=is_apple_mflux,
            ),
        ),
    )


__all__ = ["build_hardware_capabilities"]
