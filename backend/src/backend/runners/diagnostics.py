from __future__ import annotations

import contextlib
import re
import shutil
from pathlib import Path

from backend.config import get_jobs_dir
from backend.dataset import service as dataset_service
from backend.path_safety import resolve_local_user_path
from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.presets import BASE_MODELS
from backend.runners.schemas import (
    BaseModelCacheStatus,
    BaseModelOption,
    DiagnosisAction,
    TrainingConfig,
    TrainingDiagnosis,
    TrainingPreflightCheck,
    TrainingPreflightResponse,
)
from backend.system.models import get_effective_hf_home, resolve_local_model_path
from backend.system.profiler import collect_system_info
from backend.system.settings import get_app_settings

_MIN_RUN_OVERHEAD_GB = 4.0
_HARD_MIN_DISK_GB = 2.0
_IP_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
_REQ_ID_RE = re.compile(r"\(Request ID:[^)]+\)\s*", re.IGNORECASE)


def _scrub_diagnostic_line(line: str) -> str:
    cleaned = _REQ_ID_RE.sub("", line).strip()
    cleaned = _IP_RE.sub("<redacted-ip>", cleaned)
    return cleaned[:260]


def _get_model_meta(base_model: str) -> BaseModelOption | None:
    return BASE_MODELS.get(base_model)  # type: ignore[arg-type]


def _hf_repo_url(hf_repo: str) -> str:
    return f"https://huggingface.co/{hf_repo}"


