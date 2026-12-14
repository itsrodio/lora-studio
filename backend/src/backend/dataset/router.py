from __future__ import annotations

import asyncio
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from starlette.background import BackgroundTask

from backend.config import get_uploads_dir
from backend.dataset import collection_importer, exporter, service
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.archives import (
    is_supported_archive,
    is_unsupported_archive,
    sanitize_relative_path,
)
from backend.dataset.autocrop_manager import autocrop_manager
from backend.dataset.autotag_manager import autotag_manager
from backend.dataset.schemas import (
    AnalyzeDatasetResult,
    AutoCropJobStatus,
    AutoCropStartRequest,
    AutotagJobStatus,
    AutotagStartRequest,
    BatchCleanRequest,
    BatchReplaceRequest,
    BatchResult,
    BatchStatusRequest,
    BatchTriggerWordRequest,
    BatchUndoStatus,
    BlacklistPresetResponse,
    BucketDistributionResponse,
    CollectionImportPathsRequest,
    CollectionImportResult,
    DatasetAnalyticsResponse,
    DatasetCreate,
    DatasetExportFolderRequest,
    DatasetExportRequest,
    DatasetExportResult,
    DatasetItem,
    DatasetItemUpdate,
    DatasetSummary,
    DatasetUpdate,
    DeleteItemsRequest,
    DuplicatesResponse,
    ImageTransformRequest,
    ImportFolderRequest,
    ImportPathsRequest,
    ImportResult,
    TagFrequency,
    TagFrequencyMode,
    UpscaleJobStatus,
    UpscaleStartRequest,
)
from backend.dataset.thumbnails import generate_thumbnail, get_thumb_path
from backend.dataset.upscale_manager import upscale_manager
from backend.path_safety import safe_relpath, safe_subpath

router = APIRouter(prefix="/api/datasets", tags=["datasets"])

_UPLOAD_CHUNK_BYTES = 1024 * 1024  # 1 MiB
_MAX_UPLOAD_TOTAL_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB per upload request


