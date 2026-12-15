from __future__ import annotations

import io
import json
import platform
import re
import sys
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import yaml

from backend.config import APP_VERSION, get_data_dir
from backend.runners.ai_toolkit import training_manager
from backend.runners.engine_installer import inspect_ai_toolkit_engine, training_engine_manager
from backend.runners.schemas import TrainingJob
from backend.system.capabilities import build_hardware_capabilities
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    DiagnosticReportRequest,
    DiagnosticReportResponse,
    SystemInfoResponse,
)
from backend.system.settings import get_app_settings

GITHUB_REPO_URL = "https://github.com/itsrodio/lora-studio"
GITHUB_NEW_ISSUE_URL = f"{GITHUB_REPO_URL}/issues/new"
BUG_REPORT_TEMPLATE = "bug_report.yml"
_MAX_ISSUE_URL_LEN = 6200
_MAX_ZIP_LOG_LINES = 400
_MAX_SUMMARY_LOG_LINES = 45

_HF_TOKEN_RE = re.compile(r"\bhf_[A-Za-z0-9_-]{6,}\b")
_BEARER_RE = re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE)
_REQ_ID_RE = re.compile(r"\(Request ID:[^)]{1,160}\)\s*", re.IGNORECASE)
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
_WIN_USER_PATH_RE = re.compile(r"([A-Za-z]:\\Users\\)([^\\/\s\"'<>|]+)", re.IGNORECASE)
_WIN_USER_FWD_RE = re.compile(r"([A-Za-z]:/Users/)([^\\/\s\"'<>|]+)", re.IGNORECASE)
_POSIX_HOME_RE = re.compile(r"(/(?:home|Users)/)([^/\s\"'<>|]+)")

_REDACTED_ITEMS: tuple[str, ...] = (
    "Hugging Face tokens & auth headers",
    "Local user paths & OS usernames",
    "IP addresses & Hub request IDs",
    "Trigger words & sample prompts",
)


def _replace_ipv4(match: re.Match[str]) -> str:
    ip = match.group(0)
    if ip in {"127.0.0.1", "0.0.0.0"}:
        return ip
    return "<redacted-ip>"


def sanitize_diagnostic_text(text: str) -> str:
    """Scrub tokens, local user paths, usernames, IPs, and request IDs from diagnostic text."""
    if not text:
        return ""

    out = _HF_TOKEN_RE.sub("hf_<redacted>", text)
    out = _BEARER_RE.sub("Bearer <redacted>", out)
    out = _REQ_ID_RE.sub("", out)
    out = _IPV4_RE.sub(_replace_ipv4, out)

    # Replace exact app data dir and home dir (native + forward-slash variants)
    replacements: list[tuple[str, str]] = []
    for raw_path, placeholder in ((get_data_dir(), "<DATA_DIR>"), (Path.home(), "<USER_HOME>")):
        raw_str = str(raw_path)
        fwd_str = raw_str.replace("\\", "/")
        replacements.append((raw_str, placeholder))
        if fwd_str != raw_str:
            replacements.append((fwd_str, placeholder))

    flags = re.IGNORECASE if sys.platform == "win32" else 0
    for needle, placeholder in sorted(replacements, key=lambda pair: len(pair[0]), reverse=True):
        if needle and len(needle) > 3:
            out = re.sub(re.escape(needle), placeholder, out, flags=flags)

    out = _WIN_USER_PATH_RE.sub(r"\1<user>", out)
    out = _WIN_USER_FWD_RE.sub(r"\1<user>", out)
    out = _POSIX_HOME_RE.sub(r"\1<user>", out)
    return out


def sanitize_training_yaml(raw_yaml: str) -> str:
    """Scrub local paths, trigger words, and personal prompts from generated ai-toolkit YAML."""
    if not raw_yaml.strip():
        return ""
    try:
        parsed = yaml.safe_load(raw_yaml)
    except Exception:
        return sanitize_diagnostic_text(raw_yaml)

    if isinstance(parsed, dict):
        config_block = parsed.get("config")
        if isinstance(config_block, dict):
            processes = config_block.get("process")
            if isinstance(processes, list):
                for proc in processes:
                    if not isinstance(proc, dict):
                        continue
                    if proc.get("trigger_word"):
                        proc["trigger_word"] = "<redacted>"
                    sample = proc.get("sample")
                    if isinstance(sample, dict):
                        prompts = sample.get("prompts")
                        if isinstance(prompts, list) and prompts:
                            sample["prompts"] = [f"<{len(prompts)} prompt(s) redacted>"]
                        if sample.get("neg"):
                            sample["neg"] = "<redacted>"
        rendered = yaml.safe_dump(parsed, sort_keys=False, allow_unicode=True)
        return sanitize_diagnostic_text(rendered)

    return sanitize_diagnostic_text(raw_yaml)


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

    return f"{system} {platform.release()}".strip() or "Linux (Other)"


