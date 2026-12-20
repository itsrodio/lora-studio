from __future__ import annotations

import shutil
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import NamedTuple

import pytest
import yaml
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from backend.app import create_app
from backend.db import init_db
from backend.runners.ai_toolkit.config_builder import build_ai_toolkit_yaml
from backend.runners.presets import BASE_MODELS as PRESETS_BASE_MODELS
from backend.runners.registry import BASE_MODELS
from backend.runners.schemas import TrainingConfig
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


class _DiskUsage(NamedTuple):
    total: int
    used: int
    free: int


def _fake_sys_info(
    *,
    gpu_name: str | None = "NVIDIA GeForce RTX 4070",
    vram_mb: int = 12288,
    ram_mb: int = 32768,
    supports_bf16: bool = True,
    tier: VramTier = "12gb",
) -> SystemInfoResponse:
    gpus = (
        [
            GpuInfo(
                index=0,
                name=gpu_name,
                vendor="nvidia",
                vram_total_mb=vram_mb,
                vram_used_mb=256,
                vram_free_mb=max(0, vram_mb - 256),
                compute_capability="8.9",
                supports_bf16=supports_bf16,
                supports_fp8=True,
                driver_version="566.03",
                cuda_version="12.6",
            )
        ]
        if gpu_name
        else []
    )
    return SystemInfoResponse(
        gpus=gpus,
        gpu_error=None if gpus else "No GPU",
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=12.5,
        ),
        environment=EnvironmentInfo(os_name="Windows", os_version="11", python_version="3.14.0"),
        recommended_vram_tier=tier,
        timestamp="2026-12-18T00:00:00Z",
    )


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("HUGGING_FACE_HUB_TOKEN", raising=False)
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    app = create_app()
    with TestClient(app) as tc:
        yield tc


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


def _create_dataset(client: TestClient, tmp_path: Path) -> str:
    res = client.post("/api/datasets", json={"name": "Base Model Test", "trigger_word": "ohwx"})
    assert res.status_code == 201
    ds_id = str(res.json()["id"])
    src = tmp_path / "ds_imgs"
    src.mkdir(exist_ok=True)
    for i in range(5):
        Image.new("RGB", (512, 512), (40 + i * 10, 80, 120)).save(src / f"p_{i}.png")
        (src / f"p_{i}.txt").write_text(f"ohwx, subject {i}", encoding="utf-8")
    imp = client.post(f"/api/datasets/{ds_id}/import-folder", json={"folder_path": str(src)})
    assert imp.status_code == 200
    return ds_id


def test_registry_loads_all_curated_and_custom_models() -> None:
    expected_ids = {
        "flux-dev",
        "flux-dev-fp8",
        "flux-schnell",
        "sdxl",
        "pony-v6-xl",
        "illustrious-xl",
        "juggernaut-xl",
        "realvis-xl",
        "sd35-medium",
        "sd35-large",
        "sd15",
        "wan21-1.3b",
        "wan21-14b",
        "ltx-video",
        "hunyuan-video",
        "custom",
    }
    assert set(BASE_MODELS) == expected_ids
    assert PRESETS_BASE_MODELS is BASE_MODELS
    assert BASE_MODELS["pony-v6-xl"].recommended_captioner == "wd14"
    assert BASE_MODELS["illustrious-xl"].recommended_captioner == "wd14"
    assert BASE_MODELS["juggernaut-xl"].recommended_captioner == "vlm"
    assert BASE_MODELS["realvis-xl"].recommended_captioner == "vlm"
    assert BASE_MODELS["flux-dev-fp8"].min_ram_gb == 16
    assert len(BASE_MODELS["pony-v6-xl"].toolkit.default_sample_prompts) >= 2


def test_training_config_validates_base_model_and_custom_arch() -> None:
    with pytest.raises(ValidationError):
        TrainingConfig(dataset_id="d1", name="bad", base_model="nonexistent-model")

    with pytest.raises(ValidationError):
        TrainingConfig(
            dataset_id="d1",
            name="bad-arch",
            base_model="custom",
            custom_model_arch="../evil",
        )

    cfg = TrainingConfig(
        dataset_id="d1",
        name="moss-test",
        base_model="custom",
        custom_model_path="openbmb/moss-image",
        custom_model_arch="moss_image",
    )
    assert cfg.custom_model_arch == "moss_image"


def test_training_config_rejects_unsafe_learning_rate_bounds() -> None:
    with pytest.raises(ValidationError):
        TrainingConfig(dataset_id="d1", name="tiny-lr", learning_rate=1e-7)

    with pytest.raises(ValidationError):
        TrainingConfig(dataset_id="d1", name="zero-lr", learning_rate=0.0)

    with pytest.raises(ValidationError):
        TrainingConfig(dataset_id="d1", name="huge-lr", learning_rate=1.01)

    cfg = TrainingConfig(dataset_id="d1", name="min-lr", learning_rate=1e-5)
    assert cfg.learning_rate == pytest.approx(1e-5)


