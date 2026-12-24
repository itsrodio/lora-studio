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
    assert infer_amd_gpu_capabilities("AMD Radeon RX 6700 XT") == (False, False, "gfx1031")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 6600 XT") == (False, False, "gfx1032")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 6500 XT") == (False, False, "gfx1034")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 6800 XT") == (False, False, "gfx1030")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 7800 XT") == (True, False, "gfx1101")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 7600 XT") == (True, False, "gfx1102")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 7900 XT") == (True, False, "gfx1100")
    assert infer_amd_gpu_capabilities("AMD Radeon RX 9060 XT") == (True, True, "gfx1200")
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
    assert select_pytorch_rocm_index(None, "gfx1031", "win32") == (
        "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/",
        "ROCm Windows (RDNA 2 preview)",
        True,
    )
    assert select_pytorch_rocm_index(None, "gfx1030", "win32") == (
        "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/",
        "ROCm Windows (RDNA 2 preview)",
        True,
    )
    assert select_pytorch_rocm_index(None, "gfx1151", "win32") == (
        "https://rocm.nightlies.amd.com/v2/gfx1151/",
        "ROCm Windows (Strix Halo)",
        True,
    )
    assert select_pytorch_rocm_index(None, "gfx1010", "win32")[0] is None
    assert select_pytorch_rocm_index("7.1", "gfx1100", "linux") == (
        "https://download.pytorch.org/whl/rocm7.1",
        "ROCm 7.1",
        False,
    )
    assert select_pytorch_rocm_index("7.0", "gfx1100", "linux") == (
        "https://download.pytorch.org/whl/rocm7.0",
        "ROCm 7.0",
        False,
    )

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
    assert "RDNA 2" in win_gpu["detail"] and "WSL2" in win_gpu["detail"]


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


def test_windows_amd_telemetry_parsers_and_merge() -> None:
    from backend.system.gpu_amd_windows import (
        AdlAdapterMetrics,
        WinAmdAdapter,
        extract_adl_pmlog_metrics,
        merge_windows_amd_telemetry,
        parse_pdh_engine_entries,
        parse_pdh_vram_entries,
    )

    pdh_vram = parse_pdh_vram_entries(
        [
            ("luid_0x00000000_0x000159A2_phys_0", 2048 * 1024 * 1024),
            ("luid_0x00000000_0x0001A152_phys_0", 0),
        ]
    )
    assert pdh_vram == {"luid_0x00000000_0x000159a2": 2048, "luid_0x00000000_0x0001a152": 0}

    pdh_util = parse_pdh_engine_entries(
        [
            ("pid_100_luid_0x00000000_0x000159A2_phys_0_eng_0_engtype_3D", 12.4),
            ("pid_200_luid_0x00000000_0x000159A2_phys_0_eng_0_engtype_3D", 31.2),
            ("pid_200_luid_0x00000000_0x000159A2_phys_0_eng_1_engtype_Compute", 74.6),
        ]
    )
    assert pdh_util == {"luid_0x00000000_0x000159a2": 75}

    # Edge temp (8) + gfx activity (19) + board power (73)
    assert extract_adl_pmlog_metrics(
        {8: (True, 54), 27: (True, 68), 19: (True, 81), 73: (True, 178), 23: (True, 150)}
    ) == (81, 54, 178.0)
    # Hotspot (27) & ASIC power (23) fallbacks when edge/board absent
    assert extract_adl_pmlog_metrics({27: (True, 62), 23: (True, 145)}) == (None, 62, 145.0)

    adapters = [
        WinAmdAdapter(
            name="AMD Radeon RX 6700 XT",
            vram_total_mb=12272,
            luid="luid_0x00000000_0x000159a2",
            driver_version="32.0.21045.16010",
        )
    ]
    gpus = merge_windows_amd_telemetry(
        adapters,
        pdh_vram_mb=pdh_vram,
        pdh_util_pct=pdh_util,
        adl_metrics=[
            AdlAdapterMetrics(
                name="AMD Radeon RX 6700 XT",
                utilization_pct=None,
                temperature_c=57,
                power_watts=162.0,
                vram_used_mb=1536,
            )
        ],
        rocm_version="7.1",
    )
    assert len(gpus) == 1
    g = gpus[0]
    assert (g.name, g.architecture, g.rocm_version) == ("AMD Radeon RX 6700 XT", "gfx1031", "7.1")
    assert (g.vram_total_mb, g.vram_used_mb, g.vram_free_mb) == (12272, 2048, 10224)
    assert (g.utilization_pct, g.temperature_c, g.power_watts) == (75, 57, 162.0)

    # Fallback when PDH and ADL2 are both unavailable
    fallback = merge_windows_amd_telemetry(
        adapters, pdh_vram_mb={}, pdh_util_pct={}, adl_metrics=[], rocm_version="7.1"
    )
    assert len(fallback) == 1
    assert (fallback[0].vram_used_mb, fallback[0].utilization_pct, fallback[0].temperature_c) == (
        0,
        None,
        None,
    )


