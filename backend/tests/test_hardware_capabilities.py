from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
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


def _make_sys_info(
    *,
    gpu_name: str | None = None,
    vram_mb: int = 0,
    ram_mb: int = 16384,
    supports_bf16: bool = True,
    supports_fp8: bool = False,
    tier: VramTier = "cpu",
) -> SystemInfoResponse:
    gpus = (
        [
            GpuInfo(
                index=0,
                name=gpu_name,
                vram_total_mb=vram_mb,
                vram_used_mb=256,
                vram_free_mb=max(0, vram_mb - 256),
                compute_capability="8.9" if supports_bf16 else "7.5",
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version="566.03",
                cuda_version="12.6",
            )
        ]
        if gpu_name
        else []
    )
    return SystemInfoResponse(
        gpus=gpus,
        gpu_error=None if gpus else "No NVIDIA GPU",
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=25.0,
        ),
        environment=EnvironmentInfo(
            os_name="Windows",
            os_version="11",
            python_version="3.14.0",
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-15T19:00:00Z",
    )


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    app = create_app()
    with TestClient(app) as tc:
        yield tc


def test_hardware_capabilities_cpu_only_profile() -> None:
    caps = build_hardware_capabilities(_make_sys_info(tier="cpu"), hide_unsupported_options=True)
    assert caps.hardware.gpu_vendor == "cpu"
    assert caps.hardware.has_cuda is False

    autotag = _by_id(caps.dataset.autotag_models)
    assert autotag["heuristic"].support == "supported"
    assert autotag["heuristic"].recommended is True
    assert autotag["florence2"].support == "warning"
    assert autotag["qwen25vl3b"].support == "unsupported"
    assert autotag["qwen25vl"].support == "unsupported"
    assert autotag["joycaption"].support == "unsupported"

    quants = _by_id(caps.dataset.autotag_quantizations)
    assert quants["4bit"].support == "unsupported"
    assert quants["bf16"].support == "unsupported"
    assert quants["fp16"].support == "unsupported"
    assert quants["none"].support == "supported"
    assert quants["none"].recommended is True

    upscale = _by_id(caps.dataset.upscale_models)
    assert upscale["lanczos"].support == "supported"
    assert upscale["realesrgan_x2"].support == "unsupported"
    assert upscale["realesrgan_x4"].support == "unsupported"
    assert upscale["ultrasharp_x4"].support == "unsupported"

    autocrop = _by_id(caps.dataset.autocrop_models)
    assert autocrop["heuristic"].support == "supported"
    assert autocrop["florence2"].support == "unsupported"

    train_models = _by_id(caps.training.base_models)
    assert all(
        m.support == "unsupported" and m.reason_code == "no_gpu" for m in train_models.values()
    )
    cpu_preview = _by_id(caps.training.preview_modes)
    assert cpu_preview["post_training"].support == "supported"
    assert cpu_preview["post_training"].recommended is True
    assert cpu_preview["off"].support == "supported"
    assert cpu_preview["during"].support == "unsupported"
    assert cpu_preview["during"].reason_code == "no_gpu"


