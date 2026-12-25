from __future__ import annotations

import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.engine_installer import (
    inspect_ai_toolkit_engine,
    select_pytorch_cuda_index,
    training_engine_manager,
)


def _create_fake_venv(venv_dir: Path, packages: dict[str, str]) -> Path:
    if sys.platform == "win32":
        py = venv_dir / "Scripts" / "python.exe"
        site_packages = venv_dir / "Lib" / "site-packages"
    else:
        py = venv_dir / "bin" / "python"
        site_packages = venv_dir / "lib" / "python3.12" / "site-packages"

    py.parent.mkdir(parents=True, exist_ok=True)
    py.write_text("", encoding="utf-8")
    site_packages.mkdir(parents=True, exist_ok=True)

    for pkg_name, version in packages.items():
        dist_info = site_packages / f"{pkg_name}-{version}.dist-info"
        dist_info.mkdir(parents=True, exist_ok=True)
        (dist_info / "METADATA").write_text(
            f"Metadata-Version: 2.1\nName: {pkg_name}\nVersion: {version}\n",
            encoding="utf-8",
        )
    return py


_FULL_CORE_PACKAGES: dict[str, str] = {
    "torch": "2.6.0+cu124",
    "diffusers": "0.33.0",
    "transformers": "4.50.0",
    "accelerate": "1.5.0",
    "peft": "0.15.0",
    "safetensors": "0.5.3",
    "PyYAML": "6.0.2",
    "bitsandbytes": "0.45.3",
}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "home"))
    training_engine_manager.reset_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    training_engine_manager.reset_for_tests()


def test_select_pytorch_cuda_index() -> None:
    assert select_pytorch_cuda_index("12.8", "8.9", machine="x86_64")[0].endswith("/cu128")
    assert select_pytorch_cuda_index("13.0", "8.9", machine="x86_64")[0].endswith("/cu128")
    assert select_pytorch_cuda_index("12.4", "12.0", machine="x86_64")[0].endswith("/cu128")
    assert select_pytorch_cuda_index("12.6", "8.9", machine="x86_64")[0].endswith("/cu126")
    assert select_pytorch_cuda_index("12.4", "8.6", machine="x86_64")[0].endswith("/cu124")
    assert select_pytorch_cuda_index(None, None, machine="x86_64")[0].endswith("/cu124")