def test_detect_rocm_version_windows_program_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import backend.system.gpu_amd as gpu_amd_mod

    reset_amd_telemetry_cache()
    monkeypatch.delenv("ROCM_PATH", raising=False)
    monkeypatch.delenv("HIP_PATH", raising=False)
    monkeypatch.setattr(gpu_amd_mod.sys, "platform", "win32")
    monkeypatch.setattr(gpu_amd_mod.shutil, "which", lambda _cmd: None)
    pf = tmp_path / "Program Files"
    (pf / "AMD" / "ROCm" / "6.4").mkdir(parents=True)
    (pf / "AMD" / "ROCm" / "7.1").mkdir(parents=True)
    monkeypatch.setenv("PROGRAMFILES", str(pf))
    assert gpu_amd_mod.detect_rocm_version() == "7.1"
    reset_amd_telemetry_cache()


def test_step2_pins_rocm_torch_with_constraints_and_scoped_prerelease(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners import engine_installer
    from backend.runners.engine_installer import steps as engine_steps
    from backend.system.ml_runtime import installer as ml_installer
    from backend.system.ml_runtime import manager as ml_manager_mod

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.delenv("LORA_STUDIO_PYTORCH_INDEX_URL", raising=False)

    # 1. Engine installer Step 4 pins installed torch/torchvision/torchaudio via --constraint
    seen_engine_cmds: list[tuple[str, list[str], str]] = []
    engine_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")
    (engine_dir / "requirements.txt").write_text("diffusers\n", encoding="utf-8")
    _create_fake_venv(engine_dir / ".venv", {})

    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: "/fake/git")
    monkeypatch.setattr(
        engine_steps,
        "select_pytorch_index",
        lambda *_a, **_kw: (
            "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/",
            "ROCm Windows (RDNA 2 preview)",
            True,
        ),
    )

    mgr_engine = engine_installer.TrainingEngineManager()
    monkeypatch.setattr(mgr_engine, "_append_log", lambda _loop, _msg: None)
    monkeypatch.setattr(mgr_engine, "_update_status", lambda _loop, **_kw: {"status": "ready"})
    monkeypatch.setattr(mgr_engine, "_emit", lambda _loop, _ev: None)

    def _fake_engine_run_cmd(_loop: object, args: list[str], *, stage: str, **_kw: object) -> None:
        c_txt = ""
        if "--constraint" in args:
            c_txt = Path(args[args.index("--constraint") + 1]).read_text(encoding="utf-8")
        seen_engine_cmds.append((stage, list(args), c_txt))
        if stage == "installing_torch":
            _create_fake_venv(
                engine_dir / ".venv",
                {
                    "torch": "2.13.0a0+rocm7.13.0a20260421",
                    "torchvision": "0.27.0a0+rocm7.13.0a20260421",
                    "torchaudio": "2.11.0+rocm7.13.0a20260421",
                },
            )
        elif stage == "installing_deps":
            _create_fake_venv(
                engine_dir / ".venv",
                {
                    "torch": "2.13.0a0+rocm7.13.0a20260421",
                    "torchvision": "0.27.0a0+rocm7.13.0a20260421",
                    "torchaudio": "2.11.0+rocm7.13.0a20260421",
                    **_BASE_PKGS,
                },
            )

    monkeypatch.setattr(mgr_engine, "_run_cmd", _fake_engine_run_cmd)

    import asyncio

    loop = asyncio.new_event_loop()
    try:
        engine_steps.run_engine_install_steps(
            mgr_engine,
            loop,
            "amd",
            None,
            None,
            "7.1",
            "gfx1031",
            False,
        )
    finally:
        loop.close()

    deps_entry = next(entry for entry in seen_engine_cmds if entry[0] == "installing_deps")
    assert "--constraint" in deps_entry[1]
    assert "torch==2.13.0a0+rocm7.13.0a20260421" in deps_entry[2]
    assert "torchvision==0.27.0a0+rocm7.13.0a20260421" in deps_entry[2]
    assert "--prerelease=if-necessary-or-explicit" in deps_entry[1]
    assert "--prerelease=allow" not in deps_entry[1]

    # 2. ML Runtime Step 2 also pins torch/torchvision via --constraint
    ml_venv = tmp_path / "app_data" / "ml-venv"
    _create_fake_venv(ml_venv, {})
    monkeypatch.setattr(ml_installer, "_find_uv", lambda: "/fake/uv")
    seen_vlm_cmds: list[tuple[list[str], str]] = []

    class _FakeMlMgr(ml_manager_mod.MlRuntimeManager):
        def _run_cmd(
            self,
            _loop: object,
            args: list[str],
            _msg: str,
            _start: int,
            _end: int,
        ) -> None:
            c_txt = ""
            if "--constraint" in args:
                c_txt = Path(args[args.index("--constraint") + 1]).read_text(encoding="utf-8")
            seen_vlm_cmds.append((list(args), c_txt))
            if "--index-url" in args:
                _create_fake_venv(
                    ml_venv,
                    {
                        "torch": "2.13.0a0+rocm7.13.0a20260421",
                        "torchvision": "0.27.0a0+rocm7.13.0a20260421",
                    },
                )

    loop2 = asyncio.new_event_loop()
    try:
        mgr = _FakeMlMgr()
        monkeypatch.setattr(
            engine_installer,
            "select_pytorch_index",
            lambda *_a, **_kw: (
                "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/",
                "ROCm Windows (RDNA 2 preview)",
                True,
            ),
        )
        ml_installer.run_vlm_install_steps(
            mgr, loop2, "amd", rocm_version="7.1", gpu_architecture="gfx1031"
        )
    finally:
        loop2.close()

    assert len(seen_vlm_cmds) == 2
    vlm_deps_args, vlm_constraints = seen_vlm_cmds[1]
    assert "--constraint" in vlm_deps_args
    assert "torch==2.13.0a0+rocm7.13.0a20260421" in vlm_constraints
    assert "--prerelease=if-necessary-or-explicit" in vlm_deps_args
    assert "--prerelease=allow" not in vlm_deps_args


