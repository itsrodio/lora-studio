"""Shared lifecycle and SSE streaming base for isolated dataset subprocess workers."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from backend.config import get_ml_python
from backend.dataset.schemas import DatasetItem, WorkerJobStatus
from backend.dataset.worker_progress import format_tqdm_status
from backend.dataset.worker_runner import run_worker_subprocess
from backend.process_utils import strip_inherited_python_env, terminate_process_tree
from backend.system.gpu_amd import apply_rocm_runtime_env
from backend.system.ml_runtime import inspect_ml_venv
from backend.system.settings import build_hf_env


@dataclass
class WorkerSession[StatusT: WorkerJobStatus]:
    status: StatusT
    process: subprocess.Popen[str] | None = None
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    cancelled: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)


class BaseDatasetWorkerManager[StatusT: WorkerJobStatus]:
    """Thread-safe subprocess worker manager with concurrent stderr draining and SSE streaming."""

    status_cls: type[StatusT]
    worker_script: Path
    job_label: str
    manifest_prefix: str
    item_progress_verb: str
    offline_models: frozenset[str] = frozenset({"heuristic"})
    cancelled_message: str = "Job cancelled and VRAM released."
    finished_message: str = "Job finished."

    def __init__(self) -> None:
        self._sessions: dict[str, WorkerSession[StatusT]] = {}
        self._sessions_lock = threading.Lock()

    def get_status(self, dataset_id: str) -> StatusT:
        with self._sessions_lock:
            session = self._sessions.get(dataset_id)
        if session is None:
            return self.status_cls(dataset_id=dataset_id, status="idle")
        with session.lock:
            return session.status.model_copy()

    def _status_dump(self, session: WorkerSession[StatusT]) -> dict[str, Any]:
        with session.lock:
            return session.status.model_dump()

    def _broadcast(self, session: WorkerSession[StatusT], event: dict[str, Any]) -> None:
        for queue in list(session.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _broadcast_threadsafe(
        self,
        loop: asyncio.AbstractEventLoop,
        session: WorkerSession[StatusT],
        event: dict[str, Any],
    ) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(self._broadcast, session, event)

    def _select_worker_python(self, model_name: str) -> tuple[str, dict[str, str]]:
        env = build_hf_env(os.environ.copy())
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"
        if model_name not in self.offline_models:
            ml_py = get_ml_python()
            if ml_py is not None:
                # Isolate Python 3.12 ml-venv from the backend's Python 3.14 .venv.
                strip_inherited_python_env(env)
                is_rocm = bool(inspect_ml_venv().get("torch_rocm_available"))
                apply_rocm_runtime_env(env, is_amd_rocm=is_rocm)
                return str(ml_py), env
        return sys.executable, env

    def _check_not_running(self, dataset_id: str) -> None:
        with self._sessions_lock:
            existing = self._sessions.get(dataset_id)
        if existing is not None:
            with existing.lock:
                if existing.status.status == "running" and not existing.cancelled:
                    raise RuntimeError(
                        f"A {self.job_label} job is already running for this dataset"
                    )

    def _complete_empty(self, dataset_id: str, model_name: str, message: str) -> StatusT:
        job_id = uuid.uuid4().hex[:10]
        status = self.status_cls(
            job_id=job_id,
            dataset_id=dataset_id,
            status="completed",
            model=model_name,
            processed=0,
            total=0,
            message=message,
        )
        session = WorkerSession(status=status)
        with self._sessions_lock:
            self._sessions[dataset_id] = session
        return status.model_copy()

    def _launch_worker(
        self,
        *,
        dataset_id: str,
        job_id: str,
        model_name: str,
        total: int,
        start_message: str,
        manifest: dict[str, Any],
        context: Any = None,
    ) -> StatusT:
        manifest_file = Path(tempfile.gettempdir()) / f"{self.manifest_prefix}_{job_id}.json"
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

        status = self.status_cls(
            job_id=job_id,
            dataset_id=dataset_id,
            status="running",
            model=model_name,
            processed=0,
            total=total,
            message=start_message,
        )
        session = WorkerSession(status=status)
        with self._sessions_lock:
            existing = self._sessions.get(dataset_id)
            if existing is not None:
                with existing.lock:
                    if existing.status.status == "running" and not existing.cancelled:
                        manifest_file.unlink(missing_ok=True)
                        raise RuntimeError(
                            f"A {self.job_label} job is already running for this dataset"
                        )
            self._sessions[dataset_id] = session

        loop = asyncio.get_running_loop()
        thread = threading.Thread(
            target=self._run_worker_thread,
            args=(loop, dataset_id, session, manifest_file, model_name, context),
            daemon=True,
            name=f"{self.manifest_prefix}-{job_id}",
        )
        try:
            thread.start()
        except Exception:
            manifest_file.unlink(missing_ok=True)
            with session.lock:
                session.status.status = "failed"
                session.status.error = "Failed to start worker thread"
                session.status.message = "Failed to start worker thread"
            raise
        return status.model_copy()

    def _handle_item_event(
        self,
        dataset_id: str,
        payload: dict[str, Any],
        context: Any,
    ) -> DatasetItem | None:
        raise NotImplementedError

    def _cleanup_context(self, context: Any) -> None:
        """Optional hook called in finally after the worker subprocess finishes or is cancelled."""

    def _run_worker_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        dataset_id: str,
        session: WorkerSession[StatusT],
        manifest_file: Path,
        model_name: str,
        context: Any,
    ) -> None:
        run_worker_subprocess(self, loop, dataset_id, session, manifest_file, model_name, context)

    def list_active_sessions(self) -> list[StatusT]:
        with self._sessions_lock:
            sessions = list(self._sessions.values())
        active: list[StatusT] = []
        for session in sessions:
            with session.lock:
                if session.status.status == "running" and not session.cancelled:
                    active.append(session.status.model_copy())
        return active

    async def stop_all_active(self) -> int:
        with self._sessions_lock:
            items = list(self._sessions.items())
        active_ids: list[str] = []
        for ds_id, session in items:
            with session.lock:
                if session.status.status == "running" and not session.cancelled:
                    active_ids.append(ds_id)
        for ds_id in active_ids:
            await self.stop(ds_id)
        return len(active_ids)

    async def stop(self, dataset_id: str) -> StatusT:
        with self._sessions_lock:
            session = self._sessions.get(dataset_id)
        if session is None:
            return self.status_cls(dataset_id=dataset_id, status="idle")
        with session.lock:
            if session.status.status != "running":
                return session.status.model_copy()
            session.cancelled = True
            proc = session.process
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with session.lock:
            if session.status.status == "running":
                session.status.status = "cancelled"
                session.status.message = self.cancelled_message
            snap = session.status.model_dump()
            status_copy = session.status.model_copy()
        self._broadcast(session, {"type": "status", "status": snap})
        return status_copy

    async def stop_and_clear(self, dataset_id: str) -> None:
        await self.stop(dataset_id)
        with self._sessions_lock:
            self._sessions.pop(dataset_id, None)

    def clear_sessions(self) -> None:
        with self._sessions_lock:
            self._sessions.clear()

    async def subscribe(self, dataset_id: str) -> AsyncIterator[str]:
        with self._sessions_lock:
            session = self._sessions.get(dataset_id)
        if session is None:
            idle = self.status_cls(dataset_id=dataset_id, status="idle")
            yield f"data: {json.dumps({'type': 'status', 'status': idle.model_dump()})}\n\n"
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        session.subscribers.add(queue)
        try:
            initial_event = {"type": "status", "status": self._status_dump(session)}
            yield f"data: {json.dumps(initial_event)}\n\n"
            while True:
                with session.lock:
                    terminal = session.status.status in ("completed", "cancelled", "failed")
                if terminal and queue.empty():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") in ("done", "error"):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            session.subscribers.discard(queue)


__all__ = ["BaseDatasetWorkerManager", "WorkerSession", "format_tqdm_status"]