async def _stream_uploads_to_dir(
    uploads: list[UploadFile],
    dest_dir: Path,
    *,
    default_filename: str,
    reject_unsupported_archive: bool = False,
) -> tuple[list[Path], list[str], int, str | None]:
    """Stream multipart uploads to disk in chunks without buffering entire payloads in RAM."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_root = dest_dir.resolve()
    staged_archives: list[Path] = []
    errors: list[str] = []
    skipped = 0
    total_written = 0
    first_rel_name: str | None = None

    for upload in uploads:
        rel = sanitize_relative_path(upload.filename or default_filename)
        if rel is None:
            await upload.close()
            continue
        if first_rel_name is None:
            first_rel_name = (
                rel.parts[0]
                if len(rel.parts) > 1
                else collection_importer._strip_archive_ext(rel.name)
            )
        try:
            dest = safe_relpath(dest_root, rel)
        except ValueError:
            skipped += 1
            await upload.close()
            continue

        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            with dest.open("wb") as fh:
                while True:
                    chunk = await upload.read(_UPLOAD_CHUNK_BYTES)
                    if not chunk:
                        break
                    total_written += len(chunk)
                    if total_written > _MAX_UPLOAD_TOTAL_BYTES:
                        raise ValueError("Upload exceeds maximum allowed size (4 GiB).")
                    fh.write(chunk)
        except Exception:
            dest.unlink(missing_ok=True)
            raise
        finally:
            await upload.close()

        if is_supported_archive(dest):
            staged_archives.append(dest)
        elif is_unsupported_archive(dest):
            dest.unlink(missing_ok=True)
            msg = f"{dest.name}: .rar/.7z archives are not supported (use .zip or .tar.gz)"
            if reject_unsupported_archive:
                raise ValueError(msg)
            errors.append(msg)

    return staged_archives, errors, skipped, first_rel_name


@router.get("", response_model=list[DatasetSummary], operation_id="listDatasets")
def list_datasets() -> list[DatasetSummary]:
    return service.list_datasets()


@router.post("", response_model=DatasetSummary, status_code=201, operation_id="createDataset")
def create_dataset(payload: DatasetCreate) -> DatasetSummary:
    return service.create_dataset(payload)


@router.get(
    "/blacklist-preset",
    response_model=BlacklistPresetResponse,
    operation_id="getBlacklistPreset",
)
def get_blacklist_preset() -> BlacklistPresetResponse:
    return BlacklistPresetResponse(phrases=list(DEFAULT_VLM_BLACKLIST))


@router.post(
    "/import-collection",
    response_model=CollectionImportResult,
    status_code=201,
    operation_id="importDatasetCollection",
)
async def import_dataset_collection(
    files: list[UploadFile] = File(...),  # noqa: B008
    name: str | None = Form(default=None),
) -> CollectionImportResult:
    if not files:
        raise HTTPException(status_code=400, detail="No files provided")
    staging_dir = get_uploads_dir() / "_staging" / f"col_{uuid.uuid4().hex[:10]}"
    try:
        staged_archives, _errors, _skipped, fallback_name = await _stream_uploads_to_dir(
            files,
            staging_dir,
            default_filename="collection.zip",
            reject_unsupported_archive=True,
        )
        return await asyncio.to_thread(
            collection_importer.import_collection_from_staged_dir,
            staging_dir,
            staged_archives,
            fallback_name=fallback_name or "Imported Dataset",
            explicit_name=name.strip() if name and name.strip() else None,
        )
    except ValueError as exc:
        shutil.rmtree(staging_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        shutil.rmtree(staging_dir, ignore_errors=True)
        raise


@router.post(
    "/import-collection-paths",
    response_model=CollectionImportResult,
    status_code=201,
    operation_id="importDatasetCollectionPaths",
)
def import_dataset_collection_paths(
    payload: CollectionImportPathsRequest,
) -> CollectionImportResult:
    try:
        return collection_importer.import_collection_from_paths(
            payload.paths,
            explicit_name=payload.name.strip() if payload.name and payload.name.strip() else None,
        )
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{dataset_id}", response_model=DatasetSummary, operation_id="getDataset")
def get_dataset(dataset_id: str) -> DatasetSummary:
    ds = service.get_dataset(dataset_id)
    if ds is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return ds


@router.patch("/{dataset_id}", response_model=DatasetSummary, operation_id="updateDataset")
def update_dataset(dataset_id: str, payload: DatasetUpdate) -> DatasetSummary:
    ds = service.update_dataset(dataset_id, payload)
    if ds is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return ds


@router.delete("/{dataset_id}", status_code=204, operation_id="deleteDataset")
async def delete_dataset(dataset_id: str) -> None:
    if await asyncio.to_thread(service.get_dataset, dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    await asyncio.gather(
        autotag_manager.stop_and_clear(dataset_id),
        autocrop_manager.stop_and_clear(dataset_id),
        upscale_manager.stop_and_clear(dataset_id),
        return_exceptions=True,
    )
    if not await asyncio.to_thread(service.delete_dataset, dataset_id):
        raise HTTPException(status_code=404, detail="Dataset not found")


@router.get(
    "/{dataset_id}/items", response_model=list[DatasetItem], operation_id="listDatasetItems"
)
def list_dataset_items(
    dataset_id: str,
    search: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
    quality_filter: str | None = Query(default=None),
    sort_by: str | None = Query(default=None),
) -> list[DatasetItem]:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.list_items(
        dataset_id,
        search=search,
        tag=tag,
        status=status,
        quality_filter=quality_filter,
        sort_by=sort_by,
    )


@router.post(
    "/{dataset_id}/import-folder",
    response_model=ImportResult,
    operation_id="importDatasetFolder",
)
def import_dataset_folder(dataset_id: str, payload: ImportFolderRequest) -> ImportResult:
    try:
        return service.import_folder(dataset_id, payload.folder_path, recursive=payload.recursive)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/import-paths",
    response_model=ImportResult,
    operation_id="importDatasetPaths",
)
def import_dataset_paths(dataset_id: str, payload: ImportPathsRequest) -> ImportResult:
    try:
        return service.import_paths(dataset_id, payload.paths, recursive=payload.recursive)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/upload",
    response_model=ImportResult,
    operation_id="uploadDatasetImages",
)
async def upload_dataset_images(
    dataset_id: str,
    files: list[UploadFile] = File(...),  # noqa: B008
) -> ImportResult:
    ds = await asyncio.to_thread(service.get_dataset, dataset_id)
    if ds is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    batch_dir = safe_subpath(get_uploads_dir(), ds.id, f"batch_{uuid.uuid4().hex[:8]}")
    try:
        staged_archives, errors, skipped, _ = await _stream_uploads_to_dir(
            files,
            batch_dir,
            default_filename="image.png",
        )
        return await asyncio.to_thread(
            service.import_staged_dir,
            ds.id,
            batch_dir,
            staged_archives,
            initial_errors=errors,
            initial_skipped=skipped,
        )
    except service.DatasetNotFoundError as exc:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        shutil.rmtree(batch_dir, ignore_errors=True)
        raise


@router.get(
    "/{dataset_id}/items/{item_id}",
    response_model=DatasetItem,
    operation_id="getDatasetItem",
)
def get_dataset_item(dataset_id: str, item_id: str) -> DatasetItem:
    item = service.get_item(dataset_id, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    return item


@router.patch(
    "/{dataset_id}/items/{item_id}",
    response_model=DatasetItem,
    operation_id="updateDatasetItem",
)
def update_dataset_item(
    dataset_id: str,
    item_id: str,
    payload: DatasetItemUpdate,
) -> DatasetItem:
    item = service.update_item(dataset_id, item_id, payload)
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    return item


@router.post(
    "/{dataset_id}/items/{item_id}/transform",
    response_model=DatasetItem,
    operation_id="transformDatasetItem",
)
def transform_dataset_item(
    dataset_id: str,
    item_id: str,
    payload: ImageTransformRequest,
) -> DatasetItem:
    try:
        item = service.transform_item_image(dataset_id, item_id, payload)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    return item


@router.post(
    "/{dataset_id}/items/delete",
    response_model=BatchResult,
    operation_id="deleteDatasetItems",
)
def delete_dataset_items(dataset_id: str, payload: DeleteItemsRequest) -> BatchResult:
    ds = service.get_dataset(dataset_id)
    if ds is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    deleted = service.delete_items(ds.id, payload.item_ids)
    return BatchResult(updated_count=deleted, matched_count=deleted)


@router.post(
    "/{dataset_id}/items/status",
    response_model=BatchResult,
    operation_id="batchSetItemStatus",
)
def batch_set_item_status(dataset_id: str, payload: BatchStatusRequest) -> BatchResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.batch_set_status(dataset_id, payload)


@router.get(
    "/{dataset_id}/items/{item_id}/thumb",
    include_in_schema=False,
)
def get_item_thumbnail(dataset_id: str, item_id: str) -> FileResponse:
    item = service.get_item(dataset_id, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    thumb_path = get_thumb_path(item.dataset_id, item.id)
    source = Path(item.source_path)
    if not thumb_path.is_file():
        if not source.is_file():
            raise HTTPException(status_code=404, detail="Source image missing")
        if not generate_thumbnail(source, thumb_path):
            return FileResponse(source, headers={"Cache-Control": "no-cache"})
    return FileResponse(thumb_path, media_type="image/webp", headers={"Cache-Control": "no-cache"})


@router.get(
    "/{dataset_id}/items/{item_id}/image",
    include_in_schema=False,
)
def get_item_image(dataset_id: str, item_id: str) -> FileResponse:
    item = service.get_item(dataset_id, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    source = Path(item.source_path)
    if not source.is_file():
        raise HTTPException(status_code=404, detail="Source image missing")
    return FileResponse(source, headers={"Cache-Control": "no-cache"})


@router.post(
    "/{dataset_id}/batch/trigger-word",
    response_model=BatchResult,
    operation_id="batchTriggerWord",
)
def batch_trigger_word(dataset_id: str, payload: BatchTriggerWordRequest) -> BatchResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.apply_trigger_word(dataset_id, payload)


@router.post(
    "/{dataset_id}/batch/replace",
    response_model=BatchResult,
    operation_id="batchFindReplace",
)
def batch_find_replace(dataset_id: str, payload: BatchReplaceRequest) -> BatchResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    try:
        return service.batch_find_replace(dataset_id, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/batch/clean",
    response_model=BatchResult,
    operation_id="batchCleanCaptions",
)
def batch_clean_captions(dataset_id: str, payload: BatchCleanRequest) -> BatchResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.batch_clean_captions(dataset_id, payload)


@router.get(
    "/{dataset_id}/batch/undo-status",
    response_model=BatchUndoStatus,
    operation_id="getBatchUndoStatus",
)
def get_batch_undo_status(dataset_id: str) -> BatchUndoStatus:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.get_batch_undo_status(dataset_id)


@router.post(
    "/{dataset_id}/batch/undo",
    response_model=BatchResult,
    operation_id="undoBatchCaptions",
)
def undo_batch_captions(dataset_id: str) -> BatchResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.undo_last_batch_caption(dataset_id)


@router.get(
    "/{dataset_id}/tags",
    response_model=list[TagFrequency],
    operation_id="getDatasetTags",
)
def get_dataset_tags(
    dataset_id: str,
    mode: TagFrequencyMode = Query(default="tags"),  # noqa: B008
) -> list[TagFrequency]:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.get_tag_frequencies(dataset_id, mode=mode)


@router.get(
    "/{dataset_id}/buckets",
    response_model=BucketDistributionResponse,
    operation_id="getDatasetBuckets",
)
def get_dataset_buckets(dataset_id: str) -> BucketDistributionResponse:
    try:
        return service.get_bucket_distribution(dataset_id)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/analyze",
    response_model=AnalyzeDatasetResult,
    operation_id="analyzeDatasetQuality",
)
def analyze_dataset_quality(
    dataset_id: str,
    force: bool = Query(default=False),
) -> AnalyzeDatasetResult:
    try:
        return service.analyze_dataset_items(dataset_id, force=force)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/duplicates",
    response_model=DuplicatesResponse,
    operation_id="getDatasetDuplicates",
)
def get_dataset_duplicates(
    dataset_id: str,
    threshold: int = Query(default=8, ge=0, le=32),
) -> DuplicatesResponse:
    try:
        return service.find_duplicates(dataset_id, threshold=threshold)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/analytics",
    response_model=DatasetAnalyticsResponse,
    operation_id="getDatasetAnalytics",
)
def get_dataset_analytics(dataset_id: str) -> DatasetAnalyticsResponse:
    try:
        return service.get_dataset_analytics(dataset_id)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/export/zip",
    operation_id="exportDatasetZip",
)
def export_dataset_zip(dataset_id: str, payload: DatasetExportRequest) -> FileResponse:
    try:
        zip_path, download_name = exporter.export_dataset_to_zip(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return FileResponse(
        path=zip_path,
        media_type="application/zip",
        filename=download_name,
        background=BackgroundTask(zip_path.unlink, missing_ok=True),
    )


@router.post(
    "/{dataset_id}/export/folder",
    response_model=DatasetExportResult,
    operation_id="exportDatasetFolder",
)
def export_dataset_folder(
    dataset_id: str, payload: DatasetExportFolderRequest
) -> DatasetExportResult:
    try:
        return exporter.export_dataset_to_folder(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (LookupError, FileExistsError, OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/autotag/start",
    response_model=AutotagJobStatus,
    operation_id="startAutotag",
)
async def start_autotag(dataset_id: str, payload: AutotagStartRequest) -> AutotagJobStatus:
    try:
        return await autotag_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/autotag/status",
    response_model=AutotagJobStatus,
    operation_id="getAutotagStatus",
)
def get_autotag_status(dataset_id: str) -> AutotagJobStatus:
    return autotag_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/autotag/stop",
    response_model=AutotagJobStatus,
    operation_id="stopAutotag",
)
async def stop_autotag(dataset_id: str) -> AutotagJobStatus:
    return await autotag_manager.stop(dataset_id)


@router.get(
    "/{dataset_id}/autotag/stream",
    include_in_schema=False,
)
async def stream_autotag(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        autotag_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/{dataset_id}/autocrop/start",
    response_model=AutoCropJobStatus,
    operation_id="startAutoCrop",
)
async def start_autocrop(dataset_id: str, payload: AutoCropStartRequest) -> AutoCropJobStatus:
    try:
        return await autocrop_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/autocrop/status",
    response_model=AutoCropJobStatus,
    operation_id="getAutoCropStatus",
)
def get_autocrop_status(dataset_id: str) -> AutoCropJobStatus:
    return autocrop_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/autocrop/stop",
    response_model=AutoCropJobStatus,
    operation_id="stopAutoCrop",
)
async def stop_autocrop(dataset_id: str) -> AutoCropJobStatus:
    return await autocrop_manager.stop(dataset_id)


@router.get(
    "/{dataset_id}/autocrop/stream",
    include_in_schema=False,
)
async def stream_autocrop(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        autocrop_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/{dataset_id}/upscale/start",
    response_model=UpscaleJobStatus,
    operation_id="startUpscale",
)
async def start_upscale(dataset_id: str, payload: UpscaleStartRequest) -> UpscaleJobStatus:
    try:
        return await upscale_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/upscale/status",
    response_model=UpscaleJobStatus,
    operation_id="getUpscaleStatus",
)
def get_upscale_status(dataset_id: str) -> UpscaleJobStatus:
    return upscale_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/upscale/stop",
    response_model=UpscaleJobStatus,
    operation_id="stopUpscale",
)
async def stop_upscale(dataset_id: str) -> UpscaleJobStatus:
    return await upscale_manager.stop(dataset_id)


@router.get(
    "/{dataset_id}/upscale/stream",
    include_in_schema=False,
)
async def stream_upscale(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        upscale_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