def test_engine_health_inspection_and_endpoints(
    client: TestClient,
    tmp_path: Path,
) -> None:
    # 1. Not installed initially
    res = client.get("/api/training/engine/status")
    assert res.status_code == 200
    body = res.json()
    assert body["health"]["installed"] is False
    assert body["health"]["ready"] is False
    assert "torch" in body["health"]["missing_packages"]
    assert "diffusers" in body["health"]["missing_packages"]

    # Presets and system info mirror engine readiness
    presets = client.get("/api/training/presets").json()
    assert presets["engine_health"]["installed"] is False
    assert presets["engine_health"]["ready"] is False

    sys_info = client.get("/api/system/info").json()
    assert sys_info["environment"]["ai_toolkit_installed"] is False
    assert sys_info["environment"]["ai_toolkit_ready"] is False

    # 2. Checkout exists without venv -> installed=True, ready=False
    managed_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    managed_dir.mkdir(parents=True, exist_ok=True)
    (managed_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")

    # Add git metadata including commit ref
    git_ref = managed_dir / ".git" / "refs" / "heads" / "main"
    git_ref.parent.mkdir(parents=True, exist_ok=True)
    git_ref.write_text("1234abcd5678ef901234567890abcdef12345678\n", encoding="utf-8")
    (managed_dir / ".git" / "HEAD").write_text("ref: refs/heads/main\n", encoding="utf-8")

    partial = inspect_ai_toolkit_engine()
    assert partial.installed is True
    assert partial.ready is False
    assert partial.is_managed is True
    assert partial.git_commit == "1234abcd"
    assert "torch" in partial.missing_packages

    # 3. Populate isolated .venv with core packages -> ready=True
    _create_fake_venv(managed_dir / ".venv", _FULL_CORE_PACKAGES)
    ready_res = client.get("/api/training/engine/status")
    assert ready_res.status_code == 200
    health = ready_res.json()["health"]
    assert health["installed"] is True
    assert health["ready"] is True
    assert health["is_managed"] is True
    assert health["uses_dedicated_venv"] is True
    assert health["torch_installed"] is True
    assert health["torch_version"] == "2.6.0+cu124"
    assert health["torch_cuda_available"] is True
    assert health["diffusers_installed"] is True
    assert health["peft_installed"] is True
    assert health["bitsandbytes_installed"] is True
    assert health["missing_packages"] == []
    assert health["git_commit"] == "1234abcd"

    # 4. Custom checkout path with standard "venv" folder
    custom_dir = tmp_path / "custom-toolkit"
    custom_dir.mkdir()
    (custom_dir / "run.py").write_text("print('custom')\n", encoding="utf-8")
    _create_fake_venv(custom_dir / "venv", _FULL_CORE_PACKAGES)

    # Crafted traversal in .git/HEAD must be ignored safely
    (custom_dir / ".git").mkdir()
    (custom_dir / ".git" / "HEAD").write_text("ref: ../../outside\n", encoding="utf-8")

    custom_res = client.get(
        "/api/training/engine/status",
        params={"custom_path": str(custom_dir)},
    )
    assert custom_res.status_code == 200
    custom_health = custom_res.json()["health"]
    assert custom_health["installed"] is True
    assert custom_health["ready"] is True
    assert custom_health["is_managed"] is False
    assert custom_health["uses_dedicated_venv"] is True
    assert custom_health["git_commit"] is None


def test_engine_installer_mocked_flow_and_missing_git(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.runners import engine_installer

    # 1. Missing git fails gracefully with actionable message
    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: None)

    resp = client.post("/api/training/engine/install", json={"update": False})
    assert resp.status_code == 200

    status_body: dict[str, object] = {}
    for _ in range(40):
        status_body = client.get("/api/training/engine/status").json()["install"]
        if status_body["status"] in ("ready", "failed"):
            break
        time.sleep(0.05)

    assert status_body["status"] == "failed"
    assert "git" in str(status_body["error"]).lower()

    # 2. Successful mocked install populates managed checkout and isolated .venv
    monkeypatch.setattr(engine_installer, "find_git", lambda: "/fake/git")
    commands_seen: list[list[str]] = []

    def _fake_run_cmd(
        _self: object,
        _loop: object,
        args: list[str],
        *,
        stage: str,
        step_msg: str,
        start_pct: int,
        end_pct: int,
        cwd: Path | None = None,
    ) -> None:
        commands_seen.append(list(args))
        managed_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
        if stage == "cloning":
            managed_dir.mkdir(parents=True, exist_ok=True)
            (managed_dir / "run.py").write_text("print('run')\n", encoding="utf-8")
            (managed_dir / "requirements.txt").write_text("diffusers\npeft\n", encoding="utf-8")
        elif stage == "creating_venv":
            _create_fake_venv(managed_dir / ".venv", {})
        elif stage == "installing_deps":
            _create_fake_venv(managed_dir / ".venv", _FULL_CORE_PACKAGES)

    monkeypatch.setattr(engine_installer.TrainingEngineManager, "_run_cmd", _fake_run_cmd)

    start_res = client.post("/api/training/engine/install", json={"update": False})
    assert start_res.status_code == 200

    final_res: dict[str, object] = {}
    for _ in range(50):
        final_res = client.get("/api/training/engine/status").json()
        if final_res["install"]["status"] in ("ready", "failed"):  # type: ignore[index]
            break
        time.sleep(0.05)

    assert final_res["install"]["status"] == "ready"  # type: ignore[index]
    assert final_res["install"]["progress"] == 100  # type: ignore[index]
    assert final_res["health"]["installed"] is True  # type: ignore[index]
    assert final_res["health"]["ready"] is True  # type: ignore[index]
    assert final_res["health"]["uses_dedicated_venv"] is True  # type: ignore[index]
    assert any("clone" in cmd for cmd in commands_seen)
    assert any("venv" in cmd for cmd in commands_seen)
    assert any("-r" in cmd for cmd in commands_seen)


def test_training_job_rejects_incomplete_engine_venv(
    client: TestClient,
    tmp_path: Path,
) -> None:
    # Create dataset with 1 image
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Engine Check DS", "trigger_word": "sks", "target_resolution": 1024},
    ).json()["id"]

    img_path = tmp_path / "photo.png"
    Image.new("RGB", (512, 512), color=(90, 120, 150)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", ("photo.png", fh, "image/png"))],
        )
    assert up.status_code == 200
    client.patch(
        f"/api/datasets/{ds_id}/items/{up.json()['items'][0]['id']}",
        json={"caption": "sks, studio portrait"},
    )

    # Create ai-toolkit checkout WITHOUT dependencies
    managed_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    managed_dir.mkdir(parents=True, exist_ok=True)
    (managed_dir / "run.py").write_text("print('run')\n", encoding="utf-8")

    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "missing-deps-run",
            "base_model": "sdxl",
            "steps": 50,
            "dry_run": False,
        },
    )
    assert started.status_code == 201
    job_id = started.json()["id"]

    final_job = started.json()
    for _ in range(50):
        final_job = client.get(f"/api/training/jobs/{job_id}").json()
        if final_job["status"] in ("completed", "failed"):
            break
        time.sleep(0.05)

    assert final_job["status"] == "failed"
    assert "not ready" in (final_job["error_message"] or "").lower()
    assert "torch" in (final_job["error_message"] or "").lower()


