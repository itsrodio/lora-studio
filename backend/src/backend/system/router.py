from __future__ import annotations

import asyncio
import re
import time

from fastapi import APIRouter, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse

from backend.config import APP_VERSION, get_data_dir
from backend.system.capabilities import build_hardware_capabilities
from backend.system.diagnostics import build_diagnostic_bundle, build_diagnostic_report
from backend.system.ml_runtime import ml_runtime_manager
from backend.system.models import (
    add_model_path,
    discover_and_scan_model_paths,
    get_model_storage,
    remove_model_path,
    scan_all_model_paths,
    set_managed_models_dir,
    toggle_model_path,
)
from backend.system.profiler import collect_system_info
from backend.system.schemas import (
    ActiveTaskInfo,
    ActiveTasksResponse,
    AppSettingsResponse,
    AppSettingsUpdate,
    DiagnosticReportRequest,
    DiagnosticReportResponse,
    HardwareCapabilitiesResponse,
    HealthResponse,
    HfTokenRevealResponse,
    HfTokenValidationRequest,
    HfTokenValidationResponse,
    ModelDiscoveryResponse,
    ModelPathCreateRequest,
    ModelPathToggleRequest,
    ModelStorageResponse,
    ModelStorageUpdateRequest,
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
_PCT_RE = re.compile(r"(\d{1,3})%")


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
    "/api/system/capabilities",
    response_model=HardwareCapabilitiesResponse,
    operation_id="getHardwareCapabilities",
)
def get_hardware_capabilities() -> HardwareCapabilitiesResponse:
    return build_hardware_capabilities()


@router.post(
    "/api/system/diagnostics/report",
    response_model=DiagnosticReportResponse,
    operation_id="generateDiagnosticReport",
)
async def post_diagnostic_report(
    body: DiagnosticReportRequest | None = None,
) -> DiagnosticReportResponse:
    return await asyncio.to_thread(build_diagnostic_report, body)


@router.post("/api/system/diagnostics/bundle", include_in_schema=False)
async def post_diagnostic_bundle(
    body: DiagnosticReportRequest | None = None,
) -> Response:
    zip_bytes, filename = await asyncio.to_thread(build_diagnostic_bundle, body)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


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
def get_revealed_hf_token(response: Response) -> HfTokenRevealResponse:
    response.headers["Cache-Control"] = "no-store"
    return reveal_hf_token()


@router.post(
    "/api/system/settings/validate-hf-token",
    response_model=HfTokenValidationResponse,
    operation_id="validateHfToken",
)
async def post_validate_hf_token(body: HfTokenValidationRequest) -> HfTokenValidationResponse:
    return await asyncio.to_thread(validate_hf_token, body.hf_token)


@router.get(
    "/api/system/models/storage",
    response_model=ModelStorageResponse,
    operation_id="getModelStorage",
)
def read_model_storage() -> ModelStorageResponse:
    return get_model_storage()


@router.patch(
    "/api/system/models/storage",
    response_model=ModelStorageResponse,
    operation_id="updateModelStorage",
)
def patch_model_storage(body: ModelStorageUpdateRequest) -> ModelStorageResponse:
    try:
        return set_managed_models_dir(body.managed_models_dir)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post(
    "/api/system/models/paths",
    response_model=ModelStorageResponse,
    operation_id="addModelPath",
)
async def post_add_model_path(body: ModelPathCreateRequest) -> ModelStorageResponse:
    try:
        return await asyncio.to_thread(add_model_path, body.path, body.label, body.source)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.patch(
    "/api/system/models/paths/{path_id}",
    response_model=ModelStorageResponse,
    operation_id="toggleModelPath",
)
async def patch_toggle_model_path(
    path_id: str, body: ModelPathToggleRequest
) -> ModelStorageResponse:
    try:
        return await asyncio.to_thread(toggle_model_path, path_id, body.enabled)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete(
    "/api/system/models/paths/{path_id}",
    response_model=ModelStorageResponse,
    operation_id="removeModelPath",
)
def delete_model_path(path_id: str) -> ModelStorageResponse:
    return remove_model_path(path_id)


@router.post(
    "/api/system/models/discover",
    response_model=ModelDiscoveryResponse,
    operation_id="discoverModelPaths",
)
async def post_discover_model_paths() -> ModelDiscoveryResponse:
    return await asyncio.to_thread(discover_and_scan_model_paths)


@router.post(
    "/api/system/models/scan",
    response_model=ModelStorageResponse,
    operation_id="scanModelPaths",
)
async def post_scan_model_paths() -> ModelStorageResponse:
    return await asyncio.to_thread(scan_all_model_paths)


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


