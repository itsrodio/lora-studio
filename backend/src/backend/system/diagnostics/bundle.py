from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from typing import Any

from backend.config import APP_VERSION
from backend.runners.ai_toolkit import training_manager
from backend.runners.engine_installer import inspect_ai_toolkit_engine, training_engine_manager
from backend.runners.schemas import TrainingJob
from backend.system.capabilities import build_hardware_capabilities
from backend.system.diagnostics.formatting import (
    _AssembledDiagnostics,
    _build_github_issue_url,
    _read_sanitized_job_logs,
    _sanitize_job_summary,
    _select_job_for_report,
    detect_issue_os_label,
    format_issue_gpu_label,
)
from backend.system.diagnostics.sanitizer import (
    _REDACTED_ITEMS,
    sanitize_diagnostic_text,
    sanitize_training_yaml,
)
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.profiler import collect_system_info
from backend.system.schemas import DiagnosticReportRequest, DiagnosticReportResponse
from backend.system.settings import get_app_settings

_MAX_ZIP_LOG_LINES = 400
_MAX_SUMMARY_LOG_LINES = 45


def _collect_installer_logs() -> str | None:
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
    return "\n\n".join(installer_sections) if installer_sections else None


def _resolve_issue_title_and_description(
    req: DiagnosticReportRequest,
    selected_job: TrainingJob | None,
) -> tuple[str, str]:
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

    return suggested_title, issue_description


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
    installer_log_text = _collect_installer_logs()
    suggested_title, issue_description = _resolve_issue_title_and_description(req, selected_job)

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
            "torch_rocm_available": sys_info.environment.torch_rocm_available,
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

    header_lines: list[str] = [
        f"LoRA Studio {version_str} · {os_summary} · Python {sys_info.environment.python_version}",
        f"GPU: {gpu_label}",
        f"RAM: {sys_info.memory.total_mb / 1024:.1f} GB total "
        f"({sys_info.memory.available_mb / 1024:.1f} GB free) · "
        f"CPU: {sys_info.cpu.physical_cores}C/{sys_info.cpu.logical_cores}T · "
        f"Tier: {sys_info.recommended_vram_tier}",
        f"ML Runtime: torch={sys_info.environment.torch_version or 'missing'} "
        f"(cuda={sys_info.environment.torch_cuda_available}, "
        f"rocm={sys_info.environment.torch_rocm_available}), "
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
