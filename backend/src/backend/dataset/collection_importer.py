"""One-click import of prepared dataset collections (LoRA Studio exports, Kohya, HF, or folders)."""

from __future__ import annotations

import json
import re
import shutil
import uuid
from pathlib import Path
from typing import Any

from backend.config import get_uploads_dir
from backend.dataset import service
from backend.dataset.archives import (
    ARCHIVE_SUFFIXES,
    extract_archive,
    is_ignored_metadata_path,
    is_supported_archive,
    is_unsupported_archive,
    sanitize_relative_path,
)
from backend.dataset.exporter import MANIFEST_FILENAME
from backend.dataset.schemas import (
    CollectionImportResult,
    CropBox,
    DatasetCreate,
    DatasetItem,
    DatasetItemUpdate,
    ImportResult,
)
from backend.dataset.thumbnails import is_supported_image
from backend.path_safety import resolve_local_user_path, safe_relpath

_KOHYA_DIR_RE = re.compile(r"^(\d+)_(.+)$")
_EXPORT_SUFFIX_RE = re.compile(
    r"(?:_\d+img)?(?:_(?:flat|kohya|huggingface|export))?(?:_\d{8})?$",
    re.IGNORECASE,
)


def _strip_archive_ext(name: str) -> str:
    low = name.lower()
    for suffix in ARCHIVE_SUFFIXES:
        if low.endswith(suffix):
            return name[: -len(suffix)]
    return Path(name).stem


def _pretty_dataset_name(raw: str) -> str:
    cleaned = _EXPORT_SUFFIX_RE.sub("", raw.strip())
    cleaned = re.sub(r"[_-]+", " ", cleaned).strip()
    return (cleaned or raw.strip() or "Imported Dataset")[:120]


def _disambiguate_dataset_name(desired: str) -> str:
    existing = {ds.name.lower() for ds in service.list_datasets()}
    base = desired.strip()[:110] or "Imported Dataset"
    if base.lower() not in existing:
        return base
    counter = 2
    while f"{base} ({counter})".lower() in existing:
        counter += 1
    return f"{base} ({counter})"


def _find_manifest(root: Path) -> tuple[Path, dict[str, Any]] | None:
    for candidate in sorted(root.rglob(MANIFEST_FILENAME)):
        if not candidate.is_file():
            continue
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("app") == "lora-studio":
                return candidate, data
        except Exception:
            continue
    return None


def _load_hf_metadata_captions(root: Path) -> dict[str, str]:
    captions: dict[str, str] = {}
    for meta_file in sorted(root.rglob("metadata.jsonl")):
        if not meta_file.is_file():
            continue
        parent = meta_file.parent
        try:
            lines = meta_file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for raw_line in lines:
            line = raw_line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if not isinstance(row, dict):
                continue
            file_name = str(row.get("file_name", "")).strip()
            text = str(row.get("text", "")).strip()
            if file_name and text:
                try:
                    rel = (parent / file_name).resolve()
                    captions[str(rel)] = text
                except OSError:
                    pass
                captions[file_name.lower()] = text
    return captions


def _infer_kohya_trigger(root: Path) -> str:
    for entry in sorted(root.rglob("*")):
        if not entry.is_dir():
            continue
        match = _KOHYA_DIR_RE.match(entry.name)
        if match:
            concept = match.group(2).replace("_", " ").strip()
            if concept:
                return concept[:120]
    return ""


