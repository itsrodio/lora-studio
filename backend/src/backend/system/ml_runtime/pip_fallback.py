from __future__ import annotations

import re
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path

_UV_VERSION_RE = re.compile(r"\buv\s+(\d+)\.(\d+)\.(\d+)")
_AMD_ROCM_SDK_INDEX_HOSTS: tuple[str, ...] = ("rocm.nightlies.amd.com", "repo.amd.com/rocm")
_UV_STRICT_ENTRY_POINT_MIN_VERSION = (0, 14, 0)
_UV_ENTRY_POINT_ERROR_TOKEN = "invalid entry point name in"

_PIP_BASE_FLAGS: tuple[str, ...] = (
    "--no-input",
    "--disable-pip-version-check",
    "--progress-bar",
    "off",
)


def is_uv_invalid_entry_point_error(exc: BaseException) -> bool:
    """Return True when uv rejected a wheel due to a strict entry-point name check."""
    return _UV_ENTRY_POINT_ERROR_TOKEN in str(exc).lower()


def parse_uv_version(raw: str | None) -> tuple[int, int, int] | None:
    """Parse ``uv X.Y.Z`` from ``uv --version`` output."""
    if not raw:
        return None
    match = _UV_VERSION_RE.search(raw)
    if not match:
        return None
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def detect_uv_version(uv_bin: str) -> tuple[int, int, int] | None:
    """Best-effort detection of the installed ``uv`` version."""
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        res = subprocess.run(
            [uv_bin, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=5,
            check=False,
            creationflags=creationflags,
        )
    except OSError, subprocess.SubprocessError:
        return None
    if res.returncode != 0:
        return None
    return parse_uv_version(res.stdout or res.stderr)


def should_prefer_pip_for_torch_install(uv_bin: str, torch_index: str | None) -> bool:
    """Avoid downloading multi-GB AMD ROCm wheels twice on uv >= 0.14.0.

    Starting with uv 0.14.0, wheels whose ``[console_scripts]`` contain ``+``
    (such as ``amdclang++`` in ``rocm-sdk-core``) are rejected outright.
    """
    if not torch_index:
        return False
    lower_index = torch_index.lower()
    if not any(host in lower_index for host in _AMD_ROCM_SDK_INDEX_HOSTS):
        return False
    version = detect_uv_version(uv_bin)
    return version is not None and version >= _UV_STRICT_ENTRY_POINT_MIN_VERSION


def venv_has_pip(venv_dir: Path) -> bool:
    """Check whether ``pip`` is installed inside ``venv_dir`` without spawning Python."""
    site_packages = (
        venv_dir / "Lib" / "site-packages"
        if sys.platform == "win32"
        else next(venv_dir.glob("lib/python*/site-packages"), None)
    )
    if site_packages is None or not site_packages.is_dir():
        return False
    return (site_packages / "pip").is_dir() or any(site_packages.glob("pip-*.dist-info"))


def build_pip_bootstrap_cmd(uv_bin: str, py_path: Path) -> list[str]:
    """Build the command to bootstrap ``pip`` into a uv-created virtualenv."""
    return [uv_bin, "pip", "install", "--python", str(py_path), "pip"]


def build_pip_torch_install_cmd(
    py_path: Path,
    packages: Sequence[str],
    *,
    torch_index: str | None = None,
    allow_prerelease: bool = False,
) -> list[str]:
    """Build a ``python -m pip install`` command for PyTorch wheels."""
    cmd = [str(py_path), "-m", "pip", "install", *_PIP_BASE_FLAGS]
    if torch_index:
        cmd.extend(["--index-url", torch_index])
        if allow_prerelease:
            cmd.append("--pre")
    cmd.extend(packages)
    return cmd


def build_pip_deps_install_cmd(
    py_path: Path,
    *,
    packages: Sequence[str] = (),
    requirements_file: Path | None = None,
    torch_index: str | None = None,
    constraints_file: Path | None = None,
) -> list[str]:
    """Build a ``python -m pip install`` command for secondary dependencies.

    ``--pre`` is intentionally omitted so stable PyPI dependencies are not
    upgraded to alphas; explicit pins in ``constraints_file`` still satisfy
    pre-release PyTorch and ROCm SDK wheels.
    """
    cmd = [str(py_path), "-m", "pip", "install", *_PIP_BASE_FLAGS]
    if torch_index:
        cmd.extend(["--extra-index-url", torch_index])
    if constraints_file is not None:
        cmd.extend(["--constraint", str(constraints_file)])
    if requirements_file is not None:
        cmd.extend(["-r", str(requirements_file)])
    cmd.extend(packages)
    return cmd