def format_issue_gpu_label(sys_info: SystemInfoResponse) -> str:
    if not sys_info.gpus:
        return "No NVIDIA GPU detected (CPU mode)"
    gpu = sys_info.gpus[0]
    vram_gb = gpu.vram_total_mb / 1024.0
    parts = [f"{gpu.name} ({vram_gb:.1f} GB VRAM)"]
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


def _assemble_diagnostics(
    request: DiagnosticReportRequest | None = None,
) -> _AssembledDiagnostics:
    req = request or DiagnosticReportRequest()
    generated_at = datetime.now(UTC).isoformat()
    sys_info = collect_system_info()
    caps = build_hardware_capabilities(sys_info)
    engine_health = inspect_ai_toolkit_engine()
    engine_install = training_engine_manager.get_status()
    ml_install = ml_runtime_manager.get_status()
    settings = get_app_settings()

    jobs = training_manager.list_jobs()
    selected_job = (
        _select_job_for_report(jobs, req.job_id) if (req.include_job_logs or req.job_id) else None
    )

    os_label = detect_issue_os_label()
    gpu_label = format_issue_gpu_label(sys_info)
    version_str = f"v{APP_VERSION}"

    job_log_lines = (
        _read_sanitized_job_logs(selected_job, _MAX_ZIP_LOG_LINES)
        if (selected_job is not None and req.include_job_logs)
        else []
    )
    job_yaml_text = (
        sanitize_training_yaml(selected_job.yaml_config)
        if (selected_job is not None and req.include_job_logs and selected_job.yaml_config)
        else None
    )

    installer_sections: list[str] = []
    engine_logs = training_engine_manager.get_recent_logs(120)
    if engine_logs:
        installer_sections.append(
            "=== ai-toolkit installer ===\n"
            + "\n".join(sanitize_diagnostic_text(line) for line in engine_logs)
        )
    ml_logs = ml_runtime_manager.get_recent_logs(120)
    if ml_logs:
        installer_sections.append(
            "=== ML VLM runtime installer ===\n"
            + "\n".join(sanitize_diagnostic_text(line) for line in ml_logs)
        )
    installer_log_text = "\n\n".join(installer_sections) if installer_sections else None

    if req.title and req.title.strip():
        suggested_title = req.title.strip()
        if not suggested_title.lower().startswith("bug:"):
            suggested_title = f"bug: {suggested_title}"
    elif selected_job is not None and selected_job.diagnosis is not None:
        suggested_title = (
            f"bug: [{selected_job.diagnosis.code}] {selected_job.diagnosis.title} "
            f"({selected_job.base_model})"
        )
    elif selected_job is not None and selected_job.status == "failed":
        suggested_title = f"bug: training failed on {selected_job.base_model}"
    else:
        suggested_title = "bug: "

    if req.description and req.description.strip():
        issue_description = sanitize_diagnostic_text(req.description.strip())
    elif selected_job is not None and selected_job.diagnosis is not None:
        issue_description = sanitize_diagnostic_text(
            f"{selected_job.diagnosis.title}: {selected_job.diagnosis.summary}"
        )
    else:
        issue_description = ""

    sanitized_engine_health = engine_health.model_dump()
    for path_key in ("engine_path", "python_path"):
        if sanitized_engine_health.get(path_key):
            sanitized_engine_health[path_key] = sanitize_diagnostic_text(
                str(sanitized_engine_health[path_key])
            )

    report_payload: dict[str, Any] = {
        "schema_version": 1,
        "generated_at": generated_at,
        "app_version": APP_VERSION,
        "os": {
            "label": os_label,
            "system": sys_info.environment.os_name,
            "release": sys_info.environment.os_version,
            "python_version": sys_info.environment.python_version,
        },
        "hardware": {
            "gpu_label": gpu_label,
            "gpus": [gpu.model_dump() for gpu in sys_info.gpus],
            "gpu_error": (
                sanitize_diagnostic_text(sys_info.gpu_error) if sys_info.gpu_error else None
            ),
            "cpu": sys_info.cpu.model_dump(),
            "memory": sys_info.memory.model_dump(),
            "recommended_vram_tier": sys_info.recommended_vram_tier,
            "capability_profile": caps.hardware.model_dump(),
        },
        "environment": {
            "torch_installed": sys_info.environment.torch_installed,
            "torch_version": sys_info.environment.torch_version,
            "torch_cuda_available": sys_info.environment.torch_cuda_available,
            "transformers_installed": sys_info.environment.transformers_installed,
            "bitsandbytes_installed": sys_info.environment.bitsandbytes_installed,
            "spandrel_installed": sys_info.environment.spandrel_installed,
            "ai_toolkit": sanitized_engine_health,
            "engine_install_status": {
                **engine_install.model_dump(),
                "message": sanitize_diagnostic_text(engine_install.message),
                "error": (
                    sanitize_diagnostic_text(engine_install.error) if engine_install.error else None
                ),
            },
            "ml_runtime_install_status": {
                **ml_install.model_dump(),
                "message": sanitize_diagnostic_text(ml_install.message),
                "error": (sanitize_diagnostic_text(ml_install.error) if ml_install.error else None),
            },
        },
        "settings": {
            "hf_token_configured": settings.hf_token_configured,
            "hf_token_source": settings.hf_token_source,
            "hf_offline_first": settings.hf_offline_first,
            "hf_disable_hub_kernels": settings.hf_disable_hub_kernels,
            "hide_unsupported_options": settings.hide_unsupported_options,
        },
        "selected_job": _sanitize_job_summary(selected_job) if selected_job is not None else None,
        "recent_jobs": [_sanitize_job_summary(job) for job in jobs[:5]],
        "redacted_items": list(_REDACTED_ITEMS),
    }

    os_raw = f"{sys_info.environment.os_name} {sys_info.environment.os_version}".strip()
    os_summary = os_label if not os_raw or os_raw == os_label else f"{os_label} ({os_raw})"

    # Build human-readable diagnostic header + Markdown summary
    header_lines: list[str] = [
        f"LoRA Studio {version_str} · {os_summary} · Python {sys_info.environment.python_version}",
        f"GPU: {gpu_label}",
        f"RAM: {sys_info.memory.total_mb / 1024:.1f} GB total "
        f"({sys_info.memory.available_mb / 1024:.1f} GB free) · "
        f"CPU: {sys_info.cpu.physical_cores}C/{sys_info.cpu.logical_cores}T · "
        f"Tier: {sys_info.recommended_vram_tier}",
        f"ML Runtime: torch={sys_info.environment.torch_version or 'missing'} "
        f"(cuda={sys_info.environment.torch_cuda_available}), "
        f"transformers={sys_info.environment.transformers_installed}, "
        f"bnb={sys_info.environment.bitsandbytes_installed}",
        f"ai-toolkit: installed={engine_health.installed}, ready={engine_health.ready}, "
        f"commit={engine_health.git_commit or 'n/a'}, "
        f"dedicated_venv={engine_health.uses_dedicated_venv}, "
        f"torch={engine_health.torch_version or 'missing'}, "
        f"missing={','.join(engine_health.missing_packages) or 'none'}",
        f"Settings: hf_token={settings.hf_token_configured} ({settings.hf_token_source}), "
        f"offline_first={settings.hf_offline_first}, "
        f"advanced_mode={not settings.hide_unsupported_options}",
    ]

    if selected_job is not None:
        cfg = selected_job.config
        header_lines.append(
            f"Training Job: id={selected_job.id}, status={selected_job.status}, "
            f"step={selected_job.current_step}/{selected_job.total_steps}, "
            f"model={selected_job.base_model}, dtype={cfg.dtype}, quantize={cfg.quantize}, "
            f"low_vram={cfg.low_vram}, rank={cfg.lora_rank}/{cfg.lora_alpha}, "
            f"res={cfg.resolution}, opt={cfg.optimizer}"
        )
        if selected_job.diagnosis is not None:
            header_lines.append(
                f"Diagnosis: [{selected_job.diagnosis.code}] {selected_job.diagnosis.title}"
            )
            if selected_job.diagnosis.matched_line:
                matched = sanitize_diagnostic_text(selected_job.diagnosis.matched_line)
                header_lines.append(f"Matched error: {matched}")
        elif selected_job.error_message:
            header_lines.append(f"Error: {sanitize_diagnostic_text(selected_job.error_message)}")

    summary_sections = [
        "# LoRA Studio Diagnostic Report",
        "",
        f"Generated: `{generated_at}`",
        "",
        "## System & Environment",
        "",
        "```text",
        *header_lines,
        "```",
    ]
    if issue_description:
        summary_sections.extend(["", "## Problem Summary", "", issue_description])

    summary_log_tail = job_log_lines[-_MAX_SUMMARY_LOG_LINES:]
    if summary_log_tail:
        summary_sections.extend(
            [
                "",
                f"## Training Log Tail (last {len(summary_log_tail)} lines)",
                "",
                "```text",
                *summary_log_tail,
                "```",
            ]
        )

    summary_markdown = "\n".join(summary_sections).strip() + "\n"

    github_issue_url, url_trimmed_for_len = _build_github_issue_url(
        title=suggested_title,
        description=issue_description,
        version=version_str,
        os_label=os_label,
        gpu_label=gpu_label,
        header_lines=header_lines,
        log_lines=summary_log_tail,
    )
    url_logs_truncated = url_trimmed_for_len or (len(job_log_lines) > len(summary_log_tail))

    bundle_files = ["summary.md", "report.json"]
    job_log_text = "\n".join(job_log_lines) + "\n" if job_log_lines else None
    if selected_job is not None and job_log_text:
        bundle_files.append(f"logs/training_{selected_job.id}.log")
    if selected_job is not None and job_yaml_text:
        bundle_files.append(f"logs/training_{selected_job.id}_config.yaml")
    if installer_log_text:
        bundle_files.append("logs/installer.log")

    return _AssembledDiagnostics(
        generated_at=generated_at,
        app_version=APP_VERSION,
        os_label=os_label,
        gpu_label=gpu_label,
        suggested_title=suggested_title,
        summary_markdown=summary_markdown,
        github_issue_url=github_issue_url,
        url_logs_truncated=url_logs_truncated,
        included_job=selected_job,
        report_payload=report_payload,
        job_log_text=job_log_text,
        job_yaml_text=job_yaml_text,
        installer_log_text=installer_log_text,
        bundle_files=bundle_files,
    )


