from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from backend.dataset import exporter, service
from backend.dataset.schemas import (
    AnalyzeDatasetResult,
    BatchCleanRequest,
    BatchReplaceRequest,
    BatchResult,
    BatchTriggerWordRequest,
    BatchUndoStatus,
    BucketDistributionResponse,
    DatasetAnalyticsResponse,
    DatasetExportFolderRequest,
    DatasetExportRequest,
    DatasetExportResult,
    DuplicatesResponse,
    TagFrequency,
    TagFrequencyMode,
)

router = APIRouter(prefix="/api/datasets")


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
