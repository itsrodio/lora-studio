from __future__ import annotations

import platform
import re
from datetime import datetime
from urllib.parse import urlencode

from backend.config import APP_VERSION
from backend.runners.engine_installer import inspect_ai_toolkit_engine
from backend.runners.mflux.inspection import inspect_mflux_engine
from backend.runners.registry import get_base_models
from backend.runners.schemas import (
    HardwareReportBackend,
    HardwareReportOs,
    HardwareReportResponse,
    HardwareReportStatus,
    HardwareReportVendor,
    TrainingJob,
)
from backend.system.diagnostics.formatting import detect_issue_os_label
from backend.system.diagnostics.sanitizer import sanitize_diagnostic_text
from backend.system.profiler import collect_system_info
from backend.system.schemas import GpuInfo

REGISTRY_REPO_URL = "https://github.com/lora-studio/lora-studio-registry"
REGISTRY_NEW_ISSUE_URL = f"{REGISTRY_REPO_URL}/issues/new"
HARDWARE_REPORT_TEMPLATE = "hardware-report.yml"
_MAX_HARDWARE_ISSUE_URL_LEN = 4000
_MAX_TITLE_LEN = 140
_ACTIVE_JOB_STATUSES = frozenset({"pending", "exporting", "running"})
_OOM_WORD_RE = re.compile(r"\boom\b", re.IGNORECASE)


def _format_gb(mb: int) -> str:
    if mb <= 0:
        return "0"
    gb = round(mb / 1024.0, 1)
    if gb.is_integer():
        return str(int(gb))
    return f"{gb:.1f}"


def _format_bool(value: bool) -> str:
    return "true" if value else "false"


def _format_lr(lr: float) -> str:
    return f"{lr:g}"


def _format_duration(started_at: str | None, finished_at: str | None) -> str | None:
    if not started_at or not finished_at:
        return None
    try:
        start = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
        end = datetime.fromisoformat(finished_at.replace("Z", "+00:00"))
    except ValueError:
        return None
    total_sec = int((end - start).total_seconds())
    if total_sec < 0:
        return None
    hours, rem = divmod(total_sec, 3600)
    minutes, seconds = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {minutes:02d}m"
    if minutes > 0:
        return f"{minutes}m {seconds:02d}s"
    return f"{seconds}s"


def _derive_report_status(job: TrainingJob) -> HardwareReportStatus:
    if job.status == "completed":
        return "verified"
    if job.status == "failed":
        if job.diagnosis is not None:
            if job.diagnosis.code in {"cuda_oom", "system_ram_oom"}:
                return "oom"
            if job.diagnosis.code == "missing_cuda":
                return "unsupported"
        err = job.error_message or ""
        if "out of memory" in err.lower() or _OOM_WORD_RE.search(err):
            return "oom"
        if job.current_step > 0:
            return "partial"
        return "unsupported"
    if job.status == "stopped":
        return "partial" if job.current_step > 0 else "unsupported"
    return "unsupported"


def _resolve_os(os_name: str | None) -> HardwareReportOs:
    lowered = (os_name or platform.system()).lower()
    if "windows" in lowered:
        return "windows"
    if "darwin" in lowered or "macos" in lowered:
        return "macos"
    return "linux"


def _resolve_effective_steps_per_sec(job: TrainingJob) -> float | None:
    if job.steps_per_sec is not None and job.steps_per_sec > 0:
        return job.steps_per_sec
    rates = [
        m.steps_per_sec for m in job.metrics if m.steps_per_sec is not None and m.steps_per_sec > 0
    ]
    if not rates:
        return None
    return sum(rates) / len(rates)


def _format_gpu_env_parts(primary: GpuInfo | None, gpu_count: int) -> list[str]:
    if primary is None:
        return []
    parts: list[str] = []
    if primary.cuda_version:
        parts.append(f"CUDA {primary.cuda_version}")
    if primary.rocm_version:
        parts.append(f"ROCm {primary.rocm_version}")
    if primary.driver_version:
        parts.append(f"Driver {primary.driver_version}")
    if primary.compute_capability:
        parts.append(f"CC {primary.compute_capability}")
    if primary.architecture:
        parts.append(f"Arch {primary.architecture}")
    parts.append(f"bf16={_format_bool(primary.supports_bf16)}")
    parts.append(f"fp8={_format_bool(primary.supports_fp8)}")
    if gpu_count > 1:
        parts.append(f"gpus={gpu_count}")
    return parts


