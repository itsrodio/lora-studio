from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse

from backend.dataset import service
from backend.dataset.schemas import (
    BatchResult,
    BatchStatusRequest,
    DatasetItem,
    DatasetItemUpdate,
    DeleteItemsRequest,
    ImageTransformRequest,
    ImportFolderRequest,
    ImportPathsRequest,
    ImportResult,
)

router = APIRouter(prefix="/api/datasets")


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
    try:
        return await service.stage_and_import_dataset_uploads(dataset_id, files)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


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
    try:
        path, media_type = service.resolve_item_thumbnail(dataset_id, item_id)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if media_type is None:
        return FileResponse(path, headers={"Cache-Control": "no-cache"})
    return FileResponse(path, media_type=media_type, headers={"Cache-Control": "no-cache"})


@router.get(
    "/{dataset_id}/items/{item_id}/image",
    include_in_schema=False,
)
def get_item_image(dataset_id: str, item_id: str) -> FileResponse:
    try:
        source = service.resolve_item_image(dataset_id, item_id)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(source, headers={"Cache-Control": "no-cache"})


@router.get(
    "/{dataset_id}/items/{item_id}/original",
    include_in_schema=False,
)
def get_item_original(dataset_id: str, item_id: str) -> FileResponse:
    try:
        source = service.resolve_item_original(dataset_id, item_id)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(source, headers={"Cache-Control": "no-cache"})


@router.get(
    "/{dataset_id}/items/{item_id}/media",
    include_in_schema=False,
)
def get_item_media(dataset_id: str, item_id: str) -> FileResponse:
    try:
        source, media_type = service.resolve_item_media(dataset_id, item_id)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(source, media_type=media_type, headers={"Cache-Control": "no-cache"})


@router.get(
    "/{dataset_id}/items/{item_id}/sprite",
    include_in_schema=False,
)
def get_item_sprite(dataset_id: str, item_id: str) -> FileResponse:
    try:
        sprite_path, media_type = service.resolve_item_sprite(dataset_id, item_id)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(sprite_path, media_type=media_type, headers={"Cache-Control": "no-cache"})
