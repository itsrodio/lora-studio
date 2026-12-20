from __future__ import annotations

import re
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from backend.config import get_jobs_dir
from backend.db import get_conn
from backend.path_safety import validate_safe_segment
from backend.runners.ai_toolkit.config_builder import _slugify
from backend.runners.ai_toolkit.log_parser import _STEP_FROM_FILENAME_RE
from backend.runners.diagnostics import (
    diagnose_training_failure,
    resolve_job_log_path,
    safe_read_log_tail,
)
from backend.runners.schemas import (
    SampleImage,
    TrainingCheckpoint,
    TrainingConfig,
    TrainingDiagnosis,
    TrainingJob,
    TrainingMetricPoint,
    TrainingPhase,
)

if TYPE_CHECKING:
    from backend.runners.ai_toolkit.manager import _ActiveJob

_SAMPLE_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
_SAMPLE_VIDEO_EXTS = {".mp4", ".webm"}
_SAMPLE_MEDIA_EXTS = _SAMPLE_IMAGE_EXTS | _SAMPLE_VIDEO_EXTS | {".gif"}
_EXPORTED_MEDIA_EXTS = _SAMPLE_IMAGE_EXTS | {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
_UPDATABLE_JOB_COLUMNS = frozenset(
    {
        "status",
        "current_step",
        "total_steps",
        "last_loss",
        "steps_per_sec",
        "eta_seconds",
        "output_path",
        "error_message",
        "started_at",
        "finished_at",
    }
)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


_EXCLUDED_SCAN_DIRS = frozenset({"dataset", "comparisons"})
_CHECKPOINT_STEP_RE = re.compile(r"(?:checkpoint[_-]|step[_-]|_)(?P<step>\d{2,9})(?:\D|$)")


def _extract_checkpoint_step(stem: str) -> int | None:
    matches = list(_CHECKPOINT_STEP_RE.finditer(stem))
    if not matches:
        match = _STEP_FROM_FILENAME_RE.search(stem)
        return int(match.group("step")) if match else None
    return int(matches[-1].group("step"))


def _scan_samples(job_id: str, work_dir: Path | None) -> list[SampleImage]:
    if work_dir is None or not work_dir.is_dir():
        return []
    output_dir = work_dir / "output"
    scan_root = output_dir if output_dir.is_dir() else work_dir
    images: list[SampleImage] = []
    for path in sorted(scan_root.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in _SAMPLE_MEDIA_EXTS:
            continue
        try:
            rel_parts = path.relative_to(work_dir).parts
            if any(part in _EXCLUDED_SCAN_DIRS for part in rel_parts):
                continue
            stat = path.stat()
        except OSError, ValueError:
            continue
        step_match = _STEP_FROM_FILENAME_RE.search(path.stem)
        step = int(step_match.group("step")) if step_match else None
        media_type = "video" if path.suffix.lower() in _SAMPLE_VIDEO_EXTS else "image"
        images.append(
            SampleImage(
                filename=path.name,
                step=step,
                url=f"/api/training/jobs/{job_id}/samples/{path.name}",
                media_type=media_type,
                created_at=datetime.fromtimestamp(stat.st_mtime, tz=UTC).isoformat(),
            )
        )
    return images


def _scan_checkpoints(
    job_id: str,
    work_dir: Path | None,
    total_steps: int = 0,
    *,
    is_completed: bool = False,
) -> list[TrainingCheckpoint]:
    if work_dir is None or not work_dir.is_dir():
        return []
    output_dir = work_dir / "output"
    scan_root = output_dir if output_dir.is_dir() else work_dir
    found: dict[str, tuple[float, int | None, bool, Path, int]] = {}
    for path in scan_root.rglob("*.safetensors"):
        if not path.is_file():
            continue
        try:
            rel_parts = path.relative_to(work_dir).parts
            if any(part in _EXCLUDED_SCAN_DIRS for part in rel_parts):
                continue
            stat = path.stat()
        except OSError, ValueError:
            continue
        step = _extract_checkpoint_step(path.stem)
        is_final = step is None
        if is_final and total_steps > 0:
            step = total_steps
        prev = found.get(path.name)
        if prev is None or stat.st_mtime > prev[0]:
            found[path.name] = (stat.st_mtime, step, is_final, path, stat.st_size)

    if not found:
        return []

    has_explicit_final = any(entry[2] for entry in found.values())
    if not has_explicit_final and is_completed:
        best_name = max(
            found,
            key=lambda name: (found[name][1] or 0, found[name][0]),
        )
        mtime, step, _, path, size = found[best_name]
        found[best_name] = (mtime, step, True, path, size)

    ordered = sorted(
        found.values(),
        key=lambda item: (
            1 if item[2] else 0,
            item[1] if item[1] is not None else -1,
            item[0],
            item[3].name,
        ),
    )
    return [
        TrainingCheckpoint(
            id=path.name,
            filename=path.name,
            step=step,
            is_final=is_final,
            size_bytes=size_bytes,
            created_at=datetime.fromtimestamp(mtime, tz=UTC).isoformat(),
            download_url=f"/api/training/jobs/{job_id}/checkpoints/{path.name}",
        )
        for mtime, step, is_final, path, size_bytes in ordered
    ]


def _find_latest_safetensors(work_dir: Path | None) -> Path | None:
    if work_dir is None or not work_dir.is_dir():
        return None
    output_dir = work_dir / "output"
    scan_root = output_dir if output_dir.is_dir() else work_dir
    files: list[tuple[float, Path]] = []
    for p in scan_root.rglob("*.safetensors"):
        try:
            if not p.is_file():
                continue
            rel_parts = p.relative_to(work_dir).parts
            if any(part in _EXCLUDED_SCAN_DIRS for part in rel_parts):
                continue
            files.append((p.stat().st_mtime, p))
        except OSError, ValueError:
            continue
    if not files:
        return None
    files.sort(key=lambda pair: pair[0], reverse=True)
    return files[0][1]


def row_to_job(
    row: dict[str, Any],
    active: _ActiveJob | None,
    *,
    include_details: bool = True,
) -> TrainingJob:
    job_id = row["id"]
    work_dir = Path(row["work_dir"]) if row["work_dir"] else None
    metrics: list[TrainingMetricPoint] = []
    samples: list[SampleImage] = []
    checkpoints: list[TrainingCheckpoint] = []

    if include_details:
        with get_conn() as conn:
            m_rows = conn.execute(
                """
                SELECT step, loss, learning_rate, steps_per_sec, timestamp
                FROM training_metrics
                WHERE job_id = ?
                ORDER BY step ASC, id ASC
                """,
                (job_id,),
            ).fetchall()
        metrics = [
            TrainingMetricPoint(
                step=int(m["step"]),
                loss=float(m["loss"]),
                learning_rate=m["learning_rate"],
                steps_per_sec=m["steps_per_sec"],
                timestamp=m["timestamp"],
            )
            for m in m_rows
        ]
        samples = _scan_samples(job_id, work_dir)
        checkpoints = _scan_checkpoints(
            job_id,
            work_dir,
            total_steps=int(row["total_steps"]),
            is_completed=row["status"] == "completed",
        )

    artifact = (
        Path(row["output_path"])
        if row["output_path"]
        else (_find_latest_safetensors(work_dir) if include_details else None)
    )
    has_artifact = bool(artifact and artifact.is_file())
    log_path = resolve_job_log_path(work_dir) if include_details else None
    has_log = log_path is not None

    phase: TrainingPhase | None = None
    phase_message: str | None = None
    phase_progress: int | None = None
    if active is not None and row["status"] in ("pending", "exporting", "running"):
        with active.lock:
            phase = active.phase
            phase_message = active.phase_message
            phase_progress = active.phase_progress

    diagnosis: TrainingDiagnosis | None = None
    if include_details and row["status"] in ("failed", "stopped"):
        diag_logs: list[str] = []
        if active is not None and active.logs:
            diag_logs = list(active.logs[-200:])
        elif log_path is not None:
            diag_logs = safe_read_log_tail(log_path, max_lines=200)
        diagnosis = diagnose_training_failure(
            row["error_message"],
            diag_logs,
            base_model=str(row["base_model"]),
            status=str(row["status"]),
        )

    return TrainingJob(
        id=job_id,
        dataset_id=row["dataset_id"],
        name=row["name"],
        engine=row["engine"],
        base_model=row["base_model"],
        status=row["status"],
        config=TrainingConfig.model_validate_json(row["config_json"]),
        yaml_config=row["yaml_config"],
        work_dir=row["work_dir"],
        current_step=int(row["current_step"]),
        total_steps=int(row["total_steps"]),
        last_loss=row["last_loss"],
        steps_per_sec=row["steps_per_sec"],
        eta_seconds=row["eta_seconds"],
        phase=phase,
        phase_message=phase_message,
        phase_progress=phase_progress,
        has_artifact=has_artifact,
        artifact_filename=artifact.name if has_artifact and artifact else None,
        has_log=has_log,
        error_message=row["error_message"],
        diagnosis=diagnosis,
        metrics=metrics,
        samples=samples,
        checkpoints=checkpoints,
        created_at=row["created_at"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
    )


def get_sample_path(job: TrainingJob | None, filename: str) -> Path | None:
    safe_name = Path(filename).name
    if safe_name != filename or Path(safe_name).suffix.lower() not in _SAMPLE_MEDIA_EXTS:
        return None
    if job is None or not job.work_dir:
        return None
    work_dir = Path(job.work_dir).resolve()
    scan_root = (work_dir / "output") if (work_dir / "output").is_dir() else work_dir
    for path in scan_root.rglob("*"):
        if path.name != safe_name or not path.is_file():
            continue
        try:
            resolved = path.resolve()
            if not resolved.is_relative_to(work_dir):
                continue
            if any(part in _EXCLUDED_SCAN_DIRS for part in resolved.relative_to(work_dir).parts):
                continue
            return resolved
        except OSError, ValueError:
            continue
    return None


def get_checkpoint_path(job: TrainingJob | None, filename: str) -> Path | None:
    try:
        safe_name = validate_safe_segment(filename, label="checkpoint filename")
    except ValueError:
        return None
    if not safe_name.lower().endswith(".safetensors"):
        return None
    if job is None or not job.work_dir:
        return None
    work_dir = Path(job.work_dir).resolve()
    scan_root = (work_dir / "output") if (work_dir / "output").is_dir() else work_dir
    for path in scan_root.rglob("*.safetensors"):
        if path.name != safe_name or not path.is_file():
            continue
        try:
            resolved = path.resolve()
            if not resolved.is_relative_to(work_dir):
                continue
            if any(part in _EXCLUDED_SCAN_DIRS for part in resolved.relative_to(work_dir).parts):
                continue
            return resolved
        except OSError, ValueError:
            continue
    return None


def get_artifact_path(job_id: str) -> Path | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT output_path, work_dir FROM training_jobs WHERE id = ?", (job_id,)
        ).fetchone()
    if row is None:
        return None
    if row["output_path"]:
        p = Path(row["output_path"])
        if p.is_file():
            return p
    work_dir = Path(row["work_dir"]) if row["work_dir"] else None
    return _find_latest_safetensors(work_dir)


def get_log_path(job_id: str) -> tuple[Path, str] | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT name, work_dir FROM training_jobs WHERE id = ?", (job_id,)
        ).fetchone()
    if row is None or not row["work_dir"]:
        return None
    log_path = resolve_job_log_path(Path(row["work_dir"]))
    if log_path is None:
        return None
    return (log_path, f"{_slugify(str(row['name']))}_{job_id}.log")


def delete_job_record(job_id: str, active: _ActiveJob | None) -> bool:
    if active is not None:
        with active.lock:
            proc_running = active.process is not None and active.process.poll() is None
            task_running = active.task is not None and not active.task.done()
        if proc_running or task_running:
            raise RuntimeError("Cannot delete a running training job. Stop it first.")

    with get_conn(immediate=True) as conn:
        row = conn.execute(
            "SELECT status, work_dir FROM training_jobs WHERE id = ?", (job_id,)
        ).fetchone()
        if row is None:
            return False
        if row["status"] in ("pending", "exporting", "running"):
            raise RuntimeError("Cannot delete a running training job. Stop it first.")
        cursor = conn.execute("DELETE FROM training_jobs WHERE id = ?", (job_id,))
        deleted = cursor.rowcount > 0

    if deleted and row["work_dir"]:
        try:
            work_dir = Path(row["work_dir"]).resolve()
            jobs_root = get_jobs_dir().resolve()
            if work_dir.is_relative_to(jobs_root) and work_dir != jobs_root:
                shutil.rmtree(work_dir, ignore_errors=True)
        except OSError:
            pass
    return deleted


def update_job_fields(job_id: str, **fields: Any) -> None:
    if not fields:
        return
    invalid = set(fields) - _UPDATABLE_JOB_COLUMNS
    if invalid:
        raise ValueError(f"Unsupported training_jobs column(s): {', '.join(sorted(invalid))}")
    set_clause = ", ".join(f"{k} = ?" for k in fields)
    values = [*fields.values(), job_id]
    with get_conn() as conn:
        conn.execute(f"UPDATE training_jobs SET {set_clause} WHERE id = ?", values)


def record_metric(
    job_id: str,
    step: int,
    total_steps: int,
    loss: float,
    lr: float | None,
    steps_per_sec: float | None,
) -> TrainingMetricPoint:
    ts = _now_iso()
    eta: int | None = None
    if steps_per_sec and steps_per_sec > 0 and total_steps > step:
        eta = int((total_steps - step) / steps_per_sec)

    with get_conn() as conn:
        existing = conn.execute(
            "SELECT id FROM training_metrics WHERE job_id = ? AND step = ? "
            "ORDER BY id DESC LIMIT 1",
            (job_id, step),
        ).fetchone()
        if existing is not None:
            conn.execute(
                """
                UPDATE training_metrics
                SET loss = ?, learning_rate = ?, steps_per_sec = ?, timestamp = ?
                WHERE id = ?
                """,
                (loss, lr, steps_per_sec, ts, int(existing["id"])),
            )
        else:
            conn.execute(
                """
                INSERT INTO training_metrics
                    (job_id, step, loss, learning_rate, steps_per_sec, timestamp)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (job_id, step, loss, lr, steps_per_sec, ts),
            )
        conn.execute(
            """
            UPDATE training_jobs
            SET current_step = ?, total_steps = ?, last_loss = ?,
                steps_per_sec = ?, eta_seconds = ?
            WHERE id = ?
            """,
            (step, total_steps, loss, steps_per_sec, eta, job_id),
        )
    return TrainingMetricPoint(
        step=step,
        loss=loss,
        learning_rate=lr,
        steps_per_sec=steps_per_sec,
        timestamp=ts,
    )
