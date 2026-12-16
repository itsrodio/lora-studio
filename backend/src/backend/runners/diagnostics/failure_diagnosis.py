from __future__ import annotations

from backend.runners.diagnostics.common import _get_model_meta, _scrub_diagnostic_line
from backend.runners.diagnostics.failure_patterns import (
    _CUDA_TOKENS,
    _DATASET_TOKENS,
    _DEP_TOKENS,
    _ENGINE_TOKENS,
    _NET_TOKENS,
    _ROCM_TOKENS,
    _find_matching_line,
    match_auth_or_resource_failure,
)
from backend.runners.schemas import DiagnosisAction, TrainingDiagnosis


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

    matched_diag = match_auth_or_resource_failure(
        haystack,
        combined_lines,
        hf_repo=hf_repo,
        model_name=model_name,
        is_sdxl=is_sdxl,
    )
    if matched_diag is not None:
        return matched_diag

    if any(tok in haystack for tok in _ROCM_TOKENS):
        return TrainingDiagnosis(
            code="missing_cuda",
            title="ROCm / AMD GPU driver unavailable",
            summary="PyTorch could not initialize AMD ROCm/HIP on your GPU.",
            steps=[
                (
                    "Verify AMD ROCm / Adrenalin drivers are installed and your user belongs "
                    "to the `render` and `video` groups on Linux."
                ),
                (
                    "In Training Studio, click Repair / Re-install ai-toolkit so the ROCm "
                    "PyTorch wheel is installed."
                ),
            ],
            actions=[DiagnosisAction(kind="repair_engine", label="Open Engine Setup")],
            matched_line=_find_matching_line(combined_lines, _ROCM_TOKENS),
        )

    if any(tok in haystack for tok in _CUDA_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _CUDA_TOKENS),
        )

    if any(tok in haystack for tok in _ENGINE_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _ENGINE_TOKENS),
        )

    if any(tok in haystack for tok in _DEP_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _DEP_TOKENS),
        )

    if any(tok in haystack for tok in _NET_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _NET_TOKENS),
        )

    if any(tok in haystack for tok in _DATASET_TOKENS):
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
            matched_line=_find_matching_line(combined_lines, _DATASET_TOKENS),
        )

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
