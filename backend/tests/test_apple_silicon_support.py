from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml
from PIL import Image

from backend.runners.diagnostics.preflight_hardware import append_gpu_checks
from backend.runners.engine_installer import select_pytorch_index
from backend.runners.schemas import TrainingConfig, TrainingEngineHealth
from backend.system.capabilities import build_hardware_capabilities
from backend.system.diagnostics.formatting import detect_issue_os_label, format_issue_gpu_label
from backend.system.ml_runtime import detect_torch_mps, ml_runtime_manager
from backend.system.ml_runtime.installer import run_vlm_install_steps
from backend.system.profiler import compute_vram_tier
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    OptionCapability,
    SystemInfoResponse,
    VramTier,
)

_REPO_ROOT = Path(__file__).resolve().parents[2]


def _make_apple_sys_info(
    *,
    name: str = "Apple M2 Pro",
    vram_mb: int = 12288,
    ram_mb: int = 16384,
    supports_bf16: bool = True,
    tier: VramTier = "12gb",
) -> SystemInfoResponse:
    gpu = GpuInfo(
        index=0,
        vendor="apple",
        name=name,
        vram_total_mb=vram_mb,
        vram_used_mb=2048,
        vram_free_mb=max(0, vram_mb - 2048),
        architecture="Metal 3 · arm64",
        supports_bf16=supports_bf16,
        supports_fp8=False,
        driver_version="macOS 15.2",
    )
    return SystemInfoResponse(
        gpus=[gpu],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=10, logical_cores=10, usage_pct=15.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=25.0,
        ),
        environment=EnvironmentInfo(
            os_name="Darwin",
            os_version="24.2.0",
            python_version="3.14.0",
            torch_installed=True,
            torch_version="2.7.0",
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-18T12:00:00Z",
    )


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


