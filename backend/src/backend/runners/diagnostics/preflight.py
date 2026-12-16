from __future__ import annotations

from pathlib import Path

from backend.config import get_jobs_dir
from backend.dataset import service as dataset_service
from backend.path_safety import resolve_local_user_path
from backend.runners.diagnostics.common import (
    _free_disk_gb_for_path,
    find_cached_base_model,
)
from backend.runners.diagnostics.preflight_hardware import (
    append_gpu_checks,
    append_model_weight_checks,
    append_vram_ram_and_disk_checks,
)
from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.presets import BASE_MODELS
from backend.runners.schemas import (
    BaseModelCacheStatus,
    TrainingConfig,
    TrainingPreflightCheck,
    TrainingPreflightResponse,
)
from backend.system.models import get_effective_hf_home
from backend.system.settings import get_app_settings


def _append_dataset_check(checks: list[TrainingPreflightCheck], dataset_id: str) -> int:
    active_images = 0
    ds = dataset_service.get_dataset(dataset_id) if dataset_id.strip() else None
    if ds is None:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="blocker",
                title="Source dataset not selected",
                detail="Select a dataset containing at least one active image before starting.",
            )
        )
        return active_images

    items = [it for it in dataset_service.list_items(ds.id) if it.status != "excluded"]
    active_images = sum(1 for it in items if Path(it.source_path).is_file())
    if active_images == 0:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="blocker",
                title="No active images in dataset",
                detail=(
                    f'Dataset "{ds.name}" has no active image files on disk. '
                    "Import images or un-exclude existing items first."
                ),
            )
        )
    elif active_images < 5:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="warning",
                title=f"Small dataset ({active_images} active images)",
                detail=(
                    "Training will run, but 10–30 varied photos typically produce stronger "
                    "generalization and less overfitting."
                ),
            )
        )
    else:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="ok",
                title=f"{active_images} active images ready",
                detail=f'Dataset "{ds.name}" is ready for export and training.',
            )
        )
    return active_images


def run_training_preflight(config: TrainingConfig) -> TrainingPreflightResponse:
    """Evaluate readiness of dataset, engine, hardware, base weights, HF auth, and disk space."""
    from backend.runners import diagnostics as _diagnostics_pkg

    model_meta = BASE_MODELS[config.base_model]
    checks: list[TrainingPreflightCheck] = []

    app_settings = get_app_settings()
    hf_token_configured = bool(app_settings.hf_token_configured)
    hf_home = Path(get_effective_hf_home())
    jobs_dir = get_jobs_dir()

    local_model_path: str | None = None
    custom_path_invalid = False
    if config.custom_model_path and config.custom_model_path.strip():
        try:
            resolved_custom = resolve_local_user_path(config.custom_model_path)
            if resolved_custom.exists():
                local_model_path = str(resolved_custom)
            else:
                custom_path_invalid = True
        except ValueError:
            custom_path_invalid = True
    else:
        local_model_path = find_cached_base_model(model_meta.hf_repo)

    cached_locally = local_model_path is not None
    model_status = BaseModelCacheStatus(
        hf_repo=model_meta.hf_repo,
        gated=model_meta.gated,
        approx_size_gb=model_meta.approx_size_gb,
        local_path=local_model_path,
        cached_locally=cached_locally,
        hf_token_configured=hf_token_configured,
    )

    active_images = _append_dataset_check(checks, config.dataset_id)

    disk_probe_path = jobs_dir if (cached_locally or config.dry_run) else hf_home
    free_disk_gb = _free_disk_gb_for_path(disk_probe_path)

    # Short-circuit GPU / engine / weight blockers when Dry-Run Verification is enabled
    if config.dry_run:
        checks.append(
            TrainingPreflightCheck(
                id="engine",
                status="ok",
                title="Dry-Run Verification mode",
                detail=(
                    "Skips GPU training and base model download to verify crop export, "
                    "YAML config, telemetry, and artifact output."
                ),
            )
        )
        can_start = not any(c.status == "blocker" for c in checks)
        return TrainingPreflightResponse(
            can_start=can_start,
            model_status=model_status,
            active_dataset_images=active_images,
            free_disk_gb=free_disk_gb,
            checks=checks,
        )

    # 2. Training engine check
    engine_health = inspect_ai_toolkit_engine(config.ai_toolkit_path)
    if not engine_health.installed:
        checks.append(
            TrainingPreflightCheck(
                id="engine",
                status="blocker",
                title="ostris/ai-toolkit is not installed",
                detail=(
                    "Install ostris/ai-toolkit via the one-click installer above, "
                    "provide a custom path, or enable Dry-Run Verification."
                ),
                action="install_engine",
                action_label="Install ai-toolkit",
            )
        )
    elif not engine_health.ready:
        missing = ", ".join(engine_health.missing_packages[:5]) or "required packages"
        checks.append(
            TrainingPreflightCheck(
                id="engine",
                status="blocker",
                title="Training engine dependencies incomplete",
                detail=f"Missing in isolated environment: {missing}.",
                action="install_engine",
                action_label="Repair Dependencies",
            )
        )
    else:
        accel = (
            "CUDA"
            if engine_health.torch_cuda_available
            else ("ROCm" if engine_health.torch_rocm_available else "CPU")
        )
        checks.append(
            TrainingPreflightCheck(
                id="engine",
                status="ok",
                title="ostris/ai-toolkit ready",
                detail=(
                    f"PyTorch {engine_health.torch_version} ({accel})"
                    if engine_health.torch_version
                    else "Isolated environment verified."
                ),
            )
        )

    sys_info = _diagnostics_pkg.collect_system_info()
    has_gpu, vram_gb, ram_gb = append_gpu_checks(checks, config, engine_health, sys_info)
    append_model_weight_checks(
        checks,
        config,
        model_meta,
        custom_path_invalid=custom_path_invalid,
        cached_locally=cached_locally,
        local_model_path=local_model_path,
        hf_token_configured=hf_token_configured,
        hf_home=hf_home,
    )
    append_vram_ram_and_disk_checks(
        checks,
        config,
        model_meta,
        has_gpu=has_gpu,
        vram_gb=vram_gb,
        ram_gb=ram_gb,
        cached_locally=cached_locally,
        free_disk_gb=free_disk_gb,
        disk_probe_path=disk_probe_path,
    )

    can_start = not any(c.status == "blocker" for c in checks)
    return TrainingPreflightResponse(
        can_start=can_start,
        model_status=model_status,
        active_dataset_images=active_images,
        free_disk_gb=free_disk_gb,
        checks=checks,
    )
