from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, StreamingResponse

from backend.dataset.video_media import guess_video_mime_type
from backend.runners.ai_toolkit import training_manager
from backend.runners.backends import get_training_backend, resolve_training_engine
from backend.runners.diagnostics import run_training_preflight
from backend.runners.engine_installer import training_engine_manager
from backend.runners.presets import build_training_presets
from backend.runners.schemas import (
    TrainingConfig,
    TrainingEngineInstallRequest,
    TrainingEngineInstallStatus,
    TrainingEngineKind,
    TrainingEngineStatusResponse,
    TrainingJob,
    TrainingPreflightResponse,
    TrainingPresetsResponse,
    YamlPreviewResponse,
)
from backend.system.profiler import collect_system_info

router = APIRouter(prefix="/api/training", tags=["training"])


@router.get("/presets", response_model=TrainingPresetsResponse, operation_id="getTrainingPresets")
def get_training_presets() -> TrainingPresetsResponse:
    return build_training_presets()


@router.get(
    "/engine/status",
    response_model=TrainingEngineStatusResponse,
    operation_id="getTrainingEngineStatus",
)
def get_training_engine_status(
    custom_path: str | None = None,
    engine: TrainingEngineKind | None = None,
) -> TrainingEngineStatusResponse:
    sys_info = collect_system_info()
    gpu_vendor = sys_info.gpus[0].vendor if sys_info.gpus else "cpu"
    engine_kind = resolve_training_engine(gpu_vendor, engine)
    return TrainingEngineStatusResponse(
        health=get_training_backend(engine_kind).inspect_engine(custom_path),
        install=training_engine_manager.get_status(),
    )


@router.post(
    "/engine/install",
    response_model=TrainingEngineInstallStatus,
    operation_id="installTrainingEngine",
)
async def install_training_engine(
    body: TrainingEngineInstallRequest | None = None,
) -> TrainingEngineInstallStatus:
    sys_info = await asyncio.to_thread(collect_system_info)
    primary_gpu = sys_info.gpus[0] if sys_info.gpus else None
    gpu_vendor = primary_gpu.vendor if primary_gpu else "cpu"
    return await training_engine_manager.start_install(
        has_nvidia_gpu=gpu_vendor == "nvidia",
        gpu_vendor=gpu_vendor,
        cuda_version=primary_gpu.cuda_version if primary_gpu else None,
        compute_capability=primary_gpu.compute_capability if primary_gpu else None,
        rocm_version=primary_gpu.rocm_version if primary_gpu else None,
        gpu_architecture=primary_gpu.architecture if primary_gpu else None,
        update=bool(body.update) if body is not None else False,
    )


@router.post(
    "/engine/stop",
    response_model=TrainingEngineInstallStatus,
    operation_id="stopTrainingEngineInstall",
)
async def stop_training_engine_install() -> TrainingEngineInstallStatus:
    await training_engine_manager.stop_install()
    return training_engine_manager.get_status()


@router.get("/engine/stream", include_in_schema=False)
async def stream_training_engine_install() -> StreamingResponse:
    return StreamingResponse(
        training_engine_manager.subscribe(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post(
    "/preflight",
    response_model=TrainingPreflightResponse,
    operation_id="preflightTrainingJob",
)
async def preflight_training_job(config: TrainingConfig) -> TrainingPreflightResponse:
    return await asyncio.to_thread(run_training_preflight, config)


@router.post(
    "/preview-yaml",
    response_model=YamlPreviewResponse,
    operation_id="previewTrainingYaml",
)
def preview_training_yaml(config: TrainingConfig) -> YamlPreviewResponse:
    sys_info = collect_system_info()
    gpu_vendor = sys_info.gpus[0].vendor if sys_info.gpus else "cpu"
    engine_kind = resolve_training_engine(gpu_vendor, config.engine)
    return get_training_backend(engine_kind).build_config_preview(
        config,
        "./jobs/<job_id>/dataset",
        "./jobs/<job_id>/output",
    )


@router.get("/jobs", response_model=list[TrainingJob], operation_id="listTrainingJobs")
def list_training_jobs() -> list[TrainingJob]:
    return training_manager.list_jobs()


@router.post("/jobs", response_model=TrainingJob, status_code=201, operation_id="startTrainingJob")
async def start_training_job(config: TrainingConfig) -> TrainingJob:
    try:
        return await training_manager.start_job(config)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/jobs/{job_id}", response_model=TrainingJob, operation_id="getTrainingJob")
def get_training_job(job_id: str) -> TrainingJob:
    job = training_manager.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Training job not found")
    return job


@router.post("/jobs/{job_id}/stop", response_model=TrainingJob, operation_id="stopTrainingJob")
async def stop_training_job(job_id: str) -> TrainingJob:
    job = await training_manager.stop_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Training job not found")
    return job


@router.post("/jobs/{job_id}/resume", response_model=TrainingJob, operation_id="resumeTrainingJob")
async def resume_training_job(job_id: str) -> TrainingJob:
    try:
        job = await training_manager.resume_job(job_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if job is None:
        raise HTTPException(status_code=404, detail="Training job not found")
    return job


@router.delete("/jobs/{job_id}", status_code=204, operation_id="deleteTrainingJob")
def delete_training_job(job_id: str) -> None:
    try:
        deleted = training_manager.delete_job(job_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Training job not found")


@router.get("/jobs/{job_id}/stream", include_in_schema=False)
async def stream_training_job(job_id: str) -> StreamingResponse:
    return StreamingResponse(
        training_manager.subscribe(job_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/jobs/{job_id}/samples/{filename}", include_in_schema=False)
def get_training_sample(job_id: str, filename: str) -> FileResponse:
    sample_path = training_manager.get_sample_path(job_id, filename)
    if sample_path is None:
        raise HTTPException(status_code=404, detail="Sample media not found")
    if sample_path.suffix.lower() in {".mp4", ".webm"}:
        return FileResponse(sample_path, media_type=guess_video_mime_type(sample_path))
    return FileResponse(sample_path)


@router.get("/jobs/{job_id}/export", include_in_schema=False)
def export_training_artifact(job_id: str) -> FileResponse:
    artifact = training_manager.get_artifact_path(job_id)
    if artifact is None:
        raise HTTPException(status_code=404, detail="No .safetensors artifact available yet")
    return FileResponse(
        artifact,
        media_type="application/octet-stream",
        filename=artifact.name,
    )


@router.get("/jobs/{job_id}/log", include_in_schema=False)
def download_training_log(job_id: str) -> FileResponse:
    result = training_manager.get_log_path(job_id)
    if result is None:
        raise HTTPException(status_code=404, detail="No training log available yet")
    log_path, filename = result
    return FileResponse(
        log_path,
        media_type="text/plain; charset=utf-8",
        filename=filename,
    )
