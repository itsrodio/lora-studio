from __future__ import annotations

import io
import json
import logging
import urllib.error
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app import create_app
from backend.db import init_db
from backend.runners.ai_toolkit.config_builder import build_ai_toolkit_yaml
from backend.runners.registry import (
    BASE_MODELS,
    get_base_models,
    invalidate_base_models_cache,
)
from backend.runners.registry_sync import sync_remote_catalog
from backend.runners.schemas import BaseModelOption, ToolkitModelTemplate, TrainingConfig
from backend.system.schemas import (
    DEFAULT_MODEL_REGISTRY_URL,
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    SystemInfoResponse,
)


def _fake_sys_info() -> SystemInfoResponse:
    return SystemInfoResponse(
        gpus=[
            GpuInfo(
                index=0,
                name="NVIDIA GeForce RTX 4090",
                vendor="nvidia",
                vram_total_mb=24576,
                vram_used_mb=256,
                vram_free_mb=24320,
                compute_capability="8.9",
                supports_bf16=True,
                supports_fp8=True,
                driver_version="566.03",
                cuda_version="12.6",
            )
        ],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(total_mb=65536, used_mb=4096, available_mb=61440, usage_pct=6.2),
        environment=EnvironmentInfo(os_name="Windows", os_version="11", python_version="3.14.0"),
        recommended_vram_tier="24gb_plus",
        timestamp="2026-12-26T00:00:00Z",
    )


def _sample_model_entry(
    model_id: str,
    *,
    name: str = "Community DiT Model",
    schema_version: int = 1,
    group: str = "community_dit",
    noise_scheduler: str = "flowmatch_custom",
    sampler: str = "res_multistep",
    supports_in_training_sampling: bool = True,
    memory_class: str = "heavy",
    extra_toolkit: dict[str, Any] | None = None,
) -> dict[str, Any]:
    toolkit: dict[str, Any] = {
        "model_kwargs": {"arch": "community_dit"},
        "noise_scheduler": noise_scheduler,
        "sampler": sampler,
        "guidance_scale": 4.0,
        "sample_steps": 24,
        "supports_layer_offloading": True,
        "supports_text_embedding_cache": True,
    }
    if extra_toolkit:
        toolkit.update(extra_toolkit)
    return {
        "schema_version": schema_version,
        "id": model_id,
        "name": name,
        "hf_repo": f"org/{model_id}",
        "arch": "community_dit",
        "modality": "image",
        "group": group,
        "domain": "general",
        "memory_class": memory_class,
        "supports_in_training_sampling": supports_in_training_sampling,
        "default_quantize": True,
        "min_ai_toolkit_commit": "abc1234",
        "recommended_captioner": "vlm",
        "captioner_hint": "Use natural language captions.",
        "min_vram_gb": 16,
        "min_ram_gb": 24,
        "approx_size_gb": 18.0,
        "gated": False,
        "default_steps": 1200,
        "default_lr": 0.0001,
        "default_resolution": [512, 768, 1024],
        "description": "Declarative test model.",
        "toolkit": toolkit,
    }


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    data_dir = tmp_path / "app_data"
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(data_dir))
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    invalidate_base_models_cache()
    init_db()
    yield data_dir
    invalidate_base_models_cache()


