from __future__ import annotations

import asyncio
import contextlib
import json
import subprocess
import threading
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from backend.db import get_conn
from backend.process_utils import terminate_process_tree
from backend.runners.ai_toolkit.dry_run import create_dry_run_sample, run_dry_run
from backend.runners.ai_toolkit.lifecycle import (
    reconcile_orphaned_jobs,
    resume_training_job,
    start_training_job,
    terminate_orphaned_job_processes,
)
from backend.runners.ai_toolkit.log_parser import _progress_line_bucket
from backend.runners.ai_toolkit.runner import execute_job, run_ai_toolkit_subprocess
from backend.runners.ai_toolkit.storage import (
    _now_iso,
    delete_job_record,
    get_artifact_path,
    get_checkpoint_path,
    get_log_path,
    get_sample_path,
    record_metric,
    row_to_job,
    update_job_fields,
)
from backend.runners.diagnostics import resolve_job_log_path, safe_read_log_tail
from backend.runners.schemas import (
    TrainingConfig,
    TrainingEngineKind,
    TrainingJob,
    TrainingMetricPoint,
    TrainingPhase,
)


@dataclass
class _ActiveJob:
    process: subprocess.Popen[str] | None = None
    task: asyncio.Task[None] | None = None
    cancelled: bool = False
    current_step: int = 0
    phase: TrainingPhase | None = None
    phase_message: str | None = None
    phase_progress: int | None = None
    log_path: Path | None = None
    is_rocm: bool = False
    remote_url: str | None = None
    remote_token: str | None = None
    remote_job_id: str | None = None
    logs: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any]]] = field(default_factory=set)
    lock: threading.Lock = field(default_factory=threading.Lock)


