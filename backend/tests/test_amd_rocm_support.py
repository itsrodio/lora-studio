from __future__ import annotations

import shutil
import sys
import time
from collections import namedtuple
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.runners.diagnostics import diagnose_training_failure
from backend.runners.engine_installer import (
    inspect_ai_toolkit_engine,
    select_pytorch_index,
    select_pytorch_rocm_index,
    training_engine_manager,
)
from backend.system.capabilities import build_hardware_capabilities
from backend.system.diagnostics.formatting import format_issue_gpu_label
from backend.system.gpu_amd import (
    apply_rocm_runtime_env,
    collect_amd_gpus_sysfs,
    infer_amd_gpu_capabilities,
    kfd_gfx_version_to_arch,
    parse_amd_smi_output,
    parse_rocm_smi_output,
    reset_amd_telemetry_cache,
)
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    CpuInfo,
    EnvironmentInfo,
    GpuInfo,
    MemoryInfo,
    OptionCapability,
    SystemInfoResponse,
    VramTier,
)

_DiskUsage = namedtuple("DiskUsage", ["total", "used", "free"])
_BASE_PKGS = {
    "diffusers": "0.33.0",
    "transformers": "4.50.0",
    "accelerate": "1.5.0",
    "peft": "0.15.0",
    "safetensors": "0.5.3",
    "PyYAML": "6.0.2",
}


def _by_id(items: list[OptionCapability]) -> dict[str, OptionCapability]:
    return {item.id: item for item in items}


def _make_amd_sys_info(
    *,
    name: str = "AMD Radeon RX 7900 XTX",
    vram_mb: int = 24576,
    ram_mb: int = 32768,
    arch: str | None = "gfx1100",
    rocm_version: str | None = "6.3",
    supports_bf16: bool = True,
    supports_fp8: bool = False,
    os_name: str = "Linux",
    tier: VramTier = "24gb_plus",
) -> SystemInfoResponse:
    return SystemInfoResponse(
        gpus=[
            GpuInfo(
                index=0,
                vendor="amd",
                name=name,
                vram_total_mb=vram_mb,
                vram_used_mb=512,
                vram_free_mb=max(0, vram_mb - 512),
                rocm_version=rocm_version,
                architecture=arch,
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version="6.10.5",
            )
        ],
        gpu_error=None,
        cpu=CpuInfo(physical_cores=8, logical_cores=16, usage_pct=10.0),
        memory=MemoryInfo(
            total_mb=ram_mb,
            used_mb=4096,
            available_mb=max(0, ram_mb - 4096),
            usage_pct=25.0,
        ),
        environment=EnvironmentInfo(
            os_name=os_name,
            os_version="6.8" if os_name == "Linux" else "11",
            python_version="3.14.0",
        ),
        recommended_vram_tier=tier,
        timestamp="2026-12-16T00:00:00Z",
    )


def _create_fake_venv(venv_dir: Path, packages: dict[str, str]) -> Path:
    if sys.platform == "win32":
        py = venv_dir / "Scripts" / "python.exe"
        site_packages = venv_dir / "Lib" / "site-packages"
    else:
        py = venv_dir / "bin" / "python"
        site_packages = venv_dir / "lib" / "python3.12" / "site-packages"
    shutil.rmtree(site_packages, ignore_errors=True)
    py.parent.mkdir(parents=True, exist_ok=True)
    py.write_text("", encoding="utf-8")
    site_packages.mkdir(parents=True, exist_ok=True)
    for pkg, ver in packages.items():
        dist = site_packages / f"{pkg}-{ver}.dist-info"
        dist.mkdir(parents=True, exist_ok=True)
        (dist / "METADATA").write_text(f"Name: {pkg}\nVersion: {ver}\n", encoding="utf-8")
    return py


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.setenv("LORA_STUDIO_DISABLE_AUTO_DISCOVERY", "1")
    monkeypatch.setenv("HF_HOME", str(tmp_path / "hf_home"))
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("AI_TOOLKIT_PATH", raising=False)
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path / "home"))
    reset_amd_telemetry_cache()
    training_engine_manager.reset_for_tests()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    training_engine_manager.reset_for_tests()
    reset_amd_telemetry_cache()


