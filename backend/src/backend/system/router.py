from __future__ import annotations

import asyncio
import time
from typing import Literal

from fastapi import (
    APIRouter,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import StreamingResponse

from backend.config import APP_VERSION, get_data_dir
from backend.runners.remote import (
    HostAccessRotateResponse,
    HostAccessStatusResponse,
    HostAccessTokenRevealResponse,
    RemoteApiError,
    RemoteServerConfigResponse,
    RemoteServerConfigUpdate,
    RemoteServerProbeRequest,
    RemoteServerProbeResponse,
    RemoteServerUpdateRequest,
    RemoteServerUpdateResponse,
    RemoteTokenRevealResponse,
    get_host_access_status,
    get_remote_server_config,
    probe_remote_server,
    reveal_host_access_token,
    reveal_remote_server_token,
    trigger_remote_server_update,
    update_remote_server_config,
)
from backend.system.auth import (
    SESSION_COOKIE_NAME,
    compute_session_cookie_value,
    extract_bearer_token,
    generate_host_api_token,
    get_configured_api_token,
    is_api_token_valid,
    is_request_secure,
    is_session_cookie_valid,
    revoke_host_api_token,
)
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
    ActiveTasksResponse,
    AppSettingsResponse,
    AppSettingsUpdate,
    AuthSessionLoginRequest,
    AuthSessionResponse,
    DiagnosticReportRequest,
    DiagnosticReportResponse,
    HardwareCapabilitiesResponse,
    HeadlessRestartResponse,
    HeadlessUpdateStatus,
    HealthResponse,
    HfTokenRevealResponse,
    HfTokenValidationRequest,
    HfTokenValidationResponse,
    ModelDiscoveryResponse,
    ModelPathCreateRequest,
    ModelPathToggleRequest,
    ModelStorageResponse,
    ModelStorageUpdateRequest,
    ReleaseInfoResponse,
    RuntimeInstallStatus,
    SystemInfoResponse,
)
from backend.system.settings import (
    get_app_settings,
    reveal_hf_token,
    update_app_settings,
    validate_hf_token,
)
from backend.system.tasks import collect_active_tasks, stop_all_active_tasks
from backend.system.updater import fetch_release_info, headless_update_manager

router = APIRouter(tags=["system"])

_START_TIME = time.monotonic()


@router.get("/api/health", response_model=HealthResponse, operation_id="getHealth")
def get_health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        version=APP_VERSION,
        uptime_seconds=round(time.monotonic() - _START_TIME, 2),
        data_dir=str(get_data_dir()),
        auth_required=bool(get_configured_api_token()),
    )


@router.get("/api/auth/session", response_model=AuthSessionResponse, operation_id="getAuthSession")
def get_auth_session(request: Request, response: Response) -> AuthSessionResponse:
    response.headers["Cache-Control"] = "no-store"
    if get_configured_api_token() is None:
        return AuthSessionResponse(auth_required=False, authenticated=True, cookie_active=False)
    auth_header = request.headers.get("authorization")
    bearer_ok = bool(auth_header and is_api_token_valid(extract_bearer_token(auth_header)))
    cookie_ok = is_session_cookie_valid(request.cookies.get(SESSION_COOKIE_NAME))
    authenticated = bearer_ok if auth_header is not None else cookie_ok
    return AuthSessionResponse(
        auth_required=True,
        authenticated=authenticated,
        cookie_active=cookie_ok,
    )


@router.post(
    "/api/auth/session", response_model=AuthSessionResponse, operation_id="createAuthSession"
)
def create_auth_session(
    request: Request,
    response: Response,
    body: AuthSessionLoginRequest | None = None,
) -> AuthSessionResponse:
    response.headers["Cache-Control"] = "no-store"
    expected = get_configured_api_token()
    if expected is None:
        return AuthSessionResponse(auth_required=False, authenticated=True, cookie_active=False)
    candidate = (body.token if body and body.token else None) or extract_bearer_token(
        request.headers.get("authorization")
    )
    if not is_api_token_valid(candidate):
        raise HTTPException(status_code=401, detail="Invalid or missing API token.")
    secure = is_request_secure(request.url.scheme, request.headers.get("x-forwarded-proto"))
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=compute_session_cookie_value(expected),
        path="/api",
        httponly=True,
        samesite="lax",
        secure=secure,
    )
    return AuthSessionResponse(auth_required=True, authenticated=True, cookie_active=True)


