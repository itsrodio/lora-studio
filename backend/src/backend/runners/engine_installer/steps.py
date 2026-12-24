from __future__ import annotations

import asyncio
import contextlib
import os
import shutil
from pathlib import Path
from typing import TYPE_CHECKING

from backend.config import (
    get_ai_toolkit_dir,
    get_ai_toolkit_python,
    get_ai_toolkit_venv_dir,
    get_engines_dir,
)
from backend.runners.engine_installer.inspection import (
    _DEFAULT_AI_TOOLKIT_REPO,
    inspect_ai_toolkit_engine,
    select_pytorch_index,
    write_torch_constraints_file,
)
from backend.system.ml_runtime import format_exception, resolve_python_312_arg
from backend.system.ml_runtime.pip_fallback import (
    build_pip_bootstrap_cmd,
    build_pip_deps_install_cmd,
    build_pip_torch_install_cmd,
    is_uv_invalid_entry_point_error,
    should_prefer_pip_for_torch_install,
    venv_has_pip,
)
from backend.system.schemas import GpuVendor

if TYPE_CHECKING:
    from backend.runners.engine_installer.manager import TrainingEngineManager


class _EngineInstallCancelledError(RuntimeError):
    pass


def _ensure_venv_pip(
    manager: TrainingEngineManager,
    loop: asyncio.AbstractEventLoop,
    uv_bin: str,
    venv_dir: Path,
    py_path: Path,
    *,
    stage: str,
    start_pct: int,
    end_pct: int,
) -> None:
    if venv_has_pip(venv_dir):
        return
    manager._run_cmd(
        loop,
        build_pip_bootstrap_cmd(uv_bin, py_path),
        stage=stage,
        step_msg="Bootstrapping pip inside ai-toolkit environment...",
        start_pct=start_pct,
        end_pct=end_pct,
    )


