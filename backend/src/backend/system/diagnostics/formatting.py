from __future__ import annotations

import platform
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from backend.runners.ai_toolkit import training_manager
from backend.runners.schemas import TrainingJob
from backend.system.diagnostics.sanitizer import sanitize_diagnostic_text
from backend.system.schemas import SystemInfoResponse

GITHUB_REPO_URL = "https://github.com/lora-studio/lora-studio"
GITHUB_NEW_ISSUE_URL = f"{GITHUB_REPO_URL}/issues/new"
BUG_REPORT_TEMPLATE = "bug_report.yml"
_MAX_ISSUE_URL_LEN = 6200


@dataclass
class _AssembledDiagnostics:
    generated_at: str
    app_version: str
    os_label: str
    gpu_label: str
    suggested_title: str
    summary_markdown: str
    github_issue_url: str
    url_logs_truncated: bool
    included_job: TrainingJob | None
    report_payload: dict[str, Any]
    job_log_text: str | None
    job_yaml_text: str | None
    installer_log_text: str | None
    bundle_files: list[str]


def detect_issue_os_label() -> str:
    """Map current OS to an exact option from .github/ISSUE_TEMPLATE/bug_report.yml."""
    system = platform.system()
    if system == "Windows":
        get_win_ver = getattr(sys, "getwindowsversion", None)
        if callable(get_win_ver):
            try:
                if int(get_win_ver().build) >= 22000:
                    return "Windows 11"
            except Exception:
                pass
        if platform.release() == "11":
            return "Windows 11"
        return "Windows 10"

    if system == "Linux":
        os_release = Path("/etc/os-release")
        if os_release.is_file():
            try:
                content = os_release.read_text(encoding="utf-8", errors="ignore").lower()
                if "ubuntu" in content or "debian" in content:
                    return "Linux (Ubuntu / Debian)"
            except OSError:
                pass
        return "Linux (Other)"

    if system == "Darwin":
        mac_ver = platform.mac_ver()[0].strip()
        return f"macOS {mac_ver}" if mac_ver else "macOS"

    return f"{system} {platform.release()}".strip() or "Linux (Other)"


def format_issue_gpu_label(sys_info: SystemInfoResponse) -> str:
    if not sys_info.gpus:
        return "No NVIDIA/AMD GPU detected (CPU mode)"
    gpu = sys_info.gpus[0]
    vram_gb = gpu.vram_total_mb / 1024.0
    parts = [f"{gpu.name} ({vram_gb:.1f} GB VRAM)"]
    if gpu.vendor == "amd":
        parts.append(f"ROCm {gpu.rocm_version}" if gpu.rocm_version else "AMD ROCm")
        if gpu.driver_version:
            parts.append(f"Driver {gpu.driver_version}")
        if gpu.architecture:
            parts.append(f"Arch {gpu.architecture}")
    elif gpu.vendor == "apple":
        parts.append("Metal MPS")
        if gpu.driver_version:
            parts.append(gpu.driver_version)
        if gpu.architecture:
            parts.append(gpu.architecture)
    else:
        if gpu.cuda_version:
            parts.append(f"CUDA {gpu.cuda_version}")
        if gpu.driver_version:
            parts.append(f"Driver {gpu.driver_version}")
        if gpu.compute_capability:
            parts.append(f"CC {gpu.compute_capability}")
    if len(sys_info.gpus) > 1:
        parts.append(f"+{len(sys_info.gpus) - 1} more GPU(s)")
    return ", ".join(parts)


def _select_job_for_report(
    jobs: list[TrainingJob],
    requested_job_id: str | None,
) -> TrainingJob | None:
    if requested_job_id:
        for job in jobs:
            if job.id == requested_job_id:
                return job
        return training_manager.get_job(requested_job_id)

    for job in jobs:
        if job.status == "failed":
            return job
    return jobs[0] if jobs else None


def _read_sanitized_job_logs(job: TrainingJob, max_lines: int) -> list[str]:
    log_info = training_manager.get_log_path(job.id)
    if log_info is None:
        return []
    log_path, _ = log_info
    try:
        raw_lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []
    tail = raw_lines[-max_lines:]
    return [sanitize_diagnostic_text(line) for line in tail]


