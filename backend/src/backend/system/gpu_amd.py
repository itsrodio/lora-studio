from __future__ import annotations

import contextlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

from backend.system.gpu_amd_parsers import (
    finalize_amd_gpus,
    infer_amd_gpu_capabilities,
    kfd_gfx_version_to_arch,
    parse_amd_smi_output,
    parse_rocm_smi_output,
)
from backend.system.gpu_amd_windows import (
    collect_amd_gpus_windows,
    reset_windows_amd_telemetry_cache,
)
from backend.system.schemas import GpuInfo

_AMD_LOCK = threading.Lock()
_ROCM_VER_CACHE: tuple[float, str | None] | None = None
_AMD_STATIC_CACHE: tuple[float, Any] | None = None
_CACHE_TTL_SECONDS = 60.0

_SEMVER_RE = re.compile(r"(\d+\.\d+(?:\.\d+)?)")


def reset_amd_telemetry_cache() -> None:
    """Clear cached ROCm version and static GPU metadata (used in tests)."""
    global _ROCM_VER_CACHE, _AMD_STATIC_CACHE
    with _AMD_LOCK:
        _ROCM_VER_CACHE = None
        _AMD_STATIC_CACHE = None
    reset_windows_amd_telemetry_cache()


def _run_json_cli(args: list[str], timeout: float = 3.0) -> Any | None:
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=creationflags,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return None
    if proc.returncode != 0 or not proc.stdout.strip():
        return None
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError:
        return None


def detect_rocm_version() -> str | None:
    """Detect installed ROCm / HIP version without importing PyTorch."""
    global _ROCM_VER_CACHE
    now = time.monotonic()
    with _AMD_LOCK:
        if _ROCM_VER_CACHE is not None and (now - _ROCM_VER_CACHE[0]) < _CACHE_TTL_SECONDS:
            return _ROCM_VER_CACHE[1]

    version: str | None = None
    candidates: list[Path] = []
    rocm_env = os.environ.get("ROCM_PATH", "").strip()
    if rocm_env:
        candidates.append(Path(rocm_env))
    candidates.append(Path("/opt/rocm"))

    for base in candidates:
        for rel in (".info/version", ".info/version-dev"):
            ver_file = base / rel
            if ver_file.is_file():
                with contextlib.suppress(OSError):
                    m = _SEMVER_RE.search(ver_file.read_text(encoding="utf-8", errors="ignore"))
                    if m:
                        version = m.group(1)
                        break
        if version:
            break

    if version is None:
        hip_path = os.environ.get("HIP_PATH", "").strip()
        if hip_path:
            m = _SEMVER_RE.search(hip_path)
            if m:
                version = m.group(1)

    if version is None and sys.platform == "win32":
        prog_files = os.environ.get("PROGRAMFILES", r"C:\Program Files").strip()
        rocm_root = Path(prog_files) / "AMD" / "ROCm"
        if rocm_root.is_dir():
            best_tuple: tuple[int, ...] = ()
            best_ver: str | None = None
            with contextlib.suppress(OSError):
                for entry in rocm_root.iterdir():
                    if not entry.is_dir():
                        continue
                    m = _SEMVER_RE.search(entry.name)
                    if not m:
                        continue
                    ver_str = m.group(1)
                    ver_tuple = tuple(int(part) for part in ver_str.split("."))
                    if ver_tuple > best_tuple:
                        best_tuple = ver_tuple
                        best_ver = ver_str
            version = best_ver

    if version is None and shutil.which("amd-smi"):
        data = _run_json_cli(["amd-smi", "version", "--json"], timeout=2.5)
        if isinstance(data, list) and data and isinstance(data[0], dict):
            raw = data[0].get("rocm_version") or data[0].get("amd_smi_version")
            if raw:
                m = _SEMVER_RE.search(str(raw))
                if m:
                    version = m.group(1)
        elif isinstance(data, dict):
            raw = data.get("rocm_version")
            if raw:
                m = _SEMVER_RE.search(str(raw))
                if m:
                    version = m.group(1)

    with _AMD_LOCK:
        _ROCM_VER_CACHE = (now, version)
    return version


def _read_sysfs_int(path: Path) -> int | None:
    if not path.is_file():
        return None
    with contextlib.suppress(OSError, ValueError):
        return int(path.read_text(encoding="utf-8", errors="ignore").strip())
    return None


def _read_kfd_arches(kfd_root: Path) -> tuple[dict[int, str], list[str]]:
    by_render_minor: dict[int, str] = {}
    ordered_arches: list[str] = []
    if not kfd_root.is_dir():
        return by_render_minor, ordered_arches

    for node_dir in sorted(kfd_root.iterdir()):
        props_file = node_dir / "properties"
        if not props_file.is_file():
            continue
        props: dict[str, str] = {}
        with contextlib.suppress(OSError):
            for line in props_file.read_text(encoding="utf-8", errors="ignore").splitlines():
                parts = line.split(None, 1)
                if len(parts) == 2:
                    props[parts[0]] = parts[1].strip()
        arch = kfd_gfx_version_to_arch(props.get("gfx_target_version", "0"))
        if not arch:
            continue
        ordered_arches.append(arch)
        with contextlib.suppress(ValueError):
            minor = int(props.get("drm_render_minor", "0"))
            if minor > 0:
                by_render_minor[minor] = arch
    return by_render_minor, ordered_arches


