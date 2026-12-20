from __future__ import annotations

import shutil
import uuid
from pathlib import Path

from PIL import Image, ImageOps

from backend.config import get_uploads_dir
from backend.dataset.analysis import analyze_image_file
from backend.dataset.buckets import assign_bucket
from backend.dataset.schemas import CropBox, DatasetItem, ImageTransformRequest
from backend.dataset.service.common import _now_iso
from backend.dataset.service.datasets import get_dataset
from backend.dataset.service.items import get_item
from backend.dataset.thumbnails import generate_thumbnail, get_thumb_path
from backend.db import get_conn
from backend.path_safety import safe_subpath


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


def _save_transformed_image(img: Image.Image, target_path: Path) -> None:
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
    if existing.media_type == "video":
        raise ValueError("Image transforms are not supported on video clips.")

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

        _save_transformed_image(img, target_path)

    return commit_modified_item_image(
        existing.dataset_id, existing.id, target_path, backup_path, clear_crop=True
    )
