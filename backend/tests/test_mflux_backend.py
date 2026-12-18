from __future__ import annotations

import asyncio
import json
import sys
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.backends import get_training_backend, resolve_training_engine
from backend.runners.diagnostics import run_training_preflight
from backend.runners.diagnostics.preflight_hardware import append_gpu_checks
from backend.runners.engine_installer import training_engine_manager
from backend.runners.mflux import (
    build_mflux_config,
    extract_mflux_safetensors,
    inspect_mflux_engine,
    parse_mflux_log_line,
    parse_mflux_phase_line,
    run_mflux_install_steps,
)
from backend.runners.schemas import TrainingConfig, TrainingEngineHealth
from backend.system.capabilities import build_hardware_capabilities
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    OptionCapability,
    SystemInfoResponse,
    VramTier,
)


def _create_fake_mflux_venv(venv_dir: Path, packages: dict[str, str], *, with_bin: bool) -> Path:
    if sys.platform == "win32":
        bin_dir = venv_dir / "Scripts"
        py = bin_dir / "python.exe"
        train_bin = bin_dir / "mflux-train.exe"
        site_packages = venv_dir / "Lib" / "site-packages"
    else:
        bin_dir = venv_dir / "bin"
        py = bin_dir / "python"
        train_bin = bin_dir / "mflux-train"
        site_packages = venv_dir / "lib" / "python3.12" / "site-packages"

    bin_dir.mkdir(parents=True, exist_ok=True)
    py.write_text("", encoding="utf-8")
    if with_bin:
        train_bin.write_text("", encoding="utf-8")
    site_packages.mkdir(parents=True, exist_ok=True)

    for pkg_name, version in packages.items():
        dist_info = site_packages / f"{pkg_name}-{version}.dist-info"
        dist_info.mkdir(parents=True, exist_ok=True)
        (dist_info / "METADATA").write_text(
            f"Metadata-Version: 2.1\nName: {pkg_name}\nVersion: {version}\n",
            encoding="utf-8",
        )
    return py


def _make_apple_sys_info(
    *,
    name: str = "Apple M3 Max",
    ram_mb: int = 36864,
    vram_mb: int = 27648,
    tier: VramTier = "24gb_plus",
) -> SystemInfoResponse:
    gpu = GpuInfo(
        index=0,
        vendor="apple",
        name=name,
        vram_total_mb=vram_mb,
        vram_used_mb=2048,
        vram_free_mb=max(0, vram_mb - 2048),
        architecture="Metal 3 · arm64",
        supports_bf16=True,
        supports_fp8=False,
        driver_version="macOS 15.2",
    )
    return SystemInfoResponse(
        gpus=[gpu],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=14, logical_cores=14, usage_pct=12.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=15.0,
        ),
        environment=EnvironmentInfo(
            os_name="Darwin",
            os_version="24.2.0",
            python_version="3.14.0",
            torch_installed=True,
            torch_version="2.7.0",
            torch_mps_available=True,
            mlx_vlm_installed=True,
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-18T12:00:00Z",
    )


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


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


def test_training_backend_registry_and_resolution() -> None:
    assert resolve_training_engine("apple") == "mflux"
    assert resolve_training_engine("nvidia") == "ai-toolkit"
    assert resolve_training_engine("amd") == "ai-toolkit"
    assert resolve_training_engine("cpu") == "ai-toolkit"
    assert resolve_training_engine("nvidia", requested_engine="mflux") == "mflux"
    assert resolve_training_engine("apple", requested_engine="ai-toolkit") == "ai-toolkit"

    mflux_backend = get_training_backend("mflux")
    toolkit_backend = get_training_backend("ai-toolkit")
    assert mflux_backend.config_filename == "train.json"
    assert toolkit_backend.config_filename == "config.yaml"
    assert mflux_backend.supports_base_model("flux-dev") is True
    assert mflux_backend.supports_base_model("flux-schnell") is True
    assert mflux_backend.supports_base_model("sdxl") is False


