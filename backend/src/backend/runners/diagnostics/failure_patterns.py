from __future__ import annotations

from backend.runners.diagnostics.common import _hf_repo_url, _scrub_diagnostic_line
from backend.runners.schemas import DiagnosisAction, TrainingDiagnosis

_HF_AUTH_TOKENS = (
    "gatedrepoerror",
    "cannot access gated repo",
    "access to model",
    "401 client error",
    "403 client error",
    "401 unauthorized",
    "403 forbidden",
    "requires a hugging face token",
)
_RATE_LIMIT_TOKENS = ("429 too many requests", "rate limit", "too many requests")
_OOM_TOKENS = (
    "cuda out of memory",
    "outofmemoryerror",
    "torch.outofmemoryerror",
    "cudnn_status_alloc_failed",
    "hip out of memory",
    "rocm out of memory",
    "out of memory on hip",
    "miopenstatusallocfailed",
    "hipstatusallocfailed",
)
_RAM_TOKENS = (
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
_DISK_TOKENS = (
    "no space left on device",
    "errno 28",
    "enospc",
    "not enough space",
    "winerror 112",
    "not enough free disk space",
)
_CUDA_TOKENS = (
    "torch not compiled with cuda",
    "found no nvidia driver",
    "cuda driver version is insufficient",
    "no cuda gpus are available",
    "cudaerrornodevice",
    "nvidia driver on your system is too old",
)
_ROCM_TOKENS = (
    "torch not compiled with hip",
    "hiperrornodevice",
    "no hip gpus are available",
    "hip error: invalid device function",
    "rocblas_status_",
    "miopenstatusunknownerror",
    "hsa_status_error",
    "rocm driver",
)
_ENGINE_TOKENS = (
    "ostris/ai-toolkit was not found",
    "is not ready. missing required packages",
    "no isolated python environment was found",
)
_DEP_TOKENS = ("modulenotfounderror:", "importerror:", "no module named ")
_NET_TOKENS = (
    "connectionerror",
    "readtimeout",
    "connecttimeout",
    "maxretryerror",
    "localentrynotfounderror",
    "nameresolutionerror",
    "temporary failure in name resolution",
    "chunkedencodingerror",
)
_DATASET_TOKENS = (
    "dataset has no active images",
    "dataset not found",
    "no valid source image files",
    "cannot identify image file",
    "unidentifiedimageerror",
)


def _find_matching_line(lines: list[str], patterns: tuple[str, ...]) -> str | None:
    for line in reversed(lines):
        lower = line.lower()
        if any(pat in lower for pat in patterns):
            return _scrub_diagnostic_line(line)
    return None


def match_auth_or_resource_failure(
    haystack: str,
    combined_lines: list[str],
    *,
    hf_repo: str,
    model_name: str,
    is_sdxl: bool,
) -> TrainingDiagnosis | None:
    """Match restart, HF auth/rate-limit, VRAM OOM, host RAM OOM, or disk-full failures."""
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
            matched_line=_scrub_diagnostic_line(combined_lines[-1] if combined_lines else ""),
        )

    if any(tok in haystack for tok in _HF_AUTH_TOKENS):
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
                "Paste and verify the token in Settings → Hugging Face, then click Re-run.",
            ],
            actions=[
                DiagnosisAction(kind="open_hf_settings", label="Hugging Face Settings"),
                DiagnosisAction(
                    kind="open_hf_repo",
                    label="Open Model License Page",
                    url=_hf_repo_url(hf_repo),
                ),
            ],
            matched_line=_find_matching_line(combined_lines, _HF_AUTH_TOKENS),
        )

    if any(tok in haystack for tok in _RATE_LIMIT_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _RATE_LIMIT_TOKENS),
        )

    if any(tok in haystack for tok in _OOM_TOKENS):
        actions = [
            DiagnosisAction(kind="apply_lower_vram", label="Edit & Apply Lower VRAM Preset"),
        ]
        if not is_sdxl:
            actions.append(DiagnosisAction(kind="switch_sdxl", label="Edit & Switch to SDXL"))
        return TrainingDiagnosis(
            code="cuda_oom",
            title="GPU ran out of VRAM (Out of Memory)",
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
            matched_line=_find_matching_line(combined_lines, _OOM_TOKENS),
        )

    if any(tok in haystack for tok in _RAM_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _RAM_TOKENS),
        )

    if any(tok in haystack for tok in _DISK_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _DISK_TOKENS),
        )

    return None
