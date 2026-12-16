from __future__ import annotations

import asyncio
import sys
from typing import TYPE_CHECKING

from backend.config import get_ml_python, get_ml_venv_dir
from backend.system.ml_runtime.venv import (
    _PYTORCH_CU124_INDEX,
    _find_uv,
    _resolve_python_312_arg,
    format_exception,
)

if TYPE_CHECKING:
    from backend.system.ml_runtime.manager import MlRuntimeManager


class _InstallCancelledError(RuntimeError):
    pass


def run_vlm_install_steps(
    manager: MlRuntimeManager,
    loop: asyncio.AbstractEventLoop,
    has_nvidia_gpu: bool,
) -> None:
    """Provision ml-venv with Python 3.12, PyTorch, and the VLM/upscaler stack."""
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

        # 1. Install PyTorch (CUDA 12.4 wheel on NVIDIA systems, else default CPU)
        torch_cmd = [
            uv_bin,
            "pip",
            "install",
            "--python",
            str(py_path),
            "torch",
            "torchvision",
        ]
        if has_nvidia_gpu:
            torch_cmd.extend(["--index-url", _PYTORCH_CU124_INDEX])

        manager._run_cmd(
            loop,
            torch_cmd,
            "Installing PyTorch" + (" (CUDA 12.4)..." if has_nvidia_gpu else " (CPU)..."),
            25,
            65,
        )

        # 2. Install VLM stack (keep CUDA index so uv does not replace torch with CPU wheel)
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
        ]
        if has_nvidia_gpu:
            vlm_pkgs.append("bitsandbytes>=0.45.0")
            if sys.platform == "win32":
                vlm_pkgs.append("triton-windows")

        vlm_cmd = [uv_bin, "pip", "install", "--python", str(py_path)]
        if has_nvidia_gpu:
            vlm_cmd.extend(
                [
                    "--extra-index-url",
                    _PYTORCH_CU124_INDEX,
                    "--index-strategy",
                    "unsafe-best-match",
                ]
            )
        vlm_cmd.extend(vlm_pkgs)

        manager._run_cmd(
            loop,
            vlm_cmd,
            "Installing Transformers, Accelerate, bitsandbytes (4-bit), and VLM helpers...",
            65,
            98,
        )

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
