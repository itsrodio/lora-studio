"""Inspection helpers for the isolated Apple Silicon mflux training engine."""

from __future__ import annotations

import contextlib
from pathlib import Path

from backend.config import (
    get_mflux_dir,
    get_mflux_generate_bin,
    get_mflux_python,
    get_mflux_train_bin,
    get_mflux_venv_dir,
)
from backend.path_safety import resolve_local_user_path
from backend.runners.engine_installer.inspection import _scan_venv_packages
from backend.runners.schemas import TrainingEngineHealth

_CORE_MFLUX_PACKAGES: tuple[str, ...] = ("mflux", "mlx", "safetensors")


def _resolve_mflux_dir(custom_path: str | None = None) -> Path:
    if custom_path and custom_path.strip():
        with contextlib.suppress(ValueError):
            candidate = resolve_local_user_path(custom_path)
            if candidate.is_dir():
                return candidate
    return get_mflux_dir()


def inspect_mflux_engine(custom_path: str | None = None) -> TrainingEngineHealth:
    """Inspect isolated engines/mflux/.venv installation & package readiness."""
    from backend.runners import engine_installer as _pkg

    uv_available = _pkg.find_uv() is not None
    engine_dir = _resolve_mflux_dir(custom_path)
    venv_dir = get_mflux_venv_dir(engine_dir)
    py_path = get_mflux_python(engine_dir)
    train_bin = get_mflux_train_bin(engine_dir)

    if py_path is None or not venv_dir.is_dir():
        return TrainingEngineHealth(
            engine="mflux",
            installed=False,
            ready=False,
            is_managed=engine_dir.resolve() == get_mflux_dir().resolve(),
            engine_path=str(engine_dir),
            uv_available=uv_available,
            missing_packages=list(_CORE_MFLUX_PACKAGES),
        )

    packages = _scan_venv_packages(venv_dir)
    missing = [pkg for pkg in _CORE_MFLUX_PACKAGES if pkg not in packages]
    mflux_version = packages.get("mflux")
    installed = "mflux" in packages or train_bin is not None
    ready = len(missing) == 0 and (train_bin is not None or "mflux" in packages)

    return TrainingEngineHealth(
        engine="mflux",
        installed=installed,
        ready=ready,
        is_managed=engine_dir.resolve() == get_mflux_dir().resolve(),
        engine_path=str(engine_dir),
        python_path=str(py_path),
        uses_dedicated_venv=True,
        uv_available=uv_available,
        mflux_version=mflux_version,
        missing_packages=missing,
    )


def resolve_mflux_launch_cmd(custom_path: str | None = None) -> list[str] | None:
    """Return the argv prefix to launch mflux-train inside engines/mflux/.venv."""
    engine_dir = _resolve_mflux_dir(custom_path)
    train_bin = get_mflux_train_bin(engine_dir)
    if train_bin is not None:
        return [str(train_bin)]
    py_path = get_mflux_python(engine_dir)
    if py_path is not None:
        return [str(py_path), "-m", "mflux.train"]
    return None


def resolve_mflux_generate_cmd(custom_path: str | None = None) -> list[str] | None:
    """Return the argv prefix to launch mflux-generate inside engines/mflux/.venv."""
    engine_dir = _resolve_mflux_dir(custom_path)
    gen_bin = get_mflux_generate_bin(engine_dir)
    if gen_bin is not None:
        return [str(gen_bin)]
    py_path = get_mflux_python(engine_dir)
    if py_path is not None:
        return [str(py_path), "-m", "mflux.generate"]
    return None


__all__ = [
    "inspect_mflux_engine",
    "resolve_mflux_generate_cmd",
    "resolve_mflux_launch_cmd",
]