@router.post(
    "/api/system/runtime/stop",
    response_model=RuntimeInstallStatus,
    operation_id="stopVlmRuntimeInstall",
)
async def stop_vlm_runtime_install() -> RuntimeInstallStatus:
    await ml_runtime_manager.stop_install()
    return ml_runtime_manager.get_status()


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
    from backend.dataset import service as dataset_service
    from backend.dataset.autocrop_manager import autocrop_manager
    from backend.dataset.autotag_manager import autotag_manager
    from backend.dataset.upscale_manager import upscale_manager
    from backend.runners.ai_toolkit import training_manager

    tasks: list[ActiveTaskInfo] = []

    for job in training_manager.list_active_jobs():
        progress: int | None = None
        current_count: int | None = None
        total_count: int | None = None
        is_prep_phase = job.current_step == 0 and job.phase in (
            "exporting",
            "starting",
            "downloading",
            "loading_model",
            "caching",
        )
        if is_prep_phase:
            progress = job.phase_progress
            detail = job.phase_message or job.status.capitalize()
        elif job.total_steps > 0 and job.current_step > 0:
            progress = max(0, min(100, round((job.current_step / job.total_steps) * 100)))
            detail = f"Step {job.current_step}/{job.total_steps}"
            if job.last_loss is not None:
                detail = f"{detail} · loss {job.last_loss:.4f}"
            current_count = job.current_step
            total_count = job.total_steps
        else:
            progress = job.phase_progress
            detail = job.phase_message or job.status.capitalize()
        tasks.append(
            ActiveTaskInfo(
                kind="training",
                id=job.id,
                label=job.name,
                subtitle=job.base_model,
                detail=detail,
                progress=progress,
                current=current_count,
                total=total_count,
                dataset_id=job.dataset_id,
            )
        )

    for session in autotag_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = None
        if session.total > 0 and session.processed > 0:
            progress = max(0, min(100, round((session.processed / session.total) * 100)))
        elif session.message:
            pct_match = _PCT_RE.search(session.message)
            if pct_match:
                progress = max(0, min(100, int(pct_match.group(1))))

        detail = session.message or (
            f"{session.processed}/{session.total} images" if session.total > 0 else "Running..."
        )
        tasks.append(
            ActiveTaskInfo(
                kind="autotag",
                id=session.dataset_id,
                label=ds_label,
                subtitle=session.model or "VLM",
                detail=detail,
                progress=progress,
                current=session.processed if session.total > 0 else None,
                total=session.total if session.total > 0 else None,
                dataset_id=session.dataset_id,
            )
        )

    for session in autocrop_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = (
            max(0, min(100, round((session.processed / session.total) * 100)))
            if session.total > 0 and session.processed > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="autocrop",
                id=session.dataset_id,
                label=ds_label,
                subtitle=session.model or "Auto-Crop",
                detail=session.message or f"{session.processed}/{session.total} images",
                progress=progress,
                current=session.processed if session.total > 0 else None,
                total=session.total if session.total > 0 else None,
                dataset_id=session.dataset_id,
            )
        )

    for session in upscale_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = (
            max(0, min(100, round((session.processed / session.total) * 100)))
            if session.total > 0 and session.processed > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="upscale",
                id=session.dataset_id,
                label=ds_label,
                subtitle=session.model or "Upscale",
                detail=session.message or f"{session.processed}/{session.total} images",
                progress=progress,
                current=session.processed if session.total > 0 else None,
                total=session.total if session.total > 0 else None,
                dataset_id=session.dataset_id,
            )
        )

    if ml_runtime_manager.is_installing():
        runtime_status = ml_runtime_manager.get_status()
        tasks.append(
            ActiveTaskInfo(
                kind="runtime_install",
                id="ml-runtime",
                label="ML Runtime Installation",
                subtitle="Python ML",
                detail=runtime_status.message or "Installing...",
                progress=max(0, min(100, int(runtime_status.progress))),
            )
        )

    from backend.runners.engine_installer import training_engine_manager

    if training_engine_manager.is_installing():
        engine_status = training_engine_manager.get_status()
        tasks.append(
            ActiveTaskInfo(
                kind="engine_install",
                id="ai-toolkit",
                label="Training Engine Installation",
                subtitle="ostris/ai-toolkit",
                detail=engine_status.message or "Installing...",
                progress=max(0, min(100, int(engine_status.progress))),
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
    from backend.dataset.autocrop_manager import autocrop_manager
    from backend.dataset.autotag_manager import autotag_manager
    from backend.dataset.upscale_manager import upscale_manager
    from backend.runners.ai_toolkit import training_manager
    from backend.runners.engine_installer import training_engine_manager

    await asyncio.gather(
        training_manager.stop_all_active(),
        autotag_manager.stop_all_active(),
        autocrop_manager.stop_all_active(),
        upscale_manager.stop_all_active(),
        ml_runtime_manager.stop_install(),
        training_engine_manager.stop_install(),
        return_exceptions=True,
    )
    return await asyncio.to_thread(collect_active_tasks)


@router.websocket("/api/system/ws")
async def system_telemetry_ws(websocket: WebSocket) -> None:
    await websocket.accept()
    try:
        while True:
            info = await asyncio.to_thread(collect_system_info)
            await websocket.send_json(info.model_dump())
            await asyncio.sleep(2.0)
    except WebSocketDisconnect, RuntimeError, OSError:
        return
