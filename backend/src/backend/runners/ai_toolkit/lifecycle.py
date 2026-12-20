from __future__ import annotations

import asyncio
import contextlib
import os
import uuid
from pathlib import Path
from typing import TYPE_CHECKING

import psutil

from backend.config import get_jobs_dir
from backend.db import get_conn
from backend.path_safety import safe_subpath
from backend.runners.ai_toolkit.storage import (
    _EXPORTED_MEDIA_EXTS,
    _find_latest_safetensors,
    _now_iso,
)
from backend.runners.backends import get_training_backend, resolve_training_engine
from backend.runners.diagnostics import validate_dataset_ready_for_training
from backend.runners.schemas import TrainingConfig, TrainingEngineKind, TrainingJob
from backend.system.profiler import collect_system_info

if TYPE_CHECKING:
    from backend.runners.ai_toolkit.manager import TrainingManager


async def start_training_job(manager: TrainingManager, config: TrainingConfig) -> TrainingJob:
    from backend.runners.ai_toolkit.manager import _ActiveJob

    await asyncio.to_thread(validate_dataset_ready_for_training, config.dataset_id)

    sys_info = await asyncio.to_thread(collect_system_info)
    gpu_vendor = sys_info.gpus[0].vendor if sys_info.gpus else "cpu"
    engine_kind = resolve_training_engine(gpu_vendor, config.engine)

    job_id = uuid.uuid4().hex[:12]
    work_dir = get_jobs_dir() / job_id
    dataset_dir = work_dir / "dataset"
    output_dir = work_dir / "output"
    output_dir.mkdir(parents=True, exist_ok=True)

    backend = get_training_backend(engine_kind)
    preview = await asyncio.to_thread(
        backend.build_config_preview, config, str(dataset_dir), str(output_dir)
    )
    now = _now_iso()

    def _insert_job() -> None:
        with get_conn() as conn:
            conn.execute(
                """
                INSERT INTO training_jobs (
                    id, dataset_id, name, engine, base_model, status, config_json,
                    yaml_config, work_dir, current_step, total_steps, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    config.dataset_id,
                    config.name.strip(),
                    engine_kind,
                    config.base_model,
                    "exporting",
                    config.model_dump_json(),
                    preview.yaml_content,
                    str(work_dir),
                    0,
                    config.steps,
                    now,
                ),
            )

    await asyncio.to_thread(_insert_job)

    log_path = safe_subpath(work_dir, "train.log")
    with contextlib.suppress(OSError):
        log_path.write_text("", encoding="utf-8")

    active = _ActiveJob(log_path=log_path)
    manager._active[job_id] = active
    active.task = asyncio.create_task(
        manager._execute_job(
            job_id,
            config,
            work_dir,
            dataset_dir,
            output_dir,
            preview.yaml_content,
            engine_kind=engine_kind,
        ),
        name=f"training-{job_id}",
    )

    job = await asyncio.to_thread(manager.get_job, job_id)
    assert job is not None
    return job


async def resume_training_job(manager: TrainingManager, job_id: str) -> TrainingJob | None:
    """Resume a stopped/failed job from its latest checkpoint, or re-run it cleanly in-place."""
    from backend.runners.ai_toolkit.manager import _ActiveJob

    job = await asyncio.to_thread(manager.get_job, job_id)
    if job is None:
        return None

    if manager._is_state_live(manager._active.get(job_id)) or job.status in (
        "pending",
        "exporting",
        "running",
    ):
        raise RuntimeError("Training job is already running.")

    if job.status == "completed":
        raise RuntimeError(
            "Completed training runs cannot be resumed in-place. Use Edit & Re-run instead."
        )

    jobs_root = get_jobs_dir()
    work_dir = safe_subpath(jobs_root, Path(job.work_dir).name if job.work_dir else job.id)
    dataset_dir = safe_subpath(work_dir, "dataset")
    output_dir = safe_subpath(work_dir, "output")
    output_dir.mkdir(parents=True, exist_ok=True)

    has_exported_images = dataset_dir.is_dir() and any(
        p.is_file() and p.suffix.lower() in _EXPORTED_MEDIA_EXTS for p in dataset_dir.iterdir()
    )
    if not has_exported_images:
        await asyncio.to_thread(validate_dataset_ready_for_training, job.dataset_id)

    engine_kind: TrainingEngineKind = (
        "mflux" if job.engine == "mflux" else ("remote" if job.engine == "remote" else "ai-toolkit")
    )
    has_checkpoint = (await asyncio.to_thread(_find_latest_safetensors, work_dir)) is not None
    backend = get_training_backend(engine_kind)
    preview = await asyncio.to_thread(
        backend.build_config_preview, job.config, str(dataset_dir), str(output_dir)
    )

    def _reset_job_for_resume() -> None:
        with get_conn(immediate=True) as conn:
            if not has_checkpoint:
                conn.execute("DELETE FROM training_metrics WHERE job_id = ?", (job_id,))
                conn.execute(
                    """
                    UPDATE training_jobs
                    SET status = 'exporting',
                        yaml_config = ?,
                        work_dir = ?,
                        current_step = 0,
                        total_steps = ?,
                        last_loss = NULL,
                        steps_per_sec = NULL,
                        eta_seconds = NULL,
                        output_path = NULL,
                        error_message = NULL,
                        finished_at = NULL
                    WHERE id = ?
                    """,
                    (preview.yaml_content, str(work_dir), job.config.steps, job_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE training_jobs
                    SET status = 'exporting',
                        yaml_config = ?,
                        work_dir = ?,
                        total_steps = ?,
                        error_message = NULL,
                        finished_at = NULL
                    WHERE id = ?
                    """,
                    (preview.yaml_content, str(work_dir), job.config.steps, job_id),
                )

    await asyncio.to_thread(_reset_job_for_resume)

    log_path = safe_subpath(work_dir, "train.log")
    if has_checkpoint:
        with contextlib.suppress(OSError), log_path.open("a", encoding="utf-8") as fh:
            fh.write(f"\n[LoRA Studio] --- Resuming run at {_now_iso()} ---\n")
    else:
        with contextlib.suppress(OSError):
            log_path.write_text("", encoding="utf-8")

    active = _ActiveJob(
        current_step=job.current_step if has_checkpoint else 0,
        log_path=log_path,
    )
    manager._active[job_id] = active
    active.task = asyncio.create_task(
        manager._execute_job(
            job_id,
            job.config,
            work_dir,
            dataset_dir,
            output_dir,
            preview.yaml_content,
            reuse_existing_export=has_exported_images,
            resuming=has_checkpoint,
            engine_kind=engine_kind,
        ),
        name=f"training-{job_id}",
    )

    refreshed = await asyncio.to_thread(manager.get_job, job_id)
    assert refreshed is not None
    return refreshed


