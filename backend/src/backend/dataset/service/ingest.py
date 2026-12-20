from __future__ import annotations

import json
import shutil
import uuid
from pathlib import Path

from backend.config import get_uploads_dir
from backend.dataset.analysis import analyze_image_file
from backend.dataset.archives import (
    extract_archive,
    is_ignored_metadata_path,
    is_supported_archive,
    is_unsupported_archive,
)
from backend.dataset.buckets import assign_bucket
from backend.dataset.schemas import DatasetItem, ImportResult, ProjectModality
from backend.dataset.service.common import (
    DatasetNotFoundError,
    _now_iso,
    parse_tags_from_caption,
)
from backend.dataset.service.datasets import get_dataset
from backend.dataset.service.items import get_item
from backend.dataset.thumbnails import (
    get_thumb_path,
    is_supported_image,
    read_sidecar_caption,
    schedule_thumbnail_generation,
)
from backend.dataset.video_media import (
    generate_video_poster,
    get_sprite_path,
    is_supported_video,
    probe_video_file,
    schedule_video_previews,
)
from backend.db import get_conn
from backend.path_safety import resolve_local_user_path, safe_subpath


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


def ingest_video_file(
    dataset_id: str,
    target_resolution: int,
    video_path: Path,
    existing_paths: set[str],
) -> tuple[DatasetItem | None, str | None]:
    resolved = str(video_path.resolve())
    if resolved in existing_paths:
        return None, None

    try:
        probe = probe_video_file(video_path)
    except Exception as exc:
        return None, f"{video_path.name}: {exc}"

    item_id = uuid.uuid4().hex[:12]
    caption = read_sidecar_caption(video_path)
    tags = parse_tags_from_caption(caption)
    bucket, _ = assign_bucket(probe.width, probe.height, target_resolution)
    thumb_path = get_thumb_path(dataset_id, item_id)
    sprite_path = get_sprite_path(dataset_id, item_id)
    file_size = video_path.stat().st_size if video_path.exists() else 0
    aspect_ratio = probe.width / max(probe.height, 1)
    status = "tagged" if caption else "ready"
    now = _now_iso()

    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO dataset_items (
                id, dataset_id, source_path, original_path, filename, width, height, aspect_ratio,
                bucket_label, caption, tags_json, crop_json, thumb_path, status,
                file_size, sha256, dhash, blur_score,
                media_type, duration_sec, fps, frame_count, trim_start_sec, trim_end_sec,
                sprite_path, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                dataset_id,
                resolved,
                None,
                video_path.name,
                probe.width,
                probe.height,
                aspect_ratio,
                bucket.label,
                caption,
                json.dumps(tags),
                None,
                str(thumb_path),
                status,
                file_size,
                probe.sha256,
                None,
                None,
                "video",
                probe.duration_sec,
                probe.fps,
                probe.frame_count,
                0.0,
                probe.duration_sec,
                str(sprite_path),
                now,
            ),
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    existing_paths.add(resolved)
    # Generate poster synchronously so the gallery card renders immediately;
    # build the hover-scrubbing sprite sheet in the background.
    generate_video_poster(video_path, thumb_path, probe.duration_sec)
    schedule_video_previews(video_path, thumb_path, sprite_path, probe.duration_sec)
    item = get_item(dataset_id, item_id)
    return item, None


def _ingest_entry_for_modality(
    dataset_id: str,
    target_resolution: int,
    modality: ProjectModality,
    entry: Path,
    existing_paths: set[str],
    *,
    remove_mismatched: bool = False,
) -> tuple[DatasetItem | None, str | None, bool]:
    """Ingest an entry matching project modality.

    Returns (item, error, handled).
    """
    is_img = is_supported_image(entry)
    is_vid = is_supported_video(entry)
    if modality == "video":
        if is_vid:
            item, err = ingest_video_file(dataset_id, target_resolution, entry, existing_paths)
            return item, err, True
        if is_img:
            if remove_mismatched:
                entry.unlink(missing_ok=True)
            return (
                None,
                f"{entry.name}: image files cannot be imported into a Video LoRA project",
                True,
            )
        return None, None, False

    if is_img:
        item, err = ingest_image_file(dataset_id, target_resolution, entry, existing_paths)
        return item, err, True
    if is_vid:
        if remove_mismatched:
            entry.unlink(missing_ok=True)
        return None, f"{entry.name}: video clips require a Video LoRA project", True
    return None, None, False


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
    matcher = is_supported_video if ds.modality == "video" else is_supported_image
    candidates = sorted(p for p in iterator if matcher(p))

    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []

    for media_path in candidates:
        item, err, _ = _ingest_entry_for_modality(
            ds.id, ds.target_resolution, ds.modality, media_path, existing_paths
        )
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
    modality: ProjectModality,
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
        item, err, handled = _ingest_entry_for_modality(
            dataset_id,
            target_resolution,
            modality,
            entry,
            existing_paths,
            remove_mismatched=True,
        )
        if handled:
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
                item, err, handled = _ingest_entry_for_modality(
                    ds.id, ds.target_resolution, ds.modality, entry, existing_paths
                )
                if handled:
                    if err:
                        errors.append(err)
                    elif item is None:
                        skipped += 1
                    else:
                        imported.append(item)
                elif is_supported_archive(entry):
                    arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                        ds.id, ds.target_resolution, ds.modality, entry, existing_paths
                    )
                    imported.extend(arch_items)
                    skipped += arch_skipped
                    errors.extend(arch_errors)
                elif is_unsupported_archive(entry):
                    errors.append(
                        f"{entry.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
                    )
            continue

        item, err, handled = _ingest_entry_for_modality(
            ds.id, ds.target_resolution, ds.modality, target, existing_paths
        )
        if handled:
            if err:
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif is_supported_archive(target):
            arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                ds.id, ds.target_resolution, ds.modality, target, existing_paths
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
