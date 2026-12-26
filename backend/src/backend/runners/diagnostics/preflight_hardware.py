from __future__ import annotations

from pathlib import Path

from backend.runners.diagnostics.common import (
    _HARD_MIN_DISK_GB,
    _MIN_RUN_OVERHEAD_GB,
    _hf_repo_url,
)
from backend.runners.schemas import (
    BaseModelOption,
    TrainingConfig,
    TrainingEngineHealth,
    TrainingPreflightCheck,
)
from backend.system.schemas import SystemInfoResponse


def append_gpu_checks(
    checks: list[TrainingPreflightCheck],
    config: TrainingConfig,
    engine_health: TrainingEngineHealth,
    sys_info: SystemInfoResponse,
) -> tuple[bool, float, float]:
    """Evaluate NVIDIA CUDA / AMD ROCm GPU availability, wheel compatibility, and bf16 support."""
    primary_gpu = sys_info.gpus[0] if sys_info.gpus else None
    vram_gb = (primary_gpu.vram_total_mb / 1024.0) if primary_gpu else 0.0
    ram_gb = sys_info.memory.total_mb / 1024.0

    if primary_gpu is None:
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="blocker",
                title="No NVIDIA CUDA or AMD ROCm GPU detected",
                detail=(
                    "Real LoRA training requires a CUDA or ROCm GPU. Check NVIDIA/AMD drivers "
                    "or enable Dry-Run Verification to test the pipeline."
                ),
            )
        )
    elif primary_gpu.vendor == "apple":
        from backend.runners.mflux import supports_mflux_base_model

        if not supports_mflux_base_model(config.base_model):
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="blocker",
                    title="mflux on Apple Silicon supports FLUX models only",
                    detail=(
                        f"{config.base_model} is not supported by mflux-train. Select FLUX.1-dev "
                        "or FLUX.1-schnell, or enable Dry-Run Verification."
                    ),
                )
            )
            return False, vram_gb, ram_gb
        if ram_gb < 24.0:
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="blocker",
                    title=(
                        f"FLUX training via mflux requires ≥24 GB Unified Memory "
                        f"(detected {ram_gb:.1f} GB)"
                    ),
                    detail=(
                        f"{primary_gpu.name} does not have enough Unified Memory for local FLUX "
                        "LoRA training. Use Dataset Studio locally or enable Dry-Run Verification."
                    ),
                )
            )
            return False, vram_gb, ram_gb
        if ram_gb < 32.0:
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="warning",
                    title=f"{primary_gpu.name} ({ram_gb:.1f} GB Unified Memory — tight fit)",
                    detail=(
                        "Metal MLX (mflux) · 32+ GB Unified Memory is recommended for FLUX. "
                        "Use 4-bit quantization and 512px resolution."
                    ),
                )
            )
            return True, vram_gb, ram_gb
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="ok",
                title=f"{primary_gpu.name} ({vram_gb:.1f} GB Unified Budget)",
                detail=f"Metal MLX (mflux) · System RAM {ram_gb:.1f} GB",
            )
        )
        return True, vram_gb, ram_gb
    elif primary_gpu.vendor == "amd":
        arch = (primary_gpu.architecture or "").lower()
        is_windows = sys_info.environment.os_name.lower() == "windows"
        if engine_health.torch_installed and not engine_health.torch_rocm_available:
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="warning",
                    title="PyTorch wheel is not built for AMD ROCm",
                    detail=(
                        f"Detected {primary_gpu.name}, but ai-toolkit venv has "
                        f"torch {engine_health.torch_version}. "
                        "Repair dependencies to install PyTorch ROCm."
                    ),
                    action="install_engine",
                    action_label="Repair Dependencies",
                )
            )
        elif is_windows and arch.startswith("gfx103"):
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="warning",
                    title="Preview Windows ROCm support for RDNA 2",
                    detail=(
                        f"Detected {primary_gpu.name} "
                        f"({primary_gpu.architecture or 'gfx103x'}). "
                        "Windows ROCm on RDNA 2 uses AMD preview nightly wheels (gfx103X-dgpu) "
                        "and requires fp16 precision; Linux or WSL2 ROCm is recommended."
                    ),
                )
            )
        elif is_windows and not arch.startswith(("gfx103", "gfx11", "gfx12")):
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="warning",
                    title="Limited Windows ROCm support for this AMD GPU",
                    detail=(
                        f"Detected {primary_gpu.name} "
                        f"({primary_gpu.architecture or 'unknown arch'}). "
                        "Native Windows ROCm PyTorch wheels target RDNA 2/3/4 (RX 6000/7000/9000); "
                        "Linux or WSL2 ROCm is recommended for older architectures."
                    ),
                )
            )
        elif config.dtype == "bf16" and not primary_gpu.supports_bf16:
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="warning",
                    title="bf16 not natively supported on this GPU",
                    detail=(
                        f"{primary_gpu.name} does not support native bfloat16. "
                        "Switch Precision to float16 for stability."
                    ),
                )
            )
        else:
            rocm_label = f"ROCm {primary_gpu.rocm_version}" if primary_gpu.rocm_version else "ROCm"
            arch_suffix = f" ({primary_gpu.architecture})" if primary_gpu.architecture else ""
            checks.append(
                TrainingPreflightCheck(
                    id="gpu",
                    status="ok",
                    title=f"{primary_gpu.name} ({vram_gb:.1f} GB VRAM)",
                    detail=f"{rocm_label}{arch_suffix} · System RAM {ram_gb:.1f} GB",
                )
            )
    elif engine_health.torch_installed and not engine_health.torch_cuda_available:
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="warning",
                title="PyTorch wheel appears CPU-only",
                detail=(
                    f"Detected {primary_gpu.name}, but ai-toolkit venv has "
                    f"torch {engine_health.torch_version}. Repair dependencies to install CUDA."
                ),
                action="install_engine",
                action_label="Repair Dependencies",
            )
        )
    elif config.dtype == "bf16" and not primary_gpu.supports_bf16:
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="warning",
                title="bf16 not natively supported on this GPU",
                detail=(
                    f"{primary_gpu.name} does not support native bfloat16. "
                    "Switch Precision to float16 for stability."
                ),
            )
        )
    else:
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="ok",
                title=f"{primary_gpu.name} ({vram_gb:.1f} GB VRAM)",
                detail=(
                    f"CUDA {primary_gpu.cuda_version or 'detected'} · System RAM {ram_gb:.1f} GB"
                ),
            )
        )

    return primary_gpu is not None, vram_gb, ram_gb


