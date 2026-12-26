from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from backend.config import get_jobs_dir
from backend.dataset import service as dataset_service
from backend.dataset.schemas import DatasetSummary
from backend.dataset.video_media import resolve_ffmpeg_binaries
from backend.path_safety import resolve_local_user_path
from backend.runners.backends import get_training_backend, resolve_training_engine
from backend.runners.diagnostics.caption_style import build_caption_style_check
from backend.runners.diagnostics.common import (
    _free_disk_gb_for_path,
    find_cached_base_model,
    is_hf_repo_id,
)
from backend.runners.diagnostics.preflight_hardware import (
    append_gpu_checks,
    append_model_weight_checks,
    append_vram_ram_and_disk_checks,
)
from backend.runners.registry import get_base_models
from backend.runners.schemas import (
    BaseModelCacheStatus,
    TrainingConfig,
    TrainingPreflightCheck,
    TrainingPreflightResponse,
)
from backend.system.models import get_effective_hf_home
from backend.system.settings import get_app_settings


@dataclass(frozen=True)
class DatasetTrainingReadiness:
    dataset: DatasetSummary | None
    active_images: int
    captioned_images: int
    uncaptioned_images: int
    missing_trigger_images: int
    captions: tuple[str, ...] = ()


def has_meaningful_caption(caption: str) -> bool:
    """Return True when caption contains at least one alphanumeric character."""
    stripped = caption.strip()
    return bool(stripped) and any(ch.isalnum() for ch in stripped)


def inspect_dataset_training_readiness(
    dataset_id: str,
    trigger_word: str = "",
) -> DatasetTrainingReadiness:
    """Inspect active dataset images on disk and summarize caption/trigger coverage."""
    ds = dataset_service.get_dataset(dataset_id) if dataset_id.strip() else None
    if ds is None:
        return DatasetTrainingReadiness(
            dataset=None,
            active_images=0,
            captioned_images=0,
            uncaptioned_images=0,
            missing_trigger_images=0,
        )

    active_items = [
        it
        for it in dataset_service.list_items(ds.id)
        if it.status != "excluded" and Path(it.source_path).is_file()
    ]
    active_images = len(active_items)
    captioned_items = [it for it in active_items if has_meaningful_caption(it.caption)]
    captioned_images = len(captioned_items)
    uncaptioned_images = active_images - captioned_images

    tw_low = trigger_word.strip().lower()
    missing_trigger_images = (
        sum(1 for it in captioned_items if tw_low not in it.caption.lower()) if tw_low else 0
    )

    return DatasetTrainingReadiness(
        dataset=ds,
        active_images=active_images,
        captioned_images=captioned_images,
        uncaptioned_images=uncaptioned_images,
        missing_trigger_images=missing_trigger_images,
        captions=tuple(it.caption for it in captioned_items),
    )


def validate_dataset_ready_for_training(dataset_id: str) -> DatasetTrainingReadiness:
    """Ensure a dataset exists, has active images on disk, and has at least one caption."""
    readiness = inspect_dataset_training_readiness(dataset_id)
    ds = readiness.dataset
    if ds is None:
        raise ValueError("Dataset not found")
    if readiness.active_images == 0:
        raise ValueError(f'Dataset "{ds.name}" has no active images on disk.')
    if readiness.captioned_images == 0:
        raise ValueError(
            f'Dataset "{ds.name}" has no captions. '
            "Add captions or run VLM Auto-Tag before starting training."
        )
    return readiness


