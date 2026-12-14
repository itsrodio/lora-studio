from __future__ import annotations

import json
import re
import shutil
import statistics
import threading
import uuid
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import regex
from PIL import Image, ImageOps

from backend.config import get_thumbs_dir, get_uploads_dir
from backend.dataset.analysis import (
    DEFAULT_BLUR_THRESHOLD,
    DEFAULT_VLM_BLACKLIST,
    analyze_image_file,
    classify_shot_framing,
    clean_caption_text,
    collapse_repeated_commas,
    estimate_clip_tokens,
    extract_caption_terms,
    hamming_distance,
    has_vlm_filler,
)
from backend.dataset.archives import (
    extract_archive,
    is_ignored_metadata_path,
    is_supported_archive,
    is_unsupported_archive,
    sanitize_relative_path,
)
from backend.dataset.buckets import (
    assign_bucket,
    effective_dimensions,
    get_buckets_for_resolution,
    low_res_threshold,
)
from backend.dataset.schemas import (
    AnalyzeDatasetResult,
    BatchCleanRequest,
    BatchPreviewSample,
    BatchReplaceRequest,
    BatchResult,
    BatchStatusRequest,
    BatchTriggerWordRequest,
    BatchUndoStatus,
    BucketDistributionResponse,
    BucketStat,
    CaptionHealthStats,
    CropBox,
    DatasetAnalyticsResponse,
    DatasetCreate,
    DatasetItem,
    DatasetItemUpdate,
    DatasetSummary,
    DatasetUpdate,
    DuplicateGroup,
    DuplicateItemInfo,
    DuplicatesResponse,
    FramingStat,
    HealthWarning,
    ImageTransformRequest,
    ImportResult,
    ItemBucketAssignment,
    OrientationStat,
    ResolutionHealthStats,
    TagFrequency,
    TagFrequencyMode,
)
from backend.dataset.thumbnails import (
    generate_thumbnail,
    get_thumb_path,
    is_supported_image,
    read_sidecar_caption,
    schedule_thumbnail_generation,
)
from backend.db import get_conn
from backend.path_safety import resolve_local_user_path, safe_relpath, safe_subpath

_MAX_USER_REGEX_LENGTH = 512
_USER_REGEX_TIMEOUT_SECONDS = 0.5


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


def _row_to_item(row: dict, target_resolution: int) -> DatasetItem:
    crop_data = json.loads(row["crop_json"]) if row["crop_json"] else None
    crop = CropBox.model_validate(crop_data) if crop_data else None
    bucket, loss_pct = assign_bucket(row["width"], row["height"], target_resolution, crop)
    eff_w_f, eff_h_f = effective_dimensions(row["width"], row["height"], crop)
    eff_w = max(1, int(round(eff_w_f)))
    eff_h = max(1, int(round(eff_h_f)))
    min_res = low_res_threshold(target_resolution)
    is_low_res = min(eff_w, eff_h) < min_res

    thumb_path = Path(row["thumb_path"]) if row["thumb_path"] else None
    has_thumb = bool(thumb_path and thumb_path.is_file())
    tags = json.loads(row["tags_json"]) if row["tags_json"] else []

    original_path = row.get("original_path")
    has_original_backup = bool(original_path and Path(original_path).is_file())
    blur_score = float(row["blur_score"]) if row.get("blur_score") is not None else None
    is_blurry = blur_score is not None and blur_score < DEFAULT_BLUR_THRESHOLD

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


def ingest_image_file(
    dataset_id: str,
    target_resolution: int,
    image_path: Path,
    existing_paths: set[str],
) -> tuple[DatasetItem | None, str | None]:
    resolved = str(image_path.resolve())
    if resolved in existing_paths:
        return None, None

    try:
        width, height, sha256, dhash, blur_score = analyze_image_file(image_path)
    except Exception as exc:
        return None, f"{image_path.name}: {exc}"

    item_id = uuid.uuid4().hex[:12]
    caption = read_sidecar_caption(image_path)
    tags = parse_tags_from_caption(caption)
    bucket, _ = assign_bucket(width, height, target_resolution)
    thumb_path = get_thumb_path(dataset_id, item_id)
    file_size = image_path.stat().st_size if image_path.exists() else 0
    aspect_ratio = width / max(height, 1)
    status = "tagged" if caption else "ready"
    now = _now_iso()

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO dataset_items (
                id, dataset_id, source_path, original_path, filename, width, height, aspect_ratio,
                bucket_label, caption, tags_json, crop_json, thumb_path, status,
                file_size, sha256, dhash, blur_score, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                dataset_id,
                resolved,
                None,
                image_path.name,
                width,
                height,
                aspect_ratio,
                bucket.label,
                caption,
                json.dumps(tags),
                None,
                str(thumb_path),
                status,
                file_size,
                sha256,
                dhash,
                blur_score,
                now,
            ),
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    existing_paths.add(resolved)
    schedule_thumbnail_generation(image_path, thumb_path)
    item = get_item(dataset_id, item_id)
    return item, None


