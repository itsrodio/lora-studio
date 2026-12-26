from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.runners.ai_toolkit import training_manager
from backend.runners.schemas import (
    DiagnosisCode,
    TrainingConfig,
    TrainingDiagnosis,
    TrainingEngineHealth,
    TrainingJob,
    TrainingJobStatus,
    TrainingMetricPoint,
)
from backend.system.diagnostics import build_hardware_report
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    GpuVendor,
    MemoryInfo,
    SystemInfoResponse,
    VramTier,
)


def _make_system_info(
    *,
    os_name: str = "Windows",
    gpus: list[GpuInfo] | None = None,
    ram_total_mb: int = 32768,
    tier: VramTier = "12gb",
) -> SystemInfoResponse:
    return SystemInfoResponse(
        gpus=gpus if gpus is not None else [],
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_total_mb,
            used_mb=8192,
            available_mb=max(0, ram_total_mb - 8192),
            usage_pct=25.0,
        ),
        environment=EnvironmentInfo(
            os_name=os_name,
            os_version="11",
            python_version="3.12.0",
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-26T00:00:00Z",
    )


def _make_job(
    *,
    job_id: str = "job-123",
    name: str = "secret_client_portrait_run",
    engine: str = "ai-toolkit",
    base_model: str = "flux-dev-fp8",
    status: TrainingJobStatus = "completed",
    current_step: int = 1000,
    total_steps: int = 1000,
    steps_per_sec: float | None = 0.42,
    last_loss: float | None = 0.1234,
    has_artifact: bool = True,
    started_at: str | None = "2026-12-26T00:00:00Z",
    finished_at: str | None = "2026-12-26T00:21:45Z",
    metrics: list[TrainingMetricPoint] | None = None,
    diagnosis: TrainingDiagnosis | None = None,
    error_message: str | None = None,
    dry_run: bool = False,
    resolution: list[int] | None = None,
    custom_model_path: str | None = r"C:\Users\secretuser\models\private.safetensors",
) -> TrainingJob:
    cfg = TrainingConfig(
        dataset_id="ds-secret-id",
        name=name,
        base_model=base_model,
        custom_model_path=custom_model_path,
        trigger_word="ohwx_private_person",
        sample_prompts=["ohwx_private_person in berlin office"],
        resolution=resolution or [512, 768],
        batch_size=1,
        gradient_accumulation=2,
        lora_rank=16,
        lora_alpha=16,
        dtype="bf16",
        quantize=True,
        low_vram=True,
        optimizer="adamw8bit",
        ai_toolkit_path=r"C:\Users\secretuser\ai-toolkit",
        dry_run=dry_run,
    )
    return TrainingJob(
        id=job_id,
        dataset_id="ds-secret-id",
        name=name,
        engine=engine,
        base_model=base_model,
        status=status,
        config=cfg,
        yaml_config="",
        work_dir=r"C:\Users\secretuser\AppData\Roaming\lora-studio\jobs\job-123",
        current_step=current_step,
        total_steps=total_steps,
        last_loss=last_loss,
        steps_per_sec=steps_per_sec,
        has_artifact=has_artifact,
        error_message=error_message,
        diagnosis=diagnosis,
        metrics=metrics or [],
        created_at="2026-12-26T00:00:00Z",
        started_at=started_at,
        finished_at=finished_at,
    )


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_completed_nvidia_windows_hardware_report_and_redaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gpu = GpuInfo(
        index=0,
        vendor="nvidia",
        name="NVIDIA GeForce RTX 4070",
        vram_total_mb=12282,
        vram_used_mb=1024,
        vram_free_mb=11258,
        cuda_version="12.4",
        driver_version="560.94",
        compute_capability="8.9",
        supports_bf16=True,
        supports_fp8=True,
    )
    gpu2 = GpuInfo(
        index=1,
        vendor="nvidia",
        name="NVIDIA GeForce RTX 4070",
        vram_total_mb=12282,
        vram_used_mb=0,
        vram_free_mb=12282,
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(os_name="Windows", gpus=[gpu, gpu2], ram_total_mb=32768),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.detect_issue_os_label",
        lambda: "Windows 11",
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_ai_toolkit_engine",
        lambda: TrainingEngineHealth(
            engine="ai-toolkit",
            git_commit="abc1234def",
            torch_version="2.6.0+cu124",
        ),
    )

    job = _make_job(
        error_message=(
            "hf_VerySecretToken123456789 from 203.0.113.42 at C:\\Users\\secretuser\\run"
        )
    )
    report = build_hardware_report(job)

    assert report.job_id == job.id
    assert report.gpu_name == "NVIDIA GeForce RTX 4070"
    assert report.gpu_vendor == "nvidia"
    assert report.vram_gb == "12"
    assert report.os == "windows"
    assert report.backend == "ai-toolkit"
    assert report.model_id == "flux-dev-fp8"
    assert report.status == "verified"
    assert report.is_remote is False
    assert report.title == "[HW] NVIDIA GeForce RTX 4070 / flux-dev-fp8 (verified)"

    assert "quantize=true" in report.details
    assert "low_vram=true" in report.details
    assert "grad_ckpt=true" in report.details
    assert "cache_te=true" in report.details
    assert "preview_mode=during" in report.details
    assert "resolution=[512, 768]" in report.details
    assert "batch_size=1" in report.details
    assert "grad_accum=2" in report.details
    assert "rank=16/16" in report.details
    assert "lr=0.0001" in report.details
    assert "steps/s=0.42" in report.details
    assert "duration=21m 45s" in report.details
    assert "last_loss=0.1234" in report.details
    assert "checkpoints=0" in report.details
    assert "artifact=true" in report.details
    assert "ram_gb=32" in report.details
    assert "cpu=8C/16T" in report.details
    assert "python=3.12.0" in report.details
    assert "ai_toolkit_commit=abc1234def" in report.details
    assert "torch=2.6.0+cu124" in report.details
    assert "app_version=" in report.details
    assert (
        "env=Windows 11, CUDA 12.4, Driver 560.94, CC 8.9, bf16=true, fp8=true, gpus=2"
        in report.details
    )

    parsed = urlparse(report.github_issue_url)
    assert parsed.scheme == "https"
    assert parsed.netloc == "github.com"
    assert parsed.path == "/lora-studio/lora-studio-registry/issues/new"
    qs = parse_qs(parsed.query)
    assert qs["template"] == ["hardware-report.yml"]
    assert qs["labels"] == ["compatibility"]
    assert qs["title"] == [report.title]
    assert qs["gpu_name"] == ["NVIDIA GeForce RTX 4070"]
    assert qs["gpu_vendor"] == ["nvidia"]
    assert qs["vram_gb"] == ["12"]
    assert qs["os"] == ["windows"]
    assert qs["backend"] == ["ai-toolkit"]
    assert qs["model_id"] == ["flux-dev-fp8"]
    assert qs["status"] == ["verified"]
    assert qs["details"] == [report.details]

    combined = f"{report.title}\n{report.details}\n{report.github_issue_url}"
    for secret in (
        "secret_client_portrait_run",
        "ds-secret-id",
        "ohwx_private_person",
        "berlin office",
        "private.safetensors",
        "secretuser",
        "hf_VerySecretToken123456789",
        "203.0.113.42",
    ):
        assert secret not in combined