def _build_collection_from_root(
    root: Path,
    *,
    fallback_name: str,
    explicit_name: str | None = None,
    cleanup_dir: Path | None = None,
) -> CollectionImportResult:
    found_manifest = _find_manifest(root)
    manifest_dir: Path | None = None
    manifest_data: dict[str, Any] | None = None
    manifest_by_rel: dict[str, dict[str, Any]] = {}
    manifest_by_name: dict[str, dict[str, Any]] = {}

    if found_manifest is not None:
        manifest_path, manifest_data = found_manifest
        manifest_dir = manifest_path.parent
        for raw_item in manifest_data.get("items", []):
            if not isinstance(raw_item, dict):
                continue
            rel = str(raw_item.get("rel_path", "")).replace("\\", "/").lstrip("/")
            if rel:
                manifest_by_rel[rel.lower()] = raw_item
            fname = str(raw_item.get("filename", "")).strip()
            if fname:
                manifest_by_name.setdefault(fname.lower(), raw_item)

    hf_captions = _load_hf_metadata_captions(root)

    if manifest_data is not None:
        raw_ds_meta = manifest_data.get("dataset")
        ds_meta = raw_ds_meta if isinstance(raw_ds_meta, dict) else {}
        raw_name = explicit_name or str(ds_meta.get("name") or fallback_name)
        description = str(ds_meta.get("description") or "")[:500]
        trigger_word = str(ds_meta.get("trigger_word") or "")[:120]
        try:
            target_res_raw = int(ds_meta.get("target_resolution") or 1024)
        except TypeError, ValueError:
            target_res_raw = 1024
        target_resolution = max(256, min(2048, target_res_raw))
        inferred_source = "lora_studio_manifest"
        from_manifest = True
    else:
        raw_name = explicit_name or _pretty_dataset_name(fallback_name)
        description = ""
        trigger_word = _infer_kohya_trigger(root)
        target_resolution = 1024
        inferred_source = (
            "huggingface" if hf_captions else ("kohya" if trigger_word else "folder_or_archive")
        )
        from_manifest = False

    # Verify at least one supported image exists before creating the dataset
    image_paths: list[Path] = []
    for entry in sorted(root.rglob("*")):
        if not entry.is_file():
            continue
        rel_parts = entry.relative_to(root).parts
        if is_ignored_metadata_path(rel_parts):
            continue
        if is_supported_image(entry):
            image_paths.append(entry)

    if not image_paths:
        if cleanup_dir is not None:
            shutil.rmtree(cleanup_dir, ignore_errors=True)
        raise ValueError("No supported images found in the collection archive or folder")

    final_name = _disambiguate_dataset_name(raw_name)
    created_ds = service.create_dataset(
        DatasetCreate(
            name=final_name,
            description=description,
            trigger_word=trigger_word,
            target_resolution=target_resolution,
        )
    )

    # If we staged files in a temp dir, move them into the new dataset's uploads dir
    work_root = root
    try:
        if cleanup_dir is not None:
            dest_dir = get_uploads_dir() / created_ds.id / f"collection_{uuid.uuid4().hex[:8]}"
            dest_dir.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(cleanup_dir), str(dest_dir))
            if manifest_dir is not None:
                manifest_rel = manifest_dir.relative_to(cleanup_dir)
                manifest_dir = dest_dir / manifest_rel
            rel_work = root.relative_to(cleanup_dir)
            work_root = dest_dir / rel_work
            # Refresh image paths & HF caption keys after move
            image_paths = [
                p
                for p in sorted(work_root.rglob("*"))
                if p.is_file()
                and not is_ignored_metadata_path(p.relative_to(work_root).parts)
                and is_supported_image(p)
            ]
            hf_captions = _load_hf_metadata_captions(work_root)

        existing_paths: set[str] = set()
        imported: list[DatasetItem] = []
        skipped = 0
        errors: list[str] = []

        for img_path in image_paths:
            item, err = service.ingest_image_file(
                created_ds.id,
                created_ds.target_resolution,
                img_path,
                existing_paths,
            )
            if err:
                errors.append(err)
                continue
            if item is None:
                skipped += 1
                continue

            # Apply manifest metadata (crop, status, caption, tags) or HF metadata.jsonl caption
            meta_entry: dict[str, Any] | None = None
            if manifest_dir is not None:
                try:
                    rel_posix = img_path.relative_to(manifest_dir).as_posix().lower()
                    meta_entry = manifest_by_rel.get(rel_posix)
                except ValueError:
                    meta_entry = None
            if meta_entry is None:
                meta_entry = manifest_by_name.get(img_path.name.lower())

            update_payload: DatasetItemUpdate | None = None
            if meta_entry is not None:
                raw_crop = meta_entry.get("crop")
                crop_obj: CropBox | None = None
                if isinstance(raw_crop, dict):
                    try:
                        crop_obj = CropBox.model_validate(raw_crop)
                    except Exception:
                        crop_obj = None
                caption_val = (
                    str(meta_entry["caption"])
                    if isinstance(meta_entry.get("caption"), str)
                    else item.caption
                )
                tags_val = (
                    [str(t) for t in meta_entry["tags"]]
                    if isinstance(meta_entry.get("tags"), list)
                    else None
                )
                status_val = meta_entry.get("status")
                if status_val not in ("ready", "tagged", "excluded"):
                    status_val = None
                update_payload = DatasetItemUpdate(
                    caption=caption_val,
                    tags=tags_val,
                    crop=crop_obj,
                    status=status_val,
                )
            elif not item.caption:
                hf_cap = hf_captions.get(str(img_path.resolve())) or hf_captions.get(
                    img_path.name.lower()
                )
                if hf_cap:
                    update_payload = DatasetItemUpdate(caption=hf_cap)

            if update_payload is not None:
                updated = service.update_item(created_ds.id, item.id, update_payload)
                if updated is not None:
                    item = updated

            imported.append(item)

        if not imported:
            service.delete_dataset(created_ds.id)
            raise ValueError("No readable images could be imported from the collection")

        refreshed_ds = service.get_dataset(created_ds.id) or created_ds
        return CollectionImportResult(
            dataset=refreshed_ds,
            import_result=ImportResult(
                imported_count=len(imported),
                skipped_count=skipped,
                errors=errors,
                items=imported,
            ),
            from_manifest=from_manifest,
            inferred_source=inferred_source,
        )
    except Exception:
        service.delete_dataset(created_ds.id)
        raise