class TrainingManager:
    def __init__(self) -> None:
        self._active: dict[str, _ActiveJob] = {}

    def _broadcast(self, job_id: str, event: dict[str, Any]) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        for queue in list(active.subscribers):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    def _row_to_job(self, row: dict[str, Any], include_details: bool = True) -> TrainingJob:
        return row_to_job(row, self._active.get(row["id"]), include_details=include_details)

    def list_jobs(self) -> list[TrainingJob]:
        with get_conn() as conn:
            rows = conn.execute("SELECT * FROM training_jobs ORDER BY created_at DESC").fetchall()
        return [self._row_to_job(dict(r), include_details=True) for r in rows]

    def get_job(self, job_id: str) -> TrainingJob | None:
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM training_jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return None
        return self._row_to_job(dict(row), include_details=True)

    def get_sample_path(self, job_id: str, filename: str) -> Path | None:
        return get_sample_path(self.get_job(job_id), filename)

    def get_checkpoint_path(self, job_id: str, filename: str) -> Path | None:
        return get_checkpoint_path(self.get_job(job_id), filename)

    def get_artifact_path(self, job_id: str) -> Path | None:
        return get_artifact_path(job_id)

    def get_log_path(self, job_id: str) -> tuple[Path, str] | None:
        return get_log_path(job_id)

    def delete_job(self, job_id: str) -> bool:
        deleted = delete_job_record(job_id, self._active.get(job_id))
        if deleted:
            self._active.pop(job_id, None)
        return deleted

    def _update_job_fields(self, job_id: str, **fields: Any) -> None:
        update_job_fields(job_id, **fields)

    def _record_metric(
        self,
        job_id: str,
        step: int,
        total_steps: int,
        loss: float,
        lr: float | None,
        steps_per_sec: float | None,
    ) -> TrainingMetricPoint:
        return record_metric(job_id, step, total_steps, loss, lr, steps_per_sec)

    async def start_job(self, config: TrainingConfig) -> TrainingJob:
        return await start_training_job(self, config)

    async def resume_job(self, job_id: str) -> TrainingJob | None:
        return await resume_training_job(self, job_id)

    def _emit_log(self, job_id: str, line: str) -> None:
        active = self._active.get(job_id)
        replaced = False
        if active is not None:
            bucket = _progress_line_bucket(line)
            if (
                bucket is not None
                and active.logs
                and _progress_line_bucket(active.logs[-1]) == bucket
            ):
                active.logs[-1] = line
                replaced = True
            else:
                active.logs.append(line)
                if len(active.logs) > 500:
                    active.logs = active.logs[-500:]
            if not replaced and active.log_path is not None:
                with (
                    contextlib.suppress(OSError),
                    active.log_path.open("a", encoding="utf-8") as fh,
                ):
                    fh.write(line + "\n")
        self._broadcast(job_id, {"type": "log", "line": line, "replace_last": replaced})

    def _set_phase(
        self,
        job_id: str,
        phase: TrainingPhase,
        message: str | None,
        progress: int | None = None,
        preserve_progress_if_none: bool = False,
    ) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        with active.lock:
            effective_progress = progress
            if (
                preserve_progress_if_none
                and effective_progress is None
                and active.phase == phase
                and active.phase_progress is not None
            ):
                effective_progress = active.phase_progress
            if (
                active.phase == phase
                and active.phase_message == message
                and active.phase_progress == effective_progress
            ):
                return
            active.phase = phase
            active.phase_message = message
            active.phase_progress = effective_progress
        self._broadcast(
            job_id,
            {
                "type": "phase",
                "phase": phase,
                "phase_message": message,
                "phase_progress": effective_progress,
            },
        )

    def _maybe_evict_active(self, job_id: str) -> None:
        active = self._active.get(job_id)
        if active is None:
            return
        with active.lock:
            done = (
                active.process is None
                and (active.task is None or active.task.done())
                and not active.subscribers
            )
        if done:
            self._active.pop(job_id, None)

    async def _execute_job(
        self,
        job_id: str,
        config: TrainingConfig,
        work_dir: Path,
        dataset_dir: Path,
        output_dir: Path,
        yaml_content: str,
        *,
        reuse_existing_export: bool = False,
        resuming: bool = False,
        engine_kind: TrainingEngineKind = "ai-toolkit",
    ) -> None:
        await execute_job(
            self,
            job_id,
            config,
            work_dir,
            dataset_dir,
            output_dir,
            yaml_content,
            reuse_existing_export=reuse_existing_export,
            resuming=resuming,
            engine_kind=engine_kind,
        )

    def _run_ai_toolkit_subprocess(
        self,
        loop: asyncio.AbstractEventLoop,
        job_id: str,
        active: _ActiveJob,
        runner_py: str,
        venv_dir: Path | None,
        run_py: Path,
        config_file: Path,
        work_dir: Path,
    ) -> int:
        return run_ai_toolkit_subprocess(
            self, loop, job_id, active, runner_py, venv_dir, run_py, config_file, work_dir
        )

    async def _run_dry_run(
        self,
        job_id: str,
        config: TrainingConfig,
        work_dir: Path,
        output_dir: Path,
        active: _ActiveJob,
    ) -> None:
        await run_dry_run(self, job_id, config, work_dir, output_dir, active)

    @staticmethod
    def _create_dry_run_sample(path: Path, name: str, step: int, loss: float) -> None:
        create_dry_run_sample(path, name, step, loss)

    @staticmethod
    def _is_state_live(state: _ActiveJob | None) -> bool:
        if state is None:
            return False
        with state.lock:
            if state.cancelled:
                return False
            task_alive = state.task is not None and not state.task.done()
            proc_alive = state.process is not None and state.process.poll() is None
            return task_alive or proc_alive

    def _terminate_orphaned_job_processes(self, job_ids: set[str]) -> int:
        return terminate_orphaned_job_processes(job_ids)

    def reconcile_orphaned_jobs(self) -> int:
        return reconcile_orphaned_jobs(self)

    def list_active_jobs(self) -> list[TrainingJob]:
        active_ids = [
            job_id for job_id, state in list(self._active.items()) if self._is_state_live(state)
        ]
        if not active_ids:
            return []
        placeholders = ",".join("?" for _ in active_ids)
        with get_conn() as conn:
            rows = conn.execute(
                f"SELECT * FROM training_jobs WHERE id IN ({placeholders}) "
                f"AND status IN ('pending', 'exporting', 'running') ORDER BY created_at DESC",
                active_ids,
            ).fetchall()
        return [self._row_to_job(dict(r), include_details=False) for r in rows]

    async def stop_all_active(self) -> int:
        active_jobs = await asyncio.to_thread(self.list_active_jobs)
        for job in active_jobs:
            await self.stop_job(job.id)
        return len(active_jobs)

    async def stop_job(self, job_id: str) -> TrainingJob | None:
        active = self._active.get(job_id)
        remote_target: tuple[str, str | None, str] | None = None
        if active is not None:
            with active.lock:
                active.cancelled = True
                proc = active.process
                if active.remote_url and active.remote_job_id:
                    remote_target = (active.remote_url, active.remote_token, active.remote_job_id)
            if proc is not None and proc.poll() is None:
                await asyncio.to_thread(terminate_process_tree, proc, 5.0)
            if remote_target is not None:
                from backend.runners.remote.client import stop_remote_training_job

                with contextlib.suppress(Exception):
                    await asyncio.to_thread(stop_remote_training_job, *remote_target)
        job = await asyncio.to_thread(self.get_job, job_id)
        if job is None:
            return None
        if job.status in ("pending", "exporting", "running"):
            await asyncio.to_thread(
                self._update_job_fields, job_id, status="stopped", finished_at=_now_iso()
            )
            self._broadcast(job_id, {"type": "status", "status": "stopped"})
        return await asyncio.to_thread(self.get_job, job_id)

    def clear_active_for_tests(self) -> None:
        self._active.clear()

    async def subscribe(self, job_id: str) -> AsyncIterator[str]:
        job = await asyncio.to_thread(self.get_job, job_id)
        if job is None:
            yield f"data: {json.dumps({'type': 'error', 'error': 'Job not found'})}\n\n"
            return

        active = self._active.get(job_id)
        if job.status in ("pending", "exporting", "running") and not self._is_state_live(active):
            await asyncio.to_thread(
                self._update_job_fields,
                job_id,
                status="stopped",
                error_message=job.error_message
                or "Interrupted because the backend restarted before this run finished.",
                finished_at=job.finished_at or _now_iso(),
            )
            refreshed = await asyncio.to_thread(self.get_job, job_id)
            if refreshed is not None:
                job = refreshed
            active = None

        if job.status in ("completed", "stopped", "failed") or active is None:
            if active is not None and active.logs:
                logs_snap = list(active.logs[-300:])
            else:
                work_dir = Path(job.work_dir) if job.work_dir else None
                log_path = resolve_job_log_path(work_dir)
                logs_snap = (
                    await asyncio.to_thread(safe_read_log_tail, log_path, 300)
                    if log_path is not None
                    else []
                )
            snap = json.dumps({"type": "snapshot", "job": job.model_dump(), "logs": logs_snap})
            yield f"data: {snap}\n\n"
            return

        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=512)
        active.subscribers.add(queue)
        try:
            snap = json.dumps(
                {"type": "snapshot", "job": job.model_dump(), "logs": active.logs[-300:]}
            )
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
            self._maybe_evict_active(job_id)


training_manager = TrainingManager()