def test_parse_apple_silicon_info_and_collect_gpus(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import backend.system.gpu_apple as gpu_apple
    from backend.system.gpu_apple import collect_apple_gpus, parse_apple_silicon_info

    m1 = parse_apple_silicon_info(
        name="Apple M1",
        total_ram_mb=8192,
        avail_ram_mb=5000,
        macos_version="15.2",
    )
    assert m1.vendor == "apple"
    assert m1.name == "Apple M1"
    assert m1.vram_total_mb == int(8192 * 0.67)
    assert m1.supports_bf16 is True
    assert m1.supports_fp8 is False
    assert compute_vram_tier([m1]) == "8gb"

    m2_pro = parse_apple_silicon_info(
        name="Apple M2 Pro",
        total_ram_mb=16384,
        avail_ram_mb=13000,
        macos_version="15.2",
    )
    assert m2_pro.vram_total_mb == 12288
    assert compute_vram_tier([m2_pro]) == "12gb"

    m3_max = parse_apple_silicon_info(
        name="Apple M3 Max",
        total_ram_mb=36864,
        avail_ram_mb=30000,
        macos_version="15.2",
    )
    assert m3_max.vram_total_mb == 27648
    assert compute_vram_tier([m3_max]) == "24gb_plus"

    old_mac = parse_apple_silicon_info(
        name="Apple M1",
        total_ram_mb=16384,
        avail_ram_mb=12000,
        macos_version="13.6",
    )
    assert old_mac.supports_bf16 is False

    assert collect_apple_gpus(platform_name="linux", machine="aarch64")[0] == []
    assert collect_apple_gpus(platform_name="darwin", machine="x86_64")[0] == []

    # Mock sysctl failing and system_profiler returning JSON display metadata
    def _fake_run(cmd: list[str], **_kwargs: object) -> SimpleNamespace:
        if cmd[0] == "sysctl":
            return SimpleNamespace(returncode=1, stdout="")
        if cmd[0] == "system_profiler":
            payload = {
                "SPDisplaysDataType": [
                    {
                        "_name": "Apple M3 Max",
                        "spdisplays_mtlgpufamilysupport": "spdisplays_metal3",
                    }
                ]
            }
            return SimpleNamespace(returncode=0, stdout=json.dumps(payload))
        return SimpleNamespace(returncode=1, stdout="")

    monkeypatch.setattr(gpu_apple.subprocess, "run", _fake_run)
    monkeypatch.setattr(gpu_apple.platform, "mac_ver", lambda: ("15.2", ("", "", ""), "arm64"))
    monkeypatch.setattr(
        gpu_apple.psutil,
        "virtual_memory",
        lambda: SimpleNamespace(total=36864 * 1024 * 1024, available=30000 * 1024 * 1024),
    )

    gpus, err = collect_apple_gpus(platform_name="darwin", machine="arm64")
    assert err is None
    assert len(gpus) == 1
    assert gpus[0].vendor == "apple"
    assert gpus[0].name == "Apple M3 Max"
    assert gpus[0].vram_total_mb == 27648


def test_apple_silicon_hardware_capabilities() -> None:
    caps_16 = build_hardware_capabilities(
        _make_apple_sys_info(name="Apple M2 Pro", vram_mb=12288, ram_mb=16384, tier="12gb"),
        hide_unsupported_options=True,
    )
    assert caps_16.hardware.gpu_vendor == "apple"
    assert caps_16.hardware.has_mps is True
    assert caps_16.hardware.has_mlx is True
    assert caps_16.hardware.has_cuda is False
    assert caps_16.hardware.has_rocm is False

    autotag_16 = _by_id(caps_16.dataset.autotag_models)
    assert autotag_16["qwen25vl3b"].support == "supported"
    assert autotag_16["qwen25vl"].support == "supported"
    assert autotag_16["florence2"].support == "supported"
    assert autotag_16["wd14_swinv2"].support == "supported"
    assert autotag_16["wd14_eva02"].support == "supported"
    assert autotag_16["joycaption"].support == "unsupported"
    assert autotag_16["joycaption"].reason_code == "insufficient_vram"

    upscalers_16 = _by_id(caps_16.dataset.upscale_models)
    assert upscalers_16["realesrgan_x2"].support == "supported"
    assert upscalers_16["ultrasharp_x4"].support == "supported"

    quants_16 = _by_id(caps_16.dataset.autotag_quantizations)
    assert quants_16["4bit"].support == "supported"
    assert quants_16["bf16"].support == "supported"

    train_16 = _by_id(caps_16.training.base_models)
    assert train_16["flux-dev"].support == "unsupported"
    assert train_16["flux-dev"].reason_code == "insufficient_ram"
    assert train_16["sdxl"].support == "unsupported"
    assert train_16["sdxl"].reason_code == "no_gpu"

    caps_36 = build_hardware_capabilities(
        _make_apple_sys_info(name="Apple M3 Max", vram_mb=27648, ram_mb=36864, tier="24gb_plus"),
        hide_unsupported_options=True,
    )
    autotag_36 = _by_id(caps_36.dataset.autotag_models)
    assert autotag_36["joycaption"].support == "supported"
    assert autotag_36["joycaption_beta1"].support == "supported"
    joy_quants_36 = _by_id(caps_36.dataset.autotag_model_quantizations["joycaption"])
    assert joy_quants_36["bf16"].support == "supported"
    assert joy_quants_36["4bit"].support == "unsupported"


def test_apple_silicon_preflight_and_diagnostics_formatting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sys_info = _make_apple_sys_info()
    checks = []
    has_gpu, vram_gb, ram_gb = append_gpu_checks(
        checks,
        TrainingConfig(dataset_id="ds1", name="mac-run", base_model="sdxl"),
        TrainingEngineHealth(),
        sys_info,
    )
    assert has_gpu is False
    assert vram_gb == pytest.approx(12.0)
    assert ram_gb == pytest.approx(16.0)
    assert len(checks) == 1
    assert checks[0].id == "gpu"
    assert checks[0].status == "blocker"
    assert "Apple Silicon" in checks[0].title
    assert "FLUX" in checks[0].title
    assert "mflux" in checks[0].detail

    gpu_label = format_issue_gpu_label(sys_info)
    assert "Metal MPS" in gpu_label
    assert "macOS 15.2" in gpu_label
    assert "CUDA" not in gpu_label

    import backend.system.diagnostics.formatting as formatting_mod

    monkeypatch.setattr(formatting_mod.platform, "system", lambda: "Darwin")
    monkeypatch.setattr(formatting_mod.platform, "mac_ver", lambda: ("15.2", ("", "", ""), "arm64"))
    assert detect_issue_os_label() == "macOS 15.2"


def test_worker_device_and_onnx_provider_selection() -> None:
    from backend.workers._common import (
        empty_device_cache,
        select_onnx_providers,
        select_torch_device,
    )

    cuda_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: True),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: True)),
    )
    assert select_torch_device(cuda_torch) == "cuda"

    mps_emptied = {"called": False}
    mps_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: True)),
        mps=SimpleNamespace(empty_cache=lambda: mps_emptied.__setitem__("called", True)),
    )
    assert select_torch_device(mps_torch) == "mps"
    empty_device_cache(mps_torch, "mps")
    assert mps_emptied["called"] is True

    cpu_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: False)),
    )
    assert select_torch_device(cpu_torch) == "cpu"

    coreml_ort = SimpleNamespace(
        get_available_providers=lambda: ["CoreMLExecutionProvider", "CPUExecutionProvider"]
    )
    assert select_onnx_providers(coreml_ort) == [
        "CoreMLExecutionProvider",
        "CPUExecutionProvider",
    ]
    cpu_ort = SimpleNamespace(get_available_providers=lambda: ["CPUExecutionProvider"])
    assert select_onnx_providers(cpu_ort) == ["CPUExecutionProvider"]