def append_model_weight_checks(
    checks: list[TrainingPreflightCheck],
    config: TrainingConfig,
    model_meta: BaseModelOption,
    *,
    custom_path_invalid: bool,
    custom_path_missing: bool = False,
    effective_hf_repo: str | None = None,
    cached_locally: bool,
    local_model_path: str | None,
    hf_token_configured: bool,
    hf_home: Path,
) -> None:
    """Evaluate local base model cache, custom path, and gated HF repository access."""
    hf_repo = effective_hf_repo if effective_hf_repo is not None else model_meta.hf_repo
    is_gated = model_meta.gated and hf_repo == model_meta.hf_repo

    if custom_path_missing:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="blocker",
                title="Custom model path or Hugging Face repo required",
                detail=(
                    "Select a local .safetensors checkpoint / Diffusers folder or enter a "
                    "Hugging Face repo ID (org/repo)."
                ),
            )
        )
    elif custom_path_invalid:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="blocker",
                title="Custom base model path not found",
                detail=f"Path does not exist: {config.custom_model_path}",
            )
        )
    elif cached_locally:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="ok",
                title=f"{model_meta.name} cached locally",
                detail=f"Will load directly from {local_model_path} without downloading.",
            )
        )
    elif is_gated and not hf_token_configured:
        checks.append(
            TrainingPreflightCheck(
                id="hf_auth",
                status="blocker",
                title=f"{model_meta.name} requires a Hugging Face token",
                detail=(
                    f"{hf_repo} is a gated repo (~{model_meta.approx_size_gb} GB). "
                    "Accept its license on Hugging Face and save your HF_TOKEN in Settings."
                ),
                action="open_hf_settings",
                action_label="Configure HF Token",
                action_url=_hf_repo_url(hf_repo),
            )
        )
    elif is_gated:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="warning",
                title=f"Will download ~{model_meta.approx_size_gb} GB (gated repo)",
                detail=(
                    f"HF_TOKEN is configured. Ensure you accepted the license for "
                    f"{hf_repo} before starting."
                ),
                action="open_hf_repo",
                action_label="License Page",
                action_url=_hf_repo_url(hf_repo),
            )
        )
    else:
        size_hint = (
            f"~{model_meta.approx_size_gb} GB" if model_meta.approx_size_gb > 0 else "weights"
        )
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="warning",
                title=f"Will download {size_hint} on first run",
                detail=f"{hf_repo} is not cached yet and will download to {hf_home}.",
                action="open_models_settings",
                action_label="Storage Settings",
            )
        )