def build_diagnostic_report(
    request: DiagnosticReportRequest | None = None,
) -> DiagnosticReportResponse:
    assembled = _assemble_diagnostics(request)
    return DiagnosticReportResponse(
        generated_at=assembled.generated_at,
        app_version=assembled.app_version,
        os_label=assembled.os_label,
        gpu_label=assembled.gpu_label,
        suggested_title=assembled.suggested_title,
        summary_markdown=assembled.summary_markdown,
        github_issue_url=assembled.github_issue_url,
        url_logs_truncated=assembled.url_logs_truncated,
        included_job_id=assembled.included_job.id if assembled.included_job else None,
        included_job_name=assembled.included_job.name if assembled.included_job else None,
        bundle_files=assembled.bundle_files,
        redacted_items=list(_REDACTED_ITEMS),
    )


def build_diagnostic_bundle(
    request: DiagnosticReportRequest | None = None,
) -> tuple[bytes, str]:
    assembled = _assemble_diagnostics(request)
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    filename = f"lora-studio-diagnostics-v{assembled.app_version}-{stamp}.zip"

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("summary.md", assembled.summary_markdown)
        zf.writestr(
            "report.json",
            json.dumps(assembled.report_payload, indent=2, ensure_ascii=False) + "\n",
        )
        if assembled.included_job is not None and assembled.job_log_text:
            zf.writestr(f"logs/training_{assembled.included_job.id}.log", assembled.job_log_text)
        if assembled.included_job is not None and assembled.job_yaml_text:
            zf.writestr(
                f"logs/training_{assembled.included_job.id}_config.yaml",
                assembled.job_yaml_text,
            )
        if assembled.installer_log_text:
            zf.writestr("logs/installer.log", assembled.installer_log_text + "\n")

    return (buf.getvalue(), filename)