def test_clean_subprocess_line_strips_ansi_and_cr() -> None:
    from backend.process_utils import clean_subprocess_line

    uv_line = "\x1b[36m\x1b[1mDownloaded\x1b[0m\x1b[39m numpy\n"
    assert clean_subprocess_line(uv_line) == "Downloaded numpy"

    uv_git = (
        "\x1b[36m\x1b[1mUpdating\x1b[0m\x1b[39m "
        "https://github.com/huggingface/diffusers.git "
        "(\x1b[2mc943837899b16cbae2f619b8dd4f7bb6f07dd81a\x1b[0m)\n"
    )
    assert clean_subprocess_line(uv_git) == (
        "Updating https://github.com/huggingface/diffusers.git "
        "(c943837899b16cbae2f619b8dd4f7bb6f07dd81a)"
    )

    xet_line = "Reconstructing (incomplete total...): 54%|████| 7.61GB / 14.2GB, 191MB/s \x1b[A\n"
    assert (
        clean_subprocess_line(xet_line)
        == "Reconstructing (incomplete total...): 54%|████| 7.61GB / 14.2GB, 191MB/s"
    )

    cr_line = "Fetching 17 files: 10%\rFetching 17 files: 45%\r\n"
    assert clean_subprocess_line(cr_line) == "Fetching 17 files: 45%"


def test_parse_training_phase_line_detects_downloads_and_prep() -> None:
    from backend.runners.ai_toolkit import parse_training_phase_line

    dl = parse_training_phase_line(
        "Reconstructing (incomplete total...): 54%|████| 7.61GB / 14.2GB, 191MB/s",
        current_step=0,
    )
    assert dl is not None
    assert dl[0] == "downloading"
    assert "7.61GB / 14.2GB" in dl[1]
    assert "191MB/s" in dl[1]
    assert dl[2] == 54

    dl_bytes = parse_training_phase_line(
        "Downloading bytes: ███ | 6.40GB, 2.81MB/s",
        current_step=0,
    )
    assert dl_bytes is not None
    assert dl_bytes[0] == "downloading"
    assert dl_bytes[2] is None

    fetch = parse_training_phase_line("Fetching 19 files: 47%|████| 9/19 [00:12<00:14]")
    assert fetch == ("downloading", "Fetching base model files (9/19)", 47)

    cache = parse_training_phase_line("Caching latents: 30%|███| 9/30", current_step=0)
    assert cache == ("caching", "Caching dataset latents (9/30)", 30)

    pipe_load = parse_training_phase_line(
        "Loading pipeline components...: 100%|██████████| 7/7 [00:02<00:00, 2.82it/s]",
        current_step=0,
    )
    assert pipe_load == ("loading_model", "Loading pipeline components (7/7)", 100)

    load = parse_training_phase_line("Loading SDXL model into memory...", current_step=0)
    assert load is not None and load[0] == "loading_model"

    sample = parse_training_phase_line("Generating Images: 50%|█████| 1/2", current_step=250)
    assert sample == ("sampling", "Generating validation samples (1/2)", 50)

    # Pretty-printed JSON config lines echoed by ai-toolkit must not trigger phase changes
    assert parse_training_phase_line('            "cache_latents_to_disk": true,', 0) is None


