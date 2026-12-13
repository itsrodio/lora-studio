from __future__ import annotations

import io
import json
import re
import tempfile
import zipfile
from datetime import UTC, datetime
from pathlib import Path

from PIL import Image, ImageOps

from backend.dataset import service
from backend.dataset.analysis import transliterate_text
from backend.dataset.schemas import (
    CropBox,
    DatasetExportFolderRequest,
    DatasetExportRequest,
    DatasetExportResult,
    DatasetItem,
    DatasetSummary,
    ExportImageFormat,
)

MANIFEST_FILENAME = "lora_studio_manifest.json"
_SAFE_SLUG_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def slugify_name(name: str, fallback: str = "dataset") -> str:
    translit = transliterate_text(name.strip())
    cleaned = _SAFE_SLUG_RE.sub("_", translit).strip("._-")
    cleaned = re.sub(r"_{2,}", "_", cleaned)
    return cleaned or fallback


def build_export_zip_filename(
    ds: DatasetSummary,
    req: DatasetExportRequest,
    exported_count: int,
) -> str:
    if req.custom_filename and req.custom_filename.strip():
        raw = req.custom_filename.strip()
        if raw.lower().endswith(".zip"):
            raw = raw[:-4]
        custom_slug = slugify_name(raw, fallback="dataset_export")
        return f"{custom_slug}.zip"

    ds_slug = slugify_name(ds.name, fallback=slugify_name(ds.trigger_word, fallback=ds.id))
    date_str = datetime.now(UTC).strftime("%Y%m%d")
    parts = [ds_slug]
    if ds.trigger_word.strip():
        trig_slug = slugify_name(ds.trigger_word, fallback="")
        if trig_slug and trig_slug.lower() not in ds_slug.lower():
            parts.append(trig_slug)
    parts.append(f"{exported_count}img")
    parts.append(req.format)
    parts.append(date_str)
    return f"{'_'.join(parts)}.zip"


def _select_items(dataset_id: str, req: DatasetExportRequest) -> list[DatasetItem]:
    items = service.list_items(dataset_id)
    if req.item_ids is not None:
        selected = set(req.item_ids)
        items = [it for it in items if it.id in selected]
    if not req.include_excluded:
        items = [it for it in items if it.status != "excluded"]
    if req.only_tagged:
        items = [it for it in items if it.caption.strip() != ""]
    return items


def _unique_stem(raw_stem: str, used: set[str]) -> str:
    base = slugify_name(raw_stem, fallback="image")
    candidate = base
    counter = 2
    while candidate.lower() in used:
        candidate = f"{base}_{counter}"
        counter += 1
    used.add(candidate.lower())
    return candidate


def _crop_pil_image(img: Image.Image, crop: CropBox) -> Image.Image:
    w, h = img.size
    left = max(0, min(w - 1, int(round(crop.x * w))))
    top = max(0, min(h - 1, int(round(crop.y * h))))
    right = max(left + 1, min(w, int(round((crop.x + crop.width) * w))))
    bottom = max(top + 1, min(h, int(round((crop.y + crop.height) * h))))
    return img.crop((left, top, right, bottom))


def _encode_image(
    source_path: Path,
    image_format: ExportImageFormat,
    crop: CropBox | None,
    max_resolution: int | None = None,
) -> tuple[bytes, str]:
    needs_processing = crop is not None or image_format != "original" or max_resolution is not None
    if not needs_processing:
        ext = source_path.suffix.lower() or ".png"
        return source_path.read_bytes(), ext

    with Image.open(source_path) as raw:
        img = ImageOps.exif_transpose(raw)
        if crop is not None:
            img = _crop_pil_image(img, crop)

        downscaled = False
        if max_resolution is not None and max(img.width, img.height) > max_resolution:
            img.thumbnail((max_resolution, max_resolution), Image.Resampling.LANCZOS)
            downscaled = True

        # If max_resolution didn't trigger and no crop/format change occurred, copy verbatim
        if crop is None and image_format == "original" and not downscaled:
            ext = source_path.suffix.lower() or ".png"
            return source_path.read_bytes(), ext

        target_fmt = image_format
        if target_fmt == "original":
            orig_ext = source_path.suffix.lower()
            if orig_ext in {".jpg", ".jpeg"}:
                target_fmt = "jpg"
            elif orig_ext == ".webp":
                target_fmt = "webp"
            else:
                target_fmt = "png"

        buf = io.BytesIO()
        if target_fmt == "jpg":
            if img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            img.save(buf, format="JPEG", quality=95, subsampling=0)
            return buf.getvalue(), ".jpg"
        if target_fmt == "webp":
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            img.save(buf, format="WEBP", quality=95, method=4)
            return buf.getvalue(), ".webp"

        # Default lossless PNG
        if img.mode not in ("RGB", "RGBA", "L"):
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
        img.save(buf, format="PNG")
        return buf.getvalue(), ".png"


