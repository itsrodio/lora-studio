from __future__ import annotations

import os
import platform
import shutil
import sys
from pathlib import Path
from typing import Any

from backend.config import get_ml_python, get_ml_venv_dir

_PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"


def format_exception(exc: Exception) -> str:
    msg = str(exc).strip()
    return f"{type(exc).__name__}: {msg}" if msg else type(exc).__name__


def detect_torch_accelerator(torch_version: str | None) -> tuple[bool, bool]:
    """Return ``(has_cuda, has_rocm)`` from a PyTorch wheel version string."""
    lower = (torch_version or "").lower()
    return ("+cu" in lower, "+rocm" in lower)


def detect_torch_mps(
    torch_version: str | None,
    *,
    platform_name: str | None = None,
    machine: str | None = None,
) -> bool:
    """Return True when PyTorch is installed on Apple Silicon macOS without a +cpu suffix."""
    if not torch_version:
        return False
    if "+cpu" in torch_version.lower():
        return False
    plat = (platform_name if platform_name is not None else sys.platform).strip().lower()
    arch = (machine if machine is not None else platform.machine()).strip().lower()
    return plat == "darwin" and arch in {"arm64", "aarch64"}


def inspect_ml_venv() -> dict[str, Any]:
    """Quickly inspect packages installed in the isolated ml-venv without importing torch."""
    py = get_ml_python()
    if py is None:
        return {
            "installed": False,
            "python_path": None,
            "torch_installed": False,
            "torch_version": None,
            "torch_cuda_available": False,
            "torch_rocm_available": False,
            "torch_mps_available": False,
            "transformers_installed": False,
            "bitsandbytes_installed": False,
            "mlx_vlm_installed": False,
            "spandrel_installed": False,
            "onnxruntime_installed": False,
        }

    venv_dir = get_ml_venv_dir()
    site_packages = (
        venv_dir / "Lib" / "site-packages"
        if sys.platform == "win32"
        else next(venv_dir.glob("lib/python*/site-packages"), venv_dir / "lib")
    )

    def _has_pkg(name: str) -> bool:
        return (site_packages / name).exists() or any(site_packages.glob(f"{name}-*.dist-info"))

    torch_installed = _has_pkg("torch")
    torch_version: str | None = None
    torch_cuda = False
    torch_rocm = False
    torch_mps = False
    if torch_installed:
        for dist_info in site_packages.glob("torch-*.dist-info"):
            meta = dist_info / "METADATA"
            if meta.is_file():
                for line in meta.read_text(encoding="utf-8", errors="ignore").splitlines():
                    if line.startswith("Version:"):
                        torch_version = line.split(":", 1)[1].strip()
                        torch_cuda, torch_rocm = detect_torch_accelerator(torch_version)
                        torch_mps = detect_torch_mps(torch_version)
                        break
            if torch_version:
                break

    return {
        "installed": True,
        "python_path": str(py),
        "torch_installed": torch_installed,
        "torch_version": torch_version,
        "torch_cuda_available": torch_cuda,
        "torch_rocm_available": torch_rocm,
        "torch_mps_available": torch_mps,
        "transformers_installed": _has_pkg("transformers"),
        "bitsandbytes_installed": _has_pkg("bitsandbytes"),
        "mlx_vlm_installed": _has_pkg("mlx_vlm") or _has_pkg("mlx-vlm"),
        "spandrel_installed": _has_pkg("spandrel"),
        "onnxruntime_installed": _has_pkg("onnxruntime"),
    }


def find_uv() -> str | None:
    env_uv = os.environ.get("LORA_STUDIO_UV_BIN", "").strip()
    if env_uv and Path(env_uv).is_file():
        return env_uv
    bin_name = "uv.exe" if sys.platform == "win32" else "uv"
    install_dir = os.environ.get("LORA_STUDIO_INSTALL_DIR", "").strip()
    if install_dir:
        base = Path(install_dir).expanduser()
        for candidate in (
            base / "current" / "bin" / bin_name,
            base / "bin" / bin_name,
        ):
            if candidate.is_file():
                return str(candidate)
    found = shutil.which("uv")
    if found:
        return found
    for candidate in [
        Path.home() / ".local" / "bin" / bin_name,
        Path.home() / ".cargo" / "bin" / bin_name,
    ]:
        if candidate.is_file():
            return str(candidate)
    return None


_find_uv = find_uv


def resolve_python_312_arg() -> str:
    """Resolve a concrete Python 3.12 interpreter path when available.

    On Windows, launching the app elevated (e.g. from the MSI installer) causes
    `uv` to fail with `os error 448` (untrusted mount point) when inspecting
    user-owned junctions like `cpython-3.12-windows-x86_64-none` inside
    `%APPDATA%\\uv\\python`. Passing the concrete `cpython-3.12.x` directory
    directly bypasses the junction.
    """
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            uv_py_dir = Path(appdata) / "uv" / "python"
            if uv_py_dir.is_dir():
                for entry in sorted(uv_py_dir.glob("cpython-3.12.*"), reverse=True):
                    if entry.is_symlink() or (
                        hasattr(entry, "is_junction") and entry.is_junction()
                    ):
                        continue
                    candidate = entry / "python.exe"
                    if candidate.is_file():
                        return str(candidate)
    return "3.12"


_resolve_python_312_arg = resolve_python_312_arg