_ROCM_INVALID_ENTRY_POINT_ERR = (
    "Command failed with exit code 1 — Resolved 17 packages in 1.37s | "
    "error: Failed to install: rocm_sdk_core-7.13.0a20260421-py3-none-win_amd64.whl "
    "(rocm-sdk-core==7.13.0a20260421) | "
    'cause: The wheel is invalid: Invalid entry point name in [console_scripts]: "amdclang++"'
)

_FAKE_ROCM_TORCH_PKGS = {
    "torch": "2.13.0a0+rocm7.13.0a20260421",
    "torchvision": "0.27.0a0+rocm7.13.0a20260421",
    "torchaudio": "2.11.0+rocm7.13.0a20260421",
    "rocm-sdk-core": "7.13.0a20260421",
    "rocm-sdk-libraries-gfx103x-dgpu": "7.13.0a20260421",
}


def test_rocm_uv_invalid_entry_point_falls_back_to_pip(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from backend.runners import engine_installer
    from backend.runners.engine_installer import steps as engine_steps
    from backend.system.ml_runtime import installer as ml_installer
    from backend.system.ml_runtime import manager as ml_manager_mod

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.delenv("LORA_STUDIO_PYTORCH_INDEX_URL", raising=False)
    index_url = "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/"

    # 1. Training engine installer (Step 3 torch + Step 4 deps)
    engine_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")
    (engine_dir / "requirements.txt").write_text("diffusers\n", encoding="utf-8")
    _create_fake_venv(engine_dir / ".venv", {})

    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: "/fake/git")
    monkeypatch.setattr(
        engine_steps,
        "select_pytorch_index",
        lambda *_a, **_kw: (index_url, "ROCm Windows (RDNA 2 preview)", True),
    )

    mgr_engine = engine_installer.TrainingEngineManager()
    engine_statuses: list[dict[str, Any]] = []
    monkeypatch.setattr(mgr_engine, "_append_log", lambda _loop, _msg: None)
    monkeypatch.setattr(
        mgr_engine,
        "_update_status",
        lambda _loop, **kw: engine_statuses.append(dict(kw)) or dict(kw),
    )
    monkeypatch.setattr(mgr_engine, "_emit", lambda _loop, _ev: None)

    seen_engine_cmds: list[tuple[str, list[str], str]] = []

    def _fake_engine_run_cmd(_loop: object, args: list[str], *, stage: str, **_kw: object) -> None:
        c_txt = ""
        if "--constraint" in args:
            c_txt = Path(args[args.index("--constraint") + 1]).read_text(encoding="utf-8")
        seen_engine_cmds.append((stage, list(args), c_txt))
        if args[0] == "/fake/uv" and "torch" in args:
            raise RuntimeError(_ROCM_INVALID_ENTRY_POINT_ERR)
        if args[:4] == ["/fake/uv", "pip", "install", "--python"] and args[-1] == "pip":
            _create_fake_venv(engine_dir / ".venv", {"pip": "25.0"})
        elif len(args) >= 4 and args[1:4] == ["-m", "pip", "install"] and "torch" in args:
            _create_fake_venv(engine_dir / ".venv", {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS})
        elif stage == "installing_deps":
            _create_fake_venv(
                engine_dir / ".venv",
                {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS, **_BASE_PKGS},
            )

    monkeypatch.setattr(mgr_engine, "_run_cmd", _fake_engine_run_cmd)

    loop = asyncio.new_event_loop()
    try:
        engine_steps.run_engine_install_steps(
            mgr_engine, loop, "amd", None, None, "7.1", "gfx1031", False
        )
    finally:
        loop.close()

    assert engine_statuses[-1].get("status") == "ready", engine_statuses[-1]
    assert any(
        cmd[:4] == ["/fake/uv", "pip", "install", "--python"] and cmd[-1] == "pip"
        for _, cmd, _ in seen_engine_cmds
    )
    pip_torch_cmd = next(
        cmd
        for _, cmd, _ in seen_engine_cmds
        if len(cmd) >= 4 and cmd[1:4] == ["-m", "pip", "install"] and "torch" in cmd
    )
    assert "--index-url" in pip_torch_cmd
    assert index_url in pip_torch_cmd
    assert "--pre" in pip_torch_cmd
    deps_stage_cmd, deps_constraints = next(
        (cmd, c_txt) for stage, cmd, c_txt in seen_engine_cmds if stage == "installing_deps"
    )
    assert "--constraint" in deps_stage_cmd
    assert "torch==2.13.0a0+rocm7.13.0a20260421" in deps_constraints
    assert "rocm-sdk-core==7.13.0a20260421" in deps_constraints

    # 2. ML Runtime installer (Step 1 torch + Step 2 VLM deps)
    ml_venv = tmp_path / "app_data" / "ml-venv"
    _create_fake_venv(ml_venv, {})
    monkeypatch.setattr(ml_installer, "_find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(
        engine_installer,
        "select_pytorch_index",
        lambda *_a, **_kw: (index_url, "ROCm Windows (RDNA 2 preview)", True),
    )
    seen_vlm_cmds: list[tuple[list[str], str]] = []
    vlm_statuses: list[dict[str, Any]] = []

    class _FakeMlMgr(ml_manager_mod.MlRuntimeManager):
        def _run_cmd(
            self,
            _loop: object,
            args: list[str],
            _msg: str,
            _start: int,
            _end: int,
        ) -> None:
            c_txt = ""
            if "--constraint" in args:
                c_txt = Path(args[args.index("--constraint") + 1]).read_text(encoding="utf-8")
            seen_vlm_cmds.append((list(args), c_txt))
            if args[0] == "/fake/uv" and "torch" in args:
                raise RuntimeError(_ROCM_INVALID_ENTRY_POINT_ERR)
            if args[:4] == ["/fake/uv", "pip", "install", "--python"] and args[-1] == "pip":
                _create_fake_venv(ml_venv, {"pip": "25.0"})
            elif len(args) >= 4 and args[1:4] == ["-m", "pip", "install"] and "torch" in args:
                _create_fake_venv(ml_venv, {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS})

    loop2 = asyncio.new_event_loop()
    try:
        mgr_vlm = _FakeMlMgr()
        monkeypatch.setattr(mgr_vlm, "_append_log", lambda _loop, _msg: None)
        monkeypatch.setattr(
            mgr_vlm,
            "_update_status",
            lambda _loop, **kw: vlm_statuses.append(dict(kw)) or dict(kw),
        )
        monkeypatch.setattr(mgr_vlm, "_emit", lambda _loop, _ev: None)
        ml_installer.run_vlm_install_steps(
            mgr_vlm, loop2, "amd", rocm_version="7.1", gpu_architecture="gfx1031"
        )
    finally:
        loop2.close()

    assert vlm_statuses[-1].get("status") == "ready", vlm_statuses[-1]
    assert any(
        cmd[:4] == ["/fake/uv", "pip", "install", "--python"] and cmd[-1] == "pip"
        for cmd, _ in seen_vlm_cmds
    )
    vlm_pip_cmd = next(
        cmd
        for cmd, _ in seen_vlm_cmds
        if len(cmd) >= 4 and cmd[1:4] == ["-m", "pip", "install"] and "torch" in cmd
    )
    assert "--index-url" in vlm_pip_cmd
    assert index_url in vlm_pip_cmd
    assert "--pre" in vlm_pip_cmd
    vlm_deps_cmd, vlm_deps_constraints = seen_vlm_cmds[-1]
    assert "--constraint" in vlm_deps_cmd
    assert "torch==2.13.0a0+rocm7.13.0a20260421" in vlm_deps_constraints
    assert "rocm-sdk-core==7.13.0a20260421" in vlm_deps_constraints


