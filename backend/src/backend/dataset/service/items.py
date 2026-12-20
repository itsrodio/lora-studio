from __future__ import annotations

import json
import mimetypes
from pathlib import Path

from backend.config import get_uploads_dir
from backend.dataset.schemas import BatchResult, BatchStatusRequest, DatasetItem, DatasetItemUpdate
from backend.dataset.service.common import _now_iso, _row_to_item, parse_tags_from_caption
from backend.dataset.service.datasets import get_dataset
from backend.dataset.thumbnails import generate_thumbnail, get_thumb_path
from backend.dataset.video_media import (
    generate_video_poster,
    generate_video_sprite,
    get_sprite_path,
    guess_video_mime_type,
)
from backend.db import get_conn
from backend.path_safety import safe_subpath


def list_items(
    dataset_id: str,
    search: str | None = None,
    tag: str | None = None,
    status: str | None = None,
    quality_filter: str | None = None,
    sort_by: str | None = None,
) -> list[DatasetItem]:
    ds = get_dataset(dataset_id)
    if ds is None:
        return []

    query = "SELECT * FROM dataset_items WHERE dataset_id = ?"
    params: list[object] = [dataset_id]
    if status:
        query += " AND status = ?"
        params.append(status)
    query += " ORDER BY created_at ASC, filename ASC"

    with get_conn() as conn:
        rows = conn.execute(query, params).fetchall()

    items = [_row_to_item(dict(row), ds.target_resolution) for row in rows]
    if search:
        needle = search.lower().strip()
        items = [
            it for it in items if needle in it.filename.lower() or needle in it.caption.lower()
        ]
    if tag:
        tag_needle = tag.lower().strip()
        items = [
            it
            for it in items
            if any(t.lower() == tag_needle for t in it.tags) or tag_needle in it.caption.lower()
        ]

    if quality_filter and quality_filter != "all":
        trigger_low = ds.trigger_word.strip().lower()
        if quality_filter == "untagged":
            items = [it for it in items if not it.caption.strip() and it.status != "excluded"]
        elif quality_filter == "missing_trigger":
            if trigger_low:
                items = [
                    it
                    for it in items
                    if it.status != "excluded" and trigger_low not in it.caption.lower()
                ]
            else:
                items = []
        elif quality_filter == "low_res":
            items = [it for it in items if it.is_low_res and it.status != "excluded"]
        elif quality_filter == "blurry":
            items = [it for it in items if it.is_blurry and it.status != "excluded"]
        elif quality_filter == "high_crop_loss":
            items = [it for it in items if it.crop_loss_pct >= 15.0 and it.status != "excluded"]
        elif quality_filter == "excluded":
            items = [it for it in items if it.status == "excluded"]

    if sort_by == "filename":
        items.sort(key=lambda it: it.filename.lower())
    elif sort_by == "resolution_asc":
        items.sort(
            key=lambda it: (min(it.effective_width, it.effective_height), it.width * it.height)
        )
    elif sort_by == "resolution_desc":
        items.sort(
            key=lambda it: (min(it.effective_width, it.effective_height), it.width * it.height),
            reverse=True,
        )
    elif sort_by == "sharpness_asc":
        items.sort(key=lambda it: (it.blur_score is None, it.blur_score or 0.0))
    elif sort_by == "sharpness_desc":
        items.sort(
            key=lambda it: (it.blur_score is not None, it.blur_score or 0.0),
            reverse=True,
        )
    elif sort_by == "crop_loss_desc":
        items.sort(key=lambda it: it.crop_loss_pct, reverse=True)

    return items


def get_item(dataset_id: str, item_id: str) -> DatasetItem | None:
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM dataset_items WHERE dataset_id = ? AND id = ?",
            (dataset_id, item_id),
        ).fetchone()
    if row is None:
        return None
    return _row_to_item(dict(row), ds.target_resolution)