def test_build_mflux_config_with_exported_dataset_and_preview(tmp_path: Path) -> None:
    ds_dir = tmp_path / "dataset"
    out_dir = tmp_path / "output"
    ds_dir.mkdir(parents=True)
    out_dir.mkdir(parents=True)

    for idx in range(2):
        img = ds_dir / f"000{idx}.png"
        Image.new("RGB", (512, 512), color=(100, 120, 140)).save(img)
        (ds_dir / f"000{idx}.txt").write_text(f"sks portrait {idx}", encoding="utf-8")

    cfg = TrainingConfig(
        dataset_id="ds1",
        name="mac-flux-run",
        base_model="flux-dev",
        lora_rank=16,
        steps=100,
        learning_rate=1e-4,
        optimizer="adamw",
        quantize=True,
    )
    preview = build_mflux_config(cfg, str(ds_dir), str(out_dir))
    data = json.loads(preview.yaml_content)
    assert data["model"] == "dev"
    assert data["quantize"] == 4
    assert data["optimizer"] == {"name": "AdamW", "learning_rate": 1e-4}
    assert data["lora_layers"]["single_transformer_blocks"]["lora_rank"] == 16
    assert len(data["examples"]["images"]) == 2
    assert data["training_loop"]["num_epochs"] >= 1
    assert preview.warnings == []

    # Preview mode with non-existent dataset directory emits placeholder entry
    missing_preview = build_mflux_config(cfg, str(tmp_path / "missing_ds"), str(out_dir))
    missing_data = json.loads(missing_preview.yaml_content)
    assert len(missing_data["examples"]["images"]) == 1

    # flux-schnell maps to schnell
    schnell_cfg = cfg.model_copy(update={"base_model": "flux-schnell"})
    schnell_data = json.loads(
        build_mflux_config(schnell_cfg, str(ds_dir), str(out_dir)).yaml_content
    )
    assert schnell_data["model"] == "schnell"

    # Unsupported non-FLUX model emits clear warning
    sdxl_cfg = cfg.model_copy(update={"base_model": "sdxl"})
    sdxl_preview = build_mflux_config(sdxl_cfg, str(ds_dir), str(out_dir))
    assert any("flux" in w.lower() for w in sdxl_preview.warnings)


def test_inspect_mflux_engine_and_installer(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    from backend.runners import engine_installer
    from backend.runners.engine_installer import TrainingEngineManager

    initial = inspect_mflux_engine()
    assert initial.engine == "mflux"
    assert initial.installed is False
    assert initial.ready is False
    assert "mflux" in initial.missing_packages

    mflux_venv = tmp_path / "app_data" / "engines" / "mflux" / ".venv"
    _create_fake_mflux_venv(
        mflux_venv,
        {"mflux": "0.9.0", "mlx": "0.24.0", "safetensors": "0.5.3"},
        with_bin=True,
    )
    ready = inspect_mflux_engine()
    assert ready.engine == "mflux"
    assert ready.installed is True
    assert ready.ready is True
    assert ready.mflux_version == "0.9.0"
    assert ready.uses_dedicated_venv is True
    assert ready.missing_packages == []

    # Installer succeeds without git on PATH
    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: None)

    import shutil

    shutil.rmtree(mflux_venv.parent, ignore_errors=True)
    commands: list[list[str]] = []

    def _fake_run_cmd(
        _self: TrainingEngineManager,
        _loop: object,
        args: list[str],
        *,
        stage: str,
        step_msg: str,
        start_pct: int,
        end_pct: int,
        cwd: Path | None = None,
    ) -> None:
        _ = (step_msg, start_pct, end_pct, cwd)
        commands.append(list(args))
        if stage == "creating_venv":
            _create_fake_mflux_venv(mflux_venv, {}, with_bin=False)
        elif stage == "installing_deps":
            _create_fake_mflux_venv(
                mflux_venv,
                {"mflux": "0.9.0", "mlx": "0.24.0", "safetensors": "0.5.3"},
                with_bin=True,
            )

    monkeypatch.setattr(TrainingEngineManager, "_run_cmd", _fake_run_cmd)
    training_engine_manager.reset_for_tests()
    loop = asyncio.new_event_loop()
    try:
        run_mflux_install_steps(training_engine_manager, loop, update=False)
    finally:
        loop.close()

    assert training_engine_manager.get_status().status == "ready"
    assert any("venv" in cmd for cmd in commands)
    assert any("mflux" in cmd for cmd in commands)


