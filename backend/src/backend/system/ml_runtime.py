from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import subprocess
import sys
import threading
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from backend.config import get_ml_python, get_ml_venv_dir
from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    terminate_process_tree,
)
from backend.system.schemas import RuntimeInstallStatus

_PYTORCH_CU124_INDEX = "https://download.pytorch.org/whl/cu124"


def format_exception(exc: Exception) -> str:
    msg = str(exc).strip()
    return f"{type(exc).__name__}: {msg}" if msg else type(exc).__name__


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
            "transformers_installed": False,
            "bitsandbytes_installed": False,
            "spandrel_installed": False,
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
    if torch_installed:
        for dist_info in site_packages.glob("torch-*.dist-info"):
            meta = dist_info / "METADATA"
            if meta.is_file():
                for line in meta.read_text(encoding="utf-8", errors="ignore").splitlines():
                    if line.startswith("Version:"):
                        torch_version = line.split(":", 1)[1].strip()
                        torch_cuda = "+cu" in torch_version
                        break
            if torch_version:
                break

    return {
        "installed": True,
        "python_path": str(py),
        "torch_installed": torch_installed,
        "torch_version": torch_version,
        "torch_cuda_available": torch_cuda,
        "transformers_installed": _has_pkg("transformers"),
        "bitsandbytes_installed": _has_pkg("bitsandbytes"),
        "spandrel_installed": _has_pkg("spandrel"),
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


class _InstallCancelledError(RuntimeError):
    pass


@dataclass
class _InstallState:
    status: RuntimeInstallStatus = field(default_factory=RuntimeInstallStatus)
    logs: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    process: subprocess.Popen[str] | None = None
    thread: threading.Thread | None = None
    loop: asyncio.AbstractEventLoop | None = None
    cancelled: bool = False
    cancel_reason: str = "Installation cancelled."
    lock: threading.Lock = field(default_factory=threading.Lock)


class MlRuntimeManager:
    """Installs & manages an isolated Python 3.12 ML venv for VLM auto-tagging."""

    def __init__(self) -> None:
        self._state = _InstallState()

    def get_status(self) -> RuntimeInstallStatus:
        with self._state.lock:
            return self._state.status.model_copy()

    def get_recent_logs(self, limit: int = 120) -> list[str]:
        with self._state.lock:
            return list(self._state.logs[-limit:])

    def _emit(self, loop: asyncio.AbstractEventLoop | None, event: dict[str, Any]) -> None:
        if loop is None:
            return

        def _deliver() -> None:
            for q in list(self._state.subscribers):
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(event)

        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_deliver)

    def _append_log(self, loop: asyncio.AbstractEventLoop, line: str) -> None:
        with self._state.lock:
            self._state.logs.append(line)
            if len(self._state.logs) > 300:
                self._state.logs = self._state.logs[-300:]
        self._emit(loop, {"type": "log", "line": line})

    def _update_status(
        self,
        loop: asyncio.AbstractEventLoop,
        *,
        status: str | None = None,
        progress: int | None = None,
        message: str | None = None,
        error: str | None = None,
    ) -> dict[str, Any]:
        with self._state.lock:
            if status is not None:
                self._state.status.status = status  # type: ignore[assignment]
            if progress is not None:
                self._state.status.progress = progress
            if message is not None:
                self._state.status.message = message
            if error is not None:
                self._state.status.error = error
            snap = self._state.status.model_dump()
        self._emit(loop, {"type": "status", "status": snap})
        return snap

    async def start_vlm_install(self, has_nvidia_gpu: bool = True) -> RuntimeInstallStatus:
        loop = asyncio.get_running_loop()
        with self._state.lock:
            if self._state.status.status == "installing" or (
                self._state.thread is not None and self._state.thread.is_alive()
            ):
                return self._state.status.model_copy()
            self._state.logs.clear()
            self._state.cancelled = False
            self._state.cancel_reason = "Installation cancelled."
            self._state.loop = loop
            self._state.status = RuntimeInstallStatus(
                status="installing",
                progress=5,
                message="Preparing isolated Python 3.12 ML environment via uv...",
                error=None,
            )
            thread = threading.Thread(
                target=self._run_install_thread,
                args=(loop, has_nvidia_gpu),
                daemon=True,
                name="ml-runtime-installer",
            )
            self._state.thread = thread
            initial = self._state.status.model_copy()

        thread.start()
        return initial

    def _run_cmd(
        self,
        loop: asyncio.AbstractEventLoop,
        args: list[str],
        step_msg: str,
        start_pct: int,
        end_pct: int,
    ) -> None:
        with self._state.lock:
            if self._state.cancelled:
                raise _InstallCancelledError(self._state.cancel_reason)

        self._update_status(loop, progress=start_pct, message=step_msg)
        self._append_log(loop, f"$ {' '.join(args)}")

        env = apply_no_color_env(dict(os.environ))
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"

        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc: subprocess.Popen[str] | None = None
        try:
            proc = subprocess.Popen(
                args,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )
            with self._state.lock:
                if self._state.cancelled:
                    self._state.process = None
                    should_abort = True
                    reason = self._state.cancel_reason
                else:
                    self._state.process = proc
                    should_abort = False
                    reason = ""
            if should_abort:
                terminate_process_tree(proc)
                raise _InstallCancelledError(reason)

            pct = start_pct
            tail_lines: list[str] = []
            assert proc.stdout is not None
            for raw in proc.stdout:
                line = clean_subprocess_line(raw)
                if not line:
                    continue
                self._append_log(loop, line)
                tail_lines.append(line)
                if len(tail_lines) > 5:
                    tail_lines = tail_lines[-5:]
                if pct < end_pct:
                    pct = min(end_pct, pct + 1)
                    self._update_status(loop, progress=pct, message=line[:140])

            rc = proc.wait()
            with self._state.lock:
                if self._state.cancelled:
                    raise _InstallCancelledError(self._state.cancel_reason)
            if rc != 0:
                detail = " | ".join(line.strip() for line in tail_lines[-3:] if line.strip())
                suffix = f" — {detail}" if detail else ""
                raise RuntimeError(f"Command failed with exit code {rc}{suffix}")
        finally:
            if proc is not None:
                if proc.poll() is None:
                    terminate_process_tree(proc)
                if proc.stdout is not None:
                    with contextlib.suppress(Exception):
                        proc.stdout.close()
            with self._state.lock:
                if self._state.process is proc:
                    self._state.process = None

    def _run_install_thread(self, loop: asyncio.AbstractEventLoop, has_nvidia_gpu: bool) -> None:
        from backend.system.profiler import invalidate_environment_cache

        try:
            uv_bin = _find_uv()
            if not uv_bin:
                raise RuntimeError("`uv` binary was not found on PATH.")

            venv_dir = get_ml_venv_dir()
            py_path = get_ml_python()
            if py_path is None:
                python_arg = _resolve_python_312_arg()
                self._run_cmd(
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

            self._run_cmd(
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

            self._run_cmd(
                loop,
                vlm_cmd,
                "Installing Transformers, Accelerate, bitsandbytes (4-bit), and VLM helpers...",
                65,
                98,
            )

            invalidate_environment_cache()
            snap = self._update_status(
                loop,
                status="ready",
                progress=100,
                message="Isolated ML VLM runtime installed and ready!",
            )
            self._emit(loop, {"type": "done", "status": snap})
        except _InstallCancelledError as exc:
            invalidate_environment_cache()
            msg = str(exc) or "Installation cancelled."
            self._append_log(loop, f"[Cancelled] {msg}")
            snap = self._update_status(loop, status="failed", message=msg, error="Cancelled")
            self._emit(loop, {"type": "error", "status": snap})
        except Exception as exc:
            invalidate_environment_cache()
            err = format_exception(exc)
            self._append_log(loop, f"[Error] {err}")
            snap = self._update_status(loop, status="failed", message=err, error=err)
            self._emit(loop, {"type": "error", "status": snap})
        finally:
            with self._state.lock:
                self._state.process = None
                self._state.thread = None

    def is_installing(self) -> bool:
        with self._state.lock:
            return self._state.status.status == "installing"

    async def stop_install(self, reason: str = "Installation cancelled by user.") -> bool:
        with self._state.lock:
            proc = self._state.process
            installing = self._state.status.status == "installing" or (
                self._state.thread is not None and self._state.thread.is_alive()
            )
            if not installing:
                return False
            self._state.cancelled = True
            self._state.cancel_reason = reason
            loop = self._state.loop
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with self._state.lock:
            self._state.status.status = "failed"
            self._state.status.message = reason
            self._state.status.error = "Cancelled"
            snap = self._state.status.model_dump()
        self._emit(loop or asyncio.get_running_loop(), {"type": "error", "status": snap})
        return True

    def reset_for_tests(self) -> None:
        with self._state.lock:
            self._state.status = RuntimeInstallStatus()
            self._state.logs.clear()
            self._state.cancelled = False
            self._state.process = None

    async def subscribe(self) -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._state.subscribers.add(queue)
        try:
            with self._state.lock:
                status_snap = self._state.status.model_dump()
                logs_snap = list(self._state.logs[-80:])
                current_status = self._state.status.status
            snap = {
                "type": "snapshot",
                "status": status_snap,
                "logs": logs_snap,
            }
            yield f"data: {json.dumps(snap, ensure_ascii=False)}\n\n"
            if current_status in ("idle", "ready", "failed"):
                return
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") in ("done", "error"):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self._state.subscribers.discard(queue)


ml_runtime_manager = MlRuntimeManager()
