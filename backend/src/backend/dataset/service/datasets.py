from __future__ import annotations

import asyncio
import shutil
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


def list_datasets() -> list[DatasetSummary]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT
                d.*,
                COUNT(i.id) AS item_count,
                SUM(CASE WHEN TRIM(i.caption) != '' AND i.status != 'excluded' THEN 1 ELSE 0 END)
                    AS tagged_count,
                SUM(CASE WHEN i.status = 'excluded' THEN 1 ELSE 0 END) AS excluded_count
            FROM datasets d
            LEFT JOIN dataset_items i ON i.dataset_id = d.id
            GROUP BY d.id
            ORDER BY d.updated_at DESC
            """
        ).fetchall()

    return [
        DatasetSummary(
            id=row["id"],
            name=row["name"],
            description=row["description"],
            trigger_word=row["trigger_word"],
            target_resolution=row["target_resolution"],
            item_count=int(row["item_count"] or 0),
            tagged_count=int(row["tagged_count"] or 0),
            excluded_count=int(row["excluded_count"] or 0),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
        for row in rows
    ]


def get_dataset(dataset_id: str) -> DatasetSummary | None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT
                d.*,
                COUNT(i.id) AS item_count,
                SUM(CASE WHEN TRIM(i.caption) != '' AND i.status != 'excluded' THEN 1 ELSE 0 END)
                    AS tagged_count,
                SUM(CASE WHEN i.status = 'excluded' THEN 1 ELSE 0 END) AS excluded_count
            FROM datasets d
            LEFT JOIN dataset_items i ON i.dataset_id = d.id
            WHERE d.id = ?
            GROUP BY d.id
            """,
            (dataset_id,),
        ).fetchone()
    if row is None:
        return None
    return DatasetSummary(
        id=row["id"],
        name=row["name"],
        description=row["description"],
        trigger_word=row["trigger_word"],
        target_resolution=row["target_resolution"],
        item_count=int(row["item_count"] or 0),
        tagged_count=int(row["tagged_count"] or 0),
        excluded_count=int(row["excluded_count"] or 0),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def create_dataset(payload: DatasetCreate) -> DatasetSummary:
    dataset_id = uuid.uuid4().hex[:12]
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO datasets
                (id, name, description, trigger_word, target_resolution, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                dataset_id,
                payload.name.strip(),
                payload.description.strip(),
                payload.trigger_word.strip(),
                payload.target_resolution,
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
    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE datasets
            SET name = ?, description = ?, trigger_word = ?, target_resolution = ?, updated_at = ?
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
                now,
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

    if await asyncio.to_thread(get_dataset, dataset_id) is None:
        raise DatasetNotFoundError("Dataset not found")
    await asyncio.gather(
        autotag_manager.stop_and_clear(dataset_id),
        autocrop_manager.stop_and_clear(dataset_id),
        upscale_manager.stop_and_clear(dataset_id),
        upscale_preview_manager.discard_for_dataset(dataset_id),
        return_exceptions=True,
    )
    if not await asyncio.to_thread(delete_dataset, dataset_id):
        raise DatasetNotFoundError("Dataset not found")
