from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from backend.dataset.analysis import DEFAULT_BLUR_THRESHOLD
from backend.dataset.buckets import (
    assign_bucket,
    bucket_low_res_threshold,
    effective_dimensions,
    low_res_threshold,
)
from backend.dataset.schemas import CropBox, DatasetItem

_MAX_USER_REGEX_LENGTH = 512


@dataclass
class _CaptionUndoEntry:
    item_id: str
    caption: str
    tags_json: str
    status: str


@dataclass
class _CaptionUndoSnapshot:
    label: str
    entries: list[_CaptionUndoEntry]


class DatasetNotFoundError(ValueError):
    """Raised when an operation references a non-existent dataset."""


# Per-dataset single-step undo snapshot for batch text edits
_BATCH_UNDO_STORE: dict[str, _CaptionUndoSnapshot] = {}
_BATCH_UNDO_LOCK = threading.Lock()


def clear_batch_undo_store() -> None:
    with _BATCH_UNDO_LOCK:
        _BATCH_UNDO_STORE.clear()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def parse_tags_from_caption(caption: str) -> list[str]:
    if not caption.strip():
        return []
    parts = [part.strip() for part in caption.split(",")]
    seen: set[str] = set()
    tags: list[str] = []
    for part in parts:
        key = part.lower()
        if part and key not in seen:
            seen.add(key)
            tags.append(part)
    return tags


def bucket_fps_value(fps: float) -> tuple[float, str]:
    """Normalize a clip's FPS into a canonical bucket value and display label."""
    rounded = round(fps)
    if abs(fps - rounded) <= 0.15:
        return float(rounded), f"{rounded} fps"
    val = round(fps, 1)
    return val, f"{val:.1f} fps"


def _row_to_item(row: dict, target_resolution: int) -> DatasetItem:
    crop_data = json.loads(row["crop_json"]) if row["crop_json"] else None
    crop = CropBox.model_validate(crop_data) if crop_data else None
    bucket, loss_pct = assign_bucket(row["width"], row["height"], target_resolution, crop)
    eff_w_f, eff_h_f = effective_dimensions(row["width"], row["height"], crop)
    eff_w = max(1, int(round(eff_w_f)))
    eff_h = max(1, int(round(eff_h_f)))
    min_res = bucket_low_res_threshold(bucket, low_res_threshold(target_resolution))
    is_low_res = min(eff_w, eff_h) < min_res

    thumb_path = Path(row["thumb_path"]) if row["thumb_path"] else None
    has_thumb = bool(thumb_path and thumb_path.is_file())
    tags = json.loads(row["tags_json"]) if row["tags_json"] else []

    original_path = row.get("original_path")
    has_original_backup = bool(original_path and Path(original_path).is_file())
    blur_score = float(row["blur_score"]) if row.get("blur_score") is not None else None
    is_blurry = blur_score is not None and blur_score < DEFAULT_BLUR_THRESHOLD

    media_type = "video" if row.get("media_type") == "video" else "image"
    sprite_path = Path(row["sprite_path"]) if row.get("sprite_path") else None
    has_sprite = bool(sprite_path and sprite_path.is_file())
    duration_sec = float(row["duration_sec"]) if row.get("duration_sec") is not None else None
    fps = float(row["fps"]) if row.get("fps") is not None else None
    frame_count = int(row["frame_count"]) if row.get("frame_count") is not None else None
    trim_start_sec = float(row["trim_start_sec"]) if row.get("trim_start_sec") is not None else None
    trim_end_sec = float(row["trim_end_sec"]) if row.get("trim_end_sec") is not None else None
    is_video = media_type == "video"
    is_trimmed = False
    effective_duration_sec: float | None = None
    effective_frame_count: int | None = None
    if is_video and duration_sec is not None:
        eff_start = trim_start_sec if trim_start_sec is not None else 0.0
        eff_end = trim_end_sec if trim_end_sec is not None else duration_sec
        is_trimmed = bool(
            duration_sec > 0.0 and (eff_start > 0.05 or eff_end < duration_sec - 0.05)
        )
        effective_duration_sec = round(max(0.0, eff_end - eff_start), 3)
        if is_trimmed:
            if fps and fps > 0.0:
                effective_frame_count = max(1, int(round(effective_duration_sec * fps)))
            elif frame_count and duration_sec > 0.0:
                effective_frame_count = max(
                    1, int(round(frame_count * (effective_duration_sec / duration_sec)))
                )
            else:
                effective_frame_count = frame_count
        else:
            effective_frame_count = frame_count

    return DatasetItem(
        id=row["id"],
        dataset_id=row["dataset_id"],
        source_path=row["source_path"],
        original_path=original_path,
        has_original_backup=has_original_backup,
        filename=row["filename"],
        width=row["width"],
        height=row["height"],
        effective_width=eff_w,
        effective_height=eff_h,
        aspect_ratio=round(float(row["aspect_ratio"]), 3),
        bucket_label=bucket.label,
        caption=row["caption"],
        tags=tags,
        crop=crop,
        has_thumb=has_thumb,
        thumb_url=f"/api/datasets/{row['dataset_id']}/items/{row['id']}/thumb",
        image_url=f"/api/datasets/{row['dataset_id']}/items/{row['id']}/image",
        original_url=(
            f"/api/datasets/{row['dataset_id']}/items/{row['id']}/original"
            if has_original_backup
            else None
        ),
        media_type=media_type,
        duration_sec=duration_sec,
        fps=fps,
        frame_count=frame_count,
        trim_start_sec=trim_start_sec,
        trim_end_sec=trim_end_sec,
        effective_duration_sec=effective_duration_sec,
        effective_frame_count=effective_frame_count,
        is_trimmed=is_trimmed,
        has_sprite=has_sprite,
        sprite_url=(
            f"/api/datasets/{row['dataset_id']}/items/{row['id']}/sprite" if is_video else None
        ),
        media_url=(
            f"/api/datasets/{row['dataset_id']}/items/{row['id']}/media" if is_video else None
        ),
        status=row["status"],
        file_size=row["file_size"],
        crop_loss_pct=loss_pct,
        is_low_res=is_low_res,
        blur_score=blur_score,
        is_blurry=is_blurry,
        dhash=row.get("dhash"),
        sha256=row.get("sha256"),
        created_at=row["created_at"],
    )
