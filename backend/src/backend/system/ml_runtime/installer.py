from __future__ import annotations

import asyncio
import contextlib
import sys
from typing import TYPE_CHECKING

from backend.config import get_ml_python, get_ml_venv_dir
from backend.system.ml_runtime.venv import (
    _find_uv,
    _resolve_python_312_arg,
    format_exception,
)
from backend.system.schemas import GpuVendor

if TYPE_CHECKING:
    from backend.system.ml_runtime.manager import MlRuntimeManager


class _InstallCancelledError(RuntimeError):
    pass


def run_vlm_install_steps(
    manager: MlRuntimeManager,
    loop: asyncio.AbstractEventLoop,
    gpu_vendor: GpuVendor,
    *,
    cuda_version: str | None = None,
    compute_capability: str | None = None,
    rocm_version: str | None = None,
    gpu_architecture: str | None = None,
) -> None:
    """Provision ml-venv with Python 3.12, PyTorch, and the VLM/upscaler stack."""
    from backend.runners.engine_installer import (
        select_pytorch_index,
        write_torch_constraints_file,
    )
    from backend.system.profiler import invalidate_environment_cache

    try:
        uv_bin = _find_uv()
        if not uv_bin:
            raise RuntimeError("`uv` binary was not found on PATH.")

        venv_dir = get_ml_venv_dir()
        py_path = get_ml_python()
        if py_path is None:
            python_arg = _resolve_python_312_arg()
            manager._run_cmd(
                loop,
                [uv_bin, "venv", str(venv_dir), "--python", python_arg],
                "Creating isolated Python 3.12 environment (ml-venv)...",
                10,
                25,
            )
            py_path = get_ml_python()
            if py_path is None:
                raise RuntimeError(f"Failed to locate python inside {venv_dir}")

        # 1. Install PyTorch (CUDA/ROCm wheel on GPU systems, else default CPU)
        torch_index, torch_label, allow_prerelease = select_pytorch_index(
            gpu_vendor,
            cuda_version=cuda_version,
            compute_capability=compute_capability,
            rocm_version=rocm_version,
            gpu_architecture=gpu_architecture,
        )
        torch_cmd = [
            uv_bin,
            "pip",
            "install",
            "--python",
            str(py_path),
            "torch",
            "torchvision",
        ]
        if torch_index:
            torch_cmd.extend(["--index-url", torch_index])
            if allow_prerelease:
                torch_cmd.append("--prerelease=allow")

        manager._run_cmd(
            loop,
            torch_cmd,
            f"Installing PyTorch ({torch_label})...",
            25,
            65,
        )

        # 2. Install VLM stack (keep GPU index so uv does not replace torch with CPU wheel)
        vlm_pkgs = [
            "transformers>=4.49.0",
            "accelerate>=1.2.0",
            "pillow>=11.0.0",
            "qwen-vl-utils",
            "einops",
            "timm",
            "sentencepiece",
            "protobuf",
            "safetensors",
            "spandrel",
            "onnxruntime",
        ]
        install_bnb = gpu_vendor == "nvidia" or (
            gpu_vendor == "amd" and sys.platform.startswith("linux")
        )
        install_mlx_vlm = gpu_vendor == "apple" and sys.platform == "darwin"
        if install_bnb:
            vlm_pkgs.append("bitsandbytes>=0.45.0")
        if install_mlx_vlm:
            vlm_pkgs.append("mlx-vlm")
        if gpu_vendor == "nvidia" and sys.platform == "win32":
            vlm_pkgs.append("triton-windows")

        constraints_file = write_torch_constraints_file(venv_dir)
        vlm_cmd = [uv_bin, "pip", "install", "--python", str(py_path)]
        if torch_index:
            vlm_cmd.extend(
                [
                    "--extra-index-url",
                    torch_index,
                    "--index-strategy",
                    "unsafe-best-match",
                ]
            )
            if allow_prerelease:
                vlm_cmd.append("--prerelease=if-necessary-or-explicit")
        if constraints_file is not None:
            vlm_cmd.extend(["--constraint", str(constraints_file)])
        vlm_cmd.extend(vlm_pkgs)

        extra_label = (
            ", bitsandbytes (4-bit)"
            if install_bnb
            else (", mlx-vlm (4-bit MLX)" if install_mlx_vlm else "")
        )
        try:
            manager._run_cmd(
                loop,
                vlm_cmd,
                f"Installing Transformers, Accelerate{extra_label}, and VLM helpers...",
                65,
                98,
            )
        finally:
            if constraints_file is not None:
                with contextlib.suppress(OSError):
                    constraints_file.unlink()

        invalidate_environment_cache()
        snap = manager._update_status(
            loop,
            status="ready",
            progress=100,
            message="Isolated ML VLM runtime installed and ready!",
        )
        manager._emit(loop, {"type": "done", "status": snap})
    except _InstallCancelledError as exc:
        invalidate_environment_cache()
        msg = str(exc) or "Installation cancelled."
        manager._append_log(loop, f"[Cancelled] {msg}")
        snap = manager._update_status(loop, status="failed", message=msg, error="Cancelled")
        manager._emit(loop, {"type": "error", "status": snap})
    except Exception as exc:
        invalidate_environment_cache()
        err = format_exception(exc)
        manager._append_log(loop, f"[Error] {err}")
        snap = manager._update_status(loop, status="failed", message=err, error=err)
        manager._emit(loop, {"type": "error", "status": snap})
    finally:
        with manager._state.lock:
            manager._state.process = None
            manager._state.thread = None
