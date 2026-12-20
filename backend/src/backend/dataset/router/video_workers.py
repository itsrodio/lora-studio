from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from backend.dataset import service
from backend.dataset.schemas import (
    VideoCaptionJobStatus,
    VideoCaptionStartRequest,
    VideoResampleFpsJobStatus,
    VideoResampleFpsStartRequest,
    VideoSceneSplitJobStatus,
    VideoSceneSplitStartRequest,
)
from backend.dataset.video_caption_manager import video_caption_manager
from backend.dataset.video_fps_manager import video_fps_manager
from backend.dataset.video_split_manager import video_split_manager

router = APIRouter(prefix="/api/datasets")

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


@router.post(
    "/{dataset_id}/video-split/start",
    response_model=VideoSceneSplitJobStatus,
    operation_id="startVideoSplit",
)
async def start_video_split(
    dataset_id: str, payload: VideoSceneSplitStartRequest
) -> VideoSceneSplitJobStatus:
    try:
        return await video_split_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/video-split/status",
    response_model=VideoSceneSplitJobStatus,
    operation_id="getVideoSplitStatus",
)
def get_video_split_status(dataset_id: str) -> VideoSceneSplitJobStatus:
    return video_split_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/video-split/stop",
    response_model=VideoSceneSplitJobStatus,
    operation_id="stopVideoSplit",
)
async def stop_video_split(dataset_id: str) -> VideoSceneSplitJobStatus:
    return await video_split_manager.stop(dataset_id)


@router.get("/{dataset_id}/video-split/stream", include_in_schema=False)
async def stream_video_split(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        video_split_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post(
    "/{dataset_id}/video-fps/start",
    response_model=VideoResampleFpsJobStatus,
    operation_id="startVideoFps",
)
async def start_video_fps(
    dataset_id: str, payload: VideoResampleFpsStartRequest
) -> VideoResampleFpsJobStatus:
    try:
        return await video_fps_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/video-fps/status",
    response_model=VideoResampleFpsJobStatus,
    operation_id="getVideoFpsStatus",
)
def get_video_fps_status(dataset_id: str) -> VideoResampleFpsJobStatus:
    return video_fps_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/video-fps/stop",
    response_model=VideoResampleFpsJobStatus,
    operation_id="stopVideoFps",
)
async def stop_video_fps(dataset_id: str) -> VideoResampleFpsJobStatus:
    return await video_fps_manager.stop(dataset_id)


@router.get("/{dataset_id}/video-fps/stream", include_in_schema=False)
async def stream_video_fps(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        video_fps_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.post(
    "/{dataset_id}/video-caption/start",
    response_model=VideoCaptionJobStatus,
    operation_id="startVideoCaption",
)
async def start_video_caption(
    dataset_id: str, payload: VideoCaptionStartRequest
) -> VideoCaptionJobStatus:
    try:
        return await video_caption_manager.start(dataset_id, payload)
    except service.DatasetNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get(
    "/{dataset_id}/video-caption/status",
    response_model=VideoCaptionJobStatus,
    operation_id="getVideoCaptionStatus",
)
def get_video_caption_status(dataset_id: str) -> VideoCaptionJobStatus:
    return video_caption_manager.get_status(dataset_id)


@router.post(
    "/{dataset_id}/video-caption/stop",
    response_model=VideoCaptionJobStatus,
    operation_id="stopVideoCaption",
)
async def stop_video_caption(dataset_id: str) -> VideoCaptionJobStatus:
    return await video_caption_manager.stop(dataset_id)


@router.get("/{dataset_id}/video-caption/stream", include_in_schema=False)
async def stream_video_caption(dataset_id: str) -> StreamingResponse:
    return StreamingResponse(
        video_caption_manager.subscribe(dataset_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )
