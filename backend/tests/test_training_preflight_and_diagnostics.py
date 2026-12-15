from __future__ import annotations

import json
import shutil
import sys
import time
from collections import namedtuple
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.ai_toolkit import training_manager
from backend.runners.diagnostics import diagnose_training_failure
from backend.system.schemas import CpuInfo, EnvironmentInfo, GpuInfo, MemoryInfo, SystemInfoResponse

_DiskUsage = namedtuple("DiskUsage", ["total", "used", "free"])


def _create_ready_engine(data_dir: Path) -> Path:
    engine_dir = data_dir / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")
    venv_dir = engine_dir / ".venv"
    if sys.platform == "win32":
        py = venv_dir / "Scripts" / "python.exe"
        site_packages = venv_dir / "Lib" / "site-packages"
    else:
        py = venv_dir / "bin" / "python"
        site_packages = venv_dir / "lib" / "python3.12" / "site-packages"
    py.parent.mkdir(parents=True, exist_ok=True)
    py.write_text("", encoding="utf-8")
    site_packages.mkdir(parents=True, exist_ok=True)
    for pkg, ver in {
        "torch": "2.6.0+cu124",
        "diffusers": "0.33.0",
        "transformers": "4.50.0",
        "accelerate": "1.5.0",
        "peft": "0.15.0",
        "safetensors": "0.5.3",
        "PyYAML": "6.0.2",
    }.items():
        dist = site_packages / f"{pkg}-{ver}.dist-info"
        dist.mkdir(parents=True, exist_ok=True)
        (dist / "METADATA").write_text(f"Name: {pkg}\nVersion: {ver}\n", encoding="utf-8")
    return engine_dir


def _fake_system_info(*, vram_mb: int = 12288, ram_mb: int = 32768) -> SystemInfoResponse:
    return SystemInfoResponse(
        gpus=[
            GpuInfo(
                index=0,
                name="NVIDIA GeForce RTX 4070",
                vram_total_mb=vram_mb,
                vram_used_mb=512,
                vram_free_mb=vram_mb - 512,
                compute_capability="8.9",
                supports_bf16=True,
                supports_fp8=True,
                driver_version="566.03",
                cuda_version="12.6",
            )
        ],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=12.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=ram_mb - 4096,
            usage_pct=20.0,
        ),
        environment=EnvironmentInfo(
            os_name="Windows",
            os_version="11",
            python_version="3.14.0",
            ai_toolkit_installed=True,
            ai_toolkit_ready=True,
        ),
        recommended_vram_tier="12gb",
        timestamp="2026-12-15T18:00:00Z",
    )


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("HUGGING_FACE_HUB_TOKEN", raising=False)
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "home"))
    training_manager.clear_active_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    training_manager.clear_active_for_tests()


def _create_dataset_with_images(client: TestClient, tmp_path: Path, count: int = 5) -> str:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Preflight DS", "trigger_word": "ohwx", "target_resolution": 1024},
    ).json()["id"]
    src_dir = tmp_path / f"imgs_{ds_id}"
    src_dir.mkdir(parents=True, exist_ok=True)
    for i in range(count):
        Image.new("RGB", (512, 512), color=(40 + i * 20, 100, 180)).save(src_dir / f"img_{i}.png")
    imp = client.post(
        f"/api/datasets/{ds_id}/import-folder",
        json={"folder_path": str(src_dir), "recursive": False},
    )
    assert imp.status_code == 200
    return str(ds_id)