def test_kfd_gfx_version_and_amd_capability_inference() -> None:
    assert kfd_gfx_version_to_arch(110000) == "gfx1100"
    assert kfd_gfx_version_to_arch(120001) == "gfx1201"
    assert kfd_gfx_version_to_arch(90010) == "gfx90a"
    assert kfd_gfx_version_to_arch(90402) == "gfx942"
    assert kfd_gfx_version_to_arch(100300) == "gfx1030"
    assert kfd_gfx_version_to_arch("0") is None

    assert infer_amd_gpu_capabilities("RX 7900 XTX", "gfx1100") == (True, False, "gfx1100")
    assert infer_amd_gpu_capabilities("RX 9070 XT", "gfx1201") == (True, True, "gfx1201")
    assert infer_amd_gpu_capabilities("Instinct MI300X", "gfx942") == (True, True, "gfx942")
    assert infer_amd_gpu_capabilities("Instinct MI250", "gfx90a") == (True, False, "gfx90a")
    assert infer_amd_gpu_capabilities("RX 6800 XT", "gfx1030") == (False, False, "gfx1030")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 7900 XT") == (True, False, "gfx1100")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 9070 XT") == (True, True, "gfx1201")


def test_parse_amd_smi_and_rocm_smi_outputs() -> None:
    static_payload = {
        "gpu_data": [
            {
                "gpu": 0,
                "asic": {
                    "market_name": "AMD Radeon RX 7900 XTX",
                    "target_graphics_version": "gfx1100",
                },
                "driver": {"version": "6.10.5"},
                "vram": {"size": {"value": 24576, "unit": "MB"}},
            },
            {
                "gpu": 1,
                "asic": {
                    "market_name": "AMD Radeon Graphics",
                    "target_graphics_version": "gfx1036",
                },
                "vram": {"size": {"value": 512, "unit": "MB"}},
            },
        ]
    }
    metric_payload = [
        {
            "gpu": 0,
            "usage": {"gfx_activity": {"value": 42, "unit": "%"}},
            "vram": {"total": {"value": 24, "unit": "GB"}, "used": {"value": 2048, "unit": "MB"}},
            "temperature": {"edge": {"value": 55.4, "unit": "°C"}},
            "power": {"socket_power": {"value": 180.24, "unit": "W"}},
        }
    ]
    amd_smi = parse_amd_smi_output(static_payload, metric_payload, rocm_version="6.3.1")
    assert len(amd_smi) == 1
    g = amd_smi[0]
    assert (g.vendor, g.vram_total_mb, g.vram_used_mb) == ("amd", 24576, 2048)
    assert (g.utilization_pct, g.temperature_c, g.rocm_version, g.supports_bf16) == (
        42,
        55,
        "6.3.1",
        True,
    )
    assert g.power_watts == pytest.approx(180.2)

    rocm_smi = parse_rocm_smi_output(
        {
            "system": {"Driver version": "6.8.5"},
            "card1": {
                "Card Series": "Radeon RX 7800 XT",
                "GFX Version": "gfx1101",
                "VRAM Total Memory (B)": "17163091968",
                "VRAM Total Used Memory (B)": "1073741824",
                "GPU use (%)": "12",
                "Temperature (Sensor edge) (C)": "44.0",
                "Average Graphics Package Power (W)": "95.5",
            },
            "card0": {
                "Card Series": "Radeon iGPU",
                "VRAM Total Memory (B)": str(512 * 1024 * 1024),
            },
        },
        rocm_version="6.2",
    )
    assert len(rocm_smi) == 1
    r = rocm_smi[0]
    assert (r.index, r.name, r.vram_total_mb, r.vram_used_mb) == (
        0,
        "Radeon RX 7800 XT",
        16368,
        1024,
    )
    assert (r.driver_version, r.architecture) == ("6.8.5", "gfx1101")


