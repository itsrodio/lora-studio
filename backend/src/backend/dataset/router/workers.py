from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from backend.dataset import service
from backend.dataset.autocrop_manager import autocrop_manager
from backend.dataset.autotag_manager import autotag_manager
from backend.dataset.schemas import (
    AutoCropJobStatus,
    AutoCropStartRequest,
    AutotagJobStatus,
    AutotagStartRequest,
    UpscaleJobStatus,
    UpscaleStartRequest,
)
from backend.dataset.upscale_manager import upscale_manager

router = APIRouter(prefix="/api/datasets")

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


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
        headers=_SSE_HEADERS,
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
        headers=_SSE_HEADERS,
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
        headers=_SSE_HEADERS,
    )
