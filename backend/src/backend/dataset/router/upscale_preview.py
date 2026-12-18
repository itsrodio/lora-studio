from __future__ import annotations

from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import FileResponse, StreamingResponse

from backend.dataset import service
from backend.dataset.schemas import (
    DatasetItem,
    UpscalePreviewApplyRequest,
    UpscalePreviewSessionStatus,
    UpscalePreviewStartRequest,
)
from backend.dataset.upscale_preview_manager import upscale_preview_manager

router = APIRouter(prefix="/api/datasets")

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.post(
    "/{dataset_id}/items/{item_id}/upscale-preview/start",
    response_model=UpscalePreviewSessionStatus,
    operation_id="startUpscalePreview",
)
async def start_upscale_preview(
    dataset_id: str,
    item_id: str,
    payload: UpscalePreviewStartRequest,
) -> UpscalePreviewSessionStatus:
    try:
        return await upscale_preview_manager.start(dataset_id, item_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/items/{item_id}/upscale-preview/active",
    response_model=UpscalePreviewSessionStatus | None,
    operation_id="getActiveUpscalePreview",
)
def get_active_upscale_preview(
    dataset_id: str,
    item_id: str,
) -> UpscalePreviewSessionStatus | None:
    return upscale_preview_manager.get_active_for_item(dataset_id, item_id)


@router.get(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}/status",
    response_model=UpscalePreviewSessionStatus,
    operation_id="getUpscalePreviewStatus",
)
def get_upscale_preview_status(
    dataset_id: str,
    item_id: str,
    session_id: str,
) -> UpscalePreviewSessionStatus:
    try:
        return upscale_preview_manager.get_status(dataset_id, item_id, session_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}/stream",
    include_in_schema=False,
)
async def stream_upscale_preview(
    dataset_id: str,
    item_id: str,
    session_id: str,
) -> StreamingResponse:
    try:
        stream = upscale_preview_manager.subscribe(dataset_id, item_id, session_id)
        # Validate session eagerly before opening stream
        upscale_preview_manager.get_status(dataset_id, item_id, session_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return StreamingResponse(stream, media_type="text/event-stream", headers=_SSE_HEADERS)


@router.get(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}/image/{model}",
    include_in_schema=False,
)
def get_upscale_preview_image(
    dataset_id: str,
    item_id: str,
    session_id: str,
    model: str,
) -> FileResponse:
    try:
        path = upscale_preview_manager.resolve_candidate_image(
            dataset_id, item_id, session_id, model
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(path, headers={"Cache-Control": "no-cache"})


@router.post(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}/stop",
    response_model=UpscalePreviewSessionStatus,
    operation_id="stopUpscalePreview",
)
async def stop_upscale_preview(
    dataset_id: str,
    item_id: str,
    session_id: str,
) -> UpscalePreviewSessionStatus:
    try:
        return await upscale_preview_manager.stop(dataset_id, item_id, session_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}/apply",
    response_model=DatasetItem,
    operation_id="applyUpscalePreview",
)
async def apply_upscale_preview(
    dataset_id: str,
    item_id: str,
    session_id: str,
    payload: UpscalePreviewApplyRequest,
) -> DatasetItem:
    try:
        return await upscale_preview_manager.apply(dataset_id, item_id, session_id, payload.model)
    except (LookupError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete(
    "/{dataset_id}/items/{item_id}/upscale-preview/{session_id}",
    status_code=204,
    operation_id="discardUpscalePreview",
)
async def discard_upscale_preview(
    dataset_id: str,
    item_id: str,
    session_id: str,
) -> Response:
    try:
        await upscale_preview_manager.discard(dataset_id, item_id, session_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(status_code=204)