def _sanitize_job_summary(job: TrainingJob) -> dict[str, Any]:
    return {
        "id": job.id,
        "status": job.status,
        "engine": job.engine,
        "base_model": job.base_model,
        "current_step": job.current_step,
        "total_steps": job.total_steps,
        "phase": job.phase,
        "error_message": sanitize_diagnostic_text(job.error_message) if job.error_message else None,
        "diagnosis": (
            {
                "code": job.diagnosis.code,
                "title": job.diagnosis.title,
                "summary": sanitize_diagnostic_text(job.diagnosis.summary),
                "matched_line": (
                    sanitize_diagnostic_text(job.diagnosis.matched_line)
                    if job.diagnosis.matched_line
                    else None
                ),
            }
            if job.diagnosis is not None
            else None
        ),
        "config": {
            "base_model": job.config.base_model,
            "lora_rank": job.config.lora_rank,
            "lora_alpha": job.config.lora_alpha,
            "steps": job.config.steps,
            "learning_rate": job.config.learning_rate,
            "batch_size": job.config.batch_size,
            "gradient_accumulation": job.config.gradient_accumulation,
            "resolution": job.config.resolution,
            "optimizer": job.config.optimizer,
            "dtype": job.config.dtype,
            "quantize": job.config.quantize,
            "low_vram": job.config.low_vram,
            "gradient_checkpointing": job.config.gradient_checkpointing,
            "cache_text_embeddings": job.config.cache_text_embeddings,
            "sample_every": job.config.sample_every,
            "save_every": job.config.save_every,
            "dry_run": job.config.dry_run,
            "has_custom_model_path": bool(job.config.custom_model_path),
            "has_custom_ai_toolkit_path": bool(job.config.ai_toolkit_path),
            "trigger_word": "<redacted>" if job.config.trigger_word else "",
            "sample_prompt_count": len(job.config.sample_prompts),
        },
        "created_at": job.created_at,
        "started_at": job.started_at,
        "finished_at": job.finished_at,
    }


def _build_github_issue_url(
    *,
    title: str,
    description: str,
    version: str,
    os_label: str,
    gpu_label: str,
    header_lines: list[str],
    log_lines: list[str],
) -> tuple[str, bool]:
    base_params: dict[str, str] = {
        "template": BUG_REPORT_TEMPLATE,
        "labels": "bug",
        "title": title,
        "version": version,
        "os": os_label,
        "gpu": gpu_label,
    }
    if description.strip():
        base_params["description"] = description.strip()[:1200]

    header_block = "\n".join(header_lines).strip()
    full_logs_block = (
        f"{header_block}\n\n--- Recent sanitized logs ---\n" + "\n".join(log_lines)
        if log_lines
        else header_block
    )

    candidate_params = {**base_params, "logs": full_logs_block}
    candidate_url = f"{GITHUB_NEW_ISSUE_URL}?{urlencode(candidate_params)}"
    if len(candidate_url) <= _MAX_ISSUE_URL_LEN:
        return (candidate_url, False)

    # Progressively shrink trailing log lines to keep the URL safely within browser/GitHub limits
    trimmed_lines = list(log_lines)
    while trimmed_lines:
        trimmed_lines = trimmed_lines[max(1, len(trimmed_lines) // 4) :]
        body = (
            f"{header_block}\n\n"
            "--- Recent sanitized logs (truncated for URL — attach .zip for full log) ---\n"
            + "\n".join(trimmed_lines)
            if trimmed_lines
            else f"{header_block}\n\n(Full logs omitted from URL — attach downloaded .zip bundle.)"
        )
        url = f"{GITHUB_NEW_ISSUE_URL}?{urlencode({**base_params, 'logs': body})}"
        if len(url) <= _MAX_ISSUE_URL_LEN:
            return (url, True)

    fallback_body = (
        f"{header_block[:1500]}\n\n"
        "(Logs trimmed for URL length — please drag and drop the downloaded diagnostic .zip.)"
    )
    fallback_url = f"{GITHUB_NEW_ISSUE_URL}?{urlencode({**base_params, 'logs': fallback_body})}"
    return (fallback_url, True)