def test_per_model_vlm_quantizations_prevent_broken_combos() -> None:
    # 8 GB Ampere GPU (e.g. RTX 4060 8 GB)
    caps_8gb = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 4060",
            vram_mb=8192,
            ram_mb=16384,
            supports_bf16=True,
            supports_fp8=True,
            tier="8gb",
        ),
        hide_unsupported_options=True,
    )

    # For Qwen2.5-VL-7B on 8 GB: ONLY 4-bit is supported; bf16/fp16/none are hidden!
    q7b_quants = _by_id(caps_8gb.dataset.autotag_model_quantizations["qwen25vl"])
    assert q7b_quants["4bit"].support == "supported"
    assert q7b_quants["4bit"].recommended is True
    assert q7b_quants["bf16"].support == "unsupported"
    assert q7b_quants["bf16"].reason_code == "insufficient_vram"
    assert q7b_quants["fp16"].support == "unsupported"
    assert q7b_quants["none"].support == "unsupported"
    assert q7b_quants["none"].reason_code == "irrational"

    # For Florence-2 on Ampere GPU: ONLY bf16 is supported; 4-bit/fp16/none are irrational!
    flor_quants = _by_id(caps_8gb.dataset.autotag_model_quantizations["florence2"])
    assert flor_quants["bf16"].support == "supported"
    assert flor_quants["bf16"].recommended is True
    assert flor_quants["4bit"].support == "unsupported"
    assert flor_quants["4bit"].reason_code == "irrational"
    assert flor_quants["fp16"].support == "unsupported"
    assert flor_quants["none"].support == "unsupported"

    # Irrational non-AI fallbacks hidden on CUDA GPU
    assert _by_id(caps_8gb.dataset.autotag_models)["heuristic"].reason_code == "irrational"
    assert _by_id(caps_8gb.dataset.upscale_models)["lanczos"].reason_code == "irrational"

    # Training dtypes & optimizers on 8 GB Ampere: bf16 + adamw8bit only
    train_dtypes = _by_id(caps_8gb.training.dtypes)
    assert train_dtypes["bf16"].support == "supported"
    assert train_dtypes["fp16"].support == "unsupported"
    assert train_dtypes["fp16"].reason_code == "irrational"

    train_opts = _by_id(caps_8gb.training.optimizers)
    assert train_opts["adamw8bit"].support == "supported"
    assert train_opts["adamw"].support == "unsupported"
    assert train_opts["prodigy"].support == "unsupported"

    train_preview_8gb = _by_id(caps_8gb.training.preview_modes)
    assert train_preview_8gb["post_training"].support == "supported"
    assert train_preview_8gb["post_training"].recommended is True
    assert train_preview_8gb["off"].support == "supported"
    assert train_preview_8gb["during"].support == "unsupported"
    assert train_preview_8gb["during"].reason_code == "insufficient_vram"

    # Speed / Quality profiles squeeze max quality out of 8 GB rig
    at_profiles = {p.tier: p for p in caps_8gb.dataset.autotag_profiles}
    assert at_profiles["quality"].model == "qwen25vl"
    assert at_profiles["quality"].quantization == "4bit"
    assert at_profiles["fast"].model == "florence2"
    assert at_profiles["fast"].quantization == "bf16"

    up_profiles = {p.tier: p for p in caps_8gb.dataset.upscale_profiles}
    assert up_profiles["quality"].model == "ultrasharp_x4"
    assert up_profiles["quality"].scale == 4
    assert up_profiles["fast"].model == "realesrgan_x2"

    tr_profiles = {p.tier: p for p in caps_8gb.training.profiles}
    assert tr_profiles["quality"].base_model == "sdxl"
    assert tr_profiles["quality"].lora_rank == 16
    assert tr_profiles["quality"].dtype == "bf16"
    assert tr_profiles["fast"].lora_rank == 8
    assert tr_profiles["fast"].resolution == [512]


def test_hardware_capabilities_non_bf16_turing_and_24gb_studio() -> None:
    # 8 GB Turing (RTX 2070, no native bf16)
    caps_turing = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 2070",
            vram_mb=8192,
            ram_mb=16384,
            supports_bf16=False,
            tier="8gb",
        ),
        hide_unsupported_options=True,
    )
    assert _by_id(caps_turing.training.dtypes)["bf16"].reason_code == "no_bf16"
    assert _by_id(caps_turing.training.dtypes)["fp16"].support == "supported"
    assert _by_id(caps_turing.training.dtypes)["fp16"].recommended is True
    assert _by_id(caps_turing.dataset.autotag_model_quantizations["florence2"])["fp16"].recommended

    # 24 GB VRAM + 64 GB RAM (RTX 4090 Studio)
    studio_caps = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 4090",
            vram_mb=24576,
            ram_mb=65536,
            supports_bf16=True,
            supports_fp8=True,
            tier="24gb_plus",
        ),
        hide_unsupported_options=True,
    )
    assert all(m.support == "supported" for m in studio_caps.training.base_models)
    assert all(p.support == "supported" for p in studio_caps.training.vram_presets)

    studio_preview = _by_id(studio_caps.training.preview_modes)
    assert studio_preview["during"].support == "supported"
    assert studio_preview["during"].recommended is True
    assert studio_preview["post_training"].support == "supported"
    assert studio_preview["off"].support == "supported"

    # Studio Max Quality picks unquantized FLUX.1-dev rank 32 and full bf16 Qwen2.5-VL-7B!
    tr_profiles = {p.tier: p for p in studio_caps.training.profiles}
    assert tr_profiles["quality"].base_model == "flux-dev"
    assert tr_profiles["quality"].lora_rank == 32
    assert tr_profiles["quality"].quantize is False
    assert tr_profiles["fast"].base_model == "flux-schnell"

    at_profiles = {p.tier: p for p in studio_caps.dataset.autotag_profiles}
    assert at_profiles["quality"].model == "qwen25vl"
    assert at_profiles["quality"].quantization == "bf16"