def import_collection_from_staged_dir(
    staging_dir: Path,
    staged_archives: list[Path],
    *,
    fallback_name: str = "Imported Dataset",
    explicit_name: str | None = None,
) -> CollectionImportResult:
    """Finish importing a collection whose uploaded files are already streamed to staging_dir."""
    try:
        for archive_path in staged_archives:
            if len(staged_archives) == 1:
                fallback_name = _strip_archive_ext(archive_path.name)
            extract_target = staging_dir / f"_extracted_{uuid.uuid4().hex[:6]}"
            extract_archive(archive_path, extract_target)
            archive_path.unlink(missing_ok=True)

        return _build_collection_from_root(
            staging_dir,
            fallback_name=fallback_name,
            explicit_name=explicit_name,
            cleanup_dir=staging_dir,
        )
    except Exception:
        shutil.rmtree(staging_dir, ignore_errors=True)
        raise


def import_collection_from_uploads(
    files: list[tuple[str, bytes]],
    *,
    explicit_name: str | None = None,
) -> CollectionImportResult:
    """Import an uploaded archive (.zip/.tar.gz) or folder file list directly as a new dataset."""
    if not files:
        raise ValueError("No files provided")

    staging_dir = get_uploads_dir() / "_staging" / f"col_{uuid.uuid4().hex[:10]}"
    staging_dir.mkdir(parents=True, exist_ok=True)
    staging_root = staging_dir.resolve()
    staged_archives: list[Path] = []
    fallback_name: str | None = None

    try:
        for filename, content in files:
            rel = sanitize_relative_path(filename)
            if rel is None:
                continue
            if fallback_name is None:
                fallback_name = rel.parts[0] if len(rel.parts) > 1 else _strip_archive_ext(rel.name)
            try:
                dest = safe_relpath(staging_root, rel)
            except ValueError:
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content)

            if is_supported_archive(dest):
                staged_archives.append(dest)
            elif is_unsupported_archive(dest):
                dest.unlink(missing_ok=True)
                raise ValueError(
                    f"{dest.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
                )

        return import_collection_from_staged_dir(
            staging_dir,
            staged_archives,
            fallback_name=fallback_name or "Imported Dataset",
            explicit_name=explicit_name,
        )
    except Exception:
        shutil.rmtree(staging_dir, ignore_errors=True)
        raise


def import_collection_from_paths(
    paths: list[str],
    *,
    explicit_name: str | None = None,
) -> CollectionImportResult:
    """Import a local archive or folder directly as a new dataset (used by Tauri drag-and-drop)."""
    if not paths:
        raise ValueError("No paths provided")

    resolved_targets = [resolve_local_user_path(p) for p in paths]
    missing = [str(p) for p in resolved_targets if not p.exists()]
    if missing:
        raise FileNotFoundError(f"Path does not exist: {missing[0]}")

    # Single directory -> import directly without copying images (preserves disk space)
    if len(resolved_targets) == 1 and resolved_targets[0].is_dir():
        folder = resolved_targets[0]
        return _build_collection_from_root(
            folder,
            fallback_name=folder.name,
            explicit_name=explicit_name,
            cleanup_dir=None,
        )

    # Single archive -> extract into staging dir and build collection
    if len(resolved_targets) == 1 and is_supported_archive(resolved_targets[0]):
        archive = resolved_targets[0]
        staging_dir = get_uploads_dir() / "_staging" / f"col_{uuid.uuid4().hex[:10]}"
        staging_dir.mkdir(parents=True, exist_ok=True)
        try:
            extract_archive(archive, staging_dir)
            return _build_collection_from_root(
                staging_dir,
                fallback_name=_strip_archive_ext(archive.name),
                explicit_name=explicit_name,
                cleanup_dir=staging_dir,
            )
        except Exception:
            shutil.rmtree(staging_dir, ignore_errors=True)
            raise

    if len(resolved_targets) == 1 and is_unsupported_archive(resolved_targets[0]):
        raise ValueError(
            f"{resolved_targets[0].name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
        )

    # Multiple dropped items -> create a new dataset named after the first item and import paths
    first = resolved_targets[0]
    fallback = first.stem if first.is_file() else first.name
    final_name = _disambiguate_dataset_name(explicit_name or _pretty_dataset_name(fallback))
    created_ds = service.create_dataset(DatasetCreate(name=final_name))
    imp_result = service.import_paths(created_ds.id, paths, recursive=True)
    if imp_result.imported_count == 0:
        service.delete_dataset(created_ds.id)
        raise ValueError("No supported images found in dropped items")
    refreshed = service.get_dataset(created_ds.id) or created_ds
    return CollectionImportResult(
        dataset=refreshed,
        import_result=imp_result,
        from_manifest=False,
        inferred_source="paths",
    )