def test_preflight_dry_run_gated_hf_cache_and_disk_space(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.runners import diagnostics

    # 1. Dry-run with missing dataset -> blocked by dataset
    empty_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": "", "name": "test-run", "base_model": "flux-dev", "dry_run": True},
    )
    assert empty_res.status_code == 200
    body = empty_res.json()
    assert body["can_start"] is False
    assert any(c["id"] == "dataset" and c["status"] == "blocker" for c in body["checks"])

    # 2. Dry-run with valid dataset -> ready even without GPU/engine
    ds_id = _create_dataset_with_images(client, tmp_path, count=5)
    dry_ok = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "dry-ok", "base_model": "flux-dev", "dry_run": True},
    )
    assert dry_ok.status_code == 200
    assert dry_ok.json()["can_start"] is True
    assert dry_ok.json()["active_dataset_images"] == 5

    # 3. Real run: ready engine + GPU + ample disk, gated FLUX without HF_TOKEN -> hf_auth blocker
    _create_ready_engine(tmp_path / "app_data")
    monkeypatch.setattr(diagnostics, "collect_system_info", lambda: _fake_system_info())
    monkeypatch.setattr(
        shutil,
        "disk_usage",
        lambda _p: _DiskUsage(500 * 1024**3, 100 * 1024**3, 400 * 1024**3),
    )

    gated_blocked = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "flux-real", "base_model": "flux-dev", "dry_run": False},
    )
    assert gated_blocked.status_code == 200
    gb = gated_blocked.json()
    assert gb["can_start"] is False
    assert gb["model_status"]["gated"] is True
    assert gb["model_status"]["cached_locally"] is False
    assert gb["model_status"]["hf_token_configured"] is False
    hf_check = next(c for c in gb["checks"] if c["id"] == "hf_auth")
    assert hf_check["status"] == "blocker"
    assert hf_check["action"] == "open_hf_settings"
    assert "black-forest-labs/FLUX.1-dev" in (hf_check["action_url"] or "")

    # 4. Save HF_TOKEN -> hf_auth blocker cleared, becomes download warning
    client.patch("/api/system/settings", json={"hf_token": "hf_validtoken1234567890"})
    gated_token = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "flux-real", "base_model": "flux-dev", "dry_run": False},
    )
    assert gated_token.status_code == 200
    gt = gated_token.json()
    assert gt["can_start"] is True
    assert gt["model_status"]["hf_token_configured"] is True
    assert any(c["id"] == "model_weights" and c["status"] == "warning" for c in gt["checks"])

    # 5. Low disk space while model not cached -> disk_space blocker
    monkeypatch.setattr(
        shutil,
        "disk_usage",
        lambda _p: _DiskUsage(100 * 1024**3, 95 * 1024**3, 5 * 1024**3),
    )
    low_disk = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "flux-disk", "base_model": "flux-dev", "dry_run": False},
    )
    assert low_disk.json()["can_start"] is False
    assert any(
        c["id"] == "disk_space" and c["status"] == "blocker" for c in low_disk.json()["checks"]
    )

    # 6. Local HF Hub cache snapshot detected -> cached_locally=True & YAML uses local path
    monkeypatch.setattr(
        shutil,
        "disk_usage",
        lambda _p: _DiskUsage(500 * 1024**3, 100 * 1024**3, 400 * 1024**3),
    )
    snap_dir = (
        tmp_path
        / "hf_home"
        / "hub"
        / "models--black-forest-labs--FLUX.1-dev"
        / "snapshots"
        / "abc12345"
    )
    snap_dir.mkdir(parents=True, exist_ok=True)
    (snap_dir / "model_index.json").write_text('{"_class_name": "FluxPipeline"}', encoding="utf-8")

    # Clear HF_TOKEN too — cached local model must NOT require a token!
    client.patch("/api/system/settings", json={"clear_hf_token": True})
    cached_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "flux-cached",
            "base_model": "flux-dev",
            "dry_run": False,
        },
    )
    assert cached_res.status_code == 200
    cb = cached_res.json()
    assert cb["can_start"] is True
    assert cb["model_status"]["cached_locally"] is True
    assert cb["model_status"]["local_path"] == str(snap_dir.resolve())

    yaml_res = client.post(
        "/api/training/preview-yaml",
        json={"dataset_id": ds_id, "name": "flux-cached", "base_model": "flux-dev"},
    )
    parsed = yaml.safe_load(yaml_res.json()["yaml_content"])
    assert parsed["config"]["process"][0]["model"]["name_or_path"] == str(snap_dir.resolve())

    # 7. Low RAM warning for FLUX on 16 GB system
    monkeypatch.setattr(diagnostics, "collect_system_info", lambda: _fake_system_info(ram_mb=16384))
    low_ram = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "flux-ram", "base_model": "flux-dev", "dry_run": False},
    )
    ram_warn = next(c for c in low_ram.json()["checks"] if c["id"] == "vram_ram")
    assert ram_warn["status"] == "warning"
    assert ram_warn["action"] == "switch_sdxl"