@pytest.mark.parametrize(
    ("diagnosis_code", "error_message", "current_step", "expected_status"),
    [
        ("cuda_oom", None, 120, "oom"),
        ("system_ram_oom", None, 0, "oom"),
        (None, "RuntimeError: CUDA out of memory. Tried to allocate 2.00 GiB", 50, "oom"),
        (None, "OOM killed worker", 10, "oom"),
        ("missing_cuda", None, 0, "unsupported"),
        ("unknown", "Unexpected shape mismatch", 250, "partial"),
        ("unknown", "Model init failed", 0, "unsupported"),
    ],
)
def test_failed_status_derivation(
    monkeypatch: pytest.MonkeyPatch,
    diagnosis_code: DiagnosisCode | None,
    error_message: str | None,
    current_step: int,
    expected_status: str,
) -> None:
    gpu = GpuInfo(
        index=0,
        vendor="nvidia",
        name="NVIDIA GeForce RTX 3060",
        vram_total_mb=12288,
        vram_used_mb=0,
        vram_free_mb=12288,
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(os_name="Linux", gpus=[gpu], ram_total_mb=16384),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_ai_toolkit_engine",
        lambda: TrainingEngineHealth(engine="ai-toolkit"),
    )

    diagnosis = (
        TrainingDiagnosis(
            code=diagnosis_code,
            title="Test diagnosis",
            summary="Summary",
            matched_line=(
                r"OOM at C:\Users\secretuser\models with hf_SecretMatchedToken999 from 203.0.113.9"
            ),
        )
        if diagnosis_code is not None
        else None
    )
    job = _make_job(
        status="failed",
        current_step=current_step,
        total_steps=1000,
        steps_per_sec=None,
        diagnosis=diagnosis,
        error_message=error_message,
    )
    report = build_hardware_report(job)
    assert report.status == expected_status
    assert report.os == "linux"
    assert "failure=" in report.details
    if diagnosis is not None:
        assert " | " in report.details
        assert "secretuser" not in report.details
        assert "hf_SecretMatchedToken999" not in report.details
        assert "203.0.113.9" not in report.details


def test_apple_silicon_mflux_uses_unified_memory(monkeypatch: pytest.MonkeyPatch) -> None:
    gpu = GpuInfo(
        index=0,
        vendor="apple",
        name="Apple M3 Max",
        vram_total_mb=24576,  # scaled 0.75 of 32 GB
        vram_used_mb=4096,
        vram_free_mb=20480,
        driver_version="macOS 15.2",
        architecture="Metal 3",
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(os_name="Darwin", gpus=[gpu], ram_total_mb=32768),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_mflux_engine",
        lambda: TrainingEngineHealth(engine="mflux", mflux_version="0.9.1"),
    )

    job = _make_job(engine="mflux", base_model="flux-schnell", steps_per_sec=0.25)
    report = build_hardware_report(job)
    assert report.gpu_vendor == "apple"
    assert report.os == "macos"
    assert report.backend == "mflux"
    assert report.vram_gb == "32"
    assert "mflux_version=0.9.1" in report.details


