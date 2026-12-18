"""Isolated uv installer for the Apple Silicon mflux training engine."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

from backend.config import get_mflux_dir, get_mflux_python, get_mflux_venv_dir
from backend.runners.engine_installer.steps import _EngineInstallCancelledError
from backend.runners.mflux.inspection import inspect_mflux_engine
from backend.system.ml_runtime import format_exception, resolve_python_312_arg

if TYPE_CHECKING:
    from backend.runners.engine_installer.manager import TrainingEngineManager


def run_mflux_install_steps(
    manager: TrainingEngineManager,
    loop: asyncio.AbstractEventLoop,
    update: bool = False,
) -> None:
    """Provision engines/mflux/.venv with Python 3.12 and mflux (Apple MLX FLUX trainer)."""
    from backend.runners import engine_installer as _pkg
    from backend.system.profiler import invalidate_environment_cache

    try:
        uv_bin = _pkg.find_uv()
        if not uv_bin:
            raise RuntimeError(
                "`uv` binary was not found on PATH. Install uv (https://docs.astral.sh/uv/) "
                "and restart LoRA Studio."
            )

        engine_dir = get_mflux_dir()
        engine_dir.mkdir(parents=True, exist_ok=True)
        venv_dir = get_mflux_venv_dir(engine_dir)
        py_path = get_mflux_python(engine_dir)

        if py_path is None:
            python_arg = resolve_python_312_arg()
            manager._run_cmd(
                loop,
                [uv_bin, "venv", str(venv_dir), "--python", python_arg],
                stage="creating_venv",
                step_msg="Creating isolated Python 3.12 env (engines/mflux/.venv)...",
                start_pct=15,
                end_pct=35,
            )
            py_path = get_mflux_python(engine_dir)
            if py_path is None:
                raise RuntimeError(f"Failed to locate Python executable inside {venv_dir}")

        install_cmd = [uv_bin, "pip", "install", "--python", str(py_path)]
        if update:
            install_cmd.append("--upgrade")
        install_cmd.extend(["mflux", "safetensors"])

        manager._run_cmd(
            loop,
            install_cmd,
            stage="installing_deps",
            step_msg="Installing mflux & Apple MLX training dependencies...",
            start_pct=35,
            end_pct=92,
            cwd=engine_dir,
        )

        manager._update_status(
            loop,
            stage="verifying",
            progress=95,
            message="Verifying mflux environment...",
        )
        invalidate_environment_cache()
        health = inspect_mflux_engine()
        if not health.ready:
            missing_str = ", ".join(health.missing_packages) or "mflux"
            raise RuntimeError(
                f"mflux install finished, but core packages are missing: {missing_str}"
            )

        snap = manager._update_status(
            loop,
            status="ready",
            stage="ready",
            progress=100,
            message="mflux (Apple MLX) training engine is installed and ready!",
        )
        manager._emit(loop, {"type": "done", "status": snap, "health": health.model_dump()})
    except _EngineInstallCancelledError as exc:
        invalidate_environment_cache()
        msg = str(exc) or "mflux installation cancelled."
        manager._append_log(loop, f"[Cancelled] {msg}")
        snap = manager._update_status(
            loop, status="failed", stage="cancelled", message=msg, error="Cancelled"
        )
        manager._emit(loop, {"type": "error", "status": snap})
    except Exception as exc:
        invalidate_environment_cache()
        err = format_exception(exc)
        manager._append_log(loop, f"[Error] {err}")
        snap = manager._update_status(loop, status="failed", stage="failed", message=err, error=err)
        manager._emit(loop, {"type": "error", "status": snap})
    finally:
        with manager._state.lock:
            manager._state.process = None
            manager._state.thread = None


__all__ = ["run_mflux_install_steps"]