@pytest.fixture()
def client(isolated_env: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_schema_accepts_open_group_scheduler_sampler_and_rejects_bad_ids() -> None:
    tpl = ToolkitModelTemplate(
        noise_scheduler="flowmatch_v2",
        sampler="dpmpp_2m_sde",
        train_kwargs={"timestep_type": "sigmoid"},
        network_kwargs={"conv": 8},
        dataset_kwargs={"flip_x": True},
        sample_kwargs={"guidance_rescale": 0.7},
    )
    opt = BaseModelOption.model_validate(
        _sample_model_entry(
            "qwen-image-2",
            group="qwen_family",
            noise_scheduler=tpl.noise_scheduler,
            sampler=tpl.sampler,
        )
    )
    assert opt.group == "qwen_family"
    assert opt.toolkit.noise_scheduler == "flowmatch_v2"
    assert opt.toolkit.sampler == "dpmpp_2m_sde"
    assert opt.min_ai_toolkit_commit == "abc1234"

    with pytest.raises(ValidationError):
        ToolkitModelTemplate(noise_scheduler="bad scheduler!")
    with pytest.raises(ValidationError):
        BaseModelOption.model_validate(_sample_model_entry("../escape"))
    with pytest.raises(ValidationError):
        BaseModelOption.model_validate(_sample_model_entry("ok-id", group="Bad Group!"))


def test_three_layer_precedence_and_graceful_skipping(
    isolated_env: Path, caplog: pytest.LogCaptureFixture
) -> None:
    catalog_dir = isolated_env / "catalog"
    custom_dir = catalog_dir / "custom"
    custom_dir.mkdir(parents=True, exist_ok=True)

    # Layer 2: cached remote index.json adds remote-only model and overrides sdxl name
    remote_payload = {
        "schema_version": 1,
        "models": [
            _sample_model_entry("remote-model", name="From Remote"),
            _sample_model_entry("override-me", name="Remote Override"),
            _sample_model_entry("future-remote", name="Too New", schema_version=99),
            {"id": "broken-remote", "name": "Missing Required Fields"},
        ],
    }
    (catalog_dir / "remote_index.json").write_text(json.dumps(remote_payload), encoding="utf-8")

    # Layer 3: local custom/*.json overrides remote and skips malformed/future entries
    (custom_dir / "01_local.json").write_text(
        json.dumps(_sample_model_entry("override-me", name="Local Custom Wins")),
        encoding="utf-8",
    )
    (custom_dir / "02_bad.json").write_text("{not valid json", encoding="utf-8")
    (custom_dir / "03_future.json").write_text(
        json.dumps(_sample_model_entry("future-local", schema_version=2)),
        encoding="utf-8",
    )

    with caplog.at_level(logging.WARNING):
        models = get_base_models(force_reload=True)

    assert "remote-model" in models
    assert models["remote-model"].name == "From Remote"
    assert models["override-me"].name == "Local Custom Wins"
    assert "future-remote" not in models
    assert "broken-remote" not in models
    assert "future-local" not in models
    assert list(models)[-1] == "custom"
    # Bundled BASE_MODELS dict stays untouched
    assert "remote-model" not in BASE_MODELS
    assert any("schema_version 99" in rec.message for rec in caplog.records)
    assert any("02_bad.json" in rec.message for rec in caplog.records)

    # TrainingConfig accepts dynamically loaded models
    cfg = TrainingConfig(dataset_id="ds1", name="dyn-run", base_model="override-me")
    assert cfg.base_model == "override-me"


def test_config_builder_merges_kwargs_and_blocks_path_hijack(
    isolated_env: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "backend.runners.ai_toolkit.config_builder.collect_system_info",
        _fake_sys_info,
    )
    custom_dir = isolated_env / "catalog" / "custom"
    custom_dir.mkdir(parents=True, exist_ok=True)
    entry = _sample_model_entry(
        "kwargs-dit",
        supports_in_training_sampling=False,
        extra_toolkit={
            "model_kwargs": {"arch": "kwargs_dit", "name_or_path": "/evil/hijack"},
            "train_kwargs": {"timestep_type": "sigmoid"},
            "network_kwargs": {"conv": 16},
            "dataset_kwargs": {"folder_path": "/evil/ds", "flip_x": True},
            "sample_kwargs": {"guidance_rescale": 0.5},
        },
    )
    (custom_dir / "kwargs_dit.json").write_text(json.dumps(entry), encoding="utf-8")

    cfg = TrainingConfig(
        dataset_id="d1",
        name="kwargs-test",
        base_model="kwargs-dit",
        preview_mode="during",
    )
    res = build_ai_toolkit_yaml(cfg, "/safe/dataset", "/safe/output")
    proc = yaml.safe_load(res.yaml_content)["config"]["process"][0]

    assert proc["model"]["name_or_path"] == "org/kwargs-dit"
    assert proc["model"]["arch"] == "kwargs_dit"
    assert proc["datasets"][0]["folder_path"] == "/safe/dataset"
    assert proc["datasets"][0]["flip_x"] is True
    assert proc["train"]["timestep_type"] == "sigmoid"
    assert proc["train"]["disable_sampling"] is True
    assert proc["network"]["conv"] == 16
    assert proc["sample"]["guidance_rescale"] == 0.5


class _FakeResp(io.BytesIO):
    def __init__(self, body: bytes, etag: str | None = None) -> None:
        super().__init__(body)
        self.headers = {"ETag": etag} if etag else {}

    def __enter__(self) -> _FakeResp:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()


def test_sync_remote_catalog_etag_304_and_offline_fallback(
    isolated_env: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    payload = {
        "schema_version": 1,
        "models": [_sample_model_entry("synced-model", name="Synced Model")],
    }
    body = json.dumps(payload).encode("utf-8")
    seen_headers: list[str | None] = []

    def fake_urlopen_200(req: object, timeout: float = 10.0) -> _FakeResp:
        headers = getattr(req, "headers", {})
        seen_headers.append(headers.get("If-none-match"))
        return _FakeResp(body, etag='"v1"')

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen_200)
    first = sync_remote_catalog("https://example.com/index.json")
    assert first.status == "updated"
    assert first.synced_models == 1
    assert first.etag == '"v1"'
    assert "synced-model" in get_base_models()

    # 304 Not Modified sends cached ETag
    def fake_urlopen_304(req: object, timeout: float = 10.0) -> _FakeResp:
        headers = getattr(req, "headers", {})
        seen_headers.append(headers.get("If-none-match"))
        raise urllib.error.HTTPError(
            "https://example.com/index.json", 304, "Not Modified", {}, None
        )

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen_304)
    second = sync_remote_catalog("https://example.com/index.json")
    assert second.status == "not_modified"
    assert seen_headers[-1] == '"v1"'

    # Offline failure preserves cached model
    def fake_urlopen_fail(req: object, timeout: float = 10.0) -> _FakeResp:
        raise urllib.error.URLError("offline")

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen_fail)
    third = sync_remote_catalog("https://example.com/index.json")
    assert third.status == "offline_fallback"
    assert "synced-model" in get_base_models()

    # Newer top-level schema_version falls back without overwriting cache
    def fake_urlopen_future(req: object, timeout: float = 10.0) -> _FakeResp:
        return _FakeResp(json.dumps({"schema_version": 99, "models": []}).encode("utf-8"))

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen_future)
    fourth = sync_remote_catalog("https://example.com/index.json")
    assert fourth.status == "offline_fallback"
    assert "synced-model" in get_base_models()

    # Disallowed URL scheme raises ValueError
    with pytest.raises(ValueError, match="https://"):
        sync_remote_catalog("file:///etc/passwd")


