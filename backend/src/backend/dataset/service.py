from __future__ import annotations

import json
import re
import shutil
import uuid
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from PIL import Image, ImageOps

from backend.config import get_uploads_dir
from backend.dataset.archives import (
    extract_archive,
    is_ignored_metadata_path,
    is_supported_archive,
    is_unsupported_archive,
    sanitize_relative_path,
)
from backend.dataset.buckets import assign_bucket, get_buckets_for_resolution
from backend.dataset.schemas import (
    BatchReplaceRequest,
    BatchResult,
    BatchTriggerWordRequest,
    BucketDistributionResponse,
    BucketStat,
    CropBox,
    DatasetCreate,
    DatasetItem,
    DatasetItemUpdate,
    DatasetSummary,
    DatasetUpdate,
    ImageTransformRequest,
    ImportResult,
    ItemBucketAssignment,
    TagFrequency,
)
from backend.dataset.thumbnails import (
    generate_thumbnail,
    get_thumb_path,
    is_supported_image,
    read_image_dimensions,
    read_sidecar_caption,
    schedule_thumbnail_generation,
)
from backend.db import get_conn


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
    thumb_path = Path(row["thumb_path"]) if row["thumb_path"] else None
    has_thumb = bool(thumb_path and thumb_path.is_file())
    tags = json.loads(row["tags_json"]) if row["tags_json"] else []

    return DatasetItem(
        id=row["id"],
        dataset_id=row["dataset_id"],
        source_path=row["source_path"],
        filename=row["filename"],
        width=row["width"],
        height=row["height"],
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
    with get_conn() as conn:
        cursor = conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        return cursor.rowcount > 0


def list_items(
    dataset_id: str,
    search: str | None = None,
    tag: str | None = None,
    status: str | None = None,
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
        items = [it for it in items if any(t.lower() == tag_needle for t in it.tags)]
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


def _ingest_image_file(
    dataset_id: str,
    target_resolution: int,
    image_path: Path,
    existing_paths: set[str],
) -> tuple[DatasetItem | None, str | None]:
    resolved = str(image_path.resolve())
    if resolved in existing_paths:
        return None, None

    try:
        width, height = read_image_dimensions(image_path)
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
                id, dataset_id, source_path, filename, width, height, aspect_ratio,
                bucket_label, caption, tags_json, crop_json, thumb_path, status,
                file_size, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                dataset_id,
                resolved,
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
        raise ValueError("Dataset not found")

    root = Path(folder_path).expanduser().resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Folder does not exist: {root}")

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    iterator = root.rglob("*") if recursive else root.iterdir()
    candidates = sorted(p for p in iterator if is_supported_image(p))

    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []

    for img_path in candidates:
        item, err = _ingest_image_file(dataset_id, ds.target_resolution, img_path, existing_paths)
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
    ds_upload_dir = get_uploads_dir() / dataset_id
    extract_dir = ds_upload_dir / f"archive_{uuid.uuid4().hex[:8]}"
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
            item, err = _ingest_image_file(dataset_id, target_resolution, entry, existing_paths)
            if err:
                entry.unlink(missing_ok=True)
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif entry.suffix.lower() == ".txt":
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
        raise ValueError("Dataset not found")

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
        target = Path(raw_path).expanduser().resolve()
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
                    item, err = _ingest_image_file(
                        dataset_id, ds.target_resolution, entry, existing_paths
                    )
                    if err:
                        errors.append(err)
                    elif item is None:
                        skipped += 1
                    else:
                        imported.append(item)
                elif is_supported_archive(entry):
                    arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                        dataset_id, ds.target_resolution, entry, existing_paths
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
            item, err = _ingest_image_file(dataset_id, ds.target_resolution, target, existing_paths)
            if err:
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif is_supported_archive(target):
            arch_items, arch_skipped, arch_errors = _ingest_archive_file(
                dataset_id, ds.target_resolution, target, existing_paths
            )
            imported.extend(arch_items)
            skipped += arch_skipped
            errors.extend(arch_errors)
        elif is_unsupported_archive(target):
            errors.append(
                f"{target.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
            )
        elif target.suffix.lower() == ".txt":
            continue
        else:
            skipped += 1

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
        raise ValueError("Dataset not found")

    ds_upload_dir = get_uploads_dir() / dataset_id
    batch_dir = ds_upload_dir / f"batch_{uuid.uuid4().hex[:8]}"
    batch_dir.mkdir(parents=True, exist_ok=True)
    batch_root = batch_dir.resolve()

    with get_conn() as conn:
        rows = conn.execute(
            "SELECT source_path FROM dataset_items WHERE dataset_id = ?",
            (dataset_id,),
        ).fetchall()
    existing_paths = {row["source_path"] for row in rows}

    imported: list[DatasetItem] = []
    skipped = 0
    errors: list[str] = []
    staged_archives: list[Path] = []

    for filename, content in files:
        rel = sanitize_relative_path(filename)
        if rel is None:
            continue
        dest = (batch_root / rel).resolve()
        if not dest.is_relative_to(batch_root):
            skipped += 1
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(content)

        if is_supported_archive(dest):
            staged_archives.append(dest)
        elif is_unsupported_archive(dest):
            dest.unlink(missing_ok=True)
            errors.append(f"{dest.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)")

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
            item, err = _ingest_image_file(dataset_id, ds.target_resolution, entry, existing_paths)
            if err:
                entry.unlink(missing_ok=True)
                errors.append(err)
            elif item is None:
                skipped += 1
            else:
                imported.append(item)
        elif entry.suffix.lower() == ".txt":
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

    source = Path(existing.source_path)
    if not source.is_file():
        raise FileNotFoundError(f"Source image missing: {source}")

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

        suffix = source.suffix.lower()
        temp_path = source.with_name(f".{source.stem}.{uuid.uuid4().hex[:8]}.tmp{source.suffix}")
        try:
            if suffix in {".jpg", ".jpeg"}:
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                img.save(temp_path, format="JPEG", quality=95)
            elif suffix == ".webp":
                img.save(temp_path, format="WEBP", quality=95)
            elif suffix == ".png":
                img.save(temp_path, format="PNG")
            elif suffix == ".bmp":
                if img.mode not in ("RGB", "L"):
                    img = img.convert("RGB")
                img.save(temp_path, format="BMP")
            elif suffix in {".tif", ".tiff"}:
                img.save(temp_path, format="TIFF")
            else:
                img.save(temp_path)
            new_w, new_h = int(img.width), int(img.height)
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise

    temp_path.replace(source)
    thumb_path = get_thumb_path(dataset_id, item_id)
    generate_thumbnail(source, thumb_path)

    file_size = source.stat().st_size if source.exists() else existing.file_size
    aspect_ratio = new_w / max(new_h, 1)
    bucket, _ = assign_bucket(new_w, new_h, ds.target_resolution, None)
    now = _now_iso()

    with get_conn() as conn:
        conn.execute(
            """
            UPDATE dataset_items
            SET width = ?, height = ?, aspect_ratio = ?, bucket_label = ?,
                crop_json = NULL, file_size = ?
            WHERE dataset_id = ? AND id = ?
            """,
            (new_w, new_h, aspect_ratio, bucket.label, file_size, dataset_id, item_id),
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (now, dataset_id))

    return get_item(dataset_id, item_id)


def delete_items(dataset_id: str, item_ids: list[str]) -> int:
    if not item_ids:
        return 0
    placeholders = ",".join("?" for _ in item_ids)
    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT thumb_path FROM dataset_items WHERE dataset_id = ? AND id IN ({placeholders})",
            [dataset_id, *item_ids],
        ).fetchall()
        cursor = conn.execute(
            f"DELETE FROM dataset_items WHERE dataset_id = ? AND id IN ({placeholders})",
            [dataset_id, *item_ids],
        )
        conn.execute("UPDATE datasets SET updated_at = ? WHERE id = ?", (_now_iso(), dataset_id))

    for row in rows:
        if row["thumb_path"]:
            Path(row["thumb_path"]).unlink(missing_ok=True)
    return int(cursor.rowcount)


def apply_trigger_word(dataset_id: str, req: BatchTriggerWordRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    trigger = req.trigger_word.strip()
    sep = req.separator
    updated = 0

    with get_conn() as conn:
        for item in items:
            old_caption = item.caption.strip()
            new_caption = old_caption

            if req.action == "prepend":
                if not old_caption:
                    new_caption = trigger
                elif not old_caption.lower().startswith(trigger.lower()):
                    new_caption = f"{trigger}{sep}{old_caption}"
            elif req.action == "append":
                if not old_caption:
                    new_caption = trigger
                elif not old_caption.lower().endswith(trigger.lower()):
                    new_caption = f"{old_caption}{sep}{trigger}"
            elif req.action == "remove":
                parts = [p.strip() for p in old_caption.split(",") if p.strip()]
                filtered = [p for p in parts if p.lower() != trigger.lower()]
                if len(filtered) != len(parts):
                    new_caption = ", ".join(filtered)
                else:
                    pattern = re.compile(re.escape(trigger), re.IGNORECASE)
                    cleaned = pattern.sub("", old_caption).strip(" ,")
                    new_caption = re.sub(r"\s*,\s*,\s*", ", ", cleaned)

            if new_caption != item.caption:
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

    return BatchResult(updated_count=updated)


def batch_find_replace(dataset_id: str, req: BatchReplaceRequest) -> BatchResult:
    items = list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]

    flags = 0 if req.case_sensitive else re.IGNORECASE
    pattern = re.compile(re.escape(req.find), flags)
    updated = 0

    with get_conn() as conn:
        for item in items:
            new_caption = pattern.sub(req.replace, item.caption)
            new_caption = re.sub(r"\s*,\s*,\s*", ", ", new_caption).strip(" ,")
            if new_caption != item.caption:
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

    return BatchResult(updated_count=updated)


def get_tag_frequencies(dataset_id: str) -> list[TagFrequency]:
    items = [it for it in list_items(dataset_id) if it.status != "excluded"]
    total = len(items)
    if total == 0:
        return []

    counter: Counter[str] = Counter()
    canonical: dict[str, str] = {}
    for item in items:
        for tag in item.tags:
            key = tag.lower()
            counter[key] += 1
            canonical.setdefault(key, tag)

    return [
        TagFrequency(
            tag=canonical[key],
            count=count,
            percentage=round((count / total) * 100.0, 1),
        )
        for key, count in counter.most_common(200)
    ]


def get_bucket_distribution(dataset_id: str) -> BucketDistributionResponse:
    ds = get_dataset(dataset_id)
    if ds is None:
        raise ValueError("Dataset not found")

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