def test_diagnose_training_failure_classifications() -> None:
    # 1. Gated repo
    d_gated = diagnose_training_failure(
        "ai-toolkit exited with code 1",
        ["huggingface_hub.errors.GatedRepoError: 403 Client Error: Cannot access gated repo"],
        base_model="flux-dev",
    )
    assert d_gated is not None
    assert d_gated.code == "hf_gated_repo"
    assert any(a.kind == "open_hf_settings" for a in d_gated.actions)
    assert any(a.kind == "open_hf_repo" and a.url for a in d_gated.actions)

    # 2. Rate limit with IP + Request ID scrubbed
    d_429 = diagnose_training_failure(
        None,
        ["(Request ID: Root=1-abc) 429 Too Many Requests: rate limit exceeded for IP 203.0.113.9"],
    )
    assert d_429 is not None
    assert d_429.code == "hf_rate_limit"
    assert "203.0.113.9" not in (d_429.matched_line or "")
    assert "Request ID" not in (d_429.matched_line or "")

    # 3. CUDA OOM
    d_oom = diagnose_training_failure(
        "ai-toolkit exited with code 1",
        ["torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB"],
        base_model="flux-dev",
    )
    assert d_oom is not None
    assert d_oom.code == "cuda_oom"
    assert any(a.kind == "apply_lower_vram" for a in d_oom.actions)
    assert any(a.kind == "switch_sdxl" for a in d_oom.actions)

    # 4. System RAM / Windows Access Violation
    d_ram = diagnose_training_failure(
        "ai-toolkit crashed with Windows Access Violation (0xC0000005 / code 3221225477).",
        [],
        base_model="flux-dev",
    )
    assert d_ram is not None
    assert d_ram.code == "system_ram_oom"
    assert any(a.kind == "switch_sdxl" for a in d_ram.actions)

    # 5. Disk full
    d_disk = diagnose_training_failure(
        "OSError: [Errno 28] No space left on device",
        [],
    )
    assert d_disk is not None
    assert d_disk.code == "disk_full"
    assert any(a.kind == "open_models_settings" for a in d_disk.actions)

    # 6. Missing CUDA / dependency / network / interrupted / completed
    assert (
        diagnose_training_failure("AssertionError: Torch not compiled with CUDA enabled", []).code
        == "missing_cuda"
    )  # type: ignore[union-attr]
    assert (
        diagnose_training_failure("ModuleNotFoundError: No module named 'optimum'", []).code
        == "missing_dependency"
    )  # type: ignore[union-attr]
    assert (
        diagnose_training_failure("requests.exceptions.ReadTimeout: HTTPSConnectionPool", []).code
        == "network_error"
    )  # type: ignore[union-attr]
    assert (
        diagnose_training_failure(
            "Interrupted because the backend restarted before this run finished.",
            [],
            status="stopped",
        ).code
        == "interrupted"
    )  # type: ignore[union-attr]
    assert diagnose_training_failure(None, [], status="completed") is None
    assert diagnose_training_failure(None, [], status="stopped") is None


def test_persistent_train_log_download_and_restart_diagnosis(
    client: TestClient,
    tmp_path: Path,
) -> None:
    ds_id = _create_dataset_with_images(client, tmp_path, count=2)

    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "log-persist-test",
            "base_model": "sdxl",
            "steps": 40,
            "dry_run": True,
        },
    )
    assert started.status_code == 201
    job_id = started.json()["id"]

    final_job = started.json()
    for _ in range(80):
        final_job = client.get(f"/api/training/jobs/{job_id}").json()
        if final_job["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert final_job["status"] == "completed"
    assert final_job["has_log"] is True
    assert final_job["diagnosis"] is None

    # Download persisted train.log
    log_res = client.get(f"/api/training/jobs/{job_id}/log")
    assert log_res.status_code == 200
    assert "[Dry-Run]" in log_res.text

    # Simulate backend restart (clears in-memory _active logs)
    training_manager.clear_active_for_tests()

    # SSE snapshot must still serve persisted logs from train.log!
    with client.stream("GET", f"/api/training/jobs/{job_id}/stream") as stream_res:
        assert stream_res.status_code == 200
        first_line = next(line for line in stream_res.iter_lines() if line.startswith("data: "))
    payload = json.loads(first_line.removeprefix("data: "))
    assert payload["type"] == "snapshot"
    assert any("[Dry-Run]" in line for line in payload["logs"])

    # Verify failed job diagnosis survives restart via persisted train.log
    work_dir = Path(final_job["work_dir"])
    (work_dir / "train.log").write_text(
        "[LoRA Studio] Launching...\ntorch.OutOfMemoryError: CUDA out of memory\n",
        encoding="utf-8",
    )
    training_manager._update_job_fields(
        job_id,
        status="failed",
        error_message="ai-toolkit exited with code 1",
    )
    failed_job = client.get(f"/api/training/jobs/{job_id}").json()
    assert failed_job["diagnosis"] is not None
    assert failed_job["diagnosis"]["code"] == "cuda_oom"