def _append_dataset_check(
    checks: list[TrainingPreflightCheck],
    config: TrainingConfig,
) -> DatasetTrainingReadiness:
    readiness = inspect_dataset_training_readiness(config.dataset_id, config.trigger_word)
    ds = readiness.dataset
    if ds is None:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="blocker",
                title="Source dataset not selected",
                detail="Select a dataset containing at least one active image before starting.",
            )
        )
        return readiness

    active_images = readiness.active_images
    is_video_ds = ds.modality == "video"
    unit_sg = "clip" if is_video_ds else "image"
    unit_pl = "clips" if is_video_ds else "images"
    unit_any = "clip(s)" if is_video_ds else "image(s)"
    if active_images == 0:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="blocker",
                title=f"No active {unit_pl} in dataset",
                detail=(
                    f'Dataset "{ds.name}" has no active {unit_sg} files on disk. '
                    f"Import {unit_pl} or un-exclude existing items first."
                ),
                action="open_dataset",
                action_label="Open Dataset",
            )
        )
        return readiness

    if active_images < 5:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="warning",
                title=f"Small dataset ({active_images} active {unit_pl})",
                detail=(
                    "Training will run, but 10–30 varied "
                    f"{'clips' if is_video_ds else 'photos'} typically produce stronger "
                    "generalization and less overfitting."
                ),
            )
        )
    else:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="ok",
                title=f"{active_images} active {unit_pl} ready",
                detail=f'Dataset "{ds.name}" has active {unit_sg} files ready for export.',
            )
        )

    if readiness.captioned_images == 0:
        checks.append(
            TrainingPreflightCheck(
                id="captions",
                status="blocker",
                title="No captions in dataset",
                detail=(
                    f'None of the {active_images} active {unit_any} in "{ds.name}" have captions. '
                    "Open Dataset Studio and run captioning or add captions manually "
                    "before training."
                ),
                action="open_dataset",
                action_label="Open Dataset",
            )
        )
    elif readiness.uncaptioned_images > 0:
        checks.append(
            TrainingPreflightCheck(
                id="captions",
                status="warning",
                title=(
                    f"{readiness.uncaptioned_images} of {active_images} "
                    f"active {unit_any} missing captions"
                ),
                detail=(
                    f"{readiness.captioned_images} {unit_any} have captions. "
                    f"Uncaptioned {unit_pl} will train with empty (or trigger-only) text; "
                    f"captioning all active {unit_pl} improves LoRA quality."
                ),
                action="open_dataset",
                action_label="Open Dataset",
            )
        )
    else:
        tw = config.trigger_word.strip()
        if tw and readiness.missing_trigger_images > 0:
            detail = (
                f'Trigger word "{tw}" will be auto-prepended on export for '
                f"{readiness.missing_trigger_images} caption(s) that do not contain it yet."
            )
        elif not tw and ds.trigger_word.strip():
            detail = (
                f'All active captions are ready (dataset trigger "{ds.trigger_word.strip()}" '
                "is currently omitted in this run config)."
            )
        else:
            detail = f"Every active training {unit_sg} has a non-empty caption."
        checks.append(
            TrainingPreflightCheck(
                id="captions",
                status="ok",
                title=f"All {readiness.captioned_images} active {unit_any} captioned",
                detail=detail,
            )
        )

    return readiness


