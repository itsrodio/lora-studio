"""Subprocess execution loop for dataset worker managers."""

from __future__ import annotations

import asyncio
import contextlib
import json
import subprocess
import sys
import threading
from pathlib import Path
from typing import TYPE_CHECKING, Any

from backend.dataset.schemas import WorkerJobStatus
from backend.dataset.worker_progress import _PROGRESS_KEYWORDS, format_tqdm_status
from backend.process_utils import terminate_process_tree
from backend.system.ml_runtime import format_exception

if TYPE_CHECKING:
    from backend.dataset.worker_base import BaseDatasetWorkerManager, WorkerSession


def _drain_stderr_stream[StatusT: WorkerJobStatus](
    manager: BaseDatasetWorkerManager[StatusT],
    loop: asyncio.AbstractEventLoop,
    session: WorkerSession[StatusT],
    proc: subprocess.Popen[str],
    stderr_lines: list[str],
) -> None:
    if proc.stderr is None:
        return
    try:
        for raw_err in proc.stderr:
            parts = [p.strip() for p in raw_err.replace("\r", "\n").splitlines() if p.strip()]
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
                    manager._broadcast_threadsafe(
                        loop, session, {"type": "status", "status": snap_inner}
                    )
    except Exception:
        pass


def _handle_worker_event[StatusT: WorkerJobStatus](
    manager: BaseDatasetWorkerManager[StatusT],
    loop: asyncio.AbstractEventLoop,
    dataset_id: str,
    session: WorkerSession[StatusT],
    payload: dict[str, Any],
    context: Any,
) -> None:
    with session.lock:
        if session.cancelled or session.status.status != "running":
            return

    ev_type = payload.get("type")
    if ev_type == "status":
        with session.lock:
            if session.cancelled or session.status.status != "running":
                return
            session.status.message = str(payload.get("message", ""))
            snap = session.status.model_dump()
        manager._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
    elif ev_type == "item":
        updated = manager._handle_item_event(dataset_id, payload, context)
        with session.lock:
            if updated is not None:
                session.status.processed = int(payload.get("processed", 0))
                session.status.total = int(payload.get("total", session.status.total))
            if session.cancelled or session.status.status != "running":
                return
            session.status.message = (
                f"{manager.item_progress_verb} {session.status.processed}/{session.status.total}"
            )
            snap = session.status.model_dump()
        manager._broadcast_threadsafe(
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
            if session.cancelled or session.status.status != "running":
                return
            session.status.error = err_msg
            session.status.status = "failed"
            session.status.message = err_msg
            snap = session.status.model_dump()
        manager._broadcast_threadsafe(loop, session, {"type": "error", "status": snap})
    elif ev_type == "done":
        with session.lock:
            if not session.cancelled and session.status.status != "failed":
                session.status.status = "completed"
                session.status.processed = int(payload.get("processed", session.status.processed))
                session.status.message = str(payload.get("message", "Done"))
                snap = session.status.model_dump()
            else:
                snap = None
        if snap is not None:
            manager._broadcast_threadsafe(loop, session, {"type": "done", "status": snap})


def run_worker_subprocess[StatusT: WorkerJobStatus](
    manager: BaseDatasetWorkerManager[StatusT],
    loop: asyncio.AbstractEventLoop,
    dataset_id: str,
    session: WorkerSession[StatusT],
    manifest_file: Path,
    model_name: str,
    context: Any,
) -> None:
    """Spawn a worker subprocess, stream its stdout/stderr, and finalize session status."""
    proc: subprocess.Popen[str] | None = None
    err_thread: threading.Thread | None = None
    try:
        with session.lock:
            if session.cancelled:
                session.status.status = "cancelled"
                session.status.message = manager.cancelled_message
                snap = session.status.model_dump()
                manager._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
                return

        worker_py, env = manager._select_worker_python(model_name)
        creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        proc = subprocess.Popen(
            [worker_py, str(manager.worker_script), "--manifest", str(manifest_file)],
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
                session.status.message = manager.cancelled_message
                snap = session.status.model_dump()
            manager._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
            return

        stderr_lines: list[str] = []
        err_thread = threading.Thread(
            target=_drain_stderr_stream,
            args=(manager, loop, session, proc, stderr_lines),
            daemon=True,
        )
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
            _handle_worker_event(manager, loop, dataset_id, session, payload, context)

        err_thread.join(timeout=2.0)
        stderr_text = "\n".join(stderr_lines).strip()
        rc = proc.wait()
        with session.lock:
            if session.cancelled:
                session.status.status = "cancelled"
                session.status.message = manager.cancelled_message
            elif rc != 0 and session.status.status == "running":
                session.status.status = "failed"
                session.status.error = stderr_text or f"Worker exited with code {rc}"
                session.status.message = session.status.error
            elif session.status.status == "running":
                session.status.status = "completed"
                session.status.message = manager.finished_message
            snap = session.status.model_dump()

        manager._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
    except Exception as exc:
        err = format_exception(exc)
        with session.lock:
            if session.cancelled:
                session.status.status = "cancelled"
                session.status.message = manager.cancelled_message
                event_type = "status"
            else:
                session.status.status = "failed"
                session.status.error = err
                session.status.message = err
                event_type = "error"
            snap = session.status.model_dump()
        manager._broadcast_threadsafe(loop, session, {"type": event_type, "status": snap})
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
        with contextlib.suppress(Exception):
            manager._cleanup_context(context)
        with session.lock:
            session.process = None
        manifest_file.unlink(missing_ok=True)