def append_vram_ram_and_disk_checks(
    checks: list[TrainingPreflightCheck],
    config: TrainingConfig,
    model_meta: BaseModelOption,
    *,
    has_gpu: bool,
    vram_gb: float,
    ram_gb: float,
    cached_locally: bool,
    free_disk_gb: float,
    disk_probe_path: Path,
) -> None:
    """Evaluate VRAM/RAM headroom and available disk space for weights + checkpoints."""
    if has_gpu:
        if model_meta.modality == "video":
            if ram_gb < (model_meta.min_ram_gb - 1.0):
                checks.append(
                    TrainingPreflightCheck(
                        id="vram_ram",
                        status="warning",
                        title=f"Low system RAM for {model_meta.name} ({ram_gb:.1f} GB)",
                        detail=(
                            f"{model_meta.name} recommends ~{model_meta.min_ram_gb} GB RAM "
                            "during loading and quantization. Keep quantization enabled or "
                            "increase pagefile size."
                        ),
                        action="enable_low_vram",
                        action_label="Apply Low-VRAM",
                    )
                )
            elif vram_gb < model_meta.min_vram_gb:
                checks.append(
                    TrainingPreflightCheck(
                        id="vram_ram",
                        status="warning",
                        title=(
                            f"{model_meta.name} recommends ≥{model_meta.min_vram_gb} GB VRAM "
                            f"(detected {vram_gb:.1f} GB)"
                        ),
                        detail=(
                            "Enable quantization, low-VRAM offloading, fewer frames, or switch "
                            "to a lighter video model (Wan 2.1 1.3B / LTX-Video 2B)."
                        ),
                        action="enable_low_vram",
                        action_label="Apply Low-VRAM",
                    )
                )
        elif model_meta.memory_class == "heavy" and ram_gb < (model_meta.min_ram_gb - 1.0):
            checks.append(
                TrainingPreflightCheck(
                    id="vram_ram",
                    status="warning",
                    title=f"Low system RAM for {model_meta.name} ({ram_gb:.1f} GB)",
                    detail=(
                        f"{model_meta.name} needs ~{model_meta.min_ram_gb} GB RAM during loading & "
                        "quantization. On 16 GB RAM machines, SDXL 1.0 Base is much safer."
                    ),
                    action="switch_sdxl",
                    action_label="Switch to SDXL",
                )
            )
        elif vram_gb < model_meta.min_vram_gb:
            checks.append(
                TrainingPreflightCheck(
                    id="vram_ram",
                    status="warning",
                    title=(
                        f"{model_meta.name} recommends ≥{model_meta.min_vram_gb} GB VRAM "
                        f"(detected {vram_gb:.1f} GB)"
                    ),
                    detail=(
                        "Enable quantization, low-VRAM offloading, and 512px resolution, "
                        "or switch to SDXL 1.0 Base."
                    ),
                    action="switch_sdxl" if model_meta.id != "sdxl" else "enable_low_vram",
                    action_label="Switch to SDXL" if model_meta.id != "sdxl" else "Apply Low-VRAM",
                )
            )
        elif model_meta.memory_class == "heavy" and not config.quantize and vram_gb < 22:
            checks.append(
                TrainingPreflightCheck(
                    id="vram_ram",
                    status="warning",
                    title=f"Unquantized {model_meta.name} usually exceeds 16 GB VRAM",
                    detail="Enable base model quantization and low-VRAM mode to prevent CUDA OOM.",
                    action="enable_low_vram",
                    action_label="Apply Low-VRAM",
                )
            )

    required_gb = (
        _MIN_RUN_OVERHEAD_GB
        if cached_locally
        else round(model_meta.approx_size_gb + _MIN_RUN_OVERHEAD_GB, 1)
    )
    if free_disk_gb > 0:
        if free_disk_gb < _HARD_MIN_DISK_GB or (
            not cached_locally and free_disk_gb < model_meta.approx_size_gb
        ):
            checks.append(
                TrainingPreflightCheck(
                    id="disk_space",
                    status="blocker",
                    title=f"Not enough free disk space ({free_disk_gb:.1f} GB free)",
                    detail=(
                        f"At least ~{required_gb:.1f} GB is needed on {disk_probe_path}. "
                        "Free up space or move Managed Models Folder to another drive."
                    ),
                    action="open_models_settings",
                    action_label="Storage Settings",
                )
            )
        elif free_disk_gb < required_gb:
            checks.append(
                TrainingPreflightCheck(
                    id="disk_space",
                    status="warning",
                    title=f"Low free disk space ({free_disk_gb:.1f} GB free)",
                    detail=(
                        f"Recommended ≥{required_gb:.1f} GB on {disk_probe_path} "
                        "for model weights and LoRA checkpoints."
                    ),
                    action="open_models_settings",
                    action_label="Storage Settings",
                )
            )
        else:
            checks.append(
                TrainingPreflightCheck(
                    id="disk_space",
                    status="ok",
                    title=f"{free_disk_gb:.1f} GB free disk space",
                    detail=f"Sufficient headroom on {disk_probe_path}.",
                )
            )