def test_real_subprocess_phase_and_metric_streaming(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Exercise _run_ai_toolkit_subprocess end-to-end with real call_soon_threadsafe callbacks."""
    import backend.runners.ai_toolkit as ai_toolkit_mod

    ds_id = client.post(
        "/api/datasets",
        json={"name": "Subproc DS", "trigger_word": "ohwx", "target_resolution": 512},
    ).json()["id"]

    img_path = tmp_path / "photo.png"
    Image.new("RGB", (512, 512), color=(90, 120, 150)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", ("photo.png", fh, "image/png"))],
        )
    assert up.status_code == 200
    client.patch(
        f"/api/datasets/{ds_id}/items/{up.json()['items'][0]['id']}",
        json={"caption": "ohwx, studio portrait"},
    )

    # Create a fake ai-toolkit dir with a real runnable run.py and fake ready venv metadata
    engine_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    env_dump = tmp_path / "child_alloc_conf.txt"
    (engine_dir / "run.py").write_text(
        "\n".join(
            [
                "import os, pathlib, sys",
                f"pathlib.Path({str(env_dump)!r}).write_text("
                "os.environ.get('PYTORCH_CUDA_ALLOC_CONF', ''), encoding='utf-8')",
                "print('            \"cache_latents_to_disk\": true,', flush=True)",
                "print("
                "'Reconstructing (incomplete total...): 54%|####| '"
                "'7.61GB / 14.2GB, 191MB/s \\x1b[A', flush=True)",
                "print('Downloading bytes: ### | 6.40GB, 100MB/s', flush=True)",
                "print('Loading SDXL model...', flush=True)",
                "print('1/10 [00:01<00:09, 1.50it/s, lr: 1.0e-04 loss: 0.3210]', flush=True)",
                "print('10/10 [00:07<00:00, 1.50it/s, lr: 1.0e-04 loss: 0.1234]', flush=True)",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("PYTORCH_CUDA_ALLOC_CONF", raising=False)
    monkeypatch.delenv("PYTORCH_ALLOC_CONF", raising=False)
    _create_fake_venv(engine_dir / ".venv", _FULL_CORE_PACKAGES)
    # Point subprocess python to the test's real Python interpreter while keeping venv health ready
    monkeypatch.setattr(
        ai_toolkit_mod,
        "resolve_ai_toolkit_python",
        lambda _dir: (Path(sys.executable), True, None),
    )

    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "subproc-stream-test",
            "base_model": "sdxl",
            "steps": 10,
            "dry_run": False,
        },
    )
    assert started.status_code == 201
    job_id = started.json()["id"]

    final_job = started.json()
    for _ in range(60):
        final_job = client.get(f"/api/training/jobs/{job_id}").json()
        if final_job["status"] in ("completed", "failed"):
            break
        time.sleep(0.1)

    assert final_job["status"] == "completed", final_job.get("error_message")
    assert final_job["current_step"] == 10
    assert len(final_job["metrics"]) == 2
    assert final_job["last_loss"] == pytest.approx(0.1234)
    expected_alloc = (
        "max_split_size_mb:128" if sys.platform == "win32" else "expandable_segments:True"
    )
    assert env_dump.read_text(encoding="utf-8") == expected_alloc


def test_orphaned_running_job_reconciled_on_startup_and_stream(
    client: TestClient,
) -> None:
    from backend.db import get_conn
    from backend.runners.ai_toolkit import training_manager
    from backend.runners.schemas import TrainingConfig

    ds_id = client.post(
        "/api/datasets",
        json={"name": "Orphan DS", "trigger_word": "sks", "target_resolution": 1024},
    ).json()["id"]

    cfg = TrainingConfig(dataset_id=ds_id, name="stale-run", base_model="sdxl")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO training_jobs (
                id, dataset_id, name, engine, base_model, status, config_json,
                yaml_config, work_dir, current_step, total_steps, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "orphan000001",
                ds_id,
                "stale-run",
                "ai-toolkit",
                "sdxl",
                "running",
                cfg.model_dump_json(),
                "",
                "",
                0,
                1000,
                "2026-01-01T00:00:00+00:00",
            ),
        )

    # Opening SSE stream on an orphaned job must NOT register it as an active task
    with client.stream("GET", "/api/training/jobs/orphan000001/stream") as resp:
        assert resp.status_code == 200
        body = "".join(resp.iter_text())
    assert '"status": "stopped"' in body

    active_tasks = client.get("/api/system/active-tasks").json()
    assert active_tasks["has_active_tasks"] is False

    # Startup reconciliation catches any remaining stale running rows
    with get_conn() as conn:
        conn.execute(
            "UPDATE training_jobs SET status = 'running', error_message = NULL "
            "WHERE id = 'orphan000001'"
        )
    reconciled = training_manager.reconcile_orphaned_jobs()
    assert reconciled == 1
    job = client.get("/api/training/jobs/orphan000001").json()
    assert job["status"] == "stopped"
    assert "restarted" in (job["error_message"] or "").lower()


def test_resume_reruns_stopped_job_and_rejects_completed(
    client: TestClient,
    tmp_path: Path,
) -> None:
    ds_id = client.post(
        "/api/datasets",
        json={"name": "Resume DS", "trigger_word": "sks", "target_resolution": 1024},
    ).json()["id"]

    img_path = tmp_path / "photo.png"
    Image.new("RGB", (512, 512), color=(90, 120, 150)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload",
            files=[("files", ("photo.png", fh, "image/png"))],
        )
    assert up.status_code == 200
    client.patch(
        f"/api/datasets/{ds_id}/items/{up.json()['items'][0]['id']}",
        json={"caption": "sks, studio portrait"},
    )

    # Start a dry-run job and stop it early
    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "resume-test-run",
            "base_model": "sdxl",
            "steps": 40,
            "dry_run": True,
        },
    )
    assert started.status_code == 201
    job_id = started.json()["id"]

    stopped = client.post(f"/api/training/jobs/{job_id}/stop")
    assert stopped.status_code == 200
    assert stopped.json()["status"] == "stopped"

    # Wait briefly for dry-run loop to exit cleanly
    time.sleep(0.35)

    # Re-run in place via /resume and let it finish
    resumed = client.post(f"/api/training/jobs/{job_id}/resume")
    assert resumed.status_code == 200
    assert resumed.json()["status"] in ("exporting", "running")

    final_job = resumed.json()
    for _ in range(80):
        final_job = client.get(f"/api/training/jobs/{job_id}").json()
        if final_job["status"] in ("completed", "failed"):
            break
        time.sleep(0.15)

    assert final_job["status"] == "completed"
    assert final_job["has_artifact"] is True

    # Completed jobs cannot be resumed in-place
    reject = client.post(f"/api/training/jobs/{job_id}/resume")
    assert reject.status_code == 409


def test_format_subprocess_exit_error_diagnoses_windows_oom_and_hf_errors() -> None:
    from backend.runners.ai_toolkit import format_subprocess_exit_error

    win_av = format_subprocess_exit_error(3221225477, ["Quantizing transformer"])
    assert "0xC0000005" in win_av
    assert "RAM" in win_av

    gated = format_subprocess_exit_error(
        1,
        [
            "Loading transformer",
            "huggingface_hub.errors.GatedRepoError: 403 Client Error.",
        ],
    )
    assert "GatedRepoError:" in gated


def test_resolve_local_model_path_skips_incomplete_and_active_hf_cache(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    from backend.system.models import add_model_path, resolve_local_model_path

    hf_home = tmp_path / "hf_cache"
    monkeypatch.setenv("HF_HOME", str(hf_home))

    # 1. Incomplete snapshot inside active HF_HOME (missing unet weights) -> must return None
    snap_dir = (
        hf_home
        / "hub"
        / "models--stabilityai--stable-diffusion-xl-base-1.0"
        / "snapshots"
        / "abc123"
    )
    (snap_dir / "unet").mkdir(parents=True, exist_ok=True)
    (snap_dir / "vae").mkdir(parents=True, exist_ok=True)
    (snap_dir / "vae" / "diffusion_pytorch_model.safetensors").write_bytes(b"0" * 16)
    (snap_dir / "model_index.json").write_text(
        json.dumps(
            {
                "_class_name": "StableDiffusionXLPipeline",
                "unet": ["diffusers", "UNet2DConditionModel"],
                "vae": ["diffusers", "AutoencoderKL"],
            }
        ),
        encoding="utf-8",
    )
    add_model_path(str(hf_home / "hub"), label="HF Cache", source="hf_cache")
    assert resolve_local_model_path("stabilityai/stable-diffusion-xl-base-1.0") is None

    # 2. Complete external Diffusers checkout outside HF_HOME -> returned
    ext_dir = (
        tmp_path
        / "external_models"
        / "models--stabilityai--stable-diffusion-xl-base-1.0"
        / "snapshots"
        / "complete1"
    )
    (ext_dir / "unet").mkdir(parents=True, exist_ok=True)
    (ext_dir / "vae").mkdir(parents=True, exist_ok=True)
    (ext_dir / "unet" / "diffusion_pytorch_model.safetensors").write_bytes(b"0" * 16)
    (ext_dir / "vae" / "diffusion_pytorch_model.safetensors").write_bytes(b"0" * 16)
    (ext_dir / "model_index.json").write_text(
        json.dumps(
            {
                "_class_name": "StableDiffusionXLPipeline",
                "unet": ["diffusers", "UNet2DConditionModel"],
                "vae": ["diffusers", "AutoencoderKL"],
            }
        ),
        encoding="utf-8",
    )
    add_model_path(str(tmp_path / "external_models"), label="External", source="manual")
    resolved = resolve_local_model_path("stabilityai/stable-diffusion-xl-base-1.0")
    assert resolved == str(ext_dir.resolve())


def test_sdxl_yaml_omits_cache_text_embeddings_for_ai_toolkit_compat(
    client: TestClient,
) -> None:
    _ = client
    import yaml

    from backend.runners.ai_toolkit import build_ai_toolkit_yaml
    from backend.runners.schemas import TrainingConfig

    sdxl_cfg = TrainingConfig(
        dataset_id="ds1",
        name="sdxl-test",
        base_model="sdxl",
        low_vram=True,
        resolution=[512, 768],
        cache_text_embeddings=True,
    )
    sdxl_yaml = yaml.safe_load(build_ai_toolkit_yaml(sdxl_cfg, "./ds", "./out").yaml_content)
    sdxl_proc = sdxl_yaml["config"]["process"][0]
    assert "cache_text_embeddings" not in sdxl_proc["train"]
    assert sdxl_proc["train"]["skip_first_sample"] is True
    assert sdxl_proc["train"]["ema_config"]["use_ema"] is False
    assert sdxl_proc["sample"]["sampler"] == "euler_a"
    assert sdxl_proc["sample"]["width"] == 512
    assert sdxl_proc["sample"]["height"] == 512

    flux_cfg = TrainingConfig(
        dataset_id="ds1",
        name="flux-test",
        base_model="flux-dev",
        low_vram=False,
        cache_text_embeddings=True,
    )
    flux_yaml = yaml.safe_load(build_ai_toolkit_yaml(flux_cfg, "./ds", "./out").yaml_content)
    flux_proc = flux_yaml["config"]["process"][0]
    assert flux_proc["train"]["cache_text_embeddings"] is True
    assert flux_proc["train"]["ema_config"]["use_ema"] is True
    assert "skip_first_sample" not in flux_proc["train"]
    assert flux_proc["sample"]["sampler"] == "flowmatch"


def test_sdxl_yaml_enables_cache_text_embeddings_when_sampling_disabled(
    client: TestClient,
) -> None:
    _ = client
    import yaml

    from backend.runners.ai_toolkit import build_ai_toolkit_yaml
    from backend.runners.schemas import TrainingConfig

    for mode in ("post_training", "off"):
        cfg = TrainingConfig(
            dataset_id="ds1",
            name=f"sdxl-{mode}",
            base_model="sdxl",
            preview_mode=mode,
            low_vram=True,
            cache_text_embeddings=True,
        )
        proc = yaml.safe_load(build_ai_toolkit_yaml(cfg, "./ds", "./out").yaml_content)["config"][
            "process"
        ][0]
        assert proc["train"]["disable_sampling"] is True
        assert proc["train"]["cache_text_embeddings"] is True

    no_cache_cfg = TrainingConfig(
        dataset_id="ds1",
        name="sdxl-no-cache",
        base_model="sdxl",
        preview_mode="post_training",
        cache_text_embeddings=False,
    )
    no_cache_proc = yaml.safe_load(
        build_ai_toolkit_yaml(no_cache_cfg, "./ds", "./out").yaml_content
    )["config"]["process"][0]
    assert no_cache_proc["train"]["disable_sampling"] is True
    assert "cache_text_embeddings" not in no_cache_proc["train"]

    pony_cfg = TrainingConfig(
        dataset_id="ds1",
        name="pony-post",
        base_model="pony-v6-xl",
        preview_mode="post_training",
        cache_text_embeddings=True,
    )
    pony_proc = yaml.safe_load(build_ai_toolkit_yaml(pony_cfg, "./ds", "./out").yaml_content)[
        "config"
    ]["process"][0]
    assert pony_proc["train"]["cache_text_embeddings"] is True

    custom_sdxl_cfg = TrainingConfig(
        dataset_id="ds1",
        name="custom-sdxl-post",
        base_model="custom",
        custom_model_arch="sdxl",
        custom_model_path="stabilityai/stable-diffusion-xl-base-1.0",
        preview_mode="post_training",
        cache_text_embeddings=True,
    )
    custom_proc = yaml.safe_load(
        build_ai_toolkit_yaml(custom_sdxl_cfg, "./ds", "./out").yaml_content
    )["config"]["process"][0]
    assert custom_proc["train"]["cache_text_embeddings"] is True

    during_cfg = TrainingConfig(
        dataset_id="ds1",
        name="sdxl-during",
        base_model="sdxl",
        preview_mode="during",
        cache_text_embeddings=True,
    )
    during_proc = yaml.safe_load(build_ai_toolkit_yaml(during_cfg, "./ds", "./out").yaml_content)[
        "config"
    ]["process"][0]
    assert "cache_text_embeddings" not in during_proc["train"]


def test_apply_cuda_alloc_env_defaults_and_preserves_user_overrides() -> None:
    from backend.runners.ai_toolkit.runner import apply_cuda_alloc_env

    win_env = apply_cuda_alloc_env({}, is_amd_rocm=False, platform_name="win32")
    assert win_env["PYTORCH_CUDA_ALLOC_CONF"] == "max_split_size_mb:128"

    linux_env = apply_cuda_alloc_env({}, is_amd_rocm=False, platform_name="linux")
    assert linux_env["PYTORCH_CUDA_ALLOC_CONF"] == "expandable_segments:True"

    rocm_env = apply_cuda_alloc_env({}, is_amd_rocm=True, platform_name="linux")
    assert rocm_env["PYTORCH_CUDA_ALLOC_CONF"] == "max_split_size_mb:128"

    custom_cuda_env = apply_cuda_alloc_env(
        {"PYTORCH_CUDA_ALLOC_CONF": "max_split_size_mb:64"},
        is_amd_rocm=False,
        platform_name="win32",
    )
    assert custom_cuda_env["PYTORCH_CUDA_ALLOC_CONF"] == "max_split_size_mb:64"

    custom_alloc_env = apply_cuda_alloc_env(
        {"PYTORCH_ALLOC_CONF": "max_split_size_mb:64"},
        is_amd_rocm=False,
        platform_name="linux",
    )
    assert "PYTORCH_CUDA_ALLOC_CONF" not in custom_alloc_env
    assert custom_alloc_env["PYTORCH_ALLOC_CONF"] == "max_split_size_mb:64"