def update_item(
    dataset_id: str,
    item_id: str,
    payload: DatasetItemUpdate,
) -> DatasetItem | None:
    existing = get_item(dataset_id, item_id)
    if existing is None:
        return None

    caption = payload.caption if payload.caption is not None else existing.caption
    if payload.tags is not None:
        tags = [t.strip() for t in payload.tags if t.strip()]
    elif payload.caption is not None:
        tags = parse_tags_from_caption(caption)
    else:
        tags = existing.tags

    if payload.clear_crop:
        crop_json = None
    elif payload.crop is not None:
        crop_json = payload.crop.model_dump_json()
    elif existing.crop is not None:
        crop_json = existing.crop.model_dump_json()
    else:
        crop_json = None

    if payload.status is not None:
        status = payload.status
    elif payload.caption is not None and existing.status != "excluded":
        status = "tagged" if caption.strip() else "ready"
    else:
        status = existing.status

    now = _now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE dataset_items
            SET caption = ?, tags_json = ?, crop_json = ?, status = ?
            WHERE dataset_id = ? AND id = ?
            """,
            (caption, json.dumps(tags), crop_json, status, dataset_id, item_id),
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    return get_item(dataset_id, item_id)


def delete_items(dataset_id: str, item_ids: list[str]) -> int:
    if not item_ids:
        return 0
    unique_ids = list(dict.fromkeys(item_ids))
    deleted_total = 0
    files_to_unlink: list[Path] = []
    ds_uploads_root = safe_subpath(get_uploads_dir(), dataset_id)

    with get_conn(immediate=True) as conn:
        for start in range(0, len(unique_ids), 500):
            chunk = unique_ids[start : start + 500]
            placeholders = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"SELECT thumb_path, sprite_path, source_path, original_path FROM dataset_items "
                f"WHERE dataset_id = ? AND id IN ({placeholders})",
                [dataset_id, *chunk],
            ).fetchall()
            cursor = conn.execute(
                f"DELETE FROM dataset_items WHERE dataset_id = ? AND id IN ({placeholders})",
                [dataset_id, *chunk],
            )
            deleted_total += int(cursor.rowcount)
            for row in rows:
                if row["thumb_path"]:
                    files_to_unlink.append(Path(row["thumb_path"]))
                if row["sprite_path"]:
                    files_to_unlink.append(Path(row["sprite_path"]))
                for col in ("source_path", "original_path"):
                    raw_path = row[col]
                    if not raw_path:
                        continue
                    try:
                        resolved = Path(raw_path).resolve()
                        if resolved.is_relative_to(ds_uploads_root):
                            files_to_unlink.append(resolved)
                    except OSError:
                        continue
        if deleted_total:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )

    for path in files_to_unlink:
        path.unlink(missing_ok=True)
    return deleted_total


def batch_set_status(dataset_id: str, req: BatchStatusRequest) -> BatchResult:
    if not req.item_ids:
        return BatchResult(updated_count=0)
    items = list_items(dataset_id)
    selected = set(req.item_ids)
    targets = [it for it in items if it.id in selected]
    updated = 0
    with get_conn() as conn:
        for item in targets:
            next_status = req.status
            if next_status == "ready" and item.caption.strip():
                next_status = "tagged"
            if next_status != item.status:
                conn.execute(
                    "UPDATE dataset_items SET status = ? WHERE dataset_id = ? AND id = ?",
                    (next_status, dataset_id, item.id),
                )
                updated += 1
        if updated:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
    return BatchResult(updated_count=updated, matched_count=updated)


def resolve_item_thumbnail(dataset_id: str, item_id: str) -> tuple[Path, str | None]:
    """Return (file_path, media_type) for an item's thumbnail, generating it on demand."""
    item = get_item(dataset_id, item_id)
    if item is None:
        raise LookupError("Dataset item not found")
    thumb_path = get_thumb_path(item.dataset_id, item.id)
    source = Path(item.source_path)
    if not thumb_path.is_file():
        if not source.is_file():
            raise FileNotFoundError("Source media missing")
        if item.media_type == "video":
            if not generate_video_poster(source, thumb_path, item.duration_sec):
                raise FileNotFoundError("Failed to generate video poster thumbnail")
        elif not generate_thumbnail(source, thumb_path):
            return source, None
    return thumb_path, "image/webp"


def resolve_item_sprite(dataset_id: str, item_id: str) -> tuple[Path, str]:
    """Return (sprite_path, media_type) for a video item's hover-scrubbing sprite."""
    item = get_item(dataset_id, item_id)
    if item is None:
        raise LookupError("Dataset item not found")
    if item.media_type != "video":
        raise FileNotFoundError("Sprite sheet is only available for video clips")
    sprite_path = get_sprite_path(item.dataset_id, item.id)
    if not sprite_path.is_file():
        source = Path(item.source_path)
        if not source.is_file():
            raise FileNotFoundError("Source video missing")
        if not generate_video_sprite(source, sprite_path, item.duration_sec):
            raise FileNotFoundError("Failed to generate video sprite sheet")
    return sprite_path, "image/webp"


def resolve_item_media(dataset_id: str, item_id: str) -> tuple[Path, str]:
    """Return the verified on-disk media path and MIME type for streaming."""
    item = get_item(dataset_id, item_id)
    if item is None:
        raise LookupError("Dataset item not found")
    source = Path(item.source_path)
    if not source.is_file():
        raise FileNotFoundError("Source media missing")
    if item.media_type == "video":
        return source, guess_video_mime_type(source)
    guessed, _ = mimetypes.guess_type(source.name)
    return source, guessed or "application/octet-stream"


def resolve_item_image(dataset_id: str, item_id: str) -> Path:
    """Return the verified on-disk source image path for an item."""
    item = get_item(dataset_id, item_id)
    if item is None:
        raise LookupError("Dataset item not found")
    source = Path(item.source_path)
    if not source.is_file():
        raise FileNotFoundError("Source image missing")
    return source


def resolve_item_original(dataset_id: str, item_id: str) -> Path:
    """Return the verified on-disk original backup image path for an item."""
    item = get_item(dataset_id, item_id)
    if item is None:
        raise LookupError("Dataset item not found")
    if not item.original_path:
        raise FileNotFoundError("Original backup image not found")
    original = Path(item.original_path)
    if not original.is_file():
        raise FileNotFoundError("Original backup image not found")
    return original