def import_folder(dataset_id: str, folder_path: str, recursive: bool = False) -> ImportResult:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    root = resolve_local_user_path(folder_path)
    if not root.is_dir():
        raise FileNotFoundError(f"Folder does not exist: {root}")

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (ds.id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    iterator = root.rglob("*") if recursive else root.iterdir()
    candidates = sorted(p for p in iterator if is_supported_image(p))

    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []

    for img_path in candidates:
        item, err = ingest_image_file(ds.id, ds.target_resolution, img_path, existing_paths)
        if err:
            errors.append(err)
        elif item is None:
            skipped += 1
        else:
            imported.append(item)

    return ImportResult(
        imported_count=len(imported),
        skipped_count=skipped,
        errors=errors,
        items=imported,
    )


def _ingest_archive_file(
    dataset_id: str,
    target_resolution: int,
    archive_path: Path,
    existing_paths: set[str],
) -> tuple[list[DatasetItem], int, list[str]]:
    extract_dir = safe_subpath(get_uploads_dir(), dataset_id, f"archive_{uuid.uuid4().hex[:8]}")
    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []

    try:
        extract_archive(archive_path, extract_dir)
    except Exception as exc:
        shutil.rmtree(extract_dir, ignore_errors=True)
        return [], 0, [f"{archive_path.name}: {exc}"]

    for entry in sorted(extract_dir.rglob("*")):
        if not entry.is_file():
            continue
        rel_parts = entry.relative_to(extract_dir).parts
        if is_ignored_metadata_path(rel_parts):
            entry.unlink(missing_ok=True)
            continue
        if is_supported_image(entry):
            item, err = ingest_image_file(dataset_id, target_resolution, entry, existing_paths)
            if err:
                entry.unlink(missing_ok=True)
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif entry.suffix.lower() in {".txt", ".json", ".jsonl"}:
            continue
        else:
            entry.unlink(missing_ok=True)
            skipped += 1

    if not imported:
        shutil.rmtree(extract_dir, ignore_errors=True)

    return imported, skipped, errors


def import_paths(
    dataset_id: str,
    paths: list[str],
    recursive: bool = True,
) -> ImportResult:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []

    for raw_path in paths:
        target = resolve_local_user_path(raw_path)
        if not target.exists():
            errors.append(f"Path does not exist: {target}")
            continue

        if target.is_dir():
            iterator = target.rglob("*") if recursive else target.iterdir()
            for entry in sorted(iterator):
                if not entry.is_file():
                    continue
                if is_ignored_metadata_path(entry.relative_to(target).parts):
                    continue
                if is_supported_image(entry):
                    item, err = ingest_image_file(
                        ds.id, ds.target_resolution, entry, existing_paths
                    )
                    if err:
                        errors.append(err)
                    elif item is None:
                        skipped += 1
                    else:
                        imported.append(item)
                elif is_supported_archive(entry):
                    arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                        ds.id, ds.target_resolution, entry, existing_paths
                    )
                    imported.extend(arch_items)
                    skipped += arch_skipped
                    errors.extend(arch_errors)
                elif is_unsupported_archive(entry):
                    errors.append(
                        f"{entry.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
                    )
            continue

        if is_supported_image(target):
            item, err = ingest_image_file(ds.id, ds.target_resolution, target, existing_paths)
            if err:
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif is_supported_archive(target):
            arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                ds.id, ds.target_resolution, target, existing_paths
            )
            imported.extend(arch_items)
            skipped += arch_skipped
            errors.extend(arch_errors)
        elif is_unsupported_archive(target):
            errors.append(
                f"{target.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
            )
        elif target.suffix.lower() in {".txt", ".json", ".jsonl"}:
            continue
        else:
            skipped += 1

    return ImportResult(
        imported_count=len(imported),
        skipped_count=skipped,
        errors=errors,
        items=imported,
    )


def import_staged_dir(
    dataset_id: str,
    batch_dir: Path,
    staged_archives: list[Path],
    *,
    initial_errors: list[str] | None = None,
    initial_skipped: int = 0,
) -> ImportResult:
    ds = get_dataset(dataset_id)
    if ds is None:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise DatasetNotFoundError("Dataset not found")

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    imported: list[DatasetItem] = []
    skipped = initial_skipped
    errors: list[str] = list(initial_errors or [])

    for archive_path in staged_archives:
        extract_target = batch_dir / f"_extracted_{uuid.uuid4().hex[:6]}"
        try:
            extract_archive(archive_path, extract_target)
        except Exception as exc:
            shutil.rmtree(extract_target, ignore_errors=True)
            errors.append(f"{archive_path.name}: {exc}")
        finally:
            archive_path.unlink(missing_ok=True)

    for entry in sorted(batch_dir.rglob("*")):
        if not entry.is_file():
            continue
        if is_ignored_metadata_path(entry.relative_to(batch_dir).parts):
            entry.unlink(missing_ok=True)
            continue
        if is_supported_image(entry):
            item, err = ingest_image_file(dataset_id, ds.target_resolution, entry, existing_paths)
            if err:
                entry.unlink(missing_ok=True)
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif entry.suffix.lower() in {".txt", ".json", ".jsonl"}:
            continue
        else:
            entry.unlink(missing_ok=True)
            skipped += 1

    if not imported:
        shutil.rmtree(batch_dir, ignore_errors=True)

    return ImportResult(
        imported_count=len(imported),
        skipped_count=skipped,
        errors=errors,
        items=imported,
    )


def import_uploaded_files(
    dataset_id: str,
    files: list[tuple[str, bytes]],
) -> ImportResult:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    batch_dir = safe_subpath(get_uploads_dir(), ds.id, f"batch_{uuid.uuid4().hex[:8]}")
    batch_dir.mkdir(parents=True, exist_ok=True)
    batch_root = batch_dir.resolve()

    skipped = 0
    errors: list[str] = []
    staged_archives: list[Path] = []

    for filename, content in files:
        rel = sanitize_relative_path(filename)
        if rel is None:
            continue
        try:
            dest = safe_relpath(batch_root, rel)
        except ValueError:
            skipped += 1
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)

        if is_supported_archive(dest):
            staged_archives.append(dest)
        elif is_unsupported_archive(dest):
            dest.unlink(missing_ok=True)
            errors.append(f"{dest.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)")

    return import_staged_dir(
        dataset_id,
        batch_dir,
        staged_archives,
        initial_errors=errors,
        initial_skipped=skipped,
    )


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