def test_collect_amd_gpus_sysfs(tmp_path: Path) -> None:
    drm, kfd = tmp_path / "drm", tmp_path / "kfd"
    (drm / "card0" / "device").mkdir(parents=True)
    (drm / "card0" / "device" / "vendor").write_text("0x10de\n")

    def _mk_amd_card(card: str, render: str, total_mb: int, used_mb: int) -> Path:
        dev = drm / card / "device"
        (dev / "drm" / render).mkdir(parents=True)
        (dev / "vendor").write_text("0x1002\n")
        (dev / "mem_info_vram_total").write_text(str(total_mb * 1024 * 1024))
        (dev / "mem_info_vram_used").write_text(str(used_mb * 1024 * 1024))
        return dev

    _mk_amd_card("card1", "renderD128", 512, 64)
    dgpu = _mk_amd_card("card2", "renderD129", 16384, 1024)
    (dgpu / "hwmon" / "hwmon0").mkdir(parents=True)
    (dgpu / "product_name").write_text("AMD Radeon RX 9070 XT\n")
    (dgpu / "gpu_busy_percent").write_text("37\n")
    (dgpu / "hwmon" / "hwmon0" / "temp1_input").write_text("58000\n")
    (dgpu / "hwmon" / "hwmon0" / "power1_average").write_text("142500000\n")

    for idx, text in enumerate(
        (
            "gfx_target_version 100306\ndrm_render_minor 128\n",
            "gfx_target_version 120001\ndrm_render_minor 129\n",
        )
    ):
        (kfd / str(idx)).mkdir(parents=True)
        (kfd / str(idx) / "properties").write_text(text)

    gpus = collect_amd_gpus_sysfs(drm_root=drm, kfd_root=kfd, rocm_version="6.4")
    assert len(gpus) == 1
    assert gpus[0].name == "AMD Radeon RX 9070 XT"
    assert gpus[0].architecture == "gfx1201"
    assert gpus[0].supports_bf16 is True
    assert gpus[0].supports_fp8 is True
    assert gpus[0].utilization_pct == 37
    assert gpus[0].temperature_c == 58
    assert gpus[0].power_watts == pytest.approx(142.5)


