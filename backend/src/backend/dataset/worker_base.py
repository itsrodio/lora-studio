"""Shared lifecycle and SSE streaming base for isolated dataset subprocess workers."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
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
from backend.process_utils import terminate_process_tree
from backend.system.ml_runtime import format_exception
from backend.system.settings import build_hf_env

_TQDM_LINE_RE = re.compile(
    r"^(?P<label>.+?):\s*(?P<pct>\d{1,3})%\|[^|]*\|\s*(?P<count>[^\s\[]+)"
    r"(?:\s*\[(?P<elapsed>[^<\]]+)(?:<(?P<eta>[^,\]]+))?(?:,\s*(?P<rate>[^\]]+))?\])?"
)
_BAR_FALLBACK_RE = re.compile(r"\|[\u2588-\u258f#=\-\s]*\|")
_PROGRESS_KEYWORDS = (
    "Loading checkpoint shards",
    "Fetching",
    "Downloading",
    "model-",
    "%|",
)


def format_tqdm_status(raw: str) -> str:
    """Turn raw tqdm stderr progress lines into clean UI text without ASCII/block bars."""
    text = raw.strip()
    match = _TQDM_LINE_RE.match(text)
    if not match:
        cleaned = _BAR_FALLBACK_RE.sub(" ", text)
        return " ".join(cleaned.split())[:140]

    label = match.group("label").strip()
    pct = match.group("pct")
    count = match.group("count").strip()
    eta = (match.group("eta") or "").strip()

    meta: list[str] = []
    if count:
        meta.append(count)
    if eta and eta != "?":
        meta.append(f"ETA {eta}")
    suffix = f" ({' · '.join(meta)})" if meta else ""
    return f"{label}: {pct}%{suffix}"[:140]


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
                env.pop("PYTHONPATH", None)
                env.pop("PYTHONHOME", None)
                env.pop("VIRTUAL_ENV", None)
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

    def _run_worker_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        dataset_id: str,
        session: WorkerSession[StatusT],
        manifest_file: Path,
        model_name: str,
        context: Any,
    ) -> None:
        proc: subprocess.Popen[str] | None = None
        err_thread: threading.Thread | None = None
        try:
            with session.lock:
                if session.cancelled:
                    session.status.status = "cancelled"
                    session.status.message = self.cancelled_message
                    snap = session.status.model_dump()
                    self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
                    return

            worker_py, env = self._select_worker_python(model_name)
            creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            proc = subprocess.Popen(
                [worker_py, str(self.worker_script), "--manifest", str(manifest_file)],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )

            with session.lock:
                if session.cancelled:
                    session.process = None
                    should_abort = True
                else:
                    session.process = proc
                    should_abort = False

            if should_abort:
                terminate_process_tree(proc)
                with session.lock:
                    session.status.status = "cancelled"
                    session.status.message = self.cancelled_message
                    snap = session.status.model_dump()
                self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
                return

            stderr_lines: list[str] = []

            def _drain_stderr() -> None:
                if proc is None or proc.stderr is None:
                    return
                try:
                    for raw_err in proc.stderr:
                        parts = [
                            p.strip() for p in raw_err.replace("\r", "\n").splitlines() if p.strip()
                        ]
                        for part in parts:
                            stderr_lines.append(part)
                            if len(stderr_lines) > 60:
                                del stderr_lines[:-60]
                            if any(kw in part for kw in _PROGRESS_KEYWORDS):
                                with session.lock:
                                    if session.cancelled or session.status.status != "running":
                                        continue
                                    session.status.message = format_tqdm_status(part)
                                    snap_inner = session.status.model_dump()
                                self._broadcast_threadsafe(
                                    loop, session, {"type": "status", "status": snap_inner}
                                )
                except Exception:
                    pass

            err_thread = threading.Thread(target=_drain_stderr, daemon=True)
            err_thread.start()

            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    payload = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if not isinstance(payload, dict):
                    continue

                ev_type = payload.get("type")
                if ev_type == "status":
                    with session.lock:
                        session.status.message = str(payload.get("message", ""))
                        snap = session.status.model_dump()
                    self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
                elif ev_type == "item":
                    updated = self._handle_item_event(dataset_id, payload, context)
                    with session.lock:
                        session.status.processed = int(payload.get("processed", 0))
                        session.status.total = int(payload.get("total", session.status.total))
                        session.status.message = (
                            f"{self.item_progress_verb} "
                            f"{session.status.processed}/{session.status.total}"
                        )
                        snap = session.status.model_dump()
                    self._broadcast_threadsafe(
                        loop,
                        session,
                        {
                            "type": "item",
                            "item": updated.model_dump() if updated else None,
                            "status": snap,
                        },
                    )
                elif ev_type == "error":
                    err_msg = str(payload.get("message", "Unknown worker error"))
                    with session.lock:
                        session.status.error = err_msg
                        session.status.status = "failed"
                        session.status.message = err_msg
                        snap = session.status.model_dump()
                    self._broadcast_threadsafe(loop, session, {"type": "error", "status": snap})
                elif ev_type == "done":
                    with session.lock:
                        if not session.cancelled and session.status.status != "failed":
                            session.status.status = "completed"
                            session.status.processed = int(
                                payload.get("processed", session.status.processed)
                            )
                            session.status.message = str(payload.get("message", "Done"))
                            snap = session.status.model_dump()
                        else:
                            snap = None
                    if snap is not None:
                        self._broadcast_threadsafe(loop, session, {"type": "done", "status": snap})

            err_thread.join(timeout=2.0)
            stderr_text = "\n".join(stderr_lines).strip()
            rc = proc.wait()
            with session.lock:
                if session.cancelled:
                    session.status.status = "cancelled"
                    session.status.message = self.cancelled_message
                elif rc != 0 and session.status.status == "running":
                    session.status.status = "failed"
                    session.status.error = stderr_text or f"Worker exited with code {rc}"
                    session.status.message = session.status.error
                elif session.status.status == "running":
                    session.status.status = "completed"
                    session.status.message = self.finished_message
                snap = session.status.model_dump()

            self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
        except Exception as exc:
            err = format_exception(exc)
            with session.lock:
                session.status.status = "failed"
                session.status.error = err
                session.status.message = err
                snap = session.status.model_dump()
            self._broadcast_threadsafe(loop, session, {"type": "error", "status": snap})
        finally:
            if proc is not None:
                if proc.poll() is None:
                    terminate_process_tree(proc)
                if proc.stdout is not None:
                    with contextlib.suppress(Exception):
                        proc.stdout.close()
                if proc.stderr is not None:
                    with contextlib.suppress(Exception):
                        proc.stderr.close()
            if err_thread is not None and err_thread.is_alive():
                err_thread.join(timeout=1.0)
            with session.lock:
                session.process = None
            manifest_file.unlink(missing_ok=True)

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
            session.cancelled = True
            proc = session.process
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with session.lock:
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