def run_engine_install_steps(
    manager: TrainingEngineManager,
    loop: asyncio.AbstractEventLoop,
    gpu_vendor: GpuVendor,
    cuda_version: str | None,
    compute_capability: str | None,
    rocm_version: str | None,
    gpu_architecture: str | None,
    update: bool,
) -> None:
    """Execute clone/update, isolated venv creation, PyTorch & deps install, and verification."""
    from backend.runners import engine_installer as _pkg
    from backend.system.profiler import invalidate_environment_cache

    try:
        uv_bin = _pkg.find_uv()
        if not uv_bin:
            raise RuntimeError(
                "`uv` binary was not found on PATH. Install uv (https://docs.astral.sh/uv/) "
                "and restart LoRA Studio."
            )

        git_bin = _pkg.find_git()
        target_dir = get_ai_toolkit_dir()
        has_checkout = (target_dir / "run.py").is_file()
        is_git_repo = (target_dir / ".git").exists()

        if (not has_checkout or (update and is_git_repo)) and not git_bin:
            raise RuntimeError(
                "`git` was not found on PATH. Install Git (https://git-scm.com/downloads) "
                "and restart LoRA Studio."
            )

        repo_url = (
            os.environ.get("LORA_STUDIO_AI_TOOLKIT_REPO", "").strip() or _DEFAULT_AI_TOOLKIT_REPO
        )

        # 1. Clone or update ostris/ai-toolkit
        if not has_checkout:
            if target_dir.exists():
                engines_root = get_engines_dir().resolve()
                resolved_target = target_dir.resolve()
                if resolved_target.is_relative_to(engines_root) and resolved_target != engines_root:
                    shutil.rmtree(resolved_target, ignore_errors=True)
            assert git_bin is not None
            manager._run_cmd(
                loop,
                [
                    git_bin,
                    "clone",
                    "--depth",
                    "1",
                    "--recurse-submodules",
                    repo_url,
                    str(target_dir),
                ],
                stage="cloning",
                step_msg="Cloning ostris/ai-toolkit repository...",
                start_pct=5,
                end_pct=20,
            )
        elif update and is_git_repo:
            assert git_bin is not None
            manager._run_cmd(
                loop,
                [git_bin, "-C", str(target_dir), "pull", "--ff-only"],
                stage="cloning",
                step_msg="Updating ostris/ai-toolkit repository...",
                start_pct=5,
                end_pct=15,
            )
            manager._run_cmd(
                loop,
                [
                    git_bin,
                    "-C",
                    str(target_dir),
                    "submodule",
                    "update",
                    "--init",
                    "--recursive",
                ],
                stage="cloning",
                step_msg="Updating ai-toolkit submodules...",
                start_pct=15,
                end_pct=20,
            )
        else:
            manager._append_log(
                loop, f"[LoRA Studio] Reusing existing ai-toolkit checkout at {target_dir}"
            )
            manager._update_status(
                loop,
                stage="cloning",
                progress=20,
                message="Detected existing ai-toolkit checkout.",
            )

        # 2. Create dedicated Python 3.12 virtualenv inside engines/ai-toolkit/.venv
        venv_dir = get_ai_toolkit_venv_dir(target_dir)
        py_path = get_ai_toolkit_python(target_dir)
        if py_path is None:
            python_arg = resolve_python_312_arg()
            manager._run_cmd(
                loop,
                [uv_bin, "venv", str(venv_dir), "--python", python_arg],
                stage="creating_venv",
                step_msg="Creating isolated Python 3.12 env (engines/ai-toolkit/.venv)...",
                start_pct=20,
                end_pct=30,
            )
            py_path = get_ai_toolkit_python(target_dir)
            if py_path is None:
                raise RuntimeError(f"Failed to locate Python executable inside {venv_dir}")

        # 3. Install PyTorch (CUDA/ROCm wheel matching detected GPU, else CPU)
        torch_index, torch_label, allow_prerelease = select_pytorch_index(
            gpu_vendor,
            cuda_version=cuda_version,
            compute_capability=compute_capability,
            rocm_version=rocm_version,
            gpu_architecture=gpu_architecture,
        )
        torch_pkgs = ("torch", "torchvision", "torchaudio")
        torch_cmd = [
            uv_bin,
            "pip",
            "install",
            "--python",
            str(py_path),
            *torch_pkgs,
        ]
        if torch_index:
            torch_cmd.extend(["--index-url", torch_index])
            if allow_prerelease:
                torch_cmd.append("--prerelease=allow")

        pip_torch_cmd = build_pip_torch_install_cmd(
            py_path,
            torch_pkgs,
            torch_index=torch_index,
            allow_prerelease=allow_prerelease,
        )
        if should_prefer_pip_for_torch_install(uv_bin, torch_index):
            manager._append_log(
                loop,
                "[LoRA Studio] Using pip for PyTorch ROCm wheels "
                "(uv >= 0.14 rejects rocm-sdk-core entry point 'amdclang++').",
            )
            _ensure_venv_pip(
                manager,
                loop,
                uv_bin,
                venv_dir,
                py_path,
                stage="installing_torch",
                start_pct=30,
                end_pct=34,
            )
            manager._run_cmd(
                loop,
                pip_torch_cmd,
                stage="installing_torch",
                step_msg=f"Installing PyTorch ({torch_label}) via pip...",
                start_pct=34,
                end_pct=60,
            )
        else:
            try:
                manager._run_cmd(
                    loop,
                    torch_cmd,
                    stage="installing_torch",
                    step_msg=f"Installing PyTorch ({torch_label})...",
                    start_pct=30,
                    end_pct=60,
                )
            except _EngineInstallCancelledError:
                raise
            except RuntimeError as exc:
                if not is_uv_invalid_entry_point_error(exc):
                    raise
                manager._append_log(
                    loop,
                    "[LoRA Studio] uv rejected a wheel entry point name; "
                    "retrying PyTorch install with pip...",
                )
                _ensure_venv_pip(
                    manager,
                    loop,
                    uv_bin,
                    venv_dir,
                    py_path,
                    stage="installing_torch",
                    start_pct=34,
                    end_pct=38,
                )
                manager._run_cmd(
                    loop,
                    pip_torch_cmd,
                    stage="installing_torch",
                    step_msg=f"Installing PyTorch ({torch_label}) via pip fallback...",
                    start_pct=38,
                    end_pct=60,
                )

        # 4. Install ostris/ai-toolkit requirements.txt
        req_file = target_dir / "requirements.txt"
        if not req_file.is_file():
            raise RuntimeError(f"requirements.txt was not found inside {target_dir}")

        constraints_file = write_torch_constraints_file(venv_dir)
        deps_cmd = [uv_bin, "pip", "install", "--python", str(py_path)]
        if torch_index:
            deps_cmd.extend(
                [
                    "--extra-index-url",
                    torch_index,
                    "--index-strategy",
                    "unsafe-best-match",
                ]
            )
            if allow_prerelease:
                deps_cmd.append("--prerelease=if-necessary-or-explicit")
        if constraints_file is not None:
            deps_cmd.extend(["--constraint", str(constraints_file)])
        deps_cmd.extend(["-r", str(req_file)])

        try:
            try:
                manager._run_cmd(
                    loop,
                    deps_cmd,
                    stage="installing_deps",
                    step_msg=(
                        "Installing ai-toolkit deps (diffusers, peft, quanto, bitsandbytes)..."
                    ),
                    start_pct=60,
                    end_pct=94,
                    cwd=target_dir,
                )
            except _EngineInstallCancelledError:
                raise
            except RuntimeError as exc:
                if not is_uv_invalid_entry_point_error(exc):
                    raise
                manager._append_log(
                    loop,
                    "[LoRA Studio] uv rejected a wheel entry point name; "
                    "retrying ai-toolkit deps install with pip...",
                )
                _ensure_venv_pip(
                    manager,
                    loop,
                    uv_bin,
                    venv_dir,
                    py_path,
                    stage="installing_deps",
                    start_pct=62,
                    end_pct=66,
                )
                pip_deps_cmd = build_pip_deps_install_cmd(
                    py_path,
                    requirements_file=req_file,
                    torch_index=torch_index,
                    constraints_file=constraints_file,
                )
                manager._run_cmd(
                    loop,
                    pip_deps_cmd,
                    stage="installing_deps",
                    step_msg="Installing ai-toolkit deps via pip fallback...",
                    start_pct=66,
                    end_pct=94,
                    cwd=target_dir,
                )
        finally:
            if constraints_file is not None:
                with contextlib.suppress(OSError):
                    constraints_file.unlink()

        # 5. Verify installation health
        manager._update_status(
            loop,
            stage="verifying",
            progress=96,
            message="Verifying ai-toolkit packages and environment...",
        )
        invalidate_environment_cache()
        health = inspect_ai_toolkit_engine()
        if not health.ready:
            missing_str = ", ".join(health.missing_packages) or "unknown packages"
            raise RuntimeError(
                f"ai-toolkit install finished, but core packages are missing: {missing_str}"
            )

        snap = manager._update_status(
            loop,
            status="ready",
            stage="ready",
            progress=100,
            message="ostris/ai-toolkit training engine is installed and ready!",
        )
        manager._emit(loop, {"type": "done", "status": snap, "health": health.model_dump()})
    except _EngineInstallCancelledError as exc:
        invalidate_environment_cache()
        msg = str(exc) or "Training engine installation cancelled."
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
