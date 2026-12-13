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

from backend.config import get_backend_src_dir, get_ml_python
from backend.dataset import service
from backend.dataset.buckets import low_res_threshold
from backend.dataset.schemas import UpscaleJobStatus, UpscaleStartRequest
from backend.system.ml_runtime import format_exception
from backend.system.settings import build_hf_env, get_app_settings

_WORKER_SCRIPT = get_backend_src_dir() / "backend" / "workers" / "upscale_worker.py"


@dataclass
class _UpscaleSession:
    status: UpscaleJobStatus
    process: subprocess.Popen[str] | None = None
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    cancelled: bool = False


class UpscaleManager:
    def __init__(self) -> None:
        self._sessions: dict[str, _UpscaleSession] = {}

    def get_status(self, dataset_id: str) -> UpscaleJobStatus:
        session = self._sessions.get(dataset_id)
        if session is None:
            return UpscaleJobStatus(dataset_id=dataset_id, status="idle")
        return session.status

    def _broadcast(self, session: _UpscaleSession, event: dict[str, Any]) -> None:
        for queue in list(session.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _broadcast_threadsafe(
        self,
        loop: asyncio.AbstractEventLoop,
        session: _UpscaleSession,
        event: dict[str, Any],
    ) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(self._broadcast, session, event)

    async def start(self, dataset_id: str, req: UpscaleStartRequest) -> UpscaleJobStatus:
        existing = self._sessions.get(dataset_id)
        if existing is not None and existing.status.status == "running":
            raise RuntimeError("An upscaling job is already running for this dataset")

        ds = service.get_dataset(dataset_id)
        if ds is None:
            raise ValueError("Dataset not found")

        all_items = [it for it in service.list_items(dataset_id) if it.status != "excluded"]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            all_items = [it for it in all_items if it.id in selected]

        threshold = req.min_short_side or low_res_threshold(ds.target_resolution)
        if req.only_low_res:
            target_items = [
                it for it in all_items if min(it.effective_width, it.effective_height) < threshold
            ]
        else:
            target_items = all_items

        job_id = uuid.uuid4().hex[:10]
        status = UpscaleJobStatus(
            job_id=job_id,
            dataset_id=dataset_id,
            status="running",
            model=req.model,
            processed=0,
            total=len(target_items),
            message=f"Starting {req.model} upscaler...",
        )
        session = _UpscaleSession(status=status)
        self._sessions[dataset_id] = session

        if not target_items:
            session.status.status = "completed"
            session.status.message = f"No images below {threshold}px require upscaling."
            self._broadcast(session, {"type": "status", "status": session.status.model_dump()})
            return session.status

        target_map: dict[str, tuple[Path, Path]] = {}
        manifest_items: list[dict[str, str]] = []
        for it in target_items:
            target_path, backup_path = service.prepare_managed_edit_target(dataset_id, it)
            target_map[it.id] = (target_path, backup_path)
            manifest_items.append(
                {
                    "id": it.id,
                    "source_path": it.source_path,
                    "target_path": str(target_path),
                }
            )

        settings = get_app_settings()
        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "scale": req.scale,
            "offline_first": settings.hf_offline_first,
            "items": manifest_items,
        }

        manifest_file = Path(tempfile.gettempdir()) / f"lora_studio_upscale_{job_id}.json"
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

        loop = asyncio.get_running_loop()
        thread = threading.Thread(
            target=self._run_worker_thread,
            args=(loop, dataset_id, session, manifest_file, req.model, target_map),
            daemon=True,
            name=f"upscale-{job_id}",
        )
        thread.start()
        return session.status

    def _select_worker_python(self, model_name: str) -> tuple[str, dict[str, str]]:
        env = build_hf_env(os.environ.copy())
        env["PYTHONIOENCODING"] = "utf-8"
        if model_name != "lanczos":
            ml_py = get_ml_python()
            if ml_py is not None:
                env.pop("PYTHONPATH", None)
                env.pop("PYTHONHOME", None)
                env.pop("VIRTUAL_ENV", None)
                return str(ml_py), env
        return sys.executable, env

    def _run_worker_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        dataset_id: str,
        session: _UpscaleSession,
        manifest_file: Path,
        model_name: str,
        target_map: dict[str, tuple[Path, Path]],
    ) -> None:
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
            session.process = proc

            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    payload = json.loads(line)
                except json.JSONDecodeError:
                    continue

                ev_type = payload.get("type")
                if ev_type == "status":
                    session.status.message = str(payload.get("message", ""))
                    self._broadcast_threadsafe(
                        loop,
                        session,
                        {"type": "status", "status": session.status.model_dump()},
                    )
                elif ev_type == "item":
                    item_id = str(payload["item_id"])
                    paths = target_map.get(item_id)
                    updated = None
                    if paths is not None:
                        target_path, backup_path = paths
                        updated = service.commit_modified_item_image(
                            dataset_id,
                            item_id,
                            target_path,
                            backup_path,
                            clear_crop=False,
                        )
                    session.status.processed = int(payload.get("processed", 0))
                    session.status.total = int(payload.get("total", session.status.total))
                    session.status.message = (
                        f"Upscaled {session.status.processed}/{session.status.total}"
                    )
                    self._broadcast_threadsafe(
                        loop,
                        session,
                        {
                            "type": "item",
                            "item": updated.model_dump() if updated else None,
                            "status": session.status.model_dump(),
                        },
                    )
                elif ev_type == "error":
                    session.status.error = str(payload.get("message", "Unknown worker error"))
                    session.status.status = "failed"
                    session.status.message = session.status.error
                    self._broadcast_threadsafe(
                        loop,
                        session,
                        {"type": "error", "status": session.status.model_dump()},
                    )
                elif (
                    ev_type == "done"
                    and not session.cancelled
                    and session.status.status != "failed"
                ):
                    session.status.status = "completed"
                    session.status.processed = int(
                        payload.get("processed", session.status.processed)
                    )
                    session.status.message = str(payload.get("message", "Done"))
                    self._broadcast_threadsafe(
                        loop,
                        session,
                        {"type": "done", "status": session.status.model_dump()},
                    )

            stderr_text = proc.stderr.read().strip() if proc.stderr else ""
            rc = proc.wait()
            if session.cancelled:
                session.status.status = "cancelled"
                session.status.message = "Upscaling cancelled and VRAM released."
            elif rc != 0 and session.status.status == "running":
                session.status.status = "failed"
                session.status.error = stderr_text or f"Worker exited with code {rc}"
                session.status.message = session.status.error
            elif session.status.status == "running":
                session.status.status = "completed"
                session.status.message = "Upscaling finished."

            self._broadcast_threadsafe(
                loop,
                session,
                {"type": "status", "status": session.status.model_dump()},
            )
        except Exception as exc:
            err = format_exception(exc)
            session.status.status = "failed"
            session.status.error = err
            session.status.message = err
            self._broadcast_threadsafe(
                loop,
                session,
                {"type": "error", "status": session.status.model_dump()},
            )
        finally:
            session.process = None
            manifest_file.unlink(missing_ok=True)

    def list_active_sessions(self) -> list[UpscaleJobStatus]:
        return [
            s.status
            for s in self._sessions.values()
            if s.status.status == "running" and not s.cancelled
        ]

    async def stop_all_active(self) -> int:
        active_ids = [
            ds_id
            for ds_id, s in list(self._sessions.items())
            if s.status.status == "running" and not s.cancelled
        ]
        for ds_id in active_ids:
            await self.stop(ds_id)
        return len(active_ids)

    async def stop(self, dataset_id: str) -> UpscaleJobStatus:
        session = self._sessions.get(dataset_id)
        if session is None:
            return UpscaleJobStatus(dataset_id=dataset_id, status="idle")
        session.cancelled = True
        proc = session.process
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                await asyncio.to_thread(proc.wait, 5.0)
            except subprocess.TimeoutExpired:
                proc.kill()
        session.status.status = "cancelled"
        session.status.message = "Upscaling cancelled by user."
        self._broadcast(session, {"type": "status", "status": session.status.model_dump()})
        return session.status

    async def subscribe(self, dataset_id: str) -> AsyncIterator[str]:
        session = self._sessions.get(dataset_id)
        if session is None:
            idle = UpscaleJobStatus(dataset_id=dataset_id, status="idle")
            yield f"data: {json.dumps({'type': 'status', 'status': idle.model_dump()})}\n\n"
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        session.subscribers.add(queue)
        try:
            yield (
                f"data: {json.dumps({'type': 'status', 'status': session.status.model_dump()})}\n\n"
            )
            while True:
                if session.status.status in ("completed", "cancelled", "failed") and queue.empty():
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


upscale_manager = UpscaleManager()