def test_qwen25vl_mlx_worker_path(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    from backend.workers._autotag_mlx import _run_qwen25vl_mlx, resolve_mlx_vlm_repo

    assert (
        resolve_mlx_vlm_repo("Qwen/Qwen2.5-VL-3B-Instruct")
        == "mlx-community/Qwen2.5-VL-3B-Instruct-4bit"
    )
    assert (
        resolve_mlx_vlm_repo("Qwen/Qwen2.5-VL-7B-Instruct")
        == "mlx-community/Qwen2.5-VL-7B-Instruct-4bit"
    )
    assert (
        resolve_mlx_vlm_repo("mlx-community/Qwen2.5-VL-7B-Instruct-8bit")
        == "mlx-community/Qwen2.5-VL-7B-Instruct-8bit"
    )

    fake_mlx_vlm = SimpleNamespace(
        load=lambda _repo: ("fake-model", "fake-processor"),
        generate=lambda _m, _p, _prompt, _images, **_kw: SimpleNamespace(
            text="studio portrait of a cat"
        ),
    )
    fake_prompt_utils = SimpleNamespace(
        apply_chat_template=lambda _p, _cfg, prompt, num_images=1: f"[{num_images}] {prompt}"
    )
    fake_utils = SimpleNamespace(load_config=lambda _repo: {"model_type": "qwen2_5_vl"})

    monkeypatch.setitem(sys.modules, "mlx_vlm", fake_mlx_vlm)
    monkeypatch.setitem(sys.modules, "mlx_vlm.prompt_utils", fake_prompt_utils)
    monkeypatch.setitem(sys.modules, "mlx_vlm.utils", fake_utils)

    img_path = tmp_path / "cat.png"
    Image.new("RGB", (64, 64), color=(120, 140, 160)).save(img_path)

    _run_qwen25vl_mlx(
        [{"id": "item-1", "source_path": str(img_path)}],
        {"trigger_word": "sks_cat", "prompt_style": "concise"},
        default_model_id="Qwen/Qwen2.5-VL-3B-Instruct",
    )

    lines = [json.loads(line) for line in capsys.readouterr().out.strip().splitlines() if line]
    item_events = [ev for ev in lines if ev.get("type") == "item"]
    assert len(item_events) == 1
    assert item_events[0]["item_id"] == "item-1"
    assert item_events[0]["caption"].startswith("sks_cat, ")
    assert "studio portrait of a cat" in item_events[0]["caption"]


def test_ml_runtime_apple_silicon_detection_and_installer(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert select_pytorch_index("apple") == (None, "Apple Silicon (Metal MPS)", False)
    assert detect_torch_mps("2.7.0", platform_name="darwin", machine="arm64") is True
    assert detect_torch_mps("2.7.0+cpu", platform_name="darwin", machine="arm64") is False
    assert detect_torch_mps("2.7.0", platform_name="linux", machine="x86_64") is False

    import asyncio

    import backend.system.ml_runtime.installer as installer_mod
    from backend.system.ml_runtime.manager import MlRuntimeManager

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setattr(installer_mod, "_find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(installer_mod.sys, "platform", "darwin")

    py_path = tmp_path / "app_data" / "ml-venv" / "bin" / "python"
    py_path.parent.mkdir(parents=True, exist_ok=True)
    py_path.write_text("", encoding="utf-8")
    monkeypatch.setattr(installer_mod, "get_ml_python", lambda: py_path)

    commands: list[list[str]] = []

    def _fake_run_cmd(
        _self: MlRuntimeManager,
        _loop: object,
        args: list[str],
        _step_msg: str,
        _start_pct: int,
        _end_pct: int,
    ) -> None:
        commands.append(list(args))

    monkeypatch.setattr(MlRuntimeManager, "_run_cmd", _fake_run_cmd)
    ml_runtime_manager.reset_for_tests()

    loop = asyncio.new_event_loop()
    try:
        run_vlm_install_steps(ml_runtime_manager, loop, "apple")
    finally:
        loop.close()
        ml_runtime_manager.reset_for_tests()

    flat_args = [arg for cmd in commands for arg in cmd]
    assert "mlx-vlm" in flat_args
    assert not any(arg.startswith("bitsandbytes") for arg in flat_args)
    assert "triton-windows" not in flat_args


def test_release_workflow_builds_macos_apple_silicon() -> None:
    release_yml = _REPO_ROOT / ".github" / "workflows" / "release.yml"
    workflow = yaml.safe_load(release_yml.read_text(encoding="utf-8"))
    desktop_job = workflow["jobs"]["build-desktop"]
    matrix_entries = desktop_job["strategy"]["matrix"]["include"]
    assert any(
        entry.get("platform") == "macos-latest"
        and "aarch64-apple-darwin" in str(entry.get("args", ""))
        for entry in matrix_entries
    )
    steps_text = "\n".join(str(step.get("run", "")) for step in desktop_job["steps"])
    assert "uv-aarch64-apple-darwin.tar.gz" in steps_text


def test_tauri_config_enables_macos_adhoc_signing() -> None:
    tauri_conf = _REPO_ROOT / "apps" / "desktop" / "tauri.conf.json"
    cfg = json.loads(tauri_conf.read_text(encoding="utf-8"))
    assert cfg["bundle"]["macOS"]["signingIdentity"] == "-"