def test_pip_fallback_helpers_and_rocm_constraints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from backend.runners.engine_installer import write_torch_constraints_file
    from backend.system.ml_runtime import pip_fallback

    assert pip_fallback.parse_uv_version("uv 0.14.0 (abc1234 2026-12-01)") == (0, 14, 0)
    assert pip_fallback.parse_uv_version("uv 0.13.17") == (0, 13, 17)
    assert pip_fallback.parse_uv_version("not-uv") is None
    assert pip_fallback.parse_uv_version(None) is None

    assert pip_fallback.is_uv_invalid_entry_point_error(RuntimeError(_ROCM_INVALID_ENTRY_POINT_ERR))
    assert not pip_fallback.is_uv_invalid_entry_point_error(RuntimeError("ReadTimeout"))

    rocm_idx = "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/"
    repo_idx = "https://repo.amd.com/rocm/whl/gfx103x/"
    cuda_idx = "https://download.pytorch.org/whl/cu124"

    monkeypatch.setattr(pip_fallback, "detect_uv_version", lambda _uv: (0, 14, 0))
    assert pip_fallback.should_prefer_pip_for_torch_install("/fake/uv", rocm_idx) is True
    assert pip_fallback.should_prefer_pip_for_torch_install("/fake/uv", repo_idx) is True
    assert pip_fallback.should_prefer_pip_for_torch_install("/fake/uv", cuda_idx) is False
    assert pip_fallback.should_prefer_pip_for_torch_install("/fake/uv", None) is False

    monkeypatch.setattr(pip_fallback, "detect_uv_version", lambda _uv: (0, 13, 17))
    assert pip_fallback.should_prefer_pip_for_torch_install("/fake/uv", rocm_idx) is False

    venv_dir = tmp_path / "venv"
    _create_fake_venv(
        venv_dir,
        {
            **_FAKE_ROCM_TORCH_PKGS,
            "rocm": "7.13.0a20260421",
            "numpy": "2.1.0",
        },
    )
    constraints_path = write_torch_constraints_file(venv_dir)
    assert constraints_path is not None
    content = constraints_path.read_text(encoding="utf-8")
    assert "torch==2.13.0a0+rocm7.13.0a20260421" in content
    assert "torchvision==0.27.0a0+rocm7.13.0a20260421" in content
    assert "torchaudio==2.11.0+rocm7.13.0a20260421" in content
    assert "rocm==7.13.0a20260421" in content
    assert "rocm-sdk-core==7.13.0a20260421" in content
    assert "rocm-sdk-libraries-gfx103x-dgpu==7.13.0a20260421" in content
    assert "numpy" not in content


