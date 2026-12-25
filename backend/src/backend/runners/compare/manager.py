"""Async manager for interactive post-training checkpoint comparisons."""

from __future__ import annotations

import asyncio
import contextlib
import json
import subprocess
import threading
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from backend.path_safety import safe_subpath, validate_safe_segment
from backend.process_utils import terminate_process_tree
from backend.runners.ai_toolkit import training_manager
from backend.runners.compare.defaults import (
    build_idle_state,
    build_initial_run_state,
    cleanup_old_runs,
    load_manifest,
    persist_manifest,
)
from backend.runners.compare.dry_run import run_dry_run_comparison
from backend.runners.compare.remote_proxy import (
    read_remote_meta,
    run_remote_comparison,
    stop_remote_comparison,
)
from backend.runners.compare.runner_ai_toolkit import run_ai_toolkit_comparison
from backend.runners.compare.schemas import (
    ComparisonItem,
    TrainingComparisonStartRequest,
    TrainingComparisonState,
)
from backend.runners.compare.worker_mflux import run_mflux_comparison
from backend.runners.schemas import TrainingJob
from backend.system.ml_runtime import format_exception

_MEDIA_EXTS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".mp4", ".webm", ".gif"})


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


@dataclass
class _ActiveComparison:
    state: TrainingComparisonState
    work_dir: Path
    process: subprocess.Popen[str] | None = None
    task: asyncio.Task[None] | None = None
    cancelled: bool = False
    remote_job_id: str | None = None
    logs: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    lock: threading.Lock = field(default_factory=threading.Lock)