def terminate_orphaned_job_processes(job_ids: set[str]) -> int:
    """Terminate lingering ai-toolkit subprocesses referencing orphaned jobs on disk."""
    if not job_ids:
        return 0
    jobs_root_str = str(get_jobs_dir().resolve()).lower()
    target_markers = [
        f"{jobs_root_str}{os.sep}{jid.lower()}{os.sep}{cfg_name}"
        for jid in job_ids
        for cfg_name in ("config.yaml", "train.json")
    ]
    killed = 0
    for proc in psutil.process_iter(["pid", "cmdline"]):
        try:
            cmdline = proc.info.get("cmdline") or []
            joined = " ".join(cmdline).lower()
            if not any(marker in joined for marker in target_markers):
                continue
            for child in proc.children(recursive=True):
                with contextlib.suppress(psutil.Error, OSError):
                    child.kill()
            proc.kill()
            killed += 1
        except psutil.Error, OSError:
            continue
    return killed


def reconcile_orphaned_jobs(manager: TrainingManager) -> int:
    """Mark stale DB jobs left in active states from a prior process as stopped."""
    now = _now_iso()
    interrupted_msg = "Interrupted because the backend restarted before this run finished."
    with get_conn(immediate=True) as conn:
        rows = conn.execute(
            "SELECT id FROM training_jobs WHERE status IN ('pending', 'exporting', 'running')"
        ).fetchall()
        orphan_ids = [
            str(r["id"])
            for r in rows
            if not manager._is_state_live(manager._active.get(str(r["id"])))
        ]
        if not orphan_ids:
            return 0
        placeholders = ",".join("?" for _ in orphan_ids)
        conn.execute(
            f"UPDATE training_jobs "
            f"SET status = 'stopped', "
            f"    error_message = COALESCE(error_message, ?), "
            f"    finished_at = COALESCE(finished_at, ?) "
            f"WHERE id IN ({placeholders})",
            [interrupted_msg, now, *orphan_ids],
        )
    manager._terminate_orphaned_job_processes(set(orphan_ids))
    for jid in orphan_ids:
        manager._active.pop(jid, None)
    return len(orphan_ids)
