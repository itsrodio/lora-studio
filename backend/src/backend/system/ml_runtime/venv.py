from __future__ import annotations

import os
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
            "transformers_installed": False,
            "bitsandbytes_installed": False,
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
    if torch_installed:
        for dist_info in site_packages.glob("torch-*.dist-info"):
            meta = dist_info / "METADATA"
            if meta.is_file():
                for line in meta.read_text(encoding="utf-8", errors="ignore").splitlines():
                    if line.startswith("Version:"):
                        torch_version = line.split(":", 1)[1].strip()
                        torch_cuda, torch_rocm = detect_torch_accelerator(torch_version)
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
        "transformers_installed": _has_pkg("transformers"),
        "bitsandbytes_installed": _has_pkg("bitsandbytes"),
        "spandrel_installed": _has_pkg("spandrel"),
        "onnxruntime_installed": _has_pkg("onnxruntime"),
    }


def find_uv() -> str | None:
    env_uv = os.environ.get("LORA_STUDIO_UV_BIN", "").strip()
    if env_uv and Path(env_uv).is_file():
        return env_uv
    found = shutil.which("uv")
    if found:
        return found
    bin_name = "uv.exe" if sys.platform == "win32" else "uv"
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