def collect_amd_gpus_sysfs(
    drm_root: Path = Path("/sys/class/drm"),
    kfd_root: Path = Path("/sys/class/kfd/kfd/topology/nodes"),
    rocm_version: str | None = None,
) -> list[GpuInfo]:
    """Collect AMD GPU telemetry from Linux sysfs (`/sys/class/drm` and KFD topology)."""
    if not drm_root.is_dir():
        return []

    by_minor, fallback_arches = _read_kfd_arches(kfd_root)
    driver_ver: str | None = None
    mod_ver = Path("/sys/module/amdgpu/version")
    if mod_ver.is_file():
        with contextlib.suppress(OSError):
            driver_ver = mod_ver.read_text(encoding="utf-8", errors="ignore").strip() or None
    if not driver_ver and sys.platform.startswith("linux"):
        driver_ver = platform.release() or None

    gpus: list[GpuInfo] = []
    amd_seen = 0
    for card_dir in sorted(drm_root.glob("card[0-9]*")):
        if not re.fullmatch(r"card\d+", card_dir.name):
            continue
        dev_dir = card_dir / "device"
        vendor_file = dev_dir / "vendor"
        if not vendor_file.is_file():
            continue
        with contextlib.suppress(OSError):
            if vendor_file.read_text(encoding="utf-8", errors="ignore").strip().lower() != "0x1002":
                continue

        vram_total_b = _read_sysfs_int(dev_dir / "mem_info_vram_total")
        if not vram_total_b or vram_total_b <= 0:
            continue
        vram_used_b = _read_sysfs_int(dev_dir / "mem_info_vram_used") or 0

        name = "AMD Radeon GPU"
        prod_file = dev_dir / "product_name"
        if prod_file.is_file():
            with contextlib.suppress(OSError):
                raw_prod = prod_file.read_text(encoding="utf-8", errors="ignore").strip()
                if raw_prod:
                    name = raw_prod

        util_pct = _read_sysfs_int(dev_dir / "gpu_busy_percent")
        temp_c: int | None = None
        power_watts: float | None = None
        hwmon_root = dev_dir / "hwmon"
        if hwmon_root.is_dir():
            for hwmon in sorted(hwmon_root.glob("hwmon*")):
                t_milli = _read_sysfs_int(hwmon / "temp1_input")
                if t_milli is not None and temp_c is None:
                    temp_c = int(round(t_milli / 1000.0))
                p_micro = _read_sysfs_int(hwmon / "power1_average") or _read_sysfs_int(
                    hwmon / "power1_input"
                )
                if p_micro is not None and power_watts is None:
                    power_watts = round(p_micro / 1_000_000.0, 1)

        raw_arch: str | None = None
        drm_sub = dev_dir / "drm"
        if drm_sub.is_dir():
            for render in sorted(drm_sub.glob("renderD*")):
                with contextlib.suppress(ValueError):
                    minor = int(render.name.removeprefix("renderD"))
                    if minor in by_minor:
                        raw_arch = by_minor[minor]
                        break
        if raw_arch is None and amd_seen < len(fallback_arches):
            raw_arch = fallback_arches[amd_seen]
        amd_seen += 1

        supports_bf16, supports_fp8, norm_arch = infer_amd_gpu_capabilities(name, raw_arch)
        total_mb = int(vram_total_b // (1024 * 1024))
        used_mb = int(max(0, vram_used_b) // (1024 * 1024))
        gpus.append(
            GpuInfo(
                index=len(gpus),
                vendor="amd",
                name=name,
                vram_total_mb=total_mb,
                vram_used_mb=used_mb,
                vram_free_mb=max(0, total_mb - used_mb),
                utilization_pct=util_pct,
                temperature_c=temp_c,
                power_watts=power_watts,
                rocm_version=rocm_version,
                architecture=norm_arch,
                supports_bf16=supports_bf16,
                supports_fp8=supports_fp8,
                driver_version=driver_ver,
            )
        )
    return finalize_amd_gpus(gpus)


def collect_amd_gpus_windows_registry() -> list[GpuInfo]:
    """Detect discrete AMD GPUs (>=4 GB VRAM) on Windows via display adapter registry."""
    if sys.platform != "win32":
        return []
    import winreg

    class_path = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
    rocm_ver = detect_rocm_version()
    gpus: list[GpuInfo] = []
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, class_path) as base_key:
            sub_count = winreg.QueryInfoKey(base_key)[0]
            for idx in range(sub_count):
                sub_name = winreg.EnumKey(base_key, idx)
                if not sub_name.isdigit():
                    continue
                with contextlib.suppress(OSError), winreg.OpenKey(base_key, sub_name) as sub:
                    provider = ""
                    desc = ""
                    driver_ver = None
                    with contextlib.suppress(OSError):
                        provider = str(winreg.QueryValueEx(sub, "ProviderName")[0])
                    with contextlib.suppress(OSError):
                        desc = str(winreg.QueryValueEx(sub, "DriverDesc")[0])
                    with contextlib.suppress(OSError):
                        driver_ver = str(winreg.QueryValueEx(sub, "DriverVersion")[0]).strip()

                    hay = f"{provider} {desc}".lower()
                    if not any(tok in hay for tok in ("amd", "advanced micro devices", "radeon")):
                        continue

                    vram_bytes = 0
                    for val_name in (
                        "HardwareInformation.qwMemorySize",
                        "HardwareInformation.MemorySize",
                    ):
                        with contextlib.suppress(OSError):
                            raw_mem, _ = winreg.QueryValueEx(sub, val_name)
                            if isinstance(raw_mem, int):
                                vram_bytes = raw_mem
                            elif isinstance(raw_mem, (bytes, bytearray)) and len(raw_mem) <= 8:
                                vram_bytes = int.from_bytes(raw_mem, "little")
                            if vram_bytes > 0:
                                break

                    vram_mb = int(vram_bytes // (1024 * 1024))
                    if vram_mb < 4096:
                        continue

                    name = desc.strip() or "AMD Radeon GPU"
                    bf16, fp8, arch = infer_amd_gpu_capabilities(name)
                    gpus.append(
                        GpuInfo(
                            index=len(gpus),
                            vendor="amd",
                            name=name,
                            vram_total_mb=vram_mb,
                            vram_used_mb=0,
                            vram_free_mb=vram_mb,
                            rocm_version=rocm_ver,
                            architecture=arch,
                            supports_bf16=bf16,
                            supports_fp8=fp8,
                            driver_version=driver_ver or None,
                        )
                    )
    except OSError:
        return []

    gpus.sort(key=lambda g: g.vram_total_mb, reverse=True)
    return [g.model_copy(update={"index": i}) for i, g in enumerate(gpus)]


def collect_amd_gpus() -> tuple[list[GpuInfo], str | None]:
    """Collect AMD GPU telemetry via amd-smi, rocm-smi, Linux sysfs, or Windows registry."""
    global _AMD_STATIC_CACHE
    rocm_ver = detect_rocm_version()

    if shutil.which("amd-smi"):
        now = time.monotonic()
        with _AMD_LOCK:
            static_cached = (
                _AMD_STATIC_CACHE[1]
                if _AMD_STATIC_CACHE is not None
                and (now - _AMD_STATIC_CACHE[0]) < _CACHE_TTL_SECONDS
                else None
            )
        if static_cached is None:
            static_cached = _run_json_cli(["amd-smi", "static", "--json"], timeout=3.0)
            if static_cached is not None:
                with _AMD_LOCK:
                    _AMD_STATIC_CACHE = (now, static_cached)
        metric_json = _run_json_cli(["amd-smi", "metric", "--json"], timeout=3.0)
        if static_cached is not None or metric_json is not None:
            gpus = parse_amd_smi_output(static_cached, metric_json, rocm_version=rocm_ver)
            if gpus:
                return gpus, None

    if shutil.which("rocm-smi"):
        rocm_json = _run_json_cli(
            [
                "rocm-smi",
                "--showproductname",
                "--showdriverversion",
                "--showmeminfo",
                "vram",
                "--showuse",
                "--showtemp",
                "--showpower",
                "--json",
            ],
            timeout=3.0,
        )
        if rocm_json is not None:
            gpus = parse_rocm_smi_output(rocm_json, rocm_version=rocm_ver)
            if gpus:
                return gpus, None

    if sys.platform.startswith("linux"):
        gpus = collect_amd_gpus_sysfs(rocm_version=rocm_ver)
        if gpus:
            return gpus, None

    if sys.platform == "win32":
        gpus = collect_amd_gpus_windows(rocm_version=rocm_ver)
        if gpus:
            return gpus, None

    return [], "No AMD ROCm GPU detected"


def apply_rocm_runtime_env(env: dict[str, str], *, is_amd_rocm: bool) -> dict[str, str]:
    """Set safe AMD ROCm defaults for PyTorch SDPA/AOTriton without overriding user env."""
    if is_amd_rocm:
        env.setdefault("TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL", "1")
    return env


__all__ = [
    "apply_rocm_runtime_env",
    "collect_amd_gpus",
    "collect_amd_gpus_sysfs",
    "collect_amd_gpus_windows_registry",
    "detect_rocm_version",
    "infer_amd_gpu_capabilities",
    "kfd_gfx_version_to_arch",
    "parse_amd_smi_output",
    "parse_rocm_smi_output",
    "reset_amd_telemetry_cache",
]