def _kohya_subdir_name(ds: DatasetSummary, repeats: int) -> str:
    concept = slugify_name(ds.trigger_word or ds.name, fallback="concept")
    return f"{repeats}_{concept}"


def _prepare_export_entries(
    ds: DatasetSummary,
    items: list[DatasetItem],
    req: DatasetExportRequest,
) -> tuple[list[tuple[str, bytes]], int, int]:
    """Build (relative_posix_path, file_bytes) entries for ZIP or folder export."""
    prefix = f"{_kohya_subdir_name(ds, req.kohya_repeats)}/" if req.format == "kohya" else ""
    used_stems: set[str] = set()
    entries: list[tuple[str, bytes]] = []
    metadata_rows: list[str] = []
    manifest_items: list[dict[str, object]] = []
    exported = 0
    skipped = 0

    for idx, item in enumerate(items, start=1):
        source = Path(item.source_path)
        if not source.is_file():
            skipped += 1
            continue

        crop = item.crop if req.apply_crops else None
        try:
            img_bytes, ext = _encode_image(source, req.image_format, crop, req.max_resolution)
        except Exception:
            skipped += 1
            continue

        stem = f"{idx:04d}" if req.rename_sequential else _unique_stem(source.stem, used_stems)
        image_filename = f"{stem}{ext}"
        rel_image_path = f"{prefix}{image_filename}"
        entries.append((rel_image_path, img_bytes))

        caption_text = item.caption.strip()
        if req.format == "huggingface":
            metadata_rows.append(
                json.dumps(
                    {"file_name": image_filename, "text": caption_text},
                    ensure_ascii=False,
                )
            )
        else:
            entries.append((f"{prefix}{stem}.txt", caption_text.encode("utf-8")))

        manifest_items.append(
            {
                "rel_path": rel_image_path,
                "filename": item.filename,
                "caption": caption_text,
                "tags": item.tags,
                "status": item.status,
                "crop": None
                if req.apply_crops
                else (item.crop.model_dump() if item.crop else None),
            }
        )
        exported += 1

    if req.format == "huggingface" and metadata_rows:
        entries.append(("metadata.jsonl", ("\n".join(metadata_rows) + "\n").encode("utf-8")))

    if req.include_manifest and exported > 0:
        manifest_payload = {
            "schema_version": 1,
            "app": "lora-studio",
            "exported_at": datetime.now(UTC).isoformat(),
            "export_format": req.format,
            "apply_crops": req.apply_crops,
            "kohya_repeats": req.kohya_repeats,
            "dataset": {
                "name": ds.name,
                "description": ds.description,
                "trigger_word": ds.trigger_word,
                "target_resolution": ds.target_resolution,
            },
            "items": manifest_items,
        }
        entries.append(
            (
                MANIFEST_FILENAME,
                json.dumps(manifest_payload, ensure_ascii=False, indent=2).encode("utf-8"),
            )
        )

    return entries, exported, skipped


def export_dataset_to_zip(dataset_id: str, req: DatasetExportRequest) -> tuple[Path, str]:
    """Create a temporary ZIP archive and return (zip_path, download_filename)."""
    ds = service.get_dataset(dataset_id)
    if ds is None:
        raise ValueError("Dataset not found")

    items = _select_items(dataset_id, req)
    if not items:
        raise LookupError("No matching images to export")

    entries, exported, _skipped = _prepare_export_entries(ds, items, req)
    if exported == 0:
        raise LookupError("No readable source images found to export")

    download_name = build_export_zip_filename(ds, req, exported)
    slug = slugify_name(ds.name, fallback=ds.id)

    with tempfile.NamedTemporaryFile(
        prefix=f"lora_export_{slug}_",
        suffix=".zip",
        delete=False,
    ) as tmp:
        tmp_path = Path(tmp.name)

    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for rel_path, content in entries:
                zf.writestr(rel_path, content)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    return tmp_path, download_name


def export_dataset_to_folder(
    dataset_id: str, req: DatasetExportFolderRequest
) -> DatasetExportResult:
    """Export dataset images and captions directly into a local folder."""
    ds = service.get_dataset(dataset_id)
    if ds is None:
        raise ValueError("Dataset not found")

    dest_dir = Path(req.destination_path).expanduser()
    if dest_dir.exists() and not dest_dir.is_dir():
        raise FileExistsError(f"Destination is not a directory: {dest_dir}")

    items = _select_items(dataset_id, req)
    if not items:
        raise LookupError("No matching images to export")

    entries, exported, skipped = _prepare_export_entries(ds, items, req)
    if exported == 0:
        raise LookupError("No readable source images found to export")

    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_root = dest_dir.resolve()
    total_bytes = 0

    for rel_path, content in entries:
        target = (dest_root / rel_path).resolve()
        if not target.is_relative_to(dest_root):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        total_bytes += len(content)

    return DatasetExportResult(
        exported_count=exported,
        skipped_count=skipped,
        output_path=str(dest_root),
        format=req.format,
        total_bytes=total_bytes,
    )
