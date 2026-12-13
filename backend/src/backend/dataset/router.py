from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from backend.dataset import service
from backend.dataset.autotag_manager import autotag_manager
from backend.dataset.schemas import (
    AutotagJobStatus,
    AutotagStartRequest,
    BatchReplaceRequest,
    BatchResult,
    BatchTriggerWordRequest,
    BucketDistributionResponse,
    DatasetCreate,
    DatasetItem,
    DatasetItemUpdate,
    DatasetSummary,
    DatasetUpdate,
    DeleteItemsRequest,
    ImageTransformRequest,
    ImportFolderRequest,
    ImportPathsRequest,
    ImportResult,
    TagFrequency,
)
from backend.dataset.thumbnails import generate_thumbnail, get_thumb_path

router = APIRouter(prefix="/api/datasets", tags=["datasets"])


@router.get("", response_model=list[DatasetSummary], operation_id="listDatasets")
def list_datasets() -> list[DatasetSummary]:
    return service.list_datasets()


@router.post("", response_model=DatasetSummary, status_code=201, operation_id="createDataset")
def create_dataset(payload: DatasetCreate) -> DatasetSummary:
    return service.create_dataset(payload)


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
def delete_dataset(dataset_id: str) -> None:
    if not service.delete_dataset(dataset_id):
        raise HTTPException(status_code=404, detail="Dataset not found")


@router.get(
    "/{dataset_id}/items", response_model=list[DatasetItem], operation_id="listDatasetItems"
)
def list_dataset_items(
    dataset_id: str,
    search: str | None = Query(default=None),
    tag: str | None = Query(default=None),
    status: str | None = Query(default=None),
) -> list[DatasetItem]:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.list_items(dataset_id, search=search, tag=tag, status=status)


@router.post(
    "/{dataset_id}/import-folder",
    response_model=ImportResult,
    operation_id="importDatasetFolder",
)
def import_dataset_folder(dataset_id: str, payload: ImportFolderRequest) -> ImportResult:
    try:
        return service.import_folder(dataset_id, payload.folder_path, recursive=payload.recursive)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/import-paths",
    response_model=ImportResult,
    operation_id="importDatasetPaths",
)
def import_dataset_paths(dataset_id: str, payload: ImportPathsRequest) -> ImportResult:
    try:
        return service.import_paths(dataset_id, payload.paths, recursive=payload.recursive)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/upload",
    response_model=ImportResult,
    operation_id="uploadDatasetImages",
)
async def upload_dataset_images(
    dataset_id: str,
    files: list[UploadFile] = File(...),  # noqa: B008
) -> ImportResult:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    file_blobs: list[tuple[str, bytes]] = []
    for upload in files:
        content = await upload.read()
        file_blobs.append((upload.filename or "image.png", content))
    return service.import_uploaded_files(dataset_id, file_blobs)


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
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    deleted = service.delete_items(dataset_id, payload.item_ids)
    return BatchResult(updated_count=deleted)


@router.get(
    "/{dataset_id}/items/{item_id}/thumb",
    include_in_schema=False,
)
def get_item_thumbnail(dataset_id: str, item_id: str) -> FileResponse:
    item = service.get_item(dataset_id, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    thumb_path = get_thumb_path(dataset_id, item_id)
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
    return service.batch_find_replace(dataset_id, payload)


@router.get(
    "/{dataset_id}/tags",
    response_model=list[TagFrequency],
    operation_id="getDatasetTags",
)
def get_dataset_tags(dataset_id: str) -> list[TagFrequency]:
    if service.get_dataset(dataset_id) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return service.get_tag_frequencies(dataset_id)


@router.get(
    "/{dataset_id}/buckets",
    response_model=BucketDistributionResponse,
    operation_id="getDatasetBuckets",
)
def get_dataset_buckets(dataset_id: str) -> BucketDistributionResponse:
    try:
        return service.get_bucket_distribution(dataset_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/autotag/start",
    response_model=AutotagJobStatus,
    operation_id="startAutotag",
)
async def start_autotag(dataset_id: str, payload: AutotagStartRequest) -> AutotagJobStatus:
    try:
        return await autotag_manager.start(dataset_id, payload)
    except ValueError as exc:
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