class TrainingComparisonManager:
    """Thread-safe coordinator for on-demand post-training checkpoint comparisons."""

    def __init__(self) -> None:
        self._active: dict[str, _ActiveComparison] = {}
        self._guard = threading.Lock()

    def _is_live(self, active: _ActiveComparison | None) -> bool:
        if active is None:
            return False
        with active.lock:
            task_alive = active.task is not None and not active.task.done()
            proc_alive = active.process is not None and active.process.poll() is None
            return task_alive or proc_alive

    def _broadcast(self, active: _ActiveComparison, event: dict[str, Any]) -> None:
        for queue in list(active.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _emit_log(self, active: _ActiveComparison, line: str) -> None:
        with active.lock:
            active.logs.append(line)
            if len(active.logs) > 250:
                active.logs = active.logs[-250:]
        self._broadcast(active, {"type": "log", "line": line})

    def _update_item(self, active: _ActiveComparison, updated: ComparisonItem) -> None:
        with active.lock:
            items = list(active.state.items)
            for idx, existing in enumerate(items):
                if existing.id == updated.id:
                    items[idx] = updated
                    break
            completed = sum(1 for it in items if it.status in ("ready", "failed"))
            total = len(items)
            progress = int(round((completed / total) * 100)) if total > 0 else 0
            running_item = (
                updated
                if updated.status == "running"
                else next((it for it in items if it.status == "running"), None)
            )
            if running_item is not None:
                message = f"Rendering {running_item.checkpoint_label}..."
            elif completed < total:
                message = f"Rendered {completed}/{total} previews..."
            else:
                message = active.state.message
            active.state = active.state.model_copy(
                update={
                    "items": items,
                    "completed_items": completed,
                    "total_items": total,
                    "progress": progress,
                    "message": message,
                    "updated_at": _now_iso(),
                }
            )
            snap = active.state
        persist_manifest(active.work_dir, snap)
        self._broadcast(
            active,
            {
                "type": "item",
                "item": updated.model_dump(),
                "completed_items": snap.completed_items,
                "total_items": snap.total_items,
                "progress": snap.progress,
                "message": snap.message,
            },
        )

    def _finalize(
        self,
        active: _ActiveComparison,
        status: str,
        *,
        message: str = "",
        error: str | None = None,
    ) -> None:
        with active.lock:
            items = [
                it.model_copy(update={"status": "failed", "error": error or "Cancelled"})
                if it.status == "running" and status in ("failed", "stopped")
                else it
                for it in active.state.items
            ]
            completed = sum(1 for it in items if it.status in ("ready", "failed"))
            total = len(items)
            progress = (
                100
                if status == "completed"
                else (int(round((completed / total) * 100)) if total > 0 else 0)
            )
            snap = active.state.model_copy(
                update={
                    "status": status,
                    "items": items,
                    "completed_items": completed,
                    "total_items": total,
                    "progress": progress,
                    "message": message,
                    "error": error,
                    "updated_at": _now_iso(),
                }
            )
        persist_manifest(active.work_dir, snap)
        if snap.run_id:
            cleanup_old_runs(active.work_dir, snap.run_id)
        with active.lock:
            active.state = snap
        self._broadcast(
            active,
            {"type": "status", "status": status, "message": message, "error": error},
        )

    def get_state(self, job_id: str) -> TrainingComparisonState | None:
        job = training_manager.get_job(job_id)
        if job is None:
            return None
        with self._guard:
            active = self._active.get(job_id)
        if active is not None:
            with active.lock:
                return active.state.model_copy(deep=True)
        if job.work_dir:
            persisted = load_manifest(Path(job.work_dir))
            if persisted is not None:
                if persisted.status == "running":
                    persisted = persisted.model_copy(
                        update={
                            "status": "stopped",
                            "message": "Interrupted by backend restart.",
                        }
                    )
                return persisted
        return build_idle_state(job)

    async def start_comparison(
        self,
        job_id: str,
        req: TrainingComparisonStartRequest,
    ) -> TrainingComparisonState:
        job = await asyncio.to_thread(training_manager.get_job, job_id)
        if job is None:
            raise LookupError("Training job not found")
        if job.status in ("pending", "exporting", "running"):
            raise RuntimeError("Wait for the training job to finish before comparing checkpoints.")
        if not job.work_dir:
            raise ValueError("Training job has no working directory.")

        with self._guard:
            existing = self._active.get(job_id)
            if self._is_live(existing):
                raise RuntimeError("A checkpoint comparison is already running for this job.")

        work_dir = Path(job.work_dir)
        run_id = uuid.uuid4().hex[:10]
        run_dir = safe_subpath(work_dir, "comparisons", run_id)
        state, defaults = build_initial_run_state(job, req, run_id=run_id, updated_at=_now_iso())
        active = _ActiveComparison(state=state, work_dir=work_dir)
        with self._guard:
            self._active[job_id] = active

        await asyncio.to_thread(persist_manifest, work_dir, state)
        active.task = asyncio.create_task(
            self._execute(
                active,
                job=job,
                run_id=run_id,
                run_dir=run_dir,
                req=req,
                defaults=defaults,
            ),
            name=f"compare-{job_id}-{run_id}",
        )
        return state

    async def _execute(
        self,
        active: _ActiveComparison,
        *,
        job: TrainingJob,
        run_id: str,
        run_dir: Path,
        req: TrainingComparisonStartRequest,
        defaults: dict[str, Any],
    ) -> None:
        loop = asyncio.get_running_loop()
        width = int(active.state.width or defaults["width"])
        height = int(active.state.height or defaults["height"])
        sample_steps = int(active.state.sample_steps or defaults["sample_steps"])
        guidance_scale = float(
            active.state.guidance_scale
            if active.state.guidance_scale is not None
            else defaults["guidance_scale"]
        )
        num_frames = active.state.num_frames
        fps = active.state.fps

        def _is_cancelled() -> bool:
            with active.lock:
                return active.cancelled

        def _on_item_ts(item: ComparisonItem) -> None:
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(self._update_item, active, item)

        def _on_log_ts(line: str) -> None:
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(self._emit_log, active, line)

        def _set_proc(proc: subprocess.Popen[str] | None) -> None:
            with active.lock:
                active.process = proc

        try:
            if job.config.dry_run:
                await run_dry_run_comparison(
                    job_id=job.id,
                    run_id=run_id,
                    run_name=job.name,
                    run_dir=run_dir,
                    items=list(active.state.items),
                    is_video=bool(defaults["is_video"]),
                    width=width,
                    height=height,
                    is_cancelled=_is_cancelled,
                    on_item_update=lambda it: self._update_item(active, it),
                )
                status = "stopped" if _is_cancelled() else "completed"
                msg = "Comparison stopped." if status == "stopped" else "Comparison complete."
                await asyncio.to_thread(self._finalize, active, status, message=msg)
                return

            remote_meta = await asyncio.to_thread(read_remote_meta, active.work_dir)
            if job.engine == "remote" and remote_meta is not None:
                remote_job_id = remote_meta["remote_job_id"]
                with active.lock:
                    active.remote_job_id = remote_job_id
                status, err = await asyncio.to_thread(
                    run_remote_comparison,
                    job_id=job.id,
                    run_id=run_id,
                    remote_job_id=remote_job_id,
                    run_dir=run_dir,
                    request=req,
                    is_cancelled=_is_cancelled,
                    on_item_update=_on_item_ts,
                    on_log=_on_log_ts,
                )
                msg = (
                    "Comparison complete."
                    if status == "completed"
                    else ("Comparison stopped." if status == "stopped" else "Comparison failed.")
                )
                await asyncio.to_thread(self._finalize, active, status, message=msg, error=err)
                return

            ckpt_paths: dict[str, Path] = {}
            for name in active.state.checkpoint_filenames:
                resolved = await asyncio.to_thread(
                    training_manager.get_checkpoint_path, job.id, name
                )
                if resolved is not None:
                    ckpt_paths[name] = resolved

            if job.engine == "mflux":
                ok, err = await asyncio.to_thread(
                    run_mflux_comparison,
                    job_id=job.id,
                    run_id=run_id,
                    work_dir=active.work_dir,
                    run_dir=run_dir,
                    custom_path=job.config.ai_toolkit_path,
                    items=list(active.state.items),
                    checkpoint_paths=ckpt_paths,
                    width=width,
                    height=height,
                    sample_steps=sample_steps,
                    guidance_scale=guidance_scale,
                    is_cancelled=_is_cancelled,
                    set_process=_set_proc,
                    on_item_update=_on_item_ts,
                    on_log=_on_log_ts,
                )
            else:
                ok, err = await asyncio.to_thread(
                    run_ai_toolkit_comparison,
                    job=job,
                    work_dir=active.work_dir,
                    run_id=run_id,
                    run_dir=run_dir,
                    items=list(active.state.items),
                    ckpt_paths=ckpt_paths,
                    defaults=defaults,
                    width=width,
                    height=height,
                    sample_steps=sample_steps,
                    guidance_scale=guidance_scale,
                    num_frames=num_frames,
                    fps=fps,
                    is_cancelled=_is_cancelled,
                    set_process=_set_proc,
                    on_item_update=_on_item_ts,
                    on_log=_on_log_ts,
                )

            if _is_cancelled():
                final_status, final_msg, final_err = "stopped", "Comparison stopped.", None
            elif not ok:
                final_status, final_msg, final_err = "failed", "Comparison failed.", err
            else:
                final_status, final_msg, final_err = "completed", "Comparison complete.", None
            await asyncio.to_thread(
                self._finalize, active, final_status, message=final_msg, error=final_err
            )
        except Exception as exc:
            err = format_exception(exc)
            self._emit_log(active, f"[Error] {err}")
            await asyncio.to_thread(
                self._finalize, active, "failed", message="Comparison failed.", error=err
            )

    async def stop_comparison(self, job_id: str) -> TrainingComparisonState | None:
        with self._guard:
            active = self._active.get(job_id)
        if active is not None:
            with active.lock:
                active.cancelled = True
                proc = active.process
                remote_job_id = active.remote_job_id
            if proc is not None and proc.poll() is None:
                await asyncio.to_thread(terminate_process_tree, proc, 5.0)
            if remote_job_id:
                await asyncio.to_thread(stop_remote_comparison, remote_job_id)
            if active.state.status == "running":
                await asyncio.to_thread(
                    self._finalize, active, "stopped", message="Comparison stopped."
                )
        return await asyncio.to_thread(self.get_state, job_id)

    def list_active_comparisons(self) -> list[TrainingComparisonState]:
        with self._guard:
            entries = list(self._active.values())
        result: list[TrainingComparisonState] = []
        for entry in entries:
            if not self._is_live(entry):
                continue
            with entry.lock:
                if entry.state.status == "running":
                    result.append(entry.state.model_copy(deep=True))
        return result

    async def stop_all_active(self) -> int:
        with self._guard:
            active_ids = [jid for jid, st in self._active.items() if self._is_live(st)]
        for jid in active_ids:
            await self.stop_comparison(jid)
        return len(active_ids)

    def get_media_path(self, job_id: str, run_id: str, filename: str) -> Path | None:
        try:
            safe_run = validate_safe_segment(run_id, label="comparison run id")
            safe_name = validate_safe_segment(filename, label="comparison filename")
        except ValueError:
            return None
        if Path(safe_name).suffix.lower() not in _MEDIA_EXTS:
            return None
        job = training_manager.get_job(job_id)
        if job is None or not job.work_dir:
            return None
        try:
            work_dir = Path(job.work_dir).resolve()
            comp_root = safe_subpath(work_dir, "comparisons")
            target = safe_subpath(comp_root, safe_run, safe_name)
        except ValueError:
            return None
        if not target.is_file() or not target.resolve().is_relative_to(comp_root.resolve()):
            return None
        return target

    async def subscribe(self, job_id: str) -> AsyncIterator[str]:
        state = await asyncio.to_thread(self.get_state, job_id)
        if state is None:
            yield f"data: {json.dumps({'type': 'error', 'error': 'Job not found'})}\n\n"
            return

        with self._guard:
            active = self._active.get(job_id)

        if state.status != "running" or active is None or not self._is_live(active):
            snap = json.dumps({"type": "snapshot", "state": state.model_dump()})
            yield f"data: {snap}\n\n"
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        active.subscribers.add(queue)
        try:
            snap = json.dumps({"type": "snapshot", "state": state.model_dump()})
            yield f"data: {snap}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                    if event.get("type") == "status" and event.get("status") in (
                        "completed",
                        "stopped",
                        "failed",
                    ):
                        break
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            active.subscribers.discard(queue)


training_comparison_manager = TrainingComparisonManager()

__all__ = ["TrainingComparisonManager", "training_comparison_manager"]
