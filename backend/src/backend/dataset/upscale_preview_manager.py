"""Non-destructive multi-model single-photo upscale preview & comparison manager."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from PIL import Image

from backend.config import get_backend_src_dir, get_ml_python, get_upscale_previews_dir
from backend.dataset import service
from backend.dataset.schemas import (
    DatasetItem,
    UpscalePreviewCandidate,
    UpscalePreviewSessionStatus,
    UpscalePreviewStartRequest,
)
from backend.dataset.worker_progress import _PROGRESS_KEYWORDS, format_tqdm_status
from backend.path_safety import safe_subpath, validate_safe_segment
from backend.process_utils import apply_no_color_env, clean_subprocess_line, terminate_process_tree
from backend.system.gpu_amd import apply_rocm_runtime_env
from backend.system.ml_runtime import format_exception, inspect_ml_venv
from backend.system.settings import build_hf_env, get_app_settings

_WORKER_SCRIPT = get_backend_src_dir() / "backend" / "workers" / "upscale_worker.py"
_OFFLINE_MODELS = frozenset({"lanczos"})


@dataclass
class _PreviewSession:
    status: UpscalePreviewSessionStatus
    session_dir: Path
    source_path: Path
    candidate_paths: dict[str, Path]
    offline_first: bool = True
    process: subprocess.Popen[str] | None = None
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    cancelled: bool = False
    lock: threading.Lock = field(default_factory=threading.Lock)


class UpscalePreviewManager:
    """Thread-safe manager for isolated multi-upscaler preview generation and commit."""

    def __init__(self) -> None:
        self._sessions: dict[str, _PreviewSession] = {}
        self._sessions_lock = threading.Lock()

    def _select_worker_python(self, model_name: str) -> tuple[str, dict[str, str]]:
        env = apply_no_color_env(build_hf_env(os.environ.copy()))
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"
        if model_name not in _OFFLINE_MODELS:
            ml_py = get_ml_python()
            if ml_py is not None:
                env.pop("PYTHONPATH", None)
                env.pop("PYTHONHOME", None)
                env.pop("VIRTUAL_ENV", None)
                is_rocm = bool(inspect_ml_venv().get("torch_rocm_available"))
                apply_rocm_runtime_env(env, is_amd_rocm=is_rocm)
                return str(ml_py), env
        return sys.executable, env

    def _broadcast(self, session: _PreviewSession, event: dict[str, Any]) -> None:
        for queue in list(session.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _broadcast_threadsafe(
        self,
        loop: asyncio.AbstractEventLoop,
        session: _PreviewSession,
        event: dict[str, Any],
    ) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(self._broadcast, session, event)

    def _status_dump(self, session: _PreviewSession) -> dict[str, Any]:
        with session.lock:
            return session.status.model_dump()

    def _get_session(self, dataset_id: str, item_id: str, session_id: str) -> _PreviewSession:
        validate_safe_segment(session_id, "session_id")
        with self._sessions_lock:
            session = self._sessions.get(session_id)
        if session is None:
            raise LookupError("Upscale preview session not found")
        if session.status.dataset_id != dataset_id or session.status.item_id != item_id:
            raise LookupError("Upscale preview session not found for this photo")
        return session

    def get_status(
        self, dataset_id: str, item_id: str, session_id: str
    ) -> UpscalePreviewSessionStatus:
        session = self._get_session(dataset_id, item_id, session_id)
        with session.lock:
            return session.status.model_copy(deep=True)

    async def _discard_existing_for_item(self, dataset_id: str, item_id: str) -> None:
        with self._sessions_lock:
            matching_ids = [
                sid
                for sid, sess in self._sessions.items()
                if sess.status.dataset_id == dataset_id and sess.status.item_id == item_id
            ]
        for sid in matching_ids:
            await self.discard(dataset_id, item_id, sid)

    async def start(
        self, dataset_id: str, item_id: str, req: UpscalePreviewStartRequest
    ) -> UpscalePreviewSessionStatus:
        ds = await asyncio.to_thread(service.get_dataset, dataset_id)
        if ds is None:
            raise service.DatasetNotFoundError("Dataset not found")
        item = await asyncio.to_thread(service.get_item, dataset_id, item_id)
        if item is None:
            raise LookupError("Dataset item not found")
        source_path = Path(item.source_path)
        if not source_path.is_file():
            raise FileNotFoundError(f"Source image missing: {source_path}")

        await self._discard_existing_for_item(dataset_id, item_id)

        session_id = uuid.uuid4().hex[:12]
        validate_safe_segment(session_id, "session_id")
        session_dir = safe_subpath(get_upscale_previews_dir(), session_id)
        session_dir.mkdir(parents=True, exist_ok=True)
        suffix = source_path.suffix or ".png"

        candidate_paths: dict[str, Path] = {}
        candidates: list[UpscalePreviewCandidate] = []
        for model in req.models:
            validate_safe_segment(model, "model")
            candidate_paths[model] = safe_subpath(session_dir, f"{model}{suffix}")
            candidates.append(UpscalePreviewCandidate(model=model, status="queued"))

        settings = await asyncio.to_thread(get_app_settings)
        status = UpscalePreviewSessionStatus(
            session_id=session_id,
            dataset_id=dataset_id,
            item_id=item_id,
            scale=req.scale,
            status="running",
            original_width=item.width,
            original_height=item.height,
            original_file_size=item.file_size,
            message=f"Generating {len(candidates)} upscale preview(s)...",
            candidates=candidates,
        )
        session = _PreviewSession(
            status=status,
            session_dir=session_dir,
            source_path=source_path,
            candidate_paths=candidate_paths,
            offline_first=settings.hf_offline_first,
        )
        with self._sessions_lock:
            self._sessions[session_id] = session

        loop = asyncio.get_running_loop()
        thread = threading.Thread(
            target=self._run_preview_sequence,
            args=(loop, session),
            daemon=True,
            name=f"upscale-preview-{session_id}",
        )
        try:
            thread.start()
        except Exception:
            with self._sessions_lock:
                self._sessions.pop(session_id, None)
            shutil.rmtree(session_dir, ignore_errors=True)
            raise
        return status.model_copy(deep=True)

    def _run_preview_sequence(
        self, loop: asyncio.AbstractEventLoop, session: _PreviewSession
    ) -> None:
        total = len(session.status.candidates)
        try:
            for idx in range(total):
                with session.lock:
                    if session.cancelled:
                        break
                    candidate = session.status.candidates[idx]
                    model_name = candidate.model
                    candidate.status = "running"
                    candidate.message = f"Starting {model_name}..."
                    session.status.message = f"Running {model_name} ({idx + 1}/{total})..."
                    snap = session.status.model_dump()
                self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})

                target_path = session.candidate_paths[model_name]
                t0 = time.monotonic()
                ok, err_msg = self._run_single_model(loop, session, idx, model_name, target_path)
                elapsed_ms = max(1, int(round((time.monotonic() - t0) * 1000)))

                with session.lock:
                    cand = session.status.candidates[idx]
                    if session.cancelled:
                        cand.status = "cancelled"
                        cand.message = "Cancelled"
                        target_path.unlink(missing_ok=True)
                    elif ok and target_path.is_file():
                        with Image.open(target_path) as out_img:
                            out_w, out_h = out_img.size
                        cand.status = "completed"
                        cand.width = out_w
                        cand.height = out_h
                        cand.file_size = target_path.stat().st_size
                        cand.elapsed_ms = elapsed_ms
                        cand.preview_url = (
                            f"/api/datasets/{session.status.dataset_id}"
                            f"/items/{session.status.item_id}"
                            f"/upscale-preview/{session.status.session_id}/image/{model_name}"
                        )
                        cand.message = f"{out_w}×{out_h}"
                        cand.error = None
                    else:
                        target_path.unlink(missing_ok=True)
                        cand.status = "failed"
                        cand.error = err_msg or f"{model_name} failed to produce preview"
                        cand.message = cand.error
                    snap = session.status.model_dump()
                self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})

            with session.lock:
                if session.cancelled:
                    for cand in session.status.candidates:
                        if cand.status in ("queued", "running"):
                            cand.status = "cancelled"
                    session.status.status = "cancelled"
                    session.status.message = "Preview generation cancelled and VRAM released."
                    event_type = "status"
                else:
                    completed_count = sum(
                        1 for c in session.status.candidates if c.status == "completed"
                    )
                    if completed_count > 0:
                        session.status.status = "completed"
                        session.status.message = (
                            f"Generated {completed_count}/{total} upscale preview(s)."
                        )
                        event_type = "done"
                    else:
                        first_err = next(
                            (c.error for c in session.status.candidates if c.error),
                            "All upscale previews failed.",
                        )
                        session.status.status = "failed"
                        session.status.error = first_err
                        session.status.message = first_err
                        event_type = "error"
                snap = session.status.model_dump()
            self._broadcast_threadsafe(loop, session, {"type": event_type, "status": snap})
        except Exception as exc:
            err = format_exception(exc)
            with session.lock:
                session.status.status = "failed"
                session.status.error = err
                session.status.message = err
                snap = session.status.model_dump()
            self._broadcast_threadsafe(loop, session, {"type": "error", "status": snap})

    def _run_single_model(
        self,
        loop: asyncio.AbstractEventLoop,
        session: _PreviewSession,
        candidate_idx: int,
        model_name: str,
        target_path: Path,
    ) -> tuple[bool, str | None]:
        manifest_file = safe_subpath(session.session_dir, f"manifest_{model_name}.json")
        manifest = {
            "job_id": f"{session.status.session_id}-{model_name}",
            "dataset_id": session.status.dataset_id,
            "model": model_name,
            "scale": session.status.scale,
            "offline_first": session.offline_first,
            "items": [
                {
                    "id": session.status.item_id,
                    "source_path": str(session.source_path),
                    "target_path": str(target_path),
                }
            ],
        }
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

        proc: subprocess.Popen[str] | None = None
        err_thread: threading.Thread | None = None
        stderr_lines: list[str] = []
        worker_error: str | None = None
        try:
            worker_py, env = self._select_worker_python(model_name)
            creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            proc = subprocess.Popen(
                [worker_py, str(_WORKER_SCRIPT), "--manifest", str(manifest_file)],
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
                return False, "Cancelled"

            def _drain_stderr() -> None:
                if proc.stderr is None:
                    return
                with contextlib.suppress(Exception):
                    for raw_err in proc.stderr:
                        cleaned = clean_subprocess_line(raw_err)
                        for part in cleaned.splitlines():
                            stripped = part.strip()
                            if not stripped:
                                continue
                            stderr_lines.append(stripped)
                            if len(stderr_lines) > 60:
                                del stderr_lines[:-60]
                            if any(kw in stripped for kw in _PROGRESS_KEYWORDS):
                                msg = format_tqdm_status(stripped)
                                with session.lock:
                                    if session.cancelled:
                                        continue
                                    session.status.candidates[candidate_idx].message = msg
                                    session.status.message = f"{model_name}: {msg}"
                                    snap_inner = session.status.model_dump()
                                self._broadcast_threadsafe(
                                    loop, session, {"type": "status", "status": snap_inner}
                                )

            err_thread = threading.Thread(target=_drain_stderr, daemon=True)
            err_thread.start()

            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = clean_subprocess_line(raw_line).strip()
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
                    msg = str(payload.get("message", ""))
                    with session.lock:
                        session.status.candidates[candidate_idx].message = msg
                        session.status.message = f"{model_name}: {msg}"
                        snap = session.status.model_dump()
                    self._broadcast_threadsafe(loop, session, {"type": "status", "status": snap})
                elif ev_type == "error":
                    worker_error = str(payload.get("message", "Upscale worker failed"))

            err_thread.join(timeout=2.0)
            rc = proc.wait()
            if worker_error:
                return False, worker_error
            if rc != 0:
                stderr_text = "\n".join(stderr_lines).strip()
                return False, stderr_text or f"Worker exited with code {rc}"
            return True, None
        except Exception as exc:
            return False, format_exception(exc)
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
                if session.process is proc:
                    session.process = None
            manifest_file.unlink(missing_ok=True)

    async def stop(
        self, dataset_id: str, item_id: str, session_id: str
    ) -> UpscalePreviewSessionStatus:
        session = self._get_session(dataset_id, item_id, session_id)
        with session.lock:
            session.cancelled = True
            proc = session.process
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with session.lock:
            for cand in session.status.candidates:
                if cand.status in ("queued", "running"):
                    cand.status = "cancelled"
            if session.status.status == "running":
                session.status.status = "cancelled"
                session.status.message = "Preview generation cancelled and VRAM released."
            snap = session.status.model_dump()
            copy = session.status.model_copy(deep=True)
        self._broadcast(session, {"type": "status", "status": snap})
        return copy

    async def discard(self, dataset_id: str, item_id: str, session_id: str) -> None:
        validate_safe_segment(session_id, "session_id")
        with self._sessions_lock:
            session = self._sessions.get(session_id)
        if session is None:
            return
        if session.status.dataset_id != dataset_id or session.status.item_id != item_id:
            return
        with session.lock:
            session.cancelled = True
            proc = session.process
        if proc is not None and proc.poll() is None:
            await asyncio.to_thread(terminate_process_tree, proc, 5.0)
        with self._sessions_lock:
            self._sessions.pop(session_id, None)
        with session.lock:
            if session.status.status == "running":
                session.status.status = "cancelled"
            snap = session.status.model_dump()
        self._broadcast(session, {"type": "status", "status": snap})
        await asyncio.to_thread(shutil.rmtree, session.session_dir, True)

    def resolve_candidate_image(
        self, dataset_id: str, item_id: str, session_id: str, model: str
    ) -> Path:
        validate_safe_segment(model, "model")
        session = self._get_session(dataset_id, item_id, session_id)
        with session.lock:
            cand = next((c for c in session.status.candidates if c.model == model), None)
            if cand is None:
                raise LookupError(f"Unknown preview model: {model}")
            if cand.status != "completed":
                raise FileNotFoundError(f"Preview image for {model} is not ready")
            candidate_path = session.candidate_paths.get(model)
        if candidate_path is None or not candidate_path.is_file():
            raise FileNotFoundError(f"Preview image missing on disk for {model}")
        resolved = candidate_path.resolve()
        if not resolved.is_relative_to(session.session_dir.resolve()):
            raise ValueError("Preview path escapes session directory")
        return resolved

    async def apply(
        self, dataset_id: str, item_id: str, session_id: str, model: str
    ) -> DatasetItem:
        validate_safe_segment(model, "model")
        session = self._get_session(dataset_id, item_id, session_id)
        with session.lock:
            is_running = session.status.status == "running"
        if is_running:
            await self.stop(dataset_id, item_id, session_id)

        preview_path = self.resolve_candidate_image(dataset_id, item_id, session_id, model)
        item = await asyncio.to_thread(service.get_item, dataset_id, item_id)
        if item is None:
            raise LookupError("Dataset item not found")

        def _commit_selected() -> DatasetItem | None:
            target_path, backup_path = service.prepare_managed_edit_target(dataset_id, item)
            target_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_path = target_path.with_name(
                f".{target_path.stem}.{uuid.uuid4().hex[:8]}.tmp{target_path.suffix}"
            )
            try:
                shutil.copy2(preview_path, tmp_path)
                tmp_path.replace(target_path)
            except Exception:
                tmp_path.unlink(missing_ok=True)
                raise
            return service.commit_modified_item_image(
                dataset_id,
                item_id,
                target_path,
                backup_path,
                clear_crop=False,
            )

        updated = await asyncio.to_thread(_commit_selected)
        if updated is None:
            raise LookupError("Dataset item not found")
        await self.discard(dataset_id, item_id, session_id)
        return updated

    async def subscribe(self, dataset_id: str, item_id: str, session_id: str) -> AsyncIterator[str]:
        session = self._get_session(dataset_id, item_id, session_id)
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

    def list_active_sessions(self) -> list[UpscalePreviewSessionStatus]:
        with self._sessions_lock:
            sessions = list(self._sessions.values())
        active: list[UpscalePreviewSessionStatus] = []
        for session in sessions:
            with session.lock:
                if session.status.status == "running" and not session.cancelled:
                    active.append(session.status.model_copy(deep=True))
        return active

    async def stop_all_active(self) -> int:
        with self._sessions_lock:
            entries = [
                (sess.status.dataset_id, sess.status.item_id, sid, sess)
                for sid, sess in self._sessions.items()
            ]
        active_count = 0
        for dataset_id, item_id, sid, sess in entries:
            with sess.lock:
                if sess.status.status == "running" and not sess.cancelled:
                    active_count += 1
            await self.discard(dataset_id, item_id, sid)
        return active_count

    async def discard_for_dataset(self, dataset_id: str) -> None:
        with self._sessions_lock:
            targets = [
                (sess.status.item_id, sid)
                for sid, sess in self._sessions.items()
                if sess.status.dataset_id == dataset_id
            ]
        for item_id, sid in targets:
            await self.discard(dataset_id, item_id, sid)

    def cleanup_orphaned_previews(self) -> None:
        previews_dir = get_upscale_previews_dir()
        for child in previews_dir.iterdir():
            if child.is_dir():
                shutil.rmtree(child, ignore_errors=True)
            else:
                with contextlib.suppress(OSError):
                    child.unlink(missing_ok=True)


upscale_preview_manager = UpscalePreviewManager()