def test_yaml_builder_for_sdxl_finetunes_sd15_sd35m_fp8_flux_and_custom(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    init_db()
    monkeypatch.setattr(
        "backend.runners.ai_toolkit.config_builder.collect_system_info",
        lambda: _fake_sys_info(ram_mb=16384),
    )

    # 1. SDXL finetunes (Pony/Illustrious/Juggernaut/RealVis)
    for model_id in ("pony-v6-xl", "illustrious-xl", "juggernaut-xl", "realvis-xl"):
        cfg = TrainingConfig(
            dataset_id="d1",
            name=f"run-{model_id}",
            base_model=model_id,
            cache_text_embeddings=True,
        )
        res = build_ai_toolkit_yaml(cfg, "/tmp/ds", "/tmp/out")
        proc = yaml.safe_load(res.yaml_content)["config"]["process"][0]
        assert proc["model"]["is_xl"] is True
        assert proc["train"]["noise_scheduler"] == "ddpm"
        assert proc["sample"]["sampler"] == "euler_a"
        assert "cache_text_embeddings" not in proc["train"]

    # 2. SD 1.5
    sd15_cfg = TrainingConfig(
        dataset_id="d1",
        name="run-sd15",
        base_model="sd15",
        cache_text_embeddings=True,
        resolution=[512],
    )
    sd15_proc = yaml.safe_load(build_ai_toolkit_yaml(sd15_cfg, "/tmp/ds", "/tmp/out").yaml_content)[
        "config"
    ]["process"][0]
    assert sd15_proc["model"]["is_xl"] is False
    assert sd15_proc["model"]["is_v2"] is False
    assert sd15_proc["model"]["is_v_pred"] is False
    assert sd15_proc["train"]["noise_scheduler"] == "ddpm"
    assert sd15_proc["train"]["cache_text_embeddings"] is True

    # 3. SD 3.5 Medium
    sd35_cfg = TrainingConfig(
        dataset_id="d1", name="run-sd35m", base_model="sd35-medium", low_vram=True
    )
    sd35_proc = yaml.safe_load(build_ai_toolkit_yaml(sd35_cfg, "/tmp/ds", "/tmp/out").yaml_content)[
        "config"
    ]["process"][0]
    assert sd35_proc["model"]["is_v3"] is True
    assert sd35_proc["model"]["layer_offloading"] is True
    assert sd35_proc["train"]["noise_scheduler"] == "flowmatch"

    # 4. FLUX.1-dev Low-RAM FP8 (quantize=True vs quantize=False)
    fp8_cfg = TrainingConfig(
        dataset_id="d1", name="run-fp8", base_model="flux-dev-fp8", quantize=True
    )
    fp8_res = build_ai_toolkit_yaml(fp8_cfg, "/tmp/ds", "/tmp/out")
    fp8_proc = yaml.safe_load(fp8_res.yaml_content)["config"]["process"][0]
    assert fp8_proc["model"]["is_flux"] is True
    assert fp8_proc["model"]["qtype"] == "qfloat8"
    assert fp8_proc["model"]["quantize_te"] is True
    assert fp8_proc["model"]["qtype_te"] == "qfloat8"
    assert not any("24 GB" in w for w in fp8_res.warnings)

    fp8_unquant = TrainingConfig(
        dataset_id="d1", name="run-fp8-noq", base_model="flux-dev-fp8", quantize=False
    )
    unquant_proc = yaml.safe_load(
        build_ai_toolkit_yaml(fp8_unquant, "/tmp/ds", "/tmp/out").yaml_content
    )["config"]["process"][0]
    assert "qtype" not in unquant_proc["model"]
    assert "quantize_te" not in unquant_proc["model"]
    assert "qtype_te" not in unquant_proc["model"]

    # 5. Custom local .safetensors (sdxl) and custom HF DiT (moss_image)
    ckpt = tmp_path / "custom_pony.safetensors"
    ckpt.write_bytes(b"stub")
    custom_local = TrainingConfig(
        dataset_id="d1",
        name="custom-local",
        base_model="custom",
        custom_model_path=str(ckpt),
        custom_model_arch="sdxl",
    )
    cl_proc = yaml.safe_load(
        build_ai_toolkit_yaml(custom_local, "/tmp/ds", "/tmp/out").yaml_content
    )["config"]["process"][0]
    assert cl_proc["model"]["name_or_path"] == str(ckpt.resolve())
    assert cl_proc["model"]["is_xl"] is True

    custom_dit = TrainingConfig(
        dataset_id="d1",
        name="custom-moss",
        base_model="custom",
        custom_model_path="openbmb/moss-image",
        custom_model_arch="moss_image",
    )
    cd_proc = yaml.safe_load(build_ai_toolkit_yaml(custom_dit, "/tmp/ds", "/tmp/out").yaml_content)[
        "config"
    ]["process"][0]
    assert cd_proc["model"]["name_or_path"] == "openbmb/moss-image"
    assert cd_proc["model"]["arch"] == "moss_image"
    assert cd_proc["train"]["noise_scheduler"] == "flowmatch"


def test_preflight_custom_models_and_low_ram_fp8_flux(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import diagnostics

    ds_id = _create_dataset(client, tmp_path)
    _create_ready_engine(tmp_path / "app_data")
    monkeypatch.setattr(
        diagnostics, "collect_system_info", lambda: _fake_sys_info(vram_mb=12288, ram_mb=16384)
    )
    monkeypatch.setattr(
        shutil,
        "disk_usage",
        lambda _p: _DiskUsage(500 * 1024**3, 100 * 1024**3, 400 * 1024**3),
    )

    # Empty custom path -> blocker
    missing_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "c-empty", "base_model": "custom", "dry_run": False},
    )
    assert missing_res.status_code == 200
    assert missing_res.json()["can_start"] is False
    assert any(
        c["id"] == "model_weights" and c["status"] == "blocker"
        for c in missing_res.json()["checks"]
    )

    # Valid local .safetensors -> cached_locally=True & can_start=True
    local_ckpt = tmp_path / "my_illustrious.safetensors"
    local_ckpt.write_bytes(b"weights")
    local_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "c-local",
            "base_model": "custom",
            "custom_model_path": str(local_ckpt),
            "custom_model_arch": "sdxl",
            "dry_run": False,
        },
    )
    assert local_res.status_code == 200
    assert local_res.json()["can_start"] is True
    assert local_res.json()["model_status"]["cached_locally"] is True

    # Valid HF repo ID -> download warning (not path-not-found blocker)
    hf_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "c-hf",
            "base_model": "custom",
            "custom_model_path": "openbmb/moss-image",
            "custom_model_arch": "moss_image",
            "dry_run": False,
        },
    )
    assert hf_res.status_code == 200
    assert hf_res.json()["can_start"] is True
    assert hf_res.json()["model_status"]["hf_repo"] == "openbmb/moss-image"
    assert any(
        c["id"] == "model_weights" and c["status"] == "warning" for c in hf_res.json()["checks"]
    )

    # Path traversal -> blocker
    evil_res = client.post(
        "/api/training/preflight",
        json={
            "dataset_id": ds_id,
            "name": "c-evil",
            "base_model": "custom",
            "custom_model_path": "../secret.safetensors",
            "dry_run": False,
        },
    )
    assert evil_res.status_code == 200
    assert evil_res.json()["can_start"] is False

    # flux-dev-fp8 on 16 GB RAM + 12 GB VRAM -> NO low-RAM warning
    client.patch("/api/system/settings", json={"hf_token": "hf_validtoken1234567890"})
    fp8_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "fp8-16gb", "base_model": "flux-dev-fp8"},
    )
    assert fp8_res.status_code == 200
    assert fp8_res.json()["can_start"] is True
    assert not any(c["id"] == "vram_ram" for c in fp8_res.json()["checks"])


