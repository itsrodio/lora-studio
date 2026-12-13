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

from backend.config import get_backend_src_dir, get_ml_python
from backend.dataset import service
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.schemas import AutotagJobStatus, AutotagStartRequest, DatasetItemUpdate
from backend.system.ml_runtime import format_exception
from backend.system.settings import build_hf_env, get_app_settings

_WORKER_SCRIPT = get_backend_src_dir() / "backend" / "workers" / "autotag_worker.py"
_TQDM_LINE_RE = re.compile(
    r"^(?P<label>.+?):\s*(?P<pct>\d{1,3})%\|[^|]*\|\s*(?P<count>[^\s\[]+)"
    r"(?:\s*\[(?P<elapsed>[^<\]]+)(?:<(?P<eta>[^,\]]+))?(?:,\s*(?P<rate>[^\]]+))?\])?"
)
_BAR_FALLBACK_RE = re.compile(r"\|[\u2588-\u258f#=\-\s]*\|")


def _format_tqdm_status(raw: str) -> str:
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
class _AutotagSession:
    status: AutotagJobStatus
    process: subprocess.Popen[str] | None = None
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    cancelled: bool = False


class AutotagManager:
    def __init__(self) -> None:
        self._sessions: dict[str, _AutotagSession] = {}

    def get_status(self, dataset_id: str) -> AutotagJobStatus:
        session = self._sessions.get(dataset_id)
        if session is None:
            return AutotagJobStatus(dataset_id=dataset_id, status="idle")
        return session.status

    def _broadcast(self, session: _AutotagSession, event: dict[str, Any]) -> None:
        for queue in list(session.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _broadcast_threadsafe(
        self,
        loop: asyncio.AbstractEventLoop,
        session: _AutotagSession,
        event: dict[str, Any],
    ) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(self._broadcast, session, event)

    async def start(self, dataset_id: str, req: AutotagStartRequest) -> AutotagJobStatus:
        existing = self._sessions.get(dataset_id)
        if existing is not None and existing.status.status == "running":
            raise RuntimeError("An auto-tagging job is already running for this dataset")

        ds = service.get_dataset(dataset_id)
        if ds is None:
            raise ValueError("Dataset not found")

        all_items = [it for it in service.list_items(dataset_id) if it.status != "excluded"]
        if req.item_ids is not None:
            selected = set(req.item_ids)
            all_items = [it for it in all_items if it.id in selected]

        if not req.overwrite_existing:
            target_items = [it for it in all_items if not it.caption.strip()]
        else:
            target_items = all_items

        job_id = uuid.uuid4().hex[:10]
        trigger_word = req.trigger_word if req.trigger_word is not None else ds.trigger_word

        status = AutotagJobStatus(
            job_id=job_id,
            dataset_id=dataset_id,
            status="running",
            model=req.model,
            processed=0,
            total=len(target_items),
            message=f"Starting isolated {req.model} worker...",
        )
        session = _AutotagSession(status=status)
        self._sessions[dataset_id] = session

        if not target_items:
            session.status.status = "completed"
            session.status.message = "All selected images already have captions."
            self._broadcast(session, {"type": "status", "status": session.status.model_dump()})
            return session.status

        settings = get_app_settings()
        effective_strip_phrases: list[str] = []
        if req.clean_vlm_filler:
            effective_strip_phrases.extend(DEFAULT_VLM_BLACKLIST)
        effective_strip_phrases.extend(p.strip() for p in req.strip_phrases if p.strip())

        manifest = {
            "job_id": job_id,
            "dataset_id": dataset_id,
            "model": req.model,
            "quantization": req.quantization,
            "prompt_style": req.prompt_style,
            "trigger_word": trigger_word,
            "custom_prompt": (req.custom_prompt or "").strip(),
            "ignore_traits": (req.ignore_traits or "").strip(),
            "strip_phrases": effective_strip_phrases,
            "offline_first": settings.hf_offline_first,
            "items": [
                {
                    "id": it.id,
                    "source_path": it.source_path,
                    "crop": it.crop.model_dump() if it.crop is not None else None,
                }
                for it in target_items
            ],
        }

        manifest_file = Path(tempfile.gettempdir()) / f"lora_studio_autotag_{job_id}.json"
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")

        loop = asyncio.get_running_loop()
        thread = threading.Thread(
            target=self._run_worker_thread,
            args=(loop, dataset_id, session, manifest_file, req.model),
            daemon=True,
            name=f"autotag-{job_id}",
        )
        thread.start()
        return session.status

    def _select_worker_python(self, model_name: str) -> tuple[str, dict[str, str]]:
        env = build_hf_env(os.environ.copy())
        env["PYTHONIOENCODING"] = "utf-8"

        if model_name != "heuristic":
            ml_py = get_ml_python()
            if ml_py is not None:
                # Keep the Python 3.12 ml-venv strictly isolated from the Python 3.14
                # backend .venv (otherwise PYTHONPATH pointing at site-packages causes
                # Python 3.12 to load .cp314 native extensions like PIL._imaging).
                env.pop("PYTHONPATH", None)
                env.pop("PYTHONHOME", None)
                env.pop("VIRTUAL_ENV", None)
                return str(ml_py), env
        return sys.executable, env

    def _run_worker_thread(
        self,
        loop: asyncio.AbstractEventLoop,
        dataset_id: str,
        session: _AutotagSession,
        manifest_file: Path,
        model_name: str,
    ) -> None:
        try:
            worker_py, env = self._select_worker_python(model_name)
            creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            proc = subprocess.Popen(
                [
                    worker_py,
                    str(_WORKER_SCRIPT),
                    "--manifest",
                    str(manifest_file),
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                creationflags=creationflags,
            )
            session.process = proc
            stderr_lines: list[str] = []

            def _drain_stderr() -> None:
                if proc.stderr is None:
                    return
                for raw_err in proc.stderr:
                    # tqdm uses carriage returns; grab the latest non-empty segment
                    parts = [
                        p.strip() for p in raw_err.replace("\r", "\n").splitlines() if p.strip()
                    ]
                    for part in parts:
                        stderr_lines.append(part)
                        if len(stderr_lines) > 60:
                            del stderr_lines[:-60]
                        if any(
                            kw in part
                            for kw in (
                                "Loading checkpoint shards",
                                "Fetching",
                                "Downloading",
                                "model-",
                                "%|",
                            )
                        ):
                            session.status.message = _format_tqdm_status(part)
                            self._broadcast_threadsafe(
                                loop,
                                session,
                                {"type": "status", "status": session.status.model_dump()},
                            )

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
                    caption = str(payload["caption"])
                    updated = service.update_item(
                        dataset_id,
                        item_id,
                        DatasetItemUpdate(caption=caption),
                    )
                    session.status.processed = int(payload.get("processed", 0))
                    session.status.total = int(payload.get("total", session.status.total))
                    session.status.message = (
                        f"Processed {session.status.processed}/{session.status.total}"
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

            err_thread.join(timeout=2.0)
            stderr_text = "\n".join(stderr_lines).strip()
            rc = proc.wait()
            if session.cancelled:
                session.status.status = "cancelled"
                session.status.message = "Auto-tagging cancelled and VRAM released."
            elif rc != 0 and session.status.status == "running":
                session.status.status = "failed"
                session.status.error = stderr_text or f"Worker exited with code {rc}"
                session.status.message = session.status.error
            elif session.status.status == "running":
                session.status.status = "completed"
                session.status.message = "Auto-tagging finished."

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

    def list_active_sessions(self) -> list[AutotagJobStatus]:
        return [
            session.status
            for session in self._sessions.values()
            if session.status.status == "running" and not session.cancelled
        ]

    async def stop_all_active(self) -> int:
        active_ids = [
            dataset_id
            for dataset_id, session in list(self._sessions.items())
            if session.status.status == "running" and not session.cancelled
        ]
        for dataset_id in active_ids:
            await self.stop(dataset_id)
        return len(active_ids)

    async def stop(self, dataset_id: str) -> AutotagJobStatus:
        session = self._sessions.get(dataset_id)
        if session is None:
            return AutotagJobStatus(dataset_id=dataset_id, status="idle")
        session.cancelled = True
        proc = session.process
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                await asyncio.to_thread(proc.wait, 5.0)
            except subprocess.TimeoutExpired:
                proc.kill()
        session.status.status = "cancelled"
        session.status.message = "Cancelled by user. VRAM released."
        self._broadcast(session, {"type": "status", "status": session.status.model_dump()})
        return session.status

    async def subscribe(self, dataset_id: str) -> AsyncIterator[str]:
        session = self._sessions.get(dataset_id)
        if session is None:
            idle = AutotagJobStatus(dataset_id=dataset_id, status="idle")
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


autotag_manager = AutotagManager()
