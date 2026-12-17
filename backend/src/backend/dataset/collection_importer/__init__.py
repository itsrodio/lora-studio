"""One-click import of prepared dataset collections (LoRA Studio exports, Kohya, HF, or folders)."""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path

from backend.config import get_uploads_dir
from backend.dataset import service
from backend.dataset.archives import (
    extract_archive,
    is_supported_archive,
    is_unsupported_archive,
    sanitize_relative_path,
)
from backend.dataset.collection_importer.builder import _build_collection_from_root
from backend.dataset.collection_importer.metadata import (
    _disambiguate_dataset_name,
    _pretty_dataset_name,
    _strip_archive_ext,
)
from backend.dataset.schemas import CollectionImportResult, DatasetCreate
from backend.path_safety import resolve_local_user_path, safe_relpath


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
        needs_metadata_setup=True,
    )


__all__ = [
    "_strip_archive_ext",
    "import_collection_from_paths",
    "import_collection_from_staged_dir",
    "import_collection_from_uploads",
]
