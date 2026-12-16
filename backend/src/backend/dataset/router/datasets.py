from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from backend.dataset import collection_importer, service
from backend.dataset.analysis import DEFAULT_VLM_BLACKLIST
from backend.dataset.schemas import (
    BlacklistPresetResponse,
    CollectionImportPathsRequest,
    CollectionImportResult,
    DatasetCreate,
    DatasetSummary,
    DatasetUpdate,
)

router = APIRouter(prefix="/api/datasets")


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
    try:
        return await service.stage_and_import_collection_uploads(
            files,
            explicit_name=name.strip() if name and name.strip() else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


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
    try:
        await service.delete_dataset_with_workers(dataset_id)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