def _build_issue_url(
    *,
    title: str,
    gpu_name: str,
    gpu_vendor: HardwareReportVendor | None,
    vram_gb: str,
    os_value: HardwareReportOs | None,
    backend: HardwareReportBackend,
    model_id: str,
    status: HardwareReportStatus,
    details: str,
) -> str:
    params: dict[str, str] = {
        "template": HARDWARE_REPORT_TEMPLATE,
        "labels": "compatibility",
        "title": title,
    }
    if gpu_name:
        params["gpu_name"] = gpu_name
    if gpu_vendor is not None:
        params["gpu_vendor"] = gpu_vendor
    if vram_gb:
        params["vram_gb"] = vram_gb
    if os_value is not None:
        params["os"] = os_value
    params["backend"] = backend
    params["model_id"] = model_id
    params["status"] = status
    params["details"] = details

    url = f"{REGISTRY_NEW_ISSUE_URL}?{urlencode(params)}"
    if len(url) <= _MAX_HARDWARE_ISSUE_URL_LEN:
        return url

    # Progressively trim details if needed to stay safely within browser/GitHub URL limits.
    trimmed = details
    while trimmed and len(url) > _MAX_HARDWARE_ISSUE_URL_LEN:
        cut = max(1, len(trimmed) // 4)
        trimmed = trimmed[:-cut].rstrip()
        params["details"] = f"{trimmed}..." if trimmed else ""
        url = f"{REGISTRY_NEW_ISSUE_URL}?{urlencode(params)}"
    return url


def build_hardware_report(job: TrainingJob) -> HardwareReportResponse:
    """Build a sanitized, pre-filled GitHub Issue URL for hardware-report.yml."""
    if job.config.dry_run:
        raise ValueError("Hardware reports cannot be generated for dry-run jobs.")
    if job.status in _ACTIVE_JOB_STATUSES:
        raise RuntimeError(
            "Wait until the training run finishes before generating a hardware report."
        )

    backend: HardwareReportBackend = "ai-toolkit"
    if job.engine == "mflux":
        backend = "mflux"
    elif job.engine == "remote":
        backend = "remote"

    is_remote = backend == "remote"
    model_id = job.base_model
    status = _derive_report_status(job)
    cfg = job.config

    gpu_name = ""
    gpu_vendor: HardwareReportVendor | None = None
    vram_gb = ""
    os_value: HardwareReportOs | None = None
    detected_gpu_vendor: str | None = None
    primary_gpu: GpuInfo | None = None
    gpu_count = 0
    ram_total_mb = 0
    cpu_label: str | None = None
    python_version: str | None = None
    sys_torch_version: str | None = None

    if not is_remote:
        sys_info = collect_system_info()
        ram_total_mb = sys_info.memory.total_mb
        cpu_label = f"{sys_info.cpu.physical_cores}C/{sys_info.cpu.logical_cores}T"
        python_version = sys_info.environment.python_version or None
        sys_torch_version = sys_info.environment.torch_version
        os_value = _resolve_os(sys_info.environment.os_name)
        gpu_count = len(sys_info.gpus)

        if sys_info.gpus:
            primary_gpu = sys_info.gpus[0]
            gpu_name = sanitize_diagnostic_text(primary_gpu.name).strip() or "Unknown GPU"
            if primary_gpu.vendor == "nvidia":
                gpu_vendor = "nvidia"
            elif primary_gpu.vendor == "amd":
                gpu_vendor = "amd"
            elif primary_gpu.vendor == "apple":
                gpu_vendor = "apple"
            elif primary_gpu.vendor == "cpu":
                gpu_vendor = "cpu"
            else:
                gpu_vendor = "cpu"
                detected_gpu_vendor = primary_gpu.vendor

            if primary_gpu.vendor == "apple" and sys_info.memory.total_mb > 0:
                vram_gb = _format_gb(sys_info.memory.total_mb)
            else:
                vram_gb = _format_gb(primary_gpu.vram_total_mb)
        else:
            gpu_vendor = "cpu"
            gpu_name = "CPU (no discrete GPU)"
            vram_gb = "0"

    raw_title = (
        f"[HW] Remote GPU / {model_id} ({status})"
        if is_remote
        else f"[HW] {gpu_name} / {model_id} ({status})"
    )
    title = sanitize_diagnostic_text(raw_title).strip()[:_MAX_TITLE_LEN]

    # Line 1: training config (no names, trigger words, prompts, or local paths).
    settings_parts = [
        f"quantize={_format_bool(bool(cfg.quantize))}",
        f"low_vram={_format_bool(bool(cfg.low_vram))}",
        f"grad_ckpt={_format_bool(bool(cfg.gradient_checkpointing))}",
        f"cache_te={_format_bool(bool(cfg.cache_text_embeddings))}",
        f"preview_mode={cfg.preview_mode}",
        f"resolution={cfg.resolution}",
        f"batch_size={cfg.batch_size}",
        f"grad_accum={cfg.gradient_accumulation}",
        f"rank={cfg.lora_rank}/{cfg.lora_alpha}",
        f"lr={_format_lr(cfg.learning_rate)}",
        f"dtype={cfg.dtype}",
        f"optimizer={cfg.optimizer}",
    ]
    base_model_meta = get_base_models().get(model_id)
    if base_model_meta is not None and base_model_meta.modality == "video":
        settings_parts.append(f"frames={cfg.video_num_frames}")
        settings_parts.append(f"fps={cfg.video_fps}")
        settings_parts.append(f"video_cache_latents={_format_bool(bool(cfg.video_cache_latents))}")
        settings_parts.append(f"shrink_video={_format_bool(bool(cfg.shrink_video_to_frames))}")
    if model_id == "custom" and cfg.custom_model_arch:
        settings_parts.append(f"custom_arch={cfg.custom_model_arch}")

    # Line 2: run metrics.
    metrics_parts = [f"steps={job.current_step}/{job.total_steps}"]
    eff_rate = _resolve_effective_steps_per_sec(job)
    if eff_rate is not None:
        metrics_parts.append(f"steps/s={eff_rate:.2f}")
    duration = _format_duration(job.started_at, job.finished_at)
    if duration is not None:
        metrics_parts.append(f"duration={duration}")
    if job.last_loss is not None:
        metrics_parts.append(f"last_loss={job.last_loss:.4f}")
    metrics_parts.append(f"checkpoints={len(job.checkpoints)}")
    metrics_parts.append(f"artifact={_format_bool(bool(job.has_artifact))}")

    # Line 3: system & runtime versions.
    runtime_parts: list[str] = []
    if not is_remote:
        if ram_total_mb > 0:
            runtime_parts.append(f"ram_gb={_format_gb(ram_total_mb)}")
        if cpu_label:
            runtime_parts.append(f"cpu={cpu_label}")
        if python_version:
            runtime_parts.append(f"python={python_version}")
    runtime_parts.append(f"app_version={APP_VERSION}")
    if backend == "ai-toolkit":
        engine = inspect_ai_toolkit_engine()
        if engine.git_commit:
            runtime_parts.append(f"ai_toolkit_commit={engine.git_commit}")
        torch_ver = engine.torch_version or sys_torch_version
        if torch_ver:
            runtime_parts.append(f"torch={torch_ver}")
    elif backend == "mflux":
        mflux_version = inspect_mflux_engine().mflux_version
        if mflux_version:
            runtime_parts.append(f"mflux_version={mflux_version}")

    detail_lines = [
        ", ".join(settings_parts),
        ", ".join(metrics_parts),
        ", ".join(runtime_parts),
    ]

    # Line 4: hardware / environment metadata or remote guidance.
    if is_remote:
        detail_lines.append(
            "Remote GPU run: please fill in GPU Name, GPU Vendor, VRAM, and OS "
            "for the remote training host."
        )
    else:
        env_parts = [detect_issue_os_label(), *_format_gpu_env_parts(primary_gpu, gpu_count)]
        if detected_gpu_vendor:
            env_parts.append(f"gpu_vendor_detected={detected_gpu_vendor}")
        detail_lines.append("env=" + ", ".join(env_parts))

    # Optional Line 5: concise failure context (sanitized).
    if job.status == "failed":
        if job.diagnosis is not None:
            line = f"failure=[{job.diagnosis.code}] {job.diagnosis.title}"
            if job.diagnosis.matched_line:
                line = f"{line} | {job.diagnosis.matched_line[:180]}"
            detail_lines.append(line)
        elif job.error_message:
            detail_lines.append(f"failure={job.error_message[:200]}")

    details = sanitize_diagnostic_text("\n".join(detail_lines)).strip()
    github_issue_url = _build_issue_url(
        title=title,
        gpu_name=gpu_name,
        gpu_vendor=gpu_vendor,
        vram_gb=vram_gb,
        os_value=os_value,
        backend=backend,
        model_id=model_id,
        status=status,
        details=details,
    )

    return HardwareReportResponse(
        job_id=job.id,
        github_issue_url=github_issue_url,
        title=title,
        gpu_name=gpu_name,
        gpu_vendor=gpu_vendor,
        vram_gb=vram_gb,
        os=os_value,
        backend=backend,
        model_id=model_id,
        status=status,
        details=details,
        is_remote=is_remote,
    )
