from __future__ import annotations

import asyncio
import shutil
import sqlite3
import uuid

from backend.config import get_thumbs_dir, get_uploads_dir
from backend.dataset.schemas import DatasetCreate, DatasetSummary, DatasetUpdate
from backend.dataset.service.common import (
    _BATCH_UNDO_LOCK,
    _BATCH_UNDO_STORE,
    DatasetNotFoundError,
    _now_iso,
)
from backend.db import get_conn
from backend.path_safety import safe_subpath

_SUMMARY_SELECT_SQL = """
    SELECT
        d.*,
        COALESCE(item_stats.item_count, 0) AS item_count,
        COALESCE(item_stats.tagged_count, 0) AS tagged_count,
        COALESCE(item_stats.excluded_count, 0) AS excluded_count,
        COALESCE(job_stats.run_count, 0) AS run_count,
        COALESCE(job_stats.artifact_count, 0) AS artifact_count,
        COALESCE(job_stats.active_run_count, 0) AS active_run_count
    FROM datasets d
    LEFT JOIN (
        SELECT
            dataset_id,
            COUNT(id) AS item_count,
            SUM(CASE WHEN TRIM(caption) != '' AND status != 'excluded' THEN 1 ELSE 0 END)
                AS tagged_count,
            SUM(CASE WHEN status = 'excluded' THEN 1 ELSE 0 END) AS excluded_count
        FROM dataset_items
        GROUP BY dataset_id
    ) item_stats ON item_stats.dataset_id = d.id
    LEFT JOIN (
        SELECT
            dataset_id,
            COUNT(id) AS run_count,
            SUM(CASE WHEN output_path IS NOT NULL AND TRIM(output_path) != '' THEN 1 ELSE 0 END)
                AS artifact_count,
            SUM(CASE WHEN status IN ('pending', 'exporting', 'running') THEN 1 ELSE 0 END)
                AS active_run_count
        FROM training_jobs
        GROUP BY dataset_id
    ) job_stats ON job_stats.dataset_id = d.id
"""


def _row_to_summary(row: sqlite3.Row) -> DatasetSummary:
    return DatasetSummary(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        trigger_word=row["trigger_word"],
        target_resolution=row["target_resolution"],
        modality=row["modality"] or "image",
        item_count=int(row["item_count"] or 0),
        tagged_count=int(row["tagged_count"] or 0),
        excluded_count=int(row["excluded_count"] or 0),
        run_count=int(row["run_count"] or 0),
        artifact_count=int(row["artifact_count"] or 0),
        active_run_count=int(row["active_run_count"] or 0),
        pinned=bool(row["pinned"]),
        pinned_at=row["pinned_at"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def list_datasets() -> list[DatasetSummary]:
    with get_conn() as conn:
        rows = conn.execute(
            f"{_SUMMARY_SELECT_SQL} "
            "ORDER BY d.pinned DESC, COALESCE(d.pinned_at, '') DESC, d.updated_at DESC"
        ).fetchall()

    return [_row_to_summary(row) for row in rows]


def get_dataset(dataset_id: str) -> DatasetSummary | None:
    with get_conn() as conn:
        row = conn.execute(f"{_SUMMARY_SELECT_SQL} WHERE d.id = ?", (dataset_id,)).fetchone()
    if row is None:
        return None
    return _row_to_summary(row)


def create_dataset(payload: DatasetCreate) -> DatasetSummary:
    dataset_id = uuid.uuid4().hex[:12]
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO datasets
                (id, name, description, trigger_word, target_resolution, modality,
                 created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dataset_id,
                payload.name.strip(),
                payload.description.strip(),
                payload.trigger_word.strip(),
                payload.target_resolution,
                payload.modality,
                now,
                now,
            ),
        )
    summary = get_dataset(dataset_id)
    assert summary is not None
    return summary


def update_dataset(dataset_id: str, payload: DatasetUpdate) -> DatasetSummary | None:
    existing = get_dataset(dataset_id)
    if existing is None:
        return None
    has_content_changes = any(
        value is not None
        for value in (
            payload.name,
            payload.description,
            payload.trigger_word,
            payload.target_resolution,
        )
    )
    now = _now_iso()
    next_updated_at = now if has_content_changes else existing.updated_at

    if payload.pinned is None:
        next_pinned = existing.pinned
        next_pinned_at = existing.pinned_at
    elif payload.pinned:
        next_pinned = True
        next_pinned_at = existing.pinned_at if existing.pinned and existing.pinned_at else now
    else:
        next_pinned = False
        next_pinned_at = None

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE datasets
            SET name = ?, description = ?, trigger_word = ?, target_resolution = ?,
                pinned = ?, pinned_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload.name.strip() if payload.name is not None else existing.name,
                (
                    payload.description.strip()
                    if payload.description is not None
                    else existing.description
                ),
                (
                    payload.trigger_word.strip()
                    if payload.trigger_word is not None
                    else existing.trigger_word
                ),
                (
                    payload.target_resolution
                    if payload.target_resolution is not None
                    else existing.target_resolution
                ),
                int(next_pinned),
                next_pinned_at,
                next_updated_at,
                dataset_id,
            ),
        )
    return get_dataset(dataset_id)


def delete_dataset(dataset_id: str) -> bool:
    with _BATCH_UNDO_LOCK:
        _BATCH_UNDO_STORE.pop(dataset_id, None)
    with get_conn(immediate=True) as conn:
        cursor = conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        deleted = cursor.rowcount > 0
    if deleted:
        for base in (get_uploads_dir(), get_thumbs_dir()):
            try:
                target_dir = safe_subpath(base, dataset_id)
            except ValueError:
                continue
            shutil.rmtree(target_dir, ignore_errors=True)
    return deleted


async def delete_dataset_with_workers(dataset_id: str) -> None:
    """Stop any running worker jobs for the dataset and remove it from DB and disk."""
    from backend.dataset.autocrop_manager import autocrop_manager
    from backend.dataset.autotag_manager import autotag_manager
    from backend.dataset.upscale_manager import upscale_manager
    from backend.dataset.upscale_preview_manager import upscale_preview_manager
    from backend.dataset.video_caption_manager import video_caption_manager
    from backend.dataset.video_fps_manager import video_fps_manager
    from backend.dataset.video_split_manager import video_split_manager

    if await asyncio.to_thread(get_dataset, dataset_id) is None:
        raise DatasetNotFoundError("Dataset not found")
    await asyncio.gather(
        autotag_manager.stop_and_clear(dataset_id),
        autocrop_manager.stop_and_clear(dataset_id),
        upscale_manager.stop_and_clear(dataset_id),
        upscale_preview_manager.discard_for_dataset(dataset_id),
        video_split_manager.stop_and_clear(dataset_id),
        video_fps_manager.stop_and_clear(dataset_id),
        video_caption_manager.stop_and_clear(dataset_id),
        return_exceptions=True,
    )
    if not await asyncio.to_thread(delete_dataset, dataset_id):
        raise DatasetNotFoundError("Dataset not found")
