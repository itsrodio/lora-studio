"""Collection dataset builder from extracted or local directory roots."""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Any

from backend.config import get_uploads_dir
from backend.dataset import service
from backend.dataset.archives import is_ignored_metadata_path
from backend.dataset.collection_importer.metadata import (
    _disambiguate_dataset_name,
    _find_manifest,
    _infer_kohya_trigger,
    _load_hf_metadata_captions,
    _pretty_dataset_name,
)
from backend.dataset.schemas import (
    CollectionImportResult,
    CropBox,
    DatasetCreate,
    DatasetItem,
    DatasetItemUpdate,
    ImportResult,
)
from backend.dataset.schemas.core import validate_trigger_word
from backend.dataset.thumbnails import is_supported_image


def _safe_imported_trigger(raw: str) -> tuple[str, bool]:
    try:
        return validate_trigger_word(raw), True
    except ValueError:
        return "", False


def _build_manifest_index(
    manifest_data: dict[str, Any],
) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    manifest_by_rel: dict[str, dict[str, Any]] = {}
    manifest_by_name: dict[str, dict[str, Any]] = {}
    for raw_item in manifest_data.get("items", []):
        if not isinstance(raw_item, dict):
            continue
        rel = str(raw_item.get("rel_path", "")).replace("\\", "/").lstrip("/")
        if rel:
            manifest_by_rel[rel.lower()] = raw_item
        fname = str(raw_item.get("filename", "")).strip()
        if fname:
            manifest_by_name.setdefault(fname.lower(), raw_item)
    return manifest_by_rel, manifest_by_name


def _resolve_collection_metadata(
    root: Path,
    manifest_data: dict[str, Any] | None,
    hf_captions: dict[str, str],
    *,
    fallback_name: str,
    explicit_name: str | None,
) -> tuple[str, str, str, int, str, bool, bool]:
    if manifest_data is not None:
        raw_ds_meta = manifest_data.get("dataset")
        ds_meta = raw_ds_meta if isinstance(raw_ds_meta, dict) else {}
        raw_name = explicit_name or str(ds_meta.get("name") or fallback_name)
        description = str(ds_meta.get("description") or "")[:500]
        trigger_word, trigger_valid = _safe_imported_trigger(str(ds_meta.get("trigger_word") or ""))
        raw_res = ds_meta.get("target_resolution")
        try:
            target_res_raw = int(raw_res or 1024)
        except TypeError, ValueError:
            target_res_raw = 1024
        target_resolution = max(256, min(2048, target_res_raw))
        has_name = bool(str(explicit_name or ds_meta.get("name") or "").strip())
        has_trigger = trigger_valid and bool(trigger_word.strip())
        has_res = raw_res is not None
        needs_metadata_setup = not (has_name and has_trigger and has_res)
        return (
            raw_name,
            description,
            trigger_word,
            target_resolution,
            "lora_studio_manifest",
            True,
            needs_metadata_setup,
        )

    raw_name = explicit_name or _pretty_dataset_name(fallback_name)
    trigger_word, _ = _safe_imported_trigger(_infer_kohya_trigger(root))
    inferred_source = (
        "huggingface" if hf_captions else ("kohya" if trigger_word else "folder_or_archive")
    )
    return raw_name, "", trigger_word, 1024, inferred_source, False, True


def _collect_image_paths(root: Path) -> list[Path]:
    image_paths: list[Path] = []
    for entry in sorted(root.rglob("*")):
        if not entry.is_file():
            continue
        rel_parts = entry.relative_to(root).parts
        if is_ignored_metadata_path(rel_parts):
            continue
        if is_supported_image(entry):
            image_paths.append(entry)
    return image_paths


def _build_item_update(
    item: DatasetItem,
    img_path: Path,
    manifest_dir: Path | None,
    manifest_by_rel: dict[str, dict[str, Any]],
    manifest_by_name: dict[str, dict[str, Any]],
    hf_captions: dict[str, str],
) -> DatasetItemUpdate | None:
    meta_entry: dict[str, Any] | None = None
    if manifest_dir is not None:
        try:
            rel_posix = img_path.relative_to(manifest_dir).as_posix().lower()
            meta_entry = manifest_by_rel.get(rel_posix)
        except ValueError:
            meta_entry = None
    if meta_entry is None:
        meta_entry = manifest_by_name.get(img_path.name.lower())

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
        return DatasetItemUpdate(
            caption=caption_val,
            tags=tags_val,
            crop=crop_obj,
            status=status_val,
        )

    if not item.caption:
        hf_cap = hf_captions.get(str(img_path.resolve())) or hf_captions.get(img_path.name.lower())
        if hf_cap:
            return DatasetItemUpdate(caption=hf_cap)
    return None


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
        manifest_by_rel, manifest_by_name = _build_manifest_index(manifest_data)

    hf_captions = _load_hf_metadata_captions(root)
    (
        raw_name,
        description,
        trigger_word,
        target_resolution,
        inferred_source,
        from_manifest,
        needs_metadata_setup,
    ) = _resolve_collection_metadata(
        root,
        manifest_data,
        hf_captions,
        fallback_name=fallback_name,
        explicit_name=explicit_name,
    )

    image_paths = _collect_image_paths(root)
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
            image_paths = _collect_image_paths(work_root)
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

            update_payload = _build_item_update(
                item,
                img_path,
                manifest_dir,
                manifest_by_rel,
                manifest_by_name,
                hf_captions,
            )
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
            needs_metadata_setup=needs_metadata_setup,
        )
    except Exception:
        service.delete_dataset(created_ds.id)
        raise