def _find_hf_hub_snapshot(hf_repo: str) -> str | None:
    """Directly inspect HF_HOME hub cache for an already-downloaded repo snapshot."""
    if "/" not in hf_repo:
        return None
    org, repo = hf_repo.split("/", 1)
    folder_name = f"models--{org}--{repo}"
    hf_home = Path(get_effective_hf_home())
    candidates = [
        hf_home / "hub" / folder_name / "snapshots",
        hf_home / folder_name / "snapshots",
    ]
    for snapshots_dir in candidates:
        if not snapshots_dir.is_dir():
            continue
        try:
            subdirs = sorted(
                (p for p in snapshots_dir.iterdir() if p.is_dir()),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
        except OSError:
            continue
        for snap in subdirs:
            if (snap / "model_index.json").is_file() or any(snap.rglob("*.safetensors")):
                return str(snap.resolve())
    return None


def find_cached_base_model(hf_repo: str) -> str | None:
    """Find an already-downloaded local copy of a base model via index or direct HF cache."""
    indexed = resolve_local_model_path(hf_repo)
    if indexed:
        return indexed
    return _find_hf_hub_snapshot(hf_repo)


def _free_disk_gb_for_path(target: Path) -> float:
    probe = target
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        return round(usage.free / (1024**3), 1)
    except OSError:
        return 0.0


def run_training_preflight(config: TrainingConfig) -> TrainingPreflightResponse:
    """Evaluate readiness of dataset, engine, hardware, base weights, HF auth, and disk space."""
    model_meta = BASE_MODELS[config.base_model]
    checks: list[TrainingPreflightCheck] = []

    app_settings = get_app_settings()
    hf_token_configured = bool(app_settings.hf_token_configured)
    hf_home = Path(get_effective_hf_home())
    jobs_dir = get_jobs_dir()

    # Resolve base model cache status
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

    # 1. Dataset check
    active_images = 0
    ds = dataset_service.get_dataset(config.dataset_id) if config.dataset_id.strip() else None
    if ds is None:
        checks.append(
            TrainingPreflightCheck(
                id="dataset",
                status="blocker",
                title="Source dataset not selected",
                detail="Select a dataset containing at least one active image before starting.",
            )
        )
    else:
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

    # Disk space baseline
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
        checks.append(
            TrainingPreflightCheck(
                id="engine",
                status="ok",
                title="ostris/ai-toolkit ready",
                detail=(
                    f"PyTorch {engine_health.torch_version} "
                    f"({'CUDA' if engine_health.torch_cuda_available else 'CPU'})"
                    if engine_health.torch_version
                    else "Isolated environment verified."
                ),
            )
        )

    # 3. GPU / CUDA check
    sys_info = collect_system_info()
    primary_gpu = sys_info.gpus[0] if sys_info.gpus else None
    vram_gb = (primary_gpu.vram_total_mb / 1024.0) if primary_gpu else 0.0
    ram_gb = sys_info.memory.total_mb / 1024.0

    if primary_gpu is None:
        checks.append(
            TrainingPreflightCheck(
                id="gpu",
                status="blocker",
                title="No NVIDIA CUDA GPU detected",
                detail=(
                    "Real LoRA training requires a CUDA-capable GPU. Check NVIDIA drivers "
                    "or enable Dry-Run Verification to test the pipeline."
                ),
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

    # 4. Base model weights & HF authentication
    if custom_path_invalid:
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
    elif model_meta.gated and not hf_token_configured:
        checks.append(
            TrainingPreflightCheck(
                id="hf_auth",
                status="blocker",
                title=f"{model_meta.name} requires a Hugging Face token",
                detail=(
                    f"{model_meta.hf_repo} is a gated repo (~{model_meta.approx_size_gb} GB). "
                    "Accept its license on Hugging Face and save your HF_TOKEN in Settings."
                ),
                action="open_hf_settings",
                action_label="Configure HF Token",
                action_url=_hf_repo_url(model_meta.hf_repo),
            )
        )
    elif model_meta.gated:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="warning",
                title=f"Will download ~{model_meta.approx_size_gb} GB (gated repo)",
                detail=(
                    f"HF_TOKEN is configured. Ensure you accepted the license for "
                    f"{model_meta.hf_repo} before starting."
                ),
                action="open_hf_repo",
                action_label="License Page",
                action_url=_hf_repo_url(model_meta.hf_repo),
            )
        )
    else:
        checks.append(
            TrainingPreflightCheck(
                id="model_weights",
                status="warning",
                title=f"Will download ~{model_meta.approx_size_gb} GB on first run",
                detail=f"{model_meta.hf_repo} is not cached yet and will download to {hf_home}.",
                action="open_models_settings",
                action_label="Storage Settings",
            )
        )

    # 5. VRAM & System RAM headroom
    if primary_gpu is not None:
        if model_meta.arch == "flux" and ram_gb < model_meta.min_ram_gb:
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
        elif model_meta.arch == "flux" and not config.quantize and vram_gb < 22:
            checks.append(
                TrainingPreflightCheck(
                    id="vram_ram",
                    status="warning",
                    title="Unquantized FLUX.1 usually exceeds 16 GB VRAM",
                    detail="Enable base model quantization and low-VRAM mode to prevent CUDA OOM.",
                    action="enable_low_vram",
                    action_label="Apply Low-VRAM",
                )
            )

    # 6. Disk space check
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

    can_start = not any(c.status == "blocker" for c in checks)
    return TrainingPreflightResponse(
        can_start=can_start,
        model_status=model_status,
        active_dataset_images=active_images,
        free_disk_gb=free_disk_gb,
        checks=checks,
    )


def _find_matching_line(lines: list[str], patterns: tuple[str, ...]) -> str | None:
    for line in reversed(lines):
        lower = line.lower()
        if any(pat in lower for pat in patterns):
            return _scrub_diagnostic_line(line)
    return None


def diagnose_training_failure(
    error_message: str | None,
    log_lines: list[str],
    *,
    base_model: str = "flux-dev",
    status: str = "failed",
) -> TrainingDiagnosis | None:
    """Classify a failed or interrupted training job into actionable troubleshooting guidance."""
    if status not in ("failed", "stopped"):
        return None
    if status == "stopped" and not error_message:
        return None

    model_meta = _get_model_meta(base_model)
    hf_repo = model_meta.hf_repo if model_meta else base_model
    model_name = model_meta.name if model_meta else base_model
    is_sdxl = base_model == "sdxl"

    combined_lines = [*log_lines[-200:]]
    if error_message:
        combined_lines.append(error_message)
    haystack = "\n".join(combined_lines).lower()

    # 1. Backend restart interruption
    if "interrupted because the backend restarted" in haystack:
        return TrainingDiagnosis(
            code="interrupted",
            title="Run interrupted by app restart",
            summary="The backend closed or restarted while this training job was active.",
            steps=[
                "Click Resume / Re-run above to continue from the latest saved checkpoint.",
                (
                    "To avoid interruptions, minimize LoRA Studio to the system tray "
                    "instead of quitting."
                ),
            ],
            actions=[DiagnosisAction(kind="retry_run", label="Resume / Re-run")],
            matched_line=_scrub_diagnostic_line(error_message or ""),
        )

    # 2. Hugging Face gated repository / auth errors (401 / 403 / GatedRepoError)
    hf_auth_tokens = (
        "gatedrepoerror",
        "cannot access gated repo",
        "access to model",
        "401 client error",
        "403 client error",
        "401 unauthorized",
        "403 forbidden",
        "requires a hugging face token",
    )
    if any(tok in haystack for tok in hf_auth_tokens):
        matched = _find_matching_line(combined_lines, hf_auth_tokens)
        return TrainingDiagnosis(
            code="hf_gated_repo",
            title="Hugging Face authentication or license approval required",
            summary=(
                f"{model_name} ({hf_repo}) could not be accessed from Hugging Face Hub. "
                "Your HF_TOKEN may be missing/invalid or the model license is not yet accepted."
            ),
            steps=[
                f"Open https://huggingface.co/{hf_repo} and accept the model license.",
                "Create a Read access token at Hugging Face → Settings → Access Tokens.",
                ("Paste and verify the token in Settings → Hugging Face, then click Re-run."),
            ],
            actions=[
                DiagnosisAction(kind="open_hf_settings", label="Hugging Face Settings"),
                DiagnosisAction(
                    kind="open_hf_repo",
                    label="Open Model License Page",
                    url=_hf_repo_url(hf_repo),
                ),
            ],
            matched_line=matched,
        )

    # 3. Hugging Face 429 rate limiting
    rate_limit_tokens = ("429 too many requests", "rate limit", "too many requests")
    if any(tok in haystack for tok in rate_limit_tokens):
        matched = _find_matching_line(combined_lines, rate_limit_tokens)
        return TrainingDiagnosis(
            code="hf_rate_limit",
            title="Hugging Face Hub rate limit reached (HTTP 429)",
            summary="Too many unauthenticated or rapid requests were sent to Hugging Face Hub.",
            steps=[
                "Add a free Hugging Face Read token in Settings → Hugging Face to increase limits.",
                "Wait a few minutes for the rate-limit window to reset, then click Re-run.",
            ],
            actions=[
                DiagnosisAction(kind="open_hf_settings", label="Hugging Face Settings"),
                DiagnosisAction(kind="retry_run", label="Retry Run"),
            ],
            matched_line=matched,
        )

    # 4. CUDA / GPU Out of Memory
    oom_tokens = (
        "cuda out of memory",
        "outofmemoryerror",
        "torch.outofmemoryerror",
        "cudnn_status_alloc_failed",
        "hip out of memory",
    )
    if any(tok in haystack for tok in oom_tokens):
        matched = _find_matching_line(combined_lines, oom_tokens)
        actions = [
            DiagnosisAction(kind="apply_lower_vram", label="Edit & Apply Lower VRAM Preset"),
        ]
        if not is_sdxl:
            actions.append(DiagnosisAction(kind="switch_sdxl", label="Edit & Switch to SDXL"))
        return TrainingDiagnosis(
            code="cuda_oom",
            title="GPU ran out of VRAM (CUDA Out of Memory)",
            summary="The selected model, resolution, or LoRA rank exceeded available GPU memory.",
            steps=[
                "Enable Quantize base model, Low-VRAM offloading, and Gradient checkpointing.",
                "Lower bucket resolution to 512px, batch size to 1, and LoRA rank to 8.",
                (
                    "Close GPU-heavy apps (games, ComfyUI, browser hardware acceleration) "
                    "before retrying."
                ),
            ],
            actions=actions,
            matched_line=matched,
        )

    # 5. System RAM / Windows pagefile exhaustion / Linux OOM killer
    ram_tokens = (
        "0xc0000005",
        "3221225477",
        "-1073741819",
        "exit code -9",
        "exit code 137",
        "memoryerror",
        "std::bad_alloc",
        "unable to allocate",
        "oom killer",
    )
    if any(tok in haystack for tok in ram_tokens):
        matched = _find_matching_line(combined_lines, ram_tokens)
        actions = []
        if not is_sdxl:
            actions.append(DiagnosisAction(kind="switch_sdxl", label="Edit & Switch to SDXL"))
        actions.append(
            DiagnosisAction(kind="apply_lower_vram", label="Edit & Apply Lower VRAM Preset")
        )
        return TrainingDiagnosis(
            code="system_ram_oom",
            title="System RAM or Windows pagefile exhausted",
            summary=(
                f"Loading or quantizing {model_name} ran out of host memory "
                "and crashed the process."
            ),
            steps=[
                "Close RAM-heavy apps (browsers, Docker, IDEs) to free host memory.",
                "Switch to SDXL 1.0 Base (~6.9 GB) if your system has 16 GB RAM or less.",
                (
                    "On Windows, increase Virtual Memory (Pagefile) to 32 GB+ on an SSD "
                    "if training FLUX."
                ),
            ],
            actions=actions,
            matched_line=matched,
        )

    # 6. Disk full
    disk_tokens = (
        "no space left on device",
        "errno 28",
        "enospc",
        "not enough space",
        "winerror 112",
        "not enough free disk space",
    )
    if any(tok in haystack for tok in disk_tokens):
        matched = _find_matching_line(combined_lines, disk_tokens)
        return TrainingDiagnosis(
            code="disk_full",
            title="Disk ran out of free space",
            summary=(
                "Model weight download, latent caching, or checkpoint saving ran out of storage."
            ),
            steps=[
                (
                    "Free up space on the drive storing Hugging Face cache and "
                    "LoRA Studio job outputs."
                ),
                "Or move Managed Models Folder to a larger drive in Settings → Models & Storage.",
            ],
            actions=[
                DiagnosisAction(kind="open_models_settings", label="Models & Storage Settings")
            ],
            matched_line=matched,
        )

    # 7. Missing CUDA / NVIDIA driver mismatch
    cuda_tokens = (
        "torch not compiled with cuda",
        "found no nvidia driver",
        "cuda driver version is insufficient",
        "no cuda gpus are available",
        "cudaerrornodevice",
        "nvidia driver on your system is too old",
    )
    if any(tok in haystack for tok in cuda_tokens):
        matched = _find_matching_line(combined_lines, cuda_tokens)
        return TrainingDiagnosis(
            code="missing_cuda",
            title="CUDA / NVIDIA driver unavailable",
            summary="PyTorch could not initialize CUDA on your GPU.",
            steps=[
                "Update to the latest NVIDIA Studio or Game Ready driver and reboot.",
                (
                    "In Training Studio, click Repair / Re-install ai-toolkit so the CUDA "
                    "PyTorch wheel is installed."
                ),
            ],
            actions=[DiagnosisAction(kind="repair_engine", label="Open Engine Setup")],
            matched_line=matched,
        )

    # 8. Engine not installed / missing Python packages
    engine_tokens = (
        "ostris/ai-toolkit was not found",
        "is not ready. missing required packages",
        "no isolated python environment was found",
    )
    if any(tok in haystack for tok in engine_tokens):
        matched = _find_matching_line(combined_lines, engine_tokens)
        return TrainingDiagnosis(
            code="engine_not_ready",
            title="Training engine is not installed or incomplete",
            summary=(
                "ostris/ai-toolkit or its isolated Python environment is missing required files."
            ),
            steps=[
                "Return to Configure mode and click Install ai-toolkit / Install Dependencies.",
                (
                    "Or set a valid Custom ostris/ai-toolkit Path pointing to an "
                    "existing installation."
                ),
            ],
            actions=[DiagnosisAction(kind="repair_engine", label="Open Engine Setup")],
            matched_line=matched,
        )

    dep_tokens = ("modulenotfounderror:", "importerror:", "no module named ")
    if any(tok in haystack for tok in dep_tokens):
        matched = _find_matching_line(combined_lines, dep_tokens)
        return TrainingDiagnosis(
            code="missing_dependency",
            title="Missing Python dependency in ai-toolkit environment",
            summary="The training engine failed to import a required Python package.",
            steps=[
                (
                    "Open Configure mode and click Update / Install Dependencies to repair "
                    "engines/ai-toolkit/.venv."
                ),
                (
                    "If using a custom ai-toolkit folder, run "
                    "`pip install -r requirements.txt` inside its virtualenv."
                ),
            ],
            actions=[DiagnosisAction(kind="repair_engine", label="Open Engine Setup")],
            matched_line=matched,
        )

    # 9. Network / HF download errors
    net_tokens = (
        "connectionerror",
        "readtimeout",
        "connecttimeout",
        "maxretryerror",
        "localentrynotfounderror",
        "nameresolutionerror",
        "temporary failure in name resolution",
        "chunkedencodingerror",
    )
    if any(tok in haystack for tok in net_tokens):
        matched = _find_matching_line(combined_lines, net_tokens)
        return TrainingDiagnosis(
            code="network_error",
            title="Network error while fetching model files",
            summary="Downloading base model weights from Hugging Face Hub was interrupted.",
            steps=[
                "Check your internet connection, VPN, or proxy settings.",
                "Click Re-run — Hugging Face Hub resumes partially downloaded files automatically.",
                "If offline-first mode blocked a missing file, review Settings → Hugging Face.",
            ],
            actions=[
                DiagnosisAction(kind="retry_run", label="Retry Run"),
                DiagnosisAction(kind="open_hf_settings", label="Hugging Face Settings"),
            ],
            matched_line=matched,
        )

    # 10. Dataset export / corrupt image errors
    ds_tokens = (
        "dataset has no active images",
        "dataset not found",
        "no valid source image files",
        "cannot identify image file",
        "unidentifiedimageerror",
    )
    if any(tok in haystack for tok in ds_tokens):
        matched = _find_matching_line(combined_lines, ds_tokens)
        return TrainingDiagnosis(
            code="dataset_error",
            title="Dataset images could not be exported",
            summary="One or more dataset images were missing, excluded, or unreadable.",
            steps=[
                (
                    "Open Dataset Studio and verify images are active (not excluded) "
                    "and still present on disk."
                ),
                "Remove or replace any corrupted image files, then start a new run.",
            ],
            actions=[],
            matched_line=matched,
        )

    # 11. Generic fallback for failed jobs
    if status == "failed":
        summary = (
            _scrub_diagnostic_line(error_message)
            if error_message
            else "The training subprocess exited with a non-zero status."
        )
        return TrainingDiagnosis(
            code="unknown",
            title="Training exited unexpectedly",
            summary=summary,
            steps=[
                "Inspect the highlighted red error lines in the Trainer Output Stream below.",
                "Use Copy Diagnostics or Download Log if you need to report an issue.",
                (
                    "Try Edit & Re-run with a smaller preset or Dry-Run Verification "
                    "to isolate the issue."
                ),
            ],
            actions=[DiagnosisAction(kind="retry_run", label="Re-run")],
            matched_line=_find_matching_line(
                combined_lines,
                ("error running job:", "runtimeerror:", "valueerror:", "oserror:", "traceback"),
            ),
        )

    return None


def safe_read_log_tail(
    log_file: Path, max_lines: int = 300, max_bytes: int = 256 * 1024
) -> list[str]:
    """Read the last `max_lines` from a job train.log file bounded by `max_bytes`."""
    if not log_file.is_file():
        return []
    try:
        size = log_file.stat().st_size
        with log_file.open("rb") as fh:
            if size > max_bytes:
                fh.seek(size - max_bytes)
                raw = fh.read()
                # Drop potentially split first line
                newline_idx = raw.find(b"\n")
                if newline_idx != -1:
                    raw = raw[newline_idx + 1 :]
            else:
                raw = fh.read()
        lines = raw.decode("utf-8", errors="replace").splitlines()
        return lines[-max_lines:]
    except OSError:
        return []


def resolve_job_log_path(work_dir: Path | None) -> Path | None:
    """Return the validated train.log path inside a job work_dir if present."""
    if work_dir is None:
        return None
    with contextlib.suppress(OSError, ValueError):
        log_path = (work_dir / "train.log").resolve()
        if log_path.is_relative_to(work_dir.resolve()) and log_path.is_file():
            return log_path
    return None