def prepare_managed_edit_target(dataset_id: str, item: DatasetItem) -> tuple[Path, Path]:
    """Ensure modifying an item never destroys the user's original image.

    Returns (target_write_path, original_backup_path).
    - If the source lives outside LoRA Studio's uploads dir, keep it untouched as original_path
      and redirect writes to a managed edited copy inside uploads/{dataset_id}/edited/.
    - If the source already lives inside uploads dir and no backup exists yet, snapshot it once
      into uploads/{dataset_id}/originals/.
    """
    source = Path(item.source_path).resolve()
    uploads_root = get_uploads_dir().resolve()
    is_managed = source.is_relative_to(uploads_root)

    if item.original_path and Path(item.original_path).is_file():
        return source, Path(item.original_path).resolve()

    if not is_managed:
        edited_dir = safe_subpath(uploads_root, dataset_id, "edited")
        edited_dir.mkdir(parents=True, exist_ok=True)
        suffix = source.suffix or ".png"
        target = safe_subpath(edited_dir, f"{item.id}{suffix}")
        return target, source

    originals_dir = safe_subpath(uploads_root, dataset_id, "originals")
    originals_dir.mkdir(parents=True, exist_ok=True)
    suffix = source.suffix or ".png"
    backup = safe_subpath(originals_dir, f"{item.id}{suffix}")
    if not backup.exists():
        shutil.copy2(source, backup)
    return source, backup


def commit_modified_item_image(
    dataset_id: str,
    item_id: str,
    new_source_path: Path,
    original_backup_path: Path | None,
    *,
    clear_crop: bool = True,
) -> DatasetItem | None:
    """Re-analyze and persist updated image file metadata + regenerate thumbnail."""
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    new_w, new_h, sha256, dhash, blur_score = analyze_image_file(new_source_path)
    thumb_path = get_thumb_path(dataset_id, item_id)
    generate_thumbnail(new_source_path, thumb_path)

    file_size = new_source_path.stat().st_size if new_source_path.exists() else 0
    aspect_ratio = new_w / max(new_h, 1)
    effective_crop: CropBox | None = None
    if not clear_crop:
        existing_item = get_item(dataset_id, item_id)
        if existing_item is not None:
            effective_crop = existing_item.crop
    bucket, _ = assign_bucket(new_w, new_h, ds.target_resolution, effective_crop)
    now = _now_iso()

    with get_conn() as conn:
        if clear_crop:
            conn.execute(
                """
                UPDATE dataset_items
                SET source_path = ?, original_path = ?, width = ?, height = ?, aspect_ratio = ?,
                    bucket_label = ?, crop_json = NULL, file_size = ?,
                    sha256 = ?, dhash = ?, blur_score = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (
                    str(new_source_path.resolve()),
                    str(original_backup_path.resolve()) if original_backup_path else None,
                    new_w,
                    new_h,
                    aspect_ratio,
                    bucket.label,
                    file_size,
                    sha256,
                    dhash,
                    blur_score,
                    dataset_id,
                    item_id,
                ),
            )
        else:
            conn.execute(
                """
                UPDATE dataset_items
                SET source_path = ?, original_path = ?, width = ?, height = ?, aspect_ratio = ?,
                    bucket_label = ?, file_size = ?, sha256 = ?, dhash = ?, blur_score = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (
                    str(new_source_path.resolve()),
                    str(original_backup_path.resolve()) if original_backup_path else None,
                    new_w,
                    new_h,
                    aspect_ratio,
                    bucket.label,
                    file_size,
                    sha256,
                    dhash,
                    blur_score,
                    dataset_id,
                    item_id,
                ),
            )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    return get_item(dataset_id, item_id)


def transform_item_image(
    dataset_id: str,
    item_id: str,
    payload: ImageTransformRequest,
) -> DatasetItem | None:
    ds = get_dataset(dataset_id)
    if ds is None:
        return None
    existing = get_item(dataset_id, item_id)
    if existing is None:
        return None

    if payload.operation == "revert_original":
        if not existing.original_path or not Path(existing.original_path).is_file():
            raise ValueError("No original image backup available to revert")
        orig = Path(existing.original_path).resolve()
        cur = Path(existing.source_path).resolve()
        uploads_root = get_uploads_dir().resolve()
        cleanup_after_commit: Path | None = None
        if orig.is_relative_to(uploads_root) and cur.is_relative_to(uploads_root) and cur != orig:
            tmp_restore = cur.with_name(f".{cur.stem}.{uuid.uuid4().hex[:8]}.tmp{cur.suffix}")
            try:
                shutil.copy2(orig, tmp_restore)
                tmp_restore.replace(cur)
            except Exception:
                tmp_restore.unlink(missing_ok=True)
                raise
            restored_path = cur
            cleanup_after_commit = orig
        else:
            # External original -> point source_path back; clean edited copy after DB commit
            restored_path = orig
            if cur.is_relative_to(uploads_root) and cur != orig:
                cleanup_after_commit = cur
        result = commit_modified_item_image(
            existing.dataset_id, existing.id, restored_path, None, clear_crop=True
        )
        if cleanup_after_commit is not None:
            cleanup_after_commit.unlink(missing_ok=True)
        return result

    source = Path(existing.source_path)
    if not source.is_file():
        raise FileNotFoundError(f"Source image missing: {source}")

    target_path, backup_path = prepare_managed_edit_target(existing.dataset_id, existing)

    with Image.open(source) as raw:
        img = ImageOps.exif_transpose(raw)
        if payload.operation == "rotate_cw":
            img = img.transpose(Image.Transpose.ROTATE_270)
        elif payload.operation == "rotate_ccw":
            img = img.transpose(Image.Transpose.ROTATE_90)
        elif payload.operation == "flip_horizontal":
            img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        elif payload.operation == "flip_vertical":
            img = img.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        elif payload.operation == "apply_crop":
            crop = payload.crop or existing.crop
            if crop is None:
                raise ValueError("No crop frame specified")
            orig_w, orig_h = img.size
            left = max(0, min(orig_w - 1, round(crop.x * orig_w)))
            top = max(0, min(orig_h - 1, round(crop.y * orig_h)))
            right = max(left + 1, min(orig_w, round((crop.x + crop.width) * orig_w)))
            bottom = max(top + 1, min(orig_h, round((crop.y + crop.height) * orig_h)))
            img = img.crop((left, top, right, bottom))

        suffix = target_path.suffix.lower()
        temp_path = target_path.with_name(
            f".{target_path.stem}.{uuid.uuid4().hex[:8]}.tmp{target_path.suffix}"
        )
        try:
            if suffix in {".jpg", ".jpeg"}:
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                img.save(temp_path, format="JPEG", quality=95)
            elif suffix == ".webp":
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
                img.save(temp_path, format="WEBP", quality=95)
            elif suffix == ".png":
                if img.mode not in ("RGB", "RGBA", "L"):
                    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
                img.save(temp_path, format="PNG")
            elif suffix == ".bmp":
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                img.save(temp_path, format="BMP")
            elif suffix in {".tif", ".tiff"}:
                img.save(temp_path, format="TIFF")
            else:
                img.save(temp_path)
            temp_path.replace(target_path)
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    return commit_modified_item_image(
        existing.dataset_id, existing.id, target_path, backup_path, clear_crop=True
    )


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
                f"SELECT thumb_path, source_path, original_path FROM dataset_items "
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