def test_mflux_log_parser_and_zip_artifact_extraction(tmp_path: Path) -> None:
    p1 = parse_mflux_log_line("Epoch 2/10 | Step 15/100 | Loss: 0.2345", total_steps=100)
    assert p1 is not None
    assert p1["step"] == 15
    assert p1["total_steps"] == 100
    assert p1["loss"] == pytest.approx(0.2345)

    p2 = parse_mflux_log_line("Step 40/100 loss=0.1820 lr=1e-4", total_steps=100)
    assert p2 is not None
    assert p2["step"] == 40
    assert p2["loss"] == pytest.approx(0.1820)
    assert p2["learning_rate"] == pytest.approx(1e-4)

    phase = parse_mflux_phase_line("Loading FLUX.1-dev weights...", 0)
    assert phase is not None
    assert phase[0] == "loading_model"

    out_dir = tmp_path / "out"
    out_dir.mkdir()
    zip_path = out_dir / "checkpoint_0010.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("adapter/lora_weights.safetensors", b"SAFE_WEIGHTS")
        zf.writestr("../../evil.safetensors", b"EVIL_WEIGHTS")

    extracted = extract_mflux_safetensors(out_dir)
    assert extracted is not None
    assert extracted.is_file()
    assert extracted.resolve().is_relative_to(out_dir.resolve())
    assert extracted.read_bytes() == b"SAFE_WEIGHTS"
    assert not (tmp_path / "evil.safetensors").exists()


