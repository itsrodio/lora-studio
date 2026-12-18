"""Apple Silicon (macOS Metal / MPS) GPU detection via sysctl, system_profiler, and psutil."""

from __future__ import annotations

import json
import platform
import subprocess
import sys

import psutil

from backend.system.schemas import GpuInfo

_MACOS_BF16_MIN_MAJOR = 14


def _macos_supports_bf16(macos_version: str | None) -> bool:
    """Return True on macOS 14+ (Sonoma or newer) or when version cannot be determined."""
    if not macos_version:
        return True
    head = macos_version.strip().split(".", 1)[0]
    if head.isdigit():
        return int(head) >= _MACOS_BF16_MIN_MAJOR
    return True


def parse_apple_silicon_info(
    *,
    name: str,
    total_ram_mb: int,
    avail_ram_mb: int,
    macos_version: str | None = None,
    metal_family: str | None = None,
) -> GpuInfo:
    """Construct a GpuInfo entry representing Apple Silicon unified memory and Metal MPS."""
    ratio = 0.67 if total_ram_mb <= 10_240 else 0.75
    vram_total_mb = max(0, int(total_ram_mb * ratio))
    vram_free_mb = min(vram_total_mb, max(0, avail_ram_mb))
    vram_used_mb = max(0, vram_total_mb - vram_free_mb)

    driver_version = f"macOS {macos_version.strip()}" if macos_version else "macOS"
    arch_label = metal_family.strip() if metal_family else "arm64 · Metal MPS"

    return GpuInfo(
        index=0,
        vendor="apple",
        name=name.strip() or "Apple Silicon GPU",
        vram_total_mb=vram_total_mb,
        vram_used_mb=vram_used_mb,
        vram_free_mb=vram_free_mb,
        architecture=arch_label,
        supports_bf16=_macos_supports_bf16(macos_version),
        supports_fp8=False,
        driver_version=driver_version,
    )


def _query_sysctl_brand() -> str | None:
    try:
        res = subprocess.run(
            ["sysctl", "-n", "machdep.cpu.brand_string"],
            capture_output=True,
            text=True,
            timeout=2,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return None
    if res.returncode != 0:
        return None
    brand = res.stdout.strip()
    return brand or None


def _query_system_profiler_gpu() -> tuple[str | None, str | None]:
    try:
        res = subprocess.run(
            ["system_profiler", "SPDisplaysDataType", "-json"],
            capture_output=True,
            text=True,
            timeout=4,
            check=False,
        )
    except OSError, subprocess.SubprocessError:
        return None, None
    if res.returncode != 0 or not res.stdout.strip():
        return None, None

    try:
        data = json.loads(res.stdout)
    except json.JSONDecodeError:
        return None, None

    displays = data.get("SPDisplaysDataType")
    if not isinstance(displays, list) or not displays:
        return None, None

    first = displays[0]
    if not isinstance(first, dict):
        return None, None

    raw_name = first.get("_name") or first.get("sppci_model")
    name = str(raw_name).strip() if raw_name else None

    raw_metal = first.get("spdisplays_mtlgpufamilysupport")
    metal_label: str | None = None
    if raw_metal:
        cleaned = str(raw_metal).strip().removeprefix("spdisplays_")
        if cleaned.lower().startswith("metal"):
            suffix = cleaned[5:].strip()
            metal_label = f"Metal {suffix} · arm64" if suffix else "Metal · arm64"
        elif cleaned:
            metal_label = f"{cleaned} · arm64"
    return name, metal_label


def collect_apple_gpus(
    *,
    platform_name: str | None = None,
    machine: str | None = None,
) -> tuple[list[GpuInfo], str | None]:
    """Detect Apple Silicon unified-memory GPU on macOS ARM64 hosts."""
    plat = (platform_name if platform_name is not None else sys.platform).strip().lower()
    arch = (machine if machine is not None else platform.machine()).strip().lower()
    if plat != "darwin" or arch not in {"arm64", "aarch64"}:
        return [], "Apple Silicon not present"

    brand = _query_sysctl_brand()
    profiler_name, metal_family = _query_system_profiler_gpu()
    chip_name = brand or profiler_name or "Apple Silicon GPU"

    vm = psutil.virtual_memory()
    total_ram_mb = int(vm.total // (1024 * 1024))
    avail_ram_mb = int(vm.available // (1024 * 1024))
    macos_version = platform.mac_ver()[0] or None

    gpu = parse_apple_silicon_info(
        name=chip_name,
        total_ram_mb=total_ram_mb,
        avail_ram_mb=avail_ram_mb,
        macos_version=macos_version,
        metal_family=metal_family,
    )
    return [gpu], None


__all__ = ["collect_apple_gpus", "parse_apple_silicon_info"]
