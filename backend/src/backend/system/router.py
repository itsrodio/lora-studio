from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse

from backend.config import APP_VERSION, get_data_dir
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    ActiveTaskInfo,
    ActiveTasksResponse,
    AppSettingsResponse,
    AppSettingsUpdate,
    HealthResponse,
    HfTokenRevealResponse,
    HfTokenValidationRequest,
    HfTokenValidationResponse,
    RuntimeInstallStatus,
    SystemInfoResponse,
)
from backend.system.settings import (
    get_app_settings,
    reveal_hf_token,
    update_app_settings,
    validate_hf_token,
)

router = APIRouter(tags=["system"])

_START_TIME = time.monotonic()


@router.get("/api/health", response_model=HealthResponse, operation_id="getHealth")
def get_health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        version=APP_VERSION,
        uptime_seconds=round(time.monotonic() - _START_TIME, 2),
        data_dir=str(get_data_dir()),
    )


@router.get("/api/system/info", response_model=SystemInfoResponse, operation_id="getSystemInfo")
def get_system_info() -> SystemInfoResponse:
    return collect_system_info()


@router.get(
    "/api/system/settings",
    response_model=AppSettingsResponse,
    operation_id="getAppSettings",
)
def read_app_settings() -> AppSettingsResponse:
    return get_app_settings()


@router.patch(
    "/api/system/settings",
    response_model=AppSettingsResponse,
    operation_id="updateAppSettings",
)
def patch_app_settings(body: AppSettingsUpdate) -> AppSettingsResponse:
    try:
        return update_app_settings(body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get(
    "/api/system/settings/hf-token",
    response_model=HfTokenRevealResponse,
    operation_id="revealHfToken",
)
def get_revealed_hf_token() -> HfTokenRevealResponse:
    return reveal_hf_token()


@router.post(
    "/api/system/settings/validate-hf-token",
    response_model=HfTokenValidationResponse,
    operation_id="validateHfToken",
)
async def post_validate_hf_token(body: HfTokenValidationRequest) -> HfTokenValidationResponse:
    return await asyncio.to_thread(validate_hf_token, body.hf_token)


@router.get(
    "/api/system/runtime/status",
    response_model=RuntimeInstallStatus,
    operation_id="getMlRuntimeStatus",
)
def get_ml_runtime_status() -> RuntimeInstallStatus:
    return ml_runtime_manager.get_status()


@router.post(
    "/api/system/runtime/install-vlm",
    response_model=RuntimeInstallStatus,
    operation_id="installVlmRuntime",
)
async def install_vlm_runtime() -> RuntimeInstallStatus:
    sys_info = await asyncio.to_thread(collect_system_info)
    return await ml_runtime_manager.start_vlm_install(has_nvidia_gpu=len(sys_info.gpus) > 0)


@router.get("/api/system/runtime/stream", include_in_schema=False)
async def stream_ml_runtime() -> StreamingResponse:
    return StreamingResponse(
        ml_runtime_manager.subscribe(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def collect_active_tasks() -> ActiveTasksResponse:
    from backend.dataset.autotag_manager import autotag_manager
    from backend.runners.ai_toolkit import training_manager

    tasks: list[ActiveTaskInfo] = []

    for job in training_manager.list_active_jobs():
        detail = (
            f"Step {job.current_step}/{job.total_steps}"
            if job.total_steps > 0
            else job.status.capitalize()
        )
        tasks.append(
            ActiveTaskInfo(
                kind="training",
                id=job.id,
                label=f"Training: {job.name}",
                detail=detail,
            )
        )

    for session in autotag_manager.list_active_sessions():
        detail = (
            f"{session.processed}/{session.total} images" if session.total > 0 else session.message
        )
        tasks.append(
            ActiveTaskInfo(
                kind="autotag",
                id=session.dataset_id,
                label=f"Auto-Tagging ({session.model or 'VLM'})",
                detail=detail,
            )
        )

    if ml_runtime_manager.is_installing():
        runtime_status = ml_runtime_manager.get_status()
        tasks.append(
            ActiveTaskInfo(
                kind="runtime_install",
                id="ml-runtime",
                label="ML Runtime Installation",
                detail=f"{runtime_status.progress}% — {runtime_status.message}".strip(" —"),
            )
        )

    return ActiveTasksResponse(has_active_tasks=len(tasks) > 0, tasks=tasks)


@router.get(
    "/api/system/active-tasks",
    response_model=ActiveTasksResponse,
    operation_id="getActiveTasks",
)
def get_active_tasks() -> ActiveTasksResponse:
    return collect_active_tasks()


@router.post(
    "/api/system/stop-active-tasks",
    response_model=ActiveTasksResponse,
    operation_id="stopActiveTasks",
)
async def stop_active_tasks() -> ActiveTasksResponse:
    from backend.dataset.autotag_manager import autotag_manager
    from backend.runners.ai_toolkit import training_manager

    await training_manager.stop_all_active()
    await autotag_manager.stop_all_active()
    await ml_runtime_manager.stop_install()
    return collect_active_tasks()


@router.websocket("/api/system/ws")
async def system_telemetry_ws(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            info = await asyncio.to_thread(collect_system_info)
            await websocket.send_json(info.model_dump())
            await asyncio.sleep(2.0)
    except WebSocketDisconnect:
        return
