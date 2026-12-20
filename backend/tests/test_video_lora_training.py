from __future__ import annotations

import shutil
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import NamedTuple

import pytest
import yaml
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.dataset.video_media import probe_video_file, resolve_ffmpeg_binaries
from backend.db import init_db
from backend.runners.ai_toolkit.config_builder import (
    build_ai_toolkit_yaml,
    export_dataset_for_training,
    is_video_training_config,
)
from backend.runners.registry import BASE_MODELS
from backend.runners.schemas import TrainingConfig
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    SystemInfoResponse,
    VramTier,
)


class _DiskUsage(NamedTuple):
    total: int
    used: int
    free: int


def _fake_sys_info(
    *,
    vram_mb: int = 24576,
    ram_mb: int = 32768,
    tier: VramTier = "24gb_plus",
) -> SystemInfoResponse:
    return SystemInfoResponse(
        gpus=[
            GpuInfo(
                index=0,
                name="NVIDIA GeForce RTX 4090",
                vendor="nvidia",
                vram_total_mb=vram_mb,
                vram_used_mb=256,
                vram_free_mb=max(0, vram_mb - 256),
                compute_capability="8.9",
                supports_bf16=True,
                supports_fp8=True,
                driver_version="566.03",
                cuda_version="12.6",
            )
        ],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=12.5,
        ),
        environment=EnvironmentInfo(os_name="Windows", os_version="11", python_version="3.14.0"),
        recommended_vram_tier=tier,
        timestamp="2026-12-20T00:00:00Z",
    )


def _create_ready_engine(app_data_dir: Path) -> None:
    engine_dir = app_data_dir / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ready')\n", encoding="utf-8")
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


def _create_synthetic_mp4(dest: Path, *, duration: float = 2.0, fps: int = 24) -> None:
    ffmpeg_exe, _, _ = resolve_ffmpeg_binaries()
    assert ffmpeg_exe is not None, "FFmpeg must be available"
    for codec in ("libx264", "mpeg4"):
        proc = subprocess.run(
            [
                ffmpeg_exe,
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"testsrc=duration={duration}:size=320x180:rate={fps}",
                "-c:v",
                codec,
                "-pix_fmt",
                "yuv420p",
                str(dest),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode == 0 and dest.is_file() and dest.stat().st_size > 0:
            return
    raise AssertionError(f"Failed to create synthetic mp4: {proc.stderr}")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_video_models_registered_with_modality(client: TestClient) -> None:
    res = client.get("/api/training/presets")
    assert res.status_code == 200
    models = {m["id"]: m for m in res.json()["models"]}
    for vid_id in ("wan21-1.3b", "wan21-14b", "ltx-video", "hunyuan-video"):
        assert vid_id in models
        assert models[vid_id]["modality"] == "video"
        assert models[vid_id]["toolkit"]["noise_scheduler"] == "flowmatch"
    assert models["sdxl"]["modality"] == "image"
    assert models["flux-dev"]["modality"] == "image"
    assert models["custom"]["modality"] == "both"


def test_yaml_builder_emits_video_fields_only_for_video_models(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    init_db()
    monkeypatch.setattr(
        "backend.runners.ai_toolkit.config_builder.collect_system_info",
        lambda: _fake_sys_info(vram_mb=16384, ram_mb=32768, tier="16gb"),
    )

    for model_id, expected_arch in (
        ("wan21-1.3b", "wan21"),
        ("wan21-14b", "wan21"),
        ("ltx-video", "ltx_video"),
        ("hunyuan-video", "hunyuan_video"),
    ):
        cfg = TrainingConfig(
            dataset_id="d1",
            name=f"run-{model_id}",
            base_model=model_id,
            video_num_frames=81,
            video_fps=16,
            shrink_video_to_frames=True,
            video_cache_latents=True,
            sample_num_frames=41,
            sample_fps=16,
        )
        assert is_video_training_config(cfg) is True
        res = build_ai_toolkit_yaml(cfg, "/tmp/ds", "/tmp/out")
        proc = yaml.safe_load(res.yaml_content)["config"]["process"][0]
        assert proc["model"]["arch"] == expected_arch
        assert proc["datasets"][0]["num_frames"] == 81
        assert proc["datasets"][0]["shrink_video_to_frames"] is True
        assert proc["datasets"][0]["cache_latents_to_disk"] is True
        assert proc["sample"]["num_frames"] == 41
        assert proc["sample"]["fps"] == 16
        assert proc["sample"]["width"] > proc["sample"]["height"]
        assert any("81 frames" in w for w in res.warnings)

    # Image models must NOT emit video-specific keys
    img_cfg = TrainingConfig(dataset_id="d1", name="img-run", base_model="sdxl")
    assert is_video_training_config(img_cfg) is False
    img_proc = yaml.safe_load(build_ai_toolkit_yaml(img_cfg, "/tmp/ds", "/tmp/out").yaml_content)[
        "config"
    ]["process"][0]
    assert "num_frames" not in img_proc["datasets"][0]
    assert "shrink_video_to_frames" not in img_proc["datasets"][0]
    assert "num_frames" not in img_proc["sample"]
    assert "fps" not in img_proc["sample"]
    assert img_proc["sample"]["width"] == img_proc["sample"]["height"]


def test_export_video_dataset_applies_trim_and_fps(client: TestClient, tmp_path: Path) -> None:
    ds_res = client.post(
        "/api/datasets",
        json={
            "name": "Video Export Test",
            "trigger_word": "vtok",
            "target_resolution": 480,
            "modality": "video",
        },
    )
    assert ds_res.status_code == 201
    ds_id = str(ds_res.json()["id"])

    clip = tmp_path / "src_clip.mp4"
    _create_synthetic_mp4(clip, duration=2.4, fps=24)
    up = client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[
            ("files", ("src_clip.mp4", clip.read_bytes(), "video/mp4")),
            ("files", ("src_clip.txt", b"camera tracking shot", "text/plain")),
        ],
    )
    assert up.status_code == 200
    item_id = up.json()["items"][0]["id"]

    # Apply non-destructive trim: 0.4s -> 1.6s (1.2s)
    patch = client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"trim_start_sec": 0.4, "trim_end_sec": 1.6, "clear_crop": False, "reset_trim": False},
    )
    assert patch.status_code == 200

    export_dir = tmp_path / "exported_vid_ds"
    count = export_dataset_for_training(ds_id, export_dir, trigger_word="vtok", target_fps=16)
    assert count == 1

    videos = list(export_dir.glob("*.mp4"))
    assert len(videos) == 1
    probed = probe_video_file(videos[0])
    assert probed.duration_sec == pytest.approx(1.2, abs=0.25)
    assert probed.fps == pytest.approx(16.0, abs=1.0)

    caption_text = videos[0].with_suffix(".txt").read_text(encoding="utf-8")
    assert caption_text.startswith("vtok,")
    assert "camera tracking shot" in caption_text