def test_profiler_falls_back_to_amd_and_detects_rocm_torch(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.system.profiler as profiler_mod

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    _create_fake_venv(tmp_path / "app_data" / "ml-venv", {"torch": "2.6.0+rocm6.3"})
    profiler_mod.invalidate_environment_cache()

    amd_gpu = _make_amd_sys_info().gpus[0]
    monkeypatch.setattr(profiler_mod, "_collect_nvidia_gpus", lambda: ([], "no nvml"))
    monkeypatch.setattr(profiler_mod, "collect_amd_gpus", lambda: ([amd_gpu], None))

    info = collect_system_info()
    assert len(info.gpus) == 1
    assert info.gpus[0].vendor == "amd"
    assert info.recommended_vram_tier == "24gb_plus"
    assert info.environment.torch_rocm_available is True
    assert info.environment.torch_cuda_available is False
    profiler_mod.invalidate_environment_cache()


def test_select_pytorch_rocm_and_unified_index(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LORA_STUDIO_PYTORCH_INDEX_URL", raising=False)
    assert select_pytorch_rocm_index("6.2", "gfx1100", "linux") == (
        "https://download.pytorch.org/whl/rocm6.2",
        "ROCm 6.2",
        False,
    )
    rocm63 = select_pytorch_rocm_index("6.3", "gfx1100", "linux")
    assert rocm63[0] is not None and rocm63[0].endswith("/rocm6.3")
    rocm64 = select_pytorch_rocm_index("6.4", "gfx1100", "linux")
    assert rocm64[0] is not None and rocm64[0].endswith("/rocm6.4")
    rdna4 = select_pytorch_rocm_index(None, "gfx1201", "linux")
    assert rdna4[0] is not None and rdna4[0].endswith("/rocm6.4")
    default_rocm = select_pytorch_rocm_index(None, None, "linux")
    assert default_rocm[0] is not None and default_rocm[0].endswith("/rocm6.3")

    assert select_pytorch_rocm_index(None, "gfx1100", "win32") == (
        "https://rocm.nightlies.amd.com/v2/gfx110X-all/",
        "ROCm Windows (RDNA 3)",
        True,
    )
    assert select_pytorch_rocm_index(None, "gfx1201", "win32")[2] is True
    assert select_pytorch_rocm_index(None, "gfx1030", "win32")[0] is None

    monkeypatch.setenv("LORA_STUDIO_PYTORCH_INDEX_URL", "https://example.local/nightly/rocm")
    assert select_pytorch_index("amd", rocm_version="6.3") == (
        "https://example.local/nightly/rocm",
        "Custom PyTorch Index",
        True,
    )


def test_hardware_capabilities_amd_linux_and_windows() -> None:
    caps_linux = build_hardware_capabilities(_make_amd_sys_info(), hide_unsupported_options=True)
    assert caps_linux.hardware.gpu_vendor == "amd"
    assert caps_linux.hardware.has_rocm is True
    assert caps_linux.hardware.has_cuda is False
    assert _by_id(caps_linux.dataset.autotag_quantizations)["4bit"].support == "supported"
    assert _by_id(caps_linux.training.optimizers)["adamw8bit"].support == "supported"
    assert {p.tier: p for p in caps_linux.training.profiles}["quality"].base_model == "flux-dev"

    caps_rdna2 = build_hardware_capabilities(
        _make_amd_sys_info(
            name="AMD Radeon RX 6800 XT",
            vram_mb=16384,
            arch="gfx1030",
            supports_bf16=False,
            tier="16gb",
        ),
        hide_unsupported_options=True,
    )
    assert _by_id(caps_rdna2.training.dtypes)["bf16"].reason_code == "no_bf16"
    assert _by_id(caps_rdna2.training.dtypes)["fp16"].recommended is True

    caps_win = build_hardware_capabilities(
        _make_amd_sys_info(
            name="AMD Radeon RX 7800 XT",
            vram_mb=16384,
            arch="gfx1101",
            os_name="Windows",
            tier="16gb",
        ),
        hide_unsupported_options=True,
    )
    assert (
        _by_id(caps_win.dataset.autotag_quantizations)["4bit"].reason_code == "no_cuda_quantization"
    )
    assert _by_id(caps_win.training.optimizers)["adamw8bit"].reason_code == "no_cuda_quantization"
    assert _by_id(caps_win.training.optimizers)["adamw"].support == "supported"
    assert _by_id(caps_win.training.optimizers)["adamw"].recommended is True
    win_at = {p.tier: p for p in caps_win.dataset.autotag_profiles}
    assert win_at["quality"].model == "qwen25vl3b"
    assert win_at["quality"].quantization == "bf16"


def test_preflight_and_engine_inspection_for_amd_rocm(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import diagnostics

    engine_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")
    _create_fake_venv(engine_dir / ".venv", {"torch": "2.6.0+rocm6.3", **_BASE_PKGS})
    health = inspect_ai_toolkit_engine()
    assert health.ready is True
    assert health.torch_rocm_available is True
    assert health.torch_cuda_available is False

    ds_id = client.post(
        "/api/datasets", json={"name": "ROCm DS", "trigger_word": "sks", "target_resolution": 1024}
    ).json()["id"]
    img_path = tmp_path / "img.png"
    Image.new("RGB", (512, 512), color=(80, 120, 160)).save(img_path)
    with img_path.open("rb") as fh:
        up = client.post(
            f"/api/datasets/{ds_id}/upload", files=[("files", ("img.png", fh, "image/png"))]
        )
    item_id = up.json()["items"][0]["id"]
    client.patch(
        f"/api/datasets/{ds_id}/items/{item_id}",
        json={"caption": "sks, studio portrait"},
    )

    monkeypatch.setattr(
        shutil, "disk_usage", lambda _p: _DiskUsage(500 * 1024**3, 0, 400 * 1024**3)
    )
    monkeypatch.setattr(diagnostics, "collect_system_info", lambda: _make_amd_sys_info())
    ok_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "rocm-ok", "base_model": "sdxl"},
    ).json()
    gpu_check = next(c for c in ok_res["checks"] if c["id"] == "gpu")
    assert gpu_check["status"] == "ok"
    assert "ROCm" in gpu_check["detail"]

    # Wrong PyTorch wheel (CPU/CUDA) on AMD GPU -> repair warning
    _create_fake_venv(engine_dir / ".venv", {"torch": "2.6.0+cu124", **_BASE_PKGS})
    warn_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "rocm-warn", "base_model": "sdxl"},
    ).json()
    gpu_warn = next(c for c in warn_res["checks"] if c["id"] == "gpu")
    assert gpu_warn["status"] == "warning"
    assert gpu_warn["action"] == "install_engine"

    # RDNA2 on Windows -> warning
    _create_fake_venv(engine_dir / ".venv", {"torch": "2.6.0+rocm6.3", **_BASE_PKGS})
    monkeypatch.setattr(
        diagnostics,
        "collect_system_info",
        lambda: _make_amd_sys_info(
            name="RX 6800 XT", arch="gfx1030", os_name="Windows", supports_bf16=False
        ),
    )
    win_res = client.post(
        "/api/training/preflight",
        json={"dataset_id": ds_id, "name": "win-rdna2", "base_model": "sdxl", "dtype": "fp16"},
    ).json()
    win_gpu = next(c for c in win_res["checks"] if c["id"] == "gpu")
    assert win_gpu["status"] == "warning"
    assert "RDNA 3/4" in win_gpu["detail"]