def test_mflux_preflight_and_capabilities_on_apple_silicon(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _ = client
    import backend.runners.diagnostics as diag_pkg
    import backend.runners.diagnostics.preflight as preflight_mod

    sys_36 = _make_apple_sys_info(
        name="Apple M3 Max", ram_mb=36864, vram_mb=27648, tier="24gb_plus"
    )
    caps_36 = build_hardware_capabilities(sys_36, hide_unsupported_options=True)
    models_36 = _by_id(caps_36.training.base_models)
    assert models_36["flux-dev"].support == "supported"
    assert models_36["flux-dev-fp8"].support == "supported"
    assert models_36["flux-schnell"].support == "supported"
    assert models_36["sdxl"].support == "unsupported"

    opts_36 = _by_id(caps_36.training.optimizers)
    assert opts_36["adamw"].support == "supported"
    assert opts_36["adamw"].recommended is True
    assert opts_36["adamw8bit"].support == "unsupported"
    assert opts_36["prodigy"].support == "unsupported"
    assert all(
        p.base_model.startswith("flux") and p.optimizer == "adamw"
        for p in caps_36.training.profiles
    )

    monkeypatch.setattr(diag_pkg, "collect_system_info", lambda: sys_36)
    monkeypatch.setattr(
        preflight_mod,
        "get_training_backend",
        lambda _kind: SimpleNamespaceLikeBackend(
            TrainingEngineHealth(
                engine="mflux",
                installed=True,
                ready=True,
                mflux_version="0.9.0",
            )
        ),
    )

    flux_preflight = run_training_preflight(
        TrainingConfig(
            dataset_id="missing", name="flux-mac", base_model="flux-dev", optimizer="adamw"
        )
    )
    gpu_check = next(c for c in flux_preflight.checks if c.id == "gpu")
    engine_check = next(c for c in flux_preflight.checks if c.id == "engine")
    assert gpu_check.status == "ok"
    assert "Metal MLX" in gpu_check.detail
    assert engine_check.status == "ok"
    assert "mflux" in engine_check.title

    sdxl_preflight = run_training_preflight(
        TrainingConfig(dataset_id="missing", name="sdxl-mac", base_model="sdxl", optimizer="adamw")
    )
    sdxl_gpu = next(c for c in sdxl_preflight.checks if c.id == "gpu")
    assert sdxl_gpu.status == "blocker"
    assert "FLUX" in sdxl_gpu.title

    # 16 GB Apple M2 Pro is too small for local FLUX training
    sys_16 = _make_apple_sys_info(name="Apple M2 Pro", ram_mb=16384, vram_mb=12288, tier="12gb")
    caps_16 = build_hardware_capabilities(sys_16, hide_unsupported_options=True)
    models_16 = _by_id(caps_16.training.base_models)
    assert models_16["flux-dev"].support == "unsupported"
    assert models_16["flux-dev"].reason_code == "insufficient_ram"

    checks_16 = []
    has_gpu, _, _ = append_gpu_checks(
        checks_16,
        TrainingConfig(dataset_id="ds1", name="mac16", base_model="flux-dev"),
        TrainingEngineHealth(engine="mflux", installed=True, ready=True),
        sys_16,
    )
    assert has_gpu is False
    assert checks_16[0].status == "blocker"
    assert "24 GB" in checks_16[0].title


class SimpleNamespaceLikeBackend:
    def __init__(self, health: TrainingEngineHealth) -> None:
        self._health = health

    def inspect_engine(self, custom_path: str | None = None) -> TrainingEngineHealth:
        _ = custom_path
        return self._health


def test_mflux_job_execution_end_to_end_mocked(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import backend.runners.ai_toolkit.runner as ai_runner
    import backend.runners.mflux.inspection as mflux_insp
    import backend.runners.mflux.runner as mflux_runner

    ds_id = client.post(
        "/api/datasets",
        json={"name": "Mac Flux DS", "trigger_word": "ohwx", "target_resolution": 512},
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

    fake_script = tmp_path / "fake_mflux_train.py"
    fake_script.write_text(
        "\n".join(
            [
                "import argparse, json, zipfile",
                "from pathlib import Path",
                "parser = argparse.ArgumentParser()",
                "parser.add_argument('--config', required=True)",
                "args = parser.parse_args()",
                "cfg = json.loads(Path(args.config).read_text(encoding='utf-8'))",
                "out_dir = Path(cfg['save']['output_path'])",
                "out_dir.mkdir(parents=True, exist_ok=True)",
                "print('Loading FLUX.1-dev weights...', flush=True)",
                "print('Epoch 1/2 | Step 5/10 | Loss: 0.3100', flush=True)",
                "print('Epoch 2/2 | Step 10/10 | Loss: 0.1450', flush=True)",
                "with zipfile.ZipFile(out_dir / 'checkpoint_0010.zip', 'w') as zf:",
                "    zf.writestr('adapter/lora_weights.safetensors', b'MLX_FLUX_LORA_BYTES')",
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    ready_health = TrainingEngineHealth(
        engine="mflux",
        installed=True,
        ready=True,
        engine_path=str(tmp_path / "app_data" / "engines" / "mflux"),
        python_path=sys.executable,
        uses_dedicated_venv=True,
        mflux_version="0.9.0",
    )
    monkeypatch.setattr(mflux_insp, "inspect_mflux_engine", lambda _cp=None: ready_health)
    monkeypatch.setattr(mflux_runner, "inspect_mflux_engine", lambda _cp=None: ready_health)
    monkeypatch.setattr(ai_runner, "inspect_mflux_engine", lambda _cp=None: ready_health)
    monkeypatch.setattr(
        mflux_runner,
        "resolve_mflux_launch_cmd",
        lambda _cp=None: [sys.executable, str(fake_script)],
    )
    monkeypatch.setattr(
        ai_runner,
        "resolve_mflux_launch_cmd",
        lambda _cp=None: [sys.executable, str(fake_script)],
    )

    started = client.post(
        "/api/training/jobs",
        json={
            "dataset_id": ds_id,
            "name": "mflux-e2e-test",
            "engine": "mflux",
            "base_model": "flux-dev",
            "optimizer": "adamw",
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
    assert final_job["engine"] == "mflux"
    assert final_job["current_step"] == 10
    assert final_job["last_loss"] == pytest.approx(0.1450)
    assert final_job["has_artifact"] is True

    export_resp = client.get(f"/api/training/jobs/{job_id}/export")
    assert export_resp.status_code == 200
    assert export_resp.content == b"MLX_FLUX_LORA_BYTES"