def get_batch_undo_status(dataset_id: str) -> BatchUndoStatus:
    with _BATCH_UNDO_LOCK:
        snap = _BATCH_UNDO_STORE.get(dataset_id)
    if snap is None or not snap.entries:
        return BatchUndoStatus(can_undo=False)
    return BatchUndoStatus(
        can_undo=True,
        label=snap.label,
        affected_count=len(snap.entries),
    )


def undo_last_batch_caption(dataset_id: str) -> BatchResult:
    with _BATCH_UNDO_LOCK:
        snap = _BATCH_UNDO_STORE.pop(dataset_id, None)
    if snap is None or not snap.entries:
        return BatchResult(updated_count=0, can_undo=False)

    restored = 0
    with get_conn(immediate=True) as conn:
        for entry in snap.entries:
            cursor = conn.execute(
                """
                UPDATE dataset_items
                SET caption = ?, tags_json = ?, status = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (entry.caption, entry.tags_json, entry.status, dataset_id, entry.item_id),
            )
            restored += int(cursor.rowcount)
        if restored:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
    return BatchResult(updated_count=restored, matched_count=restored, can_undo=False)


def _has_trigger_at_start(caption: str, trigger: str) -> bool:
    escaped = re.escape(trigger)
    suffix = r"(?![a-zA-Z0-9])" if trigger[-1].isalnum() else ""
    return re.match(rf"^{escaped}{suffix}", caption, re.IGNORECASE) is not None


def _has_trigger_at_end(caption: str, trigger: str) -> bool:
    escaped = re.escape(trigger)
    prefix = r"(?<![a-zA-Z0-9])" if trigger[0].isalnum() else ""
    return re.search(rf"{prefix}{escaped}$", caption, re.IGNORECASE) is not None


def _remove_trigger_phrase(caption: str, trigger: str) -> str:
    parts = [p.strip() for p in caption.split(",") if p.strip()]
    filtered = [p for p in parts if p.lower() != trigger.lower()]
    if len(filtered) != len(parts):
        return ", ".join(filtered)
    escaped = re.escape(trigger)
    prefix = r"(?<![a-zA-Z0-9])" if trigger[0].isalnum() else ""
    suffix = r"(?![a-zA-Z0-9])" if trigger[-1].isalnum() else ""
    pattern = re.compile(rf"{prefix}{escaped}{suffix}", re.IGNORECASE)
    cleaned = pattern.sub("", caption)
    cleaned = collapse_repeated_commas(cleaned)
    cleaned = re.sub(r"\s+([,.;!?])", r"\1", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    return cleaned.strip(" ,;:-")


def apply_trigger_word(dataset_id: str, req: BatchTriggerWordRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    trigger = req.trigger_word.strip()
    sep = req.separator
    updated = 0
    undo_entries: list[_CaptionUndoEntry] = []

    with get_conn(immediate=True) as conn:
        for item in items:
            old_caption = item.caption.strip()
            new_caption = old_caption

            if req.action == "prepend":
                if not old_caption:
                    new_caption = trigger
                elif not _has_trigger_at_start(old_caption, trigger):
                    new_caption = f"{trigger}{sep}{old_caption}"
            elif req.action == "append":
                if not old_caption:
                    new_caption = trigger
                elif not _has_trigger_at_end(old_caption, trigger):
                    new_caption = f"{old_caption}{sep}{trigger}"
            elif req.action == "remove":
                new_caption = _remove_trigger_phrase(old_caption, trigger)

            if new_caption != item.caption:
                undo_entries.append(
                    _CaptionUndoEntry(
                        item_id=item.id,
                        caption=item.caption,
                        tags_json=json.dumps(item.tags),
                        status=item.status,
                    )
                )
                tags = parse_tags_from_caption(new_caption)
                status = (
                    item.status
                    if item.status == "excluded"
                    else ("tagged" if new_caption.strip() else "ready")
                )
                conn.execute(
                    """
                    UPDATE dataset_items
                    SET caption = ?, tags_json = ?, status = ?
                    WHERE dataset_id = ? AND id = ?
                    """,
                    (new_caption, json.dumps(tags), status, dataset_id, item.id),
                )
                updated += 1

        if updated:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
            with _BATCH_UNDO_LOCK:
                _BATCH_UNDO_STORE[dataset_id] = _CaptionUndoSnapshot(
                    label=f"Trigger word ({req.action})",
                    entries=undo_entries,
                )

    with _BATCH_UNDO_LOCK:
        can_undo = dataset_id in _BATCH_UNDO_STORE

    return BatchResult(
        updated_count=updated,
        matched_count=updated,
        can_undo=can_undo,
    )


def batch_find_replace(dataset_id: str, req: BatchReplaceRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    flags = 0 if req.case_sensitive else re.IGNORECASE
    literal_pattern: re.Pattern[str] | None = None
    user_regex: regex.Pattern[str] | None = None
    if req.use_regex:
        if len(req.find) > _MAX_USER_REGEX_LENGTH:
            raise ValueError(
                f"Regular expression exceeds maximum allowed length ({_MAX_USER_REGEX_LENGTH})."
            )
        regex_flags = 0 if req.case_sensitive else regex.IGNORECASE
        try:
            user_regex = regex.compile(req.find, regex_flags)
        except regex.error as exc:
            raise ValueError(f"Invalid regular expression: {exc}") from exc
    else:
        literal_pattern = re.compile(re.escape(req.find), flags)

    changes: list[tuple[DatasetItem, str]] = []
    for item in items:
        try:
            if user_regex is not None:
                new_caption, match_count = user_regex.subn(
                    req.replace,
                    item.caption,
                    timeout=_USER_REGEX_TIMEOUT_SECONDS,
                )
            else:
                assert literal_pattern is not None
                new_caption, match_count = literal_pattern.subn(req.replace, item.caption)
        except TimeoutError as exc:
            raise ValueError(
                "Regular expression timed out while matching captions (pattern too complex)."
            ) from exc
        except (re.error, regex.error) as exc:
            raise ValueError(f"Invalid replacement template: {exc}") from exc
        if match_count == 0:
            continue
        new_caption = collapse_repeated_commas(new_caption)
        new_caption = re.sub(r"\s{2,}", " ", new_caption).strip(" ,")
        if new_caption != item.caption:
            changes.append((item, new_caption))

    preview = [
        BatchPreviewSample(
            item_id=item.id,
            filename=item.filename,
            before=item.caption,
            after=new_caption,
        )
        for item, new_caption in changes[:6]
    ]

    if req.dry_run:
        with _BATCH_UNDO_LOCK:
            can_undo = dataset_id in _BATCH_UNDO_STORE
        return BatchResult(
            updated_count=0,
            matched_count=len(changes),
            can_undo=can_undo,
            preview_samples=preview,
        )

    undo_entries: list[_CaptionUndoEntry] = []
    with get_conn(immediate=True) as conn:
        for item, new_caption in changes:
            undo_entries.append(
                _CaptionUndoEntry(
                    item_id=item.id,
                    caption=item.caption,
                    tags_json=json.dumps(item.tags),
                    status=item.status,
                )
            )
            tags = parse_tags_from_caption(new_caption)
            status = (
                item.status
                if item.status == "excluded"
                else ("tagged" if new_caption.strip() else "ready")
            )
            conn.execute(
                """
                UPDATE dataset_items
                SET caption = ?, tags_json = ?, status = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (new_caption, json.dumps(tags), status, dataset_id, item.id),
            )

        if changes:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
            with _BATCH_UNDO_LOCK:
                _BATCH_UNDO_STORE[dataset_id] = _CaptionUndoSnapshot(
                    label=f"Find & Replace ({'Regex' if req.use_regex else 'Text'})",
                    entries=undo_entries,
                )

    with _BATCH_UNDO_LOCK:
        can_undo = dataset_id in _BATCH_UNDO_STORE

    return BatchResult(
        updated_count=len(changes),
        matched_count=len(changes),
        can_undo=can_undo,
        preview_samples=preview,
    )


