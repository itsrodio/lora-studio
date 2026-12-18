from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from backend.runners.engine_installer import select_pytorch_cuda_index, select_pytorch_index
from backend.system import profiler
from backend.system.profiler import _collect_nvidia_gpus, compute_vram_tier

_REPO_ROOT = Path(__file__).resolve().parents[2]


def test_select_pytorch_cuda_index_arm64_and_dgx_spark(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("LORA_STUDIO_PYTORCH_INDEX_URL", raising=False)

    assert select_pytorch_cuda_index("13.0", "12.1", machine="aarch64") == (
        "https://download.pytorch.org/whl/cu130",
        "CUDA 13.0",
    )
    assert select_pytorch_cuda_index("12.8", "9.0", machine="aarch64") == (
        "https://download.pytorch.org/whl/cu128",
        "CUDA 12.8",
    )
    assert select_pytorch_cuda_index("12.4", "8.9", machine="aarch64") == (
        "https://download.pytorch.org/whl/cu128",
        "CUDA 12.8",
    )
    assert select_pytorch_cuda_index(None, None, machine="arm64") == (
        "https://download.pytorch.org/whl/cu128",
        "CUDA 12.8",
    )
    assert select_pytorch_index(
        "nvidia",
        cuda_version="13.0",
        compute_capability="12.1",
        machine="aarch64",
    ) == ("https://download.pytorch.org/whl/cu130", "CUDA 13.0", False)

    x86_url, x86_label = select_pytorch_cuda_index("12.4", "8.6", machine="x86_64")
    assert x86_url == "https://download.pytorch.org/whl/cu124"
    assert x86_label == "CUDA 12.4"


def test_collect_nvidia_gpus_unified_memory_fallback_dgx_spark(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    handle = object()

    def _raise_not_supported(_handle: object) -> object:
        raise RuntimeError("Not Supported")

    fake_pynvml = SimpleNamespace(
        NVML_TEMPERATURE_GPU=0,
        nvmlInit=lambda: None,
        nvmlShutdown=lambda: None,
        nvmlSystemGetDriverVersion=lambda: b"580.65",
        nvmlSystemGetCudaDriverVersion_v2=lambda: 13000,
        nvmlDeviceGetCount=lambda: 1,
        nvmlDeviceGetHandleByIndex=lambda _idx: handle,
        nvmlDeviceGetName=lambda _handle: b"NVIDIA GB10",
        nvmlDeviceGetMemoryInfo=_raise_not_supported,
        nvmlDeviceGetUtilizationRates=lambda _handle: SimpleNamespace(gpu=12),
        nvmlDeviceGetTemperature=lambda _handle, _sensor: 48,
        nvmlDeviceGetPowerUsage=lambda _handle: 25000,
        nvmlDeviceGetCudaComputeCapability=lambda _handle: (12, 1),
    )
    monkeypatch.setitem(sys.modules, "pynvml", fake_pynvml)

    gib = 1024**3
    fake_vm = SimpleNamespace(
        total=128 * gib,
        available=110 * gib,
        used=18 * gib,
        percent=14.1,
    )
    monkeypatch.setattr(profiler.psutil, "virtual_memory", lambda: fake_vm)

    gpus, error = _collect_nvidia_gpus()
    assert error is None
    assert len(gpus) == 1

    gpu = gpus[0]
    assert gpu.vendor == "nvidia"
    assert gpu.name == "NVIDIA GB10"
    assert gpu.driver_version == "580.65"
    assert gpu.cuda_version == "13.0"
    assert gpu.compute_capability == "12.1"
    assert gpu.supports_bf16 is True
    assert gpu.supports_fp8 is True
    assert gpu.vram_total_mb == 128 * 1024
    assert gpu.vram_free_mb == 110 * 1024
    assert gpu.vram_used_mb == 18 * 1024
    assert gpu.utilization_pct == 12
    assert gpu.temperature_c == 48
    assert gpu.power_watts == 25.0
    assert compute_vram_tier(gpus) == "24gb_plus"


def test_install_script_supports_x86_64_and_aarch64() -> None:
    install_sh = _REPO_ROOT / "scripts" / "install.sh"
    raw = install_sh.read_bytes()
    assert b"\r\n" not in raw

    text = raw.decode("utf-8")
    assert "uname -s" in text
    assert "Linux" in text
    assert "uname -m" in text
    assert "x86_64|amd64" in text
    assert "aarch64|arm64" in text
    assert "lora-studio-headless-linux-${ARCH}.tar.gz" in text
    assert "8188" not in text
    assert "8420" in text
    assert "LORA_STUDIO_PORT" in text


def test_headless_cli_default_port_and_env_overrides(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend import DEFAULT_HOST, DEFAULT_PORT, parse_cli_args

    monkeypatch.delenv("LORA_STUDIO_HOST", raising=False)
    monkeypatch.delenv("LORA_STUDIO_PORT", raising=False)

    defaults = parse_cli_args([])
    assert defaults.host == DEFAULT_HOST == "127.0.0.1"
    assert defaults.port == DEFAULT_PORT == 8420

    monkeypatch.setenv("LORA_STUDIO_HOST", "0.0.0.0")
    monkeypatch.setenv("LORA_STUDIO_PORT", "9123")
    from_env = parse_cli_args([])
    assert from_env.host == "0.0.0.0"
    assert from_env.port == 9123

    overridden = parse_cli_args(["--host", "127.0.0.1", "--port", "8421"])
    assert overridden.host == "127.0.0.1"
    assert overridden.port == 8421

    monkeypatch.setenv("LORA_STUDIO_PORT", "not-a-port")
    with pytest.raises(SystemExit) as bad_env:
        parse_cli_args([])
    assert bad_env.value.code == 2

    with pytest.raises(SystemExit) as bad_range:
        parse_cli_args(["--port", "70000"])
    assert bad_range.value.code == 2


def test_release_workflow_packages_headless_x86_64_and_aarch64() -> None:
    release_yml = _REPO_ROOT / ".github" / "workflows" / "release.yml"
    workflow = yaml.safe_load(release_yml.read_text(encoding="utf-8"))
    headless_job = workflow["jobs"]["build-headless"]
    steps_text = "\n".join(str(step.get("run", "")) for step in headless_job["steps"])

    assert "x86_64" in steps_text
    assert "aarch64" in steps_text
    assert "uv-${ARCH}-unknown-linux-gnu.tar.gz" in steps_text
    assert "lora-studio-headless-linux-x86_64.tar.gz" in steps_text
    assert "lora-studio-headless-linux-aarch64.tar.gz" in steps_text
    assert "scripts/install.sh" in steps_text