def test_video_preflight_blocks_image_model_and_never_suggests_sdxl(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import diagnostics

    _create_ready_engine(tmp_path / "app_data")
    monkeypatch.setattr(
        diagnostics, "collect_system_info", lambda: _fake_sys_info(vram_mb=12288, ram_mb=16384)
    )
    monkeypatch.setattr(
        shutil,
        "disk_usage",
        lambda _p: _DiskUsage(500 * 1024**3, 100 * 1024**3, 400 * 1024**3),
    )

    ds_res = client.post(
        "/api/datasets",
        json={"name": "Preflight Video", "trigger_word": "vtok", "modality": "video"},
    )
    ds_id = str(ds_res.json()["id"])
    clip = tmp_path / "pf.mp4"
    _create_synthetic_mp4(clip, duration=1.5, fps=16)
    client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[
            ("files", ("pf.mp4", clip.read_bytes(), "video/mp4")),
            ("files", ("pf.txt", b"vtok, smooth pan", "text/plain")),
        ],
    )

    # Image model on video dataset -> blocker
    bad_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "bad", "base_model": "sdxl", "dry_run": False},
    )
    assert bad_res.status_code == 200
    assert bad_res.json()["can_start"] is False
    assert any(
        c["id"] == "modality_mismatch" and c["status"] == "blocker"
        for c in bad_res.json()["checks"]
    )

    # Heavy video model on 12GB/16GB -> warning with enable_low_vram, NOT switch_sdxl
    ok_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "wan14b", "base_model": "wan21-14b", "dry_run": False},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["can_start"] is True
    for check in ok_res.json()["checks"]:
        assert check.get("action") != "switch_sdxl"
    assert any(
        c["id"] == "vram_ram" and c["action"] == "enable_low_vram" for c in ok_res.json()["checks"]
    )
    assert BASE_MODELS["wan21-14b"].modality == "video"


def test_video_dry_run_produces_streamable_mp4_samples(client: TestClient, tmp_path: Path) -> None:
    ds_res = client.post(
        "/api/datasets",
        json={"name": "DryRun Video", "trigger_word": "vtok", "modality": "video"},
    )
    ds_id = str(ds_res.json()["id"])
    clip = tmp_path / "dr.mp4"
    _create_synthetic_mp4(clip, duration=1.5, fps=16)
    client.post(
        f"/api/datasets/{ds_id}/upload",
        files=[
            ("files", ("dr.mp4", clip.read_bytes(), "video/mp4")),
            ("files", ("dr.txt", b"vtok, walking forward", "text/plain")),
        ],
    )

    start_res = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "video-dry-run",
            "base_model": "wan21-1.3b",
            "steps": 40,
            "video_num_frames": 33,
            "video_fps": 16,
            "dry_run": True,
        },
    )
    assert start_res.status_code == 201
    job_id = start_res.json()["id"]

    deadline = time.monotonic() + 20.0
    job = start_res.json()
    while time.monotonic() < deadline and job["status"] in ("pending", "exporting", "running"):
        time.sleep(0.3)
        job = client.get(f"/api/training/jobs/{job_id}").json()

    assert job["status"] == "completed", job
    assert len(job["samples"]) >= 1
    first_sample = job["samples"][0]
    assert first_sample["media_type"] == "video"
    assert first_sample["filename"].endswith(".mp4")

    r_range = client.get(first_sample["url"], headers={"Range": "bytes=0-255"})
    assert r_range.status_code == 206
    assert r_range.headers["content-type"].startswith("video/mp4")
    assert len(r_range.content) == 256