def batch_clean_captions(dataset_id: str, req: BatchCleanRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    phrases: list[str] = []
    if req.use_default_blacklist:
        phrases.extend(DEFAULT_VLM_BLACKLIST)
    phrases.extend(p.strip() for p in req.custom_phrases if p.strip())

    changes: list[tuple[DatasetItem, str]] = []
    for item in items:
        if not item.caption.strip():
            continue
        new_caption = clean_caption_text(
            item.caption,
            phrases,
            deduplicate_tags=req.deduplicate_tags,
            normalize_whitespace=req.normalize_whitespace,
        )
        if new_caption != item.caption:
            changes.append((item, new_caption))

    preview = [
        BatchPreviewSample(
            item_id=item.id,
            filename=item.filename,
            before=item.caption,
            after=new_caption,
        )
        for item, new_caption in changes[:6]
    ]

    if req.dry_run:
        with _BATCH_UNDO_LOCK:
            can_undo = dataset_id in _BATCH_UNDO_STORE
        return BatchResult(
            updated_count=0,
            matched_count=len(changes),
            can_undo=can_undo,
            preview_samples=preview,
        )

    undo_entries: list[_CaptionUndoEntry] = []
    with get_conn(immediate=True) as conn:
        for item, new_caption in changes:
            undo_entries.append(
                _CaptionUndoEntry(
                    item_id=item.id,
                    caption=item.caption,
                    tags_json=json.dumps(item.tags),
                    status=item.status,
                )
            )
            tags = parse_tags_from_caption(new_caption)
            status = (
                item.status
                if item.status == "excluded"
                else ("tagged" if new_caption.strip() else "ready")
            )
            conn.execute(
                """
                UPDATE dataset_items
                SET caption = ?, tags_json = ?, status = ?
                WHERE dataset_id = ? AND id = ?
                """,
                (new_caption, json.dumps(tags), status, dataset_id, item.id),
            )

        if changes:
            conn.execute(
                "UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id)
            )
            with _BATCH_UNDO_LOCK:
                _BATCH_UNDO_STORE[dataset_id] = _CaptionUndoSnapshot(
                    label="Blacklist / VLM cleanup",
                    entries=undo_entries,
                )

    with _BATCH_UNDO_LOCK:
        can_undo = dataset_id in _BATCH_UNDO_STORE

    return BatchResult(
        updated_count=len(changes),
        matched_count=len(changes),
        can_undo=can_undo,
        preview_samples=preview,
    )


def get_tag_frequencies(
    dataset_id: str,
    mode: TagFrequencyMode = "tags",
) -> list[TagFrequency]:
    items = [it for it in list_items(dataset_id) if it.status != "excluded"]
    total = len(items)
    if total == 0:
        return []

    counter: Counter[str] = Counter()
    canonical: dict[str, str] = {}
    for item in items:
        terms = item.tags if mode == "tags" else extract_caption_terms(item.caption, mode)
        for term in terms:
            key = term.lower()
            counter[key] += 1
            canonical.setdefault(key, term)

    return [
        TagFrequency(
            tag=canonical[key],
            count=count,
            percentage=round((count / total) * 100.0, 1),
        )
        for key, count in counter.most_common(250)
    ]


def _cluster_duplicate_indices(
    items: list[DatasetItem], threshold: int
) -> tuple[list[list[int]], set[tuple[int, int]]]:
    n = len(items)
    if n < 2:
        return [], set()
    parent = list(range(n))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(a: int, b: int) -> None:
        ra, rb = _find(a), _find(b)
        if ra != rb:
            parent[rb] = ra

    exact_pairs: set[tuple[int, int]] = set()
    for i in range(n):
        it_a = items[i]
        for j in range(i + 1, n):
            it_b = items[j]
            if it_a.sha256 and it_b.sha256 and it_a.sha256 == it_b.sha256:
                _union(i, j)
                exact_pairs.add((i, j))
            elif (
                it_a.dhash and it_b.dhash and hamming_distance(it_a.dhash, it_b.dhash) <= threshold
            ):
                _union(i, j)

    clusters: dict[int, list[int]] = {}
    for idx in range(n):
        clusters.setdefault(_find(idx), []).append(idx)
    return [members for members in clusters.values() if len(members) >= 2], exact_pairs


def analyze_dataset_items(dataset_id: str, force: bool = False) -> AnalyzeDatasetResult:
    """Backfill SHA-256, dHash, and Laplacian blur score without holding SQLite write locks."""
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    items = list_items(dataset_id)
    updates: list[tuple[int, int, float, int, str, str, float, str, str]] = []
    skipped = 0

    for item in items:
        if not force and item.dhash and item.sha256 and item.blur_score is not None:
            skipped += 1
            continue
        source = Path(item.source_path)
        if not source.is_file():
            skipped += 1
            continue
        try:
            width, height, sha256, dhash, blur_score = analyze_image_file(source)
            file_size = source.stat().st_size
        except Exception:
            skipped += 1
            continue
        aspect_ratio = width / max(height, 1)
        updates.append(
            (width, height, aspect_ratio, file_size, sha256, dhash, blur_score, dataset_id, item.id)
        )

    if updates:
        with get_conn(immediate=True) as conn:
            conn.executemany(
                """
                UPDATE dataset_items
                SET width = ?, height = ?, aspect_ratio = ?, file_size = ?,
                    sha256 = ?, dhash = ?, blur_score = ?
                WHERE dataset_id = ? AND id = ?
                """,
                updates,
            )

    return AnalyzeDatasetResult(analyzed_count=len(updates), skipped_count=skipped)


def find_duplicates(dataset_id: str, threshold: int = 8) -> DuplicatesResponse:
    """Cluster exact (SHA-256) and near-duplicate (dHash Hamming distance) images."""
    if get_dataset(dataset_id) is None:
        raise DatasetNotFoundError("Dataset not found")

    # Backfill missing hashes only if needed (I/O happens outside SQLite write lock)
    items = list_items(dataset_id)
    if any(not (it.dhash and it.sha256 and it.blur_score is not None) for it in items):
        analyze_dataset_items(dataset_id, force=False)
        items = list_items(dataset_id)

    if len(items) < 2:
        return DuplicatesResponse(
            threshold=threshold,
            total_groups=0,
            total_duplicate_items=0,
            groups=[],
        )

    cluster_list, exact_pairs = _cluster_duplicate_indices(items, threshold)

    groups: list[DuplicateGroup] = []
    total_dup_items = 0

    for g_idx, member_indices in enumerate(cluster_list, start=1):
        # Choose the best representative to keep: active > highest pixels > sharpest > largest file
        def _keep_rank(idx: int) -> tuple[int, int, float, int]:
            it = items[idx]
            return (
                1 if it.status != "excluded" else 0,
                it.width * it.height,
                it.blur_score or 0.0,
                it.file_size,
            )

        member_indices.sort(key=_keep_rank, reverse=True)
        keep_idx = member_indices[0]
        keep_item = items[keep_idx]

        all_exact = True
        group_items: list[DuplicateItemInfo] = []
        for idx in member_indices:
            it = items[idx]
            is_exact = (
                idx == keep_idx
                or (min(idx, keep_idx), max(idx, keep_idx)) in exact_pairs
                or (bool(it.sha256) and it.sha256 == keep_item.sha256)
            )
            if not is_exact:
                all_exact = False
            dist = (
                0
                if is_exact
                else (
                    hamming_distance(keep_item.dhash, it.dhash)
                    if keep_item.dhash and it.dhash
                    else 0
                )
            )
            group_items.append(
                DuplicateItemInfo(
                    item_id=it.id,
                    filename=it.filename,
                    width=it.width,
                    height=it.height,
                    blur_score=it.blur_score,
                    file_size=it.file_size,
                    status=it.status,
                    thumb_url=it.thumb_url,
                    distance=dist,
                    is_exact=is_exact,
                )
            )

        total_dup_items += len(group_items) - 1
        groups.append(
            DuplicateGroup(
                group_id=f"dup_{g_idx}",
                match_type="exact" if all_exact else "similar",
                recommended_keep_id=keep_item.id,
                items=group_items,
            )
        )

    groups.sort(key=lambda g: (0 if g.match_type == "exact" else 1, -len(g.items)))

    return DuplicatesResponse(
        threshold=threshold,
        total_groups=len(groups),
        total_duplicate_items=total_dup_items,
        groups=groups,
    )


def get_bucket_distribution(dataset_id: str) -> BucketDistributionResponse:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    items = [it for it in list_items(dataset_id) if it.status != "excluded"]
    buckets = get_buckets_for_resolution(ds.target_resolution)
    bucket_losses: dict[str, list[float]] = {b.label: [] for b in buckets}
    assignments: list[ItemBucketAssignment] = []
    high_loss = 0

    for item in items:
        bucket, loss = assign_bucket(item.width, item.height, ds.target_resolution, item.crop)
        bucket_losses.setdefault(bucket.label, []).append(loss)
        if loss >= 15.0:
            high_loss += 1
        assignments.append(
            ItemBucketAssignment(
                item_id=item.id,
                filename=item.filename,
                bucket_label=bucket.label,
                bucket_width=bucket.width,
                bucket_height=bucket.height,
                crop_loss_pct=loss,
            )
        )

    stats: list[BucketStat] = []
    for bucket in buckets:
        losses = bucket_losses.get(bucket.label, [])
        if not losses:
            continue
        stats.append(
            BucketStat(
                label=bucket.label,
                width=bucket.width,
                height=bucket.height,
                aspect_ratio=round(bucket.aspect_ratio, 3),
                count=len(losses),
                avg_crop_loss_pct=round(sum(losses) / len(losses), 1),
            )
        )
    stats.sort(key=lambda s: s.count, reverse=True)

    return BucketDistributionResponse(
        target_resolution=ds.target_resolution,
        total_items=len(items),
        high_crop_loss_count=high_loss,
        buckets=stats,
        assignments=assignments,
    )


def get_dataset_analytics(dataset_id: str) -> DatasetAnalyticsResponse:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise DatasetNotFoundError("Dataset not found")

    all_items = list_items(dataset_id)
    active = [it for it in all_items if it.status != "excluded"]
    excluded_count = len(all_items) - len(active)
    total_active = len(active)
    min_res = low_res_threshold(ds.target_resolution)

    orient_counts: Counter[str] = Counter()
    framing_counts: Counter[str] = Counter()
    short_sides: list[int] = []
    low_res_ids: list[str] = []
    blurry_ids: list[str] = []
    high_loss_count = 0

    captioned = 0
    missing_trigger = 0
    filler_count = 0
    over_clip_limit = 0
    word_counts: list[int] = []
    token_counts: list[int] = []
    trigger_low = ds.trigger_word.strip().lower()

    for it in active:
        eff_ar = it.effective_width / max(it.effective_height, 1)
        if 0.92 <= eff_ar <= 1.08:
            orient_counts["square"] += 1
        elif eff_ar < 0.92:
            orient_counts["portrait"] += 1
        else:
            orient_counts["landscape"] += 1

        short_side = min(it.effective_width, it.effective_height)
        short_sides.append(short_side)
        if it.is_low_res:
            low_res_ids.append(it.id)
        if it.is_blurry:
            blurry_ids.append(it.id)
        if it.crop_loss_pct >= 15.0:
            high_loss_count += 1

        cap = it.caption.strip()
        if cap:
            captioned += 1
            words = len(cap.split())
            tokens = estimate_clip_tokens(cap)
            word_counts.append(words)
            token_counts.append(tokens)
            if tokens > 75:
                over_clip_limit += 1
            if has_vlm_filler(cap):
                filler_count += 1
            framing_counts[classify_shot_framing(cap)] += 1
        else:
            framing_counts["unclassified"] += 1

        if trigger_low and trigger_low not in cap.lower():
            missing_trigger += 1

    # Count duplicates only among already-hashed items (fast, no forced re-read)
    hashed_active = [it for it in active if it.dhash or it.sha256]
    dup_clusters, _ = _cluster_duplicate_indices(hashed_active, threshold=8)
    dup_groups_count = len(dup_clusters)
    dup_items_count = sum(len(cluster) - 1 for cluster in dup_clusters)

    def _pct(val: int) -> float:
        return round((val / total_active) * 100.0, 1) if total_active > 0 else 0.0

    orientations = [
        OrientationStat(
            label="portrait",
            count=orient_counts["portrait"],
            percentage=_pct(orient_counts["portrait"]),
        ),
        OrientationStat(
            label="square", count=orient_counts["square"], percentage=_pct(orient_counts["square"])
        ),
        OrientationStat(
            label="landscape",
            count=orient_counts["landscape"],
            percentage=_pct(orient_counts["landscape"]),
        ),
    ]
    framings = [
        FramingStat(
            label="close_up",
            count=framing_counts["close_up"],
            percentage=_pct(framing_counts["close_up"]),
        ),
        FramingStat(
            label="portrait",
            count=framing_counts["portrait"],
            percentage=_pct(framing_counts["portrait"]),
        ),
        FramingStat(
            label="upper_body",
            count=framing_counts["upper_body"],
            percentage=_pct(framing_counts["upper_body"]),
        ),
        FramingStat(
            label="full_body",
            count=framing_counts["full_body"],
            percentage=_pct(framing_counts["full_body"]),
        ),
        FramingStat(
            label="unclassified",
            count=framing_counts["unclassified"],
            percentage=_pct(framing_counts["unclassified"]),
        ),
    ]

    uncaptioned = total_active - captioned
    caption_stats = CaptionHealthStats(
        captioned_count=captioned,
        uncaptioned_count=uncaptioned,
        missing_trigger_count=missing_trigger,
        filler_phrase_count=filler_count,
        over_clip_limit_count=over_clip_limit,
        avg_words=round(sum(word_counts) / len(word_counts), 1) if word_counts else 0.0,
        min_words=min(word_counts) if word_counts else 0,
        max_words=max(word_counts) if word_counts else 0,
        avg_clip_tokens=round(sum(token_counts) / len(token_counts), 1) if token_counts else 0.0,
    )

    res_stats = ResolutionHealthStats(
        target_resolution=ds.target_resolution,
        low_res_threshold=min_res,
        low_res_count=len(low_res_ids),
        min_short_side=min(short_sides) if short_sides else 0,
        median_short_side=int(round(statistics.median(short_sides))) if short_sides else 0,
        max_short_side=max(short_sides) if short_sides else 0,
        low_res_item_ids=low_res_ids,
    )

    warnings: list[HealthWarning] = []
    if uncaptioned > 0:
        warnings.append(
            HealthWarning(
                code="uncaptioned",
                severity="error" if uncaptioned == total_active else "warning",
                title=f"{uncaptioned} image(s) missing captions",
                detail="Run VLM Auto-Tag or add captions manually before training.",
                count=uncaptioned,
            )
        )
    if trigger_low and missing_trigger > 0:
        warnings.append(
            HealthWarning(
                code="missing_trigger",
                severity="warning",
                title=f'{missing_trigger} caption(s) missing trigger word "{ds.trigger_word}"',
                detail=(
                    "Use Batch Edit → Prepend Trigger Word so every training sample "
                    "activates the concept."
                ),
                count=missing_trigger,
            )
        )
    if filler_count > 0:
        warnings.append(
            HealthWarning(
                code="vlm_filler",
                severity="warning",
                title=f"{filler_count} caption(s) contain VLM filler phrases",
                detail=(
                    'Phrases like "In this image..." or "cinematic lighting" hurt '
                    "Flux/SDXL generalization. Run Blacklist Cleanup."
                ),
                count=filler_count,
            )
        )
    if low_res_ids:
        warnings.append(
            HealthWarning(
                code="low_res",
                severity="warning",
                title=f"{len(low_res_ids)} image(s) below {min_res}px short side",
                detail=(
                    "Upscale small images or exclude them to avoid blurry textures in your LoRA."
                ),
                count=len(low_res_ids),
            )
        )
    if blurry_ids:
        warnings.append(
            HealthWarning(
                code="blurry",
                severity="warning",
                title=f"{len(blurry_ids)} potentially blurry / soft image(s)",
                detail=(
                    "Inspect low-sharpness shots (especially video frames) and "
                    "exclude out-of-focus ones."
                ),
                count=len(blurry_ids),
            )
        )
    if dup_groups_count > 0:
        warnings.append(
            HealthWarning(
                code="duplicates",
                severity="warning",
                title=(
                    f"{dup_groups_count} duplicate / near-duplicate group(s) "
                    f"({dup_items_count} extra)"
                ),
                detail=(
                    "Repeated frames cause overfitting. Open Duplicate Cleaner to "
                    "keep only the sharpest copy."
                ),
                count=dup_items_count,
            )
        )
    if high_loss_count > 0:
        warnings.append(
            HealthWarning(
                code="high_crop_loss",
                severity="info",
                title=f"{high_loss_count} image(s) with ≥15% bucket crop loss",
                detail=(
                    "Use Smart Auto-Crop or manual Crop frames so heads/subjects aren't cut off."
                ),
                count=high_loss_count,
            )
        )
    if total_active >= 8:
        max_orient = max(orientations, key=lambda o: o.percentage)
        if max_orient.percentage >= 85.0:
            warnings.append(
                HealthWarning(
                    code="orientation_skew",
                    severity="info",
                    title=f"{max_orient.percentage}% of images are {max_orient.label}",
                    detail=(
                        "Consider mixing portrait, square, and landscape shots for "
                        "flexible framing."
                    ),
                    count=max_orient.count,
                )
            )
        classified_framing = total_active - framing_counts["unclassified"]
        if classified_framing >= 6 and framing_counts["full_body"] == 0:
            warnings.append(
                HealthWarning(
                    code="no_full_body",
                    severity="info",
                    title="No full-body shots detected in captions",
                    detail=(
                        "Datasets with only close-ups/portraits often struggle to "
                        "generate full-body poses."
                    ),
                    count=0,
                )
            )

    return DatasetAnalyticsResponse(
        dataset_id=dataset_id,
        total_items=len(all_items),
        active_items=total_active,
        excluded_items=excluded_count,
        blur_threshold=DEFAULT_BLUR_THRESHOLD,
        blurry_count=len(blurry_ids),
        blurry_item_ids=blurry_ids,
        high_crop_loss_count=high_loss_count,
        duplicate_groups_count=dup_groups_count,
        duplicate_items_count=dup_items_count,
        orientations=orientations,
        framings=framings,
        captions=caption_stats,
        resolution=res_stats,
        warnings=warnings,
    )
