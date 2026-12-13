from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, StreamingResponse

from backend.runners.ai_toolkit import build_ai_toolkit_yaml, training_manager
from backend.runners.presets import build_training_presets
from backend.runners.schemas import (
    TrainingConfig,
    TrainingJob,
    TrainingPresetsResponse,
    YamlPreviewResponse,
)

router = APIRouter(prefix="/api/training", tags=["training"])


@router.get("/presets", response_model=TrainingPresetsResponse, operation_id="getTrainingPresets")
def get_training_presets() -> TrainingPresetsResponse:
    return build_training_presets()


@router.post(
    "/preview-yaml",
    response_model=YamlPreviewResponse,
    operation_id="previewTrainingYaml",
)
def preview_training_yaml(config: TrainingConfig) -> YamlPreviewResponse:
    return build_ai_toolkit_yaml(
        config,
        dataset_export_dir="./jobs/<job_id>/dataset",
        output_dir="./jobs/<job_id>/output",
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
        raise HTTPException(status_code=404, detail="Sample image not found")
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