def test_hardware_capabilities_cover_6gb_8gb_12gb_and_24gb_rigs() -> None:
    # 6 GB GPU: sd15 & custom supported; sdxl unsupported
    caps_6gb = _by_id(
        build_hardware_capabilities(
            _fake_sys_info(gpu_name="GTX 1660", vram_mb=6144, ram_mb=16384, tier="8gb"),
            hide_unsupported_options=True,
        ).training.base_models
    )
    assert caps_6gb["sd15"].support == "supported"
    assert caps_6gb["custom"].support == "supported"
    assert caps_6gb["sdxl"].support == "unsupported"

    # 8 GB GPU + 16 GB RAM: SDXL finetunes, SD3.5 Medium, SD1.5 supported; flux-dev unsupported
    caps_8gb = _by_id(
        build_hardware_capabilities(
            _fake_sys_info(gpu_name="RTX 4060", vram_mb=8192, ram_mb=16384, tier="8gb"),
            hide_unsupported_options=True,
        ).training.base_models
    )
    for model_id in (
        "sdxl",
        "pony-v6-xl",
        "illustrious-xl",
        "juggernaut-xl",
        "realvis-xl",
        "sd35-medium",
        "sd15",
        "custom",
    ):
        assert caps_8gb[model_id].support == "supported", model_id
    assert caps_8gb["flux-dev"].support == "unsupported"

    # 12 GB GPU + 16 GB RAM: flux-dev-fp8 supported, BF16 flux-dev unsupported due to RAM
    caps_12gb_16ram = _by_id(
        build_hardware_capabilities(
            _fake_sys_info(gpu_name="RTX 3060 12GB", vram_mb=12288, ram_mb=16384, tier="12gb"),
            hide_unsupported_options=True,
        ).training.base_models
    )
    assert caps_12gb_16ram["flux-dev-fp8"].support == "supported"
    assert caps_12gb_16ram["flux-dev"].support == "unsupported"
    assert caps_12gb_16ram["flux-dev"].reason_code == "insufficient_ram"

    # 24 GB Studio: all 16 models supported (11 image + 4 video + custom)
    caps_24gb = _by_id(
        build_hardware_capabilities(
            _fake_sys_info(gpu_name="RTX 4090", vram_mb=24576, ram_mb=65536, tier="24gb_plus"),
            hide_unsupported_options=True,
        ).training.base_models
    )
    assert len(caps_24gb) == 16
    assert all(m.support == "supported" for m in caps_24gb.values())