def test_amd_rocm_failure_diagnosis_issue_label_and_env() -> None:
    d_oom = diagnose_training_failure("RuntimeError: HIP out of memory", [], base_model="flux-dev")
    assert d_oom is not None and d_oom.code == "cuda_oom"

    d_hip = diagnose_training_failure("AssertionError: Torch not compiled with HIP", [])
    assert d_hip is not None and d_hip.code == "missing_cuda"
    assert "ROCm" in d_hip.title

    label = format_issue_gpu_label(_make_amd_sys_info())
    assert "ROCm 6.3" in label and "Arch gfx1100" in label

    key = "TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL"
    assert apply_rocm_runtime_env({}, is_amd_rocm=True)[key] == "1"
    assert apply_rocm_runtime_env({key: "0"}, is_amd_rocm=True)[key] == "0"


def test_mocked_engine_install_selects_rocm_wheel_index(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import engine_installer

    runners_router = sys.modules["backend.runners.router"]
    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: "/fake/git")
    monkeypatch.setattr(
        runners_router,
        "collect_system_info",
        lambda: _make_amd_sys_info(rocm_version="6.3", arch="gfx1100"),
    )

    commands_seen: list[list[str]] = []

    def _fake_run_cmd(
        _self: object, _loop: object, args: list[str], *, stage: str, **_kw: object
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
            _create_fake_venv(managed_dir / ".venv", {"torch": "2.6.0+rocm6.3", **_BASE_PKGS})

    monkeypatch.setattr(engine_installer.TrainingEngineManager, "_run_cmd", _fake_run_cmd)
    res = client.post("/api/training/engine/install", json={"update": False})
    assert res.status_code == 200

    final_res: dict[str, Any] = {}
    for _ in range(50):
        final_res = client.get("/api/training/engine/status").json()
        if final_res["install"]["status"] in ("ready", "failed"):
            break
        time.sleep(0.05)

    assert final_res["install"]["status"] == "ready"
    assert final_res["health"]["torch_rocm_available"] is True
    expected_url = (
        "https://rocm.nightlies.amd.com/v2/gfx110X-all/"
        if sys.platform.startswith("win")
        else "https://download.pytorch.org/whl/rocm6.3"
    )
    assert any(expected_url in cmd for cmd in commands_seen)
