from __future__ import annotations

import asyncio
import contextlib
import json
import os
import subprocess
import sys
import threading
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from backend.process_utils import (
    apply_no_color_env,
    clean_subprocess_line,
    strip_inherited_python_env,
    terminate_process_tree,
)
from backend.system.ml_runtime.installer import _InstallCancelledError, run_vlm_install_steps
from backend.system.schemas import GpuVendor, RuntimeInstallStatus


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

    async def start_vlm_install(
        self,
        has_nvidia_gpu: bool = True,
        *,
        gpu_vendor: GpuVendor | None = None,
        cuda_version: str | None = None,
        compute_capability: str | None = None,
        rocm_version: str | None = None,
        gpu_architecture: str | None = None,
    ) -> RuntimeInstallStatus:
        effective_vendor: GpuVendor = (
            gpu_vendor if gpu_vendor is not None else ("nvidia" if has_nvidia_gpu else "cpu")
        )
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
                args=(
                    loop,
                    effective_vendor,
                    cuda_version,
                    compute_capability,
                    rocm_version,
                    gpu_architecture,
                ),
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

        env = strip_inherited_python_env(apply_no_color_env(dict(os.environ)))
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

    def _run_install_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        gpu_vendor: GpuVendor,
        cuda_version: str | None,
        compute_capability: str | None,
        rocm_version: str | None,
        gpu_architecture: str | None,
    ) -> None:
        run_vlm_install_steps(
            self,
            loop,
            gpu_vendor,
            cuda_version=cuda_version,
            compute_capability=compute_capability,
            rocm_version=rocm_version,
            gpu_architecture=gpu_architecture,
        )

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