@pytest.mark.parametrize(
    ("gpu", "expected_vendor", "expect_intel_note"),
    [
        (None, "cpu", False),
        (
            GpuInfo(
                index=0,
                vendor="intel",
                name="Intel Arc A770",
                vram_total_mb=16384,
                vram_used_mb=0,
                vram_free_mb=16384,
            ),
            "cpu",
            True,
        ),
    ],
)
def test_cpu_and_intel_fallback(
    monkeypatch: pytest.MonkeyPatch,
    gpu: GpuInfo | None,
    expected_vendor: GpuVendor,
    expect_intel_note: bool,
) -> None:
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(
            os_name="Linux",
            gpus=[gpu] if gpu is not None else [],
            ram_total_mb=16384,
        ),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_ai_toolkit_engine",
        lambda: TrainingEngineHealth(engine="ai-toolkit"),
    )

    job = _make_job(status="failed", current_step=0, total_steps=100, steps_per_sec=None)
    report = build_hardware_report(job)
    assert report.gpu_vendor == expected_vendor
    if expect_intel_note:
        assert "gpu_vendor_detected=intel" in report.details
        assert report.vram_gb == "16"
    else:
        assert report.vram_gb == "0"
        assert report.gpu_name == "CPU (no discrete GPU)"


def test_remote_run_omits_local_hardware_fields() -> None:
    job = _make_job(engine="remote", base_model="flux-dev")
    report = build_hardware_report(job)

    assert report.is_remote is True
    assert report.backend == "remote"
    assert report.gpu_name == ""
    assert report.vram_gb == ""
    assert report.gpu_vendor is None
    assert report.os is None
    assert report.title == "[HW] Remote GPU / flux-dev (verified)"
    assert "Remote GPU run" in report.details

    qs = parse_qs(urlparse(report.github_issue_url).query)
    assert "gpu_name" not in qs
    assert "gpu_vendor" not in qs
    assert "vram_gb" not in qs
    assert "os" not in qs
    assert qs["backend"] == ["remote"]
    assert qs["model_id"] == ["flux-dev"]


def test_video_model_and_metrics_steps_per_sec_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gpu = GpuInfo(
        index=0,
        vendor="nvidia",
        name="NVIDIA GeForce RTX 4090",
        vram_total_mb=24564,
        vram_used_mb=0,
        vram_free_mb=24564,
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(os_name="Windows", gpus=[gpu], ram_total_mb=65536),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_ai_toolkit_engine",
        lambda: TrainingEngineHealth(engine="ai-toolkit"),
    )

    metrics = [
        TrainingMetricPoint(
            step=10, loss=0.5, steps_per_sec=0.40, timestamp="2026-12-26T00:00:01Z"
        ),
        TrainingMetricPoint(
            step=20, loss=0.4, steps_per_sec=0.60, timestamp="2026-12-26T00:00:02Z"
        ),
    ]
    job = _make_job(
        base_model="wan21-1.3b",
        steps_per_sec=None,
        metrics=metrics,
    )
    report = build_hardware_report(job)
    assert report.vram_gb == "24"
    assert "frames=49" in report.details
    assert "fps=16" in report.details
    assert "video_cache_latents=true" in report.details
    assert "shrink_video=true" in report.details
    assert "steps/s=0.50" in report.details


def test_hardware_report_api_status_codes(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert client.get("/api/training/jobs/does-not-exist/hardware-report").status_code == 404

    jobs_by_id = {
        "dry": _make_job(job_id="dry", dry_run=True, status="completed"),
        "active": _make_job(job_id="active", status="running"),
        "ok": _make_job(job_id="ok", status="completed"),
    }
    monkeypatch.setattr(training_manager, "get_job", lambda jid: jobs_by_id.get(jid))
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.collect_system_info",
        lambda: _make_system_info(
            os_name="Windows",
            gpus=[
                GpuInfo(
                    index=0,
                    vendor="nvidia",
                    name="NVIDIA GeForce RTX 4070",
                    vram_total_mb=12282,
                    vram_used_mb=0,
                    vram_free_mb=12282,
                )
            ],
        ),
    )
    monkeypatch.setattr(
        "backend.system.diagnostics.hardware_report.inspect_ai_toolkit_engine",
        lambda: TrainingEngineHealth(engine="ai-toolkit"),
    )

    assert client.get("/api/training/jobs/dry/hardware-report").status_code == 400
    assert client.get("/api/training/jobs/active/hardware-report").status_code == 409

    ok_res = client.get("/api/training/jobs/ok/hardware-report")
    assert ok_res.status_code == 200
    data = ok_res.json()
    assert data["job_id"] == "ok"
    assert data["status"] == "verified"
    assert data["github_issue_url"].startswith(
        "https://github.com/lora-studio/lora-studio-registry/issues/new?"
    )