def test_capabilities_endpoint_and_advanced_mode_setting_persistence(client: TestClient) -> None:
    settings_res = client.get("/api/system/settings")
    assert settings_res.status_code == 200
    assert settings_res.json()["hide_unsupported_options"] is True

    caps_res = client.get("/api/system/capabilities")
    assert caps_res.status_code == 200
    body = caps_res.json()
    assert body["hide_unsupported_options"] is True
    assert len(body["dataset"]["autotag_profiles"]) == 3
    assert len(body["dataset"]["upscale_profiles"]) == 3
    assert len(body["dataset"]["autocrop_profiles"]) == 3
    assert len(body["training"]["profiles"]) == 3
    assert "qwen25vl" in body["dataset"]["autotag_model_quantizations"]

    patch_res = client.patch("/api/system/settings", json={"hide_unsupported_options": False})
    assert patch_res.status_code == 200
    assert patch_res.json()["hide_unsupported_options"] is False

    caps_after = client.get("/api/system/capabilities")
    assert caps_after.status_code == 200
    assert caps_after.json()["hide_unsupported_options"] is False


def test_training_preview_modes_12gb_16gb_and_apple_silicon() -> None:
    caps_12gb = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 3060", vram_mb=12288, ram_mb=32768, tier="12gb"
        ),
        hide_unsupported_options=True,
    )
    p12 = _by_id(caps_12gb.training.preview_modes)
    assert p12["post_training"].recommended is True
    assert p12["during"].support == "unsupported"
    assert p12["during"].reason_code == "irrational"

    caps_16gb = build_hardware_capabilities(
        _make_sys_info(
            gpu_name="NVIDIA GeForce RTX 4060 Ti", vram_mb=16384, ram_mb=32768, tier="16gb"
        ),
        hide_unsupported_options=True,
    )
    p16 = _by_id(caps_16gb.training.preview_modes)
    assert p16["during"].support == "supported"
    assert p16["during"].recommended is True
    assert p16["post_training"].support == "supported"

    def _apple_info(ram_mb: int) -> SystemInfoResponse:
        return SystemInfoResponse(
            gpus=[
                GpuInfo(
                    index=0,
                    vendor="apple",
                    name="Apple M3",
                    vram_total_mb=int(ram_mb * 0.75),
                    vram_used_mb=1024,
                    vram_free_mb=int(ram_mb * 0.75) - 1024,
                    supports_bf16=True,
                )
            ],
            gpu_error=None,
            cpu=CpuInfo(physical_cores=10, logical_cores=10, usage_pct=5.0),
            memory=MemoryInfo(
                total_mb=ram_mb, used_mb=2048, available_mb=ram_mb - 2048, usage_pct=10.0
            ),
            environment=EnvironmentInfo(
                os_name="Darwin", os_version="24.0", python_version="3.14.0"
            ),
            recommended_vram_tier="16gb" if ram_mb >= 24576 else "12gb",
            timestamp="2026-12-20T12:00:00Z",
        )

    p_m16 = _by_id(build_hardware_capabilities(_apple_info(16384)).training.preview_modes)
    assert p_m16["post_training"].recommended is True
    assert p_m16["during"].support == "unsupported"
    assert p_m16["during"].reason_code == "insufficient_ram"

    p_m24 = _by_id(build_hardware_capabilities(_apple_info(24576)).training.preview_modes)
    assert p_m24["post_training"].recommended is True
    assert p_m24["during"].support == "warning"
    assert p_m24["during"].reason_code == "insufficient_ram"

    p_m36 = _by_id(build_hardware_capabilities(_apple_info(36864)).training.preview_modes)
    assert p_m36["during"].support == "supported"
    assert p_m36["during"].recommended is True