@router.delete(
    "/api/auth/session", response_model=AuthSessionResponse, operation_id="deleteAuthSession"
)
def delete_auth_session(request: Request, response: Response) -> AuthSessionResponse:
    response.headers["Cache-Control"] = "no-store"
    secure = is_request_secure(request.url.scheme, request.headers.get("x-forwarded-proto"))
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/api",
        httponly=True,
        samesite="lax",
        secure=secure,
    )
    required = bool(get_configured_api_token())
    return AuthSessionResponse(
        auth_required=required,
        authenticated=not required,
        cookie_active=False,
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
    primary_gpu = sys_info.gpus[0] if sys_info.gpus else None
    gpu_vendor = primary_gpu.vendor if primary_gpu else "cpu"
    return await ml_runtime_manager.start_vlm_install(
        has_nvidia_gpu=gpu_vendor == "nvidia",
        gpu_vendor=gpu_vendor,
        cuda_version=primary_gpu.cuda_version if primary_gpu else None,
        compute_capability=primary_gpu.compute_capability if primary_gpu else None,
        rocm_version=primary_gpu.rocm_version if primary_gpu else None,
        gpu_architecture=primary_gpu.architecture if primary_gpu else None,
    )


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
    return await stop_all_active_tasks()


@router.get(
    "/api/system/update/status",
    response_model=HeadlessUpdateStatus,
    operation_id="getHeadlessUpdateStatus",
)
def get_headless_update_status() -> HeadlessUpdateStatus:
    return headless_update_manager.get_status()


@router.post(
    "/api/system/update/check",
    response_model=HeadlessUpdateStatus,
    operation_id="checkHeadlessUpdate",
)
async def check_headless_update() -> HeadlessUpdateStatus:
    return await asyncio.to_thread(headless_update_manager.check_for_updates_sync)


@router.post(
    "/api/system/update/install",
    response_model=HeadlessUpdateStatus,
    operation_id="installHeadlessUpdate",
)
async def install_headless_update() -> HeadlessUpdateStatus:
    try:
        return await headless_update_manager.start_install()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/api/system/update/stream", include_in_schema=False)
async def stream_headless_update() -> StreamingResponse:
    return StreamingResponse(
        headless_update_manager.subscribe(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/api/system/update/restart",
    response_model=HeadlessRestartResponse,
    operation_id="restartForHeadlessUpdate",
)
def restart_for_headless_update() -> HeadlessRestartResponse:
    return headless_update_manager.request_restart()


@router.get(
    "/api/system/update/release-info",
    response_model=ReleaseInfoResponse,
    operation_id="getUpdateReleaseInfo",
)
async def get_update_release_info(
    tag: str = Query(..., min_length=1, max_length=64),
    mode: Literal["desktop", "headless", "web"] = Query("desktop"),
) -> ReleaseInfoResponse:
    try:
        return await asyncio.to_thread(fetch_release_info, tag=tag, mode=mode)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get(
    "/api/system/remote",
    response_model=RemoteServerConfigResponse,
    operation_id="getRemoteServerConfig",
)
def read_remote_server_config() -> RemoteServerConfigResponse:
    return get_remote_server_config()


@router.patch(
    "/api/system/remote",
    response_model=RemoteServerConfigResponse,
    operation_id="updateRemoteServerConfig",
)
def patch_remote_server_config(body: RemoteServerConfigUpdate) -> RemoteServerConfigResponse:
    try:
        return update_remote_server_config(body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get(
    "/api/system/remote/token",
    response_model=RemoteTokenRevealResponse,
    operation_id="revealRemoteServerToken",
)
def get_revealed_remote_server_token(response: Response) -> RemoteTokenRevealResponse:
    response.headers["Cache-Control"] = "no-store"
    return reveal_remote_server_token()


@router.get(
    "/api/system/remote/host",
    response_model=HostAccessStatusResponse,
    operation_id="getHostAccessStatus",
)
def read_host_access_status() -> HostAccessStatusResponse:
    return get_host_access_status()


@router.get(
    "/api/system/remote/host/reveal",
    response_model=HostAccessTokenRevealResponse,
    operation_id="revealHostAccessToken",
)
def get_revealed_host_access_token(response: Response) -> HostAccessTokenRevealResponse:
    response.headers["Cache-Control"] = "no-store"
    return reveal_host_access_token()


@router.post(
    "/api/system/remote/host/token",
    response_model=HostAccessRotateResponse,
    operation_id="rotateHostAccessToken",
)
def post_rotate_host_access_token(response: Response) -> HostAccessRotateResponse:
    response.headers["Cache-Control"] = "no-store"
    try:
        new_token = generate_host_api_token()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return HostAccessRotateResponse(status=get_host_access_status(), token=new_token)


@router.delete(
    "/api/system/remote/host/token",
    response_model=HostAccessStatusResponse,
    operation_id="revokeHostAccessToken",
)
def delete_host_access_token() -> HostAccessStatusResponse:
    try:
        revoke_host_api_token()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return get_host_access_status()


@router.post(
    "/api/system/remote/probe",
    response_model=RemoteServerProbeResponse,
    operation_id="probeRemoteServer",
)
async def post_probe_remote_server(
    body: RemoteServerProbeRequest | None = None,
) -> RemoteServerProbeResponse:
    try:
        return await asyncio.to_thread(
            probe_remote_server,
            body.url if body else None,
            body.token if body else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post(
    "/api/system/remote/update",
    response_model=RemoteServerUpdateResponse,
    operation_id="updateRemoteServer",
)
async def post_update_remote_server(
    body: RemoteServerUpdateRequest | None = None,
) -> RemoteServerUpdateResponse:
    req = body or RemoteServerUpdateRequest()
    try:
        return await asyncio.to_thread(
            trigger_remote_server_update,
            req.action,
            req.url,
            req.token,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RemoteApiError as exc:
        raise HTTPException(status_code=exc.status_code or 502, detail=exc.detail) from exc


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


__all__ = ["collect_active_tasks", "router"]