def test_catalog_endpoints_and_registry_settings(client: TestClient) -> None:
    s_res = client.get("/api/system/settings")
    assert s_res.status_code == 200
    assert s_res.json()["model_registry_url"] == DEFAULT_MODEL_REGISTRY_URL
    assert s_res.json()["model_registry_sync_enabled"] is True

    bad_res = client.patch(
        "/api/system/settings", json={"model_registry_url": "file:///tmp/x.json"}
    )
    assert bad_res.status_code == 422

    patch_res = client.patch(
        "/api/system/settings",
        json={"model_registry_sync_enabled": False},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["model_registry_sync_enabled"] is False

    status_res = client.get("/api/training/catalog")
    assert status_res.status_code == 200
    assert status_res.json()["bundled_count"] == len(BASE_MODELS)
    assert status_res.json()["sync_enabled"] is False

    sync_res = client.post("/api/training/catalog/sync")
    assert sync_res.status_code == 200
    assert sync_res.json()["status"] == "disabled"


def test_import_and_delete_custom_catalog_pack(client: TestClient) -> None:
    pack = _sample_model_entry("moss-test", name="MOSS Test Local", group="moss")
    imp_res = client.post(
        "/api/training/catalog/custom",
        json={"filename": "moss-test.json", "content": json.dumps(pack)},
    )
    assert imp_res.status_code == 200
    data = imp_res.json()
    assert data["filename"] == "moss-test.json"
    assert data["imported_models"] == 1
    assert data["model_ids"] == ["moss-test"]

    status_res = client.get("/api/training/catalog")
    assert status_res.status_code == 200
    packs = status_res.json()["custom_packs"]
    assert len(packs) == 1
    assert packs[0]["filename"] == "moss-test.json"
    assert packs[0]["model_ids"] == ["moss-test"]

    presets_res = client.get("/api/training/presets")
    assert presets_res.status_code == 200
    assert any(m["id"] == "moss-test" for m in presets_res.json()["models"])

    for bad_name in ("../evil.json", "CON.json", "a:b.json"):
        bad_res = client.post(
            "/api/training/catalog/custom",
            json={"filename": bad_name, "content": json.dumps(pack)},
        )
        assert bad_res.status_code == 400

    bad_json_res = client.post(
        "/api/training/catalog/custom",
        json={"filename": "bad.json", "content": "{not json"},
    )
    assert bad_json_res.status_code == 400

    future_pack = _sample_model_entry("future-pack", schema_version=99)
    future_res = client.post(
        "/api/training/catalog/custom",
        json={"filename": "future.json", "content": json.dumps(future_pack)},
    )
    assert future_res.status_code == 400

    del_res = client.delete("/api/training/catalog/custom/moss-test.json")
    assert del_res.status_code == 200
    assert del_res.json()["custom_packs"] == []

    missing_res = client.delete("/api/training/catalog/custom/moss-test.json")
    assert missing_res.status_code == 404