def run_training_preflight(config: TrainingConfig) -> TrainingPreflightResponse:
    """Evaluate readiness of dataset, engine, hardware, base weights, HF auth, and disk space."""
    from backend.runners import diagnostics as _diagnostics_pkg

    model_meta = get_base_models()[config.base_model]
    checks: list[TrainingPreflightCheck] = []

    app_settings = get_app_settings()
    hf_token_configured = bool(app_settings.hf_token_configured)
    hf_home = Path(get_effective_hf_home())
    jobs_dir = get_jobs_dir()

    local_model_path: str | None = None
    custom_path_invalid = False
    custom_path_missing = False
    effective_hf_repo = model_meta.hf_repo
    raw_custom = (config.custom_model_path or "").strip()

    if raw_custom:
        if is_hf_repo_id(raw_custom):
            effective_hf_repo = raw_custom
            local_model_path = find_cached_base_model(raw_custom)
        else:
            try:
                resolved_custom = resolve_local_user_path(raw_custom)
                if resolved_custom.exists():
                    local_model_path = str(resolved_custom)
                else:
                    custom_path_invalid = True
            except ValueError:
                custom_path_invalid = True
    elif config.base_model == "custom" or not model_meta.hf_repo:
        custom_path_missing = True
    else:
        local_model_path = find_cached_base_model(model_meta.hf_repo)

    cached_locally = local_model_path is not None
    model_status = BaseModelCacheStatus(
        hf_repo=effective_hf_repo,
        gated=model_meta.gated and effective_hf_repo == model_meta.hf_repo,
        approx_size_gb=model_meta.approx_size_gb,
        local_path=local_model_path,
        cached_locally=cached_locally,
        hf_token_configured=hf_token_configured,
    )

    readiness = _append_dataset_check(checks, config)
    active_images = readiness.active_images

    if readiness.dataset is not None:
        ds_mod = readiness.dataset.modality
        if ds_mod == "video" and model_meta.modality == "image":
            checks.append(
                TrainingPreflightCheck(
                    id="modality_mismatch",
                    status="blocker",
                    title=f"{model_meta.name} is an image-only model",
                    detail=(
                        "This Video LoRA project requires a video base model "
                        "(Wan 2.1, LTX-Video, or HunyuanVideo) or a custom video architecture."
                    ),
                )
            )
        elif ds_mod == "image" and model_meta.modality == "video":
            checks.append(
                TrainingPreflightCheck(
                    id="modality_mismatch",
                    status="warning",
                    title=f"Image dataset paired with video model ({model_meta.name})",
                    detail=(
                        "Static images can train with num_frames=1, but video LoRA motion "
                        "training works best with a Video LoRA clip project."
                    ),
                )
            )
        if ds_mod == "video" and not config.dry_run and resolve_ffmpeg_binaries()[0] is None:
            checks.append(
                TrainingPreflightCheck(
                    id="ffmpeg",
                    status="blocker",
                    title="FFmpeg is required for Video LoRA dataset export",
                    detail=(
                        "Install FFmpeg or repair backend dependencies (imageio-ffmpeg) "
                        "to trim and normalize video clips before training."
                    ),
                )
            )
        if not (ds_mod == "video" and model_meta.modality == "image"):
            caption_style_check = build_caption_style_check(
                readiness.captions,
                model_meta,
                trigger_word=config.trigger_word or readiness.dataset.trigger_word,
            )
            if caption_style_check is not None:
                checks.append(caption_style_check)

    if config.engine == "remote":
        from backend.runners.remote.preflight import build_remote_preflight_response

        return build_remote_preflight_response(
            config,
            checks,
            model_status,
            active_images=active_images,
            captioned_images=readiness.captioned_images,
            jobs_dir=jobs_dir,
        )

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
            captioned_dataset_images=readiness.captioned_images,
            free_disk_gb=free_disk_gb,
            checks=checks,
        )

    # 2. Training engine check
    sys_info = _diagnostics_pkg.collect_system_info()
    gpu_vendor = sys_info.gpus[0].vendor if sys_info.gpus else "cpu"
    engine_kind = resolve_training_engine(gpu_vendor, config.engine)
    engine_health = get_training_backend(engine_kind).inspect_engine(config.ai_toolkit_path)
    if engine_kind == "mflux":
        if not engine_health.ready:
            missing = ", ".join(engine_health.missing_packages[:5]) or "mflux"
            checks.append(
                TrainingPreflightCheck(
                    id="engine",
                    status="blocker",
                    title="mflux (Apple MLX) is not installed"
                    if not engine_health.installed
                    else "mflux dependencies incomplete",
                    detail=(
                        f"Install mflux in Training Studio (missing: {missing}) "
                        "or enable Dry-Run Verification."
                    ),
                    action="install_engine",
                    action_label="Install mflux"
                    if not engine_health.installed
                    else "Repair Dependencies",
                )
            )
        else:
            ver_detail = (
                f"mflux {engine_health.mflux_version} (Apple MLX)"
                if engine_health.mflux_version
                else "Isolated Apple MLX environment verified."
            )
            checks.append(
                TrainingPreflightCheck(
                    id="engine",
                    status="ok",
                    title="mflux (Apple MLX) ready",
                    detail=ver_detail,
                )
            )
    elif not engine_health.installed:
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

    has_gpu, vram_gb, ram_gb = append_gpu_checks(checks, config, engine_health, sys_info)
    append_model_weight_checks(
        checks,
        config,
        model_meta,
        custom_path_invalid=custom_path_invalid,
        custom_path_missing=custom_path_missing,
        effective_hf_repo=effective_hf_repo,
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
        captioned_dataset_images=readiness.captioned_images,
        free_disk_gb=free_disk_gb,
        checks=checks,
    )