def test_rocm_proactive_pip_step4_fallback_and_unrelated_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    from backend.runners import engine_installer
    from backend.runners.engine_installer import steps as engine_steps
    from backend.system.ml_runtime import installer as ml_installer
    from backend.system.ml_runtime import manager as ml_manager_mod
    from backend.system.ml_runtime import pip_fallback

    monkeypatch.setenv("LORA_STUDIO_DATA_DIR", str(tmp_path / "app_data"))
    monkeypatch.delenv("LORA_STUDIO_PYTORCH_INDEX_URL", raising=False)
    index_url = "https://rocm.nightlies.amd.com/v2-staging/gfx103X-dgpu/"

    engine_dir = tmp_path / "app_data" / "engines" / "ai-toolkit"
    engine_dir.mkdir(parents=True, exist_ok=True)
    (engine_dir / "run.py").write_text("print('ok')\n", encoding="utf-8")
    (engine_dir / "requirements.txt").write_text("diffusers\n", encoding="utf-8")
    _create_fake_venv(engine_dir / ".venv", {})

    monkeypatch.setattr(engine_installer, "find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(engine_installer, "find_git", lambda: "/fake/git")
    monkeypatch.setattr(
        engine_steps,
        "select_pytorch_index",
        lambda *_a, **_kw: (index_url, "ROCm Windows (RDNA 2 preview)", True),
    )
    monkeypatch.setattr(pip_fallback, "detect_uv_version", lambda _uv: (0, 14, 0))

    # 1. Proactive pip skips uv for torch, and reactive pip catches Step 4 deps failure
    mgr_engine = engine_installer.TrainingEngineManager()
    engine_statuses: list[dict[str, Any]] = []
    monkeypatch.setattr(mgr_engine, "_append_log", lambda _loop, _msg: None)
    monkeypatch.setattr(
        mgr_engine,
        "_update_status",
        lambda _loop, **kw: engine_statuses.append(dict(kw)) or dict(kw),
    )
    monkeypatch.setattr(mgr_engine, "_emit", lambda _loop, _ev: None)

    seen_engine: list[tuple[str, list[str]]] = []

    def _fake_proactive_engine(
        _loop: object, args: list[str], *, stage: str, **_kw: object
    ) -> None:
        seen_engine.append((stage, list(args)))
        if args[:4] == ["/fake/uv", "pip", "install", "--python"] and args[-1] == "pip":
            _create_fake_venv(engine_dir / ".venv", {"pip": "25.0"})
        elif stage == "installing_torch" and args[1:4] == ["-m", "pip", "install"]:
            _create_fake_venv(engine_dir / ".venv", {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS})
        elif stage == "installing_deps" and args[0] == "/fake/uv":
            raise RuntimeError(_ROCM_INVALID_ENTRY_POINT_ERR)
        elif stage == "installing_deps" and args[1:4] == ["-m", "pip", "install"]:
            _create_fake_venv(
                engine_dir / ".venv",
                {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS, **_BASE_PKGS},
            )

    monkeypatch.setattr(mgr_engine, "_run_cmd", _fake_proactive_engine)

    loop = asyncio.new_event_loop()
    try:
        engine_steps.run_engine_install_steps(
            mgr_engine, loop, "amd", None, None, "7.1", "gfx1031", False
        )
    finally:
        loop.close()

    assert engine_statuses[-1].get("status") == "ready", engine_statuses[-1]
    assert not any(
        stage == "installing_torch" and cmd[0] == "/fake/uv" and "torch" in cmd
        for stage, cmd in seen_engine
    )
    assert any(
        stage == "installing_torch"
        and cmd[1:4] == ["-m", "pip", "install"]
        and "--index-url" in cmd
        and "--pre" in cmd
        for stage, cmd in seen_engine
    )
    assert any(
        stage == "installing_deps" and cmd[1:4] == ["-m", "pip", "install"] and "--pre" not in cmd
        for stage, cmd in seen_engine
    )

    # 2. Proactive pip in ML Runtime installer skips uv for torch
    ml_venv = tmp_path / "app_data" / "ml-venv"
    _create_fake_venv(ml_venv, {})
    monkeypatch.setattr(ml_installer, "_find_uv", lambda: "/fake/uv")
    monkeypatch.setattr(
        engine_installer,
        "select_pytorch_index",
        lambda *_a, **_kw: (index_url, "ROCm Windows (RDNA 2 preview)", True),
    )
    seen_vlm: list[list[str]] = []
    vlm_statuses: list[dict[str, Any]] = []

    class _FakeProactiveMlMgr(ml_manager_mod.MlRuntimeManager):
        def _run_cmd(
            self,
            _loop: object,
            args: list[str],
            _msg: str,
            _start: int,
            _end: int,
        ) -> None:
            seen_vlm.append(list(args))
            if args[:4] == ["/fake/uv", "pip", "install", "--python"] and args[-1] == "pip":
                _create_fake_venv(ml_venv, {"pip": "25.0"})
            elif args[1:4] == ["-m", "pip", "install"] and "torch" in args:
                _create_fake_venv(ml_venv, {"pip": "25.0", **_FAKE_ROCM_TORCH_PKGS})

    loop2 = asyncio.new_event_loop()
    try:
        mgr_vlm = _FakeProactiveMlMgr()
        monkeypatch.setattr(mgr_vlm, "_append_log", lambda _loop, _msg: None)
        monkeypatch.setattr(
            mgr_vlm,
            "_update_status",
            lambda _loop, **kw: vlm_statuses.append(dict(kw)) or dict(kw),
        )
        monkeypatch.setattr(mgr_vlm, "_emit", lambda _loop, _ev: None)
        ml_installer.run_vlm_install_steps(
            mgr_vlm, loop2, "amd", rocm_version="7.1", gpu_architecture="gfx1031"
        )
    finally:
        loop2.close()

    assert vlm_statuses[-1].get("status") == "ready", vlm_statuses[-1]
    assert not any(cmd[0] == "/fake/uv" and "torch" in cmd for cmd in seen_vlm)
    assert any(
        cmd[1:4] == ["-m", "pip", "install"] and "--index-url" in cmd and "--pre" in cmd
        for cmd in seen_vlm
    )

    # 3. Unrelated RuntimeError is NOT retried via pip
    monkeypatch.setattr(pip_fallback, "detect_uv_version", lambda _uv: (0, 13, 17))
    _create_fake_venv(engine_dir / ".venv", {})
    seen_fail: list[list[str]] = []
    fail_statuses: list[dict[str, Any]] = []
    monkeypatch.setattr(
        mgr_engine,
        "_update_status",
        lambda _loop, **kw: fail_statuses.append(dict(kw)) or dict(kw),
    )

    def _fake_network_fail(_loop: object, args: list[str], **_kw: object) -> None:
        seen_fail.append(list(args))
        if args[0] == "/fake/uv" and "torch" in args:
            raise RuntimeError("Command failed with exit code 1 — ReadTimeout downloading torch")

    monkeypatch.setattr(mgr_engine, "_run_cmd", _fake_network_fail)

    loop3 = asyncio.new_event_loop()
    try:
        engine_steps.run_engine_install_steps(
            mgr_engine, loop3, "amd", None, None, "7.1", "gfx1031", False
        )
    finally:
        loop3.close()

    assert fail_statuses[-1].get("status") == "failed"
    assert not any(len(cmd) >= 4 and cmd[1:4] == ["-m", "pip", "install"] for cmd in seen_fail)
