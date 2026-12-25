from __future__ import annotations

import asyncio
import re

from backend.system.ml_runtime import ml_runtime_manager
from backend.system.schemas import ActiveTaskInfo, ActiveTasksResponse

_PCT_RE = re.compile(r"(\d{1,3})%")


def collect_active_tasks() -> ActiveTasksResponse:
    """Collect active training, dataset worker, and runtime/engine installer tasks."""
    from backend.dataset import service as dataset_service
    from backend.dataset.autocrop_manager import autocrop_manager
    from backend.dataset.autotag_manager import autotag_manager
    from backend.dataset.upscale_manager import upscale_manager
    from backend.dataset.upscale_preview_manager import upscale_preview_manager
    from backend.dataset.video_caption_manager import video_caption_manager
    from backend.dataset.video_fps_manager import video_fps_manager
    from backend.dataset.video_split_manager import video_split_manager
    from backend.runners.ai_toolkit import training_manager
    from backend.runners.compare.manager import training_comparison_manager
    from backend.runners.engine_installer import training_engine_manager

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

    for cmp in training_comparison_manager.list_active_comparisons():
        job = training_manager.get_job(cmp.job_id)
        label = job.name if job is not None else cmp.job_id
        subtitle = job.base_model if job is not None else "Comparison"
        running_item = next((it for it in cmp.items if it.status == "running"), None)
        if running_item is not None:
            detail = f"Rendering {running_item.checkpoint_label}..."
        else:
            detail = cmp.message or (
                f"{cmp.completed_items}/{cmp.total_items} previews"
                if cmp.total_items > 0
                else "Starting checkpoint comparison..."
            )
        progress = (
            max(0, min(100, int(cmp.progress)))
            if cmp.total_items > 0 and cmp.completed_items > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="comparison",
                id=cmp.job_id,
                label=label,
                subtitle=subtitle,
                detail=detail,
                progress=progress,
                current=cmp.completed_items if cmp.total_items > 0 else None,
                total=cmp.total_items if cmp.total_items > 0 else None,
                dataset_id=job.dataset_id if job is not None else None,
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

    for preview in upscale_preview_manager.list_active_sessions():
        ds = dataset_service.get_dataset(preview.dataset_id)
        item = dataset_service.get_item(preview.dataset_id, preview.item_id)
        ds_label = ds.name if ds is not None else preview.dataset_id
        label = f"{ds_label} · {item.filename}" if item is not None else ds_label
        total_models = len(preview.candidates)
        done_models = sum(
            1 for cand in preview.candidates if cand.status in ("completed", "failed", "cancelled")
        )
        running_cand = next((cand for cand in preview.candidates if cand.status == "running"), None)
        progress = (
            max(0, min(100, round((done_models / total_models) * 100)))
            if total_models > 0 and done_models > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="upscale",
                id=f"preview:{preview.session_id}",
                label=label,
                subtitle=running_cand.model if running_cand else "Upscale Preview",
                detail=preview.message or f"{done_models}/{total_models} models",
                progress=progress,
                current=done_models if total_models > 0 else None,
                total=total_models if total_models > 0 else None,
                dataset_id=preview.dataset_id,
                item_id=preview.item_id,
            )
        )

    for session in video_split_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = (
            max(0, min(100, round((session.processed / session.total) * 100)))
            if session.total > 0 and session.processed > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="video_split",
                id=session.dataset_id,
                label=ds_label,
                subtitle="Scene Split",
                detail=session.message or f"{session.processed}/{session.total} clips",
                progress=progress,
                current=session.processed if session.total > 0 else None,
                total=session.total if session.total > 0 else None,
                dataset_id=session.dataset_id,
            )
        )

    for session in video_fps_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = (
            max(0, min(100, round((session.processed / session.total) * 100)))
            if session.total > 0 and session.processed > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="video_fps",
                id=session.dataset_id,
                label=ds_label,
                subtitle="Resample FPS",
                detail=session.message or f"{session.processed}/{session.total} clips",
                progress=progress,
                current=session.processed if session.total > 0 else None,
                total=session.total if session.total > 0 else None,
                dataset_id=session.dataset_id,
            )
        )

    for session in video_caption_manager.list_active_sessions():
        ds = dataset_service.get_dataset(session.dataset_id)
        ds_label = ds.name if ds is not None else session.dataset_id
        progress = (
            max(0, min(100, round((session.processed / session.total) * 100)))
            if session.total > 0 and session.processed > 0
            else None
        )
        tasks.append(
            ActiveTaskInfo(
                kind="video_caption",
                id=session.dataset_id,
                label=ds_label,
                subtitle=session.model or "Video VLM",
                detail=session.message or f"{session.processed}/{session.total} clips",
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


async def stop_all_active_tasks() -> ActiveTasksResponse:
    """Stop every active training, dataset worker, or installer task and return updated tasks."""
    from backend.dataset.autocrop_manager import autocrop_manager
    from backend.dataset.autotag_manager import autotag_manager
    from backend.dataset.upscale_manager import upscale_manager
    from backend.dataset.upscale_preview_manager import upscale_preview_manager
    from backend.dataset.video_caption_manager import video_caption_manager
    from backend.dataset.video_fps_manager import video_fps_manager
    from backend.dataset.video_split_manager import video_split_manager
    from backend.runners.ai_toolkit import training_manager
    from backend.runners.compare.manager import training_comparison_manager
    from backend.runners.engine_installer import training_engine_manager

    await asyncio.gather(
        training_manager.stop_all_active(),
        training_comparison_manager.stop_all_active(),
        autotag_manager.stop_all_active(),
        autocrop_manager.stop_all_active(),
        upscale_manager.stop_all_active(),
        upscale_preview_manager.stop_all_active(),
        video_split_manager.stop_all_active(),
        video_fps_manager.stop_all_active(),
        video_caption_manager.stop_all_active(),
        ml_runtime_manager.stop_install(),
        training_engine_manager.stop_install(),
        return_exceptions=True,
    )
    return await asyncio.to_thread(collect_active_tasks)
